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
 The drawing that is read from a CorelDRAW file (CDR or CMX), and its conversion to SVG.

 Coordinates are in inches, with the origin in the center of the page and y pointing up. A
 transformation is an array [ a, b, c, d, e, f ] that moves (x, y) to (a x + b y + c, d x + e y + f).
 A path is an array of segments: [ "M", x, y ], [ "L", x, y ], [ "C", x1, y1, x2, y2, x, y ], [ "Z" ].
 */

const CDR_COLOR_MODELS = {
    0: "Pantone", 1: "CMYK", 2: "CMYK", 3: "CMYK (255)", 4: "CMY", 5: "RGB", 6: "HSB", 7: "HLS", 8: "Black and white", 9: "Grayscale",
    11: "YIQ", 12: "Lab", 17: "CMYK (255)", 18: "Lab", 20: "Registration", 21: "CMYK", 25: "Spot"
};

// Points per inch, the unit of the SVG images
const CDR_SVG_SCALE = 72;

const CDR_PANTONE_WARNING = "Pantone colors are shown in shades of gray.";

const CDR_IDENTITY = [ 1, 0, 0, 0, 1, 0 ];

// Returns the transformation that applies first, and then second.
function cdrMultiply(first, second) {
    const [ a, b, c, d, e, f ] = first, [ A, B, C, D, E, F ] = second;
    return [ A * a + B * d, A * b + B * e, A * c + B * f + C, D * a + E * d, D * b + E * e, D * c + E * f + F ];
}

function cdrApply(m, x, y) {
    return [ m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5] ];
}

function cdrTransformPath(path, m) {
    return path.map((segment) => {
        const result = [ segment[0] ];
        for (let i = 1; i + 1 < segment.length; i += 2) {
            result.push(...cdrApply(m, segment[i], segment[i + 1]));
        }
        return result;
    });
}

// Adds an elliptical arc around (cx, cy) as Bézier curves, from angle start to end (radians,
// counterclockwise), rotated by an angle.
function cdrAddArc(path, cx, cy, rx, ry, start, end, rotation) {
    const cos = Math.cos(rotation || 0), sin = Math.sin(rotation || 0);
    const point = (angle) => {
        const x = rx * Math.cos(angle), y = ry * Math.sin(angle);
        return [ cx + x * cos - y * sin, cy + x * sin + y * cos ];
    };
    const derivative = (angle) => {
        const x = -rx * Math.sin(angle), y = ry * Math.cos(angle);
        return [ x * cos - y * sin, x * sin + y * cos ];
    };
    const count = Math.max(1, Math.ceil(Math.abs(end - start) / (Math.PI / 2) - 1e-9));
    const step = (end - start) / count, k = 4 / 3 * Math.tan(step / 4);
    for (let i = 0; i < count; i++) {
        const a0 = start + i * step, a1 = a0 + step;
        const p0 = point(a0), p1 = point(a1), d0 = derivative(a0), d1 = derivative(a1);
        path.push([ "C", p0[0] + k * d0[0], p0[1] + k * d0[1], p1[0] - k * d1[0], p1[1] - k * d1[1], p1[0], p1[1] ]);
    }
}

// Turns the points of a CorelDRAW curve into a path. The type of each point tells how it's
// reached, and whether it closes the curve.
function cdrMakePath(points, types) {
    const path = [];
    let controls = [];
    for (let i = 0; i < points.length; i++) {
        const [ x, y ] = points[i], type = types[i], isClosing = (type & 0x08) !== 0;
        switch (type & 0xC0) {
            case 0x00:
                if (isClosing) {
                    path.push([ "Z" ]);
                }
                controls = [];
                path.push([ "M", x, y ]);
                break;
            case 0x40:
                controls = [];
                path.push([ "L", x, y ]);
                if (isClosing) {
                    path.push([ "Z" ]);
                }
                break;
            case 0x80:
                path.push(controls.length >= 2 ? [ "C", ...controls[0], ...controls[1], x, y ] : [ "L", x, y ]);
                if (isClosing) {
                    path.push([ "Z" ]);
                }
                controls = [];
                break;
            default:
                controls.push([ x, y ]);
        }
    }
    return path;
}

// A rectangle from (0, 0) to (width, height), with corners rounded by radius.
function cdrRectanglePath(width, height, radius) {
    const r = Math.min(Math.abs(radius) || 0, Math.abs(width) / 2, Math.abs(height) / 2);
    if (r <= 0) {
        return [ [ "M", 0, 0 ], [ "L", 0, height ], [ "L", width, height ], [ "L", width, 0 ], [ "Z" ] ];
    }
    const sx = Math.sign(width) || 1, sy = Math.sign(height) || 1, k = 0.5523 * r;
    const corner = (x0, y0, x1, y1, cx, cy) => [ "C", x0 + (cx - x0) * k / r, y0 + (cy - y0) * k / r, x1 + (cx - x1) * k / r, y1 + (cy - y1) * k / r, x1, y1 ];
    return [
        [ "M", 0, sy * r ],
        [ "L", 0, height - sy * r ], corner(0, height - sy * r, sx * r, height, 0, height),
        [ "L", width - sx * r, height ], corner(width - sx * r, height, width, height - sy * r, width, height),
        [ "L", width, sy * r ], corner(width, sy * r, width - sx * r, 0, width, 0),
        [ "L", sx * r, 0 ], corner(sx * r, 0, 0, sy * r, 0, 0),
        [ "Z" ]
    ];
}

// An ellipse in the box from (0, 0) to (width, height). If the angles differ, it's an arc, or a
// pie if isPie is true. The angles go clockwise.
function cdrEllipsePath(width, height, start, end, isPie) {
    const cx = width / 2, cy = height / 2, rx = Math.abs(cx), ry = -Math.abs(cy);
    const normalize = (angle) => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    start = normalize(start);
    end = normalize(end);
    const path = [];
    if (Math.abs(start - end) < 1e-6) {
        path.push([ "M", cx + rx, cy ]);
        cdrAddArc(path, cx, cy, rx, ry, 0, 2 * Math.PI);
        path.push([ "Z" ]);
        return path;
    }
    if (end < start) {
        end += 2 * Math.PI;
    }
    path.push([ "M", cx + rx * Math.cos(start), cy + ry * Math.sin(start) ]);
    cdrAddArc(path, cx, cy, rx, ry, start, end);
    if (isPie) {
        path.push([ "L", cx, cy ], [ "Z" ]);
    }
    return path;
}

// Makes a polygon or star out of the outline of its first point or points, by turning copies of it
// around the center.
function cdrPolygonPath(path, polygon) {
    const { count, next, rx, ry, cx, cy } = polygon;
    if (!count || path.length === 0) {
        return path;
    }
    const step = 2 * Math.PI / count;
    const turn = (angle) => [ Math.cos(angle), Math.sin(angle), 0, -Math.sin(angle), Math.cos(angle), 0 ];
    const result = path.slice();
    let copy = path;
    const append = (part) => {
        // Each copy continues the outline, instead of starting a new one.
        result.push(...part.map((segment) => segment[0] === "M" ? [ "L", segment[1], segment[2] ] : segment));
    };
    if (next && count % next) {
        for (let i = 1; i < count && result.length < 100000; i++) {
            copy = cdrTransformPath(copy, turn(next * step));
            append(copy);
        }
    } else {
        for (let i = 0; i < Math.max(1, next) && result.length < 100000; i++) {
            if (i) {
                copy = cdrTransformPath(copy, turn(step));
                result.push(...copy);
            }
            for (let j = 1; j < count / Math.max(1, next); j++) {
                copy = cdrTransformPath(copy, turn(next * step));
                append(copy);
            }
            result.push([ "Z" ]);
        }
    }
    result.push([ "Z" ]);
    return cdrTransformPath(result, [ rx, 0, cx, 0, ry, cy ]);
}

/*
 Converts a color to RGB, as a number 0xRRGGBB. A color is { model, value } in the way that
 CorelDRAW stores it: the components are the bytes of the value, starting with the lowest.
 */
function cdrColorToRgb(color, palette) {
    if (!color) {
        return 0;
    }
    let { model, value } = color;
    if (model === 25 && palette) {
        const entry = palette.get(value & 0xFFFF);
        if (entry) {
            ({ model, value } = entry);
        }
    }
    const c0 = value & 0xFF, c1 = (value >>> 8) & 0xFF, c2 = (value >>> 16) & 0xFF, c3 = (value >>> 24) & 0xFF;
    const rgb = (r, g, b) => (Math.round(Math.max(0, Math.min(255, r))) << 16) | (Math.round(Math.max(0, Math.min(255, g))) << 8) | Math.round(Math.max(0, Math.min(255, b)));
    const hue = (h) => {
        h %= 360;
        return h < 120 ? [ (120 - h) / 60, h / 60, 0 ] : h < 240 ? [ 0, (240 - h) / 60, (h - 120) / 60 ] : [ (h - 240) / 60, 0, (360 - h) / 60 ];
    };
    switch (model) {
        case 0:
            return cdrPantoneToRgb(c0 | (c1 << 8), Math.min(1, (c2 | (c3 << 8)) / 100), color.palette === 3);
        case 1:
        case 2:
        case 21:
            return cdrCmykToRgb(c0 / 100, c1 / 100, c2 / 100, c3 / 100);
        case 3:
        case 17:
            return cdrCmykToRgb(c0 / 255, c1 / 255, c2 / 255, c3 / 255);
        case 4:
            return rgb(255 - c0, 255 - c1, 255 - c2);
        case 5:
            return rgb(c2, c1, c0);
        case 6: {
            const saturation = c2 / 255, brightness = c3 / 255;
            const [ r, g, b ] = hue(c0 | (c1 << 8)).map((v) => 255 * (1 - saturation + saturation * Math.min(1, v)) * brightness);
            return rgb(r, g, b);
        }
        case 7: {
            const lightness = c2 / 255, saturation = c3 / 255;
            const [ r, g, b ] = hue(c0 | (c1 << 8)).map((v) => {
                const t = 2 * saturation * Math.min(1, v) + 1 - saturation;
                return lightness < 0.5 ? 255 * lightness * t : 255 * ((1 - lightness) * t + 2 * lightness - 1);
            });
            return rgb(r, g, b);
        }
        case 8:
            return c0 ? 0 : 0xFFFFFF;
        case 9:
            return rgb(c0, c0, c0);
        case 11: {
            const scale = (v, limit) => (v - 100) / (v <= 100 ? 100 : 155) * limit;
            const y = scale(c0, 0.5) + 0.5, i = scale(c1, 0.5957), q = scale(c2, 0.5226);
            return rgb(255 * (y + 0.9563 * i + 0.621 * q), 255 * (y - 0.2127 * i - 0.6474 * q), 255 * (y - 1.107 * i + 1.7046 * q));
        }
        case 12:
            return cdrLabToRgb(c0 * 100 / 255, (c1 << 24) >> 24, (c2 << 24) >> 24);
        case 18:
            return cdrLabToRgb(c0 * 100 / 255, c1 - 128, c2 - 128);
        case 20:
            return rgb(255 * c0 / 100, 255 * c0 / 100, 255 * c0 / 100);
        default:
            return 0;
    }
}

// Printing inks aren't as pure as the colors of a screen. This mixes the colors that typical inks
// (U.S. Web Coated) have on paper, by themselves and over each other, and then darkens with black.
const CDR_INK_COLORS = [
    [ 255, 255, 255 ], [ 0, 174, 239 ], [ 236, 0, 140 ], [ 46, 49, 146 ],
    [ 255, 242, 0 ], [ 0, 166, 81 ], [ 237, 28, 36 ], [ 44, 40, 40 ]
];
const CDR_BLACK_INK = [ 35, 31, 32 ];

function cdrCmykToRgb(c, m, y, k) {
    // Dots of ink spread a little on paper.
    const gain = (t) => {
        t = Math.max(0, Math.min(1, t));
        return t + 0.15 * t * (1 - t);
    };
    [ c, m, y, k ] = [ c, m, y, k ].map(gain);
    const result = [ 0, 0, 0 ];
    for (let corner = 0; corner < 8; corner++) {
        const weight = (corner & 1 ? c : 1 - c) * (corner & 2 ? m : 1 - m) * (corner & 4 ? y : 1 - y);
        for (let i = 0; i < 3; i++) {
            result[i] += weight * CDR_INK_COLORS[corner][i];
        }
    }
    const [ r, g, b ] = result.map((value, i) => value * (1 - k + k * CDR_BLACK_INK[i] / 255));
    return (Math.round(Math.max(0, Math.min(255, r))) << 16) | (Math.round(Math.max(0, Math.min(255, g))) << 8) | Math.round(Math.max(0, Math.min(255, b)));
}

function cdrLabToRgb(l, a, b) {
    const f = (t) => t > 6 / 29 ? t * t * t : 3 * (6 / 29) * (6 / 29) * (t - 4 / 29);
    const fy = (l + 16) / 116;
    const x = 0.9505 * f(fy + a / 500), y = f(fy), z = 1.089 * f(fy - b / 200);
    const gamma = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
    const r = gamma(3.2406 * x - 1.5372 * y - 0.4986 * z), g = gamma(-0.9689 * x + 1.8758 * y + 0.0415 * z), bl = gamma(0.0557 * x - 0.204 * y + 1.057 * z);
    return (Math.round(Math.max(0, Math.min(255, r))) << 16) | (Math.round(Math.max(0, Math.min(255, g))) << 8) | Math.round(Math.max(0, Math.min(255, bl)));
}

// The Pantone colors of CorelDRAW 5 that are known, by number. They were measured in the preview images
// of drawings that use them.
const CDR5_PANTONE_COLORS = { 5: 0xF5730D, 6: 0xE71827, 7: 0x0035FF };

// CorelDRAW 1 to 4 have Pantone colors, given by their position in its list, and a tint. The RGB
// values of that list aren't included, so the colors are shown as tints of black: shades of gray.
//
// libcdr (https://wiki.documentfoundation.org/DLP/Libraries/libcdr) has the list, in the tables
// WaldoColorType0_R, _G and _B of src/lib/CDRCollector.cpp. libcdr is under the Mozilla Public
// License 2.0, so the list could be added as a separate file that keeps that license's notice:
// e.g. js/formats/cdrPalettes.js, defining CDR_PANTONE_COLORS as an array of 0xRRGGBB values by
// index, listed among the scripts of the CDR format in fileformats.js. This function uses it if
// it's defined.
function cdrPantoneToRgb(index, tint, isVersion5) {
    const table = isVersion5 ? CDR5_PANTONE_COLORS : typeof CDR_PANTONE_COLORS !== "undefined" ? CDR_PANTONE_COLORS : {};
    const pure = table[index] || 0;
    const mix = (shift) => Math.round(255 * (1 - tint) + ((pure >> shift) & 0xFF) * tint);
    return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

function cdrFormatColor(color) {
    if (!color) {
        return "";
    }
    const name = CDR_COLOR_MODELS[color.model] || "Model " + color.model;
    const { value } = color;
    const parts = [ value & 0xFF, (value >>> 8) & 0xFF, (value >>> 16) & 0xFF, (value >>> 24) & 0xFF ];
    switch (color.model) {
        case 1: case 2: case 21: case 3: case 17:
            return name + " " + parts.join(", ");
        case 5:
            return name + " " + [ parts[2], parts[1], parts[0] ].join(", ");
        case 9:
            return name + " " + parts[0];
        case 0:
            return name + " " + (parts[0] | (parts[1] << 8)) + ", tint " + (parts[2] | (parts[3] << 8)) + "%";
        case 25:
            return name + " " + (value & 0xFFFF) + ", tint " + (value >>> 16) + "%";
        default:
            return name + " " + toHex(value, 8);
    }
}

// Builds a BMP file out of 32-bit pixels, given as 0xAARRGGBB from the bottom row up.
function cdrMakeBmp(width, height, pixels) {
    const headerSize = 14 + 108;
    const view = new DataView(new ArrayBuffer(headerSize + width * height * 4));
    view.setUint16(0, 0x424D);
    view.setUint32(2, view.byteLength, true);
    view.setUint32(10, headerSize, true);
    view.setUint32(14, 108, true);
    view.setInt32(18, width, true);
    view.setInt32(22, height, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, 32, true);
    view.setUint32(30, 3, true);
    view.setUint32(34, width * height * 4, true);
    [ 0xFF0000, 0xFF00, 0xFF, 0xFF000000 ].forEach((mask, i) => view.setUint32(54 + i * 4, mask, true));
    view.setUint32(70, 0x73524742, true);
    // (The pixels are little-endian, as in the file.)
    new Uint8Array(view.buffer, headerSize).set(new Uint8Array(pixels.buffer, pixels.byteOffset, width * height * 4));
    return new Uint8Array(view.buffer);
}

function cdrBase64(bytes) {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
        text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(text);
}

/*
 What is read from a file. Pages have a size and items, which are groups or objects. Objects have:

 path          The outline of the object, before it's transformed.
 transform     The object's transformation.
 fill          { type, color, gradient, pattern, image }, or null.
 outline       { width, color, dashes, caps, join, isNone, startArrow, endArrow }, or null.
 bitmap        { id, x1, y1, x2, y2 }: a picture that is drawn in this box, if it's a bitmap.
 text          { lines, x, y, ... }, if it's text.

 The items are listed from the top down, which is the opposite of the order in which they are drawn.
 */
class CdrDrawing {

    constructor() {
        this.pages = [];
        this.bitmaps = new Map();
        this.patterns = new Map();
        // Groups of objects that fills can be made of, with the box of their tile as bbox
        this.vectorPatterns = new Map();
        this.palette = new Map();
        this.warnings = new Set();
        // Groups whose transformation applies to their objects, as in old versions. In newer ones,
        // the objects have it already.
        this.hasGroupTransforms = false;
        this.objectCount = 0;
    }

    addPage(width, height) {
        const page = { width, height, items: [], name: "" };
        this.pages.push(page);
        return page;
    }

    // Returns a blob of SVG for each page that has anything on it.
    getPages() {
        return this.pages.filter((page) => page.items.length > 0 || this.pages.length === 1);
    }

    getSvg(page) {
        return new CdrSvgWriter(this, page).write();
    }
}

class CdrSvgWriter {

    constructor(drawing, page) {
        this.drawing = drawing;
        this.page = page;
        this.definitions = [];
        this.elements = [];
        this.ids = new Map();
        this.nextId = 1;
        this.bitmapUrls = new Map();
        this.vectorTiles = new Map();
        let { width, height } = page;
        if (!(width > 0 && height > 0)) {
            width = height = 0;
        }
        this.width = width;
        this.height = height;
        // Browsers draw very thin lines with gaps. Large pages are usually shown at a reduced size, so
        // they need thicker lines.
        this.minimumStroke = Math.max(0.5, Math.max(width, height) * CDR_SVG_SCALE / 1200);
        // Inches with y up, to points with y down
        this.pageTransform = [ CDR_SVG_SCALE, 0, (width / 2 - (page.offsetX || 0)) * CDR_SVG_SCALE, 0, -CDR_SVG_SCALE, height / 2 * CDR_SVG_SCALE ];
        this.bounds = null;
    }

    write() {
        this.addItems(this.page.items, CDR_IDENTITY);
        let width = this.width * CDR_SVG_SCALE, height = this.height * CDR_SVG_SCALE, left = 0, top = 0;
        if (!(width > 0 && height > 0) && this.bounds) {
            // Without a page, the picture is as large as what is drawn.
            const [ x0, y0, x1, y1 ] = this.bounds;
            [ left, top, width, height ] = [ x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0) ];
        }
        if (!(width > 0 && height > 0)) {
            return null;
        }
        const number = (value) => this.format(value);
        return new Blob([
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"" + number(width) + "\" height=\"" + number(height)
                + "\" viewBox=\"" + [ left, top, width, height ].map(number).join(" ") + "\">\n",
            "<rect x=\"" + number(left) + "\" y=\"" + number(top) + "\" width=\"" + number(width) + "\" height=\"" + number(height) + "\" fill=\"#fff\"/>\n",
            this.definitions.length > 0 ? "<defs>\n" + this.definitions.join("\n") + "\n</defs>\n" : "",
            this.elements.join("\n"),
            "\n</svg>\n"
        ], { type: "image/svg+xml" });
    }

    format(value) {
        return String(Math.round(value * 100) / 100);
    }

    define(prefix, content) {
        const existing = this.ids.get(content);
        if (existing) {
            return existing;
        }
        const id = prefix + this.nextId++;
        this.ids.set(content, id);
        this.definitions.push(content.replace("$ID", id));
        return id;
    }

    // Items are listed from the top down, so they are drawn in reverse.
    addItems(items, groupTransform) {
        for (let i = items.length - 1; i >= 0; i--) {
            const item = items[i];
            if (item.items) {
                const transform = this.drawing.hasGroupTransforms ? item.transform || CDR_IDENTITY : groupTransform;
                this.addItems(item.items, transform);
            } else {
                try {
                    this.addObject(item, groupTransform);
                } catch (e) {
                    this.drawing.warnings.add("An object couldn't be drawn: " + e.message);
                }
            }
        }
    }

    // The transformation from an object's coordinates to the SVG's
    getTransform(object, groupTransform) {
        return cdrMultiply(cdrMultiply(object.transform || CDR_IDENTITY, groupTransform), this.pageTransform);
    }

    addObject(object, groupTransform) {
        const transform = this.getTransform(object, groupTransform);
        if (object.text) {
            this.addText(object, transform);
            return;
        }
        const path = object.path ? cdrTransformPath(object.path, transform) : [];
        const d = this.getPathData(path);
        const box = this.getBox(path);
        const image = object.bitmap ? this.getBitmap(object) : null;
        if (image) {
            this.addBitmap(object, image, transform, d);
            return;
        }
        if (!d) {
            return;
        }
        this.extendBounds(box);
        const isClosed = path.some((segment) => segment[0] === "Z");
        const attributes = [ "d=\"" + d + "\"" ];
        attributes.push(...this.getFill(object.fill, isClosed, box, transform));
        attributes.push(...this.getStroke(object.outline, transform));
        if (object.opacity !== undefined && object.opacity < 1) {
            attributes.push("opacity=\"" + this.format(object.opacity) + "\"");
        }
        this.elements.push("<path " + attributes.join(" ") + "/>");
        this.addArrows(object.outline, path, transform);
    }

    getPathData(path) {
        const parts = [];
        let start = null, last = null, isOpen = false;
        const closeIfNeeded = () => {
            if (isOpen && start && last && Math.abs(start[0] - last[0]) < 1e-3 && Math.abs(start[1] - last[1]) < 1e-3) {
                parts.push("Z");
            }
        };
        for (const segment of path) {
            const type = segment[0];
            if (type === "Z") {
                if (isOpen) {
                    parts.push("Z");
                    isOpen = false;
                    last = start;
                }
                continue;
            }
            if (type === "M") {
                closeIfNeeded();
                start = last = [ segment[1], segment[2] ];
                parts.push("M" + this.format(segment[1]) + " " + this.format(segment[2]));
                isOpen = true;
                continue;
            }
            if (!isOpen) {
                // A line that continues after the outline was closed
                parts.push("M" + this.format(last ? last[0] : 0) + " " + this.format(last ? last[1] : 0));
                start = last;
                isOpen = true;
            }
            parts.push(type + segment.slice(1).map((value) => this.format(value)).join(" "));
            last = [ segment[segment.length - 2], segment[segment.length - 1] ];
        }
        closeIfNeeded();
        // Lone points are nothing.
        const d = parts.join("").replace(/M[^MLCZ]*(?=M|$)/g, "");
        return /[LCZ]/.test(d) ? d : "";
    }

    getBox(path) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const segment of path) {
            for (let i = 1; i + 1 < segment.length; i += 2) {
                x0 = Math.min(x0, segment[i]);
                x1 = Math.max(x1, segment[i]);
                y0 = Math.min(y0, segment[i + 1]);
                y1 = Math.max(y1, segment[i + 1]);
            }
        }
        return x0 <= x1 ? [ x0, y0, x1, y1 ] : null;
    }

    extendBounds(box) {
        if (box) {
            const b = this.bounds;
            this.bounds = b ? [ Math.min(b[0], box[0]), Math.min(b[1], box[1]), Math.max(b[2], box[2]), Math.max(b[3], box[3]) ] : box.slice();
        }
    }

    color(color) {
        return "#" + cdrColorToRgb(color, this.drawing.palette).toString(16).padStart(6, "0");
    }

    getFill(fill, isClosed, box, transform) {
        if (!fill || !isClosed || !box) {
            return [ "fill=\"none\"" ];
        }
        const result = [ "fill-rule=\"evenodd\"" ];
        switch (fill.type) {
            case 1:
                result.push("fill=\"" + this.color(fill.color) + "\"");
                break;
            case 2: {
                const id = this.getGradient(fill.gradient, box, transform);
                result.push(id ? "fill=\"url(#" + id + ")\"" : "fill=\"none\"");
                break;
            }
            case 7: {
                const id = this.getPattern(fill, box);
                result.push(id ? "fill=\"url(#" + id + ")\"" : "fill=\"" + this.color(fill.color) + "\"");
                break;
            }
            case 9:
            case 10:
            case 11: {
                const id = fill.pattern ? this.getVectorFill(fill, box) || this.getImageFill(fill, box) : null;
                if (id) {
                    result.push("fill=\"url(#" + id + ")\"");
                } else {
                    // Patterns of version 6 and later are in a format of their own, which isn't read.
                    this.drawing.warnings.add("Some fills of full-color patterns or textures are shown in gray.");
                    result.push("fill=\"#ccc\"");
                }
                break;
            }
            default:
                result.push("fill=\"none\"");
        }
        return result;
    }

    // A fountain fill. Linear ones cover the box along their angle, and the others spread from
    // their center to the farthest corner. The edge pad is solid color at the ends.
    getGradient(gradient, box, transform) {
        const stops = gradient.stops.filter((stop) => stop.color);
        if (stops.length === 0) {
            return null;
        }
        if (stops.length === 1) {
            stops.push(stops[0]);
        }
        const [ x0, y0, x1, y1 ] = box;
        const pad = Math.max(0, Math.min(49, gradient.edge || 0)) / 100;
        const number = (value) => this.format(value);
        let angle = gradient.angle || 0;
        if (gradient.isObjectAngle) {
            // The angle turns along with the object.
            const [ ox, oy ] = cdrApply(transform, 0, 0), [ ux, uy ] = cdrApply(transform, Math.cos(angle), Math.sin(angle));
            angle = Math.atan2(-(uy - oy), ux - ox);
        }
        const stopElements = (list, reverse) => (reverse ? list.slice().reverse() : list).map((stop) => {
            const offset = reverse ? 1 - stop.offset : stop.offset;
            return "<stop offset=\"" + number(Math.max(0, Math.min(1, offset))) + "\" stop-color=\"" + this.color(stop.color) + "\"/>";
        }).join("");
        if (gradient.type === 2 || gradient.type === 4) {
            const cx = x0 + (x1 - x0) * (0.5 + (gradient.cx || 0) / 100), cy = y0 + (y1 - y0) * (0.5 - (gradient.cy || 0) / 100);
            const dx = Math.max(cx - x0, x1 - cx), dy = Math.max(cy - y0, y1 - cy);
            const radius = Math.max(0.01, Math.sqrt(dx * dx + dy * dy) * (1 - 2 * pad));
            // The first color is outside.
            return this.define("g", "<radialGradient id=\"$ID\" gradientUnits=\"userSpaceOnUse\" cx=\"" + number(cx) + "\" cy=\"" + number(cy) + "\" r=\"" + number(radius) + "\">"
                + stopElements(stops, true) + "</radialGradient>");
        }
        // Linear (conical fills are drawn this way too). The angle is counterclockwise, with y up.
        const ux = Math.cos(angle), uy = -Math.sin(angle);
        const corners = [ [ x0, y0 ], [ x1, y0 ], [ x0, y1 ], [ x1, y1 ] ].map(([ x, y ]) => x * ux + y * uy);
        let from = Math.min(...corners), to = Math.max(...corners);
        const length = to - from;
        from += length * pad;
        to -= length * pad;
        if (to - from < 1e-3) {
            to = from + 1e-3;
        }
        return this.define("g", "<linearGradient id=\"$ID\" gradientUnits=\"userSpaceOnUse\" x1=\"" + number(from * ux) + "\" y1=\"" + number(from * uy)
            + "\" x2=\"" + number(to * ux) + "\" y2=\"" + number(to * uy) + "\">" + stopElements(stops, false) + "</linearGradient>");
    }

    // A pattern of two colors, from a bitmap of 1 bit per pixel
    getPattern(fill, box) {
        const { pattern } = fill;
        const bits = pattern && this.drawing.patterns.get(pattern.id);
        if (!bits) {
            return null;
        }
        const { width, height, data } = bits;
        const rowSize = Math.ceil(width / 8);
        if (!(width > 0 && height > 0) || data.length < rowSize * height) {
            return null;
        }
        const foreground = cdrColorToRgb(fill.color, this.drawing.palette), background = cdrColorToRgb(fill.color2, this.drawing.palette);
        const pixels = new Uint32Array(width * height);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const bit = (data[(height - 1 - y) * rowSize + (x >> 3)] >> (7 - (x & 7))) & 1;
                pixels[y * width + x] = 0xFF000000 | (bit ? background : foreground);
            }
        }
        const url = "data:image/bmp;base64," + cdrBase64(cdrMakeBmp(width, height, pixels));
        return this.addTiledImage(url, pattern, box);
    }

    // A pattern or texture that is made of objects
    getVectorFill(fill, box) {
        const tile = this.getVectorTile(fill.pattern.id);
        if (!tile) {
            return null;
        }
        const number = (value) => this.format(value);
        return this.define("p", "<pattern id=\"$ID\" " + this.getTileAttributes(fill.pattern, box) + " viewBox=\"0 0 " + number(tile.width) + " " + number(tile.height)
            + "\" preserveAspectRatio=\"none\"><use xlink:href=\"#" + tile.id + "\"/></pattern>");
    }

    // Draws the objects of a pattern once, in their own size.
    getVectorTile(patternId) {
        if (this.vectorTiles.has(patternId)) {
            return this.vectorTiles.get(patternId);
        }
        // (Until the tile is complete, so that a pattern can't contain itself.)
        this.vectorTiles.set(patternId, null);
        const group = this.drawing.vectorPatterns.get(patternId);
        if (!group || !group.bbox) {
            return null;
        }
        const [ x1, y1, x2, y2 ] = group.bbox;
        const width = Math.abs(x2 - x1) * CDR_SVG_SCALE, height = Math.abs(y2 - y1) * CDR_SVG_SCALE;
        if (!(width > 0 && height > 0)) {
            return null;
        }
        const { elements, pageTransform, bounds, minimumStroke } = this;
        this.elements = [];
        this.pageTransform = [ CDR_SVG_SCALE, 0, -Math.min(x1, x2) * CDR_SVG_SCALE, 0, -CDR_SVG_SCALE, Math.max(y1, y2) * CDR_SVG_SCALE ];
        this.minimumStroke = 0;
        this.addItems(group.items, CDR_IDENTITY);
        const content = this.elements.join("");
        Object.assign(this, { elements, pageTransform, bounds, minimumStroke });
        if (!content) {
            return null;
        }
        const tile = { id: this.define("v", "<g id=\"$ID\">" + content + "</g>"), width, height };
        this.vectorTiles.set(patternId, tile);
        return tile;
    }

    getImageFill(fill, box) {
        const { pattern } = fill;
        const bitmap = this.drawing.bitmaps.get(pattern.id);
        const url = bitmap ? this.getBitmapUrl(bitmap, null) : null;
        return url ? this.addTiledImage(url, pattern, box) : null;
    }

    addTiledImage(url, pattern, box) {
        return this.define("p", "<pattern id=\"$ID\" " + this.getTileAttributes(pattern, box) + " viewBox=\"0 0 100 100\" preserveAspectRatio=\"none\">"
            + "<image width=\"100\" height=\"100\" preserveAspectRatio=\"none\" style=\"image-rendering:pixelated\" xlink:href=\"" + url + "\"/></pattern>");
    }

    // Tiles start at the bottom left of the object. Their size is in inches, or relative to the object.
    getTileAttributes(pattern, [ x0, y0, x1, y1 ]) {
        const number = (value) => this.format(value);
        let width = pattern.width * (pattern.isRelative ? x1 - x0 : CDR_SVG_SCALE), height = pattern.height * (pattern.isRelative ? y1 - y0 : CDR_SVG_SCALE);
        if (!(width > 0.01 && height > 0.01)) {
            width = height = 0.5 * CDR_SVG_SCALE;
        }
        return "patternUnits=\"userSpaceOnUse\" x=\"" + number(x0) + "\" y=\"" + number(y1 - height) + "\" width=\"" + number(width) + "\" height=\"" + number(height) + "\"";
    }

    getStroke(outline, transform) {
        if (!outline || outline.isNone) {
            return [ "stroke=\"none\"" ];
        }
        let width = outline.width * (outline.stretch || 1);
        if (outline.scalesWithObject) {
            const [ ox, oy ] = cdrApply(transform, 0, 0), [ ux, uy ] = cdrApply(transform, 1, 0), [ vx, vy ] = cdrApply(transform, 0, 1);
            width *= Math.max(Math.hypot(ux - ox, uy - oy), Math.hypot(vx - ox, vy - oy)) / CDR_SVG_SCALE;
        }
        const strokeWidth = Math.max(width * CDR_SVG_SCALE, this.minimumStroke);
        const result = [ "stroke=\"" + this.color(outline.color) + "\"", "stroke-width=\"" + this.format(strokeWidth) + "\"" ];
        if (outline.caps === 1) {
            result.push("stroke-linecap=\"round\"");
        } else if (outline.caps === 2) {
            result.push("stroke-linecap=\"square\"");
        }
        result.push(outline.join === 1 ? "stroke-linejoin=\"round\"" : outline.join === 2 ? "stroke-linejoin=\"bevel\"" : "stroke-miterlimit=\"10\"");
        if (outline.dashes && outline.dashes.length >= 2 && outline.isDashed) {
            // Dashes are measured in widths of the line.
            result.push("stroke-dasharray=\"" + outline.dashes.map((dash) => this.format(Math.max(dash, 0.1) * strokeWidth)).join(" ") + "\"");
        }
        return result;
    }

    // Arrowheads are paths of their own, in units of twice the line's width, with the tip at the
    // end of the line.
    addArrows(outline, path, transform) {
        if (!outline || outline.isNone || !(outline.startArrow || outline.endArrow)) {
            return;
        }
        const points = [];
        for (const segment of path) {
            if (segment.length > 1) {
                for (let i = 1; i + 1 < segment.length; i += 2) {
                    points.push([ segment[i], segment[i + 1], segment[0] ]);
                }
            }
        }
        if (points.length < 2) {
            return;
        }
        let width = outline.width * (outline.stretch || 1) * CDR_SVG_SCALE;
        if (outline.scalesWithObject) {
            const [ ox, oy ] = cdrApply(transform, 0, 0), [ ux, uy ] = cdrApply(transform, 1, 0);
            width *= Math.hypot(ux - ox, uy - oy) / CDR_SVG_SCALE;
        }
        const unit = 2 * Math.max(width, 0.014 * CDR_SVG_SCALE);
        const draw = (arrow, tip, from) => {
            if (!arrow || !arrow.length) {
                return;
            }
            const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
            // The arrowhead's y axis points along the line.
            const cos = Math.cos(angle), sin = Math.sin(angle);
            const m = [ -sin * unit, cos * unit, tip[0], cos * unit, sin * unit, tip[1] ];
            const d = this.getPathData(cdrTransformPath(arrow, m));
            if (d) {
                this.elements.push("<path d=\"" + d + "\" fill=\"" + this.color(outline.color) + "\" fill-rule=\"evenodd\"/>");
            }
        };
        const distinct = (list, index, step) => {
            for (let i = index + step; i >= 0 && i < list.length; i += step) {
                if (Math.hypot(list[i][0] - list[index][0], list[i][1] - list[index][1]) > 1e-3) {
                    return list[i];
                }
            }
            return list[index + step];
        };
        draw(outline.startArrow, points[0], distinct(points, 0, 1));
        draw(outline.endArrow, points[points.length - 1], distinct(points, points.length - 1, -1));
    }

    getBitmap(object) {
        const bitmap = this.drawing.bitmaps.get(object.bitmap.id);
        if (!bitmap) {
            this.drawing.warnings.add("A bitmap is missing.");
            return null;
        }
        return bitmap;
    }

    // Returns a bitmap as a data URL. Bitmaps of one bit per pixel take the colors of the outline
    // (for black) and the fill (for white), if their object has them.
    getBitmapUrl(bitmap, object) {
        if (bitmap.isMonochrome && object) {
            const outline = object.outline && !object.outline.isNone ? 0xFF000000 | cdrColorToRgb(object.outline.color, this.drawing.palette) : 0xFF000000;
            const fill = object.fill && object.fill.type === 1 ? 0xFF000000 | cdrColorToRgb(object.fill.color, this.drawing.palette) : 0;
            const key = bitmap.id + ":" + outline + ":" + fill;
            if (!this.bitmapUrls.has(key)) {
                const pixels = bitmap.pixels.map((pixel) => (pixel & 0xFFFFFF) ? fill : outline);
                this.bitmapUrls.set(key, "data:image/bmp;base64," + cdrBase64(cdrMakeBmp(bitmap.width, bitmap.height, pixels)));
            }
            return this.bitmapUrls.get(key);
        }
        if (!this.bitmapUrls.has(bitmap)) {
            let url = null;
            if (bitmap.pixels) {
                url = "data:image/bmp;base64," + cdrBase64(cdrMakeBmp(bitmap.width, bitmap.height, bitmap.pixels));
            } else if (bitmap.bytes) {
                url = "data:" + bitmap.mimeType + ";base64," + cdrBase64(bitmap.bytes);
            }
            this.bitmapUrls.set(bitmap, url);
        }
        return this.bitmapUrls.get(bitmap);
    }

    // The bitmap is stretched to its box, and clipped to its outline.
    addBitmap(object, bitmap, transform, d) {
        const url = this.getBitmapUrl(bitmap, object);
        if (!url) {
            return;
        }
        const { x1, y1, x2, y2 } = object.bitmap;
        // The box can be given from any of its corners, which doesn't flip the image.
        const left = Math.min(x1, x2), top = Math.max(y1, y2);
        const m = cdrMultiply([ Math.abs(x2 - x1) / bitmap.width, 0, left, 0, -Math.abs(y2 - y1) / bitmap.height, top ], transform);
        const corners = [ [ 0, 0 ], [ bitmap.width, 0 ], [ 0, bitmap.height ], [ bitmap.width, bitmap.height ] ].map(([ x, y ]) => cdrApply(m, x, y));
        this.extendBounds(this.getBox(corners.map((p) => [ "L", ...p ])));
        let clip = "";
        if (d && /Z/.test(d)) {
            clip = " clip-path=\"url(#" + this.define("c", "<clipPath id=\"$ID\"><path d=\"" + d + "\"/></clipPath>") + ")\"";
        }
        const matrix = [ m[0], m[3], m[1], m[4], m[2], m[5] ].map((value) => String(Number(value.toFixed(6)))).join(" ");
        this.elements.push("<g" + clip + "><image width=\"" + bitmap.width + "\" height=\"" + bitmap.height + "\" preserveAspectRatio=\"none\""
            + (bitmap.bits === 1 ? " style=\"image-rendering:pixelated\"" : "") + " transform=\"matrix(" + matrix + ")\" xlink:href=\"" + url + "\"/></g>");
    }

    // Text is placed at the origin of its object, with the first line's baseline there.
    addText(object, transform) {
        const { text } = object;
        if (text.runs) {
            this.addPlacedText(object, transform);
            return;
        }
        let lines = text.lines.filter((line, i) => line.spans.length > 0 || i < text.lines.length - 1);
        if (lines.length === 0) {
            return;
        }
        // From points with y down, to the object's coordinates
        let m = cdrMultiply([ 1 / CDR_SVG_SCALE, 0, text.x || 0, 0, -1 / CDR_SVG_SCALE, text.y || 0 ], transform);
        let frameWidth = 0, y = 0;
        if (text.isParagraph && text.width && text.height) {
            // Paragraph text is in a frame, whose top left corner is the origin. The frame turns
            // with the object, but its text isn't stretched.
            const [ x0, y0 ] = cdrApply(transform, 0, 0), [ x1, y1 ] = cdrApply(transform, text.width, 0), [ x2, y2 ] = cdrApply(transform, 0, -text.height);
            const width = Math.hypot(x1 - x0, y1 - y0), height = Math.hypot(x2 - x0, y2 - y0);
            if (width > 0 && height > 0) {
                m = [ (x1 - x0) / width, (x2 - x0) / height, x0, (y1 - y0) / width, (y2 - y0) / height, y0 ];
                frameWidth = width;
                lines = lines.flatMap((line) => this.wrapLine(line, frameWidth));
                y = Math.max(0, ...lines[0].spans.map((span) => span.style.size || 0)) * CDR_SVG_SCALE * 0.9;
            }
        }
        const matrix = [ m[0], m[3], m[1], m[4], m[2], m[5] ].map((value) => String(Number(value.toFixed(6)))).join(" ");
        const escape = cdrEscapeXml;
        const parts = [];
        let lastSize = 12;
        lines.forEach((line, i) => {
            const size = Math.max(0, ...line.spans.map((span) => span.style.size || 0)) * CDR_SVG_SCALE || lastSize;
            if (i > 0) {
                y += (line.spacing || 1.2) * size;
            }
            lastSize = size;
            const anchor = line.align === 2 ? "middle" : line.align === 3 ? "end" : "start";
            const spans = line.spans.map((span) => {
                const attributes = this.getTextAttributes(span.style, object);
                return "<tspan" + (attributes.length ? " " + attributes.join(" ") : "") + ">" + escape(span.text) + "</tspan>";
            }).join("");
            const x = frameWidth ? (line.align === 2 ? frameWidth / 2 : line.align === 3 ? frameWidth : 0) : 0;
            parts.push("<tspan x=\"" + this.format(x) + "\" y=\"" + this.format(y) + "\" text-anchor=\"" + anchor + "\">" + spans + "</tspan>");
        });
        const [ ox, oy ] = cdrApply(m, 0, 0);
        this.extendBounds([ ox, oy, ox, oy ]);
        this.elements.push("<text transform=\"matrix(" + matrix + ")\" font-family=\"sans-serif\" font-size=\"12\" xml:space=\"preserve\">" + parts.join("") + "</text>");
    }

    // Breaks a line of a paragraph between words, where it would be wider than its frame. (The
    // widths of characters are estimated.)
    wrapLine(line, width) {
        const estimate = (text, style) => text.length * (style.size || 12 / CDR_SVG_SCALE) * CDR_SVG_SCALE * (style.bold ? 0.55 : 0.5);
        const total = line.spans.reduce((sum, span) => sum + estimate(span.text, span.style), 0);
        if (total <= width) {
            return [ line ];
        }
        const result = [];
        let current = [], used = 0;
        const flush = () => {
            result.push({ ...line, spans: current });
            current = [];
            used = 0;
        };
        for (const span of line.spans) {
            for (const word of span.text.split(/(?<= )/)) {
                const w = estimate(word.trimEnd(), span.style);
                if (used > 0 && used + w > width) {
                    flush();
                }
                const last = current[current.length - 1];
                if (last && last.style === span.style) {
                    last.text += word;
                } else {
                    current.push({ text: word, style: span.style });
                }
                used += estimate(word, span.style);
            }
        }
        if (current.length > 0) {
            flush();
        }
        return result;
    }

    // Characters that each have their own position, in inches with y up
    addPlacedText(object, transform) {
        const m = cdrMultiply([ 1 / CDR_SVG_SCALE, 0, 0, 0, -1 / CDR_SVG_SCALE, 0 ], transform);
        const matrix = [ m[0], m[3], m[1], m[4], m[2], m[5] ].map((value) => String(Number(value.toFixed(6)))).join(" ");
        const parts = [];
        for (const run of object.text.runs) {
            const characters = Array.from(run.text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, " "));
            const count = Math.min(characters.length, run.positions.length);
            if (count === 0) {
                continue;
            }
            const xs = [], ys = [];
            for (let i = 0; i < count; i++) {
                xs.push(this.format(run.positions[i][0] * CDR_SVG_SCALE));
                ys.push(this.format(-run.positions[i][1] * CDR_SVG_SCALE));
                const [ px, py ] = cdrApply(m, run.positions[i][0] * CDR_SVG_SCALE, -run.positions[i][1] * CDR_SVG_SCALE);
                this.extendBounds([ px, py, px, py ]);
            }
            const attributes = this.getTextAttributes(run.style, object);
            parts.push("<tspan x=\"" + xs.join(" ") + "\" y=\"" + ys.join(" ") + "\"" + (attributes.length ? " " + attributes.join(" ") : "") + ">"
                + cdrEscapeXml(characters.slice(0, count).join("")) + "</tspan>");
        }
        if (parts.length > 0) {
            this.elements.push("<text transform=\"matrix(" + matrix + ")\" font-family=\"sans-serif\" font-size=\"12\" xml:space=\"preserve\">" + parts.join("") + "</text>");
        }
    }

    // The font and colors of a span of text
    getTextAttributes(style, object) {
        const attributes = [];
        const escape = cdrEscapeXml;
        if (style.font) {
            attributes.push("font-family=\"" + escape(cdrFontFamily(style.font)) + "\"");
        }
        if (style.size) {
            attributes.push("font-size=\"" + this.format(style.size * CDR_SVG_SCALE) + "\"");
        }
        if (style.bold) {
            attributes.push("font-weight=\"bold\"");
        }
        if (style.italic) {
            attributes.push("font-style=\"italic\"");
        }
        const fill = style.fill || object.fill, outline = style.outline || object.outline;
        if (fill && fill.type === 1) {
            attributes.push("fill=\"" + this.color(fill.color) + "\"");
        } else if (fill && fill.type === 2 && fill.gradient && fill.gradient.stops.length > 0) {
            attributes.push("fill=\"" + this.color(fill.gradient.stops[0].color) + "\"");
        } else if (fill && fill.type === 0) {
            attributes.push("fill=\"none\"");
        }
        if (outline && !outline.isNone) {
            attributes.push("stroke=\"" + this.color(outline.color) + "\"", "stroke-width=\"" + this.format(Math.max(outline.width * CDR_SVG_SCALE * (outline.stretch || 1), 0.3)) + "\"");
        }
        return attributes;
    }
}

// (XML doesn't allow most control characters.)
function cdrEscapeXml(value) {
    return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);
}

// Fonts of the time had names that browsers won't recognize.
function cdrFontFamily(name) {
    const lower = name.toLowerCase();
    const generic = /times|roman|serif|garamond|bookman|palatino|century|schoolbook|toronto|tiempo|bodoni/.test(lower) && !/sans/.test(lower) ? "serif"
        : /courier|mono|typewriter/.test(lower) ? "monospace" : "sans-serif";
    return "'" + name.replace(/'/g, "") + "', " + generic;
}
