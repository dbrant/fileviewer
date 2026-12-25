/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 OpenEXR images, which have numbers with a high range for each pixel: https://openexr.com/en/latest/OpenEXRFileLayout.html
 A file can have several parts, and each part can have several layers, whose channels start with the name of the layer.
 */

const EXR_COMPRESSION = [ "None", "RLE", "ZIP, single lines", "ZIP, 16 lines", "PIZ (wavelets)", "PXR24", "B44", "B44A", "DWAA", "DWAB" ];
const EXR_BLOCK_LINES = [ 1, 1, 1, 16, 32, 16, 32, 32, 32, 256 ];
const EXR_PIXEL_TYPES = [ "32-bit integer", "16-bit float", "32-bit float" ];
const EXR_UINT = 0, EXR_HALF = 1;
const EXR_LINE_ORDERS = [ "Top to bottom", "Bottom to top", "Random" ];
const EXR_FLAGS = { 0x200: "tiles", 0x400: "long names", 0x800: "deep data", 0x1000: "several parts" };
const EXR_FLAG_TILES = 0x200, EXR_FLAG_PARTS = 0x1000;
const EXR_REC709 = [ 0.64, 0.33, 0.3, 0.6, 0.15, 0.06, 0.3127, 0.329 ];
const EXR_MAX_PIXELS = 1 << 27;

function parseExr(reader) {
    const results = new ResultNode("EXR structure");
    try {
        const flags = reader.uintLeAt(4) & 0xFFFFFF00, hasParts = (flags & EXR_FLAG_PARTS) !== 0, header = results.add("Header"), parts = [];
        header.add("Version", reader.byteAt(4));
        header.add("Flags", describeFlags(flags, EXR_FLAGS));
        let position = 8;
        do {
            const part = exrReadHeader(reader, position);
            position = part.end;
            parts.push(part);
        } while (hasParts && reader.byteAt(position) !== 0);
        position += hasParts ? 1 : 0;

        const pages = [];
        parts.forEach((part, index) => {
            const { attributes } = part, name = part.get("name"), node = hasParts ? results.add("Part " + (index + 1), name) : results;
            const list = node.add("Attributes", attributes.length);
            attributes.forEach((attribute) => exrAddAttribute(list, attribute, reader));
            part.isTiled = (flags & EXR_FLAG_TILES) !== 0 || part.get("type") === "tiledimage" || part.get("type") === "deeptile";
            part.isDeep = /^deep/.test(part.get("type") || "");
            part.hasNumbers = hasParts;
            part.offsets = position;
            const box = part.get("dataWindow"), blockLines = EXR_BLOCK_LINES[part.get("compression")] || 1;
            let count = part.get("chunkCount");
            if (count === undefined) {
                count = part.isTiled ? exrCountTiles(part) : Math.ceil((box[3] - box[1] + 1) / blockLines);
            }
            part.chunkCount = count;
            position += count * 8;
            const layers = exrGetLayers(part.get("channels"));
            node.add("Size", (box[2] - box[0] + 1) + " × " + (box[3] - box[1] + 1));
            node.add(part.isTiled ? "Tiles" : "Blocks", count);
            layers.forEach((channels, layer) => pages.push({ part, layer, channels, name: [ name, layer ].filter(Boolean).join(", ") || "Image" }));
        });

        const preview = parts[0].get("preview");
        if (preview) {
            reader.setFallbackContent(() => ({ type: "bitmap", imageData: exrReadPreview(preview) }));
        }
        // Layers of a part are decoded together.
        const cache = { part: null, planes: null };
        const getPage = (i) => {
            const { part, channels } = pages[i];
            if (cache.part !== part) {
                cache.planes = new ExrDecoder(reader, part).decode();
                cache.part = part;
            }
            return exrRender(part, channels, cache.planes);
        };
        try {
            const first = getPage(0);
            reader.setContent(pages.length === 1 ? { type: "bitmap", imageData: first } : { pageCount: pages.length, getPage, pageLabel: "Layer", getPageName: (i) => pages[i].name });
        } catch (e) {
            reader.addWarning("The image can't be shown: " + e.message);
        }
    } catch (e) {
        reader.addWarning("Error while reading EXR: " + e);
    }
    return results;
}

function exrReadText(reader, position) {
    const end = reader.indexOf([ 0 ], position, position + 256);
    if (end < 0) {
        throw new Error("The header is damaged.");
    }
    return reader.getStringAt(position, end - position, "utf-8");
}

function exrReadHeader(reader, position) {
    const attributes = [];
    while (reader.byteAt(position) !== 0) {
        const name = exrReadText(reader, position);
        position += name.length + 1;
        const type = exrReadText(reader, position);
        position += type.length + 1;
        const size = reader.uintLeAt(position);
        position += 4;
        if (position + size > reader.length()) {
            throw new Error("The file is truncated.");
        }
        attributes.push({ name, type, value: exrReadValue(reader.subReader(position, size), type), position, size });
        position += size;
    }
    const get = (name) => (attributes.find((attribute) => attribute.name === name) || {}).value;
    if (!Array.isArray(get("channels")) || !Array.isArray(get("dataWindow"))) {
        throw new Error("Required attributes are missing.");
    }
    return { attributes, get, end: position + 1 };
}

function exrReadValue(data, type) {
    const list = (size, read) => Array.from({ length: Math.min(64, Math.floor(data.length() / size)) }, (_, i) => read(i * size));
    const floats = () => list(4, (p) => Number(data.floatLeAt(p).toPrecision(7)));
    switch (type) {
        case "string":
            return data.length() > 0 ? decodeText(data.bytesAt(0)) : "";
        case "stringvector": {
            const result = [];
            for (let p = 0; p + 4 <= data.length(); p += 4 + data.uintLeAt(p)) {
                result.push(data.getStringAt(p + 4, data.uintLeAt(p), "utf-8"));
            }
            return result;
        }
        case "int":
            return data.intLeAt(0);
        case "float":
            return floats()[0];
        case "double":
            return data.doubleLeAt(0);
        case "rational":
            return data.intLeAt(0) + "/" + data.uintLeAt(4);
        case "compression": case "lineOrder": case "envmap": case "deepImageState":
            return data.byteAt(0);
        case "box2i": case "v2i": case "v3i":
            return list(4, (p) => data.intLeAt(p));
        case "box2f": case "v2f": case "v3f": case "m33f": case "m44f": case "chromaticities":
            return floats();
        case "v2d": case "v3d": case "m33d": case "m44d":
            return list(8, (p) => data.doubleLeAt(p));
        case "tiledesc":
            return { width: data.uintLeAt(0), height: data.uintLeAt(4), levels: data.byteAt(8) & 15, rounding: data.byteAt(8) >> 4 };
        case "timecode":
            return [ 24, 16, 8, 0 ].map((shift) => (data.uintLeAt(0) >> shift & (shift === 0 || shift === 24 ? 0x3F : 0x7F)).toString(16).padStart(2, "0")).join(":");
        case "chlist": {
            const channels = [];
            for (let p = 0; data.byteAt(p) !== 0;) {
                const name = exrReadText(data, p);
                p += name.length + 1;
                channels.push({ name, type: data.uintLeAt(p), isLinear: data.byteAt(p + 4) !== 0, stepX: Math.max(1, data.intLeAt(p + 8)), stepY: Math.max(1, data.intLeAt(p + 12)) });
                p += 16;
            }
            return channels;
        }
        case "preview":
            return { width: data.uintLeAt(0), height: data.uintLeAt(4), data: data.subReader(8, data.length() - 8) };
    }
    return undefined;
}

function exrReadPreview({ width, height, data }) {
    const imageData = new ImageData(width, height);
    imageData.data.set(data.bytesAt(0, width * height * 4));
    return imageData;
}

function exrAddAttribute(list, { name, type, value }, reader) {
    if (type === "chlist") {
        const node = list.add(name, value.length);
        value.forEach((channel) => node.add(channel.name, describeEnum(channel.type, EXR_PIXEL_TYPES) + (channel.stepX > 1 || channel.stepY > 1 ? ", one for " + channel.stepX + " × " + channel.stepY + " pixels" : "")));
    } else if (type === "compression") {
        list.add(name, describeEnum(value, EXR_COMPRESSION));
    } else if (type === "lineOrder") {
        list.add(name, describeEnum(value, EXR_LINE_ORDERS));
    } else if (type === "envmap") {
        list.add(name, describeEnum(value, [ "Latitude and longitude", "Cube" ]));
    } else if (type === "tiledesc") {
        list.add(name, value.width + " × " + value.height + ", " + describeEnum(value.levels, [ "one level", "several levels", "several levels for each direction" ]));
    } else if (type === "preview") {
        if (value.width > 0 && value.height > 0 && value.width * value.height * 4 <= value.data.length()) {
            addDecodedImage(list, name, exrReadPreview(value));
        }
    } else {
        list.add(name, Array.isArray(value) ? value.join(", ") : value === undefined ? "(" + type + ")" : value);
    }
}

function exrCountTiles(part) {
    const { width, height, levels, rounding } = part.get("tiles"), box = part.get("dataWindow"), fullWidth = box[2] - box[0] + 1, fullHeight = box[3] - box[1] + 1;
    const getSize = (size, level) => Math.max(1, rounding === 1 ? Math.ceil(size / 2 ** level) : Math.floor(size / 2 ** level)), count = (size) => (rounding === 1 ? Math.ceil(Math.log2(size)) : Math.floor(Math.log2(size))) + 1;
    const tiles = (x, y) => Math.ceil(getSize(fullWidth, x) / width) * Math.ceil(getSize(fullHeight, y) / height);
    let total = 0;
    if (levels === 0) {
        return tiles(0, 0);
    }
    if (levels === 1) {
        for (let i = 0; i < count(Math.max(fullWidth, fullHeight)); i++) {
            total += tiles(i, i);
        }
        return total;
    }
    for (let y = 0; y < count(fullHeight); y++) {
        for (let x = 0; x < count(fullWidth); x++) {
            total += tiles(x, y);
        }
    }
    return total;
}

// Returns a map from the names of the layers to their channels. Common channels are listed under their type.
function exrGetLayers(channels) {
    const layers = new Map();
    channels.forEach((channel, index) => {
        const dot = channel.name.lastIndexOf("."), layer = channel.name.substring(0, Math.max(0, dot)), type = channel.name.substring(dot + 1);
        if (!layers.has(layer)) {
            layers.set(layer, []);
        }
        layers.get(layer).push({ type, index });
    });
    return layers;
}

// Returns the numbers of 16-bit floats with the given bits.
let exrHalfTable = null;

function exrGetHalfTable() {
    if (!exrHalfTable) {
        exrHalfTable = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) {
            const exponent = i >> 10 & 31, mantissa = i & 1023, value = exponent === 0 ? mantissa * 2 ** -24 : exponent === 31 ? mantissa ? NaN : Infinity : (1 + mantissa / 1024) * 2 ** (exponent - 15);
            exrHalfTable[i] = i & 0x8000 ? -value : value;
        }
    }
    return exrHalfTable;
}

// Decodes all channels of a part into arrays of numbers.
class ExrDecoder {

    constructor(reader, part) {
        this.reader = reader;
        this.part = part;
        this.channels = part.get("channels");
        this.compression = part.get("compression");
        const [ left, top, right, bottom ] = part.get("dataWindow");
        Object.assign(this, { left, top, width: right - left + 1, height: bottom - top + 1 });
        if (!(this.width > 0 && this.height > 0) || this.width * this.height * this.channels.length > EXR_MAX_PIXELS * 4 || this.width * this.height > EXR_MAX_PIXELS) {
            throw new Error("The size of the image is invalid.");
        }
        if (this.compression > 7) {
            throw new Error("This type of compression isn't supported.");
        }
        this.isComplete = true;
    }

    decode() {
        const { reader, part } = this;
        // Channels with fewer pixels have arrays of their own size.
        this.planes = this.channels.map(({ stepX, stepY }) => {
            const width = Math.ceil(this.width / stepX), height = Math.ceil(this.height / stepY);
            return { width, height, stepX, stepY, data: new Float32Array(width * height) };
        });
        this.half = exrGetHalfTable();
        for (let i = 0; i < part.chunkCount; i++) {
            try {
                const start = reader.ulongLeAt(part.offsets + i * 8) + (part.hasNumbers ? 4 : 0);
                if (part.isDeep) {
                    this.decodeDeepBlock(start);
                } else if (part.isTiled) {
                    this.decodeTile(start);
                } else {
                    const y = reader.intLeAt(start), lines = Math.min(EXR_BLOCK_LINES[this.compression], this.top + this.height - y);
                    this.decodeBlock(start + 8, reader.uintLeAt(start + 4), this.left, y, this.width, lines);
                }
            } catch (e) {
                this.isComplete = false;
            }
        }
        if (!this.isComplete) {
            reader.addWarning("Parts of the image are damaged or missing.");
        }
        return this.planes;
    }

    decodeTile(start) {
        const { reader, part } = this, { width, height } = part.get("tiles"), [ tileX, tileY, levelX, levelY ] = [ 0, 4, 8, 12 ].map((offset) => reader.intLeAt(start + offset));
        if (levelX === 0 && levelY === 0) {
            const x = tileX * width, y = tileY * height;
            this.decodeBlock(start + 20, reader.uintLeAt(start + 16), this.left + x, this.top + y, Math.min(width, this.width - x), Math.min(height, this.height - y));
        }
    }

    // Counts the coordinates within a range that are divisible by the step.
    countSteps(start, size, step) {
        return Math.floor((start + size - 1) / step) - Math.ceil(start / step) + 1;
    }

    decodeBlock(position, size, left, top, width, height) {
        if (position + size > this.reader.length() || width <= 0 || height <= 0) {
            throw new Error("The block is outside of the file.");
        }
        const { channels, planes, half } = this;
        // The number of columns and lines of each channel in this block
        const parts = channels.map(({ type, stepX, stepY, isLinear }) => ({ type, isLinear, stepY, width: this.countSteps(left, width, stepX), height: this.countSteps(top, height, stepY), size: type === EXR_HALF ? 2 : 4 }));
        const total = parts.reduce((sum, part) => sum + part.width * part.height * part.size, 0), input = this.reader.bytesAt(position, size), data = this.decompress(input, total, parts, top, height);
        const view = new DataView(data.buffer, data.byteOffset, data.length);
        let offset = 0;
        for (let y = top; y < top + height; y++) {
            parts.forEach((part, i) => {
                const { stepX, stepY } = channels[i], plane = planes[i];
                if (y % stepY !== 0) {
                    return;
                }
                let to = Math.floor((y - this.top) / stepY) * plane.width + Math.floor((left - this.left) / stepX);
                for (let x = 0; x < part.width; x++, offset += part.size) {
                    plane.data[to++] = part.type === EXR_HALF ? half[view.getUint16(offset, true)] : part.type === EXR_UINT ? view.getUint32(offset, true) : view.getFloat32(offset, true);
                }
            });
        }
    }

    decompress(input, size, parts, top, height) {
        if (this.compression === 0 || input.length >= size) {
            return input;
        }
        switch (this.compression) {
            case 1:
                return exrRestoreBytes(exrUnpackRuns(input, size));
            case 2: case 3:
                return exrRestoreBytes(inflate(input, { size }).data);
            case 4:
                return exrUnpackPiz(input, size, parts, top, height);
            case 5:
                return exrUnpackPxr24(inflate(input, { size }).data, size, parts, top, height);
        }
        return exrUnpackB44(input, size, parts, top, height, this.half);
    }

    // In deep images, pixels have any number of samples with different distances, which are combined here.
    decodeDeepBlock(start) {
        const { reader, part, channels, planes, width } = this;
        if (part.isTiled || this.compression > 2) {
            throw new Error("This kind of deep image isn't supported.");
        }
        const y = reader.intLeAt(start) - this.top, tableSize = reader.ulongLeAt(start + 4), packedSize = reader.ulongLeAt(start + 12), size = reader.ulongLeAt(start + 20);
        const unpack = (position, packed, unpacked) => {
            const input = reader.bytesAt(position, packed);
            return input.length >= unpacked ? input : exrRestoreBytes(this.compression === 1 ? exrUnpackRuns(input, unpacked) : inflate(input, { size: unpacked }).data);
        };
        const table = new DataReader(unpack(start + 28, tableSize, width * 4)), data = new DataReader(unpack(start + 28 + tableSize, packedSize, size)), total = table.uintLeAt((width - 1) * 4), offsets = [];
        channels.reduce((offset, { type }) => {
            offsets.push(offset);
            return offset + total * (type === EXR_HALF ? 2 : 4);
        }, 0);
        const read = (channel, i) => {
            const { type } = channels[channel], offset = offsets[channel];
            return type === EXR_HALF ? this.half[data.ushortLeAt(offset + i * 2)] : type === EXR_UINT ? data.uintLeAt(offset + i * 4) : data.floatLeAt(offset + i * 4);
        };
        const alpha = channels.findIndex(({ name }) => name === "A"), depth = channels.findIndex(({ name }) => name === "Z");
        for (let x = 0, first = 0; x < width; x++) {
            const end = table.uintLeAt(x * 4), samples = Array.from({ length: end - first }, (_, i) => first + i), to = y * width + x;
            first = end;
            if (depth >= 0 && samples.length > 1) {
                samples.sort((a, b) => read(depth, a) - read(depth, b));
            }
            let visible = 1;
            samples.forEach((sample, i) => {
                channels.forEach((channel, k) => {
                    if (k === depth) {
                        planes[k].data[to] = i === 0 ? read(k, sample) : planes[k].data[to];
                    } else {
                        planes[k].data[to] += read(k, sample) * visible;
                    }
                });
                visible *= alpha >= 0 ? 1 - Math.min(1, read(alpha, sample)) : 0;
            });
        }
    }
}

function exrUnpackRuns(input, size) {
    const output = new Uint8Array(size);
    for (let from = 0, to = 0; from < input.length && to < size;) {
        const count = input[from++] << 24 >> 24;
        if (count < 0) {
            output.set(input.subarray(from, from + Math.min(-count, size - to)), to);
            from -= count;
            to -= count;
        } else {
            output.fill(input[from++], to, to + count + 1);
            to += count + 1;
        }
    }
    return output;
}

// Bytes are stored as differences, and all lower bytes come before the upper ones.
function exrRestoreBytes(data) {
    const output = new Uint8Array(data.length), middle = (data.length + 1) >> 1;
    let value = data[0];
    output[0] = value;
    for (let i = 1; i < data.length; i++) {
        value = value + data[i] - 128 & 0xFF;
        output[i < middle ? i * 2 : (i - middle) * 2 + 1] = value;
    }
    return output;
}

// Calls a function for the lines of all channels, in the order in which they are stored.
function exrForEachLine(parts, top, height, callback) {
    const lines = parts.map(() => 0);
    let offset = 0;
    for (let y = top; y < top + height; y++) {
        parts.forEach((part, i) => {
            if (y % part.stepY === 0) {
                callback(i, lines[i]++, offset);
                offset += part.width * part.size;
            }
        });
    }
}

// The bytes of each line are stored by their significance, as differences between pixels. Floats have only 24 bits.
function exrUnpackPxr24(input, size, parts, top, height) {
    const output = new Uint8Array(size), view = new DataView(output.buffer);
    let from = 0;
    exrForEachLine(parts, top, height, (i, line, offset) => {
        const { type, width } = parts[i], count = type === EXR_HALF ? 2 : type === EXR_UINT ? 4 : 3;
        for (let x = 0, value = 0; x < width; x++) {
            let difference = 0;
            for (let k = 0; k < count; k++) {
                difference = difference << 8 | input[from + k * width + x];
            }
            value = value + (count === 3 ? difference << 8 : difference) | 0;
            if (count === 2) {
                view.setUint16(offset + x * 2, value & 0xFFFF, true);
            } else {
                view.setInt32(offset + x * 4, value, true);
            }
        }
        from += count * width;
    });
    return output;
}

// Blocks of 4 × 4 pixels, each as one number and 15 differences with 6 bits
function exrUnpackB44(input, size, parts, top, height, half) {
    const output = new Uint8Array(size), view = new DataView(output.buffer), block = new Int32Array(16);
    let from = 0;
    const planes = parts.map(({ type, isLinear, width, height: rows, size: pixelSize }) => {
        if (type !== EXR_HALF) {
            const bytes = input.subarray(from, from + width * rows * pixelSize);
            from += bytes.length;
            return bytes;
        }
        const values = new Uint16Array(width * rows);
        for (let y = 0; y < rows; y += 4) {
            for (let x = 0; x < width; x += 4) {
                const b = input.subarray(from, from + 14);
                block[0] = b[0] << 8 | b[1];
                if (b[2] >= 13 << 2) {
                    block.fill(block[0]);
                    from += 3;
                } else {
                    const shift = b[2] >> 2, bias = 0x20 << shift, bits = [ b[2] << 4 | b[3] >> 4, b[3] << 2 | b[4] >> 6, b[4], b[5] >> 2, b[5] << 4 | b[6] >> 4, b[6] << 2 | b[7] >> 6, b[7], b[8] >> 2, b[8] << 4 | b[9] >> 4, b[9] << 2 | b[10] >> 6, b[10],
                        b[11] >> 2, b[11] << 4 | b[12] >> 4, b[12] << 2 | b[13] >> 6, b[13] ];
                    // The first column goes down, and the others go right.
                    for (let row = 1; row < 4; row++) {
                        block[row * 4] = block[row * 4 - 4] + ((bits[row - 1] & 0x3F) << shift) - bias & 0xFFFF;
                    }
                    for (let column = 1; column < 4; column++) {
                        for (let row = 0; row < 4; row++) {
                            block[row * 4 + column] = block[row * 4 + column - 1] + ((bits[column * 4 - 1 + row] & 0x3F) << shift) - bias & 0xFFFF;
                        }
                    }
                    from += 14;
                }
                for (let i = 0; i < 16; i++) {
                    const column = x + (i & 3), row = y + (i >> 2);
                    if (column < width && row < rows) {
                        const value = block[i] & 0x8000 ? block[i] & 0x7FFF : ~block[i] & 0xFFFF;
                        values[row * width + column] = isLinear ? exrFindHalf(half, half[value] > 0 && half[value] < Infinity ? Math.log(half[value]) * 8 : 0) : value;
                    }
                }
            }
        }
        return new Uint8Array(values.buffer);
    });
    exrForEachLine(parts, top, height, (i, line, offset) => {
        const rowSize = parts[i].width * parts[i].size;
        output.set(planes[i].subarray(line * rowSize, (line + 1) * rowSize), offset);
    });
    return new Uint8Array(view.buffer);
}

// Returns the bits of the 16-bit float that is closest to a number.
function exrFindHalf(half, value) {
    if (value < 0) {
        return exrFindHalf(half, -value) | 0x8000;
    }
    let low = 0, high = 0x7BFF;
    while (low < high) {
        const middle = low + high + 1 >> 1;
        if (half[middle] <= value) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }
    return low < 0x7BFF && half[low + 1] - value < value - half[low] ? low + 1 : low;
}

// Huffman codes of numbers with 16 bits, which are the result of a wavelet transformation
function exrUnpackPiz(input, size, parts, top, height) {
    const reader = new DataReader(input), first = reader.ushortLeAt(0), last = reader.ushortLeAt(2), used = [], count = size >> 1;
    let position = 4;
    // Only the values that occur have a number.
    const bitmap = new Uint8Array(8192);
    if (first <= last && last < 8192) {
        bitmap.set(reader.bytesAt(position, last - first + 1), first);
        position += last - first + 1;
    }
    for (let i = 0; i < 65536; i++) {
        if (i === 0 || bitmap[i >> 3] >> (i & 7) & 1) {
            used.push(i);
        }
    }
    const values = exrDecodeHuffman(reader.subReader(position + 4, reader.uintLeAt(position)), count), output = new Uint8Array(size), result = new Uint16Array(output.buffer), starts = [];
    parts.reduce((start, { width, height: rows, size: pixelSize }) => {
        const words = pixelSize >> 1;
        starts.push(start);
        for (let i = 0; i < words; i++) {
            exrUndoWavelet(values, start + i, width, words, rows, width * words, used.length - 1);
        }
        return start + width * rows * words;
    }, 0);
    exrForEachLine(parts, top, height, (i, line, offset) => {
        const words = parts[i].width * parts[i].size >> 1, from = starts[i] + line * words;
        for (let x = 0; x < words; x++) {
            result[(offset >> 1) + x] = used[values[from + x]];
        }
    });
    return output;
}

function exrDecodeHuffman(reader, count) {
    const output = new Uint16Array(count), firstSymbol = reader.uintLeAt(0), lastSymbol = reader.uintLeAt(4), bitCount = reader.uintLeAt(12);
    if (lastSymbol > 65536 || firstSymbol > lastSymbol) {
        throw new Error("The compressed data is damaged.");
    }
    const input = reader.bytesAt(20);
    let position = 0;
    const readBits = (n) => {
        let value = 0;
        for (; n > 0; n--, position++) {
            value = value << 1 | input[position >> 3] >> 7 - (position & 7) & 1;
        }
        return value;
    };
    // The length of the code of each symbol. Some values stand for a number of symbols that don't occur.
    const lengths = new Uint8Array(65537), counts = new Array(60).fill(0), starts = new Array(60).fill(0), indexes = new Array(60).fill(0);
    for (let symbol = firstSymbol; symbol <= lastSymbol; symbol++) {
        const length = readBits(6);
        if (length >= 59) {
            symbol += length === 63 ? readBits(8) + 6 - 1 : length - 59 + 2 - 1;
        } else {
            lengths[symbol] = length;
            counts[length]++;
        }
    }
    // Longer codes have lower values.
    for (let length = 58, code = 0; length > 0; length--) {
        starts[length] = code;
        code = Math.floor((code + counts[length]) / 2);
    }
    for (let length = 1, index = 0; length < 59; length++) {
        indexes[length] = index;
        index += counts[length];
    }
    const symbols = new Uint32Array(65537), next = indexes.slice();
    for (let symbol = firstSymbol; symbol <= lastSymbol; symbol++) {
        if (lengths[symbol] > 0) {
            symbols[next[lengths[symbol]]++] = symbol;
        }
    }
    // Short codes are looked up at once.
    const TABLE_BITS = 13, table = new Uint32Array(1 << TABLE_BITS);
    for (let length = 1; length <= TABLE_BITS; length++) {
        for (let i = 0; i < counts[length]; i++) {
            const start = (starts[length] + i) * 2 ** (TABLE_BITS - length);
            table.fill(symbols[indexes[length] + i] * 64 + length, start, start + 2 ** (TABLE_BITS - length));
        }
    }

    position = Math.ceil(position / 8) * 8;
    const end = position + bitCount;
    for (let to = 0; to < count && position < end;) {
        const byte = position >> 3, window = (input[byte] << 16 | input[byte + 1] << 8 | input[byte + 2]) >> 24 - TABLE_BITS - (position & 7) & (1 << TABLE_BITS) - 1, entry = table[window];
        let symbol = -1;
        if (entry !== 0) {
            symbol = entry >>> 6;
            position += entry & 63;
        } else {
            let code = window, length = TABLE_BITS;
            position += TABLE_BITS;
            while (length < 58) {
                code = code * 2 + (input[position >> 3] >> 7 - (position & 7) & 1);
                position++;
                length++;
                if (code >= starts[length] && code - starts[length] < counts[length]) {
                    symbol = symbols[indexes[length] + code - starts[length]];
                    break;
                }
            }
            if (symbol < 0) {
                throw new Error("The compressed data is damaged.");
            }
        }
        if (symbol === lastSymbol) {
            // The previous value is repeated.
            const repeat = readBits(8);
            output.fill(output[to - 1], to, to + repeat);
            to += repeat;
        } else {
            output[to++] = symbol;
        }
    }
    return output;
}

function exrUndoWavelet(data, start, width, stepX, height, stepY, maximum) {
    const isShort = maximum < 1 << 14;
    let a = 0, b = 0;
    const undo = (low, high) => {
        if (isShort) {
            const difference = high << 16 >> 16;
            a = (low << 16 >> 16) + (difference & 1) + (difference >> 1);
            b = a - difference;
        } else {
            b = low - (high >> 1) & 0xFFFF;
            a = high + b - 0x8000 & 0xFFFF;
        }
    };
    let size = 1;
    while (size * 2 <= Math.min(width, height)) {
        size *= 2;
    }
    for (let half = size >> 1; half >= 1; size = half, half >>= 1) {
        const right = stepX * half, down = stepY * half;
        let y = 0;
        for (; y + size <= height; y += size) {
            let x = 0, p = start + y * stepY;
            for (; x + size <= width; x += size, p += stepX * size) {
                undo(data[p], data[p + down]);
                const top = a, bottom = b;
                undo(data[p + right], data[p + down + right]);
                const topRight = a, bottomRight = b;
                undo(top, topRight);
                data[p] = a;
                data[p + right] = b;
                undo(bottom, bottomRight);
                data[p + down] = a;
                data[p + down + right] = b;
            }
            if (width & half) {
                undo(data[p], data[p + down]);
                data[p] = a;
                data[p + down] = b;
            }
        }
        if (height & half) {
            for (let x = 0, p = start + y * stepY; x + size <= width; x += size, p += stepX * size) {
                undo(data[p], data[p + right]);
                data[p] = a;
                data[p + right] = b;
            }
        }
    }
}

// Returns the matrix that turns colors with the given primaries into XYZ.
function exrGetColorMatrix([ redX, redY, greenX, greenY, blueX, blueY, whiteX, whiteY ]) {
    const columns = [ [ redX, redY ], [ greenX, greenY ], [ blueX, blueY ] ].map(([ x, y ]) => [ x / y, 1, (1 - x - y) / y ]), white = [ whiteX / whiteY, 1, (1 - whiteX - whiteY) / whiteY ];
    const matrix = [ 0, 1, 2 ].map((row) => columns.map((column) => column[row])), inverse = exrInvertMatrix(matrix), factors = inverse.map((row) => row.reduce((sum, value, i) => sum + value * white[i], 0));
    return matrix.map((row) => row.map((value, i) => value * factors[i]));
}

function exrInvertMatrix([ [ a, b, c ], [ d, e, f ], [ g, h, i ] ]) {
    const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    return [ [ e * i - f * h, c * h - b * i, b * f - c * e ], [ f * g - d * i, a * i - c * g, c * d - a * f ], [ d * h - e * g, b * g - a * h, a * e - b * d ] ].map((row) => row.map((value) => value / determinant));
}

function exrRender(part, channels, planes) {
    const box = part.get("dataWindow"), width = box[2] - box[0] + 1, height = box[3] - box[1] + 1, imageData = new ImageData(width, height), { data } = imageData;
    const find = (...names) => {
        const channel = channels.find(({ type }) => names.includes(type.toUpperCase()));
        return channel ? planes[channel.index] : null;
    };
    const primaries = part.get("chromaticities") || EXR_REC709, source = exrGetColorMatrix(primaries), alpha = find("A"), depth = channels.length === 1 && channels[0].type === "Z" ? planes[channels[0].index] : null;
    const at = (plane, x, y) => plane.data[Math.floor(y / plane.stepY) * plane.width + Math.floor(x / plane.stepX)];
    let red = find("R", "RED", "X"), green = find("G", "GREEN", "Y"), blue = find("B", "BLUE", "Z"), convert = null;
    const luma = find("Y"), redDifference = find("RY"), blueDifference = find("BY");
    if (luma && redDifference && blueDifference) {
        // Brightness, and two color channels that normally have half the size
        const [ , weights ] = source;
        convert = (color, x, y) => {
            const brightness = at(luma, x, y);
            color[0] = (at(redDifference, x, y) + 1) * brightness;
            color[2] = (at(blueDifference, x, y) + 1) * brightness;
            color[1] = (brightness - color[0] * weights[0] - color[2] * weights[2]) / weights[1];
        };
    } else if (!red || !green || !blue) {
        red = green = blue = depth || luma || red || green || blue || planes[(channels.find(({ type }) => type !== "A") || channels[0]).index];
    }
    // Distances are scaled to what is visible.
    let scale = 1;
    if (depth) {
        const limit = depth.data.reduce((max, value) => Number.isFinite(value) && value < 1e10 ? Math.max(max, value) : max, 0);
        scale = limit > 0 ? 1 / limit : 1;
    }
    const isStandard = primaries.every((value, i) => Math.abs(value - EXR_REC709[i]) < 0.002), target = exrInvertMatrix(exrGetColorMatrix(EXR_REC709)), matrix = target.map((row) => [ 0, 1, 2 ].map((column) => row.reduce((sum, value, i) => sum + value * source[i][column], 0)));
    // Values from 0 to 1 are converted with a table.
    const table = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(255 * (i / 4096 <= 0.0031308 ? i / 4096 * 12.92 : 1.055 * (i / 4096) ** (1 / 2.4) - 0.055)));
    const encode = (value) => value >= 1 ? 255 : value <= 0 || Number.isNaN(value) ? 0 : value < 0.02 ? Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)) : table[Math.round(value * 4096)];
    const color = [ 0, 0, 0 ];
    for (let y = 0, i = 0; y < height; y++) {
        for (let x = 0; x < width; x++, i += 4) {
            if (convert) {
                convert(color, x, y);
            } else {
                color[0] = at(red, x, y) * scale;
                color[1] = at(green, x, y) * scale;
                color[2] = at(blue, x, y) * scale;
            }
            if (!isStandard) {
                const [ r, g, b ] = color;
                for (let k = 0; k < 3; k++) {
                    color[k] = matrix[k][0] * r + matrix[k][1] * g + matrix[k][2] * b;
                }
            }
            // Colors are already multiplied with their opacity.
            const opacity = alpha ? Math.max(0, Math.min(1, at(alpha, x, y))) : 1, factor = opacity > 0 ? 1 / opacity : 1;
            data[i] = encode(color[0] * factor);
            data[i + 1] = encode(color[1] * factor);
            data[i + 2] = encode(color[2] * factor);
            data[i + 3] = Math.round(opacity * 255);
        }
    }
    return imageData;
}
