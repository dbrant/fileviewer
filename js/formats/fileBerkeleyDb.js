/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Berkeley DB, whose files store pairs of keys and values. The wallets of Bitcoin Core are the best-known use of it.

const BDB_BTREE_MAGIC = 0x053162, BDB_HASH_MAGIC = 0x061561, BDB_QUEUE_MAGIC = 0x042253;
const BDB_TYPES = { [BDB_BTREE_MAGIC]: "B-tree", [BDB_HASH_MAGIC]: "Hash", [BDB_QUEUE_MAGIC]: "Queue" };
const BDB_FLAGS = { 1: "duplicate keys", 2: "record numbers", 4: "record numbers instead of keys", 8: "fixed-length records", 16: "renumbered records", 32: "several databases", 64: "sorted duplicates" };
const BDB_PAGE_TYPES = { 0: "Unused", 1: "Duplicates", 2: "Hash (unsorted)", 3: "B-tree, inner", 4: "Record numbers, inner", 5: "B-tree, leaf", 6: "Record numbers, leaf", 7: "Overflow", 8: "Hash metadata", 9: "B-tree metadata", 10: "Queue metadata",
    11: "Queue data", 12: "Duplicates, leaf", 13: "Hash" };
const BDB_LEAF = 5, BDB_INNER = 3;
const BDB_ITEM_DATA = 1, BDB_ITEM_OVERFLOW = 3;
const BDB_HEADER_SIZE = 26;
const BDB_MAX_ROWS = 1000, BDB_MAX_ITEMS = 1000000, BDB_MAX_VALUE = 1 << 20;

// Types of records in a wallet
const BDB_WALLET_KEYS = { "name": "Labels of addresses", "tx": "Transactions", "key": "Keys", "wkey": "Keys", "ckey": "Encrypted keys", "mkey": "Master keys", "keymeta": "Details of keys", "pool": "Keys that aren't used yet", "defaultkey": "Default key", "version": "Version",
    "minversion": "Minimum version", "bestblock": "Last known block", "bestblock_nomerkle": "Last known block", "orderposnext": "Next position in the order", "purpose": "Purposes of addresses", "destdata": "Data of addresses", "hdchain": "Hierarchical key chain",
    "cscript": "Scripts", "watchs": "Watched scripts", "watchmeta": "Details of watched scripts", "acc": "Accounts", "acentry": "Accounting entries", "setting": "Settings", "flags": "Flags" };

function parseBerkeleyDb(reader) {
    const results = new ResultNode("Berkeley DB structure");
    try {
        const database = new BerkeleyDb(reader), header = results.add("Header");
        header.add("Type", BDB_TYPES[database.magic]);
        header.add("Format version", database.uint(16));
        header.add("Byte order", database.little ? "Little-endian" : "Big-endian");
        header.add("Page size", database.pageSize + " bytes");
        header.add("Pages", database.pageCount);
        header.add("Encrypted", reader.byteAt(24) ? "Yes" : "No");
        header.add("Flags", describeFlags(database.uint(48), BDB_FLAGS));
        header.add("File ID", formatHexBytes(reader.bytesAt(52, 20)).replace(/ /g, ""));
        const pages = results.add("Pages"), counts = new Map();
        for (let i = 0; i < Math.min(database.pageCount, 100000); i++) {
            const type = reader.byteAt(i * database.pageSize + 25);
            counts.set(type, (counts.get(type) || 0) + 1);
        }
        Array.from(counts).sort(([ a ], [ b ]) => a - b).forEach(([ type, count ]) => pages.add(BDB_PAGE_TYPES[type] || "Unknown (" + type + ")", count));
        if (database.magic !== BDB_BTREE_MAGIC) {
            reader.addWarning("The contents of this type of database aren't supported.");
            return results;
        }

        const databases = [];
        if (database.uint(48) & 32) {
            // The main one is a list of the others, and the first page of each.
            database.readItems(0).forEach(([ key, value ]) => {
                databases.push({ name: decodeText(key), page: new DataReader(value).uintBeAt(0) });
            });
        } else {
            databases.push({ name: "main", page: 0 });
        }
        databases.forEach((item) => {
            // The byte order of the page number isn't always the same.
            item.page = item.page < database.pageCount ? item.page : new DataReader(new Uint8Array(new Uint32Array([ item.page ]).buffer)).uintBeAt(0);
            item.items = database.readItems(item.page);
        });
        const list = results.add("Databases", databases.length);
        databases.forEach((item) => {
            const { name, items } = item, node = list.add(name, items.length + (items.length === 1 ? " record" : " records")), groups = new Map();
            item.isWallet = items.length > 0 && items.every(([ key ]) => bdbReadName(key) !== "") && items.some(([ key ]) => [ "version", "minversion", "key", "ckey" ].includes(bdbReadName(key)));
            if (item.isWallet) {
                reader.setFormatDetails({ name: "Wallet", description: "Bitcoin Core wallet.", extensions: [ "dat" ], wikiTitle: "Bitcoin Core", archiveTitle: "Berkeley DB" });
                items.forEach(([ key ]) => {
                    const type = bdbReadName(key);
                    groups.set(type, (groups.get(type) || 0) + 1);
                });
                groups.forEach((count, type) => node.add(type + (BDB_WALLET_KEYS[type] ? " (" + BDB_WALLET_KEYS[type] + ")" : ""), count));
            }
        });
        if (database.isDamaged) {
            reader.addWarning("Some of the database is damaged or missing.");
        }
        if (databases.length > 0) {
            reader.setContent({
                type: "table", label: "Database", pageCount: databases.length, names: databases.map(({ name, items }) => name + " (" + items.length + ")"),
                getPage: (i) => {
                    const { items, isWallet } = databases[i], rows = items.slice(0, BDB_MAX_ROWS);
                    return {
                        columns: isWallet ? [ "Type", "Key", "Value" ] : [ "Key", "Value" ],
                        rows: rows.map(([ key, value ]) => {
                            const type = isWallet ? bdbReadName(key) : "";
                            return isWallet ? [ type, bdbFormat(key.subarray(type.length + 1)), bdbFormat(value) ] : [ bdbFormat(key), bdbFormat(value) ];
                        }),
                        note: items.length > rows.length ? "These are the first " + rows.length + " rows of " + items.length + "." : ""
                    };
                }
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading Berkeley DB: " + e);
    }
    return results;
}

// Keys in wallets start with a name and its length.
function bdbReadName(key) {
    const name = decodeString(key.subarray(1, key[0] + 1));
    return key[0] > 0 && name.length === key[0] && /^[a-z_]+$/.test(name) ? name : "";
}

function bdbFormat(bytes) {
    if (bytes.length === 0) {
        return null;
    }
    // Texts can have their length in front of them.
    const text = bytes[0] === bytes.length - 1 ? bytes.subarray(1) : bytes;
    return text.length > 1 && text.every((b) => b >= 32 && b < 127) ? decodeString(text) : (bytes.length > 64 ? bytes.length + " bytes: " : "") + formatHexBytes(bytes.subarray(0, 65), 64);
}

class BerkeleyDb {

    constructor(reader) {
        this.reader = reader;
        this.little = [ BDB_BTREE_MAGIC, BDB_HASH_MAGIC, BDB_QUEUE_MAGIC ].includes(reader.uintLeAt(12));
        this.magic = this.uint(12);
        this.pageSize = this.uint(20);
        if (this.pageSize < 512 || this.pageSize > 65536) {
            throw new Error("The page size is invalid.");
        }
        this.pageCount = Math.ceil(reader.length() / this.pageSize);
        this.isDamaged = false;
    }

    uint(position) {
        return this.reader.uintAt(position, this.little);
    }

    ushort(position) {
        return this.reader.ushortAt(position, this.little);
    }

    // Returns the pairs of keys and values of the database with the given metadata page.
    readItems(metadataPage) {
        const items = [], visited = new Set();
        const visit = (page) => {
            const start = page * this.pageSize;
            if (page === 0 || page >= this.pageCount || visited.has(page)) {
                this.isDamaged = true;
                return;
            }
            visited.add(page);
            const count = Math.min(this.ushort(start + 20), this.pageSize >> 1), type = this.reader.byteAt(start + 25);
            const getItem = (i) => start + this.ushort(start + BDB_HEADER_SIZE + i * 2);
            if (type === BDB_INNER) {
                for (let i = 0; i < count; i++) {
                    visit(this.uint(getItem(i) + 4));
                }
            } else if (type === BDB_LEAF) {
                for (let i = 0; i + 1 < count && items.length < BDB_MAX_ITEMS; i += 2) {
                    // Deleted items have the highest bit set.
                    if (!(this.reader.byteAt(getItem(i + 1) + 2) & 0x80)) {
                        items.push([ this.readItem(getItem(i)), this.readItem(getItem(i + 1)) ]);
                    }
                }
            }
        };
        try {
            visit(this.uint(metadataPage * this.pageSize + 88));
        } catch (e) {
            this.isDamaged = true;
        }
        return items;
    }

    readItem(position) {
        const { reader } = this, type = reader.byteAt(position + 2) & 0x7F;
        if (type === BDB_ITEM_DATA) {
            return reader.bytesAt(position + 3, this.ushort(position)).slice();
        }
        if (type !== BDB_ITEM_OVERFLOW) {
            return new Uint8Array(0);
        }
        // Large items have a list of pages of their own.
        const size = Math.min(this.uint(position + 8), BDB_MAX_VALUE), result = new Uint8Array(size);
        let page = this.uint(position + 4), filled = 0;
        while (page > 0 && page < this.pageCount && filled < size) {
            const start = page * this.pageSize, part = reader.bytesAt(start + BDB_HEADER_SIZE, Math.min(this.ushort(start + 22), size - filled));
            result.set(part, filled);
            filled += part.length;
            page = part.length > 0 ? this.uint(start + 16) : 0;
        }
        return result;
    }
}
