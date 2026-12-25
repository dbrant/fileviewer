/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 The types of compression in DjVu files, as described in "Lizardtech DjVu Reference" (DjVu v3): the ZP coder, which is an
 adaptive arithmetic coder, and three types of data that use it:

 djvuUnpack(input)       Returns the bytes of general data (BZZ).
 DjvuWavelets            Decodes photos (IW44).
 DjvuShapes              Decodes pages with two colors, as a list of shapes and their positions (JB2).
 */

// For each state of a bit: the size of the interval, the limit for a transition, and the next state after a probable and an improbable
// bit. The lowest bit of the number of a state is the more probable bit.
const DJVU_STATES = [
    32768, 0, 84, 145, 32768, 0, 3, 4, 32768, 0, 4, 3, 27581, 4261, 5, 1, 27581, 4261, 6, 2, 23877, 7976, 7, 3, 23877, 7976, 8, 4, 20921, 11219, 9, 5, 20921, 11219, 10, 6,
    18451, 14051, 11, 7, 18451, 14051, 12, 8, 16341, 16524, 13, 9, 16341, 16524, 14, 10, 14513, 18685, 15, 11, 14513, 18685, 16, 12, 12917, 20573, 17, 13, 12917, 20573, 18, 14,
    11517, 22224, 19, 15, 11517, 22224, 20, 16, 10277, 23665, 21, 17, 10277, 23665, 22, 18, 9131, 24923, 23, 19, 9131, 24923, 24, 20, 8071, 26021, 25, 21, 8071, 26021, 26, 22,
    7099, 26978, 27, 23, 7099, 26978, 28, 24, 6213, 27810, 29, 25, 6213, 27810, 30, 26, 5411, 28532, 31, 27, 5411, 28532, 32, 28, 4691, 29158, 33, 29, 4691, 29158, 34, 30,
    4047, 29700, 35, 31, 4047, 29700, 36, 32, 3477, 30166, 37, 33, 3477, 30166, 38, 34, 2973, 30568, 39, 35, 2973, 30568, 40, 36, 2531, 30914, 41, 37, 2531, 30914, 42, 38,
    2145, 31210, 43, 39, 2145, 31210, 44, 40, 1809, 31463, 45, 41, 1809, 31463, 46, 42, 1521, 31678, 47, 43, 1521, 31678, 48, 44, 1273, 31861, 49, 45, 1273, 31861, 50, 46,
    1061, 32015, 51, 47, 1061, 32015, 52, 48, 881, 32145, 53, 49, 881, 32145, 54, 50, 729, 32254, 55, 51, 729, 32254, 56, 52, 601, 32346, 57, 53, 601, 32346, 58, 54,
    493, 32422, 59, 55, 493, 32422, 60, 56, 403, 32486, 61, 57, 403, 32486, 62, 58, 329, 32538, 63, 59, 329, 32538, 64, 60, 267, 32581, 65, 61, 267, 32581, 66, 62,
    213, 32619, 67, 63, 213, 32619, 68, 64, 165, 32653, 69, 65, 165, 32653, 70, 66, 123, 32682, 71, 67, 123, 32682, 72, 68, 87, 32707, 73, 69, 87, 32707, 74, 70,
    59, 32727, 75, 71, 59, 32727, 76, 72, 35, 32743, 77, 73, 35, 32743, 78, 74, 19, 32754, 79, 75, 19, 32754, 80, 76, 7, 32762, 81, 77, 7, 32762, 82, 78, 1, 32767, 81, 79,
    1, 32767, 82, 80, 22165, 0, 9, 85, 9454, 0, 86, 226, 32768, 0, 5, 6, 3376, 0, 88, 176, 18458, 0, 89, 143, 1153, 0, 90, 138, 13689, 0, 91, 141, 378, 0, 92, 112,
    9455, 0, 93, 135, 123, 0, 94, 104, 6520, 0, 95, 133, 40, 0, 96, 100, 4298, 0, 97, 129, 13, 0, 82, 98, 2909, 0, 99, 127, 52, 0, 76, 72, 1930, 0, 101, 125, 160, 0, 70, 102,
    1295, 0, 103, 123, 279, 0, 66, 60, 856, 0, 105, 121, 490, 0, 106, 110, 564, 0, 107, 119, 324, 0, 66, 108, 371, 0, 109, 117, 564, 0, 60, 54, 245, 0, 111, 115,
    851, 0, 56, 48, 161, 0, 69, 113, 1477, 0, 114, 134, 282, 0, 65, 59, 975, 0, 116, 132, 426, 0, 61, 55, 645, 0, 118, 130, 646, 0, 57, 51, 427, 0, 120, 128, 979, 0, 53, 47,
    282, 0, 122, 126, 1477, 0, 49, 41, 186, 0, 124, 62, 2221, 0, 43, 37, 122, 0, 72, 66, 3276, 0, 39, 31, 491, 0, 60, 54, 4866, 0, 33, 25, 742, 0, 56, 50, 7041, 0, 29, 131,
    1118, 0, 52, 46, 9455, 0, 23, 17, 1680, 0, 48, 40, 10341, 0, 23, 15, 2526, 0, 42, 136, 14727, 0, 137, 7, 3528, 0, 38, 32, 11417, 0, 21, 139, 4298, 0, 140, 172,
    15199, 0, 15, 9, 2909, 0, 142, 170, 22165, 0, 9, 85, 1930, 0, 144, 168, 32768, 0, 141, 248, 1295, 0, 146, 166, 9454, 0, 147, 247, 856, 0, 148, 164, 3376, 0, 149, 197,
    564, 0, 150, 162, 1153, 0, 151, 95, 371, 0, 152, 160, 378, 0, 153, 173, 245, 0, 154, 158, 123, 0, 155, 165, 161, 0, 70, 156, 40, 0, 157, 161, 282, 0, 66, 60,
    13, 0, 81, 159, 426, 0, 62, 56, 52, 0, 75, 71, 646, 0, 58, 52, 160, 0, 69, 163, 979, 0, 54, 48, 279, 0, 65, 59, 1477, 0, 50, 42, 490, 0, 167, 171, 2221, 0, 44, 38,
    324, 0, 65, 169, 3276, 0, 40, 32, 564, 0, 59, 53, 4866, 0, 34, 26, 851, 0, 55, 47, 7041, 0, 30, 174, 1477, 0, 175, 193, 9455, 0, 24, 18, 975, 0, 177, 191,
    11124, 0, 178, 222, 645, 0, 179, 189, 8221, 0, 180, 218, 427, 0, 181, 187, 5909, 0, 182, 216, 282, 0, 183, 185, 4023, 0, 184, 214, 186, 0, 69, 61, 2663, 0, 186, 212,
    491, 0, 59, 53, 1767, 0, 188, 210, 742, 0, 55, 49, 1174, 0, 190, 208, 1118, 0, 51, 45, 781, 0, 192, 206, 1680, 0, 47, 39, 518, 0, 194, 204, 2526, 0, 41, 195,
    341, 0, 196, 202, 3528, 0, 37, 31, 225, 0, 198, 200, 11124, 0, 199, 243, 148, 0, 72, 64, 8221, 0, 201, 239, 392, 0, 62, 56, 5909, 0, 203, 237, 594, 0, 58, 52,
    4023, 0, 205, 235, 899, 0, 54, 48, 2663, 0, 207, 233, 1351, 0, 50, 44, 1767, 0, 209, 231, 2018, 0, 46, 38, 1174, 0, 211, 229, 3008, 0, 40, 34, 781, 0, 213, 227,
    4472, 0, 36, 28, 518, 0, 215, 225, 6618, 0, 30, 22, 341, 0, 217, 223, 9455, 0, 26, 16, 225, 0, 219, 221, 12814, 0, 20, 220, 148, 0, 71, 63, 17194, 0, 14, 8, 392, 0, 61, 55,
    17533, 0, 14, 224, 594, 0, 57, 51, 24270, 0, 8, 2, 899, 0, 53, 47, 32768, 0, 228, 87, 1351, 0, 49, 43, 18458, 0, 230, 246, 2018, 0, 45, 37, 13689, 0, 232, 244,
    3008, 0, 39, 33, 9455, 0, 234, 238, 4472, 0, 35, 27, 6520, 0, 138, 236, 6618, 0, 29, 21, 10341, 0, 24, 16, 9455, 0, 25, 15, 14727, 0, 240, 8, 12814, 0, 19, 241,
    11417, 0, 22, 242, 17194, 0, 13, 7, 15199, 0, 16, 10, 17533, 0, 13, 245, 22165, 0, 10, 2, 24270, 0, 7, 1, 32768, 0, 244, 83, 32768, 0, 249, 250, 22165, 0, 10, 2,
    18458, 0, 89, 143, 18458, 0, 230, 246
];

const DJVU_PROBABILITIES = Uint16Array.from({ length: 256 }, (_, i) => DJVU_STATES[i * 4] || 0);
const DJVU_LIMITS = Uint16Array.from({ length: 256 }, (_, i) => DJVU_STATES[i * 4 + 1] || 0);
const DJVU_NEXT_PROBABLE = Uint8Array.from({ length: 256 }, (_, i) => DJVU_STATES[i * 4 + 2] || 0);
const DJVU_NEXT_IMPROBABLE = Uint8Array.from({ length: 256 }, (_, i) => DJVU_STATES[i * 4 + 3] || 0);

// How many bytes can be missing at the end of the data
const DJVU_MAX_MISSING_BYTES = 25;

// The states of the bits are in arrays of the caller.
class DjvuBits {

    constructor(input) {
        this.input = input;
        this.position = 0;
        this.interval = 0;
        this.code = this.readByte() << 8;
        this.code |= this.readByte();
        this.buffer = 0;
        this.count = 0;
        this.fill();
        this.fence = Math.min(this.code, 0x7FFF);
    }

    readByte() {
        const { input, position } = this;
        this.position++;
        if (position >= input.length + DJVU_MAX_MISSING_BYTES) {
            throw new Error("The compressed data is truncated.");
        }
        return position < input.length ? input[position] : 0xFF;
    }

    fill() {
        while (this.count <= 24) {
            this.buffer = this.buffer << 8 | this.readByte();
            this.count += 8;
        }
    }

    decode(states, index) {
        const state = states[index], bit = state & 1;
        let limit = this.interval + DJVU_PROBABILITIES[state];
        if (limit <= this.fence) {
            this.interval = limit;
            return bit;
        }
        limit = Math.min(limit, 0x6000 + (limit + this.interval >> 2));
        if (limit > this.code) {
            states[index] = DJVU_NEXT_IMPROBABLE[state];
            return this.takeImprobable(limit, bit);
        }
        if (this.interval >= DJVU_LIMITS[state]) {
            states[index] = DJVU_NEXT_PROBABLE[state];
        }
        return this.takeProbable(limit, bit);
    }

    // For bits with a fixed probability
    decodeFixed(limit) {
        return limit > this.code ? this.takeImprobable(limit, 0) : this.takeProbable(limit, 0);
    }

    decodeRaw() {
        return this.decodeFixed(0x8000 + (this.interval >> 1));
    }

    decodeSign() {
        return this.decodeFixed(0x8000 + (this.interval * 3 >> 3));
    }

    takeImprobable(limit, bit) {
        const rest = 0x10000 - limit, interval = this.interval + rest, shift = Math.min(16, Math.clz32((~interval & 0xFFFF) << 16));
        this.count -= shift;
        this.interval = interval << shift & 0xFFFF;
        this.code = (this.code + rest << shift & 0xFFFF) | (this.buffer >>> this.count & (1 << shift) - 1);
        this.finish();
        return bit ^ 1;
    }

    takeProbable(limit, bit) {
        this.count--;
        this.interval = limit << 1 & 0xFFFF;
        this.code = (this.code << 1 & 0xFFFF) | (this.buffer >>> this.count & 1);
        this.finish();
        return bit;
    }

    finish() {
        if (this.count < 16) {
            this.fill();
        }
        this.fence = Math.min(this.code, 0x7FFF);
    }

    readNumber(bits) {
        let value = 1;
        for (let i = 0; i < bits; i++) {
            value = value << 1 | this.decodeRaw();
        }
        return value - (1 << bits);
    }
}

const DJVU_MAX_BLOCK_SIZE = 4 << 20;

// Blocks with a Burrows-Wheeler transform, where bytes are numbered by how recent and frequent they are
function djvuUnpack(input) {
    const bits = new DjvuBits(input), states = new Uint8Array(300), blocks = [];
    let total = 0;
    for (;;) {
        const size = bits.readNumber(24);
        if (size === 0) {
            break;
        }
        if (size > DJVU_MAX_BLOCK_SIZE) {
            throw new Error("The compressed data is damaged.");
        }
        const block = djvuUnpackBlock(bits, states, size);
        blocks.push(block);
        total += block.length;
    }
    const output = new Uint8Array(total);
    blocks.reduce((position, block) => {
        output.set(block, position);
        return position + block.length;
    }, 0);
    return output;
}

function djvuUnpackBlock(bits, states, size) {
    const speed = bits.decodeRaw() ? 1 + bits.decodeRaw() : 0, order = Uint8Array.from({ length: 256 }, (_, i) => i), frequencies = [ 0, 0, 0, 0 ], data = new Uint8Array(size);
    let increment = 4, index = 3, marker = -1;
    for (let i = 0; i < size; i++) {
        // The first two numbers have a state that depends on the previous number. The others are coded by their number of bits.
        const context = Math.min(index, 2);
        if (bits.decode(states, context)) {
            index = 0;
        } else if (bits.decode(states, 3 + context)) {
            index = 1;
        } else {
            index = 256;
            for (let length = 1, start = 6; length < 8; start += 1 << length, length++) {
                if (bits.decode(states, start)) {
                    let value = 1;
                    for (let k = 0; k < length; k++) {
                        value = value << 1 | bits.decode(states, start + value);
                    }
                    index = value;
                    break;
                }
            }
        }
        if (index === 256) {
            marker = i;
            continue;
        }
        const byte = order[index];
        data[i] = byte;
        increment += increment >> speed;
        if (increment > 0x10000000) {
            increment >>= 24;
            frequencies.forEach((value, k) => frequencies[k] = value >> 24);
        }
        const frequency = increment + (index < 4 ? frequencies[index] : 0);
        let k = index;
        for (; k >= 4; k--) {
            order[k] = order[k - 1];
        }
        for (; k > 0 && frequency >= frequencies[k - 1]; k--) {
            order[k] = order[k - 1];
            frequencies[k] = frequencies[k - 1];
        }
        order[k] = byte;
        frequencies[k] = frequency;
    }
    if (marker < 1) {
        throw new Error("The compressed data is damaged.");
    }

    // Undo the transform. The marker is where the end of the block was sorted to.
    const counts = new Int32Array(256), positions = new Int32Array(size), starts = new Int32Array(256), output = new Uint8Array(size - 1);
    for (let i = 0; i < size; i++) {
        if (i !== marker) {
            positions[i] = counts[data[i]]++;
        }
    }
    for (let i = 0, start = 1; i < 256; i++) {
        starts[i] = start;
        start += counts[i];
    }
    for (let to = size - 2, i = 0; to >= 0; to--) {
        output[to] = data[i];
        i = starts[data[i]] + positions[i];
    }
    return output;
}


// Index of the first group of 16 coefficients, and the number of groups, for each band
const DJVU_BANDS = [ [ 0, 1 ], [ 1, 1 ], [ 2, 1 ], [ 3, 1 ], [ 4, 4 ], [ 8, 4 ], [ 12, 4 ], [ 16, 16 ], [ 32, 16 ], [ 48, 16 ] ];
const DJVU_LOW_STEPS = [ 0x4000, 0x8000, 0x8000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x10000, 0x20000, 0x20000, 0x20000, 0x20000 ];
const DJVU_HIGH_STEPS = [ 0, 0x20000, 0x20000, 0x40000, 0x40000, 0x40000, 0x80000, 0x40000, 0x40000, 0x80000 ];

// One component of a photo. The rows go from bottom to top.
class DjvuWaveletPlane {

    constructor(width, height) {
        this.width = width;
        this.height = height;
        this.columns = Math.ceil(width / 32);
        this.rows = Math.ceil(height / 32);
        this.coefficients = new Int16Array(this.columns * this.rows * 1024);
        // Whether each group of 16 coefficients has any that aren't zero
        this.active = new Uint8Array(this.columns * this.rows * 64);
        this.lowSteps = DJVU_LOW_STEPS.slice();
        this.highSteps = DJVU_HIGH_STEPS.slice();
        this.band = 0;
        this.isComplete = false;
        // The nonzero coefficients of each group of the current block, and how many others can become so
        this.used = new Uint16Array(16);
        this.isNew = new Uint8Array(16);
        this.startStates = new Uint8Array(16);
        this.groupStates = new Uint8Array(80);
        this.otherStates = new Uint8Array(2);
    }

    // Each slice adds one bit of precision to one of the bands.
    decodeSlice(bits) {
        if (this.isComplete) {
            return;
        }
        const { band } = this, isUsed = (step) => step > 0 && step < 0x8000;
        if (band === 0 ? this.lowSteps.some(isUsed) : isUsed(this.highSteps[band])) {
            for (let block = 0; block < this.columns * this.rows; block++) {
                this.decodeBlock(bits, block);
            }
        }
        if (band === 0) {
            this.lowSteps = this.lowSteps.map((step) => step >> 1);
        }
        this.highSteps[band] >>= 1;
        this.band++;
        if (this.band === DJVU_BANDS.length) {
            this.band = 0;
            this.isComplete = this.highSteps[DJVU_BANDS.length - 1] === 0;
        }
    }

    decodeBlock(bits, block) {
        const { band, active, coefficients, lowSteps, startStates, groupStates, otherStates } = this, [ firstGroup, groupCount ] = DJVU_BANDS[band], first = block * 64 + firstGroup;
        const isLow = (i) => lowSteps[i] > 0 && lowSteps[i] < 0x8000;
        let isActive = false;
        for (let group = first; group < first + groupCount && !isActive; group++) {
            isActive = active[group] !== 0 && (band > 0 || lowSteps.some((_, i) => isLow(i) && coefficients[group * 16 + i] !== 0));
        }
        const hasNew = groupCount < 16 || isActive || bits.decode(otherStates, 0) === 1;
        for (let group = first; group < first + groupCount; group++) {
            const start = group * 16;
            // Which coefficients were in use before, as this bit adds to their precision
            let used = 0, unused = 0;
            for (let i = 0; i < 16; i++) {
                if (band === 0 && !isLow(i)) {
                    continue;
                }
                if (coefficients[start + i] !== 0) {
                    used |= 1 << i;
                } else {
                    unused++;
                }
            }
            this.used[group - first] = used;
            this.isNew[group - first] = 0;
            if (hasNew && unused > 0) {
                let context = isActive ? 4 : 0;
                if (band > 0) {
                    // Coefficients of the same place in the previous band
                    const parent = block * 1024 + (group - block * 64) * 4;
                    let count = 0;
                    for (let i = 0; i < 4; i++) {
                        count += coefficients[parent + i] !== 0 ? 1 : 0;
                    }
                    context += Math.min(3, count);
                }
                this.isNew[group - first] = bits.decode(groupStates, band * 8 + context) ? unused : 0;
            }
        }
        if (hasNew) {
            for (let group = first; group < first + groupCount; group++) {
                if (this.isNew[group - first] > 0) {
                    this.decodeNew(bits, group, this.used[group - first], this.isNew[group - first], startStates);
                }
            }
        }
        if (isActive) {
            for (let group = first; group < first + groupCount; group++) {
                if (this.used[group - first] !== 0) {
                    this.refine(bits, group, this.used[group - first]);
                }
            }
        }
    }

    // Finds the coefficients that become larger than zero with this bit.
    decodeNew(bits, group, used, expected, states) {
        const { band, coefficients, lowSteps } = this, start = group * 16, activity = used !== 0 ? 8 : 0;
        for (let i = 0; i < 16; i++) {
            const step = band === 0 ? lowSteps[i] : this.highSteps[band];
            if (used >> i & 1 || (band === 0 && !(step > 0 && step < 0x8000))) {
                continue;
            }
            if (bits.decode(states, Math.min(7, expected) | activity)) {
                const half = step >> 1, value = step + half - (half >> 2);
                coefficients[start + i] = bits.decodeSign() ? -value : value;
                this.active[group] = 1;
                expected = 0;
            } else if (expected > 0) {
                expected--;
            }
        }
    }

    refine(bits, group, used) {
        const { band, coefficients, lowSteps, otherStates } = this, start = group * 16;
        for (let i = 0; i < 16; i++) {
            if (used >> i & 1) {
                const step = band === 0 ? lowSteps[i] : this.highSteps[band], old = coefficients[start + i];
                let value = Math.abs(old), bit;
                if (value <= 3 * step) {
                    value += step >> 2;
                    bit = bits.decode(otherStates, 1);
                } else {
                    bit = bits.decodeSign();
                }
                value += bit ? step >> 1 : (step >> 1) - step;
                coefficients[start + i] = old > 0 ? value : -value;
            }
        }
    }

    // Returns the values from -128 to 127. The finest details can be left out, which is normal for colors.
    render(isHalf) {
        const { width, height, columns, rows, coefficients } = this, stride = columns * 32, data = new Int16Array(stride * rows * 32), places = new Uint16Array(1024);
        // The bits of the row and column of a coefficient alternate in its number.
        for (let i = 0; i < 1024; i++) {
            let x = 0, y = 0;
            for (let k = 0; k < 5; k++) {
                x = x << 1 | i >> 2 * k & 1;
                y = y << 1 | i >> 2 * k + 1 & 1;
            }
            places[i] = y << 5 | x;
        }
        for (let block = 0; block < columns * rows; block++) {
            const start = Math.floor(block / columns) * 32 * stride + block % columns * 32;
            for (let i = 0; i < 1024; i++) {
                const value = coefficients[block * 1024 + i];
                if (value !== 0) {
                    data[start + (places[i] >> 5) * stride + (places[i] & 31)] = value;
                }
            }
        }
        for (let scale = 16; scale >= (isHalf ? 2 : 1); scale >>= 1) {
            djvuUndoWavelet(data, Math.ceil(height / scale), stride * scale, Math.ceil(width / scale), scale);
            djvuUndoWavelet(data, Math.ceil(width / scale), scale, Math.ceil(height / scale), stride * scale);
        }
        const output = new Int8Array(width * height);
        for (let y = 0, to = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const value = data[isHalf ? (y & ~1) * stride + (x & ~1) : y * stride + x] + 32 >> 6;
                output[to++] = value < -128 ? -128 : value > 127 ? 127 : value;
            }
        }
        return output;
    }
}

// Applies the inverse transform along one direction, to a number of parallel lines.
function djvuUndoWavelet(data, count, step, lineCount, lineStep) {
    const step3 = step * 3, end = lineCount * lineStep;
    for (let i = 0; i < count; i += 2) {
        const start = i * step, before = i >= 1, before3 = i >= 3, after = i + 1 < count, after3 = i + 3 < count;
        for (let p = start; p < start + end; p += lineStep) {
            const near = (before ? data[p - step] : 0) + (after ? data[p + step] : 0), far = (before3 ? data[p - step3] : 0) + (after3 ? data[p + step3] : 0);
            data[p] -= near * 9 - far + 16 >> 5;
        }
    }
    for (let i = 1; i < count; i += 2) {
        const start = i * step;
        if (i >= 3 && i + 3 < count) {
            for (let p = start; p < start + end; p += lineStep) {
                data[p] += (data[p - step] + data[p + step]) * 9 - data[p - step3] - data[p + step3] + 8 >> 4;
            }
        } else {
            const other = i + 1 < count ? step : -step;
            for (let p = start; p < start + end; p += lineStep) {
                data[p] += data[p - step] + data[p + other] + 1 >> 1;
            }
        }
    }
}

// A photo, whose data can be split into several chunks that make it more precise
class DjvuWavelets {

    constructor() {
        this.slices = 0;
        this.planes = null;
    }

    addChunk(input) {
        let position = 2;
        if (!this.planes) {
            const major = input[2], minor = input[3];
            this.width = input[4] << 8 | input[5];
            this.height = input[6] << 8 | input[7];
            position = major & 0x7F && minor < 2 ? 8 : 9;
            if (this.width === 0 || this.height === 0 || this.width * this.height > 1 << 28) {
                throw new Error("The size of the image is invalid.");
            }
            this.colorDelay = minor >= 2 ? input[8] & 0x7F : 0;
            this.isHalf = minor >= 2 && (input[8] & 0x80) === 0;
            this.isGray = (major & 0x80) !== 0;
            this.planes = Array.from({ length: this.isGray ? 1 : 3 }, () => new DjvuWaveletPlane(this.width, this.height));
        }
        const bits = new DjvuBits(input.subarray(position));
        for (let i = 0; i < input[1]; i++, this.slices++) {
            this.planes.forEach((plane, k) => {
                if (k === 0 || this.slices >= this.colorDelay) {
                    plane.decodeSlice(bits);
                }
            });
        }
    }

    // Returns the red, green, and blue values, with the rows from bottom to top.
    render() {
        const { width, height, planes, isGray } = this, output = new Uint8ClampedArray(width * height * 3), brightness = planes[0].render(false);
        const blue = isGray ? null : planes[1].render(this.isHalf), red = isGray ? null : planes[2].render(this.isHalf);
        for (let i = 0, to = 0; i < brightness.length; i++, to += 3) {
            if (isGray) {
                output[to] = output[to + 1] = output[to + 2] = 127 - brightness[i];
            } else {
                const y = brightness[i] + 128, r = red[i] + (red[i] >> 1), b = y - (blue[i] >> 2);
                output[to] = y + r;
                output[to + 1] = b - (r >> 1);
                output[to + 2] = b + (blue[i] << 1);
            }
        }
        return output;
    }
}


const DJVU_NUMBER_MAX = 262142, DJVU_NUMBER_MIN = -262143;
const DJVU_MAX_SHAPE_PIXELS = 1 << 28, DJVU_MAX_SHAPES = 1 << 20;

// The kinds of numbers, which each have their own states
const DJVU_NUMBERS = { commentLength: 0, commentByte: 1, record: 2, match: 3, x: 4, y: 5, width: 6, height: 7, imageSize: 8, inherited: 9, currentX: 10, lastX: 11, currentY: 12, lastY: 13, widthChange: 14, heightChange: 15 };

/*
 A page with two colors. The result has the size of the page, the list of shapes, and where they're drawn. The rows of a
 shape go from top to bottom, but positions are measured from the bottom. Shapes can continue the list of a dictionary.
 */
class DjvuShapes {

    constructor(input, dictionary) {
        this.bits = new DjvuBits(input);
        this.dictionary = dictionary;
        this.shapes = [];
        this.library = [];
        this.items = [];
        this.width = 0;
        this.height = 0;
        this.comment = "";
        this.flags = new Uint8Array(2);
        this.directStates = new Uint8Array(1024);
        this.crossStates = new Uint8Array(2048);
        this.pixelCount = 0;
        this.resetNumbers();
        this.decode();
    }

    // The states of numbers are in a tree, which grows. Each entry has its state and the indexes of two others.
    resetNumbers() {
        this.nodeStates = new Uint8Array(1024);
        this.nodes = new Int32Array(2048);
        this.nodeCount = 16;
    }

    readNumber(kind, low, high) {
        // The first bit is the sign. After that, the range is found by doubling, and the number by halving.
        let link = DJVU_NUMBERS[kind] * 2, phase = 1, range = -1, limit = 0, isNegative = false;
        while (range !== 1) {
            let node = this.nodes[link];
            if (node === 0) {
                node = this.nodeCount++;
                if (node === this.nodeStates.length) {
                    const states = new Uint8Array(node * 2), nodes = new Int32Array(node * 4);
                    states.set(this.nodeStates);
                    nodes.set(this.nodes);
                    this.nodeStates = states;
                    this.nodes = nodes;
                }
                this.nodes[link] = node;
            }
            const isAbove = low >= limit ? true : high < limit ? false : this.bits.decode(this.nodeStates, node) === 1;
            link = node * 2 + (isAbove ? 1 : 0);
            if (phase === 1) {
                isNegative = !isAbove;
                if (isNegative) {
                    [ low, high ] = [ -high - 1, -low - 1 ];
                }
                phase = 2;
                limit = 1;
            } else if (phase === 2) {
                if (isAbove) {
                    limit += limit + 1;
                } else {
                    phase = 3;
                    range = (limit + 1) / 2;
                    limit = range === 1 ? 0 : limit - range / 2;
                }
            } else {
                range /= 2;
                if (range !== 1) {
                    limit += isAbove ? range / 2 : -range / 2;
                } else if (!isAbove) {
                    limit--;
                }
            }
        }
        return isNegative ? -limit - 1 : limit;
    }

    decode() {
        const { bits } = this;
        let hasStarted = false;
        for (;;) {
            const type = this.readNumber("record", 0, 11);
            if (type === 11) {
                break;
            } else if (type === 0) {
                this.width = this.readNumber("imageSize", 0, DJVU_NUMBER_MAX);
                this.height = this.readNumber("imageSize", 0, DJVU_NUMBER_MAX);
                bits.decode(this.flags, 0);
                hasStarted = true;
                Object.assign(this, { lastLeft: this.width + 1, lastRight: 0, rowLeft: 0, rowBottom: this.height, lastBottom: this.height, recent: [ this.height, this.height, this.height ], recentIndex: 0 });
            } else if (type === 9) {
                if (hasStarted) {
                    this.resetNumbers();
                } else {
                    const count = this.readNumber("inherited", 0, DJVU_NUMBER_MAX);
                    if (count > 0 && (!this.dictionary || this.dictionary.library.length !== count)) {
                        throw new Error("The dictionary of shapes is missing.");
                    }
                    this.library = count > 0 ? this.dictionary.library.slice() : [];
                }
            } else if (type === 10) {
                const length = this.readNumber("commentLength", 0, DJVU_NUMBER_MAX);
                for (let i = 0; i < length; i++) {
                    this.comment += String.fromCharCode(this.readNumber("commentByte", 0, 255));
                }
            } else if (!hasStarted || this.items.length + this.library.length > DJVU_MAX_SHAPES) {
                throw new Error("The compressed data is damaged.");
            } else {
                this.decodeShape(type);
            }
        }
    }

    // Shapes are new (1 to 3), changed from another one (4 to 6), or a copy (7), and are for the page and the library, or only for one.
    decodeShape(type) {
        const isNew = type <= 3 || type === 8, base = isNew ? null : this.library[this.readNumber("match", 0, this.library.length - 1)];
        let shape = base, item;
        if (!isNew && !base) {
            throw new Error("The compressed data is damaged.");
        }
        if (isNew) {
            shape = this.makeShape(this.readNumber("width", 0, DJVU_NUMBER_MAX), this.readNumber("height", 0, DJVU_NUMBER_MAX));
            this.decodeDirectly(shape);
        } else if (type !== 7) {
            const width = base.right - base.left + 1 + this.readNumber("widthChange", DJVU_NUMBER_MIN, DJVU_NUMBER_MAX), height = base.top - base.bottom + 1 + this.readNumber("heightChange", DJVU_NUMBER_MIN, DJVU_NUMBER_MAX);
            shape = this.makeShape(width, height);
            this.decodeWithBase(shape, base);
        }
        if (type !== 7) {
            this.findBounds(shape);
        }
        if (type === 8) {
            const left = this.readNumber("x", 1, this.width), top = this.readNumber("y", 1, this.height);
            item = { shape, left: left - 1, bottom: top - shape.height };
        } else if (type === 7) {
            item = this.readLocation(base.right - base.left + 1, base.top - base.bottom + 1);
            item = { shape, left: item.left - base.left, bottom: item.bottom - base.bottom };
        } else if (type !== 2 && type !== 5) {
            item = { shape, ...this.readLocation(shape.width, shape.height) };
        }
        if (item) {
            this.items.push(item);
        }
        if (type === 1 || type === 2 || type === 4 || type === 5) {
            this.library.push(shape);
        }
    }

    // Pixels have a border of 2 around them.
    makeShape(width, height) {
        this.pixelCount += (width + 4) * (height + 4);
        if (width < 0 || height < 0 || width > 65535 || height > 65535 || this.pixelCount > DJVU_MAX_SHAPE_PIXELS) {
            throw new Error("The compressed data is damaged.");
        }
        return { width, height, stride: width + 4, pixels: new Uint8Array((width + 4) * (height + 4)) };
    }

    decodeDirectly({ width, height, stride, pixels }) {
        const { bits, directStates } = this;
        for (let y = 0; y < height; y++) {
            let p = (y + 2) * stride + 2;
            const up = -stride, up2 = -stride * 2;
            let context = pixels[p + up2] << 8 | pixels[p + up2 + 1] << 7 | pixels[p + up] << 4 | pixels[p + up + 1] << 3 | pixels[p + up + 2] << 2;
            for (let x = 0; x < width; x++, p++) {
                const bit = bits.decode(directStates, context);
                pixels[p] = bit;
                context = context << 1 & 0x37A | pixels[p + up + 3] << 2 | pixels[p + up2 + 2] << 7 | bit;
            }
        }
    }

    decodeWithBase({ width, height, stride, pixels }, base) {
        const { bits, crossStates } = this, half = (size) => Math.trunc(size / 2);
        // The bounds of both shapes are centered on each other.
        const moveX = half(width) - width + 1 - (half(base.right - base.left + 1) - base.right), moveY = half(height) - height + 1 - (half(base.top - base.bottom + 1) - base.top);
        // The base, as seen from this shape
        const other = new Uint8Array(pixels.length), top = height - 1 + moveY;
        for (let y = -1; y <= height; y++) {
            const row = base.height - 1 - (top - y);
            if (row >= 0 && row < base.height) {
                for (let x = -1; x <= width; x++) {
                    const column = x + moveX;
                    if (column >= 0 && column < base.width) {
                        other[(y + 2) * stride + x + 2] = base.pixels[(row + 2) * base.stride + column + 2];
                    }
                }
            }
        }
        for (let y = 0; y < height; y++) {
            for (let x = 0, p = (y + 2) * stride + 2; x < width; x++, p++) {
                const context = pixels[p - stride - 1] << 10 | pixels[p - stride] << 9 | pixels[p - stride + 1] << 8 | pixels[p - 1] << 7 | other[p - stride] << 6
                    | other[p - 1] << 5 | other[p] << 4 | other[p + 1] << 3 | other[p + stride - 1] << 2 | other[p + stride] << 1 | other[p + stride + 1];
                pixels[p] = bits.decode(crossStates, context);
            }
        }
    }

    findBounds(shape) {
        const { width, height, stride, pixels } = shape;
        let left = width, right = -1, first = height, last = -1;
        for (let y = 0; y < height; y++) {
            for (let x = 0, p = (y + 2) * stride + 2; x < width; x++, p++) {
                if (pixels[p]) {
                    left = Math.min(left, x);
                    right = Math.max(right, x);
                    first = Math.min(first, y);
                    last = y;
                }
            }
        }
        Object.assign(shape, right < 0 ? { left: 0, right: -1, top: -1, bottom: 0 } : { left, right, top: height - 1 - first, bottom: height - 1 - last });
    }

    // Locations are relative to the previous shape, or to the first one of the line.
    readLocation(width, height) {
        const read = (kind) => this.readNumber(kind, DJVU_NUMBER_MIN, DJVU_NUMBER_MAX);
        let left, bottom;
        if (this.bits.decode(this.flags, 1)) {
            left = this.rowLeft + read("lastX");
            bottom = this.rowBottom + read("lastY") - height + 1;
            this.rowLeft = left;
            this.rowBottom = bottom;
            this.recent = [ bottom, bottom, bottom ];
            this.recentIndex = 0;
            this.lastBottom = bottom;
        } else {
            left = this.lastRight + read("currentX");
            bottom = this.lastBottom + read("currentY");
            this.recentIndex = (this.recentIndex + 1) % 3;
            this.recent[this.recentIndex] = bottom;
            this.lastBottom = this.recent.slice().sort((a, b) => a - b)[1];
        }
        this.lastRight = left + width - 1;
        return { left: left - 1, bottom: bottom - 1 };
    }
}
