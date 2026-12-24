/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Decodes Apple Lossless audio, with one or two channels. The settings are the "magic cookie" of 24 bytes, which is
 stored differently by each container format:

     settings = alacReadSettings(bytes)       { frameLength, bits, channels, rate, ... }, or null if they're invalid
     samples = alacDecodePacket(settings, packet)     Int16Array with the channels interleaved

 The residuals are stored in an adaptive Golomb-Rice code, and are what remains after predicting each sample from
 the ones before it with a filter that adapts to the sound.
 */
const { alacReadSettings, alacDecodePacket } = (function() {

    const ELEMENT_SINGLE = 0, ELEMENT_PAIR = 1, ELEMENT_LFE = 3, ELEMENT_DATA = 4, ELEMENT_FILL = 6, ELEMENT_END = 7;

    function readSettings(bytes) {
        if (bytes.length < 24) {
            return null;
        }
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        const settings = { frameLength: view.getUint32(0), bits: bytes[5], historyMultiplier: bytes[6], initialHistory: bytes[7], riceLimit: bytes[8], channels: bytes[9],
            maxFrameSize: view.getUint32(12), bitRate: view.getUint32(16), rate: view.getUint32(20) };
        return settings.frameLength > 0 && settings.frameLength <= 65536 && [ 16, 20, 24, 32 ].includes(settings.bits) && settings.channels > 0 && settings.rate > 0 ? settings : null;
    }

    class BitReader {

        constructor(bytes) {
            this.bytes = bytes;
            this.position = 0;
            this.end = bytes.length * 8;
        }

        // Returns up to 32 bits. There are zeros after the end of the data.
        peek(count) {
            const byte = this.position >> 3, offset = this.position & 7, { bytes } = this;
            const high = ((bytes[byte] << 24) | (bytes[byte + 1] << 16) | (bytes[byte + 2] << 8) | bytes[byte + 3]) >>> 0;
            const value = offset === 0 ? high : ((high << offset) | (bytes[byte + 4] >> (8 - offset))) >>> 0;
            return count === 0 ? 0 : value >>> (32 - count);
        }

        read(count) {
            const value = this.peek(count);
            this.position += count;
            if (this.position > this.end) {
                throw new RangeError("Unexpected end of data.");
            }
            return value;
        }

        readSigned(count) {
            return this.read(count) << (32 - count) >> (32 - count);
        }
    }

    // Reads a number that starts with up to 8 ones, whose number is multiplied with 2^k - 1. More ones than that mean
    // that the number is stored directly.
    function readRice(input, k, escapeBits) {
        const ones = Math.clz32(~(input.peek(9) << 23));
        if (ones >= 9) {
            input.position += 9;
            return input.read(escapeBits);
        }
        input.position += ones + 1;
        if (k <= 1) {
            return ones;
        }
        const extra = input.peek(k), value = ones * ((1 << k) - 1);
        // The codes 0 and 1 are a bit shorter.
        input.position += extra > 1 ? k : k - 1;
        return extra > 1 ? value + extra - 1 : value;
    }

    function readResiduals(input, settings, count, bits, multiplier) {
        const output = new Int32Array(count);
        let history = settings.initialHistory, sign = 0;
        for (let i = 0; i < count; i++) {
            const k = Math.min(31 - Math.clz32((history >> 9) + 3), settings.riceLimit);
            const value = readRice(input, k, bits) + sign;
            sign = 0;
            output[i] = (value >>> 1) ^ -(value & 1);
            history = value > 0xFFFF ? 0xFFFF : history + value * multiplier - (history * multiplier >> 9);
            if (history < 128 && i + 1 < count) {
                // A run of zeros
                const runK = Math.min(Math.clz32(history | 1) - 24 + ((history + 16) >> 6), settings.riceLimit);
                const run = readRice(input, runK, 16);
                i += run;
                sign = run <= 0xFFFF ? 1 : 0;
                history = 0;
            }
            if (input.position > input.end) {
                throw new RangeError("Unexpected end of data.");
            }
        }
        return output;
    }

    function predict(samples, bits, coefficients, shift) {
        const count = samples.length, order = coefficients.length, extend = 32 - bits;
        if (order === 0) {
            return;
        }
        if (order === 31) {
            for (let i = 1; i < count; i++) {
                samples[i] = (samples[i] + samples[i - 1]) << extend >> extend;
            }
            return;
        }
        for (let i = 1; i <= Math.min(order, count - 1); i++) {
            samples[i] = (samples[i] + samples[i - 1]) << extend >> extend;
        }
        const half = shift > 0 ? 1 << (shift - 1) : 0;
        for (let i = order + 1; i < count; i++) {
            const base = samples[i - order - 1];
            let sum = half, error = samples[i];
            for (let k = 0; k < order; k++) {
                sum = sum + Math.imul(coefficients[k], samples[i - 1 - k] - base) | 0;
            }
            samples[i] = ((sum >> shift) + base + error) << extend >> extend;
            // Move the coefficients in the direction that reduces the error.
            const direction = Math.sign(error);
            for (let k = order - 1; k >= 0 && error * direction > 0; k--) {
                const difference = base - samples[i - 1 - k], sign = Math.sign(difference) * direction;
                coefficients[k] -= sign;
                error -= (difference * sign >> shift) * (order - k);
            }
        }
    }

    function decodeElement(input, settings, channels, output, outputChannel) {
        input.read(12);
        const hasSize = input.read(1), shiftBytes = input.read(2), isRaw = input.read(1);
        const count = Math.min(hasSize ? input.read(32) : settings.frameLength, settings.frameLength);
        const signals = [];
        const { bits } = settings, extraBits = shiftBytes * 8;
        let mixShift = 0, mixWeight = 0, extra = null;
        if (isRaw) {
            for (let c = 0; c < channels; c++) {
                signals.push(new Int32Array(count));
            }
            for (let i = 0; i < count; i++) {
                signals.forEach((signal) => { signal[i] = input.readSigned(bits); });
            }
        } else {
            const signalBits = bits - extraBits + channels - 1;
            mixShift = input.read(8);
            mixWeight = input.readSigned(8);
            const filters = Array.from({ length: channels }, () => {
                const mode = input.read(4), shift = input.read(4), factor = input.read(3), order = input.read(5);
                return { mode, shift, factor, coefficients: Array.from({ length: order }, () => input.readSigned(16)) };
            });
            if (extraBits > 0) {
                // The lowest bits are stored separately, since they are mostly noise.
                extra = Array.from({ length: channels }, () => new Int32Array(count));
                for (let i = 0; i < count; i++) {
                    extra.forEach((signal) => { signal[i] = input.read(extraBits); });
                }
            }
            for (const { mode, shift, factor, coefficients } of filters) {
                const signal = readResiduals(input, settings, count, signalBits, settings.historyMultiplier * factor >> 2);
                if (mode === 15) {
                    predict(signal, signalBits, { length: 31 }, 0);
                }
                predict(signal, signalBits, coefficients, shift);
                signals.push(signal);
            }
        }
        if (channels === 2 && mixWeight !== 0) {
            const [ mid, side ] = signals;
            for (let i = 0; i < count; i++) {
                const right = mid[i] - (side[i] * mixWeight >> mixShift);
                mid[i] = right + side[i];
                side[i] = right;
            }
        }
        const stride = settings.channels;
        signals.forEach((signal, c) => {
            for (let i = 0; i < count && outputChannel + c < stride; i++) {
                const value = extra ? signal[i] << extraBits | extra[c][i] : signal[i];
                output[i * stride + outputChannel + c] = value >> (bits - 16);
            }
        });
        return count;
    }

    function decodePacket(settings, bytes) {
        const input = new BitReader(bytes), output = new Int16Array(settings.frameLength * settings.channels);
        let channel = 0, count = 0;
        while (channel < settings.channels) {
            const type = input.read(3);
            if (type === ELEMENT_END) {
                break;
            }
            if (type === ELEMENT_FILL) {
                const size = input.read(4);
                input.position += (size === 15 ? size + input.read(8) - 1 : size) * 8;
                continue;
            }
            input.read(4);
            if (type === ELEMENT_DATA) {
                const isAligned = input.read(1), size = input.read(8), total = size === 255 ? size + input.read(8) : size;
                input.position = (isAligned ? (input.position + 7) & ~7 : input.position) + total * 8;
                continue;
            }
            if (![ ELEMENT_SINGLE, ELEMENT_PAIR, ELEMENT_LFE ].includes(type)) {
                throw new Error("Unsupported element in Apple Lossless audio.");
            }
            const channels = type === ELEMENT_PAIR ? 2 : 1;
            count = decodeElement(input, settings, channels, output, channel);
            channel += channels;
        }
        return output.subarray(0, count * settings.channels);
    }

    return { alacReadSettings: readSettings, alacDecodePacket: decodePacket };
})();
