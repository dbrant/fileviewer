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

// Decoders for the types of images that are stored in IFF files.

const IFF_MAX_PIXELS = 1 << 26;

// Up to which size to show what there is of a truncated image
const IFF_MAX_TRUNCATED_PIXELS = 1 << 25;

// Flags of the CAMG chunk
const ILBM_MODE_LACE = 0x4;
const ILBM_MODE_HALF_BRITE = 0x80;
const ILBM_MODE_HAM = 0x800;

const ILBM_HAS_MASK = 1;

const PCHG_12_BIT = 1;
const PCHG_32_BIT = 2;

/*
 Returns the ImageData of an image. The form has a type, and a map of its chunks, each with a start
 and size. The options replace the dimensions and body, to decode a thumbnail in the same format.
 */
function iffDecodeImage(reader, form, options) {
    switch (form.type) {
        case "ILBM":
        case "PBM ":
        case "ACBM":
            return new IlbmDecoder(reader, form, options).decode();
        case "DEEP":
        case "TVPP":
            return deepDecode(reader, form);
        case "RGBN":
        case "RGB8":
            return rgbnDecode(reader, form);
    }
    throw new Error("Unsupported type of image: " + form.type);
}

function iffReadBitmapHeader(reader, { chunks }) {
    const chunk = chunks.get("BMHD");
    if (!chunk) {
        throw new Error("The image has no header.");
    }
    const { start } = chunk;
    return {
        width: reader.ushortBeAt(start), height: reader.ushortBeAt(start + 2), planes: reader.byteAt(start + 8), masking: reader.byteAt(start + 9),
        compression: reader.byteAt(start + 10)
    };
}

// The data size is that of the compressed image, of which each byte can't be more than a certain
// number of pixels.
function iffCreateImage(width, height, dataSize, maxRatio) {
    const count = width * height;
    if (count === 0) {
        throw new Error("The image is empty.");
    }
    if (count > IFF_MAX_PIXELS) {
        throw new Error("The image is too large: " + width + " × " + height);
    }
    if (count > IFF_MAX_TRUNCATED_PIXELS && dataSize * maxRatio < count) {
        throw new Error("The image data is truncated.");
    }
    return new ImageData(width, height);
}

function iffWarnTruncated(reader) {
    reader.addWarning("The image data is truncated.");
}

// Repeats the bits of a value to fill 8 bits.
function iffScaleBits(value, bits) {
    let result = value << (8 - bits);
    for (let shift = bits; shift < 8; shift *= 2) {
        result |= result >> shift;
    }
    return result;
}

// Decodes images in which the bits of each pixel are in separate planes, and also the PBM type,
// which has whole bytes instead.
class IlbmDecoder {

    constructor(reader, form, options) {
        this.reader = reader;
        this.chunks = form.chunks;
        this.isChunky = form.type === "PBM ";
        this.isContiguous = form.type === "ACBM";
        Object.assign(this, iffReadBitmapHeader(reader, form), { body: form.chunks.get("BODY") || form.chunks.get("ABIT") }, options);
    }

    getChunk(id) {
        const chunk = this.chunks.get(id);
        return chunk ? this.reader.bytesAt(chunk.start, chunk.size) : null;
    }

    decode() {
        const { reader, width, height, planes } = this;
        if (!this.body) {
            throw new Error("The file has no image data.");
        }
        if (this.isChunky ? planes !== 8 : !((planes >= 1 && planes <= 12) || planes === 24 || planes === 32)) {
            throw new Error("Unsupported number of bits per pixel: " + planes);
        }
        this.image = iffCreateImage(width, height, this.body.size, 128 * 8);
        this.readPlanes();
        this.readPalette();
        this.selectMode();

        const cmap = this.getChunk("CMAP");
        if (cmap && !this.isChunky && !this.isHam && !this.isHalfBrite && !(this.pictureType > 0) && planes <= 8 && this.rowPalettes.length === 0) {
            const image = (planes === 4 && hameDecode(this.pixels, width, height, cmap, (this.mode & ILBM_MODE_LACE) !== 0))
                || dctvDecode(this.pixels, width, height, cmap);
            if (image) {
                return image;
            }
        }
        if (planes >= 24) {
            this.drawTrueColor();
        } else if (this.isHam) {
            this.drawHam();
        } else {
            this.drawIndexed();
        }
        this.applyMask();
        return this.image;
    }

    // Reads the body into an array that has the bits of all planes for each pixel.
    readPlanes() {
        const { reader, width, height, planes, body } = this;
        const hasMask = this.masking === ILBM_HAS_MASK && !this.isChunky;
        const planeSize = Math.ceil(width / 16) * 2;
        const planeCount = planes + (hasMask ? 1 : 0);
        const rowSize = this.isChunky ? width + width % 2 : planeSize * planeCount;
        const size = rowSize * height;
        let data = reader.bytesAt(body.start, body.size), count = data.length;
        if (!this.isContiguous && this.compression === 1) {
            const input = data;
            data = new Uint8Array(size);
            count = ilbmUnpackRows(input, data, rowSize);
        } else if (!this.isContiguous && this.compression !== 0) {
            throw new Error("Unsupported type of compression: " + this.compression);
        }
        if (count < (this.isContiguous ? planeSize * planes * height : size)) {
            iffWarnTruncated(reader);
        }

        const pixels = this.pixels = new Uint32Array(width * height);
        if (this.isChunky) {
            for (let y = 0; y < height; y++) {
                pixels.set(data.subarray(y * rowSize, y * rowSize + width), y * width);
            }
            return;
        }
        this.mask = hasMask ? new Uint32Array(width * height) : null;
        for (let plane = 0; plane < planeCount; plane++) {
            const output = plane < planes ? pixels : this.mask, value = plane < planes ? 1 << plane : 1;
            for (let y = 0; y < height; y++) {
                const start = this.isContiguous ? (plane * height + y) * planeSize : y * rowSize + plane * planeSize;
                const row = y * width;
                for (let x = 0; x < width; x += 8) {
                    const bits = data[start + (x >> 3)];
                    for (let i = 0; i < 8 && bits & (0xFF >> i); i++) {
                        if (bits & (0x80 >> i) && x + i < width) {
                            output[row + x + i] |= value;
                        }
                    }
                }
            }
        }
    }

    readPalette() {
        const { reader, planes, chunks } = this;
        const cmap = this.getChunk("CMAP");
        const colorCount = planes <= 12 ? 1 << planes : 0;
        this.palette = new Uint8Array(colorCount * 3);
        this.colorBits = 0;
        if (cmap) {
            const scaled = ilbmScalePalette(cmap);
            this.palette.set(scaled.subarray(0, this.palette.length));
            this.colorBits = Math.ceil(Math.log2(Math.max(1, Math.min(colorCount, Math.floor(cmap.length / 3)))));
        } else {
            // Without a palette, use shades of gray.
            this.palette.forEach((_, i) => this.palette[i] = Math.floor(i / 3) * 255 / (colorCount - 1));
        }
        const xbmi = chunks.get("XBMI");
        this.pictureType = xbmi ? reader.ushortBeAt(xbmi.start) : 0;
        if (this.pictureType === 1) {
            this.palette.forEach((_, i) => this.palette[i] = Math.floor(i / 3) * 255 / (colorCount - 1));
        }
        try {
            this.rowPalettes = this.readRowPalettes();
        } catch (e) {
            this.rowPalettes = [];
            reader.addWarning("Error while reading the palettes of the rows: " + e);
        }
    }

    // Some images have a different palette for each row. There are several chunks for this purpose.
    readRowPalettes() {
        const { height } = this;
        const pchg = this.getChunk("PCHG");
        if (pchg) {
            return pchgReadPalettes(pchg, this.palette, height);
        }
        const colorCount = this.getChunk("CMAP") ? Math.min(this.palette.length / 3, 1 << this.colorBits) : this.palette.length / 3;
        // The size of the header and of each row, and how many colors there are
        const layouts = { "CTBL": [ 0, 32, 16 ], "SHAM": [ 2, 32, 16 ], "BEAM": [ 0, colorCount * 2, colorCount ], "RAST": [ 0, colorCount * 2 + 2, colorCount ] };
        for (const [ id, [ headerSize, rowSize, count ] ] of Object.entries(layouts)) {
            const data = this.getChunk(id);
            if (!data) {
                continue;
            }
            const rowCount = Math.min(height, Math.floor((data.length - headerSize) / rowSize));
            const palettes = Array.from({ length: rowCount }, (_, row) => {
                const palette = this.palette.slice();
                // Each row starts with its number in this case, but that's always zero in actual files.
                let position = headerSize + row * rowSize + (id === "RAST" ? 2 : 0);
                for (let i = 0; i < Math.min(count * 3, palette.length); i += 3, position += 2) {
                    let color = (data[position] << 8) | data[position + 1];
                    if (id === "RAST") {
                        // The Atari STE has the lowest bit of each component above the others.
                        color = ((color & 0x777) << 1) | ((color & 0x888) >> 3);
                    }
                    palette[i] = ((color >> 8) & 0xF) * 17;
                    palette[i + 1] = ((color >> 4) & 0xF) * 17;
                    palette[i + 2] = (color & 0xF) * 17;
                }
                return palette;
            });
            // Interlaced images can have one palette for every two rows.
            return rowCount === height >> 1 ? Array.from({ length: rowCount * 2 }, (_, y) => palettes[y >> 1]) : palettes;
        }
        return [];
    }

    // Determines how the values of the pixels turn into colors.
    selectMode() {
        const { reader, planes, colorBits, chunks } = this;
        const camg = chunks.get("CAMG");
        this.mode = camg ? reader.uintBeAt(camg.start) : 0;
        if (this.isChunky || planes > 8 || this.pictureType === 1) {
            return;
        }
        this.isHam = (this.mode & ILBM_MODE_HAM) !== 0;
        this.isHalfBrite = !this.isHam && (this.mode & ILBM_MODE_HALF_BRITE) !== 0;
        if (!camg && colorBits > 0 && colorBits < planes) {
            // If there are fewer colors than possible values, it's probably one of these modes.
            this.isHam = planes === 6 && colorBits === 4;
            this.isHalfBrite = !this.isHam;
        }
    }

    drawTrueColor() {
        const { pixels, planes, image: { data } } = this;
        for (let i = 0, p = 0; i < pixels.length; i++, p += 4) {
            const value = pixels[i];
            data[p] = value & 0xFF;
            data[p + 1] = (value >> 8) & 0xFF;
            data[p + 2] = (value >> 16) & 0xFF;
            data[p + 3] = planes === 32 ? value >>> 24 : 255;
        }
    }

    // In this mode, a pixel either selects a color, or changes one component of the previous pixel.
    drawHam() {
        const { pixels, width, height, palette, rowPalettes, planes, image: { data } } = this;
        const bits = planes > 6 ? planes - 2 : 4, mask = (1 << bits) - 1;
        for (let y = 0, i = 0, p = 0; y < height; y++) {
            const colors = rowPalettes[y] || palette;
            // The first pixel can change the color of the border, which is the first one of the palette.
            let [ red, green, blue ] = colors;
            for (let x = 0; x < width; x++, i++, p += 4) {
                const index = pixels[i] & mask;
                switch ((pixels[i] >> bits) & 3) {
                    case 0:
                        red = colors[index * 3];
                        green = colors[index * 3 + 1];
                        blue = colors[index * 3 + 2];
                        break;
                    case 1: blue = iffScaleBits(index, bits); break;
                    case 2: red = iffScaleBits(index, bits); break;
                    case 3: green = iffScaleBits(index, bits); break;
                }
                data[p] = red;
                data[p + 1] = green;
                data[p + 2] = blue;
                data[p + 3] = 255;
            }
        }
    }

    drawIndexed() {
        const { pixels, width, height, palette, rowPalettes, planes, image: { data } } = this;
        // In half-brite mode, the highest bit halves the brightness.
        const halfBit = this.isHalfBrite ? 1 << (planes - 1) : 0;
        for (let y = 0, i = 0, p = 0; y < height; y++) {
            const colors = rowPalettes[y] || palette;
            for (let x = 0; x < width; x++, i++, p += 4) {
                const index = (pixels[i] & ~halfBit) * 3, shift = pixels[i] & halfBit ? 1 : 0;
                data[p] = colors[index] >> shift;
                data[p + 1] = colors[index + 1] >> shift;
                data[p + 2] = colors[index + 2] >> shift;
                data[p + 3] = 255;
            }
        }
    }

    applyMask() {
        const { mask, image: { data } } = this;
        // Ignore an empty mask, which would hide all of the image.
        if (mask && mask.includes(1)) {
            mask.forEach((value, i) => {
                if (!value) {
                    data[i * 4 + 3] = 0;
                }
            });
        }
    }
}

// Decompresses PackBits data. A run can't continue on the next row, so if damaged data has a run
// that is too long, the rest of it is dropped, to be able to recover. Returns the number of bytes.
function ilbmUnpackRows(input, output, rowSize) {
    let position = 0, end = 0;
    while (end < output.length && position < input.length) {
        const rowEnd = end + rowSize;
        while (end < rowEnd && position < input.length) {
            const code = input[position++];
            if (code < 128) {
                const run = input.subarray(position, position + Math.min(code + 1, rowEnd - end));
                output.set(run, end);
                position += run.length;
                end += run.length;
            } else if (code > 128 && position < input.length) {
                const runEnd = Math.min(end + 257 - code, rowEnd);
                output.fill(input[position++], end, runEnd);
                end = runEnd;
            }
        }
    }
    return end;
}

// Many programs store components of 4 bits in the upper half of each byte, without repeating them
// in the lower half. If so, white would be too dark.
function ilbmScalePalette(cmap) {
    return cmap.every((value) => (value & 0xF) === 0) ? cmap.map((value) => value | (value >> 4)) : cmap;
}

// Returns a palette for each row, from a chunk that has only the changes from one row to the next.
function pchgReadPalettes(chunk, basePalette, height) {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length);
    const compression = view.getUint16(0), flags = view.getUint16(2), startLine = view.getInt16(4), lineCount = view.getUint16(6), maxRegister = view.getUint16(12);
    const isSmall = (flags & PCHG_12_BIT) !== 0;
    if (!(flags & (PCHG_12_BIT | PCHG_32_BIT)) || compression > 1) {
        throw new Error("Unsupported type of PCHG chunk.");
    }
    const data = compression === 1 ? pchgDecompress(chunk, view) : chunk.subarray(20);
    const registerCount = Math.max(basePalette.length / 3, isSmall ? 32 : maxRegister + 1);
    let palette = new Uint8Array(registerCount * 3);
    palette.set(basePalette);

    // First comes a bit for each row, which tells whether it has changes.
    let position = Math.ceil(lineCount / 32) * 4;
    const word = () => {
        position += 2;
        return (data[position - 2] << 8) | data[position - 1];
    };
    return Array.from({ length: height }, (_, y) => {
        const line = y - startLine;
        if (line < 0 || line >= lineCount || position >= data.length || !(data[line >> 3] & (0x80 >> (line & 7)))) {
            return palette;
        }
        palette = palette.slice();
        if (isSmall) {
            // The first count is for registers 0 to 15, and the second for the next 16.
            const firstCount = data[position++], count = firstCount + data[position++];
            for (let i = 0; i < count && position + 2 <= data.length; i++) {
                const change = word(), register = (change >> 12) + (i < firstCount ? 0 : 16);
                palette[register * 3] = ((change >> 8) & 0xF) * 17;
                palette[register * 3 + 1] = ((change >> 4) & 0xF) * 17;
                palette[register * 3 + 2] = (change & 0xF) * 17;
            }
        } else {
            for (let count = word(); count > 0 && position + 6 <= data.length; count--) {
                // The order is alpha, red, blue, green.
                const register = word();
                if (register < registerCount) {
                    palette[register * 3] = data[position + 1];
                    palette[register * 3 + 1] = data[position + 3];
                    palette[register * 3 + 2] = data[position + 2];
                }
                position += 4;
            }
        }
        return palette;
    });
}

/*
 The Huffman tree is an array of words, starting from the last one. For a bit of 1, a negative word
 is the distance to another node in bytes, and any other is a value. For a bit of 0, go to the
 previous word, which is a value if it has bit 8 set.
 */
function pchgDecompress(chunk, view) {
    const treeSize = view.getUint32(20), size = view.getUint32(24);
    if (treeSize < 2 || 28 + treeSize > chunk.length || size > 0x1000000) {
        throw new Error("Invalid PCHG chunk.");
    }
    const tree = Array.from({ length: treeSize >> 1 }, (_, i) => view.getInt16(28 + i * 2));
    const output = new Uint8Array(size), root = tree.length - 1;
    let end = 0, node = root;
    for (let bit = (28 + treeSize) * 8; end < size && bit < chunk.length * 8 && node >= 0; bit++) {
        let isValue = false;
        if (chunk[bit >> 3] & (0x80 >> (bit & 7))) {
            isValue = tree[node] >= 0;
            node += isValue ? 0 : tree[node] >> 1;
        } else {
            node--;
            isValue = node >= 0 && tree[node] > 0 && (tree[node] & 0x100) !== 0;
        }
        if (isValue) {
            output[end++] = tree[node];
            node = root;
        }
    }
    return output;
}

/*
 HAM-E was a video adapter that combined two pixels of a 16-color image into one 8-bit pixel. The
 upper bits of the red, green, and blue components, and the lowest bit of the blue one, make up
 half of each. The palette is in special rows of the image itself, of which each has 64 colors.

 Returns null if the image isn't of this type. The result is half as wide.
 */
function hameDecode(pixels, sourceWidth, height, cmap, isInterlaced) {
    const MAGIC = [ 0xA2, 0xF5, 0x84, 0xDC, 0x6D, 0xB0, 0x7F ];
    const MODE_REGISTER = 0x14, MODE_HAM = 0x18;
    const PALETTE_START = 8, PALETTE_SIZE = 64 * 3;

    const width = sourceWidth >> 1;
    if (width < PALETTE_START + PALETTE_SIZE) {
        return null;
    }
    const nibbles = Array.from({ length: 16 }, (_, i) => {
        const [ red, green, blue ] = cmap.subarray(i * 3, i * 3 + 3);
        return ((red >> 7) << 3) | ((green >> 7) << 2) | ((blue >> 7) << 1) | ((blue >> 4) & 1);
    });
    const values = new Uint8Array(width);
    const readRow = (y) => {
        for (let x = 0, i = y * sourceWidth; x < width; x++, i += 2) {
            values[x] = (nibbles[pixels[i]] << 4) | nibbles[pixels[i + 1]];
        }
        const mode = values[MAGIC.length];
        return MAGIC.every((value, i) => values[i] === value) && (mode === MODE_REGISTER || mode === MODE_HAM) ? mode : 0;
    };
    if (!readRow(0)) {
        return null;
    }

    const image = new ImageData(width, height), { data } = image;
    // If the image is interlaced, both of its fields have their own palette.
    const fields = [ { palette: new Uint8Array(768), end: 0 }, { palette: new Uint8Array(768), end: 0 } ];
    let isHam = false;
    for (let y = 0; y < height; y++) {
        const field = fields[isInterlaced ? y & 1 : 0], { palette } = field;
        const mode = readRow(y);
        if (mode) {
            palette.set(values.subarray(PALETTE_START, PALETTE_START + PALETTE_SIZE), field.end);
            field.end = (field.end + PALETTE_SIZE) % 768;
            isHam = mode === MODE_HAM;
        }
        let red = 0, green = 0, blue = 0, bank = 0;
        for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
            const value = values[x];
            // The rows with a palette are left blank.
            if (!mode) {
                const component = (value & 0x3F) << 2;
                if (!isHam || value < 60) {
                    const color = ((isHam ? bank : 0) + value) * 3;
                    red = palette[color];
                    green = palette[color + 1];
                    blue = palette[color + 2];
                } else if (value < 64) {
                    bank = (value - 60) * 64;
                } else if (value < 128) {
                    blue = component;
                } else if (value < 192) {
                    red = component;
                } else {
                    green = component;
                }
            }
            data[p] = red;
            data[p + 1] = green;
            data[p + 2] = blue;
            data[p + 3] = 255;
        }
    }
    return image;
}

/*
 DCTV was a video adapter that combined some bits of each pair of pixels into an 8-bit sample of a
 composite video signal, from which the colors were then decoded as in a television. The first row,
 or the first two if interlaced, contains a pseudorandom sequence by which it's recognized.

 Returns null if the image isn't of this type. The result doesn't have those rows.
 */
function dctvDecode(pixels, width, height, cmap) {
    const SIGNATURE_LENGTH = 256;
    const CHROMA_GAIN = 1.595;

    if (height < 3 || width < SIGNATURE_LENGTH) {
        return null;
    }
    // The bits are arranged such that those of two pixels can be interleaved.
    const table = new Uint8Array(256);
    for (let i = 0; i < Math.min(256, Math.floor(cmap.length / 3)); i++) {
        const [ red, green, blue ] = cmap.subarray(i * 3, i * 3 + 3);
        table[i] = (((blue >> 4) & 1) << 6) | ((red >> 7) << 4) | ((blue >> 7) << 2) | (green >> 7);
    }
    const hasSignature = (y) => {
        const bit = (x) => (table[pixels[y * width + x]] >> 6) & 1;
        let register = 0x7D, isMatch = bit(0) === 0;
        for (let x = 1; x < SIGNATURE_LENGTH && isMatch; x++) {
            isMatch = bit(x) !== (register & 1);
            register = (register & 1 ? register ^ 0x186 : register) >> 1;
        }
        return isMatch;
    };
    if (!hasSignature(0)) {
        return null;
    }

    const fieldShift = hasSignature(1) ? 1 : 0;
    const firstRow = fieldShift + 1;
    const image = new ImageData(width, height - firstRow), { data } = image;
    // The chroma of the previous row in the same field
    const chromaBuffer = new Int32Array(width + 2);
    for (let y = 0, p = 0; y < image.height; y++) {
        const row = (y + firstRow) * width;
        // Which pixels make up a pair alternates from one row to the next. So does which of the
        // two chroma components it has, and the other one is taken from the previous row.
        const phase = (y >> fieldShift) & 1, field = y & fieldShift;
        let previous = 0, beforePrevious = 0, red = 0, green = 0, blue = 0;
        for (let x = 0; x < width; x++, p += 4) {
            if ((x & 1) === phase) {
                const sample = x + 1 < width ? (table[pixels[row + x]] << 1) | table[pixels[row + x + 1]] : 0;
                const luma = Math.max(0, Math.min(255, Math.trunc((((previous + sample) >> 1) - 64) * 8 / 5)));
                const difference = Math.trunc((sample + beforePrevious - 2 * previous) / 4);
                const chroma = (x + 1) & 2 ? difference : -difference;
                const column = (x & ~1) | field;
                const previousChroma = y > fieldShift ? chromaBuffer[column] : 0;
                chromaBuffer[column] = chroma;
                const u = phase === 0 ? previousChroma : chroma, v = phase === 0 ? chroma : previousChroma;
                beforePrevious = previous;
                previous = sample;
                red = luma + CHROMA_GAIN * 1.140 * v;
                green = luma - CHROMA_GAIN * (0.395 * u + 0.581 * v);
                blue = luma + CHROMA_GAIN * 2.032 * u;
            }
            data[p] = red;
            data[p + 1] = green;
            data[p + 2] = blue;
            data[p + 3] = 255;
        }
    }
    return image;
}

// Reads the chunks that describe an image of the DEEP type.
function deepReadHeader(reader, { chunks }) {
    const global = chunks.get("DGBL"), location = chunks.get("DLOC"), elements = chunks.get("DPEL");
    if (!global || !elements) {
        throw new Error("The image has no header.");
    }
    const count = Math.min(reader.uintBeAt(elements.start), Math.floor((elements.size - 4) / 4));
    return {
        width: reader.ushortBeAt(location ? location.start : global.start),
        height: reader.ushortBeAt((location ? location.start : global.start) + 2),
        compression: reader.ushortBeAt(global.start + 4),
        elements: Array.from({ length: Math.min(16, count) }, (_, i) => ({ type: reader.ushortBeAt(elements.start + 4 + i * 4), bits: reader.ushortBeAt(elements.start + 6 + i * 4) }))
    };
}

function deepDecode(reader, form) {
    const { width, height, compression, elements } = deepReadHeader(reader, form);
    const body = form.chunks.get("DBOD");
    const image = iffCreateImage(width, height, body.size, 256), { data } = image;
    if (elements.some(({ bits }) => bits !== 8)) {
        throw new Error("Unsupported number of bits per component: " + elements.map(({ bits }) => bits).join(", "));
    }
    // The position of red, green, and blue in each pixel
    const offsets = [ 1, 2, 3 ].map((type) => elements.findIndex((element) => element.type === type));
    if (offsets.includes(-1)) {
        throw new Error("Unsupported type of color components.");
    }
    const count = elements.length, input = reader.bytesAt(body.start, body.size);
    for (let p = 3; p < data.length; p += 4) {
        data[p] = 255;
    }

    if (compression === 5) {
        deepDecodeDelta(reader, form, input, image, offsets, count);
        return image;
    }
    let source = input;
    if (compression === 1) {
        source = new Uint8Array(width * height * count);
        if (deepUnpackRuns(input, source, count) < source.length) {
            iffWarnTruncated(reader);
        }
    } else if (compression !== 0) {
        throw new Error("Unsupported type of compression: " + describeEnum(compression, DEEP_COMPRESSION_NAMES));
    } else if (input.length < width * height * count) {
        iffWarnTruncated(reader);
    }
    for (let i = 0, p = 0; p < data.length; i += count, p += 4) {
        data[p] = source[i + offsets[0]];
        data[p + 1] = source[i + offsets[1]];
        data[p + 2] = source[i + offsets[2]];
    }
    return image;
}

// Does the same as PackBits, but with whole pixels instead of bytes.
function deepUnpackRuns(input, output, pixelSize) {
    let position = 0, end = 0;
    while (position < input.length && end < output.length) {
        const code = input[position++];
        const size = Math.min((code < 128 ? code + 1 : 257 - code) * pixelSize, output.length - end);
        if (code < 128) {
            const run = input.subarray(position, position + size);
            output.set(run, end);
            position += size;
            end += run.length;
        } else {
            for (let i = 0; i < size; i++) {
                output[end++] = input[position + i % pixelSize];
            }
            position += pixelSize;
        }
    }
    return end;
}

// Each row has the components one after another. Every 4 bits are the index of a difference from
// the previous pixel. If that is zero, the number of additional pixels without a change follows.
function deepDecodeDelta(reader, { chunks }, input, { width, height, data }, offsets, count) {
    const table = chunks.get("TVDC");
    if (!table || table.size < 32) {
        throw new Error("The table for decompression is missing.");
    }
    const deltas = Array.from({ length: 16 }, (_, i) => reader.shortBeAt(table.start + i * 2));
    let position = 0;
    const readNibble = () => {
        const value = input[position >> 1];
        return position++ & 1 ? value & 0xF : value >> 4;
    };
    for (let y = 0; y < height; y++) {
        for (let element = 0; element < count; element++) {
            const component = offsets.indexOf(element);
            let value = 0;
            for (let x = 0; x < width;) {
                if (position >> 1 >= input.length) {
                    iffWarnTruncated(reader);
                    return;
                }
                const delta = deltas[readNibble()];
                value = (value + delta) & 0xFF;
                for (let run = delta === 0 ? readNibble() + 1 : 1; run > 0 && x < width; run--, x++) {
                    if (component >= 0) {
                        data[(y * width + x) * 4 + component] = value;
                    }
                }
            }
            position += position & 1;
        }
    }
}

// Decodes images with 12 or 24 bits per pixel, in which each color can be followed by how often it's
// repeated.
function rgbnDecode(reader, form) {
    const { width, height, compression } = iffReadBitmapHeader(reader, form);
    const body = form.chunks.get("BODY");
    const isRgb8 = form.type === "RGB8";
    const image = iffCreateImage(width, height, body.size, 0x10000);
    if (compression !== 3 && compression !== 4) {
        throw new Error("Unsupported type of compression: " + compression);
    }
    const hasCounts = compression === 4;
    const pixels = new Uint32Array(image.data.buffer).fill(0xFF000000);
    const input = reader.bytesAt(body.start, body.size), minSize = isRgb8 ? 4 : 2;
    let position = 0, end = 0;
    while (end < pixels.length && position + minSize <= input.length) {
        let red, green, blue, count;
        if (isRgb8) {
            [ red, green, blue ] = input.subarray(position, position + 3);
            // The bit above the count is for transparency, which only matters for video overlays.
            count = input[position + 3] & 0x7F;
        } else {
            red = (input[position] >> 4) * 17;
            green = (input[position] & 0xF) * 17;
            blue = (input[position + 1] >> 4) * 17;
            count = input[position + 1] & 7;
        }
        position += minSize;
        // Larger numbers are in the next byte, or the two bytes after that.
        if (!hasCounts) {
            count = 1;
        } else if (count === 0) {
            count = input[position++];
            if (count === 0) {
                count = (input[position] << 8) | input[position + 1];
                position += 2;
            }
        }
        const color = ((255 << 24) | (blue << 16) | (green << 8) | red) >>> 0;
        count = Math.max(1, count || 0);
        pixels.fill(color, end, end + count);
        end += count;
    }
    if (end < pixels.length) {
        iffWarnTruncated(reader);
    }
    return image;
}
