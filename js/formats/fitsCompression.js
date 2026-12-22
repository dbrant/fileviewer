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

// Reads big-endian values of one of the types of a FITS table: B, I, J, K (integers of 8 to 64
// bits), E, or D (floating point). Missing values are zero.
function fitsReadValues(bytes, type, count) {
    const size = FITS_TYPE_SIZES[type];
    const available = Math.min(count, Math.floor(bytes.length / size));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const values = new { B: Uint8Array, I: Int16Array, J: Int32Array, K: Float64Array, E: Float32Array, D: Float64Array }[type](count);
    if (type === "B") {
        values.set(bytes.subarray(0, available));
    } else if (type === "I") {
        for (let i = 0; i < available; i++) {
            values[i] = view.getInt16(i * 2);
        }
    } else if (type === "J") {
        for (let i = 0; i < available; i++) {
            values[i] = view.getInt32(i * 4);
        }
    } else if (type === "K") {
        for (let i = 0; i < available; i++) {
            values[i] = view.getInt32(i * 8) * 0x100000000 + view.getUint32(i * 8 + 4);
        }
    } else if (type === "E") {
        for (let i = 0; i < available; i++) {
            values[i] = view.getFloat32(i * 4);
        }
    } else {
        for (let i = 0; i < available; i++) {
            values[i] = view.getFloat64(i * 8);
        }
    }
    return values;
}

/*
 Reads one plane of a tile-compressed image, as a Float32Array of physical values, in which
 undefined ones are NaN.

 The image is split into rectangular tiles (by default, one row each). Each one is compressed
 separately, and stored as a row of a binary table, in a column with arrays of variable length,
 whose data is in the "heap" that follows the table.

 Images with floating-point values are usually quantized to integers. Each tile has its own scale
 and zero point. Random numbers might have been added before quantizing ("dithering"), which are
 subtracted again here, using the same sequence. Tiles that couldn't be quantized are in another
 column.
 */
const fitsReadCompressedPlane = (function() {

    const MAX_TILE_PIXELS = 1 << 27;

    // Quantized values with a special meaning: undefined, and exactly zero. Lossy compression can
    // make the first one lower.
    const NULL_VALUE = -2147483647;
    const ZERO_VALUE = -2147483646;

    const RANDOM_COUNT = 10000;
    let randomValues = null;

    // The specification defines this sequence.
    function getRandomValues() {
        if (!randomValues) {
            randomValues = new Float32Array(RANDOM_COUNT);
            for (let i = 0, seed = 1; i < RANDOM_COUNT; i++) {
                seed = (seed * 16807) % 2147483647;
                randomValues[i] = seed / 2147483647;
            }
        }
        return randomValues;
    }

    // Returns a parameter of the compression, which is a pair of keywords.
    function getParameter(hdu, name, defaultValue) {
        for (let i = 1; hdu.has("ZNAME" + i); i++) {
            if (hdu.getString("ZNAME" + i).toUpperCase() === name) {
                const value = hdu.getString("ZVAL" + i);
                return value === "T" ? 1 : value === "F" ? 0 : hdu.getNumber("ZVAL" + i, defaultValue);
            }
        }
        return defaultValue;
    }

    // Returns { data, complete }.
    function gunzip(bytes, maxSize) {
        if (bytes[0] !== 0x1F || bytes[1] !== 0x8B) {
            throw new Error("Invalid GZIP data.");
        }
        const flags = bytes[3];
        let p = 10;
        if (flags & 4) {
            p += 2 + (bytes[p] | (bytes[p + 1] << 8));
        }
        for (const flag of [ 8, 16 ]) {
            if (flags & flag) {
                p = bytes.indexOf(0, p) + 1 || bytes.length;
            }
        }
        return inflate(bytes.subarray(p + (flags & 2)), { raw: true, maxSize });
    }

    // With GZIP_2, all the most significant bytes come first, and so on.
    function unshuffle(bytes, count, size) {
        const result = new Uint8Array(count * size);
        for (let k = 0, p = 0; k < size; k++) {
            for (let i = k; i < result.length && p < bytes.length; i += size) {
                result[i] = bytes[p++];
            }
        }
        return result;
    }

    // Rice coding: the differences between consecutive values are mapped to 0, -1, 1, -2, 2..., and
    // are in blocks that start with the number of low bits that aren't coded.
    function decodeRice(bytes, count, blockSize, valueSize) {
        if (valueSize === 8) {
            return decodeRice64(bytes, count, blockSize);
        }
        const [ sizeBits, maxSize ] = { 1: [ 3, 6 ], 2: [ 4, 14 ], 4: [ 5, 25 ] }[valueSize];
        const values = new { 1: Uint8Array, 2: Int16Array, 4: Int32Array }[valueSize](count);
        const valueBits = valueSize * 8;
        let last = 0, p = 0;
        for (; p < valueSize; p++) {
            last = (last << 8) | bytes[p];
        }
        // The buffer has the next bits, and no others.
        let buffer = 0, bitCount = 0;
        for (let i = 0; i < count && (p < bytes.length || bitCount > 0);) {
            while (bitCount < sizeBits) {
                buffer = (buffer << 8) | bytes[p++];
                bitCount += 8;
            }
            bitCount -= sizeBits;
            const lowBits = (buffer >>> bitCount) - 1;
            buffer &= (1 << bitCount) - 1;

            const end = Math.min(i + blockSize, count);
            if (lowBits < 0) {
                values.fill(last, i, end);
                i = end;
            } else if (lowBits === maxSize) {
                // The differences aren't coded.
                for (; i < end; i++) {
                    let shift = valueBits - bitCount;
                    let difference = bitCount > 0 ? buffer << shift : 0;
                    for (shift -= 8; shift >= 0; shift -= 8) {
                        difference |= bytes[p++] << shift;
                    }
                    buffer = bitCount = 0;
                    if (shift > -8) {
                        buffer = bytes[p++];
                        bitCount = -shift;
                        difference |= buffer >>> bitCount;
                        buffer &= (1 << bitCount) - 1;
                    }
                    last = (last + ((difference >>> 1) ^ -(difference & 1))) | 0;
                    values[i] = last;
                }
            } else {
                for (; i < end; i++) {
                    // The number of zeros before the next one is the high part.
                    let zeros = 0;
                    while (buffer === 0) {
                        zeros += bitCount;
                        buffer = bytes[p++];
                        bitCount = 8;
                        if (p > bytes.length) {
                            throw new Error("Unexpected end of Rice-coded data.");
                        }
                    }
                    const length = 32 - Math.clz32(buffer);
                    zeros += bitCount - length;
                    bitCount = length - 1;
                    buffer &= (1 << bitCount) - 1;
                    while (bitCount < lowBits) {
                        buffer = (buffer << 8) | bytes[p++];
                        bitCount += 8;
                    }
                    bitCount -= lowBits;
                    const difference = (zeros << lowBits) | (buffer >>> bitCount);
                    buffer &= (1 << bitCount) - 1;
                    last = (last + ((difference >>> 1) ^ -(difference & 1))) | 0;
                    values[i] = last;
                }
            }
        }
        return values;
    }

    // The same for 64-bit values, which are rare
    function decodeRice64(bytes, count, blockSize) {
        const values = new Float64Array(count);
        let position = 0;
        const readBit = () => {
            if (position >= bytes.length * 8) {
                throw new Error("Unexpected end of Rice-coded data.");
            }
            const bit = (bytes[position >> 3] >> (7 - (position & 7))) & 1;
            position++;
            return bit;
        };
        const readBits = (n) => {
            let value = 0n;
            for (; n > 0; n--) {
                value = (value << 1n) | BigInt(readBit());
            }
            return value;
        };
        let last = readBits(64);
        for (let i = 0; i < count;) {
            const lowBits = Number(readBits(6)) - 1;
            for (const end = Math.min(i + blockSize, count); i < end; i++) {
                if (lowBits >= 0) {
                    let difference = 0n;
                    if (lowBits < 62) {
                        while (readBit() === 0) {
                            difference++;
                        }
                    }
                    difference = lowBits < 62 ? (difference << BigInt(lowBits)) | readBits(lowBits) : readBits(64);
                    last += difference & 1n ? -(difference >> 1n) - 1n : difference >> 1n;
                }
                last = BigInt.asIntN(64, last);
                values[i] = Number(last);
            }
        }
        return values;
    }

    // IRAF pixel lists: 16-bit instructions that change the current value, or that produce runs of
    // zeros or of the current value.
    function decodePlio(bytes, count) {
        const values = new Int32Array(count);
        const words = fitsReadValues(bytes, "I", bytes.length >> 1);
        if (words.length < 3) {
            return values;
        }
        // There are two versions of the header.
        const isShort = words[2] > 0;
        const start = isShort ? 3 : words[1];
        const end = Math.min(words.length, isShort ? words[2] : words[3] + words[4] * 32768);
        let value = 1, output = 0;
        for (let p = Math.max(0, start); p < end && output < count; p++) {
            const code = (words[p] >> 12) & 15, data = words[p] & 0xFFF;
            switch (code) {
                case 0: case 4: case 5: {
                    // Zeros, the current value, or zeros that end with the current value
                    const runEnd = output + data;
                    if (code === 4) {
                        values.fill(value, output, runEnd);
                    } else if (code === 5 && data > 0 && runEnd <= count) {
                        values[runEnd - 1] = value;
                    }
                    output = runEnd;
                    break;
                }
                case 1:
                    value = (words[++p] || 0) * 4096 + data;
                    break;
                case 2: value += data; break;
                case 3: value -= data; break;
                case 6: case 7:
                    value += code === 6 ? data : -data;
                    values[output++] = value;
                    break;
            }
        }
        return values;
    }

    /*
     Decodes an HCOMPRESS tile.

     The encoder replaces each 2 by 2 block of pixels with its sum (h0), its differences in each
     direction (hx and hy), and its curvature (hc). It repeats this for the sums until there is only
     one. The coefficients are optionally divided by a scale. They're stored separately for each
     quadrant, one bit plane at a time, either directly or as a tree, in which every nonzero 4-bit
     node tells which of its four children aren't zero.

     The usual software uses 32-bit arithmetic for images of up to 16 bits, and depends on how it
     overflows. For the others, isWide is true.
     */
    const decodeHcompress = (function() {

        // Values of the nodes of a tree, by the next 6 bits
        const nodeValues = new Uint8Array(64), nodeLengths = new Uint8Array(64);
        [ [ 3, 0, [ 1, 2, 4, 8 ] ], [ 4, 8, [ 3, 5, 10, 12, 15 ] ], [ 5, 26, [ 6, 7, 9, 11, 13 ] ], [ 6, 62, [ 0, 14 ] ] ].forEach(([ length, first, list ]) => {
            list.forEach((value, i) => {
                const start = (first + i) << (6 - length), end = (first + i + 1) << (6 - length);
                nodeValues.fill(value, start, end);
                nodeLengths.fill(length, start, end);
            });
        });

        class BitReader {

            constructor(bytes, position) {
                this.bytes = bytes;
                this.position = position;
                this.buffer = 0;
                this.bitCount = 0;
            }

            peek(count) {
                while (this.bitCount < count) {
                    if (this.position > this.bytes.length + 4) {
                        throw new Error("Unexpected end of HCOMPRESS data.");
                    }
                    this.buffer = ((this.buffer & 0xFFFF) << 8) | this.bytes[this.position++];
                    this.bitCount += 8;
                }
                return (this.buffer >> (this.bitCount - count)) & ((1 << count) - 1);
            }

            read(count) {
                const value = this.peek(count);
                this.bitCount -= count;
                return value;
            }

            readNode() {
                const bits = this.peek(6);
                this.bitCount -= nodeLengths[bits];
                return nodeValues[bits];
            }

            alignToByte() {
                this.bitCount -= this.bitCount % 8;
            }
        }

        // The number of times that the larger dimension can be halved
        const getLevelCount = (height, width) => 32 - Math.clz32(Math.max(height, width, 1) - 1);

        // Returns the size of each level, from the smallest to the largest.
        function getLevelSizes(size, levelCount) {
            const sizes = [ size ];
            while (sizes.length < levelCount) {
                sizes.unshift((sizes[0] + 1) >> 1);
            }
            return sizes;
        }

        function decodeQuadrant(bits, output, offset, stride, height, width, planeCount) {
            const levelCount = getLevelCount(height, width);
            const heights = getLevelSizes((height + 1) >> 1, levelCount), widths = getLevelSizes((width + 1) >> 1, levelCount);
            const nodeCount = ((height + 1) >> 1) * ((width + 1) >> 1);
            let nodes = new Uint8Array(nodeCount), parents = new Uint8Array(nodeCount);
            for (let plane = planeCount - 1; plane >= 0; plane--) {
                const format = bits.read(4);
                if (format === 0) {
                    for (let i = 0; i < nodeCount; i++) {
                        nodes[i] = bits.read(4);
                    }
                } else if (format === 15) {
                    nodes[0] = bits.readNode();
                    for (let level = 1; level < heights.length; level++) {
                        [ nodes, parents ] = [ parents, nodes ];
                        const rows = heights[level], columns = widths[level], parentColumns = (columns + 1) >> 1;
                        // The values are in reverse order.
                        for (let y = rows - 1; y >= 0; y--) {
                            for (let x = columns - 1; x >= 0; x--) {
                                const parent = parents[(y >> 1) * parentColumns + (x >> 1)];
                                const isSet = (parent >> (3 - (y & 1) * 2 - (x & 1))) & 1;
                                nodes[y * columns + x] = isSet ? bits.readNode() : 0;
                            }
                        }
                    }
                } else {
                    throw new Error("Invalid bit plane in HCOMPRESS data.");
                }
                // The last level has the bits of 2 by 2 pixels.
                const value = Math.pow(2, plane);
                for (let y = 0, i = 0; y < height; y += 2) {
                    for (let x = 0; x < width; x += 2, i++) {
                        const node = nodes[i];
                        if (node === 0) {
                            continue;
                        }
                        const p = offset + y * stride + x;
                        if (node & 8) {
                            output[p] += value;
                        }
                        if (node & 4 && x + 1 < width) {
                            output[p + 1] += value;
                        }
                        if (node & 2 && y + 1 < height) {
                            output[p + stride] += value;
                        }
                        if (node & 1 && x + 1 < width && y + 1 < height) {
                            output[p + stride + 1] += value;
                        }
                    }
                }
            }
        }

        // Moves the first half of a number of values to the even positions, and the others to the odd ones.
        function interleave(values, offset, count, step, temp) {
            const half = (count + 1) >> 1;
            for (let i = 0; i < count; i++) {
                temp[i] = values[offset + i * step];
            }
            for (let i = 0; i < half; i++) {
                values[offset + 2 * i * step] = temp[i];
            }
            for (let i = half; i < count; i++) {
                values[offset + (2 * (i - half) + 1) * step] = temp[i];
            }
        }

        // Limits a coefficient's correction to what the scaling could have changed.
        function smoothValue(target, minimum, maximum, value, factor, limit, wrap) {
            if (minimum >= maximum) {
                return value;
            }
            const difference = wrap(Math.max(Math.min(target, maximum), minimum) - wrap(value * factor));
            return wrap(value + Math.max(-limit, Math.min(limit, Math.trunc(difference / factor))));
        }

        // Adjusts the differences to make the image smoother, except at the edges.
        function smooth(values, height, width, stride, limit, wrap) {
            const { min, max } = Math;
            const smoothSlope = (p, step, target) => {
                const previous = values[p - step], next = values[p + step];
                const after = wrap(next - values[p]), before = wrap(values[p] - previous);
                values[target] = smoothValue(wrap(next - previous), wrap(min(max(after, before), 0) * 4), wrap(max(min(after, before), 0) * 4),
                    values[target], 8, limit, wrap);
            };
            for (let y = 2; y < height - 2; y += 2) {
                for (let x = 0; x < width; x += 2) {
                    smoothSlope(y * stride + x, stride * 2, (y + 1) * stride + x);
                }
            }
            for (let y = 0; y < height; y += 2) {
                for (let x = 2; x < width - 2; x += 2) {
                    smoothSlope(y * stride + x, 2, y * stride + x + 1);
                }
            }
            for (let y = 2; y < height - 2; y += 2) {
                for (let x = 2; x < width - 2; x += 2) {
                    const p = y * stride + x, center = values[p];
                    const topLeft = values[p - 2 * stride - 2], topRight = values[p - 2 * stride + 2];
                    const bottomLeft = values[p + 2 * stride - 2], bottomRight = values[p + 2 * stride + 2];
                    const slopeY = wrap(values[p + stride] * 2), slopeX = wrap(values[p + 1] * 2);
                    const a = wrap(bottomRight - center), b = wrap(center - bottomLeft), c = wrap(center - topRight), d = wrap(topLeft - center);
                    const maximum = min(wrap(max(a, 0) - slopeY - slopeX), wrap(max(b, 0) + slopeY - slopeX), wrap(max(c, 0) - slopeY + slopeX), wrap(max(d, 0) + slopeY + slopeX));
                    const minimum = max(wrap(min(a, 0) - slopeY - slopeX), wrap(min(b, 0) + slopeY - slopeX), wrap(min(c, 0) - slopeY + slopeX), wrap(min(d, 0) + slopeY + slopeX));
                    values[p + stride + 1] = smoothValue(wrap(bottomRight + topLeft - topRight - bottomLeft), wrap(minimum * 16), wrap(maximum * 16),
                        values[p + stride + 1], 64, limit, wrap);
                }
            }
        }

        // Undoes the transform. The coefficients are doubles, which are exact for all integers that
        // occur in valid data, so powers of two take the place of masks and shifts.
        function transform(values, height, width, smoothLimit, wrap) {
            const levelCount = getLevelCount(height, width);
            if (levelCount === 0) {
                return;
            }
            const temp = new Float64Array(Math.max(height, width));
            const heights = getLevelSizes(height, levelCount), widths = getLevelSizes(width, levelCount);

            // Rounds to a multiple of a power of two, with halves away from zero.
            const round = (value, unit) => wrap(Math.floor(wrap(value + (value >= 0 ? unit / 2 : unit / 2 - 1)) / unit) * unit);
            const isOdd = (value, unit) => {
                const half = Math.floor(value / unit) / 2;
                return half !== Math.floor(half);
            };

            let unit = Math.pow(2, levelCount - 1);
            values[0] = round(values[0], unit * 4);
            for (let level = 0; level < levelCount; level++, unit /= 2) {
                const rows = heights[level], columns = widths[level];
                // The last pass divides by 4 rather than by 2.
                const isLast = level === levelCount - 1, divisor = isLast ? 4 : 2;
                const roundCurvature = (value) => isLast ? value : round(value, unit);

                for (let y = 0; y < rows; y++) {
                    interleave(values, y * width, columns, 1, temp);
                }
                for (let x = 0; x < columns; x++) {
                    interleave(values, x, rows, width, temp);
                }
                if (smoothLimit > 0) {
                    smooth(values, rows, columns, width, smoothLimit, wrap);
                }

                for (let y = 0; y < rows; y += 2) {
                    const hasBottom = y + 1 < rows;
                    for (let x = 0; x < columns; x += 2) {
                        const p = y * width + x, q = p + width;
                        const hasRight = x + 1 < columns;
                        let sum = values[p];
                        if (hasBottom && hasRight) {
                            const curvature = roundCurvature(values[q + 1]);
                            let slopeY = round(values[q], unit * 2), slopeX = round(values[p + 1], unit * 2);
                            // The lowest bits that got lost are the same as those of the curvature.
                            const low0 = isOdd(curvature, unit) ? unit : 0;
                            slopeY = wrap(slopeY >= 0 ? slopeY - low0 : slopeY + low0);
                            slopeX = wrap(slopeX >= 0 ? slopeX - low0 : slopeX + low0);
                            const odd = isOdd(curvature, unit * 2) !== (isOdd(slopeY, unit * 2) !== isOdd(slopeX, unit * 2));
                            const low1 = odd ? unit * 2 : 0;
                            sum = wrap(sum >= 0 ? sum + low0 - low1 : sum + (low0 === 0 ? low1 : low0 - low1));
                            values[q + 1] = Math.floor(wrap(sum + slopeY + slopeX + curvature) / divisor);
                            values[q] = Math.floor(wrap(sum + slopeY - slopeX - curvature) / divisor);
                            values[p + 1] = Math.floor(wrap(sum - slopeY + slopeX - curvature) / divisor);
                            values[p] = Math.floor(wrap(sum - slopeY - slopeX + curvature) / divisor);
                        } else if (hasBottom || hasRight) {
                            const other = hasBottom ? q : p + 1;
                            const slope = round(values[other], unit * 2);
                            const low1 = isOdd(slope, unit * 2) ? unit * 2 : 0;
                            sum = wrap(sum >= 0 ? sum - low1 : sum + low1);
                            values[other] = Math.floor(wrap(sum + slope) / divisor);
                            values[p] = Math.floor(wrap(sum - slope) / divisor);
                        } else {
                            values[p] = Math.floor(sum / divisor);
                        }
                    }
                }
            }
        }

        return function(bytes, width, height, isSmooth, isWide) {
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
            if (bytes.length < 25 || view.getUint16(0) !== 0xDD99 || view.getInt32(2) !== height || view.getInt32(6) !== width) {
                throw new Error("Invalid header in HCOMPRESS data.");
            }
            const scale = view.getInt32(10);
            const sum = view.getInt32(14) * 0x100000000 + view.getUint32(18);
            const planeCounts = [ bytes[22], bytes[23], bytes[24] ];
            if (Math.max(...planeCounts) > 64) {
                throw new Error("Invalid header in HCOMPRESS data.");
            }

            const wrap = isWide ? (value) => value : (value) => value | 0;
            const values = new Float64Array(width * height);
            const bits = new BitReader(bytes, 25);
            const halfWidth = (width + 1) >> 1, halfHeight = (height + 1) >> 1;
            decodeQuadrant(bits, values, 0, width, halfHeight, halfWidth, planeCounts[0]);
            decodeQuadrant(bits, values, halfWidth, width, halfHeight, width >> 1, planeCounts[1]);
            decodeQuadrant(bits, values, width * halfHeight, width, height >> 1, halfWidth, planeCounts[1]);
            decodeQuadrant(bits, values, width * halfHeight + halfWidth, width, height >> 1, width >> 1, planeCounts[2]);
            if (bits.read(4) !== 0) {
                throw new Error("Invalid bit planes in HCOMPRESS data.");
            }
            bits.alignToByte();
            for (let i = 0; i < values.length; i++) {
                if (values[i] !== 0 && bits.read(1) === 1) {
                    values[i] = -values[i];
                }
            }

            values[0] = wrap(sum);
            if (scale > 1) {
                for (let i = 0; i < values.length; i++) {
                    values[i] = isWide ? values[i] * scale : Math.imul(values[i], scale);
                }
            }
            transform(values, height, width, isSmooth ? scale >> 1 : 0, wrap);
            return values;
        };
    })();

    // Reads values that were compressed with GZIP or not at all. Their size can differ from that of
    // the image, since quantized values have 32 bits.
    function readPlainValues(bytes, count, isFloat, isShuffled, defaultSize) {
        const actualSize = Math.floor(bytes.length / count);
        const size = [ 1, 2, 4, 8 ].includes(actualSize) ? actualSize : defaultSize;
        return fitsReadValues(isShuffled ? unshuffle(bytes, count, size) : bytes, { 1: "B", 2: "I", 4: isFloat ? "E" : "J", 8: isFloat ? "D" : "K" }[size], count);
    }

    class CompressedImage {

        constructor(reader, hdu) {
            this.reader = reader;
            this.hdu = hdu;
            this.rowSize = hdu.getNumber("NAXIS1", 0);
            this.rowCount = hdu.getNumber("NAXIS2", 0);
            this.heapOffset = hdu.dataOffset + hdu.getNumber("THEAP", this.rowSize * this.rowCount);
            this.columns = {};
            hdu.getColumns().forEach((column) => {
                if (column.count > 0) {
                    this.columns[column.name.toUpperCase()] = column;
                }
            });
            if (!(this.rowSize > 0) || !this.columns.COMPRESSED_DATA) {
                throw new Error("This compressed image has no data.");
            }

            this.algorithm = hdu.getString("ZCMPTYPE").toUpperCase();
            this.blockSize = Math.max(1, Math.trunc(getParameter(hdu, "BLOCKSIZE", 32))) || 32;
            this.valueSize = getParameter(hdu, "BYTEPIX", 4);
            if (![ 1, 2, 8 ].includes(this.valueSize)) {
                this.valueSize = 4;
            }
            this.isSmooth = getParameter(hdu, "SMOOTH", 0) !== 0;

            this.isFloat = hdu.bitpix < 0;
            const quantization = hdu.getString("ZQUANTIZ", "NO_DITHER").toUpperCase();
            this.isQuantized = this.isFloat && quantization !== "NONE" && (this.columns.ZSCALE !== undefined || hdu.has("ZSCALE"));
            this.isDithered = quantization.startsWith("SUBTRACTIVE_DITHER");
            this.keepsZeros = quantization === "SUBTRACTIVE_DITHER_2";
            this.ditherSeed = hdu.getNumber("ZDITHER0", 1);

            this.zero = hdu.getNumber("BZERO", 0);
            this.scale = hdu.getNumber("BSCALE", 1) || 1;
            this.blank = hdu.has("ZBLANK") ? hdu.getNumber("ZBLANK", NULL_VALUE) : this.isFloat ? null : hdu.has("BLANK") ? hdu.getNumber("BLANK", NULL_VALUE) : null;
        }

        // Returns a number from the table, or if there is no such column, from the header.
        getTileNumber(name, row, defaultValue) {
            const column = this.columns[name];
            if (!column) {
                return this.hdu.getNumber(name, defaultValue);
            }
            const bytes = this.reader.bytesAt(this.hdu.dataOffset + row * this.rowSize + column.offset, FITS_TYPE_SIZES[column.type] || 1);
            return "BIJKED".includes(column.type) ? fitsReadValues(bytes, column.type, 1)[0] : defaultValue;
        }

        // Returns the bytes of an array of variable length.
        getTileData(name, row) {
            const column = this.columns[name];
            if (!column) {
                return new Uint8Array(0);
            }
            const { reader } = this;
            const position = this.hdu.dataOffset + row * this.rowSize + column.offset;
            const isLong = column.type === "Q";
            if (!isLong && column.type !== "P") {
                throw new Error("The compressed data is in an unexpected type of column.");
            }
            const count = isLong ? reader.ulongBeAt(position) : reader.uintBeAt(position);
            const offset = isLong ? reader.ulongBeAt(position + 8) : reader.uintBeAt(position + 4);
            return count > 0 ? reader.bytesAt(this.heapOffset + offset, count * (FITS_TYPE_SIZES[column.arrayType] || 1)) : new Uint8Array(0);
        }

        gunzipTile(bytes, count) {
            const { data, complete } = gunzip(bytes, count * 8 + 1);
            if (!complete) {
                this.reader.addWarning("A part of the image is damaged.");
            }
            return data;
        }

        // Returns the values of a tile as they were before the compression, and whether they're
        // still quantized. Returns null if there is no data.
        decompressTile(row, width, count) {
            const { algorithm, isFloat } = this;
            const elementSize = Math.abs(this.hdu.bitpix) / 8;
            const data = this.getTileData("COMPRESSED_DATA", row);
            if (data.length === 0) {
                // Tiles for which the usual algorithm isn't suitable
                const zipped = this.getTileData("GZIP_COMPRESSED_DATA", row);
                if (zipped.length > 0) {
                    return { values: readPlainValues(this.gunzipTile(zipped, count), count, isFloat, false, elementSize) };
                }
                const plain = this.getTileData("UNCOMPRESSED_DATA", row);
                const type = plain.length > 0 ? this.columns.UNCOMPRESSED_DATA.arrayType : "";
                return "BIJKED".includes(type) && type !== "" ? { values: fitsReadValues(plain, type, count) } : null;
            }

            if (algorithm === "GZIP_1" || algorithm === "GZIP_2" || algorithm === "NOCOMPRESS") {
                const bytes = algorithm === "NOCOMPRESS" ? data : this.gunzipTile(data, count);
                const { isQuantized } = this;
                return { values: readPlainValues(bytes, count, isFloat && !isQuantized, algorithm === "GZIP_2", isQuantized ? 4 : elementSize), isQuantized };
            }
            // The others are only for integers.
            const isQuantized = isFloat;
            switch (algorithm) {
                case "RICE_1": case "RICE_ONE":
                    return { values: decodeRice(data, count, this.blockSize, this.valueSize), isQuantized };
                case "PLIO_1":
                    return { values: decodePlio(data, count), isQuantized };
                case "HCOMPRESS_1":
                    return { values: decodeHcompress(data, width, count / width, this.isSmooth, Math.abs(this.hdu.bitpix) > 16), isQuantized };
                default:
                    throw new Error("Unsupported compression: " + algorithm);
            }
        }

        // Converts values into physical ones.
        convertValues(values, row, isQuantized) {
            const output = new Float32Array(values.length);
            const blank = this.columns.ZBLANK ? this.getTileNumber("ZBLANK", row, null) : this.blank;
            if (!this.isFloat) {
                // Lossy compression can lead to values outside of the range, which wrap around.
                const typed = this.hdu.bitpix === 8 ? new Uint8Array(1) : this.hdu.bitpix === 16 ? new Int16Array(1) : this.hdu.bitpix === 32 ? new Int32Array(1) : new Float64Array(1);
                const { zero, scale } = this;
                for (let i = 0; i < values.length; i++) {
                    typed[0] = values[i];
                    const value = typed[0];
                    output[i] = value === blank ? NaN : zero + scale * value;
                }
            } else if (!isQuantized) {
                for (let i = 0; i < values.length; i++) {
                    output[i] = isFinite(values[i]) ? values[i] : NaN;
                }
            } else {
                const scale = this.getTileNumber("ZSCALE", row, 1), zero = this.getTileNumber("ZZERO", row, 0);
                const { isDithered, keepsZeros } = this;
                const random = getRandomValues();
                let seed = (((row + this.ditherSeed - 1) % RANDOM_COUNT) + RANDOM_COUNT) % RANDOM_COUNT || 0;
                let next = Math.floor(random[seed] * 500);
                for (let i = 0; i < values.length; i++) {
                    const value = values[i];
                    if (value <= NULL_VALUE || value === blank) {
                        output[i] = NaN;
                    } else if (keepsZeros && value === ZERO_VALUE) {
                        output[i] = 0;
                    } else {
                        output[i] = (isDithered ? value - random[next] + 0.5 : value) * scale + zero;
                    }
                    if (++next === RANDOM_COUNT) {
                        seed = (seed + 1) % RANDOM_COUNT;
                        next = Math.floor(random[seed] * 500);
                    }
                }
            }
            return output;
        }

        readPlane(plane) {
            const { reader, hdu } = this;
            const [ width, height ] = hdu.axes;
            const tileSizes = hdu.getTileSizes();
            const tileCounts = hdu.axes.map((size, i) => Math.ceil(size / tileSizes[i]));

            // Find the first tile that has a part of this plane, and where the plane is inside of it.
            let firstRow = 0, depth = 1, planeInTile = 0;
            for (let i = 2, rest = plane, stride = tileCounts[0] * tileCounts[1]; i < hdu.axes.length; i++) {
                const coordinate = rest % hdu.axes[i], tile = Math.floor(coordinate / tileSizes[i]);
                rest = Math.floor(rest / hdu.axes[i]);
                firstRow += tile * stride;
                stride *= tileCounts[i];
                planeInTile += (coordinate % tileSizes[i]) * depth;
                depth *= Math.min(tileSizes[i], hdu.axes[i] - tile * tileSizes[i]);
            }

            const output = new Float32Array(width * height).fill(NaN);
            for (let y = 0, row = firstRow; y < height; y += tileSizes[1]) {
                for (let x = 0; x < width; x += tileSizes[0], row++) {
                    if (row >= this.rowCount || hdu.dataOffset + (row + 1) * this.rowSize > reader.length()) {
                        reader.addWarning("The file is truncated. A part of the image is missing.");
                        return output;
                    }
                    const tileWidth = Math.min(tileSizes[0], width - x), tileHeight = Math.min(tileSizes[1], height - y);
                    const count = tileWidth * tileHeight * depth;
                    if (count > MAX_TILE_PIXELS) {
                        throw new Error("The compressed parts of this image are too large.");
                    }
                    let tile = null;
                    try {
                        tile = this.decompressTile(row, tileWidth, count);
                    } catch (e) {
                        if (/^Unsupported/.test(e.message)) {
                            throw e;
                        }
                        reader.addWarning("A part of the image is damaged. " + e.message);
                    }
                    if (!tile) {
                        continue;
                    }
                    const values = this.convertValues(tile.values, row, tile.isQuantized);
                    for (let i = 0; i < tileHeight; i++) {
                        const start = (planeInTile * tileHeight + i) * tileWidth;
                        output.set(values.subarray(start, start + tileWidth), (y + i) * width + x);
                    }
                }
            }
            return output;
        }
    }

    return function(reader, hdu, plane) {
        hdu.compressedImage = hdu.compressedImage || new CompressedImage(reader, hdu);
        return hdu.compressedImage.readPlane(plane);
    };
})();
