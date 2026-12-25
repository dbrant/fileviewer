/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Reading the shapes, glyphs and images of Flash movies, and their conversion to SVG. The unit of all coordinates is 1/20 pixel.

const SWF_MAX_EDGES = 2000000;

// Reads values that aren't aligned to bytes.
class SwfBits {
    constructor(bytes, position = 0) {
        this.bytes = bytes;
        this.position = position;
        this.bit = 0;
    }

    unsigned(count) {
        let value = 0;
        while (count > 0) {
            const available = 8 - this.bit, used = Math.min(available, count), byte = this.position < this.bytes.length ? this.bytes[this.position] : 0;
            value = value * (1 << used) + (byte >> available - used & (1 << used) - 1);
            this.bit += used;
            count -= used;
            if (this.bit === 8) {
                this.bit = 0;
                this.position++;
            }
        }
        return value;
    }

    signed(count) {
        const value = this.unsigned(count);
        return count > 0 && value >= 2 ** (count - 1) ? value - 2 ** count : value;
    }

    align() {
        if (this.bit > 0) {
            this.bit = 0;
            this.position++;
        }
    }

    isAtEnd() {
        return this.position >= this.bytes.length;
    }

    byte() {
        this.align();
        return this.position < this.bytes.length ? this.bytes[this.position++] : 0;
    }

    ushort() {
        return this.byte() | this.byte() << 8;
    }

    short() {
        return this.ushort() << 16 >> 16;
    }

    uint() {
        return this.ushort() + this.ushort() * 65536;
    }

    string() {
        this.align();
        let end = this.position;
        while (end < this.bytes.length && this.bytes[end] !== 0) {
            end++;
        }
        const text = decodeText(this.bytes.slice(this.position, end));
        this.position = end + 1;
        return text;
    }

    rest() {
        this.align();
        return this.bytes.subarray(this.position);
    }

    // Returns [ left, right, top, bottom ].
    box() {
        this.align();
        const count = this.unsigned(5), result = [ this.signed(count), this.signed(count), this.signed(count), this.signed(count) ];
        this.align();
        return result;
    }

    // Returns the six numbers of a matrix in the order of SVG.
    matrix() {
        this.align();
        const result = [ 1, 0, 0, 1, 0, 0 ];
        if (this.unsigned(1)) {
            const count = this.unsigned(5);
            result[0] = this.signed(count) / 65536;
            result[3] = this.signed(count) / 65536;
        }
        if (this.unsigned(1)) {
            const count = this.unsigned(5);
            result[1] = this.signed(count) / 65536;
            result[2] = this.signed(count) / 65536;
        }
        const count = this.unsigned(5);
        result[4] = this.signed(count);
        result[5] = this.signed(count);
        this.align();
        return result;
    }

    // Returns factors and what's added to them, for red, green, blue and alpha.
    colorTransform(hasAlpha) {
        this.align();
        const hasAdd = this.unsigned(1), hasMultiply = this.unsigned(1), count = this.unsigned(4), result = { multiply: [ 1, 1, 1, 1 ], add: [ 0, 0, 0, 0 ] }, channels = hasAlpha ? 4 : 3;
        for (let i = 0; hasMultiply && i < channels; i++) {
            result.multiply[i] = this.signed(count) / 256;
        }
        for (let i = 0; hasAdd && i < channels; i++) {
            result.add[i] = this.signed(count) / 255;
        }
        this.align();
        return result;
    }

    // Returns [ red, green, blue, alpha ].
    color(hasAlpha) {
        return [ this.byte(), this.byte(), this.byte(), hasAlpha ? this.byte() : 255 ];
    }
}

function swfFormatColor([ r, g, b ]) {
    return "#" + ((r << 16 | g << 8 | b) + 0x1000000).toString(16).substring(1);
}

function swfFormatMatrix(matrix) {
    return "matrix(" + matrix.map((value) => Number(value.toPrecision(6))).join(" ") + ")";
}

function swfIsIdentity(matrix) {
    return matrix.every((value, i) => value === (i === 0 || i === 3 ? 1 : 0));
}

// Reads the colors or images that fill areas. For shapes that change, there are two values of everything.
function swfReadFill(bits, version, isMorph) {
    const type = bits.byte(), hasAlpha = version >= 3 || isMorph, repeat = (read) => isMorph ? [ read(), read() ] : [ read() ];
    if (type === 0) {
        return { type, colors: repeat(() => bits.color(hasAlpha)) };
    }
    if (type === 0x10 || type === 0x12 || type === 0x13) {
        const matrices = repeat(() => bits.matrix()), flags = bits.byte(), stops = [];
        for (let i = flags & 15; i > 0; i--) {
            const stop = repeat(() => ({ ratio: bits.byte(), color: bits.color(hasAlpha) }));
            stops.push(stop);
        }
        return { type, matrices, stops, spread: flags >> 6, focus: type === 0x13 ? repeat(() => bits.short() / 256) : [ 0, 0 ] };
    }
    if (type >= 0x40 && type <= 0x43) {
        return { type, bitmap: bits.ushort(), matrices: repeat(() => bits.matrix()) };
    }
    throw new Error("Unknown type of fill: " + type);
}

function swfReadLine(bits, version, isMorph) {
    const repeat = (read) => isMorph ? [ read(), read() ] : [ read() ], widths = repeat(() => bits.ushort()), line = { widths, cap: 0, join: 0, miter: 3, fill: null, colors: null };
    if (version >= 4) {
        const flags = bits.ushort();
        line.cap = flags >> 6 & 3;
        line.join = flags >> 4 & 3;
        if (line.join === 2) {
            line.miter = bits.ushort() / 256;
        }
        if (flags & 8) {
            line.fill = swfReadFill(bits, version, isMorph);
            return line;
        }
    }
    line.colors = repeat(() => bits.color(version >= 3 || isMorph));
    return line;
}

function swfReadStyles(bits, version, isMorph) {
    const readList = (read) => {
        let count = bits.byte();
        if (count === 255 && (version >= 2 || isMorph)) {
            count = bits.ushort();
        }
        return Array.from({ length: bits.isAtEnd() ? 0 : count }, () => bits.isAtEnd() ? null : read(bits, version, isMorph)).filter(Boolean);
    };
    return { fills: readList(swfReadFill), lines: readList(swfReadLine) };
}

/*
 Reads the edges of a shape. Returns a list of records:
 { type: "style", x, y, fill0, fill1, line, styles }     Only the values that change are set.
 { type: "edge", x, y } or { type: "edge", cx, cy, x, y }
 */
function swfReadRecords(bits, version, hasStyles, isMorph) {
    const records = [];
    bits.align();
    let fillBits = bits.unsigned(4), lineBits = bits.unsigned(4), x = 0, y = 0;
    while (!bits.isAtEnd() && records.length < SWF_MAX_EDGES) {
        if (bits.unsigned(1)) {
            const isLine = bits.unsigned(1), count = bits.unsigned(4) + 2;
            if (!isLine) {
                const cx = x + bits.signed(count), cy = y + bits.signed(count);
                x = cx + bits.signed(count);
                y = cy + bits.signed(count);
                records.push({ type: "edge", cx, cy, x, y });
                continue;
            }
            if (bits.unsigned(1)) {
                x += bits.signed(count);
                y += bits.signed(count);
            } else if (bits.unsigned(1)) {
                y += bits.signed(count);
            } else {
                x += bits.signed(count);
            }
            records.push({ type: "edge", x, y });
            continue;
        }
        const flags = bits.unsigned(5), record = { type: "style" };
        if (flags === 0) {
            break;
        }
        if (flags & 1) {
            const count = bits.unsigned(5);
            record.x = x = bits.signed(count);
            record.y = y = bits.signed(count);
        }
        if (flags & 2) {
            record.fill0 = bits.unsigned(fillBits);
        }
        if (flags & 4) {
            record.fill1 = bits.unsigned(fillBits);
        }
        if (flags & 8) {
            record.line = bits.unsigned(lineBits);
        }
        if (flags & 16 && hasStyles) {
            record.styles = swfReadStyles(bits, version, isMorph);
            bits.align();
            fillBits = bits.unsigned(4);
            lineBits = bits.unsigned(4);
        }
        records.push(record);
    }
    bits.align();
    return records;
}

// Mixes the start and the end of a shape that changes. The edges of both belong to each other, but only the first ones have styles.
function swfMixRecords(first, second, ratio) {
    const mix = (a, b) => a + (b - a) * ratio, result = [];
    let x1 = 0, y1 = 0, x2 = 0, y2 = 0, j = 0;
    for (const record of first) {
        if (record.type === "style") {
            const mixed = Object.assign({}, record);
            if (record.x !== undefined) {
                x1 = record.x;
                y1 = record.y;
                if (second[j] && second[j].type === "style") {
                    if (second[j].x !== undefined) {
                        x2 = second[j].x;
                        y2 = second[j].y;
                    }
                    j++;
                }
                mixed.x = mix(x1, x2);
                mixed.y = mix(y1, y2);
            }
            result.push(mixed);
            continue;
        }
        while (second[j] && second[j].type === "style") {
            if (second[j].x !== undefined) {
                x2 = second[j].x;
                y2 = second[j].y;
            }
            j++;
        }
        const other = second[j++] || record, mixed = { type: "edge", x: mix(record.x, other.x), y: mix(record.y, other.y) };
        if (record.cx !== undefined || other.cx !== undefined) {
            // Straight edges have their control point in the middle.
            mixed.cx = mix(record.cx === undefined ? (x1 + record.x) / 2 : record.cx, other.cx === undefined ? (x2 + other.x) / 2 : other.cx);
            mixed.cy = mix(record.cy === undefined ? (y1 + record.y) / 2 : record.cy, other.cy === undefined ? (y2 + other.y) / 2 : other.cy);
        }
        result.push(mixed);
        x1 = record.x;
        y1 = record.y;
        x2 = other.x;
        y2 = other.y;
    }
    return result;
}

// Joins edges to closed outlines. Each edge is [ x1, y1, cx, cy, x2, y2 ], where the control point can be undefined.
function swfJoinEdges(edges) {
    const starts = new Map(), used = new Uint8Array(edges.length), round = (value) => Math.round(value * 100) / 100, parts = [];
    edges.forEach(([ x, y ], i) => {
        const key = x + "," + y, list = starts.get(key);
        if (list) {
            list.push(i);
        } else {
            starts.set(key, [ i ]);
        }
    });
    for (let i = 0; i < edges.length; i++) {
        if (used[i]) {
            continue;
        }
        const [ startX, startY ] = edges[i];
        parts.push("M" + round(startX) + " " + round(startY));
        for (let next = i; next !== undefined;) {
            used[next] = 1;
            const [ , , cx, cy, x, y ] = edges[next];
            parts.push(cx === undefined ? "L" + round(x) + " " + round(y) : "Q" + round(cx) + " " + round(cy) + " " + round(x) + " " + round(y));
            if (x === startX && y === startY) {
                break;
            }
            const list = starts.get(x + "," + y);
            next = undefined;
            while (list && list.length > 0 && next === undefined) {
                const candidate = list.pop();
                next = used[candidate] ? undefined : candidate;
            }
        }
    }
    return parts.join("");
}

/*
 Converts records to outlines. Returns a list of { path, fill } and { path, line } in the order in which they are drawn. Fills and lines are
 objects of the styles, or undefined for glyphs, which have none.
 */
function swfMakePaths(records, styles) {
    const result = [];
    let fills = new Map(), lines = new Map(), fill0 = 0, fill1 = 0, line = 0, x = 0, y = 0, lineEnd = null;
    const flush = () => {
        Array.from(fills.keys()).sort((a, b) => a - b).forEach((index) => {
            if (!styles || styles.fills[index - 1]) {
                result.push({ path: swfJoinEdges(fills.get(index)), fill: styles && styles.fills[index - 1] });
            }
        });
        Array.from(lines.keys()).sort((a, b) => a - b).forEach((index) => {
            if (styles && styles.lines[index - 1]) {
                result.push({ path: lines.get(index).join(""), line: styles.lines[index - 1] });
            }
        });
        fills = new Map();
        lines = new Map();
        lineEnd = null;
    };
    const add = (index, edge) => {
        if (!fills.has(index)) {
            fills.set(index, []);
        }
        fills.get(index).push(edge);
    };
    const round = (value) => Math.round(value * 100) / 100;
    for (const record of records) {
        if (record.type === "style") {
            if (record.styles) {
                flush();
                styles = record.styles;
                fill0 = fill1 = line = 0;
            }
            x = record.x === undefined ? x : record.x;
            y = record.y === undefined ? y : record.y;
            fill0 = record.fill0 === undefined ? fill0 : record.fill0;
            fill1 = record.fill1 === undefined ? fill1 : record.fill1;
            if (record.line !== undefined) {
                line = record.line;
                lineEnd = null;
            }
            continue;
        }
        const { cx, cy } = record;
        // An edge has a fill on each side. Edges between areas with the same one aren't visible.
        if (fill0 !== fill1) {
            if (fill1) {
                add(fill1, [ x, y, cx, cy, record.x, record.y ]);
            }
            if (fill0) {
                add(fill0, [ record.x, record.y, cx, cy, x, y ]);
            }
        }
        if (line) {
            if (!lines.has(line)) {
                lines.set(line, []);
            }
            const list = lines.get(line);
            if (!lineEnd || lineEnd[0] !== x || lineEnd[1] !== y) {
                list.push("M" + round(x) + " " + round(y));
            }
            list.push(cx === undefined ? "L" + round(record.x) + " " + round(record.y) : "Q" + round(cx) + " " + round(cy) + " " + round(record.x) + " " + round(record.y));
            lineEnd = [ record.x, record.y ];
        }
        x = record.x;
        y = record.y;
    }
    flush();
    return result;
}

// Old files can have an invalid end and start marker in front of the image, or between the tables and the image.
function swfCleanJpeg(bytes) {
    const parts = [];
    let start = 0;
    for (let i = 0; i + 3 < bytes.length; i++) {
        if (bytes[i] === 0xFF && bytes[i + 1] === 0xD9 && bytes[i + 2] === 0xFF && bytes[i + 3] === 0xD8) {
            parts.push(bytes.subarray(start, i));
            start = i + 4;
            i += 3;
        }
    }
    if (parts.length === 0) {
        return bytes;
    }
    parts.push(bytes.subarray(start));
    const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    parts.reduce((position, part) => {
        result.set(part, position);
        return position + part.length;
    }, 0);
    return result[0] === 0xFF && result[1] === 0xD8 ? result : swfJoinBytes(Uint8Array.of(0xFF, 0xD8), result);
}

function swfJoinBytes(first, second) {
    const result = new Uint8Array(first.length + second.length);
    result.set(first);
    result.set(second, first.length);
    return result;
}

// Decodes an image without loss. The colors are multiplied by the alpha channel in version 2.
function swfReadLosslessImage(bits, version) {
    const format = bits.byte(), width = bits.ushort(), height = bits.ushort(), colorCount = format === 3 ? bits.byte() + 1 : 0;
    if (width === 0 || height === 0 || width * height > 1 << 26) {
        throw new Error("Invalid size of an image");
    }
    const colorSize = version === 2 ? 4 : 3, rowSize = format === 3 ? width + 3 & ~3 : format === 4 ? width * 2 + 3 & ~3 : width * 4, image = new ImageData(width, height), pixels = image.data;
    const { data } = inflate(bits.rest(), { size: colorCount * colorSize + rowSize * height });
    const put = (o, r, g, b, a) => {
        const factor = a > 0 && a < 255 ? 255 / a : 1;
        pixels[o] = r * factor;
        pixels[o + 1] = g * factor;
        pixels[o + 2] = b * factor;
        pixels[o + 3] = a;
    };
    for (let y = 0, o = 0; y < height; y++) {
        for (let x = 0; x < width; x++, o += 4) {
            const p = colorCount * colorSize + y * rowSize;
            if (format === 3) {
                const c = data[p + x] * colorSize;
                put(o, data[c], data[c + 1], data[c + 2], version === 2 ? data[c + 3] : 255);
            } else if (format === 4) {
                const value = data[p + x * 2] << 8 | data[p + x * 2 + 1];
                put(o, (value >> 10 & 31) * 255 / 31, (value >> 5 & 31) * 255 / 31, (value & 31) * 255 / 31, 255);
            } else {
                put(o, data[p + x * 4 + 1], data[p + x * 4 + 2], data[p + x * 4 + 3], version === 2 ? data[p + x * 4] : 255);
            }
        }
    }
    return image;
}
