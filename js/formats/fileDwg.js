/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 AutoCAD drawings. The header, information, and preview are read for all versions since R13. For R13 to 2000, the objects
 are counted, too. Newer versions compress them. The drawing itself isn't rendered.
 https://www.opendesign.com/files/guestdownloads/OpenDesign_Specification_for_.dwg_files.pdf
 */

const DWG_VERSIONS = {
    "MC0.0": "1.1", "AC1.2": "1.2", "AC1.40": "1.4", "AC1.50": "2.0", "AC2.10": "2.10", AC1001: "2.22", AC1002: "2.5", AC1003: "2.6", AC1004: "R9", AC1006: "R10", AC1009: "R11/R12",
    AC1010: "R13 (early)", AC1011: "R13 (early)", AC1012: "R13", AC1013: "R14 (early)", AC1014: "R14", AC1015: "2000", AC1018: "2004", AC1021: "2007", AC1024: "2010", AC1027: "2013", AC1032: "2018"
};
const DWG_R13 = 1012, DWG_2004 = 1018, DWG_2007 = 1021;
const DWG_SECTIONS = [ "Variables", "Classes", "Object map", "Unused space", "Template", "Auxiliary header" ];
const DWG_SECTION_CLASSES = 1, DWG_SECTION_OBJECT_MAP = 2;
const DWG_SECURITY_FLAGS = [ "Encrypted data", "Encrypted properties", "", "", "Digital signature", "Time stamp" ];
const DWG_CODE_PAGES = { 1: "US-ASCII", 2: "ISO-8859-1", 28: "Windows-1250", 29: "Windows-1251", 30: "Windows-1252", 31: "Windows-932", 32: "Windows-936", 33: "Windows-949", 34: "Windows-950", 35: "Windows-1253", 36: "Windows-1254", 37: "Windows-1255", 38: "Windows-1256", 39: "Windows-1257", 40: "Windows-874" };
const DWG_PREVIEW_SENTINEL = [ 0x1F, 0x25, 0x6D, 0x07, 0xD4, 0x36, 0x28, 0x28, 0x9D, 0x57, 0xCA, 0x3F, 0x9D, 0x44, 0x10, 0x2B ];
const DWG_PREVIEW_BMP = 2, DWG_PREVIEW_WMF = 3, DWG_PREVIEW_PNG = 6, DWG_PREVIEW_TYPES = { 1: "Header", 2: "BMP", 3: "WMF", 6: "PNG" };
const DWG_SUMMARY_NAMES = [ "Title", "Subject", "Author", "Keywords", "Comments", "Last saved by", "Revision", "Base of links" ];
// Types up to 82. Others are defined by the classes of the file.
const DWG_OBJECT_TYPES = [
    "", "TEXT", "ATTRIB", "ATTDEF", "BLOCK", "ENDBLK", "SEQEND", "INSERT", "MINSERT", "", "VERTEX (2D)", "VERTEX (3D)", "VERTEX (MESH)", "VERTEX (PFACE)", "VERTEX (PFACE FACE)", "POLYLINE (2D)", "POLYLINE (3D)", "ARC", "CIRCLE", "LINE",
    "DIMENSION (ORDINATE)", "DIMENSION (LINEAR)", "DIMENSION (ALIGNED)", "DIMENSION (ANGLE OF 3 POINTS)", "DIMENSION (ANGLE OF 2 LINES)", "DIMENSION (RADIUS)", "DIMENSION (DIAMETER)", "POINT", "3DFACE", "POLYLINE (PFACE)", "POLYLINE (MESH)", "SOLID", "TRACE", "SHAPE", "VIEWPORT", "ELLIPSE", "SPLINE", "REGION", "3DSOLID", "BODY",
    "RAY", "XLINE", "DICTIONARY", "OLEFRAME", "MTEXT", "LEADER", "TOLERANCE", "MLINE", "BLOCK CONTROL", "BLOCK HEADER", "LAYER CONTROL", "LAYER", "STYLE CONTROL", "STYLE", "", "", "LTYPE CONTROL", "LTYPE", "", "", "VIEW CONTROL", "VIEW", "UCS CONTROL", "UCS", "VPORT CONTROL", "VPORT", "APPID CONTROL", "APPID", "DIMSTYLE CONTROL", "DIMSTYLE",
    "VP ENT HDR CONTROL", "VP ENT HDR", "GROUP", "MLINESTYLE", "OLE2FRAME", "DUMMY", "LONG TRANSACTION", "LWPOLYLINE", "HATCH", "XRECORD", "PLACEHOLDER", "VBA PROJECT", "LAYOUT"
];
const DWG_FIRST_CLASS = 500, DWG_JULIAN_1970 = 2440588, DWG_MAX_OBJECTS = 5000000, DWG_MAX_PROPERTIES = 1000;

function parseDwg(reader) {
    const results = new ResultNode("DWG structure");
    try {
        const code = reader.getStringAt(0, 6), version = Number(code.substring(2)) || 0;
        results.add("Version", (DWG_VERSIONS[code] ? "AutoCAD " + DWG_VERSIONS[code] : "Unknown") + " (" + code + ")");
        if (version < DWG_R13 || !/^AC\d{4}$/.test(code)) {
            return results;
        }
        results.add("Maintenance version", reader.byteAt(11));
        results.add("Text encoding", describeEnum(reader.ushortLeAt(19), DWG_CODE_PAGES));
        if (version < DWG_2004) {
            readDwgSections(reader, results);
        } else {
            results.add("Security", describeFlags(reader.uintLeAt(24), DWG_SECURITY_FLAGS));
            const strings = new DwgInfoReader(reader, version >= DWG_2007), summary = reader.uintLeAt(32), application = reader.uintLeAt(44);
            if (summary > 0 && summary < reader.length()) {
                readDwgSummary(strings, summary, results.add("Properties", ""));
            }
            if (version >= DWG_2007 && application > 0 && application < reader.length()) {
                readDwgApplication(strings, application, results.add("Application", ""));
            }
        }
        const preview = reader.uintLeAt(13);
        if (preview > 0 && reader.matches(preview, DWG_PREVIEW_SENTINEL)) {
            readDwgPreview(reader, results, preview + DWG_PREVIEW_SENTINEL.length);
        }
    } catch (e) {
        reader.addWarning("Error while reading DWG: " + e);
    }
    return results;
}

// Reads the text properties, which aren't compressed in most files.
class DwgInfoReader {
    constructor(reader, isUnicode) {
        this.reader = reader;
        this.isUnicode = isUnicode;
        this.position = 0;
    }

    readString() {
        const length = this.reader.ushortLeAt(this.position) * (this.isUnicode ? 2 : 1), start = this.position + 2;
        if (start + length > this.reader.length()) {
            throw new Error("Unexpected end of data.");
        }
        this.position = start + length;
        return decodeString(this.reader.bytesAt(start, length), this.isUnicode ? "utf-16le" : "windows-1252").replace(/\0.*$/s, "");
    }

    // A day and the milliseconds in it
    readDate() {
        const days = this.reader.uintLeAt(this.position), time = this.reader.uintLeAt(this.position + 4);
        this.position += 8;
        return days > 0 ? formatDate((days - DWG_JULIAN_1970) * 86400000 + time) : "";
    }
}

function readDwgSummary(strings, start, node) {
    const add = (name, value) => value && node.add(name, value);
    strings.position = start;
    DWG_SUMMARY_NAMES.forEach((name) => add(name, strings.readString()));
    const days = strings.reader.uintLeAt(strings.position), time = strings.reader.uintLeAt(strings.position + 4);
    if (days > 0 || time > 0) {
        add("Time spent on editing", formatDuration(days * 86400 + Math.floor(time / 1000)));
    }
    strings.position += 8;
    add("Created", strings.readDate());
    add("Modified", strings.readDate());
    const count = strings.reader.ushortLeAt(strings.position);
    strings.position += 2;
    for (let i = 0; i < Math.min(count, DWG_MAX_PROPERTIES); i++) {
        const name = strings.readString();
        node.add(name || "Without a name", strings.readString());
    }
}

// Each text comes after a checksum.
function readDwgApplication(strings, start, node) {
    strings.position = start + 4;
    strings.readString();
    strings.position += 4;
    [ "Version", "Comment", "Product" ].forEach((name) => {
        strings.position += 16;
        node.add(name, strings.readString());
    });
}

function readDwgPreview(reader, results, start) {
    const count = reader.byteAt(start + 4), node = results.add("Preview", "");
    for (let i = 0; i < count; i++) {
        const entry = start + 5 + i * 9, type = reader.byteAt(entry), offset = reader.uintLeAt(entry + 1), size = reader.uintLeAt(entry + 5), child = node.add(DWG_PREVIEW_TYPES[type] || "Type " + type, size + " bytes");
        child.add("Offset", offset);
        if (offset + size > reader.length() || size < 40) {
            continue;
        }
        let bytes = reader.bytesAt(offset, size);
        if (type === DWG_PREVIEW_BMP) {
            bytes = addDwgBitmapHeader(bytes);
        }
        if (type === DWG_PREVIEW_BMP || type === DWG_PREVIEW_PNG || type === DWG_PREVIEW_WMF) {
            const blob = addInnerPicture(child, "Picture", reader, bytes);
            if (blob) {
                reader.setEmbeddedPreview(blob);
                reader.setContent({ type: "image", blob, note: "Preview" });
            }
        }
    }
}

// The bitmap has no file header.
function addDwgBitmapHeader(bytes) {
    const result = new Uint8Array(14 + bytes.length), view = new DataView(result.buffer);
    result.set(bytes, 14);
    const headerSize = view.getUint32(14, true), bits = view.getUint16(28, true), colors = bits <= 8 ? view.getUint32(46, true) || 1 << bits : 0;
    view.setUint16(0, 0x424D);
    view.setUint32(2, result.length, true);
    view.setUint32(10, 14 + headerSize + colors * 4, true);
    return result;
}

function readDwgSections(reader, results) {
    const count = reader.uintLeAt(21), node = results.add("Sections", count), sections = [];
    for (let i = 0; i < Math.min(count, 32); i++) {
        const number = reader.byteAt(25 + i * 9), offset = reader.uintLeAt(26 + i * 9), size = reader.uintLeAt(30 + i * 9), child = node.add(DWG_SECTIONS[number] || "Unknown", size + " bytes");
        child.add("Offset", offset);
        sections[number] = { offset, size };
    }
    const classes = sections[DWG_SECTION_CLASSES] ? readDwgClasses(reader, sections[DWG_SECTION_CLASSES]) : [];
    if (classes.length > 0) {
        const list = results.add("Classes", classes.length);
        classes.forEach(({ name, application }) => list.add(name, application));
    }
    if (sections[DWG_SECTION_OBJECT_MAP]) {
        const types = new Map(classes.map(({ number, name }) => [ number, name ])), counts = new Map(), offsets = readDwgObjectMap(reader, sections[DWG_SECTION_OBJECT_MAP]);
        offsets.forEach((offset) => {
            // The size has 15 bits per part, and is followed by the type.
            let position = offset;
            while (position + 2 < reader.length() && reader.ushortLeAt(position) & 0x8000) {
                position += 2;
            }
            if (position + 5 <= reader.length()) {
                const type = new DwgBitReader(reader.bytesAt(position + 2, 3)).readShort(), name = DWG_OBJECT_TYPES[type] || types.get(type) || "Type " + type;
                counts.set(name, (counts.get(name) || 0) + 1);
            }
        });
        const list = results.add("Objects", offsets.length);
        [ ...counts ].sort((a, b) => b[1] - a[1]).forEach(([ name, value ]) => list.add(name, value));
    }
}

// Returns the offsets of the objects. Each is relative to the one before it.
function readDwgObjectMap(reader, { offset, size }) {
    const offsets = [], end = Math.min(offset + size, reader.length());
    let position = offset;
    const readNumber = () => {
        let value = 0, scale = 1, byte;
        do {
            byte = reader.byteAt(position++);
            value += (byte & 0x7F) * scale;
            scale *= 128;
        } while (byte & 0x80);
        // The highest bit of the last byte is the sign.
        return byte & 0x40 ? scale / 2 - value : value;
    };
    while (position + 2 < end && offsets.length < DWG_MAX_OBJECTS) {
        const next = position + reader.ushortBeAt(position);
        if (next <= position + 2 || next > end) {
            break;
        }
        position += 2;
        let current = 0;
        while (position < next) {
            readNumber();
            current += readNumber();
            offsets.push(current);
        }
        position = next + 2;
    }
    return offsets;
}

// Reads the classes that applications have added. They are between two signatures.
function readDwgClasses(reader, { offset, size }) {
    const classes = [];
    if (size < 38 || offset + size > reader.length()) {
        return classes;
    }
    const length = Math.min(reader.uintLeAt(offset + 16), size - 38), bits = new DwgBitReader(reader.bytesAt(offset + 20, length));
    // The last byte is only filled up.
    while (bits.position + 8 < length * 8) {
        const number = bits.readShort();
        bits.readShort();
        const application = bits.readText();
        bits.readText();
        const name = bits.readText();
        bits.readBits(1);
        bits.readShort();
        if (number < DWG_FIRST_CLASS) {
            break;
        }
        classes.push({ number, name, application });
    }
    return classes;
}

class DwgBitReader {
    constructor(bytes) {
        this.bytes = bytes;
        this.position = 0;
    }

    readBits(count) {
        let value = 0;
        for (let i = 0; i < count; i++, this.position++) {
            if (this.position >= this.bytes.length * 8) {
                throw new Error("Unexpected end of data.");
            }
            value = value * 2 + (this.bytes[this.position >> 3] >> (7 - (this.position & 7)) & 1);
        }
        return value;
    }

    // Common values have a short form.
    readShort() {
        switch (this.readBits(2)) {
            case 0:
                return this.readBits(8) + this.readBits(8) * 256;
            case 1:
                return this.readBits(8);
            case 2:
                return 0;
        }
        return 256;
    }

    readText() {
        return decodeString(Uint8Array.from({ length: this.readShort() }, () => this.readBits(8)), "windows-1252").replace(/\0.*$/s, "");
    }
}
