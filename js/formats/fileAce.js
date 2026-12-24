/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Archives made by WinAce. The compression isn't documented, but the headers are.

const ACE_HEADER_TYPES = { 0: "Archive", 1: "File", 2: "Recovery record" };
const ACE_ARCHIVE_FLAGS = { 1: "additional data", 2: "comment", 0x200: "self-extracting", 0x400: "256 KB dictionary for self-extraction", 0x800: "part of several volumes", 0x1000: "authenticity verified", 0x2000: "recovery record", 0x4000: "locked", 0x8000: "solid" };
const ACE_FILE_FLAGS = { 1: "additional data", 2: "comment", 0x1000: "continued from the previous volume", 0x2000: "continues in the next volume", 0x4000: "encrypted", 0x8000: "solid" };
const ACE_METHODS = { 0: "None", 1: "LZ77", 2: "Blocked (version 2)" };
const ACE_QUALITIES = [ "None", "Fastest", "Fast", "Normal", "Good", "Best" ];
const ACE_SYSTEMS = [ "DOS", "OS/2", "Windows 32-bit", "Unix", "Mac OS", "Windows NT", "Primos", "Apple GS", "Atari", "VAX VMS", "Amiga", "NeXT" ];

function parseAce(reader) {
    const results = new ResultNode("ACE structure");
    try {
        let position = 0, count = 0, totalSize = 0, totalPacked = 0;
        const files = new ResultNode("Files");
        while (position + 7 <= reader.length()) {
            const headerSize = reader.ushortLeAt(position + 2), type = reader.byteAt(position + 4), flags = reader.ushortLeAt(position + 5), start = position + 7, end = position + 4 + headerSize;
            if (headerSize < 3 || end > reader.length()) {
                reader.addWarning("The archive is damaged or truncated.");
                break;
            }
            // Archives with a wrong checksum are damaged, but might still be useful.
            const checksum = ~crc32(reader.bytesAt(position + 4, headerSize)) & 0xFFFF;
            if (checksum !== reader.ushortLeAt(position)) {
                reader.addWarning("The checksum of the header at offset " + position + " is wrong.");
            }
            let dataSize = flags & 1 && type !== 1 ? reader.uintLeAt(start) : 0;
            const readComment = (node, offset) => {
                if (flags & 2 && offset + 2 <= end) {
                    node.add("Comment", reader.ushortLeAt(offset) + " bytes, compressed");
                }
            };
            if (type === 0) {
                const node = results.add("Archive");
                node.add("Version to extract", reader.byteAt(start + 7) / 10);
                node.add("Version of the program", reader.byteAt(start + 8) / 10);
                node.add("System", describeEnum(reader.byteAt(start + 9), ACE_SYSTEMS));
                node.add("Volume", reader.byteAt(start + 10) + 1);
                node.add("Created", formatDosDate(reader.ushortLeAt(start + 13), reader.ushortLeAt(start + 11)));
                node.add("Flags", describeFlags(flags, ACE_ARCHIVE_FLAGS));
                const signatureSize = reader.byteAt(start + 23);
                if (signatureSize > 0) {
                    node.add("Made by", reader.getStringAt(start + 24, signatureSize));
                }
                readComment(node, start + 24 + signatureSize);
                dataSize = 0;
            } else if (type === 1) {
                const packed = reader.uintLeAt(start), size = reader.uintLeAt(start + 4), attributes = reader.uintLeAt(start + 12), nameSize = reader.ushortLeAt(start + 26);
                const name = reader.getStringAt(start + 28, nameSize), isFolder = (attributes & 0x10) !== 0;
                dataSize = packed;
                totalPacked += packed;
                totalSize += size;
                const node = ++count <= 10000 ? files.add(name.replace(/\\/g, "/"), isFolder ? "Folder" : size + " bytes") : new ResultNode();
                if (!isFolder) {
                    node.add("Compressed size", packed + " bytes" + (size > 0 ? " (" + formatNumber(packed / size * 100, 1) + "%)" : ""));
                    node.add("Compression", describeEnum(reader.byteAt(start + 20), ACE_METHODS) + ", " + (ACE_QUALITIES[reader.byteAt(start + 21)] || "unknown quality").toLowerCase());
                    node.add("Dictionary", (1 << (reader.ushortLeAt(start + 22) & 15)) + " KB");
                    // The checksum is stored without the last step of the usual calculation.
                    node.add("CRC-32", toHex(~reader.uintLeAt(start + 16) >>> 0, 8));
                }
                node.add("Modified", formatDosDate(reader.ushortLeAt(start + 10), reader.ushortLeAt(start + 8)));
                node.add("Attributes", describeFlags(attributes, WINDOWS_FILE_ATTRIBUTES));
                node.add("Flags", describeFlags(flags, ACE_FILE_FLAGS));
                readComment(node, start + 28 + nameSize);
            } else {
                results.add(describeEnum(type, ACE_HEADER_TYPES), (headerSize + 4 + dataSize) + " bytes");
            }
            position = end + dataSize;
        }
        if (position > reader.length()) {
            reader.addWarning("The archive is truncated.");
        }
        files.value = count;
        results.addResult(files);
        results.add("Total size", totalSize + " bytes, compressed to " + totalPacked + " bytes");
    } catch (e) {
        reader.addWarning("Error while reading ACE: " + e);
    }
    return results;
}
