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
 Decoder for JPEG-LS (ITU-T T.87, ISO/IEC 14495-1) images, lossless and near-lossless.
 Based on JpegLsDecoder from the author's C# ImageFormats library.

 jpegLsDecode(bytes) returns an object with these properties:
   width, height, components, precision
   isSigned          always false
   colorConverted    true if an HP color transform was undone, i.e. the samples are RGB
   truncated         true if some of the image data was missing
   samples           Int32Array of interleaved samples

 Every sample is predicted from its already decoded neighbors (a = left, b = above,
 c = above-left, d = above-right), and the prediction error is coded with a Golomb-Rice code. The
 local gradients d-b, b-c and c-a are quantized into one of 365 contexts, whose running statistics
 are used to pick the Golomb parameter and to correct the bias of the predictor. Where all three
 gradients are flat, the coder switches to "run mode", in which runs of identical samples are coded
 with an adaptive run-length code. In near-lossless mode, every error is quantized to a multiple of
 2*NEAR+1, so that the samples are within NEAR of the originals.

 Components may be coded in separate scans, or in a single scan that is interleaved by line or by
 sample.
 */
const jpegLsDecode = (function() {

    // Limit on the number of samples in an image, to avoid huge allocations due to corrupt headers.
    const MAX_SAMPLES = 2 ** 28;

    // The order of the run-length code for each value of the run index.
    const RUN_ORDER = Uint8Array.of(
        0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3,
        4, 4, 5, 5, 6, 6, 7, 7, 8, 9, 10, 11, 12, 13, 14, 15
    );

    const MARKER_SOI = 0xD8, MARKER_EOI = 0xD9, MARKER_SOS = 0xDA, MARKER_DNL = 0xDC, MARKER_DRI = 0xDD;
    const MARKER_APP8 = 0xE8, MARKER_SOF55 = 0xF7, MARKER_LSE = 0xF8;

    const INTERLEAVE_NONE = 0, INTERLEAVE_SAMPLE = 2;

    // Thrown internally when the data of a scan runs out, so that the lines that were decoded up to
    // that point can still be returned.
    const END_OF_DATA = new Error("Unexpected end of JPEG-LS data.");

    // Read a big-endian unsigned integer.
    function readUint(data, pos, count) {
        let v = 0;
        for (let i = 0; i < count; i++) {
            v = v * 256 + data[pos + i];
        }
        return v;
    }

    function ceilLog2(n) {
        return n <= 1 ? 0 : 32 - Math.clz32(n - 1);
    }

    // Find the position of the marker that follows entropy-coded data.
    function findMarker(data, pos) {
        for (; pos + 1 < data.length; pos++) {
            if (data[pos] === 0xFF && data[pos + 1] >= 0x80 && data[pos + 1] !== 0xFF) {
                return pos;
            }
        }
        return data.length;
    }

    // Work out the coding parameters of a scan. Preset values of zero mean that the default should
    // be used.
    function scanParameters(precision, near, preset) {
        const maxVal = preset.maxVal || (1 << precision) - 1;
        if (near > Math.min(255, maxVal >> 1)) {
            throw new Error("Invalid JPEG-LS NEAR parameter.");
        }

        // Default gradient thresholds (T.87, C.2.4.1.1).
        const limitThreshold = (v, min) => v > maxVal || v < min ? min : v;
        let t1, t2, t3;
        if (maxVal >= 128) {
            const factor = (Math.min(maxVal, 4095) + 128) >> 8;
            t1 = limitThreshold(factor + 2 + 3 * near, near + 1);
            t2 = limitThreshold(factor * 4 + 3 + 5 * near, t1);
            t3 = limitThreshold(factor * 17 + 4 + 7 * near, t2);
        } else {
            const factor = Math.floor(256 / (maxVal + 1));
            t1 = limitThreshold(Math.max(2, Math.floor(3 / factor) + 3 * near), near + 1);
            t2 = limitThreshold(Math.max(3, Math.floor(7 / factor) + 5 * near), t1);
            t3 = limitThreshold(Math.max(4, Math.floor(21 / factor) + 7 * near), t2);
        }

        const range = Math.floor((maxVal + 2 * near) / (2 * near + 1)) + 1;
        const bpp = Math.max(2, ceilLog2(maxVal + 1));
        return {
            maxVal: maxVal,
            near: near,
            range: range,
            qbpp: ceilLog2(range),
            limit: 2 * (bpp + Math.max(8, bpp)),
            reset: preset.reset || 64,
            t1: preset.t1 || t1,
            t2: preset.t2 || t2,
            t3: preset.t3 || t3
        };
    }

    // Quantized gradient (-4 to 4) for every possible difference between two samples, starting with
    // a difference of -maxVal.
    function buildGradientTable({ maxVal, near, t1, t2, t3 }) {
        const table = new Int8Array(2 * maxVal + 1);
        for (let d = -maxVal; d <= maxVal; d++) {
            const m = Math.abs(d);
            const q = m <= near ? 0 : m < t1 ? 1 : m < t2 ? 2 : m < t3 ? 3 : 4;
            table[d + maxVal] = d < 0 ? -q : q;
        }
        return table;
    }

    /*
     Decode the entropy-coded data of a single scan, starting at the given position. Component i of
     the scan goes to samples[y * width * stride + x * stride + offsets[i]].
     Returns the position of the marker after the scan, and whether the data ended prematurely.
     */
    function decodeScan(data, startPos, params, samples, offsets, stride, width, height, interleave, restartInterval) {
        const { maxVal, near, range, qbpp, limit, reset } = params;
        const step = 2 * near + 1;
        const fullRange = range * step;
        const gradients = buildGradientTable(params);
        const numComps = offsets.length;

        // Statistics for the regular contexts.
        const ctxA = new Int32Array(365), ctxB = new Int32Array(365), ctxC = new Int32Array(365), ctxN = new Int32Array(365);
        // Statistics for the two run interruption contexts.
        const runA = new Int32Array(2), runN = new Int32Array(2), runNn = new Int32Array(2);
        let runIndex = 0;

        // Bit reader state. The cache holds the lowest cacheBits bits, which is 30 at most.
        let pos = startPos;
        let cache = 0;
        let cacheBits = 0;
        let lastFF = false;

        function resetContexts() {
            const initialA = Math.max(2, (range + 32) >> 6);
            ctxA.fill(initialA);
            ctxB.fill(0);
            ctxC.fill(0);
            ctxN.fill(1);
            runA.fill(initialA);
            runN.fill(1);
            runNn.fill(0);
            runIndex = 0;
        }

        function fillCache() {
            while (cacheBits <= 22) {
                if (pos >= data.length || (data[pos] === 0xFF && (pos + 1 >= data.length || data[pos + 1] >= 0x80))) {
                    return; // a marker, or the end of the data
                }
                const b = data[pos++];
                // A byte after 0xFF has a stuffed zero bit at the top.
                const count = lastFF ? 7 : 8;
                cache = (cache << count) | b;
                cacheBits += count;
                lastFF = b === 0xFF;
            }
        }

        function readBits(count) {
            if (cacheBits < count) {
                fillCache();
                if (cacheBits < count) {
                    throw END_OF_DATA;
                }
            }
            cacheBits -= count;
            const value = cache >> cacheBits;
            cache &= (1 << cacheBits) - 1;
            return value;
        }

        // Decode a Golomb-coded value with parameter k. Its unary part (the number of zero bits
        // before the next one bit) is limited in length, and values beyond that are given in full.
        function decodeValue(k, codeLimit) {
            let high = 0;
            while (cache === 0) {
                high += cacheBits;
                cacheBits = 0;
                if (high > codeLimit) {
                    throw new Error("Invalid JPEG-LS code.");
                }
                fillCache();
                if (cacheBits === 0) {
                    throw END_OF_DATA;
                }
            }
            const zeros = Math.clz32(cache) - 32 + cacheBits;
            high += zeros;
            cacheBits -= zeros + 1;
            cache &= (1 << cacheBits) - 1;

            if (high >= codeLimit - qbpp - 1) {
                return readBits(qbpp) + 1;
            }
            if (k === 0) {
                return high;
            }
            // A valid mapped error is never much larger than the sample range.
            const value = k > 18 ? Infinity : high * (1 << k) + readBits(k);
            if (value > 0x3FFFF) {
                throw new Error("Invalid JPEG-LS code.");
            }
            return value;
        }

        // Bring a reconstructed sample back into range, undoing the modulo reduction of the error.
        function wrapSample(v) {
            if (v < -near) {
                v += fullRange;
            } else if (v > maxVal + near) {
                v -= fullRange;
            }
            return v < 0 ? 0 : v > maxVal ? maxVal : v;
        }

        // Decode a sample in regular mode. The context q may be negative, in which case it shares
        // statistics with its positive counterpart, with the sign of the error flipped.
        function decodeRegular(q, ra, rb, rc) {
            const sign = q < 0 ? -1 : 1;
            q *= sign;

            // The median edge detector, plus the bias correction.
            const low = ra < rb ? ra : rb, high = ra < rb ? rb : ra;
            let predicted = rc >= high ? low : rc <= low ? high : ra + rb - rc;
            predicted += sign * ctxC[q];
            predicted = predicted > maxVal ? maxVal : predicted < 0 ? 0 : predicted;

            let n = ctxN[q], a = ctxA[q], b = ctxB[q];
            let k = 0;
            while ((n << k) < a) {
                k++;
            }

            const mapped = decodeValue(k, limit);
            let err = (mapped & 1) !== 0 ? -((mapped + 1) >> 1) : mapped >> 1;
            if (k === 0 && near === 0 && 2 * b <= -n) {
                err = ~err;
            }

            a += err < 0 ? -err : err;
            b += err * step;
            if (n === reset) {
                a >>= 1;
                b >>= 1;
                n >>= 1;
            }
            n++;
            if (b <= -n) {
                b = Math.max(b + n, 1 - n);
                if (ctxC[q] > -128) {
                    ctxC[q]--;
                }
            } else if (b > 0) {
                b = Math.min(b - n, 0);
                if (ctxC[q] < 127) {
                    ctxC[q]++;
                }
            }
            ctxA[q] = a;
            ctxB[q] = b;
            ctxN[q] = n;

            return wrapSample(predicted + sign * err * step);
        }

        function decodeRunLength(remaining) {
            let length = 0;
            while (readBits(1) !== 0) {
                const full = 1 << RUN_ORDER[runIndex];
                if (full > remaining - length) {
                    return remaining;
                }
                length += full;
                if (runIndex < 31) {
                    runIndex++;
                }
                if (length === remaining) {
                    return remaining;
                }
            }
            // A run that ends before the end of the line is followed by its remaining length.
            length += readBits(RUN_ORDER[runIndex]);
            if (length > remaining) {
                throw new Error("Invalid JPEG-LS run length.");
            }
            return length;
        }

        function decodeRunInterruptionError(type) {
            let n = runN[type];
            const threshold = runA[type] + (type === 1 ? n >> 1 : 0);
            let k = 0;
            while ((n << k) < threshold) {
                k++;
            }

            const mapped = decodeValue(k, limit - RUN_ORDER[runIndex] - 1);
            const magnitude = (mapped + type + 1) >> 1;
            const odd = ((mapped + type) & 1) !== 0;
            const err = (k !== 0 || 2 * runNn[type] >= n) === odd ? -magnitude : magnitude;

            if (err < 0) {
                runNn[type]++;
            }
            runA[type] += (mapped + 1 - type) >> 1;
            if (n === reset) {
                runA[type] >>= 1;
                runNn[type] >>= 1;
                n >>= 1;
            }
            runN[type] = n + 1;
            return err;
        }

        // Decode the sample that interrupts a run, given its left and upper neighbors. The run
        // index is left alone, since it's shared by all components of a sample-interleaved scan.
        function decodeRunInterruption(ra, rb, type) {
            const err = decodeRunInterruptionError(type) * step;
            return wrapSample(type === 1 ? ra + err : rb < ra ? rb - err : rb + err);
        }

        // Lines have one extra sample on either side, for the edges: the sample to the right of the
        // last one on the previous line is taken to be the same as the last one, and the sample to
        // the left of the first one on this line is taken to be the one above it.
        function prepareLine(prev, cur) {
            prev[width + 1] = prev[width];
            cur.fill(0);
            cur[0] = prev[1];
        }

        function gradientContext(prev, cur, x) {
            const rb = prev[x + 1], rc = prev[x];
            return gradients[prev[x + 2] - rb + maxVal] * 81 + gradients[rb - rc + maxVal] * 9 + gradients[rc - cur[x] + maxVal];
        }

        // Decode one line of a single component. Sample x of a line is stored at index x + 1.
        function decodeLine(prev, cur) {
            let x = 0;
            while (x < width) {
                const ra = cur[x];
                const q = gradientContext(prev, cur, x);
                if (q !== 0) {
                    cur[x + 1] = decodeRegular(q, ra, prev[x + 1], prev[x]);
                    x++;
                    continue;
                }
                const count = decodeRunLength(width - x);
                cur.fill(ra, x + 1, x + count + 1);
                x += count;
                if (x < width) {
                    const rb = prev[x + 1];
                    cur[x + 1] = decodeRunInterruption(ra, rb, Math.abs(ra - rb) <= near ? 1 : 0);
                    if (runIndex > 0) {
                        runIndex--;
                    }
                    x++;
                }
            }
        }

        // Decode one line of all components of a sample-interleaved scan.
        function decodeInterleavedLine(prev, cur) {
            const q = new Int32Array(numComps);
            let x = 0;
            while (x < width) {
                let flat = true;
                for (let c = 0; c < numComps; c++) {
                    q[c] = gradientContext(prev[c], cur[c], x);
                    flat = flat && q[c] === 0;
                }
                if (!flat) {
                    for (let c = 0; c < numComps; c++) {
                        cur[c][x + 1] = decodeRegular(q[c], cur[c][x], prev[c][x + 1], prev[c][x]);
                    }
                    x++;
                    continue;
                }
                const count = decodeRunLength(width - x);
                for (let c = 0; c < numComps; c++) {
                    cur[c].fill(cur[c][x], x + 1, x + count + 1);
                }
                x += count;
                if (x < width) {
                    // Here, the interrupting sample is always predicted from the one above it.
                    for (let c = 0; c < numComps; c++) {
                        cur[c][x + 1] = decodeRunInterruption(cur[c][x], prev[c][x + 1], 0);
                    }
                    if (runIndex > 0) {
                        runIndex--;
                    }
                    x++;
                }
            }
        }

        function skipRestartMarker() {
            const p = findMarker(data, pos);
            if (p >= data.length) {
                throw END_OF_DATA;
            }
            if (data[p + 1] < 0xD0 || data[p + 1] > 0xD7) {
                throw new Error("Expected a JPEG-LS restart marker.");
            }
            pos = p + 2;
            cache = 0;
            cacheBits = 0;
            lastFF = false;
        }

        let prev = [], cur = [];
        for (let i = 0; i < numComps; i++) {
            prev.push(new Int32Array(width + 2));
            cur.push(new Int32Array(width + 2));
        }
        const runIndices = new Int32Array(numComps);
        resetContexts();

        let truncated = false;
        for (let y = 0; y < height && !truncated; y++) {
            try {
                // The restart interval is in lines, and each interval is coded like a new image.
                if (restartInterval > 0 && y > 0 && y % restartInterval === 0) {
                    cur.forEach(line => line.fill(0));
                    skipRestartMarker();
                    resetContexts();
                    prev.forEach(line => line.fill(0));
                    runIndices.fill(0);
                }
                for (let i = 0; i < numComps; i++) {
                    prepareLine(prev[i], cur[i]);
                }
                if (interleave === INTERLEAVE_SAMPLE) {
                    decodeInterleavedLine(prev, cur);
                } else {
                    for (let i = 0; i < numComps; i++) {
                        runIndex = runIndices[i];
                        decodeLine(prev[i], cur[i]);
                        runIndices[i] = runIndex;
                    }
                }
            } catch (e) {
                if (e !== END_OF_DATA) {
                    throw e;
                }
                truncated = true;
            }

            for (let i = 0; i < numComps; i++) {
                const line = cur[i];
                for (let x = 1, o = y * width * stride + offsets[i]; x <= width; x++, o += stride) {
                    samples[o] = line[x];
                }
            }
            [prev, cur] = [cur, prev];
        }
        return { pos: findMarker(data, pos), truncated: truncated };
    }

    // Undo the HP Labs color transforms, in which red and blue are stored relative to green.
    function inverseColorTransform(samples, transform, precision) {
        const mask = (1 << precision) - 1, half = 1 << (precision - 1), quarter = half >> 1;
        for (let i = 0; i < samples.length; i += 3) {
            const v1 = samples[i], v2 = samples[i + 1], v3 = samples[i + 2];
            let r, g, b;
            if (transform === 3) {
                g = (v1 - ((v2 + v3) >> 2) + quarter) & mask;
                r = (v3 + g - half) & mask;
                b = (v2 + g - half) & mask;
            } else {
                g = v2;
                r = (v1 + g - half) & mask;
                b = (v3 + (transform === 1 ? g : (r + g) >> 1) - half) & mask;
            }
            samples[i] = r;
            samples[i + 1] = g;
            samples[i + 2] = b;
        }
    }

    function parseFrameHeader(data, seg, segLen) {
        if (segLen < 8) {
            throw new Error("Invalid JPEG-LS frame header.");
        }
        const frame = {
            precision: data[seg],
            height: readUint(data, seg + 1, 2),
            width: readUint(data, seg + 3, 2),
            componentIds: []
        };
        const numComps = data[seg + 5];
        if (frame.precision < 2 || frame.precision > 16) {
            throw new Error("Unsupported JPEG-LS sample precision: " + frame.precision);
        }
        if (numComps < 1 || segLen < 8 + 3 * numComps) {
            throw new Error("Invalid number of JPEG-LS components.");
        }
        for (let i = 0; i < numComps; i++) {
            frame.componentIds.push(data[seg + 6 + 3 * i]);
            if (data[seg + 7 + 3 * i] !== data[seg + 7]) {
                throw new Error("Subsampled JPEG-LS components are not supported.");
            }
        }
        return frame;
    }

    function decode(data) {
        if (data.length < 4 || data[0] !== 0xFF || data[1] !== MARKER_SOI) {
            throw new Error("Not a valid JPEG-LS stream.");
        }

        let pos = 2;
        let frame = null;
        let samples = null;
        let preset = {};
        let restartInterval = 0;
        let colorTransform = 0;
        let truncated = false;
        const decodedComponents = new Set();

        for (;;) {
            // Advance to the next marker.
            while (pos < data.length && data[pos] !== 0xFF) {
                pos++;
            }
            while (pos < data.length && data[pos] === 0xFF) {
                pos++;
            }
            if (pos >= data.length) {
                break;
            }
            const marker = data[pos++];
            if (marker === MARKER_EOI) {
                break;
            }
            if ((marker >= 0xD0 && marker <= 0xD7) || marker <= 0x01 || marker === MARKER_SOI) {
                continue;
            }

            const segLen = pos + 2 <= data.length ? readUint(data, pos, 2) : 0;
            if (segLen < 2 || pos + segLen > data.length) {
                if (samples) {
                    break; // decode what we have
                }
                throw new Error("Invalid JPEG-LS marker segment length.");
            }
            const seg = pos + 2;
            pos += segLen;

            switch (marker) {
                case MARKER_SOF55:
                    if (!frame) {
                        frame = parseFrameHeader(data, seg, segLen);
                    }
                    break;

                case MARKER_LSE: {
                    const id = segLen > 2 ? data[seg] : 0;
                    if (id === 1 && segLen >= 13) {
                        preset = {
                            maxVal: readUint(data, seg + 1, 2),
                            t1: readUint(data, seg + 3, 2),
                            t2: readUint(data, seg + 5, 2),
                            t3: readUint(data, seg + 7, 2),
                            reset: readUint(data, seg + 9, 2)
                        };
                    } else if (id === 4 && segLen >= 4 && frame && !samples) {
                        // Oversize image dimensions, which don't fit into the frame header.
                        const size = data[seg + 1];
                        if (size < 2 || size > 4 || segLen < 4 + 2 * size) {
                            throw new Error("Invalid JPEG-LS oversize dimensions.");
                        }
                        frame.height = readUint(data, seg + 2, size);
                        frame.width = readUint(data, seg + 2 + size, size);
                    }
                    // Other types (mapping tables) are ignored.
                    break;
                }

                case MARKER_DRI:
                    restartInterval = readUint(data, seg, Math.min(4, segLen - 2));
                    break;

                case MARKER_APP8:
                    // "mrfx": HP Labs color transform, which is written by some encoders.
                    if (segLen >= 7 && readUint(data, seg, 4) === 0x6D726678) {
                        colorTransform = data[seg + 4];
                    }
                    break;

                case MARKER_SOS: {
                    if (!frame) {
                        throw new Error("JPEG-LS scan found before frame header.");
                    }
                    const numComps = frame.componentIds.length;
                    if (!samples) {
                        if (frame.height === 0) {
                            // The height is given in a DNL marker after the first scan.
                            const p = findMarker(data, pos);
                            if (p + 6 <= data.length && data[p + 1] === MARKER_DNL) {
                                frame.height = readUint(data, p + 4, Math.min(readUint(data, p + 2, 2) - 2, 4));
                            }
                        }
                        if (!(frame.width > 0 && frame.height > 0 && frame.width * frame.height * numComps <= MAX_SAMPLES)) {
                            throw new Error("Invalid JPEG-LS image dimensions.");
                        }
                        samples = new Int32Array(frame.width * frame.height * numComps);
                    }

                    const count = data[seg];
                    if (count < 1 || segLen < 6 + 2 * count) {
                        throw new Error("Invalid JPEG-LS scan header.");
                    }
                    const offsets = [];
                    for (let i = 0; i < count; i++) {
                        const index = frame.componentIds.indexOf(data[seg + 1 + 2 * i]);
                        if (index < 0) {
                            throw new Error("JPEG-LS scan refers to an unknown component.");
                        }
                        offsets.push(index);
                        decodedComponents.add(index);
                    }
                    const near = data[seg + 1 + 2 * count];
                    const interleave = data[seg + 2 + 2 * count];
                    const pointTransform = data[seg + 3 + 2 * count] & 0xF;
                    if (interleave > 2 || (interleave === INTERLEAVE_NONE && count !== 1)) {
                        throw new Error("Invalid JPEG-LS interleave mode.");
                    }
                    if (pointTransform !== 0) {
                        throw new Error("JPEG-LS point transform is not supported.");
                    }

                    const params = scanParameters(frame.precision, near, preset);
                    const result = decodeScan(data, pos, params, samples, offsets, numComps, frame.width, frame.height, interleave, restartInterval);
                    pos = result.pos;
                    truncated = truncated || result.truncated;
                    break;
                }

                default:
                    if (marker >= 0xC0 && marker <= 0xC3) {
                        throw new Error("Not a JPEG-LS stream (this is a regular JPEG).");
                    }
                    break;
            }
        }

        if (!samples) {
            throw new Error("JPEG-LS stream contains no image data.");
        }
        const numComps = frame.componentIds.length;
        if (decodedComponents.size < numComps) {
            truncated = true;
        }

        const colorConverted = colorTransform !== 0;
        if (colorConverted) {
            if (numComps !== 3 || colorTransform > 3) {
                throw new Error("Unsupported JPEG-LS color transform: " + colorTransform);
            }
            inverseColorTransform(samples, colorTransform, frame.precision);
        }

        return {
            width: frame.width,
            height: frame.height,
            components: numComps,
            precision: frame.precision,
            isSigned: false,
            colorConverted: colorConverted,
            truncated: truncated,
            samples: samples
        };
    }

    return decode;
})();
