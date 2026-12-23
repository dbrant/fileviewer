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
 Converts a DXF drawing (see fileDxf.js) to SVG. This happens in two steps. The entities are first
 turned into a flat list of items, whose coordinates are three-dimensional and relative to the
 whole drawing. Then these are projected, which can be done from several directions.

 An item is one of these:
 { path, stroke, fill, width, weight, dash }     A line or an area
 { text, matrix, bounds, stroke }                Text, from the functions in dxfText.js
 { point, stroke }                               A dot, or the symbol that the drawing uses for points
 { origin, direction, isRay, stroke }            An infinite line
 { viewport }                                    A view of the model, in a layout
 */

// Special values for colors, which are otherwise RGB values. The foreground is black or white,
// depending on the background.
const DXF_FOREGROUND = -1, DXF_BACKGROUND = -2;

// AutoCAD shows the model on a dark background, which the colors are chosen for, and layouts on paper.
const DXF_MODEL_COLORS = { background: 0x212830, foreground: 0xFFFFFF };
const DXF_PAPER_COLORS = { background: 0xFFFFFF, foreground: 0x000000 };

// The longer side of the picture, in pixels
const DXF_PICTURE_SIZE = 1600;

// Limits for drawings that are too complex to show, or that are damaged
const DXF_MAX_POINTS = 3000000;
const DXF_MAX_POINTS_WRITTEN = 5000000;
const DXF_MAX_DEPTH = 32;
const DXF_MAX_COPIES = 100000;
const DXF_MAX_HATCH_LINES = 50000;
const DXF_MAX_DASHES = 5000;

const DXF_IDENTITY = [ 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0 ];

const DXF_VIEW_DIRECTIONS = { Top: [ 0, 0, 1 ], Front: [ 0, -1, 0 ], Right: [ 1, 0, 0 ], Isometric: [ 1, -1, 1 ] };

const dxfAdd = (a, b) => [ a[0] + b[0], a[1] + b[1], a[2] + b[2] ];
const dxfSubtract = (a, b) => [ a[0] - b[0], a[1] - b[1], a[2] - b[2] ];
const dxfScale = (a, factor) => [ a[0] * factor, a[1] * factor, a[2] * factor ];
const dxfDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dxfCross = (a, b) => [ a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0] ];
const dxfLength = (a) => Math.hypot(a[0], a[1], a[2]);
const dxfNormalize = (a) => dxfScale(a, 1 / (dxfLength(a) || 1));
const dxfRadians = (degrees) => degrees * Math.PI / 180;

// Matrices consist of the three axes, followed by the origin.
function dxfTransform(m, p) {
    return [ m[0] * p[0] + m[3] * p[1] + m[6] * p[2] + m[9], m[1] * p[0] + m[4] * p[1] + m[7] * p[2] + m[10], m[2] * p[0] + m[5] * p[1] + m[8] * p[2] + m[11] ];
}

function dxfTransformDirection(m, p) {
    return [ m[0] * p[0] + m[3] * p[1] + m[6] * p[2], m[1] * p[0] + m[4] * p[1] + m[7] * p[2], m[2] * p[0] + m[5] * p[1] + m[8] * p[2] ];
}

// Returns a matrix that applies the second one first.
function dxfMultiply(a, b) {
    return a === DXF_IDENTITY ? b : b === DXF_IDENTITY ? a
        : [ ...dxfTransformDirection(a, b.slice(0, 3)), ...dxfTransformDirection(a, b.slice(3, 6)), ...dxfTransformDirection(a, b.slice(6, 9)), ...dxfTransform(a, b.slice(9, 12)) ];
}

function dxfPlace(origin, angle, scale) {
    const cos = Math.cos(angle), sin = Math.sin(angle), [ x, y, z ] = scale || [ 1, 1, 1 ];
    return [ cos * x, sin * x, 0, -sin * y, cos * y, 0, 0, 0, z, ...origin ];
}

// Flat entities have a coordinate system of their own, given only by the direction that they face.
function dxfGetEntityMatrix(record) {
    const direction = record.getPoint(210);
    if (!direction || direction[0] === 0 && direction[1] === 0 && direction[2] >= 0) {
        return DXF_IDENTITY;
    }
    const z = dxfNormalize(direction);
    const x = dxfNormalize(dxfCross(Math.abs(z[0]) < 1 / 64 && Math.abs(z[1]) < 1 / 64 ? [ 0, 1, 0 ] : [ 0, 0, 1 ], z));
    return [ ...x, ...dxfCross(z, x), ...z, 0, 0, 0 ];
}

// Returns the RGB value of one of AutoCAD's 255 numbered colors.
function dxfGetIndexedColor(index) {
    index = Math.trunc(Math.abs(index));
    if (index === 0 || index === 7 || index > 255) {
        return DXF_FOREGROUND;
    }
    if (index < 10) {
        return [ 0, 0xFF0000, 0xFFFF00, 0x00FF00, 0x00FFFF, 0x0000FF, 0xFF00FF, 0, 0x808080, 0xC0C0C0 ][index];
    }
    if (index >= 250) {
        return [ 51, 80, 105, 130, 190, 255 ][index - 250] * 0x010101;
    }
    // 24 hues, each with five levels of brightness and two of saturation
    const hue = Math.floor(index / 10) - 1, value = [ 1, 0.65, 0.5, 0.3, 0.15 ][index % 10 >> 1], saturation = index % 2 ? 0.5 : 1;
    const channel = (offset) => {
        const position = (offset + hue / 4) % 6;
        return Math.floor(255 * value * (1 - saturation * Math.max(0, Math.min(position, 4 - position, 1))) + 1e-6);
    };
    return channel(5) << 16 | channel(3) << 8 | channel(1);
}

// Colors in newer objects have their type in the upper byte.
function dxfGetTypedColor(value, byBlock, byLayer) {
    switch (value >>> 24) {
        case 0xC0: return byLayer;
        case 0xC2: return value & 0xFFFFFF;
        case 0xC3: return dxfGetIndexedColor(value & 0xFF);
        default: return byBlock;
    }
}

// A sequence of lines and Bézier curves
class DxfPath {

    constructor() {
        this.commands = [];
        this.points = [];
    }

    moveTo(p) {
        this.commands.push("M");
        this.points.push(p);
        return this;
    }

    lineTo(p) {
        this.commands.push("L");
        this.points.push(p);
        return this;
    }

    curveTo(p1, p2, p) {
        this.commands.push("C");
        this.points.push(p1, p2, p);
        return this;
    }

    close() {
        this.commands.push("Z");
        return this;
    }

    get isEmpty() {
        return this.points.length === 0;
    }

    get last() {
        return this.points[this.points.length - 1];
    }

    addLines(points, isClosed) {
        points.forEach((p, i) => i === 0 ? this.moveTo(p) : this.lineTo(p));
        return isClosed ? this.close() : this;
    }

    // Adds part of an ellipse, given by its center and the vectors to the points at 0 and 90 degrees.
    // Continues the path if there already is one, unless it's told not to.
    addEllipse(center, u, v, start, end, isSeparate) {
        const at = (angle) => {
            const cos = Math.cos(angle), sin = Math.sin(angle);
            return [ center[0] + u[0] * cos + v[0] * sin, center[1] + u[1] * cos + v[1] * sin, center[2] + u[2] * cos + v[2] * sin ];
        };
        const slope = (angle, factor) => {
            const cos = Math.cos(angle) * factor, sin = Math.sin(angle) * factor;
            return [ v[0] * cos - u[0] * sin, v[1] * cos - u[1] * sin, v[2] * cos - u[2] * sin ];
        };
        // Damaged files can have arcs with any number of turns.
        end = Math.max(start - 2 * Math.PI, Math.min(end, start + 2 * Math.PI));
        const count = Math.max(1, Math.ceil(Math.abs(end - start) / (Math.PI / 4) - 1e-6)), step = (end - start) / count;
        const factor = 4 / 3 * Math.tan(step / 4);
        if (this.isEmpty || isSeparate) {
            this.moveTo(at(start));
        }
        for (let i = 0; i < count; i++) {
            const from = start + i * step, to = from + step, p = at(to);
            this.curveTo(dxfAdd(at(from), slope(from, factor)), dxfSubtract(p, slope(to, factor)), p);
        }
        return this;
    }

    // Adds an arc to a point. The bulge is the tangent of a quarter of its angle.
    addBulge(p, bulge) {
        const from = this.last, dx = p[0] - from[0], dy = p[1] - from[1];
        if (!bulge || Math.abs(bulge) < 1e-9 || dx === 0 && dy === 0) {
            return this.lineTo(p);
        }
        const offset = (1 - bulge * bulge) / (4 * bulge);
        const center = [ (from[0] + p[0]) / 2 - dy * offset, (from[1] + p[1]) / 2 + dx * offset, p[2] ];
        const u = [ from[0] - center[0], from[1] - center[1], 0 ];
        this.addEllipse(center, u, [ -u[1], u[0], 0 ], 0, 4 * Math.atan(bulge));
        this.points[this.points.length - 1] = p;
        return this;
    }

    transform(m) {
        if (m === DXF_IDENTITY) {
            return this;
        }
        const result = new DxfPath();
        result.commands = this.commands;
        result.points = this.points.map((p) => dxfTransform(m, p));
        return result;
    }

    // Returns the path as lines: a list of { points, isClosed, corners }. The corners are the
    // indexes of the points between which there are straight lines or curves.
    flatten(steps) {
        const result = [];
        let line = null, index = 0;
        const start = (p) => {
            line = { points: [ p ], isClosed: false, corners: [ 0 ] };
            result.push(line);
        };
        this.commands.forEach((command, i) => {
            if (command === "M") {
                start(this.points[index++]);
                return;
            }
            if (command === "Z") {
                if (line) {
                    line.isClosed = true;
                    const next = line.points[0];
                    line = null;
                    if (i + 1 < this.commands.length && this.commands[i + 1] !== "M") {
                        start(next);
                    }
                }
                return;
            }
            if (command === "L") {
                line.points.push(this.points[index++]);
                line.corners.push(line.points.length - 1);
                return;
            }
            const p0 = line.points[line.points.length - 1], p1 = this.points[index], p2 = this.points[index + 1], p3 = this.points[index + 2];
            index += 3;
            for (let k = 1; k < steps; k++) {
                line.points.push(dxfGetCurvePoint(p0, p1, p2, p3, k / steps));
            }
            line.points.push(p3);
            if (this.commands[i + 1] !== "C") {
                line.corners.push(line.points.length - 1);
            }
        });
        return result;
    }

    // Calls a function for points that are enough to find out how large the path is.
    forEachPoint(callback) {
        let index = 0, last = null;
        this.commands.forEach((command) => {
            if (command === "C") {
                const [ p1, p2, p3 ] = [ this.points[index], this.points[index + 1], this.points[index + 2] ];
                callback(dxfGetCurvePoint(last, p1, p2, p3, 0.25));
                callback(dxfGetCurvePoint(last, p1, p2, p3, 0.5));
                callback(dxfGetCurvePoint(last, p1, p2, p3, 0.75));
                index += 2;
            }
            if (command !== "Z") {
                last = this.points[index++];
                callback(last);
            }
        });
    }
}

function dxfGetCurvePoint(p0, p1, p2, p3, t) {
    const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
    return [ a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1], a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2] ];
}

// Adds a B-spline to a path, as a Bézier curve for each part of it.
function dxfAddSpline(path, degree, knots, points, weights) {
    const count = points.length;
    degree = Math.max(1, Math.min(degree, count - 1));
    if (count < 2) {
        return;
    }
    if (knots.length !== count + degree + 1 || knots.some((knot, i) => i > 0 && knot < knots[i - 1])) {
        knots = Array.from({ length: count + degree + 1 }, (_, i) => Math.max(0, Math.min(i - degree, count - degree)));
    }
    const isRational = weights.length === count && weights.some((weight) => weight !== weights[0]) && weights.every((weight) => weight > 0);
    const controls = points.map((p, i) => isRational ? [ ...dxfScale(p, weights[i]), weights[i] ] : [ ...p, 1 ]);
    const slopes = controls.slice(1).map((p, i) => {
        const span = knots[i + degree + 1] - knots[i + 1];
        return p.map((value, k) => span > 0 ? degree * (value - controls[i][k]) / span : 0);
    });
    // De Boor's algorithm
    const evaluate = (values, order, offset, span, t) => {
        const d = [];
        for (let i = 0; i <= order; i++) {
            d.push(values[span - offset - order + i]);
        }
        for (let r = 1; r <= order; r++) {
            for (let i = order; i >= r; i--) {
                const low = knots[span - order + i], high = knots[span + 1 + i - r], factor = high > low ? (t - low) / (high - low) : 0;
                d[i] = d[i].map((value, k) => d[i - 1][k] * (1 - factor) + value * factor);
            }
        }
        return d[order];
    };
    const at = (span, t) => {
        const p = evaluate(controls, degree, 0, span, t), slope = evaluate(slopes, degree - 1, 1, span, t);
        const point = dxfScale(p, 1 / p[3]);
        return { point, slope: [ 0, 1, 2 ].map((k) => (slope[k] - point[k] * slope[3]) / p[3]) };
    };
    const parts = degree <= 3 && !isRational ? 1 : 4;
    for (let span = degree; span < count; span++) {
        const length = (knots[span + 1] - knots[span]) / parts;
        if (!(length > 0)) {
            continue;
        }
        for (let i = 0; i < parts; i++) {
            const from = at(span, knots[span] + i * length), to = at(span, knots[span] + (i + 1) * length);
            if (path.isEmpty) {
                path.moveTo(from.point);
            }
            path.curveTo(dxfAdd(from.point, dxfScale(from.slope, length / 3)), dxfSubtract(to.point, dxfScale(to.slope, length / 3)), to.point);
        }
    }
}

// Adds a smooth curve through the given points.
function dxfAddCurveThrough(path, points) {
    if (path.isEmpty) {
        path.moveTo(points[0]);
    }
    for (let i = 1; i < points.length; i++) {
        const before = points[i - 2] || points[i - 1], from = points[i - 1], to = points[i], after = points[i + 1] || to;
        path.curveTo(dxfAdd(from, dxfScale(dxfSubtract(to, before), 1 / 6)), dxfSubtract(to, dxfScale(dxfSubtract(after, from), 1 / 6)), to);
    }
}

// Keeps track of the area that a view covers.
class DxfBounds {

    constructor() {
        this.left = this.bottom = Infinity;
        this.right = this.top = -Infinity;
    }

    add(x, y) {
        if (isFinite(x) && isFinite(y)) {
            this.left = Math.min(this.left, x);
            this.right = Math.max(this.right, x);
            this.bottom = Math.min(this.bottom, y);
            this.top = Math.max(this.top, y);
        }
    }

    get isEmpty() {
        return !(this.right >= this.left);
    }

    get width() {
        return this.right - this.left;
    }

    get height() {
        return this.top - this.bottom;
    }
}

class DxfRenderer {

    constructor(drawing) {
        this.drawing = drawing;
        this.warnings = new Set();
        this.unsupported = new Map();
        this.missingBlocks = new Set();
        this.pointCount = 0;
        this.copyCount = 0;

        const index = (name) => new Map(drawing.getTable(name).map((record) => [ dxfNormalizeName(record.get(2)), record ]));
        this.layers = index("LAYER");
        this.lineTypes = index("LTYPE");
        this.textStyles = index("STYLE");
        this.dimensionStyles = index("DIMSTYLE");
        this.linkedTexts = this.findLinkedTexts();
        this.objects = new Map(drawing.objects.map((record) => [ dxfNormalizeHandle(record.get(5, "")), record ]));
        this.styleHandles = new Map(drawing.getTable("STYLE").map((record) => [ dxfNormalizeHandle(record.get(5, "")), record ]));
        this.layerHandles = new Map(drawing.getTable("LAYER").map((record) => [ dxfNormalizeHandle(record.get(5, "")), dxfNormalizeName(record.get(2)) ]));
        this.blockHandles = new Map(drawing.getTable("BLOCK_RECORD").map((record) => [ dxfNormalizeHandle(record.get(5, "")), dxfNormalizeName(record.get(2)) ]));
        this.fonts = new Map();
        this.lineTypeScale = Math.abs(drawing.getVariable("$LTSCALE", 1)) || 1;
        this.items = [];
    }

    // Returns the different ways to look at the drawing: { name, isFirst, getSvg }.
    getViews() {
        const { drawing } = this, views = [];
        const block = (name) => drawing.blocks.has(name) ? drawing.blocks.get(name).entities : [];
        const isPaper = (record) => record.get(67, 0) === 1;
        const modelItems = this.getItems(block("*MODEL_SPACE").concat(drawing.entities.filter((record) => !isPaper(record))));
        if (modelItems.length > 0) {
            this.addModelViews(views, modelItems);
        }

        const paperEntities = drawing.entities.filter(isPaper);
        this.getLayouts().forEach(({ name, blockName, record }) => {
            const entities = block(blockName).concat(blockName === "*PAPER_SPACE" ? paperEntities : []);
            // The first viewport is the view of the layout itself.
            this.mainViewport = entities.find((entity) => entity.type === "VIEWPORT" && entity.get(69) === 1) || entities.find((entity) => entity.type === "VIEWPORT");
            const items = this.getItems(entities, modelItems);
            if (items.length > 0) {
                views.push(new DxfView(this, name, items, DXF_VIEW_DIRECTIONS.Top, { layout: record || new DxfRecord("") }));
            }
        });
        if (views.length > 0 && !views.some((view) => view.isFirst)) {
            views[0].isFirst = true;
        }
        this.addWarnings();
        return views;
    }

    addModelViews(views, items) {
        const sizes = this.getExtent(items), size = Math.max(...sizes);
        const addView = (name, direction, options) => {
            const view = new DxfView(this, name, items, direction, options || {});
            views.push(view);
            return view;
        };
        if (!(sizes[2] > size * 1e-5)) {
            addView("Model", DXF_VIEW_DIRECTIONS.Top);
            return;
        }
        // Not all drawings with a third dimension are really meant to be seen from other directions,
        // so start with the one from the top, unless there's nothing to see there or it was saved with another one.
        const saved = this.drawing.getTable("VPORT").find((record) => dxfNormalizeName(record.get(2)) === "*ACTIVE");
        const direction = saved && dxfNormalize(saved.getPoint(16, [ 0, 0, 1 ]));
        const isTilted = direction && dxfLength(direction) > 0 && Math.abs(direction[2]) < 0.999;
        if (isTilted) {
            addView("Saved view", direction, { isShaded: true, twist: dxfRadians(saved.get(51, 0)) }).isFirst = true;
        }
        const flat = sizes.findIndex((value) => value <= size * 1e-5);
        Object.keys(DXF_VIEW_DIRECTIONS).forEach((name) => {
            const view = addView(name, DXF_VIEW_DIRECTIONS[name], { isShaded: name !== "Top" });
            view.isFirst = !isTilted && name === (flat === 1 ? "Front" : flat === 0 ? "Right" : "Top");
        });
    }

    getExtent(items) {
        const low = [ Infinity, Infinity, Infinity ], high = [ -Infinity, -Infinity, -Infinity ];
        items.forEach((item) => this.forEachPoint(item, (p) => {
            for (let i = 0; i < 3; i++) {
                low[i] = Math.min(low[i], p[i]);
                high[i] = Math.max(high[i], p[i]);
            }
        }));
        return low.map((value, i) => Math.max(0, high[i] - value) || 0);
    }

    // Layouts are pages for printing, which mostly consist of views of the model.
    getLayouts() {
        const layouts = [];
        this.drawing.objects.filter(({ type }) => type === "LAYOUT").forEach((record) => {
            // The first part has the settings for the printer.
            const start = record.groups.findIndex((value, i) => i % 2 === 1 && value === "AcDbLayout" && record.groups[i - 1] === 100);
            const settings = new DxfRecord("LAYOUT");
            settings.groups = start < 0 ? record.groups : record.groups.slice(start + 1);
            const blockName = this.blockHandles.get(dxfNormalizeHandle(settings.getAll(330).pop() || ""));
            if (blockName && blockName.startsWith("*PAPER_SPACE")) {
                layouts.push({ name: dxfDecodeText(settings.get(1, "Layout")), blockName, record: settings, order: settings.get(71, 0), units: record.get(72, 1) });
            }
        });
        layouts.forEach((layout) => { layout.record.isInches = layout.units === 0; });
        if (!layouts.some(({ blockName }) => blockName === "*PAPER_SPACE")) {
            layouts.unshift({ name: "Layout", blockName: "*PAPER_SPACE", order: -1 });
        }
        return layouts.sort((a, b) => a.order - b.order);
    }

    addWarnings() {
        if (this.unsupported.size > 0) {
            this.warnings.add("These parts of the drawing can't be shown: " + Array.from(this.unsupported, ([ type, count ]) => dxfGetEntityName(type) + (count > 1 ? " × " + count : "")).join(", ") + ".");
        }
        if (this.missingBlocks.size > 0) {
            this.warnings.add("The drawing refers to other files, which aren't shown: " + Array.from(this.missingBlocks).slice(0, 10).join(", ") + (this.missingBlocks.size > 10 ? ", …" : "."));
        }
        if (this.isTooComplex) {
            this.warnings.add("This drawing is too complex to show all of it.");
        }
    }

    getItems(entities, modelItems) {
        this.items = [];
        this.modelItems = modelItems;
        const context = { matrix: DXF_IDENTITY, blocks: [], layers: [], layer: "0", color: DXF_FOREGROUND, alpha: 1, weight: 0, lineType: "CONTINUOUS", clip: null };
        this.drawEntities(this.sortEntities(entities), context);
        return this.items;
    }

    // Applies the order in which entities are drawn, if it's not the one of the file.
    sortEntities(entities) {
        const order = new Map();
        this.drawing.objects.filter(({ type }) => type === "SORTENTSTABLE").forEach(({ groups }) => {
            for (let i = 0; i + 2 < groups.length; i += 2) {
                if (groups[i] === 331 && groups[i + 2] === 5) {
                    order.set(dxfNormalizeHandle(groups[i + 1]), parseInt(groups[i + 3], 16));
                }
            }
        });
        if (order.size === 0) {
            return entities;
        }
        const keys = new Map(entities.map((record) => {
            const handle = dxfNormalizeHandle(record.get(5, ""));
            return [ record, order.has(handle) ? order.get(handle) : parseInt(handle, 16) || 0 ];
        }));
        return entities.slice().sort((a, b) => keys.get(a) - keys.get(b));
    }

    drawEntities(entities, context) {
        for (const record of entities) {
            if (this.pointCount > DXF_MAX_POINTS) {
                this.isTooComplex = true;
                return;
            }
            const draw = this["draw_" + record.type.replace(/^3D/, "THREE_D")];
            if (draw) {
                const style = this.getStyle(record, context);
                if (style) {
                    draw.call(this, record, style, context);
                }
            } else if (![ "SEQEND", "VERTEX", "LIGHT", "REPEAT", "ENDREP", "ENDTAB", "ATTRIB", "SUN", "CAMERA", "" ].includes(record.type)) {
                this.unsupported.set(record.type, (this.unsupported.get(record.type) || 0) + 1);
            }
        }
    }

    // Returns the properties that all kinds of entities have in common, or null if it's not visible.
    getStyle(record, context) {
        const name = dxfNormalizeName(record.get(8, "0"));
        // What is on layer 0 of a block takes the layer of the block reference.
        const layerName = name === "0" && context.blocks.length > 0 ? context.layer : name;
        const layer = this.layers.get(layerName);
        const layerColor = layer ? layer.get(62, 7) : 7;
        if (record.get(60, 0) === 1 || layer && layer.get(70, 0) & 1 || layerColor < 0 && record.type !== "INSERT") {
            return null;
        }
        const getLayerColor = () => {
            const trueColor = layer && layer.get(420);
            return trueColor !== undefined ? trueColor & 0xFFFFFF : dxfGetIndexedColor(layerColor);
        };
        const index = Math.trunc(Math.abs(record.get(62, 256))), trueColor = record.get(420);
        const color = trueColor !== undefined ? trueColor & 0xFFFFFF : index === 0 ? context.color : index >= 256 ? getLayerColor() : dxfGetIndexedColor(index);

        const transparency = record.get(440, 0), type = transparency >>> 24;
        const alpha = type === 2 ? (transparency & 0xFF) / 255 : type === 1 ? context.alpha : 1;

        let weight = record.get(370, -1);
        weight = weight === -2 ? context.weight : Math.max(0, weight === -1 ? (layer ? layer.get(370, 0) : 0) : weight) / 100;

        let lineType = dxfNormalizeName(record.get(6, "BYLAYER"));
        lineType = lineType === "BYBLOCK" ? context.lineType : lineType === "BYLAYER" || !lineType ? dxfNormalizeName(layer ? layer.get(6, "") : "") : lineType;
        return { color, alpha, weight, lineType, dash: this.getDash(lineType, record.get(48, 1)), layer: layerName, layers: context.layers, matrix: context.matrix, clip: context.clip };
    }

    // Returns the lengths of the dashes and gaps (which are negative) of a type of line.
    getDash(name, scale) {
        const record = this.lineTypes.get(name);
        if (!record) {
            return null;
        }
        if (!record.lengths) {
            const lengths = record.getAll(49), first = lengths.findIndex((length) => length >= 0);
            record.lengths = first < 0 || !lengths.some((length) => length < 0) ? [] : lengths.slice(first).concat(lengths.slice(0, first));
        }
        return record.lengths.length > 0 ? record.lengths.map((length) => length * this.lineTypeScale * (Math.abs(scale) || 1)) : null;
    }

    addItem(style, item) {
        this.items.push(Object.assign({ stroke: null, fill: null, alpha: style.alpha, layer: style.layer, layers: style.layers, clip: style.clip }, item));
        this.pointCount += item.path ? item.path.points.length : 1;
    }

    // Adds a line, whose coordinates are relative to the entity's own coordinate system, if it has one.
    addLine(path, style, record, options) {
        if (path.isEmpty) {
            return;
        }
        const matrix = options && options.isFlat ? dxfMultiply(style.matrix, dxfGetEntityMatrix(record)) : style.matrix;
        this.addItem(style, Object.assign({ path: path.transform(matrix), stroke: style.color, weight: style.weight, dash: style.dash }, options));
        const thickness = record ? record.get(39, 0) : 0;
        if (thickness) {
            this.addWalls(path, style, matrix, thickness);
        }
    }

    // The thickness turns lines into walls. It can be seen only from the side.
    addWalls(path, style, matrix, thickness) {
        const top = [ 0, 0, thickness ];
        path.flatten(4).forEach(({ points, isClosed }) => {
            const all = isClosed ? points.concat([ points[0] ]) : points;
            for (let i = 1; i < all.length; i++) {
                const wall = [ all[i - 1], all[i], dxfAdd(all[i], top), dxfAdd(all[i - 1], top) ].map((p) => dxfTransform(matrix, p));
                this.addItem(style, { path: new DxfPath().addLines(wall, true), stroke: style.color, isFace: true, isWall: true });
            }
        });
    }

    addFace(points, style, isVisible) {
        const path = new DxfPath().addLines(points, true).transform(style.matrix);
        if (isVisible.every((value) => value)) {
            this.addItem(style, { path, stroke: style.color, isFace: true });
            return;
        }
        // Some of the edges are hidden.
        this.addItem(style, { path, stroke: null, faceColor: style.color, isFace: true });
        const edges = new DxfPath();
        points.forEach((p, i) => {
            if (isVisible[i]) {
                edges.moveTo(p).lineTo(points[(i + 1) % points.length]);
            }
        });
        if (!edges.isEmpty) {
            this.addItem(style, { path: edges.transform(style.matrix), stroke: style.color });
        }
    }

    draw_LINE(record, style) {
        const start = record.getPoint(10, [ 0, 0, 0 ]), end = record.getPoint(11, [ 0, 0, 0 ]);
        // In the first versions, a line had just one elevation.
        start[2] = record.get(30, record.get(38, 0));
        end[2] = record.get(31, record.get(38, 0));
        this.addLine(new DxfPath().moveTo(start).lineTo(end), style, record);
    }

    draw_THREE_DLINE(record, style) {
        this.draw_LINE(record, style);
    }

    draw_POINT(record, style) {
        this.addItem(style, { point: dxfTransform(style.matrix, record.getPoint(10, [ 0, 0, 0 ])), stroke: style.color });
    }

    draw_CIRCLE(record, style) {
        this.drawArc(record, style, 0, 2 * Math.PI);
    }

    draw_ARC(record, style) {
        const start = dxfRadians(record.get(50, 0));
        let end = dxfRadians(record.get(51, 360));
        end = start + ((end - start) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
        this.drawArc(record, style, start, end === start ? start + 2 * Math.PI : end);
    }

    drawArc(record, style, start, end) {
        const center = this.getFlatPoint(record), radius = Math.abs(record.get(40, 0));
        const path = new DxfPath().addEllipse(center, [ radius, 0, 0 ], [ 0, radius, 0 ], start, end);
        if (end - start === 2 * Math.PI) {
            path.close();
        }
        this.addLine(path, style, record, { isFlat: true });
    }

    getFlatPoint(record, code) {
        const point = record.getPoint(code || 10, [ 0, 0, 0 ]);
        point[2] = record.get((code || 10) + 20, record.get(38, 0));
        return point;
    }

    draw_ELLIPSE(record, style) {
        const u = record.getPoint(11, [ 1, 0, 0 ]), normal = dxfNormalize(record.getPoint(210, [ 0, 0, 1 ]));
        const start = record.get(41, 0);
        let end = record.get(42, 2 * Math.PI);
        while (end <= start && isFinite(start) && Math.abs(end) < 100) {
            end += 2 * Math.PI;
        }
        const path = new DxfPath().addEllipse(record.getPoint(10, [ 0, 0, 0 ]), u, dxfScale(dxfCross(normal, u), record.get(40, 1)), start, end);
        if (Math.abs(end - start - 2 * Math.PI) < 1e-6) {
            path.close();
        }
        this.addLine(path, style, record);
    }

    draw_SPLINE(record, style) {
        const path = new DxfPath(), controls = record.getPoints(10), fits = record.getPoints(11);
        if (controls.length > 1) {
            dxfAddSpline(path, record.get(71, 3), record.getAll(40), controls, record.getAll(41));
        } else if (fits.length > 1) {
            dxfAddCurveThrough(path, fits);
        }
        this.addLine(path, style, record);
    }

    draw_HELIX(record, style) {
        this.draw_SPLINE(record, style);
    }

    draw_LWPOLYLINE(record, style) {
        const vertices = [], { groups } = record, elevation = record.get(38, 0), width = record.get(43, 0);
        let vertex = null;
        for (let i = 0; i < groups.length; i += 2) {
            const value = groups[i + 1];
            if (groups[i] === 10) {
                vertex = { point: [ value, 0, elevation ], bulge: 0, start: width, end: width };
                vertices.push(vertex);
            } else if (vertex) {
                switch (groups[i]) {
                    case 20: vertex.point[1] = value; break;
                    case 40: vertex.start = value; break;
                    case 41: vertex.end = value; break;
                    case 42: vertex.bulge = value; break;
                }
            }
        }
        this.drawPolyline(vertices, record, style, true);
    }

    draw_POLYLINE(record, style) {
        const flags = record.get(70, 0), vertices = record.children || [];
        if (flags & 64) {
            this.drawPolyfaceMesh(vertices, style);
            return;
        }
        // Smoothed polylines also contain the points that they were made from.
        const visible = vertices.filter((vertex) => !(vertex.get(70, 0) & 16));
        if (flags & 16) {
            const isSmooth = flags & 4 && visible.length < vertices.length;
            this.drawPolygonMesh(visible, isSmooth ? record.get(73, 0) : record.get(71, 0), isSmooth ? record.get(74, 0) : record.get(72, 0), flags, style);
            return;
        }
        if (flags & 8) {
            const points = visible.map((vertex) => vertex.getPoint(10, [ 0, 0, 0 ]));
            this.addLine(new DxfPath().addLines(points, flags & 1), style, record, { isContinuous: (flags & 128) !== 0 });
            return;
        }
        const elevation = record.get(30, record.get(38, 0)), start = record.get(40, 0), end = record.get(41, 0);
        this.drawPolyline(visible.map((vertex) => ({
            point: [ vertex.get(10, 0), vertex.get(20, 0), elevation ], bulge: vertex.get(42, 0), start: vertex.get(40, start), end: vertex.get(41, end)
        })), record, style, true);
    }

    // Draws a polyline whose lines can be arcs, and can have a width.
    drawPolyline(vertices, record, style) {
        const flags = record.get(70, 0), isClosed = (flags & 1) !== 0 && vertices.length > 1;
        if (vertices.length === 0) {
            return;
        }
        const path = new DxfPath().moveTo(vertices[0].point), segments = vertices.slice(0, isClosed ? undefined : -1);
        segments.forEach((vertex, i) => path.addBulge(vertices[(i + 1) % vertices.length].point, vertex.bulge));
        if (isClosed) {
            path.close();
        }
        const { start: width } = vertices[0], options = { isFlat: true, isContinuous: (flags & 128) !== 0 };
        if (segments.every(({ start, end }) => start === width && end === width)) {
            const matrix = dxfMultiply(style.matrix, dxfGetEntityMatrix(record));
            const factor = Math.sqrt(dxfLength(dxfCross(matrix.slice(0, 3), matrix.slice(3, 6))));
            this.addLine(path, style, record, Object.assign(options, { width: Math.abs(width) * factor }));
            return;
        }
        // The width changes, so these are areas rather than lines.
        const area = new DxfPath();
        segments.forEach((vertex, i) => {
            const next = vertices[(i + 1) % vertices.length].point;
            const [ { points } ] = new DxfPath().moveTo(vertex.point).addBulge(next, vertex.bulge).flatten(6);
            const left = [], right = [];
            points.forEach((p, k) => {
                const direction = dxfNormalize(dxfSubtract(points[Math.min(k + 1, points.length - 1)], points[Math.max(k - 1, 0)]));
                const half = (vertex.start + (vertex.end - vertex.start) * k / (points.length - 1)) / 2;
                left.push([ p[0] - direction[1] * half, p[1] + direction[0] * half, p[2] ]);
                right.unshift([ p[0] + direction[1] * half, p[1] - direction[0] * half, p[2] ]);
            });
            area.addLines(left.concat(right), true);
        });
        this.addLine(area, style, record, { isFlat: true, fill: style.color, dash: null });
    }

    drawPolygonMesh(vertices, rows, columns, flags, style) {
        const isClosedM = flags & 1, isClosedN = flags & 32;
        if (!(rows > 0 && columns > 0) || rows * columns > vertices.length) {
            return;
        }
        const point = (m, n) => vertices[(m % rows) * columns + n % columns].getPoint(10, [ 0, 0, 0 ]);
        for (let m = 0; m < (isClosedM ? rows : rows - 1); m++) {
            for (let n = 0; n < (isClosedN ? columns : columns - 1); n++) {
                this.addFace([ point(m, n), point(m, n + 1), point(m + 1, n + 1), point(m + 1, n) ], style, [ true ]);
            }
        }
    }

    drawPolyfaceMesh(records, style) {
        const points = [];
        records.forEach((record) => {
            const flags = record.get(70, 0);
            if (flags & 64) {
                points.push(record.getPoint(10, [ 0, 0, 0 ]));
            } else if (flags & 128) {
                // Edges are hidden if the number of the first vertex is negative.
                const indexes = [ 71, 72, 73, 74 ].map((code) => record.get(code, 0)).filter((index) => index !== 0 && points[Math.abs(index) - 1]);
                if (indexes.length > 1) {
                    this.addFace(indexes.map((index) => points[Math.abs(index) - 1]), style, indexes.map((index) => index > 0));
                }
            }
        });
    }

    draw_THREE_DFACE(record, style) {
        const points = [ 10, 11, 12, 13 ].map((code) => record.getPoint(code)).filter((p) => p);
        const flags = record.get(70, 0), visible = points.map((_, i) => !(flags & 1 << i));
        const { length } = points;
        if (length === 4 && points[3].every((value, i) => value === points[2][i])) {
            points.pop();
            visible.splice(2, 1);
        }
        if (points.length > 1) {
            this.addFace(points, style, visible);
        }
    }

    draw_MESH(record, style) {
        const { groups } = record, points = [];
        // There can be a preview of the mesh in front of it, which uses the same group code.
        const start = Math.max(0, groups.indexOf("AcDbSubDMesh"));
        let position = groups.findIndex((value, i) => i % 2 === 0 && i > start && value === 92);
        const count = position < 0 ? 0 : groups[position + 1];
        for (position += 2; position < groups.length && points.length < count; position += 6) {
            points.push([ groups[position + 1], groups[position + 3], groups[position + 5] ]);
        }
        const end = position + 2 + (groups[position] === 93 ? groups[position + 1] * 2 : 0);
        for (position += 2; position < end;) {
            const size = groups[position + 1], face = [];
            for (let i = 1; i <= size && position + i * 2 < groups.length; i++) {
                face.push(points[groups[position + i * 2 + 1]]);
            }
            position += 2 + Math.max(0, size) * 2;
            if (face.length > 1 && face.every((p) => p)) {
                this.addFace(face, style, [ true ]);
            }
        }
    }

    draw_SOLID(record, style) {
        const points = [ 10, 11, 13, 12 ].map((code) => this.getFlatPoint(record, code));
        if (record.get(13) === undefined) {
            points.splice(2, 1);
        }
        const isFilled = this.drawing.getVariable("$FILLMODE", 1) !== 0;
        this.addLine(new DxfPath().addLines(points, true), style, record, { isFlat: true, fill: isFilled ? style.color : null, dash: null });
    }

    draw_TRACE(record, style) {
        this.draw_SOLID(record, style);
    }

    draw_XLINE(record, style) {
        this.addItem(style, {
            origin: dxfTransform(style.matrix, record.getPoint(10, [ 0, 0, 0 ])), direction: dxfTransformDirection(style.matrix, record.getPoint(11, [ 1, 0, 0 ])),
            isRay: record.type === "RAY", stroke: style.color
        });
    }

    draw_RAY(record, style) {
        this.draw_XLINE(record, style);
    }

    draw_MLINE(record, style, context) {
        const definition = this.objects.get(dxfNormalizeHandle(record.get(340, ""))), { groups } = record;
        const colors = definition ? definition.getAll(62).slice(1) : [];
        // For each vertex, the direction in which the lines are offset, followed by their offsets
        const vertices = [];
        let vertex = null, offset = null;
        for (let i = 0; i < groups.length; i += 2) {
            const code = groups[i], value = groups[i + 1];
            if (code === 11) {
                vertex = { point: [ value, 0, 0 ], direction: [ 0, 0, 0 ], offsets: [] };
                vertices.push(vertex);
            } else if (vertex) {
                if (code === 21 || code === 31) {
                    vertex.point[code === 21 ? 1 : 2] = value;
                } else if (code === 13 || code === 23 || code === 33) {
                    vertex.direction[(code - 13) / 10] = value;
                } else if (code === 74) {
                    offset = null;
                } else if (code === 41 && offset === null) {
                    offset = value;
                    vertex.offsets.push(value);
                }
            }
        }
        const count = vertices.reduce((max, { offsets }) => Math.max(max, offsets.length), 0);
        for (let i = 0; i < count; i++) {
            const points = vertices.filter(({ offsets }) => i < offsets.length).map((item) => dxfAdd(item.point, dxfScale(item.direction, item.offsets[i])));
            const color = colors[i] === undefined || colors[i] === 256 ? style.color : colors[i] === 0 ? context.color : dxfGetIndexedColor(colors[i]);
            this.addLine(new DxfPath().addLines(points, record.get(71, 0) & 2), Object.assign({}, style, { color }), record);
        }
    }

    getFont(name) {
        const key = dxfNormalizeName(name || "STANDARD");
        if (!this.fonts.has(key)) {
            this.fonts.set(key, this.readFont(this.textStyles.get(key)));
        }
        return this.fonts.get(key);
    }

    readFont(record) {
        if (!record) {
            return dxfGetFont();
        }
        const data = record.getExtendedData("ACAD"), family = data.find(([ code ]) => code === 1000), flags = data.find(([ code ]) => code === 1071);
        return dxfGetFont(record.get(3), family && family[1].trim(), flags ? flags[1] : 0);
    }

    addText(text, matrix, style) {
        const [ left, bottom, right, top ] = text.bounds;
        if (text.chunks.length > 0) {
            this.addItem(style, { text, matrix, stroke: style.color, corners: [ [ left, bottom, 0 ], [ right, bottom, 0 ], [ left, top, 0 ], [ right, top, 0 ] ].map((p) => dxfTransform(matrix, p)) });
        }
        if (text.lines && text.lines.length > 0) {
            const path = new DxfPath();
            text.lines.forEach(([ x1, x2, y ]) => path.moveTo([ x1, y, 0 ]).lineTo([ x2, y, 0 ]));
            this.addItem(style, { path: path.transform(matrix), stroke: style.color });
        }
    }

    draw_TEXT(record, style) {
        this.drawText(record, record.get(1, ""), style, record.get(73, 0));
    }

    drawAttribute(record, style) {
        if (!(record.get(70, 0) & 1)) {
            this.drawText(record, record.get(1, ""), style, record.get(74, 0));
        }
    }

    draw_ATTDEF(record, style, context) {
        // In a block, these are only the places for the attributes of its references, unless the text never changes.
        const isConstant = (record.get(70, 0) & 2) !== 0;
        if (context.blocks.length === 0 || isConstant && !(record.get(70, 0) & 1)) {
            this.drawText(record, isConstant ? record.get(1, "") : record.get(2, ""), style, record.get(74, 0));
        }
    }

    drawText(record, content, style, vertical) {
        const horizontal = record.get(72, 0), textStyle = this.textStyles.get(dxfNormalizeName(record.get(7, "STANDARD")));
        const font = this.getFont(record.get(7)), spans = dxfParseLine(content, { font });
        let height = record.get(40, 0) || (textStyle ? textStyle.get(40, 0) || textStyle.get(42, 0) : 0) || 1;
        const first = this.getFlatPoint(record), second = record.get(11) !== undefined ? this.getFlatPoint(record, 11) : first;
        second[2] = first[2];
        if (spans.length === 0) {
            return;
        }
        let widthFactor = record.get(41, textStyle ? textStyle.get(41, 1) : 1) || 1, angle = dxfRadians(record.get(50, 0)), origin = horizontal || vertical ? second : first;
        let anchor = [ "start", "middle", "end", "start", "middle", "start" ][horizontal] || "start", y = 0, length = 0;
        const naturalWidth = spans.reduce((sum, { text }) => sum + dxfMeasure(text, font), 0);
        if (horizontal === 3 || horizontal === 5) {
            // The text fills the space between two points, either by its size or just by its width.
            const line = dxfSubtract(second, first);
            origin = first;
            length = Math.hypot(line[0], line[1]);
            if (length > 0) {
                angle = Math.atan2(line[1], line[0]);
                if (horizontal === 3) {
                    height = length / (naturalWidth * widthFactor || 1);
                }
                widthFactor = length / (naturalWidth * height || 1);
            }
        } else if (horizontal === 4) {
            y = -height / 2;
        } else {
            y = [ 0, height * 0.3, -height / 2, -height ][vertical] || 0;
        }
        const flags = record.get(71, 0), mirror = [ flags & 2 ? -1 : 1, flags & 4 ? -1 : 1, 1 ];
        const matrix = dxfMultiply(dxfMultiply(style.matrix, dxfGetEntityMatrix(record)), dxfPlace(origin, angle, mirror));
        const width = naturalWidth * height * widthFactor, left = anchor === "middle" ? -width / 2 : anchor === "end" ? -width : 0;
        this.addText({
            chunks: [ { x: 0, y, height, widthFactor, slant: record.get(51, textStyle ? textStyle.get(50, 0) : 0), anchor, length, spans } ],
            bounds: [ left, y - height * 0.3, left + width, y + height ]
        }, matrix, style);
    }

    // Returns the texts that are further columns of another one, by handle.
    findLinkedTexts() {
        const texts = new Map(), linked = new Map();
        [ this.drawing.entities, ...[ ...this.drawing.blocks.values() ].map((block) => block.entities) ].forEach((entities) => {
            entities.filter((entity) => entity.type === "MTEXT").forEach((entity) => texts.set(dxfNormalizeHandle(entity.get(5, "")), entity));
        });
        texts.forEach((text) => {
            const columns = dxfReadColumns(text);
            (columns ? columns.handles : []).filter((handle) => texts.has(handle) && texts.get(handle) !== text).forEach((handle) => linked.set(handle, texts.get(handle)));
        });
        return linked;
    }

    draw_MTEXT(record, style) {
        // An embedded object describes the columns. It repeats some of the group codes.
        const end = record.groups.findIndex((value, i) => i % 2 === 0 && value === 101);
        let embedded = null;
        if (end >= 0) {
            const main = new DxfRecord(record.type);
            main.groups = record.groups.slice(0, end);
            embedded = new DxfRecord("");
            embedded.groups = record.groups.slice(end + 2);
            record = main;
        }
        let columns = null;
        if (embedded && embedded.get(71, 0) > 0 && embedded.get(44, 0) > 0) {
            columns = {
                width: embedded.get(44), gutter: embedded.get(45, 0), isReversed: embedded.get(74, 0) === 1,
                heights: embedded.get(46) !== undefined ? embedded.getAll(46).map((value) => value || Infinity) : [ embedded.get(41, 0) || Infinity ]
            };
        }
        const contents = [ record ].map((text) => text.getAll(3).join("") + text.get(1, ""));
        let hasOwnFrame = false;
        if (!embedded) {
            // Before 2018, each column is a separate text, and the frame is a separate polyline.
            const handle = dxfNormalizeHandle(record.get(5, ""));
            if (this.linkedTexts.has(handle)) {
                return;
            }
            columns = dxfReadColumns(record);
            const linked = columns ? columns.handles.map((other) => this.linkedTexts.get(other)).filter((text) => text) : [];
            contents.push(...linked.map((text) => text.getAll(3).join("") + text.get(1, "")).filter((text) => text));
            if (contents.length > 1) {
                columns.heights = [ Infinity ];
            }
            hasOwnFrame = dxfReadExtendedPart(record, "ACAD_MTEXT_TEXT_BORDERS").length > 0;
        }
        const entityMatrix = dxfGetEntityMatrix(record), z = entityMatrix.slice(6, 9);
        const angle = dxfRadians(record.get(50, 0));
        const direction = record.getPoint(11) || dxfTransformDirection(entityMatrix, [ Math.cos(angle), Math.sin(angle), 0 ]);
        const textStyle = this.textStyles.get(dxfNormalizeName(record.get(7, "STANDARD")));
        this.drawParagraphs({
            contents, styleName: record.get(7), height: record.get(40, 0) || (textStyle ? textStyle.get(40, 0) : 0) || 1, width: record.get(41, 0),
            attachment: record.get(71, 1), spacing: record.get(44, 1) || 1, isExact: record.get(73, 1) === 2, position: record.getPoint(10, [ 0, 0, 0 ]), direction, z,
            background: record.get(90, 0) & 3 ? (record.get(90) & 2 ? DXF_BACKGROUND : record.get(421) !== undefined ? record.get(421) & 0xFFFFFF : dxfGetIndexedColor(record.get(63, 7))) : null,
            border: record.get(45, 1.5), hasFrame: (record.get(90, 0) & 16) !== 0 && !hasOwnFrame, columns
        }, style);
    }

    // The contents are one text, or one for each column.
    drawParagraphs({ contents, styleName, height, width, attachment, spacing, isExact, position, direction, z, background, border, hasFrame, columns }, style) {
        const textStyle = this.textStyles.get(dxfNormalizeName(styleName || "STANDARD"));
        const base = { height, widthFactor: (textStyle && textStyle.get(41, 1)) || 1, slant: textStyle ? textStyle.get(50, 0) : 0, font: this.getFont(styleName) };
        attachment = attachment >= 1 && attachment <= 9 ? attachment : 1;
        const paragraphs = contents.flatMap((content, i) => {
            const parsed = dxfParseParagraphs(content, base, [ "start", "middle", "end" ][(attachment - 1) % 3]);
            parsed[0].isColumnStart = i > 0;
            return parsed;
        });
        const text = dxfLayOutParagraphs(paragraphs, { width, attachment, spacing: Math.max(0.25, Math.min(spacing, 4)), isExact, height, columns });
        const x = dxfNormalize(direction), matrix = dxfMultiply(style.matrix, [ ...x, ...dxfNormalize(dxfCross(z, x)), ...z, ...position ]);
        if (background !== null && background !== undefined || hasFrame) {
            const margin = Math.max(0, (border || 1.5) - 1) * height, [ left, bottom, right, top ] = text.bounds;
            const box = [ [ left - margin, bottom - margin, 0 ], [ right + margin, bottom - margin, 0 ], [ right + margin, top + margin, 0 ], [ left - margin, top + margin, 0 ] ];
            this.addItem(style, { path: new DxfPath().addLines(box, true).transform(matrix), fill: hasFrame && background === null ? null : background, stroke: hasFrame ? style.color : null });
        }
        this.addText(text, matrix, style);
    }

    draw_INSERT(record, style, context) {
        const entityMatrix = dxfGetEntityMatrix(record), scale = [ 41, 42, 43 ].map((code) => record.get(code, 1) || 1), angle = dxfRadians(record.get(50, 0));
        const columns = Math.max(1, record.get(70, 1)), rows = Math.max(1, record.get(71, 1)), dx = record.get(44, 0), dy = record.get(45, 0);
        for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
                const offset = dxfPlace(this.getFlatPoint(record), angle), position = dxfTransform(offset, [ column * dx, row * dy, 0 ]);
                if (!this.drawBlock(record.get(2, ""), dxfMultiply(entityMatrix, dxfPlace(position, angle, scale)), record, style, context)) {
                    row = rows;
                    break;
                }
            }
        }
        (record.children || []).forEach((attribute) => {
            const attributeStyle = this.getStyle(attribute, Object.assign({}, context, { color: style.color, weight: style.weight, lineType: style.lineType, alpha: style.alpha }));
            if (attributeStyle) {
                this.drawAttribute(attribute, attributeStyle);
            }
        });
    }

    // Draws the contents of a block, and returns false if that's not possible.
    drawBlock(name, matrix, record, style, context) {
        const key = dxfNormalizeName(name), block = this.drawing.blocks.get(key);
        if (!block || context.blocks.includes(key) || context.blocks.length >= DXF_MAX_DEPTH || this.copyCount >= DXF_MAX_COPIES) {
            this.isTooComplex = this.isTooComplex || this.copyCount >= DXF_MAX_COPIES;
            return false;
        }
        this.copyCount++;
        const path = block.record.get(1);
        if (path && String(path).trim() && block.record.get(70, 0) & 4 && block.entities.length === 0) {
            this.missingBlocks.add(dxfDecodeText(path).trim());
        }
        const base = block.record.getPoint(10, [ 0, 0, 0 ]);
        const blockMatrix = dxfMultiply(context.matrix, dxfMultiply(matrix, [ 1, 0, 0, 0, 1, 0, 0, 0, 1, -base[0], -base[1], -base[2] ]));
        this.drawEntities(block.entities, {
            matrix: blockMatrix, blocks: context.blocks.concat(key), layers: context.layers.concat(style.layer), layer: style.layer, color: style.color, alpha: style.alpha, weight: style.weight,
            lineType: style.lineType, clip: this.getBlockClip(record, dxfMultiply(context.matrix, matrix), style) || context.clip
        });
        return true;
    }

    // Returns the outline that a block reference is clipped to, if any.
    getBlockClip(record, matrix, style) {
        const find = (dictionary, name) => {
            const { groups } = this.objects.get(dxfNormalizeHandle(dictionary)) || new DxfRecord("");
            const index = groups.findIndex((value, i) => value === name && groups[i - 1] === 3);
            return index >= 0 ? groups[index + 2] : "";
        };
        const filter = record.dictionary ? this.objects.get(dxfNormalizeHandle(find(find(record.dictionary, "ACAD_FILTER"), "SPATIAL"))) : null;
        if (!filter || filter.type !== "SPATIAL_FILTER" || filter.get(71, 1) === 0) {
            return null;
        }
        let points = filter.getPoints(10);
        if (points.length === 2) {
            const [ [ left, bottom ], [ right, top ] ] = points;
            points = [ [ left, bottom, 0 ], [ right, bottom, 0 ], [ right, top, 0 ], [ left, top, 0 ] ];
        }
        // The outline is relative to the drawing as it was when the block was clipped. The first matrix, which is
        // stored by rows, leads from there to the coordinates of the block.
        const values = filter.getAll(40).slice(-24);
        if (points.length < 3 || values.length < 24) {
            return null;
        }
        const inverse = [ 0, 4, 8, 1, 5, 9, 2, 6, 10, 3, 7, 11 ].map((i) => values[i]), outline = dxfMultiply(matrix, dxfMultiply(inverse, dxfGetEntityMatrix(filter)));
        const path = new DxfPath().addLines(points, true).transform(outline);
        if (this.drawing.getVariable("$XCLIPFRAME", 0) > 0) {
            this.addItem(style, { path, stroke: style.color, weight: style.weight });
        }
        return { path };
    }

    draw_ACAD_TABLE(record, style, context) {
        const direction = record.getPoint(11, [ 1, 0, 0 ]);
        this.drawBlock(record.get(2, ""), dxfPlace(record.getPoint(10, [ 0, 0, 0 ]), Math.atan2(direction[1], direction[0])), record, style, context);
    }

    // The picture of a dimension is in a block, but not all programs create one.
    draw_DIMENSION(record, style, context) {
        const block = this.drawing.blocks.get(dxfNormalizeName(record.get(2)));
        if (block && block.entities.length > 0) {
            this.drawBlock(record.get(2), DXF_IDENTITY, record, style, context);
            return;
        }
        const type = record.get(70, 0) & 7, position = this.getFlatPoint(record), first = record.getPoint(13), second = record.getPoint(14);
        const size = this.getDimensionValue(record, 140, "$DIMTXT", 0.18), z = [ 0, 0, 1 ];
        let measurement = record.get(42, 0), direction = [ 1, 0, 0 ], middle = position;
        if (type <= 1 && first && second) {
            const angle = dxfRadians(record.get(50, 0)), line = dxfSubtract(second, first);
            direction = type === 1 && dxfLength(line) > 0 ? dxfNormalize([ line[0], line[1], 0 ]) : [ Math.cos(angle), Math.sin(angle), 0 ];
            const project = (p) => dxfAdd(position, dxfScale(direction, dxfDot(dxfSubtract(p, position), direction)));
            const ends = [ project(first), project(second) ];
            measurement = measurement || Math.abs(dxfDot(line, direction));
            middle = dxfScale(dxfAdd(ends[0], ends[1]), 0.5);
            this.addLine(new DxfPath().moveTo(first).lineTo(ends[0]).moveTo(second).lineTo(ends[1]).moveTo(ends[0]).lineTo(ends[1]), style, null, { dash: null });
            this.addArrow(ends[1], ends[0], this.getDimensionValue(record, 41, "$DIMASZ", 0.18), style);
            this.addArrow(ends[0], ends[1], this.getDimensionValue(record, 41, "$DIMASZ", 0.18), style);
        } else if ((type === 3 || type === 4) && record.getPoint(15)) {
            const end = record.getPoint(15), center = type === 3 ? dxfScale(dxfAdd(position, end), 0.5) : position;
            measurement = measurement || dxfLength(dxfSubtract(end, position));
            this.addLine(new DxfPath().moveTo(position).lineTo(end), style, null, { dash: null });
            this.addArrow(end, center, this.getDimensionValue(record, 41, "$DIMASZ", 0.18), style);
            middle = center;
        }
        const own = String(record.get(1, "")), prefix = type === 3 ? "⌀" : type === 4 ? "R" : "", suffix = type === 2 || type === 5 ? "°" : "";
        const value = prefix + formatNumber(suffix ? measurement * 180 / Math.PI : measurement, 2) + suffix;
        const location = record.getPoint(11);
        if (direction[0] < -1e-6) {
            direction = dxfScale(direction, -1);
        }
        this.drawParagraphs({
            contents: [ !own ? value : own === " " ? "" : own.replace(/<>/g, value) ], styleName: "STANDARD", height: size, width: 0, attachment: location ? 5 : 8, spacing: 1, position: location || middle, direction, z
        }, style);
    }

    draw_ARC_DIMENSION(record, style, context) {
        this.draw_DIMENSION(record, style, context);
    }

    draw_LARGE_RADIAL_DIMENSION(record, style, context) {
        this.draw_DIMENSION(record, style, context);
    }

    // Returns a setting of a dimension: its own, that of its style, or the one of the drawing.
    getDimensionValue(record, code, variable, fallback) {
        const own = (wanted) => {
            const data = record.getExtendedData("ACAD"), index = data.findIndex(([ type, value ]) => type === 1070 && value === wanted);
            return index >= 0 && data[index + 1] ? data[index + 1][1] : undefined;
        };
        const definition = this.dimensionStyles.get(dxfNormalizeName(record.get(3, "STANDARD")));
        const get = (wanted, name, last) => {
            const value = own(wanted);
            return value !== undefined ? value : definition ? definition.get(wanted, last) : this.drawing.getVariable(name, last);
        };
        return get(code, variable, fallback) * (get(40, "$DIMSCALE", 1) || 1);
    }

    // Adds an arrowhead at a point, for a line that comes from another one.
    addArrow(from, tip, size, style) {
        const line = dxfSubtract(tip, from), length = dxfLength(line);
        if (!(length > size * 1.5) || !(size > 0)) {
            return;
        }
        const direction = dxfScale(line, 1 / length), side = dxfScale(Math.abs(direction[2]) > 0.999 ? [ 1, 0, 0 ] : dxfNormalize([ -direction[1], direction[0], 0 ]), size / 6);
        const base = dxfSubtract(tip, dxfScale(direction, size));
        this.addItem(style, { path: new DxfPath().addLines([ tip, dxfAdd(base, side), dxfSubtract(base, side) ], true).transform(style.matrix), fill: style.color });
    }

    draw_LEADER(record, style) {
        const points = record.getPoints(10);
        if (points.length < 2) {
            return;
        }
        const path = new DxfPath();
        if (record.get(72, 0) === 1) {
            dxfAddCurveThrough(path, points);
        } else {
            path.addLines(points);
        }
        this.addLine(path, style, record);
        if (record.get(71, 1) === 1) {
            this.addArrow(points[1], points[0], this.getDimensionValue(record, 41, "$DIMASZ", 0.18), style);
        }
    }

    draw_MULTILEADER(record, style, context) {
        const { groups } = record;
        // Nested structures, which end with a group of their own
        const root = new DxfRecord(""), stack = [ root ], found = { CONTEXT_DATA: [], LEADER: [], LEADER_LINE: [] };
        for (let i = 0; i < groups.length; i += 2) {
            const code = groups[i], value = groups[i + 1], match = typeof value === "string" && /^(CONTEXT_DATA|LEADER|LEADER_LINE)\{$/.exec(value.trim());
            if (match) {
                const part = new DxfRecord(match[1]);
                part.children = [];
                stack[stack.length - 1].children && stack[stack.length - 1].children.push(part);
                found[match[1]].push(part);
                stack.push(part);
            } else if (typeof value === "string" && value.trim() === "}" && [ 301, 303, 305 ].includes(code) && stack.length > 1) {
                stack.pop();
            } else {
                stack[stack.length - 1].groups.push(code, value);
            }
        }
        const [ data ] = found.CONTEXT_DATA;
        if (!data) {
            return;
        }
        const lineStyle = Object.assign({}, style, { color: dxfGetTypedColor(root.get(91, 0), style.color, style.color) });
        found.LEADER.forEach((leader) => {
            const end = leader.getPoint(10), dogleg = leader.getPoint(11, [ 0, 0, 0 ]), length = leader.get(40, 0);
            leader.children.forEach((line) => {
                const points = line.getPoints(10);
                if (end) {
                    points.push(end);
                }
                const hasDogleg = root.get(291, 1) !== 0 && leader.get(291, 1) !== 0;
                const type = root.get(170, 1);
                if (type === 0 || points.length < 2) {
                    return;
                }
                const path = new DxfPath();
                if (type === 2) {
                    dxfAddCurveThrough(path, points);
                } else {
                    path.addLines(points);
                }
                if (end && hasDogleg && length > 0) {
                    path.lineTo(dxfAdd(end, dxfScale(dxfNormalize(dogleg), length)));
                }
                this.addLine(path, lineStyle, null);
                this.addArrow(points[1], points[0], data.get(140, root.get(42, 0)), lineStyle);
            });
        });
        if (data.get(290, 0) === 1 && data.get(304)) {
            const textStyle = this.styleHandles.get(dxfNormalizeHandle(data.get(340, "")));
            const position = data.getPoint(12, [ 0, 0, 0 ]), z = dxfNormalize(data.getPoint(11, [ 0, 0, 1 ])), color = dxfGetTypedColor(data.get(90, 0), style.color, style.color);
            this.drawParagraphs({
                contents: [ data.get(304, "") ], styleName: textStyle && textStyle.get(2), height: data.get(41, 1) || 1, width: data.get(43, 0), attachment: data.get(171, 1), spacing: data.get(45, 1) || 1,
                isExact: data.get(170, 1) === 2, position, direction: data.getPoint(13, [ 1, 0, 0 ]), z, hasFrame: root.get(292, 0) === 1, border: 1.4, background: null
            }, Object.assign({}, style, { color }));
        } else if (data.get(296, 0) === 1) {
            const name = this.blockHandles.get(dxfNormalizeHandle(data.get(341, "")));
            const matrix = dxfPlace(data.getPoint(15, [ 0, 0, 0 ]), data.get(46, 0), data.getPoint(16, [ 1, 1, 1 ]).map((value) => value || 1));
            if (name) {
                this.drawBlock(name, matrix, record, Object.assign({}, style, { color: dxfGetTypedColor(data.get(93, 0), style.color, style.color) }), context);
                this.drawLeaderAttributes(root, name, matrix, style, context);
            }
        }
    }

    // The attributes of a block at the end of a leader have only their texts. The rest is in the block.
    drawLeaderAttributes(record, blockName, matrix, style, context) {
        const texts = new Map(), { groups } = record;
        for (let i = 0, handle = ""; i < groups.length; i += 2) {
            if (groups[i] === 330) {
                handle = dxfNormalizeHandle(groups[i + 1]);
            } else if (groups[i] === 302 && handle) {
                texts.set(handle, groups[i + 1]);
            }
        }
        this.drawing.blocks.get(blockName) && this.drawing.blocks.get(blockName).entities.filter(({ type }) => type === "ATTDEF").forEach((definition) => {
            const text = texts.get(dxfNormalizeHandle(definition.get(5, "")));
            const base = this.drawing.blocks.get(blockName).record.getPoint(10, [ 0, 0, 0 ]);
            const placed = dxfMultiply(context.matrix, dxfMultiply(matrix, dxfPlace(dxfScale(base, -1), 0)));
            const textStyle = this.getStyle(definition, Object.assign({}, context, { matrix: placed, blocks: [ blockName ], layer: style.layer, color: style.color }));
            if (text && textStyle) {
                this.drawText(definition, text, textStyle, definition.get(74, 0));
            }
        });
    }

    // A frame with symbols and values for the allowed variation of a part's geometry
    draw_TOLERANCE(record, style) {
        const height = this.getDimensionValue(record, 140, "$DIMTXT", 0.18), font = this.getFont(), rowHeight = height * 2;
        const x = dxfNormalize(record.getPoint(11, [ 1, 0, 0 ])), z = dxfNormalize(record.getPoint(210, [ 0, 0, 1 ]));
        const matrix = dxfMultiply(style.matrix, [ ...x, ...dxfCross(z, x), ...z, ...record.getPoint(10, [ 0, 0, 0 ]) ]);
        const path = new DxfPath(), chunks = [];
        let right = 0;
        const rows = String(record.get(1, "")).split(/\^J|\n/).filter((row) => row);
        rows.forEach((row, i) => {
            const y = rowHeight / 2 - i * rowHeight;
            let left = 0;
            row.split(/%%v/i).forEach((cell) => {
                const [ { pieces } ] = dxfParseParagraphs(cell, { height, widthFactor: 1, slant: 0, font }, "middle");
                const width = pieces.reduce((sum, piece) => sum + dxfMeasurePiece(piece), 0);
                if (width > 0) {
                    const cellWidth = Math.max(rowHeight, width + height);
                    path.addLines([ [ left, y, 0 ], [ left + cellWidth, y, 0 ], [ left + cellWidth, y - rowHeight, 0 ], [ left, y - rowHeight, 0 ] ], true);
                    chunks.push({ x: left + cellWidth / 2, y: y - rowHeight / 2 - height / 2, height, widthFactor: 1, slant: 0, anchor: "middle", spans: pieces.filter((piece) => piece.text !== undefined) });
                    left += cellWidth;
                }
            });
            right = Math.max(right, left);
        });
        if (!path.isEmpty) {
            this.addItem(style, { path: path.transform(matrix), stroke: style.color });
            this.addText({ chunks, bounds: [ 0, rowHeight / 2 - rows.length * rowHeight, right, rowHeight / 2 ] }, matrix, style);
        }
    }

    // Returns the outline of an image, which can be cropped to a polygon.
    getImageOutline(record) {
        const origin = record.getPoint(10, [ 0, 0, 0 ]), u = record.getPoint(11, [ 1, 0, 0 ]), v = record.getPoint(12, [ 0, 1, 0 ]), [ width, height ] = record.getPoint(13, [ 1, 1, 0 ]);
        let points = record.get(280, 1) === 0 ? [] : record.getPoints(14);
        if (points.length === 2) {
            const [ [ left, top ], [ right, bottom ] ] = points;
            points = [ [ left, top ], [ right, top ], [ right, bottom ], [ left, bottom ] ];
        } else if (points.length < 3) {
            points = [ [ -0.5, -0.5 ], [ width - 0.5, -0.5 ], [ width - 0.5, height - 0.5 ], [ -0.5, height - 0.5 ] ];
        }
        return points.map(([ x, y ]) => dxfAdd(origin, dxfAdd(dxfScale(u, x + 0.5), dxfScale(v, height - y - 0.5))));
    }

    // Images are in files of their own, so only their frames can be shown.
    draw_IMAGE(record, style) {
        const outline = this.getImageOutline(record), definition = this.objects.get(dxfNormalizeHandle(record.get(340, "")));
        this.addLine(new DxfPath().addLines(outline, true), style, null, { dash: null });
        const path = definition ? dxfDecodeText(definition.get(1, "")) : "", name = path.replace(/^.*[\\/]/, "");
        this.missingBlocks.add(path || "an image");
        const width = dxfLength(dxfSubtract(outline[1], outline[0])), height = dxfLength(dxfSubtract(outline[outline.length - 1], outline[0]));
        const size = Math.min(height / 4, width * 0.8 / (dxfMeasure(name, this.getFont()) || 1));
        if (name && size > 0) {
            const center = dxfScale(outline.reduce((sum, p) => dxfAdd(sum, p), [ 0, 0, 0 ]), 1 / outline.length);
            this.drawParagraphs({ contents: [ name.replace(/[\\{}]/g, "\\$&") ], height: size, width: 0, attachment: 5, spacing: 1, position: center, direction: record.getPoint(11, [ 1, 0, 0 ]), z: [ 0, 0, 1 ] }, style);
        }
    }

    // An area that hides what is behind it
    draw_WIPEOUT(record, style) {
        this.addItem(style, { path: new DxfPath().addLines(this.getImageOutline(record), true).transform(style.matrix), fill: DXF_BACKGROUND, alpha: 1, isMask: true });
    }

    draw_OLE2FRAME(record, style) {
        const [ left, top, z ] = record.getPoint(10, [ 0, 0, 0 ]), [ right, bottom ] = record.getPoint(11, [ 0, 0, 0 ]);
        this.addLine(new DxfPath().addLines([ [ left, top, z ], [ right, top, z ], [ right, bottom, z ], [ left, bottom, z ] ], true), style, null, { dash: null });
        this.unsupported.set(record.type, (this.unsupported.get(record.type) || 0) + 1);
    }

    draw_HATCH(record, style) {
        const { paths, lines } = this.readHatch(record), z = record.get(30, 0), isSolid = record.get(record.type === "MPOLYGON" ? 71 : 70, 0) === 1;
        const outline = new DxfPath();
        paths.forEach((path) => {
            path.points.forEach((p) => { p[2] = z; });
            outline.commands.push(...path.commands, "Z");
            path.points.forEach((p) => outline.points.push(p));
        });
        if (outline.isEmpty) {
            return;
        }
        const matrix = dxfMultiply(style.matrix, dxfGetEntityMatrix(record));
        if (record.get(450, 0) === 1) {
            this.addItem(style, { path: outline.transform(matrix), fill: style.color, gradient: this.readGradient(record, style) });
        } else if (isSolid || lines.length === 0) {
            this.addItem(style, { path: outline.transform(matrix), fill: style.color });
        } else {
            const pattern = dxfGetHatchLines(outline, lines, z);
            if (pattern) {
                if (!pattern.isEmpty) {
                    this.addItem(style, { path: pattern.transform(matrix), stroke: style.color, weight: style.weight });
                }
            } else {
                // The lines are too close to each other to draw them all.
                this.addItem(style, { path: outline.transform(matrix), fill: style.color, alpha: style.alpha * 0.4 });
            }
        }
    }

    // Returns the outlines, and the definitions of the lines that make up the pattern.
    readHatch(record) {
        const paths = [], lines = [], { groups } = record;
        let start = groups.findIndex((value, i) => i % 2 === 0 && value === 91), polyline = null, edges = null, edge = null, line = null, isBoundary = true, isTextBox = false;
        const finish = () => {
            const path = new DxfPath();
            if (polyline && polyline.vertices.length > 1) {
                const { vertices } = polyline;
                path.moveTo(vertices[0].point);
                vertices.forEach((vertex, i) => path.addBulge(vertices[(i + 1) % vertices.length].point.slice(), vertex.bulge));
            } else if (edges) {
                edges.forEach((item) => dxfAddHatchEdge(path, item));
            }
            if (path.points.length > 1) {
                path.isTextBox = isTextBox;
                paths.push(path);
            }
            polyline = edges = edge = null;
        };
        for (let i = start < 0 ? groups.length : start + 2; i < groups.length; i += 2) {
            const code = groups[i], value = groups[i + 1];
            if (isBoundary) {
                if (code === 92) {
                    finish();
                    isTextBox = (value & 8) !== 0;
                    if (value & 2) {
                        polyline = { vertices: [] };
                    } else {
                        edges = [];
                    }
                } else if (code === 75 || code === 76) {
                    finish();
                    isBoundary = false;
                } else if (polyline) {
                    const vertex = polyline.vertices[polyline.vertices.length - 1];
                    if (code === 10) {
                        polyline.vertices.push({ point: [ value, 0, 0 ], bulge: 0 });
                    } else if (code === 20 && vertex) {
                        vertex.point[1] = value;
                    } else if (code === 42 && vertex) {
                        vertex.bulge = value;
                    }
                } else if (edges && code === 72) {
                    edge = new DxfRecord(value);
                    edges.push(edge);
                } else if (edge) {
                    edge.groups.push(code, value);
                }
            } else if (code === 53) {
                line = { angle: dxfRadians(value), base: [ 0, 0 ], offset: [ 0, 0 ], dashes: [] };
                lines.push(line);
            } else if (code === 98 || code >= 450) {
                line = null;
            } else if (line) {
                switch (code) {
                    case 43: line.base[0] = value; break;
                    case 44: line.base[1] = value; break;
                    case 45: line.offset[0] = value; break;
                    case 46: line.offset[1] = value; break;
                    case 49: line.dashes.push(value); break;
                }
            }
        }
        finish();
        return { paths: dxfSelectHatchPaths(paths, record.get(75, 0)), lines };
    }

    readGradient(record, style) {
        const trueColors = record.getAll(421), indexed = record.getAll(63);
        const colors = (trueColors.length > 0 ? trueColors.map((value) => value & 0xFFFFFF) : indexed.map(dxfGetIndexedColor)).map((color) => color < 0 ? 0xFFFFFF : color);
        const first = colors.length > 0 ? colors[0] : style.color < 0 ? 0xFFFFFF : style.color, second = colors.length > 1 ? colors[1] : 0xFFFFFF;
        const name = String(record.get(470, "LINEAR")).trim().toUpperCase(), isInverted = name.startsWith("INV"), [ from, to ] = isInverted ? [ second, first ] : [ first, second ];
        return { angle: record.get(460, 0), isRadial: /SPHERICAL|CURVED/.test(name), colors: /CYLINDER/.test(name) ? [ from, to, from ] : /SPHERICAL|CURVED/.test(name) ? [ to, from ] : [ from, to ] };
    }

    draw_MPOLYGON(record, style) {
        this.draw_HATCH(record, style);
        const matrix = dxfMultiply(style.matrix, dxfGetEntityMatrix(record)), z = record.get(30, 0);
        this.readHatch(record).paths.forEach((path) => {
            path.points.forEach((p) => { p[2] = z; });
            path.commands.push("Z");
            this.addItem(style, { path: path.transform(matrix), stroke: style.color, weight: style.weight });
        });
    }

    draw_VIEWPORT(record, style, context) {
        // The status is 0 for all viewports of a layout that wasn't open when the drawing was saved.
        const isOff = record.get(90) !== undefined ? record.get(90) & 0x20000 : record.get(68, 1) === 0;
        if (!this.modelItems || context.blocks.length > 0 || record === this.mainViewport || isOff) {
            return;
        }
        const viewport = this.readViewport(record), [ x, y, z ] = record.getPoint(10, [ 0, 0, 0 ]), width = record.get(40, 0) / 2, height = record.get(41, 0) / 2;
        if (!viewport || !(width > 0 && height > 0 && viewport.height > 0)) {
            return;
        }
        const box = [ [ x - width, y - height, z ], [ x + width, y - height, z ], [ x + width, y + height, z ], [ x - width, y + height, z ] ];
        let clip = new DxfPath().addLines(box, true);
        const boundary = record.get(90, 0) & 0x10000 ? this.findEntity(record.get(340, "")) : null;
        if (boundary) {
            clip = this.getOutline(boundary, context) || clip;
        }
        this.addItem(style, { viewport: Object.assign(viewport, { center: [ x, y ], scale: height * 2 / viewport.height, clip, items: this.modelItems }) });
        if (!boundary) {
            this.addItem(style, { path: clip, stroke: style.color });
        }
    }

    readViewport(record) {
        const height = record.get(45);
        if (height !== undefined) {
            const hidden = record.getAll(341).concat(record.getAll(331)).map((handle) => this.layerHandles.get(dxfNormalizeHandle(handle))).filter((name) => name);
            return { height, viewCenter: [ record.get(12, 0), record.get(22, 0) ], target: record.getPoint(17, [ 0, 0, 0 ]), direction: record.getPoint(16, [ 0, 0, 1 ]), twist: dxfRadians(record.get(51, 0)), hiddenLayers: new Set(hidden) };
        }
        // Versions before R13 have this as extended data, without separate codes for each value.
        const data = record.getExtendedData("ACAD"), start = data.findIndex(([ code, value ]) => code === 1000 && value === "MVIEW");
        const values = data.slice(start + 1).filter(([ code ]) => code !== 1002 && code !== 1003).map(([ , value ]) => value);
        if (start < 0 || values.length < 11) {
            return null;
        }
        return {
            target: values.slice(1, 4), direction: values.slice(4, 7), twist: dxfRadians(values[7]), height: values[8], viewCenter: [ values[9], values[10] ],
            hiddenLayers: new Set(data.filter(([ code ]) => code === 1003).map(([ , value ]) => dxfNormalizeName(value)))
        };
    }

    findEntity(handle) {
        const key = dxfNormalizeHandle(handle), matches = (record) => dxfNormalizeHandle(record.get(5, "")) === key;
        return key && key !== "0" ? this.drawing.entities.find(matches) || Array.from(this.drawing.blocks.values()).filter(({ name }) => /^\*paper/i.test(name)).flatMap(({ entities }) => entities).find(matches) : undefined;
    }

    // Returns the path of a single entity, without adding it to the drawing.
    getOutline(record, context) {
        const { items, pointCount } = this, draw = this["draw_" + record.type];
        this.items = [];
        if (draw && /^(LWPOLYLINE|POLYLINE|CIRCLE|ELLIPSE|SPLINE)$/.test(record.type)) {
            draw.call(this, record, Object.assign({ color: 0, alpha: 1, weight: 0, dash: null, layer: "0" }, context), context);
        }
        const [ item ] = this.items;
        this.items = items;
        this.pointCount = pointCount;
        return item && item.path;
    }

    // Calls a function for points that are enough to find out how large an item is.
    forEachPoint(item, callback) {
        if (item.path) {
            item.path.forEachPoint(callback);
        } else if (item.text) {
            item.corners.forEach(callback);
        } else if (item.point) {
            callback(item.point);
        } else if (item.viewport) {
            item.viewport.clip.forEachPoint(callback);
        }
    }
}

function dxfAddHatchEdge(path, edge) {
    const center = edge.getPoint(10, [ 0, 0, 0 ]), isClockwise = edge.get(73, 1) === 0;
    center[2] = 0;
    const connect = (p) => path.isEmpty ? path.moveTo(p) : dxfLength(dxfSubtract(path.last, p)) > 1e-9 ? path.lineTo(p) : path;
    switch (edge.type) {
        case 1: {
            const end = edge.getPoint(11, [ 0, 0, 0 ]);
            end[2] = 0;
            connect(center).lineTo(end);
            break;
        }
        case 2:
        case 3: {
            const u = edge.type === 2 ? [ edge.get(40, 0), 0, 0 ] : edge.getPoint(11, [ 1, 0, 0 ]), ratio = edge.type === 2 ? 1 : edge.get(40, 1);
            u[2] = 0;
            // Clockwise arcs have mirrored angles.
            const direction = isClockwise ? -1 : 1, v = [ -u[1] * ratio * direction, u[0] * ratio * direction, 0 ];
            const start = dxfRadians(edge.get(50, 0));
            let end = dxfRadians(edge.get(51, 360));
            if (end <= start) {
                end += 2 * Math.PI;
            }
            const arc = new DxfPath().addEllipse(center, u, v, start, end);
            connect(arc.points[0]);
            for (let i = 1; i < arc.points.length; i += 3) {
                path.curveTo(arc.points[i], arc.points[i + 1], arc.points[i + 2]);
            }
            break;
        }
        case 4: {
            const controls = edge.getPoints(10), curve = new DxfPath();
            controls.forEach((p) => { p[2] = 0; });
            if (controls.length > 1) {
                dxfAddSpline(curve, edge.get(94, 3), edge.getAll(40), controls, edge.getAll(42));
            }
            const fits = edge.getPoints(11);
            if (curve.isEmpty && fits.length > 1) {
                fits.forEach((p) => { p[2] = 0; });
                dxfAddCurveThrough(curve, fits);
            }
            if (!curve.isEmpty) {
                connect(curve.points[0]);
                for (let i = 1; i < curve.points.length; i += 3) {
                    path.curveTo(curve.points[i], curve.points[i + 1], curve.points[i + 2]);
                }
            }
        }
    }
}

// Returns the values between two markers in the extended data of a text, as pairs of code and value.
function dxfReadExtendedPart(record, name) {
    const data = record.getExtendedData("ACAD"), start = data.findIndex(([ , value ]) => value === name + "_BEGIN");
    const end = data.findIndex(([ , value ]) => value === name + "_END");
    return start >= 0 && end > start ? data.slice(start + 1, end) : [];
}

// Returns the columns of a text in a drawing from before 2018, as { width, gutter, heights, isReversed, handles }.
function dxfReadColumns(record) {
    const info = dxfReadExtendedPart(record, "ACAD_MTEXT_COLUMN_INFO"), values = new Map(), heights = [];
    for (let i = 0; i + 1 < info.length; i += 2) {
        values.set(info[i][1], info[i + 1][1]);
        if (info[i][1] === 50) {
            heights.push(...info.slice(i + 2).map(([ , value ]) => value));
            break;
        }
    }
    if (!(values.get(75) > 0) || !(values.get(48) > 0)) {
        return null;
    }
    const defined = dxfReadExtendedPart(record, "ACAD_MTEXT_DEFINED_HEIGHT")[1];
    return {
        width: values.get(48), gutter: values.get(49) || 0, isReversed: values.get(78) === 1,
        heights: (heights.length > 0 ? heights : [ defined ? defined[1] : 0 ]).map((value) => value > 0 ? value : Infinity),
        handles: dxfReadExtendedPart(record, "ACAD_MTEXT_COLUMNS").filter(([ code ]) => code === 1005).map(([ , value ]) => dxfNormalizeHandle(value))
    };
}

// Leaves out the outlines that don't matter for the style of a hatch: 0 fills every other area from the
// outside to the inside, 1 only the outermost one, and 2 ignores what is inside. Areas are then
// between an odd and an even number of outlines.
function dxfSelectHatchPaths(paths, style) {
    if (paths.length < 2 || paths.length > 500 || style === 0 && !paths.some((path) => path.isTextBox)) {
        return paths;
    }
    const polygons = paths.map((path) => path.flatten(4).flatMap(({ points }) => points));
    const contains = (polygon, [ x, y ]) => {
        let isInside = false;
        polygon.forEach((p, i) => {
            const q = polygon[(i + 1) % polygon.length];
            if (p[1] > y !== q[1] > y && x < (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]) + p[0]) {
                isInside = !isInside;
            }
        });
        return isInside;
    };
    const getDepth = (i, point) => polygons.filter((polygon, k) => k !== i && !paths[k].isTextBox && contains(polygon, point)).length;
    return paths.filter((path, i) => {
        const depth = getDepth(i, polygons[i][0]);
        // Text is left out of the area that it's in, unless it lies across an outline.
        return path.isTextBox ? polygons[i].every((point) => getDepth(i, point) === depth) && style !== 2 && (style === 1 ? depth === 1 : depth % 2 === 1) : style === 0 || depth <= (style === 1 ? 1 : 0);
    });
}

// Returns the lines of a hatch pattern that are inside of an outline, or null if there are too many.
function dxfGetHatchLines(outline, families, z) {
    const edges = [], result = new DxfPath();
    outline.flatten(8).forEach(({ points }) => points.forEach((p, i) => edges.push([ p, points[(i + 1) % points.length] ])));
    let count = 0;
    for (const { angle, base, offset, dashes } of families) {
        const cos = Math.cos(angle), sin = Math.sin(angle), spacing = offset[1] * cos - offset[0] * sin, shift = offset[0] * cos + offset[1] * sin;
        if (!(Math.abs(spacing) > 0)) {
            continue;
        }
        // Where the edges cross each line, by the number of the line
        const crossings = new Map();
        for (const [ p1, p2 ] of edges) {
            const row1 = ((p1[1] - base[1]) * cos - (p1[0] - base[0]) * sin) / spacing, row2 = ((p2[1] - base[1]) * cos - (p2[0] - base[0]) * sin) / spacing;
            const low = Math.ceil(Math.min(row1, row2)), high = Math.max(row1, row2);
            if (high - low > DXF_MAX_HATCH_LINES) {
                return null;
            }
            // Leaving out the end of each edge makes sure that corners count only once.
            for (let row = low; row < high; row++) {
                const t = (row - row1) / (row2 - row1), x = p1[0] + (p2[0] - p1[0]) * t - base[0], y = p1[1] + (p2[1] - p1[1]) * t - base[1];
                if (!crossings.has(row)) {
                    if (crossings.size > DXF_MAX_HATCH_LINES) {
                        return null;
                    }
                    crossings.set(row, []);
                }
                crossings.get(row).push(x * cos + y * sin - row * shift);
            }
        }
        const period = dashes.reduce((sum, length) => sum + Math.abs(length), 0);
        for (const [ row, positions ] of crossings) {
            const originX = base[0] + row * offset[0], originY = base[1] + row * offset[1];
            const add = (from, to) => {
                count++;
                result.moveTo([ originX + from * cos, originY + from * sin, z ]).lineTo([ originX + to * cos, originY + to * sin, z ]);
            };
            positions.sort((a, b) => a - b);
            for (let i = 0; i + 1 < positions.length; i += 2) {
                const start = positions[i], end = positions[i + 1];
                if (!(period > 0)) {
                    add(start, end);
                } else {
                    if ((end - start) / period * dashes.length > DXF_MAX_HATCH_LINES) {
                        return null;
                    }
                    for (let position = Math.floor(start / period) * period; position < end;) {
                        for (const length of dashes) {
                            const next = position + Math.abs(length);
                            if (length >= 0 && next >= start && position <= end) {
                                add(Math.max(position, start), Math.min(next, end));
                            }
                            position = next;
                        }
                    }
                }
                if (count > DXF_MAX_HATCH_LINES) {
                    return null;
                }
            }
        }
    }
    return result;
}

// The drawing as seen from one direction
class DxfView {

    constructor(renderer, name, items, direction, { isShaded, twist, layout }) {
        this.renderer = renderer;
        this.name = name;
        this.items = items;
        this.isFirst = false;
        this.isShaded = !!isShaded;
        this.layout = layout;
        // How many millimeters the units of a layout have, if known
        this.paperUnit = 0;
        this.colors = layout ? DXF_PAPER_COLORS : DXF_MODEL_COLORS;
        this.axes = DxfView.getAxes(direction, twist || 0);
    }

    // Returns the directions in the drawing that point to the right, up, and towards the viewer.
    static getAxes(direction, twist) {
        const z = dxfLength(direction) > 0 ? dxfNormalize(direction) : [ 0, 0, 1 ];
        const right = Math.abs(z[0]) < 1e-9 && Math.abs(z[1]) < 1e-9 ? [ 1, 0, 0 ] : dxfNormalize(dxfCross([ 0, 0, 1 ], z)), up = dxfCross(z, right);
        const cos = Math.cos(twist), sin = Math.sin(twist);
        return [ dxfSubtract(dxfScale(right, cos), dxfScale(up, sin)), dxfAdd(dxfScale(right, sin), dxfScale(up, cos)), z ];
    }

    getBounds() {
        const bounds = new DxfBounds(), [ x, y ] = this.axes;
        const include = (item, target) => this.renderer.forEachPoint(item, (p) => target.add(dxfDot(p, x), dxfDot(p, y)));
        this.items.forEach((item) => {
            if (!item.clip) {
                include(item, bounds);
                return;
            }
            const own = new DxfBounds(), clip = new DxfBounds();
            include(item, own);
            include(item.clip, clip);
            if (own.left <= clip.right && own.right >= clip.left && own.bottom <= clip.top && own.top >= clip.bottom) {
                bounds.add(Math.max(own.left, clip.left), Math.max(own.bottom, clip.bottom));
                bounds.add(Math.min(own.right, clip.right), Math.min(own.top, clip.top));
            }
        });
        if (bounds.isEmpty) {
            // There are only infinite lines.
            this.items.filter((item) => item.origin).forEach(({ origin }) => {
                [ -10, 10 ].forEach((offset) => bounds.add(dxfDot(origin, x) + offset, dxfDot(origin, y) + offset));
            });
        }
        if (bounds.isEmpty) {
            bounds.add(0, 0);
        }
        // Layouts show the sheet of paper, if that's a plausible size.
        const low = this.layout && this.layout.getPoint(10), high = this.layout && this.layout.getPoint(11);
        if (low && high && high[0] > low[0] && high[1] > low[1] && (high[0] - low[0]) * (high[1] - low[1]) < 4 * bounds.width * bounds.height) {
            // Some files have a size in inches, although they say it's in millimeters.
            this.paperUnit = this.layout.isInches || Math.max(high[0] - low[0], high[1] - low[1]) < 60 ? 25.4 : 1;
            bounds.add(low[0], low[1]);
            bounds.add(high[0], high[1]);
        }
        const size = Math.max(bounds.width, bounds.height) || 1;
        // Keeps drawings that are just a line from becoming extremely narrow.
        const marginX = Math.max(size * 0.02, (size * 0.1 - bounds.width) / 2), marginY = Math.max(size * 0.02, (size * 0.1 - bounds.height) / 2);
        bounds.add(bounds.left - marginX, bounds.bottom - marginY);
        bounds.add(bounds.right + marginX, bounds.top + marginY);
        return bounds;
    }

    getSvg() {
        const bounds = this.getBounds(), scale = DXF_PICTURE_SIZE / Math.max(bounds.width, bounds.height), [ x, y ] = this.axes;
        const writer = new DxfSvgWriter(this.renderer, this.colors, bounds.width * scale, bounds.height * scale);
        const { renderer } = this, isWeighted = renderer.drawing.getVariable("$LWDISPLAY", 0) === 1;
        writer.write(this.items, {
            // Two rows of a matrix, from the drawing's coordinates to pixels
            matrix: [ ...dxfScale(x, scale), -bounds.left * scale, ...dxfScale(y, -scale), bounds.top * scale ],
            depthAxis: this.axes[2], scale, isShaded: this.isShaded, dashScale: 1, hiddenLayers: null,
            // On paper, line weights are actual sizes, if it's known how large the paper is. On the screen, the
            // default weight is one pixel.
            weightScale: this.paperUnit ? scale / this.paperUnit : isWeighted && !this.layout ? 4 : 0
        });
        return writer.finish();
    }
}

class DxfSvgWriter {

    constructor(renderer, colors, width, height) {
        this.renderer = renderer;
        this.colors = colors;
        this.width = width;
        this.height = height;
        this.definitions = [];
        this.parts = [];
        this.lastAttributes = "";
        this.pointCount = 0;
        this.clipBox = [ 0, 0, width, height ];
    }

    format(value) {
        return Math.round(value * 1000) / 1000;
    }

    getColor(color) {
        const { foreground, background } = this.colors;
        color = color === DXF_BACKGROUND ? background : color < 0 ? foreground : color;
        return "#" + color.toString(16).padStart(6, "0");
    }

    // Black and very dark lines would be invisible on the dark background.
    getLineColor(color) {
        const isBlack = color >= 0 && (color >> 16) < 0x40 && (color >> 8 & 0xFF) < 0x40 && (color & 0xFF) < 0x40;
        return this.getColor(isBlack && this.colors === DXF_MODEL_COLORS ? DXF_FOREGROUND : color);
    }

    project({ matrix: m }, p) {
        return [ m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7] ];
    }

    // Leaves out what is entirely outside of the visible area.
    isVisible(item, view) {
        const bounds = new DxfBounds();
        this.renderer.forEachPoint(item, (p) => bounds.add(...this.project(view, p)));
        const [ left, top, right, bottom ] = this.clipBox, margin = (item.width || 0) * view.scale + 1;
        return bounds.right >= left - margin && bounds.left <= right + margin && bounds.top >= top - margin && bounds.bottom <= bottom + margin;
    }

    write(items, view) {
        const { hiddenLayers } = view;
        let list = view.isShaded ? this.sortByDepth(items, view.depthAxis) : items;
        list = list.filter((item) => (!item.isWall || view.isShaded) && !(item.isMask && view.isShaded));
        if (hiddenLayers && hiddenLayers.size > 0) {
            list = list.filter(({ layer, layers }) => !hiddenLayers.has(layer) && !layers.some((name) => hiddenLayers.has(name)));
        }
        const clipIds = new Map();
        let clip = null;
        const setClip = (next) => {
            if (next === clip) {
                return;
            }
            if (clip) {
                this.addElement("</g>");
            }
            if (next) {
                if (!clipIds.has(next)) {
                    clipIds.set(next, this.addClip(next.path, view));
                }
                this.addElement("<g clip-path=\"url(#" + clipIds.get(next) + ")\">");
            }
            clip = next;
        };
        for (const item of list) {
            if (this.pointCount > DXF_MAX_POINTS_WRITTEN) {
                break;
            }
            setClip(item.clip);
            if (item.viewport) {
                this.writeViewport(item.viewport, view);
            } else if (item.origin) {
                this.writeInfiniteLine(item, view);
            } else if (!view.isClipped || this.isVisible(item, view)) {
                if (item.path) {
                    this.writePath(item, view);
                } else if (item.text) {
                    this.writeText(item, view);
                } else if (item.point) {
                    this.writePoint(item, view);
                }
            }
        }
        setClip(null);
    }

    addClip(path, view) {
        const id = "c" + (this.definitions.length + 1);
        this.definitions.push("<clipPath id=\"" + id + "\"><path clip-rule=\"evenodd\" d=\"" + this.getPathData(path, view) + "\"/></clipPath>");
        return id;
    }

    // Puts the items that are closest to the viewer last. Lines are in front of areas at the same distance.
    sortByDepth(items, axis) {
        const depths = new Map();
        let low = Infinity, high = -Infinity;
        items.forEach((item) => {
            let sum = 0, count = 0;
            this.renderer.forEachPoint(item, (p) => {
                sum += dxfDot(p, axis);
                count++;
            });
            const depth = count > 0 ? sum / count : 0;
            low = Math.min(low, depth);
            high = Math.max(high, depth);
            depths.set(item, depth);
        });
        const margin = (high - low) * 0.002;
        items.forEach((item) => {
            if (!item.isFace) {
                depths.set(item, depths.get(item) + margin);
            }
        });
        return items.slice().sort((a, b) => depths.get(a) - depths.get(b));
    }

    // Adds a path. Consecutive ones that look the same are combined.
    addPath(data, attributes) {
        if (attributes === this.lastAttributes && !attributes.includes("fill-rule")) {
            this.parts.push(data);
            return;
        }
        this.endPath();
        this.parts.push("<path " + attributes + " d=\"", data);
        this.lastAttributes = attributes;
    }

    endPath() {
        if (this.lastAttributes) {
            this.parts.push("\"/>\n");
            this.lastAttributes = "";
        }
    }

    addElement(text) {
        this.endPath();
        this.parts.push(text + "\n");
    }

    getStrokeAttributes(item, view) {
        const color = item.isFace && view.isShaded ? this.getShade(item, view) : this.getLineColor(item.stroke);
        const weight = (item.weight || 0) * view.weightScale || (this.colors === DXF_PAPER_COLORS ? 0.25 * view.weightScale : 0), width = Math.max((item.width || 0) * view.scale, weight);
        const opacity = item.alpha < 1 ? " stroke-opacity=\"" + this.format(item.alpha) + "\"" : "";
        // Thin lines stay thin when zooming in.
        return "stroke=\"" + color + "\"" + opacity + (width > 1.05 ? " stroke-width=\"" + this.format(width) + "\"" + (item.width > 0 ? " stroke-linecap=\"butt\" stroke-linejoin=\"miter\"" : "") : " vector-effect=\"non-scaling-stroke\"");
    }

    // The color of a face that is lit from the direction of the viewer
    getShade({ path, stroke, faceColor }, view) {
        const [ a, b, c ] = path.points, last = path.points[path.points.length - 1];
        const normal = dxfNormalize(dxfCross(dxfSubtract(c || b, a), dxfSubtract(c ? last === c ? b : last : b, c ? (last === c ? a : b) : a)));
        const light = dxfNormalize(dxfAdd(view.depthAxis, [ -0.3, -0.2, 0.5 ]));
        const factor = 0.35 + 0.6 * Math.abs(dxfDot(normal, light)), base = stroke !== null ? stroke : faceColor, color = base < 0 ? 0xC8C8C8 : base;
        return this.getColor([ 16, 8, 0 ].reduce((sum, shift) => sum | Math.round((color >> shift & 0xFF) * factor) << shift, 0));
    }

    getPathData(path, view) {
        const { matrix: m } = view, result = [];
        let index = 0;
        this.pointCount += path.points.length;
        for (const command of path.commands) {
            if (command === "Z") {
                result.push("Z");
                continue;
            }
            const count = command === "C" ? 3 : 1;
            for (let i = 0; i < count; i++) {
                const p = path.points[index++];
                result.push((i === 0 ? command : " ") + this.format(m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3]) + " " + this.format(m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7]));
            }
        }
        return result.join("");
    }

    writePath(item, view) {
        const { path, fill } = item, isShadedFace = item.isFace && view.isShaded;
        if (item.gradient) {
            const id = this.addGradient(item.gradient);
            this.addPath(this.getPathData(path, view), "fill=\"url(#" + id + ")\" fill-rule=\"evenodd\" stroke=\"none\"" + this.getOpacity(item));
            return;
        }
        if (isShadedFace) {
            // The outline has the same color, so that there are no gaps between faces.
            const color = this.getShade(item, view);
            this.addPath(this.getPathData(path, view), "fill=\"" + color + "\" fill-rule=\"evenodd\" stroke=\"" + color + "\" stroke-width=\"0.7\"" + this.getOpacity(item));
            return;
        }
        if (fill !== null && fill !== undefined) {
            // Areas that are only as wide as a line would otherwise disappear.
            const color = item.isMask ? this.getColor(fill) : this.getLineColor(fill), stroke = item.stroke === null ? "none" : this.getLineColor(item.stroke);
            this.addPath(this.getPathData(path, view), "fill=\"" + color + "\" fill-rule=\"evenodd\" stroke=\"" + stroke + "\"" + (stroke === "none" ? "" : " vector-effect=\"non-scaling-stroke\"") + this.getOpacity(item));
            return;
        }
        if (item.stroke !== null) {
            const dashed = item.dash ? this.applyDashes(item, view) : null;
            this.addPath(this.getPathData(dashed || path, view), this.getStrokeAttributes(item, view));
        }
    }

    getOpacity(item) {
        return item.alpha < 1 ? " opacity=\"" + this.format(item.alpha) + "\"" : "";
    }

    // Splits a line into dashes, or returns null if they would be too small to see.
    applyDashes({ path, dash, isContinuous }, view) {
        const lengths = dash.map((length) => length * view.dashScale), period = lengths.reduce((sum, length) => sum + Math.abs(length), 0);
        if (!(period * view.scale > 1)) {
            return null;
        }
        const result = new DxfPath();
        let count = 0;
        const addRun = (points) => {
            const distances = [ 0 ];
            for (let i = 1; i < points.length; i++) {
                distances.push(distances[i - 1] + dxfLength(dxfSubtract(points[i], points[i - 1])));
            }
            const total = distances[distances.length - 1], first = lengths[0];
            // The pattern is centered, so that both ends have a dash.
            const repeats = Math.floor((total - first) / period + 1e-9);
            if (repeats < 1) {
                result.addLines(points);
                return true;
            }
            if ((count += repeats * lengths.length) > DXF_MAX_DASHES) {
                return false;
            }
            const extra = (total - first - repeats * period) / 2;
            let segment = 0;
            const at = (distance) => {
                const span = distances[segment + 1] - distances[segment], t = span > 0 ? (distance - distances[segment]) / span : 0;
                return dxfAdd(points[segment], dxfScale(dxfSubtract(points[segment + 1], points[segment]), Math.max(0, Math.min(t, 1))));
            };
            const addDash = (from, to) => {
                while (segment + 2 < points.length && distances[segment + 1] < from) {
                    segment++;
                }
                result.moveTo(at(from));
                while (segment + 2 < points.length && distances[segment + 1] < to) {
                    segment++;
                    result.lineTo(points[segment]);
                }
                result.lineTo(at(to));
            };
            let position = extra;
            for (let i = 0; i < repeats; i++) {
                lengths.forEach((length, k) => {
                    if (length >= 0) {
                        addDash(i === 0 && k === 0 ? 0 : position, position + length);
                    }
                    position += Math.abs(length);
                });
            }
            addDash(position, total);
            return true;
        };
        for (const { points, corners, isClosed } of path.flatten(8)) {
            const all = isClosed ? points.concat([ points[0] ]) : points, ends = isClosed ? corners.concat(all.length - 1) : corners;
            if (isContinuous) {
                if (!addRun(all)) {
                    return null;
                }
                continue;
            }
            for (let i = 1; i < ends.length; i++) {
                if (ends[i] > ends[i - 1] && !addRun(all.slice(ends[i - 1], ends[i] + 1))) {
                    return null;
                }
            }
        }
        return result;
    }

    addGradient({ angle, isRadial, colors }) {
        const id = "g" + (this.definitions.length + 1), stops = colors.map((color, i) => "<stop offset=\"" + this.format(i / (colors.length - 1)) + "\" stop-color=\"" + this.getColor(color) + "\"/>").join("");
        const degrees = this.format(-angle * 180 / Math.PI);
        this.definitions.push(isRadial ? "<radialGradient id=\"" + id + "\">" + stops + "</radialGradient>" : "<linearGradient id=\"" + id + "\" gradientTransform=\"rotate(" + degrees + " 0.5 0.5)\">" + stops + "</linearGradient>");
        return id;
    }

    // Points are dots, or symbols that consist of a mark and an optional frame.
    writePoint(item, view) {
        const mode = this.renderer.drawing.getVariable("$PDMODE", 0), size = this.renderer.drawing.getVariable("$PDSIZE", 0), [ x, y ] = this.project(view, item.point);
        // Sizes that aren't positive are relative to the size of the screen.
        const half = Math.max(1, (size > 0 ? size * view.scale : (size < 0 ? -size : 5) / 100 * Math.min(this.width, this.height) / 3) / 2), mark = mode & 7;
        const f = this.format, line = (x1, y1, x2, y2) => "M" + f(x + x1 * half) + " " + f(y + y1 * half) + "L" + f(x + x2 * half) + " " + f(y + y2 * half);
        const color = this.getLineColor(item.stroke);
        this.pointCount += 2;
        if (mode === 0) {
            this.addPath("M" + f(x) + " " + f(y) + "h0", "stroke=\"" + color + "\" stroke-width=\"2\" vector-effect=\"non-scaling-stroke\"");
            return;
        }
        const data = (mark === 0 ? line(0, 0, 0, 0) : mark === 2 ? line(-2, 0, 2, 0) + line(0, -2, 0, 2) : mark === 3 ? line(-2, -2, 2, 2) + line(-2, 2, 2, -2) : mark === 4 ? line(0, 0, 0, -1) : "")
            + (mode & 32 ? "M" + f(x - half) + " " + f(y) + "a" + f(half) + " " + f(half) + " 0 1 0 " + f(half * 2) + " 0a" + f(half) + " " + f(half) + " 0 1 0 " + f(-half * 2) + " 0Z" : "")
            + (mode & 64 ? "M" + f(x - half) + " " + f(y - half) + "h" + f(half * 2) + "v" + f(half * 2) + "h" + f(-half * 2) + "Z" : "");
        if (data) {
            this.addPath(data, this.getStrokeAttributes(item, view));
        }
    }

    // Draws an infinite line up to the edges of the visible area.
    writeInfiniteLine(item, view) {
        const [ x, y ] = this.project(view, item.origin), [ endX, endY ] = this.project(view, dxfAdd(item.origin, dxfNormalize(item.direction)));
        const dx = endX - x, dy = endY - y, [ left, top, right, bottom ] = this.clipBox;
        let from = item.isRay ? 0 : -Infinity, to = Infinity;
        [ [ x, dx, left, right ], [ y, dy, top, bottom ] ].forEach(([ start, step, low, high ]) => {
            if (Math.abs(step) > 1e-12) {
                const [ a, b ] = [ (low - start) / step, (high - start) / step ];
                from = Math.max(from, Math.min(a, b));
                to = Math.min(to, Math.max(a, b));
            } else if (start < low || start > high) {
                to = -Infinity;
            }
        });
        if (to > from && isFinite(from) && isFinite(to)) {
            const f = this.format;
            this.addPath("M" + f(x + dx * from) + " " + f(y + dy * from) + "L" + f(x + dx * to) + " " + f(y + dy * to), this.getStrokeAttributes(item, view));
        }
    }

    writeText({ text, matrix, stroke, alpha }, view) {
        const direction = (x, y) => {
            const p = dxfTransformDirection(matrix, [ x, y, 0 ]), m = view.matrix;
            return [ m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] ];
        };
        text.chunks.forEach((chunk) => {
            const right = direction(chunk.widthFactor, 0), up = direction(Math.tan(dxfRadians(Math.max(-80, Math.min(chunk.slant || 0, 80)))), 1), size = Math.hypot(...direction(0, 1));
            const fontSize = (height) => Number((height * size * DXF_FONT_SIZE_RATIO).toPrecision(4));
            // Text that is seen from the side is just a line.
            if (!(size > 0) || Math.abs(right[0] * up[1] - right[1] * up[0]) < 1e-3 * size * size || !(chunk.height * size > 0.05)) {
                return;
            }
            const [ x, y ] = this.project(view, dxfTransform(matrix, [ chunk.x, chunk.y, 0 ]));
            const number = (value) => Number(value.toFixed(5));
            const transform = [ number(right[0] / size), number(right[1] / size), number(-up[0] / size), number(-up[1] / size), this.format(x), this.format(y) ].join(" ");
            this.pointCount += 1 + chunk.spans.length;
            const { font } = chunk.spans[0].style;
            const spans = chunk.spans.map(({ text: content, style }) => {
                const decoration = [ style.isUnderlined ? "underline" : "", style.isOverlined ? "overline" : "", style.isStruckOut ? "line-through" : "" ].filter((name) => name).join(" ");
                const attributes = (style.color !== undefined ? " fill=\"" + this.getLineColor(style.color) + "\"" : "") + (style.height && style.height !== chunk.height ? " font-size=\"" + fontSize(style.height) + "\"" : "")
                    + (style.font !== font ? this.getFontAttributes(style.font, true) : "") + (decoration ? " text-decoration=\"" + decoration + "\"" : "");
                return attributes ? "<tspan" + attributes + ">" + this.escape(content) + "</tspan>" : this.escape(content);
            });
            this.addElement("<text xml:space=\"preserve\" transform=\"matrix(" + transform + ")\"" + this.getFontAttributes(font) + " font-size=\"" + fontSize(chunk.height) + "\" fill=\"" + this.getLineColor(stroke) + "\""
                + (alpha < 1 ? " fill-opacity=\"" + this.format(alpha) + "\"" : "") + (chunk.anchor !== "start" ? " text-anchor=\"" + chunk.anchor + "\"" : "") + " stroke=\"none\""
                + (chunk.length > 0 ? " textLength=\"" + this.format(chunk.length * size / chunk.widthFactor) + "\" lengthAdjust=\"spacingAndGlyphs\"" : "") + ">" + spans.join("") + "</text>");
        });
    }

    getFontAttributes({ family, isBold, isItalic }, isNested) {
        return " font-family=\"" + this.escape(family) + "\"" + (isBold ? " font-weight=\"bold\"" : isNested ? " font-weight=\"normal\"" : "") + (isItalic ? " font-style=\"italic\"" : isNested ? " font-style=\"normal\"" : "");
    }

    escape(text) {
        return text.replace(/[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    // Draws the model as it's seen in part of a layout.
    writeViewport({ center, scale, clip, items, target, direction, twist, viewCenter, hiddenLayers }, view) {
        const [ x, y, z ] = DxfView.getAxes(direction, twist), total = scale * view.scale;
        const [ centerX, centerY ] = this.project(view, [ center[0], center[1], 0 ]);
        const outer = this.clipBox, bounds = new DxfBounds();
        clip.forEachPoint((p) => bounds.add(...this.project(view, p)));
        this.addElement("<g clip-path=\"url(#" + this.addClip(clip, view) + ")\">");
        this.clipBox = [ bounds.left, bounds.bottom, bounds.right, bounds.top ];
        const isScaled = this.renderer.drawing.getVariable("$PSLTSCALE", 1) !== 0;
        this.write(items, {
            matrix: [ ...dxfScale(x, total), centerX - (dxfDot(target, x) + viewCenter[0]) * total, ...dxfScale(y, -total), centerY + (dxfDot(target, y) + viewCenter[1]) * total ],
            depthAxis: z, scale: total, isShaded: false, isClipped: true, dashScale: isScaled ? 1 / scale : 1, hiddenLayers, weightScale: view.weightScale
        });
        this.clipBox = outer;
        this.addElement("</g>");
    }

    finish() {
        this.endPath();
        const width = this.format(this.width), height = this.format(this.height);
        return new Blob([
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + width + "\" height=\"" + height + "\" viewBox=\"0 0 " + width + " " + height + "\">",
            this.definitions.length > 0 ? "<defs>" + this.definitions.join("") + "</defs>" : "", "<rect width=\"" + width + "\" height=\"" + height + "\" fill=\"" + this.getColor(DXF_BACKGROUND) + "\"/>\n",
            "<g fill=\"none\" stroke-linecap=\"round\" stroke-linejoin=\"round\">\n", this.parts.join(""), "</g></svg>"
        ], { type: "image/svg+xml" });
    }
}
