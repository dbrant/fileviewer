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

// How many pixels there are per unit, for the mapping modes with a fixed scale
const WMF_FIXED_SCALES = { 1: 1, 2: 96 / 254, 3: 96 / 2540, 4: 0.96, 5: 0.096, 6: 96 / 1440 };

const WMF_CHARSETS = {
    77: "macintosh", 128: "shift_jis", 129: "euc-kr", 134: "gbk", 136: "big5", 161: "windows-1253", 162: "windows-1254", 163: "windows-1258", 177: "windows-1255", 178: "windows-1256",
    186: "windows-1257", 204: "windows-1251", 222: "windows-874", 238: "windows-1250"
};
const WMF_SYMBOL_CHARSET = 2;

// Fonts of old versions of Windows
const WMF_FONT_SUBSTITUTES = {
    "helv": "Arial", "helvetica": "Arial", "ms sans serif": "Arial", "system": "Arial", "tms rmn": "Times New Roman", "times": "Times New Roman", "ms serif": "Times New Roman",
    "courier": "Courier New", "fixedsys": "Courier New", "terminal": "Courier New"
};
const WMF_FONT_FAMILIES = { 1: "serif", 2: "sans-serif", 3: "monospace", 4: "cursive", 5: "fantasy" };

// Lengths of dashes and gaps, in pixels
const WMF_DASHES = { 1: "18 6", 2: "3 3", 3: "9 6 3 6", 4: "9 3 3 3 3 3" };

const WMF_HATCH_PATHS = [ "M0 4.5H8", "M4.5 0V8", "M0 0L8 8M-1 7L1 9M7 -1L9 1", "M0 8L8 0M-1 1L1 -1M7 9L9 7", "M0 4.5H8M4.5 0V8", "M0 0L8 8M0 8L8 0" ];

// How SVG can combine a color with what's already there. This is exact for black and white,
// which is what these operations are normally used with.
const WMF_MIX_BLENDING = { 3: "multiply", 6: "difference", 7: "difference", 9: "multiply", 10: "difference", 12: "screen", 15: "screen" };
// The modes that use the opposite of the color
const WMF_INVERTED_MIX_MODES = [ 3, 4, 10, 12 ];
const WMF_UNSUPPORTED_MIX_MODES = [ 2, 5, 8, 14 ];

// The same for bitmaps and patterns, given the third byte of the operation
const WMF_SOURCE_OPERATIONS = {
    0xCC: {}, 0x33: { isInverted: true }, 0x66: { blending: "difference" }, 0x88: { blending: "multiply" }, 0xEE: { blending: "screen" },
    0x22: { blending: "multiply", isInverted: true }, 0xBB: { blending: "screen", isInverted: true }
};
const WMF_PATTERN_OPERATIONS = {
    0x00: { color: "#000000" }, 0xFF: { color: "#ffffff" }, 0x55: { color: "#ffffff", blending: "difference" }, 0xF0: {}, 0x5A: { blending: "difference" }, 0xA0: { blending: "multiply" },
    0xFA: { blending: "screen" }
};

// How often each letter from A to Z occurs in a text, relative to the others, and finally the space.
// This is how the average width of a font's letters is defined.
const WMF_LETTER_WEIGHTS = [ 64, 14, 27, 35, 100, 20, 14, 42, 63, 3, 6, 35, 20, 56, 56, 17, 4, 49, 56, 71, 31, 10, 18, 3, 18, 2, 166 ];

const WMF_MAX_SIZE = 1024;
const WMF_MAX_OUTPUT = 1 << 26;

/*
 Draws a metafile by carrying out its records, and turning them into an SVG image. The coordinates
 in it are pixels, of which there are 96 per inch.
 */
class WmfPlayer {

    // The bounds of the picture are optional.
    constructor(reader, placeable) {
        this.reader = reader;
        this.warnings = new Set();
        this.elements = [];
        this.outputSize = 0;
        this.definitions = new Map();
        this.objects = [];
        this.savedStates = [];
        this.drawnArea = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
        this.line = null;
        this.fontMetrics = new Map();
        this.state = {
            mapMode: 8,
            windowOrigin: { x: 0, y: 0 }, windowSize: { x: 1, y: 1 }, viewOrigin: { x: 0, y: 0 }, viewSize: { x: 1, y: 1 },
            position: { x: 0, y: 0 },
            pen: { style: 0, width: 0, color: 0 },
            brush: { style: 0, color: 0xFFFFFF },
            font: { height: 0, width: 0, angle: 0, weight: 400, charset: 0, family: 2, name: "" },
            palette: [],
            textColor: 0, backColor: 0xFFFFFF, isOpaque: true, textAlign: 0, characterExtra: 0, wordExtra: 0,
            isWinding: false,
            mixMode: 13,
            clip: []
        };
        // Whether the size of the picture is known. Otherwise, the first records determine it.
        this.size = null;
        if (placeable && placeable.right !== placeable.left && placeable.bottom !== placeable.top) {
            const { left, top, right, bottom, unitsPerInch } = placeable;
            this.setSize({ x: left, y: top }, { x: right - left, y: bottom - top }, 96 / unitsPerInch);
        }
    }

    setSize(origin, size, scale) {
        const { state } = this;
        this.size = { x: Math.abs(size.x) * scale, y: Math.abs(size.y) * scale };
        state.windowOrigin = origin;
        state.windowSize = size;
        state.viewSize = this.size;
    }

    play(record) {
        if (this.outputSize > WMF_MAX_OUTPUT) {
            this.warnings.add("This picture is too complex, so only a part of it is shown.");
            return;
        }
        const { state } = this;
        const { type, value, point, scale } = record;
        // Damaged records of this kind still count, so that the numbers of the objects stay the same.
        if (type === 0x00F7 || type === 0x0142 || type === 0x01F9 || type === 0x02FA || type === 0x02FB || type === 0x02FC || type === 0x06FF) {
            this.addObject(record);
            return;
        }
        if (type === 0x001E) {
            this.savedStates.push(Object.assign({}, state));
            return;
        }
        if (record.isDamaged) {
            return;
        }
        switch (type) {
            case 0x0127: this.restore(value); break;
            case 0x012D: this.selectObject(this.objects[value]); break;
            case 0x0234: this.selectObject(this.objects[value]); break;
            case 0x01F0: delete this.objects[value]; break;
            case 0x0037: case 0x0436: this.changePalette(record); break;

            case 0x0102: state.isOpaque = value !== 1; break;
            case 0x0103: state.mapMode = value; break;
            case 0x0104: state.mixMode = value; break;
            case 0x0106: state.isWinding = value === 2; break;
            case 0x0108: state.characterExtra = value; break;
            case 0x012E: state.textAlign = value; break;
            case 0x0201: state.backColor = record.color; break;
            case 0x0209: state.textColor = record.color; break;
            case 0x020A: state.wordExtra = record.count > 0 ? record.extra / record.count : 0; break;

            case 0x020B: state.windowOrigin = point; break;
            case 0x020C: this.setWindowSize(point); break;
            case 0x020D: state.viewOrigin = point; break;
            case 0x020E: this.setViewSize(point); break;
            case 0x020F: state.windowOrigin = this.add(state.windowOrigin, point); break;
            case 0x0211: state.viewOrigin = this.add(state.viewOrigin, point); break;
            case 0x0410: this.setWindowSize(this.multiply(state.windowSize, scale)); break;
            case 0x0412: this.setViewSize(this.multiply(state.viewSize, scale)); break;

            case 0x012C: this.selectClipRegion(value); break;
            case 0x0415: this.addClip([ record.box ], true); break;
            case 0x0416: this.addClip([ record.box ], false); break;
            case 0x0220: this.moveClip(point); break;

            case 0x0214: state.position = point; break;
            case 0x0213: this.drawLine(point); break;
            case 0x0324: case 0x0538: this.drawPolygons(record.polygons, true); break;
            case 0x0325: this.drawPolygons(record.polygons, false); break;
            case 0x041B: this.drawRectangle(record.box, { x: 0, y: 0 }); break;
            case 0x061C: this.drawRectangle(record.box, record.corner); break;
            case 0x0418: this.drawEllipse(record.box); break;
            case 0x0817: case 0x081A: case 0x0830: this.drawArc(record); break;
            case 0x041F: this.fillBox({ left: point.x, top: point.y, right: point.x + 1, bottom: point.y + 1 }, this.getColor(record.color)); break;
            case 0x0419: case 0x0548: this.warnings.add("Areas that are filled up to a border aren't shown."); break;

            case 0x012A: this.drawRegion(value, null, "difference"); break;
            case 0x012B: this.drawRegion(value, state.brush); break;
            case 0x0228: this.drawRegion(record.region, (this.objects[record.regionBrush] || {}).brush); break;
            case 0x0429: this.frameRegion(record); break;

            case 0x061D: case 0x0922: case 0x0940: case 0x0B23: case 0x0B41: case 0x0D33: case 0x0F43: this.drawBitmap(record); break;
            case 0x0521: case 0x0A32: this.drawText(record); break;
        }
    }

    // Objects are numbered, and new ones get the lowest number that is available.
    addObject({ pen, brush, font, colors, rectangles }) {
        let index = 0;
        while (this.objects[index]) {
            index++;
        }
        this.objects[index] = { pen, brush, font, palette: colors, rectangles };
    }

    selectObject(object) {
        for (const key of [ "pen", "brush", "font", "palette" ]) {
            if (object && object[key]) {
                this.state[key] = object[key];
            }
        }
        if (object && object.rectangles) {
            this.setClipRegion(object.rectangles);
        }
    }

    changePalette({ first, colors }) {
        const palette = this.state.palette.slice();
        colors.forEach((color, i) => {
            palette[first + i] = color;
        });
        this.state.palette = palette;
    }

    restore(count) {
        const index = count < 0 ? this.savedStates.length + count : count - 1;
        if (index >= 0 && index < this.savedStates.length) {
            this.state = this.savedStates[index];
            this.savedStates.length = index;
        }
    }

    // Coordinates

    add(a, b) {
        return { x: a.x + b.x, y: a.y + b.y };
    }

    multiply(a, b) {
        return { x: Math.trunc(a.x * b.x), y: Math.trunc(a.y * b.y) };
    }

    setWindowSize(size) {
        const { state } = this;
        if (state.mapMode < 7 || !size.x || !size.y) {
            return;
        }
        if (!this.size && this.elements.length === 0) {
            this.setSize(state.windowOrigin, size, Math.min(1, WMF_MAX_SIZE / Math.max(Math.abs(size.x), Math.abs(size.y))));
        }
        state.windowSize = size;
    }

    setViewSize(size) {
        if (this.state.mapMode >= 7 && size.x && size.y) {
            this.state.viewSize = size;
            if (!this.size && this.elements.length === 0) {
                this.size = { x: Math.abs(size.x), y: Math.abs(size.y) };
            }
        }
    }

    getScale() {
        const { mapMode, windowSize, viewSize } = this.state;
        if (WMF_FIXED_SCALES[mapMode]) {
            // Except for pixels, the vertical axis points upwards.
            return { x: WMF_FIXED_SCALES[mapMode], y: WMF_FIXED_SCALES[mapMode] * (mapMode === 1 ? 1 : -1) };
        }
        const scale = { x: viewSize.x / windowSize.x, y: viewSize.y / windowSize.y };
        if (mapMode === 7) {
            const smaller = Math.min(Math.abs(scale.x), Math.abs(scale.y));
            return { x: Math.sign(scale.x) * smaller, y: Math.sign(scale.y) * smaller };
        }
        return scale;
    }

    // Returns where a point is in the resulting image.
    map({ x, y }) {
        const { windowOrigin, viewOrigin } = this.state;
        const scale = this.getScale();
        return { x: (x - windowOrigin.x) * scale.x + viewOrigin.x, y: (y - windowOrigin.y) * scale.y + viewOrigin.y };
    }

    // Returns a rectangle in which left and top are the smaller values.
    mapBox({ left, top, right, bottom }) {
        const a = this.map({ x: left, y: top }), b = this.map({ x: right, y: bottom });
        return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
    }

    format(value) {
        return String(Number.isFinite(value) ? Number(value.toFixed(3)) : 0);
    }

    formatPoint({ x, y }) {
        return this.format(x) + " " + this.format(y);
    }

    getBoxPath({ left, top, right, bottom }) {
        return "M" + this.format(left) + " " + this.format(top) + "H" + this.format(right) + "V" + this.format(bottom) + "H" + this.format(left) + "Z";
    }

    // Clipping. It consists of one or more layers, and only what is inside of all of them is visible.
    // Each has rectangles which are either the only visible area, or excluded from it.

    addClip(boxes, isExcluded) {
        this.state.clip = this.state.clip.concat({ boxes: boxes.map((box) => this.mapBox(box)), isExcluded });
        this.simplifyClip();
    }

    simplifyClip() {
        // Programs often set the same rectangle repeatedly.
        const { clip } = this.state;
        const [ previous, last ] = clip.slice(-2);
        if (last && !previous.isExcluded && !last.isExcluded && previous.boxes.length === 1 && last.boxes.length === 1) {
            const [ a ] = previous.boxes, [ b ] = last.boxes;
            const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
            const isEmpty = box.left >= box.right || box.top >= box.bottom;
            this.state.clip = clip.slice(0, -2).concat({ boxes: isEmpty ? [] : [ box ], isExcluded: false });
        }
    }

    selectClipRegion(number) {
        const object = this.objects[number];
        this.state.clip = [];
        if (object && object.rectangles) {
            this.setClipRegion(object.rectangles);
        }
    }

    // For Windows, clipping regions are in pixels of the screen, regardless of the mapping mode. That
    // would make the picture depend on the size at which it's shown, so use the coordinates of the file.
    setClipRegion(boxes) {
        this.state.clip = [ { boxes: boxes.map((box) => this.mapBox(box)), isExcluded: false } ];
    }

    moveClip(offset) {
        const scale = this.getScale(), x = offset.x * scale.x, y = offset.y * scale.y;
        this.state.clip = this.state.clip.map(({ boxes, isExcluded }) => ({
            boxes: boxes.map((box) => ({ left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y })), isExcluded
        }));
    }

    getClipAttribute() {
        let attribute = "";
        for (const { boxes, isExcluded } of this.state.clip) {
            const path = (isExcluded ? "M-1e5 -1e5H1e5V1e5H-1e5Z" : "") + boxes.map((box) => this.getBoxPath(box)).join("");
            const id = this.define("clipPath", attribute, "<path d=\"" + path + "\"" + (isExcluded ? " clip-rule=\"evenodd\"" : "") + "/>");
            attribute = " clip-path=\"url(#" + id + ")\"";
        }
        return attribute;
    }

    // Adds something that other elements can refer to, unless it exists already. Returns its ID.
    define(element, attributes, content) {
        const key = "<" + element + attributes + ">" + content + "</" + element + ">";
        let id = this.definitions.get(key);
        if (!id) {
            id = "d" + this.definitions.size;
            this.definitions.set(key, id);
            this.outputSize += key.length;
        }
        return id;
    }

    // Colors, pens, and brushes

    getColor(color) {
        if (color >>> 24 === 1) {
            color = this.state.palette[color & 0xFFFF] || 0;
        }
        return "#" + [ color, color >> 8, color >> 16 ].map((value) => (value & 0xFF).toString(16).padStart(2, "0")).join("");
    }

    // Returns the color that a pen or brush has under the current mixing mode.
    getMixedColor(color) {
        const { mixMode } = this.state;
        const value = mixMode === 1 ? "#000000" : mixMode === 16 || mixMode === 6 ? "#ffffff" : this.getColor(color);
        return WMF_INVERTED_MIX_MODES.includes(mixMode) ? "#" + (0xFFFFFF - parseInt(value.substring(1), 16)).toString(16).padStart(6, "0") : value;
    }

    getMixStyle() {
        const { mixMode } = this.state;
        if (WMF_UNSUPPORTED_MIX_MODES.includes(mixMode)) {
            this.warnings.add("Some colors might be wrong, because of a rare way of mixing them.");
        }
        return this.getBlendStyle(WMF_MIX_BLENDING[mixMode]);
    }

    getBlendStyle(blending, isInverted) {
        const style = (blending ? "mix-blend-mode:" + blending + ";" : "") + (isInverted ? "filter:invert(1);" : "");
        return style ? " style=\"" + style + "\"" : "";
    }

    // Returns the value of the fill attribute.
    getFill(brush) {
        const { isOpaque, backColor } = this.state;
        if (!brush || brush.style === 1) {
            return "none";
        }
        if (brush.style === 2) {
            const background = isOpaque ? "<rect width=\"8\" height=\"8\" fill=\"" + this.getMixedColor(backColor) + "\"/>" : "";
            const lines = "<path d=\"" + (WMF_HATCH_PATHS[brush.hatch] || "") + "\" stroke=\"" + this.getMixedColor(brush.color) + "\"/>";
            return "url(#" + this.define("pattern", " patternUnits=\"userSpaceOnUse\" width=\"8\" height=\"8\"", background + lines) + ")";
        }
        if (brush.bitmap) {
            const { width, height } = brush.bitmap, url = this.getBitmapUrl(brush.bitmap);
            if (!url) {
                return "none";
            }
            const size = " width=\"" + width + "\" height=\"" + height + "\"";
            return "url(#" + this.define("pattern", " patternUnits=\"userSpaceOnUse\"" + size, "<image" + size + " xlink:href=\"" + url + "\"/>") + ")";
        }
        return brush.color === undefined ? "none" : this.getMixedColor(brush.color);
    }

    isPenVisible() {
        return (this.state.pen.style & 0xF) !== 5;
    }

    getPenWidth() {
        return this.state.pen.width * Math.abs(this.getScale().x);
    }

    // Returns the attributes of a line. A pen is at least one pixel wide, no matter how large the
    // picture is shown.
    getStroke(color, dashes) {
        const { style } = this.state.pen, width = this.getPenWidth();
        const isThin = width <= 1;
        const cap = [ "round", "square", "butt" ][(style >> 8) & 0xF] || "round", join = [ "round", "bevel", "miter" ][(style >> 12) & 0xF] || "round";
        return " stroke=\"" + color + "\"" + (isThin ? " vector-effect=\"non-scaling-stroke\"" : " stroke-width=\"" + this.format(width) + "\"")
            + (isThin && dashes ? " stroke-dasharray=\"" + dashes + "\"" : isThin ? "" : " stroke-linecap=\"" + cap + "\"")
            + (isThin ? "" : " stroke-linejoin=\"" + join + "\"");
    }

    // Drawing

    addElement(element) {
        this.elements.push(element);
        this.outputSize += element.length;
        this.line = null;
    }

    includePoint({ x, y }) {
        const { drawnArea } = this;
        if (Number.isFinite(x) && Number.isFinite(y)) {
            drawnArea.left = Math.min(drawnArea.left, x);
            drawnArea.top = Math.min(drawnArea.top, y);
            drawnArea.right = Math.max(drawnArea.right, x);
            drawnArea.bottom = Math.max(drawnArea.bottom, y);
        }
    }

    includeBox({ left, top, right, bottom }) {
        this.includePoint({ x: left, y: top });
        this.includePoint({ x: right, y: bottom });
    }

    // Draws a path with the current pen and brush.
    drawPath(path, isFilled) {
        const { state } = this;
        const { pen, brush } = state;
        const fill = isFilled ? this.getFill(brush) : "none";
        const isVisible = this.isPenVisible();
        if ((fill === "none" && !isVisible) || state.mixMode === 11) {
            return;
        }
        const dashes = WMF_DASHES[pen.style & 0xF];
        const rule = fill !== "none" && !state.isWinding ? " fill-rule=\"evenodd\"" : "";
        const common = this.getMixStyle() + this.getClipAttribute();
        const start = "<path d=\"" + path + "\" fill=\"" + fill + "\"" + rule;
        if (isVisible && dashes && state.isOpaque && this.getPenWidth() <= 1) {
            // The gaps have a color, too.
            this.addElement(start + this.getStroke(this.getMixedColor(state.backColor)) + common + "/>");
            this.addElement("<path d=\"" + path + "\" fill=\"none\"" + this.getStroke(this.getMixedColor(pen.color), dashes) + common + "/>");
            return;
        }
        this.addElement(start + (isVisible ? this.getStroke(this.getMixedColor(pen.color), dashes) : "") + common + "/>");
    }

    // Consecutive lines become a single path, so that they are joined properly.
    drawLine(point) {
        const { state, line } = this;
        const from = this.map(state.position), to = this.map(point);
        const { pen, clip, mixMode } = state;
        state.position = point;
        this.includePoint(from);
        this.includePoint(to);
        const isContinued = line && line.pen === pen && line.clip === clip && line.mixMode === mixMode && line.isOpaque === state.isOpaque && line.end.x === from.x && line.end.y === from.y;
        const path = (isContinued ? line.path : "M" + this.formatPoint(from)) + "L" + this.formatPoint(to);
        if (isContinued && path.length < 10000) {
            this.elements.length = line.index;
        }
        const index = this.elements.length;
        this.drawPath(isContinued && path.length >= 10000 ? "M" + this.formatPoint(from) + "L" + this.formatPoint(to) : path, false);
        this.line = path.length < 10000 ? { path, index, pen, clip, mixMode, isOpaque: state.isOpaque, end: to } : null;
    }

    drawPolygons(polygons, isClosed) {
        let path = "";
        for (const polygon of polygons) {
            const points = polygon.map((point) => this.map(point));
            points.forEach((point) => this.includePoint(point));
            if (points.length > 1) {
                path += "M" + points.map((point) => this.formatPoint(point)).join("L") + (isClosed ? "Z" : "");
            }
        }
        if (path) {
            this.drawPath(path, isClosed);
        }
    }

    // Pens of one style stay inside of the shape.
    getFrame(box) {
        const frame = this.mapBox(box);
        this.includeBox(frame);
        const inset = (this.state.pen.style & 0xF) === 6 ? Math.min(this.getPenWidth(), frame.right - frame.left, frame.bottom - frame.top) / 2 : 0;
        return { left: frame.left + inset, top: frame.top + inset, right: frame.right - inset, bottom: frame.bottom - inset };
    }

    drawRectangle(box, corner) {
        const frame = this.getFrame(box), scale = this.getScale();
        const { left, top, right, bottom } = frame;
        const x = Math.min(Math.abs(corner.x * scale.x), right - left) / 2, y = Math.min(Math.abs(corner.y * scale.y), bottom - top) / 2;
        if (!(x > 0 && y > 0)) {
            this.drawPath(this.getBoxPath(frame), true);
            return;
        }
        const arc = "A" + this.format(x) + " " + this.format(y) + " 0 0 1 ";
        this.drawPath("M" + this.formatPoint({ x: left + x, y: top }) + "H" + this.format(right - x) + arc + this.formatPoint({ x: right, y: top + y }) + "V" + this.format(bottom - y)
            + arc + this.formatPoint({ x: right - x, y: bottom }) + "H" + this.format(left + x) + arc + this.formatPoint({ x: left, y: bottom - y }) + "V" + this.format(top + y)
            + arc + this.formatPoint({ x: left + x, y: top }) + "Z", true);
    }

    getEllipsePath({ left, top, right, bottom }) {
        const y = (top + bottom) / 2, arc = "A" + this.format((right - left) / 2) + " " + this.format((bottom - top) / 2) + " 0 0 1 ";
        return "M" + this.formatPoint({ x: left, y }) + arc + this.formatPoint({ x: right, y }) + arc + this.formatPoint({ x: left, y }) + "Z";
    }

    drawEllipse(box) {
        this.drawPath(this.getEllipsePath(this.getFrame(box)), true);
    }

    // Arcs go counterclockwise. They start and end in the directions of two points, as seen from
    // the center.
    drawArc({ type, box, start, end }) {
        const frame = this.getFrame(box);
        const radius = { x: (frame.right - frame.left) / 2, y: (frame.bottom - frame.top) / 2 };
        const center = { x: frame.left + radius.x, y: frame.top + radius.y };
        if (!(radius.x > 0 && radius.y > 0)) {
            return;
        }
        const [ first, last ] = [ start, end ].map((point) => {
            const { x, y } = this.map(point);
            return Math.atan2((y - center.y) / radius.y, (x - center.x) / radius.x);
        });
        const isPie = type === 0x081A, isArc = type === 0x0817;
        const angle = (first - last + Math.PI * 4) % (Math.PI * 2);
        if (angle < 1e-6) {
            this.drawPath(this.getEllipsePath(frame), !isArc);
            return;
        }
        const [ from, to ] = [ first, last ].map((a) => this.formatPoint({ x: center.x + Math.cos(a) * radius.x, y: center.y + Math.sin(a) * radius.y }));
        const path = "M" + from + "A" + this.formatPoint(radius) + " 0 " + (angle > Math.PI ? 1 : 0) + " 0 " + to;
        this.drawPath(path + (isPie ? "L" + this.formatPoint(center) : "") + (isArc ? "" : "Z"), !isArc);
    }

    // Fills a rectangle that is given in the coordinates of the file.
    fillBox(box, fill, blending) {
        const frame = this.mapBox(box);
        this.includeBox(frame);
        this.addElement("<path d=\"" + this.getBoxPath(frame) + "\" fill=\"" + fill + "\"" + this.getBlendStyle(blending) + this.getClipAttribute() + "/>");
    }

    drawRegion(number, brush, blending) {
        const { rectangles } = this.objects[number] || {};
        const fill = blending ? "#ffffff" : this.getFill(brush);
        if (rectangles && fill !== "none") {
            rectangles.forEach((box) => this.fillBox(box, fill, blending));
        }
    }

    // Draws a border along the inside of a region. This is for regions that are a rectangle.
    frameRegion({ region, regionBrush, size }) {
        const { rectangles } = this.objects[region] || {}, fill = this.getFill((this.objects[regionBrush] || {}).brush);
        if (!rectangles || rectangles.length === 0 || fill === "none") {
            return;
        }
        if (rectangles.length > 1) {
            this.warnings.add("The border of an area isn't shown.");
            return;
        }
        const [ { left, top, right, bottom } ] = rectangles;
        [ [ left, top, right, top + size.y ], [ left, bottom - size.y, right, bottom ], [ left, top, left + size.x, bottom ], [ right - size.x, top, right, bottom ] ].forEach((side) => {
            this.fillBox({ left: side[0], top: side[1], right: side[2], bottom: side[3] }, fill);
        });
    }

    // Returns a bitmap as a data URL, or an empty string if it's of an unknown kind.
    getBitmapUrl(bitmap) {
        const { state } = this;
        let { bytes } = bitmap;
        if (!bytes) {
            this.warnings.add("A bitmap with an unknown format isn't shown.");
            return "";
        }
        const setColor = (offset, color) => {
            const value = parseInt(this.getColor(color).substring(1), 16);
            bytes[offset] = value & 0xFF;
            bytes[offset + 1] = (value >> 8) & 0xFF;
            bytes[offset + 2] = value >> 16;
        };
        if (bitmap.isMonochrome) {
            bytes = bytes.slice();
            setColor(54, state.textColor);
            setColor(58, state.backColor);
        } else if (bitmap.indices) {
            bytes = bytes.slice();
            bitmap.indices.forEach((index, i) => setColor(bitmap.paletteStart + i * bitmap.paletteEntrySize, state.palette[index] || 0));
        }
        let text = "";
        for (let i = 0; i < bytes.length; i += 0x8000) {
            text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return "data:" + bitmap.mimeType + ";base64," + btoa(text);
    }

    drawBitmap({ operation, area, source, bitmap }) {
        const { x, y, width, height } = area;
        const code = (operation >> 16) & 0xFF;
        if (code === 0xAA) {
            return;
        }
        if (!bitmap) {
            const { color, blending } = WMF_PATTERN_OPERATIONS[code] || {};
            if (!WMF_PATTERN_OPERATIONS[code]) {
                this.warnings.add("Some areas might have the wrong color, because of a rare way of drawing them.");
            }
            const fill = color || this.getFill(this.state.brush);
            if (fill !== "none") {
                this.fillBox({ left: x, top: y, right: x + width, bottom: y + height }, fill, blending);
            }
            return;
        }
        const settings = WMF_SOURCE_OPERATIONS[code] || {};
        if (!WMF_SOURCE_OPERATIONS[code]) {
            this.warnings.add("A bitmap might look wrong, because of a rare way of drawing it.");
        }
        const url = this.getBitmapUrl(bitmap);
        const from = this.map({ x, y }), to = this.map({ x: x + width, y: y + height });
        const scale = { x: (to.x - from.x) / source.width, y: (to.y - from.y) / source.height };
        if (!url || !Number.isFinite(scale.x) || !Number.isFinite(scale.y) || scale.x === 0 || scale.y === 0) {
            return;
        }
        const frame = this.mapBox({ left: x, top: y, right: x + width, bottom: y + height });
        this.includeBox(frame);
        // The image is placed as a whole, so that the part that is needed ends up in the right place.
        const [ left, top ] = [ from.x - source.x * scale.x, from.y - source.y * scale.y ];
        const isPartial = source.x !== 0 || source.y !== 0 || Math.abs(source.width) !== bitmap.width || Math.abs(source.height) !== bitmap.height;
        const outer = this.state.clip;
        if (isPartial) {
            this.state.clip = outer.concat({ boxes: [ frame ], isExcluded: false });
        }
        const clip = this.getClipAttribute();
        this.state.clip = outer;
        this.addElement("<g" + clip + this.getBlendStyle(settings.blending, settings.isInverted) + "><image width=\"" + bitmap.width + "\" height=\"" + bitmap.height
            + "\" preserveAspectRatio=\"none\"" + (bitmap.bits === 1 ? " style=\"image-rendering:pixelated\"" : "") + " transform=\"matrix(" + [ scale.x, 0, 0, scale.y, left, top ].map((value) => String(Number(value.toFixed(6)))).join(" ") + ")\" xlink:href=\"" + url + "\"/></g>");
    }

    // Text

    getFontFamily({ name, family }) {
        const substitute = WMF_FONT_SUBSTITUTES[name.toLowerCase()];
        const quote = (text) => "'" + text.replace(/['"\\;<>&\0-\x1F]/g, "") + "'";
        return (name ? quote(name) + ", " : "") + (substitute ? quote(substitute) + ", " : "") + (name || family === 1 || family === 3 ? "" : "Arial, ") + (WMF_FONT_FAMILIES[family] || "sans-serif");
    }

    getFontWeight({ weight }) {
        return weight > 0 ? Math.max(100, Math.min(900, Math.round(weight / 100) * 100)) : 400;
    }

    // Returns measurements of a font, for a size of one pixel: how far it extends above and below the
    // baseline, the average width of a letter, and a function that measures a text.
    getFontMetrics(font) {
        const description = (font.isItalic ? "italic " : "") + this.getFontWeight(font) + " 100px " + this.getFontFamily(font);
        let metrics = this.fontMetrics.get(description);
        if (!metrics) {
            metrics = { ascent: 0.905, descent: 0.212, average: 0.45, measure: (text) => text.length * 0.5 };
            const context = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1).getContext("2d") : null;
            if (context) {
                context.font = description;
                const { fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText("x");
                const width = WMF_LETTER_WEIGHTS.reduce((sum, weight, i) => sum + weight / 1000 * context.measureText(i < 26 ? String.fromCharCode(0x61 + i) : " ").width, 0);
                metrics.average = width / 100 || metrics.average;
                metrics.ascent = fontBoundingBoxAscent / 100 || metrics.ascent;
                metrics.descent = fontBoundingBoxDescent / 100 || metrics.descent;
                metrics.measure = (text) => {
                    context.font = description;
                    return context.measureText(text).width / 100;
                };
            }
            this.fontMetrics.set(description, metrics);
        }
        return metrics;
    }

    // Returns the characters of a text, each with the number of bytes that it had.
    decodeCharacters(bytes) {
        const { charset } = this.state.font;
        if (charset === WMF_SYMBOL_CHARSET) {
            // The characters of these fonts are in a private area of Unicode.
            return Array.from(bytes, (byte) => ({ text: byte > 0x20 ? String.fromCharCode(0xF000 + byte) : " ", size: 1 }));
        }
        const decoder = new TextDecoder(WMF_CHARSETS[charset] || "windows-1252"), isDoubleByte = charset === 128 || charset === 129 || charset === 134 || charset === 136;
        const characters = [];
        for (let i = 0; i < bytes.length;) {
            const isKana = charset === 128 && bytes[i] >= 0xA0 && bytes[i] <= 0xDF;
            const size = isDoubleByte && bytes[i] > 0x80 && !isKana && i + 1 < bytes.length ? 2 : 1;
            // Control characters aren't allowed in SVG.
            characters.push({ text: decoder.decode(bytes.subarray(i, i + size)).replace(/[\0-\x1F\x7F-\x9F\uFFFE\uFFFF]/g, " "), size });
            i += size;
        }
        return characters;
    }

    drawText({ text, point, options = 0, box, distances }) {
        const { state } = this;
        const { font, textAlign } = state;
        const outerClip = state.clip;
        const color = this.getColor(state.textColor), backColor = this.getColor(state.backColor);
        if (box && (options & 2) !== 0) {
            this.fillBox(box, backColor);
        }
        if (text.length === 0) {
            return;
        }
        if (box && (options & 4) !== 0) {
            this.addClip([ box ], false);
        }

        const scale = this.getScale(), scaleX = Math.abs(scale.x), scaleY = Math.abs(scale.y);
        const metrics = this.getFontMetrics(font), lineHeight = metrics.ascent + metrics.descent;
        // A negative height doesn't include the space above the letters.
        const size = font.height < 0 ? -font.height * scaleY : font.height > 0 ? font.height * scaleY / lineHeight : 16 / lineHeight;
        const stretch = font.width !== 0 ? Math.abs(font.width) * scaleX / (metrics.average * size) || 1 : 1;

        const characters = this.decodeCharacters(text), content = characters.map((character) => character.text).join("");
        const spaces = content.split(" ").length - 1;
        let width, positions = null;
        if (distances) {
            let index = 0, position = 0;
            positions = [];
            for (const character of characters) {
                // Not always one, for some of the rarer characters
                for (let i = 0; i < character.text.length; i++) {
                    positions.push(position);
                }
                for (let i = 0; i < character.size; i++) {
                    position += distances[index++] * scaleX;
                }
            }
            width = position;
        } else {
            width = metrics.measure(content) * size * stretch + characters.length * state.characterExtra * scaleX + spaces * state.wordExtra * scaleX;
        }

        const isAtPosition = (textAlign & 1) !== 0, horizontal = textAlign & 6, vertical = textAlign & 24;
        const origin = this.map(isAtPosition ? state.position : point);
        const startX = horizontal === 6 ? -width / 2 : horizontal === 2 ? -width : 0;
        const baseline = vertical === 24 ? 0 : vertical === 8 ? -metrics.descent * size : metrics.ascent * size;
        // Counterclockwise in the coordinates of the file, in which the vertical axis can point upwards
        const degrees = font.angle * (scale.x * scale.y < 0 ? -1 : 1), angle = degrees * Math.PI / 180;
        [ [ startX, baseline - size ], [ startX + width, baseline - size ], [ startX, baseline ], [ startX + width, baseline ] ].forEach(([ x, y ]) => {
            this.includePoint({ x: origin.x + x * Math.cos(angle) + y * Math.sin(angle), y: origin.y - x * Math.sin(angle) + y * Math.cos(angle) });
        });

        const transform = "translate(" + this.formatPoint(origin) + ")" + (degrees ? " rotate(" + this.format(-degrees) + ")" : "");
        let result = "<g" + this.getClipAttribute() + "><g transform=\"" + transform + "\">";
        if (state.isOpaque && (options & 2) === 0) {
            result += "<path d=\"" + this.getBoxPath({ left: startX, top: baseline - metrics.ascent * size, right: startX + width, bottom: baseline + metrics.descent * size }) + "\" fill=\"" + backColor + "\"/>";
        }
        const x = positions ? positions.map((position) => this.format((startX + position) / stretch)).join(" ") : this.format((horizontal === 0 ? 0 : startX) / stretch);
        const decoration = [ font.isUnderlined ? "underline" : "", font.isStruckOut ? "line-through" : "" ].filter((name) => name).join(" ");
        result += "<text xml:space=\"preserve\" x=\"" + x + "\" y=\"" + this.format(baseline) + "\" font-family=\"" + this.getFontFamily(font) + "\" font-size=\"" + this.format(size) + "\""
            + (this.getFontWeight(font) !== 400 ? " font-weight=\"" + this.getFontWeight(font) + "\"" : "") + (font.isItalic ? " font-style=\"italic\"" : "")
            + (decoration ? " text-decoration=\"" + decoration + "\"" : "") + " fill=\"" + color + "\""
            + (state.characterExtra && !positions ? " letter-spacing=\"" + this.format(state.characterExtra * scaleX / stretch) + "\"" : "")
            + (state.wordExtra && !positions ? " word-spacing=\"" + this.format(state.wordExtra * scaleX / stretch) + "\"" : "")
            + (Math.abs(stretch - 1) > 0.001 ? " transform=\"scale(" + this.format(stretch) + " 1)\"" : "") + ">"
            + content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</text></g></g>";
        this.addElement(result);
        state.clip = outerClip;
        if (isAtPosition && scaleX > 0) {
            state.position = { x: state.position.x + width / scale.x * (horizontal === 2 ? -1 : horizontal === 6 ? 0 : 1), y: state.position.y };
        }
    }

    // Returns the picture as a Blob, or null if nothing was drawn.
    getSvg() {
        if (this.elements.length === 0) {
            return null;
        }
        let left = 0, top = 0, { x: width, y: height } = this.size || { x: 0, y: 0 }, scale = 1;
        if (!this.size) {
            const { drawnArea } = this;
            left = drawnArea.left - 1;
            top = drawnArea.top - 1;
            width = drawnArea.right - left + 1;
            height = drawnArea.bottom - top + 1;
            scale = Math.min(1, WMF_MAX_SIZE / Math.max(width, height));
        }
        if (!(width > 0 && height > 0)) {
            return null;
        }
        const box = [ left, top, width, height ].map((value) => this.format(value));
        const definitions = Array.from(this.definitions, ([ definition, id ]) => definition.replace(/^<\w+/, "$& id=\"" + id + "\"")).join("");
        return new Blob([
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"" + this.format(Math.max(1, width * scale)) + "\" height=\"" + this.format(Math.max(1, height * scale)) + "\" viewBox=\"" + box.join(" ")
                + "\" preserveAspectRatio=\"none\"><defs>" + definitions + "</defs><rect x=\"" + box[0] + "\" y=\"" + box[1] + "\" width=\"" + box[2] + "\" height=\"" + box[3] + "\" fill=\"#ffffff\"/>\n",
            this.elements.join("\n"),
            "</svg>"
        ], { type: "image/svg+xml" });
    }
}
