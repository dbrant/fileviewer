/*
 Copyright (c) 2026 Dmitry Brant.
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

// Characters of PDFDocEncoding that differ from Latin-1
const PDF_ENCODING = {
    0x18: "\u02D8", 0x19: "\u02C7", 0x1A: "\u02C6", 0x1B: "\u02D9", 0x1C: "\u02DD", 0x1D: "\u02DB", 0x1E: "\u02DA", 0x1F: "\u02DC",
    0x80: "\u2022", 0x81: "\u2020", 0x82: "\u2021", 0x83: "\u2026", 0x84: "\u2014", 0x85: "\u2013", 0x86: "\u0192", 0x87: "\u2044", 0x88: "\u2039", 0x89: "\u203A",
    0x8A: "\u2212", 0x8B: "\u2030", 0x8C: "\u201E", 0x8D: "\u201C", 0x8E: "\u201D", 0x8F: "\u2018", 0x90: "\u2019", 0x91: "\u201A", 0x92: "\u2122", 0x93: "\uFB01",
    0x94: "\uFB02", 0x95: "\u0141", 0x96: "\u0152", 0x97: "\u0160", 0x98: "\u0178", 0x99: "\u017D", 0x9A: "\u0131", 0x9B: "\u0142", 0x9C: "\u0153", 0x9D: "\u0161",
    0x9E: "\u017E", 0xA0: "\u20AC"
};

const PDF_INFO_NAMES = { "CreationDate": "Created", "ModDate": "Modified", "Creator": "Created with", "Producer": "Converted by" };

const PDF_FILTER_NAMES = {
    "FlateDecode": "Deflate", "Fl": "Deflate", "LZWDecode": "LZW", "LZW": "LZW", "DCTDecode": "JPEG", "DCT": "JPEG", "JPXDecode": "JPEG 2000", "CCITTFaxDecode": "CCITT fax",
    "CCF": "CCITT fax", "JBIG2Decode": "JBIG2", "RunLengthDecode": "PackBits", "RL": "PackBits", "ASCII85Decode": "Base85", "A85": "Base85",
    "ASCIIHexDecode": "Hexadecimal", "AHx": "Hexadecimal", "Crypt": "Encryption"
};

const PDF_PERMISSIONS = {
    4: "print", 8: "modify", 0x10: "copy", 0x20: "annotate", 0x100: "fill in forms", 0x200: "extract for accessibility", 0x400: "assemble", 0x800: "print in high quality"
};

const PDF_FIELD_NAMES = { "Tx": "Text", "Btn": "Button", "Ch": "Choice", "Sig": "Signature" };

const PDF_MAX_DEPTH = 60;
const PDF_MAX_PAGES = 1000;
const PDF_MAX_OBJECTS = 1000;
const PDF_MAX_EXAMINED_OBJECTS = 100000;
// Nodes in the tree for all of the objects, and for one of them
const PDF_MAX_OBJECT_NODES = 20000;
const PDF_MAX_NODES_PER_OBJECT = 200;
const PDF_MAX_IMAGES_SHOWN = 50;
const PDF_MAX_TREE_ITEMS = 5000;
const PDF_MAX_TEXT_SHOWN = 1000;
const PDF_MAX_UNPACKED_SIZE = 1 << 26;
// Total size of the unpacked streams of objects that are kept
const PDF_MAX_CACHE_SIZE = 1 << 27;
const PDF_MAX_CACHED_OBJECTS = 1000;

function parsePdf(reader) {
    const results = new ResultNode("PDF structure");
    try {
        const document = new PdfDocument(reader);
        document.open();
        new PdfDescriber(document, results).addAll();
    } catch (e) {
        reader.addWarning("Error while reading PDF: " + e);
    }
    return results;
}

/*
 The types of objects in a PDF file. Numbers, booleans, null, and arrays are represented by the
 same thing in JavaScript, and a dictionary by a Map.
 */
class PdfName {
    constructor(name) {
        this.name = name;
    }
}

class PdfString {
    constructor(bytes) {
        this.bytes = bytes;
    }

    toString() {
        const { bytes } = this;
        if (bytes[0] === 0xFE && bytes[1] === 0xFF) {
            // Can contain language codes between escape characters.
            return new TextDecoder("utf-16be").decode(bytes).replace(/\x1B[^\x1B]*\x1B/g, "");
        }
        if (bytes[0] === 0xFF && bytes[1] === 0xFE) {
            return new TextDecoder("utf-16le").decode(bytes);
        }
        if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
            return new TextDecoder("utf-8").decode(bytes);
        }
        return Array.from(bytes, (b) => PDF_ENCODING[b] || String.fromCharCode(b)).join("");
    }
}

class PdfReference {
    constructor(number, generation) {
        this.number = number;
        this.generation = generation;
    }

    toString() {
        return this.number + " " + this.generation + " R";
    }
}

class PdfStream {
    constructor(dictionary, reader, start) {
        this.dictionary = dictionary;
        this.reader = reader;
        this.start = start;
        this.length = 0;
    }
}

// Anything else, such as the words around an object
class PdfKeyword {
    constructor(text) {
        this.text = text;
    }
}

const PDF_END_OF_DATA = new PdfKeyword("");

function pdfIsSpace(byte) {
    return byte === 0x20 || byte === 0x0A || byte === 0x0D || byte === 0x09 || byte === 0x0C || byte === 0;
}

function pdfIsDelimiter(byte) {
    // ( ) < > [ ] { } / %
    return byte === 0x28 || byte === 0x29 || byte === 0x3C || byte === 0x3E || byte === 0x5B || byte === 0x5D || byte === 0x7B || byte === 0x7D || byte === 0x2F || byte === 0x25;
}

function pdfIsDigit(byte) {
    return byte >= 0x30 && byte <= 0x39;
}

function pdfHexValue(byte) {
    return pdfIsDigit(byte) ? byte - 0x30 : byte >= 0x41 && byte <= 0x46 ? byte - 0x37 : byte >= 0x61 && byte <= 0x66 ? byte - 0x57 : -1;
}

// Reads objects in sequence.
class PdfParser {

    constructor(reader, position) {
        this.reader = reader;
        this.position = position;
        this.end = reader.length();
    }

    // Returns the next byte, or -1 at the end of the data.
    peek() {
        return this.position < this.end ? this.reader.byteAt(this.position) : -1;
    }

    skipSpace() {
        for (let byte = this.peek(); byte >= 0; byte = this.peek()) {
            if (byte === 0x25) {
                while (byte >= 0 && byte !== 0x0A && byte !== 0x0D) {
                    this.position++;
                    byte = this.peek();
                }
            } else if (pdfIsSpace(byte)) {
                this.position++;
            } else {
                return;
            }
        }
    }

    // Reads characters up to the next space or delimiter.
    readWord() {
        let text = "";
        for (let byte = this.peek(); byte >= 0 && !pdfIsSpace(byte) && !pdfIsDelimiter(byte); byte = this.peek()) {
            text += String.fromCharCode(byte);
            this.position++;
        }
        return text;
    }

    readObject(depth = 0) {
        this.skipSpace();
        const byte = this.peek();
        if (byte < 0) {
            return PDF_END_OF_DATA;
        }
        if (depth > PDF_MAX_DEPTH) {
            throw new Error("The objects are nested too deeply.");
        }
        switch (byte) {
            case 0x2F:
                return this.readName();
            case 0x28:
                return this.readString();
            case 0x5B:
                return this.readArray(depth);
            case 0x3C:
                if (this.reader.matches(this.position, "<<")) {
                    return this.readDictionary(depth);
                }
                return this.readHexString();
        }
        if (pdfIsDelimiter(byte)) {
            const text = this.reader.matches(this.position, ">>") ? ">>" : String.fromCharCode(byte);
            this.position += text.length;
            return new PdfKeyword(text);
        }
        const word = this.readWord();
        if (/^[+-]*\d*\.?\d*(-\d*)?$/.test(word) && /\d/.test(word)) {
            return /^\d+$/.test(word) ? this.readReference(Number(word)) : parseFloat(word.replace(/^[+-]*(?=[+-])/, "")) || 0;
        }
        return word === "true" ? true : word === "false" ? false : word === "null" ? null : new PdfKeyword(word);
    }

    // A number can be the start of a reference, such as "12 0 R".
    readReference(number) {
        const start = this.position;
        this.skipSpace();
        if (pdfIsDigit(this.peek())) {
            const generation = this.readWord();
            this.skipSpace();
            if (this.peek() === 0x52 && /^\d{1,5}$/.test(generation) && this.readWord() === "R") {
                return new PdfReference(number, Number(generation));
            }
        }
        this.position = start;
        return number;
    }

    readName() {
        this.position++;
        const word = this.readWord().replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
        return new PdfName(/[\x80-\xFF]/.test(word) ? decodeText(Uint8Array.from(word, (c) => c.charCodeAt(0))) : word);
    }

    readString() {
        const bytes = [];
        const escapes = { 0x6E: 0x0A, 0x72: 0x0D, 0x74: 0x09, 0x62: 0x08, 0x66: 0x0C };
        this.position++;
        for (let nesting = 1; ;) {
            let byte = this.peek();
            if (byte < 0) {
                break;
            }
            this.position++;
            if (byte === 0x28) {
                nesting++;
            } else if (byte === 0x29 && --nesting === 0) {
                break;
            } else if (byte === 0x5C) {
                byte = this.peek();
                this.position++;
                if (byte >= 0x30 && byte <= 0x37) {
                    let code = byte - 0x30;
                    for (let i = 0; i < 2 && this.peek() >= 0x30 && this.peek() <= 0x37; i++) {
                        code = code * 8 + this.peek() - 0x30;
                        this.position++;
                    }
                    byte = code & 0xFF;
                } else if (byte === 0x0D || byte === 0x0A) {
                    // The string continues on the next line.
                    if (byte === 0x0D && this.peek() === 0x0A) {
                        this.position++;
                    }
                    continue;
                } else {
                    byte = escapes[byte] || byte;
                }
            }
            bytes.push(byte);
        }
        return new PdfString(Uint8Array.from(bytes));
    }

    readHexString() {
        const digits = [];
        this.position++;
        for (let byte = this.peek(); byte >= 0; byte = this.peek()) {
            this.position++;
            if (byte === 0x3E) {
                break;
            }
            const value = pdfHexValue(byte);
            if (value >= 0) {
                digits.push(value);
            }
        }
        return new PdfString(Uint8Array.from({ length: Math.ceil(digits.length / 2) }, (_, i) => digits[i * 2] * 16 + (digits[i * 2 + 1] || 0)));
    }

    // Whether a keyword belongs to whatever comes after an object that isn't closed properly
    isBeyondObject(item) {
        return item === PDF_END_OF_DATA || (item instanceof PdfKeyword && (item.text === "endobj" || item.text === "stream" || item.text === "obj"));
    }

    readArray(depth) {
        const items = [];
        this.position++;
        for (;;) {
            const start = this.position, item = this.readObject(depth + 1);
            if (this.isBeyondObject(item)) {
                this.position = start;
                return items;
            }
            if (item instanceof PdfKeyword) {
                if (item.text === "]") {
                    return items;
                }
                if (item.text === ">>") {
                    this.position = start;
                    return items;
                }
                continue;
            }
            items.push(item);
        }
    }

    readDictionary(depth) {
        const dictionary = new Map();
        this.position += 2;
        for (;;) {
            const start = this.position, key = this.readObject(depth + 1);
            if (this.isBeyondObject(key)) {
                this.position = start;
                return dictionary;
            }
            if (key instanceof PdfKeyword && key.text === ">>") {
                return dictionary;
            }
            if (!(key instanceof PdfName)) {
                continue;
            }
            const valueStart = this.position, value = this.readObject(depth + 1);
            if (value instanceof PdfKeyword) {
                // The value is missing.
                this.position = valueStart;
                if (value.text === ">>" || this.isBeyondObject(value)) {
                    continue;
                }
                this.readObject(depth + 1);
                continue;
            }
            dictionary.set(key.name, value);
        }
    }
}

/*
 Gives access to the objects of a file by their number. Their positions are in one or more tables,
 which are linked to each other, starting from the end of the file. Each time that a file is changed,
 the new objects and another table can simply be added to it. The table can also be in a stream, as
 can the objects themselves.
 */
class PdfDocument {

    constructor(reader) {
        this.reader = reader;
        this.headerOffset = 0;
        this.version = "";
        // The position of each object, either in the file, or in a stream of objects
        this.entries = new Map();
        this.tables = [];
        this.trailer = new Map();
        // The objects that were used last
        this.objects = new Map();
        this.objectStreams = new Map();
        this.cacheSize = 0;
        // Number of bytes that can still be searched for the ends of streams with a wrong length
        this.scanBudget = READER_SCAN_LIMIT;
        this.isRebuilt = false;
        this.isReadingLength = false;
        this.isScanIncomplete = false;
    }

    open() {
        const { reader } = this;
        // Positions are relative to the header, in case there's something in front of it.
        this.headerOffset = Math.max(0, reader.indexOf("%PDF-", 0, 1024));
        this.version = reader.getStringAt(this.headerOffset + 5, 8).split(/[\s%]/)[0];
        try {
            this.readTables(this.findStart());
        } catch (e) {
            this.tables.problem = e.message;
        }
        // In encrypted files, the pages might not be readable even though the tables are fine.
        if (!this.hasPages() && (this.tables.problem || !this.trailer.has("Encrypt"))) {
            this.rebuild();
        }
    }

    // Finds the position of the last table, which is given at the end of the file.
    findStart() {
        const { reader } = this;
        const length = reader.length();
        for (const size of [ 1024, 16384 ]) {
            const text = reader.bytesAt(Math.max(0, length - size), size).reduce((all, b) => all + String.fromCharCode(b), "");
            const match = /startxref\s*(\d+)(?![^]*startxref\s*\d)/.exec(text);
            if (match) {
                return Number(match[1]);
            }
        }
        throw new Error("It has no end marker.");
    }

    readTables(position) {
        const visited = new Set(), pending = [ position ];
        while (pending.length > 0) {
            position = pending.shift();
            if (visited.has(position)) {
                continue;
            }
            visited.add(position);
            const table = this.readTable(position + this.headerOffset);
            this.tables.push(table);
            const { trailer } = table;
            // The newest one takes precedence.
            trailer.forEach((value, key) => {
                if (!this.trailer.has(key)) {
                    this.trailer.set(key, value);
                }
            });
            // Files that are also meant for old programs have some of the entries in a separate stream.
            [ "XRefStm", "Prev" ].forEach((key) => {
                if (typeof trailer.get(key) === "number") {
                    pending.push(trailer.get(key));
                }
            });
        }
    }

    readTable(position) {
        const parser = new PdfParser(this.reader, position);
        parser.skipSpace();
        const start = parser.position;
        if (this.reader.matches(start, "xref")) {
            parser.position += 4;
            const count = this.readTableEntries(parser);
            const trailer = parser.readObject();
            if (!(trailer instanceof Map)) {
                throw new Error("The cross-reference table at offset " + start + " has no trailer.");
            }
            return { type: "Table", position: start, count, trailer };
        }
        const stream = this.readObjectAt(start);
        if (!(stream instanceof PdfStream) || !stream.dictionary.has("W")) {
            throw new Error("There is no cross-reference table at offset " + position + ".");
        }
        return { type: "Stream", position: start, count: this.readStreamEntries(stream), trailer: stream.dictionary };
    }

    // Each section starts with the number of its first object. Every entry has 20 characters.
    readTableEntries(parser) {
        const { reader } = this;
        let total = 0;
        for (;;) {
            const word = parser.readObject();
            if (word instanceof PdfKeyword && word.text === "trailer") {
                return total;
            }
            const count = parser.readObject();
            if (typeof word !== "number" || typeof count !== "number") {
                throw new Error("The cross-reference table is damaged at offset " + parser.position + ".");
            }
            parser.skipSpace();
            for (let i = 0; i < count; i++) {
                const start = parser.position;
                const match = /^(\d{10}) (\d{5}) ([nf])[\s\0]{2}$/.exec(start + 20 <= parser.end ? reader.getAsciiStringAt(start, 20) : "");
                if (match) {
                    parser.position += 20;
                    this.addTableEntry(word + i, Number(match[1]), Number(match[2]), match[3] === "n");
                } else {
                    // Some programs write these differently.
                    const offset = parser.readObject(), generation = parser.readObject(), type = parser.readObject();
                    if (typeof offset !== "number" || typeof generation !== "number" || !(type instanceof PdfKeyword)) {
                        throw new Error("The cross-reference table is damaged at offset " + start + ".");
                    }
                    this.addTableEntry(word + i, offset, generation, type.text === "n");
                    parser.skipSpace();
                }
                total++;
            }
        }
    }

    addTableEntry(number, offset, generation, isUsed) {
        if (!this.entries.has(number)) {
            this.entries.set(number, isUsed && offset > 0 ? { offset: offset + this.headerOffset, generation } : null);
        }
    }

    readStreamEntries(stream) {
        const { dictionary } = stream;
        const data = this.unpack(stream);
        const widths = dictionary.get("W").map(Number), size = widths.reduce((sum, width) => sum + width, 0);
        const index = dictionary.get("Index") || [ 0, dictionary.get("Size") ];
        let position = 0, total = 0;
        const read = (width, fallback) => {
            let value = width === 0 ? fallback : 0;
            for (let i = 0; i < width; i++) {
                value = value * 256 + data[position++];
            }
            return value;
        };
        for (let i = 0; i + 1 < index.length; i += 2) {
            for (let k = 0; k < index[i + 1] && size > 0 && position + size <= data.length; k++, total++) {
                const type = read(widths[0], 1), first = read(widths[1], 0), second = read(widths[2], 0);
                const number = index[i] + k;
                if (type === 2) {
                    if (!this.entries.has(number)) {
                        this.entries.set(number, { stream: first, index: second, generation: 0 });
                    }
                } else {
                    this.addTableEntry(number, first, second, type === 1);
                }
            }
        }
        return total;
    }

    hasPages() {
        try {
            const catalog = this.resolve(this.trailer.get("Root"));
            return catalog instanceof Map && this.resolve(catalog.get("Pages")) instanceof Map;
        } catch (e) {
            return false;
        }
    }

    // Goes through the file to find the objects, if the tables are missing or damaged.
    rebuild() {
        const { reader } = this;
        const end = Math.min(reader.length(), READER_SCAN_LIMIT);
        this.isRebuilt = true;
        this.isScanIncomplete = end < reader.length();
        this.entries.clear();
        this.objects.clear();
        this.objectStreams.clear();
        this.cacheSize = 0;
        const trailer = new Map(this.trailer);
        const streams = [];
        for (let position = reader.indexOf("obj", 0, end); position >= 0; position = reader.indexOf("obj", position + 3, end)) {
            const before = reader.bytesAt(Math.max(0, position - 24), Math.min(24, position)).reduce((all, b) => all + String.fromCharCode(b), "");
            const match = /(?:^|\D)((\d{1,10})[\s\0]+(\d{1,5})[\s\0]*)$/.exec(before);
            if (match) {
                const offset = position - match[1].length;
                // Later objects replace earlier ones.
                this.entries.set(Number(match[2]), { offset, generation: Number(match[3]) });
                const start = reader.bytesAt(position + 3, 200).reduce((all, b) => all + String.fromCharCode(b), "");
                if (/\/(ObjStm|XRef|Catalog)\b/.test(start)) {
                    streams.push({ number: Number(match[2]), offset });
                }
            }
        }
        for (let position = reader.indexOf("trailer", 0, end); position >= 0; position = reader.indexOf("trailer", position + 7, end)) {
            const dictionary = this.tryTo(() => new PdfParser(reader, position + 7).readObject());
            if (dictionary instanceof Map) {
                dictionary.forEach((value, key) => trailer.set(key, value));
            }
        }
        this.trailer = trailer;
        for (const { number, offset } of streams) {
            const object = this.tryTo(() => this.readObjectAt(offset));
            const dictionary = object instanceof PdfStream ? object.dictionary : object;
            if (!(dictionary instanceof Map)) {
                continue;
            }
            const type = this.getName(dictionary, "Type");
            if (type === "Catalog" && !(this.tryTo(() => this.resolve(trailer.get("Root"))) instanceof Map)) {
                trailer.set("Root", new PdfReference(number, 0));
            } else if (type === "XRef") {
                [ "Root", "Info", "Encrypt", "ID" ].filter((key) => dictionary.has(key)).forEach((key) => trailer.set(key, dictionary.get(key)));
            } else if (type === "ObjStm") {
                const contents = this.tryTo(() => this.getObjectStream(number));
                (contents ? contents.numbers : []).forEach((inner, index) => {
                    if (!this.entries.has(inner) || this.entries.get(inner).stream !== undefined) {
                        this.entries.set(inner, { stream: number, index, generation: 0 });
                    }
                });
            }
        }
        if (!this.hasPages()) {
            // The catalog can also be inside of a stream.
            for (const number of this.entries.keys()) {
                const object = this.tryTo(() => this.getObject(number));
                if (object instanceof Map && this.getName(object, "Type") === "Catalog") {
                    trailer.set("Root", new PdfReference(number, 0));
                    break;
                }
            }
        }
    }

    tryTo(action) {
        try {
            return action();
        } catch (e) {
            return null;
        }
    }

    // Reads an object that starts with its number, as in "12 0 obj". If a number is given, it has to match.
    readObjectAt(position, number) {
        const { reader } = this;
        const parser = new PdfParser(reader, position);
        const actual = parser.readObject(), generation = parser.readObject(), keyword = parser.readObject();
        if (typeof actual !== "number" || typeof generation !== "number" || !(keyword instanceof PdfKeyword) || !keyword.text.startsWith("obj") || (number !== undefined && actual !== number)) {
            throw new Error("There is no object at offset " + position + ".");
        }
        // The space after the keyword is optional.
        parser.position -= keyword.text.length - 3;
        const object = parser.readObject();
        if (!(object instanceof Map)) {
            return object instanceof PdfKeyword ? null : object;
        }
        parser.skipSpace();
        if (!reader.matches(parser.position, "stream")) {
            return object;
        }
        let start = parser.position + 6;
        start += reader.matches(start, "\r\n") ? 2 : reader.matches(start, "\n") || reader.matches(start, "\r") ? 1 : 0;
        const stream = new PdfStream(object, reader, start);
        this.findStreamLength(stream);
        return stream;
    }

    findStreamLength(stream) {
        const { reader } = this;
        // The length can be in another object. In damaged files, that could be another stream.
        const isNested = this.isReadingLength;
        this.isReadingLength = true;
        const length = isNested ? null : this.tryTo(() => this.resolve(stream.dictionary.get("Length")));
        this.isReadingLength = isNested;
        if (typeof length === "number" && length >= 0 && stream.start + length <= reader.length()) {
            const parser = new PdfParser(reader, stream.start + length);
            for (let i = 0; i < 4 && pdfIsSpace(parser.peek()); i++) {
                parser.position++;
            }
            if (reader.matches(parser.position, "endstream") || reader.matches(parser.position, "endobj")) {
                stream.length = length;
                return;
            }
        }
        const limit = Math.min(reader.length(), stream.start + this.scanBudget);
        const end = reader.indexOf("endstream", stream.start, limit);
        stream.length = Math.max(0, (end < 0 ? limit : end) - stream.start);
        this.scanBudget -= Math.min(this.scanBudget, stream.length);
        stream.hasWrongLength = true;
    }

    getObject(number) {
        let object = this.objects.get(number);
        if (object === undefined) {
            object = this.readObjectByNumber(number);
        } else {
            this.objects.delete(number);
        }
        // Missing objects can still turn up later, while the tables are being read. And while the length
        // of a stream is being read, other streams have no reliable length.
        if (object !== null && !this.isReadingLength) {
            this.objects.set(number, object);
            if (this.objects.size > PDF_MAX_CACHED_OBJECTS) {
                this.objects.delete(this.objects.keys().next().value);
            }
        }
        return object;
    }

    readObjectByNumber(number) {
        const entry = this.entries.get(number);
        if (!entry) {
            return null;
        }
        if (entry.stream !== undefined) {
            const { parsers, numbers } = this.getObjectStream(entry.stream);
            const index = numbers[entry.index] === number ? entry.index : numbers.indexOf(number);
            const object = index >= 0 ? parsers(index).readObject() : null;
            return object instanceof PdfKeyword ? null : object;
        }
        return this.readObjectAt(entry.offset, number);
    }

    // Unpacks a stream that contains several objects. It starts with the number and the position of each.
    getObjectStream(number) {
        let contents = this.objectStreams.get(number);
        if (contents) {
            this.objectStreams.delete(number);
        } else {
            const entry = this.entries.get(number);
            const stream = entry && entry.stream === undefined ? this.readObjectAt(entry.offset, number) : null;
            if (!(stream instanceof PdfStream)) {
                throw new Error("Object " + number + " should be a stream of objects.");
            }
            if (this.trailer.has("Encrypt")) {
                throw new Error("The stream of objects is encrypted.");
            }
            const data = new DataReader(this.unpack(stream));
            const parser = new PdfParser(data, 0), first = this.resolve(stream.dictionary.get("First"));
            const numbers = [], offsets = [];
            for (let i = this.resolve(stream.dictionary.get("N")); i > 0; i--) {
                const inner = parser.readObject(), offset = parser.readObject();
                if (typeof inner !== "number" || typeof offset !== "number") {
                    break;
                }
                numbers.push(inner);
                offsets.push(first + offset);
            }
            contents = { numbers, size: data.length(), parsers: (index) => new PdfParser(data, offsets[index]) };
            this.cacheSize += contents.size;
            while (this.cacheSize > PDF_MAX_CACHE_SIZE && this.objectStreams.size > 0) {
                const [ oldest, { size } ] = this.objectStreams.entries().next().value;
                this.objectStreams.delete(oldest);
                this.cacheSize -= size;
            }
        }
        this.objectStreams.set(number, contents);
        return contents;
    }

    // Follows references until there's an actual object. Returns null if there is none.
    resolve(object) {
        for (let i = 0; object instanceof PdfReference; i++) {
            if (i > 10) {
                return null;
            }
            object = this.getObject(object.number);
        }
        return object === undefined ? null : object;
    }

    // Returns the value for a key of a dictionary, or null. Damaged objects count as missing.
    get(dictionary, key) {
        return dictionary instanceof Map ? this.tryTo(() => this.resolve(dictionary.get(key))) : null;
    }

    getDictionary(dictionary, key) {
        const value = this.get(dictionary, key);
        return value instanceof Map ? value : value instanceof PdfStream ? value.dictionary : null;
    }

    getArray(dictionary, key) {
        const value = this.get(dictionary, key);
        return Array.isArray(value) ? value : [];
    }

    getNumber(dictionary, key) {
        const value = this.get(dictionary, key);
        return typeof value === "number" && Number.isFinite(value) ? value : null;
    }

    getName(dictionary, key) {
        const value = this.get(dictionary, key);
        return value instanceof PdfName ? value.name : "";
    }

    getText(dictionary, key) {
        const value = this.get(dictionary, key);
        return value instanceof PdfString ? value.toString() : value instanceof PdfName ? value.name : "";
    }

    getFilters(dictionary) {
        const filter = this.get(dictionary, "Filter") || this.get(dictionary, "F");
        return (Array.isArray(filter) ? filter : [ filter ]).map((item) => this.tryTo(() => this.resolve(item))).filter((item) => item instanceof PdfName).map((item) => item.name);
    }

    // Returns the data of a stream, if it's not compressed or uses Deflate. That's the case for almost
    // every stream that isn't an image or part of the content of a page.
    unpack(stream) {
        const { dictionary, reader, start, length } = stream;
        const data = reader.bytesAt(start, Math.min(length, PDF_MAX_UNPACKED_SIZE));
        const filters = this.getFilters(dictionary);
        if (filters.length === 0) {
            return data;
        }
        if (filters.length > 1 || PDF_FILTER_NAMES[filters[0]] !== "Deflate") {
            throw new Error("Compression with " + filters.map((name) => PDF_FILTER_NAMES[name] || name).join(", ") + " isn't supported here.");
        }
        const settings = this.get(dictionary, "DecodeParms") || this.get(dictionary, "DP");
        const parameters = Array.isArray(settings) ? this.tryTo(() => this.resolve(settings[0])) : settings;
        const result = inflate(data, { maxSize: PDF_MAX_UNPACKED_SIZE }).data;
        const predictor = this.get(parameters, "Predictor");
        return predictor >= 10 ? this.undoPrediction(result, parameters) : result;
    }

    // Reverses the filters of PNG, which are applied to each row before the compression.
    undoPrediction(data, parameters) {
        const get = (key, fallback) => Number(this.get(parameters, key)) || fallback;
        const step = Math.max(1, (get("Colors", 1) * get("BitsPerComponent", 8)) >> 3);
        const rowSize = Math.max(1, Math.ceil(get("Colors", 1) * get("BitsPerComponent", 8) * get("Columns", 1) / 8));
        const rows = Math.ceil(data.length / (rowSize + 1));
        const output = new Uint8Array(rows * rowSize);
        for (let y = 0; y < rows; y++) {
            const type = data[y * (rowSize + 1)], source = y * (rowSize + 1) + 1, target = y * rowSize;
            for (let x = 0; x < rowSize; x++) {
                const left = x >= step ? output[target + x - step] : 0, up = y > 0 ? output[target + x - rowSize] : 0;
                const corner = x >= step && y > 0 ? output[target + x - rowSize - step] : 0;
                let prediction = 0;
                if (type === 1) {
                    prediction = left;
                } else if (type === 2) {
                    prediction = up;
                } else if (type === 3) {
                    prediction = (left + up) >> 1;
                } else if (type === 4) {
                    const estimate = left + up - corner;
                    const [ a, b, c ] = [ left, up, corner ].map((value) => Math.abs(estimate - value));
                    prediction = a <= b && a <= c ? left : b <= c ? up : corner;
                }
                output[target + x] = data[source + x] + prediction;
            }
        }
        return output;
    }
}

// Formats a date such as "D:20260131093000+01'00'". Everything after the year is optional.
function pdfFormatDate(text) {
    const match = /^\s*(?:D:)?\s*(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?\s*(?:Z|([+-])(\d\d)'?(\d\d)?)?/.exec(text);
    if (!match) {
        return text;
    }
    const [ , year, month, day, hour, minute, second, sign, zoneHour, zoneMinute ] = match;
    const date = [ year, month, day ].filter((part) => part).join("-");
    const time = hour ? " " + [ hour, minute || "00", second || "00" ].join(":") : "";
    const zone = sign ? (zoneHour === "00" && (zoneMinute || "00") === "00" ? " UTC" : " " + sign + zoneHour + ":" + (zoneMinute || "00")) : /Z/.test(match[0]) ? " UTC" : "";
    return date + time + zone;
}

function pdfShorten(text) {
    return text.length > PDF_MAX_TEXT_SHOWN ? text.substring(0, PDF_MAX_TEXT_SHOWN) + "…" : text;
}

// Adds everything that is known about a document to the tree.
class PdfDescriber {

    constructor(document, results) {
        this.document = document;
        this.reader = document.reader;
        this.results = results;
        this.catalog = document.get(document.trailer, "Root");
        this.isEncrypted = document.trailer.has("Encrypt");
        this.pageNumbers = new Map();
        this.pages = [];
        this.preview = null;
    }

    addAll() {
        const { document, results, reader } = this;
        if (document.entries.size === 0) {
            reader.addWarning("No objects were found, so the file is probably damaged.");
        } else if (document.isRebuilt) {
            const { problem } = document.tables;
            reader.addWarning("The list of objects is damaged, so it was reconstructed. Some of them might be outdated." + (problem ? " " + problem : ""));
        }
        if (document.isScanIncomplete) {
            reader.addWarning("This file is very large, so only the first " + (READER_SCAN_LIMIT >> 20) + " MB were examined.");
        }
        this.addPart("version", () => this.addVersion());
        this.addPart("encryption", () => this.addEncryption());
        this.addPart("document information", () => this.addInformation());
        this.addPart("document settings", () => this.addSettings());
        this.addPart("pages", () => this.addPages());
        this.addPart("bookmarks", () => this.addOutline());
        this.addPart("form", () => this.addForm());
        this.addPart("attachments", () => this.addAttachments());

        const objects = new ResultNode("Objects");
        this.addPart("objects", () => this.addObjects(objects));
        this.addPart("metadata", () => this.addMetadata());
        this.addPart("cross-reference tables", () => this.addTables());
        results.addResult(objects);
        if (this.preview) {
            reader.setEmbeddedPreview(this.preview);
        }
    }

    // Problems with one part shouldn't affect the others.
    addPart(name, action) {
        try {
            action();
        } catch (e) {
            this.reader.addWarning("The " + name + " can't be read: " + (e.message || e));
        }
    }

    addVersion() {
        const { document, results } = this;
        // Can be increased when the file is changed.
        const newer = document.getName(this.catalog, "Version");
        results.add("Version", newer && newer !== document.version ? newer + " (originally " + document.version + ")" : document.version || "Unknown");
        if (document.headerOffset > 0) {
            results.add("Data before the document", document.headerOffset + " bytes");
        }
        // The first object of a file that is arranged for being shown while it's still loading
        const first = document.tryTo(() => {
            const parser = new PdfParser(this.reader, document.headerOffset);
            parser.skipSpace();
            return document.readObjectAt(parser.position);
        });
        if (first instanceof Map && first.has("Linearized")) {
            const isIntact = first.get("L") === this.reader.length() - document.headerOffset;
            results.add("Optimized for the web", isIntact ? "Yes" : "Yes, but it was changed afterwards");
        }
    }

    addEncryption() {
        const { document, results, reader } = this;
        if (!this.isEncrypted) {
            return;
        }
        reader.addWarning("This file is encrypted, which isn't supported yet. So texts are missing, and possibly most of the structure.");
        const node = results.add("Encryption");
        const settings = document.get(document.trailer, "Encrypt");
        const number = (key) => document.getNumber(settings, key) || 0;
        const version = number("V");
        const cipher = document.getDictionary(document.getDictionary(settings, "CF"), document.getName(settings, "StmF") || "StdCF");
        const method = { "V2": "RC4", "AESV2": "AES", "AESV3": "AES" }[document.getName(cipher, "CFM")] || (version >= 4 ? "None" : "RC4");
        node.value = method + ", " + (version >= 5 ? 256 : version === 4 ? 128 : number("Length") || 40) + " bits";
        node.add("Handler", document.getName(settings, "Filter"));
        node.add("Version", version + ", revision " + number("R"));
        node.add("Allowed without the owner's password", describeFlags(number("P") & 0xF3C, PDF_PERMISSIONS));
    }

    addInformation() {
        const { document, results } = this;
        const info = document.get(document.trailer, "Info");
        if (!(info instanceof Map) || this.isEncrypted) {
            return;
        }
        const node = results.add("Document information");
        for (const key of info.keys()) {
            const value = document.get(info, key);
            const text = value instanceof PdfString ? value.toString() : this.describe(value);
            if (text.trim() !== "") {
                node.add(PDF_INFO_NAMES[key] || key, /Date$/.test(key) ? pdfFormatDate(text) : pdfShorten(text));
            }
        }
    }

    addSettings() {
        const { document, results, catalog } = this;
        const language = this.isEncrypted ? "" : document.getText(catalog, "Lang");
        [ [ "Language", language ], [ "Page layout", document.getName(catalog, "PageLayout") ], [ "Page mode", document.getName(catalog, "PageMode") ] ].forEach(([ name, value ]) => {
            if (value) {
                results.add(name, value);
            }
        });
        if (document.get(document.getDictionary(catalog, "MarkInfo"), "Marked") === true) {
            results.add("Tagged for accessibility", "Yes");
        }
        const action = document.getDictionary(catalog, "OpenAction");
        if (action && document.getName(action, "S")) {
            results.add("Action when opened", document.getName(action, "S"));
        }
        const layers = document.getArray(document.getDictionary(catalog, "OCProperties"), "OCGs");
        if (layers.length > 0 && !this.isEncrypted) {
            const node = results.add("Layers", layers.length);
            addLimited(node, layers.length, (i) => {
                const layer = document.tryTo(() => document.resolve(layers[i]));
                node.add("Layer " + (i + 1), document.getText(layer, "Name"));
            });
        }
    }

    // The pages are the leaves of a tree. Some of their properties can come from any of the branches.
    findPages() {
        const { document } = this;
        const inherited = [ "MediaBox", "CropBox", "Rotate", "Resources" ];
        const visited = new Set();
        const pending = [ { object: this.catalog instanceof Map ? this.catalog.get("Pages") : null, properties: new Map() } ];
        while (pending.length > 0) {
            const { object, properties } = pending.pop();
            const number = object instanceof PdfReference ? object.number : -1;
            if (number >= 0 && visited.has(number)) {
                continue;
            }
            visited.add(number);
            const item = document.tryTo(() => document.resolve(object));
            if (!(item instanceof Map)) {
                continue;
            }
            const own = new Map(properties);
            inherited.filter((key) => item.has(key)).forEach((key) => own.set(key, item.get(key)));
            if (Array.isArray(document.get(item, "Kids"))) {
                document.getArray(item, "Kids").slice().reverse().forEach((kid) => pending.push({ object: kid, properties: own }));
            } else {
                this.pages.push({ number, page: item, properties: own });
                this.pageNumbers.set(number, this.pages.length);
            }
        }
    }

    addPages() {
        const { document, results, pages } = this;
        this.findPages();
        const node = results.add("Pages", pages.length);
        const expected = document.get(document.getDictionary(this.catalog, "Pages"), "Count");
        if (pages.length === 0 && !this.isEncrypted) {
            this.reader.addWarning("No pages were found.");
        } else if (typeof expected === "number" && expected !== pages.length && !this.isEncrypted) {
            this.reader.addWarning("There should be " + expected + " pages, but there are " + pages.length + ".");
        }
        const labels = this.getPageLabels();
        addLimited(node, pages.length, (i) => this.addPage(node, pages[i], i, labels), PDF_MAX_PAGES);
    }

    addPage(parent, { page, properties }, index, labels) {
        const { document } = this;
        const node = parent.add("Page " + (index + 1), this.describeSize(document.getArray(properties, "MediaBox")));
        if (labels[index]) {
            node.add("Label", labels[index]);
        }
        const crop = this.describeSize(document.getArray(properties, "CropBox"));
        if (crop && crop !== node.value) {
            node.add("Visible area", crop);
        }
        const rotation = document.getNumber(properties, "Rotate");
        if (rotation) {
            node.add("Rotation", rotation + "°");
        }
        const contents = document.get(page, "Contents");
        const parts = Array.isArray(contents) ? contents.map((part) => document.tryTo(() => document.resolve(part))) : [ contents ];
        const size = parts.reduce((sum, part) => sum + (part instanceof PdfStream ? part.length : 0), 0);
        node.add("Content", size + " bytes" + (parts.length > 1 ? " in " + parts.length + " parts" : ""));

        const resources = document.getDictionary(properties, "Resources");
        const fonts = document.getDictionary(resources, "Font"), objects = document.getDictionary(resources, "XObject");
        if (fonts && fonts.size > 0) {
            const names = Array.from(fonts.keys()).slice(0, 100).map((key) => document.getName(document.getDictionary(fonts, key), "BaseFont") || key);
            node.add("Fonts", Array.from(new Set(names)).join(", "));
        }
        if (objects) {
            const kinds = Array.from(objects.keys()).slice(0, 1000).map((key) => document.getName(document.getDictionary(objects, key), "Subtype"));
            const images = kinds.filter((kind) => kind === "Image").length;
            if (images > 0) {
                node.add("Images", images);
            }
        }
        const annotations = document.getArray(page, "Annots");
        if (annotations.length > 0) {
            const counts = new Map();
            annotations.slice(0, 1000).forEach((item) => {
                const type = document.getName(document.tryTo(() => document.resolve(item)), "Subtype") || "Unknown";
                counts.set(type, (counts.get(type) || 0) + 1);
            });
            node.add("Annotations", Array.from(counts, ([ type, count ]) => type + ": " + count).join(", "));
        }
    }

    // Sizes are in points, which are 1/72 of an inch.
    describeSize(box) {
        const { document } = this;
        const values = box.map((value) => document.tryTo(() => document.resolve(value)));
        if (values.length !== 4 || values.some((value) => typeof value !== "number")) {
            return "";
        }
        const width = Math.abs(values[2] - values[0]), height = Math.abs(values[3] - values[1]);
        return formatNumber(width, 2) + " × " + formatNumber(height, 2) + " points (" + formatNumber(width / 72, 2) + " × " + formatNumber(height / 72, 2) + " in, "
            + formatNumber(width / 72 * 25.4, 0) + " × " + formatNumber(height / 72 * 25.4, 0) + " mm)";
    }

    // Labels are given for ranges of pages, each with a style of numbering.
    getPageLabels() {
        const { document } = this;
        const labels = [];
        const ranges = this.readTree(document.getDictionary(this.catalog, "PageLabels"), "Nums").filter(([ start, range ]) => typeof start === "number" && range instanceof Map);
        const toRoman = (value) => [ [ 1000, "m" ], [ 900, "cm" ], [ 500, "d" ], [ 400, "cd" ], [ 100, "c" ], [ 90, "xc" ], [ 50, "l" ], [ 40, "xl" ], [ 10, "x" ], [ 9, "ix" ],
            [ 5, "v" ], [ 4, "iv" ], [ 1, "i" ] ].reduce((text, [ size, digit ]) => {
            const count = Math.floor(value / size);
            value %= size;
            return text + digit.repeat(count);
        }, "");
        const toLetters = (value) => String.fromCharCode(0x61 + (value - 1) % 26).repeat(Math.ceil(value / 26));
        const styles = { "D": String, "r": toRoman, "R": (value) => toRoman(value).toUpperCase(), "a": toLetters, "A": (value) => toLetters(value).toUpperCase() };
        ranges.forEach(([ start, range ], i) => {
            const end = Math.min(this.pages.length, PDF_MAX_PAGES, i + 1 < ranges.length ? ranges[i + 1][0] : Infinity);
            const style = styles[document.getName(range, "S")], prefix = this.isEncrypted ? "" : document.getText(range, "P");
            const first = Math.max(1, Math.min(9999, document.getNumber(range, "St") || 1));
            for (let page = Math.max(0, start); page < end; page++) {
                labels[page] = prefix + (style ? style(first + page - start) : "");
            }
        });
        return labels;
    }

    // Reads all items of a tree with keys that are either names or numbers. Returns pairs of keys and values.
    readTree(root, listName) {
        const { document } = this;
        const items = [], visited = new Set(), pending = [ root ];
        while (pending.length > 0 && items.length < PDF_MAX_TREE_ITEMS) {
            const branch = pending.pop();
            const list = document.getArray(branch, listName);
            for (let i = 0; i + 1 < list.length; i += 2) {
                items.push([ list[i], list[i + 1] ].map((item) => document.tryTo(() => document.resolve(item))));
            }
            document.getArray(branch, "Kids").slice().reverse().forEach((kid) => {
                if (!(kid instanceof PdfReference) || !visited.has(kid.number)) {
                    visited.add(kid.number);
                    pending.push(document.tryTo(() => document.resolve(kid)));
                }
            });
        }
        return items;
    }

    addOutline() {
        const { document, results } = this;
        const outline = document.getDictionary(this.catalog, "Outlines");
        if (!outline || !outline.has("First") || this.isEncrypted) {
            return;
        }
        const node = results.add("Bookmarks");
        const visited = new Set();
        let count = 0;
        const addItems = (parent, first, depth) => {
            for (let reference = first; reference instanceof PdfReference && !visited.has(reference.number) && count < PDF_MAX_TREE_ITEMS;) {
                visited.add(reference.number);
                const item = document.tryTo(() => document.resolve(reference));
                if (!(item instanceof Map)) {
                    return;
                }
                count++;
                const child = parent.add(pdfShorten(document.getText(item, "Title")), this.describeTarget(item));
                if (depth < PDF_MAX_DEPTH) {
                    addItems(child, item.get("First"), depth + 1);
                }
                reference = item.get("Next");
            }
        };
        addItems(node, outline.get("First"), 0);
        node.value = count;
    }

    // Bookmarks refer to a page either directly, by a name, or by means of an action.
    describeTarget(item) {
        const { document } = this;
        const action = document.getDictionary(item, "A");
        const address = document.getText(action, "URI");
        if (address) {
            return address;
        }
        const target = document.get(item, "Dest") || document.get(action, "D");
        const page = Array.isArray(target) ? target[0] : null;
        const number = page instanceof PdfReference ? this.pageNumbers.get(page.number) : typeof page === "number" ? page + 1 : 0;
        return number ? "page " + number : target instanceof PdfString || target instanceof PdfName ? "\"" + (target.name || target.toString()) + "\"" : "";
    }

    addForm() {
        const { document, results } = this;
        const form = document.getDictionary(this.catalog, "AcroForm");
        if (!form) {
            return;
        }
        const node = results.add("Form");
        if (form.has("XFA")) {
            node.add("XML form (XFA)", "Yes");
        }
        const visited = new Set();
        const pending = document.getArray(form, "Fields").map((item) => ({ item, name: "", type: "" })).reverse();
        let count = 0;
        while (pending.length > 0) {
            const { item, name, type } = pending.pop();
            if (item instanceof PdfReference) {
                if (visited.has(item.number)) {
                    continue;
                }
                visited.add(item.number);
            }
            const field = document.tryTo(() => document.resolve(item));
            if (!(field instanceof Map)) {
                continue;
            }
            const ownName = this.isEncrypted ? "" : document.getText(field, "T");
            const fullName = [ name, ownName ].filter((part) => part).join("."), fullType = document.getName(field, "FT") || type;
            // The children of the lowest level are only for its appearance, and don't have names.
            const kids = document.getArray(field, "Kids").filter((kid) => document.tryTo(() => document.resolve(kid).has("T")));
            if (kids.length > 0) {
                kids.reverse().forEach((kid) => pending.push({ item: kid, name: fullName, type: fullType }));
            } else if (++count <= 1000) {
                this.addField(node, field, fullName, fullType);
            }
        }
        if (count > 1000) {
            node.add("…", "and " + (count - 1000) + " more");
        }
        node.value = count + (count === 1 ? " field" : " fields");
    }

    addField(parent, field, name, type) {
        const { document } = this;
        const value = document.get(field, "V");
        const child = parent.add(name || "Field", PDF_FIELD_NAMES[type] || type || "Unknown");
        if (type !== "Sig" && value !== null && !(value instanceof PdfStream) && !this.isEncrypted) {
            child.add("Value", value instanceof PdfString ? pdfShorten(value.toString()) : this.describe(value));
        } else if (type === "Sig" && value instanceof Map) {
            const signer = this.isEncrypted ? "" : document.getText(value, "Name"), date = this.isEncrypted ? "" : document.getText(value, "M");
            child.add("Signed", signer || "Yes");
            if (date) {
                child.add("Date", pdfFormatDate(date));
            }
            child.add("Type", document.getName(value, "SubFilter") || document.getName(value, "Filter"));
        }
    }

    addAttachments() {
        const { document, results } = this;
        const names = document.getDictionary(this.catalog, "Names");
        const scripts = this.readTree(document.getDictionary(names, "JavaScript"), "Names");
        if (scripts.length > 0) {
            results.add("Scripts", scripts.length);
        }
        const files = this.readTree(document.getDictionary(names, "EmbeddedFiles"), "Names").filter(([ , file ]) => file instanceof Map);
        if (files.length === 0) {
            return;
        }
        const node = results.add("Attachments", files.length);
        addLimited(node, files.length, (i) => {
            const [ name, file ] = files[i];
            const label = this.isEncrypted ? "" : document.getText(file, "UF") || document.getText(file, "F") || String(name);
            const versions = document.getDictionary(file, "EF");
            const data = document.get(versions, "F") || document.get(versions, "UF");
            const child = node.add(label || "File " + (i + 1));
            if (data instanceof PdfStream) {
                const parameters = document.getDictionary(data.dictionary, "Params");
                const size = document.getNumber(parameters, "Size");
                child.value = size !== null ? size + " bytes" : data.length + " bytes in the document";
                const type = document.getName(data.dictionary, "Subtype"), modified = this.isEncrypted ? "" : document.getText(parameters, "ModDate");
                if (type) {
                    child.add("Type", type);
                }
                if (modified) {
                    child.add("Modified", pdfFormatDate(modified));
                }
            }
            const description = this.isEncrypted ? "" : document.getText(file, "Desc");
            if (description) {
                child.add("Description", pdfShorten(description));
            }
        });
    }

    addMetadata() {
        const { document, results, reader } = this;
        const stream = document.get(this.catalog, "Metadata");
        const isAi = this.pages.length > 0 && document.getDictionary(document.getDictionary(this.pages[0].page, "PieceInfo"), "Illustrator") !== null;
        if (isAi) {
            reader.setFormatDetails({ name: "AI", description: "Adobe Illustrator artwork, in PDF format.", extensions: [ "ai" ], wikiTitle: "Adobe Illustrator Artwork" });
        }
        if (!(stream instanceof PdfStream) || (this.isEncrypted && document.get(document.get(document.trailer, "Encrypt"), "EncryptMetadata") !== false)) {
            return;
        }
        let bytes = document.unpack(stream);
        // Illustrator and InDesign put a thumbnail inside, as text.
        const text = decodeString(bytes, "utf-8");
        const thumbnail = /<(?:xmpGImg|xapGImg):image>([^<]*)</.exec(text);
        if (thumbnail) {
            const data = document.tryTo(() => Uint8Array.from(atob(thumbnail[1].replace(/&#x?[0-9A-Fa-f]+;|\s/g, "")), (c) => c.charCodeAt(0)));
            if (data) {
                this.preview = addEmbeddedImage(results, "Thumbnail", new DataReader(data), 0, data.length);
            }
            bytes = new TextEncoder().encode(text.replace(/(<(?:xmpGImg|xapGImg):image>)[^<]*/g, "$1(image)"));
        }
        const conformance = /pdfaid:part(?:>|=["'])\s*(\d)/.exec(text), level = /pdfaid:conformance(?:>|=["'])\s*(\w)/.exec(text);
        if (conformance) {
            results.add("Conforms to", "PDF/A-" + conformance[1] + (level ? level[1].toLowerCase() : ""));
        }
        addXmp(results, bytes);
    }

    addTables() {
        const { document, results } = this;
        if (document.tables.length === 0) {
            return;
        }
        const node = results.add("Cross-reference tables", document.tables.length);
        addLimited(node, document.tables.length, (i) => {
            const { type, position, count, trailer } = document.tables[i];
            const child = node.add(type + " at offset " + position, count + " entries");
            const budget = { left: PDF_MAX_NODES_PER_OBJECT };
            trailer.forEach((value, key) => this.addValue(child, key, value, budget));
        }, 100);
    }

    // Lists the objects, along with summaries of the fonts and images among them.
    addObjects(node) {
        const { document, results } = this;
        const numbers = Array.from(document.entries.keys()).filter((number) => document.entries.get(number)).sort((a, b) => a - b);
        const counts = new Map(), fonts = [], images = [];
        const total = { left: PDF_MAX_OBJECT_NODES };
        let listed = 0, damaged = 0, examined = 0;
        for (const number of numbers.slice(0, PDF_MAX_EXAMINED_OBJECTS)) {
            let object;
            examined++;
            try {
                object = document.getObject(number);
            } catch (e) {
                damaged++;
                continue;
            }
            const dictionary = object instanceof PdfStream ? object.dictionary : object instanceof Map ? object : null;
            const type = document.getName(dictionary, "Type"), subtype = document.getName(dictionary, "Subtype");
            const kind = this.describeKind(object, type, subtype);
            counts.set(kind, (counts.get(kind) || 0) + 1);
            if (type === "Font" && dictionary.has("BaseFont")) {
                fonts.push({ number, dictionary, subtype });
            } else if (subtype === "Image" && object instanceof PdfStream) {
                images.push({ number, stream: object });
            }
            if (listed < PDF_MAX_OBJECTS && total.left > 0) {
                listed++;
                const child = node.add("Object " + number, kind + (object instanceof PdfStream ? ", " + this.describeStream(object) : ""));
                const budget = { left: Math.min(PDF_MAX_NODES_PER_OBJECT, total.left) }, before = budget.left;
                if (dictionary) {
                    dictionary.forEach((value, key) => this.addValue(child, key, value, budget));
                } else if (Array.isArray(object)) {
                    object.forEach((value, i) => this.addValue(child, String(i), value, budget));
                } else {
                    child.value = this.describe(object);
                }
                total.left -= before - budget.left + 1;
            }
        }
        if (examined - damaged > listed) {
            node.add("…", "and " + (numbers.length - damaged - listed) + " more");
        }
        node.value = numbers.length;
        if (damaged > 0 && !this.isEncrypted) {
            this.reader.addWarning(damaged + (damaged === 1 ? " object is" : " objects are") + " missing or damaged.");
        }
        if (examined < numbers.length) {
            this.reader.addWarning("This file has a very large number of objects, so only the first " + examined + " were examined.");
        }
        this.addFonts(results, fonts);
        this.addImages(results, images);
        const types = results.add("Types of objects");
        Array.from(counts).sort((a, b) => b[1] - a[1]).slice(0, 200).forEach(([ kind, count ]) => types.add(kind, count));
    }

    describeKind(object, type, subtype) {
        if (object instanceof PdfStream || object instanceof Map) {
            const name = [ type === "XObject" && subtype ? "" : type, subtype ].filter((part) => part).join(", ");
            return name || (object instanceof PdfStream ? "Stream" : "Dictionary");
        }
        return Array.isArray(object) ? "Array" : object instanceof PdfString ? "Text" : object instanceof PdfName ? "Name" : object === null ? "Null" : typeof object === "number" ? "Number" : "Boolean";
    }

    describeStream(stream) {
        const filters = this.document.getFilters(stream.dictionary).map((name) => PDF_FILTER_NAMES[name] || name);
        return stream.length + " bytes" + (filters.length > 0 ? " (" + filters.join(", ") + ")" : "");
    }

    describe(value) {
        if (value instanceof PdfName) {
            return "/" + value.name;
        }
        if (value instanceof PdfString) {
            const text = value.toString();
            // Identifiers and encrypted texts are binary.
            return this.isEncrypted || /[\0-\x08\x0E-\x1F\x7F]/.test(text) ? formatHexBytes(value.bytes) : "\"" + pdfShorten(text) + "\"";
        }
        if (Array.isArray(value)) {
            const items = value.slice(0, 32).map((item) => Array.isArray(item) || item instanceof Map ? "…" : this.describe(item));
            return "[ " + items.join(", ") + (value.length > 32 ? ", …" : "") + " ]";
        }
        return value instanceof Map ? "" : value instanceof PdfStream ? this.describeStream(value) : typeof value === "number" ? formatNumber(value, 6) : String(value);
    }

    // The budget is the number of nodes that can still be added.
    addValue(parent, key, value, budget) {
        if (budget.left <= 0) {
            if (budget.left === 0) {
                parent.add("…", "and more");
                budget.left--;
            }
            return;
        }
        budget.left--;
        const isSimpleArray = Array.isArray(value) && !value.some((item) => Array.isArray(item) || item instanceof Map);
        const node = parent.add(key, Array.isArray(value) && !isSimpleArray ? value.length + " items" : this.describe(value));
        if (value instanceof Map) {
            value.forEach((item, name) => this.addValue(node, name, item, budget));
        } else if (Array.isArray(value) && !isSimpleArray) {
            value.forEach((item, i) => this.addValue(node, String(i), item, budget));
        }
    }

    addFonts(parent, fonts) {
        const { document } = this;
        if (fonts.length === 0) {
            return;
        }
        // The parts of a composite font are listed under it.
        const parts = new Set(fonts.flatMap(({ dictionary }) => document.getArray(dictionary, "DescendantFonts")).filter((item) => item instanceof PdfReference).map((item) => item.number));
        const own = fonts.filter(({ number }) => !parts.has(number));
        const node = parent.add("Fonts", own.length);
        addLimited(node, own.length, (i) => {
            const { number, dictionary, subtype } = own[i];
            const inner = subtype === "Type0" ? document.tryTo(() => document.resolve(document.getArray(dictionary, "DescendantFonts")[0])) : dictionary;
            const descriptor = document.getDictionary(inner, "FontDescriptor");
            const isEmbedded = descriptor !== null && [ "FontFile", "FontFile2", "FontFile3" ].some((key) => descriptor.has(key));
            // Fonts that contain only some of the characters have a random prefix.
            const [ , prefix, name ] = /^(?:([A-Z]{6})\+)?([^]*)$/.exec(document.getName(dictionary, "BaseFont"));
            const innerType = inner !== dictionary ? document.getName(inner, "Subtype") : "";
            const child = node.add(name, subtype + (innerType ? " (" + innerType + ")" : "") + (isEmbedded ? ", embedded" + (prefix ? " partially" : "") : ", not embedded"));
            const encoding = document.get(dictionary, "Encoding");
            if (encoding instanceof PdfName) {
                child.add("Encoding", encoding.name);
            }
            child.add("Object", number);
        });
    }

    addImages(parent, images) {
        const { document, reader } = this;
        if (images.length === 0) {
            return;
        }
        const node = parent.add("Images", images.length);
        addLimited(node, images.length, (i) => {
            const { number, stream } = images[i];
            const { dictionary } = stream;
            const isMask = document.get(dictionary, "ImageMask") === true;
            // Images in JPEG 2000 format don't need to repeat their properties here.
            const [ width, height ] = [ "Width", "Height" ].map((key) => document.getNumber(dictionary, key) || "?");
            const child = node.add("Image " + (i + 1), width + " × " + height + (isMask ? ", mask" : "") + ", " + this.describeStream(stream));
            if (!isMask) {
                child.add("Color space", this.describeColorSpace(document.get(dictionary, "ColorSpace")));
            }
            const bits = document.getNumber(dictionary, "BitsPerComponent");
            if (bits) {
                child.add("Bits per channel", bits);
            }
            if (dictionary.has("SMask") || dictionary.has("Mask")) {
                child.add("Transparency", "Yes");
            }
            child.add("Object", number);
            const filters = document.getFilters(dictionary);
            if (i < PDF_MAX_IMAGES_SHOWN && filters.length === 1 && PDF_FILTER_NAMES[filters[0]] === "JPEG" && !this.isEncrypted) {
                addEmbeddedImage(child, "JPEG image", reader, stream.start, stream.length);
            }
        });
    }

    describeColorSpace(space, isBase) {
        const { document } = this;
        if (space instanceof PdfName) {
            return space.name;
        }
        if (!Array.isArray(space)) {
            return "Not specified";
        }
        const [ name, base ] = space.slice(0, 3).map((item) => document.tryTo(() => document.resolve(item)));
        const type = name instanceof PdfName ? name.name : "Unknown";
        if (type === "ICCBased" && base instanceof PdfStream) {
            return "ICC profile with " + (document.getNumber(base.dictionary, "N") || "?") + " channels";
        }
        return type === "Indexed" && !isBase ? "Palette, " + this.describeColorSpace(base, true) : type;
    }
}
