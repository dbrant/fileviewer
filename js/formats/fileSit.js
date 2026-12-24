/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// StuffIt archives, which were common on the Macintosh: the original format, and the one of version 5

const SIT_METHODS = { 0: "None", 1: "Run-length", 2: "LZW", 3: "Huffman", 5: "LZ and Huffman (LZAH)", 6: "Fixed Huffman", 8: "Miller-Wegman", 13: "LZ77 and Huffman", 14: "Installer", 15: "Arsenic" };
const SIT_FOLDER_START = 32, SIT_FOLDER_END = 33;
const SIT_MAX_FILES = 10000;

// Seconds from the start of 1904, which times are relative to, until 1970
const SIT_EPOCH = 2082844800;

function parseSit(reader) {
    const results = new ResultNode("StuffIt structure");
    try {
        const sit = new SitArchive(reader, results);
        if (reader.matches(0, "StuffIt (c)")) {
            sit.readVersion5();
        } else {
            sit.readOriginal();
        }
        sit.files.value = sit.count;
        results.addResult(sit.files);
        results.add("Total size", sit.size + " bytes, compressed to " + sit.packedSize + " bytes");
    } catch (e) {
        reader.addWarning("Error while reading StuffIt: " + e);
    }
    return results;
}

class SitArchive {

    constructor(reader, results) {
        this.reader = reader;
        this.results = results;
        this.files = new ResultNode("Files");
        this.count = 0;
        this.size = 0;
        this.packedSize = 0;
    }

    formatDate(value) {
        return value === 0 ? "None" : formatDate((value - SIT_EPOCH) * 1000).replace(" UTC", "");
    }

    formatName(offset, length) {
        return this.reader.getStringAt(offset, length, "macintosh");
    }

    // The two forks each have { size, packedSize, method, crc }.
    addFile(parent, name, { type, creator, created, modified, data, resources }) {
        this.count++;
        const node = this.count <= SIT_MAX_FILES ? parent.add(name, data.size + " bytes") : new ResultNode();
        node.add("Type", type);
        node.add("Creator", creator);
        node.add("Created", this.formatDate(created));
        node.add("Modified", this.formatDate(modified));
        [ [ "Data", data ], [ "Resources", resources ] ].forEach(([ label, fork ]) => {
            this.size += fork.size;
            this.packedSize += fork.packedSize;
            if (fork.size > 0) {
                const child = node.add(label, fork.size + " bytes");
                child.add("Compressed size", fork.packedSize + " bytes (" + formatNumber(fork.packedSize / fork.size * 100, 1) + "%)");
                child.add("Compression", describeEnum(fork.method & 15, SIT_METHODS) + (fork.method & 0x10 ? ", encrypted" : ""));
                child.add("CRC-16", toHex(fork.crc, 4));
            }
        });
        return node;
    }

    readOriginal() {
        const { reader, results } = this;
        results.add("Files and folders at the top", reader.ushortBeAt(4));
        results.add("Archive size", reader.uintBeAt(6) + " bytes");
        results.add("Version", reader.byteAt(14));
        const parents = [ this.files ];
        let position = 22;
        while (position + 112 <= reader.length()) {
            const byte = (offset) => reader.byteAt(position + offset), uint = (offset) => reader.uintBeAt(position + offset);
            const resourceMethod = byte(0), dataMethod = byte(1), name = this.formatName(position + 3, Math.min(63, byte(2)));
            if ((resourceMethod & 0x6F) === SIT_FOLDER_END || (dataMethod & 0x6F) === SIT_FOLDER_END) {
                if (parents.length > 1) {
                    parents.pop();
                }
                position += 112;
            } else if ((resourceMethod & 0x6F) === SIT_FOLDER_START || (dataMethod & 0x6F) === SIT_FOLDER_START) {
                parents.push(parents[parents.length - 1].add(name, "Folder"));
                position += 112;
            } else {
                const resources = { size: uint(84), packedSize: uint(92), method: resourceMethod, crc: reader.ushortBeAt(position + 100) };
                const data = { size: uint(88), packedSize: uint(96), method: dataMethod, crc: reader.ushortBeAt(position + 102) };
                this.addFile(parents[parents.length - 1], name, { type: this.formatName(position + 66, 4), creator: this.formatName(position + 70, 4), created: uint(76), modified: uint(80), data, resources });
                position += 112 + resources.packedSize + data.packedSize;
            }
        }
        if (position > reader.length()) {
            reader.addWarning("The archive is truncated.");
        }
    }

    readVersion5() {
        const { reader, results } = this;
        const flags = reader.byteAt(83), topCount = reader.ushortBeAt(92);
        results.add("Made by", reader.getStringAt(0, 80).trim());
        results.add("Version", reader.byteAt(82));
        results.add("Encrypted", flags & 0x80 ? "Yes" : "No");
        results.add("Archive size", reader.uintBeAt(84) + " bytes");
        results.add("Files and folders at the top", topCount);
        // Files refer to their folder by its position.
        const folders = new Map(), end = reader.length();
        let position = reader.uintBeAt(94), remaining = topCount;
        while (remaining > 0 && position + 48 <= end) {
            const start = position, uint = (offset) => reader.uintBeAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset);
            if (uint(0) !== 0xA5A5A5A5) {
                reader.addWarning("The archive is damaged.");
                return;
            }
            const version = reader.byteAt(start + 4), headerEnd = start + ushort(6), itemFlags = reader.byteAt(start + 9), nameSize = ushort(30), size = uint(34);
            const isFolder = (itemFlags & 0x40) !== 0;
            remaining--;
            if (isFolder && size === 0xFFFFFFFF) {
                // This only marks the end of a folder.
                position = headerEnd;
                remaining++;
                continue;
            }
            const parent = folders.get(uint(26)) || this.files, passwordSize = isFolder ? 0 : reader.byteAt(start + 47), name = this.formatName(start + 48 + passwordSize, nameSize);
            let p = headerEnd;
            const hasResources = (reader.ushortBeAt(p) & 1) !== 0, type = this.formatName(p + 4, 4), creator = this.formatName(p + 8, 4);
            p += 14 + (version === 1 ? 22 : 18);
            const resources = { size: 0, packedSize: 0 };
            if (hasResources) {
                Object.assign(resources, { size: reader.uintBeAt(p), packedSize: reader.uintBeAt(p + 4), crc: reader.ushortBeAt(p + 8), method: reader.byteAt(p + 12) });
                p += 14 + reader.byteAt(p + 13);
            }
            if (isFolder) {
                const node = parent.add(name, "Folder");
                node.add("Created", this.formatDate(uint(10)));
                node.add("Modified", this.formatDate(uint(14)));
                folders.set(start, node);
                remaining += ushort(46);
                position = p;
            } else {
                const data = { size, packedSize: uint(38), crc: ushort(42), method: reader.byteAt(start + 46) };
                const node = this.addFile(parent, name, { type, creator, created: uint(10), modified: uint(14), data, resources });
                if (itemFlags & 0x20) {
                    node.add("Encrypted", "Yes");
                }
                position = p + resources.packedSize + data.packedSize;
            }
        }
        if (remaining > 0 || position > end) {
            reader.addWarning("The archive is truncated.");
        }
    }
}
