/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Textures of the Crunch library: https://github.com/BinomialLLC/crunch/blob/master/inc/crn_decomp.h
 These are DXT textures where each block refers to lists of colors and patterns, compressed with Huffman codes.
 */

const CRN_COLOR = 0, CRN_ALPHA = 1;

// The format for codecs/textures.js, and the lists that are used by each half of the blocks
const CRN_FORMATS = {
    0: { name: "DXT1", texture: "BC1", parts: [ CRN_COLOR ] },
    2: { name: "DXT5", texture: "BC3", parts: [ CRN_ALPHA, CRN_COLOR ] },
    3: { name: "DXT5, with brightness as alpha", texture: "BC3", parts: [ CRN_ALPHA, CRN_COLOR ] },
    4: { name: "DXT5, for normal vectors, in green and alpha", texture: "BC3", parts: [ CRN_ALPHA, CRN_COLOR ] },
    5: { name: "DXT5, with red as alpha", texture: "BC3", parts: [ CRN_ALPHA, CRN_COLOR ] },
    6: { name: "DXT5, with red and alpha swapped", texture: "BC3", parts: [ CRN_ALPHA, CRN_COLOR ] },
    7: { name: "DXN (two channels)", texture: "BC5", parts: [ CRN_ALPHA, CRN_ALPHA ] },
    8: { name: "DXN (two channels), swapped", texture: "BC5", parts: [ CRN_ALPHA, CRN_ALPHA ] },
    9: { name: "DXT5A (one channel)", texture: "BC4", parts: [ CRN_ALPHA ] }
};

// How groups of 2 × 2 blocks share colors
const CRN_GROUPS = [ [ 0, 0, 0, 0 ], [ 0, 0, 1, 1 ], [ 0, 1, 0, 1 ], [ 0, 0, 1, 2 ], [ 1, 2, 0, 0 ], [ 0, 1, 0, 2 ], [ 1, 0, 2, 0 ], [ 0, 1, 2, 3 ] ];
const CRN_COLOR_ORDER = [ 0, 2, 3, 1 ], CRN_ALPHA_ORDER = [ 0, 2, 3, 4, 5, 6, 7, 1 ];
const CRN_LENGTH_ORDER = [ 17, 18, 19, 20, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15, 16 ];
const CRN_MAX_CODE_LENGTH = 16;

function parseCrn(reader) {
    const results = new ResultNode("CRN structure");
    try {
        const width = reader.ushortBeAt(12), height = reader.ushortBeAt(14), levelCount = reader.byteAt(16), faceCount = reader.byteAt(17), type = reader.byteAt(18), format = CRN_FORMATS[type];
        results.add("Size", width + " × " + height);
        results.add("Format", format ? format.name : "Unknown (" + type + ")");
        results.add("Levels", levelCount);
        results.add("Faces", faceCount);
        results.add("User data", toHex(reader.uintBeAt(25), 8) + ", " + toHex(reader.uintBeAt(29), 8));
        const lists = [ "Colors", "Color patterns", "Alpha values", "Alpha patterns" ].map((name, i) => {
            const p = 33 + i * 8, list = { offset: reader.uintBeAt(p) >>> 8, size: reader.uintBeAt(p + 3) >>> 8, count: reader.ushortBeAt(p + 6) };
            if (list.count > 0) {
                results.add(name, list.count + ", " + list.size + " bytes at offset " + list.offset);
            }
            return list;
        });
        const levels = Array.from({ length: levelCount }, (_, i) => reader.uintBeAt(70 + i * 4)), node = results.add("Data");
        levels.forEach((offset, i) => node.add("Level " + i, Math.max(1, width >> i) + " × " + Math.max(1, height >> i) + ", " + ((levels[i + 1] || reader.length()) - offset) + " bytes at offset " + offset));

        if (!format || width === 0 || height === 0) {
            reader.addWarning("This type of texture isn't supported.");
            return results;
        }
        let texture = null;
        reader.setContent({ type: "bitmap", pageCount: faceCount * levelCount, pageLabel: "Level", getPageName: (i) => (faceCount > 1 ? "Face " + (Math.floor(i / levelCount) + 1) + ", " : "") + "Level " + i % levelCount, getPage: (i) => {
            texture = texture || new CrnTexture(reader, format, lists);
            const level = i % levelCount, imageData = new ImageData(Math.max(1, width >> level), Math.max(1, height >> level));
            textureDecode(format.texture, texture.unpack(levels[level], imageData.width, imageData.height, Math.floor(i / levelCount)), imageData);
            return imageData;
        } });
    } catch (e) {
        reader.addWarning("Error while reading CRN: " + e);
    }
    return results;
}

class CrnTexture {

    constructor(reader, format, lists) {
        this.reader = reader;
        this.format = format;
        const tables = new CrnBits(reader, reader.uintBeAt(67) >>> 8, reader.ushortBeAt(65));
        this.groupCodes = tables.readCodes();
        this.endpointCodes = [];
        this.selectorCodes = [];
        this.endpoints = [];
        this.selectors = [];
        [ CRN_COLOR, CRN_ALPHA ].forEach((part) => {
            if (lists[part * 2].count > 0) {
                this.endpointCodes[part] = tables.readCodes();
                this.selectorCodes[part] = tables.readCodes();
                this.endpoints[part] = part === CRN_COLOR ? this.readColors(lists[0]) : this.readAlphas(lists[2]);
                this.selectors[part] = this.readPatterns(lists[part * 2 + 1], part === CRN_COLOR ? 4 : 8, part === CRN_COLOR ? CRN_COLOR_ORDER : CRN_ALPHA_ORDER);
            }
        });
    }

    // Each entry is a list of the bytes that are stored in a block. All values are differences to the previous entry.
    readColors({ offset, size, count }) {
        const bits = new CrnBits(this.reader, offset, size), codes = [ bits.readCodes(), bits.readCodes() ], values = [ 0, 0, 0, 0, 0, 0 ];
        return Array.from({ length: count }, () => {
            for (let i = 0; i < 6; i++) {
                values[i] = values[i] + bits.decode(codes[i % 3 === 1 ? 1 : 0]) & (i % 3 === 1 ? 63 : 31);
            }
            const [ first, second ] = [ 0, 3 ].map((i) => values[i] << 11 | values[i + 1] << 5 | values[i + 2]);
            return [ first & 0xFF, first >> 8, second & 0xFF, second >> 8 ];
        });
    }

    readAlphas({ offset, size, count }) {
        const bits = new CrnBits(this.reader, offset, size), codes = bits.readCodes(), values = [ 0, 0 ];
        return Array.from({ length: count }, () => {
            values[0] = values[0] + bits.decode(codes) & 0xFF;
            values[1] = values[1] + bits.decode(codes) & 0xFF;
            return values.slice();
        });
    }

    // Each symbol has the differences of two pixels.
    readPatterns({ offset, size, count }, levels, order) {
        const bits = new CrnBits(this.reader, offset, size), codes = bits.readCodes(), pixels = new Array(16).fill(0), range = levels * 2 - 1, bitsPerPixel = levels === 4 ? 2 : 3;
        return Array.from({ length: count }, () => {
            const bytes = new Array(2 * bitsPerPixel).fill(0);
            for (let i = 0; i < 16; i += 2) {
                const symbol = bits.decode(codes);
                pixels[i] = pixels[i] + symbol % range - levels + 1 & levels - 1;
                pixels[i + 1] = pixels[i + 1] + Math.floor(symbol / range) - levels + 1 & levels - 1;
            }
            pixels.forEach((pixel, i) => {
                const position = i * bitsPerPixel, value = order[pixel] << (position & 7);
                bytes[position >> 3] |= value & 0xFF;
                if (value > 0xFF) {
                    bytes[(position >> 3) + 1] |= value >> 8;
                }
            });
            return bytes;
        });
    }

    // Returns the blocks of a face at the given level.
    unpack(offset, width, height, face) {
        const { reader, format, groupCodes } = this, { parts } = format, bits = new CrnBits(reader, offset, reader.length() - offset);
        const blocksX = Math.ceil(width / 4), blocksY = Math.ceil(height / 4), groupsX = Math.ceil(blocksX / 2), groupsY = Math.ceil(blocksY / 2), output = new Uint8Array(blocksX * blocksY * parts.length * 8);
        const endpointIndexes = parts.map(() => 0), selectorIndexes = parts.map(() => 0);
        let groups = 1;
        for (let k = 0; k <= face; k++) {
            for (let y = 0; y < groupsY; y++) {
                for (let i = 0; i < groupsX; i++) {
                    // Every other line goes from right to left.
                    const x = y & 1 ? groupsX - 1 - i : i;
                    if (groups === 1) {
                        groups = bits.decode(groupCodes) | 512;
                    }
                    const group = CRN_GROUPS[groups & 7], endpointCount = Math.max(...group) + 1;
                    groups >>= 3;
                    const endpoints = parts.map((part, p) => Array.from({ length: endpointCount }, () => {
                        endpointIndexes[p] = (endpointIndexes[p] + bits.decode(this.endpointCodes[part])) % this.endpoints[part].length;
                        return this.endpoints[part][endpointIndexes[p]];
                    }));
                    for (let block = 0; block < 4; block++) {
                        const blockX = x * 2 + (block & 1), blockY = y * 2 + (block >> 1), isVisible = blockX < blocksX && blockY < blocksY;
                        parts.forEach((part, p) => {
                            selectorIndexes[p] = (selectorIndexes[p] + bits.decode(this.selectorCodes[part])) % this.selectors[part].length;
                            if (isVisible) {
                                const to = ((blockY * blocksX + blockX) * parts.length + p) * 8, endpoint = endpoints[p][group[block]];
                                output.set(endpoint, to);
                                output.set(this.selectors[part][selectorIndexes[p]], to + endpoint.length);
                            }
                        });
                    }
                }
            }
        }
        return output;
    }
}

// Reads bits from the highest to the lowest of each byte.
class CrnBits {

    constructor(reader, offset, size) {
        this.input = reader.bytesAt(offset, size);
        this.position = 0;
    }

    read(count) {
        let value = 0;
        for (; count > 0; count--, this.position++) {
            value = value << 1 | this.input[this.position >> 3] >> 7 - (this.position & 7) & 1;
        }
        return value;
    }

    // Reads the lengths of Huffman codes, which are themselves compressed with Huffman codes.
    readCodes() {
        const count = this.read(14), lengths = [];
        if (count === 0) {
            return this.makeCodes([]);
        }
        const lengthLengths = new Array(21).fill(0), lengthCount = this.read(5);
        for (let i = 0; i < lengthCount && i < 21; i++) {
            lengthLengths[CRN_LENGTH_ORDER[i]] = this.read(3);
        }
        const codes = this.makeCodes(lengthLengths);
        while (lengths.length < count) {
            const code = this.decode(codes);
            if (code <= 16) {
                lengths.push(code);
            } else {
                const run = code === 17 ? this.read(3) + 3 : code === 18 ? this.read(7) + 11 : code === 19 ? this.read(2) + 3 : this.read(6) + 7, value = code <= 18 ? 0 : lengths[lengths.length - 1];
                for (let i = 0; i < run; i++) {
                    lengths.push(value);
                }
            }
        }
        return this.makeCodes(lengths);
    }

    makeCodes(lengths) {
        const counts = new Array(CRN_MAX_CODE_LENGTH + 1).fill(0), symbols = [];
        for (let length = 1; length <= CRN_MAX_CODE_LENGTH; length++) {
            lengths.forEach((value, symbol) => {
                if (value === length) {
                    counts[length]++;
                    symbols.push(symbol);
                }
            });
        }
        return { counts, symbols };
    }

    decode({ counts, symbols }) {
        let code = 0, first = 0, index = 0;
        for (let length = 1; length <= CRN_MAX_CODE_LENGTH; length++) {
            code = code << 1 | this.input[this.position >> 3] >> 7 - (this.position & 7) & 1;
            this.position++;
            first <<= 1;
            if (code - first < counts[length]) {
                return symbols[index + code - first];
            }
            index += counts[length];
            first += counts[length];
        }
        throw new Error("The compressed data is damaged.");
    }
}
