/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 The drawing part of the PostScript interpreter, which collects pages as SVG. Paths are kept in the coordinates of the page, whose
 unit is 1/72 inch, with the Y axis pointing up. Matrices are lists of six numbers.
 */

const PS_IDENTITY = [ 1, 0, 0, 1, 0, 0 ];
// Letters for the names in STANDARD_ENCODING and the accented characters, in the order of CFF_STRINGS
const PS_LETTERS = " !\"#$%&\u2019()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_\u2018abcdefghijklmnopqrstuvwxyz{|}~¡¢£\u2044¥ƒ§¤'\u201C«\u2039\u203A\uFB01\uFB02\u2013\u2020\u2021·¶\u2022\u201A\u201E\u201D»\u2026\u2030¿`´\u02C6\u02DC¯\u02D8\u02D9¨\u02DA¸\u02DD\u02DB\u02C7\u2014"
    + "ÆªŁØŒºæıłøœß¹¬µ\u2122Ð½±Þ¼÷¦°þ¾²®\u2212ð×³©ÁÂÄÀÅÃÇÉÊËÈÍÎÏÌÑÓÔÖÒÕŠÚÛÜÙÝŸŽáâäàåãçéêëèíîïìñóôöòõšúûüùýÿž";
const PS_SYMBOL_LETTERS = " !\u2200#\u2203%&\u220B()\u2217+,\u2212./0123456789:;<=>?\u2245ΑΒΧ\u2206ΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[\u2234]\u22A5_\u203Eαβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}\u223C";
const PS_SYMBOL_LETTERS_HIGH = "\u20ACϒ\u2032\u2264\u2044\u221Eƒ\u2663\u2666\u2665\u2660\u2194\u2190\u2191\u2192\u2193°±\u2033\u2265×\u221D\u2202\u2022÷\u2260\u2261\u2248\u2026\u23D0\u23AF\u21B5\u2135\u2111\u211C\u2118\u2297\u2295\u2205\u2229\u222A\u2283\u2287\u2284\u2282\u2286\u2208\u2209\u2220\u2207®©\u2122\u220F\u221A\u22C5¬\u2227\u2228\u21D4\u21D0\u21D1\u21D2\u21D3\u25CA\u2329®©\u2122\u2211";

const PS_GLYPH_LETTERS = (function() {
    const map = new Map([ [ "Euro", "\u20AC" ], [ "nbspace", " " ], [ "sfthyphen", "-" ], [ "middot", "·" ], [ "minute", "\u2032" ], [ "second", "\u2033" ], [ "ff", "\uFB00" ], [ "ffi", "\uFB03" ], [ "ffl", "\uFB04" ] ]);
    CFF_STRINGS.slice(1).forEach((name, i) => map.set(name, PS_LETTERS[i]));
    return map;
})();

const PS_LATIN_ENCODING = (function() {
    const names = new Map(Array.from(PS_GLYPH_LETTERS, ([ name, letter ]) => [ letter, name ]));
    const find = (code) => names.get(String.fromCharCode(code)) || ".notdef";
    const result = Array.from({ length: 256 }, (_, code) => (code >= 0x20 && code < 0x7F) || code >= 0xA0 ? find(code) : ".notdef");
    Object.assign(result, { 0x27: "quoteright", 0x2D: "minus", 0x60: "quoteleft", 0xA0: "space", 0xAD: "hyphen", 0xB7: "periodcentered" });
    [ "dotlessi", "grave", "acute", "circumflex", "tilde", "macron", "breve", "dotaccent", "dieresis", ".notdef", "ring", "cedilla", ".notdef", "hungarumlaut", "ogonek", "caron" ].forEach((name, i) => result[0x90 + i] = name);
    return result;
})();

// Widths of the characters from the space to the tilde, for the fonts that every printer has
const PS_FONT_WIDTHS = {
    Helvetica: "278 278 355 556 556 889 667 222 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 222 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584",
    HelveticaBold: "278 333 474 556 556 889 722 278 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 278 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584",
    Times: "250 333 408 500 500 833 778 333 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444 480 200 480 541",
    TimesBold: "250 333 555 500 500 1000 833 333 333 333 500 570 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 570 570 570 500 930 722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667 333 278 333 581 500 333 500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444 394 220 394 520",
    TimesItalic: "250 333 420 500 500 833 778 333 333 333 500 675 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 675 675 675 500 920 611 611 667 722 611 611 722 722 333 444 667 556 833 667 722 611 722 611 500 556 722 611 833 611 556 556 389 278 389 422 500 333 500 500 444 500 444 278 500 500 278 278 444 278 722 500 500 500 500 389 389 278 500 444 667 444 444 389 400 275 400 541"
};
const PS_FONT_FAMILIES = [
    [ /^(Helvetica|Arial|Geneva|Swiss|Univers)/i, "Helvetica", "Helvetica, Arial, sans-serif" ],
    [ /^(Courier|Monaco|Letter ?Gothic|.*Mono)/i, "Courier", "'Courier New', Courier, monospace" ],
    [ /^Symbol/i, "Symbol", "'Times New Roman', serif" ],
    [ /^(Zapf ?Dingbats|ITC ?Zapf ?Dingbats|Wingdings)/i, "Dingbats", "'Segoe UI Symbol', 'Zapf Dingbats', sans-serif" ],
    [ /^(AvantGarde|Futura|Optima|Frutiger|Myriad|Gill|.*Sans)/i, "Helvetica", "Helvetica, Arial, sans-serif" ],
    [ /^Palatino/i, "Times", "'Palatino Linotype', Palatino, serif" ],
    [ /./, "Times", "'Times New Roman', Times, serif" ]
];

const PS_MIN_LINE_WIDTH = 0.2, PS_MAX_PAGES = 5000, PS_MAX_OUTPUT = 1 << 28, PS_MAX_PIXELS = 1 << 27;
// Bitmaps up to this size that are drawn with one color become outlines.
const PS_MAX_MASK_OUTLINE = 1 << 16;

function psMultiply([ a, b, c, d, e, f ], [ g, h, i, j, k, l ]) {
    return [ a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l ];
}

function psInvert([ a, b, c, d, e, f ]) {
    const determinant = a * d - b * c;
    if (Math.abs(determinant) < 1e-30) {
        throw new PsError("undefinedresult");
    }
    return [ d / determinant, -b / determinant, -c / determinant, a / determinant, (c * f - d * e) / determinant, (b * e - a * f) / determinant ];
}

function psApply([ a, b, c, d, e, f ], x, y) {
    return [ a * x + c * y + e, b * x + d * y + f ];
}

function psFormat(value) {
    return String(Math.round(value * 1000) / 1000);
}

function psFormatMatrix(matrix) {
    return "matrix(" + matrix.map((value) => String(Number(value.toPrecision(7)))).join(" ") + ")";
}

function psFormatColor(rgb) {
    return "#" + rgb.map((value) => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, "0")).join("");
}

function psEscape(text) {
    return text.replace(/[\0-\x1F\uFFFE\uFFFF]/g, " ").replace(/[&<>"]/g, (character) => "&#" + character.charCodeAt(0) + ";");
}

class PsState {
    constructor() {
        this.matrix = PS_IDENTITY;
        this.path = [];
        this.current = null;
        this.start = null;
        // Text in the path whose outline isn't known: { element, box }
        this.texts = [];
        this.clip = null;
        this.space = { type: "DeviceGray", count: 1 };
        this.values = [ 0 ];
        this.color = "#000000";
        this.font = null;
        this.lineWidth = 1;
        this.lineCap = 0;
        this.lineJoin = 0;
        this.miterLimit = 10;
        this.dash = [ [], 0 ];
        this.flatness = 1;
        // Settings that are only kept, so that programs can ask for them
        this.settings = {};
        // Set if the path was replaced by the outline of its line
        this.isOutline = false;
        this.isSaved = false;
    }

    clone() {
        const result = Object.assign(new PsState(), this);
        result.path = this.path.slice();
        result.settings = Object.assign({}, this.settings);
        result.isSaved = false;
        return result;
    }
}

// Copies of the graphics state in a variable
class PsStateObject {
    constructor(state) {
        this.type = "gstatetype";
        this.state = state;
    }

    copyFrom(other) {
        this.state = other.state.clone();
    }
}

class PsGraphics {
    // The box is [ left, bottom, right, top ] of the pages.
    constructor(box, isFixedSize) {
        this.box = box;
        this.isFixedSize = isFixedSize;
        this.pages = [];
        this.elements = [];
        this.definitions = [];
        this.nextId = 1;
        this.outputSize = 0;
        this.states = [];
        this.state = new PsState();
        this.warnings = new Set();
        this.outlines = new WeakMap();
        this.standardFonts = new Map();
        // More than 0 while drawing parts that take their color from elsewhere
        this.colorLocks = 0;
        this.pageDevice = new PsDict();
        this.fontCount = 0;
    }

    // Pages

    addPage() {
        if (this.pages.length < PS_MAX_PAGES) {
            this.pages.push({ box: this.box, elements: this.elements, definitions: this.definitions });
        }
        this.elements = [];
        this.definitions = [];
    }

    showPage() {
        this.addPage();
        this.initialize();
    }

    // Adds the last page, if something was drawn after the last "showpage".
    finish() {
        if (this.elements.length > 0 || this.pages.length === 0) {
            this.addPage();
        }
    }

    getSvg(index) {
        const { box, elements, definitions } = this.pages[index], [ left, bottom, right, top ] = box, width = Math.max(1, right - left), height = Math.max(1, top - bottom);
        return new Blob([
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"" + psFormat(width) + "\" height=\"" + psFormat(height) + "\" viewBox=\"0 0 " + psFormat(width) + " " + psFormat(height)
                + "\"><rect width=\"100%\" height=\"100%\" fill=\"#fff\"/><g transform=\"matrix(1 0 0 -1 " + psFormat(-left) + " " + psFormat(top) + ")\"><defs>",
            definitions.join("\n"), "</defs>\n", elements.join("\n"), "</g></svg>"
        ], { type: "image/svg+xml" });
    }

    addElement(element) {
        this.outputSize += element.length;
        if (this.outputSize > PS_MAX_OUTPUT) {
            throw new PsLimitError("The drawing is too large.");
        }
        this.elements.push(element);
    }

    define(element, attributes, content) {
        const id = "p" + this.nextId++;
        this.definitions.push("<" + element + " id=\"" + id + "\"" + attributes + ">" + content + "</" + element + ">");
        this.outputSize += content.length;
        return id;
    }

    // States

    initialize() {
        const { font, settings } = this.state;
        this.state = Object.assign(new PsState(), { font, settings, isSaved: this.state.isSaved });
    }

    save(isSaved) {
        const { state } = this;
        this.states.push(state);
        if (this.states.length > 10000) {
            throw new PsError("limitcheck");
        }
        this.state = state.clone();
        this.state.isSaved = !!isSaved;
    }

    restore() {
        const { states, state } = this;
        if (states.length > 0) {
            // A state of "save" is only removed by "restore".
            this.state = state.isSaved ? Object.assign(states[states.length - 1].clone(), { isSaved: true }) : states.pop();
        }
    }

    restoreAll(depth) {
        if (depth >= this.states.length) {
            throw new PsError("invalidrestore");
        }
        this.state = this.states[depth];
        this.states.length = depth;
    }

    // Paths

    moveTo([ x, y ]) {
        const { state } = this;
        const { path } = state;
        if (path.length >= 3 && path[path.length - 3] === "M") {
            path.length -= 3;
        }
        path.push("M", x, y);
        state.current = state.start = [ x, y ];
    }

    lineTo([ x, y ]) {
        const { state } = this;
        this.checkPoint();
        state.path.push("L", x, y);
        state.current = [ x, y ];
    }

    curveTo([ x1, y1 ], [ x2, y2 ], [ x, y ]) {
        const { state } = this;
        this.checkPoint();
        state.path.push("C", x1, y1, x2, y2, x, y);
        state.current = [ x, y ];
    }

    checkPoint() {
        const { state } = this, { path } = state;
        if (!state.current) {
            throw new PsError("nocurrentpoint");
        }
        if (path[path.length - 1] === "Z") {
            path.push("M", ...state.start);
        }
        if (path.length > PS_MAX_SIZE) {
            throw new PsError("limitcheck");
        }
    }

    closePath() {
        const { state } = this, { path } = state;
        if (state.current && path[path.length - 1] !== "Z") {
            path.push("Z");
            state.current = state.start;
        }
    }

    newPath() {
        const { state } = this;
        state.path = [];
        state.texts = [];
        state.current = state.start = null;
        state.isOutline = false;
    }

    // Angles are in degrees.
    addArc(x, y, radius, first, last, isClockwise) {
        const { state } = this, { matrix } = state;
        if (isClockwise) {
            while (last > first) {
                last -= 360;
            }
            last = Math.max(last, first - 360);
        } else {
            while (last < first) {
                last += 360;
            }
            last = Math.min(last, first + 360);
        }
        const count = Math.max(1, Math.ceil(Math.abs(last - first) / 90 - 1e-9)), step = (last - first) / count * PS_DEGREES, size = 4 / 3 * Math.tan(step / 4) * radius;
        let angle = first * PS_DEGREES;
        const getPoint = (dx, dy) => psApply(matrix, x + radius * Math.cos(angle) + dx, y + radius * Math.sin(angle) + dy), startPoint = getPoint(0, 0);
        if (state.current) {
            this.lineTo(startPoint);
        } else {
            this.moveTo(startPoint);
        }
        for (let i = 0; i < count; i++) {
            const control = getPoint(-size * Math.sin(angle), size * Math.cos(angle));
            angle += step;
            this.curveTo(control, getPoint(size * Math.sin(angle), -size * Math.cos(angle)), getPoint(0, 0));
        }
    }

    // A rounded corner. Returns the two points where it touches the lines.
    addCorner(x1, y1, x2, y2, radius) {
        const { state } = this;
        this.checkPoint();
        const [ x0, y0 ] = psApply(psInvert(state.matrix), ...state.current);
        const a = Math.atan2(y0 - y1, x0 - x1), b = Math.atan2(y2 - y1, x2 - x1), cross = (x0 - x1) * (y2 - y1) - (y0 - y1) * (x2 - x1);
        if (Math.abs(cross) < 1e-9 || radius === 0) {
            this.lineTo(psApply(state.matrix, x1, y1));
            return [ x1, y1, x1, y1 ];
        }
        let half = Math.abs(b - a) / 2;
        half = half > Math.PI / 2 ? Math.PI - half : half;
        const distance = radius / Math.tan(half), first = [ x1 + distance * Math.cos(a), y1 + distance * Math.sin(a) ], second = [ x1 + distance * Math.cos(b), y1 + distance * Math.sin(b) ];
        const middle = Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b)), length = radius / Math.sin(half), centerX = x1 + length * Math.cos(middle), centerY = y1 + length * Math.sin(middle);
        const getAngle = ([ x, y ]) => Math.atan2(y - centerY, x - centerX) / PS_DEGREES;
        this.addArc(centerX, centerY, radius, getAngle(first), getAngle(second), cross > 0);
        return [ ...first, ...second ];
    }

    getBounds(path) {
        let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;

        for (let i = 0; i < path.length;) {
            if (typeof path[i] === "string") {
                i++;
                continue;
            }
            left = Math.min(left, path[i]);
            right = Math.max(right, path[i++]);
            bottom = Math.min(bottom, path[i]);
            top = Math.max(top, path[i++]);
        }
        return [ left, bottom, right, top ];
    }

    // Replaces curves by lines.
    flatten() {
        const { path } = this.state, result = [];
        let x = 0, y = 0;
        for (let i = 0; i < path.length;) {
            const command = path[i];
            if (command === "Z") {
                result.push(command);
                i++;
            } else if (command === "C") {
                const [ x1, y1, x2, y2, x3, y3 ] = path.slice(i + 1, i + 7), count = Math.max(4, Math.min(40, Math.ceil(Math.sqrt(Math.hypot(x3 - x, y3 - y) + Math.hypot(x2 - x1, y2 - y1)) * 2)));
                for (let j = 1; j <= count; j++) {
                    const t = j / count, s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
                    result.push("L", a * x + b * x1 + c * x2 + d * x3, a * y + b * y1 + c * y2 + d * y3);
                }
                x = x3;
                y = y3;
                i += 7;
            } else {
                x = path[i + 1];
                y = path[i + 2];
                result.push(command, x, y);
                i += 3;
            }
        }
        this.state.path = result;
    }

    reverse() {
        const { path } = this.state, result = [];
        let points = [], isClosed = false;
        const flush = () => {
            if (points.length > 0) {
                const list = points.reverse();
                result.push("M", ...list[0].point);
                for (let i = 0; i + 1 < list.length; i++) {
                    result.push(...(list[i].controls ? [ "C", ...list[i].controls[1], ...list[i].controls[0] ] : [ "L" ]), ...list[i + 1].point);
                }
                if (isClosed) {
                    result.push("Z");
                }
            }
            points = [];
            isClosed = false;
        };
        for (let i = 0; i < path.length;) {
            if (path[i] === "Z") {
                isClosed = true;
                i++;
            } else if (path[i] === "C") {
                points.push({ point: [ path[i + 5], path[i + 6] ], controls: [ [ path[i + 1], path[i + 2] ], [ path[i + 3], path[i + 4] ] ] });
                i += 7;
            } else {
                if (path[i] === "M") {
                    flush();
                }
                points.push({ point: [ path[i + 1], path[i + 2] ] });
                i += 3;
            }
        }
        flush();
        this.state.path = result;
    }

    // Drawing

    getClipAttribute() {
        const { clip } = this.state;
        return clip ? " clip-path=\"url(#" + this.getClipId(clip) + ")\"" : "";
    }

    getClipId(clip) {
        // The definitions belong to a page.
        if (clip.page !== this.pages.length || !clip.id) {
            const parent = clip.parent ? " clip-path=\"url(#" + this.getClipId(clip.parent) + ")\"" : "";
            clip.id = this.define("clipPath", parent, "<path d=\"" + glyphToSvg(clip.path, 3) + "\"" + (clip.isEvenOdd ? " clip-rule=\"evenodd\"" : "") + "/>");
            clip.page = this.pages.length;
        }
        return clip.id;
    }

    clip(isEvenOdd, path = this.state.path) {
        const { state } = this;
        if (state.isOutline) {
            this.warnings.add("Areas that are limited to the outline of a line aren't supported.");
            return;
        }
        // Areas that contain the whole page have no effect.
        const [ left, bottom, right, top ] = this.box, bounds = this.getBounds(path);
        const isBox = path.length <= 16 && !path.includes("C") && path.every((value, i) => typeof value === "string" || typeof path[i - 1] !== "string" || path[i - 1] === "M" || value === path[i - 3] || path[i + 1] === path[i - 2]);
        if (path.length > 3 && isBox && bounds[0] <= left && bounds[1] <= bottom && bounds[2] >= right && bounds[3] >= top) {
            return;
        }
        const { clip } = state;
        if (clip && clip.path.length === path.length && clip.isEvenOdd === isEvenOdd && clip.path.every((value, i) => value === path[i])) {
            return;
        }
        state.clip = { path: path.length > 0 ? path.slice() : [ "M", 0, 0, "Z" ], isEvenOdd, parent: clip, id: null, page: -1 };
    }

    fill(isEvenOdd, path = this.state.path) {
        const { state } = this;
        if (state.isOutline) {
            this.stroke();
            return;
        }
        if (path === state.path) {
            this.addPathTexts("fill");
        }
        if (path.length > 3) {
            this.addElement("<path d=\"" + glyphToSvg(path, 3) + "\" fill=\"" + state.color + "\"" + (isEvenOdd ? " fill-rule=\"evenodd\"" : "") + this.getClipAttribute() + "/>");
        }
    }

    stroke(path = this.state.path) {
        const { state } = this, [ a, b, c, d ] = state.matrix, scale = Math.sqrt(Math.abs(a * d - b * c));
        if (path === state.path) {
            this.addPathTexts("fill=\"none\" stroke-width=\"" + psFormat(state.lineWidth) + "\" vector-effect=\"non-scaling-stroke\" stroke");
        }
        if (path.length === 0) {
            return;
        }
        // If the axes have different scales, the width of a line depends on its direction.
        const isUneven = scale > 1e-9 && (Math.abs(a * a + b * b - c * c - d * d) > scale * scale * 0.02 || Math.abs(a * c + b * d) > scale * scale * 0.02) && state.lineWidth * scale > PS_MIN_LINE_WIDTH;
        const unit = isUneven ? 1 : scale, width = Math.max(state.lineWidth * unit, isUneven ? 0 : PS_MIN_LINE_WIDTH), [ dash, offset ] = state.dash;
        let attributes = " fill=\"none\" stroke=\"" + state.color + "\" stroke-width=\"" + Number(width.toPrecision(6)) + "\"";
        if (state.lineCap) {
            attributes += " stroke-linecap=\"" + [ "", "round", "square" ][state.lineCap] + "\"";
        }
        if (state.lineJoin) {
            attributes += " stroke-linejoin=\"" + [ "", "round", "bevel" ][state.lineJoin] + "\"";
        } else {
            attributes += " stroke-miterlimit=\"" + psFormat(state.miterLimit) + "\"";
        }
        if (dash.some((value) => value > 0)) {
            attributes += " stroke-dasharray=\"" + dash.map((value) => psFormat(value * unit)).join(" ") + "\"" + (offset ? " stroke-dashoffset=\"" + psFormat(offset * unit) + "\"" : "");
        }
        if (isUneven) {
            const digits = Math.min(8, Math.max(3, 3 + Math.ceil(Math.log10(scale))));
            this.addElement("<g" + this.getClipAttribute() + "><path d=\"" + glyphToSvg(transformGlyph(path, psInvert(state.matrix)), digits) + "\"" + attributes + " transform=\"" + psFormatMatrix(state.matrix) + "\"/></g>");
        } else {
            this.addElement("<path d=\"" + glyphToSvg(path, 3) + "\"" + attributes + this.getClipAttribute() + "/>");
        }
    }

    addPathTexts(attribute) {
        const { texts, color } = this.state;
        texts.forEach(({ element, text }) => this.addElement("<g" + this.getClipAttribute() + ">" + element + " " + attribute + "=\"" + color + "\"" + text + "</g>"));
    }

    getBoxPath(x, y, width, height) {
        const { matrix } = this.state;
        return [ "M", ...psApply(matrix, x, y), "L", ...psApply(matrix, x + width, y), "L", ...psApply(matrix, x + width, y + height), "L", ...psApply(matrix, x, y + height), "Z" ];
    }

    // Colors

    setColor(space, values) {
        if (this.colorLocks === 0) {
            const { state } = this;
            state.space = space;
            state.values = values;
            state.color = psFormatColor(this.convertColor(space, values));
        }
    }

    // Returns a list of red, green and blue from 0 to 1.
    convertColor(space, values) {
        switch (space.type) {
            case "DeviceRGB":
                return values;
            case "DeviceCMYK": {
                const color = cmykToRgb(...values);
                return [ color >> 16, color >> 8 & 0xFF, color & 0xFF ].map((value) => value / 255);
            }
            case "Lab": {
                const color = labToRgb(...values);
                return [ color >> 16, color >> 8 & 0xFF, color & 0xFF ].map((value) => value / 255);
            }
            case "Indexed": {
                const index = Math.max(0, Math.min(space.max, Math.round(values[0]))), { base, table } = space;
                const entry = table instanceof PsString ? Array.from({ length: base.count }, (_, i) => (table.bytes[table.offset + index * base.count + i] || 0) / 255) : this.callFunction(table, [ index ], base.count);
                return this.convertColor(base, entry);
            }
            case "Separation":
                return this.convertColor(space.base, this.callFunction(space.table, values, space.base.count));
            default:
                return [ values[0], values[0], values[0] ];
        }
    }

    // Runs a procedure that turns numbers into others.
    callFunction(procedure, values, count) {
        const ps = this.interpreter;
        values.forEach((value) => ps.push(value));
        ps.run(procedure);
        return ps.popNumbers(count);
    }

    parseColorSpace(value) {
        const list = value instanceof PsArray ? value.toList() : [ value ], type = psKey(list[0]);
        switch (type) {
            case "DeviceGray":
            case "CIEBasedA":
                return { type: "DeviceGray", count: 1 };
            case "DeviceRGB":
            case "CIEBasedABC":
            case "CIEBasedDEF": {
                // Lab colors have ranges beyond 0 to 1.
                const range = list[1] instanceof PsDict && list[1].get("RangeABC"), isLab = range instanceof PsArray && range.get(1) >= 50;
                return { type: isLab ? "Lab" : "DeviceRGB", count: 3 };
            }
            case "DeviceCMYK":
            case "CIEBasedDEFG":
                return { type: "DeviceCMYK", count: 4 };
            case "Indexed":
                return { type, count: 1, base: this.parseColorSpace(list[1]), max: list[2], table: list[3], isIndexed: true };
            case "Separation":
                return { type, count: 1, base: this.parseColorSpace(list[2]), table: list[3] };
            case "DeviceN":
                return { type: "Separation", count: list[1].length, base: this.parseColorSpace(list[2]), table: list[3] };
            case "Pattern":
                return { type, count: 0, base: list[1] ? this.parseColorSpace(list[1]) : null };
            default:
                throw new PsError("undefined", String(type));
        }
    }

    // Prepares a pattern, which is defined in the coordinates of the current state.
    makePattern(dictionary, matrix) {
        const pattern = new PsDict(dictionary.map);
        pattern.set("Implementation", { type: "patterntype", matrix: psMultiply(matrix, this.state.matrix), id: null, page: -1 });
        return pattern;
    }

    setPattern(pattern, values) {
        const { state } = this, implementation = pattern.get("Implementation");
        if (!implementation) {
            throw new PsError("typecheck");
        }
        state.pattern = pattern;
        if (pattern.get("PatternType") === 2) {
            const gradient = this.defineShading(pattern.get("Shading"), implementation.matrix);
            state.color = gradient ? "url(#" + gradient + ")" : "#808080";
            return;
        }
        const color = state.space.base && values.length > 0 ? psFormatColor(this.convertColor(state.space.base, values)) : "#000000", isColored = pattern.get("PaintType") !== 2;
        const key = this.pages.length + (isColored ? "" : color);
        if (implementation.key !== key) {
            const box = pattern.get("BBox").toList(), width = Math.abs(pattern.get("XStep")), height = Math.abs(pattern.get("YStep")), outer = this.elements;
            this.elements = [];
            this.save();
            const parts = this.elements;
            this.state = Object.assign(new PsState(), { font: state.font, color, matrix: PS_IDENTITY });
            this.colorLocks += isColored ? 0 : 1;
            try {
                this.interpreter.push(pattern);
                this.interpreter.run(pattern.get("PaintProc"));
            } finally {
                this.colorLocks -= isColored ? 0 : 1;
                this.elements = outer;
                this.restore();
            }
            implementation.id = this.define("pattern", " patternUnits=\"userSpaceOnUse\" x=\"" + psFormat(box[0]) + "\" y=\"" + psFormat(box[1]) + "\" width=\"" + psFormat(width) + "\" height=\"" + psFormat(height)
                + "\" patternTransform=\"" + psFormatMatrix(implementation.matrix) + "\"", parts.join(""));
            implementation.key = key;
        }
        state.color = "url(#" + implementation.id + ")";
    }

    // Returns the id of a gradient, or null.
    defineShading(shading, matrix) {
        const type = shading.get("ShadingType"), space = this.parseColorSpace(shading.get("ColorSpace"));
        if (type !== 2 && type !== 3) {
            this.warnings.add("Some areas with gradual colors aren't shown correctly, because their type isn't supported.");
            return null;
        }
        const coordinates = shading.get("Coords").toList(), domain = shading.get("Domain") ? shading.get("Domain").toList() : [ 0, 1 ], extend = shading.get("Extend") ? shading.get("Extend").toList() : [ false, false ];
        const fn = shading.get("Function"), stops = [], count = 32;
        const evaluate = (t) => fn instanceof PsArray && !fn.isExecutable ? fn.toList().map((part) => this.evaluateFunction(part, t)[0]) : this.evaluateFunction(fn, t, space.count);
        for (let i = 0; i <= count; i++) {
            const color = psFormatColor(this.convertColor(space, evaluate(domain[0] + (domain[1] - domain[0]) * i / count)));
            stops.push({ offset: i / count, color });
        }
        const makeStops = (list) => list.map(({ offset, color, opacity }) => "<stop offset=\"" + psFormat(offset) + "\" stop-color=\"" + color + "\"" + (opacity === undefined ? "" : " stop-opacity=\"0\"") + "/>").join("");
        const add = (element, attributes, list) => {
            const first = extend[0] ? [] : [ { offset: list[0].offset, color: list[0].color, opacity: 0 } ], last = extend[1] ? [] : [ { offset: 1, color: list[list.length - 1].color, opacity: 0 } ];
            return this.define(element, " gradientUnits=\"userSpaceOnUse\" gradientTransform=\"" + psFormatMatrix(matrix) + "\"" + attributes, makeStops(first.concat(list, last)));
        };
        const format = (names, values) => names.map((name, i) => " " + name + "=\"" + Number(values[i].toPrecision(7)) + "\"").join("");
        if (type === 2) {
            return add("linearGradient", format([ "x1", "y1", "x2", "y2" ], coordinates), stops);
        }
        let [ x0, y0, r0, x1, y1, r1 ] = coordinates;
        let list = stops;
        if (r0 > r1) {
            [ x0, y0, r0, x1, y1, r1 ] = [ x1, y1, r1, x0, y0, r0 ];
            extend.reverse();
            list = stops.map(({ offset, color }) => ({ offset: 1 - offset, color })).reverse();
        }
        if (r1 <= 0) {
            return null;
        }
        return add("radialGradient", format([ "fx", "fy", "cx", "cy", "r" ], [ x0, y0, x1, y1, r1 ]), list.map(({ offset, color }) => ({ offset: (r0 + (r1 - r0) * offset) / r1, color })));
    }

    // Functions are either procedures or dictionaries. The input is one number.
    evaluateFunction(fn, x, count = 1) {
        if (fn instanceof PsArray) {
            return this.callFunction(fn, [ x ], count);
        }
        const getList = (key, value) => fn.get(key) instanceof PsArray ? fn.get(key).toList() : value, domain = getList("Domain", [ 0, 1 ]);
        x = Math.max(domain[0], Math.min(domain[1], x));
        switch (fn.get("FunctionType")) {
            case 0: {
                const range = getList("Range", [ 0, 1 ]), size = getList("Size", [ 2 ])[0], bits = fn.get("BitsPerSample"), decode = getList("Decode", range), encode = getList("Encode", [ 0, size - 1 ]), source = fn.get("DataSource"), outputs = range.length / 2;
                if (source instanceof PsFile && !fn.samples) {
                    fn.samples = source.readBytes(Math.ceil(size * outputs * bits / 8)).slice();
                }
                const bytes = fn.samples || source.getBytes(), readSample = (i) => {
                    let value = 0;
                    for (let bit = i * bits; bit < (i + 1) * bits; bit++) {
                        value = value * 2 + (bytes[bit >> 3] >> 7 - (bit & 7) & 1);
                    }
                    return value / (2 ** bits - 1);
                };
                const position = Math.max(0, Math.min(size - 1, encode[0] + (x - domain[0]) / (domain[1] - domain[0]) * (encode[1] - encode[0]))), first = Math.floor(position), next = Math.min(size - 1, first + 1), part = position - first;
                return Array.from({ length: outputs }, (_, i) => decode[i * 2] + (readSample(first * outputs + i) * (1 - part) + readSample(next * outputs + i) * part) * (decode[i * 2 + 1] - decode[i * 2]));
            }
            case 2: {
                const first = getList("C0", [ 0 ]), last = getList("C1", [ 1 ]), t = x ** fn.get("N");
                return first.map((value, i) => value + t * (last[i] - value));
            }
            case 3: {
                const functions = getList("Functions", []), bounds = getList("Bounds", []), encode = getList("Encode", []);
                let i = 0;
                while (i < bounds.length && x >= bounds[i]) {
                    i++;
                }
                const low = i > 0 ? bounds[i - 1] : domain[0], high = i < bounds.length ? bounds[i] : domain[1];
                return this.evaluateFunction(functions[i], encode[i * 2] + (high > low ? (x - low) / (high - low) : 0) * (encode[i * 2 + 1] - encode[i * 2]), count);
            }
            default:
                throw new PsError("undefined", "FunctionType");
        }
    }

    shadeFill(shading) {
        const { state } = this, gradient = this.defineShading(shading, state.matrix), [ left, bottom, right, top ] = this.box;
        if (gradient) {
            const box = shading.get("BBox"), [ x1, y1, x2, y2 ] = box ? box.toList() : [], path = box ? this.getBoxPath(x1, y1, x2 - x1, y2 - y1) : [ "M", left, bottom, "L", right, bottom, "L", right, top, "L", left, top, "Z" ];
            this.addElement("<path d=\"" + glyphToSvg(path, 3) + "\" fill=\"url(#" + gradient + ")\"" + this.getClipAttribute() + "/>");
        }
    }

    // Images

    // Returns the bytes of a source, which is a file, a string, or a procedure that returns strings.
    readImageData(source, size) {
        if (source instanceof PsFile) {
            return source.readBytes(size);
        }
        if (source instanceof PsString) {
            const bytes = source.getBytes(), result = new Uint8Array(size);
            for (let i = 0; bytes.length > 0 && i < size; i++) {
                result[i] = bytes[i % bytes.length];
            }
            return result;
        }
        const ps = this.interpreter, result = new Uint8Array(size);
        for (let position = 0; position < size;) {
            ps.run(source);
            const part = ps.popType(PsString).getBytes();
            if (part.length === 0) {
                break;
            }
            result.set(part.subarray(0, size - position), position);
            position += part.length;
        }
        return result;
    }

    // Reads sources of separate components alternately, because procedures often share a buffer.
    readSeparateData(sources, rowSize, height) {
        const size = rowSize * height, ps = this.interpreter;
        if (sources.every((source) => source instanceof PsFile)) {
            return sources.map((source) => source.readBytes(size));
        }
        const results = sources.map(() => new Uint8Array(size)), positions = sources.map(() => 0);
        for (let isDone = false; !isDone;) {
            isDone = true;
            sources.forEach((source, i) => {
                if (positions[i] < size) {
                    let part;
                    if (source instanceof PsArray) {
                        ps.run(source);
                        part = ps.popType(PsString).getBytes();
                    } else {
                        part = this.readImageData(source, size);
                    }
                    results[i].set(part.subarray(0, size - positions[i]), positions[i]);
                    positions[i] += part.length;
                    isDone = isDone && part.length === 0;
                }
            });
        }
        return results;
    }

    // Returns a function that reads the next sample, for rows that start at whole bytes.
    getSampleReader(bytes, bits) {
        let position = 0, buffer = 0, bitCount = 0;
        const read = () => {
            while (bitCount < bits) {
                buffer = (buffer & 0xFFFF) << 8 | (position < bytes.length ? bytes[position] : 0);
                position++;
                bitCount += 8;
            }
            bitCount -= bits;
            return buffer >> bitCount & (1 << bits) - 1;
        };
        read.skipToByte = () => { bitCount = 0; };
        return read;
    }

    checkImageSize(width, height) {
        if (!(width >= 1 && height >= 1) || width * height > PS_MAX_PIXELS) {
            throw new PsError(width * height > PS_MAX_PIXELS ? "limitcheck" : "rangecheck");
        }
    }

    // matrix: From the coordinates of the page to the ones of the image
    drawMask({ width, height, isInverted, matrix, source }) {
        width = Math.trunc(width);
        height = Math.trunc(height);
        if (width === 0 || height === 0) {
            return;
        }
        this.checkImageSize(width, height);
        const rowSize = width + 7 >> 3, bytes = this.readImageData(source, rowSize * height), toPage = psMultiply(psInvert(matrix), this.state.matrix), flip = isInverted ? 0 : 0xFF;
        const isPainted = (x, y) => (bytes[y * rowSize + (x >> 3)] ^ flip) >> 7 - (x & 7) & 1;
        if (width * height <= PS_MAX_MASK_OUTLINE || this.state.color[0] !== "#") {
            const path = [];
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    if (isPainted(x, y)) {
                        const start = x;
                        while (x < width && isPainted(x, y)) {
                            x++;
                        }
                        path.push("M", start, y, "L", x, y, "L", x, y + 1, "L", start, y + 1, "Z");
                    }
                }
            }
            if (path.length > 0) {
                this.fill(false, transformGlyph(path, toPage));
            }
            return;
        }
        const image = new ImageData(width, height), pixels = new DataView(image.data.buffer), color = (parseInt(this.state.color.substring(1), 16) << 8 | 0xFF) >>> 0;
        for (let y = 0, o = 0; y < height; y++) {
            for (let x = 0; x < width; x++, o += 4) {
                if (isPainted(x, y)) {
                    pixels.setUint32(o, color);
                }
            }
        }
        this.addImage(image, toPage);
    }

    /*
     sources: One for all components, or one for each
     mask: A list of ranges of values that aren't painted, or { width, height, sources, decode } of a bitmap
     */
    drawImage({ width, height, bits, space, decode, matrix, sources, mask }) {
        width = Math.trunc(width);
        height = Math.trunc(height);
        if (width === 0 || height === 0) {
            return;
        }
        this.checkImageSize(width, height);
        const isDirect = space.type === "DeviceRGB" || space.type === "DeviceGray", isPlain = !decode || decode.every((value, i) => value === (space.isIndexed ? i % 2 * (2 ** bits - 1) : i % 2));
        // JPEG images are used as they are if possible, because they are much smaller.
        if (isDirect && isPlain && bits === 8 && !mask && sources[0] instanceof PsFilter) {
            const jpeg = sources[0].takeJpeg(width, height, space.count);
            if (jpeg) {
                this.addImageElement(width, height, "image/jpeg", jpeg, psMultiply(psInvert(matrix), this.state.matrix));
                return;
            }
        }
        const { count } = space, max = 2 ** bits - 1, isSeparate = sources.length > 1, rowSize = Math.ceil(width * (isSeparate ? 1 : count) * bits / 8);
        const data = isSeparate ? this.readSeparateData(sources, rowSize, height) : [ this.readImageData(sources[0], rowSize * height) ];
        const readers = data.map((bytes) => this.getSampleReader(bytes, bits)), image = new ImageData(width, height), pixels = image.data;
        const cache = new Map(), samples = new Array(count), low = decode ? decode.filter((_, i) => i % 2 === 0) : [], range = decode ? low.map((value, i) => (decode[i * 2 + 1] - value) / max) : [];
        for (let y = 0, o = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let key = 0;
                for (let i = 0; i < count; i++) {
                    samples[i] = isSeparate ? readers[i]() : readers[0]();
                    key = key * (max + 1) + samples[i];
                }
                if (isDirect && isPlain && bits === 8) {
                    pixels[o] = samples[0];
                    pixels[o + 1] = samples[count === 3 ? 1 : 0];
                    pixels[o + 2] = samples[count === 3 ? 2 : 0];
                } else {
                    let color = cache.get(key);
                    if (color === undefined) {
                        const values = samples.map((value, i) => decode ? low[i] + value * range[i] : space.isIndexed ? value : value / max), [ r, g, b ] = this.convertColor(space, values).map((value) => Math.round(Math.max(0, Math.min(1, value)) * 255));
                        color = r << 16 | g << 8 | b;
                        if (cache.size > 100000) {
                            cache.clear();
                        }
                        cache.set(key, color);
                    }
                    pixels[o] = color >> 16;
                    pixels[o + 1] = color >> 8;
                    pixels[o + 2] = color;
                }
                pixels[o + 3] = mask instanceof Array && samples.every((value, i) => mask.length === count ? value === mask[i] : value >= mask[i * 2] && value <= mask[i * 2 + 1]) ? 0 : 255;
                o += 4;
            }
            readers.forEach((read) => read.skipToByte());
        }
        if (mask && mask.bytes) {
            const maskRowSize = mask.width + 7 >> 3;
            for (let y = 0, o = 3; y < height; y++) {
                for (let x = 0; x < width; x++, o += 4) {
                    const maskX = Math.floor(x * mask.width / width), maskY = Math.floor(y * mask.height / height), bit = mask.bytes[maskY * maskRowSize + (maskX >> 3)] >> 7 - (maskX & 7) & 1;
                    pixels[o] = bit === (mask.isInverted ? 1 : 0) ? 255 : 0;
                }
            }
        }
        this.addImage(image, psMultiply(psInvert(matrix), this.state.matrix));
    }

    addImage(image, matrix) {
        this.addImageElement(image.width, image.height, "image/bmp", encodeBmpBytes(image), matrix);
    }

    addImageElement(width, height, type, bytes, matrix) {
        const isLarge = Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3])) > 2;
        this.addElement("<g" + this.getClipAttribute() + "><image width=\"" + width + "\" height=\"" + height + "\" preserveAspectRatio=\"none\"" + (isLarge ? " style=\"image-rendering:pixelated\"" : "") + " transform=\"" + psFormatMatrix(matrix)
            + "\" xlink:href=\"data:" + type + ";base64," + btoa(psDecode(bytes)) + "\"/></g>");
    }

    // Fonts

    defineFont(key, font) {
        if (!(font instanceof PsDict)) {
            throw new PsError("invalidfont");
        }
        if (!font.has("FID")) {
            font.set("FID", { type: "fonttype", number: ++this.fontCount });
        }
        this.interpreter.keepForRestore(this.interpreter.fonts);
        this.interpreter.fonts.set(key, font);
        return font;
    }

    findFont(key) {
        const name = String(key), font = this.interpreter.fonts.get(key);
        if (font) {
            return font;
        }
        if (!this.standardFonts.has(name)) {
            this.standardFonts.set(name, this.createStandardFont(name));
        }
        return this.standardFonts.get(name);
    }

    // A font that isn't in the file is replaced by one of the browser.
    createStandardFont(name) {
        const [ , type, family ] = PS_FONT_FAMILIES.find(([ pattern ]) => pattern.test(name)), isBold = /bold|black|heavy|demi/i.test(name), isItalic = /italic|oblique/i.test(name), ps = this.interpreter;
        const widths = type === "Helvetica" ? (isBold ? "HelveticaBold" : "Helvetica") : type === "Times" ? (isBold ? "TimesBold" : isItalic ? "TimesItalic" : "Times") : "";
        const encoding = type === "Symbol" || type === "Dingbats" ? new PsArray(Array.from({ length: 256 }, (_, code) => psName(type.toLowerCase() + code))) : ps.systemDict.get("StandardEncoding");
        const known = PS_FONT_FAMILIES.slice(0, 6).some(([ pattern ]) => pattern.test(name)) || /^Times/i.test(name);
        const baseName = name.replace(/[-,].*$/, "").replace(/['"\\;<>&]/g, "");
        const font = new PsDict([ [ "FontType", 1 ], [ "FontName", psName(name) ], [ "FontMatrix", new PsArray([ 0.001, 0, 0, 0.001, 0, 0 ]) ], [ "Encoding", encoding ], [ "FontBBox", new PsArray([ -200, -250, 1000, 900 ]) ], [ "PaintType", 0 ],
            [ "FontInfo", new PsDict([ [ "FullName", psString(name) ], [ "FamilyName", psString(baseName) ], [ "ItalicAngle", isItalic ? -12 : 0 ], [ "isFixedPitch", type === "Courier" ], [ "UnderlinePosition", -100 ], [ "UnderlineThickness", 50 ] ]) ],
            [ "CharStrings", new PsDict(CFF_STRINGS.map((glyph) => [ glyph, 0 ])) ], [ "Private", new PsDict() ], [ "FID", { type: "fonttype", number: ++this.fontCount } ] ]);
        font.set("ViewerFont", { type: "fonttype", family: (known ? "" : "'" + baseName + "', ") + family, isBold, isItalic, isMonospaced: type === "Courier", widths: widths ? PS_FONT_WIDTHS[widths].split(" ").map(Number) : null });
        return font;
    }

    makeFont(font, matrix) {
        const result = new PsDict(font.map);
        result.set("FontMatrix", new PsArray(psMultiply(font.get("FontMatrix").toList(), matrix)));
        if (!font.has("OriginalFont")) {
            result.set("OriginalFont", font);
        }
        return result;
    }

    // Returns the text for a glyph, for fonts of the browser.
    getLetter(name) {
        const known = PS_GLYPH_LETTERS.get(name), match = /^(symbol|dingbats)(\d+)$/.exec(name), unicode = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))$/.exec(name);
        if (known) {
            return known;
        }
        if (unicode) {
            return String.fromCodePoint(Math.min(0x10FFFF, parseInt(unicode[1] || unicode[2], 16)));
        }
        if (!match) {
            return name.length === 1 ? name : name === ".notdef" ? "" : PS_GLYPH_LETTERS.get(name.replace(/\..*$/, "")) || "";
        }
        const code = Number(match[2]);
        if (match[1] === "symbol") {
            return (code < 0xA0 ? PS_SYMBOL_LETTERS[code - 0x20] : PS_SYMBOL_LETTERS_HIGH[code - 0xA0]) || "";
        }
        if (code < 0x21 || code === 0xF0 || code > 0xFE || (code > 0x7E && code < 0xA1)) {
            return "";
        }
        const special = { 0x25: 0x260E, 0x2A: 0x261B, 0x2B: 0x261E, 0x48: 0x2605, 0x6C: 0x25CF, 0x6E: 0x25A0, 0x73: 0x25B2, 0x74: 0x25BC, 0x75: 0x25C6, 0x77: 0x25D7, 0xA8: 0x2663, 0xA9: 0x2666, 0xAA: 0x2665, 0xAB: 0x2660, 0xD5: 0x2192, 0xD6: 0x2194, 0xD7: 0x2195 };
        return String.fromCodePoint(special[code] || (code < 0x7F ? 0x2701 + code - 0x21 : code < 0xA8 ? 0x2761 + code - 0xA1 : code < 0xB6 ? 0x2460 + code - 0xAC : 0x2776 + code - 0xB6));
    }

    getStandardWidth(font, name, letter) {
        const { widths, isMonospaced } = font;
        if (isMonospaced) {
            return 600;
        }
        // Accents don't change the width of a letter.
        const code = CFF_STRINGS.indexOf(letter.length === 1 && letter > "\u00BF" ? letter.normalize("NFD")[0] : name) + 0x1F, index = widths ? (letter > "\u00BF" && letter.length === 1 ? letter.normalize("NFD").charCodeAt(0) : code) - 0x20 : -1;
        if (widths && index >= 0 && index < widths.length) {
            return widths[index];
        }
        return { emdash: 1000, bullet: 350, ellipsis: 1000, trademark: 980, copyright: 750, registered: 750, AE: 950, OE: 1000, ae: 800, oe: 850, fi: 520, fl: 520, quotedblleft: 400, quotedblright: 400 }[name] || (/^dingbats/.test(name) ? 790 : 550);
    }

    // Returns { commands, width } of a glyph of a Type 1 font, in the coordinates of the font.
    getOutline(font, name) {
        const charstrings = font.get("CharStrings"), key = charstrings.has(name) ? name : ".notdef";
        let cache = this.outlines.get(charstrings);
        if (!cache) {
            cache = new Map();
            this.outlines.set(charstrings, cache);
        }
        const cff = font.get("CffData"), index = charstrings.get(key);
        if (!cache.has(key) && cff) {
            cache.set(key, { commands: cff.font.getPath(index), width: [ cff.font.getWidth(index), 0 ] });
        } else if (!cache.has(key) && font.get("sfnts") instanceof PsArray) {
            cache.font = cache.font || this.readTrueType(font.get("sfnts").toList());
            const { glyphs, advances, scale } = cache.font;
            cache.set(key, { commands: transformGlyph(glyphs.getPath(index), [ scale, 0, 0, scale, 0, 0 ]), width: [ (advances[Math.min(index, advances.length - 1)] || 0) * scale, 0 ] });
        } else if (!cache.has(key)) {
            const properties = font.get("Private") || new PsDict(), skip = properties.has("lenIV") ? properties.get("lenIV") : 4, path = new GlyphPath();
            const decrypt = (value) => value instanceof PsString ? (skip < 0 ? value.getBytes() : decryptType1(value.getBytes(), 4330, skip)) : null, routines = properties.get("Subrs") instanceof PsArray ? properties.get("Subrs") : null;
            // Only the routines that are used are decrypted.
            const decrypted = new Proxy([], { get: (target, i) => routines && Number(i) >= 0 && Number(i) < routines.length ? target[i] = target[i] || decrypt(routines.get(Number(i))) : undefined });
            const { width } = runType1Charstring(decrypt(charstrings.get(key)), decrypted, path, (code) => decrypt(charstrings.get(STANDARD_ENCODING[code])));
            cache.set(key, { commands: path.commands, width });
        }
        return cache.get(key);
    }

    // The file of a TrueType font is divided into strings, which can have an extra byte at the end.
    readTrueType(parts) {
        const reader = new DataReader(psJoin(parts.map((part) => part.getBytes().subarray(0, part.length & ~1)))), tables = {};
        for (let i = 0; i < reader.ushortBeAt(4); i++) {
            const entry = 12 + i * 16;
            tables[reader.getAsciiStringAt(entry, 4)] = reader.subReader(reader.uintBeAt(entry + 8), reader.uintBeAt(entry + 12));
        }
        const { head, loca, glyf, hhea, hmtx } = tables;
        if (!head || !loca || !glyf) {
            throw new PsError("invalidfont");
        }
        const isLong = head.ushortBeAt(50) === 1, offsets = [], advances = [], count = hhea && hmtx ? hhea.ushortBeAt(34) : 0;
        for (let i = 0; i < loca.length() / (isLong ? 4 : 2); i++) {
            offsets.push(isLong ? loca.uintBeAt(i * 4) : loca.ushortBeAt(i * 2) * 2);
        }
        for (let i = 0; i < count; i++) {
            advances.push(hmtx.ushortBeAt(i * 4));
        }
        return { glyphs: new TrueTypeGlyphs(glyf, offsets), advances, scale: 1 / (head.ushortBeAt(18) || 1000) };
    }

    // Defines a font in the Compact Font Format.
    defineCffFont(name, bytes) {
        const cff = new CffFont(new DataReader(bytes)), charstrings = new PsDict();
        for (let i = 0; i < cff.count; i++) {
            charstrings.set(cff.getGlyphName(i) || "glyph" + i, i);
        }
        this.defineFont(name, new PsDict([ [ "FontType", 2 ], [ "FontName", psName(name) ], [ "FontMatrix", new PsArray([ 0.001, 0, 0, 0.001, 0, 0 ]) ], [ "Encoding", this.interpreter.systemDict.get("StandardEncoding") ],
            [ "FontBBox", new PsArray([ 0, 0, 0, 0 ]) ], [ "PaintType", 0 ], [ "FontInfo", new PsDict() ], [ "Private", new PsDict() ], [ "CharStrings", charstrings ], [ "CffData", { type: "fonttype", font: cff } ] ]));
    }

    /*
     Draws the characters of a string.
     adjust(i, code): Returns how much is added to the position after a character.
     mode: "show", "width" or "path"
     Returns the sum of the widths.
     */
    showText(text, mode, adjust, glyphName) {
        const { state } = this, { font } = state;
        if (!font) {
            throw new PsError("invalidfont");
        }
        if (mode !== "width" && !state.current) {
            throw new PsError("nocurrentpoint");
        }
        const codes = glyphName === undefined ? Array.from(text instanceof PsString ? text.getBytes() : [ text ]) : [ -1 ], fontType = font.get("FontType"), fontMatrix = font.get("FontMatrix").toList(), standard = font.get("ViewerFont"), encoding = font.get("Encoding");
        if (fontType === 0) {
            return this.showCompositeText(text, mode, adjust);
        }
        let x = 0, y = 0;
        // Positions are relative to the start, in the coordinates of the user.
        const origin = mode === "width" ? null : psApply(psInvert(state.matrix), ...state.current), letters = [], positions = [], outline = [];
        codes.forEach((code, i) => {
            const nameObject = glyphName === undefined ? encoding instanceof PsArray && code < encoding.length ? encoding.get(code) : null : psName(glyphName), name = nameObject instanceof PsName ? nameObject.name : ".notdef";
            let width = [ 0, 0 ];
            if (standard) {
                const letter = this.getLetter(name);
                width = letter || name === "space" ? [ this.getStandardWidth(standard, name, letter), 0 ] : [ 0, 0 ];
                if (letter) {
                    letters.push(letter);
                    positions.push([ x, y ]);
                }
            } else if (font.get("CharStrings") instanceof PsDict && fontType !== 3) {
                const glyph = this.getOutline(font, name);
                width = glyph.width;
                if (mode !== "width") {
                    outline.push(...transformGlyph(glyph.commands, psMultiply(psMultiply(fontMatrix, [ 1, 0, 0, 1, origin[0] + x, origin[1] + y ]), state.matrix)));
                }
            } else {
                width = this.showProcedureGlyph(font, fontMatrix, code, nameObject || psName(name), mode, origin ? [ origin[0] + x, origin[1] + y ] : [ 0, 0 ]);
            }
            const metrics = font.get("Metrics"), metric = metrics instanceof PsDict ? metrics.get(name) : undefined;
            if (typeof metric === "number") {
                width = [ metric, 0 ];
            } else if (metric instanceof PsArray) {
                width = metric.length === 2 ? [ metric.get(1), 0 ] : [ metric.get(2), metric.get(3) ];
            }
            x += width[0] * fontMatrix[0] + width[1] * fontMatrix[2];
            y += width[0] * fontMatrix[1] + width[1] * fontMatrix[3];
            if (adjust) {
                const [ dx, dy, isAbsolute ] = adjust(i, code);
                if (isAbsolute) {
                    x += dx - (width[0] * fontMatrix[0] + width[1] * fontMatrix[2]);
                    y += dy - (width[0] * fontMatrix[1] + width[1] * fontMatrix[3]);
                } else {
                    x += dx;
                    y += dy;
                }
            }
        });
        if (mode === "width") {
            return [ x, y ];
        }
        if (letters.length > 0) {
            this.addText(standard, letters, positions, fontMatrix, origin, mode);
        }
        if (outline.length > 0) {
            if (mode === "path") {
                state.path.push(...outline);
            } else if (font.get("PaintType") === 2) {
                this.stroke(outline);
            } else {
                this.fill(false, outline);
            }
        }
        const end = psApply(state.matrix, origin[0] + x, origin[1] + y);
        if (mode === "path") {
            state.path.push("M", ...end);
        } else {
            state.path = [ "M", ...end ];
        }
        state.current = state.start = end;
        return [ x, y ];
    }

    // Fonts that consist of others. Only the ones where the first byte selects the font are supported.
    showCompositeText(text, mode, adjust) {
        const { state } = this, { font } = state, bytes = text.getBytes(), type = font.get("FMapType"), encoding = font.get("Encoding"), fonts = font.get("FDepVector"), escape = font.has("EscChar") ? font.get("EscChar") : 255;
        const parts = [], sum = [ 0, 0 ];
        let selected = 0;
        for (let i = 0; i < bytes.length;) {
            let code = bytes[i++];
            if (type === 2 || type === 4) {
                const second = bytes[i++] || 0;
                selected = type === 2 ? code : code >> 7;
                code = type === 2 ? second : (code & 127) << 8 | second;
            } else if (type === 3 || type === 7) {
                if (code === escape) {
                    selected = bytes[i++] || 0;
                    continue;
                }
            }
            parts.push([ selected, code ]);
        }
        try {
            for (const [ number, code ] of parts) {
                const child = fonts.get(encoding.get(number));
                state.font = this.makeFont(child, font.get("FontMatrix").toList());
                const [ x, y ] = this.showText(new PsString(Uint8Array.of(code)), mode, adjust);
                sum[0] += x;
                sum[1] += y;
            }
        } finally {
            state.font = font;
        }
        return sum;
    }

    // Glyphs of Type 3 fonts are drawn by a procedure. Returns the width of the glyph.
    showProcedureGlyph(font, fontMatrix, code, name, mode, [ x, y ]) {
        const ps = this.interpreter, { elements, state: outerState, colorLocks: locks } = this, depth = this.states.length;
        // The procedure can't leave its own state.
        this.save(true);
        this.glyphWidth = [ 0, 0 ];
        try {
            this.state.matrix = psMultiply(psMultiply(fontMatrix, [ 1, 0, 0, 1, x, y ]), this.state.matrix);
            this.newPath();
            if (mode !== "show") {
                this.elements = [];
            }
            ps.push(font);
            if (font.has("BuildGlyph")) {
                ps.push(name);
                ps.run(font.get("BuildGlyph"));
            } else if (font.has("BuildChar")) {
                ps.push(Math.max(0, code));
                ps.run(font.get("BuildChar"));
            } else {
                throw new PsError("invalidfont");
            }
            return this.glyphWidth;
        } finally {
            this.elements = elements;
            this.colorLocks = locks;
            this.states.length = depth;
            this.state = outerState;
        }
    }

    // Draws text with a font of the browser.
    addText(font, letters, positions, fontMatrix, origin, mode) {
        const { state } = this, size = 1000, matrix = psMultiply(psMultiply(fontMatrix, [ 1, 0, 0, 1, ...origin ]), state.matrix), toFont = psInvert(fontMatrix);
        const places = positions.map(([ x, y ]) => psApply([ toFont[0], toFont[1], toFont[2], toFont[3], 0, 0 ], x, y)), hasY = places.some(([ , y ]) => Math.abs(y) > 0.5);
        const element = "<text xml:space=\"preserve\" font-family=\"" + font.family + "\" font-size=\"" + size + "\"" + (font.isBold ? " font-weight=\"bold\"" : "") + (font.isItalic ? " font-style=\"italic\"" : "")
            + " x=\"" + places.map(([ x ]) => psFormat(x)).join(" ") + "\"" + (hasY ? " y=\"" + places.map(([ , y ]) => psFormat(-y)).join(" ") + "\"" : "") + " transform=\"" + psFormatMatrix(psMultiply([ 1, 0, 0, -1, 0, 0 ], matrix)) + "\"";
        const text = ">" + psEscape(letters.join("")) + "</text>";
        if (mode === "path") {
            const end = psApply(toFont.slice(0, 4).concat(0, 0), ...positions[positions.length - 1])[0] + 600, corners = [ [ 0, -200 ], [ end, -200 ], [ end, 720 ], [ 0, 720 ] ].map(([ x, y ]) => psApply(matrix, x, y));
            state.texts = state.texts.concat({ element, text, box: corners.flatMap((point) => [ "L", ...point ]) });
            return;
        }
        this.addElement("<g" + this.getClipAttribute() + ">" + element + " fill=\"" + state.color + "\"" + text + "</g>");
    }
}

function psMatrixArgument(ps) {
    return ps.peek() instanceof PsArray ? ps.pop() : null;
}

// Changes the current matrix, or fills an array that is given to the operator.
function psMatrixOperator(count, getMatrix) {
    return (ps) => {
        const target = psMatrixArgument(ps), matrix = getMatrix(...ps.popNumbers(count));
        if (target) {
            psSetMatrix(target, matrix);
            ps.push(target);
        } else {
            ps.graphics.state.matrix = psMultiply(matrix, ps.graphics.state.matrix);
        }
    };
}

function psSetMatrix(target, matrix) {
    if (target.length !== 6) {
        throw new PsError("rangecheck");
    }
    matrix.forEach((value, i) => target.items[target.offset + i] = value);
}

function psTransformOperator(isInverse, isDistance) {
    return (ps) => {
        const argument = psMatrixArgument(ps), [ x, y ] = ps.popNumbers(2), matrix = argument ? argument.toList() : ps.graphics.state.matrix, used = isInverse ? psInvert(matrix) : matrix;
        const result = psApply(isDistance ? used.slice(0, 4).concat(0, 0) : used, x, y);
        ps.push(result[0]);
        ps.push(result[1]);
    };
}

function psGetPoint(ps, isRelative) {
    const { state } = ps.graphics, [ x, y ] = ps.popNumbers(2);
    if (!isRelative) {
        return psApply(state.matrix, x, y);
    }
    if (!state.current) {
        throw new PsError("nocurrentpoint");
    }
    const [ dx, dy ] = psApply(state.matrix.slice(0, 4).concat(0, 0), x, y);
    return [ state.current[0] + dx, state.current[1] + dy ];
}

function psSetting(name) {
    return (ps) => { ps.graphics.state[name] = ps.popNumber(); };
}

function psGetSetting(name) {
    return (ps) => ps.push(ps.graphics.state[name]);
}

// Settings that have no effect here
function psKeep(name, count = 1) {
    return (ps) => { ps.graphics.state.settings[name] = Array.from({ length: count }, () => ps.pop()).reverse(); };
}

function psGetKept(name, ...values) {
    return (ps) => (ps.graphics.state.settings[name] || values).forEach((value) => ps.push(value));
}

function psColorOperator(type, count) {
    return (ps) => ps.graphics.setColor({ type, count }, ps.popNumbers(count).map((value) => Math.max(0, Math.min(1, value))));
}

function psGetColor(type) {
    return (ps) => {
        const { space, values, color } = ps.graphics.state;
        if (space.type === type) {
            values.forEach((value) => ps.push(value));
            return;
        }
        const [ r, g, b ] = color[0] === "#" ? [ 1, 3, 5 ].map((i) => parseInt(color.substring(i, i + 2), 16) / 255) : [ 0, 0, 0 ], black = 1 - Math.max(r, g, b);
        if (type === "DeviceGray") {
            ps.push(0.3 * r + 0.59 * g + 0.11 * b);
        } else if (type === "DeviceRGB") {
            [ r, g, b ].forEach((value) => ps.push(value));
        } else if (space.type === "DeviceGray") {
            [ 0, 0, 0, 1 - values[0] ].forEach((value) => ps.push(value));
        } else {
            [ 1 - r - black, 1 - g - black, 1 - b - black, black ].forEach((value) => ps.push(value));
        }
    };
}

function psHsbToRgb(h, s, v) {
    const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
    return [ [ v, t, p ], [ q, v, p ], [ p, v, t ], [ p, q, v ], [ t, p, v ], [ v, p, q ] ][(i % 6 + 6) % 6];
}

// The operands of rectfill and similar operators: four numbers, or a list of them
function psGetBoxes(ps) {
    const list = typeof ps.peek() === "number" ? ps.popNumbers(4) : ps.popList(), result = [];
    for (let i = 0; i + 3 < list.length; i += 4) {
        result.push(ps.graphics.getBoxPath(list[i], list[i + 1], list[i + 2], list[i + 3]));
    }
    return result;
}

// Returns the settings from the dictionary of an image.
function psParseImage(ps, dictionary, space) {
    const source = dictionary.get("DataSource"), isMultiple = dictionary.get("MultipleDataSources") === true;
    return {
        width: dictionary.get("Width"), height: dictionary.get("Height"), bits: dictionary.get("BitsPerComponent") || 1, space,
        decode: dictionary.get("Decode") instanceof PsArray ? dictionary.get("Decode").toList() : null, matrix: dictionary.get("ImageMatrix").toList(), sources: isMultiple ? source.toList() : [ source ]
    };
}

function psDrawImageDictionary(ps, dictionary) {
    const { graphics } = ps, { space } = graphics.state, type = dictionary.get("ImageType");
    if (type === 3) {
        const inner = psParseImage(ps, dictionary.get("DataDict"), space), maskDictionary = dictionary.get("MaskDict"), mask = psParseImage(ps, maskDictionary, { type: "DeviceGray", count: 1 });
        const isInverted = !!mask.decode && mask.decode[0] === 1, maskRowSize = mask.width + 7 >> 3;
        const settings = { width: mask.width, height: mask.height, isInverted, bytes: null };
        if (dictionary.get("InterleaveType") === 3) {
            settings.bytes = graphics.readImageData(mask.sources[0], maskRowSize * mask.height).slice();
        } else {
            graphics.warnings.add("The mask of an image isn't supported.");
        }
        graphics.drawImage(Object.assign(inner, { mask: settings.bytes ? settings : null }));
        return;
    }
    const settings = psParseImage(ps, dictionary, space), maskColor = dictionary.get("MaskColor");
    graphics.drawImage(Object.assign(settings, { mask: type === 4 && maskColor ? (maskColor instanceof PsArray ? maskColor.toList() : [ maskColor ]) : null }));
}

const PS_GRAPHICS_OPERATORS = {
    // States
    gsave: (ps) => ps.graphics.save(),
    grestore: (ps) => ps.graphics.restore(),
    grestoreall: (ps) => {
        const { graphics } = ps;
        while (graphics.states.length > 0 && !graphics.state.isSaved) {
            graphics.restore();
        }
        graphics.restore();
    },
    initgraphics: (ps) => ps.graphics.initialize(),
    gstate: (ps) => ps.push(new PsStateObject(ps.graphics.state.clone())),
    currentgstate: (ps) => {
        ps.peek().copyFrom({ state: ps.graphics.state });
    },
    setgstate: (ps) => {
        const { isSaved } = ps.graphics.state;
        ps.graphics.state = Object.assign(ps.pop().state.clone(), { isSaved });
    },
    setlinewidth: (ps) => { ps.graphics.state.lineWidth = Math.abs(ps.popNumber()); },
    currentlinewidth: psGetSetting("lineWidth"),
    setlinecap: psSetting("lineCap"),
    currentlinecap: psGetSetting("lineCap"),
    setlinejoin: psSetting("lineJoin"),
    currentlinejoin: psGetSetting("lineJoin"),
    setmiterlimit: psSetting("miterLimit"),
    currentmiterlimit: psGetSetting("miterLimit"),
    setflat: psSetting("flatness"),
    currentflat: psGetSetting("flatness"),
    setdash: (ps) => {
        const offset = ps.popNumber();
        ps.graphics.state.dash = [ ps.popList(), offset ];
    },
    currentdash: (ps) => {
        const [ list, offset ] = ps.graphics.state.dash;
        ps.push(new PsArray(list.slice()));
        ps.push(offset);
    },
    setstrokeadjust: psKeep("strokeAdjust"),
    currentstrokeadjust: psGetKept("strokeAdjust", false),
    setoverprint: psKeep("overprint"),
    currentoverprint: psGetKept("overprint", false),
    setsmoothness: psKeep("smoothness"),
    currentsmoothness: psGetKept("smoothness", 0.02),

    // Matrices
    matrix: (ps) => ps.push(new PsArray(PS_IDENTITY.slice())),
    identmatrix: (ps) => psSetMatrix(ps.peek(), PS_IDENTITY),
    defaultmatrix: (ps) => psSetMatrix(ps.peek(), PS_IDENTITY),
    initmatrix: (ps) => { ps.graphics.state.matrix = PS_IDENTITY; },
    currentmatrix: (ps) => psSetMatrix(ps.peek(), ps.graphics.state.matrix),
    setmatrix: (ps) => { ps.graphics.state.matrix = ps.popList(6); },
    translate: psMatrixOperator(2, (x, y) => [ 1, 0, 0, 1, x, y ]),
    scale: psMatrixOperator(2, (x, y) => [ x, 0, 0, y, 0, 0 ]),
    rotate: psMatrixOperator(1, (angle) => {
        const cosine = Math.cos(angle * PS_DEGREES), sine = Math.sin(angle * PS_DEGREES);
        return angle % 90 === 0 ? [ cosine, sine, -sine, cosine, 0, 0 ].map(Math.round) : [ cosine, sine, -sine, cosine, 0, 0 ];
    }),
    concat: (ps) => { ps.graphics.state.matrix = psMultiply(ps.popList(6), ps.graphics.state.matrix); },
    concatmatrix: (ps) => {
        const target = ps.popType(PsArray), b = ps.popList(6), a = ps.popList(6);
        psSetMatrix(target, psMultiply(a, b));
        ps.push(target);
    },
    invertmatrix: (ps) => {
        const target = ps.popType(PsArray);
        psSetMatrix(target, psInvert(ps.popList(6)));
        ps.push(target);
    },
    transform: psTransformOperator(false, false),
    dtransform: psTransformOperator(false, true),
    itransform: psTransformOperator(true, false),
    idtransform: psTransformOperator(true, true),

    // Paths
    newpath: (ps) => ps.graphics.newPath(),
    currentpoint: (ps) => {
        const { current, matrix } = ps.graphics.state;
        if (!current) {
            throw new PsError("nocurrentpoint");
        }
        psApply(psInvert(matrix), ...current).forEach((value) => ps.push(value));
    },
    moveto: (ps) => ps.graphics.moveTo(psGetPoint(ps)),
    rmoveto: (ps) => ps.graphics.moveTo(psGetPoint(ps, true)),
    lineto: (ps) => ps.graphics.lineTo(psGetPoint(ps)),
    rlineto: (ps) => ps.graphics.lineTo(psGetPoint(ps, true)),
    curveto: (ps) => {
        const third = psGetPoint(ps), second = psGetPoint(ps), first = psGetPoint(ps);
        ps.graphics.curveTo(first, second, third);
    },
    rcurveto: (ps) => {
        const third = psGetPoint(ps, true), second = psGetPoint(ps, true), first = psGetPoint(ps, true);
        ps.graphics.curveTo(first, second, third);
    },
    arc: (ps) => ps.graphics.addArc(...ps.popNumbers(5), false),
    arcn: (ps) => ps.graphics.addArc(...ps.popNumbers(5), true),
    arct: (ps) => { ps.graphics.addCorner(...ps.popNumbers(5)); },
    arcto: (ps) => ps.graphics.addCorner(...ps.popNumbers(5)).forEach((value) => ps.push(value)),
    closepath: (ps) => ps.graphics.closePath(),
    flattenpath: (ps) => ps.graphics.flatten(),
    reversepath: (ps) => ps.graphics.reverse(),
    strokepath: (ps) => { ps.graphics.state.isOutline = true; },
    clippath: (ps) => {
        const { graphics } = ps, { clip } = graphics.state, [ left, bottom, right, top ] = graphics.box;
        graphics.newPath();
        graphics.state.path = clip ? clip.path.slice() : [ "M", left, bottom, "L", right, bottom, "L", right, top, "L", left, top, "Z" ];
        graphics.state.current = graphics.state.start = [ graphics.state.path[1], graphics.state.path[2] ];
    },
    pathbbox: (ps) => {
        const { graphics } = ps, { path, matrix, current } = graphics.state;
        if (!current) {
            throw new PsError("nocurrentpoint");
        }
        const { texts } = graphics.state, whole = texts.length > 0 ? path.concat(...texts.map(({ box }) => box)) : path;
        graphics.getBounds(transformGlyph(whole, psInvert(matrix))).forEach((value) => ps.push(value));
    },
    setbbox: psIgnore(4),
    pathforall: (ps) => {
        const close = ps.pop(), curve = ps.pop(), line = ps.pop(), move = ps.pop(), { path, matrix } = ps.graphics.state, list = transformGlyph(path, psInvert(matrix));
        let i = 0, procedure = null;
        const next = new PsOperator("pathforall", () => ps.run(procedure));
        ps.loop(next, () => {
            if (i >= list.length) {
                return false;
            }
            const command = list[i++], count = command === "Z" ? 0 : command === "C" ? 6 : 2;
            list.slice(i, i + count).forEach((value) => ps.push(value));
            i += count;
            procedure = command === "M" ? move : command === "L" ? line : command === "C" ? curve : close;
            return true;
        });
    },
    initclip: (ps) => { ps.graphics.state.clip = null; },
    clip: (ps) => ps.graphics.clip(false),
    eoclip: (ps) => ps.graphics.clip(true),
    rectclip: (ps) => {
        ps.graphics.clip(false, psGetBoxes(ps).flat());
        ps.graphics.newPath();
    },
    clipsave: () => {},
    cliprestore: () => {},
    inufill: (ps) => {
        ps.size -= 3;
        ps.push(false);
    },
    infill: (ps) => {
        ps.size -= 2;
        ps.push(false);
    },

    // Drawing
    fill: (ps) => {
        ps.graphics.fill(false);
        ps.graphics.newPath();
    },
    eofill: (ps) => {
        ps.graphics.fill(true);
        ps.graphics.newPath();
    },
    stroke: (ps) => {
        ps.graphics.stroke();
        ps.graphics.newPath();
    },
    rectfill: (ps) => ps.graphics.fill(false, psGetBoxes(ps).flat()),
    rectstroke: (ps) => {
        if (ps.peek() instanceof PsArray && ps.peek().length === 6 && typeof ps.peek(1) === "number") {
            ps.pop();
        }
        ps.graphics.stroke(psGetBoxes(ps).flat());
    },
    shfill: (ps) => ps.graphics.shadeFill(ps.popType(PsDict)),
    showpage: (ps) => ps.graphics.showPage(),
    copypage: () => {},
    erasepage: () => {},

    // Colors
    setgray: psColorOperator("DeviceGray", 1),
    setrgbcolor: psColorOperator("DeviceRGB", 3),
    setcmykcolor: psColorOperator("DeviceCMYK", 4),
    sethsbcolor: (ps) => ps.graphics.setColor({ type: "DeviceRGB", count: 3 }, psHsbToRgb(...ps.popNumbers(3))),
    currentgray: psGetColor("DeviceGray"),
    currentrgbcolor: psGetColor("DeviceRGB"),
    currentcmykcolor: psGetColor("DeviceCMYK"),
    currenthsbcolor: (ps) => {
        psGetColor("DeviceRGB")(ps);
        const [ r, g, b ] = ps.popNumbers(3), max = Math.max(r, g, b), range = max - Math.min(r, g, b);
        const hue = range === 0 ? 0 : max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
        [ hue / 6, max === 0 ? 0 : range / max, max ].forEach((value) => ps.push(value));
    },
    setcolorspace: (ps) => {
        const value = ps.pop(), { graphics } = ps, space = graphics.parseColorSpace(value);
        space.object = value instanceof PsArray ? value : new PsArray([ value ]);
        if (space.type === "Pattern") {
            graphics.state.space = space;
        } else {
            graphics.setColor(space, new Array(space.count).fill(space.type === "Separation" ? 1 : 0).map((zero, i) => space.type === "DeviceCMYK" && i === 3 ? 1 : zero));
        }
    },
    currentcolorspace: (ps) => {
        const { space } = ps.graphics.state;
        ps.push(space.object || new PsArray([ psName(space.type) ]));
    },
    setcolor: (ps) => {
        const { graphics } = ps, { space } = graphics.state;
        if (space.type === "Pattern") {
            const pattern = ps.popType(PsDict), values = space.base && pattern.get("PaintType") === 2 ? ps.popNumbers(space.base.count) : [];
            graphics.setPattern(pattern, values);
        } else {
            graphics.setColor(space, ps.popNumbers(space.count));
        }
    },
    currentcolor: (ps) => {
        const { space, values, pattern } = ps.graphics.state;
        if (space.type === "Pattern") {
            ps.push(pattern || null);
        } else {
            values.forEach((value) => ps.push(value));
        }
    },
    makepattern: (ps) => {
        const matrix = ps.popList(6);
        ps.push(ps.graphics.makePattern(ps.popType(PsDict), matrix));
    },
    setpattern: (ps) => {
        const pattern = ps.popType(PsDict), { graphics } = ps, { space } = graphics.state;
        const values = pattern.get("PaintType") === 2 && space.type !== "Pattern" ? ps.popNumbers(space.count) : [];
        if (space.type !== "Pattern") {
            graphics.state.space = { type: "Pattern", count: 0, base: space };
        }
        graphics.setPattern(pattern, values);
    },
    settransfer: psKeep("transfer"),
    currenttransfer: psGetKept("transfer", new PsArray([], true)),
    setcolortransfer: psKeep("colorTransfer", 4),
    currentcolortransfer: psGetKept("colorTransfer", ...[ 0, 0, 0, 0 ].map(() => new PsArray([], true))),
    setblackgeneration: psKeep("blackGeneration"),
    currentblackgeneration: psGetKept("blackGeneration", new PsArray([], true)),
    setundercolorremoval: psKeep("undercolorRemoval"),
    currentundercolorremoval: psGetKept("undercolorRemoval", new PsArray([], true)),
    setscreen: psKeep("screen", 3),
    currentscreen: psGetKept("screen", 60, 45, new PsArray([], true)),
    setcolorscreen: psKeep("colorScreen", 12),
    currentcolorscreen: psGetKept("colorScreen", ...[ 0, 0, 0, 0 ].flatMap(() => [ 60, 45, new PsArray([], true) ])),
    sethalftone: psKeep("halftone"),
    currenthalftone: psGetKept("halftone", new PsDict([ [ "HalftoneType", 1 ], [ "Frequency", 60 ], [ "Angle", 45 ], [ "SpotFunction", new PsArray([], true) ] ])),
    sethalftonephase: psKeep("halftonePhase", 2),
    currenthalftonephase: psGetKept("halftonePhase", 0, 0),
    setcolorrendering: psKeep("colorRendering"),
    currentcolorrendering: psGetKept("colorRendering", new PsDict([ [ "ColorRenderingType", 1 ] ])),

    // Images
    image: (ps) => {
        if (ps.peek() instanceof PsDict) {
            psDrawImageDictionary(ps, ps.pop());
            return;
        }
        const source = ps.pop(), matrix = ps.popList(6), [ width, height, bits ] = ps.popNumbers(3);
        ps.graphics.drawImage({ width, height, bits, matrix, space: { type: "DeviceGray", count: 1 }, decode: null, sources: [ source ] });
    },
    colorimage: (ps) => {
        const count = ps.popNumber(), isMultiple = ps.pop() === true, sources = Array.from({ length: isMultiple ? count : 1 }, () => ps.pop()).reverse(), matrix = ps.popList(6), [ width, height, bits ] = ps.popNumbers(3);
        ps.graphics.drawImage({ width, height, bits, matrix, space: { type: count === 1 ? "DeviceGray" : count === 3 ? "DeviceRGB" : "DeviceCMYK", count }, decode: null, sources });
    },
    imagemask: (ps) => {
        if (ps.peek() instanceof PsDict) {
            const dictionary = ps.pop(), decode = dictionary.get("Decode");
            ps.graphics.drawMask({ width: dictionary.get("Width"), height: dictionary.get("Height"), isInverted: decode instanceof PsArray && decode.get(0) === 1, matrix: dictionary.get("ImageMatrix").toList(), source: dictionary.get("DataSource") });
            return;
        }
        const source = ps.pop(), matrix = ps.popList(6), isInverted = ps.pop() === true, [ width, height ] = ps.popNumbers(2);
        ps.graphics.drawMask({ width, height, isInverted, matrix, source });
    },

    // Fonts
    findfont: (ps) => ps.push(ps.graphics.findFont(ps.popKey())),
    definefont: (ps) => {
        const font = ps.popType(PsDict);
        ps.push(ps.graphics.defineFont(ps.popKey(), font));
    },
    undefinefont: (ps) => { ps.fonts.map.delete(ps.popKey()); },
    scalefont: (ps) => {
        const size = ps.popNumber();
        ps.push(ps.graphics.makeFont(ps.popType(PsDict), [ size, 0, 0, size, 0, 0 ]));
    },
    makefont: (ps) => {
        const matrix = ps.popList(6);
        ps.push(ps.graphics.makeFont(ps.popType(PsDict), matrix));
    },
    setfont: (ps) => { ps.graphics.state.font = ps.popType(PsDict); },
    selectfont: (ps) => {
        const size = ps.pop(), font = ps.graphics.findFont(ps.popKey());
        ps.graphics.state.font = ps.graphics.makeFont(font, size instanceof PsArray ? size.toList() : [ size, 0, 0, size, 0, 0 ]);
    },
    currentfont: (ps) => ps.push(ps.graphics.state.font || ps.graphics.findFont("Courier")),
    rootfont: (ps) => ps.push(ps.graphics.state.font || ps.graphics.findFont("Courier")),
    show: (ps) => { ps.graphics.showText(ps.popType(PsString), "show"); },
    ashow: (ps) => {
        const text = ps.popType(PsString), extra = ps.popNumbers(2);
        ps.graphics.showText(text, "show", () => extra);
    },
    widthshow: (ps) => {
        const text = ps.popType(PsString), [ x, y, character ] = ps.popNumbers(3);
        ps.graphics.showText(text, "show", (i, code) => code === character ? [ x, y ] : [ 0, 0 ]);
    },
    awidthshow: (ps) => {
        const text = ps.popType(PsString), [ x, y, character, extraX, extraY ] = ps.popNumbers(5);
        ps.graphics.showText(text, "show", (i, code) => code === character ? [ x + extraX, y + extraY ] : [ extraX, extraY ]);
    },
    xshow: (ps) => {
        const list = ps.popList();
        ps.graphics.showText(ps.popType(PsString), "show", (i) => [ list[i] || 0, 0, true ]);
    },
    yshow: (ps) => {
        const list = ps.popList();
        ps.graphics.showText(ps.popType(PsString), "show", (i) => [ 0, list[i] || 0, true ]);
    },
    xyshow: (ps) => {
        const list = ps.popList();
        ps.graphics.showText(ps.popType(PsString), "show", (i) => [ list[i * 2] || 0, list[i * 2 + 1] || 0, true ]);
    },
    kshow: (ps) => {
        const bytes = ps.popType(PsString).getBytes().slice(), procedure = ps.pop();
        bytes.forEach((byte, i) => {
            ps.graphics.showText(new PsString(Uint8Array.of(byte)), "show");
            if (i + 1 < bytes.length) {
                ps.push(byte);
                ps.push(bytes[i + 1]);
                ps.run(procedure);
            }
        });
    },
    cshow: (ps) => {
        const text = ps.popType(PsString), procedure = ps.pop();
        for (const byte of text.getBytes().slice()) {
            const [ x, y ] = ps.graphics.showText(new PsString(Uint8Array.of(byte)), "width");
            [ byte, x, y ].forEach((value) => ps.push(value));
            ps.run(procedure);
        }
    },
    glyphshow: (ps) => { ps.graphics.showText(null, "show", undefined, String(ps.popKey())); },
    stringwidth: (ps) => ps.graphics.showText(ps.popType(PsString), "width").forEach((value) => ps.push(value)),
    charpath: (ps) => {
        ps.pop();
        ps.graphics.showText(ps.popType(PsString), "path");
    },
    setcharwidth: (ps) => { ps.graphics.glyphWidth = ps.popNumbers(2); },
    setcachedevice: (ps) => {
        ps.graphics.glyphWidth = ps.popNumbers(6).slice(0, 2);
        // The glyph has the color of the text.
        ps.graphics.colorLocks++;
    },
    setcachedevice2: (ps) => {
        ps.graphics.glyphWidth = ps.popNumbers(10).slice(0, 2);
        ps.graphics.colorLocks++;
    },
    setcachelimit: psIgnore(1),
    setcacheparams: (ps) => PS_OPERATORS.cleartomark(ps),
    currentcacheparams: psConstant(PS_MARK, 0, 1000, 10000),
    cachestatus: psConstant(0, 100000, 0, 1000, 0, 10000, 1000),
    execform: (ps) => {
        const form = ps.popType(PsDict), { graphics } = ps;
        graphics.save();
        graphics.state.matrix = psMultiply(form.get("Matrix").toList(), graphics.state.matrix);
        const [ x1, y1, x2, y2 ] = form.get("BBox").toList();
        graphics.clip(false, graphics.getBoxPath(x1, y1, x2 - x1, y2 - y1));
        graphics.newPath();
        ps.push(form);
        ps.run(form.get("PaintProc"));
        graphics.restore();
    },

    // The page
    setpagedevice: (ps) => {
        const settings = ps.popType(PsDict), { graphics } = ps, size = settings.get("PageSize");
        settings.map.forEach((value, key) => graphics.pageDevice.set(key, value));
        if (size instanceof PsArray && size.length === 2 && size.get(0) > 0 && size.get(1) > 0 && !graphics.isFixedSize) {
            graphics.box = [ 0, 0, size.get(0), size.get(1) ];
        }
        graphics.initialize();
    },
    currentpagedevice: (ps) => {
        const { graphics } = ps, [ left, bottom, right, top ] = graphics.box;
        if (!graphics.pageDevice.has("PageSize")) {
            graphics.pageDevice.set("PageSize", new PsArray([ right - left, top - bottom ]));
        }
        ps.push(graphics.pageDevice);
    },
    nulldevice: () => {}
};
