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
 Decoders for the three kinds of images in ART (Johnson-Grace) files, as used by AOL. There is no
 public specification for them.

 ArtCodec.ArtPhoto          Wavelet image, in color or grayscale. Create it from the header chunk,
                            call add() for each data chunk, and then decode().
 ArtCodec.decodeGraphic     Palette image, compressed without loss.
 ArtCodec.decodeDct         The JPEG-like image of version 3 files.
 ArtCodec.readGraphicHeader, readDctHeader, readPalette, readColorKey
                            Parse the contents of a single chunk.

 All images are returned as ImageData. Problems that don't prevent the rest of the image from being
 decoded are reported by calling warn(message).
 */
const ArtCodec = (function() {

    const MAX_GRAPHIC_PIXELS = 1 << 26;
    const MAX_PHOTO_PIXELS = 1 << 25;

    const DAMAGED = "The image data is damaged or truncated.";

    // Reads the most significant bits first. There are zeros after the end of the data.
    class BitReader {

        constructor(data, position) {
            this.data = data;
            this.position = position * 8;
            this.end = data.length * 8;
        }

        peek16() {
            const { data, position } = this, p = position >> 3;
            return (((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]) >> (8 - (position & 7))) & 0xFFFF;
        }

        // The count is at most 16.
        read(count) {
            const value = this.peek16() >> (16 - count);
            this.position += count;
            return value;
        }

        isPastEnd() {
            return this.position > this.end;
        }
    }

    const MAX_CODE_LENGTH = 16;
    const LOOKUP_BITS = 9;

    // Canonical Huffman code
    class Huffman {

        // Takes the number of codes of each length, and the symbols in order of their codes.
        constructor(counts, symbols) {
            this.counts = counts;
            this.symbols = symbols;
            this.firstCodes = [];
            this.firstIndexes = [];
            // For short codes, this has (symbol << 5) | length.
            this.lookup = new Int32Array(1 << LOOKUP_BITS);
            for (let length = 1, code = 0, index = 0; length <= MAX_CODE_LENGTH; length++) {
                const count = counts[length];
                this.firstCodes[length] = code;
                this.firstIndexes[length] = index;
                if (length <= LOOKUP_BITS) {
                    const shift = LOOKUP_BITS - length;
                    for (let i = 0; i < count && code + i < 1 << length; i++) {
                        for (let j = (code + i) << shift; j < (code + i + 1) << shift; j++) {
                            this.lookup[j] = this.lookup[j] || (symbols[index + i] << 5) | length;
                        }
                    }
                }
                code = (code + count) << 1;
                index += count;
            }
        }

        static fromLengths(lengths) {
            const counts = new Array(MAX_CODE_LENGTH + 1).fill(0), symbols = [];
            for (let length = 1; length <= MAX_CODE_LENGTH; length++) {
                for (let i = 0; i < lengths.length; i++) {
                    if (lengths[i] === length) {
                        symbols.push(i);
                        counts[length]++;
                    }
                }
            }
            return new Huffman(counts, symbols);
        }

        // Returns -1 if there is no valid code.
        tryDecode(reader) {
            const bits = reader.peek16();
            const entry = this.lookup[bits >> (16 - LOOKUP_BITS)];
            if (entry !== 0) {
                reader.position += entry & 0x1F;
                return reader.position > reader.end ? -1 : entry >> 5;
            }
            for (let length = LOOKUP_BITS + 1; length <= MAX_CODE_LENGTH; length++) {
                const i = (bits >> (16 - length)) - this.firstCodes[length];
                if (i >= 0 && i < this.counts[length]) {
                    reader.position += length;
                    return reader.position > reader.end ? -1 : this.symbols[this.firstIndexes[length] + i];
                }
            }
            return -1;
        }

        decode(reader) {
            const symbol = this.tryDecode(reader);
            if (symbol < 0) {
                throw new Error(DAMAGED);
            }
            return symbol;
        }
    }

    // One byte, or two if the high bit is set
    function readVarint(data, state) {
        const value = data[state.position++] || 0;
        return value & 0x80 ? (value & 0x7F) | (data[state.position++] << 7) : value;
    }

    function ushortAt(data, position) {
        return data[position] | (data[position + 1] << 8);
    }

    function toShort(value) {
        return value << 16 >> 16;
    }

    function clamp(value, max) {
        return value < 0 ? 0 : value > max ? max : value;
    }

    // ------------------------------------------------------------------------------------------
    // Lossless compression, for everything but version 3. It resembles Deflate: 256 literals are
    // followed by symbols for matches, which combine 11 slots for the length with up to 16 slots
    // for the position. Which of these exist depends on the size of the window.

    const LENGTH_BASE = [ 0, 1, 2, 3, 4, 5, 6, 7, 9, 13 ];
    const LENGTH_BITS = [ 0, 0, 0, 0, 0, 0, 0, 1, 2, 3 ];
    const LONG_LENGTH_BASE = [ 21, 85, 597, 4693 ];
    const LONG_LENGTH_BITS = [ 6, 9, 12, 15 ];
    const LENGTH_SLOTS = 11;

    const POSITION_BASE = [ 0, 1, 2, 3, 4, 5, 9, 17, 33, 65, 129, 257, 513, 1025, 2049, 4097 ];
    const POSITION_SLOTS = 16;

    // The code lengths of the Huffman code are encoded with another one, whose own code lengths have
    // this prefix code, by the next four bits.
    const PRETREE_VALUES = [ 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8 ];
    const PRETREE_BITS = [ 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 4, 4, 4, 4, 4, 4 ];

    // The value for uncompressed data is -1. Without a window there are only literals.
    const WINDOW_SIZES = [ -1, 0, 17, 65, 257, 1025, 4097, 8192 ];

    // Returns the number of position slots for each of the length slots.
    function getSlotCounts(minLength, maxLength, limit, shortLimit, window) {
        const counts = [];
        for (let i = 0, count = 0; i < LENGTH_SLOTS; i++) {
            const length = (i < 8 ? i : (4 << (i - 8)) + 5) + minLength;
            if (i < 2) {
                const max = length === 2 ? shortLimit : limit;
                count = 0;
                while (window !== 0 && count < POSITION_SLOTS && (count < 6 ? count + 1 : (8 << (count - 6)) + 2) <= max) {
                    count++;
                }
            }
            if (length > maxLength) {
                count = 0;
            }
            counts.push(count);
        }
        return counts;
    }

    // Each code length is an index into the lengths that are still available, given the codes so far.
    function readPretree(reader) {
        const available = [ 2, 4, 8, 16, 32, 64, 128, 256 ];
        const lengths = [];
        for (let symbol = 0; symbol < 9; symbol++) {
            let skip = 0;
            if (available[7] !== 0 && symbol < 8) {
                const bits = reader.peek16() >> 12;
                reader.position += PRETREE_BITS[bits];
                skip = PRETREE_VALUES[bits];
            }
            const index = available.findIndex((count) => count !== 0 && skip-- === 0);
            lengths.push(index + 1);
            if (index >= 0) {
                available[index]--;
                for (let i = index; i > 0 && available[i] & 1; i--) {
                    available[i - 1]--;
                }
                for (let i = index + 1; i < 8; i++) {
                    available[i] -= 2 << (i - index - 1);
                }
            }
        }
        return Huffman.fromLengths(lengths);
    }

    function readCodeLengths(reader, count) {
        const pretree = readPretree(reader);
        const lengths = [];
        let previous = 8, repeats = 0;
        const addRun = (length, value) => {
            for (let i = 0; i < length; i++) {
                lengths.push(value);
            }
        };
        while (lengths.length < count) {
            const symbol = pretree.decode(reader);
            if (symbol === 0) {
                lengths.push(previous);
                repeats++;
                continue;
            }
            if (symbol <= 5) {
                const difference = symbol === 5 ? reader.read(2) + 5 : symbol;
                previous = ((previous - 1 + (reader.read(1) ? -difference : difference)) & 0xF) + 1;
                lengths.push(previous);
            } else if (symbol === 6) {
                if (repeats > 8) {
                    throw new Error(DAMAGED);
                }
                addRun(repeats > 0 ? reader.read(repeats) + (1 << repeats) + 2 : 3, previous);
            } else if (symbol === 7) {
                lengths.push(0);
            } else {
                let bits = 0;
                while (bits < 8 && reader.read(1)) {
                    bits++;
                }
                addRun(bits > 0 ? reader.read(bits) + 1 + (1 << bits) : 2, 0);
            }
            repeats = 0;
        }
        return lengths.slice(0, count);
    }

    // Reads the code for a number of literals and the matches.
    function readHuffman(reader, literalCount, slotCounts) {
        const stored = readCodeLengths(reader, slotCounts.reduce((sum, count) => sum + count, literalCount));
        const lengths = new Array(256 + LENGTH_SLOTS * POSITION_SLOTS).fill(0);
        for (let i = 0; i < literalCount; i++) {
            lengths[i] = stored[i];
        }
        let index = literalCount;
        slotCounts.forEach((count, slot) => {
            for (let i = 0; i < count; i++) {
                lengths[256 + slot * POSITION_SLOTS + i] = stored[index++];
            }
        });
        return Huffman.fromLengths(lengths);
    }

    // Returns the end of the data that was decoded, which is before the given end if it's damaged.
    // Without a table, position codes are the distance minus one.
    function decompress(reader, huffman, output, start, end, minLength, offsetTable) {
        let p = start;
        while (p < end) {
            const symbol = huffman.tryDecode(reader);
            if (symbol < 256) {
                if (symbol < 0) {
                    break;
                }
                output[p++] = symbol;
                continue;
            }
            const slot = (symbol - 256) >> 4, positionSlot = symbol & 0xF;
            let length = minLength;
            if (slot < 10) {
                length += LENGTH_BASE[slot] + reader.read(LENGTH_BITS[slot]);
            } else {
                const i = reader.read(2);
                length += LONG_LENGTH_BASE[i] + reader.read(LONG_LENGTH_BITS[i]);
            }
            const code = POSITION_BASE[positionSlot] + (positionSlot > 4 ? reader.read(positionSlot - 3) : 0);
            const offset = offsetTable ? getOffset(offsetTable, code) : -(code + 1);
            if (p + offset < 0 || p + length > end || reader.isPastEnd()) {
                break;
            }
            for (let i = 0; i < length; i++, p++) {
                output[p] = output[p + offset];
            }
        }
        return p;
    }

    // Decompresses all blocks in the data. More than the maximum number of bytes can't be valid.
    function decompressBlocks(data, maxSize, warn) {
        const blocks = [];
        let position = 0, total = 0;
        while (position < data.length) {
            const type = data[position++];
            let size = type, window = -1;
            if (type >= 0xE0) {
                size = 0;
                for (let i = 0; i <= (type & 3); i++) {
                    size += (data[position++] || 0) * 2 ** (i * 8);
                }
                window = WINDOW_SIZES[(type >> 2) & 7];
            } else if (type > 100) {
                size = type - 0x5E;
                window = WINDOW_SIZES.find((value) => value >= size - 1);
            }
            if (size === 0) {
                break;
            }
            total += size;
            if (total > maxSize) {
                warn(DAMAGED);
                break;
            }
            if (window < 0) {
                blocks.push(data.subarray(position, position + size));
                position += size;
                continue;
            }

            const minLength = window >= 0x2000 ? 2 : window >= 0x1000 ? 3 : 4;
            const reader = new BitReader(data, position);
            const output = new Uint8Array(size);
            let end = 0;
            try {
                const huffman = readHuffman(reader, 256, getSlotCounts(minLength, Infinity, window, Math.min(window, 0x81), window));
                end = decompress(reader, huffman, output, 0, size, minLength);
            } catch (e) {
                // Has the same consequence as damage further on.
            }
            blocks.push(output.subarray(0, end));
            if (end < size) {
                warn(DAMAGED);
                break;
            }
            position = (reader.position + 7) >> 3;
        }
        return concatenate(blocks);
    }

    function concatenate(parts) {
        const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
        let position = 0;
        parts.forEach((part) => {
            result.set(part, position);
            position += part.length;
        });
        return result;
    }

    // ------------------------------------------------------------------------------------------
    // Graphics: the pixels are palette indexes, compressed row by row. Position codes refer to a
    // table of nearby pixels in the previous rows, rather than to plain distances.

    const PIXEL_PALETTE = "palette", PIXEL_GRAY = "grayscale", PIXEL_RGB = "RGB", PIXEL_OTHER = "unknown";
    const PIXEL_TYPES = [ PIXEL_PALETTE, PIXEL_GRAY, PIXEL_GRAY, PIXEL_PALETTE, PIXEL_OTHER, PIXEL_RGB ];

    const OFFSET_TABLE_SIZE = 65;

    // dx and dy of the most important pixels, in the order in which they are in the table.
    const NEIGHBORS = [
        [ 0, -1 ], [ -1, 0 ], [ 0, -2 ], [ -1, -1 ], [ 1, -1 ], [ -1, -2 ], [ 0, -3 ], [ -2, -1 ],
        [ 1, -2 ], [ 2, -1 ], [ -3, -1 ], [ -3, 0 ], [ -2, 0 ], [ -2, -2 ], [ 2, -2 ], [ -1, -3 ],
        [ 1, -3 ], [ -2, -3 ], [ 2, -3 ], [ 3, -1 ], [ -3, -2 ], [ 3, -2 ], [ -3, -3 ], [ 3, -3 ]
    ];

    const FILTER_ADAPTIVE = 1, FILTER_UP = 2, FILTER_LEFT = 3, FILTER_AVERAGE = 4;

    function readGraphicHeader(data) {
        if (data.length < 12) {
            throw new Error("The image header is too short.");
        }
        const kind = data[1] & 0xF;
        const height = ushortAt(data, 2), width = ushortAt(data, 4);
        const minLength = (data[8] & 0xF) + 2;
        const budget = data[8] >> 4;
        const toLimit = (value) => (value <= 4 ? value : 8 << (value - 5)) + 1;
        return {
            flags: ushortAt(data, 0),
            kind,
            pixelType: PIXEL_TYPES[kind] || PIXEL_OTHER,
            width,
            height,
            rowSize: kind === 5 ? width * 3 : width,
            minLength,
            maxLength: minLength + (budget < 7 ? budget : budget < 10 ? (4 << (budget - 7)) + 4 : 0x9254),
            limit: toLimit(data[9] >> 4),
            shortLimit: toLimit(data[9] & 0xF),
            window: kind === 5 ? data[10] | data[11] | data[7] : ushortAt(data, 10),
            filter: kind >= 4 ? data[6] : 0
        };
    }

    // Returns { count, flags, bits, colors }, where the colors are RGB. The channels are stored one
    // after another, as plain values or as differences from the previous color.
    function readPalette(data, warn) {
        if (data.length < 2) {
            throw new Error("The palette is too short.");
        }
        const count = data[0] + 1, flags = data[1];
        const reader = new BitReader(data, 2);
        const colors = new Uint8Array(count * 3), bits = [ 8, 8, 8 ];
        if (flags & 8) {
            let packed = reader.read(10);
            for (let i = 2; i >= 0; i--) {
                bits[i] = packed % 9;
                packed = Math.floor(packed / 9);
            }
        }
        try {
            [ 1, 2, 0 ].forEach((channel, i) => {
                const setColor = (index, value) => {
                    colors[index * 3 + channel] = (value << (8 - bits[i])) | (0x80 >> bits[i]);
                };
                if (flags & (4 >> i)) {
                    for (let index = 0; index < count; index++) {
                        setColor(index, reader.read(bits[i]));
                    }
                    return;
                }
                const mask = reader.read(16), lengths = [];
                for (let symbol = 0; symbol < 16; symbol++) {
                    lengths.push(mask & (0x8000 >> symbol) ? reader.read(4) + 1 : 0);
                }
                const huffman = Huffman.fromLengths(lengths);
                let value = reader.read(bits[i]);
                setColor(0, value);
                for (let index = 1; index < count; index++) {
                    let symbol = huffman.decode(reader);
                    // The first channel has only decreasing values. The others can start over.
                    while (symbol === 15 && i === 0) {
                        value -= 15;
                        symbol = huffman.decode(reader);
                    }
                    value = symbol === 15 ? reader.read(bits[i]) : value - symbol;
                    setColor(index, value);
                }
            });
        } catch (e) {
            warn("The palette is damaged.");
        }
        return { count, flags, bits: [ bits[2], bits[0], bits[1] ], colors };
    }

    // Returns { index } or { color: [ r, g, b ] }, or null if there is none.
    function readColorKey(data) {
        return data[0] === 1 && data.length >= 4 ? { color: [ data[3], data[2], data[1] ] }
            : data[0] === 2 && data.length >= 2 ? { index: data[1] } : null;
    }

    function getOffset(table, code) {
        if (code < OFFSET_TABLE_SIZE) {
            return table.offsets[code];
        }
        let distance = code - OFFSET_TABLE_SIZE + 1, i = 0;
        do {
            distance += table.skips[i++].length;
        } while (i < table.skips.length && table.skips[i].start <= distance);
        return -distance;
    }

    // Creates the table of offsets that position codes refer to, given the number of rows above the
    // current one. Codes beyond the table are for distances that aren't in it.
    function createOffsetTable(rowSize, rowCount, order) {
        const offsets = [];
        const add = (dx, dy) => {
            if (-dy <= rowCount) {
                offsets.push(dy * rowSize + dx);
            }
        };
        NEIGHBORS.forEach(([ dx, dy ]) => add(dx, dy));
        // Pixels at a distance of 4 and 5, and some at 6: to the left, above, and to the right.
        for (let radius = 4; radius <= 5; radius++) {
            for (let i = 0; i < radius; i++) {
                add(-radius, -i);
            }
            for (let i = 0; i < radius * 2; i++) {
                add(i - radius, -radius);
            }
            for (let i = 0; i < radius; i++) {
                add(radius, i - radius);
            }
        }
        for (let i = 0; i < 5; i++) {
            add(-6, -i);
        }

        // What remains is for plain distances, except for the ones that are covered by the above.
        const covered = [];
        for (let i = 1; i <= rowCount; i++) {
            covered.push({ start: i * rowSize - (i === 5 ? 7 : 6), end: i * rowSize + 5 });
        }
        let distance = 6;
        while (true) {
            while (covered.length > 0 && distance >= covered[0].start) {
                distance = covered.shift().end;
            }
            if (offsets.length >= OFFSET_TABLE_SIZE) {
                break;
            }
            offsets.push(-++distance);
        }
        const skips = [ { start: 1, length: distance } ];
        covered.forEach(({ start, end }, i) => skips.push({ start: start + skips[i].length, length: end + 1 - start }));

        // The file says which of the first ones are the most useful, and those get the short codes.
        const first = offsets.splice(0, NEIGHBORS.length);
        const isUseful = (_, i) => (order & (0x80000000 >>> i)) !== 0;
        const sorted = first.filter(isUseful).concat(first.filter((_, i) => !isUseful(_, i)));
        return { offsets: sorted.concat(offsets), skips };
    }

    class GraphicRows {

        constructor(header) {
            this.header = header;
            this.pixels = new Uint8Array(header.rowSize * header.height);
            // The most recent row that has a filter
            this.previous = new Uint8Array(header.rowSize);
            this.count = 0;
        }

        // This chunk has the order of the offsets, followed by the Huffman code.
        readTables(data, paletteSize) {
            const { header } = this;
            const literalCount = header.pixelType === PIXEL_PALETTE ? paletteSize : 256;
            if (literalCount === 0) {
                throw new Error("The image has no palette.");
            }
            let position = 0, usefulCount = 0;
            this.order = 0;
            while (position < Math.min(3, data.length) && usefulCount < 5) {
                for (let value = data[position]; value > 0; value &= value - 1) {
                    usefulCount++;
                }
                this.order |= data[position] << (24 - position * 8);
                position++;
            }
            const reader = new BitReader(data, position);
            reader.read(1);
            this.huffman = readHuffman(reader, literalCount,
                getSlotCounts(header.minLength, header.maxLength, header.limit, header.shortLimit, header.window));
        }

        // Decodes a chunk with up to 32 rows. Returns false if it's damaged.
        readRows(data) {
            const { header, pixels } = this, { rowSize, height } = header;
            if (data.length === 0) {
                return true;
            }
            if (!this.huffman) {
                return false;
            }
            const isCompressed = !(data[0] & 0x80), end = Math.min(height, this.count + (data[0] & 0x1F) + 1);
            const reader = new BitReader(data, 1);
            for (let position = 1; this.count < end; this.count++) {
                const start = this.count * rowSize;
                if (this.count < 6) {
                    this.offsetTable = createOffsetTable(rowSize, this.count, this.order);
                }
                if (!isCompressed) {
                    if (position + rowSize > data.length) {
                        return false;
                    }
                    pixels.set(data.subarray(position, position + rowSize), start);
                    position += rowSize;
                    continue;
                }
                let { filter } = header;
                if (filter === FILTER_ADAPTIVE) {
                    filter = !reader.read(1) ? FILTER_AVERAGE : reader.read(1) ? FILTER_UP : FILTER_LEFT;
                } else if (filter !== 0 && this.count === 0) {
                    filter = FILTER_LEFT;
                }
                if (decompress(reader, this.huffman, pixels, start, start + rowSize, header.minLength, this.offsetTable) < start + rowSize) {
                    return false;
                }
                if (filter !== 0) {
                    this.undoFilter(pixels.subarray(start, start + rowSize), filter);
                }
            }
            return true;
        }

        // Adds the prediction from the pixels above and to the left. The first pixel is always
        // predicted from the one above.
        undoFilter(row, filter) {
            const { previous } = this;
            const pixelSize = this.header.pixelType === PIXEL_RGB ? 3 : 1;
            for (let i = 0; i < row.length; i++) {
                const up = previous[i];
                if (i < pixelSize || filter === FILTER_UP) {
                    row[i] += up;
                } else {
                    const left = row[i - pixelSize];
                    row[i] += filter === FILTER_LEFT ? left : (left + up + 1) >> 1;
                }
            }
            this.previous = row;
        }
    }

    // The chunks are { header, palette, colorKey, tables, rows }, where the last one is an array.
    function decodeGraphic(chunks, warn) {
        const header = readGraphicHeader(chunks.header);
        const { width, height, pixelType } = header;
        if (width === 0 || height === 0 || width * height > MAX_GRAPHIC_PIXELS) {
            throw new Error("Invalid image size: " + width + " x " + height);
        }
        if (pixelType !== PIXEL_PALETTE && pixelType !== PIXEL_RGB) {
            throw new Error("Unsupported type of pixels: " + pixelType + " (" + header.kind + ")");
        }
        if (!chunks.tables) {
            throw new Error("The image has no compression tables.");
        }
        const palette = chunks.palette ? readPalette(chunks.palette, warn) : { count: 0, colors: new Uint8Array(0) };
        const decoder = new GraphicRows(header);
        decoder.readTables(chunks.tables, palette.count);
        if (!chunks.rows.every((data) => decoder.readRows(data))) {
            warn(DAMAGED);
        } else if (decoder.count < height) {
            warn("Part of the image is missing.");
        }

        const image = new ImageData(width, height);
        const colors = new Uint32Array(image.data.buffer), { pixels } = decoder;
        const pixelCount = decoder.count * width;
        const toColor = (values, i) => (0xFF000000 | (values[i + 2] << 16) | (values[i + 1] << 8) | values[i]) >>> 0;
        if (pixelType === PIXEL_RGB) {
            for (let i = 0; i < pixelCount; i++) {
                colors[i] = toColor(pixels, i * 3);
            }
            return image;
        }
        const map = new Uint32Array(256).fill(0xFF000000);
        for (let i = 0; i < palette.count; i++) {
            map[i] = toColor(palette.colors, i * 3);
        }
        const key = chunks.colorKey ? readColorKey(chunks.colorKey) : null;
        const transparent = !key ? -1 : key.color ? map.subarray(0, palette.count).indexOf(toColor(key.color, 0)) : key.index;
        if (transparent >= 0 && transparent < palette.count) {
            map[transparent] &= 0xFFFFFF;
        }
        for (let i = 0; i < pixelCount; i++) {
            colors[i] = map[pixels[i]];
        }
        return image;
    }

    // ------------------------------------------------------------------------------------------
    // Photos: a wavelet transform with five levels, for each of the Y, Cb and Cr components. The
    // first level is a small image, and each of the next ones doubles its size and adds detail, in
    // the form of three subbands (horizontal, vertical, and diagonal). A component doesn't need to
    // have detail in all levels.

    const PHOTO_LEVELS = 5;

    // The synthesis filters of the CDF 9/7 transform, which is also used by JPEG 2000. Low is for
    // the values of the previous level, and high is for the detail.
    const LOW_FILTER = [ -0.09127176311424948, -0.05754352622849957, 0.5912717631142470, 1.115087052456994, 0.5912717631142470, -0.05754352622849957,
        -0.09127176311424948 ].map((value) => value / Math.sqrt(2));
    const HIGH_FILTER = [ 0.02674875741080976, 0.01686411844287495, -0.07822326652898785, -0.2668641184428723, 0.6029490182363579, -0.2668641184428723,
        -0.07822326652898785, 0.01686411844287495, 0.02674875741080976 ].map((value) => value * Math.sqrt(2));

    // In a row of the plane, low and high values alternate. These are the resulting filters for the
    // even and odd positions, where the first value is for 4 positions before the current one.
    const INTERLEAVED_FILTERS = [ 0, 1 ].map((parity) => HIGH_FILTER.map((_, i) => (
        (i + parity) % 2 === 1 ? HIGH_FILTER[8 - i] : i >= 1 && i <= 7 ? LOW_FILTER[7 - i] : 0
    )));

    // Differences in the first level that are at most this start a run of zeros.
    const LOW_RUN_LIMIT = 26;
    const LOW_BIAS = 139;

    class PhotoComponent {

        constructor(width, height) {
            // Sizes of the levels
            this.sizes = [ { width, height } ];
            for (let i = 1; i < PHOTO_LEVELS; i++) {
                const { width: w, height: h } = this.sizes[0];
                this.sizes.unshift({ width: (w + 1) >> 1, height: (h + 1) >> 1 });
            }
            this.levels = [];
        }

        // Adds a chunk, and returns a description of its contents. A chunk has some rows of the
        // current level, or of the next one if that is complete.
        add(data) {
            const state = { position: 0 };
            const last = this.levels[this.levels.length - 1];
            const isNew = !last || last.rowCount >= this.sizes[this.levels.length - 1].height;
            if (isNew && this.levels.length === PHOTO_LEVELS) {
                return { level: PHOTO_LEVELS, rowCount: 0 };
            }
            const index = isNew ? this.levels.length : this.levels.length - 1;
            if (isNew && data.length === 1 && data[0] === 0) {
                const rowCount = this.sizes[index].height;
                this.levels.push({ rowCount, flags: 0, parts: [ [], [], [] ] });
                return { level: index, rowCount, isSkipped: true };
            }

            const rowCount = readVarint(data, state);
            const isFirst = index === 0;
            const sizes = isFirst ? [] : [ readVarint(data, state), readVarint(data, state) ];
            let level = last;
            if (isNew) {
                if (state.position + (isFirst ? 3 : 1) > data.length) {
                    return { level: index, rowCount: 0 };
                }
                level = { rowCount: 0, flags: 0, steps: [ 0, 0, 0 ], parts: [ [], [], [] ] };
                if (isFirst) {
                    level.start = ushortAt(data, state.position + 1);
                    state.position += 3;
                    level.steps = [ readVarint(data, state) ];
                } else {
                    level.flags = data[state.position++];
                    level.steps = [ 1, 2, 4 ].map((flag) => level.flags & flag ? readVarint(data, state) : 0);
                }
                this.levels.push(level);
            }
            level.rowCount += rowCount;
            level.parts.forEach((part, i) => {
                const end = i < sizes.length ? state.position + sizes[i] : data.length;
                part.push(data.subarray(state.position, end));
                state.position = end;
            });
            return { level: index, rowCount, steps: isNew ? level.steps : null };
        }

        // Returns the values in units of 1/4, or null if there is no data.
        decode(warn) {
            if (this.levels.length === 0) {
                return null;
            }
            let plane = this.decodeFirstLevel(warn);
            for (let i = 1; i < PHOTO_LEVELS; i++) {
                const { width, height } = this.sizes[i];
                const level = this.levels[i] || { flags: 0 };
                plane = synthesize(plane, width, height, this.decodeDetail(level, width, height, warn), level);
            }
            return plane;
        }

        // Every value is predicted from its neighbors to the left, above, and above left.
        decodeFirstLevel(warn) {
            const { width, height } = this.sizes[0];
            const { start, steps, parts } = this.levels[0];
            const plane = new Float64Array(width * height);
            if (!steps) {
                return plane;
            }
            const data = decompressBlocks(concatenate(parts.flat()), width * height * 3 + 1024, warn);
            const step = steps[0];
            let position = 0, run = 0;
            const readByte = () => data[position++] || 0;
            const readUshort = () => readByte() | (readByte() << 8);
            const next = () => {
                if (run > 0) {
                    run--;
                    return 0;
                }
                if (position >= data.length) {
                    return 0;
                }
                const value = data[position++];
                if (value > LOW_RUN_LIMIT) {
                    switch (value) {
                        case 0xFC: return -readByte();
                        case 0xFD: return -readUshort();
                        case 0xFE: return readByte();
                        case 0xFF: return readUshort();
                        default: return value - LOW_BIAS;
                    }
                }
                run = (value === 0 ? readByte() : value === 1 ? readUshort() : value - 1) - 1;
                return 0;
            };

            plane[0] = start;
            for (let y = 1; y < height; y++) {
                plane[y * width] = toShort(plane[(y - 1) * width] + step * next());
            }
            for (let x = 1; x < width; x++) {
                plane[x] = toShort(plane[x - 1] + step * next());
            }
            for (let y = 1; y < height; y++) {
                for (let x = 1, p = y * width + 1; x < width; x++, p++) {
                    plane[p] = toShort(plane[p - 1] - plane[p - width - 1] + plane[p - width] + step * next());
                }
            }
            return plane;
        }

        // Returns the quantized values of the subbands. They alternate by row: the horizontal
        // subband is for the even rows, and the other two for the odd rows. The data consists of
        // alternating runs of zeros and of other values.
        decodeDetail({ flags, parts }, width, height, warn) {
            const low = (width + 1) >> 1, high = width >> 1;
            const evenSize = flags & 1 ? high : 0, oddSize = (flags & 2 ? low : 0) + (flags & 4 ? high : 0);
            const count = ((height + 1) >> 1) * evenSize + (height >> 1) * oddSize;
            if (count === 0) {
                return null;
            }
            const [ values, valueRuns, zeroRuns ] = parts.map((part) => decompressBlocks(concatenate(part), count * 3 + 1024, warn));
            const result = new Int16Array(count);
            const zeros = { data: zeroRuns, position: 0 }, others = { data: valueRuns, position: 0 };
            let isZero = !(flags & 8), position = 0;
            for (let i = 0; i < count; isZero = !isZero) {
                const runs = isZero ? zeros : others, { data } = runs;
                if (runs.position >= data.length) {
                    break;
                }
                let run = data[runs.position++] + 1;
                if (run === 256) {
                    if (runs.position + 2 > data.length) {
                        break;
                    }
                    run = ushortAt(data, runs.position);
                    runs.position += 2;
                }
                const end = Math.min(count, i + run);
                if (isZero) {
                    i = end;
                }
                while (i < end && position < values.length) {
                    const value = values[position++];
                    if (value === 0x7F) {
                        result[i++] = ushortAt(values, position);
                        position += 2;
                    } else {
                        result[i++] = value & 0x80 ? value - 256 : value + 1;
                    }
                }
                if (i < end) {
                    break;
                }
            }
            return result;
        }
    }

    // Combines a level with the detail of the next one, whose size is given.
    function synthesize(plane, width, height, detail, { flags, steps }) {
        const lowWidth = (width + 1) >> 1;
        const rows = new Float64Array(width * height), line = new Float64Array(width);
        let position = 0;
        // Fills the even or odd positions of the line.
        const readDetail = (band, start) => {
            if (!detail || !(flags & (1 << band))) {
                for (let x = start; x < width; x += 2) {
                    line[x] = 0;
                }
                return;
            }
            const step = steps[band], extra = Math.floor(step / 5);
            for (let x = start; x < width; x += 2) {
                const value = detail[position++];
                line[x] = toShort(value * step + (value > 0 ? extra : value < 0 ? -extra : 0));
            }
        };
        for (let y = 0; y < height; y++) {
            if (y & 1) {
                readDetail(1, 0);
                readDetail(2, 1);
            } else {
                for (let x = 0, p = (y >> 1) * lowWidth; x < width; x += 2) {
                    line[x] = plane[p++];
                }
                readDetail(0, 1);
            }
            filterRow(line, width, rows, y * width);
        }

        if (height === 1) {
            return rows.map((value) => value * Math.SQRT1_2);
        }
        const result = new Float64Array(width * height);
        for (let y = 0; y < height; y++) {
            const output = y * width, filter = INTERLEAVED_FILTERS[y & 1];
            for (let i = 0; i < 9; i++) {
                const factor = filter[i];
                if (factor !== 0) {
                    const difference = mirror(y + i - 4, height) * width - output;
                    for (let p = output; p < output + width; p++) {
                        result[p] += factor * rows[p + difference];
                    }
                }
            }
        }
        return result;
    }

    function filterRow(line, width, output, start) {
        if (width === 1) {
            output[start] = line[0] * Math.SQRT1_2;
            return;
        }
        const filterEdge = (x) => {
            const filter = INTERLEAVED_FILTERS[x & 1];
            let sum = 0;
            for (let i = 0; i < 9; i++) {
                sum += filter[i] * line[mirror(x + i - 4, width)];
            }
            output[start + x] = sum;
        };
        const first = Math.min(4, width), last = Math.max(first, width - 4);
        for (let x = 0; x < first; x++) {
            filterEdge(x);
        }
        const [ l0, l1, l2, l3 ] = LOW_FILTER, [ h0, h1, h2, h3, h4 ] = HIGH_FILTER;
        for (let x = first; x < last; x++) {
            output[start + x] = x & 1
                ? l0 * line[x - 3] + l2 * line[x - 1] + l2 * line[x + 1] + l0 * line[x + 3]
                    + h0 * line[x - 4] + h2 * line[x - 2] + h4 * line[x] + h2 * line[x + 2] + h0 * line[x + 4]
                : l1 * line[x - 2] + l3 * line[x] + l1 * line[x + 2]
                    + h1 * line[x - 3] + h3 * line[x - 1] + h3 * line[x + 1] + h1 * line[x + 3];
        }
        for (let x = last; x < width; x++) {
            filterEdge(x);
        }
    }

    // Reflects positions outside of the image at its first and last pixel.
    function mirror(index, size) {
        const period = 2 * (size - 1), position = Math.abs(index) % period;
        return position < size ? position : period - position;
    }

    class ArtPhoto {

        constructor(data) {
            this.width = data.length >= 6 ? ushortAt(data, 2) : 0;
            this.height = data.length >= 6 ? ushortAt(data, 4) : 0;
            if (data[0] !== 0x15) {
                throw new Error("Unsupported type of image: " + data[0]);
            }
            if (this.width === 0 || this.height === 0 || this.width * this.height > MAX_PHOTO_PIXELS) {
                throw new Error("Invalid image size: " + this.width + " x " + this.height);
            }
            this.components = (data[1] & 1 ? [ "Y", "Cb", "Cr" ] : [ "Y" ]).map((name) => (
                { name, planes: new PhotoComponent(this.width, this.height), rowCount: 0 }
            ));
        }

        // Adds a chunk of data, and returns { component, level, rowCount, isSkipped, steps }. The
        // chunk belongs to the component that has the fewest rows so far.
        add(data) {
            const component = this.components.reduce((best, item) => item.rowCount < best.rowCount ? item : best);
            const part = component.planes.add(data);
            component.rowCount += part.rowCount;
            return Object.assign({ component: component.name }, part);
        }

        isComplete() {
            return this.components.every(({ planes }) => planes.levels.length === PHOTO_LEVELS
                && planes.levels[PHOTO_LEVELS - 1].rowCount >= this.height);
        }

        decode(warn) {
            const planes = this.components.map((component) => component.planes.decode(warn));
            if (!planes[0]) {
                throw new Error("The image has no data.");
            }
            const image = new ImageData(this.width, this.height), pixels = image.data;
            const toByte = (value) => value <= 0 ? 0 : value >= 255 ? 255 : value | 0;
            const [ lumas, blues, reds ] = planes;
            for (let i = 0, p = 0; i < lumas.length; i++, p += 4) {
                const luma = lumas[i] / 4;
                const cb = blues ? blues[i] / 4 - 128 : 0, cr = reds ? reds[i] / 4 - 128 : 0;
                pixels[p] = toByte(luma + 1.402 * cr);
                pixels[p + 1] = toByte(luma - 0.344136 * cb - 0.714136 * cr);
                pixels[p + 2] = toByte(luma + 1.772 * cb);
                pixels[p + 3] = 255;
            }
            return image;
        }
    }

    // ------------------------------------------------------------------------------------------
    // Version 3 images are YCbCr, and consist of three passes:
    //   1. For every macroblock of 16x16 pixels, its average brightness, its gradients in both
    //      directions, and its color. This is a blurry version of the image.
    //   2. A discrete cosine transform of 8x8 pixels for every macroblock, like in JPEG, which gives
    //      the brightness at half the resolution. The colors are refined by small patterns.
    //   3. Patterns of 4x4 pixels, which add detail to the brightness of some of the macroblocks.
    // Values are in units of 1/4.

    const ZIGZAG = [
        0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
        12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
        35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
        58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
    ];

    // In zigzag order. It's similar to the table in the JPEG specification, but not the same.
    const QUANTIZATION = [
        16, 11, 12, 14, 12, 18, 20, 18, 14, 16, 24, 16, 11, 23, 21, 40,
        22, 12, 12, 16, 40, 30, 15, 15, 20, 18, 18, 30, 33, 29, 26, 24,
        29, 30, 31, 40, 55, 45, 40, 43, 48, 43, 39, 40, 80, 109, 81, 87,
        95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92, 101, 103, 150
    ];

    // Patterns of 4x4 bytes
    const CHROMA_PATTERN_COUNT = 30, LUMA_PATTERN_COUNT = 100;

    const CHROMA_PATTERNS =
        "gICAgICAgICAgICAgICAgH9/f4F+fX6AfX1+gH5+foCBgYKCgoODg4GCg4KAgIGAfn19fn18fH1/fn5+gYGBgH9+fn6Bf39+hIOBgIODgYCEhI"
        + "SCg4OBgIGAf4B/f39/hYSBf4aFgn+GhoSAhIWEgn18fH97ent9e3l5e317e355d3h7dnV1dn19e32DhISEiYiGhImLi4eBhYiIfX+ChYKKiIJ3"
        + "gIuKeXaAin54eX+Gh4mHj42Ojnl6e3t6enp9hYiDgIiHenODfnt4g4SEg29seIFtbHB2bm9venl3e4Byhod/c4mHgH2Ih36Fhod/ipCOi3aEkp"
        + "Zva3KGgHZwbXqIhn1xd4J+dHeKhH1+iYWOkJGQe3yGjnh8fnl9gXx6f4B+fo2NioyKkZKSdnZ3eJKSjYyHfHl4eHd6eXx8fX5/hYuMgIeRl4WO"
        + "hnWGcG56c3WDh3t5hYWSiHyCmYB6gImKf3WQj5SLlJWVl3mFjpR3gpCPjpSTiY2Ce3V3eXyBgXJ2eYp2d3SJgnl3eYiQlICGh4iAh46VhpGal4"
        + "qIdHWNhYWKmJeVlY6Yloxrd4mKiIZ+gnt0epFwf5GHjpCFeX15c4F3b22NeW19iIGBgoEAAAAAAAAAAAAAAAAAAAAA";

    const LUMA_PATTERNS =
        "gICAgICAgICAgICAgH+AgH98fn5/f35+hISDgIOHhYOBgYODgoOEhoOEhoaCg4SHfHx6eX58fX1+fn5/fn1/f4WFgn2GiIR/hYWEgoSGg4KDhI"
        + "SEgYGAf31+fH19fHx8hIWHhoOFh4d/gIOEfn5+f3x+goV6fIGHe3t/hnx7f4Z+fn+AeXl6fHx5en18e3p+g4aBeYOCfXp/fX58e31/gYGChICC"
        + "g4F9hoR9d4WCeXd4f4WGeoKEhIOFgICHgn6AeneAiX53g4iBe4OFgX+Fg3+AgoB+goSDdnuBgXJ1en+Dh4mGhoiJhYmJh3+HiYB6gHd8gYF5eY"
        + "GEeXiBhXt5gX5/fH17e3h6fH2ChYCDhoeDgXl3goJ9dIKEfnWEhoF4e3mBhX58eH2Bgn13gIaCfHZ3foB6e3uAe3t7eXp8enmKhoB/h4iEfX2G"
        + "iIR1foiKdHF3enV1enx6e3+CgIKFhISDeX+GhHd/iIR2gIiDeYByhIKEdIOChXaDhIB5g4F/gHh1d4eCd3OIioSBgICFh4WCfn6FhYGCf4B8e3"
        + "x5c3OLgoKAj4B/gI9+gIKGf4KCfHp2eIB+dXGCe3Vzfnx5eoaIjYSDiI6If4aPh3yEjoaPkI+LfHyAf31+gIKBgYCBeoOFgnd5g4eCeXN7iYeA"
        + "d317f4CJiYqHhYSCf3p5fH15f4l8d3qOfXx4i4OAeISChYF6eX94eYR1c4OMcnuFiJB8doCIfnqAgHx6fHuEg3mGiImKh4aGg3x6d3SChoWGf4"
        + "KBgYuIgH+PkYZ9go6MiH2Bg4OAhYeFbmxuc4SCgoWChYaGen6HiHZtb32DfnRxfXmCh299hYtyhYqMeYiLioOBf313g4V8a4eHfmuAi319eXZy"
        + "ent8epCSkZKCgYOAaWt0eoOIjIyRjYuNgYOAf5R9a4KVf2qCj35vg4Z/eIJ8gYJ9fH6Bfn6FbXeIiF2JdmtrbJWSiXuNkZaVfHp+gW1zdnl3dW"
        + "9zkYt9bomLiYSFhIWAho+Li2pzgIGCdW95i4mDd3J3c3hwdXR6hIN8fpWLd2uIjo6EfIWIjXt9fX1qcpCOfXx+l398c4OIhnKDg4tae4aMYIR2"
        + "bZ2EYIWed4qWjHd6f5CJeniDinpxc3V3aW6MdXyJfIuQi3t+gH95hotpjImFaoOJiG6Ai4twfX15fXaAfW1xeXNniXhvhYiIkJSVfH58hYN/bm"
        + "eKioV/bnGegWB+nHtxj4p7lXd6f3CGjXdxhYx4aHSPgWyEln19hXVmgIJsgYeLVpKGinB9dWqLhGtzpHdZhpx2XYeMemaQlX2DeH2BoXp+f46A"
        + "fX6RdHyCdIh/gHeNeIOChX2CZ4GVgmqElIZqe45/cneHf2F5iIB2a4KPi3lviI6FcnSJeJKNgH+JlICAdZKGgm2HbGVye4yAdHyRnZZ9gISWl3"
        + "uFjY+EiYiPZ1xiZY+LjHpwcHmQimt9lJKLZHl6j49/lYJlf5d1enp5eIJ7d4eIf4hra4iLl3B6hpyQaHqBlYpohX6KYXd9iHtpd4OSdGl/dnFt"
        + "bGlxhZCMk5KakI2RmIB9Wm6EiG2BZn2fiId1iICkcoiMm3NziZZ1cISfe36Nfo+AiXSFfYqMd1lYiJF/bpmajX2AcIOWaGlwe352Zmh0f357am"
        + "1vfWlfYmuUlIt7eHKLfHSDjnGIp7R+i4eUfK+EsZB6RpZgvZitcotrdIJdlphyS4mWe2eBin6jaX6BjZeenHCUj4N0aGZljpGMhnFvdYCQY2N+"
        + "l5FqZHOGlW2alGRtfZl7fXKKjmxtbJZ5dYOhc3lnjo+Hb4WPjnB0e6KpgJuNlHZzfH9ua4mQcYV8q42AjpGAfZOegnd9e4V3ZoKKiViHf5FfkX"
        + "uQbJF8hoGAc4J/c2yod2VjqXFtiI96eGOzgXltmYuIdWyRk4trcJaKi2Nmj5dwdXCIgX59c3t3YpF4gVKeg3VeoYGAarCSqJ2LU3Z2Z12xt55t"
        + "bnh2gIBkkodtgId3eKl0fY2Dg45lZ3eMd2SDiYpiZIKNgVegmJOLc3x3dl5xbG11fn6MkJWIh2lvd4Z2aWdvk6OEeX6LhJZ0gXOHdGlkZItpgn"
        + "92Z4+YXoCqdVaUm3qYcH6BZHOneWyGgnyfi356mHmCew==";

    // The size of an image is limited like in the original decoder.
    const MAX_DCT_WIDTH = 1280, MAX_DCT_HEIGHT = 4096;

    // The sign is in the lowest bit.
    function unfold(value) {
        return value & 1 ? -((value + 1) >> 1) : value >> 1;
    }

    function readDctHeader(data) {
        if (data.length < 14) {
            throw new Error("The image header is too short.");
        }
        const flags = ushortAt(data, 0), height = ushortAt(data, 2), width = ushortAt(data, 4), bandRows = data[11];
        let rows = (height + 15) >> 4;
        if (bandRows === 2 && rows % 2 === 1 && !(flags & 2)) {
            rows++;
        }
        return {
            flags,
            width,
            height,
            columns: (width + 15) >> 4,
            rows,
            quality: ushortAt(data, 6),
            lumaStep: unfold(ushortAt(data, 8)),
            hasLuma: (data[10] & 1) !== 0,
            hasChroma: (data[10] & 2) !== 0,
            bandRows,
            coefficientCount: data[12]
        };
    }

    // Reads the number of codes of each length, followed by the symbols, like in JPEG but packed.
    function readDctTable(reader) {
        const counts = new Array(MAX_CODE_LENGTH + 1).fill(0), symbols = [];
        const first = reader.read(7);
        if (first === 0) {
            return new Huffman(counts, symbols);
        }
        let length = (first >> 4) + 1, count = first & 0xF, total = 0, available = 1 << length;
        while (true) {
            if (count === 15) {
                count = reader.read(8);
            }
            counts[length++] = count;
            total += count;
            available -= count;
            if (available === 0) {
                break;
            }
            if (total > 255 || available < 0 || length > MAX_CODE_LENGTH) {
                throw new Error(DAMAGED);
            }
            available *= 2;
            count = reader.read(4);
        }
        const isPlain = reader.read(1);
        for (let i = 0, symbol = 0; i < total; i++) {
            if (isPlain || reader.read(1)) {
                symbol = reader.read(8);
            } else {
                symbol += reader.read(1) ? 1 : reader.read(2) + 2;
            }
            symbols.push(symbol);
        }
        return new Huffman(counts, symbols);
    }

    // Symbols from 0xF0 are for runs of zeros. For large values, 8 and up can have extra bits.
    function readValues(reader, huffman, count, hasExtraBits) {
        const values = new Int32Array(count);
        for (let i = 0; i < count;) {
            const symbol = huffman.decode(reader);
            if (symbol >= 0xF0) {
                i += symbol - 0xEF;
            } else {
                values[i++] = hasExtraBits && symbol >= 8 ? ((symbol - 7) << 3) | reader.read(3) : symbol;
            }
        }
        return values;
    }

    class Plane {

        constructor(width, height) {
            this.width = width;
            this.height = height;
            this.data = new Int32Array(width * height);
        }

        copyRow(from, to) {
            this.data.copyWithin(to * this.width, from * this.width, (from + 1) * this.width);
        }

        // These two double the size. The existing values go to the odd positions, and the ones in
        // between are the average of their neighbors.
        doubleWidth() {
            const { width, height, data } = this;
            const result = new Plane(width * 2, height);
            for (let p = 0; p < data.length; p++) {
                result.data[p * 2] = (data[p % width > 0 ? p - 1 : p] + data[p]) >> 1;
                result.data[p * 2 + 1] = data[p];
            }
            return result;
        }

        doubleHeight() {
            const { width, height, data } = this;
            const result = new Plane(width, height * 2);
            for (let y = 0; y < height; y++) {
                const row = y * width, above = y > 0 ? row - width : row;
                for (let x = 0; x < width; x++) {
                    result.data[row * 2 + x] = (data[above + x] + data[row + x]) >> 1;
                    result.data[row * 2 + width + x] = data[row + x];
                }
            }
            return result;
        }

        // Makes the image four times as large, without interpolation, after reducing the precision
        // to 8 bits.
        enlarge() {
            const { width, height, data } = this;
            const result = new Plane(width * 4, height * 4);
            for (let y = 0; y < height * 4; y++) {
                for (let x = 0; x < width * 4; x++) {
                    result.data[y * width * 4 + x] = clamp(data[(y >> 2) * width + (x >> 2)] >> 2, 255) * 4;
                }
            }
            return result;
        }
    }

    // Every value is predicted from the average of the ones above and to the left.
    function undoPrediction(row, previous) {
        if (previous) {
            row[0] += previous[0];
        }
        for (let i = 1; i < row.length; i++) {
            const sum = row[i - 1] + (previous ? previous[i] : 0);
            row[i] += !previous ? sum : sum >= 0 ? (sum + 1) >> 1 : sum >> 1;
        }
        return row;
    }

    // Returns planes with one value for each macroblock.
    function decodeFirstPass(data, header, warn) {
        const { columns, rows } = header;
        const createPlane = () => new Plane(columns, rows);
        const planes = { luma: createPlane(), dx: createPlane(), dy: createPlane(), cb: createPlane(), cr: createPlane() };
        if (!data) {
            warn("Part of the image is missing.");
            return planes;
        }
        try {
            const reader = new BitReader(data, 1);
            const tables = [ readDctTable(reader), readDctTable(reader), readDctTable(reader) ];
            let lumas = null, blues = null, reds = null;
            for (let start = 0; start < columns * rows; start += columns) {
                if (header.hasLuma) {
                    lumas = undoPrediction(readValues(reader, tables[0], columns, true).map(unfold), lumas);
                    planes.luma.data.set(lumas.map((value) => value * header.lumaStep), start);
                }
                const gradients = readValues(reader, tables[1], columns * 2, true).map(unfold);
                planes.dx.data.set(gradients.filter((_, i) => i % 2 === 0), start);
                planes.dy.data.set(gradients.filter((_, i) => i % 2 === 1), start);
                if (header.hasChroma) {
                    const values = readValues(reader, tables[2], columns * 2, true).map(unfold);
                    blues = undoPrediction(values.filter((_, i) => i % 2 === 0), blues);
                    reds = undoPrediction(values.filter((_, i) => i % 2 === 1), reds);
                    planes.cb.data.set(blues.map((value) => value * 4), start);
                    planes.cr.data.set(reds.map((value, i) => (value - blues[i]) * 4), start);
                }
            }
        } catch (e) {
            warn(DAMAGED);
        }
        return planes;
    }

    // Returns the brightness from the first pass, with 4x4 values for each macroblock. The ones in the
    // first row and column are the average of their neighbors.
    function getFirstLuma({ luma, dx, dy }) {
        const plane = new Plane(luma.width * 4, luma.height * 4), { width, height, data } = plane;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = (y >> 2) * luma.width + (x >> 2);
                data[y * width + x] = (1025 + luma.data[i] + 10 * (2 - (y & 3)) * dy.data[i] + 9 * (2 - (x & 3)) * dx.data[i]) >> 1;
            }
        }
        plane.copyRow(1, 2);
        plane.copyRow(1, 3);
        for (let start = 0; start < data.length; start += width * 4) {
            const above = start > 0 ? start - width : width;
            for (let x = 0; x < width; x++) {
                // Values in the first column aren't valid yet, but they get replaced below.
                data[start + x] = (data[above + x] + data[start + width + x] + 1) >> 1;
            }
        }
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x += 4) {
                const p = y * width + x;
                data[p] = (data[x > 0 ? p - 1 : p + 1] + data[p + 1] + 1) >> 1;
            }
        }
        return plane;
    }

    // Does the same for a color component, by interpolating between macroblocks.
    function getFirstChroma({ width: columns, height: rows, data: values }) {
        const plane = new Plane(columns * 4, rows * 4);
        for (let y = 0, p = 0; y < plane.height; y++) {
            const row = y >> 2, bottom = (y & 3) + 1, top = 4 - bottom;
            const current = row * columns, above = Math.max(0, row - 1) * columns;
            for (let x = 0; x < plane.width; x++) {
                const column = x >> 2, right = (x & 3) + 1, left = 4 - right, before = Math.max(0, column - 1);
                plane.data[p++] = 512 + ((top * (left * values[above + before] + right * values[above + column])
                    + bottom * (left * values[current + before] + right * values[current + column])) >> 4);
            }
        }
        return plane;
    }

    // The same scaling as in the JPEG library of the Independent JPEG Group
    function getQuantization(quality) {
        return QUANTIZATION.map((value) => (
            quality === 0 || quality >= 100 ? 1
                : quality > 50 ? Math.floor(((100 - quality) * value + 25) * 2 / 100)
                    : Math.floor((50 * value + (quality >> 1)) / quality)
        ));
    }

    // Reads the coefficients of a block, in zigzag order and without the first one, like in JPEG.
    function readCoefficients(reader, huffman, count, coefficients) {
        coefficients.fill(0);
        for (let i = 1; i <= count; i++) {
            const symbol = huffman.decode(reader), size = symbol & 0xF;
            if (symbol === 0) {
                break;
            }
            i += symbol >> 4;
            if (i > count + 1 || i > 63) {
                throw new Error(DAMAGED);
            }
            if (size > 0) {
                const value = reader.read(size);
                coefficients[i] = value < 1 << (size - 1) ? value - (1 << size) + 1 : value;
            }
        }
    }

    // Inverse discrete cosine transform of 8 values, which is the accurate integer version of the
    // Independent JPEG Group. Results are limited to 16 bits.
    function transform(block, start, step, shift) {
        const v0 = block[start], v1 = block[start + step], v2 = block[start + step * 2], v3 = block[start + step * 3];
        const v4 = block[start + step * 4], v5 = block[start + step * 5], v6 = block[start + step * 6], v7 = block[start + step * 7];

        const z1 = (v2 + v6) * 4433, even2 = z1 - v6 * 15137, even3 = z1 + v2 * 6270;
        const even0 = (v0 + v4) * 8192, even1 = (v0 - v4) * 8192;
        const a0 = even0 + even3, a1 = even1 + even2, a2 = even1 - even2, a3 = even0 - even3;

        const z5 = (v7 + v3 + v5 + v1) * 9633;
        const za = (v7 + v1) * -7373, zb = (v5 + v3) * -20995, zc = z5 - (v7 + v3) * 16069, zd = z5 - (v5 + v1) * 3196;
        const b0 = v1 * 12299 + za + zd, b1 = v3 * 25172 + zb + zc, b2 = v5 * 16819 + zb + zd, b3 = v7 * 2446 + za + zc;

        const rounding = 1 << (shift - 1);
        block[start] = (a0 + b0 + rounding) >> shift;
        block[start + step] = (a1 + b1 + rounding) >> shift;
        block[start + step * 2] = (a2 + b2 + rounding) >> shift;
        block[start + step * 3] = (a3 + b3 + rounding) >> shift;
        block[start + step * 4] = (a3 - b3 + rounding) >> shift;
        block[start + step * 5] = (a2 - b2 + rounding) >> shift;
        block[start + step * 6] = (a1 - b1 + rounding) >> shift;
        block[start + step * 7] = (a0 - b0 + rounding) >> shift;
    }

    // Returns null if there is no usable data, or an object with the brightness at half the size of
    // the image, and the pattern numbers for the colors of each macroblock.
    function decodeSecondPass(tableData, chunks, header, first, warn) {
        if (!tableData || tableData.length === 0 || chunks.length === 0) {
            return null;
        }
        const { columns, rows, coefficientCount } = header;
        const tables = [];
        try {
            const reader = new BitReader(tableData, 1);
            while (tables.length < Math.min(tableData[0], 9)) {
                tables.push(readDctTable(reader));
            }
        } catch (e) {
            warn(DAMAGED);
            return null;
        }
        const hasTable = (index) => tables[index] && tables[index].symbols.length > 0;
        if (!hasTable(1)) {
            warn("Part of the image is missing.");
            return null;
        }

        const quantization = getQuantization(header.quality);
        const luma = new Plane(columns * 8, rows * 8);
        const patterns = [ new Int32Array(columns * rows), new Int32Array(columns * rows) ];
        const coefficients = new Int32Array(66), block = new Int16Array(64);
        const total = columns * rows;
        let count = 0;
        try {
            // Every chunk has two rows of macroblocks.
            for (let c = 0, start = 0; c < chunks.length && start < total; c++) {
                const reader = new BitReader(chunks[c], 0), end = Math.min(total, start + columns * 2);
                for (let i = start; i < end; i++) {
                    // The first pass already had the first three coefficients.
                    readCoefficients(reader, tables[1], coefficientCount, coefficients);
                    block.fill(0);
                    block[0] = first.luma.data[i];
                    for (let k = 1; k <= coefficientCount; k++) {
                        const value = k === 1 ? first.dx.data[i] : k === 2 ? first.dy.data[i] : coefficients[k - 2];
                        block[ZIGZAG[k]] = value * quantization[k];
                    }
                    for (let k = 0; k < 8; k++) {
                        transform(block, k * 8, 1, 11);
                    }
                    for (let k = 0; k < 8; k++) {
                        transform(block, k, 8, 16);
                    }
                    const output = Math.floor(i / columns) * 8 * luma.width + i % columns * 8;
                    for (let y = 0; y < 8; y++) {
                        luma.data.set(block.subarray(y * 8, y * 8 + 8), output + y * luma.width);
                    }
                    count = i + 1;
                }
                patterns.forEach((numbers, k) => {
                    if (hasTable(3 + k)) {
                        numbers.set(readValues(reader, tables[3 + k], end - start, false), start);
                    }
                });
                start = end;
            }
        } catch (e) {
            warn(DAMAGED);
        }
        if (count === 0) {
            return null;
        }
        if (count < total) {
            warn("Part of the image is missing.");
            // Use the first pass for what's missing.
            const source = getFirstLuma(first);
            for (let y = 0, p = 0; y < luma.height; y++) {
                for (let x = 0; x < luma.width; x++, p++) {
                    if ((y >> 3) * columns + (x >> 3) >= count) {
                        luma.data[p] = source.data[(y >> 1) * source.width + (x >> 1)] - 512;
                    }
                }
            }
        }
        return { luma, patterns };
    }

    // The patterns for red are relative to the ones for blue.
    function refineChroma(cb, cr, [ bluePatterns, redPatterns ], columns) {
        const book = decodeBase64(CHROMA_PATTERNS);
        const getPattern = (number) => (number < CHROMA_PATTERN_COUNT ? number * 16 : 0);
        for (let y = 0, p = 0; y < cb.height; y++) {
            for (let x = 0; x < cb.width; x++, p++) {
                const i = (y >> 2) * columns + (x >> 2), k = (y & 3) * 4 + (x & 3);
                const blue = book[getPattern(bluePatterns[i]) + k] * 4, red = book[getPattern(redPatterns[i]) + k] * 4;
                cb.data[p] = clamp(cb.data[p] - 512 + blue, 1023);
                cr.data[p] = clamp(cr.data[p] + red - blue, 1023);
            }
        }
    }

    // The table chunk starts with the number of macroblocks that have detail, for each band. Bands
    // without any don't have a data chunk.
    function addThirdPass(luma, tableData, chunks, header, warn) {
        const { columns, rows, bandRows } = header;
        const book = decodeBase64(LUMA_PATTERNS);
        const bandCount = Math.ceil(rows / bandRows);
        const reader = new BitReader(tableData, 1 + bandCount);
        try {
            const gapTable = readDctTable(reader), patternTable = readDctTable(reader);
            for (let band = 0, c = 0; band < bandCount && c < chunks.length; band++) {
                const count = tableData[1 + band];
                if (count === 0) {
                    continue;
                }
                const bandReader = new BitReader(chunks[c++], 0);
                const gaps = readValues(bandReader, gapTable, count, false);
                const patterns = readValues(bandReader, patternTable, count * 16, false);
                let index = band * bandRows * columns - 1;
                for (let i = 0; i < count; i++) {
                    index += gaps[i] + 1;
                    if (index >= rows * columns) {
                        break;
                    }
                    const start = Math.floor(index / columns) * 16 * luma.width + index % columns * 16;
                    for (let k = 0; k < 256; k++) {
                        const x = k & 15, y = k >> 4;
                        const pattern = patterns[i * 16 + (y >> 2) * 4 + (x >> 2)];
                        if (pattern < LUMA_PATTERN_COUNT) {
                            luma.data[start + y * luma.width + x] += (book[pattern * 16 + (y & 3) * 4 + (x & 3)] - 128) * 4;
                        }
                    }
                }
            }
        } catch (e) {
            warn(DAMAGED);
        }
    }

    function decodeBase64(text) {
        return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    }

    // The chunks are { header, first, secondTables, second, thirdTables, third }, where the second
    // and third are arrays.
    function decodeDct(chunks, warn) {
        const header = readDctHeader(chunks.header);
        const { width, height } = header;
        if (width === 0 || height === 0 || width > MAX_DCT_WIDTH || height > MAX_DCT_HEIGHT) {
            throw new Error("Invalid image size: " + width + " x " + height);
        }
        if ((header.bandRows !== 1 && header.bandRows !== 2) || header.coefficientCount > 63) {
            throw new Error("Unsupported image parameters.");
        }

        const first = decodeFirstPass(chunks.first, header, warn);
        const second = decodeSecondPass(chunks.secondTables, chunks.second, header, first, warn);
        let luma, cb = getFirstChroma(first.cb), cr = getFirstChroma(first.cr);
        if (second) {
            luma = second.luma.doubleWidth().doubleHeight();
            luma.data.forEach((value, i, data) => {
                data[i] = value + 512;
            });
            refineChroma(cb, cr, second.patterns, header.columns);
            cb = cb.doubleWidth().doubleWidth().doubleHeight().doubleHeight();
            cr = cr.doubleWidth().doubleWidth().doubleHeight().doubleHeight();
            if (chunks.thirdTables && chunks.third.length > 0) {
                addThirdPass(luma, chunks.thirdTables, chunks.third, header, warn);
            }
        } else {
            luma = getFirstLuma(first).enlarge();
            cb = cb.enlarge();
            cr = cr.enlarge();
        }

        const image = new ImageData(width, height), pixels = image.data;
        for (let y = 0, p = 0; y < height; y++) {
            for (let x = 0; x < width; x++, p += 4) {
                const i = y * luma.width + x;
                const value = luma.data[i], blue = clamp(cb.data[i], 1023) - 512, red = clamp(cr.data[i], 1023) - 512;
                pixels[p] = (value + ((22970 * red + 8192) >> 14)) >> 2;
                pixels[p + 1] = (value + ((-5638 * blue + 8192) >> 14) + ((-2926 * red + 2048) >> 12)) >> 2;
                pixels[p + 2] = (value + ((7258 * blue + 2048) >> 12)) >> 2;
                pixels[p + 3] = 255;
            }
        }
        return image;
    }

    return { ArtPhoto, readGraphicHeader, readPalette, readColorKey, decodeGraphic, readDctHeader, decodeDct };
})();
