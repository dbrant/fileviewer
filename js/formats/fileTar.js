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

const TAR_BLOCK_SIZE = 512;

const TAR_TYPES = {
    "0": "File", "1": "Hard link", "2": "Symbolic link", "3": "Character device", "4": "Block device", "5": "Directory", "6": "FIFO", "7": "Contiguous file",
    "A": "Access control list", "D": "Directory with a list of its files", "E": "Extended attributes", "I": "Inode metadata",
    "M": "Rest of a file from the previous volume", "N": "List of long names", "S": "Sparse file", "V": "Volume label"
};

// How each type is counted in the summary. Types that aren't here are counted as other entries.
const TAR_TYPE_GROUPS = { "0": "files", "7": "files", "S": "files", "M": "files", "1": "hard links", "2": "symbolic links", "5": "directories", "D": "directories" };

// Many formats are really TAR files. They can be recognized by the names of the files inside.
const TAR_FILE_TYPES = [
    { type: "Virtual machine (Open Virtualization Format)", extension: "OVA", files: [ /^[^/]+\.ovf$/ ] },
    { type: "RubyGems package", extension: "GEM", files: [ "metadata.gz", "data.tar.gz" ] },
    { type: "Synology package", extension: "SPK", files: [ "INFO", "package.tgz" ] },
    { type: "Docker image", extension: "TAR", files: [ "manifest.json", /^([0-9a-f]{64}(\/layer\.tar|\.json)|blobs\/sha256\/[0-9a-f]{64})$/ ] },
    { type: "OCI container image", extension: "TAR", files: [ "oci-layout", "index.json" ] }
];

// Attributes that replace a field of the header, or that are shown under another name
const TAR_KNOWN_ATTRIBUTES = /^(path|linkpath|size|uid|gid|uname|gname|mtime|atime|ctime|LIBARCHIVE\.creationtime|GNU\.sparse\..*)$/;

const TAR_MAX_ENTRIES = 10000;
const TAR_MAX_DAMAGE_WARNINGS = 10;
const TAR_MAX_EXTENSION_SIZE = 1 << 24;

// There is no directory, so all of the headers have to be read. This is how much data to load for
// that at most. It takes a few seconds.
const TAR_LOAD_LIMIT = 1 << 30;

function parseTar(reader) {
    const results = new ResultNode("TAR structure");
    try {
        const tar = new TarArchive(reader);
        try {
            tar.read();
        } catch (e) {
            reader.addWarning("Error while reading TAR: " + e);
        }
        const hasFile = (pattern) => tar.names.some((name) => typeof pattern === "string" ? name === pattern : pattern.test(name));
        const type = TAR_FILE_TYPES.find((item) => item.files.every(hasFile));
        results.add("File type", type ? type.type : "Standard TAR file");
        results.add("File extension", type ? type.extension : "TAR");
        if (type) {
            reader.setFormatDetails({ name: type.extension, description: type.type + "." });
        }
        if (tar.variants.size > 0) {
            results.add("Variant", Array.from(tar.variants).join(", "));
        }
        tar.labels.forEach((label) => results.add("Volume label", label));
        if (tar.globalAttributes.size > 0) {
            tarAddAttributes(results.add("Global attributes"), tar.globalAttributes);
        }
        results.addResult(tar.files.finish("Files", tar.isIncomplete));
        if (tar.extraFiles.count > 0) {
            results.addResult(tar.extraFiles.finish("Files after the end of the archive", tar.isIncomplete));
        }
        tar.notes.forEach(([ name, value ]) => results.add(name, value));
    } catch (e) {
        reader.addWarning("Error while reading TAR: " + e);
    }
    return results;
}

// Reads a number in octal, or in binary if the first bit is set. Returns null if the field is blank.
function tarReadNumber(reader, offset, length) {
    const bytes = reader.bytesAt(offset, length);
    if (bytes[0] & 0x80) {
        // The next bit is the sign.
        const first = bytes[0] & 0x40 ? bytes[0] - 256 : bytes[0] & 0x3F;
        return bytes.subarray(1).reduce((value, b) => value * 256 + b, first);
    }
    const match = /^[ \0]*(-?[0-7]+)/.exec(String.fromCharCode(...bytes));
    return match ? parseInt(match[1], 8) : null;
}

function tarReadText(reader, offset, length) {
    const bytes = reader.bytesAt(offset, length), end = bytes.indexOf(0);
    return decodeText(end < 0 ? bytes : bytes.subarray(0, end));
}

function tarIsEmptyBlock(reader, offset) {
    return reader.bytesAt(offset, TAR_BLOCK_SIZE).every((b) => b === 0);
}

function tarDescribeMode(mode) {
    const letters = Array.from("rwxrwxrwx", (letter, i) => mode & (0x100 >> i) ? letter : "-");
    [ [ 0x800, 2, "s" ], [ 0x400, 5, "s" ], [ 0x200, 8, "t" ] ].forEach(([ bit, index, letter ]) => {
        if (mode & bit) {
            letters[index] = letters[index] === "-" ? letter.toUpperCase() : letter;
        }
    });
    return (mode & 0xFFF).toString(8).padStart(4, "0") + " (" + letters.join("") + ")";
}

function tarDescribeOwner(name, id) {
    return name && id !== null ? name + " (" + id + ")" : name || String(id);
}

// The values are usually text, but extended attributes of files can be anything.
function tarAddAttributes(node, attributes) {
    attributes.forEach((bytes, name) => {
        const text = decodeText(bytes).replace(/\0$/, "");
        const isBinary = /[\0-\x08\x0E-\x1F\x7F\uFFFD]/.test(text);
        node.add(name, isBinary ? formatHexBytes(bytes) : text.length > 1000 ? text.substring(0, 1000) + "…" : text);
    });
}

// The part of the tree that describes the files, and their totals
class TarFileList {

    constructor() {
        this.node = new ResultNode();
        this.count = 0;
        this.size = 0;
        this.groups = new Map();
    }

    add(entry) {
        const group = TAR_TYPE_GROUPS[entry.type] || "other entries";
        this.count++;
        this.size += entry.size;
        this.groups.set(group, (this.groups.get(group) || 0) + 1);
        if (this.count <= TAR_MAX_ENTRIES) {
            this.describe(entry);
        }
    }

    describe(entry) {
        const { type } = entry;
        const typeName = TAR_TYPES[type] || "Unknown type (" + type + ")";
        let value = typeName;
        if (type === "0") {
            value = entry.size + " bytes";
        } else if (type === "1" || type === "2") {
            value += " to " + entry.link;
        } else if (type === "3" || type === "4") {
            value += " " + entry.device;
        } else if (entry.size > 0) {
            value += ", " + entry.size + " bytes";
        }
        const node = this.node.add(entry.name, value);
        if (entry.isSparse) {
            node.add("Size in the archive", entry.storedSize + " bytes, without the empty parts");
        }
        [ [ "Modified", entry.modified ], [ "Accessed", entry.accessed ], [ "Status changed", entry.changed ], [ "Created", entry.created ] ].forEach(([ key, time ]) => {
            if (time !== null) {
                node.add(key, formatDate(time * 1000));
            }
        });
        if (entry.mode !== null) {
            node.add("Permissions", tarDescribeMode(entry.mode));
        }
        if (entry.userName || entry.userId !== null) {
            node.add("Owner", tarDescribeOwner(entry.userName, entry.userId));
        }
        if (entry.groupName || entry.groupId !== null) {
            node.add("Group", tarDescribeOwner(entry.groupName, entry.groupId));
        }
        tarAddAttributes(node, entry.attributes);
        node.add("Offset", entry.offset);
    }

    finish(title, isIncomplete) {
        const groups = Array.from(this.groups, ([ name, count ]) => name + ": " + count).join(", ");
        this.node.key = title;
        this.node.value = (isIncomplete ? "At least " : "") + this.count + (groups ? " (" + groups + ")" : "") + ", " + this.size + " bytes when unpacked";
        if (this.count > TAR_MAX_ENTRIES) {
            this.node.add("…", "and " + (this.count - TAR_MAX_ENTRIES) + " more");
        }
        return this.node;
    }
}

class TarArchive {

    constructor(reader) {
        this.reader = reader;
        this.files = new TarFileList();
        // Appended archives, or whatever was left in the memory of the program that wrote the tape
        this.extraFiles = new TarFileList();
        this.names = [];
        this.labels = [];
        this.notes = [];
        this.variants = new Set();
        this.globalAttributes = new Map();
        this.hasEnded = false;
        this.isTruncated = false;
        this.damageCount = 0;
        this.isIncomplete = false;
        this.loadedSize = 0;
        this.lastLoaded = -1;
    }

    read() {
        const { reader } = this;
        const length = reader.length();
        let position = 0;
        while (position + TAR_BLOCK_SIZE <= length && this.allowLoading(position)) {
            if (looksLikeTar(reader, position)) {
                position = this.readEntry(position);
                continue;
            }
            const isEnd = !this.hasEnded && tarIsEmptyBlock(reader, position);
            const { next, firstUsed } = this.findHeader(position);
            if (isEnd) {
                this.hasEnded = true;
                if (firstUsed >= 0) {
                    this.notes.push([ "Data after the end of the archive", (length - firstUsed) + " bytes, at offset " + firstUsed ]);
                }
            } else if (!this.hasEnded) {
                if (this.files.count > 0) {
                    this.addDamage("The archive is damaged. " + (next < length ? "There is no file header at offset " + position + ", and the next one is at " + next + "."
                        : "There are no more file headers from offset " + position + "."));
                }
            }
            position = next;
        }
        if (this.damageCount > TAR_MAX_DAMAGE_WARNINGS) {
            reader.addWarning("The archive is damaged in " + (this.damageCount - TAR_MAX_DAMAGE_WARNINGS) + " more places.");
        }
        if (this.files.count === 0 && !this.hasEnded) {
            reader.addWarning("No files were found. This might not be a TAR file.");
        } else if (this.isIncomplete) {
            reader.addWarning("This archive is very large, so only the first " + Math.floor(position / 1048576) + " MB were read. There can be more files after that.");
        } else if (!this.hasEnded && !this.isTruncated) {
            reader.addWarning("The archive has no end marker, so it might be truncated.");
        }
    }

    addDamage(message) {
        this.damageCount++;
        if (this.damageCount <= TAR_MAX_DAMAGE_WARNINGS) {
            this.reader.addWarning(message);
        }
    }

    // Keeps track of how much of the file gets loaded.
    allowLoading(position) {
        const block = Math.floor(position / READER_BLOCK_SIZE);
        if (block !== this.lastLoaded) {
            this.lastLoaded = block;
            this.loadedSize += READER_BLOCK_SIZE;
            this.isIncomplete = this.loadedSize > TAR_LOAD_LIMIT;
        }
        return !this.isIncomplete;
    }

    // Returns the position of the next header, or the end of the file. Also returns the position of
    // the first block that isn't empty, or -1.
    findHeader(position) {
        const { reader } = this;
        const length = reader.length();
        let firstUsed = -1;
        for (; position < length && this.allowLoading(position); position += TAR_BLOCK_SIZE) {
            if (firstUsed < 0 && !tarIsEmptyBlock(reader, position)) {
                firstUsed = position;
            }
            if (firstUsed >= 0 && looksLikeTar(reader, position)) {
                break;
            }
        }
        return { next: Math.min(position, length), firstUsed };
    }

    // Reads the header of a file, and any headers before it that extend it. Returns the position
    // after its data.
    readEntry(offset) {
        const { reader } = this;
        const attributes = new Map(this.globalAttributes);
        const longNames = {};
        let position = offset, hasExtension = false;
        while (looksLikeTar(reader, position)) {
            const type = this.readType(position);
            const start = position + TAR_BLOCK_SIZE;
            if (!/[xXgLK]/.test(type)) {
                return this.readFile(position, type, offset, attributes, longNames);
            }
            const size = Math.max(0, tarReadNumber(reader, position + 124, 12) || 0);
            if (type === "L" || type === "K") {
                longNames[type] = tarReadText(reader, start, Math.min(size, TAR_MAX_EXTENSION_SIZE));
            } else {
                const targets = type === "g" ? [ this.globalAttributes, attributes ] : [ attributes ];
                this.readAttributes(start, Math.min(size, TAR_MAX_EXTENSION_SIZE), targets);
            }
            hasExtension = type !== "g";
            position = this.skipData(start, size, "The header at offset " + position);
        }
        if (hasExtension && !this.isTruncated) {
            this.addDamage("The extended header at offset " + offset + " isn't followed by a file.");
        }
        return position;
    }

    readType(position) {
        const { reader } = this;
        const type = String.fromCharCode(reader.byteAt(position + 156));
        if (/[DKLMNSV]/.test(type) && !reader.matches(position + 257, "ustar\0")) {
            // These don't always have the signature.
            this.variants.add("GNU tar");
        } else if (/[xXg]/.test(type)) {
            this.variants.delete("POSIX ustar");
            this.variants.add(type === "X" ? "Solaris" : "POSIX pax");
        } else if (reader.matches(position + 257, "ustar\0")) {
            if (reader.matches(position + 508, "tar\0")) {
                this.variants.add("star");
            } else if (!this.variants.has("POSIX pax") && !this.variants.has("Solaris")) {
                this.variants.add("POSIX ustar");
            }
        } else {
            this.variants.add(reader.matches(position + 257, "ustar ") ? "GNU tar" : "Unix V7");
        }
        // Old archives have a null for files. Some have a space.
        return type === "\0" || type === " " ? "0" : type;
    }

    readFile(position, type, offset, attributes, longNames) {
        const { reader } = this;
        const isPosix = reader.matches(position + 257, "ustar\0"), isGnu = reader.matches(position + 257, "ustar ");
        const isStar = isPosix && reader.matches(position + 508, "tar\0");
        const getText = (name) => attributes.has(name) ? decodeText(attributes.get(name)) : null;
        const getNumber = (name, fieldOffset, fieldLength) => {
            const value = attributes.has(name) ? parseFloat(getText(name)) : NaN;
            return isNaN(value) ? (fieldOffset ? tarReadNumber(reader, position + fieldOffset, fieldLength) : null) : value;
        };

        let name = longNames.L || tarReadText(reader, position, 100);
        if (isPosix && !longNames.L) {
            const prefix = tarReadText(reader, position + 345, isStar ? 131 : 155);
            name = prefix ? prefix + "/" + name : name;
        }
        name = getText("GNU.sparse.name") || getText("path") || name;
        if (type === "0" && name.endsWith("/")) {
            // The original format has no type for directories.
            type = "5";
        }

        let start = position + TAR_BLOCK_SIZE;
        let storedSize = getNumber("size", 124, 12) || 0;
        let size = getNumber("GNU.sparse.realsize") || getNumber("GNU.sparse.size") || storedSize;
        let isSparse = Array.from(attributes.keys()).some((key) => key.startsWith("GNU.sparse."));
        if (type === "S" && isGnu) {
            isSparse = true;
            size = tarReadNumber(reader, position + 483, 12) || 0;
            // The rest of the list of used parts can be in more blocks after the header.
            for (let hasMore = reader.byteAt(position + 482); hasMore && start + TAR_BLOCK_SIZE <= reader.length(); start += TAR_BLOCK_SIZE) {
                hasMore = reader.byteAt(start + 504);
            }
        }
        if (/[1-6]/.test(type) && storedSize > 0) {
            // Links can have the size of the file that they refer to, usually without its data.
            if (start >= reader.length() || looksLikeTar(reader, start) || tarIsEmptyBlock(reader, start)) {
                storedSize = 0;
            }
            size = storedSize;
        }

        if (type === "V") {
            this.labels.push(name);
            return this.skipData(start, storedSize, "The volume label");
        }
        // Access times are in different places, and are often zero if unused.
        const accessField = isStar ? 476 : isGnu ? 345 : 0, changeField = isStar ? 488 : isGnu ? 357 : 0;
        const entry = {
            type, name, offset, size, storedSize, isSparse,
            link: getText("linkpath") || longNames.K || tarReadText(reader, position + 157, 100),
            mode: tarReadNumber(reader, position + 100, 8),
            userId: getNumber("uid", 108, 8),
            groupId: getNumber("gid", 116, 8),
            userName: getText("uname") || (isPosix || isGnu ? tarReadText(reader, position + 265, 32) : ""),
            groupName: getText("gname") || (isPosix || isGnu ? tarReadText(reader, position + 297, 32) : ""),
            modified: getNumber("mtime", 136, 12),
            accessed: getNumber("atime", accessField, 12) || null,
            changed: getNumber("ctime", changeField, 12) || null,
            created: getNumber("LIBARCHIVE.creationtime"),
            device: (tarReadNumber(reader, position + 329, 8) || 0) + ", " + (tarReadNumber(reader, position + 337, 8) || 0),
            attributes: new Map(Array.from(attributes).filter(([ key ]) => !TAR_KNOWN_ATTRIBUTES.test(key) && attributes.get(key) !== this.globalAttributes.get(key)))
        };
        (this.hasEnded ? this.extraFiles : this.files).add(entry);
        if (!this.hasEnded && this.names.length < TAR_MAX_ENTRIES) {
            this.names.push(name.replace(/^\.\//, ""));
        }
        return this.skipData(start, storedSize, name);
    }

    // Returns the position of the block after some data.
    skipData(start, size, name) {
        const { reader } = this;
        if (!(size >= 0 && size <= Number.MAX_SAFE_INTEGER)) {
            this.addDamage("\"" + name + "\" has an invalid size.");
            return start;
        }
        if (start + size > reader.length() && !this.hasEnded) {
            this.isTruncated = true;
            reader.addWarning("The archive is truncated, or continues on another volume. \"" + name + "\" should have " + size + " bytes, but there are only "
                + Math.max(0, reader.length() - start) + ".");
        }
        return start + Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    }

    // Each attribute is a line of text that starts with its own length: "length name=value".
    readAttributes(offset, size, targets) {
        const bytes = this.reader.bytesAt(offset, size);
        let position = 0;
        while (position < bytes.length && bytes[position] !== 0) {
            const space = bytes.indexOf(0x20, position);
            const digits = space < 0 || space - position > 10 ? "" : String.fromCharCode(...bytes.subarray(position, space));
            const end = position + parseInt(digits, 10), equals = bytes.indexOf(0x3D, space);
            if (!/^\d+$/.test(digits) || end > bytes.length || equals < 0 || equals >= end) {
                this.addDamage("The extended header at offset " + (offset - TAR_BLOCK_SIZE) + " is damaged.");
                return;
            }
            const name = decodeText(bytes.subarray(space + 1, equals)), value = bytes.slice(equals + 1, end - 1);
            targets.forEach((target) => {
                // An empty value cancels an earlier one.
                if (value.length > 0) {
                    target.set(name, value);
                } else {
                    target.delete(name);
                }
            });
            position = end;
        }
    }
}
