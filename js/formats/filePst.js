/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Mailboxes of Microsoft Outlook: https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-pst

 The file has two trees: one of nodes (folders, messages...), and one of blocks, which hold the data of the nodes. The data of a
 folder or message is a heap with a list of properties.
 */

const PST_ENCRYPTION = [ "None", "Substituted bytes", "Substituted bytes, depending on the position" ];
const PST_NODE_TYPES = { 0x01: "Internal", 0x02: "Folders", 0x03: "Search folders", 0x04: "Messages", 0x05: "Attachments", 0x06: "Search updates", 0x07: "Search criteria", 0x08: "Associated messages", 0x0A: "Contents (index)", 0x0B: "Inbox",
    0x0C: "Outbox", 0x0D: "Tables of folders", 0x0E: "Tables of messages", 0x0F: "Tables of associated messages", 0x10: "Tables of search results", 0x11: "Tables of attachments", 0x12: "Tables of recipients", 0x13: "Search table (index)", 0x1F: "Internal (LTP)" };
const PST_FOLDER = 2, PST_MESSAGE = 4, PST_ATTACHMENT = 5;
const PST_NODE_STORE = 0x21, PST_NODE_ROOT_FOLDER = 0x122;

const PST_MAX_ROWS = 1000;
const PST_MAX_NODES = 2000000;
const PST_MAX_VALUE = 1 << 24;
const PST_MAX_TEXT = 4000;

// Numbers of the properties
const PST_SUBJECT = 0x0037, PST_SUBMIT_TIME = 0x0039, PST_CLASS = 0x001A, PST_SENDER = 0x0C1A, PST_SENDER_ADDRESS = 0x0C1F, PST_DISPLAY_TO = 0x0E04, PST_DELIVERY_TIME = 0x0E06, PST_SIZE = 0x0E08,
    PST_BODY = 0x1000, PST_BODY_HTML = 0x1013, PST_DISPLAY_NAME = 0x3001, PST_FILE_NAME = 0x3704, PST_LONG_FILE_NAME = 0x3707, PST_CODE_PAGE = 0x3FFD, PST_INTERNET_CODE_PAGE = 0x3FDE, PST_PASSWORD = 0x67FF;

// The replacement of each byte for encryption, and another table for the second method, which is its own inverse
const PST_ENCRYPT_TABLE = "QTYTYqghbrv0FswEf2ToXR7yyyp0xV410pVHnpYtmohMfYQ/26wxtkhf9sTYOYvnIzs4jsjB3yWxIKVGYE6c+6rTVlFFfFUAB8krnYWbCaCPrbMPY6uJS9enFVpxZkK/JkprmPrqd1OycAUs/Vk6hn7OBuuCeFfHjUOvtBzUW83i6SdPwwhygM+w7/Uobb4wTTSS1Q48IjLl5PmfwtEKgRLh7pGDduOX5mGKF3mkt9yQelyMAqbKad5QGhGTuVKHWPztHTdJG2rgKTOZvWzZlPNAVG/wxnO41j5lGEQf3WcQ8QwZ7K4DoRR7qQv/+KPAogH3LrwkaHUN/rovtdDaPQ==";
const PST_CYCLIC_TABLE = "FFMPVrPIepzrZUgXFhWfAsxUfIMADQwLomKodtvZ7cfFpNyshXTW0KebrpqWcWbDY5m43XOSjoR9pV7RXZOxV1FQgIlSlE9OCmu8jX9uR0ZBQEQBEcsDP/f04amPPDr5+/AZMIIJLsmdoIZJ7m9NbcQtgTQlhxuIqvwGoRI4/UxCcmQTNyRqdXdD/+a0SzZc5Ng1PUW5LOy3MSspB2ijDml7GJ4hOb4oGlt49SPKKrCvPv4EjOflmDKV0/ZK6Kbq6fPVL3Ag8h8FZ61VEM7N4yc72rrXwibUkR3SHCIz+PrxWu/PkLaLtb3AvwiXHmziYeDGwVmru1jeX99geX6yig==";

function parsePst(reader) {
    const results = new ResultNode("PST structure");
    try {
        const pst = new PstFile(reader), header = results.add("Header");
        header.add("Format", pst.isUnicode ? "Unicode (Outlook 2003 and later)" : "ANSI (Outlook 97 to 2002)");
        header.add("Format version", pst.version);
        header.add("Size", formatNumber(pst.isUnicode ? reader.ulongLeAt(184) : reader.uintLeAt(168)) + " bytes");
        header.add("Encryption", describeEnum(pst.encryption, PST_ENCRYPTION));
        if (pst.version >= 36) {
            reader.addWarning("Files with this version aren't supported.");
            return results;
        }
        pst.readNodes();

        const store = pst.getProperties(PST_NODE_STORE);
        if (store) {
            header.add("Name", store.getText(PST_DISPLAY_NAME));
            header.add("Password", store.getValue(PST_PASSWORD) ? "Yes" : "No");
        }
        const folders = [], visited = new Set();
        const addFolder = (id, parent, path) => {
            if (visited.has(id)) {
                return;
            }
            visited.add(id);
            const properties = pst.getProperties(id), children = pst.children.get(id) || [], messages = children.filter((child) => (child & 0x1F) === PST_MESSAGE);
            const name = (properties && properties.getText(PST_DISPLAY_NAME)) || (id === PST_NODE_ROOT_FOLDER ? "Root" : "(no name)"), fullName = path ? path + "/" + name : name;
            const node = parent.add(name, messages.length === 0 ? undefined : messages.length + (messages.length === 1 ? " message" : " messages"));
            if (messages.length > 0) {
                folders.push({ name: fullName, messages });
            }
            children.filter((child) => (child & 0x1F) === PST_FOLDER && child !== id).forEach((child) => addFolder(child, node, id === PST_NODE_ROOT_FOLDER ? "" : fullName));
        };
        const tree = results.add("Folders");
        addFolder(PST_NODE_ROOT_FOLDER, tree, "");
        // Folders of damaged files can have lost their parents.
        pst.nodes.forEach((node, id) => {
            if ((id & 0x1F) === PST_FOLDER && !visited.has(id) && !pst.nodes.has(node.parent)) {
                addFolder(id, tree, "");
            }
        });
        const types = results.add("Nodes", pst.nodes.size), counts = new Map();
        pst.nodes.forEach((node, id) => counts.set(id & 0x1F, (counts.get(id & 0x1F) || 0) + 1));
        Array.from(counts).sort(([ a ], [ b ]) => a - b).forEach(([ type, count ]) => types.add(PST_NODE_TYPES[type] || "Unknown (" + type + ")", count));
        if (pst.isDamaged) {
            reader.addWarning("Some of the mailbox is damaged or missing.");
        }
        if (folders.length > 0) {
            reader.setContent({
                type: "table", label: "Folder", pageCount: folders.length, names: folders.map(({ name, messages }) => name + " (" + messages.length + ")"),
                getPage: (i) => {
                    const { messages } = folders[i], shown = messages.slice(0, PST_MAX_ROWS);
                    return { columns: [ "Date", "From", "To", "Subject", "Text", "Attachments", "Size", "Type" ], rows: shown.map((id) => pst.readMessage(id)),
                        note: messages.length > shown.length ? "These are the first " + shown.length + " messages of " + messages.length + "." : "" };
                }
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading PST: " + e);
    }
    return results;
}

class PstFile {

    constructor(reader) {
        this.reader = reader;
        this.version = reader.ushortLeAt(10);
        this.isUnicode = this.version >= 23;
        this.encryption = reader.byteAt(this.isUnicode ? 513 : 461);
        this.idSize = this.isUnicode ? 8 : 4;
        // The folders, messages and so on by their number, and the numbers inside each folder
        this.nodes = new Map();
        this.children = new Map();
        this.pages = new Map();
        this.isDamaged = false;
        const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
        this.encryptTable = decode(PST_ENCRYPT_TABLE);
        this.cyclicTable = decode(PST_CYCLIC_TABLE);
        this.decryptTable = new Uint8Array(256);
        this.encryptTable.forEach((value, i) => { this.decryptTable[value] = i; });
    }

    // Identifiers and positions have 32 or 64 bits.
    long(reader, position) {
        return this.isUnicode ? reader.ulongLeAt(position) : reader.uintLeAt(position);
    }

    // Returns the entries of a page of one of the trees.
    readPage(position) {
        const { reader, isUnicode } = this;
        let page = this.pages.get(position);
        if (!page) {
            const info = position + (isUnicode ? 488 : 496), size = reader.byteAt(info + 2), entries = [];
            if (size >= 8) {
                for (let i = 0, count = Math.min(reader.byteAt(info), Math.floor((info - position) / size)); i < count; i++) {
                    entries.push(position + i * size);
                }
            }
            page = { level: reader.byteAt(info + 3), entries };
            if (this.pages.size > 2000) {
                this.pages.clear();
            }
            this.pages.set(position, page);
        }
        return page;
    }

    readNodes() {
        const { reader, idSize } = this, visited = new Set();
        const visit = (position, level) => {
            if (visited.has(position) || position + 512 > reader.length()) {
                this.isDamaged = true;
                return;
            }
            visited.add(position);
            const page = this.readPage(position);
            if (page.level >= level) {
                this.isDamaged = true;
                return;
            }
            for (const entry of page.entries) {
                if (page.level > 0) {
                    visit(this.long(reader, entry + idSize * 2), page.level);
                } else if (this.nodes.size < PST_MAX_NODES) {
                    const id = reader.uintLeAt(entry), parent = reader.uintLeAt(entry + idSize * 3);
                    this.nodes.set(id, { data: this.long(reader, entry + idSize), sub: this.long(reader, entry + idSize * 2), parent });
                    if (parent !== 0) {
                        const list = this.children.get(parent);
                        if (list) {
                            list.push(id);
                        } else {
                            this.children.set(parent, [ id ]);
                        }
                    }
                }
            }
        };
        visit(this.isUnicode ? reader.ulongLeAt(224) : reader.uintLeAt(188), 256);
    }

    // Returns the stored bytes of a block, or null.
    readBlock(id) {
        const { reader, idSize } = this, wanted = id - id % 2;
        let position = this.isUnicode ? reader.ulongLeAt(240) : reader.uintLeAt(196);
        for (let level = 256; position + 512 <= reader.length();) {
            const page = this.readPage(position);
            if (page.level >= level) {
                break;
            }
            level = page.level;
            let found = -1;
            for (const entry of page.entries) {
                const key = this.long(reader, entry), value = key - key % 2;
                if (level > 0 ? value <= wanted : value === wanted) {
                    found = entry;
                }
            }
            if (found < 0) {
                break;
            }
            if (level === 0) {
                const start = this.long(reader, found + idSize), size = reader.ushortLeAt(found + idSize * 2);
                if (start + size > reader.length()) {
                    break;
                }
                const bytes = reader.bytesAt(start, size).slice();
                // Blocks with lists of others aren't encrypted.
                return id % 4 >= 2 ? bytes : this.decrypt(bytes, id);
            }
            position = this.long(reader, found + idSize * 2);
        }
        this.isDamaged = true;
        return null;
    }

    decrypt(bytes, id) {
        const { encryptTable, decryptTable, cyclicTable } = this;
        if (this.encryption === 1) {
            for (let i = 0; i < bytes.length; i++) {
                bytes[i] = decryptTable[bytes[i]];
            }
        } else if (this.encryption === 2) {
            const key = id % 0x100000000;
            let word = (key ^ key >>> 16) & 0xFFFF;
            for (let i = 0; i < bytes.length; i++) {
                const low = word & 0xFF, high = word >> 8;
                bytes[i] = decryptTable[cyclicTable[encryptTable[bytes[i] + low & 0xFF] + high & 0xFF] - high & 0xFF] - low;
                word = word + 1 & 0xFFFF;
            }
        }
        return bytes;
    }

    // Returns the blocks with the data of a node. Large ones have one or two levels of lists.
    readData(id, limit = PST_MAX_VALUE, depth = 0) {
        const bytes = id === 0 ? null : this.readBlock(id), blocks = [];
        if (!bytes) {
            return blocks;
        }
        if (id % 4 < 2) {
            return [ bytes ];
        }
        const reader = new DataReader(bytes);
        for (let i = 0, total = 0, count = reader.ushortLeAt(2); i < count && total < limit && depth < 3; i++) {
            for (const block of this.readData(this.long(reader, 8 + i * this.idSize), limit - total, depth + 1)) {
                blocks.push(block);
                total += block.length;
            }
        }
        return blocks;
    }

    // Returns the nodes inside a node, for attachments and large values.
    readSubNodes(id, result = new Map(), depth = 0) {
        const bytes = id === 0 ? null : this.readBlock(id), { idSize } = this;
        if (!bytes || bytes[0] !== 2 || depth > 3) {
            return result;
        }
        const reader = new DataReader(bytes), isLeaf = bytes[1] === 0, size = idSize * (isLeaf ? 3 : 2), start = this.isUnicode ? 8 : 4;
        for (let i = 0; i < reader.ushortLeAt(2); i++) {
            const entry = start + i * size;
            if (isLeaf) {
                result.set(reader.uintLeAt(entry), { data: this.long(reader, entry + idSize), sub: this.long(reader, entry + idSize * 2) });
            } else {
                this.readSubNodes(this.long(reader, entry + idSize), result, depth + 1);
            }
        }
        return result;
    }

    getProperties(id) {
        const node = this.nodes.get(id);
        try {
            return node ? new PstProperties(this, node) : null;
        } catch (e) {
            this.isDamaged = true;
            return null;
        }
    }

    readMessage(id) {
        const properties = this.getProperties(id);
        if (!properties) {
            return [ null, null, null, "(damaged)", null, null, null, null ];
        }
        const attachments = [];
        properties.getSubNodes().forEach((node, subId) => {
            if ((subId & 0x1F) === PST_ATTACHMENT) {
                try {
                    const attachment = new PstProperties(this, node, properties.encoding);
                    attachments.push(attachment.getText(PST_LONG_FILE_NAME) || attachment.getText(PST_FILE_NAME) || attachment.getText(PST_DISPLAY_NAME) || "(no name)");
                } catch (e) {
                    this.isDamaged = true;
                }
            }
        });
        const sender = properties.getText(PST_SENDER), address = properties.getText(PST_SENDER_ADDRESS), time = properties.getValue(PST_SUBMIT_TIME) || properties.getValue(PST_DELIVERY_TIME);
        const text = properties.getText(PST_BODY) || pstRemoveTags(properties.getText(PST_BODY_HTML));
        return [
            time || null, sender + (address.includes("@") && address !== sender ? (sender ? " <" + address + ">" : address) : "") || null, properties.getText(PST_DISPLAY_TO) || null,
            // Subjects can start with a mark and the length of the prefix, such as "RE: ".
            properties.getText(PST_SUBJECT).replace(/^\x01[^]/, "") || null,
            (text.length > PST_MAX_TEXT ? text.substring(0, PST_MAX_TEXT) + "…" : text).trim() || null,
            attachments.join("\n") || null, properties.getValue(PST_SIZE), properties.getText(PST_CLASS) || null
        ];
    }
}

function pstRemoveTags(html) {
    const entities = { nbsp: " ", lt: "<", gt: ">", quot: "\"", amp: "&" };
    return html.replace(/<(style|script|head)\b[^]*?<\/\1>/gi, "").replace(/\s+/g, " ").replace(/<(br|\/p|\/div|\/tr)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&(\w+);/g, (match, name) => entities[name] || match).replace(/&#(\d{1,6});/g, (match, code) => String.fromCharCode(code));
}

// The properties of a node: a heap that contains a tree of numbers and values
class PstProperties {

    constructor(pst, node, encoding) {
        this.pst = pst;
        this.node = node;
        this.subNodes = null;
        this.values = new Map();
        this.blocks = pst.readData(node.data).map((bytes) => new DataReader(bytes));
        const { blocks } = this;
        if (blocks.length === 0 || blocks[0].byteAt(2) !== 0xEC || blocks[0].byteAt(3) !== 0xBC) {
            throw new Error("There are no properties.");
        }
        const header = this.getHeapItem(blocks[0].uintLeAt(4));
        const visit = (id, level) => {
            const item = this.getHeapItem(id), size = level > 0 ? 6 : 8;
            for (let p = 0; item && p + size <= item.length(); p += size) {
                if (level > 0) {
                    visit(item.uintLeAt(p + 2), level - 1);
                } else {
                    this.values.set(item.ushortLeAt(p), { type: item.ushortLeAt(p + 2), value: item.uintLeAt(p + 4), bytes: item.bytesAt(p + 4, 4) });
                }
            }
        };
        if (header && header.byteAt(0) === 0xB5) {
            visit(header.uintLeAt(4), Math.min(header.byteAt(3), 3));
        }
        const codePage = this.getValue(PST_CODE_PAGE) || this.getValue(PST_INTERNET_CODE_PAGE);
        this.encoding = codePage === 65001 ? "utf-8" : codePage >= 1250 && codePage <= 1258 ? "windows-" + codePage : { 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5" }[codePage] || encoding || "windows-1252";
    }

    getSubNodes() {
        return this.subNodes || (this.subNodes = this.pst.readSubNodes(this.node.sub));
    }

    getHeapItem(id) {
        const block = this.blocks[id >>> 16], index = id >>> 5 & 0x7FF;
        if (id === 0 || !block || index === 0) {
            return null;
        }
        const map = block.ushortLeAt(0);
        if (index > block.ushortLeAt(map)) {
            return null;
        }
        const start = block.ushortLeAt(map + 2 + index * 2), end = block.ushortLeAt(map + 4 + index * 2);
        return end > start ? block.subReader(start, end - start) : null;
    }

    getBytes(id) {
        const property = this.values.get(id);
        if (!property || property.value === 0) {
            return new Uint8Array(0);
        }
        // Values are either in the heap or in a node of their own.
        if ((property.value & 0x1F) === 0) {
            const item = this.getHeapItem(property.value);
            return item ? item.bytesAt(0) : new Uint8Array(0);
        }
        const node = this.getSubNodes().get(property.value), blocks = node ? this.pst.readData(node.data) : [], result = new Uint8Array(blocks.reduce((sum, block) => sum + block.length, 0));
        blocks.reduce((position, block) => {
            result.set(block, position);
            return position + block.length;
        }, 0);
        return result;
    }

    // Returns the value of a number, a logical value or a date, or null.
    getValue(id) {
        const property = this.values.get(id);
        switch (property && property.type) {
            case 0x02:
                return property.value << 16 >> 16;
            case 0x03:
                return property.value | 0;
            case 0x0B:
                return (property.value & 0xFF) !== 0;
            case 0x40: {
                const bytes = this.getBytes(id), time = bytes.length === 8 ? new DataReader(bytes).ulongLeAt(0) : 0;
                return time > 0 ? formatDate(time / 10000 - 11644473600000).replace(/ UTC$/, "") : null;
            }
        }
        return null;
    }

    getText(id) {
        const property = this.values.get(id);
        if (!property || ![ 0x1E, 0x1F, 0x102 ].includes(property.type)) {
            return "";
        }
        try {
            return decodeString(this.getBytes(id), property.type === 0x1F ? "utf-16le" : this.encoding).replace(/\0+$/, "");
        } catch (e) {
            this.pst.isDamaged = true;
            return "";
        }
    }
}
