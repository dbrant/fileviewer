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

// General-purpose decompression that is shared by several formats.

/*
 Decompresses Deflate data. Unlike the browser's DecompressionStream, this is synchronous,
 and returns whatever could be decompressed if the data is damaged or truncated. Options:

 raw        True if there is no zlib header.
 size       Size of the decompressed data. Decompression stops when it's reached.
 maxSize    Limit on the size, if it's not known in advance.

 Returns { data, complete }.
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
        return { data: options.size !== undefined ? output : output.subarray(0, outPos), complete };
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
