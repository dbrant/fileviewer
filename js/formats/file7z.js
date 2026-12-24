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

const SEVEN_ZIP_COPY = "00", SEVEN_ZIP_LZMA = "030101", SEVEN_ZIP_LZMA2 = "21", SEVEN_ZIP_PPMD = "030401", SEVEN_ZIP_AES = "06F10701", SEVEN_ZIP_DELTA = "03";
const SEVEN_ZIP_METHODS = {
    [SEVEN_ZIP_COPY]: "Stored", [SEVEN_ZIP_DELTA]: "Delta filter", "04": "BCJ filter (x86)", "05": "BCJ filter (PowerPC)", "06": "BCJ filter (Itanium)", "07": "BCJ filter (ARM)",
    "08": "BCJ filter (ARM Thumb)", "09": "BCJ filter (SPARC)", "0A": "BCJ filter (ARM64)", "0B": "BCJ filter (RISC-V)", [SEVEN_ZIP_LZMA2]: "LZMA2",
    "020302": "Swap of 2 bytes", "020304": "Swap of 4 bytes", [SEVEN_ZIP_LZMA]: "LZMA", "03030103": "BCJ filter (x86)", "0303011B": "BCJ2 filter (x86)", "03030205": "BCJ filter (PowerPC)",
    "03030301": "BCJ filter (Alpha)", "03030401": "BCJ filter (Itanium)", "03030501": "BCJ filter (ARM)", "03030605": "BCJ filter (68000)", "03030701": "BCJ filter (ARM Thumb)",
    "03030805": "BCJ filter (SPARC)", [SEVEN_ZIP_PPMD]: "PPMd", "040100": "Stored", "040101": "Shrink", "040106": "Implode", "040108": "Deflate", "040109": "Deflate64", "04010A": "PKWARE DCL implode",
    "04010C": "bzip2", "04010E": "LZMA (ZIP)", "04015D": "Zstandard", "04015F": "XZ", "040160": "JPEG", "040161": "WavPack", "040162": "PPMd (ZIP)", "040163": "AES (ZIP)",
    "040202": "bzip2", "040301": "RAR 1.5", "040302": "RAR 2", "040303": "RAR 3", "040305": "RAR 5", "040401": "ARJ", "040402": "ARJ, method 4", "0405": "Unix compress",
    "0406": "LZH", "0408": "Cabinet", "040901": "Deflate (NSIS)", "040902": "bzip2 (NSIS)", "04F71001": "LZHAM", "04F71101": "Zstandard", "04F71102": "Brotli", "04F71104": "LZ4",
    "04F71105": "LZ5", "04F71106": "Lizard", "06F10101": "ZIP encryption", "06F10303": "RAR encryption (AES-128)", [SEVEN_ZIP_AES]: "AES-256 encryption"
};

const SEVEN_ZIP_HEADER_SIZE = 32;
const SEVEN_ZIP_MAX_FILES = 10000;
const SEVEN_ZIP_MAX_BLOCKS = 1000;
const SEVEN_ZIP_MAX_LIST_SIZE = 1 << 28;
const SEVEN_ZIP_MAX_CODERS = 64;

// Types of the parts of a header
const SEVEN_ZIP_ID = {
    end: 0, header: 1, archiveProperties: 2, additionalStreams: 3, mainStreams: 4, files: 5, packInfo: 6, unpackInfo: 7, substreams: 8, size: 9, crc: 0xA, folder: 0xB,
    unpackSize: 0xC, streamCounts: 0xD, emptyStream: 0xE, emptyFile: 0xF, anti: 0x10, names: 0x11, created: 0x12, accessed: 0x13, modified: 0x14, attributes: 0x15,
    encodedHeader: 0x17, dummy: 0x19
};

function parseSevenZip(reader) {
    const results = new ResultNode("7-Zip structure");
    try {
        const archive = new SevenZipArchive(reader);
        try {
            archive.read();
        } catch (e) {
            reader.addWarning("Error while reading 7-Zip: " + e);
        }
        archive.describe(results);
    } catch (e) {
        reader.addWarning("Error while reading 7-Zip: " + e);
    }
    return results;
}

function sevenZipFormatSize(size) {
    return size > 0 && size % 1048576 === 0 ? size / 1048576 + " MB" : size > 0 && size % 1024 === 0 ? size / 1024 + " KB" : size + " bytes";
}

function sevenZipMethodName(id) {
    return SEVEN_ZIP_METHODS[id] || "Unknown method (" + id + ")";
}

function sevenZipFormatRatio(packedSize, size) {
    return size > 0 ? ", " + formatNumber(packedSize / size * 100, 1) + "% of the original size" : "";
}

// Adds the settings that a method needs for unpacking the data.
function sevenZipAddSettings(node, id, bytes) {
    const reader = new DataReader(bytes), size = bytes.length;
    if (id === SEVEN_ZIP_LZMA && size >= 5) {
        node.add("Dictionary size", sevenZipFormatSize(reader.uintLeAt(1)));
        node.add("Literal context bits", bytes[0] % 9);
        node.add("Literal position bits", Math.floor(bytes[0] / 9) % 5);
        node.add("Position bits", Math.floor(bytes[0] / 45));
    } else if (id === SEVEN_ZIP_LZMA2 && size === 1 && bytes[0] <= 40) {
        node.add("Dictionary size", bytes[0] === 40 ? "4 GB" : sevenZipFormatSize((2 + (bytes[0] & 1)) * 2 ** ((bytes[0] >> 1) + 11)));
    } else if (id === SEVEN_ZIP_PPMD && size >= 5) {
        node.add("Model order", bytes[0]);
        node.add("Memory", sevenZipFormatSize(reader.uintLeAt(1)));
    } else if (id === SEVEN_ZIP_DELTA && size === 1) {
        node.add("Distance", bytes[0] + 1 + (bytes[0] === 0 ? " byte" : " bytes"));
    } else if (id === SEVEN_ZIP_AES && size >= 1) {
        const power = bytes[0] & 0x3F;
        node.add("Key", power === 0x3F ? "The password itself" : "SHA-256 of the password, repeated " + 2 ** power + " times");
        if (size >= 2) {
            const saltSize = (bytes[0] >> 7) + (bytes[1] >> 4), vectorSize = ((bytes[0] >> 6) & 1) + (bytes[1] & 0xF);
            node.add("Salt", saltSize > 0 ? formatHexBytes(bytes.subarray(2, 2 + saltSize)) : "None");
            node.add("Initialization vector", vectorSize > 0 ? formatHexBytes(bytes.subarray(2 + saltSize, 2 + saltSize + vectorSize)) : "None");
        }
    } else if (/^04F7110[1-6]$/.test(id) && size >= 3) {
        node.add("Version", bytes[0] + "." + bytes[1]);
        node.add("Level", bytes[2]);
    } else if (/^0[4-9AB]$|^0303/.test(id) && size === 4) {
        node.add("Start position", reader.uintLeAt(0));
    } else if (size > 0) {
        node.add("Settings", formatHexBytes(bytes));
    }
}

// Reads the values that headers consist of.
class SevenZipStream extends DataStream {

    constructor(bytes) {
        super(new DataReader(bytes));
    }

    // The number of set bits at the start of the first byte is the number of bytes that follow. The rest of the first
    // byte is the highest part of the value.
    readNumber() {
        const first = this.readByte();
        let value = 0, scale = 1;
        for (let mask = 0x80; mask > 0; mask >>= 1) {
            if (!(first & mask)) {
                return value + (first & (mask - 1)) * scale;
            }
            value += this.readByte() * scale;
            scale *= 256;
        }
        return value;
    }

    // Reads the number of some kind of item. Every item takes up at least a bit in the header.
    readCount() {
        const count = this.readNumber();
        if (count > this.length() * 8) {
            throw new Error("The header is damaged.");
        }
        return count;
    }

    readBytes(size) {
        if (size > this.length() - this.position) {
            throw new RangeError("Unexpected end of data.");
        }
        const bytes = this.reader.bytesAt(this.position, size);
        this.position += size;
        return bytes;
    }

    readBits(count) {
        const bytes = this.readBytes(Math.ceil(count / 8));
        return new Uint8Array(count).map((_, i) => (bytes[i >> 3] >> (7 - (i & 7))) & 1);
    }

    // Reads which items have a value.
    readDefined(count) {
        return this.readByte() !== 0 ? new Uint8Array(count).fill(1) : this.readBits(count);
    }

    // Returns the checksums, with undefined for those that are missing.
    readChecksums(count) {
        return Array.from(this.readDefined(count), (isDefined) => isDefined ? this.readUIntLe() : undefined);
    }

    expect(id) {
        if (this.readNumber() !== id) {
            throw new Error("The header is damaged.");
        }
    }
}

class SevenZipArchive {

    constructor(reader) {
        this.reader = reader;
        this.header = null;
        // Describes how the list of files itself is packed. It can be packed repeatedly.
        this.headerBlocks = [];
        this.isListEncrypted = false;
        this.properties = [];
        // Blocks are called folders in the documentation, but have nothing to do with directories.
        this.blocks = [];
        // The unpacked contents of each file that isn't empty
        this.streams = [];
        this.usedSize = 0;
        // Only as many files as get shown
        this.files = [];
        this.fileCount = 0;
        this.directoryCount = 0;
        this.antiCount = 0;
        this.filledCount = 0;
        this.hasList = false;
    }

    read() {
        const { reader } = this;
        if (reader.length() < SEVEN_ZIP_HEADER_SIZE) {
            throw new RangeError("Unexpected end of data.");
        }
        const header = this.header = { offset: SEVEN_ZIP_HEADER_SIZE + reader.ulongLeAt(12), size: reader.ulongLeAt(20), crc: reader.uintLeAt(28), isRecovered: false };
        if (reader.bytesAt(8, 24).every((b) => b === 0)) {
            if (!this.findLostHeader()) {
                reader.addWarning("The program that made this archive didn't finish it, so there is no list of files.");
                return;
            }
            reader.addWarning("The program that made this archive didn't finish it, but the list of files was found at its end.");
        } else if (crc32(reader.bytesAt(12, 20)) !== reader.uintLeAt(8)) {
            reader.addWarning("The start of the archive is damaged: its checksum is wrong.");
        }
        if (header.size === 0) {
            this.hasList = true;
            return;
        }
        const end = header.offset + header.size;
        if (end > reader.length()) {
            reader.addWarning("The archive should have " + end + " bytes, but the file has only " + reader.length() + ". The list of files is at the end, so it can't be shown."
                + " The file is either truncated, or the first volume of an archive that was split.");
            return;
        }
        if (header.size > SEVEN_ZIP_MAX_LIST_SIZE) {
            reader.addWarning("The list of files is too large to be shown.");
            return;
        }
        const bytes = reader.bytesAt(header.offset, header.size);
        if (!header.isRecovered && crc32(bytes) !== header.crc) {
            reader.addWarning("The list of files is damaged: its checksum is wrong.");
        }
        const stream = this.unpackHeader(new SevenZipStream(bytes));
        if (stream) {
            this.readHeader(stream);
        }
    }

    // The program writes the location of the header at the very end, after the header itself.
    findLostHeader() {
        const { reader, header } = this;
        const length = reader.length();
        for (let position = length - 3; position >= Math.max(SEVEN_ZIP_HEADER_SIZE, length - 512); position--) {
            if (reader.matches(position, [ SEVEN_ZIP_ID.encodedHeader, SEVEN_ZIP_ID.packInfo ]) || reader.matches(position, [ SEVEN_ZIP_ID.header, SEVEN_ZIP_ID.mainStreams ])) {
                Object.assign(header, { offset: position, size: length - position, isRecovered: true });
                return true;
            }
        }
        return false;
    }

    // Returns the stream after the type of the header, or null if it can't be unpacked.
    unpackHeader(stream) {
        const { reader } = this;
        let type = stream.readNumber();
        while (type === SEVEN_ZIP_ID.encodedHeader && this.headerBlocks.length < 4) {
            const { blocks } = this.readStreams(stream);
            if (blocks.length === 0) {
                this.hasList = true;
                return null;
            }
            const block = blocks[0];
            this.headerBlocks.push(block);
            this.usedSize += block.packedSize;
            if (block.isEncrypted) {
                this.isListEncrypted = true;
                reader.addWarning("The list of files is encrypted.");
                return null;
            }
            const bytes = this.unpack(block);
            if (!bytes) {
                return null;
            }
            stream = new SevenZipStream(bytes);
            type = stream.readNumber();
        }
        if (type !== SEVEN_ZIP_ID.header) {
            throw new Error("The header is damaged.");
        }
        return stream;
    }

    // Only for the list of files, which programs compress with LZMA alone.
    unpack(block) {
        const { reader } = this;
        const { id, settings } = block.coders[0];
        if (block.coders.length > 1 || ![ SEVEN_ZIP_COPY, SEVEN_ZIP_LZMA, SEVEN_ZIP_LZMA2 ].includes(id) || block.size > SEVEN_ZIP_MAX_LIST_SIZE) {
            reader.addWarning("The list of files is " + (block.size > SEVEN_ZIP_MAX_LIST_SIZE ? "too large to be shown." : "compressed with a method that isn't supported: " + block.methods + "."));
            return null;
        }
        const packed = reader.bytesAt(block.offset, block.packedSize);
        const { data, complete } = id === SEVEN_ZIP_COPY ? { data: packed, complete: packed.length === block.size }
            : id === SEVEN_ZIP_LZMA ? unlzma(packed, settings.length > 0 ? settings[0] : 0xFF, block.size) : unlzma2(packed, block.size);
        if (!complete || (block.crc !== undefined && crc32(data) !== block.crc)) {
            reader.addWarning("The list of files is damaged, so it might be incomplete or wrong.");
        }
        return data;
    }

    readHeader(stream) {
        let type = stream.readNumber();
        if (type === SEVEN_ZIP_ID.archiveProperties) {
            while ((type = stream.readNumber()) !== SEVEN_ZIP_ID.end) {
                this.properties.push([ type, stream.readBytes(stream.readNumber()) ]);
            }
            type = stream.readNumber();
        }
        if (type === SEVEN_ZIP_ID.additionalStreams) {
            this.readStreams(stream);
            type = stream.readNumber();
        }
        if (type === SEVEN_ZIP_ID.mainStreams) {
            const { blocks, streams } = this.readStreams(stream);
            this.blocks = blocks;
            this.streams = streams;
            this.usedSize += blocks.reduce((sum, block) => sum + block.packedSize, 0);
            type = stream.readNumber();
        }
        if (type === SEVEN_ZIP_ID.files) {
            this.readFiles(stream);
            type = stream.readNumber();
        }
        this.hasList = true;
        if (this.filledCount !== this.streams.length) {
            this.reader.addWarning("The number of files doesn't match the number of their contents, so the list might be wrong.");
        }
        if (type !== SEVEN_ZIP_ID.end) {
            this.reader.addWarning("The header has something unknown at its end.");
        }
    }

    // Reads the locations and compression methods of blocks of data, and the sizes of the files in each.
    readStreams(stream) {
        let position = 0, packedSizes = [], blocks = [], streams = null, type;
        while ((type = stream.readNumber()) !== SEVEN_ZIP_ID.end) {
            if (type === SEVEN_ZIP_ID.packInfo) {
                position = SEVEN_ZIP_HEADER_SIZE + stream.readNumber();
                packedSizes = this.readPackedSizes(stream);
            } else if (type === SEVEN_ZIP_ID.unpackInfo) {
                blocks = this.readBlocks(stream);
            } else if (type === SEVEN_ZIP_ID.substreams) {
                streams = this.readSubstreams(stream, blocks);
            } else {
                throw new Error("The header is damaged.");
            }
        }
        let index = 0;
        blocks.forEach((block) => {
            block.packedSizes = packedSizes.slice(index, index + block.packedCount);
            block.packedSize = block.packedSizes.reduce((sum, size) => sum + size, 0);
            block.offset = position;
            index += block.packedCount;
            position += block.packedSize;
        });
        if (index > packedSizes.length) {
            throw new Error("The header is damaged.");
        }
        return { blocks, streams: streams || blocks.map((block) => ({ size: block.size, crc: block.crc, block })) };
    }

    readPackedSizes(stream) {
        const count = stream.readCount(), sizes = [];
        let type;
        while ((type = stream.readNumber()) !== SEVEN_ZIP_ID.end) {
            if (type === SEVEN_ZIP_ID.size) {
                for (let i = 0; i < count; i++) {
                    sizes.push(stream.readNumber());
                }
            } else if (type === SEVEN_ZIP_ID.crc) {
                stream.readChecksums(count);
            } else {
                throw new Error("The header is damaged.");
            }
        }
        return sizes;
    }

    readBlocks(stream) {
        stream.expect(SEVEN_ZIP_ID.folder);
        const count = stream.readCount(), blocks = [];
        if (stream.readByte() !== 0) {
            throw new Error("The header has external data, which isn't supported.");
        }
        for (let i = 0; i < count; i++) {
            blocks.push(this.readBlock(stream, i + 1));
        }
        let type;
        while ((type = stream.readNumber()) !== SEVEN_ZIP_ID.end) {
            if (type === SEVEN_ZIP_ID.unpackSize) {
                blocks.forEach((block) => {
                    for (let i = 0; i < block.outputCount; i++) {
                        block.sizes.push(stream.readNumber());
                    }
                    block.size = block.sizes[block.mainOutput];
                });
            } else if (type === SEVEN_ZIP_ID.crc) {
                stream.readChecksums(count).forEach((crc, i) => { blocks[i].crc = crc; });
            } else {
                throw new Error("The header is damaged.");
            }
        }
        return blocks;
    }

    // A block goes through several methods, each of which can have several inputs and outputs that are connected to
    // others.
    readBlock(stream, number) {
        const coders = [], count = stream.readNumber();
        if (count < 1 || count > SEVEN_ZIP_MAX_CODERS) {
            throw new Error("The header is damaged.");
        }
        let inputCount = 0, outputCount = 0;
        for (let i = 0; i < count; i++) {
            const flags = stream.readByte();
            const id = Array.from(stream.readBytes(flags & 0xF), (b) => b.toString(16).toUpperCase().padStart(2, "0")).join("");
            // The ID is a number, which can have any size.
            const coder = { id: id.replace(/^(00)+(?=..)/, "") || SEVEN_ZIP_COPY, inputs: 1, outputs: 1, settings: new Uint8Array(0) };
            if (flags & 0x10) {
                coder.inputs = stream.readNumber();
                coder.outputs = stream.readNumber();
            }
            if (flags & 0x20) {
                coder.settings = stream.readBytes(stream.readNumber());
            }
            inputCount += coder.inputs;
            outputCount += coder.outputs;
            coders.push(coder);
        }
        const packedCount = inputCount - outputCount + 1;
        if (outputCount < 1 || inputCount > SEVEN_ZIP_MAX_CODERS || packedCount < 1) {
            throw new Error("The header is damaged.");
        }
        const connected = new Set();
        for (let i = 0; i < outputCount - 1; i++) {
            stream.readNumber();
            connected.add(stream.readNumber());
        }
        for (let i = 0; packedCount > 1 && i < packedCount; i++) {
            stream.readNumber();
        }
        // The output that isn't connected to anything is the final one.
        let mainOutput = 0;
        while (connected.has(mainOutput)) {
            mainOutput++;
        }
        // They are stored in the order in which they're needed for unpacking.
        coders.reverse();
        const methods = coders.map((coder) => sevenZipMethodName(coder.id)).join(" + "), isEncrypted = coders.some((coder) => /^06|^040163$/.test(coder.id));
        return { number, coders, methods, isEncrypted, packedCount, outputCount, mainOutput, sizes: [], size: 0, crc: undefined, fileCount: 1 };
    }

    readSubstreams(stream, blocks) {
        const streams = [];
        let type = stream.readNumber();
        if (type === SEVEN_ZIP_ID.streamCounts) {
            blocks.forEach((block) => { block.fileCount = stream.readCount(); });
            if (blocks.reduce((sum, block) => sum + block.fileCount, 0) > stream.length() * 8) {
                throw new Error("The header is damaged.");
            }
            type = stream.readNumber();
        }
        const hasSizes = type === SEVEN_ZIP_ID.size;
        blocks.forEach((block) => {
            // The size of the last one is whatever is left.
            let rest = block.size;
            for (let i = 0; i < block.fileCount; i++) {
                const isLast = i === block.fileCount - 1, size = isLast ? rest : hasSizes ? stream.readNumber() : 0;
                rest -= size;
                if (rest < 0) {
                    throw new Error("The header is damaged.");
                }
                streams.push({ size, crc: block.fileCount === 1 ? block.crc : undefined, block });
            }
        });
        if (hasSizes) {
            type = stream.readNumber();
        }
        while (type !== SEVEN_ZIP_ID.end) {
            if (type !== SEVEN_ZIP_ID.crc) {
                throw new Error("The header is damaged.");
            }
            // Leaves out the checksums that are already known.
            const missing = streams.filter(({ block, crc }) => block.fileCount !== 1 || crc === undefined);
            stream.readChecksums(missing.length).forEach((crc, i) => { missing[i].crc = crc; });
            type = stream.readNumber();
        }
        return streams;
    }

    readFiles(stream) {
        const count = this.fileCount = stream.readCount();
        for (let i = 0; i < Math.min(count, SEVEN_ZIP_MAX_FILES); i++) {
            this.files.push({ name: "", size: 0 });
        }
        // Files without contents. These are directories, unless they are marked as empty files.
        let isEmpty = new Uint8Array(count), emptyCount = 0, isFile = null, isAnti = null, hasExternal = false, type;
        try {
            while ((type = stream.readNumber()) !== SEVEN_ZIP_ID.end) {
                const size = stream.readNumber(), end = stream.position + size;
                if (end > stream.length()) {
                    throw new RangeError("Unexpected end of data.");
                }
                const timeName = [ "created", "accessed", "modified" ].find((name) => SEVEN_ZIP_ID[name] === type);
                if (type === SEVEN_ZIP_ID.emptyStream) {
                    isEmpty = stream.readBits(count);
                    emptyCount = isEmpty.reduce((sum, bit) => sum + bit, 0);
                } else if (type === SEVEN_ZIP_ID.emptyFile) {
                    isFile = stream.readBits(emptyCount);
                } else if (type === SEVEN_ZIP_ID.anti) {
                    isAnti = stream.readBits(emptyCount);
                } else if (type === SEVEN_ZIP_ID.names || type === SEVEN_ZIP_ID.attributes || timeName) {
                    const isDefined = type === SEVEN_ZIP_ID.names ? null : stream.readDefined(count);
                    if (stream.readByte() !== 0) {
                        hasExternal = true;
                    } else if (type === SEVEN_ZIP_ID.names) {
                        this.readNames(stream.readBytes(end - stream.position));
                    } else {
                        this.files.filter((_, i) => isDefined[i]).forEach((file) => { file[timeName || "attributes"] = timeName ? stream.readULongLe() : stream.readUIntLe(); });
                    }
                } else if (type !== SEVEN_ZIP_ID.dummy) {
                    this.reader.addWarning("The files have an unknown kind of property (" + type + ").");
                }
                stream.position = end;
            }
        } finally {
            this.assignStreams(isEmpty, isFile, isAnti);
        }
        if (hasExternal) {
            this.reader.addWarning("Some properties of the files are stored in a way that isn't supported.");
        }
    }

    readNames(bytes) {
        const decoder = new TextDecoder("utf-16le", { ignoreBOM: true });
        let start = 0;
        this.files.forEach((file) => {
            let end = start;
            while (end + 1 < bytes.length && (bytes[end] !== 0 || bytes[end + 1] !== 0)) {
                end += 2;
            }
            file.name = decoder.decode(bytes.subarray(start, end));
            start = end + 2;
        });
    }

    // Finds out which contents belong to which file.
    assignStreams(isEmpty, isFile, isAnti) {
        let streamIndex = 0, emptyIndex = 0;
        for (let i = 0; i < this.fileCount; i++) {
            const file = this.files[i] || {};
            if (isEmpty[i]) {
                file.isDirectory = !(isFile && isFile[emptyIndex]);
                file.isAnti = Boolean(isAnti && isAnti[emptyIndex]);
                emptyIndex++;
                if (file.isAnti) {
                    this.antiCount++;
                } else if (file.isDirectory) {
                    this.directoryCount++;
                }
            } else {
                Object.assign(file, this.streams[streamIndex]);
                streamIndex++;
            }
        }
        this.filledCount = streamIndex;
    }

    describe(results) {
        const { reader, blocks, header } = this;
        results.add("Format version", reader.length() >= 8 ? reader.byteAt(6) + "." + reader.byteAt(7) : "Unknown");
        if (blocks.length > 0) {
            this.describeSummary(results);
        }
        if (this.isListEncrypted) {
            results.add("Encryption", "The list of files is encrypted, and so are the files");
        }
        this.properties.forEach(([ type, bytes ]) => results.add("Archive property " + type, formatHexBytes(bytes)));
        if (this.hasList || this.files.length > 0) {
            this.describeFiles(results);
        }
        if (blocks.length > 0) {
            const node = results.add("Blocks", blocks.length);
            addLimited(node, blocks.length, (i) => this.describeBlock(node.add("Block " + blocks[i].number), blocks[i], true), SEVEN_ZIP_MAX_BLOCKS);
        }
        if (header && header.size > 0) {
            this.describeHeader(results);
        }
    }

    describeSummary(results) {
        const { blocks } = this;
        const ids = new Set(blocks.flatMap((block) => block.coders.map((coder) => coder.id)));
        const isCipher = (id) => id.startsWith("06") || id === "040163";
        const list = Array.from(ids), ciphers = list.filter(isCipher);
        results.add("Compression", list.filter((id) => !isCipher(id)).map(sevenZipMethodName).join(", ") || "None");
        if (ciphers.length > 0) {
            const isPartial = blocks.some((block) => !block.isEncrypted);
            results.add("Encryption", (isPartial ? "Some" : "All") + " of the files, but not the list of files: " + ciphers.map(sevenZipMethodName).join(", "));
        }
        const isSolid = blocks.some((block) => block.fileCount > 1);
        results.add("Solid", isSolid ? "Yes, so files that are in the same block are compressed together" : "No, every file is compressed separately");
        const packedSize = blocks.reduce((sum, block) => sum + block.packedSize, 0);
        results.add("Compressed size", packedSize + " bytes" + sevenZipFormatRatio(packedSize, this.getTotalSize()));
    }

    getTotalSize() {
        return this.streams.reduce((sum, stream) => sum + stream.size, 0);
    }

    describeFiles(results) {
        const { files, fileCount, directoryCount, antiCount } = this;
        const groups = [ [ "files", fileCount - directoryCount - antiCount ], [ "directories", directoryCount ], [ "items to delete", antiCount ] ].filter(([ , count ]) => count > 0);
        const node = results.add("Files", fileCount + (groups.length > 0 ? " (" + groups.map(([ name, count ]) => name + ": " + count).join(", ") + ")" : "") + ", " + this.getTotalSize() + " bytes when unpacked");
        files.forEach((file) => this.describeFile(node, file));
        if (fileCount > files.length) {
            node.add("…", "and " + (fileCount - files.length) + " more");
        }
    }

    describeFile(parent, file) {
        const { block } = file;
        // The upper half of the attributes can be those of Unix.
        const mode = file.attributes & 0x8000 ? file.attributes >>> 16 : 0, isLink = (mode & 0xF000) === 0xA000;
        const value = file.isAnti ? "Item to delete when unpacking" : file.isDirectory ? "Directory" : (isLink ? "Symbolic link, " : "") + file.size + " bytes";
        const node = parent.add(file.name || "(No name)", value);
        [ [ "Modified", file.modified ], [ "Created", file.created ], [ "Accessed", file.accessed ] ].forEach(([ key, time ]) => {
            if (time !== undefined) {
                node.add(key, time === 0 ? "None" : formatDate(Math.floor(time / 10000) - 11644473600000));
            }
        });
        if (file.attributes !== undefined) {
            node.add("Attributes", describeFlags(mode ? file.attributes & 0x7FFF : file.attributes, WINDOWS_FILE_ATTRIBUTES));
        }
        if (mode) {
            node.add("Permissions", formatFileMode(mode));
        }
        if (file.crc !== undefined) {
            node.add("CRC-32", toHex(file.crc, 8));
        }
        if (block) {
            node.add("Compression", block.methods);
            if (block.fileCount === 1) {
                node.add("Compressed size", block.packedSize + " bytes" + sevenZipFormatRatio(block.packedSize, file.size));
            }
            node.add("Block", block.number + (block.fileCount > 1 ? ", compressed together with " + (block.fileCount - 1) + " more" : ""));
        }
    }

    describeBlock(node, block, hasFiles) {
        const { coders } = block;
        node.value = block.methods + (hasFiles ? ", files: " + block.fileCount : "");
        node.add("Offset", block.offset);
        node.add("Compressed size", block.packedSize + " bytes" + sevenZipFormatRatio(block.packedSize, block.size)
            + (block.packedSizes.length > 1 ? ", in " + block.packedSizes.length + " parts (" + block.packedSizes.join(", ") + ")" : ""));
        node.add("Size when unpacked", block.size + " bytes");
        if (block.crc !== undefined) {
            node.add("CRC-32", toHex(block.crc, 8));
        }
        coders.forEach((coder, i) => {
            const child = node.add("Method" + (coders.length > 1 ? " " + (i + 1) : ""), sevenZipMethodName(coder.id));
            sevenZipAddSettings(child, coder.id, coder.settings);
        });
    }

    describeHeader(results) {
        const { reader, header } = this;
        const end = header.offset + header.size, node = results.add("List of files", header.size + " bytes");
        node.add("Offset", header.offset);
        node.add("CRC-32", header.isRecovered ? "None" : toHex(header.crc, 8));
        if (this.headerBlocks.length === 0 && this.hasList) {
            node.add("Compression", "None");
        }
        this.headerBlocks.forEach((block) => this.describeBlock(node.add("Contents"), block, false));
        if (this.hasList) {
            const unused = header.offset - SEVEN_ZIP_HEADER_SIZE - this.usedSize;
            if (unused > 0) {
                results.add("Unused data within the archive", unused + " bytes");
            }
        }
        if (end < reader.length()) {
            results.add("Data after the end of the archive", (reader.length() - end) + " bytes, at offset " + end);
        }
    }
}
