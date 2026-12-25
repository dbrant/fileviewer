/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Decompresses Zstandard data (RFC 8878), which can consist of several frames. Dictionaries aren't supported.
 Returns { data, complete, inputSize, frames }, with whatever could be decompressed if the data is damaged. The frames
 are a list of { position, size, contentSize, windowSize, hasChecksum, isSkippable }.
 */
const unzstd = (function() {

    const LITERAL_LENGTHS = [ 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536 ];
    const LITERAL_BITS = [ 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 ];
    const MATCH_LENGTHS = [
        3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131,
        259, 515, 1027, 2051, 4099, 8195, 16387, 32771, 65539
    ];
    const MATCH_BITS = [ 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 ];
    const DEFAULT_LITERALS = [ 4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1 ];
    const DEFAULT_MATCHES = [ 1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1 ];
    const DEFAULT_OFFSETS = [ 1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1 ];
    const MAX_BLOCK_SIZE = 131072;

    const fail = (text) => { throw new Error("Invalid Zstandard data: " + text); };

    // Builds the table of an FSE code from the probabilities of its symbols. -1 means less than 1.
    function buildFse(counts, log) {
        const size = 1 << log, symbols = new Uint8Array(size), bits = new Uint8Array(size), bases = new Uint16Array(size), next = new Uint16Array(counts.length);
        let high = size - 1;
        counts.forEach((count, symbol) => {
            if (count === -1) {
                symbols[high--] = symbol;
                next[symbol] = 1;
            } else {
                next[symbol] = count;
            }
        });
        const step = (size >> 1) + (size >> 3) + 3;
        let position = 0;
        counts.forEach((count, symbol) => {
            for (let i = 0; i < count; i++) {
                symbols[position] = symbol;
                do {
                    position = (position + step) & (size - 1);
                } while (position > high);
            }
        });
        for (let i = 0; i < size; i++) {
            const value = next[symbols[i]]++;
            bits[i] = log - (31 - Math.clz32(value));
            bases[i] = (value << bits[i]) - size;
        }
        return { symbols, bits, bases, log };
    }

    // Reads the probabilities of an FSE code. Returns the table, and the position after it.
    function readFse(input, start, end, maxLog, maxSymbol) {
        let bitPosition = start * 8;
        const peek = (count) => {
            let value = 0;
            for (let i = 0, p = bitPosition >> 3; i < 4; i++, p++) {
                value |= (p < end ? input[p] : 0) << (i * 8);
            }
            return (value >>> (bitPosition & 7)) & ((1 << count) - 1);
        };
        const log = peek(4) + 5, counts = [];
        bitPosition += 4;
        if (log > maxLog) {
            fail("invalid table");
        }
        let remaining = 1 << log;
        while (remaining > 0 && counts.length <= maxSymbol) {
            // Values that can't occur make some of the codes one bit shorter.
            const bits = 32 - Math.clz32(remaining + 1), value = peek(bits), low = (1 << (bits - 1)) - 1, threshold = (1 << bits) - 1 - (remaining + 1);
            let number;
            if ((value & low) < threshold) {
                number = value & low;
                bitPosition += bits - 1;
            } else {
                number = value > low ? value - threshold : value;
                bitPosition += bits;
            }
            const count = number - 1;
            counts.push(count);
            remaining -= Math.abs(count);
            if (count === 0) {
                for (let repeat = 3; repeat === 3;) {
                    repeat = peek(2);
                    bitPosition += 2;
                    for (let i = 0; i < repeat; i++) {
                        counts.push(0);
                    }
                }
            }
        }
        const position = (bitPosition + 7) >> 3;
        if (remaining !== 0 || counts.length > maxSymbol + 1 || position > end) {
            fail("invalid table");
        }
        return { table: buildFse(counts, log), position };
    }

    // Reads bits from the end of the data to its start.
    class BackwardBits {
        constructor(input, start, end) {
            const last = input[end - 1];
            if (end <= start || !last) {
                fail("missing end of the bits");
            }
            this.input = input;
            this.start = start * 8;
            // The highest bit that is set marks the end.
            this.position = (end - 1) * 8 + 31 - Math.clz32(last);
        }

        // The number of bits is up to 24. Bits before the start are 0.
        read(count) {
            this.position -= count;
            return this.peekAt(this.position, count);
        }

        peekAt(position, count) {
            if (count === 0) {
                return 0;
            }
            const { input } = this, first = position >> 3;
            let value;
            if (position >= this.start) {
                value = (input[first] | input[first + 1] << 8 | input[first + 2] << 16 | input[first + 3] << 24) >>> (position & 7);
            } else {
                value = 0;
                for (let i = Math.max(0, this.start - position); i < count; i++) {
                    value |= ((input[(position + i) >> 3] >> ((position + i) & 7)) & 1) << i;
                }
            }
            return value & ((1 << count) - 1);
        }
    }

    // Makes a table of a Huffman code, which is indexed by the next bits.
    function buildHuffman(weights) {
        const sum = weights.reduce((total, weight) => total + (weight > 0 ? 1 << (weight - 1) : 0), 0);
        if (sum === 0) {
            fail("empty Huffman code");
        }
        const log = 32 - Math.clz32(sum), rest = (1 << log) - sum;
        // The weight of the last symbol makes the sum a power of 2.
        if (log > 11 || (rest & (rest - 1)) !== 0) {
            fail("invalid Huffman code");
        }
        const all = weights.concat(32 - Math.clz32(rest)), symbols = new Uint8Array(1 << log), bits = new Uint8Array(1 << log);
        let position = 0;
        for (let weight = 1; weight <= log; weight++) {
            all.forEach((value, symbol) => {
                if (value === weight) {
                    const end = position + (1 << (weight - 1));
                    symbols.fill(symbol, position, end);
                    bits.fill(log + 1 - weight, position, end);
                    position = end;
                }
            });
        }
        return { symbols, bits, log };
    }

    function readHuffman(input, start, end) {
        const header = input[start], weights = [];
        let position = start + 1;
        if (header >= 128) {
            for (let i = 0; i < header - 127; i++) {
                weights.push(i & 1 ? input[position + (i >> 1)] & 15 : input[position + (i >> 1)] >> 4);
            }
            position += (header - 126) >> 1;
        } else {
            const { table, position: data } = readFse(input, position, position + header, 6, 255), bits = new BackwardBits(input, data, position + header);
            const states = [ bits.read(table.log), bits.read(table.log) ];
            // Two states take turns until the bits end.
            for (let i = 0; weights.length < 255; i ^= 1) {
                const state = states[i];
                weights.push(table.symbols[state]);
                if (bits.position - table.bits[state] < bits.start) {
                    weights.push(table.symbols[states[i ^ 1]]);
                    break;
                }
                states[i] = table.bases[state] + bits.read(table.bits[state]);
            }
            position += header;
        }
        if (position > end) {
            fail("invalid Huffman code");
        }
        return { table: buildHuffman(weights), position };
    }

    function readHuffmanStream(table, input, start, end, output, from, to) {
        const bits = new BackwardBits(input, start, end), { symbols, bits: lengths, log } = table;
        let { position } = bits;
        for (let i = from; i < to; i++) {
            const index = bits.peekAt(position - log, log);
            output[i] = symbols[index];
            position -= lengths[index];
        }
        if (position !== bits.start) {
            fail("invalid literals");
        }
    }

    class Decoder {
        constructor(input, limit) {
            this.input = input;
            this.limit = limit;
            this.output = new Uint8Array(Math.min(limit, Math.max(4096, input.length * 4)));
            this.length = 0;
            this.frames = [];
        }

        reserve(count) {
            if (this.length + count > this.output.length) {
                if (this.length + count > this.limit) {
                    fail("too large");
                }
                const larger = new Uint8Array(Math.min(this.limit, Math.max(this.output.length * 2, this.length + count)));
                larger.set(this.output.subarray(0, this.length));
                this.output = larger;
            }
        }

        // Returns the position after the frame.
        readFrame(position) {
            const { input } = this, view = new DataView(input.buffer, input.byteOffset, input.length), start = position, magic = view.getUint32(position, true);
            if ((magic & 0xFFFFFFF0) === 0x184D2A50) {
                const size = view.getUint32(position + 4, true) + 8;
                this.frames.push({ position, size, isSkippable: true });
                return position + size;
            } else if (magic !== 0xFD2FB528) {
                fail("no frame");
            }
            const flags = input[position + 4], isSingle = (flags & 0x20) !== 0, dictionarySize = [ 0, 1, 2, 4 ][flags & 3], sizeBytes = [ isSingle ? 1 : 0, 2, 4, 8 ][flags >> 6], frame = { position, size: 0, contentSize: null, windowSize: 0, hasChecksum: (flags & 4) !== 0, isSkippable: false };
            position += 5;
            if (!isSingle) {
                const base = 2 ** (10 + (input[position] >> 3));
                frame.windowSize = base + base / 8 * (input[position++] & 7);
            }
            for (let i = 0; i < dictionarySize; i++) {
                if (input[position++] !== 0) {
                    fail("dictionaries aren't supported");
                }
            }
            if (sizeBytes > 0) {
                frame.contentSize = sizeBytes === 1 ? input[position] : sizeBytes === 2 ? view.getUint16(position, true) + 256 : sizeBytes === 4 ? view.getUint32(position, true) : view.getUint32(position, true) + view.getUint32(position + 4, true) * 0x100000000;
                position += sizeBytes;
            }
            this.frames.push(frame);
            this.offsets = [ 1, 4, 8 ];
            this.huffman = null;
            this.tables = [ null, null, null ];
            this.frameStart = this.length;
            for (let isLast = false; !isLast;) {
                if (position + 3 > input.length) {
                    fail("unexpected end");
                }
                const header = input[position] | input[position + 1] << 8 | input[position + 2] << 16, type = header >> 1 & 3, size = header >> 3;
                isLast = (header & 1) === 1;
                position += 3;
                if (type === 3) {
                    fail("unknown type of block");
                }
                if (type === 1) {
                    this.reserve(size);
                    this.output.fill(input[position], this.length, this.length + size);
                    this.length += size;
                    position++;
                    continue;
                }
                if (position + size > input.length) {
                    fail("unexpected end");
                }
                if (type === 0) {
                    this.reserve(size);
                    this.output.set(input.subarray(position, position + size), this.length);
                    this.length += size;
                } else {
                    this.readBlock(position, position + size);
                }
                position += size;
            }
            position += frame.hasChecksum ? 4 : 0;
            frame.size = position - start;
            return position;
        }

        // Returns the bytes of the block that aren't copied from earlier data, and the position after them.
        readLiterals(position, end) {
            const { input } = this, type = input[position] & 3, format = input[position] >> 2 & 3;
            if (type < 2) {
                const headerSize = format === 1 ? 2 : format === 3 ? 3 : 1, size = headerSize === 1 ? input[position] >> 3 : (input[position] | input[position + 1] << 8 | (headerSize === 3 ? input[position + 2] << 16 : 0)) >> 4;
                position += headerSize;
                if (size > MAX_BLOCK_SIZE || (type === 0 && position + size > end)) {
                    fail("too many literals");
                }
                return type === 0 ? { literals: input.subarray(position, position + size), position: position + size } : { literals: new Uint8Array(size).fill(input[position]), position: position + 1 };
            }
            const headerSize = [ 3, 3, 4, 5 ][format], bits = [ 10, 10, 14, 18 ][format];
            let header = 0;
            for (let i = headerSize - 1; i >= 0; i--) {
                header = header * 256 + input[position + i];
            }
            header = Math.floor(header / 16);
            const size = header % 2 ** bits, literalsEnd = position + headerSize + Math.floor(header / 2 ** bits);
            position += headerSize;
            if (size > MAX_BLOCK_SIZE || literalsEnd > end) {
                fail("too many literals");
            }
            if (type === 2) {
                ({ table: this.huffman, position } = readHuffman(input, position, literalsEnd));
            } else if (!this.huffman) {
                fail("missing Huffman code");
            }
            const literals = new Uint8Array(size);
            if (format === 0) {
                readHuffmanStream(this.huffman, input, position, literalsEnd, literals, 0, size);
            } else {
                // Four streams with a quarter of the literals each
                const part = (size + 3) >> 2, start = position + 6;
                let streamStart = start;
                for (let i = 0; i < 4; i++) {
                    const streamEnd = i < 3 ? streamStart + (input[position + i * 2] | input[position + i * 2 + 1] << 8) : literalsEnd;
                    if (streamEnd > literalsEnd) {
                        fail("invalid literals");
                    }
                    readHuffmanStream(this.huffman, input, streamStart, streamEnd, literals, Math.min(size, i * part), i < 3 ? Math.min(size, (i + 1) * part) : size);
                    streamStart = streamEnd;
                }
            }
            return { literals, position: literalsEnd };
        }

        readBlock(start, end) {
            const { input, offsets } = this, result = this.readLiterals(start, end), { literals } = result;
            let { position } = result, count = input[position++];
            if (count >= 128) {
                count = count === 255 ? (input[position++] | input[position++] << 8) + 0x7F00 : (count - 128 << 8) + input[position++];
            }
            if (count === 0) {
                this.reserve(literals.length);
                this.output.set(literals, this.length);
                this.length += literals.length;
                return;
            }
            const modes = input[position++];
            [ [ 6, DEFAULT_LITERALS, 6, 9, 35 ], [ 4, DEFAULT_OFFSETS, 5, 8, 31 ], [ 2, DEFAULT_MATCHES, 6, 9, 52 ] ].forEach(([ shift, defaults, log, maxLog, maxSymbol ], i) => {
                const mode = modes >> shift & 3;
                if (mode === 0) {
                    this.tables[i] = buildFse(defaults, log);
                } else if (mode === 1) {
                    this.tables[i] = { symbols: Uint8Array.of(input[position++]), bits: new Uint8Array(1), bases: new Uint16Array(1), log: 0 };
                    if (this.tables[i].symbols[0] > maxSymbol) {
                        fail("invalid symbol");
                    }
                } else if (mode === 2) {
                    ({ table: this.tables[i], position } = readFse(input, position, end, maxLog, maxSymbol));
                } else if (!this.tables[i]) {
                    fail("missing table");
                }
            });
            const [ literalTable, offsetTable, matchTable ] = this.tables, bits = new BackwardBits(input, position, end);
            let literalState = bits.read(literalTable.log), offsetState = bits.read(offsetTable.log), matchState = bits.read(matchTable.log), literalPosition = 0;
            for (let i = 0; i < count; i++) {
                const offsetCode = offsetTable.symbols[offsetState], matchCode = matchTable.symbols[matchState], literalCode = literalTable.symbols[literalState];
                // Offsets can have more bits than can be read at once.
                const high = offsetCode > 16 ? bits.read(offsetCode - 16) : 0, value = 2 ** offsetCode + high * 65536 + bits.read(Math.min(offsetCode, 16));
                const matchLength = MATCH_LENGTHS[matchCode] + bits.read(MATCH_BITS[matchCode]), literalLength = LITERAL_LENGTHS[literalCode] + bits.read(LITERAL_BITS[literalCode]);
                let offset;
                if (value > 3) {
                    offset = value - 3;
                    offsets.unshift(offset);
                    offsets.pop();
                } else {
                    // One of the last three offsets
                    const index = value - 1 + (literalLength === 0 ? 1 : 0);
                    offset = index === 3 ? offsets[0] - 1 : offsets[index];
                    if (index > 0) {
                        offsets.splice(Math.min(index, 2), 1);
                        offsets.unshift(offset);
                    }
                }
                if (i < count - 1) {
                    literalState = literalTable.bases[literalState] + bits.read(literalTable.bits[literalState]);
                    matchState = matchTable.bases[matchState] + bits.read(matchTable.bits[matchState]);
                    offsetState = offsetTable.bases[offsetState] + bits.read(offsetTable.bits[offsetState]);
                }
                if (bits.position < bits.start || literalPosition + literalLength > literals.length) {
                    fail("invalid sequence");
                }
                this.reserve(literalLength + matchLength);
                const { output } = this;
                let { length } = this;
                for (let k = 0; k < literalLength; k++) {
                    output[length++] = literals[literalPosition++];
                }
                if (offset <= 0 || offset > length - this.frameStart) {
                    fail("invalid offset");
                }
                // The source can overlap the destination.
                for (let k = 0; k < matchLength; k++, length++) {
                    output[length] = output[length - offset];
                }
                this.length = length;
            }
            const rest = literals.subarray(literalPosition);
            this.reserve(rest.length);
            this.output.set(rest, this.length);
            this.length += rest.length;
        }
    }

    return function(input, options = {}) {
        const decoder = new Decoder(input, options.maxSize || 0x40000000);
        let position = 0, complete = true;
        try {
            while (position + 8 < input.length) {
                const magic = (input[position] | input[position + 1] << 8 | input[position + 2] << 16 | input[position + 3] << 24) >>> 0;
                if (magic !== 0xFD2FB528 && ((magic & 0xFFFFFFF0) >>> 0) !== 0x184D2A50) {
                    break;
                }
                position = decoder.readFrame(position);
            }
        } catch (e) {
            complete = false;
        }
        return { data: decoder.output.subarray(0, decoder.length), complete: complete && position <= input.length, inputSize: Math.min(position, input.length), frames: decoder.frames };
    };
})();
