/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Conversions of uncompressed audio, so that browsers can play it.

// How much audio to decode at most, in samples of all channels
const PCM_MAX_SAMPLES = 1 << 28;

/*
 Converts samples to signed integers of 16 bits. The encoding is one of these:
 "int"       Signed integers
 "uint"      Unsigned integers
 "float"     Floating point numbers of 32 or 64 bits, from -1 to 1
 "mulaw"     G.711 with 8 bits, used mostly in North America and Japan
 "alaw"      G.711 with 8 bits, used mostly in Europe
 */
function decodePcm(bytes, encoding, bits, littleEndian) {
    const size = Math.ceil(bits / 8), count = Math.min(Math.floor(bytes.length / size), PCM_MAX_SAMPLES);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), result = new Int16Array(count);
    if (encoding === "mulaw" || encoding === "alaw") {
        const table = createG711Table(encoding === "mulaw");
        for (let i = 0; i < count; i++) {
            result[i] = table[bytes[i]];
        }
    } else if (encoding === "float") {
        for (let i = 0; i < count; i++) {
            const value = size === 8 ? view.getFloat64(i * 8, littleEndian) : view.getFloat32(i * 4, littleEndian);
            result[i] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
        }
    } else {
        // Only the most significant 16 bits matter.
        const high = littleEndian ? size - 1 : 0, low = littleEndian ? size - 2 : 1, flip = encoding === "uint" ? 0x80 : 0;
        for (let i = 0, p = 0; i < count; i++, p += size) {
            result[i] = (bytes[p + high] ^ flip) << 8 | (size > 1 ? bytes[p + low] : 0);
        }
    }
    return result;
}

function createG711Table(isMuLaw) {
    return Int16Array.from({ length: 256 }, (_, code) => {
        const value = code ^ (isMuLaw ? 0xFF : 0x55), exponent = value >> 4 & 7, mantissa = value & 0xF;
        if (isMuLaw) {
            const magnitude = ((mantissa << 3) + 0x84 << exponent) - 0x84;
            return value & 0x80 ? -magnitude : magnitude;
        }
        const magnitude = exponent === 0 ? (mantissa << 4) + 8 : (mantissa << 4) + 0x108 << (exponent - 1);
        return value & 0x80 ? magnitude : -magnitude;
    });
}

// Returns a WAV file with samples of 16 bits, given as a list of Int16Array.
function encodeWav(parts, channels, rate) {
    const size = parts.reduce((sum, part) => sum + part.byteLength, 0), header = new DataView(new ArrayBuffer(44));
    [ [ 0, 0x52494646 ], [ 8, 0x57415645 ], [ 12, 0x666D7420 ], [ 36, 0x64617461 ] ].forEach(([ offset, value ]) => header.setUint32(offset, value));
    [ [ 4, 36 + size ], [ 16, 16 ], [ 24, rate ], [ 28, rate * channels * 2 ], [ 40, size ] ].forEach(([ offset, value ]) => header.setUint32(offset, value, true));
    [ [ 20, 1 ], [ 22, channels ], [ 32, channels * 2 ], [ 34, 16 ] ].forEach(([ offset, value ]) => header.setUint16(offset, value, true));
    return new Blob([ header.buffer ].concat(parts), { type: "audio/wav" });
}
