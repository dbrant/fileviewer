/*
 Copyright (c) 2016 Dmitry Brant.
 http://dmitrybrant.com

 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at

 http://www.apache.org/licenses/LICENSE-2.0

 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License.
 */

const OLE_STORAGE = 1, OLE_STREAM = 2, OLE_ROOT = 5;
const OLE_MAX_SECTOR = 0xFFFFFFFA;
const OLE_MAX_DEPTH = 32;

// Formats that can be recognized by the names of the streams, or by the identifier of the
// program in the root entry
const OLE_FILE_TYPES = [
    { type: "FlashPix image", extension: "FPX", names: [ "\x05Image Contents" ], addContent: (node, file, reader) => fpxAddImages(node, file, reader) },
    { type: "Microsoft Fax document", extension: "AWD", names: [ "Documents", "Persistent Information" ],
        addContent: (node, file, reader) => awdAddDocuments(node, file, reader) },
    { type: "Microsoft Word (2003 and older) document", extension: "DOC", names: [ "WordDocument" ] },
    { type: "Microsoft Excel (2003 and older) spreadsheet", extension: "XLS", names: [ "Workbook" ] },
    { type: "Microsoft Excel 5.0 or 95 spreadsheet", extension: "XLS", names: [ "Book" ] },
    { type: "Microsoft PowerPoint (2003 and older) presentation", extension: "PPT", names: [ /PowerPoint/ ] },
    { type: "Microsoft PowerPoint 95 presentation", extension: "PPT", names: [ "PP40" ] },
    { type: "Microsoft Visio (2010 and older) drawing", extension: "VSD", names: [ /Visio/ ] },
    { type: "Microsoft Outlook message", extension: "MSG", names: [ "__properties_version1.0" ] },
    { type: "Microsoft Publisher document", extension: "PUB", names: [ "Quill" ] },
    { type: "Microsoft Publisher document", extension: "PUB", names: [ "Escher" ] },
    { type: "Microsoft Project document", extension: "MPP", names: [ /^\s*(114|   1\d)$/, "Props" ] },
    { type: "Windows Installer package", extension: "MSI", classId: /^000C108[46]-/ },
    { type: "Windows thumbnail cache", extension: "DB", names: [ "Catalog" ] },
    { type: "Encrypted Microsoft Office document", extension: "DOCX", names: [ "EncryptedPackage" ] },
    { type: "Revit drawing", extension: "RVT", names: [ /Revit/ ] },
    { type: "FlexiSign document", extension: "FS", names: [ /FlexiSIGN/ ] },
    { type: "Crystal Reports document", extension: "RPT", names: [ "QESession" ] },
    { type: "Microsoft Works document", extension: "WPS", names: [ "CONTENTS" ] },
    { type: "Adobe Captivate document", extension: "CP", names: [ "Data", "Audio" ] },
    { type: "3ds Max scene", extension: "MAX", names: [ "Scene" ] },
    { type: "Quattro Pro workbook", extension: "QPW", names: [ "NativeContent_MAIN" ] },
    { type: "WordPerfect Office document", extension: "WPD", names: [ "PerfectOffice_MAIN" ] },
    { type: "SolidWorks document", extension: "SLDPRT", names: [ "ISolidWorksInformation" ] },
    { type: "SolidWorks document", extension: "SLDPRT", names: [ "swXmlContents" ] },
    { type: "SolidWorks document", extension: "SLDPRT", names: [ "CMgr", "ThirdPty" ] },
    { type: "Serif PagePlus document", extension: "PPP", names: [ "DocName", "Document" ] }
];

const OLE_SUMMARY_NAMES = {
    1: "Code page", 2: "Title", 3: "Subject", 4: "Author", 5: "Keywords", 6: "Comments", 7: "Template", 8: "Last saved by", 9: "Revision number",
    10: "Total editing time", 11: "Last printed", 12: "Created", 13: "Last saved", 14: "Pages", 15: "Words", 16: "Characters", 17: "Thumbnail", 18: "Application",
    19: "Security"
};
const OLE_DOCUMENT_SUMMARY_NAMES = {
    1: "Code page", 2: "Category", 3: "Presentation format", 4: "Bytes", 5: "Lines", 6: "Paragraphs", 7: "Slides", 8: "Notes", 9: "Hidden slides", 10: "Media clips",
    11: "Scale", 12: "Heading pairs", 13: "Titles of parts", 14: "Manager", 15: "Company", 16: "Links up to date", 17: "Characters with spaces",
    19: "Shared document", 22: "Hyperlinks changed", 23: "Application version", 26: "Content type", 27: "Content status", 28: "Language", 29: "Document version"
};
const OLE_CODE_PAGES = {
    932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 1200: "utf-16le", 1250: "windows-1250", 1251: "windows-1251", 1252: "windows-1252", 1253: "windows-1253",
    1254: "windows-1254", 1255: "windows-1255", 1256: "windows-1256", 1257: "windows-1257", 1258: "windows-1258", 10000: "macintosh", 65001: "utf-8"
};

function parseOle(reader) {
    const results = new ResultNode("OLE structure");
    try {
        const file = new OleFile(reader);
        const names = file.entries.filter((entry) => entry.type !== 0).map((entry) => entry.name);
        const hasName = (pattern) => names.some((name) => typeof pattern === "string" ? name === pattern : pattern.test(name));
        const type = OLE_FILE_TYPES.find((item) => item.classId ? item.classId.test(file.root.classId) : item.names.every(hasName));
        results.add("File type", type ? type.type : "Generic or unknown OLE file");
        results.add("File extension", type ? type.extension : "OLE");
        results.add("Version", file.version);
        results.add("Sector size", file.sectorSize + " bytes");
        if (type) {
            reader.setFormatDetails({ name: type.extension, description: type.type + "." });
        }

        [ [ "\x05SummaryInformation", "Summary", OLE_SUMMARY_NAMES ], [ "\x05DocumentSummaryInformation", "Document summary", OLE_DOCUMENT_SUMMARY_NAMES ] ].forEach(([ name, label, properties ]) => {
            const entry = file.root.children.find((child) => child.name === name && child.type === OLE_STREAM);
            if (entry) {
                try {
                    oleAddProperties(results.add(label), file.read(entry), properties, reader);
                } catch (e) {
                    reader.addWarning("Error while reading OLE properties: " + e);
                }
            }
        });
        if (type && type.addContent) {
            try {
                type.addContent(results, file, reader);
            } catch (e) {
                reader.addWarning("Error while reading " + type.type + ": " + e);
            }
        }
        oleDescribeEntries(results.add("Contents"), file.root, reader, 0);
    } catch (e) {
        reader.addWarning("Error while reading OLE: " + e);
    }
    return results;
}

function oleDescribeEntries(node, storage, reader, depth) {
    if (storage.classId) {
        node.add("Class ID", storage.classId);
    }
    addLimited(node, storage.children.length, (i) => {
        const entry = storage.children[i];
        // Many names start with a control character.
        const name = entry.name.replace(/[\x00-\x1F]/g, (c) => "[" + c.charCodeAt(0) + "]");
        const child = node.add(name, entry.type === OLE_STREAM ? entry.size + " bytes" : "Storage");
        if (entry.modified > 0) {
            child.add("Modified", formatDate(entry.modified / 10000 - 11644473600000));
        }
        if (entry.type !== OLE_STREAM && depth < OLE_MAX_DEPTH) {
            oleDescribeEntries(child, entry, reader, depth + 1);
        }
    });
}

// A file system within a file. Storages are like directories, and streams are like files. They are
// divided into sectors, with a table (the FAT) that contains the number of each sector's successor.
class OleFile {

    constructor(reader) {
        this.reader = reader;
        this.version = reader.ushortLeAt(26);
        const sectorShift = reader.ushortLeAt(30), miniSectorShift = reader.ushortLeAt(32);
        if (sectorShift < 7 || sectorShift > 16 || miniSectorShift < 2 || miniSectorShift >= sectorShift) {
            throw new Error("Invalid sector size.");
        }
        this.sectorSize = 1 << sectorShift;
        this.miniSectorSize = 1 << miniSectorShift;
        this.miniStreamCutoff = reader.uintLeAt(56);

        this.table = this.readTable();
        this.readDirectory(reader.uintLeAt(48));
        this.miniTable = this.toNumbers(this.readChain(reader.uintLeAt(60)));
        // Small streams are stored inside the stream of the root entry, in smaller sectors.
        this.miniStream = this.readChain(this.root.start, this.root.size);
    }

    toNumbers(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        return Uint32Array.from({ length: bytes.length >> 2 }, (_, i) => view.getUint32(i * 4, true));
    }

    getSector(sector) {
        return this.reader.bytesAt((sector + 1) * this.sectorSize, this.sectorSize);
    }

    readTable() {
        const { reader, sectorSize } = this;
        const count = reader.uintLeAt(44), limit = Math.ceil(reader.length() / sectorSize);
        // The sectors of the table itself are listed in the header, and then in sectors of their own.
        const sectors = [];
        for (let i = 0; i < Math.min(109, count); i++) {
            sectors.push(reader.uintLeAt(76 + i * 4));
        }
        let next = reader.uintLeAt(68);
        for (let i = 0; next < OLE_MAX_SECTOR && sectors.length < count && i < limit; i++) {
            const numbers = this.toNumbers(this.getSector(next));
            sectors.push(...numbers.subarray(0, sectorSize / 4 - 1));
            next = numbers.length === sectorSize / 4 ? numbers[numbers.length - 1] : OLE_MAX_SECTOR;
        }
        const table = new Uint32Array(Math.min(sectors.length, count, limit) * sectorSize / 4).fill(0xFFFFFFFF);
        sectors.slice(0, Math.min(count, limit)).forEach((sector, i) => {
            if (sector < OLE_MAX_SECTOR) {
                table.set(this.toNumbers(this.getSector(sector)), i * sectorSize / 4);
            }
        });
        return table;
    }

    readChain(sector, size) {
        const parts = [];
        const visited = new Set();
        let total = 0;
        while (sector < OLE_MAX_SECTOR && (size === undefined || total < size)) {
            if (visited.has(sector)) {
                this.reader.addWarning("A stream has a circular chain of sectors.");
                break;
            }
            visited.add(sector);
            const part = this.getSector(sector);
            parts.push(part);
            total += part.length;
            sector = sector < this.table.length ? this.table[sector] : OLE_MAX_SECTOR;
        }
        const result = new Uint8Array(total);
        parts.reduce((position, part) => {
            result.set(part, position);
            return position + part.length;
        }, 0);
        return size === undefined ? result : result.subarray(0, size);
    }

    readDirectory(start) {
        const bytes = this.readChain(start);
        const reader = new DataReader(bytes);
        this.entries = [];
        for (let p = 0; p + 128 <= bytes.length; p += 128) {
            const hasClassId = !bytes.subarray(p + 80, p + 96).every((b) => b === 0);
            this.entries.push({
                name: reader.getStringAt(p, Math.max(0, Math.min(64, reader.ushortLeAt(p + 64)) - 2), "utf-16le"),
                type: reader.byteAt(p + 66),
                left: reader.uintLeAt(p + 68),
                right: reader.uintLeAt(p + 72),
                child: reader.uintLeAt(p + 76),
                classId: hasClassId ? formatGuid(reader, p + 80) : "",
                modified: reader.ulongLeAt(p + 108),
                start: reader.uintLeAt(p + 116),
                // The upper half can be garbage in older versions.
                size: this.version === 3 ? reader.uintLeAt(p + 120) : reader.ulongLeAt(p + 120),
                children: []
            });
        }
        this.root = this.entries[0];
        if (!this.root || this.root.type !== OLE_ROOT) {
            throw new Error("The file has no root entry.");
        }
        // The children of each storage form a binary tree.
        const visited = new Set([ 0 ]);
        const storages = [ this.root ];
        while (storages.length > 0) {
            const storage = storages.pop();
            const stack = [];
            let index = storage.child;
            const isNew = () => index < this.entries.length && !visited.has(index);
            while (isNew() || stack.length > 0) {
                while (isNew()) {
                    visited.add(index);
                    stack.push(this.entries[index]);
                    index = this.entries[index].left;
                }
                const entry = stack.pop();
                if (entry.type === OLE_STORAGE || entry.type === OLE_STREAM) {
                    storage.children.push(entry);
                }
                if (entry.type === OLE_STORAGE) {
                    storages.push(entry);
                }
                index = entry.right;
            }
        }
    }

    // Returns the contents of a stream.
    read(entry) {
        if (entry.size >= this.miniStreamCutoff) {
            return this.readChain(entry.start, entry.size);
        }
        const { miniSectorSize, miniTable, miniStream } = this;
        const result = new Uint8Array(entry.size);
        let sector = entry.start;
        for (let position = 0; position < entry.size && sector < OLE_MAX_SECTOR; position += miniSectorSize) {
            const part = miniStream.subarray(sector * miniSectorSize, (sector + 1) * miniSectorSize);
            result.set(part.subarray(0, entry.size - position), position);
            sector = sector < miniTable.length ? miniTable[sector] : OLE_MAX_SECTOR;
        }
        return result;
    }
}

// Describes a property set, which consists of up to two sections with numbered properties.
function oleAddProperties(node, bytes, names, fileReader) {
    const reader = new DataReader(bytes);
    const sectionCount = Math.min(2, reader.uintLeAt(24));
    for (let section = 0; section < sectionCount; section++) {
        const start = reader.uintLeAt(28 + section * 20 + 16);
        const count = reader.uintLeAt(start + 4);
        const properties = new Map();
        for (let i = 0; i < count && start + 16 + i * 8 <= bytes.length; i++) {
            properties.set(reader.uintLeAt(start + 8 + i * 8), start + reader.uintLeAt(start + 12 + i * 8));
        }
        const codePage = properties.has(1) ? reader.ushortLeAt(properties.get(1) + 4) : 1252;
        const encoding = OLE_CODE_PAGES[codePage] || "windows-1252";
        // The second section has properties that the user defined, along with their names.
        let customNames = {};
        if (section === 1 && properties.has(0)) {
            customNames = oleReadPropertyNames(reader, properties.get(0), encoding, codePage === 1200);
        }
        const parent = section === 0 ? node : node.add("Custom properties");
        for (const [ id, position ] of properties) {
            if (id === 0 || id >= 0x80000000 || (section === 1 && id === 1)) {
                continue;
            }
            const name = section === 0 ? names[id] : customNames[id];
            const label = name || "Property " + id;
            if (section === 0 && names === OLE_SUMMARY_NAMES && id === 17) {
                oleAddThumbnail(parent, reader, position, fileReader);
                continue;
            }
            let value = oleReadPropertyValue(reader, position, encoding);
            if (names === OLE_SUMMARY_NAMES && id === 10 && typeof value === "object") {
                // This is a duration and not a date.
                value = formatDuration(value.time / 10000000);
            }
            parent.add(label, typeof value === "object" ? (value.time > 0 ? formatDate(value.time / 10000 - 11644473600000) : "None") : value);
        }
    }
}

function oleReadPropertyNames(reader, position, encoding, isWide) {
    const names = {};
    const count = reader.uintLeAt(position);
    position += 4;
    for (let i = 0; i < count && position + 8 <= reader.length(); i++) {
        const id = reader.uintLeAt(position), length = reader.uintLeAt(position + 4) * (isWide ? 2 : 1);
        names[id] = reader.getStringAt(position + 8, length, encoding);
        position += 8 + (isWide ? Math.ceil(length / 4) * 4 : length);
    }
    return names;
}

// Times are returned as { time }, in units of 100 ns.
function oleReadPropertyValue(reader, position, encoding) {
    const type = reader.uintLeAt(position), start = position + 4;
    if (type & 0x1000) {
        // A list of values
        const count = reader.uintLeAt(start), values = [];
        const itemType = type & 0xFFF;
        let p = start + 4;
        for (let i = 0; i < Math.min(count, 100); i++) {
            if (itemType === 30 || itemType === 31) {
                const length = reader.uintLeAt(p) * (itemType === 31 ? 2 : 1);
                values.push(reader.getStringAt(p + 4, length, itemType === 31 ? "utf-16le" : encoding));
                p += 4 + (itemType === 31 ? Math.ceil(length / 4) * 4 : length);
            } else if (itemType === 12) {
                values.push(oleReadPropertyValue(reader, p, encoding));
                const size = [ 30, 31 ].includes(reader.uintLeAt(p)) ? 4 + reader.uintLeAt(p + 4) : 4;
                p += 4 + size;
            } else if (itemType === 2 || itemType === 18) {
                values.push(reader.ushortLeAt(p));
                p += 2;
            } else if (itemType === 3 || itemType === 19) {
                values.push(reader.uintLeAt(p));
                p += 4;
            } else {
                return count + " values";
            }
        }
        return values.join(itemType < 30 && itemType !== 12 ? ", " : "; ");
    }
    switch (type) {
        case 0: case 1: return "";
        case 2: return reader.shortLeAt(start);
        case 3: case 22: return reader.intLeAt(start);
        case 4: return reader.floatLeAt(start);
        case 5: return reader.doubleLeAt(start);
        case 11: return reader.ushortLeAt(start) ? "Yes" : "No";
        case 16: return reader.sbyteAt(start);
        case 17: return reader.byteAt(start);
        case 18: return reader.ushortLeAt(start);
        case 19: case 23: return reader.uintLeAt(start);
        case 20: return reader.longLeAt(start);
        case 21: return reader.ulongLeAt(start);
        case 8: case 30: return reader.getStringAt(start + 4, reader.uintLeAt(start), encoding);
        case 31: return reader.getStringAt(start + 4, reader.uintLeAt(start) * 2, "utf-16le");
        case 64: return { time: reader.ulongLeAt(start) };
        case 65: case 71: return reader.uintLeAt(start) + " bytes";
        case 72: return formatGuid(reader, start);
    }
    return "Unknown type " + type;
}

function oleAddThumbnail(node, reader, position, fileReader) {
    // Clipboard data: its size, the kind of format, the format, and then the data
    const size = reader.uintLeAt(position + 4), format = reader.uintLeAt(position + 12), start = position + 16;
    const length = size - 8;
    const isWindows = reader.intLeAt(position + 8) === -1;
    if (isWindows && format === 8) {
        // A bitmap without its file header
        const headerSize = reader.uintLeAt(start), bits = reader.ushortLeAt(start + 14), colors = reader.uintLeAt(start + 32);
        const paletteSize = bits <= 8 ? (colors || 1 << bits) * 4 : reader.uintLeAt(start + 16) === 3 ? 12 : 0;
        const bitmap = new Uint8Array(14 + length), view = new DataView(bitmap.buffer);
        bitmap.set([ 0x42, 0x4D ]);
        view.setUint32(2, bitmap.length, true);
        view.setUint32(10, 14 + headerSize + paletteSize, true);
        bitmap.set(reader.bytesAt(start, length), 14);
        const blob = new Blob([ bitmap ], { type: "image/bmp" });
        node.add("Thumbnail", new ResultImage(blob));
        fileReader.setEmbeddedPreview(blob);
        return;
    }
    // Other formats start with a header of varying size.
    for (const offset of [ 0, 8, 16, 26 ]) {
        if (reader.matches(start + offset, [ 0xFF, 0xD8, 0xFF ]) || reader.matches(start + offset, [ 0x89, 0x50, 0x4E, 0x47 ])) {
            const blob = addEmbeddedImage(node, "Thumbnail", reader, start + offset, length - offset);
            if (blob) {
                fileReader.setEmbeddedPreview(blob);
            }
            return;
        }
    }
    node.add("Thumbnail", length + " bytes, " + (isWindows ? describeEnum(format, { 3: "Windows metafile", 14: "Enhanced metafile" }) : "in an unknown format"));
}
