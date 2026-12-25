/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Databases of Palm OS, which are lists of records. E-books are the most common use.
 https://wiki.mobileread.com/wiki/PDB  https://wiki.mobileread.com/wiki/MOBI
 */

const PALM_TYPES = { BOOKMOBI: "Mobipocket e-book", TEXtREAd: "PalmDOC e-book", PNRdPPrs: "eReader e-book", TEXtTlDc: "TealDoc e-book", ToGoToGo: "iSilo e-book", DataPlkr: "Plucker e-book", BVokBDIC: "BDicty dictionary" };
const PALM_ATTRIBUTES = { 1: "resources", 2: "read-only", 8: "backup", 16: "can be replaced", 32: "reset after installation", 64: "can't be copied" };
const PALM_COMPRESSION = { 1: "None", 2: "PalmDOC (LZ77)", 17480: "Huffman" };
const PALM_MOBI_TYPES = { 2: "Book", 3: "PalmDOC book", 4: "Audio", 232: "Kindle book", 248: "Kindle Format 8", 257: "News", 258: "News feed", 259: "News magazine", 517: "PICS", 518: "Word", 519: "Excel", 520: "PowerPoint" };
const PALM_METADATA = { 100: "Author", 101: "Publisher", 102: "Imprint", 103: "Description", 104: "ISBN", 105: "Subject", 106: "Published", 107: "Review", 108: "Contributor", 109: "Rights", 112: "Source", 113: "ASIN", 118: "Price", 503: "Title", 524: "Language", 525: "Writing direction" };
const PALM_COVER = 201;

// Seconds from 1904, which times are relative to, until 1970
const PALM_EPOCH = 2082844800;

const PALM_MAX_TEXT = 1 << 22;
const PALM_MAX_PICTURES = 100;

function parsePalm(reader) {
    const results = new ResultNode("Palm database structure");
    try {
        const type = reader.getAsciiStringAt(60, 8), count = reader.ushortBeAt(76), header = results.add("Header"), offsets = [];
        // Newer programs count from 1970.
        const formatTime = (time) => formatDate((time >= PALM_EPOCH ? time - PALM_EPOCH : time) * 1000);
        reader.setFormatDetails({ name: { BOOKMOBI: "MOBI", TEXtREAd: "PalmDOC", PNRdPPrs: "eReader" }[type] || "PDB", description: (PALM_TYPES[type] || "Palm OS database") + "." });
        header.add("Name", reader.getStringAt(0, 32));
        header.add("Type", type + (PALM_TYPES[type] ? " (" + PALM_TYPES[type] + ")" : ""));
        header.add("Attributes", describeFlags(reader.ushortBeAt(32), PALM_ATTRIBUTES));
        header.add("Version", reader.ushortBeAt(34));
        [ [ 36, "Created" ], [ 40, "Changed" ], [ 44, "Backed up" ] ].forEach(([ position, name ]) => {
            if (reader.uintBeAt(position) !== 0) {
                header.add(name, formatTime(reader.uintBeAt(position)));
            }
        });
        for (let i = 0; i < count; i++) {
            offsets.push(reader.uintBeAt(78 + i * 8));
        }
        offsets.push(reader.length());
        const records = offsets.slice(0, count).map((start, i) => ({ start, size: Math.max(0, Math.min(offsets[i + 1], reader.length()) - start) }));
        if (records.some(({ start }) => start > reader.length())) {
            reader.addWarning("The file is truncated.");
        }
        if ((type === "BOOKMOBI" || type === "TEXtREAd") && count > 0) {
            palmReadBook(reader, results, records, type);
        } else if (type === "PNRdPPrs" && count > 0) {
            palmReadEreader(reader, results, records);
        }
        const node = results.add("Records", count);
        addLimited(node, count, (i) => {
            const { start, size } = records[i], signature = reader.getAsciiStringAt(start, Math.min(4, size));
            node.add("Record " + i, size + " bytes" + (/^[A-Z0-9]{4}$/.test(signature) ? " (" + signature + ")" : "") + (reader.byteAt(78 + i * 8 + 4) & 0x80 ? ", deleted" : ""));
        });
    } catch (e) {
        reader.addWarning("Error while reading Palm database: " + e);
    }
    return results;
}

function palmReadBook(reader, results, records, type) {
    const { start } = records[0], first = reader.subReader(start, records[0].size), node = results.add("Book");
    const compression = first.ushortBeAt(0), textCount = first.ushortBeAt(8), encryption = first.ushortBeAt(12), hasMobiHeader = first.matches(16, "MOBI"), headerSize = hasMobiHeader ? first.uintBeAt(20) : 0;
    const isUtf8 = hasMobiHeader && first.uintBeAt(28) === 65001;
    let picturesStart = records.length, extraFlags = 0;
    if (hasMobiHeader) {
        node.add("Title", first.getStringAt(first.uintBeAt(84), first.uintBeAt(88), isUtf8 ? "utf-8" : "windows-1252"));
        node.add("Type", describeEnum(first.uintBeAt(24), PALM_MOBI_TYPES));
        node.add("Format version", first.uintBeAt(36));
        picturesStart = first.uintBeAt(108);
        extraFlags = headerSize >= 228 && first.length() >= 244 ? first.ushortBeAt(242) : 0;
    }
    node.add("Compression", describeEnum(compression, PALM_COMPRESSION));
    node.add("Text", first.uintBeAt(4) + " bytes in " + textCount + " records");
    node.add("Encrypted", encryption === 0 ? "No" : "Yes");
    let cover = -1;
    if (hasMobiHeader && first.uintBeAt(128) & 0x40 && first.matches(16 + headerSize, "EXTH")) {
        const metadata = node.add("Metadata");
        let position = 16 + headerSize + 12;
        for (let i = first.uintBeAt(16 + headerSize + 8); i > 0 && position + 8 <= first.length(); i--) {
            const id = first.uintBeAt(position), size = first.uintBeAt(position + 4);
            if (size < 8) {
                break;
            }
            if (PALM_METADATA[id]) {
                metadata.add(PALM_METADATA[id], first.getStringAt(position + 8, size - 8, isUtf8 ? "utf-8" : "windows-1252"));
            } else if (id === PALM_COVER) {
                cover = first.uintBeAt(position + 8);
            }
            position += size;
        }
    }
    if (picturesStart < records.length) {
        const pictures = records.slice(picturesStart).filter((record) => reader.matches(record.start, "GIF8") || reader.matches(record.start, "BM") || reader.matches(record.start, [ 0xFF, 0xD8, 0xFF ]) || reader.matches(record.start, [ 0x89, 0x50, 0x4E, 0x47 ]));
        if (pictures.length > 0) {
            const list = results.add("Pictures", pictures.length), coverRecord = cover >= 0 ? records[picturesStart + cover] : null;
            addLimited(list, pictures.length, (i) => { addEmbeddedImage(list, pictures[i] === coverRecord ? "Cover" : "Picture " + (i + 1), reader, pictures[i].start, pictures[i].size); }, PALM_MAX_PICTURES);
        }
    }
    if (encryption !== 0) {
        reader.addWarning("This book is encrypted.");
        return;
    }

    let huffman = null;
    if (compression === 17480 && hasMobiHeader) {
        const index = first.uintBeAt(112), tables = records.slice(index, index + first.uintBeAt(116)).map((record) => reader.subReader(record.start, record.size));
        huffman = new PalmHuffman(tables);
    }
    const parts = [];
    let total = 0;
    for (let i = 1; i <= textCount && i < records.length && total < PALM_MAX_TEXT; i++) {
        const bytes = reader.bytesAt(records[i].start, palmGetTextSize(reader, records[i], extraFlags));
        parts.push(compression === 2 ? palmDecompress(bytes) : huffman ? huffman.decompress(bytes) : compression === 1 ? bytes.slice() : new Uint8Array(0));
        total += parts[parts.length - 1].length;
    }
    const text = new Uint8Array(total);
    parts.reduce((position, part) => {
        text.set(part, position);
        return position + part.length;
    }, 0);
    const source = decodeString(text.map((b) => b === 0 ? 32 : b), isUtf8 ? "utf-8" : "windows-1252");
    reader.setContent({ type: "text", text: type === "BOOKMOBI" ? htmlToText(source) : source.replace(/\r\n?/g, "\n"), note: total >= PALM_MAX_TEXT ? "Only the start of this book is shown." : "" });
}

// Records with text can end with other data, whose size is at the very end.
function palmGetTextSize(reader, { start, size }, flags) {
    for (let bits = flags >> 1; bits !== 0 && size > 0; bits >>= 1) {
        if (bits & 1) {
            let value = 0;
            for (let i = 0, shift = 0; i < 4 && size - 1 - i >= 0; i++, shift += 7) {
                const b = reader.byteAt(start + size - 1 - i);
                value |= (b & 0x7F) << shift;
                if (b & 0x80) {
                    break;
                }
            }
            size = Math.max(0, size - value);
        }
    }
    return flags & 1 && size > 0 ? Math.max(0, size - (reader.byteAt(start + size - 1) & 3) - 1) : size;
}

function palmDecompress(input) {
    const output = [];
    for (let i = 0; i < input.length;) {
        const c = input[i++];
        if (c >= 1 && c <= 8) {
            for (let n = 0; n < c && i < input.length; n++) {
                output.push(input[i++]);
            }
        } else if (c < 0x80) {
            output.push(c);
        } else if (c >= 0xC0) {
            output.push(32, c ^ 0x80);
        } else {
            const pair = c << 8 | input[i++], distance = pair >> 3 & 0x7FF;
            for (let n = (pair & 7) + 3; n > 0 && distance > 0 && distance <= output.length; n--) {
                output.push(output[output.length - distance]);
            }
        }
    }
    return Uint8Array.from(output);
}

// Codes of up to 32 bits that stand for phrases, which can contain codes themselves
class PalmHuffman {

    constructor([ huff, ...dictionaries ]) {
        const table1 = huff.uintBeAt(8), table2 = huff.uintBeAt(12);
        this.short = [];
        for (let i = 0; i < 256; i++) {
            const value = huff.uintBeAt(table1 + i * 4), length = value & 0x1F;
            this.short.push({ length, isFinal: (value & 0x80) !== 0, max: ((value >>> 8) + 1) * 2 ** (32 - length) - 1 });
        }
        this.min = [ 0 ];
        this.max = [ 0 ];
        for (let length = 1; length <= 32; length++) {
            this.min.push(huff.uintBeAt(table2 + (length - 1) * 8) * 2 ** (32 - length));
            this.max.push((huff.uintBeAt(table2 + (length - 1) * 8 + 4) + 1) * 2 ** (32 - length) - 1);
        }
        this.phrases = [];
        dictionaries.forEach((dictionary) => {
            const count = dictionary.uintBeAt(8), bits = dictionary.uintBeAt(12), size = Math.min(2 ** bits, count - this.phrases.length);
            for (let i = 0; i < size; i++) {
                const position = 16 + dictionary.ushortBeAt(16 + i * 2), length = dictionary.ushortBeAt(position);
                this.phrases.push({ bytes: dictionary.bytesAt(position + 2, length & 0x7FFF).slice(), isPlain: (length & 0x8000) !== 0 });
            }
        });
    }

    decompress(input, depth = 0) {
        const output = [], bitCount = input.length * 8;
        for (let position = 0; position < bitCount;) {
            const start = position >> 3, shift = position & 7, byte = (i) => input[start + i] || 0;
            // The next 32 bits
            const code = ((byte(0) << 24 | byte(1) << 16 | byte(2) << 8 | byte(3)) << shift | byte(4) >> 8 - shift) >>> 0, entry = this.short[code >>> 24];
            let { length, max } = entry;
            if (length === 0) {
                break;
            }
            if (!entry.isFinal) {
                while (length < 32 && code < this.min[length]) {
                    length++;
                }
                max = this.max[length];
            }
            position += length;
            if (position > bitCount) {
                break;
            }
            const phrase = this.phrases[Math.floor((max - code) / 2 ** (32 - length))];
            if (!phrase) {
                break;
            }
            if (!phrase.isPlain) {
                phrase.isPlain = true;
                phrase.bytes = depth < 32 ? this.decompress(phrase.bytes, depth + 1) : new Uint8Array(0);
            }
            for (const b of phrase.bytes) {
                output.push(b);
            }
            if (output.length > PALM_MAX_TEXT) {
                break;
            }
        }
        return Uint8Array.from(output);
    }
}

// Books of eReader (Palm Digital Media), whose text has its own markup
function palmReadEreader(reader, results, records) {
    const first = reader.subReader(records[0].start, records[0].size), compression = first.ushortBeAt(0), node = results.add("Book");
    node.add("Compression", describeEnum(compression, { 2: "PalmDOC (LZ77)", 10: "ZLIB" }));
    if (first.length() !== 132 || (compression !== 2 && compression !== 10)) {
        reader.addWarning("This book is encrypted.");
        return;
    }
    const textCount = first.ushortBeAt(12) - 1, pictureStart = first.ushortBeAt(40), metadataStart = first.ushortBeAt(44), parts = [];
    node.add("Records with text", textCount);
    if (first.ushortBeAt(24) === 1 && records[metadataStart]) {
        const values = decodeString(reader.bytesAt(records[metadataStart].start, records[metadataStart].size).map((b) => b === 0 ? 10 : b)).split("\n");
        [ "Title", "Author", "Copyright", "Publisher", "ISBN" ].forEach((name, i) => {
            if (values[i]) {
                node.add(name, values[i]);
            }
        });
    }
    const pictures = records.slice(pictureStart, metadataStart).filter(({ start, size }) => size > 62 && reader.matches(start, "PNG"));
    if (pictures.length > 0) {
        const list = results.add("Pictures", pictures.length);
        addLimited(list, pictures.length, (i) => { addEmbeddedImage(list, reader.getStringAt(pictures[i].start + 4, 32), reader, pictures[i].start + 62, pictures[i].size - 62); }, PALM_MAX_PICTURES);
    }
    let total = 0;
    for (let i = 1; i <= textCount && i < records.length && total < PALM_MAX_TEXT; i++) {
        const bytes = reader.bytesAt(records[i].start, records[i].size), part = compression === 2 ? palmDecompress(bytes) : inflate(bytes, { maxSize: 1 << 20 }).data;
        total += part.length;
        parts.push(decodeString(part.map((b) => b === 0 ? 32 : b)));
    }
    const text = parts.join("").replace(/\r\n?/g, "\n").replace(/\\p/g, "\n\n").replace(/\\a(\d{3})/g, (match, code) => decodeString(Uint8Array.of(code & 0xFF))).replace(/\\U([0-9a-f]{4})/gi, (match, code) => String.fromCharCode(parseInt(code, 16)))
        .replace(/\\m="[^"]*"/g, "[Picture]").replace(/\\(C\d|w|T|q|Q|F[nx]|S[pbd]|Fn|Sd|v|X\d)="[^"]*"/g, "").replace(/\\v[^]*?\\v/g, "").replace(/\\(X\d|S[pb]|[a-zA-Z-])/g, "").replace(/\\\\/g, "\\");
    reader.setContent({ type: "text", text: text.trim(), note: total >= PALM_MAX_TEXT ? "Only the start of this book is shown." : "" });
}
