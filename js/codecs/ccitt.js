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
 Decodes CCITT fax compression. Options:

 scheme             "MH" (Modified Huffman, with each line starting at a byte), "G3", or "G4".
 alignment          For MH: the number of bits that each line is aligned to, if it's not 8.
 twoDimensional     For G3: whether each end-of-line code is followed by a bit that tells
                    whether the next line is one- or two-dimensional.
 lsbFirst           Whether the bits of each byte are in least-significant-first order.

 Returns an array of width * height pixels, with 1 for black and 0 for white. If the data ends
 early or is damaged, the remaining lines are left white.
 */
const ccittDecode = (function() {

    const MODE_PASS = 100;
    const MODE_HORIZONTAL = 101;
    const MODE_END_OF_LINE = 102;

    // Codes for run lengths of 0 to 63, followed by multiples of 64.
    const WHITE_CODES = ("00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 "
        + "101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 "
        + "00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 "
        + "00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100 "
        + "11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 "
        + "011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011").split(" ");
    const BLACK_CODES = ("0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 "
        + "0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 "
        + "000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 "
        + "000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111 "
        + "0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 "
        + "0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101").split(" ");
    const EXTENDED_CODES = ("00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 "
        + "000000011100 000000011101 000000011110 000000011111").split(" ");

    const MAX_CODE_LENGTH = 13;

    // Builds a table that is indexed by the next 13 bits, and contains (run << 4) | code
    // length, or 0 for invalid codes.
    function buildTable(codes) {
        const table = new Uint16Array(1 << MAX_CODE_LENGTH);
        codes.concat(EXTENDED_CODES).forEach((code, i) => {
            const run = i < 64 ? i : (i - 63) * 64;
            const shift = MAX_CODE_LENGTH - code.length;
            const start = parseInt(code, 2) << shift;
            table.fill((run << 4) | code.length, start, start + (1 << shift));
        });
        return table;
    }

    let whiteTable = null, blackTable = null;

    class FaxDecoder {

        constructor(data, width, height, lsbFirst) {
            this.data = data;
            this.lsbFirst = lsbFirst;
            this.position = 0;
            this.end = data.length * 8;
            this.width = width;
            this.pixels = new Uint8Array(width * height);

            // Positions of the changing elements on the reference and coding lines. Changes at
            // even indices are from white to black, and at odd indices from black to white. The
            // reference line is terminated by enough sentinels at the right edge that b2 can
            // always be read, even when b1 is the last one.
            this.reference = new Int32Array(width + 6);
            this.current = new Int32Array(width + 6);
            this.count = 0;
            this.reference.fill(width, 0, 3);
        }

        get atEnd() {
            return this.position >= this.end;
        }

        readBit() {
            if (this.position >= this.end) {
                throw new Error("Unexpected end of CCITT data.");
            }
            const byte = this.data[this.position >> 3], bit = this.position & 7;
            this.position++;
            return (byte >> (this.lsbFirst ? bit : 7 - bit)) & 1;
        }

        // Reads a complete run length: any number of makeup codes, then a terminating code.
        readRun(black) {
            const table = black ? blackTable : whiteTable;
            let total = 0;
            while (true) {
                let bits = 0;
                for (let i = 0; i < MAX_CODE_LENGTH; i++) {
                    const p = this.position + i, bit = p & 7;
                    bits = (bits << 1) | (p < this.end ? (this.data[p >> 3] >> (this.lsbFirst ? bit : 7 - bit)) & 1 : 0);
                }
                const entry = table[bits], length = entry & 15, run = entry >> 4;
                if (length === 0 || this.position + length > this.end) {
                    throw new Error("Invalid CCITT run length code.");
                }
                this.position += length;
                total += run;
                if (run < 64) {
                    return total;
                }
            }
        }

        // Reads a two-dimensional mode code. Returns the offset (-3 to 3) for a vertical mode
        // code, or one of the MODE constants.
        readMode() {
            if (this.readBit()) return 0;
            if (this.readBit()) return this.readBit() ? 1 : -1;
            if (this.readBit()) return MODE_HORIZONTAL;
            if (this.readBit()) return MODE_PASS;
            if (this.readBit()) return this.readBit() ? 2 : -2;
            if (this.readBit()) return this.readBit() ? 3 : -3;
            if (this.readBit()) {
                throw new Error("CCITT extension modes are not supported.");
            }
            // Otherwise it's an end-of-line code, which is eleven zeros and a one.
            for (let i = 7; i < 11; i++) {
                if (this.readBit()) {
                    throw new Error("Invalid CCITT mode code.");
                }
            }
            while (!this.readBit()) { }
            return MODE_END_OF_LINE;
        }

        // Skips any end-of-line codes, along with the fill bits that may precede them, and
        // returns how many there were. No line starts with as many as eleven zeros.
        skipEndOfLines() {
            let count = 0;
            while (!this.atEnd) {
                const start = this.position;
                let zeros = 0;
                while (zeros < 11 && !this.atEnd && !this.readBit()) {
                    zeros++;
                }
                if (zeros < 11) {
                    this.position = start;
                    break;
                }
                while (!this.readBit()) { }
                count++;
            }
            return count;
        }

        addChange(position) {
            if (this.count > this.width + 2) {
                throw new Error("Too many changes in a CCITT line.");
            }
            this.current[this.count++] = position;
        }

        decode1DLine(y) {
            const rowStart = y * this.width;
            this.count = 0;
            for (let x = 0, black = false; x < this.width; black = !black) {
                const end = Math.min(x + this.readRun(black), this.width);
                if (black) {
                    this.pixels.fill(1, rowStart + x, rowStart + end);
                }
                this.addChange(end);
                x = end;
            }
        }

        // Decodes a line that is coded relative to the reference line. Returns true if an
        // end-of-line code was found instead, which ends the line (or, in Group 4, the image).
        decode2DLine(y) {
            const { width, pixels, reference } = this;
            const rowStart = y * width;
            this.count = 0;
            let a0 = -1, black = false, index = 0;
            while (a0 < width) {
                // b1 is the first change on the reference line that is to the right of a0 and
                // of the opposite color, and b2 is the change after it.
                while (reference[index] <= a0 && reference[index] < width) {
                    index++;
                }
                const b1Index = (index & 1) !== (black ? 1 : 0) ? index + 1 : index;
                const b1 = reference[b1Index], b2 = reference[b1Index + 1];
                const start = Math.max(a0, 0);
                const mode = this.readMode();
                if (mode === MODE_END_OF_LINE) {
                    return true;
                } else if (mode === MODE_PASS) {
                    if (black) {
                        pixels.fill(1, rowStart + start, rowStart + b2);
                    }
                    a0 = b2;
                } else if (mode === MODE_HORIZONTAL) {
                    const a1 = Math.min(start + this.readRun(black), width);
                    const a2 = Math.min(a1 + this.readRun(!black), width);
                    pixels.fill(1, rowStart + (black ? start : a1), rowStart + (black ? a1 : a2));
                    this.addChange(a1);
                    this.addChange(a2);
                    a0 = a2;
                } else {
                    const a1 = Math.max(Math.min(b1 + mode, width), start);
                    if (black) {
                        pixels.fill(1, rowStart + start, rowStart + a1);
                    }
                    this.addChange(a1);
                    a0 = a1;
                    black = !black;
                }
            }
            return false;
        }

        // Makes the line that was just decoded the reference line for the next one.
        endLine() {
            // Changes at the right edge aren't real changes.
            while (this.count > 0 && this.current[this.count - 1] >= this.width) {
                this.count--;
            }
            this.current.fill(this.width, this.count, this.count + 3);
            [ this.reference, this.current ] = [ this.current, this.reference ];
        }

        decodeG4(height) {
            for (let y = 0; y < height && !this.decode2DLine(y); y++) {
                this.endLine();
            }
        }

        decodeG3(height, twoDimensional) {
            let endOfLineRead = false;
            for (let y = 0; y < height && !this.atEnd; y++) {
                const endOfLines = endOfLineRead ? 1 : this.skipEndOfLines();
                let oneDimensional = true;
                if (twoDimensional) {
                    oneDimensional = this.readBit() === 1;
                    // Another end-of-line code right away means the end of the image.
                    if (endOfLines > 0 && this.skipEndOfLines() > 0) {
                        break;
                    }
                } else if (endOfLines > 1) {
                    break;
                }
                endOfLineRead = false;
                if (oneDimensional) {
                    this.decode1DLine(y);
                } else {
                    // An end-of-line code in the middle of a line cuts it short.
                    endOfLineRead = this.decode2DLine(y);
                }
                this.endLine();
            }
        }

        decodeMH(height, alignment) {
            for (let y = 0; y < height && !this.atEnd; y++) {
                this.position = Math.ceil(this.position / alignment) * alignment;
                this.skipEndOfLines();
                this.decode1DLine(y);
                this.endLine();
            }
        }
    }

    return function(data, width, height, options) {
        whiteTable = whiteTable || buildTable(WHITE_CODES);
        blackTable = blackTable || buildTable(BLACK_CODES);
        const decoder = new FaxDecoder(data, width, height, options.lsbFirst);
        try {
            if (options.scheme === "G4") {
                decoder.decodeG4(height);
            } else if (options.scheme === "G3") {
                decoder.decodeG3(height, options.twoDimensional);
            } else {
                decoder.decodeMH(height, options.alignment || 8);
            }
        } catch (e) {
            console.log("Incomplete CCITT data: " + e);
        }
        return decoder.pixels;
    };
})();
