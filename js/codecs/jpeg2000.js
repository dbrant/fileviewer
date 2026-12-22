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
 Decoder for JPEG 2000 (ISO/IEC 15444-1, ITU-T T.800) codestreams.
 Based on Jpeg2000Decoder from the author's C# ImageFormats library.

 jpeg2000Decode(bytes) accepts either a raw codestream or a JP2 file containing one, and
 returns an object with these properties:
   width, height, components
   precision, isSigned       of the first component
   componentPrecisions, componentSigned    arrays, with the same for every component
   colorConverted            true if a component transform was undone, i.e. the samples are RGB
   truncated                 true if some of the image data was missing
   samples                   Int32Array of interleaved samples, at full resolution
 Metadata in the JP2 boxes (color space, palette, channel definitions) is not interpreted.

 An image is split into tiles, and each component of a tile is transformed with a wavelet
 transform (5/3 integer filter for lossless, 9/7 filter for lossy) into a set of subbands per
 resolution level. Each subband is divided into code-blocks, which are coded independently, one
 bit plane at a time from the most significant down, in three passes per bit plane, using a
 context-adaptive arithmetic coder (the MQ coder). The coded passes are gathered into packets,
 one per layer, resolution, component and precinct (a spatial grouping of code-blocks), whose
 headers say which code-blocks contribute how many passes and bytes.
 */
const jpeg2000Decode = (function() {

    // Limit on the number of samples in an image, to avoid huge allocations due to corrupt headers.
    const MAX_SAMPLES = 2 ** 28;
    const MAX_PRECINCTS = 2 ** 22;

    const POW2 = Float64Array.from({ length: 1024 }, (_, i) => 2 ** i);

    // Thrown internally when a tile's data runs out partway through, so that whatever was decoded
    // up to that point can still be reconstructed.
    const END_OF_DATA = new Error("Unexpected end of JPEG 2000 data.");

    function ceilDiv(a, b) {
        return Math.ceil(a / b) + 0; // adding zero turns -0 into 0
    }

    function ceilDivPow2(a, k) {
        return Math.ceil(a / POW2[k]) + 0;
    }

    function clamp(v, min, max) {
        return v < min ? min : v > max ? max : v;
    }

    function readU32(d, p) {
        return ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;
    }

    // ---------------------------------------------------------------------------------------------
    // Code-block decoding (EBCOT tier 1)

    // Per-sample flags. The low eight bits say which of the eight neighbors are significant, which
    // is all that's needed to pick a zero coding context.
    const SIG_N = 1, SIG_S = 2, SIG_W = 4, SIG_E = 8, SIG_NW = 16, SIG_NE = 32, SIG_SW = 64, SIG_SE = 128;
    const NEG_N = 256, NEG_S = 512, NEG_W = 1024, NEG_E = 2048;
    const SIG = 4096, VISIT = 8192, REFINED = 16384, NEG = 32768;
    // With vertically causal context formation, the stripe below is off limits.
    const CAUSAL_MASK = ~(SIG_S | SIG_SW | SIG_SE | NEG_S);

    const CTX_RUN = 17, CTX_UNIFORM = 18;

    const STYLE_BYPASS = 1, STYLE_RESET = 2, STYLE_TERMINATE = 4, STYLE_CAUSAL = 8, STYLE_SEGMENT_SYMBOLS = 0x20, STYLE_HT = 0x40;

    // A code-block has at most 4096 samples, and is at most 1024 samples wide or tall. The flags
    // have a border of one sample on every side.
    const magnitudes = new Int32Array(4096);
    const bitCounts = new Uint8Array(4096); // number of bit planes decoded for each sample
    const flags = new Int32Array(1026 * 6);

    const ZERO_CONTEXTS = [0, 1, 2].map(buildZeroContexts);
    const SIGN_CONTEXTS = buildSignContexts();

    // orient: 0 for LL and LH, 1 for HL (horizontal and vertical swapped), 2 for HH.
    function buildZeroContexts(orient) {
        const table = new Uint8Array(256);
        for (let b = 0; b < 256; b++) {
            let v = (b & 1) + ((b >> 1) & 1);
            let h = ((b >> 2) & 1) + ((b >> 3) & 1);
            const d = ((b >> 4) & 1) + ((b >> 5) & 1) + ((b >> 6) & 1) + ((b >> 7) & 1);
            if (orient === 1) {
                [h, v] = [v, h];
            }
            let ctx;
            if (orient !== 2) {
                if (h === 2) {
                    ctx = 8;
                } else if (h === 1) {
                    ctx = v >= 1 ? 7 : d >= 1 ? 6 : 5;
                } else {
                    ctx = v === 2 ? 4 : v === 1 ? 3 : Math.min(d, 2);
                }
            } else {
                const hv = h + v;
                if (d >= 3) {
                    ctx = 8;
                } else if (d === 2) {
                    ctx = hv >= 1 ? 7 : 6;
                } else {
                    ctx = d * 3 + Math.min(hv, 2);
                }
            }
            table[b] = ctx;
        }
        return table;
    }

    // Sign coding context and XOR bit (T.800 Table D.3), indexed by the significance (low 4 bits)
    // and sign (high 4 bits) of the four direct neighbors N, S, W, E.
    function buildSignContexts() {
        const table = new Uint8Array(256);
        for (let i = 0; i < 256; i++) {
            const contribution = n => (i & (1 << n)) === 0 ? 0 : (i & (16 << n)) !== 0 ? -1 : 1;
            const v = clamp(contribution(0) + contribution(1), -1, 1);
            const h = clamp(contribution(2) + contribution(3), -1, 1);
            const ctx = h !== 0 ? 12 + h * v : v !== 0 ? 10 : 9;
            const xorBit = h < 0 || (h === 0 && v < 0) ? 1 : 0;
            table[i] = (ctx << 1) | xorBit;
        }
        return table;
    }

    // MQ arithmetic decoder (T.800 Annex C). The state of a context is its index into the
    // probability table, times two, plus the more probable symbol.

    const MQ_QE = new Uint16Array(94);
    const MQ_NEXT_MPS = new Uint8Array(94);
    const MQ_NEXT_LPS = new Uint8Array(94);
    (function() {
        const qe = [
            0x5601, 0x3401, 0x1801, 0x0AC1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401,
            0x1C01, 0x1601, 0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201,
            0x1C01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101, 0x0AC1, 0x09C1, 0x08A1, 0x0521, 0x0441, 0x02A1,
            0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005, 0x0001, 0x5601
        ];
        const nextMps = [
            1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
            25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46
        ];
        const nextLps = [
            1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21,
            22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46
        ];
        for (let i = 0; i < 47; i++) {
            for (let mps = 0; mps < 2; mps++) {
                const switchMps = i === 0 || i === 6 || i === 14 ? 1 : 0;
                MQ_QE[i * 2 + mps] = qe[i];
                MQ_NEXT_MPS[i * 2 + mps] = nextMps[i] * 2 + mps;
                MQ_NEXT_LPS[i * 2 + mps] = nextLps[i] * 2 + (mps ^ switchMps);
            }
        }
    })();

    const contexts = new Uint8Array(19);

    // The A and C registers and the bit counter. They're in a typed array because the C register
    // needs all 32 bits, and a plain variable holding that much may be stored as a heap object.
    const mq = new Int32Array(3);
    const MQ_A = 0, MQ_C = 1, MQ_CT = 2;

    let codedData = null; // always followed by 0xFFFF, which the decoder sees as a marker
    let codedPos = 0;
    let rawByte = 0, rawCount = 0;

    function resetContexts() {
        contexts.fill(0);
        contexts[0] = 4 << 1;
        contexts[CTX_RUN] = 3 << 1;
        contexts[CTX_UNIFORM] = 46 << 1;
    }

    function mqInit(data) {
        codedData = data;
        codedPos = 0;
        mq[MQ_C] = data[0] << 16;
        mqByteIn();
        mq[MQ_C] <<= 7;
        mq[MQ_CT] -= 7;
        mq[MQ_A] = 0x8000;
    }

    function mqByteIn() {
        const next = codedData[codedPos + 1];
        if (codedData[codedPos] === 0xFF) {
            if (next > 0x8F) {
                // A marker means the end of the data; feed in 1 bits from here on.
                mq[MQ_C] += 0xFF00;
                mq[MQ_CT] = 8;
            } else {
                codedPos++;
                mq[MQ_C] += next << 9;
                mq[MQ_CT] = 7;
            }
        } else {
            codedPos++;
            mq[MQ_C] += next << 8;
            mq[MQ_CT] = 8;
        }
    }

    function mqDecode(ctx) {
        const state = contexts[ctx];
        const qe = MQ_QE[state];
        let bit = state & 1;
        let a = mq[MQ_A] - qe;
        let c = mq[MQ_C];
        if ((c >>> 16) < qe) {
            if (a < qe) {
                contexts[ctx] = MQ_NEXT_MPS[state];
            } else {
                bit ^= 1;
                contexts[ctx] = MQ_NEXT_LPS[state];
            }
            a = qe;
        } else {
            c = (c - (qe << 16)) | 0;
            if ((a & 0x8000) !== 0) {
                mq[MQ_A] = a;
                mq[MQ_C] = c;
                return bit;
            }
            if (a < qe) {
                bit ^= 1;
                contexts[ctx] = MQ_NEXT_LPS[state];
            } else {
                contexts[ctx] = MQ_NEXT_MPS[state];
            }
        }
        let ct = mq[MQ_CT];
        do {
            if (ct === 0) {
                mq[MQ_C] = c;
                mqByteIn();
                c = mq[MQ_C];
                ct = mq[MQ_CT];
            }
            a <<= 1;
            c <<= 1;
            ct--;
        } while ((a & 0x8000) === 0);
        mq[MQ_A] = a;
        mq[MQ_C] = c;
        mq[MQ_CT] = ct;
        return bit;
    }

    // Raw (bypass) decoding: plain bits, with a stuffed zero bit after each 0xFF.

    function rawInit(data) {
        codedData = data;
        codedPos = 0;
        rawByte = 0;
        rawCount = 0;
    }

    function rawBit() {
        if (rawCount === 0) {
            const next = codedData[codedPos];
            rawCount = 8;
            if (rawByte === 0xFF) {
                // Past the end, stay on the marker and keep supplying 1 bits.
                if (next <= 0x8F) {
                    rawByte = next;
                    rawCount = 7;
                    codedPos++;
                }
            } else {
                rawByte = next;
                codedPos++;
            }
        }
        rawCount--;
        return (rawByte >> rawCount) & 1;
    }

    function setSignificant(idx, stride, neg) {
        if (neg !== 0) {
            flags[idx] |= SIG | NEG;
            flags[idx - stride] |= SIG_S | NEG_S;
            flags[idx + stride] |= SIG_N | NEG_N;
            flags[idx - 1] |= SIG_E | NEG_E;
            flags[idx + 1] |= SIG_W | NEG_W;
        } else {
            flags[idx] |= SIG;
            flags[idx - stride] |= SIG_S;
            flags[idx + stride] |= SIG_N;
            flags[idx - 1] |= SIG_E;
            flags[idx + 1] |= SIG_W;
        }
        flags[idx - stride - 1] |= SIG_SE;
        flags[idx - stride + 1] |= SIG_SW;
        flags[idx + stride - 1] |= SIG_NE;
        flags[idx + stride + 1] |= SIG_NW;
    }

    function decodeSign(f) {
        // SIG_N..SIG_E are bits 0-3 and NEG_N..NEG_E bits 8-11 of the flags.
        const entry = SIGN_CONTEXTS[(f & 0xF) | ((f >> 4) & 0xF0)];
        return mqDecode(entry >> 1) ^ (entry & 1);
    }

    function significancePass(w, h, zeroContexts, raw, causal) {
        const stride = w + 2;
        for (let y0 = 0; y0 < h; y0 += 4) {
            const yEnd = Math.min(y0 + 4, h);
            for (let x = 0; x < w; x++) {
                let idx = (y0 + 1) * stride + x + 1;
                for (let y = y0; y < yEnd; y++, idx += stride) {
                    let f = flags[idx];
                    if ((f & SIG) !== 0) {
                        continue;
                    }
                    if (causal && (y & 3) === 3) {
                        f &= CAUSAL_MASK;
                    }
                    if ((f & 0xFF) === 0) {
                        continue;
                    }
                    const i = y * w + x;
                    const bit = raw ? rawBit() : mqDecode(zeroContexts[f & 0xFF]);
                    if (bit !== 0) {
                        setSignificant(idx, stride, raw ? rawBit() : decodeSign(f));
                        magnitudes[i] = 1;
                    }
                    flags[idx] |= VISIT;
                    bitCounts[i]++;
                }
            }
        }
    }

    function refinementPass(w, h, raw, causal) {
        const stride = w + 2;
        for (let y0 = 0; y0 < h; y0 += 4) {
            const yEnd = Math.min(y0 + 4, h);
            for (let x = 0; x < w; x++) {
                let idx = (y0 + 1) * stride + x + 1;
                for (let y = y0; y < yEnd; y++, idx += stride) {
                    let f = flags[idx];
                    if ((f & (SIG | VISIT)) !== SIG) {
                        continue;
                    }
                    let bit;
                    if (raw) {
                        bit = rawBit();
                    } else {
                        if (causal && (y & 3) === 3) {
                            f &= CAUSAL_MASK;
                        }
                        bit = mqDecode((f & REFINED) !== 0 ? 16 : (f & 0xFF) !== 0 ? 15 : 14);
                    }
                    const i = y * w + x;
                    // Only the top 31 bits of a sample are kept. There can be more than that when
                    // a region of interest is scaled up, but then the low bits are all zero.
                    if (magnitudes[i] < 0x40000000) {
                        magnitudes[i] = (magnitudes[i] << 1) | bit;
                        bitCounts[i]++;
                    }
                    flags[idx] |= REFINED;
                }
            }
        }
    }

    function cleanupPass(w, h, zeroContexts, causal) {
        const stride = w + 2;
        for (let y0 = 0; y0 < h; y0 += 4) {
            const yEnd = Math.min(y0 + 4, h);
            for (let x = 0; x < w; x++) {
                let y = y0;
                let idx = (y0 + 1) * stride + x + 1;
                if (y0 + 3 < h) {
                    // Run mode: if all four samples in this column of the stripe are insignificant
                    // with insignificant neighbors, a single symbol says whether any of them
                    // becomes significant.
                    let f3 = flags[idx + 3 * stride];
                    if (causal) {
                        f3 &= CAUSAL_MASK;
                    }
                    if (((flags[idx] | flags[idx + stride] | flags[idx + 2 * stride] | f3) & (SIG | VISIT | 0xFF)) === 0) {
                        let run = 4;
                        if (mqDecode(CTX_RUN) !== 0) {
                            run = mqDecode(CTX_UNIFORM) << 1;
                            run |= mqDecode(CTX_UNIFORM);
                        }
                        for (let k = 0; k < run; k++) {
                            bitCounts[(y0 + k) * w + x]++;
                        }
                        if (run === 4) {
                            continue;
                        }
                        y += run;
                        idx += run * stride;
                        let f = flags[idx];
                        if (causal && (y & 3) === 3) {
                            f &= CAUSAL_MASK;
                        }
                        setSignificant(idx, stride, decodeSign(f));
                        magnitudes[y * w + x] = 1;
                        bitCounts[y * w + x]++;
                        y++;
                        idx += stride;
                    }
                }
                for (; y < yEnd; y++, idx += stride) {
                    let f = flags[idx];
                    if ((f & (SIG | VISIT)) === 0) {
                        if (causal && (y & 3) === 3) {
                            f &= CAUSAL_MASK;
                        }
                        const i = y * w + x;
                        if (mqDecode(zeroContexts[f & 0xFF]) !== 0) {
                            setSignificant(idx, stride, decodeSign(f));
                            magnitudes[i] = 1;
                        }
                        bitCounts[i]++;
                    }
                    flags[idx] &= ~VISIT;
                }
            }
        }
    }

    // Decode all coding passes of a code-block into magnitudes, bitCounts and flags.
    function decodePasses(block, w, h, bandType, style, planes) {
        magnitudes.fill(0, 0, w * h);
        bitCounts.fill(0, 0, w * h);
        flags.fill(0, 0, (w + 2) * (h + 2));
        resetContexts();

        const zeroContexts = ZERO_CONTEXTS[bandType === 1 ? 1 : bandType === 3 ? 2 : 0];
        const causal = (style & STYLE_CAUSAL) !== 0;
        const maxPasses = 3 * planes - 2;
        let pass = 0;
        for (const seg of block.segments) {
            const raw = (style & STYLE_BYPASS) !== 0 && pass >= 10 && (pass - 10) % 3 !== 2;
            if (raw) {
                rawInit(seg.buf);
            } else {
                mqInit(seg.buf);
            }
            for (let i = 0; i < seg.passes && pass < maxPasses; i++, pass++) {
                if (block.incomplete && codedPos >= seg.length) {
                    break; // decoding passes without their data would produce garbage
                }
                const type = (pass + 2) % 3;
                if (type === 0) {
                    significancePass(w, h, zeroContexts, raw, causal);
                } else if (type === 1) {
                    refinementPass(w, h, raw, causal);
                } else {
                    cleanupPass(w, h, zeroContexts, causal);
                    if ((style & STYLE_SEGMENT_SYMBOLS) !== 0) {
                        for (let s = 0; s < 4; s++) {
                            mqDecode(CTX_UNIFORM);
                        }
                    }
                }
                if ((style & STYLE_RESET) !== 0) {
                    resetContexts();
                }
            }
        }
        codedData = null;
    }

    // Decode a code-block, and store its dequantized coefficients into the tile component.
    function decodeCodeBlock(tc, band, block) {
        const planes = band.bitPlanes + tc.roi - block.zeroBitPlanes;
        if (planes <= 0 || block.segments.length === 0) {
            return;
        }
        const bw = block.x1 - block.x0, bh = block.y1 - block.y0;
        decodePasses(block, bw, bh, band.type, tc.style.blockStyle, planes);

        const data = tc.data;
        const w = tc.x1 - tc.x0;
        const roi = tc.roi, roiThreshold = POW2[roi];
        const integer = tc.reversible && tc.quant.style === 0 && roi === 0 && planes <= 31;
        const origin = (block.y0 - band.y0 + band.offY) * w + block.x0 - band.x0 + band.offX;
        for (let y = 0; y < bh; y++) {
            let src = y * bw, dst = origin + y * w;
            let f = (y + 1) * (bw + 2) + 1;
            for (let x = 0; x < bw; x++, src++, dst++, f++) {
                const m = magnitudes[src];
                if (m === 0) {
                    continue;
                }
                // Bit planes that weren't decoded (because the code-block was truncated, or the
                // transform is lossy) are reconstructed at the middle of the remaining interval.
                const shift = planes - bitCounts[src];
                let v;
                if (integer) {
                    v = shift > 0 ? (m << shift) | (1 << (shift - 1)) : m;
                } else {
                    const half = tc.reversible && (shift <= 0 || roi > 0) ? 0 : 0.5;
                    v = (m + half) * POW2[shift];
                    if (roi > 0 && v >= roiThreshold) {
                        v /= roiThreshold;
                    }
                    v *= band.delta;
                    if (tc.reversible) {
                        v = Math.round(v);
                    }
                }
                data[dst] = (flags[f] & NEG) !== 0 ? -v : v;
            }
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Inverse wavelet transform

    // The lifting functions work in place on an interleaved signal of length n, for several
    // independent lanes at once: sample j of lane k is at x[(PAD + j) * lanes + k]. The parity is
    // that of the first sample's absolute coordinate: samples at even coordinates are low-pass, and
    // odd ones are high-pass.

    const PAD = 4;
    const COLUMN_LANES = 16;

    // Extend the signal symmetrically on both ends.
    function extend(x, n, lanes) {
        const period = 2 * (n - 1);
        for (let i = 1; i <= PAD; i++) {
            const m = i % period;
            const left = m < n ? m : period - m;
            const right = n - 1 - left;
            x.copyWithin((PAD - i) * lanes, (PAD + left) * lanes, (PAD + left + 1) * lanes);
            x.copyWithin((PAD + n - 1 + i) * lanes, (PAD + right) * lanes, (PAD + right + 1) * lanes);
        }
    }

    // Inverse reversible 5/3 transform.
    function lift53(x, n, parity, lanes) {
        if (n === 1) {
            if (parity === 1) {
                for (let k = 0; k < lanes; k++) {
                    x[PAD * lanes + k] /= 2;
                }
            }
            return;
        }
        extend(x, n, lanes);
        for (let j = -parity; j <= n; j += 2) {
            const start = (PAD + j) * lanes, end = start + lanes;
            for (let i = start; i < end; i++) {
                x[i] -= (x[i - lanes] + x[i + lanes] + 2) >> 2;
            }
        }
        for (let j = 1 - parity; j < n; j += 2) {
            const start = (PAD + j) * lanes, end = start + lanes;
            for (let i = start; i < end; i++) {
                x[i] += (x[i - lanes] + x[i + lanes]) >> 1;
            }
        }
    }

    const K = 1.230174104914001;

    // Inverse irreversible 9/7 transform.
    function lift97(x, n, parity, lanes) {
        if (n === 1) {
            if (parity === 1) {
                for (let k = 0; k < lanes; k++) {
                    x[PAD * lanes + k] *= 0.5;
                }
            }
            return;
        }
        extend(x, n, lanes);
        for (let j = -PAD; j < n + PAD; j++) {
            const factor = ((parity + j) & 1) === 0 ? K : 1 / K;
            const start = (PAD + j) * lanes, end = start + lanes;
            for (let i = start; i < end; i++) {
                x[i] *= factor;
            }
        }
        liftStep(x, -2 - parity, n + 3, lanes, 0.443506852043971);
        liftStep(x, -1 - parity, n + 2, lanes, 0.882911075530934);
        liftStep(x, -parity, n + 1, lanes, -0.052980118572961);
        liftStep(x, 1 - parity, n, lanes, -1.586134342059924);
    }

    function liftStep(x, first, last, lanes, factor) {
        for (let j = first; j < last; j += 2) {
            const start = (PAD + j) * lanes, end = start + lanes;
            for (let i = start; i < end; i++) {
                x[i] -= factor * (x[i - lanes] + x[i + lanes]);
            }
        }
    }

    function inverseTransform(tc) {
        const w = tc.x1 - tc.x0, h = tc.y1 - tc.y0;
        if (w <= 0 || h <= 0) {
            return;
        }
        const data = tc.data;
        const lift = tc.reversible ? lift53 : lift97;
        const bufLen = Math.max(w + 2 * PAD, (h + 2 * PAD) * COLUMN_LANES);
        const buf = tc.reversible ? new Int32Array(bufLen) : new Float32Array(bufLen);

        for (let r = 1; r < tc.resolutions.length; r++) {
            const res = tc.resolutions[r], prev = tc.resolutions[r - 1];
            const rw = res.x1 - res.x0, rh = res.y1 - res.y0;
            const lowW = prev.x1 - prev.x0, lowH = prev.y1 - prev.y0;
            if (rw <= 0 || rh <= 0) {
                continue;
            }

            const parityX = res.x0 & 1, parityY = res.y0 & 1;
            for (let y = 0; y < rh; y++) {
                const row = y * w;
                for (let i = 0, o = PAD + parityX; i < lowW; i++, o += 2) {
                    buf[o] = data[row + i];
                }
                for (let i = lowW, o = PAD + 1 - parityX; i < rw; i++, o += 2) {
                    buf[o] = data[row + i];
                }
                lift(buf, rw, parityX, 1);
                for (let i = 0; i < rw; i++) {
                    data[row + i] = buf[PAD + i];
                }
            }

            for (let x = 0; x < rw; x += COLUMN_LANES) {
                const lanes = Math.min(COLUMN_LANES, rw - x);
                for (let j = 0; j < rh; j++) {
                    const half = j >> 1;
                    const src = (((parityY + j) & 1) === 0 ? half : lowH + half) * w + x;
                    const dst = (PAD + j) * lanes;
                    for (let k = 0; k < lanes; k++) {
                        buf[dst + k] = data[src + k];
                    }
                }
                lift(buf, rh, parityY, lanes);
                for (let j = 0; j < rh; j++) {
                    const src = (PAD + j) * lanes, dst = j * w + x;
                    for (let k = 0; k < lanes; k++) {
                        data[dst + k] = buf[src + k];
                    }
                }
            }
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Packet headers (tier 2)

    // Reads the bits of packet headers, which are bit-stuffed: after a 0xFF byte, the most
    // significant bit of the next byte is a stuffed zero.
    class PacketBitReader {
        constructor(data) {
            this.data = data;
            this.pos = 0;
            this.buf = 0;
            this.count = 0;
        }

        nextByte() {
            if (this.pos >= this.data.length) {
                throw END_OF_DATA;
            }
            return this.data[this.pos++];
        }

        bit() {
            if (this.count === 0) {
                this.count = this.buf === 0xFF ? 7 : 8;
                this.buf = this.nextByte();
            }
            this.count--;
            return (this.buf >> this.count) & 1;
        }

        bits(n) {
            let v = 0;
            while (n-- > 0) {
                v = v * 2 + this.bit();
            }
            return v;
        }

        reset() {
            this.buf = 0;
            this.count = 0;
        }

        align() {
            if (this.buf === 0xFF) {
                this.nextByte();
            }
            this.reset();
        }
    }

    // A tag tree, which codes a two-dimensional array of non-negative integers by coding the
    // minimum of each 2x2 group at the level above, recursively.
    class TagTree {
        constructor(w, h) {
            this.levels = [];
            let total = 0;
            for (;;) {
                this.levels.push({ offset: total, width: w });
                total += w * h;
                if (w <= 1 && h <= 1) {
                    break;
                }
                w = (w + 1) >> 1;
                h = (h + 1) >> 1;
            }
            this.value = new Int32Array(total).fill(0x7FFFFFFF);
            this.low = new Int32Array(total);
        }

        // Returns whether the value at the given leaf is less than the threshold.
        decode(reader, x, y, threshold) {
            let low = 0;
            let node = 0;
            for (let lv = this.levels.length - 1; lv >= 0; lv--) {
                const level = this.levels[lv];
                node = level.offset + (y >> lv) * level.width + (x >> lv);
                low = Math.max(low, this.low[node]);
                while (low < threshold && low < this.value[node]) {
                    if (reader.bit() !== 0) {
                        this.value[node] = low;
                    } else {
                        low++;
                    }
                }
                this.low[node] = low;
            }
            return this.value[node] < threshold;
        }
    }

    // Coded data for a run of coding passes that were terminated together.
    class Segment {
        constructor(maxPasses) {
            this.passes = 0;
            this.maxPasses = maxPasses;
            this.length = 0;
            this.buf = new Uint8Array([0xFF, 0xFF]);
        }

        append(src, offset, count) {
            const needed = this.length + count + 2;
            if (needed > this.buf.length) {
                const grown = new Uint8Array(this.length === 0 ? needed : Math.max(this.buf.length * 2, needed));
                grown.set(this.buf.subarray(0, this.length));
                this.buf = grown;
            }
            this.buf.set(src.subarray(offset, offset + count), this.length);
            this.length += count;
            this.buf[this.length] = 0xFF;
            this.buf[this.length + 1] = 0xFF;
        }
    }

    // The segment that the next coding pass of a code-block belongs to.
    function currentSegment(block, style) {
        const last = block.segments[block.segments.length - 1];
        if (last && last.passes < last.maxPasses) {
            return last;
        }
        let max = 1000;
        if ((style & STYLE_TERMINATE) !== 0) {
            max = 1;
        } else if ((style & STYLE_BYPASS) !== 0) {
            // In bypass mode, the first ten passes are arithmetic coded together, and after that,
            // raw significance + refinement passes alternate with arithmetic coded cleanup passes.
            max = !last ? 10 : last.maxPasses === 2 ? 1 : 2;
        }
        const seg = new Segment(max);
        block.segments.push(seg);
        return seg;
    }

    function readNumPasses(reader) {
        if (reader.bit() === 0) {
            return 1;
        }
        if (reader.bit() === 0) {
            return 2;
        }
        let v = reader.bits(2);
        if (v !== 3) {
            return 3 + v;
        }
        v = reader.bits(5);
        if (v !== 31) {
            return 6 + v;
        }
        return 37 + reader.bits(7);
    }

    // Reads the packets of a tile, in order, and hands out their data to the code-blocks.
    class PacketReader {
        // headers is null if the packet headers are in the body, along with the data.
        constructor(body, headers) {
            this.body = body;
            this.bodyPos = 0;
            this.separateHeaders = headers !== null;
            this.header = new PacketBitReader(headers || body);
            this.truncated = false;
        }

        // Read the packet of a precinct for the given layer, unless it was read already.
        read(tc, res, precinct, layer) {
            if (layer < res.nextLayer[precinct]) {
                return;
            }
            res.nextLayer[precinct] = layer + 1;

            const header = this.header, body = this.body;

            // An optional SOP marker precedes the packet in the body.
            if (this.bodyPos + 5 < body.length && body[this.bodyPos] === 0xFF && body[this.bodyPos + 1] === 0x91) {
                this.bodyPos += 6;
            }
            if (!this.separateHeaders) {
                header.pos = this.bodyPos;
            }

            const pending = [];
            try {
                header.reset();
                if (header.bit() !== 0) {
                    for (const band of res.bands) {
                        this.readBandHeader(band.precincts[precinct], tc.style.blockStyle, layer, pending);
                    }
                }
                header.align();
            } catch (e) {
                // The data that this header describes is missing.
                for (const { seg, passes } of pending) {
                    seg.passes -= passes;
                }
                throw e;
            }

            // An optional EPH marker follows the packet header.
            if (header.data[header.pos] === 0xFF && header.data[header.pos + 1] === 0x92) {
                header.pos += 2;
            }
            if (!this.separateHeaders) {
                this.bodyPos = header.pos;
            }

            for (const { block, seg, passes, length } of pending) {
                const available = Math.min(length, body.length - this.bodyPos);
                if (block.incomplete) {
                    seg.passes -= passes;
                } else {
                    seg.append(body, this.bodyPos, available);
                    if (available < length) {
                        block.incomplete = true;
                        this.truncated = true;
                    }
                }
                this.bodyPos += available;
            }
        }

        readBandHeader(precinct, blockStyle, layer, pending) {
            const header = this.header;
            for (let i = 0; i < precinct.blocks.length; i++) {
                const block = precinct.blocks[i];
                const cx = i % precinct.columns, cy = (i / precinct.columns) | 0;
                const contributes = block.included ? header.bit() !== 0 : precinct.inclusion.decode(header, cx, cy, layer + 1);
                if (!contributes) {
                    continue;
                }
                if (!block.included) {
                    let zeroBitPlanes = 0;
                    while (!precinct.zeroBitPlanes.decode(header, cx, cy, zeroBitPlanes + 1)) {
                        zeroBitPlanes++;
                        if (zeroBitPlanes > 300) {
                            throw new Error("Invalid JPEG 2000 packet header.");
                        }
                    }
                    block.zeroBitPlanes = zeroBitPlanes;
                    block.included = true;
                }

                let remaining = readNumPasses(header);
                while (header.bit() !== 0) {
                    block.lengthBits++;
                }
                while (remaining > 0) {
                    const seg = currentSegment(block, blockStyle);
                    const passes = Math.min(remaining, seg.maxPasses - seg.passes);
                    const numBits = block.lengthBits + 31 - Math.clz32(passes);
                    if (numBits > 32) {
                        throw new Error("Invalid JPEG 2000 packet header.");
                    }
                    const length = header.bits(numBits);
                    seg.passes += passes;
                    remaining -= passes;
                    pending.push({ block, seg, passes, length });
                }
            }
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Codestream

    // All positions in [start, end) where a precinct could begin: the start itself, and every
    // multiple of any of the given steps.
    function precinctPositions(start, end, steps) {
        const positions = new Set([start]);
        for (const step of new Set(steps)) {
            for (let p = ceilDiv(start, step) * step; p < end; p += step) {
                positions.add(p);
            }
        }
        return Float64Array.from(positions).sort();
    }

    // Divide a subband into precincts and code-blocks.
    function buildPrecincts(res, band, r, style) {
        const ppx = Math.max(r === 0 ? res.ppx : res.ppx - 1, 0);
        const ppy = Math.max(r === 0 ? res.ppy : res.ppy - 1, 0);
        const xcb = Math.min(style.xcb, ppx), ycb = Math.min(style.ycb, ppy);
        const cbw = 1 << xcb, cbh = 1 << ycb;
        const baseX = res.x0 >> res.ppx, baseY = res.y0 >> res.ppy;
        for (let py = 0; py < res.precinctsHigh; py++) {
            for (let px = 0; px < res.precinctsWide; px++) {
                const precinct = { columns: 0, blocks: [], inclusion: null, zeroBitPlanes: null };
                band.precincts.push(precinct);
                const x0 = Math.max((baseX + px) * POW2[ppx], band.x0), x1 = Math.min((baseX + px + 1) * POW2[ppx], band.x1);
                const y0 = Math.max((baseY + py) * POW2[ppy], band.y0), y1 = Math.min((baseY + py + 1) * POW2[ppy], band.y1);
                if (x0 >= x1 || y0 >= y1) {
                    continue;
                }
                let rows = 0;
                for (let cy = (y0 >> ycb) * cbh; cy < y1; cy += cbh, rows++) {
                    for (let cx = (x0 >> xcb) * cbw; cx < x1; cx += cbw) {
                        precinct.blocks.push({
                            x0: Math.max(cx, x0),
                            y0: Math.max(cy, y0),
                            x1: Math.min(cx + cbw, x1),
                            y1: Math.min(cy + cbh, y1),
                            included: false,
                            incomplete: false,
                            lengthBits: 3,
                            zeroBitPlanes: 0,
                            segments: []
                        });
                    }
                }
                precinct.columns = precinct.blocks.length / rows;
                precinct.inclusion = new TagTree(precinct.columns, rows);
                precinct.zeroBitPlanes = new TagTree(precinct.columns, rows);
            }
        }
    }

    class Codestream {
        constructor(data, start, end) {
            this.d = data;
            this.start = start;
            this.end = end;
            this.comps = [];
            // Coding parameters from the main header, which apply to all tiles by default.
            this.main = null;
            this.tiles = [];
            this.tilePartOrder = [];
            this.ppm = [];
            this.samples = null;
            this.colorConverted = false;
            this.truncated = false;
        }

        u8(p) {
            if (p >= this.end) {
                throw new Error("Unexpected end of JPEG 2000 codestream.");
            }
            return this.d[p];
        }

        u16(p) {
            return (this.u8(p) << 8) | this.u8(p + 1);
        }

        u32(p) {
            return this.u16(p) * 0x10000 + this.u16(p + 2);
        }

        decode() {
            this.parseHeaders();

            const numComps = this.comps.length;
            const width = this.xsiz - this.xosiz, height = this.ysiz - this.yosiz;
            this.samples = new Int32Array(width * height * numComps);

            // A subsampled component is decoded into a plane of its own. Others go directly into
            // the interleaved samples.
            this.comps.forEach((comp, c) => {
                comp.x0 = ceilDiv(this.xosiz, comp.dx);
                comp.y0 = ceilDiv(this.yosiz, comp.dy);
                comp.width = ceilDiv(this.xsiz, comp.dx) - comp.x0;
                comp.height = ceilDiv(this.ysiz, comp.dy) - comp.y0;
                const subsampled = comp.dx !== 1 || comp.dy !== 1;
                comp.plane = subsampled ? new Int32Array(comp.width * comp.height) : this.samples;
                comp.offset = subsampled ? 0 : c;
                comp.stride = subsampled ? 1 : numComps;
            });

            for (let t = 0; t < this.tiles.length; t++) {
                if (this.tiles[t].parts.length > 0) {
                    this.decodeTile(t);
                } else {
                    this.truncated = true;
                }
            }

            this.comps.forEach((comp, c) => {
                if (comp.plane !== this.samples) {
                    this.expandComponent(comp, c, width, height);
                }
            });

            return {
                width: width,
                height: height,
                components: numComps,
                precision: this.comps[0].precision,
                isSigned: this.comps[0].isSigned,
                colorConverted: this.colorConverted,
                truncated: this.truncated,
                componentPrecisions: this.comps.map(comp => comp.precision),
                componentSigned: this.comps.map(comp => comp.isSigned),
                samples: this.samples
            };
        }

        // Replicate each sample of a subsampled component over the area it covers.
        expandComponent(comp, c, width, height) {
            if (comp.width <= 0 || comp.height <= 0) {
                return;
            }
            const numComps = this.comps.length;
            for (let y = 0; y < height; y++) {
                const sy = clamp(Math.floor((y + this.yosiz) / comp.dy) - comp.y0, 0, comp.height - 1);
                const row = sy * comp.width;
                let dst = y * width * numComps + c;
                for (let x = 0; x < width; x++, dst += numComps) {
                    const sx = clamp(Math.floor((x + this.xosiz) / comp.dx) - comp.x0, 0, comp.width - 1);
                    this.samples[dst] = comp.plane[row + sx];
                }
            }
        }

        parseHeaders() {
            let pos = this.start;
            if (this.u16(pos) !== 0xFF4F) {
                throw new Error("Not a JPEG 2000 codestream.");
            }
            pos += 2;

            try {
                for (;;) {
                    const marker = this.u16(pos);
                    if (marker === 0xFFD9) { // EOC
                        break;
                    } else if (marker < 0xFF00) {
                        throw new Error("Invalid marker in JPEG 2000 codestream.");
                    } else if (marker >= 0xFF30 && marker <= 0xFF3F) {
                        pos += 2; // reserved markers without a segment
                    } else if (marker === 0xFF90) { // SOT
                        pos = this.parseTilePart(pos);
                    } else {
                        const len = this.u16(pos + 2);
                        this.parseMarker(marker, pos + 4, len - 2, this.main);
                        pos += 2 + len;
                    }
                }
            } catch (e) {
                // If there are some tiles already, decode what we have.
                if (this.tilePartOrder.length === 0) {
                    throw e;
                }
            }

            if (this.comps.length === 0) {
                throw new Error("JPEG 2000 codestream has no SIZ marker.");
            }
            if (this.tilePartOrder.length === 0) {
                throw new Error("JPEG 2000 codestream contains no image data.");
            }
            if (!this.main.cod || !this.main.qcd) {
                throw new Error("JPEG 2000 codestream is missing a COD or QCD marker.");
            }
            this.distributePackedHeaders();
        }

        // Packed packet headers in the main header are split up among the tile-parts, in the order
        // in which the tile-parts appear.
        distributePackedHeaders() {
            if (this.ppm.length === 0) {
                return;
            }
            const ppm = this.joinPackedHeaders(this.ppm);
            let p = 0;
            for (const t of this.tilePartOrder) {
                if (p + 4 > ppm.length) {
                    break;
                }
                const n = readU32(ppm, p);
                p += 4;
                this.tiles[t].packedHeaders.push(ppm.subarray(p, p + n));
                p += n;
            }
        }

        joinPackedHeaders(list) {
            list.sort((a, b) => a.index - b.index);
            return this.concat(list.map(item => item.bytes));
        }

        concat(chunks) {
            const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
            let pos = 0;
            for (const chunk of chunks) {
                result.set(chunk, pos);
                pos += chunk.length;
            }
            return result;
        }

        parseTilePart(tilePartStart) {
            const d = this.d, end = this.end;
            const index = this.u16(tilePartStart + 4);
            const length = this.u32(tilePartStart + 6);
            if (index >= this.tiles.length) {
                throw new Error("Invalid tile index in JPEG 2000 codestream.");
            }
            const tile = this.tiles[index];
            let pos = tilePartStart + 2 + this.u16(tilePartStart + 2);

            const ppt = [];
            for (;;) {
                const marker = this.u16(pos);
                if (marker === 0xFF93) { // SOD
                    pos += 2;
                    break;
                }
                if (marker < 0xFF00) {
                    throw new Error("Invalid marker in JPEG 2000 tile-part header.");
                }
                const len = this.u16(pos + 2);
                if (marker === 0xFF61 && len > 2) { // PPT
                    ppt.push({ index: this.u8(pos + 4), bytes: d.subarray(pos + 5, Math.min(pos + 2 + len, end)) });
                } else {
                    this.parseMarker(marker, pos + 4, len - 2, tile);
                }
                pos += 2 + len;
            }
            if (ppt.length > 0) {
                tile.packedHeaders.push(this.joinPackedHeaders(ppt));
            }

            const endsWithEoc = end - 2 >= pos && d[end - 2] === 0xFF && d[end - 1] === 0xD9;
            let tilePartEnd = endsWithEoc ? end - 2 : end;
            // A length of zero means that this tile-part runs to the end of the codestream.
            if (length !== 0) {
                if (tilePartStart + length > end) {
                    this.truncated = true;
                }
                const statedEnd = Math.min(tilePartStart + length, end);
                if (statedEnd + 1 >= end || (d[statedEnd] === 0xFF && (d[statedEnd + 1] === 0x90 || d[statedEnd + 1] === 0xD9))) {
                    tilePartEnd = statedEnd;
                } else {
                    // The tile-part length is wrong (some encoders truncate it to 16 bits), so
                    // find where the tile-part really ends: at the next SOT marker, or at the end
                    // of the codestream. Coded data never contains a 0xFF byte followed by a byte
                    // above 0x8F, so a SOT marker can't be a false match.
                    for (let i = pos; i + 3 < end; i++) {
                        if (d[i] === 0xFF && d[i + 1] === 0x90 && d[i + 2] === 0 && d[i + 3] === 10) {
                            tilePartEnd = i;
                            break;
                        }
                    }
                }
            }
            if (tilePartEnd > pos) {
                tile.parts.push(d.subarray(pos, tilePartEnd));
            }
            this.tilePartOrder.push(index);
            return Math.max(tilePartEnd, pos);
        }

        // Parse a marker segment, and store coding parameters into the given object, which belongs
        // either to the main header or to a tile.
        parseMarker(marker, p, len, target) {
            const segEnd = p + len;
            if (len < 0 || segEnd > this.end) {
                throw new Error("Invalid marker segment length in JPEG 2000 codestream.");
            }
            if (marker === 0xFF51) {
                this.parseSize(p);
                return;
            }
            if (!target) {
                return; // nothing before the SIZ marker is relevant
            }

            // Component indices take up two bytes if there are many components.
            const numComps = this.comps.length;
            const indexSize = numComps < 257 ? 1 : 2;
            const readIndex = q => indexSize === 1 ? this.u8(q) : this.u16(q);
            const readComponent = q => {
                const c = readIndex(q);
                if (c >= numComps) {
                    throw new Error("Invalid component index in JPEG 2000 codestream.");
                }
                return c;
            };

            switch (marker) {
                case 0xFF52: // COD
                    target.cod = {
                        progression: this.u8(p + 1),
                        layers: Math.max(this.u16(p + 2), 1),
                        mct: this.u8(p + 4),
                        style: this.readCodingStyle(p + 5, (this.u8(p) & 1) !== 0)
                    };
                    break;
                case 0xFF53: { // COC
                    const c = readComponent(p), q = p + indexSize;
                    target.coc[c] = this.readCodingStyle(q + 1, (this.u8(q) & 1) !== 0);
                    break;
                }
                case 0xFF5C: // QCD
                    target.qcd = this.readQuantization(p, segEnd);
                    break;
                case 0xFF5D: // QCC
                    target.qcc[readComponent(p)] = this.readQuantization(p + indexSize, segEnd);
                    break;
                case 0xFF5E: { // RGN
                    const c = readComponent(p), q = p + indexSize;
                    if (this.u8(q) === 0) {
                        target.roi[c] = this.u8(q + 1);
                    }
                    break;
                }
                case 0xFF5F: { // POC
                    const entrySize = 5 + 2 * indexSize;
                    for (let q = p; q + entrySize <= segEnd; q += entrySize) {
                        target.poc.push({
                            resStart: this.u8(q),
                            compStart: readIndex(q + 1),
                            layerEnd: this.u16(q + 1 + indexSize),
                            resEnd: this.u8(q + 3 + indexSize),
                            compEnd: readIndex(q + 4 + indexSize) || (indexSize === 1 ? 256 : 16384),
                            order: this.u8(q + 4 + 2 * indexSize)
                        });
                    }
                    break;
                }
                case 0xFF60: // PPM
                    if (len > 1) {
                        this.ppm.push({ index: this.u8(p), bytes: this.d.subarray(p + 1, segEnd) });
                    }
                    break;
                default:
                    // TLM, PLM, PLT, CRG, COM, CAP and so on don't affect decoding.
                    break;
            }
        }

        parseSize(p) {
            this.xsiz = this.u32(p + 2);
            this.ysiz = this.u32(p + 6);
            this.xosiz = this.u32(p + 10);
            this.yosiz = this.u32(p + 14);
            this.xtsiz = this.u32(p + 18);
            this.ytsiz = this.u32(p + 22);
            this.xtosiz = this.u32(p + 26);
            this.ytosiz = this.u32(p + 30);
            const numComps = this.u16(p + 34);
            if (this.xsiz <= this.xosiz || this.ysiz <= this.yosiz || this.xtsiz === 0 || this.ytsiz === 0
                || numComps === 0 || numComps > 16384 || this.xsiz > 0x7FFFFFFF || this.ysiz > 0x7FFFFFFF
                || this.xtosiz > this.xosiz || this.ytosiz > this.yosiz
                || this.xtosiz + this.xtsiz <= this.xosiz || this.ytosiz + this.ytsiz <= this.yosiz) {
                throw new Error("Invalid JPEG 2000 image dimensions.");
            }
            if ((this.xsiz - this.xosiz) * (this.ysiz - this.yosiz) * numComps > MAX_SAMPLES) {
                throw new Error("JPEG 2000 image is too large.");
            }

            this.comps = [];
            for (let c = 0; c < numComps; c++) {
                const ssiz = this.u8(p + 36 + c * 3);
                const comp = {
                    precision: (ssiz & 0x7F) + 1,
                    isSigned: (ssiz & 0x80) !== 0,
                    dx: this.u8(p + 37 + c * 3),
                    dy: this.u8(p + 38 + c * 3)
                };
                if (comp.dx === 0 || comp.dy === 0 || comp.precision > 31) {
                    throw new Error("Invalid JPEG 2000 component parameters.");
                }
                this.comps.push(comp);
            }

            this.numXTiles = ceilDiv(this.xsiz - this.xtosiz, this.xtsiz);
            const numYTiles = ceilDiv(this.ysiz - this.ytosiz, this.ytsiz);
            if (this.numXTiles * numYTiles > 65535) {
                throw new Error("Too many tiles in JPEG 2000 image.");
            }
            const newParameters = () => ({ cod: null, coc: [], qcd: null, qcc: [], roi: [], poc: [] });
            this.main = newParameters();
            this.tiles = [];
            for (let t = 0; t < this.numXTiles * numYTiles; t++) {
                this.tiles.push(Object.assign(newParameters(), { parts: [], packedHeaders: [] }));
            }
        }

        readCodingStyle(p, customPrecincts) {
            const style = {
                levels: this.u8(p),
                xcb: (this.u8(p + 1) & 0xF) + 2,
                ycb: (this.u8(p + 2) & 0xF) + 2,
                blockStyle: this.u8(p + 3),
                reversible: this.u8(p + 4) === 1,
                ppx: [],
                ppy: []
            };
            if (style.levels > 32) {
                throw new Error("Invalid number of JPEG 2000 decomposition levels.");
            }
            if (style.xcb + style.ycb > 12) {
                throw new Error("Invalid JPEG 2000 code-block size.");
            }
            if ((style.blockStyle & STYLE_HT) !== 0) {
                throw new Error("High-throughput JPEG 2000 is not supported.");
            }
            for (let r = 0; r <= style.levels; r++) {
                const b = customPrecincts ? this.u8(p + 5 + r) : 0xFF;
                style.ppx.push(b & 0xF);
                style.ppy.push(b >> 4);
            }
            return style;
        }

        readQuantization(p, segEnd) {
            const sq = this.u8(p);
            const quant = { style: sq & 0x1F, guard: sq >> 5, exponents: [], mantissas: [] };
            if (quant.style === 0) {
                for (let q = p + 1; q < segEnd; q++) {
                    quant.exponents.push(this.u8(q) >> 3);
                    quant.mantissas.push(0);
                }
            } else {
                for (let q = p + 1; q + 1 < segEnd; q += 2) {
                    const v = this.u16(q);
                    quant.exponents.push(v >> 11);
                    quant.mantissas.push(v & 0x7FF);
                }
            }
            if (quant.exponents.length === 0) {
                throw new Error("Invalid JPEG 2000 quantization marker.");
            }
            return quant;
        }

        decodeTile(t) {
            const info = this.tiles[t], main = this.main;
            const p = t % this.numXTiles, q = Math.floor(t / this.numXTiles);
            const tile = {
                x0: Math.max(this.xtosiz + p * this.xtsiz, this.xosiz),
                y0: Math.max(this.ytosiz + q * this.ytsiz, this.yosiz),
                x1: Math.min(this.xtosiz + (p + 1) * this.xtsiz, this.xsiz),
                y1: Math.min(this.ytosiz + (q + 1) * this.ytsiz, this.ysiz)
            };
            const cod = info.cod || main.cod;

            // Parameters for a component override general ones, and the ones in a tile header
            // override those in the main header.
            const tcomps = this.comps.map((comp, c) => {
                const style = info.coc[c] || (info.cod && info.cod.style) || main.coc[c] || main.cod.style;
                const quant = info.qcc[c] || info.qcd || main.qcc[c] || main.qcd;
                const roi = info.roi[c] !== undefined ? info.roi[c] : main.roi[c] || 0;
                return this.buildTileComponent(tile, comp, style, quant, roi);
            });

            const reader = new PacketReader(this.concat(info.parts), info.packedHeaders.length > 0 ? this.concat(info.packedHeaders) : null);
            try {
                for (const poc of info.poc.length > 0 ? info.poc : main.poc) {
                    this.readPackets(reader, tile, tcomps, Object.assign({}, poc, { layerEnd: Math.min(poc.layerEnd, cod.layers) }));
                }
                // Any packets not covered by progression order changes (which some encoders
                // produce) follow in the default order. Packets that were already read are
                // skipped, so without POC markers this is simply the whole tile.
                this.readPackets(reader, tile, tcomps, {
                    order: cod.progression, resStart: 0, resEnd: 33, compStart: 0, compEnd: tcomps.length, layerEnd: cod.layers
                });
            } catch (e) {
                if (e !== END_OF_DATA) {
                    throw e;
                }
                this.truncated = true;
            }
            if (reader.truncated) {
                this.truncated = true;
            }

            for (const tc of tcomps) {
                for (const res of tc.resolutions) {
                    for (const band of res.bands) {
                        for (const precinct of band.precincts) {
                            for (const block of precinct.blocks) {
                                decodeCodeBlock(tc, band, block);
                            }
                        }
                    }
                }
                tc.resolutions.forEach(res => res.bands = null);
                inverseTransform(tc);
            }

            if (cod.mct === 1 && tcomps.length >= 3) {
                this.inverseComponentTransform(tcomps[0], tcomps[1], tcomps[2]);
            }
            tcomps.forEach((tc, c) => this.storeTileComponent(tc, this.comps[c]));
        }

        inverseComponentTransform(tc0, tc1, tc2) {
            const d0 = tc0.data, d1 = tc1.data, d2 = tc2.data;
            if (d0.length !== d1.length || d0.length !== d2.length
                || tc0.reversible !== tc1.reversible || tc0.reversible !== tc2.reversible) {
                return;
            }
            if (tc0.reversible) {
                for (let i = 0; i < d0.length; i++) {
                    const g = d0[i] - ((d1[i] + d2[i]) >> 2);
                    d0[i] = d2[i] + g;
                    d2[i] = d1[i] + g;
                    d1[i] = g;
                }
            } else {
                for (let i = 0; i < d0.length; i++) {
                    const y = d0[i], cb = d1[i], cr = d2[i];
                    d0[i] = y + 1.402 * cr;
                    d1[i] = y - 0.344136 * cb - 0.714136 * cr;
                    d2[i] = y + 1.772 * cb;
                }
            }
            this.colorConverted = true;
        }

        // Undo the DC level shift, clamp, and store a tile component into its place in the image.
        storeTileComponent(tc, comp) {
            const w = tc.x1 - tc.x0, h = tc.y1 - tc.y0;
            const half = 2 ** (comp.precision - 1);
            const shift = comp.isSigned ? 0 : half;
            const min = comp.isSigned ? -half : 0;
            const max = min + 2 * half - 1;
            const data = tc.data, plane = comp.plane, stride = comp.stride;
            const rounding = tc.reversible ? 0 : 0.5;
            for (let y = 0; y < h; y++) {
                let src = y * w;
                let dst = ((tc.y0 - comp.y0 + y) * comp.width + tc.x0 - comp.x0) * stride + comp.offset;
                for (let x = 0; x < w; x++, src++, dst += stride) {
                    const v = Math.floor(data[src] + shift + rounding);
                    plane[dst] = v < min ? min : v > max ? max : v;
                }
            }
        }

        buildTileComponent(tile, comp, style, quant, roi) {
            const tc = {
                x0: ceilDiv(tile.x0, comp.dx),
                y0: ceilDiv(tile.y0, comp.dy),
                x1: ceilDiv(tile.x1, comp.dx),
                y1: ceilDiv(tile.y1, comp.dy),
                style: style,
                quant: quant,
                roi: roi,
                reversible: style.reversible,
                data: null,
                resolutions: []
            };
            const size = (tc.x1 - tc.x0) * (tc.y1 - tc.y0);
            tc.data = tc.reversible ? new Int32Array(size) : new Float32Array(size);

            for (let r = 0; r <= style.levels; r++) {
                const level = style.levels - r;
                const res = {
                    x0: ceilDivPow2(tc.x0, level),
                    y0: ceilDivPow2(tc.y0, level),
                    x1: ceilDivPow2(tc.x1, level),
                    y1: ceilDivPow2(tc.y1, level),
                    ppx: style.ppx[r],
                    ppy: style.ppy[r],
                    precinctsWide: 0,
                    precinctsHigh: 0,
                    // Size of a sample and of a precinct, in the coordinates of the whole image.
                    unitX: comp.dx * POW2[level],
                    unitY: comp.dy * POW2[level],
                    precinctX: comp.dx * POW2[level + style.ppx[r]],
                    precinctY: comp.dy * POW2[level + style.ppy[r]],
                    nextLayer: null,
                    bands: []
                };
                if (res.x1 > res.x0 && res.y1 > res.y0) {
                    res.precinctsWide = ceilDivPow2(res.x1, res.ppx) - (res.x0 >> res.ppx);
                    res.precinctsHigh = ceilDivPow2(res.y1, res.ppy) - (res.y0 >> res.ppy);
                }
                if (res.precinctsWide * res.precinctsHigh > MAX_PRECINCTS) {
                    throw new Error("Too many precincts in JPEG 2000 image.");
                }
                res.nextLayer = new Int32Array(res.precinctsWide * res.precinctsHigh);
                tc.resolutions.push(res);

                for (let type = r === 0 ? 0 : 1; type <= (r === 0 ? 0 : 3); type++) {
                    const band = this.buildBand(tc, comp, r, type);
                    buildPrecincts(res, band, r, style);
                    res.bands.push(band);
                }
            }
            return tc;
        }

        // type: 0 = LL, 1 = HL, 2 = LH, 3 = HH
        buildBand(tc, comp, r, type) {
            const res = tc.resolutions[r], quant = tc.quant;
            const band = { type: type, x0: res.x0, y0: res.y0, x1: res.x1, y1: res.y1, offX: 0, offY: 0, bitPlanes: 0, delta: 1, precincts: [] };
            if (r > 0) {
                const level = tc.style.levels - r + 1;
                const shiftX = (type & 1) * POW2[level - 1], shiftY = (type >> 1) * POW2[level - 1];
                band.x0 = ceilDivPow2(tc.x0 - shiftX, level);
                band.y0 = ceilDivPow2(tc.y0 - shiftY, level);
                band.x1 = ceilDivPow2(tc.x1 - shiftX, level);
                band.y1 = ceilDivPow2(tc.y1 - shiftY, level);
                // Where the band goes in the tile component, until the transform is undone.
                const prev = tc.resolutions[r - 1];
                band.offX = (type & 1) !== 0 ? prev.x1 - prev.x0 : 0;
                band.offY = (type & 2) !== 0 ? prev.y1 - prev.y0 : 0;
            }

            let exponent, mantissa;
            if (quant.style === 1) {
                // Only the LL band is given, and the others are derived from it.
                exponent = quant.exponents[0] - Math.max(r - 1, 0);
                mantissa = quant.mantissas[0];
            } else {
                const index = Math.min(r === 0 ? 0 : 3 * (r - 1) + type, quant.exponents.length - 1);
                exponent = quant.exponents[index];
                mantissa = quant.mantissas[index];
            }
            band.bitPlanes = quant.guard + exponent - 1;
            if (quant.style !== 0) {
                const gain = type === 0 ? 0 : type === 3 ? 2 : 1;
                band.delta = 2 ** (comp.precision + gain - exponent) * (1 + mantissa / 2048);
            }
            return band;
        }

        // Read packets in one of the five progression orders, within the given bounds.
        readPackets(reader, tile, tcomps, bounds) {
            const { resStart, compStart, layerEnd } = bounds;
            const compEnd = Math.min(bounds.compEnd, tcomps.length);
            const resEnd = Math.min(bounds.resEnd, Math.max(...tcomps.map(tc => tc.resolutions.length)));

            const readAll = (c, r, layer) => {
                const res = tcomps[c].resolutions[r];
                if (res) {
                    for (let p = 0; p < res.nextLayer.length; p++) {
                        reader.read(tcomps[c], res, p, layer);
                    }
                }
            };

            // Read all layers of the precinct that starts at the given position, if there is one.
            const readAt = (c, r, x, y) => {
                const res = tcomps[c].resolutions[r];
                if (!res || res.nextLayer.length === 0) {
                    return;
                }
                if (y % res.precinctY !== 0 && !(y === tile.y0 && res.y0 % POW2[res.ppy] !== 0)) {
                    return;
                }
                if (x % res.precinctX !== 0 && !(x === tile.x0 && res.x0 % POW2[res.ppx] !== 0)) {
                    return;
                }
                const px = (ceilDiv(x, res.unitX) >> res.ppx) - (res.x0 >> res.ppx);
                const py = (ceilDiv(y, res.unitY) >> res.ppy) - (res.y0 >> res.ppy);
                if (px < 0 || py < 0 || px >= res.precinctsWide || py >= res.precinctsHigh) {
                    return;
                }
                for (let layer = 0; layer < layerEnd; layer++) {
                    reader.read(tcomps[c], res, py * res.precinctsWide + px, layer);
                }
            };

            let xs, ys;
            if (bounds.order >= 2) {
                const resolutions = tcomps.flatMap(tc => tc.resolutions);
                xs = precinctPositions(tile.x0, tile.x1, resolutions.map(res => res.precinctX));
                ys = precinctPositions(tile.y0, tile.y1, resolutions.map(res => res.precinctY));
            }

            switch (bounds.order) {
                case 0: // LRCP
                    for (let layer = 0; layer < layerEnd; layer++) {
                        for (let r = resStart; r < resEnd; r++) {
                            for (let c = compStart; c < compEnd; c++) {
                                readAll(c, r, layer);
                            }
                        }
                    }
                    break;
                case 1: // RLCP
                    for (let r = resStart; r < resEnd; r++) {
                        for (let layer = 0; layer < layerEnd; layer++) {
                            for (let c = compStart; c < compEnd; c++) {
                                readAll(c, r, layer);
                            }
                        }
                    }
                    break;
                case 2: // RPCL
                    for (let r = resStart; r < resEnd; r++) {
                        for (const y of ys) {
                            for (const x of xs) {
                                for (let c = compStart; c < compEnd; c++) {
                                    readAt(c, r, x, y);
                                }
                            }
                        }
                    }
                    break;
                case 3: // PCRL
                    for (const y of ys) {
                        for (const x of xs) {
                            for (let c = compStart; c < compEnd; c++) {
                                for (let r = resStart; r < resEnd; r++) {
                                    readAt(c, r, x, y);
                                }
                            }
                        }
                    }
                    break;
                case 4: // CPRL
                    for (let c = compStart; c < compEnd; c++) {
                        for (const y of ys) {
                            for (const x of xs) {
                                for (let r = resStart; r < resEnd; r++) {
                                    readAt(c, r, x, y);
                                }
                            }
                        }
                    }
                    break;
                default:
                    throw new Error("Invalid JPEG 2000 progression order.");
            }
        }
    }

    // Find the range of the first codestream box of a JP2 file.
    function findCodestream(data) {
        let pos = 0;
        while (pos + 8 <= data.length) {
            let len = readU32(data, pos);
            const type = String.fromCharCode(...data.subarray(pos + 4, pos + 8));
            let headerLen = 8;
            if (len === 1 && pos + 16 <= data.length) {
                len = readU32(data, pos + 8) * 2 ** 32 + readU32(data, pos + 12);
                headerLen = 16;
            } else if (len === 0) {
                len = data.length - pos;
            }
            if (type === "jp2c") {
                return { start: pos + headerLen, end: Math.min(pos + len, data.length) };
            }
            if (len < headerLen) {
                break;
            }
            pos += len;
        }
        throw new Error("No codestream found in JP2 file.");
    }

    function decode(bytes) {
        const isJp2 = bytes.length >= 12 && readU32(bytes, 0) === 12 && readU32(bytes, 4) === 0x6A502020;
        const range = isJp2 ? findCodestream(bytes) : { start: 0, end: bytes.length };
        try {
            return new Codestream(bytes, range.start, range.end).decode();
        } catch (e) {
            if (e instanceof RangeError || e instanceof TypeError) {
                throw new Error("Malformed JPEG 2000 codestream.");
            }
            throw e;
        }
    }

    return decode;
})();
