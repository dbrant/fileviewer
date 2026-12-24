/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 The contents of QIC-40, QIC-80, and similar tapes, which were used for backups with floppy disk controllers. A tape is
 divided into segments of 32 sectors, the last 3 of which are for error correction, and usually not part of the file.
 The header segments are specified in QIC-80, and the table of volumes in QIC-113.
 */

const QIC_SEGMENT_SIZE = 29 * 1024, QIC_SECTOR_SIZE = 1024;
const QIC_HEADER_SIGNATURE = [ 0x55, 0xAA, 0x55, 0xAA ];
const QIC_VOLUME_SIZE = 128;

const QIC_FORMATS = { 2: "QIC-40 or QIC-80, 205 or 307.5 ft", 3: "1100 ft", 4: "Variable length", 5: "425 ft", 6: "Large segment numbers" };
const QIC_VOLUME_FLAGS = { 1: "vendor-specific", 2: "continues on other tapes", 4: "not verified", 0x10: "compressed data can span segments", 0x20: "directory after the data" };
const QIC_SYSTEMS = [ "Unknown", "DOS", "Unix", "OS/2", "Novell NetWare", "Windows NT", "DOS (extended format)", "Windows 95" ];

function parseQic(reader) {
    const results = new ResultNode("QIC tape structure");
    try {
        let position = 0;
        while (reader.matches(position, QIC_HEADER_SIGNATURE)) {
            qicAddHeader(results.add("Header segment"), reader, position);
            position += QIC_SEGMENT_SIZE;
        }
        if (reader.matches(position, "VTBL")) {
            const volumes = results.add("Volumes");
            let count = 0;
            for (let p = position; p + QIC_VOLUME_SIZE <= Math.min(reader.length(), position + QIC_SEGMENT_SIZE); p += QIC_VOLUME_SIZE) {
                if (reader.matches(p, "VTBL")) {
                    qicAddVolume(volumes, reader, p);
                    count++;
                } else if (reader.matches(p, "XTBL")) {
                    volumes.add("Unicode name of the previous volume", reader.getStringAt(p + 4, 88, "utf-16le").trim());
                } else if (reader.matches(p, "UTID")) {
                    volumes.add("Unicode name of the tape", reader.getStringAt(p + 4, 88, "utf-16le").trim());
                } else {
                    break;
                }
            }
            volumes.value = count;
            position += QIC_SEGMENT_SIZE;
        }
        if (position < reader.length()) {
            results.add("Data", (reader.length() - position) + " bytes");
        }
    } catch (e) {
        reader.addWarning("Error while reading QIC tape: " + e);
    }
    return results;
}

// Contains the year from bit 25, and the number of seconds since then as if each month had 31 days.
function qicFormatDate(value) {
    if (value === 0 || value === 0xFFFFFFFF) {
        return "None";
    }
    const seconds = value & 0x1FFFFFF, pad = (n) => String(n).padStart(2, "0"), days = Math.floor(seconds / 86400);
    return (1970 + (value >>> 25)) + "-" + pad(Math.floor(days / 31) + 1) + "-" + pad(days % 31 + 1) + " " + pad(Math.floor(seconds / 3600) % 24) + ":" + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

function qicAddHeader(node, reader, start) {
    const ushort = (offset) => reader.ushortLeAt(start + offset), date = (offset) => qicFormatDate(reader.uintLeAt(start + offset)), format = reader.byteAt(start + 4);
    const addText = (name, offset, size) => {
        const text = reader.getStringAt(start + offset, size).replace(/\0.*$/s, "").trim();
        if (text) {
            node.add(name, text);
        }
    };
    node.add("Format", describeEnum(format, QIC_FORMATS));
    // The largest tapes have numbers with more bits, in another place.
    if (format < 6) {
        node.add("Header segments", ushort(6) + ", " + ushort(8));
        node.add("Data segments", ushort(10) + " to " + ushort(12));
    }
    node.add("Formatted", date(14));
    node.add("Written", date(18));
    node.add("Segments per track", ushort(24));
    node.add("Tracks", reader.byteAt(start + 26));
    addText("Tape name", 30, 44);
    node.add("Named", date(74));
    node.add("Errors while formatting", ushort(128));
    node.add("Segments written", reader.uintLeAt(start + 130));
    node.add("First formatted", date(138));
    node.add("Times formatted", ushort(142));
    addText("Manufacturer", 146, 44);
    addText("Lot", 190, 44);
}

function qicAddVolume(parent, reader, start) {
    const ushort = (offset) => reader.ushortLeAt(start + offset), byte = (offset) => reader.byteAt(start + offset), text = (offset, size) => reader.getStringAt(start + offset, size).replace(/\0/g, "").trim();
    const node = parent.add(text(8, 44) || "Untitled"), flags = byte(56);
    node.add("Segments", ushort(4) + " to " + ushort(6));
    node.add("Created", qicFormatDate(reader.uintLeAt(start + 52)));
    node.add("Flags", describeFlags(flags, QIC_VOLUME_FLAGS));
    // This bit is also set if the entry complies with a newer specification, which moves some of the fields.
    const isExtended = (flags & 1) !== 0 && ushort(58) === 113, shift = isExtended ? 4 : 0;
    if (flags & 1 && !isExtended) {
        return;
    }
    if (isExtended) {
        node.add("Specification", "QIC-113, revision " + String.fromCharCode(64 + ushort(60)));
    }
    if (flags & 2) {
        node.add("Number of this tape", byte(57));
    }
    node.add("Password", reader.bytesAt(start + 84, 8).some((b) => b !== 0) ? "Yes" : "No");
    node.add("Size of the directory", reader.uintLeAt(start + 92) + " bytes");
    node.add("Size of the data", reader.uintLeAt(start + 96) + " bytes");
    node.add("System version", byte(100 + shift) + "." + byte(101 + shift));
    const label = text(102 + shift, 16);
    if (label) {
        node.add("Label of the source drive", label);
    }
    const compression = byte(120 + shift);
    node.add("Compressed", compression & 0x80 ? "Yes, " + ((compression & 0x3F) === 1 ? "Stac LZS (QIC-122)" : "method " + (compression & 0x3F)) : "No");
    if (isExtended) {
        node.add("System", describeEnum(byte(125), QIC_SYSTEMS));
    }
}
