/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// The gzip format, as specified in RFC 1952

const GZIP_SYSTEMS = { 0: "FAT (DOS, OS/2, Windows)", 1: "Amiga", 2: "VMS", 3: "Unix", 4: "VM/CMS", 5: "Atari TOS", 6: "HPFS (OS/2, Windows NT)", 7: "Macintosh", 8: "Z-System", 9: "CP/M", 10: "TOPS-20", 11: "NTFS (Windows)", 12: "QDOS",
    13: "Acorn RISC OS", 255: "Unknown" };
const GZIP_FLAGS = { 1: "text", 2: "header checksum", 4: "extra fields", 8: "name", 16: "comment" };
const GZIP_SPEEDS = { 0: "", 2: "best compression", 4: "fastest" };
const GZIP_MAX_MEMBERS_SHOWN = 100;

function parseGzip(reader) {
    const results = new ResultNode("GZIP structure");
    try {
        const parts = [];
        let position = 0, count = 0, total = 0, name = "";
        // Several files in sequence count as one.
        while (reader.matches(position, [ 0x1F, 0x8B ]) && total < INNER_FILE_MAX_SIZE) {
            const node = ++count <= GZIP_MAX_MEMBERS_SHOWN ? results.add("Member " + count) : new ResultNode();
            const member = gzipReadMember(node, reader, position, INNER_FILE_MAX_SIZE - total);
            name = name || member.name;
            total += member.data.length;
            parts.push(member.data);
            position = member.end;
            if (!member.complete) {
                reader.addWarning(total >= INNER_FILE_MAX_SIZE ? "Only the first " + (INNER_FILE_MAX_SIZE >> 20) + " MB were decompressed." : "The compressed data is damaged or truncated.");
                position = reader.length();
                break;
            }
        }
        if (count === 1) {
            results.nodes = results.nodes[0].nodes;
        } else {
            results.add("Members", count);
        }
        if (position < reader.length()) {
            results.add("Data after the end", (reader.length() - position) + " bytes");
        }
        let data = parts[0];
        if (parts.length > 1) {
            data = new Uint8Array(total);
            parts.reduce((offset, part) => {
                data.set(part, offset);
                return offset + part.length;
            }, 0);
        }
        addInnerFile(results, reader, data, name);
    } catch (e) {
        reader.addWarning("Error while reading GZIP: " + e);
    }
    return results;
}

function gzipReadMember(node, reader, start, maxSize) {
    const flags = reader.byteAt(start + 3), time = reader.uintLeAt(start + 4), speed = reader.byteAt(start + 8);
    let position = start + 10, name = "";
    const readText = () => {
        const end = reader.indexOf([ 0 ], position, Math.min(reader.length(), position + 65536));
        const text = decodeText(reader.bytesAt(position, end - position));
        position = end + 1;
        return text;
    };
    node.add("Compression", "Deflate" + (GZIP_SPEEDS[speed] ? " (" + GZIP_SPEEDS[speed] + ")" : ""));
    node.add("Flags", describeFlags(flags, GZIP_FLAGS));
    node.add("Modified", time ? formatDate(time * 1000) : "Not specified");
    node.add("System", describeEnum(reader.byteAt(start + 9), GZIP_SYSTEMS));
    if (flags & 4) {
        const size = reader.ushortLeAt(position);
        node.add("Extra fields", size + " bytes");
        position += 2 + size;
    }
    if (flags & 8) {
        name = readText();
        node.add("Name", name);
    }
    if (flags & 16) {
        node.add("Comment", readText());
    }
    position += flags & 2 ? 2 : 0;
    const input = reader.bytesAt(position, Math.min(reader.length() - position, INNER_FILE_MAX_SIZE)), { data, complete, inputSize } = inflate(input, { raw: true, maxSize });
    let end = position + inputSize;
    node.add("Compressed size", inputSize + " bytes");
    node.add("Size", data.length + " bytes");
    if (complete && end + 8 <= reader.length()) {
        const checksum = reader.uintLeAt(end);
        node.add("CRC-32", toHex(checksum, 8) + (checksum === crc32(data) ? " (correct)" : " (wrong)"));
        if (checksum !== crc32(data)) {
            reader.addWarning("The checksum of the data is wrong.");
        }
        end += 8;
    }
    return { name, data, complete, end };
}
