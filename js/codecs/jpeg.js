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
 Decodes JPEG images. Browsers do this too, but not for the kinds of JPEG that are embedded in
 other formats: lossless, more than 8 bits per sample, or without tables of their own.

 Supports Huffman-coded baseline, extended, progressive, and lossless images, with 2 to 16 bits
 per sample. Arithmetic coding and hierarchical images are not supported.

 If autoColor is true, YCbCr images are converted to RGB if the stream indicates that they are
 YCbCr, according to the same rules as libjpeg.

 Returns { width, height, components, precision, isSigned, colorConverted, adobe, samples },
 with the samples interleaved by pixel. Throws an error if there is nothing to return, but
 damaged or truncated images are returned as far as they could be decoded.
 */
const jpegDecode = (function() {

    const MAX_SAMPLES = 1 << 28;

    // Order in which the coefficients of a block are stored.
    const ZIGZAG = new Uint8Array([
        0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
        12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
        35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
        58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
    ]);

    // Cosine basis for the inverse DCT, indexed by x * 8 + u.
    const IDCT = new Float64Array(64).map((_, i) => {
        const x = i >> 3, u = i & 7;
        return (u === 0 ? Math.SQRT1_2 : 1) / 2 * Math.cos((2 * x + 1) * u * Math.PI / 16);
    });

    const LOOKUP_BITS = 9;

    class HuffmanTable {
        constructor(counts, values) {
            // For codes up to LOOKUP_BITS long: (code length << 8) | value, or 0.
            this.lookup = new Uint16Array(1 << LOOKUP_BITS);
            this.maxCode = new Int32Array(18);
            this.valueOffset = new Int32Array(17);
            this.values = values;
            let code = 0, k = 0;
            for (let length = 1; length <= 16; length++) {
                this.valueOffset[length] = k - code;
                for (let i = 0; i < counts[length - 1]; i++, code++, k++) {
                    if (code >= (1 << length)) {
                        throw new Error("Invalid Huffman table in JPEG data.");
                    }
                    if (length <= LOOKUP_BITS) {
                        const shift = LOOKUP_BITS - length;
                        this.lookup.fill((length << 8) | values[k], code << shift, (code + 1) << shift);
                    }
                }
                this.maxCode[length] = counts[length - 1] > 0 ? code - 1 : -1;
                code <<= 1;
            }
            this.maxCode[17] = 0x7FFFFFFF;
        }
    }

    class Decoder {

        constructor(data, autoColor) {
            this.data = data;
            this.autoColor = autoColor;
            this.dcTables = [];
            this.acTables = [];
            this.quantTables = [];
            this.components = null;
            this.restartInterval = 0;
            this.isJfif = false;
            this.adobeTransform = -1;
            this.position = 2;
            this.resetBits();
        }

        ushortAt(offset) {
            if (offset + 1 >= this.data.length) {
                throw new Error("Unexpected end of JPEG data.");
            }
            return (this.data[offset] << 8) | this.data[offset + 1];
        }

        stringAt(offset, length) {
            return String.fromCharCode(...this.data.subarray(offset, offset + length));
        }

        nextMarker() {
            const data = this.data;
            for (; this.position < data.length - 1; this.position++) {
                const next = data[this.position + 1];
                if (data[this.position] === 0xFF && next !== 0 && next !== 0xFF) {
                    this.position += 2;
                    return next;
                }
            }
            return 0xD9;
        }

        decode() {
            const data = this.data;
            if (data.length < 4 || data[0] !== 0xFF || data[1] !== 0xD8) {
                throw new Error("This is not JPEG data.");
            }
            for (let marker = this.nextMarker(); marker !== 0xD9; marker = this.nextMarker()) {
                if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
                    continue;
                }
                const start = this.position;
                let length;
                try {
                    length = this.ushortAt(start);
                } catch (e) {
                    break;
                }
                this.position += length;
                if (marker === 0xC4) {
                    this.readHuffmanTables(start + 2, start + length);
                } else if (marker === 0xDB) {
                    this.readQuantTables(start + 2, start + length);
                } else if (marker === 0xDD) {
                    this.restartInterval = this.ushortAt(start + 2);
                } else if (marker >= 0xC0 && marker <= 0xC3) {
                    if (this.components) {
                        throw new Error("The JPEG data has more than one frame.");
                    }
                    this.isProgressive = marker === 0xC2;
                    this.isLossless = marker === 0xC3;
                    this.readFrameHeader(start, length);
                } else if (marker >= 0xC5 && marker <= 0xC7) {
                    throw new Error("Hierarchical JPEG is not supported.");
                } else if (marker > 0xC8 && marker <= 0xCF) {
                    throw new Error("Arithmetic-coded JPEG is not supported.");
                } else if (marker === 0xDA) {
                    if (!this.components) {
                        throw new Error("The JPEG data has no frame header.");
                    }
                    try {
                        this.readScan(start, length);
                    } catch (e) {
                        console.log("Incomplete JPEG scan: " + e);
                        break;
                    }
                } else if (marker === 0xE0 && this.stringAt(start + 2, 4) === "JFIF") {
                    this.isJfif = true;
                } else if (marker === 0xEE && length >= 14 && this.stringAt(start + 2, 5) === "Adobe") {
                    this.adobeTransform = data[start + 13];
                }
            }
            if (!this.components) {
                throw new Error("The JPEG data has no frame header.");
            }
            return this.isLossless ? this.buildLosslessImage() : this.buildDctImage();
        }

        readHuffmanTables(position, end) {
            while (position + 17 <= Math.min(end, this.data.length)) {
                const type = this.data[position] >> 4, id = this.data[position] & 3;
                const counts = this.data.subarray(position + 1, position + 17);
                const total = counts.reduce((sum, count) => sum + count, 0);
                position += 17;
                (type === 0 ? this.dcTables : this.acTables)[id] = new HuffmanTable(counts, this.data.slice(position, position + total));
                position += total;
            }
        }

        readQuantTables(position, end) {
            while (position < end) {
                const is16Bit = (this.data[position] >> 4) !== 0, id = this.data[position] & 3;
                position++;
                const table = new Int32Array(64);
                for (let i = 0; i < 64; i++) {
                    table[ZIGZAG[i]] = is16Bit ? this.ushortAt(position + i * 2) : this.data[position + i];
                }
                position += is16Bit ? 128 : 64;
                this.quantTables[id] = table;
            }
        }

        // An image that starts out with an unknown height has it in a DNL segment instead,
        // after the first scan.
        findHeight(position) {
            for (; position + 5 < this.data.length; position++) {
                if (this.data[position] === 0xFF && this.data[position + 1] === 0xDC && this.ushortAt(position + 2) === 4) {
                    return this.ushortAt(position + 4);
                }
            }
            return 0;
        }

        readFrameHeader(start, length) {
            const data = this.data;
            this.precision = data[start + 2];
            this.height = this.ushortAt(start + 3) || this.findHeight(start + length);
            this.width = this.ushortAt(start + 5);
            const count = data[start + 7];
            if (this.width === 0 || this.height === 0 || count === 0 || length < 8 + count * 3 || start + length > data.length
                || this.width * this.height * count > MAX_SAMPLES || this.precision < 2 || this.precision > 16) {
                throw new Error("Invalid JPEG frame header.");
            }
            const components = [];
            for (let i = 0, p = start + 8; i < count; i++, p += 3) {
                components.push({ id: data[p], h: Math.max(1, data[p + 1] >> 4), v: Math.max(1, data[p + 1] & 0xF), quantId: data[p + 2] & 3, pred: 0 });
            }
            this.maxH = Math.max(...components.map((c) => c.h));
            this.maxV = Math.max(...components.map((c) => c.v));

            // In a lossless image, the unit of coding is a single sample.
            const blockSize = this.isLossless ? 1 : 8;
            this.mcusPerLine = Math.ceil(this.width / (blockSize * this.maxH));
            this.mcusPerColumn = Math.ceil(this.height / (blockSize * this.maxV));
            for (const c of components) {
                c.width = Math.ceil(this.width * c.h / this.maxH);
                c.height = Math.ceil(this.height * c.v / this.maxV);
                // Blocks that actually cover the component, and the number including padding.
                c.blocksPerLine = Math.ceil(c.width / blockSize);
                c.blocksPerColumn = Math.ceil(c.height / blockSize);
                c.stride = this.mcusPerLine * c.h;
                c.rows = this.mcusPerColumn * c.v;
                if (this.isLossless) {
                    c.plane = new Uint16Array(c.stride * c.rows);
                } else {
                    c.coefficients = new Int16Array(c.stride * c.rows * 64);
                }
            }
            this.components = components;
        }

        readScan(start, length) {
            const data = this.data;
            const count = data[start + 2];
            if (count === 0 || length < 6 + count * 2) {
                throw new Error("Invalid JPEG scan header.");
            }
            const scan = [];
            for (let i = 0; i < count; i++) {
                const id = data[start + 3 + i * 2], tables = data[start + 4 + i * 2];
                const c = this.components.find((component) => component.id === id) || this.components[i];
                if (!c) {
                    throw new Error("A JPEG scan refers to an unknown component.");
                }
                c.dcTable = this.dcTables[(tables >> 4) & 3];
                c.acTable = this.acTables[tables & 3];
                c.pred = 0;
                scan.push(c);
            }
            const p = start + 3 + count * 2;
            const spectralStart = data[p], spectralEnd = Math.min(data[p + 1], 63), high = data[p + 2] >> 4, low = data[p + 2] & 0xF;
            this.resetBits();
            this.eobRun = 0;
            if (this.isLossless) {
                this.decodeLosslessScan(scan, spectralStart, low);
            } else {
                this.decodeDctScan(scan, spectralStart, spectralEnd, high, low);
            }
        }

        resetBits() {
            this.bitBuffer = 0;
            this.bitCount = 0;
            this.paddingCount = 0;
        }

        fillBits() {
            const data = this.data;
            while (this.bitCount <= 24) {
                let b = 0;
                if (this.position < data.length && (data[this.position] !== 0xFF || data[this.position + 1] === 0)) {
                    b = data[this.position];
                    this.position += b === 0xFF ? 2 : 1;
                } else {
                    // Don't go past the marker. From here on, there are only zeros.
                    this.paddingCount += 8;
                }
                this.bitBuffer |= b << (24 - this.bitCount);
                this.bitCount += 8;
            }
        }

        readBits(count) {
            if (count === 0) {
                return 0;
            }
            if (this.bitCount < count) {
                this.fillBits();
            }
            const value = this.bitBuffer >>> (32 - count);
            this.bitBuffer <<= count;
            this.bitCount -= count;
            return value;
        }

        readHuffman(table) {
            if (!table) {
                throw new Error("A JPEG scan uses an undefined Huffman table.");
            }
            if (this.bitCount < 16) {
                this.fillBits();
            }
            const entry = table.lookup[this.bitBuffer >>> (32 - LOOKUP_BITS)];
            if (entry !== 0) {
                const length = entry >> 8;
                this.bitBuffer <<= length;
                this.bitCount -= length;
                return entry & 0xFF;
            }
            let length = LOOKUP_BITS;
            let code = this.readBits(length);
            while (code > table.maxCode[length]) {
                code = (code << 1) | this.readBits(1);
                length++;
                if (length > 16) {
                    throw new Error("Invalid Huffman code in JPEG data.");
                }
            }
            return table.values[table.valueOffset[length] + code];
        }

        // Reads a signed value of the given number of bits.
        receiveExtend(size) {
            if (size === 0) {
                return 0;
            }
            if (size >= 16) {
                // Occurs only in lossless images, and has no bits following it.
                return 32768;
            }
            const value = this.readBits(size);
            return value < (1 << (size - 1)) ? value - (1 << size) + 1 : value;
        }

        // Skips to the next restart marker, and resets the state of the decoder.
        restart(scan) {
            const data = this.data;
            this.resetBits();
            for (; this.position < data.length - 1; this.position++) {
                const next = data[this.position + 1];
                if (data[this.position] === 0xFF && next >= 0xD0 && next <= 0xD7) {
                    this.position += 2;
                    break;
                }
                if (data[this.position] === 0xFF && next !== 0 && next !== 0xFF) {
                    throw new Error("Missing restart marker.");
                }
            }
            scan.forEach((c) => c.pred = 0);
            this.eobRun = 0;
        }

        // Checks whether the data for this scan, or for this restart interval, has run out.
        // If so, there's nothing to decode until the next restart marker, if any.
        isPastEnd() {
            if (this.paddingCount <= this.bitCount) {
                return false;
            }
            if (this.restartInterval === 0) {
                throw new Error("Unexpected end of scan.");
            }
            return true;
        }

        decodeDctScan(scan, spectralStart, spectralEnd, high, low) {
            let decodeBlock;
            if (!this.isProgressive) {
                decodeBlock = (c, offset) => this.decodeBaseline(c, offset);
            } else if (spectralStart === 0) {
                decodeBlock = high === 0 ? (c, offset) => {
                    c.pred += this.receiveExtend(this.readHuffman(c.dcTable)) * (1 << low);
                    c.coefficients[offset] = c.pred;
                } : (c, offset) => {
                    if (this.readBits(1)) {
                        c.coefficients[offset] |= 1 << low;
                    }
                };
            } else {
                decodeBlock = high === 0 ? (c, offset) => this.decodeAcFirst(c, offset, spectralStart, spectralEnd, low)
                    : (c, offset) => this.decodeAcRefine(c, offset, spectralStart, spectralEnd, low);
            }

            // A scan with one component covers only the blocks that are in the image.
            const single = scan.length === 1 ? scan[0] : null;
            const total = single ? single.blocksPerLine * single.blocksPerColumn : this.mcusPerLine * this.mcusPerColumn;
            const perLine = single ? single.blocksPerLine : this.mcusPerLine;
            for (let mcu = 0; mcu < total; mcu++) {
                if (mcu > 0 && this.restartInterval > 0 && mcu % this.restartInterval === 0) {
                    this.restart(scan);
                }
                if (this.isPastEnd()) {
                    continue;
                }
                const row = Math.floor(mcu / perLine), column = mcu % perLine;
                if (single) {
                    decodeBlock(single, (row * single.stride + column) * 64);
                } else {
                    for (const c of scan) {
                        for (let v = 0; v < c.v; v++) {
                            for (let h = 0; h < c.h; h++) {
                                decodeBlock(c, ((row * c.v + v) * c.stride + column * c.h + h) * 64);
                            }
                        }
                    }
                }
            }
        }

        decodeBaseline(c, offset) {
            c.pred += this.receiveExtend(this.readHuffman(c.dcTable));
            c.coefficients[offset] = c.pred;
            for (let k = 1; k < 64; k++) {
                const code = this.readHuffman(c.acTable);
                const size = code & 15, run = code >> 4;
                if (size === 0) {
                    if (run < 15) {
                        break;
                    }
                    k += 15;
                    continue;
                }
                k += run;
                if (k > 63) {
                    break;
                }
                c.coefficients[offset + ZIGZAG[k]] = this.receiveExtend(size);
            }
        }

        decodeAcFirst(c, offset, start, end, low) {
            if (this.eobRun > 0) {
                this.eobRun--;
                return;
            }
            for (let k = start; k <= end; k++) {
                const code = this.readHuffman(c.acTable);
                const size = code & 15, run = code >> 4;
                if (size === 0) {
                    if (run < 15) {
                        this.eobRun = (1 << run) - 1 + this.readBits(run);
                        break;
                    }
                    k += 15;
                    continue;
                }
                k += run;
                if (k > 63) {
                    break;
                }
                c.coefficients[offset + ZIGZAG[k]] = this.receiveExtend(size) * (1 << low);
            }
        }

        decodeAcRefine(c, offset, start, end, low) {
            const coefficients = c.coefficients;
            const bit = 1 << low;
            const refine = (index) => {
                if (this.readBits(1) && (coefficients[index] & bit) === 0) {
                    coefficients[index] += coefficients[index] >= 0 ? bit : -bit;
                }
            };
            let k = start;
            if (this.eobRun === 0) {
                for (; k <= end; k++) {
                    const code = this.readHuffman(c.acTable);
                    let run = code >> 4, newValue = 0;
                    if ((code & 15) !== 0) {
                        newValue = this.readBits(1) ? bit : -bit;
                    } else if (run < 15) {
                        this.eobRun = (1 << run) + this.readBits(run);
                        break;
                    }
                    // Skip the given number of zeros, refining any other coefficients.
                    for (; k <= end; k++) {
                        const index = offset + ZIGZAG[k];
                        if (coefficients[index] !== 0) {
                            refine(index);
                        } else if (run === 0) {
                            if (newValue !== 0) {
                                coefficients[index] = newValue;
                            }
                            break;
                        } else {
                            run--;
                        }
                    }
                }
            }
            if (this.eobRun > 0) {
                for (; k <= end; k++) {
                    const index = offset + ZIGZAG[k];
                    if (coefficients[index] !== 0) {
                        refine(index);
                    }
                }
                this.eobRun--;
            }
        }

        // Inverse-transforms a component into a plane of samples.
        transform(c) {
            const quant = this.quantTables[c.quantId];
            if (!quant) {
                throw new Error("The JPEG data uses an undefined quantization table.");
            }
            const maxValue = (1 << this.precision) - 1, center = 1 << (this.precision - 1);
            const stride = c.stride * 8;
            const plane = new Uint16Array(stride * c.rows * 8);
            const temp = new Float64Array(64);
            const coefficients = c.coefficients;
            const clamp = (v) => v < 0 ? 0 : v > maxValue ? maxValue : v;

            for (let row = 0; row < c.blocksPerColumn; row++) {
                for (let column = 0; column < c.blocksPerLine; column++) {
                    const source = (row * c.stride + column) * 64;
                    const target = row * 8 * stride + column * 8;
                    let lastRow = -1, acSum = 0;
                    for (let i = 0; i < 64; i++) {
                        if (coefficients[source + i] !== 0) {
                            lastRow = i >> 3;
                            acSum |= i;
                        }
                    }
                    if (acSum === 0) {
                        const value = clamp(Math.round(coefficients[source] * quant[0] / 8) + center);
                        for (let y = 0; y < 8; y++) {
                            plane.fill(value, target + y * stride, target + y * stride + 8);
                        }
                        continue;
                    }
                    for (let y = 0; y <= lastRow; y++) {
                        const s = source + y * 8, q = y * 8;
                        const c0 = coefficients[s] * quant[q], c1 = coefficients[s + 1] * quant[q + 1];
                        const c2 = coefficients[s + 2] * quant[q + 2], c3 = coefficients[s + 3] * quant[q + 3];
                        const c4 = coefficients[s + 4] * quant[q + 4], c5 = coefficients[s + 5] * quant[q + 5];
                        const c6 = coefficients[s + 6] * quant[q + 6], c7 = coefficients[s + 7] * quant[q + 7];
                        for (let x = 0, t = 0; x < 8; x++, t += 8) {
                            temp[q + x] = c0 * IDCT[t] + c1 * IDCT[t + 1] + c2 * IDCT[t + 2] + c3 * IDCT[t + 3]
                                + c4 * IDCT[t + 4] + c5 * IDCT[t + 5] + c6 * IDCT[t + 6] + c7 * IDCT[t + 7];
                        }
                    }
                    for (let y = 0; y < 8; y++) {
                        for (let x = 0; x < 8; x++) {
                            let sum = 0;
                            for (let v = 0; v <= lastRow; v++) {
                                sum += temp[v * 8 + x] * IDCT[y * 8 + v];
                            }
                            plane[target + y * stride + x] = clamp(Math.round(sum) + center);
                        }
                    }
                }
            }
            return { data: plane, stride };
        }

        buildDctImage() {
            const planes = this.components.map((c) => {
                const plane = this.transform(c);
                c.coefficients = null;
                const doubleH = this.maxH === c.h * 2, doubleV = this.maxV === c.v * 2;
                const isSupported = (doubleH || this.maxH === c.h) && (doubleV || this.maxV === c.v);
                if ((doubleH || doubleV) && isSupported) {
                    return upsample(plane, c.width, c.height, doubleH, doubleV);
                }
                return Object.assign(plane, { h: c.h / this.maxH, v: c.v / this.maxV });
            });
            const result = this.interleave(planes);
            if (this.autoColor && this.isYcc()) {
                jpegConvertYccToRgb(result.samples, result.precision, result.components);
                if (result.components === 4) {
                    // YCCK turns into the complement of CMY.
                    const maxValue = (1 << result.precision) - 1;
                    for (let i = 0; i < result.samples.length; i += 4) {
                        for (let k = 0; k < 3; k++) {
                            result.samples[i + k] = maxValue - result.samples[i + k];
                        }
                    }
                }
                result.colorConverted = true;
            }
            return result;
        }

        isYcc() {
            if (this.components.length === 4) {
                return this.adobeTransform === 2;
            }
            if (this.components.length !== 3) {
                return false;
            }
            if (this.isJfif) {
                return true;
            }
            if (this.adobeTransform >= 0) {
                return this.adobeTransform !== 0;
            }
            return String.fromCharCode(...this.components.map((c) => c.id)) !== "RGB";
        }

        interleave(planes) {
            const { width, height } = this;
            const count = planes.length;
            const samples = new Uint16Array(width * height * count);
            planes.forEach((plane, i) => {
                const h = plane.h || 1, v = plane.v || 1;
                for (let y = 0, target = i; y < height; y++) {
                    const row = Math.floor(y * v) * plane.stride;
                    for (let x = 0; x < width; x++, target += count) {
                        samples[target] = plane.data[row + (h === 1 ? x : Math.floor(x * h))];
                    }
                }
            });
            return { width, height, components: count, precision: this.precision, isSigned: false, colorConverted: false,
                adobe: this.adobeTransform >= 0, samples };
        }

        decodeLosslessScan(scan, predictor, pointTransform) {
            this.pointTransform = pointTransform;
            const initial = 1 << (this.precision - pointTransform - 1);
            const single = scan.length === 1;
            const total = single ? scan[0].width * scan[0].height : this.mcusPerLine * this.mcusPerColumn;
            const perLine = single ? scan[0].width : this.mcusPerLine;

            // On the row where a restart interval begins, prediction works like on the first
            // row of the image.
            let restartRow = 0, restartMcu = 0;
            for (let mcu = 0; mcu < total; mcu++) {
                const row = Math.floor(mcu / perLine), column = mcu % perLine;
                if (mcu > 0 && this.restartInterval > 0 && mcu % this.restartInterval === 0) {
                    this.restart(scan);
                    restartRow = row;
                    restartMcu = mcu;
                }
                if (this.isPastEnd()) {
                    continue;
                }
                for (const c of scan) {
                    const plane = c.plane, stride = c.stride;
                    const hCount = single ? 1 : c.h, vCount = single ? 1 : c.v;
                    for (let v = 0; v < vCount; v++) {
                        for (let h = 0; h < hCount; h++) {
                            const x = column * hCount + h, y = row * vCount + v;
                            const i = y * stride + x;
                            let prediction;
                            if (y === restartRow * vCount) {
                                prediction = x === 0 || (mcu === restartMcu && h === 0) ? initial : plane[i - 1];
                            } else if (x === 0) {
                                prediction = plane[i - stride];
                            } else {
                                const a = plane[i - 1], b = plane[i - stride], ab = plane[i - stride - 1];
                                switch (predictor) {
                                    case 2: prediction = b; break;
                                    case 3: prediction = ab; break;
                                    case 4: prediction = a + b - ab; break;
                                    case 5: prediction = a + ((b - ab) >> 1); break;
                                    case 6: prediction = b + ((a - ab) >> 1); break;
                                    case 7: prediction = (a + b) >> 1; break;
                                    default: prediction = a; break;
                                }
                            }
                            plane[i] = prediction + this.receiveExtend(this.readHuffman(c.dcTable));
                        }
                    }
                }
            }
        }

        buildLosslessImage() {
            const planes = this.components.map((c) => {
                const shift = this.pointTransform || 0, mask = (1 << this.precision) - 1;
                for (let i = 0; i < c.plane.length; i++) {
                    c.plane[i] = (c.plane[i] << shift) & mask;
                }
                return { data: c.plane, stride: c.stride, h: c.h / this.maxH, v: c.v / this.maxV };
            });
            return this.interleave(planes);
        }
    }

    // Enlarges a plane by a factor of two in either direction, with the same interpolation as
    // libjpeg, so that the result matches that of most other decoders.
    function upsample({ data, stride }, width, height, horizontal, vertical) {
        const outWidth = horizontal ? width * 2 : width, outHeight = vertical ? height * 2 : height;
        const output = new Uint16Array(outWidth * outHeight);
        const line = new Int32Array(width);
        for (let outY = 0; outY < outHeight; outY++) {
            const y = vertical ? outY >> 1 : outY;
            const row = y * stride, outRow = outY * outWidth;
            if (!vertical) {
                for (let x = 0; x < width; x++) {
                    line[x] = data[row + x];
                }
            } else {
                // The nearer row has a weight of 3/4, and the other one 1/4.
                const other = Math.max(0, Math.min(height - 1, (outY & 1) === 0 ? y - 1 : y + 1)) * stride;
                for (let x = 0; x < width; x++) {
                    line[x] = data[row + x] * 3 + data[other + x];
                }
            }
            if (!horizontal) {
                const bias = (outY & 1) === 0 ? 1 : 2;
                for (let x = 0; x < width; x++) {
                    output[outRow + x] = (line[x] + bias) >> 2;
                }
                continue;
            }
            const shift = vertical ? 4 : 2, biasLeft = vertical ? 8 : 1, biasRight = vertical ? 7 : 2;
            for (let x = 0; x < width; x++) {
                output[outRow + x * 2] = (line[x] * 3 + line[Math.max(0, x - 1)] + biasLeft) >> shift;
                output[outRow + x * 2 + 1] = (line[x] * 3 + line[Math.min(width - 1, x + 1)] + biasRight) >> shift;
            }
        }
        return { data: output, stride: outWidth };
    }

    return (data, autoColor) => new Decoder(data, autoColor).decode();
})();

// Converts samples from YCbCr to RGB in place. Each pixel has the given number of samples, of
// which the first three are converted.
function jpegConvertYccToRgb(samples, precision, stride) {
    const maxValue = (1 << precision) - 1, center = 1 << (precision - 1);
    const clamp = (v) => v < 0 ? 0 : v > maxValue ? maxValue : v;
    for (let i = 0; i + 2 < samples.length; i += stride) {
        const y = samples[i], cb = samples[i + 1] - center, cr = samples[i + 2] - center;
        // Rounds the same way as libjpeg.
        samples[i] = clamp(y + Math.floor(1.402 * cr + 0.5));
        samples[i + 1] = clamp(y + Math.floor(-0.344136 * cb - 0.714136 * cr + 0.5));
        samples[i + 2] = clamp(y + Math.floor(1.772 * cb + 0.5));
    }
}

// Combines a stream that has only tables, which some formats store separately, with image data
// that lacks them.
function jpegAddTables(tables, data) {
    if (!tables || tables.length < 4) {
        return data;
    }
    // Leave out the end marker of the first stream and the start marker of the second.
    const hasEnd = tables[tables.length - 2] === 0xFF && tables[tables.length - 1] === 0xD9;
    const first = tables.subarray(0, tables.length - (hasEnd ? 2 : 0));
    const second = data.subarray(data[0] === 0xFF && data[1] === 0xD8 ? 2 : 0);
    const result = new Uint8Array(first.length + second.length);
    result.set(first);
    result.set(second, first.length);
    return result;
}

// Decodes a JPEG image into pixels, for the kinds that the browser can't display.
function jpegDecodeToImageData(data) {
    const image = jpegDecode(data, true);
    const { width, height, components, samples } = image;
    const result = new ImageData(width, height);
    const pixels = result.data;
    const scale = 255 / ((1 << image.precision) - 1);
    for (let i = 0, p = 0; p < pixels.length; i += components, p += 4) {
        if (components === 4) {
            // Adobe's software stores CMYK values inverted.
            const ink = (k) => image.adobe ? 255 - samples[i + k] * scale : samples[i + k] * scale;
            const white = (255 - ink(3)) / 255;
            pixels[p] = (255 - ink(0)) * white;
            pixels[p + 1] = (255 - ink(1)) * white;
            pixels[p + 2] = (255 - ink(2)) * white;
        } else {
            pixels[p] = samples[i] * scale;
            pixels[p + 1] = samples[components >= 3 ? i + 1 : i] * scale;
            pixels[p + 2] = samples[components >= 3 ? i + 2 : i] * scale;
        }
        pixels[p + 3] = 255;
    }
    return result;
}
