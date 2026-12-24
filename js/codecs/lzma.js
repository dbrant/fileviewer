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
 Decompresses LZMA and LZMA2 data, without the headers of any container. Both functions return { data, complete }, with
 whatever could be decompressed if the data is damaged or truncated.

 unlzma(input, properties, size)
    properties    The byte that has the settings of the compression (lc, lp, and pb)
    size          Size of the decompressed data

 unlzma2(input, size)
 */
const { unlzma, unlzma2 } = (function() {

    const HALF = 1024;
    const MAX_POSITION_STATES = 16;
    const LENGTH_CODES = 2 + MAX_POSITION_STATES * 16 + 256;
    const FIRST_LONG_DISTANCE = 14;

    class LzmaDecoder {

        constructor(size) {
            this.output = new Uint8Array(size);
            this.outputPosition = 0;
            // Matches can't refer to anything before this.
            this.dictionaryStart = 0;
            this.input = null;
            this.position = 0;
            this.range = 0;
            this.code = 0;
        }

        // Returns false if the settings are invalid.
        setProperties(properties) {
            if (properties >= 9 * 5 * 5) {
                return false;
            }
            this.literalContextBits = properties % 9;
            this.literalPositionMask = (1 << (Math.floor(properties / 9) % 5)) - 1;
            this.positionMask = (1 << Math.floor(properties / 45)) - 1;
            this.resetState();
            return true;
        }

        resetState() {
            const table = (count) => new Uint16Array(count).fill(HALF);
            this.state = 0;
            this.distances = [ 0, 0, 0, 0 ];
            this.literals = table((this.literalPositionMask + 1) * (0x300 << this.literalContextBits));
            this.isMatch = table(12 * MAX_POSITION_STATES);
            this.isRepeat = table(12);
            this.isRepeat0 = table(12);
            this.isRepeat1 = table(12);
            this.isRepeat2 = table(12);
            this.isLongRepeat0 = table(12 * MAX_POSITION_STATES);
            this.slots = table(4 * 64);
            this.distanceBits = table(128);
            this.alignBits = table(16);
            this.matchLengths = table(LENGTH_CODES);
            this.repeatLengths = table(LENGTH_CODES);
        }

        // The first byte is always zero.
        startRange(input, position) {
            this.input = input;
            this.position = position + 5;
            this.range = 0xFFFFFFFF;
            this.code = ((input[position + 1] << 24) | (input[position + 2] << 16) | (input[position + 3] << 8) | input[position + 4]) >>> 0;
            return input[position] === 0 && position + 5 <= input.length;
        }

        // Past the end of the input, this reads zeros. The caller checks the position.
        normalize() {
            if (this.range < 0x1000000) {
                this.range = (this.range << 8) >>> 0;
                this.code = ((this.code << 8) | this.input[this.position++]) >>> 0;
            }
        }

        readBit(table, index) {
            const probability = table[index], bound = (this.range >>> 11) * probability;
            let bit;
            if (this.code < bound) {
                this.range = bound;
                table[index] = probability + ((2048 - probability) >> 5);
                bit = 0;
            } else {
                this.range -= bound;
                this.code -= bound;
                table[index] = probability - (probability >> 5);
                bit = 1;
            }
            this.normalize();
            return bit;
        }

        readTree(table, start, bits) {
            let node = 1;
            for (let i = 0; i < bits; i++) {
                node = (node << 1) | this.readBit(table, start + node);
            }
            return node - (1 << bits);
        }

        // Has the lowest bit first.
        readReverseTree(table, start, bits) {
            let node = 1, value = 0;
            for (let i = 0; i < bits; i++) {
                const bit = this.readBit(table, start + node);
                node = (node << 1) | bit;
                value |= bit << i;
            }
            return value;
        }

        readDirectBits(count) {
            let value = 0;
            for (let i = 0; i < count; i++) {
                this.range >>>= 1;
                const bit = this.code >= this.range ? 1 : 0;
                if (bit) {
                    this.code -= this.range;
                }
                this.normalize();
                value = value * 2 + bit;
            }
            return value;
        }

        readLength(table, positionState) {
            if (this.readBit(table, 0) === 0) {
                return 2 + this.readTree(table, 2 + positionState * 8, 3);
            }
            if (this.readBit(table, 1) === 0) {
                return 10 + this.readTree(table, 2 + (MAX_POSITION_STATES + positionState) * 8, 3);
            }
            return 18 + this.readTree(table, 2 + MAX_POSITION_STATES * 16, 8);
        }

        // Returns one less than the distance.
        readDistance(length) {
            const slot = this.readTree(this.slots, Math.min(length - 2, 3) * 64, 6);
            if (slot < 4) {
                return slot;
            }
            const bits = (slot >> 1) - 1, base = (2 | (slot & 1)) * 2 ** bits;
            if (slot < FIRST_LONG_DISTANCE) {
                return base + this.readReverseTree(this.distanceBits, base - slot, bits);
            }
            return base + this.readDirectBits(bits - 4) * 16 + this.readReverseTree(this.alignBits, 0, 4);
        }

        readLiteral() {
            const { output, outputPosition, literals, literalContextBits } = this;
            const previous = outputPosition > this.dictionaryStart ? output[outputPosition - 1] : 0;
            const context = (((outputPosition - this.dictionaryStart) & this.literalPositionMask) << literalContextBits) + (previous >> (8 - literalContextBits));
            const start = context * 0x300;
            let node = 1;
            if (this.state >= 7) {
                // After a match, the byte that would have continued it helps to predict this one.
                let expected = output[outputPosition - this.distances[0] - 1];
                while (node < 0x100) {
                    const expectedBit = (expected >> 7) & 1, bit = this.readBit(literals, start + ((1 + expectedBit) << 8) + node);
                    expected <<= 1;
                    node = (node << 1) | bit;
                    if (bit !== expectedBit) {
                        break;
                    }
                }
            }
            while (node < 0x100) {
                node = (node << 1) | this.readBit(literals, start + node);
            }
            output[this.outputPosition++] = node;
            this.state = this.state < 4 ? 0 : this.state < 10 ? this.state - 3 : this.state - 6;
        }

        // Chooses one of the last four distances, and moves it to the front.
        chooseDistance() {
            const { distances, state } = this;
            const index = this.readBit(this.isRepeat1, state) === 0 ? 1 : 2 + this.readBit(this.isRepeat2, state);
            distances.unshift(distances.splice(index, 1)[0]);
        }

        // Decompresses up to the given position of the output. Returns false if the data is damaged.
        decode(outputEnd, inputEnd) {
            const { output, distances } = this;
            while (this.outputPosition < outputEnd) {
                if (this.position > inputEnd) {
                    return false;
                }
                const positionState = (this.outputPosition - this.dictionaryStart) & this.positionMask, { state } = this;
                if (this.readBit(this.isMatch, state * MAX_POSITION_STATES + positionState) === 0) {
                    this.readLiteral();
                    continue;
                }
                let length = 0;
                if (this.readBit(this.isRepeat, state) === 0) {
                    length = this.readLength(this.matchLengths, positionState);
                    distances.pop();
                    distances.unshift(this.readDistance(length));
                    if (distances[0] === 0xFFFFFFFF) {
                        // Marks the end of the data.
                        return false;
                    }
                    this.state = state < 7 ? 7 : 10;
                } else {
                    if (this.readBit(this.isRepeat0, state) === 1) {
                        this.chooseDistance();
                    } else if (this.readBit(this.isLongRepeat0, state * MAX_POSITION_STATES + positionState) === 0) {
                        length = 1;
                        this.state = state < 7 ? 9 : 11;
                    }
                    if (length === 0) {
                        length = this.readLength(this.repeatLengths, positionState);
                        this.state = state < 7 ? 8 : 11;
                    }
                }
                let from = this.outputPosition - distances[0] - 1;
                if (from < this.dictionaryStart) {
                    return false;
                }
                const end = Math.min(this.outputPosition + length, outputEnd);
                while (this.outputPosition < end) {
                    output[this.outputPosition++] = output[from++];
                }
            }
            return this.position <= inputEnd;
        }
    }

    function finish(decoder, complete) {
        return { data: decoder.output.subarray(0, decoder.outputPosition), complete };
    }

    return {
        unlzma(input, properties, size) {
            const decoder = new LzmaDecoder(size);
            const complete = decoder.setProperties(properties) && decoder.startRange(input, 0) && decoder.decode(size, input.length);
            return finish(decoder, complete);
        },

        unlzma2(input, size) {
            const decoder = new LzmaDecoder(size);
            let position = 0, hasProperties = false;
            while (position < input.length && input[position] !== 0) {
                const control = input[position];
                const isCompressed = control >= 0x80, reset = isCompressed ? (control >> 5) & 3 : control === 1 ? 3 : 0;
                const chunkSize = (isCompressed ? (control & 0x1F) << 16 : 0) + (input[position + 1] << 8) + input[position + 2] + 1;
                const outputEnd = Math.min(size, decoder.outputPosition + chunkSize);
                if (!isCompressed && control > 2 || position + 6 > input.length && isCompressed) {
                    return finish(decoder, false);
                }
                if (reset === 3) {
                    decoder.dictionaryStart = decoder.outputPosition;
                }
                if (!isCompressed) {
                    const bytes = input.subarray(position + 3, position + 3 + outputEnd - decoder.outputPosition);
                    decoder.output.set(bytes, decoder.outputPosition);
                    decoder.outputPosition += bytes.length;
                    if (decoder.outputPosition < outputEnd) {
                        return finish(decoder, false);
                    }
                    position += 3 + chunkSize;
                    continue;
                }
                const start = position + (reset >= 2 ? 6 : 5), end = start + (input[position + 3] << 8) + input[position + 4] + 1;
                if (reset >= 2) {
                    hasProperties = decoder.setProperties(input[position + 5]);
                } else if (reset === 1 && hasProperties) {
                    decoder.resetState();
                }
                if (!hasProperties || !decoder.startRange(input, start) || !decoder.decode(outputEnd, Math.min(end, input.length))) {
                    return finish(decoder, false);
                }
                position = end;
            }
            return finish(decoder, decoder.outputPosition === size);
        }
    };
})();
