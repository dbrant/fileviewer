/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// General-purpose decompression that is shared by several formats.

/*
 Decompresses Deflate data. Unlike the browser's DecompressionStream, this is synchronous,
 and returns whatever could be decompressed if the data is damaged or truncated. Options:

 raw        True if there is no zlib header.
 size       Size of the decompressed data. Decompression stops when it's reached.
 maxSize    Limit on the size, if it's not known in advance.

 Returns { data, complete, inputSize }, where the last one is how many bytes were used.
 */
const inflate = (function() {

    const LENGTH_BASE = [ 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258 ];
    const LENGTH_BITS = [ 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0 ];
    const DISTANCE_BASE = [ 1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577 ];
    const DISTANCE_BITS = [ 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13 ];
    const CODE_LENGTH_ORDER = [ 16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15 ];

    let fixedTables = null;

    // Builds a table that is indexed by the next bits of the stream, and contains
    // (symbol << 4) | code length, or 0 for invalid codes.
    function buildTable(lengths) {
        const counts = new Uint16Array(16);
        let maxLength = 1;
        for (const length of lengths) {
            counts[length]++;
            maxLength = Math.max(maxLength, length);
        }
        counts[0] = 0;
        const nextCode = new Uint16Array(17);
        for (let length = 1, code = 0; length <= 15; length++) {
            code = (code + counts[length - 1]) << 1;
            if (code + counts[length] > (1 << length)) {
                throw new Error("Invalid Huffman table in Deflate data.");
            }
            nextCode[length] = code;
        }
        const table = new Uint16Array(1 << maxLength);
        for (let symbol = 0; symbol < lengths.length; symbol++) {
            const length = lengths[symbol];
            if (length === 0) {
                continue;
            }
            // Codes are stored starting from their most significant bit, so reverse them.
            let code = nextCode[length]++, reversed = 0;
            for (let i = 0; i < length; i++) {
                reversed = (reversed << 1) | (code & 1);
                code >>= 1;
            }
            for (let i = reversed; i < table.length; i += 1 << length) {
                table[i] = (symbol << 4) | length;
            }
        }
        return { table, mask: table.length - 1 };
    }

    function getFixedTables() {
        if (!fixedTables) {
            const lengths = new Uint8Array(288);
            lengths.fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288);
            fixedTables = { literals: buildTable(lengths), distances: buildTable(new Uint8Array(30).fill(5)) };
        }
        return fixedTables;
    }

    return function(input, options) {
        options = options || {};
        const limit = options.size !== undefined ? options.size : options.maxSize || 0x40000000;
        let output = new Uint8Array(options.size !== undefined ? options.size : Math.min(limit, Math.max(1024, input.length * 4)));
        let outPos = 0, inPos = 0, bitBuffer = 0, bitCount = 0;

        function reserve(count) {
            if (outPos + count > output.length && output.length < limit) {
                const larger = new Uint8Array(Math.min(limit, Math.max(output.length * 2, outPos + count)));
                larger.set(output);
                output = larger;
            }
        }

        function readBits(count) {
            while (bitCount < count) {
                if (inPos >= input.length) {
                    throw new Error("Unexpected end of Deflate data.");
                }
                bitBuffer |= input[inPos++] << bitCount;
                bitCount += 8;
            }
            const value = bitBuffer & ((1 << count) - 1);
            bitBuffer >>>= count;
            bitCount -= count;
            return value;
        }

        function readSymbol(codes) {
            while (bitCount < 15 && inPos < input.length) {
                bitBuffer |= input[inPos++] << bitCount;
                bitCount += 8;
            }
            const entry = codes.table[bitBuffer & codes.mask];
            const length = entry & 15;
            if (length === 0 || length > bitCount) {
                throw new Error("Invalid or incomplete code in Deflate data.");
            }
            bitBuffer >>>= length;
            bitCount -= length;
            return entry >> 4;
        }

        function readDynamicTables() {
            const literalCount = readBits(5) + 257, distanceCount = readBits(5) + 1, codeLengthCount = readBits(4) + 4;
            const codeLengths = new Uint8Array(19);
            for (let i = 0; i < codeLengthCount; i++) {
                codeLengths[CODE_LENGTH_ORDER[i]] = readBits(3);
            }
            const codes = buildTable(codeLengths);
            const lengths = new Uint8Array(literalCount + distanceCount);
            for (let i = 0; i < lengths.length;) {
                const symbol = readSymbol(codes);
                if (symbol < 16) {
                    lengths[i++] = symbol;
                    continue;
                }
                const value = symbol === 16 && i > 0 ? lengths[i - 1] : 0;
                const repeat = symbol === 16 ? 3 + readBits(2) : symbol === 17 ? 3 + readBits(3) : 11 + readBits(7);
                lengths.fill(value, i, i + repeat);
                i += repeat;
            }
            return { literals: buildTable(lengths.subarray(0, literalCount)), distances: buildTable(lengths.subarray(literalCount)) };
        }

        function readStoredBlock() {
            // Whole bytes that were already taken into the buffer need to be given back.
            inPos -= bitCount >> 3;
            bitBuffer = 0;
            bitCount = 0;
            const length = input[inPos] | (input[inPos + 1] << 8);
            inPos += 4;
            reserve(length);
            const count = Math.max(0, Math.min(length, input.length - inPos, output.length - outPos));
            output.set(input.subarray(inPos, inPos + count), outPos);
            outPos += count;
            inPos += length;
            if (inPos > input.length && outPos < limit) {
                throw new Error("Unexpected end of Deflate data.");
            }
        }

        function readCompressedBlock({ literals, distances }) {
            while (outPos < limit) {
                const symbol = readSymbol(literals);
                if (symbol < 256) {
                    if (outPos >= output.length) {
                        reserve(1);
                    }
                    output[outPos++] = symbol;
                    continue;
                }
                if (symbol === 256) {
                    return;
                }
                if (symbol > 285) {
                    throw new Error("Invalid length in Deflate data.");
                }
                let length = LENGTH_BASE[symbol - 257] + readBits(LENGTH_BITS[symbol - 257]);
                const distanceSymbol = readSymbol(distances);
                if (distanceSymbol > 29) {
                    throw new Error("Invalid distance in Deflate data.");
                }
                const distance = DISTANCE_BASE[distanceSymbol] + readBits(DISTANCE_BITS[distanceSymbol]);
                if (distance > outPos) {
                    throw new Error("Invalid distance in Deflate data.");
                }
                reserve(length);
                length = Math.min(length, output.length - outPos);
                // The source can overlap the destination, so copy byte by byte.
                for (let i = 0; i < length; i++, outPos++) {
                    output[outPos] = output[outPos - distance];
                }
            }
        }

        let complete = false;
        try {
            if (!options.raw) {
                const header = (input[0] << 8) | input[1];
                if ((input[0] & 0xF) !== 8 || header % 31 !== 0 || (input[1] & 0x20) !== 0) {
                    throw new Error("Invalid zlib header.");
                }
                inPos = 2;
            }
            let isLast = false;
            while (!isLast && outPos < limit) {
                isLast = readBits(1) === 1;
                const type = readBits(2);
                if (type === 0) {
                    readStoredBlock();
                } else if (type === 1) {
                    readCompressedBlock(getFixedTables());
                } else if (type === 2) {
                    readCompressedBlock(readDynamicTables());
                } else {
                    throw new Error("Invalid block type in Deflate data.");
                }
            }
            complete = isLast || outPos === options.size;
        } catch (e) {
            console.log("Incomplete Deflate data: " + e);
        }
        // With a known size, missing data is left as zeros.
        return { data: options.size !== undefined ? output : output.subarray(0, outPos), complete, inputSize: inPos - (bitCount >> 3) };
    };
})();

// Decompresses PackBits (Macintosh run-length) data into part of an array, and returns the
// number of bytes written.
function unpackBits(input, position, end, output, outputStart, size) {
    let written = 0;
    end = Math.min(end, input.length);
    while (position < end && written < size) {
        const n = input[position++];
        if (n < 128) {
            const count = Math.min(n + 1, end - position, size - written);
            output.set(input.subarray(position, position + count), outputStart + written);
            written += count;
            position += n + 1;
        } else if (n > 128 && position < end) {
            const count = Math.min(257 - n, size - written);
            output.fill(input[position++], outputStart + written, outputStart + written + count);
            written += count;
        }
    }
    return written;
}

/*
 Decompresses the "-lh5-" method of LHA archives (LZSS with static Huffman codes, and a window of
 8 KB), which other programs use as well. With dictionaryBits of 15 or 16, it does the same for the
 methods "-lh6-" and "-lh7-". Returns { data, complete }, where data has the given size, and
 missing data is left as zeros.
 */
function unpackLh5(input, size, dictionaryBits) {
    const output = new Uint8Array(size);
    const positionCodes = (dictionaryBits || 13) + 1;
    const positionBits = positionCodes > 14 ? 5 : 4;
    let inPos = 0, bitBuffer = 0, bitCount = 0, outPos = 0;

    function readBits(count) {
        while (bitCount < count) {
            bitBuffer = ((bitBuffer << 8) | (inPos < input.length ? input[inPos] : 0)) >>> 0;
            if (inPos++ > input.length + 4) {
                throw new Error("Unexpected end of LHA data.");
            }
            bitCount += 8;
        }
        bitCount -= count;
        const value = (bitBuffer >>> bitCount) & ((1 << count) - 1);
        bitBuffer &= (1 << bitCount) - 1;
        return value;
    }

    // Returns a table indexed by the next maxLength bits, with (symbol << 5) | length, or the only
    // symbol if there is just one.
    function buildTable(lengths, single) {
        if (single !== undefined) {
            return { single };
        }
        const maxLength = Math.max(1, ...lengths);
        const table = new Uint32Array(1 << maxLength);
        let code = 0;
        for (let length = 1; length <= maxLength; length++) {
            for (let symbol = 0; symbol < lengths.length; symbol++) {
                if (lengths[symbol] === length) {
                    const shift = maxLength - length, start = code << shift;
                    if (start + (1 << shift) > table.length) {
                        throw new Error("Invalid Huffman table in LHA data.");
                    }
                    table.fill((symbol << 5) | length, start, start + (1 << shift));
                    code++;
                }
            }
            code <<= 1;
        }
        return { table, maxLength };
    }

    function decode({ single, table, maxLength }) {
        if (single !== undefined) {
            return single;
        }
        while (bitCount < maxLength) {
            bitBuffer = ((bitBuffer << 8) | (inPos < input.length ? input[inPos] : 0)) >>> 0;
            inPos++;
            bitCount += 8;
        }
        const entry = table[(bitBuffer >>> (bitCount - maxLength)) & ((1 << maxLength) - 1)];
        if (!entry) {
            throw new Error("Invalid code in LHA data.");
        }
        bitCount -= entry & 31;
        bitBuffer &= (1 << bitCount) - 1;
        return entry >>> 5;
    }

    // The lengths of the codes of the other tables, and of the positions
    function readLengths(count, countBits, special) {
        const n = readBits(countBits);
        if (n === 0) {
            return buildTable(null, readBits(countBits));
        }
        const lengths = new Uint8Array(count);
        for (let i = 0; i < n && i < count;) {
            let length = readBits(3);
            if (length === 7) {
                while (readBits(1)) {
                    length++;
                }
            }
            lengths[i++] = length;
            if (i === special) {
                i += readBits(2);
            }
        }
        return buildTable(lengths);
    }

    function readCharacterLengths(lengthTable) {
        const n = readBits(9);
        if (n === 0) {
            return buildTable(null, readBits(9));
        }
        const lengths = new Uint8Array(510);
        for (let i = 0; i < n && i < 510;) {
            const code = decode(lengthTable);
            if (code === 0) {
                i++;
            } else if (code === 1) {
                i += readBits(4) + 3;
            } else if (code === 2) {
                i += readBits(9) + 20;
            } else {
                lengths[i++] = code - 2;
            }
        }
        return buildTable(lengths);
    }

    let complete = false;
    try {
        while (outPos < size) {
            let blockSize = readBits(16);
            const lengthTable = readLengths(19, 5, 3);
            const characters = readCharacterLengths(lengthTable);
            const positions = readLengths(positionCodes, positionBits, -1);
            for (; blockSize > 0 && outPos < size; blockSize--) {
                const code = decode(characters);
                if (code < 256) {
                    output[outPos++] = code;
                    continue;
                }
                let distance = decode(positions);
                if (distance > 1) {
                    distance = (1 << (distance - 1)) + readBits(distance - 1);
                }
                let from = outPos - distance - 1;
                const end = Math.min(size, outPos + code - 253);
                if (from < 0) {
                    // Before the start, the window is filled with zeros.
                    const zeros = Math.min(-from, end - outPos);
                    outPos += zeros;
                    from += zeros;
                }
                while (outPos < end) {
                    output[outPos++] = output[from++];
                }
            }
        }
        complete = true;
    } catch (e) {
        console.log("Incomplete LHA data: " + e);
    }
    return { data: output, complete };
}

// A block of LZ4 consists of sequences with some new bytes and a reference to earlier ones.
function unpackLz4(input, size) {
    const output = new Uint8Array(size);
    let position = 0, end = 0;
    const readLength = (length) => {
        if (length === 15) {
            let more;
            do {
                more = input[position++];
                length += more;
            } while (more === 255);
        }
        return length;
    };
    while (position < input.length && end < size) {
        const token = input[position++], literals = readLength(token >> 4);
        output.set(input.subarray(position, position + Math.min(literals, size - end)), end);
        position += literals;
        end += literals;
        if (position + 2 > input.length || end >= size) {
            break;
        }
        const distance = input[position] | input[position + 1] << 8;
        position += 2;
        if (distance === 0 || distance > end) {
            throw new Error("The compressed data is damaged.");
        }
        for (let length = readLength(token & 15) + 4; length > 0 && end < size; length--, end++) {
            output[end] = output[end - distance];
        }
    }
    return output;
}

/*
 Decompresses a chunk of Blosc, which consists of blocks. The bytes of numbers are sorted by their place in the number,
 and each place can be compressed separately. Only LZ4 is supported.
 https://github.com/Blosc/c-blosc/blob/main/README_CHUNK_FORMAT.rst
 */
function unpackBlosc(input, size) {
    const view = new DataView(input.buffer, input.byteOffset, input.length), flags = input[2], typeSize = input[3], blockSize = view.getUint32(8, true), output = new Uint8Array(size);
    if (view.getUint32(4, true) !== size) {
        throw new Error("The compressed data is damaged.");
    }
    if (flags & 2) {
        output.set(input.subarray(16, 16 + size));
        return output;
    }
    if (flags >> 5 !== 1 || flags & 4 || blockSize === 0 || typeSize === 0) {
        throw new Error("This type of Blosc compression isn't supported.");
    }
    for (let start = 0, index = 0; start < size; start += blockSize, index++) {
        const length = Math.min(blockSize, size - start), isSplit = !(flags & 16) && typeSize <= 16 && blockSize / typeSize >= 128 && length === blockSize, count = isSplit ? typeSize : 1, partSize = Math.floor(length / count);
        const block = flags & 1 && typeSize > 1 ? new Uint8Array(length) : output.subarray(start, start + length);
        let position = view.getUint32(16 + index * 4, true);
        for (let i = 0; i < count; i++) {
            const packedSize = view.getUint32(position, true), packed = input.subarray(position + 4, position + 4 + packedSize);
            position += 4 + packedSize;
            block.set(packedSize === partSize ? packed : unpackLz4(packed, partSize), i * partSize);
        }
        if (flags & 1 && typeSize > 1) {
            const numbers = Math.floor(length / typeSize), sorted = numbers * typeSize;
            for (let place = 0, from = 0; place < typeSize; place++) {
                for (let to = start + place; from < (place + 1) * numbers; to += typeSize) {
                    output[to] = block[from++];
                }
            }
            output.set(block.subarray(sorted), start + sorted);
        }
    }
    return output;
}

const crc32 = (function() {
    let table = null;
    return function(bytes) {
        if (!table) {
            table = new Uint32Array(256).map((_, i) => {
                for (let k = 0; k < 8; k++) {
                    i = i & 1 ? 0xEDB88320 ^ (i >>> 1) : i >>> 1;
                }
                return i;
            });
        }
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) {
            crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    };
})();
