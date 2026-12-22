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
 An MNG file is less a picture than a program for drawing a series of frames. It contains images
 (PNG, JNG, images of a single color, and changes to earlier images), stores them as numbered
 objects, and then places, moves, clips, magnifies, pastes, and shows them, in loops if need be.

 MngPlayer runs the program just once, without decoding anything. The result is a list of drawing
 operations, and which of them make up each frame. The images are only descriptions of how to get
 their pixels, and never change: modifying an object gives it a new image that refers to the
 previous one. So any frame can be drawn at any time, by repeating the operations since the last
 time that the whole canvas was known.

 Where the specification leaves details to the viewer, this follows libmng, the reference
 implementation:

 - A frame is complete whenever the viewer would wait for a delay that isn't zero.
 - Infinite loops run once.

 Unlike in libmng, the background of the BACK chunk is used even if it's only advisory. Without
 that chunk, the background is transparent. Colors are corrected for a display gamma of 2.2.
 */

const MNG_MAX_PIXELS = 1 << 27;
const MNG_MAX_SAMPLES = 1 << 28;
const MNG_MAX_MAGNIFIED_SIZE = 1 << 20;

// Limits on the length of the program, since loops can make it endless
const MNG_MAX_CHUNKS = 1000000;
const MNG_MAX_STEPS = 5000000;
const MNG_MAX_OPERATIONS = 500000;
const MNG_MAX_FRAMES = 10000;

// How much memory to use for decoded images, in bytes: for the ones used last, and for some of
// those that others depend on
const MNG_CACHE_SIZE = 1 << 27;
const MNG_MAX_PINNED_SIZE = 1 << 26;

// How much memory to use for copies of the canvas
const MNG_MAX_SNAPSHOT_SIZE = 1 << 26;

const MNG_INFINITE = 0x7FFFFFFF;
const MNG_SRGB_GAMMA = 0.45455;

// The starting column and row, and the column and row spacing, of each pass of interlaced images
const MNG_ADAM7_PASSES = [ [ 0, 0, 8, 8 ], [ 4, 0, 8, 8 ], [ 0, 4, 4, 8 ], [ 2, 0, 4, 4 ], [ 0, 2, 2, 4 ], [ 1, 0, 2, 2 ], [ 0, 1, 1, 2 ] ];

// Returns the chunks as { type, offset, length }. If the last one is truncated, it's included
// only if part of it is useful.
function mngReadChunks(reader) {
    const chunks = [];
    let position = 8;
    while (position + 12 <= reader.length()) {
        const length = reader.uintBeAt(position), type = reader.getAsciiStringAt(position + 4, 4), offset = position + 8;
        if (!/^[A-Za-z]{4}$/.test(type)) {
            reader.addWarning("Invalid chunk type at offset " + position + ".");
            break;
        }
        if (offset + length + 4 > reader.length()) {
            reader.addWarning("The " + type + " chunk is truncated.");
            if ([ "IDAT", "JDAT", "JDAA" ].includes(type)) {
                chunks.push({ type, offset, length: Math.min(length, reader.length() - offset), isTruncated: true });
            }
            return chunks;
        }
        if (chunks.length >= MNG_MAX_CHUNKS) {
            reader.addWarning("The file has too many chunks, so the rest of it is left out.");
            return chunks;
        }
        chunks.push({ type, offset, length });
        position = offset + length + 4;
        if (type === "MEND" || (type === "IEND" && chunks[0].type === "JHDR")) {
            chunks.end = position;
            return chunks;
        }
    }
    reader.addWarning("The file has no end chunk, so it's probably truncated.");
    return chunks;
}

function mngReadGamma(reader, chunk) {
    return chunk.length >= 4 ? reader.uintBeAt(chunk.offset) / 100000 || null : null;
}

function mngGetChannels(colorType) {
    return { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4, 8: 1, 10: 3, 12: 2, 14: 4 }[colorType];
}

function mngValidatePng(width, height, colorType, depth, filter) {
    const depths = { 0: [ 1, 2, 4, 8, 16 ], 2: [ 8, 16 ], 3: [ 1, 2, 4, 8 ], 4: [ 8, 16 ], 6: [ 8, 16 ] }[colorType];
    if (!depths || !depths.includes(depth)) {
        throw new Error("Unsupported color type and number of bits: " + colorType + ", " + depth);
    }
    if (filter !== 0 && filter !== 64) {
        throw new Error("Unsupported filter method: " + filter);
    }
    mngValidateSize(width, height, mngGetChannels(colorType));
}

function mngValidateSize(width, height, channels) {
    if (!(width > 0 && height > 0 && width * height * channels <= MNG_MAX_SAMPLES)) {
        throw new Error("Invalid dimensions: " + width + " × " + height);
    }
}

function mngAllocate(count, depth) {
    return depth > 8 ? new Uint16Array(count) : new Uint8Array(count);
}

// Undoes the filter of a row in place. The previous row is at a negative position if there is none.
function mngUnfilterRow(filter, data, row, previous, length, pixelSize) {
    const end = row + length, above = previous - row;
    if (filter === 1 || (previous < 0 && filter === 4)) {
        for (let i = row + pixelSize; i < end; i++) {
            data[i] += data[i - pixelSize];
        }
    } else if (filter === 2 && previous >= 0) {
        for (let i = row; i < end; i++) {
            data[i] += data[i + above];
        }
    } else if (filter === 3) {
        for (let i = row; i < end; i++) {
            data[i] += ((i >= row + pixelSize ? data[i - pixelSize] : 0) + (previous < 0 ? 0 : data[i + above])) >> 1;
        }
    } else if (filter === 4) {
        for (let i = row; i < end; i++) {
            const hasLeft = i >= row + pixelSize;
            const a = hasLeft ? data[i - pixelSize] : 0, b = data[i + above], c = hasLeft ? data[i + above - pixelSize] : 0;
            const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - c - c);
            data[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
    }
}

// Decodes the contents of the IDAT chunks of a PNG image into samples, interleaved by pixel. Data
// that is missing is zero.
function mngDecodePng(input, { width, height, colorType, depth, filter, interlace }, warn) {
    const channels = mngGetChannels(colorType), pixelBits = channels * depth;
    const passes = (interlace ? MNG_ADAM7_PASSES : [ [ 0, 0, 1, 1 ] ]).map(([ x, y, dx, dy ]) => {
        const passWidth = Math.ceil((width - x) / dx), passHeight = Math.ceil((height - y) / dy);
        return { x, y, dx, dy, width: passWidth, height: passHeight, rowSize: Math.ceil(passWidth * pixelBits / 8) };
    }).filter((pass) => pass.width > 0 && pass.height > 0);
    const size = passes.reduce((sum, pass) => sum + (pass.rowSize + 1) * pass.height, 0);
    // Deflate can't compress by more than a factor of 1032.
    const { data, complete } = inflate(input, { size: Math.min(size, input.length * 1032) });
    if (!complete) {
        warn("Some of the image data is damaged or missing.");
    }

    const samples = mngAllocate(width * height * channels, depth), mask = (1 << depth) - 1;
    let row = 1;
    for (const pass of passes) {
        const { rowSize } = pass;
        for (let y = 0; y < pass.height && row + rowSize <= data.length; y++, row += rowSize + 1) {
            mngUnfilterRow(data[row - 1], data, row, y > 0 ? row - rowSize - 1 : -1, rowSize, Math.max(1, pixelBits >> 3));
            let output = ((pass.y + y * pass.dy) * width + pass.x) * channels;
            if (depth === 8 && pass.dx === 1) {
                samples.set(data.subarray(row, row + rowSize), output);
                continue;
            }
            for (let x = 0, bit = row * 8; x < pass.width; x++, output += pass.dx * channels) {
                for (let c = 0; c < channels; c++, bit += depth) {
                    const i = bit >>> 3;
                    samples[output + c] = depth === 8 ? data[i] : depth === 16 ? (data[i] << 8) | data[i + 1] : (data[i] >> (8 - depth - (bit & 7))) & mask;
                }
            }
        }
    }
    if (filter === 64 && channels >= 3) {
        // Red and blue are stored as differences from green.
        for (let i = 0; i < samples.length; i += channels) {
            samples[i] += samples[i + 1];
            samples[i + 2] += samples[i + 1];
        }
    }
    return samples;
}

// Scales a sample to a different number of bits. When adding bits, they are filled by repeating
// the existing ones, or with zeros.
function mngScaleSample(value, depth, newDepth, zeroFill) {
    if (newDepth <= depth) {
        return value >> (depth - newDepth);
    }
    let shift = newDepth - depth, result = value << shift;
    while (!zeroFill && shift > 0) {
        shift -= depth;
        result |= shift >= 0 ? value << shift : value >> -shift;
    }
    return result;
}

const mngGammaTables = new Map();

// Returns a table that converts samples to 8 bits, corrected for gamma if it's known.
function mngGetGammaTable(depth, gamma) {
    const key = depth + "/" + gamma;
    let table = mngGammaTables.get(key);
    if (!table) {
        const max = (1 << depth) - 1, exponent = gamma ? 1 / (gamma * 2.2) : 1, isLinear = Math.abs(exponent - 1) < 0.01;
        table = new Uint8Array(max + 1).map((_, i) => isLinear ? Math.floor((i * 255 + (max >> 1)) / max) : Math.floor(Math.pow(i / max, exponent) * 255 + 0.5));
        if (mngGammaTables.size >= 64) {
            mngGammaTables.clear();
        }
        mngGammaTables.set(key, table);
    }
    return table;
}

/*
 Draws part of an image onto another, both RGBA. The target and the source are { data, width,
 height }, and the options are:

 left, top, right, bottom    The area of the target to draw to
 x, y                        Position of the source in the target
 isTiled                     True to repeat the source
 flipX, flipY
 mode                        0 to draw over the target, 1 to replace it, or 2 to draw under it
 */
function mngComposite(target, source, { left, top, right, bottom, x: originX, y: originY, isTiled, flipX, flipY, mode }) {
    const output = target.data, input = source.data;
    const outputWords = new Uint32Array(output.buffer, output.byteOffset, output.length >> 2);
    const inputWords = new Uint32Array(input.buffer, input.byteOffset, input.length >> 2);
    left = Math.max(left, originX);
    top = Math.max(top, originY);
    right = Math.min(right, isTiled ? right : originX + source.width);
    bottom = Math.min(bottom, isTiled ? bottom : originY + source.height);
    for (let y = top; y < bottom; y++) {
        const sourceY = (y - originY) % source.height;
        const row = (flipY ? source.height - 1 - sourceY : sourceY) * source.width;
        for (let x = left; x < right; x++) {
            const sourceX = isTiled ? (x - originX) % source.width : x - originX;
            const from = row + (flipX ? source.width - 1 - sourceX : sourceX), to = y * target.width + x;
            const sourceAlpha = input[from * 4 + 3], targetAlpha = output[to * 4 + 3];
            const topAlpha = mode === 2 ? targetAlpha : sourceAlpha, bottomAlpha = mode === 2 ? sourceAlpha : targetAlpha;
            if (mode === 1 || (mode === 2 && topAlpha === 0) || (mode !== 2 && (topAlpha === 255 || (bottomAlpha === 0 && topAlpha > 0)))) {
                outputWords[to] = inputWords[from];
            } else if (topAlpha > 0 && topAlpha < 255 && bottomAlpha > 0) {
                const topWeight = topAlpha * 255, bottomWeight = bottomAlpha * (255 - topAlpha), total = topWeight + bottomWeight;
                const sourceWeight = mode === 2 ? bottomWeight : topWeight;
                for (let c = 0; c < 3; c++) {
                    output[to * 4 + c] = Math.floor((input[from * 4 + c] * sourceWeight + output[to * 4 + c] * (total - sourceWeight) + (total >> 1)) / total);
                }
                output[to * 4 + 3] = Math.floor((total + 127) / 255);
            }
        }
    }
}

/*
 Describes how to get the samples of an image: by calling build with the samples of the parent, if
 there is one. The samples must not be modified after that.
 */
class MngData {

    constructor(size, parent, build) {
        this.size = size;
        this.parent = parent;
        this.build = build;
        this.level = parent ? parent.level + 1 : 0;
    }
}

// Builds the samples of images when they are needed, and keeps some of them.
class MngCache {

    constructor(warn) {
        this.warn = warn;
        this.error = "";
        // In order of last use
        this.items = new Map();
        this.size = 0;
        // Images can be the result of long series of changes. Some of the intermediate ones are
        // never removed, to be able to start from there.
        this.pinned = new Map();
        this.pinnedSize = 0;
        this.pinInterval = 16;
    }

    // Returns null if the image, or one that it depends on, can't be decoded.
    get(data) {
        const missing = [];
        let samples;
        for (let item = data; item; item = item.parent) {
            samples = this.find(item);
            if (samples !== undefined) {
                break;
            }
            missing.push(item);
        }
        while (missing.length > 0) {
            const item = missing.pop();
            if (samples !== null) {
                try {
                    samples = item.build(samples);
                } catch (e) {
                    this.error = "An image can't be decoded: " + (e.message || e);
                    this.warn(this.error);
                    samples = null;
                }
            }
            this.add(item, samples);
        }
        return samples;
    }

    find(data) {
        const samples = this.items.get(data);
        if (samples === undefined) {
            return this.pinned.get(data);
        }
        this.items.delete(data);
        this.items.set(data, samples);
        return samples;
    }

    add(data, samples) {
        const size = samples ? samples.byteLength : 0;
        if (data.level > 0 && data.level % this.pinInterval === 0 && this.pinnedSize + size <= MNG_MAX_PINNED_SIZE) {
            this.pinned.set(data, samples);
            this.pinnedSize += size;
            return;
        }
        this.items.set(data, samples);
        this.size += size;
        for (const [ oldData, oldSamples ] of this.items) {
            if (this.size <= MNG_CACHE_SIZE || oldData === data) {
                break;
            }
            this.items.delete(oldData);
            this.size -= oldSamples ? oldSamples.byteLength : 0;
        }
    }
}

/*
 An image in its original form, so that it can still be modified. Its properties are known without
 decoding it, and data refers to its samples. An image that is in use never changes; the methods
 that modify it are for new copies.

 colorType         As in PNG or JNG
 depth             Bits per sample. For JNG, this is just for the colors.
 alphaDepth        Bits per alpha sample
 palette           Bytes of red, green, and blue
 paletteAlpha      Alpha values of the first colors of the palette
 transparentColor  The gray or RGB value that is transparent
 pixelDepth, alphaPixelDepth, filter, interlace
                   How to decode later changes to the image, if they don't say it themselves
 */
class MngImage {

    constructor(properties) {
        this.palette = null;
        this.paletteAlpha = null;
        this.transparentColor = null;
        this.gamma = null;
        this.isViewable = true;
        Object.assign(this, properties);
    }

    clone() {
        const copy = new MngImage(this);
        copy.pixels = null;
        return copy;
    }

    get isJng() {
        return this.colorType >= 8;
    }

    get hasAlpha() {
        return (this.colorType & 4) !== 0;
    }

    get channels() {
        return mngGetChannels(this.colorType);
    }

    get colorChannels() {
        return this.channels - (this.hasAlpha ? 1 : 0);
    }

    // Changes properties, along with the samples. The function gets the samples and an empty array
    // for the new ones.
    transform(properties, convert) {
        const { data } = this;
        Object.assign(this, properties);
        const size = this.width * this.height * this.channels, depth = Math.max(this.depth, this.hasAlpha ? this.alphaDepth : 0);
        this.data = new MngData(size * (depth > 8 ? 2 : 1), data, (samples) => {
            const output = mngAllocate(size, depth);
            convert(samples, output);
            return output;
        });
    }

    // Returns the pixels as RGBA with 8 bits per sample.
    getPixels() {
        if (!this.pixels) {
            const isRgba = this.colorType === 6 && this.depth === 8 && !this.gamma;
            this.pixels = isRgba ? this.data : new MngData(this.width * this.height * 4, this.data, (samples) => this.convertToRgba(samples));
        }
        return this.pixels;
    }

    convertToRgba(samples) {
        const { channels, colorChannels, hasAlpha, palette, transparentColor: key } = this;
        const output = new Uint8Array(this.width * this.height * 4);
        if (this.colorType === 3) {
            const table = mngGetGammaTable(8, this.gamma), colors = new Uint8Array(1024);
            for (let i = 0; i < Math.min(256, Math.floor(palette.length / 3)); i++) {
                const alpha = this.paletteAlpha && i < this.paletteAlpha.length ? this.paletteAlpha[i] : 255;
                colors.set([ table[palette[i * 3]], table[palette[i * 3 + 1]], table[palette[i * 3 + 2]], alpha ], i * 4);
            }
            const words = new Uint32Array(output.buffer), colorWords = new Uint32Array(colors.buffer);
            for (let i = 0; i < words.length; i++) {
                words[i] = colorWords[samples[i]];
            }
            return output;
        }
        const table = mngGetGammaTable(this.depth, this.gamma), alphaTable = hasAlpha ? mngGetGammaTable(this.alphaDepth, null) : null;
        const green = colorChannels === 3 ? 1 : 0, blue = green * 2;
        for (let i = 0, o = 0; o < output.length; i += channels, o += 4) {
            output[o] = table[samples[i]];
            output[o + 1] = table[samples[i + green]];
            output[o + 2] = table[samples[i + blue]];
            const isTransparent = key && samples[i] === key[0] && samples[i + green] === key[green] && samples[i + blue] === key[blue];
            output[o + 3] = hasAlpha ? alphaTable[samples[i + colorChannels]] : isTransparent ? 0 : 255;
        }
        return output;
    }

    // Converts the image to a color type with more channels, or to more bits per sample. For a JNG
    // image, only the number of bits of the alpha samples can change.
    promote(colorType, depth, zeroFill) {
        const old = this.clone(), { isJng, hasAlpha } = old, isIndexed = old.colorType === 3;
        const newChannels = mngGetChannels(colorType), newHasAlpha = (colorType & 4) !== 0, newColorChannels = newChannels - (newHasAlpha ? 1 : 0);
        if (isIndexed && colorType === 3) {
            this.depth = Math.max(this.depth, depth);
            return;
        }
        if (!newChannels || colorType >= 8 !== isJng || colorType === 3 || (hasAlpha && !newHasAlpha) || newColorChannels < old.colorChannels) {
            throw new Error("Invalid change from color type " + old.colorType + " to " + colorType);
        }
        if (!isJng) {
            mngValidatePng(this.width, this.height, colorType, depth, 0);
        } else if (newHasAlpha && ![ 1, 2, 4, 8, 16 ].includes(depth)) {
            throw new Error("Unsupported number of bits: " + depth);
        }
        mngValidateSize(this.width, this.height, newChannels);

        const { palette, paletteAlpha, transparentColor: key } = old, oldDepth = isIndexed ? 8 : old.depth;
        const oldAlphaDepth = isJng ? old.alphaDepth : oldDepth;
        const properties = { colorType, depth: isJng ? old.depth : depth, alphaDepth: depth, palette: null, paletteAlpha: null };
        const scaleColor = (value) => mngScaleSample(value, oldDepth, properties.depth, zeroFill);
        properties.transparentColor = !key || newHasAlpha ? null : Array.from({ length: newColorChannels }, (_, i) => scaleColor(key[key.length === 3 ? i : 0]));

        this.transform(properties, (samples, output) => {
            const buildTable = (bits, newBits) => new Uint16Array(1 << bits).map((_, i) => mngScaleSample(i, bits, newBits, zeroFill));
            const colors = buildTable(oldDepth, properties.depth), alphas = isIndexed || hasAlpha ? buildTable(oldAlphaDepth, depth) : null;
            const green = old.colorChannels === 3 ? 1 : 0, opaque = (1 << depth) - 1;
            for (let i = 0, o = 0; o < output.length; i += old.channels, o += newChannels) {
                const p = isIndexed ? samples[i] * 3 : i, source = isIndexed ? palette : samples, step = isIndexed ? 1 : green;
                for (let c = 0; c < newColorChannels; c++) {
                    output[o + c] = colors[source[p + c * step] || 0];
                }
                if (!newHasAlpha) {
                    continue;
                }
                // Alpha that wasn't there before is opaque, even if the samples are filled with zeros.
                let alpha = opaque;
                if (hasAlpha) {
                    alpha = alphas[samples[i + old.colorChannels]];
                } else if (isIndexed) {
                    alpha = paletteAlpha && samples[i] < paletteAlpha.length ? alphas[paletteAlpha[samples[i]]] : opaque;
                } else if (key && samples[i] === key[0] && samples[i + green] === key[green] && samples[i + green * 2] === key[green * 2]) {
                    alpha = 0;
                }
                output[o + newColorChannels] = alpha;
            }
        });
    }

    // Magnifies the image. The methods and factors are those of the MAGN chunk.
    magnify({ methodX, methodY, left, middleX, right, top, middleY, bottom }) {
        if (methodX === 0 && methodY === 0) {
            return;
        }
        // Palette indexes and transparent colors can't be interpolated.
        if (this.colorType === 3 || this.transparentColor) {
            this.promote(this.colorType === 0 ? 4 : 6, this.colorType === 3 ? 8 : this.depth, false);
        }
        const { width, height, channels, hasAlpha } = this;
        const getSize = (length, method, first, middle, last) => {
            // In the other methods, the factors are for the intervals between the pixels.
            const isReplicated = method === 1 || length === 1, count = isReplicated ? length : length - 1;
            return method === 0 ? length : first + (count > 1 ? last : 0) + Math.max(0, count - 2) * middle + (isReplicated ? 0 : 1);
        };
        const newWidth = getSize(width, methodX, left, middleX, right), newHeight = getSize(height, methodY, top, middleY, bottom);
        mngValidateSize(newWidth, newHeight, channels);
        if (Math.max(newWidth, newHeight) > MNG_MAX_MAGNIFIED_SIZE) {
            throw new Error("The result is too large: " + newWidth + " × " + newHeight);
        }

        // For each new row or column: the two old ones that it's between, and how far
        const getSources = (length, method, first, middle, last) => {
            const isReplicated = method <= 1 || length === 1, count = isReplicated ? length : length - 1;
            const sources = [];
            for (let i = 0; i < count; i++) {
                const steps = method === 0 ? 1 : i === 0 ? first : i === count - 1 ? last : middle;
                for (let step = 0; step < steps; step++) {
                    sources.push(isReplicated ? [ i, i, 0, 1 ] : [ i, i + 1, step, steps ]);
                }
            }
            if (!isReplicated) {
                sources.push([ length - 1, length - 1, 0, 1 ]);
            }
            return sources;
        };
        // Lines are in the direction of the magnification.
        const magnifyLines = (input, output, sources, method, lineCount, inputLine, outputLine, pixel) => {
            for (let c = 0; c < channels; c++) {
                const isAlpha = hasAlpha && c === channels - 1, isLinear = method === 2 || (method === 4 && !isAlpha) || (method === 5 && isAlpha);
                sources.forEach(([ from, to, step, steps ], i) => {
                    for (let line = 0; line < lineCount; line++) {
                        const first = input[line * inputLine + from * pixel + c], second = input[line * inputLine + to * pixel + c];
                        output[line * outputLine + i * pixel + c] = isLinear ? first + Math.trunc((2 * step * (second - first) + steps) / (steps * 2))
                            : step * 2 <= steps ? first : second;
                    }
                });
            }
        };
        this.transform({ width: newWidth, height: newHeight }, (samples, output) => {
            const rowSize = width * channels, rows = new output.constructor(newHeight * rowSize);
            magnifyLines(samples, rows, getSources(height, methodY, top, middleY, bottom), methodY, width, channels, channels, rowSize);
            magnifyLines(rows, output, getSources(width, methodX, left, middleX, right), methodX, newHeight, rowSize, newWidth * channels, channels);
        });
    }

    // Adds a block of samples to those of some of the channels, or replaces them.
    applyBlock({ x, y, width, height }, blockDepth, blockChannels, firstChannel, isSum, decode) {
        const depth = firstChannel > 0 ? this.alphaDepth : this.depth, { channels, colorType } = this, imageWidth = this.width;
        if (!(x >= 0 && y >= 0 && x + width <= this.width && y + height <= this.height)) {
            throw new Error("The changes are outside of the image.");
        }
        const { data } = this;
        this.data = new MngData(data.size, data, (samples) => {
            const output = samples.slice(), block = decode(), mask = (1 << depth) - 1;
            const scale = (value) => colorType === 3 ? value : isSum && blockDepth < depth ? value << (depth - blockDepth) : mngScaleSample(value, blockDepth, depth, false);
            for (let row = 0, i = 0; row < height; row++) {
                let o = ((y + row) * imageWidth + x) * channels + firstChannel;
                for (let column = 0; column < width; column++, o += channels) {
                    for (let c = 0; c < blockChannels; c++, i++) {
                        output[o + c] = ((isSum ? output[o + c] : 0) + scale(block[i])) & mask;
                    }
                }
            }
            return output;
        });
    }
}

class MngPlayer {

    constructor(reader, chunks) {
        this.reader = reader;
        this.chunks = chunks;
        this.isJng = chunks.length > 0 && chunks[0].type === "JHDR";
        const header = chunks[0];
        if (!header || header.length < 8 || !(this.isJng || header.type === "MHDR")) {
            throw new Error("The header is missing.");
        }
        this.width = reader.uintBeAt(header.offset);
        this.height = reader.uintBeAt(header.offset + 4);
        if (!(this.width > 0 && this.height > 0 && this.width * this.height <= MNG_MAX_PIXELS)) {
            throw new Error("Invalid dimensions: " + this.width + " × " + this.height);
        }
        this.ticksPerSecond = !this.isJng && header.length >= 12 ? reader.uintBeAt(header.offset + 8) : 0;
        this.warn = (message) => reader.addWarning(message);
        this.cache = new MngCache(this.warn);

        // The result of running the program
        this.operations = [];
        this.frames = [];
        this.lastFill = -1;
        this.isInfinite = false;
        // True if parts of the animation are meant as reactions to what the user does
        this.isInteractive = false;
        this.termination = null;

        this.initState();
        this.run();
        this.initPlayback();
    }

    initState() {
        this.isDirty = false;
        // The name of the current part of the animation, and of the one where a layer was last drawn
        this.segment = this.layerSegment = "";
        this.stepCount = 0;
        this.baseData = new Map();
        this.changedSize = 0;

        this.objects = new Map();
        this.object0 = this.createObject();
        this.currentId = 0;
        this.magnification0 = null;

        this.palette = null;
        this.paletteAlpha = null;
        this.gamma = null;
        this.background = { color: [ 0, 0, 0, 0 ], imageId: 0, isTiled: false };

        this.framingMode = 1;
        this.frameDelay = this.nextDelay = this.defaultDelay = 1;
        this.clip = this.defaultClip = null;
        this.layerCount = 0;
        this.subframeCount = 0;

        this.pasteTargets = new Map();
        this.lastPasteTarget = [ 0, 0 ];
        this.loops = [];
    }

    // An object's image is in a box of its own, which can be shared by several objects.
    createObject() {
        return { box: null, isVisible: true, isFrozen: false, x: 0, y: 0, clip: [ 0, this.width, 0, this.height ] };
    }

    // Running the program

    run() {
        const { chunks } = this;
        let index = this.isJng ? 0 : 1;
        while (index < chunks.length) {
            if (this.frames.length >= MNG_MAX_FRAMES || ++this.stepCount > MNG_MAX_STEPS || this.operations.length > MNG_MAX_OPERATIONS) {
                this.warn("The animation is too long, so the end of it is left out.");
                break;
            }
            index = this.runChunk(chunks[index], index);
        }
        if (this.isDirty || this.frames.length === 0) {
            this.addFrame(this.frameDelay);
        }
    }

    // Returns the index of the next chunk.
    runChunk(chunk, index) {
        const { reader } = this, { offset, length } = chunk;
        switch (chunk.type) {
            case "MEND": return this.chunks.length;
            case "IHDR": case "JHDR": case "BASI": case "DHDR": return this.runImage(chunk, index);
            case "LOOP": return this.runLoop(chunk, index);
            case "ENDL": return this.runEndLoop(chunk, index);
            case "DEFI": this.runDefine(chunk); break;
            case "PLTE": this.palette = length > 0 ? this.getBytes(chunk) : null; break;
            case "tRNS": this.paletteAlpha = length > 0 ? this.getBytes(chunk) : null; break;
            case "gAMA": this.gamma = mngReadGamma(reader, chunk); break;
            case "sRGB": this.gamma = length > 0 ? MNG_SRGB_GAMMA : null; break;
            case "BACK": this.runBackground(chunk); break;
            case "FRAM": this.runFraming(chunk); break;
            case "MOVE": this.runMove(chunk); break;
            case "CLIP": this.runClip(chunk); break;
            case "SHOW": this.runShow(chunk); break;
            case "CLON": this.runClone(chunk); break;
            case "DISC":
                this.discard(length > 0 ? Array.from({ length: length >> 1 }, (_, i) => reader.ushortBeAt(offset + i * 2)) : null);
                break;
            case "MAGN": this.runMagnify(chunk); break;
            case "PAST": this.runPaste(chunk); break;
            case "SAVE": this.objects.forEach((object) => object.isFrozen = true); break;
            case "SEEK":
                this.discard(null);
                this.segment = decodeString(reader.bytesAt(offset, length));
                break;
            case "evNT": this.isInteractive = true; break;
            case "TERM":
                if (length > 0) {
                    this.termination = { action: reader.byteAt(offset), delay: length >= 10 ? reader.uintBeAt(offset + 2) : 0, count: length >= 10 ? reader.uintBeAt(offset + 6) : 1 };
                }
                break;
        }
        return index + 1;
    }

    getBytes({ offset, length }) {
        return this.reader.bytesAt(offset, length).slice();
    }

    getInts(offset, count) {
        return Array.from({ length: count }, (_, i) => this.reader.intBeAt(offset + i * 4));
    }

    addFrame(ticks) {
        this.frames.push({ end: this.operations.length, lastFill: this.lastFill, ticks, name: this.layerSegment });
        this.isDirty = false;
    }

    markDirty() {
        this.isDirty = true;
        this.layerSegment = this.segment;
    }

    // Called where the viewer would wait, which completes a frame.
    waitForDelay() {
        if (this.frameDelay > 0 && this.isDirty) {
            this.addFrame(this.frameDelay);
        } else if (this.frames.length > 0) {
            this.frames[this.frames.length - 1].ticks += this.frameDelay;
        }
        this.frameDelay = this.nextDelay;
    }

    startLayer() {
        const { framingMode } = this;
        if (this.layerCount > 0 && (framingMode === 1 || framingMode === 3)) {
            this.waitForDelay();
        } else {
            this.frameDelay = this.nextDelay;
        }
        if (this.layerCount === 0 || framingMode === 3) {
            this.drawBackground();
        }
        this.layerCount++;
    }

    // Returns the part of the canvas that is within all of the given boundaries, which are in the
    // order that chunks have them. Returns null if there is none.
    getArea(...clips) {
        const area = { left: 0, top: 0, right: this.width, bottom: this.height };
        clips.forEach((clip) => {
            if (clip) {
                area.left = Math.max(area.left, clip[0]);
                area.right = Math.min(area.right, clip[1]);
                area.top = Math.max(area.top, clip[2]);
                area.bottom = Math.min(area.bottom, clip[3]);
            }
        });
        return area.left < area.right && area.top < area.bottom ? area : null;
    }

    drawBackground() {
        const { color, imageId, isTiled } = this.background;
        const area = this.getArea(this.clip);
        if (!area) {
            return;
        }
        this.markDirty();
        if (area.right - area.left === this.width && area.bottom - area.top === this.height) {
            this.lastFill = this.operations.length;
        }
        this.operations.push(Object.assign(area, { color }));
        const object = imageId > 0 ? this.objects.get(imageId) : null;
        if (object && object.isVisible) {
            this.drawObject(object, isTiled);
        }
    }

    drawObject(object, isTiled) {
        const image = object.box ? object.box.image : null, { x, y } = object;
        if (!image || !image.isViewable) {
            return;
        }
        const area = this.getArea(this.clip, object.clip, isTiled ? [ x, Infinity, y, Infinity ] : [ x, x + image.width, y, y + image.height ]);
        if (area) {
            this.markDirty();
            this.operations.push(Object.assign(area, { image, x, y, isTiled }));
        }
    }

    // Shows an object as a new layer, if it's visible.
    show(object) {
        if (object.isVisible && object.box && object.box.image.isViewable) {
            this.startLayer();
            this.drawObject(object, false);
        }
    }

    runBackground({ offset, length }) {
        if (length < 6) {
            return;
        }
        const { reader } = this, table = mngGetGammaTable(16, this.gamma);
        this.background = {
            color: [ 0, 2, 4 ].map((i) => table[reader.ushortBeAt(offset + i)]).concat(255),
            imageId: length >= 9 ? reader.ushortBeAt(offset + 7) : 0,
            isTiled: length >= 10 && reader.byteAt(offset + 9) === 1
        };
    }

    runFraming(chunk) {
        const { mode, delayChange, delay, clipChange, isClipRelative, clip } = mngReadFraming(this.reader, chunk);
        const oldMode = this.framingMode, waitsAtEnd = oldMode === 2 || oldMode === 4;
        if (waitsAtEnd && (this.subframeCount === 0 || mode === 1 || mode === 3)) {
            this.frameDelay = this.nextDelay;
        } else if (waitsAtEnd || (this.subframeCount > 0 && mode === 4)) {
            this.waitForDelay();
        }
        if (mode !== 0) {
            this.framingMode = mode;
        }

        if (delayChange !== 0) {
            this.nextDelay = delay;
            if (waitsAtEnd) {
                this.frameDelay = this.defaultDelay;
            }
            if (delayChange === 2) {
                this.defaultDelay = delay;
            }
        } else {
            this.nextDelay = this.defaultDelay;
        }

        if (clipChange !== 0) {
            const change = (old) => isClipRelative ? (old || [ 0, 0, 0, 0 ]).map((value, i) => value + clip[i]) : clip;
            this.clip = change(this.clip);
            if (clipChange === 2) {
                this.defaultClip = change(this.defaultClip);
            }
        } else {
            this.clip = this.defaultClip;
        }

        if (this.framingMode === 4 || this.layerCount === 0) {
            this.drawBackground();
        }
        this.subframeCount++;
    }

    runLoop({ offset, length }, index) {
        if (length < 5) {
            return index + 1;
        }
        const { reader, chunks } = this, level = reader.byteAt(offset);
        let count = reader.uintBeAt(offset + 1);
        if (count === 0) {
            // Skip to the end of the loop.
            for (let i = index + 1; i < chunks.length; i++) {
                this.stepCount++;
                if (chunks[i].type === "ENDL" && chunks[i].length > 0 && reader.byteAt(chunks[i].offset) === level) {
                    return i + 1;
                }
            }
            return chunks.length;
        }
        if (count >= MNG_INFINITE) {
            count = 1;
            this.isInfinite = true;
        }
        this.loops.push({ level, start: index + 1, remaining: count });
        return index + 1;
    }

    runEndLoop({ offset, length }, index) {
        const { loops } = this, level = length > 0 ? this.reader.byteAt(offset) : -1;
        while (length > 0 && loops.length > 0 && loops[loops.length - 1].level > level) {
            loops.pop();
        }
        const loop = loops[loops.length - 1];
        if (!loop || loop.level !== level) {
            return index + 1;
        }
        if (--loop.remaining > 0) {
            return loop.start;
        }
        loops.pop();
        return index + 1;
    }

    // Returns the existing objects with a range of numbers, in ascending or descending order.
    getObjects(first, last, includeZero) {
        const low = Math.min(first, last), high = Math.max(first, last), result = [];
        this.stepCount += this.objects.size;
        this.objects.forEach((object, id) => {
            if (id >= low && id <= high) {
                result.push([ id, object ]);
            }
        });
        if (includeZero && low === 0) {
            result.push([ 0, this.object0 ]);
        }
        result.sort((a, b) => first <= last ? a[0] - b[0] : b[0] - a[0]);
        return result.map(([ , object ]) => object);
    }

    runDefine({ offset, length }) {
        if (length < 2) {
            return;
        }
        const { reader } = this, id = reader.ushortBeAt(offset);
        let object = this.objects.get(id);
        if (!object) {
            object = this.createObject();
            if (id === 0) {
                this.object0 = object;
            } else {
                this.objects.set(id, object);
            }
        }
        if (length >= 3) {
            object.isVisible = reader.byteAt(offset + 2) === 0;
        }
        if (length >= 12) {
            [ object.x, object.y ] = this.getInts(offset + 4, 2);
        }
        if (length >= 28) {
            object.clip = this.getInts(offset + 12, 4);
        }
        this.currentId = id;
    }

    runMove({ offset, length }) {
        if (length < 13) {
            return;
        }
        const { reader } = this, isRelative = reader.byteAt(offset + 4) === 1, [ x, y ] = this.getInts(offset + 5, 2);
        this.getObjects(reader.ushortBeAt(offset), reader.ushortBeAt(offset + 2), true).forEach((object) => {
            object.x = (isRelative ? object.x : 0) + x;
            object.y = (isRelative ? object.y : 0) + y;
        });
    }

    runClip({ offset, length }) {
        if (length < 21) {
            return;
        }
        const { reader } = this, isRelative = reader.byteAt(offset + 4) === 1, clip = this.getInts(offset + 5, 4);
        this.getObjects(reader.ushortBeAt(offset), reader.ushortBeAt(offset + 2), true).forEach((object) => {
            object.clip = isRelative ? object.clip.map((value, i) => value + clip[i]) : clip;
        });
    }

    runShow({ offset, length }) {
        const { reader } = this;
        let first = 1, last = 65535, mode = 2;
        if (length >= 2) {
            first = reader.ushortBeAt(offset);
            last = length >= 4 ? reader.ushortBeAt(offset + 2) : first;
            mode = length >= 5 ? reader.byteAt(offset + 4) : 0;
        }
        const objects = this.getObjects(first, last, false);
        if (mode === 6 || mode === 7) {
            // Continue with the object after the first visible one, and hide the others.
            const viewable = objects.filter((object) => object.box && object.box.image.isViewable);
            const next = viewable[viewable.findIndex((object) => object.isVisible) + 1] || viewable[0];
            objects.forEach((object) => object.isVisible = object === next);
            if (mode === 6 && next) {
                this.show(next);
            } else if (mode === 6) {
                this.startLayer();
            }
            return;
        }
        objects.forEach((object) => {
            if (mode === 0 || mode === 3) {
                object.isVisible = true;
            } else if (mode === 1) {
                object.isVisible = false;
            } else if (mode === 4 || mode === 5) {
                object.isVisible = !object.isVisible;
            }
            if (mode % 2 === 0) {
                this.show(object);
            }
        });
    }

    runClone({ offset, length }) {
        const { reader } = this;
        const sourceId = length >= 4 ? reader.ushortBeAt(offset) : 0, id = length >= 4 ? reader.ushortBeAt(offset + 2) : 0;
        const source = this.objects.get(sourceId);
        if (!source || id === 0) {
            return;
        }
        const type = length >= 5 ? reader.byteAt(offset + 4) : 0;
        const clone = Object.assign({}, source, { isFrozen: false });
        if (type === 0 && source.box) {
            clone.box = { image: source.box.image };
        }
        if (length >= 6) {
            clone.isVisible = reader.byteAt(offset + 5) === 0;
        }
        if (length >= 16) {
            const isRelative = reader.byteAt(offset + 7) === 1, [ x, y ] = this.getInts(offset + 8, 2);
            clone.x = (isRelative ? source.x : 0) + x;
            clone.y = (isRelative ? source.y : 0) + y;
        }
        this.objects.set(id, clone);
        if (type === 2 && !source.isFrozen && id !== sourceId) {
            this.objects.delete(sourceId);
        }
        this.show(clone);
    }

    // Removes objects, except for frozen ones. Without a list, it removes all of them.
    discard(ids) {
        (ids || Array.from(this.objects.keys())).forEach((id) => {
            const object = this.objects.get(id);
            if (object && !object.isFrozen) {
                this.objects.delete(id);
                if (id === this.currentId) {
                    this.currentId = 0;
                }
            }
        });
        if (!ids) {
            this.currentId = 0;
        }
    }

    runMagnify(chunk) {
        if (chunk.length < 2) {
            this.magnification0 = null;
            return;
        }
        const magnification = mngReadMagnification(this.reader, chunk), { first, last, methodX, methodY } = magnification;
        if (methodX > 5 || methodY > 5) {
            return;
        }
        if (Math.min(first, last) === 0) {
            this.magnification0 = methodX === 0 && methodY === 0 ? null : magnification;
        }
        const objects = this.getObjects(first, last, false).filter((object) => !object.isFrozen);
        objects.forEach(({ box }) => {
            if (box) {
                try {
                    const image = box.image.clone();
                    image.magnify(magnification);
                    this.replaceImage(box, image);
                } catch (e) {
                    this.warn("An image can't be magnified: " + (e.message || e));
                }
            }
        });
        objects.forEach((object) => this.show(object));
    }

    // Changes the image of all of the objects that share the box.
    replaceImage(box, image) {
        if (image.data.level > 0 && image.data !== box.image.data) {
            this.changedSize += image.data.size;
        }
        box.image = image;
    }

    runPaste({ offset, length }) {
        if (length < 11) {
            return;
        }
        const { reader } = this, id = reader.ushortBeAt(offset), type = reader.byteAt(offset + 2);
        const origin = type === 2 ? this.lastPasteTarget : type === 1 && this.pasteTargets.get(id) || [ 0, 0 ];
        const target = this.getInts(offset + 3, 2).map((value, i) => value + origin[i]);
        this.pasteTargets.set(id, target);
        this.lastPasteTarget = target;

        const object = this.objects.get(id);
        if (!object || !object.box) {
            return;
        }
        const old = object.box.image, { width, height } = old, sources = [];
        for (let p = offset + 11; p + 30 <= offset + length; p += 30) {
            const source = this.objects.get(reader.ushortBeAt(p));
            if (!source || !source.box || !source.box.image.isViewable) {
                continue;
            }
            const orientation = reader.byteAt(p + 3);
            const [ x, y ] = this.getInts(p + 5, 2).map((value, i) => value + (reader.byteAt(p + 4) === 1 ? target[i] : 0));
            const [ left, right, top, bottom ] = this.getInts(p + 14, 4).map((value, i) => value + (reader.byteAt(p + 13) === 1 ? target[i >> 1] : 0));
            sources.push({
                image: source.box.image, pixels: source.box.image.getPixels(),
                options: {
                    left: Math.max(0, left), right: Math.min(width, right), top: Math.max(0, top), bottom: Math.min(height, bottom), x, y,
                    isTiled: orientation === 8, flipX: orientation === 2 || orientation === 4, flipY: orientation === 2 || orientation === 6, mode: reader.byteAt(p + 2)
                }
            });
        }
        this.stepCount += sources.length;
        const image = new MngImage({ width, height, colorType: 6, depth: 8, alphaDepth: 8, pixelDepth: 8, alphaPixelDepth: 8, filter: 0, interlace: 0, isViewable: old.isViewable });
        image.data = new MngData(width * height * 4, old.getPixels(), (pixels) => {
            const output = { data: pixels.slice(), width, height };
            sources.forEach((source) => {
                const data = this.cache.get(source.pixels);
                if (data) {
                    mngComposite(output, { data, width: source.image.width, height: source.image.height }, source.options);
                }
            });
            return output.data;
        });
        this.replaceImage(object.box, image);
        this.show(object);
    }

    // Embedded images

    runImage(header, start) {
        const { chunks, objects } = this;
        let end = start + 1;
        while (end < chunks.length && chunks[end].type !== "IEND" && chunks[end].type !== "MEND") {
            end++;
        }
        this.stepCount += end - start;
        const next = end < chunks.length && chunks[end].type === "IEND" ? end + 1 : end;
        const isChange = header.type === "DHDR";
        const id = !isChange ? this.currentId : header.length >= 2 ? this.reader.ushortBeAt(header.offset) : 0;
        const contents = chunks.slice(start + 1, end);
        try {
            if (isChange) {
                this.changeImage(header, contents, objects.get(id));
                return next;
            }
            const image = header.type === "JHDR" ? this.readJng(header, contents) : this.readPng(header, contents);
            if (id === 0) {
                if (this.magnification0) {
                    image.magnify(this.magnification0);
                }
                this.show(Object.assign({}, this.object0, { box: { image } }));
                return next;
            }
            if (!objects.has(id)) {
                objects.set(id, this.createObject());
            }
            const object = objects.get(id);
            if (object.box) {
                this.replaceImage(object.box, image);
            } else {
                object.box = { image };
            }
            this.show(object);
        } catch (e) {
            this.warn("The image at offset " + (header.offset - 8) + " can't be decoded: " + (e.message || e));
            if (objects.has(id) && !objects.get(id).isFrozen) {
                objects.delete(id);
            }
        }
        return next;
    }

    // Returns the contents of the chunks of the given type as one array.
    joinChunks(chunks) {
        if (chunks.length === 1) {
            return this.reader.bytesAt(chunks[0].offset, chunks[0].length);
        }
        const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
        let position = 0;
        chunks.forEach((chunk) => {
            result.set(this.reader.bytesAt(chunk.offset, chunk.length), position);
            position += chunk.length;
        });
        return result;
    }

    // Returns the data that was used before for the same image, if it's in a loop.
    reuseData(header, data) {
        if (!this.baseData.has(header)) {
            this.baseData.set(header, data);
        }
        return this.baseData.get(header);
    }

    // Returns the gamma of an image from its own chunks, or otherwise the global one.
    getImageGamma(chunks) {
        let gamma = this.gamma, isKnown = false;
        chunks.forEach((chunk) => {
            if ([ "gAMA", "sRGB", "iCCP", "cHRM" ].includes(chunk.type)) {
                gamma = chunk.type === "sRGB" ? MNG_SRGB_GAMMA : chunk.type === "gAMA" ? mngReadGamma(this.reader, chunk) : isKnown ? gamma : null;
                isKnown = true;
            }
        });
        return gamma;
    }

    readTransparentColor({ offset, length }, colorType, depth) {
        const count = colorType === 0 ? 1 : colorType === 2 ? 3 : 0;
        return count > 0 && length >= count * 2 ? Array.from({ length: count }, (_, i) => this.reader.ushortBeAt(offset + i * 2) & ((1 << depth) - 1)) : null;
    }

    readPng(header, chunks) {
        const { reader } = this, { offset, length } = header;
        if (length < 13) {
            throw new Error("The header is too short.");
        }
        const [ width, height ] = this.getInts(offset, 2);
        const [ depth, colorType, , filter, interlace ] = reader.bytesAt(offset + 8, 5);
        mngValidatePng(width, height, colorType, depth, filter);
        const properties = { width, height, colorType, depth, alphaDepth: depth, pixelDepth: depth, alphaPixelDepth: depth, filter, interlace };
        const image = new MngImage(Object.assign({ gamma: this.getImageGamma(chunks) }, properties));
        chunks.forEach((chunk) => {
            if (chunk.type === "PLTE" && chunk.length > 0) {
                image.palette = this.getBytes(chunk);
            } else if (chunk.type === "PLTE") {
                image.palette = this.palette;
                image.paletteAlpha = image.paletteAlpha || this.paletteAlpha;
            } else if (chunk.type === "tRNS" && colorType === 3) {
                image.paletteAlpha = this.getBytes(chunk);
            } else if (chunk.type === "tRNS") {
                image.transparentColor = this.readTransparentColor(chunk, colorType, depth);
            }
        });

        const isBasi = header.type === "BASI", size = width * height * image.channels, input = chunks.filter((chunk) => chunk.type === "IDAT");
        if (isBasi) {
            image.isViewable = length >= 22 && reader.byteAt(offset + 21) === 1;
        }
        if (isBasi && input.length === 0) {
            this.fillImage(image, header, size);
            return image;
        }
        if (colorType === 3 && !image.palette) {
            throw new Error("The palette is missing.");
        }
        image.data = this.reuseData(header, new MngData(size * (depth > 8 ? 2 : 1), null, () => mngDecodePng(this.joinChunks(input), properties, this.warn)));
        return image;
    }

    // Makes an image of a single color, which is in the header.
    fillImage(image, header, size) {
        const { reader } = this, { offset, length } = header, { colorType, depth } = image, max = (1 << depth) - 1;
        const color = [ 0, 1, 2 ].map((i) => length >= 15 + i * 2 ? reader.ushortBeAt(offset + 13 + i * 2) : 0);
        const alpha = length >= 21 ? reader.ushortBeAt(offset + 19) : null;
        if (colorType === 3 && !image.palette) {
            image.palette = new Uint8Array(3 << depth);
            image.palette.set(color);
        }
        if (colorType === 3 && !image.paletteAlpha && alpha !== null) {
            image.paletteAlpha = new Uint8Array([ alpha ]);
        }
        const pixel = colorType === 3 ? [ 0 ] : color.slice(0, image.colorChannels).map((value) => value & max);
        if (image.hasAlpha) {
            pixel.push(alpha === null ? max : alpha & max);
        } else if (colorType !== 3 && alpha === 0 && !image.transparentColor) {
            image.transparentColor = pixel;
        }
        image.data = this.reuseData(header, new MngData(size * (depth > 8 ? 2 : 1), null, () => {
            const samples = mngAllocate(size, depth);
            pixel.forEach((value, c) => {
                for (let i = c; i < size; i += pixel.length) {
                    samples[i] = value;
                }
            });
            return samples;
        }));
    }

    // The parts of a JNG image that are used. If there are two versions of the image, with 8 and with
    // 12 bits per sample, it's the first one.
    getJngParts(chunks) {
        const separator = chunks.findIndex((chunk) => chunk.type === "JSEP");
        const used = separator < 0 ? chunks : chunks.slice(0, separator);
        return [ "JDAT", "JDAA", "IDAT" ].map((type) => used.filter((chunk) => chunk.type === type));
    }

    readJng(header, chunks) {
        const { reader } = this, { offset, length } = header;
        if (length < 16) {
            throw new Error("The header is too short.");
        }
        const [ width, height ] = this.getInts(offset, 2);
        const [ colorType, sampleDepth, , , alphaDepth, alphaCompression, filter, interlace ] = reader.bytesAt(offset + 8, 8);
        if (![ 8, 10, 12, 14 ].includes(colorType)) {
            throw new Error("Unsupported color type: " + colorType);
        }
        const image = new MngImage({ width, height, colorType, depth: sampleDepth === 12 ? 12 : 8, filter, interlace, gamma: this.getImageGamma(chunks) });
        image.data = this.reuseData(header, this.setJngAlpha(image, chunks, alphaCompression, alphaDepth));
        return image;
    }

    // Sets the number of bits of the alpha samples, and returns the new data. The alpha channel is
    // either a JPEG image, or the same as in a PNG image.
    setJngAlpha(image, chunks, compression, alphaDepth) {
        const [ colorChunks, jdaaChunks, idatChunks ] = this.getJngParts(chunks), isJpeg = compression === 8 || jdaaChunks.length > 0;
        const jpegAlpha = isJpeg ? jdaaChunks.concat(idatChunks) : [], pngAlpha = isJpeg ? [] : idatChunks;
        const { width, height, channels, colorChannels, hasAlpha, depth, filter, interlace } = image;
        mngValidateSize(width, height, channels);
        const alphaFormat = { width, height, colorType: 0, depth: alphaDepth, filter, interlace };
        if (hasAlpha && pngAlpha.length > 0) {
            mngValidatePng(width, height, 0, alphaDepth, filter);
        } else if (jpegAlpha.length > 0 || ![ 1, 2, 4, 8, 16 ].includes(alphaDepth)) {
            alphaDepth = 8;
        }
        image.alphaDepth = image.pixelDepth = image.alphaPixelDepth = alphaDepth;

        const outputDepth = Math.max(depth, hasAlpha ? alphaDepth : 0), count = width * height * channels;
        return new MngData(count * (outputDepth > 8 ? 2 : 1), null, () => {
            const output = mngAllocate(count, outputDepth);
            const jpeg = jpegDecode(this.joinChunks(colorChunks), true), { samples, components } = jpeg;
            if (components !== 1 && components !== 3) {
                throw new Error("Unsupported number of components: " + components);
            }
            const columns = Math.min(width, jpeg.width), green = components >> 1, blue = components - 1;
            for (let y = 0; y < Math.min(height, jpeg.height); y++) {
                for (let x = 0, i = y * jpeg.width * components, o = y * width * channels; x < columns; x++, i += components, o += channels) {
                    const red = samples[i];
                    if (colorChannels === 3) {
                        output[o] = mngScaleSample(red, jpeg.precision, depth, false);
                        output[o + 1] = mngScaleSample(samples[i + green], jpeg.precision, depth, false);
                        output[o + 2] = mngScaleSample(samples[i + blue], jpeg.precision, depth, false);
                    } else {
                        const gray = components === 1 ? red : Math.floor((red * 299 + samples[i + 1] * 587 + samples[i + 2] * 114 + 500) / 1000);
                        output[o] = mngScaleSample(gray, jpeg.precision, depth, false);
                    }
                }
            }
            if (hasAlpha) {
                const alpha = jpegAlpha.length > 0 ? this.decodeJpegAlpha(jpegAlpha, width, height)
                    : pngAlpha.length > 0 ? mngDecodePng(this.joinChunks(pngAlpha), alphaFormat, this.warn) : null;
                for (let i = 0, o = colorChannels; o < count; i++, o += channels) {
                    output[o] = alpha ? alpha[i] : (1 << alphaDepth) - 1;
                }
            }
            return output;
        });
    }

    decodeJpegAlpha(chunks, width, height) {
        const { samples, components, precision, width: jpegWidth, height: jpegHeight } = jpegDecode(this.joinChunks(chunks), false);
        const output = new Uint8Array(width * height);
        for (let y = 0; y < Math.min(height, jpegHeight); y++) {
            for (let x = 0; x < Math.min(width, jpegWidth); x++) {
                output[y * width + x] = mngScaleSample(samples[(y * jpegWidth + x) * components], precision, 8, false);
            }
        }
        return output;
    }

    // Delta-PNG: changes the image of an existing object.
    changeImage(header, chunks, object) {
        const { reader } = this, { offset, length } = header;
        if (length < 4) {
            throw new Error("The header is too short.");
        }
        if (!object || !object.box || object.isFrozen) {
            return;
        }
        const image = object.box.image.clone(), type = reader.byteAt(offset + 3);
        const [ width, height ] = length >= 12 ? this.getInts(offset + 4, 2) : [ image.width, image.height ];
        const [ x, y ] = length >= 20 ? this.getInts(offset + 12, 2) : [ 0, 0 ];
        const block = { x, y, width, height };
        let format = null;
        chunks.forEach((chunk) => {
            const { offset: start, length: size } = chunk;
            switch (chunk.type) {
                case "PROM":
                    if (size >= 3) {
                        image.promote(reader.byteAt(start), reader.byteAt(start + 1), reader.byteAt(start + 2) === 1);
                    }
                    break;
                case "IHDR":
                    if (size >= 13) {
                        format = { depth: reader.byteAt(start + 8), colorType: reader.byteAt(start + 9), filter: reader.byteAt(start + 11), interlace: reader.byteAt(start + 12) };
                    }
                    break;
                case "JHDR":
                    if (size >= 16) {
                        format = { depth: reader.byteAt(start + 12), compression: reader.byteAt(start + 13), filter: reader.byteAt(start + 14), interlace: reader.byteAt(start + 15) };
                    }
                    break;
                case "PLTE":
                    if (size > 0) {
                        image.palette = this.getBytes(chunk);
                    }
                    break;
                case "tRNS":
                    if (image.colorType === 3) {
                        image.paletteAlpha = this.getBytes(chunk);
                    } else {
                        image.transparentColor = this.readTransparentColor(chunk, image.colorType, image.depth);
                    }
                    break;
                case "PPLT": this.changePalette(image, this.getBytes(chunk)); break;
                case "gAMA": image.gamma = mngReadGamma(reader, chunk); break;
                case "sRGB": image.gamma = MNG_SRGB_GAMMA; break;
            }
        });
        if (format) {
            image.filter = format.filter;
            image.interlace = format.interlace;
        }
        if (image.isJng) {
            this.changeJng(image, type, format, chunks, block);
        } else {
            this.changePng(image, type, format, chunks, block);
        }
        image.isViewable = true;
        this.replaceImage(object.box, image);
        this.show(object);
    }

    // The types are: 0 to replace the image, 1 to 3 to add to its samples, 4 to 6 to replace some of
    // them, and 7 if they don't change. Types 2 and 5 affect only alpha, and 3 and 6 only the colors.
    changePng(image, type, format, chunks, block) {
        const { width, height } = block, isAlpha = type === 2 || type === 5, isColor = type === 3 || type === 6;
        if (format && type !== 0) {
            image[isAlpha ? "alphaPixelDepth" : "pixelDepth"] = format.depth;
        }
        const input = chunks.filter((chunk) => chunk.type === "IDAT");
        if (type === 7 || input.length === 0) {
            return;
        }
        if (!isAlpha && !isColor && type !== 0 && type !== 1 && type !== 4) {
            throw new Error("Unsupported type of change: " + type);
        }
        if ((isAlpha || isColor) && !image.hasAlpha) {
            throw new Error("The image to change has no alpha channel.");
        }
        let colorType = isAlpha ? 0 : isColor ? image.colorType - 4 : image.colorType;
        if (format && format.colorType !== undefined) {
            colorType = format.colorType;
        }
        const depth = type === 0 ? (format ? format.depth : image.depth) : isAlpha ? image.alphaPixelDepth : image.pixelDepth;
        const properties = { width, height, colorType, depth, filter: image.filter, interlace: image.interlace };
        mngValidatePng(width, height, colorType, depth, image.filter);
        const channels = mngGetChannels(colorType), decode = () => mngDecodePng(this.joinChunks(input), properties, this.warn);
        if (type === 0) {
            if (colorType === 3 && !image.palette) {
                throw new Error("The palette is missing.");
            }
            Object.assign(image, { width, height, colorType, depth, alphaDepth: depth });
            if (format) {
                image.pixelDepth = image.alphaPixelDepth = depth;
            }
            image.data = new MngData(width * height * channels * (depth > 8 ? 2 : 1), null, decode);
            return;
        }
        if (channels !== (isAlpha ? 1 : isColor ? image.colorChannels : image.channels)) {
            throw new Error("The color type of the changes doesn't match that of the image.");
        }
        image.applyBlock(block, depth, channels, isAlpha ? image.colorChannels : 0, type <= 3, decode);
    }

    // Of a JNG image, only the whole image or the alpha channel can be changed.
    changeJng(image, type, format, chunks, block) {
        const { width, height } = block, [ colorChunks, jpegAlpha, pngAlpha ] = this.getJngParts(chunks);
        if (format && type !== 0) {
            image.alphaPixelDepth = format.depth;
        }
        if (type === 0 && colorChunks.length > 0) {
            Object.assign(image, { width, height });
            image.data = this.setJngAlpha(image, chunks, format ? format.compression : 0, format ? format.depth : image.alphaDepth);
        }
        if ((type !== 2 && type !== 5) || (jpegAlpha.length === 0 && pngAlpha.length === 0)) {
            return;
        }
        if (!image.hasAlpha) {
            throw new Error("The image to change has no alpha channel.");
        }
        const isJpeg = jpegAlpha.length > 0, depth = isJpeg ? 8 : image.alphaPixelDepth;
        const properties = { width, height, colorType: 0, depth, filter: image.filter, interlace: image.interlace };
        mngValidatePng(width, height, 0, depth, image.filter);
        image.applyBlock(block, depth, 1, image.colorChannels, type === 2,
            () => isJpeg ? this.decodeJpegAlpha(jpegAlpha, width, height) : mngDecodePng(this.joinChunks(pngAlpha), properties, this.warn));
    }

    // Changes some of the colors of the palette, or their alpha values.
    changePalette(image, bytes) {
        const type = bytes[0], hasColor = type !== 2 && type !== 3, hasAlpha = type >= 2, isSum = type % 2 === 1;
        const size = (hasColor ? 3 : 0) + (hasAlpha ? 1 : 0);
        const palette = new Uint8Array(768), alpha = new Uint8Array(256).fill(255);
        let count = image.palette ? Math.min(256, Math.floor(image.palette.length / 3)) : 0;
        const oldCount = count;
        if (image.palette) {
            palette.set(image.palette.subarray(0, 768));
        }
        if (image.paletteAlpha) {
            alpha.set(image.paletteAlpha.subarray(0, 256));
        }
        for (let p = 1; p + 2 <= bytes.length;) {
            const first = bytes[p], last = bytes[p + 1];
            p += 2;
            for (let i = first; i <= last && p + size <= bytes.length; i++, p += size) {
                const isAdded = isSum && i < oldCount;
                for (let c = 0; hasColor && c < 3; c++) {
                    palette[i * 3 + c] = (isAdded ? palette[i * 3 + c] : 0) + bytes[p + c];
                }
                if (hasAlpha) {
                    alpha[i] = (isAdded ? alpha[i] : 0) + bytes[p + size - 1];
                }
                count = Math.max(count, i + 1);
            }
        }
        image.palette = palette.subarray(0, count * 3);
        if (hasAlpha || image.paletteAlpha) {
            image.paletteAlpha = alpha;
        }
    }

    // Playback

    initPlayback() {
        this.cache.pinInterval = Math.max(16, Math.ceil(this.changedSize / MNG_MAX_PINNED_SIZE));
        const snapshotCount = Math.max(1, Math.floor(MNG_MAX_SNAPSHOT_SIZE / (this.width * this.height * 4)));
        this.snapshotInterval = Math.max(10, Math.ceil(this.frames.length / snapshotCount));
        this.snapshots = [];
        this.canvas = null;
        // How many of the operations have been done on the canvas
        this.position = 0;
        [ "objects", "object0", "baseData", "pasteTargets", "background" ].forEach((name) => this[name] = null);
    }

    // True if the frames are meant to be played.
    get isTimed() {
        return this.ticksPerSecond > 0 && this.frames.length > 1;
    }

    // How often to play the animation, or 0 if there is no limit
    get loopCount() {
        const { termination } = this;
        if (termination && termination.action === 3) {
            return termination.count >= MNG_INFINITE ? 0 : Math.max(1, termination.count);
        }
        return this.isInfinite ? 0 : 1;
    }

    // Returns the duration of a frame in milliseconds.
    getDuration(index) {
        let { ticks } = this.frames[index];
        if (index === this.frames.length - 1 && this.loopCount !== 1 && this.termination) {
            ticks = Math.max(ticks, this.termination.delay);
        }
        // The upper limit is that of timers.
        return Math.max(1, Math.min(ticks * 1000 / this.ticksPerSecond, 0x7FFFFFFF));
    }

    getFrame(index) {
        const { frames, width, height } = this, { end, lastFill } = frames[index];
        // Continue from where we are, unless it's too far, or there is a shorter way.
        let start = Math.max(0, lastFill), snapshot = null;
        for (let i = Math.floor(index / this.snapshotInterval); i >= 0 && !snapshot; i--) {
            snapshot = this.snapshots[i];
        }
        if (snapshot && snapshot.position > start) {
            start = snapshot.position;
        } else {
            snapshot = null;
        }
        if (!this.canvas || this.position > end || this.position < start) {
            this.canvas = this.canvas || new Uint8ClampedArray(width * height * 4);
            if (snapshot) {
                this.canvas.set(snapshot.canvas);
            } else if (lastFill < 0) {
                this.canvas.fill(0);
            }
            this.position = start;
        }
        let i = frames.findIndex((frame) => frame.end > this.position);
        for (i = i < 0 ? index : i; i <= index; i++) {
            const frame = frames[i];
            for (; this.position < frame.end; this.position++) {
                this.draw(this.operations[this.position]);
            }
            const number = i / this.snapshotInterval;
            if (Number.isInteger(number) && !this.snapshots[number] && frame.end - frame.lastFill > 10) {
                this.snapshots[number] = { position: frame.end, canvas: this.canvas.slice() };
            }
        }
        if (this.cache.error && this.operations.filter((operation) => operation.image).length === 1) {
            throw new Error(this.cache.error);
        }
        const image = new ImageData(width, height);
        image.data.set(this.canvas);
        return image;
    }

    draw(operation) {
        const { width, height, canvas } = this, { left, top, right, bottom, image, color } = operation;
        if (image) {
            const data = this.cache.get(image.getPixels());
            if (data) {
                mngComposite({ data: canvas, width, height }, { data, width: image.width, height: image.height }, operation);
            }
            return;
        }
        const words = new Uint32Array(canvas.buffer), value = new Uint32Array(new Uint8Array(color).buffer)[0];
        for (let y = top; y < bottom; y++) {
            words.fill(value, y * width + left, y * width + right);
        }
    }
}

// Reads the FRAM chunk. Fields that are missing are zero.
function mngReadFraming(reader, { offset, length }) {
    const result = { mode: 0, name: "", delayChange: 0, timeoutChange: 0, clipChange: 0, syncChange: 0, delay: 0, timeout: 0, isClipRelative: false, clip: [], syncIds: [] };
    if (length === 0) {
        return result;
    }
    result.mode = reader.byteAt(offset);
    const bytes = reader.bytesAt(offset + 1, length - 1), nameEnd = bytes.indexOf(0), end = offset + length;
    result.name = decodeString(bytes);
    let position = offset + nameEnd + 2;
    if (nameEnd < 0 || position + 4 > end) {
        return result;
    }
    [ result.delayChange, result.timeoutChange, result.clipChange, result.syncChange ] = reader.bytesAt(position, 4);
    position += 4;
    if (result.delayChange !== 0 && position + 4 <= end) {
        result.delay = reader.uintBeAt(position);
        position += 4;
    }
    if (result.timeoutChange !== 0 && position + 4 <= end) {
        result.timeout = reader.uintBeAt(position);
        position += 4;
    }
    if (result.clipChange !== 0 && position + 17 <= end) {
        result.isClipRelative = reader.byteAt(position) !== 0;
        result.clip = [ 1, 5, 9, 13 ].map((i) => reader.intBeAt(position + i));
        position += 17;
    } else {
        result.clipChange = 0;
    }
    for (; result.syncChange !== 0 && position + 4 <= end; position += 4) {
        result.syncIds.push(reader.uintBeAt(position));
    }
    return result;
}

// Reads the MAGN chunk, whose length is at least 2.
function mngReadMagnification(reader, { offset, length }) {
    const ushort = (position) => reader.ushortBeAt(offset + position);
    const first = ushort(0), last = length >= 4 ? ushort(2) : first;
    // Early versions of libmng wrote the methods as 16-bit fields, which leads to lengths that are
    // otherwise impossible, except for 18.
    const isWide = [ 6, 8, 10, 12, 14, 16, 20 ].includes(length) || (length === 18 && ushort(4) <= 5 && [ 6, 8, 10, 12, 14, 16 ].every((i) => ushort(i) < 256));
    const extra = isWide ? 1 : 0;
    const factor = (position, fallback) => length >= position + 2 + extra ? Math.max(1, ushort(position + extra)) : fallback;
    const methodX = length >= 5 + extra ? reader.byteAt(offset + 4 + extra) : 0;
    const methodY = length >= 18 + extra * 2 ? reader.byteAt(offset + 17 + extra * 2) : methodX;
    const middleX = factor(5, 1), middleY = factor(7, middleX);
    return {
        first, last, methodX, methodY, middleX, middleY,
        left: factor(9, middleX), right: factor(11, middleX), top: factor(13, middleY), bottom: factor(15, middleY)
    };
}
