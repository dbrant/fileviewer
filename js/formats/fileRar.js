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

const RAR_BLOCK_NAMES = {
    0x72: "Signature", 0x73: "Archive header", 0x74: "File", 0x75: "Comment (old)", 0x76: "Extra information (old)", 0x77: "Subblock (old)",
    0x78: "Recovery record (old)", 0x79: "Authenticity information (old)", 0x7A: "Subblock", 0x7B: "End of archive"
};
const RAR5_BLOCK_NAMES = { 1: "Archive header", 2: "File", 3: "Service data", 4: "Encryption", 5: "End of archive" };
const RAR_SYSTEMS = [ "MS-DOS", "OS/2", "Windows", "Unix", "Mac OS", "BeOS" ];
const RAR_METHODS = [ "Stored", "Fastest", "Fast", "Normal", "Good", "Best" ];

function parseRar(reader) {
    const results = new ResultNode("RAR structure");
    try {
        const isVersion5 = reader.matches(6, [ 1, 0 ]);
        results.add("Format version", isVersion5 ? "5" : "4 or older");
        const files = results.add("Files");
        const blocks = results.add("Blocks");
        const totals = isVersion5 ? rar5ReadBlocks(reader, results, files, blocks) : rarReadBlocks(reader, results, files, blocks);
        files.value = totals.count + ", " + totals.size + " bytes when unpacked";
        if (!totals.ended) {
            reader.addWarning(totals.isEncrypted ? "The list of files is encrypted." : "The archive has no end marker, so it might be truncated.");
        }
    } catch (e) {
        reader.addWarning("Error while reading RAR: " + e);
    }
    return results;
}

function rarAddFile(files, totals, file) {
    totals.count++;
    totals.size += file.isDirectory ? 0 : file.size;
    if (totals.count > 10000) {
        return;
    }
    const node = files.add(file.name, file.isDirectory ? "Directory" : file.size + " bytes");
    if (!file.isDirectory) {
        node.add("Compressed size", file.packedSize + " bytes");
        node.add("Compression", file.method);
        if (file.crc !== undefined) {
            node.add("CRC-32", toHex(file.crc, 8));
        }
    }
    if (file.modified) {
        node.add("Modified", file.modified);
    }
    node.add("Operating system", file.system);
    if (file.isEncrypted) {
        node.add("Encrypted", "Yes");
    }
    if (file.isSplit) {
        node.add("Continues in another volume", "Yes");
    }
}

function rarReadBlocks(reader, results, files, blocks) {
    const totals = { count: 0, size: 0, ended: false, isEncrypted: false };
    let position = 7, blockCount = 0;
    while (position + 7 <= reader.length()) {
        const type = reader.byteAt(position + 2), flags = reader.ushortLeAt(position + 3), headerSize = reader.ushortLeAt(position + 5);
        if (type < 0x72 || type > 0x7B || headerSize < 7) {
            reader.addWarning("Invalid block at offset " + position + ".");
            break;
        }
        const isFile = type === 0x74 || type === 0x7A;
        let dataSize = isFile || flags & 0x8000 ? reader.uintLeAt(position + 7) : 0;
        if (isFile && flags & 0x100) {
            dataSize += reader.uintLeAt(position + 32) * 0x100000000;
        }
        if (++blockCount <= 10000) {
            blocks.add(describeEnum(type, RAR_BLOCK_NAMES), headerSize + " bytes" + (dataSize > 0 ? ", followed by " + dataSize + " bytes of data" : ""));
        }
        if (type === 0x73) {
            results.add("Archive flags", describeFlags(flags, { 1: "volume", 2: "has a comment", 4: "locked", 8: "solid", 0x10: "new volume naming", 0x20: "authenticity information",
                0x40: "recovery record", 0x80: "encrypted headers", 0x100: "first volume" }));
            totals.isEncrypted = (flags & 0x80) !== 0;
            if (totals.isEncrypted) {
                break;
            }
        } else if (type === 0x74) {
            const nameLength = reader.ushortLeAt(position + 26), nameStart = position + 32 + (flags & 0x100 ? 8 : 0);
            const method = reader.byteAt(position + 25), system = reader.byteAt(position + 15);
            rarAddFile(files, totals, {
                name: rarDecodeName(reader.bytesAt(nameStart, nameLength), (flags & 0x200) !== 0).replace(/\\/g, "/"),
                size: reader.uintLeAt(position + 11) + (flags & 0x100 ? reader.uintLeAt(position + 36) * 0x100000000 : 0),
                packedSize: dataSize,
                // Directories have a special value in place of the dictionary size.
                isDirectory: (flags & 0xE0) === 0xE0,
                method: describeEnum(method - 0x30, RAR_METHODS) + ", version " + reader.byteAt(position + 24) / 10,
                crc: reader.uintLeAt(position + 16),
                modified: formatDosDate(reader.ushortLeAt(position + 22), reader.ushortLeAt(position + 20)),
                system: describeEnum(system, RAR_SYSTEMS),
                isEncrypted: (flags & 4) !== 0,
                isSplit: (flags & 3) !== 0
            });
        } else if (type === 0x7B) {
            totals.ended = true;
            break;
        }
        position += headerSize + dataSize;
    }
    return totals;
}

// Names can be followed by a null and a compressed form of the same name in Unicode, in which
// characters can refer to those of the plain name.
function rarDecodeName(bytes, hasUnicode) {
    const end = bytes.indexOf(0);
    const plain = end < 0 ? bytes : bytes.subarray(0, end);
    if (!hasUnicode) {
        return decodeText(plain);
    }
    if (end < 0) {
        return decodeString(bytes, "utf-8");
    }
    const encoded = bytes.subarray(end + 1);
    const high = encoded[0] << 8;
    let position = 1, flags = 0, flagBits = 0, result = "", length = 0;
    const add = (code) => {
        result += String.fromCharCode(code);
        length++;
    };
    while (position < encoded.length) {
        if (flagBits === 0) {
            flags = encoded[position++];
            flagBits = 8;
        }
        flagBits -= 2;
        const value = encoded[position++];
        switch ((flags >> flagBits) & 3) {
            case 0:
                add(value);
                break;
            case 1:
                add(value | high);
                break;
            case 2:
                add(value | (encoded[position++] << 8));
                break;
            default: {
                const correction = value & 0x80 ? encoded[position++] : 0;
                for (let count = (value & 0x7F) + 2; count > 0 && length < plain.length; count--) {
                    add(value & 0x80 ? ((plain[length] + correction) & 0xFF) | high : plain[length]);
                }
            }
        }
    }
    return result.replace(/\0[^]*/, "");
}

function rar5ReadBlocks(reader, results, files, blocks) {
    const totals = { count: 0, size: 0, ended: false, isEncrypted: false };
    let position = 8, blockCount = 0;
    // Numbers have 7 bits per byte, starting with the lowest bits.
    const readNumber = () => {
        let value = 0, scale = 1, byte;
        do {
            byte = reader.byteAt(position++);
            value += (byte & 0x7F) * scale;
            scale *= 128;
        } while (byte & 0x80);
        return value;
    };
    while (position + 7 <= reader.length()) {
        const crc = reader.uintLeAt(position), sizePosition = position + 4;
        position = sizePosition;
        const headerSize = readNumber(), headerEnd = position + headerSize;
        const type = readNumber(), flags = readNumber();
        const extraSize = flags & 1 ? readNumber() : 0;
        const dataSize = flags & 2 ? readNumber() : 0;
        if (!RAR5_BLOCK_NAMES[type] || headerEnd > reader.length()) {
            reader.addWarning("Invalid block at offset " + (sizePosition - 4) + ".");
            break;
        }
        if (crc32(reader.bytesAt(sizePosition, headerEnd - sizePosition)) !== crc) {
            reader.addWarning("The checksum of a block is incorrect, so the file is probably damaged.");
        }
        if (++blockCount <= 10000) {
            blocks.add(describeEnum(type, RAR5_BLOCK_NAMES), headerSize + " bytes" + (dataSize > 0 ? ", followed by " + dataSize + " bytes of data" : ""));
        }
        if (type === 1) {
            const archiveFlags = readNumber();
            results.add("Archive flags", describeFlags(archiveFlags, { 1: "volume", 2: "has a volume number", 4: "solid", 8: "recovery record", 16: "locked" }));
            if (archiveFlags & 2) {
                results.add("Volume number", readNumber() + 1);
            }
        } else if (type === 2) {
            const fileFlags = readNumber(), size = readNumber();
            readNumber();
            const file = { size, packedSize: dataSize, isDirectory: (fileFlags & 1) !== 0, isSplit: (flags & 0x18) !== 0 };
            if (fileFlags & 2) {
                file.modified = formatDate(reader.uintLeAt(position) * 1000);
                position += 4;
            }
            if (fileFlags & 4) {
                file.crc = reader.uintLeAt(position);
                position += 4;
            }
            const compression = readNumber();
            file.method = describeEnum((compression >> 7) & 7, RAR_METHODS);
            file.system = describeEnum(readNumber(), [ "Windows", "Unix" ]);
            const nameLength = readNumber();
            file.name = decodeString(reader.bytesAt(position, nameLength), "utf-8");
            position = headerEnd - extraSize;
            while (extraSize > 0 && position < headerEnd) {
                const recordSize = readNumber(), recordEnd = position + recordSize;
                const recordType = readNumber();
                if (recordType === 1) {
                    file.isEncrypted = true;
                } else if (recordType === 3) {
                    // Times are either in seconds since 1970, or in the format of Windows.
                    const timeFlags = readNumber();
                    if (timeFlags & 2) {
                        file.modified = formatDate(timeFlags & 1 ? reader.uintLeAt(position) * 1000 : reader.ulongLeAt(position) / 10000 - 11644473600000);
                    }
                }
                position = recordEnd;
            }
            rarAddFile(files, totals, file);
        } else if (type === 4) {
            totals.isEncrypted = true;
            break;
        } else if (type === 5) {
            totals.ended = true;
            break;
        }
        position = headerEnd + dataSize;
    }
    return totals;
}
