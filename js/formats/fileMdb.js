/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Databases of Microsoft Access, which are based on the Jet engine. The format isn't published, but it was worked out by
 the MDB Tools project: https://github.com/mdbtools/mdbtools/blob/dev/HACKING.md

 The file consists of pages. The definition of a table is on one or more pages, and its rows are on other pages that refer
 to it. The list of all tables is in a table itself, whose definition is always on page 2.
 */

const MDB_VERSIONS = { 0: "Access 97 (Jet 3)", 1: "Access 2000 to 2003 (Jet 4)", 2: "Access 2007 (ACE 12)", 3: "Access 2010 (ACE 14)", 4: "Access 2013 (ACE 15)", 5: "Access 2016 (ACE 16)", 6: "Access 2019 (ACE 17)" };
const MDB_TYPES = { 1: "Yes or no", 2: "Byte", 3: "Integer", 4: "Long integer", 5: "Currency", 6: "Single", 7: "Double", 8: "Date and time", 9: "Binary", 10: "Text", 11: "OLE object", 12: "Memo", 15: "GUID", 16: "Decimal", 18: "Complex", 19: "Large number" };
const MDB_OBJECT_TYPES = { 1: "Tables", 2: "Databases", 3: "Folders", 4: "Linked tables (ODBC)", 5: "Queries", 6: "Linked tables", 8: "Relationships", "-32768": "Forms", "-32766": "Macros", "-32764": "Reports", "-32761": "Modules", "-32757": "Database documents",
    "-32775": "Modules", "-32756": "Data access pages" };
const MDB_TYPE_TABLE = 1;
const MDB_PAGE_DATA = 1, MDB_PAGE_DEFINITION = 2;
const MDB_CATALOG_PAGE = 2;
const MDB_SYSTEM_FLAGS = 0x80000002;

const MDB_MAX_ROWS = 1000;
const MDB_MAX_TEXT = 2000;
const MDB_MAX_PAGES = 1 << 18;

// Days from the end of 1899, which dates are relative to, until 1970
const MDB_EPOCH_DAY = 25569;

// Positions of the values in the definition of a table and its columns, which differ between the two generations
const MDB_LAYOUTS = {
    jet3: { pageSize: 2048, rowCount: 12, variableCount: 23, columnCount: 25, indexCount: 31, indexes: 43, indexSize: 8, columnSize: 18, number: 1, variableIndex: 3, flags: 13, fixedOffset: 14, size: 16, pageRowCount: 8 },
    jet4: { pageSize: 4096, rowCount: 16, variableCount: 43, columnCount: 45, indexCount: 51, indexes: 63, indexSize: 12, columnSize: 25, number: 5, variableIndex: 7, flags: 15, fixedOffset: 21, size: 23, pageRowCount: 12 }
};

function parseMdb(reader) {
    const results = new ResultNode("MDB structure");
    try {
        const version = reader.byteAt(20);
        results.add("Version", MDB_VERSIONS[version] || "Unknown (" + version + ")");
        const database = new MdbDatabase(reader, version);
        results.add("Page size", database.layout.pageSize + " bytes");
        results.add("Pages", database.pageCount);
        if (reader.byteAt(database.layout.pageSize * MDB_CATALOG_PAGE) !== MDB_PAGE_DEFINITION) {
            reader.addWarning("This database is encrypted.");
            return results;
        }
        database.readCatalog();
        const { tables, objects } = database, parent = results.add("Tables", tables.length);
        addLimited(parent, tables.length, (i) => {
            const { name, columns, rowCount } = tables[i], node = parent.add(name, rowCount + (rowCount === 1 ? " row" : " rows"));
            columns.forEach((column) => node.add(column.name, (MDB_TYPES[column.type] || "Unknown (" + column.type + ")") + (column.type === 10 ? ", up to " + column.size / (database.isJet3 ? 1 : 2) + " characters" : "")
                + (column.flags & 4 ? ", automatic number" : "")));
        });
        const groups = new Map();
        objects.filter(({ type, isSystem }) => type !== MDB_TYPE_TABLE && !isSystem).forEach(({ type, name }) => groups.set(type, (groups.get(type) || []).concat(name)));
        groups.forEach((names, type) => {
            if (![ 2, 3, -32757 ].includes(type)) {
                const node = results.add(MDB_OBJECT_TYPES[type] || "Objects of type " + type, names.length);
                addLimited(node, names.length, (i) => { node.add(names[i]); });
            }
        });
        const system = objects.filter(({ type, isSystem }) => type === MDB_TYPE_TABLE && isSystem);
        const node = results.add("System tables", system.length);
        system.forEach(({ name }) => node.add(name));
        if (database.isDamaged) {
            reader.addWarning("Some of the database is damaged or missing.");
        }
        if (tables.length > 0) {
            reader.setContent({
                type: "table", pageCount: tables.length, names: tables.map(({ name, rowCount }) => name + " (" + rowCount + ")"), firstPage: Math.max(0, tables.findIndex(({ rowCount }) => rowCount > 0)),
                getPage: (i) => {
                    const { columns, rowCount } = tables[i], rows = database.readRows(tables[i], MDB_MAX_ROWS);
                    return { columns: columns.map(({ name }) => name), rows, note: rows.length === MDB_MAX_ROWS && rowCount > MDB_MAX_ROWS ? "These are the first " + MDB_MAX_ROWS + " rows of " + rowCount + "." : "" };
                }
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading MDB: " + e);
    }
    return results;
}

class MdbDatabase {

    constructor(reader, version) {
        this.reader = reader;
        this.isJet3 = version === 0;
        this.layout = this.isJet3 ? MDB_LAYOUTS.jet3 : MDB_LAYOUTS.jet4;
        this.pageCount = Math.floor(reader.length() / this.layout.pageSize);
        this.isDamaged = false;
        this.objects = [];
        this.tables = [];
        // The numbers of the data pages of each table
        this.dataPages = new Map();
    }

    readCatalog() {
        const { reader, layout } = this;
        for (let page = 1; page < Math.min(this.pageCount, MDB_MAX_PAGES); page++) {
            const start = page * layout.pageSize;
            if (reader.byteAt(start) === MDB_PAGE_DATA) {
                const table = reader.uintLeAt(start + 4), pages = this.dataPages.get(table);
                if (pages) {
                    pages.push(page);
                } else {
                    this.dataPages.set(table, [ page ]);
                }
            }
        }
        const catalog = this.readDefinition(MDB_CATALOG_PAGE), indexes = [ "Id", "Name", "Type", "Flags" ].map((name) => catalog.columns.findIndex((column) => column.name === name));
        this.readRows(catalog, 100000).forEach((row) => {
            const [ id, name, type, flags ] = indexes.map((index) => row[index]);
            this.objects.push({ id, name, type, isSystem: (flags & MDB_SYSTEM_FLAGS) !== 0 });
        });
        this.objects.filter(({ type, isSystem }) => type === MDB_TYPE_TABLE && !isSystem).forEach(({ id, name }) => {
            try {
                this.tables.push(Object.assign(this.readDefinition(id & 0xFFFFFF), { name }));
            } catch (e) {
                this.isDamaged = true;
            }
        });
    }

    readDefinition(page) {
        const { layout, isJet3 } = this, bytes = this.joinPages(page), reader = new DataReader(bytes);
        const columnCount = reader.ushortLeAt(layout.columnCount), columns = [];
        let position = layout.indexes + reader.uintLeAt(layout.indexCount) * layout.indexSize;
        for (let i = 0; i < columnCount; i++, position += layout.columnSize) {
            columns.push({ type: reader.byteAt(position), number: reader.ushortLeAt(position + layout.number), variableIndex: reader.ushortLeAt(position + layout.variableIndex), flags: reader.byteAt(position + layout.flags),
                fixedOffset: reader.ushortLeAt(position + layout.fixedOffset), size: reader.ushortLeAt(position + layout.size), scale: reader.byteAt(position + (isJet3 ? 10 : 12)) });
        }
        for (const column of columns) {
            const size = isJet3 ? reader.byteAt(position) : reader.ushortLeAt(position);
            position += isJet3 ? 1 : 2;
            column.name = reader.getStringAt(position, size, isJet3 ? "windows-1252" : "utf-16le");
            position += size;
        }
        columns.sort((a, b) => a.number - b.number);
        return { page, rowCount: reader.uintLeAt(layout.rowCount), columns };
    }

    // Large definitions continue on other pages.
    joinPages(page) {
        const { reader, layout } = this, parts = [], visited = new Set();
        while (page !== 0 && !visited.has(page)) {
            const start = page * layout.pageSize;
            visited.add(page);
            if (page >= this.pageCount || reader.byteAt(start) !== MDB_PAGE_DEFINITION) {
                throw new Error("The definition of a table is missing.");
            }
            parts.push(reader.bytesAt(start + (parts.length > 0 ? 8 : 0), layout.pageSize - (parts.length > 0 ? 8 : 0)).slice());
            page = reader.uintLeAt(start + 4);
        }
        const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
        parts.reduce((position, part) => {
            result.set(part, position);
            return position + part.length;
        }, 0);
        return result;
    }

    // Returns the range of a row within the file, or null if there is none. Rows are stored from the end of the page.
    getRowRange(page, index) {
        const { reader, layout } = this, start = page * layout.pageSize, table = start + layout.pageRowCount;
        if (page >= this.pageCount || index >= reader.ushortLeAt(table)) {
            return null;
        }
        const entry = reader.ushortLeAt(table + 2 + index * 2), offset = entry & 0x1FFF, end = index === 0 ? layout.pageSize : reader.ushortLeAt(table + index * 2) & 0x1FFF;
        return offset >= end ? null : { start: start + offset, size: end - offset, isDeleted: (entry & 0x8000) !== 0, isReference: (entry & 0x4000) !== 0 };
    }

    readRows(table, limit) {
        const { reader, layout } = this, rows = [];
        for (const page of this.dataPages.get(table.page) || []) {
            const count = Math.min(reader.ushortLeAt(page * layout.pageSize + layout.pageRowCount), layout.pageSize / 2);
            for (let i = 0; i < count && rows.length < limit; i++) {
                let range = this.getRowRange(page, i);
                if (!range || range.isDeleted) {
                    continue;
                }
                if (range.isReference) {
                    // The row was moved to another page when it became larger.
                    range = this.getRowRange(reader.uintLeAt(range.start) >>> 8, reader.byteAt(range.start));
                    if (!range) {
                        continue;
                    }
                }
                try {
                    rows.push(this.readRow(table, reader.bytesAt(range.start, range.size)));
                } catch (e) {
                    this.isDamaged = true;
                }
            }
        }
        return rows;
    }

    // A row starts with the columns of a fixed size, followed by the others, a list of their positions, and a bit for each column
    // that tells if it has a value.
    readRow(table, bytes) {
        const { isJet3 } = this, reader = new DataReader(bytes), headerSize = isJet3 ? 1 : 2, columnCount = isJet3 ? bytes[0] : reader.ushortLeAt(0), maskStart = bytes.length - ((columnCount + 7) >> 3), offsets = [];
        if (table.columns.some(({ flags }) => !(flags & 1))) {
            const variableCount = isJet3 ? reader.byteAt(maskStart - 1) : reader.ushortLeAt(maskStart - 2);
            if (isJet3) {
                // Positions have only 8 bits. After them is a list of the columns where they start again from 0.
                let jumpCount = Math.floor((bytes.length - 1) / 256);
                const end = maskStart - 2 - jumpCount;
                if (Math.floor((end - variableCount) / 256) < jumpCount) {
                    jumpCount--;
                }
                for (let i = 0, jumps = 0; i <= variableCount; i++) {
                    while (jumps < jumpCount && i === reader.byteAt(maskStart - 2 - jumps)) {
                        jumps++;
                    }
                    offsets.push(reader.byteAt(end - i) + jumps * 256);
                }
            } else {
                for (let i = 0; i <= variableCount; i++) {
                    offsets.push(reader.ushortLeAt(maskStart - 4 - i * 2));
                }
            }
        }
        return table.columns.map((column) => {
            const { number, type, flags, fixedOffset, size, variableIndex } = column;
            const hasValue = number < columnCount && (bytes[maskStart + (number >> 3)] >> (number & 7) & 1) !== 0;
            if (type === 1) {
                return hasValue ? "Yes" : "No";
            }
            if (!hasValue) {
                return null;
            }
            const isFixed = (flags & 1) !== 0, start = isFixed ? headerSize + fixedOffset : offsets[variableIndex], length = isFixed ? size : offsets[variableIndex + 1] - start;
            return length > 0 || isFixed ? this.readValue(column, reader.subReader(start, length)) : "";
        });
    }

    readValue({ type, scale }, reader) {
        switch (type) {
            case 2:
                return reader.byteAt(0);
            case 3:
                return reader.shortLeAt(0);
            case 4:
                return reader.intLeAt(0);
            case 5:
                return Number(reader.viewAt(0, 8).getBigInt64(0, true)) / 10000;
            case 6:
                return Number(reader.floatLeAt(0).toPrecision(7));
            case 7:
                return reader.doubleLeAt(0);
            case 8: {
                // Times before the start count forward from the start of the day.
                const value = reader.doubleLeAt(0), days = Math.trunc(value), time = Math.round((days + Math.abs(value - days) - MDB_EPOCH_DAY) * 86400) * 1000;
                const text = formatDate(time).replace(/ UTC$/, "");
                return days === 0 && value !== 0 ? text.substring(11) : text.replace(/ 00:00:00$/, "");
            }
            case 10:
                return this.decodeText(reader.bytesAt(0));
            case 11:
            case 12: {
                const bytes = this.readLongValue(reader);
                if (type === 11) {
                    return bytes.length + " bytes: " + formatHexBytes(bytes.subarray(0, 33), 32);
                }
                const text = this.decodeText(bytes);
                return text.length > MDB_MAX_TEXT ? text.substring(0, MDB_MAX_TEXT) + "…" : text;
            }
            case 15:
                return "{" + formatGuid(reader, 0) + "}";
            case 16: {
                // A sign, and four parts of 32 bits, starting from the highest
                let value = 0n;
                for (let i = 0; i < 4; i++) {
                    value = value << 32n | BigInt(reader.uintLeAt(1 + i * 4));
                }
                return (reader.byteAt(0) & 0x80 ? -1 : 1) * Number(value) / 10 ** Math.min(28, scale);
            }
            case 19:
                return reader.longLeAt(0);
        }
        return formatHexBytes(reader.bytesAt(0), 32);
    }

    // Long texts and objects are either with the row, or in rows of other pages.
    readLongValue(reader) {
        const header = reader.uintLeAt(0), size = header & 0x3FFFFFFF;
        if (header & 0x80000000) {
            return reader.bytesAt(12, Math.min(size, reader.length() - 12));
        }
        const parts = [], isSingle = (header & 0x40000000) !== 0, limit = Math.min(size, 1 << 24);
        let pointer = reader.uintLeAt(4), total = 0;
        while (pointer !== 0 && total < limit) {
            const range = this.getRowRange(pointer >>> 8, pointer & 0xFF), skipped = isSingle ? 0 : 4;
            if (!range || range.size <= skipped) {
                break;
            }
            parts.push(this.reader.bytesAt(range.start + skipped, range.size - skipped).slice());
            total += range.size - skipped;
            pointer = isSingle ? 0 : this.reader.uintLeAt(range.start);
        }
        const result = new Uint8Array(total);
        parts.reduce((position, part) => {
            result.set(part, position);
            return position + part.length;
        }, 0);
        return result.subarray(0, Math.min(size, total));
    }

    decodeText(bytes) {
        if (this.isJet3) {
            return decodeString(bytes);
        }
        if (bytes[0] !== 0xFF || bytes[1] !== 0xFE) {
            return decodeString(bytes, "utf-16le");
        }
        // Only the lower half of each character is stored. A zero switches this off, and on again.
        let text = "", isCompressed = true;
        for (let i = 2; i < bytes.length;) {
            if (bytes[i] === 0 && (isCompressed || bytes[i + 1] !== 0 || i + 1 >= bytes.length)) {
                isCompressed = !isCompressed;
                i++;
            } else if (isCompressed) {
                text += String.fromCharCode(bytes[i++]);
            } else {
                text += String.fromCharCode(bytes[i] | bytes[i + 1] << 8);
                i += 2;
            }
        }
        return text;
    }
}
