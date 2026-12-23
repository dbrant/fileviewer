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

/*
 Decompresses Brotli data (RFC 7932). Returns whatever could be decompressed if the data is damaged or truncated. This
 also needs brotliDictionary.js, and compression.js for unpacking the dictionary.

 maxSize    Decompression stops at this size, if it's given.

 Returns { data, complete }.
 */
const unbrotli = (function() {

    const INSERT_BASE = [ 0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 18, 26, 34, 50, 66, 98, 130, 194, 322, 578, 1090, 2114, 6210, 22594 ];
    const INSERT_BITS = [ 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24 ];
    const COPY_BASE = [ 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 18, 22, 30, 38, 54, 70, 102, 134, 198, 326, 582, 1094, 2118 ];
    const COPY_BITS = [ 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24 ];
    const BLOCK_BASE = [ 1, 5, 9, 13, 17, 25, 33, 41, 49, 65, 81, 97, 113, 145, 177, 209, 241, 305, 369, 497, 753, 1265, 2289, 4337, 8433, 16625 ];
    const BLOCK_BITS = [ 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24 ];
    // For each group of 64 symbols, what to add to the codes for the numbers of bytes to insert and to copy
    const INSERT_OFFSETS = [ 0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16 ];
    const COPY_OFFSETS = [ 0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16 ];

    const CODE_LENGTH_ORDER = [ 1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15 ];
    // By the next 4 bits
    const CODE_LENGTH_SIZES = [ 2, 2, 2, 3, 2, 2, 2, 4, 2, 2, 2, 3, 2, 2, 2, 4 ];
    const CODE_LENGTH_VALUES = [ 0, 4, 3, 2, 0, 4, 3, 1, 0, 4, 3, 2, 0, 4, 3, 5 ];

    // For distances that are close to one of the last four: which one, and the difference
    const RECENT_INDEX = [ 0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1 ];
    const RECENT_DIFFERENCE = [ 0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3 ];

    // The number of bits for choosing a word of the dictionary, by the length of the word
    const WORD_BITS = [ 0, 0, 0, 0, 10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5 ];
    // How words can be changed: what comes before, the kind of change, and what comes after
    const KEEP = 0, FIRST_UPPER = 10, ALL_UPPER = 11, SKIP_FIRST = 11;
    // From 1 to 9, the kind is the number of letters to remove at the end. From 12, it's the number to remove at the
    // start plus 11.
    const TRANSFORMS = [
        [ "", 0, "" ], [ "", 0, " " ], [ " ", 0, " " ], [ "", 12, "" ], [ "", 10, " " ], [ "", 0, " the " ], [ " ", 0, "" ], [ "s ", 0, " " ], [ "", 0, " of " ], [ "", 10, "" ],
        [ "", 0, " and " ], [ "", 13, "" ], [ "", 1, "" ], [ ", ", 0, " " ], [ "", 0, ", " ], [ " ", 10, " " ], [ "", 0, " in " ], [ "", 0, " to " ], [ "e ", 0, " " ],
        [ "", 0, "\"" ], [ "", 0, "." ], [ "", 0, "\">" ], [ "", 0, "\n" ], [ "", 3, "" ], [ "", 0, "]" ], [ "", 0, " for " ], [ "", 14, "" ], [ "", 2, "" ], [ "", 0, " a " ],
        [ "", 0, " that " ], [ " ", 10, "" ], [ "", 0, ". " ], [ ".", 0, "" ], [ " ", 0, ", " ], [ "", 15, "" ], [ "", 0, " with " ], [ "", 0, "'" ], [ "", 0, " from " ],
        [ "", 0, " by " ], [ "", 16, "" ], [ "", 17, "" ], [ " the ", 0, "" ], [ "", 4, "" ], [ "", 0, ". The " ], [ "", 11, "" ], [ "", 0, " on " ], [ "", 0, " as " ],
        [ "", 0, " is " ], [ "", 7, "" ], [ "", 1, "ing " ], [ "", 0, "\n\t" ], [ "", 0, ":" ], [ " ", 0, ". " ], [ "", 0, "ed " ], [ "", 20, "" ], [ "", 18, "" ], [ "", 6, "" ],
        [ "", 0, "(" ], [ "", 10, ", " ], [ "", 8, "" ], [ "", 0, " at " ], [ "", 0, "ly " ], [ " the ", 0, " of " ], [ "", 5, "" ], [ "", 9, "" ], [ " ", 10, ", " ],
        [ "", 10, "\"" ], [ ".", 0, "(" ], [ "", 11, " " ], [ "", 10, "\">" ], [ "", 0, "=\"" ], [ " ", 0, "." ], [ ".com/", 0, "" ], [ " the ", 0, " of the " ], [ "", 10, "'" ],
        [ "", 0, ". This " ], [ "", 0, "," ], [ ".", 0, " " ], [ "", 10, "(" ], [ "", 10, "." ], [ "", 0, " not " ], [ " ", 0, "=\"" ], [ "", 0, "er " ], [ " ", 11, " " ],
        [ "", 0, "al " ], [ " ", 11, "" ], [ "", 0, "='" ], [ "", 11, "\"" ], [ "", 10, ". " ], [ " ", 0, "(" ], [ "", 0, "ful " ], [ " ", 10, ". " ], [ "", 0, "ive " ],
        [ "", 0, "less " ], [ "", 11, "'" ], [ "", 0, "est " ], [ " ", 10, "." ], [ "", 11, "\">" ], [ " ", 0, "='" ], [ "", 10, "," ], [ "", 0, "ize " ], [ "", 11, "." ],
        [ "\xC2\xA0", 0, "" ], [ " ", 0, "," ], [ "", 10, "=\"" ], [ "", 11, "=\"" ], [ "", 0, "ous " ], [ "", 11, ", " ], [ "", 10, "='" ], [ " ", 10, "," ], [ " ", 11, "=\"" ],
        [ " ", 11, ", " ], [ "", 11, "," ], [ "", 11, "(" ], [ "", 11, ". " ], [ " ", 11, "." ], [ "", 11, "='" ], [ " ", 11, ". " ], [ " ", 10, "=\"" ], [ " ", 11, "='" ],
        [ " ", 10, "='" ]
    ];

    // For choosing the code of a literal by the two bytes before it, if they are UTF-8. These are for ASCII characters,
    // with the first table divided by 4.
    const UTF8_LAST = "000000000110010000000000000000002343353467338393bbbbbbbbbb886a733cdddcdddcdddddcdddddcddddd637333efffefffefffffefffffefffff63730";
    const UTF8_SECOND = "00000000000000000000000000000000011111111111111122222222221111111222222222222222222222222221111113333333333333333333333333311110";

    let tables = null;

    function makeTables() {
        const dictionary = inflate(Uint8Array.from(atob(BROTLI_DICTIONARY), (c) => c.charCodeAt(0)), { raw: true, size: 122784 }).data;
        const wordStarts = [];
        WORD_BITS.reduce((start, bits, length) => {
            wordStarts.push(start);
            return start + (bits > 0 ? length << bits : 0);
        }, 0);
        const last = new Uint8Array(256), second = new Uint8Array(256), signed = new Uint8Array(256);
        for (let i = 0; i < 256; i++) {
            last[i] = i < 128 ? parseInt(UTF8_LAST[i], 16) * 4 : (i < 192 ? 0 : 2) + (i & 1);
            second[i] = i < 128 ? Number(UTF8_SECOND[i]) : i < 224 ? 0 : 2;
            signed[i] = i === 0 ? 0 : i < 16 ? 1 : i < 64 ? 2 : i < 128 ? 3 : i < 192 ? 4 : i < 240 ? 5 : i < 255 ? 6 : 7;
        }
        const encoder = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
        const transforms = TRANSFORMS.map(([ prefix, kind, suffix ]) => ({ prefix: encoder(prefix), kind, suffix: encoder(suffix) }));
        return { dictionary, wordStarts, last, second, signed, transforms };
    }

    class BrotliDecoder {

        constructor(input, maxSize) {
            this.input = input;
            this.maxSize = maxSize || Infinity;
            this.position = 0;
            this.hold = 0;
            this.holdSize = 0;
            this.output = new Uint8Array(Math.min(this.maxSize, Math.max(1024, input.length * 4)));
            this.size = 0;
            this.recent = [ 4, 11, 15, 16 ];
        }

        // Makes at least 24 bits available.
        fill() {
            while (this.holdSize <= 23) {
                this.hold |= (this.position < this.input.length ? this.input[this.position] : 0) << this.holdSize;
                this.position++;
                this.holdSize += 8;
            }
            if (this.position - (this.holdSize >> 3) > this.input.length) {
                throw new RangeError("Unexpected end of data.");
            }
        }

        // Reads up to 24 bits.
        read(count) {
            this.fill();
            const value = this.hold & (1 << count) - 1;
            this.hold >>>= count;
            this.holdSize -= count;
            return value;
        }

        readSymbol({ table, mask }) {
            this.fill();
            const entry = table[this.hold & mask], length = entry & 15;
            this.hold >>>= length;
            this.holdSize -= length;
            return entry >> 4;
        }

        // Skips to the next byte, and removes everything that was read in advance.
        align() {
            this.fill();
            this.position -= this.holdSize >> 3;
            this.hold = 0;
            this.holdSize = 0;
        }

        // Makes a table that is indexed by the next bits, and contains (symbol << 4) | code length.
        makeTable(lengths) {
            let maxLength = 0, count = 0, single = 0;
            const starts = new Uint32Array(17);
            lengths.forEach((length, symbol) => {
                if (length > 0) {
                    maxLength = Math.max(maxLength, length);
                    starts[length + 1]++;
                    single = symbol;
                    count++;
                }
            });
            if (count === 1) {
                // It takes no bits.
                return { table: Uint32Array.of(single << 4), mask: 0 };
            }
            for (let length = 1; length <= 16; length++) {
                starts[length] = starts[length - 1] + starts[length] << (length <= 15 ? 1 : 0);
            }
            const table = new Uint32Array(1 << maxLength);
            lengths.forEach((length, symbol) => {
                if (length > 0) {
                    let code = starts[length]++, reversed = 0;
                    for (let i = 0; i < length; i++) {
                        reversed = reversed << 1 | code & 1;
                        code >>= 1;
                    }
                    for (let i = reversed; i < table.length; i += 1 << length) {
                        table[i] = symbol << 4 | length;
                    }
                }
            });
            return { table, mask: table.length - 1 };
        }

        // Reads a prefix code for symbols below the given number.
        readCode(symbolCount) {
            const lengths = new Uint8Array(symbolCount), skip = this.read(2);
            if (skip === 1) {
                const count = this.read(2) + 1, bits = 32 - Math.clz32(symbolCount - 1), symbols = [];
                for (let i = 0; i < count; i++) {
                    const symbol = this.read(bits);
                    if (symbol >= symbolCount || symbols.includes(symbol)) {
                        throw new Error("Invalid prefix code in Brotli data.");
                    }
                    symbols.push(symbol);
                }
                const sizes = [ [ 1 ], [ 1, 1 ], [ 1, 2, 2 ], [ 2, 2, 2, 2 ] ][count - 1];
                const chosen = count === 4 && this.read(1) ? [ 1, 2, 3, 3 ] : sizes;
                symbols.forEach((symbol, i) => { lengths[symbol] = chosen[i]; });
                return this.makeTable(lengths);
            }

            const codeLengths = new Uint8Array(18);
            let space = 32, codeCount = 0;
            for (let i = skip; i < 18 && space > 0; i++) {
                this.fill();
                const index = this.hold & 15, length = CODE_LENGTH_VALUES[index];
                this.hold >>>= CODE_LENGTH_SIZES[index];
                this.holdSize -= CODE_LENGTH_SIZES[index];
                codeLengths[CODE_LENGTH_ORDER[i]] = length;
                if (length > 0) {
                    space -= 32 >> length;
                    codeCount++;
                }
            }
            if (space !== 0 && codeCount !== 1) {
                throw new Error("Invalid prefix code in Brotli data.");
            }
            const table = this.makeTable(codeLengths);
            let position = 0, previous = 8, repeat = 0, repeated = -1;
            space = 32768;
            while (position < symbolCount && space > 0) {
                const symbol = this.readSymbol(table);
                if (symbol < 16) {
                    lengths[position++] = symbol;
                    repeat = 0;
                    if (symbol > 0) {
                        previous = symbol;
                        space -= 32768 >> symbol;
                    }
                    continue;
                }
                // Repeats the last length, or zero. Several in a row are the digits of one larger number.
                const bits = symbol - 14, length = symbol === 16 ? previous : 0;
                if (repeated !== length) {
                    repeat = 0;
                    repeated = length;
                }
                const before = repeat;
                repeat = (repeat > 0 ? repeat - 2 << bits : 0) + this.read(bits) + 3;
                const added = repeat - before;
                if (position + added > symbolCount) {
                    throw new Error("Invalid prefix code in Brotli data.");
                }
                lengths.fill(length, position, position + added);
                position += added;
                space -= length > 0 ? added * (32768 >> length) : 0;
            }
            if (space !== 0) {
                throw new Error("Invalid prefix code in Brotli data.");
            }
            return this.makeTable(lengths);
        }

        // A number from 1 to 256
        readCount() {
            if (this.read(1) === 0) {
                return 1;
            }
            const bits = this.read(3);
            return (1 << bits) + 1 + this.read(bits);
        }

        // Data of each kind is divided into blocks of different types, which use different codes.
        readBlocks() {
            const count = this.readCount(), blocks = { count, type: 0, previous: 1, left: 1 << 24, typeCode: null, lengthCode: null };
            if (count > 1) {
                blocks.typeCode = this.readCode(count + 2);
                blocks.lengthCode = this.readCode(26);
                blocks.left = this.readBlockLength(blocks);
            }
            return blocks;
        }

        readBlockLength({ lengthCode }) {
            const symbol = this.readSymbol(lengthCode);
            return BLOCK_BASE[symbol] + this.read(BLOCK_BITS[symbol]);
        }

        // To be called before each item. Starts the next block if necessary.
        nextItem(blocks) {
            if (blocks.left === 0) {
                if (blocks.count === 1) {
                    throw new Error("Invalid block in Brotli data.");
                }
                const symbol = this.readSymbol(blocks.typeCode);
                const type = symbol === 0 ? blocks.previous : symbol === 1 ? (blocks.type + 1) % blocks.count : symbol - 2;
                blocks.previous = blocks.type;
                blocks.type = type;
                blocks.left = this.readBlockLength(blocks);
            }
            blocks.left--;
        }

        // Tells which code to use for each block type and context.
        readContextMap(size, codeCount) {
            const map = new Uint8Array(size);
            if (codeCount === 1) {
                return map;
            }
            const maxRun = this.read(1) ? this.read(4) + 1 : 0, code = this.readCode(codeCount + maxRun);
            for (let i = 0; i < size;) {
                const symbol = this.readSymbol(code);
                if (symbol > 0 && symbol <= maxRun) {
                    i += (1 << symbol) + this.read(symbol);
                    if (i > size) {
                        throw new Error("Invalid context map in Brotli data.");
                    }
                } else {
                    map[i++] = symbol === 0 ? 0 : symbol - maxRun;
                }
            }
            if (this.read(1)) {
                // Each value is a position in a list, from which it's moved to the front.
                const list = Array.from({ length: 256 }, (value, i) => i);
                for (let i = 0; i < size; i++) {
                    const [ value ] = list.splice(map[i], 1);
                    list.unshift(value);
                    map[i] = value;
                }
            }
            return map;
        }

        // Makes room for more output.
        reserve(count) {
            const needed = this.size + count;
            if (needed > this.maxSize) {
                throw new Error("The Brotli data is too large.");
            }
            if (needed > this.output.length) {
                const output = new Uint8Array(Math.min(this.maxSize, Math.max(needed, this.output.length * 2)));
                output.set(this.output.subarray(0, this.size));
                this.output = output;
            }
        }

        decode() {
            this.window = this.readWindowSize();
            for (let isLast = false; !isLast;) {
                isLast = this.read(1) === 1;
                if (isLast && this.read(1)) {
                    break;
                }
                const digits = this.read(2);
                if (digits === 3) {
                    // Data that isn't part of the output
                    if (this.read(1)) {
                        throw new Error("Invalid block in Brotli data.");
                    }
                    const sizeBytes = this.read(2), size = sizeBytes > 0 ? this.read(sizeBytes * 8) + 1 : 0;
                    this.align();
                    this.position += size;
                    this.fill();
                    continue;
                }
                const size = this.read(16) + (digits > 0 ? this.read(digits * 4) * 65536 : 0) + 1;
                if (!isLast && this.read(1)) {
                    this.align();
                    const bytes = this.input.subarray(this.position, this.position + size);
                    this.reserve(bytes.length);
                    this.output.set(bytes, this.size);
                    this.size += bytes.length;
                    this.position += size;
                    this.fill();
                } else {
                    this.decodeBlock(this.size + size);
                }
            }
        }

        readWindowSize() {
            let bits = 16;
            if (this.read(1)) {
                const large = this.read(3);
                if (large > 0) {
                    bits = 17 + large;
                } else {
                    const small = this.read(3);
                    if (small === 1) {
                        throw new Error("This kind of Brotli data isn't supported.");
                    }
                    bits = small === 0 ? 17 : 8 + small;
                }
            }
            return (1 << bits) - 16;
        }

        // Decompresses up to the given size of the whole output.
        decodeBlock(end) {
            const literals = this.readBlocks(), commands = this.readBlocks(), distances = this.readBlocks();
            const postfixBits = this.read(2), directCount = this.read(4) << postfixBits;
            const modes = Array.from({ length: literals.count }, () => this.read(2));
            const literalCodeCount = this.readCount(), literalMap = this.readContextMap(literals.count * 64, literalCodeCount);
            const distanceCodeCount = this.readCount(), distanceMap = this.readContextMap(distances.count * 4, distanceCodeCount);
            const readCodes = (count, symbolCount) => Array.from({ length: count }, () => this.readCode(symbolCount));
            const literalCodes = readCodes(literalCodeCount, 256), commandCodes = readCodes(commands.count, 704);
            const distanceCodes = readCodes(distanceCodeCount, 16 + directCount + (48 << postfixBits));

            while (this.size < end) {
                this.nextItem(commands);
                const symbol = this.readSymbol(commandCodes[commands.type]), group = symbol >> 6;
                const insertCode = INSERT_OFFSETS[group] + (symbol >> 3 & 7), copyCode = COPY_OFFSETS[group] + (symbol & 7);
                const insertSize = INSERT_BASE[insertCode] + this.read(INSERT_BITS[insertCode]), copySize = COPY_BASE[copyCode] + this.read(COPY_BITS[copyCode]);
                if (this.size + insertSize > end) {
                    throw new Error("Invalid size in Brotli data.");
                }
                this.reserve(insertSize);
                for (let i = 0; i < insertSize; i++) {
                    this.nextItem(literals);
                    const context = this.getContext(modes[literals.type]);
                    this.output[this.size] = this.readSymbol(literalCodes[literalMap[literals.type * 64 + context]]);
                    this.size++;
                }
                if (this.size >= end) {
                    break;
                }

                let code = 0;
                // The first symbols mean that the last distance is used again.
                if (symbol >= 128) {
                    this.nextItem(distances);
                    code = this.readSymbol(distanceCodes[distanceMap[distances.type * 4 + Math.min(copySize - 2, 3)]]);
                }
                const distance = this.readDistance(code, directCount, postfixBits), maxDistance = Math.min(this.window, this.size);
                if (distance > maxDistance) {
                    this.copyWord(copySize, distance - maxDistance - 1, end);
                    continue;
                }
                if (distance <= 0 || this.size + copySize > end) {
                    throw new Error("Invalid distance or size in Brotli data.");
                }
                if (code !== 0) {
                    this.recent.pop();
                    this.recent.unshift(distance);
                }
                this.reserve(copySize);
                const { output } = this;
                for (let i = 0; i < copySize; i++, this.size++) {
                    output[this.size] = output[this.size - distance];
                }
            }
        }

        getContext(mode) {
            const last = this.size > 0 ? this.output[this.size - 1] : 0, second = this.size > 1 ? this.output[this.size - 2] : 0;
            switch (mode) {
                case 0:
                    return last & 63;
                case 1:
                    return last >> 2;
                case 2:
                    return tables.last[last] | tables.second[second];
                default:
                    return tables.signed[last] << 3 | tables.signed[second];
            }
        }

        readDistance(code, directCount, postfixBits) {
            if (code < 16) {
                return this.recent[RECENT_INDEX[code]] + RECENT_DIFFERENCE[code];
            }
            if (code < 16 + directCount) {
                return code - 15;
            }
            const value = code - directCount - 16, high = value >> postfixBits, bits = 1 + (high >> 1);
            const offset = (2 + (high & 1)) * 2 ** bits - 4 + this.read(bits);
            return offset * 2 ** postfixBits + (value & (1 << postfixBits) - 1) + directCount + 1;
        }

        // Adds a word from the dictionary.
        copyWord(length, number, end) {
            const { dictionary, wordStarts, transforms } = tables, bits = WORD_BITS[length] || 0, transform = transforms[Math.floor(number / 2 ** bits)];
            if (bits === 0 || !transform) {
                throw new Error("Invalid distance in Brotli data.");
            }
            const { prefix, kind, suffix } = transform, start = wordStarts[length] + number % 2 ** bits * length;
            const word = dictionary.slice(start + Math.min(length, Math.max(0, kind - SKIP_FIRST)), start + length - (kind > KEEP && kind < FIRST_UPPER ? Math.min(length, kind) : 0));
            for (let i = 0; i < word.length && (kind === FIRST_UPPER && i === 0 || kind === ALL_UPPER);) {
                // A simple rule for UTF-8 characters of one, two, and three bytes
                if (word[i] < 0xC0) {
                    word[i] ^= word[i] >= 0x61 && word[i] <= 0x7A ? 32 : 0;
                    i++;
                } else if (word[i] < 0xE0) {
                    word[i + 1] ^= 32;
                    i += 2;
                } else {
                    word[i + 2] ^= 5;
                    i += 3;
                }
            }
            const size = prefix.length + word.length + suffix.length;
            if (this.size + size > end) {
                throw new Error("Invalid size in Brotli data.");
            }
            this.reserve(size);
            this.output.set(prefix, this.size);
            this.output.set(word, this.size + prefix.length);
            this.output.set(suffix, this.size + prefix.length + word.length);
            this.size += size;
        }
    }

    return function(input, maxSize) {
        tables = tables || makeTables();
        const decoder = new BrotliDecoder(input, maxSize);
        let complete = true;
        try {
            decoder.decode();
        } catch (e) {
            complete = false;
        }
        return { data: decoder.output.subarray(0, decoder.size), complete };
    };
})();
