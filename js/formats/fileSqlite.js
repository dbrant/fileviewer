/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 SQLite databases. The file consists of pages of the same size, and each table is a tree of pages. The format is
 specified at https://sqlite.org/fileformat2.html.
 */

const SQLITE_HEADER = "SQLite format 3\0";
const SQLITE_ENCODINGS = { 1: "utf-8", 2: "utf-16le", 3: "utf-16be" };
const SQLITE_VACUUM_MODES = [ "None", "Full", "Incremental" ];
const SQLITE_OBJECT_TYPES = [ [ "index", "Indexes" ], [ "view", "Views" ], [ "trigger", "Triggers" ] ];

// Types of pages
const SQLITE_INDEX_INTERIOR = 2, SQLITE_TABLE_INTERIOR = 5, SQLITE_INDEX_LEAF = 10, SQLITE_TABLE_LEAF = 13;

const SQLITE_MAX_ROWS = 1000;
const SQLITE_MAX_TEXT = 2000;
const SQLITE_MAX_IMAGE_SIZE = 1 << 24;
// How many pages to go through to count the rows of all tables
const SQLITE_MAX_COUNTED_PAGES = 20000;
const SQLITE_MAX_DEPTH = 32;

function parseSqlite(reader) {
    const results = new ResultNode("SQLite structure");
    try {
        const database = new SqliteDatabase(reader);
        const header = results.add("Header");
        header.add("Page size", database.pageSize + " bytes");
        header.add("Pages", database.pageCount);
        header.add("Write-ahead logging", reader.byteAt(18) === 2 ? "Yes" : "No");
        header.add("Text encoding", database.encoding.toUpperCase());
        header.add("Number of changes", reader.uintBeAt(24));
        header.add("Unused pages", reader.uintBeAt(36));
        header.add("Schema version", reader.uintBeAt(40));
        header.add("Schema format", reader.uintBeAt(44));
        header.add("Automatic vacuum", SQLITE_VACUUM_MODES[reader.uintBeAt(52) === 0 ? 0 : reader.uintBeAt(64) ? 2 : 1]);
        header.add("User version", reader.intBeAt(60));
        const application = reader.getAsciiStringAt(68, 4);
        if (reader.uintBeAt(68)) {
            header.add("Application ID", /^[\x20-\x7E]{4}$/.test(application) ? application : toHex(reader.uintBeAt(68), 8));
        }
        const version = reader.uintBeAt(96);
        header.add("Written by", version ? "SQLite " + Math.floor(version / 1000000) + "." + Math.floor(version / 1000) % 1000 + "." + version % 1000 : "Unknown");

        const { tables, objects } = database, budget = { pages: SQLITE_MAX_COUNTED_PAGES };
        const parent = results.add("Tables", tables.length);
        addLimited(parent, tables.length, (i) => {
            const table = tables[i], node = parent.add(table.name);
            if (table.rootPage) {
                const { count, isComplete } = database.countRows(table, budget);
                table.rowCount = isComplete ? count : -1;
                node.value = isComplete ? count + (count === 1 ? " row" : " rows") : "More than " + count + " rows";
            } else {
                node.value = "Virtual table";
            }
            table.columns.forEach(({ name, type }) => node.add(name, type || "Any type"));
        });
        SQLITE_OBJECT_TYPES.forEach(([ type, label ]) => {
            const items = objects.filter((item) => item.type === type);
            if (items.length > 0) {
                const node = results.add(label, items.length);
                addLimited(node, items.length, (i) => { node.add(items[i].name, type === "view" ? "" : "on " + items[i].tableName); });
            }
        });
        if (database.isDamaged) {
            reader.addWarning("Some of the database is damaged or missing.");
        }
        reader.setContent(database.createContent());
    } catch (e) {
        reader.addWarning("Error while reading SQLite: " + e);
    }
    return results;
}

class SqliteDatabase {

    constructor(reader) {
        this.reader = reader;
        const size = reader.ushortBeAt(16);
        this.pageSize = size === 1 ? 65536 : size;
        // Some of each page can be reserved, for example for checksums.
        this.usableSize = this.pageSize - reader.byteAt(20);
        this.pageCount = Math.floor(reader.length() / this.pageSize);
        this.encoding = SQLITE_ENCODINGS[reader.uintBeAt(56)] || "utf-8";
        this.isDamaged = false;
        this.objects = [];
        const schema = { rootPage: 1, columns: [ "type", "name", "tableName", "rootPage", "sql" ].map((name) => ({ name })), rowIdColumn: -1 };
        for (const row of this.readRows(schema)) {
            const [ type, name, tableName, rootPage, sql ] = row;
            this.objects.push(Object.assign({ type, name: String(name), tableName, rootPage, sql }, type === "table" ? sqliteParseTable(sql || "") : {}));
        }
        this.tables = this.objects.filter(({ type }) => type === "table");
    }

    getTable(name) {
        return this.tables.find((table) => table.name === name);
    }

    getPageStart(number) {
        if (number < 1 || number > this.pageCount) {
            throw new Error("There is an invalid reference to a page.");
        }
        return (number - 1) * this.pageSize;
    }

    // Goes through the cells of a table or index in order. Calls onLeaf with the position of the cells of each leaf page,
    // and onKey for the cells of an index that are between other pages, until one of them returns false.
    walk(rootPage, onLeaf, onKey) {
        const { reader } = this, visited = new Set();
        const visit = (number, depth) => {
            const start = this.getPageStart(number), header = start + (number === 1 ? 100 : 0), type = reader.byteAt(header), count = reader.ushortBeAt(header + 3);
            if (depth > SQLITE_MAX_DEPTH || visited.has(number)) {
                throw new Error("The tree of pages is damaged.");
            }
            visited.add(number);
            const isInterior = type === SQLITE_TABLE_INTERIOR || type === SQLITE_INDEX_INTERIOR, pointers = header + (isInterior ? 12 : 8);
            const getCell = (i) => start + reader.ushortBeAt(pointers + i * 2);
            if (type === SQLITE_TABLE_LEAF || type === SQLITE_INDEX_LEAF) {
                return onLeaf(Array.from({ length: Math.min(count, this.pageSize >> 2) }, (_, i) => getCell(i)), type === SQLITE_TABLE_LEAF) !== false;
            }
            if (!isInterior) {
                throw new Error("There is an unknown type of page.");
            }
            for (let i = 0; i < count; i++) {
                const cell = getCell(i);
                if (!visit(reader.uintBeAt(cell), depth + 1) || (type === SQLITE_INDEX_INTERIOR && onKey(cell + 4) === false)) {
                    return false;
                }
            }
            return visit(reader.uintBeAt(header + 8), depth + 1);
        };
        try {
            visit(rootPage, 0);
        } catch (e) {
            this.isDamaged = true;
        }
    }

    countRows(table, budget) {
        let count = 0, isComplete = true;
        this.walk(table.rootPage, (cells) => {
            count += cells.length;
            isComplete = --budget.pages > 0;
            return isComplete;
        }, () => { count++; });
        return { count, isComplete };
    }

    // Returns the values of each row, in the order of the columns.
    readRows(table, limit) {
        const rows = [], { columns, rowIdColumn, storageOrder } = table, maxRows = limit || 100000;
        const add = (cell, isTable) => {
            let position = cell;
            const readNumber = () => {
                const { value, next } = this.readVarint(position);
                position = next;
                return value;
            };
            const size = readNumber(), rowId = isTable ? readNumber() : 0, values = this.readRecord(this.readPayload(position, size, isTable));
            const row = storageOrder ? columns.map((_, i) => values[storageOrder.indexOf(i)]) : values.slice(0, columns.length);
            // Columns that were added later are missing in older rows.
            while (row.length < columns.length) {
                row.push(null);
            }
            if (rowIdColumn >= 0 && row[rowIdColumn] === null) {
                row[rowIdColumn] = rowId;
            }
            rows.push(row.map((value) => value === undefined ? null : value));
            return rows.length < maxRows;
        };
        this.walk(table.rootPage, (cells, isTable) => cells.every((cell) => add(cell, isTable)), (cell) => add(cell, false));
        return rows;
    }

    // These have 1 to 9 bytes. The last one has 8 bits, and the others have 7.
    readVarint(position) {
        const { reader } = this;
        let value = 0;
        for (let i = 0; i < 8; i++) {
            const b = reader.byteAt(position++);
            value = value * 128 + (b & 0x7F);
            if (b < 0x80) {
                return { value, next: position };
            }
        }
        // Only very large and negative numbers are this long, which need more precision.
        const exact = reader.bytesAt(position - 8, 8).reduce((sum, b) => sum << 7n | BigInt(b & 0x7F), 0n) << 8n | BigInt(reader.byteAt(position));
        return { value: Number(BigInt.asIntN(64, exact)), next: position + 1 };
    }

    // The start of a large record is with the others, and the rest is in a list of separate pages.
    readPayload(position, size, isTable) {
        const { reader, usableSize } = this, max = isTable ? usableSize - 35 : Math.floor((usableSize - 12) * 64 / 255) - 23;
        if (size <= max) {
            return reader.bytesAt(position, size);
        }
        if (size > reader.length()) {
            throw new Error("There is an invalid record.");
        }
        const min = Math.floor((usableSize - 12) * 32 / 255) - 23, local = min + (size - min) % (usableSize - 4), localSize = local <= max ? local : min;
        const result = new Uint8Array(size);
        result.set(reader.bytesAt(position, localSize));
        let filled = localSize, page = reader.uintBeAt(position + localSize);
        while (filled < size && page !== 0) {
            const start = this.getPageStart(page), length = Math.min(size - filled, usableSize - 4);
            result.set(reader.bytesAt(start + 4, length), filled);
            filled += length;
            page = reader.uintBeAt(start);
        }
        return result;
    }

    // A record starts with the types of its values.
    readRecord(bytes) {
        const reader = new DataReader(bytes), values = [], types = [];
        let position = 0;
        const readNumber = () => {
            let value = 0;
            for (let i = 0; i < 9; i++) {
                const b = reader.byteAt(position++);
                value = i === 8 ? value * 256 + b : value * 128 + (b & 0x7F);
                if (b < 0x80) {
                    break;
                }
            }
            return value;
        };
        const headerSize = readNumber();
        while (position < headerSize) {
            types.push(readNumber());
        }
        position = headerSize;
        for (const type of types) {
            const size = type >= 12 ? (type - (type & 1 ? 13 : 12)) / 2 : [ 0, 1, 2, 3, 4, 6, 8, 8, 0, 0, 0, 0 ][type];
            let value = null;
            if (type >= 12) {
                const data = bytes.subarray(position, position + size);
                value = type & 1 ? new TextDecoder(this.encoding).decode(data) : data;
            } else if (type === 7) {
                value = reader.doubleBeAt(position);
            } else if (type === 8 || type === 9) {
                value = type - 8;
            } else if (type === 6) {
                const exact = reader.viewAt(position, 8).getBigInt64(0);
                value = Number.isSafeInteger(Number(exact)) ? Number(exact) : exact.toString();
            } else if (type > 0) {
                value = 0;
                for (let i = 0; i < size; i++) {
                    value = value * 256 + reader.byteAt(position + i);
                }
                value = value >= 2 ** (size * 8 - 1) ? value - 2 ** (size * 8) : value;
            }
            values.push(value);
            position += size;
        }
        return values;
    }

    // For the table viewer
    createContent() {
        const tables = this.tables.filter(({ rootPage }) => rootPage);
        if (tables.length === 0) {
            return null;
        }
        return {
            type: "table",
            pageCount: tables.length,
            names: tables.map(({ name, rowCount }) => name + (rowCount >= 0 ? " (" + rowCount + ")" : "")),
            // Internal tables of Android and full-text indexes aren't of much interest.
            firstPage: Math.max(0, tables.findIndex(({ name, rowCount }) => rowCount !== 0 && !/^(sqlite|android)_/.test(name))),
            getPage: (i) => {
                const rows = this.readRows(tables[i], SQLITE_MAX_ROWS), { rowCount } = tables[i];
                return {
                    columns: tables[i].columns.map(({ name }) => name),
                    rows: rows.map((row) => row.map(sqliteFormatValue)),
                    note: rows.length === SQLITE_MAX_ROWS && rowCount !== SQLITE_MAX_ROWS ? "These are the first " + SQLITE_MAX_ROWS + " rows" + (rowCount > 0 ? " of " + rowCount : "") + "." : ""
                };
            }
        };
    }
}

// Prepares a value for display. Pictures become Blobs.
function sqliteFormatValue(value) {
    if (value instanceof Uint8Array) {
        const type = [ [ "image/jpeg", [ 0xFF, 0xD8, 0xFF ] ], [ "image/png", [ 0x89, 0x50, 0x4E, 0x47 ] ], [ "image/gif", [ 0x47, 0x49, 0x46, 0x38 ] ] ].find(([ , signature ]) => signature.every((b, i) => value[i] === b));
        return type && value.length < SQLITE_MAX_IMAGE_SIZE ? new Blob([ value ], { type: type[0] }) : value.length + " bytes" + (value.length > 0 ? ": " + formatHexBytes(value.subarray(0, 65), 64) : "");
    }
    return typeof value === "string" && value.length > SQLITE_MAX_TEXT ? value.substring(0, SQLITE_MAX_TEXT) + "…" : value;
}

/*
 Reads the statement that creates a table. Returns { columns, rowIdColumn, storageOrder }, where rowIdColumn is the index of
 the column that isn't stored with the others, or -1. The storage order is only set if it's different from the columns.
 */
function sqliteParseTable(sql) {
    const result = { columns: [], rowIdColumn: -1, storageOrder: null };
    if (/^\s*CREATE\s+VIRTUAL/i.test(sql)) {
        return result;
    }
    const tokens = sql.match(/--[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|'(?:[^']|'')*'|[(),]|[^\s(),"'`[]+/g) || [];
    const words = tokens.filter((token) => !/^(--|\/\*)/.test(token)), items = [];
    let depth = 0, end = words.length;
    for (let i = 0; i < words.length; i++) {
        if (words[i] === "(" && depth++ === 0) {
            items.push([]);
            continue;
        }
        if (words[i] === ")" && --depth === 0) {
            end = i + 1;
            break;
        }
        if (words[i] === "," && depth === 1) {
            items.push([]);
        } else if (depth > 0) {
            items[items.length - 1].push(words[i]);
        }
    }
    const unquote = (word) => /^["'`[]/.test(word) ? word.slice(1, -1).replace(/(["'`])\1/g, "$1") : word;
    const keys = [];
    let isKeyInline = false;
    items.filter((item) => item.length > 0).forEach((item) => {
        const text = item.join(" ");
        if (/^(CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN)$/i.test(item[0])) {
            const key = /PRIMARY KEY \( (.*?) \)/i.exec(text);
            if (key) {
                keys.push(...key[1].split(" , ").map((name) => unquote(name.split(/ (?:ASC|DESC|COLLATE)\b/i)[0]).toLowerCase()));
            }
            return;
        }
        const stop = item.findIndex((word, i) => i > 0 && /^(CONSTRAINT|PRIMARY|NOT|NULL|UNIQUE|CHECK|DEFAULT|COLLATE|REFERENCES|GENERATED|AS)$/i.test(word));
        const column = { name: unquote(item[0]), type: item.slice(1, stop < 0 ? item.length : stop).join(" ").replace(/ ?([(),]) ?/g, "$1") };
        if (/\bAS \(/i.test(text) && !/\bSTORED$/i.test(text)) {
            // The values of this column are calculated.
            return;
        }
        if (/\bPRIMARY KEY\b/i.test(text)) {
            keys.push(column.name.toLowerCase());
            isKeyInline = !/PRIMARY KEY DESC/i.test(text);
        }
        result.columns.push(column);
    });
    const keyIndexes = keys.map((name) => result.columns.findIndex((column) => column.name.toLowerCase() === name)).filter((index) => index >= 0);
    if (/WITHOUT\s+ROWID/i.test(words.slice(end).join(" "))) {
        result.storageOrder = Array.from(new Set(keyIndexes.concat(result.columns.map((_, i) => i))));
    } else if (keyIndexes.length === 1 && /^INTEGER$/i.test(result.columns[keyIndexes[0]].type) && (isKeyInline || !/PRIMARY KEY DESC/i.test(sql))) {
        result.rowIdColumn = keyIndexes[0];
    }
    return result;
}
