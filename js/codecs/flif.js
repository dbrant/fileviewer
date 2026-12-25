/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 A decoder for the Free Lossless Image Format: https://flif.info/spec.html
 Pixels are predicted from their neighbors, and the differences are read with an arithmetic decoder. Its probabilities depend on
 properties of the neighborhood, by way of a decision tree that comes with each plane of the image.
 */

const FLIF_TRANSFORMS = [ "Channel compaction", "YCoCg", "YCbCr", "Permuted planes", "Bounds", "Palette with alpha", "Palette", "Color buckets", "DCT", "DWT",
    "Duplicate frames", "Frame shape", "Frame lookback", "Other" ];
const FLIF_MAX_TREE_NODES = 1 << 20, FLIF_MAX_PALETTE = 30000;

// Initial chances: whether a number is zero, its sign, the size of its exponent (for each sign), and the bits of its mantissa
const FLIF_EXPONENTS = 2, FLIF_MANTISSA = 36;
const FLIF_CHANCES = Uint16Array.from([ 1000, 2048 ].concat(
    [ 1000, 1200, 1500, 1750, 2000, 2300, 2800, 2400, 2300, 2048, 2048, 2048, 2048, 2048, 2048, 2048, 2048 ].flatMap((chance) => [ chance, chance ]),
    [ 1900, 1850, 1800, 1750, 1650, 1600, 1600, 2048, 2048, 2048, 2048, 2048, 2048, 2048, 2048, 2048, 2048, 2048 ]));

class FlifEndError extends Error {}

// The next chance after a zero bit (the first 4096 entries) and after a one bit
function flifChanceTable(cutoff, factor) {
    const table = new Uint16Array(8192), max = 4096 - cutoff, one = 1n << 32n, alpha = BigInt(factor);
    let p = one / 2n, last = 0;
    for (let i = 0; i < 2048; i++) {
        const next = Math.max(last + 1, Number((4096n * p + one / 2n) >> 32n));
        if (last && last < 4096 && next <= max) {
            table[4096 + last] = next;
        }
        p += ((one - p) * alpha + one / 2n) >> 32n;
        last = next;
    }
    for (let i = 4096 - max; i <= max; i++) {
        if (!table[4096 + i]) {
            p = (BigInt(i) * one + 2048n) / 4096n;
            p += ((one - p) * alpha + one / 2n) >> 32n;
            table[4096 + i] = Math.min(max, Math.max(i + 1, Number((4096n * p + one / 2n) >> 32n)));
        }
    }
    for (let i = 1; i < 4096; i++) {
        table[i] = 4096 - table[8192 - i];
    }
    return table;
}

class FlifInput {
    constructor(data, position) {
        this.data = data;
        this.position = position + 3;
        this.range = 1 << 24;
        this.low = data[position] << 16 | data[position + 1] << 8 | data[position + 2];
        this.standardTable = flifChanceTable(2, Math.floor(0xFFFFFFFF / 19));
    }

    readChance(chance) {
        const size = Math.imul(this.range & 0xFFF, chance) + 0x800 >> 12, part = size + Math.imul(this.range >> 12, chance), rest = this.range - part;
        const bit = this.low >= rest ? 1 : 0;
        if (bit) {
            this.low -= rest;
            this.range = part;
        } else {
            this.range = rest;
        }
        if (this.range <= 0x10000) {
            this.refill();
        }
        return bit;
    }

    refill() {
        while (this.range <= 0x10000) {
            if (this.position >= this.data.length + 4 || this.range <= 0) {
                throw new FlifEndError("The data ends too early.");
            }
            this.low = this.low << 8 | (this.position < this.data.length ? this.data[this.position] : 0xFF);
            this.position++;
            this.range <<= 8;
        }
    }

    readBit() {
        const part = this.range >> 1, rest = this.range - part, bit = this.low >= rest;
        if (bit) {
            this.low -= rest;
            this.range = part;
        } else {
            this.range = rest;
        }
        if (this.range <= 0x10000) {
            this.refill();
        }
        return bit;
    }

    // Reads a number that is evenly distributed.
    readUniform(min, max) {
        while (max > min) {
            const middle = min + (max - min >> 1);
            if (this.readBit()) {
                min = middle + 1;
            } else {
                max = middle;
            }
        }
        return min;
    }

    readChanceAt(chances, index, table) {
        const chance = chances[index], bit = this.readChance(chance);
        chances[index] = table[bit << 12 | chance];
        return bit;
    }

    // Reads a number that is probably near zero.
    readNumber(chances, table, min, max) {
        if (min === max) {
            return min;
        }
        if (min > max) {
            throw new Error("There are numbers without a valid range.");
        }
        if (this.readChanceAt(chances, 0, table)) {
            return 0;
        }
        const isPositive = min < 0 ? (max > 0 ? this.readChanceAt(chances, 1, table) : 0) : 1;
        const limit = isPositive ? max : -min, maxExponent = 31 - Math.clz32(limit);
        let exponent = 0;
        while (exponent < maxExponent && !this.readChanceAt(chances, FLIF_EXPONENTS + exponent * 2 + isPositive, table)) {
            exponent++;
        }
        let value = 1 << exponent;
        for (let i = exponent - 1; i >= 0; i--) {
            const larger = value | 1 << i;
            if (larger <= limit && this.readChanceAt(chances, FLIF_MANTISSA + i, table)) {
                value = larger;
            }
        }
        return isPositive ? value : -value;
    }
}

// Reads numbers that all use the same chances.
class FlifNumbers {
    constructor(input) {
        this.input = input;
        this.chances = FLIF_CHANCES.slice();
    }

    // The range must include zero.
    readRaw(min, max) {
        return this.input.readNumber(this.chances, this.input.standardTable, min, max);
    }

    read(min, max) {
        return min > 0 ? this.readRaw(0, max - min) + min : max < 0 ? this.readRaw(min - max, 0) + max : this.readRaw(min, max);
    }
}

// Reads the pixels of one plane, with chances that are selected by a tree.
class FlifPixels {
    constructor(input, table, tree) {
        this.input = input;
        this.table = table;
        this.leaves = [ FLIF_CHANCES.slice() ];
        // For each node: the property (or -1), the number of times until it is split, the value to compare with, the first child, and the leaf
        this.tree = tree || Int32Array.from([ -1, 0, 0, 0, 0 ]);
    }

    read(properties, min, max) {
        return min === max ? min : this.input.readNumber(this.findLeaf(properties), this.table, min, max);
    }

    findLeaf(properties) {
        const tree = this.tree;
        let p = 0;
        while (tree[p] !== -1) {
            const count = tree[p + 1];
            if (count > 0) {
                tree[p + 1]--;
                break;
            }
            const child = tree[p + 3];
            if (count === 0) {
                tree[p + 1] = -1;
                const leaf = tree[p + 4];
                tree[child + 4] = leaf;
                tree[child + 9] = this.leaves.length;
                this.leaves.push(this.leaves[leaf].slice());
                return this.leaves[properties[tree[p]] > tree[p + 2] ? leaf : this.leaves.length - 1];
            }
            p = properties[tree[p]] > tree[p + 2] ? child : child + 5;
        }
        return this.leaves[tree[p + 4]];
    }
}

function flifReadTree(input, ranges) {
    const numbers = [ new FlifNumbers(input), new FlifNumbers(input), new FlifNumbers(input) ], nodes = [ -1, 0, 0, 0, 0 ], limits = ranges.map((range) => range.slice());
    // A list instead of recursion. An entry either reads a node, or changes the limits of a property.
    const pending = [ { node: 0 } ];
    while (pending.length > 0) {
        const { node, property, min, max } = pending.pop();
        if (property !== undefined) {
            limits[property] = [ min, max ];
            continue;
        }
        const p = numbers[0].read(0, ranges.length) - 1;
        nodes[node] = p;
        if (p === -1) {
            continue;
        }
        const [ low, high ] = limits[p];
        if (low >= high || nodes.length > FLIF_MAX_TREE_NODES * 5) {
            throw new Error("The decision tree is damaged.");
        }
        nodes[node + 1] = numbers[1].read(1, 512);
        const split = numbers[2].read(low, high - 1), child = nodes.length;
        nodes[node + 2] = split;
        nodes[node + 3] = child;
        nodes.push(-1, 0, 0, 0, 0, -1, 0, 0, 0, 0);
        pending.push({ property: p, min: low, max: high }, { node: child + 5 }, { property: p, min: low, max: split }, { node: child }, { property: p, min: split + 1, max: high });
    }
    return Int32Array.from(nodes);
}

/*
 Ranges of the values of each plane. The range of a pixel may depend on its values in the previous planes.
 limit() and snap() leave the result in "low" and "high".
 */
class FlifRanges {
    constructor(list) {
        this.list = list;
        this.count = list.length;
        this.isStatic = true;
        this.low = 0;
        this.high = 0;
    }

    min(p) {
        return p < this.count ? this.list[p][0] : 0;
    }

    max(p) {
        return p < this.count ? this.list[p][1] : 0;
    }

    isConstant(p) {
        return this.min(p) >= this.max(p);
    }

    limit(p) {
        this.low = this.min(p);
        this.high = this.max(p);
    }

    // Returns the nearest valid value.
    snap(p, previous, value) {
        this.limit(p, previous);
        this.high = Math.max(this.low, this.high);
        return value > this.high ? this.high : value < this.low ? this.low : value;
    }
}

class FlifYcocgRanges extends FlifRanges {
    constructor(source, part) {
        const max = part * 4 - 1;
        super([ [ 0, max ], [ -max, max ], [ -max, max ] ].concat(source.list.slice(3)));
        this.source = source;
        this.part = part;
        this.isStatic = false;
    }

    limit(p, previous) {
        const part = this.part, y = previous[0];
        if (p === 0 || p > 2) {
            super.limit(p);
            return;
        }
        const co = y < part - 1 ? 3 + 4 * y : y >= 3 * part ? 4 * (4 * part - 1 - y) : 4 * part - 1;
        if (p === 1) {
            this.low = -co;
            this.high = co;
            return;
        }
        const size = Math.abs(previous[1]);
        if (size > co) {
            this.low = 8 * part;
            this.high = -8 * part;
        } else if (y < part - 1) {
            this.low = -(2 * y + 1);
            this.high = 1 + 2 * y - (size >> 1) * 2;
        } else if (y >= 3 * part) {
            this.low = -(2 * (4 * part - 1 - y) - (1 + size >> 1) * 2);
            this.high = 2 * (4 * part - 1 - y);
        } else {
            this.low = -Math.min(2 * part - 1 + (y - part + 1) * 2, 2 * part + (3 * part - 1 - y) * 2 - (1 + size >> 1) * 2);
            this.high = -Math.max(-4 * part + (1 + y - 2 * part) * 2, -2 * part - (y - part) * 2 - 1 + (size >> 1) * 2);
        }
    }
}

// The first plane is subtracted from the other two.
class FlifDifferenceRanges extends FlifRanges {
    constructor(planes) {
        super(planes.map(([ min, max ], p) => p === 0 || p > 2 ? [ min, max ] : [ min - planes[0][1], max - planes[0][0] ]));
        this.planes = planes;
        this.isStatic = false;
    }

    limit(p, previous) {
        if (p === 0 || p > 2) {
            super.limit(p);
        } else {
            this.low = this.planes[p][0] - previous[0];
            this.high = this.planes[p][1] - previous[0];
        }
    }
}

class FlifBoundedRanges extends FlifRanges {
    constructor(source, bounds) {
        super(bounds.map(([ min, max ], p) => [ Math.max(min, source.min(p)), Math.min(max, source.max(p)) ]));
        this.source = source;
        this.bounds = bounds;
        this.isStatic = false;
    }

    limit(p, previous) {
        const [ min, max ] = this.bounds[p];
        this.low = min;
        this.high = max;
        if (p !== 0 && p !== 3) {
            this.source.limit(p, previous);
            this.applySource(min, max);
        }
    }

    applySource(min, max) {
        const low = Math.max(min, this.source.low), high = Math.min(max, this.source.high);
        if (low <= high) {
            this.low = low;
            this.high = high;
        }
    }

    snap(p, previous, value) {
        const [ min, max ] = this.bounds[p];
        this.low = min;
        this.high = max;
        if (p !== 0 && p !== 3) {
            value = this.source.snap(p, previous, value);
            this.applySource(min, max);
        }
        return value > this.high ? this.high : value < this.low ? this.low : value;
    }
}

// Adds a plane that tells from which frame a pixel is copied.
class FlifLookbackRanges extends FlifRanges {
    constructor(source, count) {
        super([ 0, 1, 2 ].map((p) => [ source.min(p), source.max(p) ]).concat([ source.count === 4 ? [ source.min(3), source.max(3) ] : [ 1, 1 ], [ 0, count ] ]));
        this.source = source;
        this.isStatic = false;
    }

    limit(p, previous) {
        if (p >= 3) {
            super.limit(p);
        } else {
            this.source.limit(p, previous);
            this.low = this.source.low;
            this.high = this.source.high;
        }
    }

    snap(p, previous, value) {
        if (p >= 3) {
            return super.snap(p, previous, value);
        }
        const result = this.source.snap(p, previous, value);
        this.low = this.source.low;
        this.high = this.source.high;
        return result;
    }
}

// The values that occur, either as a list or as a range
class FlifBucket {
    constructor() {
        this.min = 10000;
        this.max = -10000;
        this.values = null;
        this.table = null;
    }

    remove(value) {
        if (this.values) {
            this.values = this.values.filter((v) => v !== value);
            if (this.values.length === 0) {
                this.min = 10000;
                this.max = -10000;
                return;
            }
            if (value === this.min) {
                this.min = this.values[0];
            }
            if (value === this.max) {
                this.max = this.values[this.values.length - 1];
            }
            return;
        }
        if (value === this.min) {
            this.min++;
        }
        if (value === this.max) {
            this.max--;
        }
        if (value >= this.min && value <= this.max) {
            this.values = [];
            for (let v = this.min; v <= this.max; v++) {
                if (v !== value) {
                    this.values.push(v);
                }
            }
        }
    }

    findNearest(value) {
        if (value <= this.min) {
            return this.min;
        }
        if (value >= this.max) {
            return this.max;
        }
        if (!this.values) {
            return value;
        }
        let best = this.values[0], difference = Math.abs(value - this.min);
        for (let i = 1; i < this.values.length; i++) {
            const v = this.values[i];
            if (Math.abs(value - v) < difference) {
                best = v;
                difference = Math.abs(value - v);
            }
            if (v >= value) {
                break;
            }
        }
        return best;
    }

    snap(value) {
        if (value <= this.min || value >= this.max || !this.values) {
            return this.findNearest(value);
        }
        this.table = this.table || new Int16Array(this.max - this.min).map((_, i) => this.findNearest(this.min + i));
        return this.table[value - this.min];
    }
}

class FlifBucketRanges extends FlifRanges {
    constructor(source, input) {
        super(source.list);
        this.source = source;
        this.isStatic = false;
        if (source.count < 3 || source.isConstant(1) || [ 0, 1, 2 ].some((p) => source.max(p) - source.min(p) > 1023)) {
            throw new Error("The color buckets are damaged.");
        }
        this.numbers = Array.from({ length: 6 }, () => new FlifNumbers(input));
        this.empty = new FlifBucket();
        this.min0 = source.min(0);
        this.min1 = source.min(1);
        const count0 = source.max(0) - this.min0 + 1, count1 = (source.max(1) - this.min1 >> 2) + 1;
        this.first = this.load(0, [], []);
        this.second = [];
        for (let i = 0; i < count0; i++) {
            this.second.push(this.load(1, [ this.min0 + i ], [ this.min0 + i ]));
        }
        // For groups of four values of the second plane
        this.third = [];
        if (!source.isConstant(2)) {
            for (let i = 0; i < count0; i++) {
                const row = [], value = this.min0 + i;
                for (let j = 0; j < count1; j++) {
                    const start = this.min1 + j * 4;
                    row.push(this.load(2, [ value, start ], [ value, start + 3 ]));
                }
                this.third.push(row);
            }
        }
        this.fourth = source.count > 3 ? this.load(3, [], []) : null;
        this.third.forEach((row, i) => row.forEach((bucket, j) => {
            if (bucket.min > bucket.max) {
                for (let c = 0; c < 4; c++) {
                    this.second[i].remove(this.min1 + j * 4 + c);
                }
            }
        }));
    }

    find(p, previous) {
        if (p === 0) {
            return this.first;
        }
        if (p > 2) {
            return this.fourth;
        }
        const i = previous[0] - this.min0;
        return (p === 1 ? this.second[i] : this.third[i] && this.third[i][previous[1] - this.min1 >> 2]) || this.empty;
    }

    exists(p, values) {
        if (p > 0 && (values[0] < this.min0 || values[0] > this.source.max(0))) {
            return false;
        }
        return this.source.snap(p, values, values[p]) === values[p] && this.find(p, values).findNearest(values[p]) === values[p];
    }

    existsAny(p, lower, upper) {
        if (p === 0) {
            return this.exists(0, lower);
        }
        for (let v = lower[1]; v <= upper[1]; v++) {
            if (this.exists(1, [ lower[0], v ])) {
                return true;
            }
        }
        return false;
    }

    load(plane, lower, upper) {
        const bucket = new FlifBucket(), source = this.source;
        if (plane < 3) {
            for (let p = 0; p < plane; p++) {
                if (!this.existsAny(p, lower, upper)) {
                    return bucket;
                }
            }
        }
        let min = 10000, max = -10000;
        for (let v = plane === 2 ? lower[1] : 0; v <= (plane === 2 ? upper[1] : 0); v++) {
            source.limit(plane, [ lower[0], v ]);
            min = Math.min(min, source.low);
            max = Math.max(max, source.high);
        }
        if (!this.numbers[0].read(0, 1)) {
            return bucket;
        }
        if (min === max) {
            bucket.min = bucket.max = min;
            return bucket;
        }
        bucket.min = this.numbers[1].read(min, max);
        bucket.max = this.numbers[2].read(bucket.min, max);
        if (bucket.max - bucket.min > 1 && this.numbers[3].read(0, 1)) {
            const count = this.numbers[4].read(2, Math.min([ 255, 510, 5, 255 ][plane], bucket.max - bucket.min));
            bucket.values = [ bucket.min ];
            for (let i = 1; i < count - 1; i++) {
                bucket.values.push(this.numbers[5].read(bucket.values[i - 1] + 1, bucket.max + 1 - count + i));
            }
            bucket.values.push(bucket.max);
        }
        return bucket;
    }

    limit(p, previous) {
        const bucket = this.find(p, previous);
        this.low = bucket.min;
        this.high = bucket.max;
    }

    snap(p, previous, value) {
        const bucket = this.find(p, previous);
        this.low = bucket.min;
        this.high = bucket.max;
        return bucket.snap(value);
    }
}

class FlifDecoder {
    /*
     info: { width, height, channels, frameCount, isInterlaced, depthCode }
     position: Where the compressed data starts
     */
    constructor(data, position, info) {
        Object.assign(this, info);
        this.input = new FlifInput(data, position);
        this.transforms = [];
        this.isComplete = false;
        // Whether the checksum matches, or null if there is none
        this.checksum = null;
        const input = this.input;
        this.maxValues = Array.from({ length: this.channels }, () => this.depthCode === 1 ? 255 : this.depthCode === 2 ? 65535 : (1 << input.readUniform(1, 16)) - 1);
        this.maxValue = Math.max(...this.maxValues);
        this.hidesInvisible = this.channels > 3 && input.readUniform(0, 1) === 1;
        this.loopCount = 0;
        this.delays = [];
        if (this.frameCount > 1) {
            this.loopCount = input.readUniform(0, 100);
            for (let i = 0; i < this.frameCount; i++) {
                this.delays.push(input.readUniform(0, 60000));
            }
        }
        this.cutoff = 2;
        this.divisor = 19;
        if (input.readUniform(0, 1)) {
            this.cutoff = input.readUniform(1, 128);
            this.divisor = input.readUniform(2, 128);
            if (input.readUniform(0, 1)) {
                throw new Error("The initial chances of this image aren't supported.");
            }
        }
        this.frames = Array.from({ length: this.frameCount }, () => ({ planes: [], copyOf: -1, begin: null, end: null }));
        this.ranges = new FlifRanges(Array.from({ length: this.channels }, () => [ 0, this.maxValue ]));
        this.readTransforms();
    }

    readTransforms() {
        const input = this.input, { frames } = this;
        let last = -1;
        while (input.readBit()) {
            const type = input.readUniform(0, 13), source = this.ranges, numbers = new FlifNumbers(input);
            if (type <= last) {
                throw new Error("The transforms are in the wrong order.");
            }
            last = type;
            const transform = { type, source };
            const hasColors = source.count >= 3 && [ 0, 1, 2 ].every((p) => source.min(p) >= 0);
            if (type >= 10 && frames.length < 2 || (type === 1 || type === 3) && !hasColors) {
                throw new Error("The transforms of the image are invalid.");
            }
            switch (type) {
                case 0: {
                    transform.lists = [];
                    for (let p = 0; p < source.count; p++) {
                        const count = numbers.readRaw(0, source.max(p) - source.min(p)) + 1, list = [];
                        let min = source.min(p);
                        for (let i = 0; i < count; i++) {
                            min += numbers.readRaw(0, source.max(p) - min - (count - 1 - i));
                            list.push(min++);
                        }
                        transform.lists.push(list);
                    }
                    this.ranges = new FlifRanges(transform.lists.map((list) => [ 0, list.length - 1 ]));
                    break;
                }
                case 1:
                    this.ranges = new FlifYcocgRanges(source, Math.floor(Math.max(source.max(0), source.max(1), source.max(2)) / 4) + 1);
                    break;
                case 3: {
                    transform.isDifference = numbers.read(0, 1) === 1;
                    transform.order = Array.from({ length: source.count }, () => numbers.read(0, source.count - 1));
                    if (new Set(transform.order).size !== source.count) {
                        throw new Error("The order of the planes is invalid.");
                    }
                    const planes = transform.order.map((p) => [ source.min(p), source.max(p) ]);
                    this.ranges = transform.isDifference ? new FlifDifferenceRanges(planes) : new FlifRanges(planes);
                    this.ranges.isStatic = false;
                    break;
                }
                case 4: {
                    const bounds = [];
                    for (let p = 0; p < source.count; p++) {
                        const min = numbers.read(source.min(p), source.max(p));
                        bounds.push([ min, numbers.read(min, source.max(p)) ]);
                    }
                    this.ranges = source.isStatic ? new FlifRanges(bounds) : new FlifBoundedRanges(source, bounds);
                    break;
                }
                case 5:
                case 6: {
                    transform.colors = this.readPalette(type === 5, numbers);
                    const list = [ [ 0, 0 ], [ 0, transform.colors.length - 1 ], [ 0, 0 ] ];
                    this.ranges = new FlifRanges(type === 5 ? list.concat([ [ 1, 1 ] ]) : list.concat(source.list.slice(3)));
                    this.ranges.isStatic = false;
                    this.isPalette = true;
                    break;
                }
                case 7:
                    this.ranges = new FlifBucketRanges(source, input);
                    break;
                case 10:
                    for (let i = 1; i < frames.length; i++) {
                        frames[i].copyOf = numbers.readRaw(-1, i - 1);
                    }
                    break;
                case 11: {
                    const { width, height } = this, changed = frames.slice(1).filter((frame) => frame.copyOf < 0);
                    changed.forEach((frame) => frame.begin = Int32Array.from({ length: height }, () => numbers.readRaw(0, width)));
                    changed.forEach((frame) => frame.end = Int32Array.from({ length: height }, (_, r) => width - numbers.readRaw(0, width - frame.begin[r])));
                    break;
                }
                case 12:
                    this.ranges = new FlifLookbackRanges(source, Math.min(frames.length - 1, numbers.read(1, frames.length - 1)));
                    break;
                default:
                    throw new Error("The transform \"" + FLIF_TRANSFORMS[type] + "\" isn't supported.");
            }
            this.transforms.push(transform);
        }
    }

    // Colors are lists of values of each plane.
    readPalette(hasAlpha, numbers) {
        const source = this.ranges, input = this.input;
        if (source.count < (hasAlpha ? 4 : 3)) {
            throw new Error("The palette is invalid.");
        }
        const planes = Array.from({ length: 4 }, () => new FlifNumbers(input)), count = numbers.read(1, FLIF_MAX_PALETTE), isSorted = numbers.read(0, 1), colors = [];
        let minAlpha = source.min(3), minFirst = source.min(0), previous = [ -1, -1, -1, -1 ];
        for (let i = 0; i < count; i++) {
            const color = [ 0, 0, 0 ];
            if (hasAlpha) {
                color.push(planes[3].read(isSorted ? minAlpha : source.min(3), source.max(3)));
                if (this.hidesInvisible && color[3] === 0) {
                    colors.push([ 0, 0, 0, 0 ]);
                    continue;
                }
                if (isSorted) {
                    minAlpha = color[3];
                    minFirst = previous[3] === color[3] ? previous[0] : source.min(0);
                }
            }
            for (let p = 0; p < 3; p++) {
                source.limit(p, color);
                let low = source.low;
                const high = source.high;
                if (isSorted && p === 0) {
                    low = minFirst;
                } else if (isSorted && p === 1 && !hasAlpha && previous[0] === color[0]) {
                    low = previous[1];
                }
                color[p] = planes[p].read(low, high);
            }
            if (!hasAlpha) {
                minFirst = color[0];
            }
            colors.push(color);
            previous = color;
        }
        return colors;
    }

    decode() {
        const { ranges, frames, width, height, input } = this, size = width * height;
        this.planeCount = ranges.count;
        // Without alpha, or if it's always the same, there's nothing to hide.
        this.skipsInvisible = this.hidesInvisible && ranges.count > 3 && ranges.min(3) <= 0 && ranges.max(3) > 0 && !this.transforms.some((transform) => transform.type === 5);
        this.hiddenPredictor = 0;
        if (this.hidesInvisible && ranges.count > 3 && ranges.min(3) <= 0 && this.isInterlaced) {
            this.hiddenPredictor = input.readUniform(0, 2);
        }
        const PlaneType = this.maxValue > 255 ? Int32Array : Int16Array;
        for (const frame of frames) {
            for (let p = 0; p < ranges.count; p++) {
                // Planes with only one value are given by a single number.
                frame.planes.push(p > 0 && ranges.isConstant(p) ? null : new PlaneType(size).fill(ranges.isConstant(p) ? ranges.min(p) : 0));
            }
        }
        this.constants = Array.from({ length: 5 }, (_, p) => ranges.min(p));
        this.table = flifChanceTable(this.cutoff, Math.floor(0xFFFFFFFF / this.divisor));
        this.properties = new Int32Array(12);
        try {
            if (this.isInterlaced) {
                this.decodeInterlaced();
            } else {
                const pixels = this.startPlanes(this.readTrees());
                for (const p of [ 4, 3, 0, 1, 2 ]) {
                    if (p < ranges.count && !ranges.isConstant(p)) {
                        for (let r = 0; r < height; r++) {
                            frames.forEach((_, i) => this.decodeLine(pixels[p], p, i, r));
                        }
                    }
                }
            }
            this.isComplete = true;
        } catch (e) {
            if (!(e instanceof FlifEndError)) {
                throw e;
            }
        }
        const hasChecksum = this.isComplete && input.readUniform(0, 1);
        for (const transform of this.transforms.reverse()) {
            this.undo(transform);
        }
        if (hasChecksum) {
            this.checksum = (input.readUniform(0, 65535) * 65536 + input.readUniform(0, 65535)) === this.getChecksum();
        }
    }

    // The lowest and highest value of each property of the pixels
    getPropertyRanges(p) {
        const { ranges } = this, min = ranges.min(p), max = ranges.max(p), difference = [ min - max, max - min ], list = [];
        if (p < 3) {
            for (let i = 0; i < p; i++) {
                list.push([ ranges.min(i), ranges.max(i) ]);
            }
            if (ranges.count > 3) {
                list.push([ ranges.min(3), ranges.max(3) ]);
            }
        }
        if (!this.isInterlaced) {
            return list.concat([ [ min, max ], [ 0, 2 ], difference, difference, difference, difference, difference ]);
        }
        list.push([ 0, 2 ]);
        if (p === 1 || p === 2) {
            list.push([ ranges.min(0) - ranges.max(0), ranges.max(0) - ranges.min(0) ]);
        }
        list.push(difference, difference, difference, difference, [ min, max ]);
        return p === 2 ? list : list.concat([ difference, difference ]);
    }

    readTrees() {
        const trees = [];
        for (let p = 0; p < this.planeCount; p++) {
            trees.push(this.ranges.isConstant(p) ? null : flifReadTree(this.input, this.getPropertyRanges(p)));
        }
        return trees;
    }

    startPlanes(trees) {
        return Array.from({ length: this.planeCount }, (_, p) => new FlifPixels(this.input, this.table, trees[p]));
    }

    // Fills the first properties, which are the values of the other planes at the same place.
    addOtherPlanes(frame, p, position) {
        const { properties, constants } = this, { planes } = frame;
        let count = 0;
        if (p < 3) {
            for (let i = 0; i < p; i++) {
                properties[count++] = planes[i] ? planes[i][position] : constants[i];
            }
            if (this.planeCount > 3) {
                properties[count++] = planes[3] ? planes[3][position] : constants[3];
            }
        }
        return count;
    }

    // Reads a line of an image that isn't interlaced.
    decodeLine(pixels, p, frameIndex, r) {
        const { frames, ranges, width, properties, planeCount } = this, frame = frames[frameIndex], plane = frame.planes[p], start = r * width;
        if (frame.copyOf >= 0) {
            plane.set(frames[frame.copyOf].planes[p].subarray(start, start + width), start);
            return;
        }
        const minValue = ranges.min(p), gray = Math.trunc((minValue + ranges.max(p)) / 2), alpha = p < 3 && this.skipsInvisible ? frame.planes[3] : null;
        const previous = frameIndex > 0 ? frames[frameIndex - 1].planes[p] : null, lookback = p < 4 && planeCount > 4 ? frame.planes[4] : null;
        const begin = previous && frame.begin ? frame.begin[r] : 0, end = previous && frame.end ? frame.end[r] : width;
        for (let c = 0; c < width; c++) {
            const o = start + c, isOutside = c < begin || c >= end, isHidden = alpha && alpha[o] === 0;
            if (isOutside && !isHidden) {
                if (p !== 4) {
                    plane[o] = previous[o];
                }
                continue;
            }
            if (!isHidden && lookback && lookback[o] > 0) {
                plane[o] = frames[frameIndex - lookback[o]].planes[p][o];
                continue;
            }
            const left = c > 0 ? plane[o - 1] : r > 0 ? plane[o - width] : isHidden ? gray : minValue, top = r > 0 ? plane[o - width] : left;
            const topLeft = r > 0 && c > 0 ? plane[o - width - 1] : r > 0 ? top : left, gradient = left + top - topLeft;
            let guess = flifMedian(gradient, left, top);
            if (isHidden) {
                plane[o] = guess;
                continue;
            }
            let i = this.addOtherPlanes(frame, p, o);
            guess = ranges.snap(p, properties, guess);
            const min = ranges.low, max = p === 4 ? Math.min(ranges.high, frameIndex) : ranges.high;
            properties[i++] = guess;
            properties[i++] = guess === gradient ? 0 : guess === left ? 1 : guess === top ? 2 : 0;
            properties[i++] = c > 0 && r > 0 ? left - topLeft : 0;
            properties[i++] = c > 0 && r > 0 ? topLeft - top : 0;
            properties[i++] = c + 1 < width && r > 0 ? top - plane[o - width + 1] : 0;
            properties[i++] = r > 1 ? plane[o - 2 * width] - top : 0;
            properties[i++] = c > 1 ? plane[o - 2] - left : 0;
            plane[o] = pixels.read(properties, min - guess, max - guess) + guess;
        }
    }

    // Interlaced images are read in steps that each double either the width or the height.
    decodeInterlaced() {
        const { ranges, input, width, height, frames, planeCount } = this;
        let levels = 0;
        while (1 << (levels + 1 >> 1) < height || 1 << (levels >> 1) < width) {
            levels++;
        }
        const used = Array.from({ length: planeCount }, (_, p) => p).filter((p) => !ranges.isConstant(p)), pixelCount = width * height * used.length;
        this.nextLevels = new Array(planeCount).fill(levels);
        this.donePixels = 0;
        // The first levels don't use decision trees.
        const roughLevel = input.readUniform(0, levels);
        try {
            for (const p of used) {
                for (const frame of frames) {
                    frame.planes[p][0] = input.readUniform(ranges.min(p), ranges.max(p));
                }
                this.donePixels++;
            }
            this.decodeLevels(this.startPlanes([]), levels, roughLevel + 1);
            if (this.donePixels < pixelCount || pixelCount <= 1) {
                this.decodeLevels(this.startPlanes(this.readTrees()), roughLevel, 0);
            } else {
                this.nextLevels.fill(roughLevel);
                used.forEach((p) => this.interpolate(p));
            }
        } catch (e) {
            if (e instanceof FlifEndError) {
                used.forEach((p) => this.interpolate(p));
            }
            throw e;
        }
    }

    decodeLevels(pixels, firstLevel, lastLevel) {
        const { ranges, input, planeCount } = this, isDefaultOrder = input.readUniform(0, 1), predictors = [], next = new Array(planeCount).fill(firstLevel);
        for (let p = 0; p < planeCount; p++) {
            predictors.push(input.readUniform(0, 3) - 1);
        }
        const main = planeCount > 4 ? 4 : planeCount > 3 ? 3 : 0, isFirstConstant = ranges.isConstant(0), maxBehind = [ 0, isFirstConstant ? 0 : 2, isFirstConstant ? 1 : 4, 0, 0 ];
        for (let i = 0; i < planeCount * (firstLevel - lastLevel + 1); i++) {
            let p = main;
            if (!isDefaultOrder) {
                p = input.readUniform(0, planeCount - 1);
                if (next[p] < lastLevel || (this.skipsInvisible && p < 3 && next[p] <= next[3]) || (planeCount > 4 && p < 4 && next[p] <= next[4])) {
                    throw new Error("The planes are in an invalid order.");
                }
            } else if (i > 0) {
                for (let j = 0; j < planeCount; j++) {
                    if (next[j] > next[main] + maxBehind[j]) {
                        p = j;
                    }
                }
                while (next[p] < lastLevel) {
                    p = (p + 1) % planeCount;
                }
            }
            const level = next[p]--;
            if (!ranges.isConstant(p)) {
                this.nextLevels[p] = level;
                this.decodeLevel(pixels[p], p, level, predictors[p] < 0 ? input.readUniform(0, 2) : predictors[p]);
                this.nextLevels[p] = level - 1;
            }
        }
    }

    decodeLevel(pixels, p, level, predictor) {
        const { width, height, frames } = this, isHorizontal = level % 2 === 0, rowStep = 1 << (level + 1 >> 1), columnStep = 1 << (level >> 1);
        const rows = (height - 1 >> (level + 1 >> 1)) + 1, columns = (width - 1 >> (level >> 1)) + 1;
        for (let r = isHorizontal ? 1 : 0; r < rows; r += isHorizontal ? 2 : 1) {
            this.donePixels += isHorizontal ? columns : columns >> 1;
            for (let i = 0; i < frames.length; i++) {
                this.decodeLevelRow(pixels, p, i, r, { rows, columns, rowStep, columnStep, isHorizontal, predictor });
            }
        }
    }

    // The prediction from both sides, for pixels that aren't stored
    predict(plane, position, along, across, hasBefore, hasFar, predictor) {
        const near = plane[position - across], far = hasFar ? plane[position + across] : near, average = near + far >> 1;
        if (predictor === 0) {
            return average;
        }
        const before = hasBefore ? plane[position - along] : near;
        if (predictor === 2) {
            return flifMedian(near, far, before);
        }
        const corner = hasBefore ? plane[position - along - across] : near, farCorner = hasBefore && hasFar ? plane[position - along + across] : before;
        return flifMedian(average, before + near - corner, before + far - farCorner);
    }

    /*
     Reads one row of a level. "Near" and "far" are the pixels on both sides, which are known already: the ones above and below in
     horizontal levels, and the ones to the left and right in vertical levels.
     */
    decodeLevelRow(pixels, p, frameIndex, r, { rows, columns, rowStep, columnStep, isHorizontal, predictor }) {
        const { frames, ranges, width, properties, planeCount } = this, frame = frames[frameIndex], plane = frame.planes[p], start = r * rowStep * width;
        const step = isHorizontal ? 1 : 2, rowSize = rowStep * width;
        if (frame.copyOf >= 0) {
            const source = frames[frame.copyOf].planes[p];
            for (let c = step - 1; c < columns; c += step) {
                plane[start + c * columnStep] = source[start + c * columnStep];
            }
            return;
        }
        const alpha = p < 3 && this.skipsInvisible ? frame.planes[3] : null, first = frame.planes[0], lookback = p < 4 && planeCount > 4 ? frame.planes[4] : null;
        const previous = frameIndex > 0 ? frames[frameIndex - 1].planes[p] : null;
        let begin = 0, end = columns;
        if (previous && frame.begin) {
            begin = Math.floor(frame.begin[r * rowStep] / columnStep);
            end = 1 + Math.trunc((frame.end[r * rowStep] - 1) / columnStep);
            if (!isHorizontal) {
                end |= 1;
                begin = begin > 1 && begin % 2 === 0 ? begin - 1 : begin;
            }
        }
        const along = isHorizontal ? columnStep : rowSize, across = isHorizontal ? rowSize : columnStep;
        for (let c = step - 1; c < columns; c += step) {
            const o = start + c * columnStep, isOutside = c < begin || c >= end, hasFar = isHorizontal ? r + 1 < rows : c + 1 < columns, hasBefore = isHorizontal ? c > 0 : r > 0;
            if (alpha && alpha[o] === 0) {
                plane[o] = this.predict(plane, o, along, across, hasBefore, hasFar, this.hiddenPredictor);
                continue;
            }
            if (isOutside) {
                if (p !== 4) {
                    plane[o] = previous[o];
                }
                continue;
            }
            if (lookback && lookback[o] > 0) {
                plane[o] = frames[frameIndex - lookback[o]].planes[p][o];
                continue;
            }
            let i = this.addOtherPlanes(frame, p, o);
            const hasAfter = isHorizontal ? c + 1 < columns : r + 1 < rows, near = plane[o - across], before = hasBefore ? plane[o - along] : near;
            const nearBefore = hasBefore ? plane[o - along - across] : near;
            // The corner after the near pixel, and the one before the far pixel
            const nearAfter = hasAfter ? plane[o + along - across] : near;
            const farBefore = hasBefore && hasFar ? plane[o - along + across] : before;
            const far = hasFar ? plane[o + across] : before, average = near + far >> 1, gradient = before + near - nearBefore;
            const median = flifMedian(average, gradient, before + far - farBefore);
            properties[i++] = median === average ? 0 : median === gradient ? 1 : 2;
            if (p === 1 || p === 2) {
                properties[i++] = first ? first[o] - (first[o - across] + first[hasFar ? o + across : o - across] >> 1) : 0;
            }
            let guess = ranges.snap(p, properties, predictor === 0 ? average : predictor === 1 ? median : flifMedian(near, far, before));
            const min = ranges.low, max = p === 4 ? Math.min(ranges.high, frameIndex) : ranges.high;
            if (planeCount > 4 && (guess > max || guess < min)) {
                guess = min;
            }
            const farAfter = hasAfter && hasFar ? plane[o + along + across] : far;
            properties[i++] = near - far;
            properties[i++] = near - (nearBefore + nearAfter >> 1);
            properties[i++] = before - (farBefore + nearBefore >> 1);
            properties[i++] = far - (farBefore + farAfter >> 1);
            properties[i++] = guess;
            if (p !== 2) {
                const top = isHorizontal ? near : before, left = isHorizontal ? before : near;
                properties[i++] = r > 1 ? plane[o - 2 * rowSize] - top : 0;
                properties[i++] = c > 1 ? plane[o - 2 * columnStep] - left : 0;
            }
            plane[o] = pixels.read(properties, min - guess, max - guess) + guess;
        }
    }

    // Fills the levels that are missing.
    interpolate(p) {
        const { width, height, frames } = this;
        if (p === 4) {
            return;
        }
        for (let level = this.nextLevels[p]; level >= 0; level--) {
            const rowStep = 1 << (level + 1 >> 1), columnStep = 1 << (level >> 1), isHorizontal = level % 2 === 0, across = isHorizontal ? rowStep * width : columnStep;
            for (const { planes } of frames) {
                const plane = planes[p];
                for (let r = isHorizontal ? rowStep : 0; r < height; r += isHorizontal ? rowStep * 2 : rowStep) {
                    for (let c = isHorizontal ? 0 : columnStep; c < width; c += isHorizontal ? columnStep : columnStep * 2) {
                        const o = r * width + c, hasFar = isHorizontal ? r + rowStep < height : c + columnStep < width;
                        plane[o] = hasFar && !this.isPalette ? plane[o - across] + plane[o + across] >> 1 : plane[o - across];
                    }
                }
            }
        }
    }

    undo({ type, source, lists, isDifference, order, colors }) {
        const { constants, frames, width, height } = this, size = width * height;
        if ([ 4, 7, 10, 11 ].includes(type)) {
            return;
        }
        for (const frame of frames) {
            const { planes } = frame;
            if (type === 12) {
                planes.length = source.count;
                continue;
            }
            const count = type === 1 || type === 6 ? 3 : source.count;
            for (let p = 0; p < count; p++) {
                planes[p] = planes[p] || new (planes[0].constructor)(size).fill(constants[p]);
            }
            const [ a, b, c, alpha ] = planes;
            if (type === 0) {
                planes.forEach((plane, p) => {
                    const list = lists[p];
                    for (let i = 0; i < size; i++) {
                        plane[i] = plane[i] >= 0 && plane[i] < list.length ? list[plane[i]] : list[0];
                    }
                });
            } else if (type === 1) {
                const maxRed = source.max(0), maxGreen = source.max(1), maxBlue = source.max(2);
                for (let i = 0; i < size; i++) {
                    const y = a[i], co = b[i], cg = c[i], blue = y + (1 - cg >> 1) - (co >> 1);
                    a[i] = Math.min(maxRed, Math.max(0, co + blue));
                    b[i] = Math.min(maxGreen, Math.max(0, y - (-cg >> 1)));
                    c[i] = Math.min(maxBlue, Math.max(0, blue));
                }
            } else if (type === 3) {
                if (isDifference) {
                    [ b, c ].forEach((plane, j) => {
                        const min = source.min(order[j + 1]), max = source.max(order[j + 1]);
                        for (let i = 0; i < size; i++) {
                            plane[i] = Math.min(max, Math.max(min, plane[i] + a[i]));
                        }
                    });
                }
                const list = planes.slice();
                order.forEach((p, i) => planes[p] = list[i]);
            } else {
                for (let i = 0; i < size; i++) {
                    const color = colors[b[i]] || colors[0];
                    a[i] = color[0];
                    b[i] = color[1];
                    c[i] = color[2];
                    if (type === 5) {
                        alpha[i] = color[3];
                    }
                }
            }
        }
    }

    // A CRC-32 of the first frame
    getChecksum() {
        const { width, height, hidesInvisible, constants } = this, { planes } = this.frames[0], isDeep = this.maxValue > 255;
        const table = Uint32Array.from({ length: 256 }, (_, i) => {
            for (let j = 0; j < 8; j++) {
                i = i & 1 ? i >>> 1 ^ 0xEDB88320 : i >>> 1;
            }
            return i;
        });
        let crc = ~((width << 16) + height);
        planes.forEach((plane, p) => {
            // The second and third plane have more bits, because they may have been differences.
            const bytes = plane ? (p === 1 || p === 2 ? 2 : 1) * (isDeep ? 2 : 1) : 2;
            for (let i = 0; i < (plane ? plane.length : 1); i++) {
                const value = !plane ? constants[p] : hidesInvisible && p < 3 && planes[3] && planes[3][i] === 0 ? 0 : plane[i];
                for (let shift = 0; shift < bytes * 8; shift += 8) {
                    crc = crc >>> 8 ^ table[(crc ^ value >> shift) & 0xFF];
                }
            }
        });
        return ~crc >>> 0;
    }

    toImageData(index) {
        const { width, height, maxValue, channels, constants } = this, { planes } = this.frames[index], image = new ImageData(width, height), pixels = image.data, scale = 255 / maxValue;
        const [ red, green, blue, alpha ] = planes;
        for (let i = 0, o = 0; o < pixels.length; i++) {
            pixels[o++] = red[i] * scale + 0.5;
            pixels[o++] = (channels > 2 ? green : red)[i] * scale + 0.5;
            pixels[o++] = (channels > 2 ? blue : red)[i] * scale + 0.5;
            pixels[o++] = channels > 3 ? (alpha ? alpha[i] : constants[3]) * scale + 0.5 : 255;
        }
        return image;
    }
}

function flifMedian(a, b, c) {
    return a < b ? (b < c ? b : a < c ? c : a) : (a < c ? a : b < c ? c : b);
}
