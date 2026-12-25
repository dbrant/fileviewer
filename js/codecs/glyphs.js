/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Outlines of the glyphs of TrueType, CFF (OpenType) and Type 1 fonts:
 https://learn.microsoft.com/en-us/typography/opentype/spec/
 https://adobe-type-tools.github.io/font-tech-notes/pdfs/5176.CFF.pdf
 https://adobe-type-tools.github.io/font-tech-notes/pdfs/5177.Type2.pdf
 https://adobe-type-tools.github.io/font-tech-notes/pdfs/T1_SPEC.pdf
 Hints are ignored.
 */

const GLYPH_MAX_DEPTH = 10, GLYPH_MAX_COMMANDS = 100000;

// An outline as a list of commands, each a letter with the coordinates after it, like in SVG
class GlyphPath {
    constructor() {
        this.commands = [];
        this.isOpen = false;
        this.x = 0;
        this.y = 0;
    }

    moveTo(x, y) {
        this.close();
        this.commands.push("M", x, y);
        this.isOpen = true;
        this.x = x;
        this.y = y;
        if (this.commands.length > GLYPH_MAX_COMMANDS) {
            throw new Error("A glyph is too complex.");
        }
    }

    lineTo(x, y) {
        this.start();
        this.commands.push("L", x, y);
        this.x = x;
        this.y = y;
    }

    curveTo(x1, y1, x2, y2, x, y) {
        this.start();
        this.commands.push("C", x1, y1, x2, y2, x, y);
        this.x = x;
        this.y = y;
    }

    quadraticTo(x1, y1, x, y) {
        this.curveTo((this.x + 2 * x1) / 3, (this.y + 2 * y1) / 3, (x + 2 * x1) / 3, (y + 2 * y1) / 3, x, y);
    }

    start() {
        if (!this.isOpen) {
            this.moveTo(this.x, this.y);
        }
    }

    close() {
        if (this.isOpen) {
            this.commands.push("Z");
            this.isOpen = false;
        }
    }
}

// Applies a matrix [ a, b, c, d, e, f ] to a list of commands.
function transformGlyph(commands, [ a, b, c, d, e, f ]) {
    const result = new Array(commands.length);
    for (let i = 0; i < commands.length;) {
        if (typeof commands[i] === "string") {
            result[i] = commands[i++];
        } else {
            const x = commands[i], y = commands[i + 1];
            result[i++] = a * x + c * y + e;
            result[i++] = b * x + d * y + f;
        }
    }
    return result;
}

function glyphToSvg(commands, digits = 2) {
    const scale = 10 ** digits;
    let text = "", needsSpace = false;
    for (const value of commands) {
        if (typeof value === "string") {
            text += value;
            needsSpace = false;
        } else {
            text += (needsSpace ? " " : "") + Math.round(value * scale) / scale;
            needsSpace = true;
        }
    }
    return text;
}

// The "glyf" table
class TrueTypeGlyphs {
    // The offsets have one more entry than there are glyphs.
    constructor(reader, offsets) {
        this.reader = reader;
        this.offsets = offsets;
        this.count = offsets.length - 1;
    }

    getPath(index) {
        const path = new GlyphPath();
        this.addContours(this.getPoints(index, 0), path);
        path.close();
        return path.commands;
    }

    // Returns contours, which are lists of points { x, y, isOn }.
    getPoints(index, depth) {
        const { reader, offsets } = this, start = offsets[index], end = offsets[index + 1];
        if (!(index >= 0 && index < this.count) || end - start < 10 || depth > GLYPH_MAX_DEPTH) {
            return [];
        }
        const contourCount = reader.shortBeAt(start);
        return contourCount >= 0 ? this.getSimplePoints(start + 10, end, contourCount) : this.getCompositePoints(start + 10, end, depth);
    }

    getSimplePoints(position, end, contourCount) {
        const { reader } = this, ends = [];
        for (let i = 0; i < contourCount; i++, position += 2) {
            ends.push(reader.ushortBeAt(position));
        }
        const count = contourCount > 0 ? ends[contourCount - 1] + 1 : 0, flags = [];
        position += 2 + reader.ushortBeAt(position);
        while (flags.length < count) {
            if (position >= end) {
                return [];
            }
            const flag = reader.byteAt(position++);
            flags.push(flag);
            for (let repeat = flag & 8 ? reader.byteAt(position++) : 0; repeat > 0 && flags.length < count; repeat--) {
                flags.push(flag);
            }
        }
        const readCoordinates = (short, same) => {
            let value = 0;
            return flags.map((flag) => {
                if (flag & short) {
                    value += reader.byteAt(position++) * (flag & same ? 1 : -1);
                } else if (!(flag & same)) {
                    value += reader.shortBeAt(position);
                    position += 2;
                }
                return value;
            });
        };
        const xs = readCoordinates(2, 16), ys = readCoordinates(4, 32), points = flags.map((flag, i) => ({ x: xs[i], y: ys[i], isOn: (flag & 1) === 1 }));
        return ends.map((last, i) => points.slice(i > 0 ? ends[i - 1] + 1 : 0, last + 1));
    }

    getCompositePoints(position, end, depth) {
        const { reader } = this, contours = [];
        for (let flags = 0x20; flags & 0x20 && position < end && contours.length < 1000;) {
            flags = reader.ushortBeAt(position);
            const index = reader.ushortBeAt(position + 2), hasWords = flags & 1;
            position += 4;
            let e = 0, f = 0;
            if (flags & 2) {
                e = hasWords ? reader.shortBeAt(position) : reader.sbyteAt(position);
                f = hasWords ? reader.shortBeAt(position + 2) : reader.sbyteAt(position + 1);
            }
            const first = hasWords ? reader.ushortBeAt(position) : reader.byteAt(position), second = hasWords ? reader.ushortBeAt(position + 2) : reader.byteAt(position + 1);
            position += hasWords ? 4 : 2;
            const readScale = () => {
                position += 2;
                return reader.shortBeAt(position - 2) / 16384;
            };
            let a = 1, b = 0, c = 0, d = 1;
            if (flags & 8) {
                a = d = readScale();
            } else if (flags & 0x40) {
                a = readScale();
                d = readScale();
            } else if (flags & 0x80) {
                a = readScale();
                b = readScale();
                c = readScale();
                d = readScale();
            }
            const part = this.getPoints(index, depth + 1).map((points) => points.map(({ x, y, isOn }) => ({ x: a * x + c * y, y: b * x + d * y, isOn })));
            if (!(flags & 2)) {
                // The part is placed so that two points match.
                const from = contours.flat()[first], to = part.flat()[second];
                if (from && to) {
                    e = from.x - to.x;
                    f = from.y - to.y;
                }
            } else if (flags & 0x800) {
                e *= Math.hypot(a, b);
                f *= Math.hypot(c, d);
            }
            part.forEach((points) => contours.push(points.map(({ x, y, isOn }) => ({ x: x + e, y: y + f, isOn }))));
        }
        return contours;
    }

    // Between two points that aren't on the curve, there is one in the middle.
    addContours(contours, path) {
        const getMiddle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        for (const points of contours) {
            if (points.length < 2) {
                continue;
            }
            const count = points.length, first = points.findIndex((point) => point.isOn), start = first >= 0 ? points[first] : getMiddle(points[count - 1], points[0]);
            path.moveTo(start.x, start.y);
            let control = null;
            for (let i = 1; i <= count; i++) {
                const point = first >= 0 ? points[(first + i) % count] : points[i - 1];
                if (point.isOn) {
                    if (control) {
                        path.quadraticTo(control.x, control.y, point.x, point.y);
                    } else {
                        path.lineTo(point.x, point.y);
                    }
                    control = null;
                } else {
                    if (control) {
                        const middle = getMiddle(control, point);
                        path.quadraticTo(control.x, control.y, middle.x, middle.y);
                    }
                    control = point;
                }
            }
            if (control) {
                path.quadraticTo(control.x, control.y, start.x, start.y);
            }
        }
    }
}

// Names of the glyphs that every CFF font knows, by their number
const CFF_STRINGS = (".notdef space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at "
    + "A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore quoteleft a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde "
    + "exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl endash dagger daggerdbl periodcentered paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand "
    + "questiondown grave acute circumflex tilde macron breve dotaccent dieresis ring cedilla hungarumlaut ogonek caron emdash AE ordfeminine Lslash Oslash OE ordmasculine ae dotlessi lslash oslash oe germandbls "
    + "onesuperior logicalnot mu trademark Eth onehalf plusminus Thorn onequarter divide brokenbar degree thorn threequarters twosuperior registered minus eth multiply threesuperior copyright "
    + "Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute Ecircumflex Edieresis Egrave Iacute Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis Ograve Otilde Scaron Uacute Ucircumflex Udieresis Ugrave Yacute Ydieresis Zcaron "
    + "aacute acircumflex adieresis agrave aring atilde ccedilla eacute ecircumflex edieresis egrave iacute icircumflex idieresis igrave ntilde oacute ocircumflex odieresis ograve otilde scaron uacute ucircumflex udieresis ugrave yacute ydieresis zcaron").split(" ");
const CFF_STRING_COUNT = 391;

// Adobe's StandardEncoding: character codes with the numbers in the list above
const STANDARD_ENCODING = (function() {
    const names = new Array(256).fill(".notdef");
    const add = (code, first, count) => {
        for (let i = 0; i < count; i++) {
            names[code + i] = CFF_STRINGS[first + i];
        }
    };
    add(0x20, 1, 95);
    add(0xA1, 96, 15);
    add(0xB1, 111, 4);
    add(0xB6, 115, 8);
    names[0xBF] = "questiondown";
    add(0xC1, 124, 8);
    names[0xCA] = "ring";
    names[0xCB] = "cedilla";
    names[0xCD] = "hungarumlaut";
    names[0xCE] = "ogonek";
    names[0xCF] = "caron";
    names[0xD0] = "emdash";
    Object.assign(names, { 0xE1: "AE", 0xE3: "ordfeminine", 0xE8: "Lslash", 0xE9: "Oslash", 0xEA: "OE", 0xEB: "ordmasculine", 0xF1: "ae", 0xF5: "dotlessi", 0xF8: "lslash", 0xF9: "oslash", 0xFA: "oe", 0xFB: "germandbls" });
    return names;
})();

class CffFont {
    constructor(reader) {
        this.reader = reader;
        let position = reader.byteAt(2);
        const names = this.readIndex(position), dictionaries = this.readIndex(names.end), strings = this.readIndex(dictionaries.end);
        this.globalRoutines = this.readIndex(strings.end);
        this.strings = strings.items;
        this.name = names.items.length > 0 ? decodeString(names.items[0], "latin1") : "";
        if (dictionaries.items.length === 0) {
            throw new Error("The font has no dictionary.");
        }
        this.top = this.readDictionary(dictionaries.items[0]);
        position = this.getNumber(this.top, 17, 0);
        this.charstrings = this.readIndex(position).items;
        this.count = this.charstrings.length;
        this.matrix = this.top.get(1207) || [ 0.001, 0, 0, 0.001, 0, 0 ];
        this.isKeyed = this.top.has(1230);
        this.privates = [];
        if (this.isKeyed) {
            const parts = this.readIndex(this.getNumber(this.top, 1236, 0)).items;
            this.privates = parts.map((bytes) => this.readPrivate(this.readDictionary(bytes)));
            this.selection = this.readSelection(this.getNumber(this.top, 1237, 0));
        } else {
            this.privates.push(this.readPrivate(this.top));
        }
        this.characterSet = this.readCharacterSet(this.getNumber(this.top, 15, 0));
    }

    getNumber(dictionary, key, value) {
        const list = dictionary.get(key);
        return list && list.length > 0 ? list[0] : value;
    }

    readIndex(position) {
        const { reader } = this, count = reader.ushortBeAt(position), size = reader.byteAt(position + 2), items = [];
        if (count === 0) {
            return { items, end: position + 2 };
        }
        if (size < 1 || size > 4) {
            throw new Error("A list in the CFF font is damaged.");
        }
        const readOffset = (i) => {
            let value = 0;
            for (let j = 0; j < size; j++) {
                value = value * 256 + reader.byteAt(position + 3 + i * size + j);
            }
            return value;
        };
        const start = position + 2 + (count + 1) * size;
        let last = readOffset(0);
        for (let i = 1; i <= count; i++) {
            const next = readOffset(i);
            items.push(reader.bytesAt(start + last, Math.max(0, next - last)));
            last = next;
        }
        return { items, end: start + last };
    }

    // Returns a map from operators (two-byte ones are 1200 + the second byte) to lists of numbers.
    readDictionary(bytes) {
        const result = new Map();
        let values = [];
        for (let i = 0; i < bytes.length;) {
            const b = bytes[i++];
            if (b <= 21) {
                result.set(b === 12 ? 1200 + bytes[i++] : b, values);
                values = [];
            } else if (b === 28) {
                values.push((bytes[i] << 8 | bytes[i + 1]) << 16 >> 16);
                i += 2;
            } else if (b === 29) {
                values.push(bytes[i] << 24 | bytes[i + 1] << 16 | bytes[i + 2] << 8 | bytes[i + 3]);
                i += 4;
            } else if (b === 30) {
                let text = "";
                for (let isEnd = false; !isEnd && i < bytes.length; i++) {
                    for (const digit of [ bytes[i] >> 4, bytes[i] & 15 ]) {
                        isEnd = isEnd || digit === 15;
                        text += isEnd ? "" : [ "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "E", "E-", "", "-" ][digit];
                    }
                }
                values.push(Number(text) || 0);
            } else if (b >= 32 && b <= 246) {
                values.push(b - 139);
            } else if (b >= 247 && b <= 250) {
                values.push((b - 247) * 256 + bytes[i++] + 108);
            } else if (b >= 251 && b <= 254) {
                values.push(-(b - 251) * 256 - bytes[i++] - 108);
            }
        }
        return result;
    }

    readPrivate(dictionary) {
        const [ size, offset ] = dictionary.get(18) || [ 0, 0 ], values = this.readDictionary(this.reader.bytesAt(offset, size)), routines = this.getNumber(values, 19, 0);
        return { defaultWidth: this.getNumber(values, 20, 0), nominalWidth: this.getNumber(values, 21, 0), routines: routines ? this.readIndex(offset + routines).items : [], matrix: dictionary.get(1207) };
    }

    readSelection(position) {
        const { reader, count } = this, result = new Uint8Array(count), format = reader.byteAt(position);
        if (format === 0) {
            for (let i = 0; i < count; i++) {
                result[i] = reader.byteAt(position + 1 + i);
            }
        } else if (format === 3) {
            const rangeCount = reader.ushortBeAt(position + 1);
            for (let i = 0; i < rangeCount; i++) {
                const p = position + 3 + i * 3;
                result.fill(reader.byteAt(p + 2), reader.ushortBeAt(p), reader.ushortBeAt(p + 3));
            }
        }
        return result;
    }

    // Returns the number of the name of each glyph.
    readCharacterSet(position) {
        const { reader, count } = this, result = [ 0 ];
        if (position <= 2) {
            return Array.from({ length: count }, (_, i) => i);
        }
        const format = reader.byteAt(position++);
        while (result.length < count && position < reader.length()) {
            const first = reader.ushortBeAt(position);
            position += 2;
            let more = 0;
            if (format > 0) {
                more = format === 1 ? reader.byteAt(position) : reader.ushortBeAt(position);
                position += format;
            }
            for (let i = 0; i <= more && result.length < count; i++) {
                result.push(first + i);
            }
        }
        return result;
    }

    getString(number) {
        const bytes = this.strings[number - CFF_STRING_COUNT];
        return number < CFF_STRINGS.length ? CFF_STRINGS[number] : bytes ? decodeString(bytes, "latin1") : "";
    }

    getGlyphName(index) {
        return this.isKeyed ? "" : this.getString(this.characterSet[index]);
    }

    getPath(index) {
        return this.run(index).commands;
    }

    getWidth(index) {
        return this.run(index).width;
    }

    run(index) {
        const part = this.privates[this.selection ? this.selection[index] : 0] || this.privates[0], path = new GlyphPath();
        if (!this.charstrings[index] || !part) {
            return { commands: [], width: 0 };
        }
        const { width } = runType2Charstring(this.charstrings[index], part.routines, this.globalRoutines.items, path);
        path.close();
        return { commands: path.commands, width: width === null ? part.defaultWidth : part.nominalWidth + width };
    }
}

// Draws a glyph of a CFF font, and returns the difference of its width to the nominal width, if it has one.
function runType2Charstring(charstring, routines, globalRoutines, path) {
    const stack = [], storage = [];
    let x = 0, y = 0, hintCount = 0, width = null, isFirst = true, isDone = false, steps = 0;
    const getBias = (list) => list.length < 1240 ? 107 : list.length < 33900 ? 1131 : 32768;
    // The first operator that clears the stack may have the width before its values.
    const takeWidth = (hasExtra) => {
        if (isFirst && hasExtra) {
            width = stack.shift();
        }
        isFirst = false;
    };
    const line = (dx, dy) => path.lineTo(x += dx, y += dy);
    const curve = (dx1, dy1, dx2, dy2, dx3, dy3) => {
        const x1 = x + dx1, y1 = y + dy1, x2 = x1 + dx2, y2 = y1 + dy2;
        x = x2 + dx3;
        y = y2 + dy3;
        path.curveTo(x1, y1, x2, y2, x, y);
    };
    const run = (bytes, depth) => {
        for (let i = 0; i < bytes.length && !isDone;) {
            const b = bytes[i++];
            if (++steps > GLYPH_MAX_COMMANDS || stack.length > 600) {
                throw new Error("A glyph is too complex.");
            }
            if (b >= 32 || b === 28) {
                if (b === 28) {
                    stack.push((bytes[i] << 8 | bytes[i + 1]) << 16 >> 16);
                    i += 2;
                } else if (b <= 246) {
                    stack.push(b - 139);
                } else if (b <= 250) {
                    stack.push((b - 247) * 256 + bytes[i++] + 108);
                } else if (b <= 254) {
                    stack.push(-(b - 251) * 256 - bytes[i++] - 108);
                } else {
                    stack.push((bytes[i] << 24 | bytes[i + 1] << 16 | bytes[i + 2] << 8 | bytes[i + 3]) / 65536);
                    i += 4;
                }
                continue;
            }
            let shouldClear = true;
            switch (b) {
                case 1: case 3: case 18: case 23:
                    takeWidth(stack.length % 2 === 1);
                    hintCount += stack.length >> 1;
                    break;
                case 19: case 20:
                    takeWidth(stack.length % 2 === 1);
                    hintCount += stack.length >> 1;
                    i += hintCount + 7 >> 3;
                    break;
                case 21:
                    takeWidth(stack.length > 2);
                    path.moveTo(x += stack[0], y += stack[1]);
                    break;
                case 22:
                    takeWidth(stack.length > 1);
                    path.moveTo(x += stack[0], y);
                    break;
                case 4:
                    takeWidth(stack.length > 1);
                    path.moveTo(x, y += stack[0]);
                    break;
                case 5:
                    for (let j = 0; j + 1 < stack.length; j += 2) {
                        line(stack[j], stack[j + 1]);
                    }
                    break;
                case 6: case 7:
                    for (let j = 0; j < stack.length; j++) {
                        const isHorizontal = (b === 6) === (j % 2 === 0);
                        line(isHorizontal ? stack[j] : 0, isHorizontal ? 0 : stack[j]);
                    }
                    break;
                case 8: case 24: {
                    let j = 0;
                    for (; j + 5 < stack.length; j += 6) {
                        curve(...stack.slice(j, j + 6));
                    }
                    if (b === 24) {
                        line(stack[j], stack[j + 1]);
                    }
                    break;
                }
                case 25: {
                    let j = 0;
                    for (; j + 7 < stack.length; j += 2) {
                        line(stack[j], stack[j + 1]);
                    }
                    curve(...stack.slice(j, j + 6));
                    break;
                }
                case 26: case 27: {
                    let extra = stack.length % 4 === 1 ? stack.shift() : 0;
                    for (let j = 0; j + 3 < stack.length; j += 4) {
                        if (b === 26) {
                            curve(extra, stack[j], stack[j + 1], stack[j + 2], 0, stack[j + 3]);
                        } else {
                            curve(stack[j], extra, stack[j + 1], stack[j + 2], stack[j + 3], 0);
                        }
                        extra = 0;
                    }
                    break;
                }
                case 30: case 31: {
                    let isHorizontal = b === 31;
                    for (let j = 0; j + 3 < stack.length; j += 4) {
                        const last = stack.length - j === 5 ? stack[j + 4] : 0;
                        if (isHorizontal) {
                            curve(stack[j], 0, stack[j + 1], stack[j + 2], last, stack[j + 3]);
                        } else {
                            curve(0, stack[j], stack[j + 1], stack[j + 2], stack[j + 3], last);
                        }
                        isHorizontal = !isHorizontal;
                    }
                    break;
                }
                case 10: case 29: {
                    const list = b === 10 ? routines : globalRoutines, routine = list[stack.pop() + getBias(list)];
                    if (routine && depth < GLYPH_MAX_DEPTH) {
                        run(routine, depth + 1);
                    }
                    shouldClear = false;
                    break;
                }
                case 11:
                    return;
                case 14:
                    takeWidth(stack.length === 1 || stack.length === 5);
                    isDone = true;
                    break;
                case 12:
                    shouldClear = runType2Escape(bytes[i++], stack, storage, curve, () => [ x, y ]);
                    break;
            }
            if (shouldClear) {
                stack.length = 0;
            }
        }
    };
    run(charstring, 0);
    return { width };
}

// Runs an operator of two bytes. Returns whether it clears the stack.
function runType2Escape(b, stack, storage, curve, getPosition) {
    const calculate = (count, fn) => {
        const values = stack.splice(-count, count);
        stack.push(fn(...values));
    };
    switch (b) {
        case 34: {
            const [ dx1, dx2, dy2, dx3, dx4, dx5, dx6 ] = stack;
            curve(dx1, 0, dx2, dy2, dx3, 0);
            curve(dx4, 0, dx5, -dy2, dx6, 0);
            return true;
        }
        case 35:
            curve(...stack.slice(0, 6));
            curve(...stack.slice(6, 12));
            return true;
        case 36: {
            const [ dx1, dy1, dx2, dy2, dx3, dx4, dx5, dy5, dx6 ] = stack;
            curve(dx1, dy1, dx2, dy2, dx3, 0);
            curve(dx4, 0, dx5, dy5, dx6, -(dy1 + dy2 + dy5));
            return true;
        }
        case 37: {
            const [ startX, startY ] = getPosition(), [ dx1, dy1, dx2, dy2, dx3, dy3, dx4, dy4, dx5, dy5, last ] = stack;
            const dx = dx1 + dx2 + dx3 + dx4 + dx5, dy = dy1 + dy2 + dy3 + dy4 + dy5;
            curve(dx1, dy1, dx2, dy2, dx3, dy3);
            const [ x, y ] = getPosition();
            curve(dx4, dy4, dx5, dy5, Math.abs(dx) > Math.abs(dy) ? last : startX - x - dx4 - dx5, Math.abs(dx) > Math.abs(dy) ? startY - y - dy4 - dy5 : last);
            return true;
        }
        case 3: calculate(2, (a, c) => a && c ? 1 : 0); break;
        case 4: calculate(2, (a, c) => a || c ? 1 : 0); break;
        case 5: calculate(1, (a) => a ? 0 : 1); break;
        case 9: calculate(1, Math.abs); break;
        case 10: calculate(2, (a, c) => a + c); break;
        case 11: calculate(2, (a, c) => a - c); break;
        case 12: calculate(2, (a, c) => a / c); break;
        case 14: calculate(1, (a) => -a); break;
        case 15: calculate(2, (a, c) => a === c ? 1 : 0); break;
        case 18: stack.pop(); break;
        case 20: storage[stack.pop()] = stack.pop(); break;
        case 21: calculate(1, (a) => storage[a] || 0); break;
        case 22: calculate(4, (a, c, v1, v2) => v1 <= v2 ? a : c); break;
        case 23: stack.push(0.5); break;
        case 24: calculate(2, (a, c) => a * c); break;
        case 26: calculate(1, Math.sqrt); break;
        case 27: stack.push(stack[stack.length - 1]); break;
        case 28: stack.push(...stack.splice(-2, 2).reverse()); break;
        case 29: calculate(1, (a) => stack[stack.length - 1 - Math.max(0, a)] || 0); break;
        case 30: {
            const shift = stack.pop(), count = stack.pop(), values = count > 0 ? stack.splice(-count, count) : [];
            values.forEach((_, i) => stack.push(values[((i - shift) % values.length + values.length) % values.length]));
            break;
        }
        default:
            return true;
    }
    return false;
}

/*
 Draws a glyph of a Type 1 font, which must be decrypted already, and returns its width.
 getAccent returns the charstring of a character in StandardEncoding.
 */
function runType1Charstring(charstring, routines, path, getAccent) {
    const stack = [], results = [];
    let x = 0, y = 0, width = [ 0, 0 ], isDone = false, flexPoints = null, steps = 0;
    const move = (dx, dy) => {
        x += dx;
        y += dy;
        if (flexPoints) {
            flexPoints.push([ x, y ]);
        } else {
            path.moveTo(x, y);
        }
    };
    const line = (dx, dy) => path.lineTo(x += dx, y += dy);
    const curve = (dx1, dy1, dx2, dy2, dx3, dy3) => {
        const x1 = x + dx1, y1 = y + dy1, x2 = x1 + dx2, y2 = y1 + dy2;
        x = x2 + dx3;
        y = y2 + dy3;
        path.curveTo(x1, y1, x2, y2, x, y);
    };
    const callOther = () => {
        const number = stack.pop(), values = stack.splice(-Math.max(0, stack.pop()));
        if (number === 1) {
            flexPoints = [];
        } else if (number === 0 && flexPoints && flexPoints.length >= 7) {
            const p = flexPoints;
            path.curveTo(...p[1], ...p[2], ...p[3]);
            path.curveTo(...p[4], ...p[5], ...p[6]);
            flexPoints = null;
            results.push(y, x);
        } else if (number === 3) {
            results.push(3);
        } else if (number !== 2) {
            results.push(...values.reverse());
        }
    };
    const run = (bytes, depth) => {
        for (let i = 0; bytes && i < bytes.length && !isDone;) {
            const b = bytes[i++];
            if (++steps > GLYPH_MAX_COMMANDS) {
                throw new Error("A glyph is too complex.");
            }
            if (b >= 32) {
                if (b <= 246) {
                    stack.push(b - 139);
                } else if (b <= 250) {
                    stack.push((b - 247) * 256 + bytes[i++] + 108);
                } else if (b <= 254) {
                    stack.push(-(b - 251) * 256 - bytes[i++] - 108);
                } else {
                    stack.push(bytes[i] << 24 | bytes[i + 1] << 16 | bytes[i + 2] << 8 | bytes[i + 3]);
                    i += 4;
                }
                continue;
            }
            const code = b === 12 ? 1200 + bytes[i++] : b;
            switch (code) {
                case 13: x = stack[0]; width = [ stack[1], 0 ]; break;
                case 1207: x = stack[0]; y = stack[1]; width = [ stack[2], stack[3] ]; break;
                case 21: move(stack[0], stack[1]); break;
                case 22: move(stack[0], 0); break;
                case 4: move(0, stack[0]); break;
                case 5: line(stack[0], stack[1]); break;
                case 6: line(stack[0], 0); break;
                case 7: line(0, stack[0]); break;
                case 8: curve(...stack.slice(0, 6)); break;
                case 30: curve(0, stack[0], stack[1], stack[2], stack[3], 0); break;
                case 31: curve(stack[0], 0, stack[1], stack[2], 0, stack[3]); break;
                case 9: path.close(); break;
                case 10: {
                    const routine = routines[stack.pop()];
                    if (depth < GLYPH_MAX_DEPTH) {
                        run(routine, depth + 1);
                    }
                    continue;
                }
                case 11: return;
                case 14: isDone = true; break;
                case 1212: stack.push(1 / stack.pop() * stack.pop()); continue;
                case 1216: callOther(); continue;
                case 1217: stack.push(results.length > 0 ? results.pop() : 0); continue;
                case 1233: x = stack[0]; y = stack[1]; break;
                case 1206: {
                    // An accented character that consists of two others
                    const [ bearing, dx, dy, base, accent ] = stack, first = x;
                    runType1Charstring(getAccent(base), routines, path, () => null);
                    const accentPath = new GlyphPath();
                    runType1Charstring(getAccent(accent), routines, accentPath, () => null);
                    accentPath.close();
                    path.close();
                    path.commands.push(...transformGlyph(accentPath.commands, [ 1, 0, 0, 1, first - bearing + dx, dy ]));
                    isDone = true;
                    break;
                }
            }
            stack.length = 0;
        }
    };
    run(charstring, 0);
    path.close();
    return { width };
}

// Decrypts the private part of a Type 1 font (key 55665) or a charstring (key 4330).
function decryptType1(bytes, key, skip) {
    const result = new Uint8Array(Math.max(0, bytes.length - skip));
    for (let i = 0; i < bytes.length; i++) {
        const cipher = bytes[i], plain = cipher ^ key >> 8;
        key = (cipher + key) * 52845 + 22719 & 0xFFFF;
        if (i >= skip) {
            result[i - skip] = plain;
        }
    }
    return result;
}
