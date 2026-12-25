/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Standard objects, which have numbers of their own
const EMF_STOCK_OBJECTS = {
    0: { brush: { style: 0, color: 0xFFFFFF } }, 1: { brush: { style: 0, color: 0xC0C0C0 } }, 2: { brush: { style: 0, color: 0x808080 } }, 3: { brush: { style: 0, color: 0x404040 } }, 4: { brush: { style: 0, color: 0 } }, 5: { brush: { style: 1, color: 0 } },
    6: { pen: { style: 0, width: 0, color: 0xFFFFFF } }, 7: { pen: { style: 0, width: 0, color: 0 } }, 8: { pen: { style: 5, width: 0, color: 0 } }, 18: { brush: { style: 0, color: 0xFFFFFF } }, 19: { pen: { style: 0, width: 0, color: 0 } }
};
const EMF_IDENTITY = [ 1, 0, 0, 1, 0, 0 ];

// Mapping modes with a fixed scale, in millimeters per unit
const EMF_FIXED_SCALES = { 2: 0.1, 3: 0.01, 4: 0.254, 5: 0.0254, 6: 25.4 / 1440 };

// Ways of combining the clipping area with another one
const EMF_CLIP_AND = 1, EMF_CLIP_DIFFERENCE = 4, EMF_CLIP_COPY = 5;

// Returns the transformation that applies b first, and then a.
function emfMultiply(a, b) {
    return [ a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5] ];
}

function emfInvert([ a, b, c, d, e, f ]) {
    const determinant = a * d - b * c;
    return [ d / determinant, -b / determinant, -c / determinant, a / determinant, (c * f - d * e) / determinant, (b * e - a * f) / determinant ];
}

/*
 Draws an enhanced metafile. In addition to the older format, there are paths, curves, and a transformation of all coordinates.
 A transformation that only scales and moves is part of the coordinates in the result. For others, the elements get a transformation.
 */
class EmfPlayer extends WmfPlayer {

    constructor(reader, { bounds, frame, device, millimeters }) {
        super(reader, null);
        const { state } = this;
        Object.assign(state, { mapMode: 1, world: EMF_IDENTITY, isClockwise: false, brush: { style: 0, color: 0xFFFFFF } });
        this.pixelsPerMillimeter = { x: device.x / millimeters.x || 96 / 25.4, y: device.y / millimeters.y || 96 / 25.4 };
        // The size of the picture is in units of 0.01 mm, but its content is in pixels of the original device.
        const { pixelsPerMillimeter } = this, hasFrame = frame.right > frame.left && frame.bottom > frame.top;
        const area = hasFrame ? { left: frame.left / 100 * pixelsPerMillimeter.x, top: frame.top / 100 * pixelsPerMillimeter.y, right: frame.right / 100 * pixelsPerMillimeter.x, bottom: frame.bottom / 100 * pixelsPerMillimeter.y } : bounds;
        this.outputOrigin = { x: area.left, y: area.top };
        this.outputScale = { x: 96 / 25.4 / pixelsPerMillimeter.x, y: 96 / 25.4 / pixelsPerMillimeter.y };
        const width = (area.right - area.left) * this.outputScale.x, height = (area.bottom - area.top) * this.outputScale.y;
        this.size = width > 0 && height > 0 ? { x: width, y: height } : null;
        // The path that is being defined or was defined, or null
        this.path = null;
        this.isInPath = false;
        this.pathEnd = null;
    }

    play(record) {
        const { emfType, value } = record, { state } = this;
        if (record.isDamaged) {
            return;
        }
        // Creating an object includes its number.
        if (record.index !== undefined) {
            const { pen, brush, font, colors } = record;
            this.objects[record.index & 0xFFFFFF] = { pen, brush, font, palette: colors };
            return;
        }
        switch (emfType) {
            case 27:
                state.position = record.point;
                this.pathEnd = null;
                return;
            case 35:
                state.world = record.transform;
                return;
            case 36:
                state.world = value === 1 ? EMF_IDENTITY : value === 2 ? emfMultiply(state.world, record.transform) : value === 3 ? emfMultiply(record.transform, state.world) : record.transform;
                return;
            case 37:
            case 48:
                this.selectObject(value < 0 ? EMF_STOCK_OBJECTS[value & 0x7FFFFFFF] : this.objects[value]);
                return;
            case 40:
                delete this.objects[value];
                return;
            case 57:
                state.isClockwise = value === 2;
                return;
            case 45: case 46: case 47:
                this.drawArc(state.isClockwise ? { ...record, start: record.end, end: record.start } : record);
                return;
            case 55:
                this.drawArcTo(record);
                return;
            case 41:
                this.drawAngleArc(record);
                return;
            case 3: case 86: case 8: case 91:
                this.drawPolygons(record.polygons, true);
                return;
            case 4: case 87: case 7: case 90:
                this.drawPolygons(record.polygons, false);
                return;
            case 2: case 85: {
                const [ first, ...rest ] = record.polygons[0];
                if (rest.length >= 3) {
                    this.drawPath("M" + this.formatPoint(this.map(first)) + this.getCurves(rest), false);
                }
                return;
            }
            case 5: case 88: {
                const [ points ] = record.polygons;
                this.drawContinued(this.getCurves(points), points[points.length - 1]);
                return;
            }
            case 6: case 89: {
                const [ points ] = record.polygons;
                this.drawContinued(points.map((point) => "L" + this.formatPoint(this.map(point))).join(""), points[points.length - 1]);
                return;
            }
            case 56: case 92:
                this.drawMixed(record);
                return;
            case 54:
                if (this.isInPath) {
                    this.drawContinued("L" + this.formatPoint(this.map(record.point)), record.point);
                } else {
                    this.drawLine(record.point);
                }
                return;
            case 59:
                this.path = [];
                this.isInPath = true;
                this.pathEnd = null;
                return;
            case 60:
                this.isInPath = false;
                return;
            case 61:
                if (this.path && this.path.length > 0) {
                    this.path.push("Z");
                    this.pathEnd = null;
                }
                return;
            case 62: case 63: case 64:
                this.finishPath(emfType !== 64, emfType !== 62);
                return;
            case 67:
                this.selectClipPath(value);
                return;
            case 68:
                this.path = null;
                this.isInPath = false;
                return;
            case 71: case 74: {
                const brush = emfType === 71 ? (this.objects[record.regionBrush] || {}).brush : state.brush, fill = this.getFill(brush);
                if (fill !== "none") {
                    record.rectangles.forEach((box) => this.fillBox(box, fill));
                }
                return;
            }
            case 72:
                this.objects.frame = { rectangles: record.rectangles };
                this.frameRegion({ region: "frame", regionBrush: record.regionBrush, size: record.size });
                return;
            case 73:
                record.rectangles.forEach((box) => this.fillBox(box, "#ffffff", "difference"));
                return;
            case 75:
                this.selectClipRectangles(record);
                return;
            case 79:
                this.drawParallelogram(record);
                return;
            case 114: case 116:
                this.drawTransparentBitmap(record);
                return;
            case 118:
                this.drawGradients(record);
                return;
            case 120:
                state.wordExtra = record.count > 0 ? record.extra / record.count : 0;
                return;
            case 83: case 84: case 108:
                if (record.options & 0x10) {
                    this.warnings.add("Some text isn't shown, because it only consists of numbers of shapes in a font.");
                    return;
                }
                if (this.isInPath) {
                    this.warnings.add("Text that is part of a path isn't shown.");
                    return;
                }
        }
        super.play(record);
    }

    // Coordinates

    getPageScale() {
        const { mapMode, windowSize, viewSize } = this.state, millimeters = EMF_FIXED_SCALES[mapMode];
        if (millimeters) {
            return { x: millimeters * this.pixelsPerMillimeter.x, y: -millimeters * this.pixelsPerMillimeter.y };
        }
        if (mapMode < 7) {
            return { x: 1, y: 1 };
        }
        const scale = { x: viewSize.x / windowSize.x, y: viewSize.y / windowSize.y };
        if (mapMode === 7) {
            const smaller = Math.min(Math.abs(scale.x), Math.abs(scale.y));
            return { x: Math.sign(scale.x) * smaller, y: Math.sign(scale.y) * smaller };
        }
        return scale;
    }

    // Returns the part of the transformation that only scales and moves.
    getSimpleTransform() {
        const [ a, b, c, d, e, f ] = this.state.world;
        if (Math.abs(b) < 1e-9 && Math.abs(c) < 1e-9) {
            return { x: a, y: d, left: e, top: f };
        }
        const scale = Math.sqrt(Math.abs(a * d - b * c)) || 1;
        return { x: scale, y: scale, left: 0, top: 0 };
    }

    getScale() {
        const page = this.getPageScale(), { outputScale } = this, simple = this.getSimpleTransform();
        return { x: page.x * outputScale.x * simple.x, y: page.y * outputScale.y * simple.y };
    }

    map({ x, y }) {
        const { windowOrigin, viewOrigin } = this.state, page = this.getPageScale(), { outputScale, outputOrigin } = this, simple = this.getSimpleTransform();
        return {
            x: ((x * simple.x + simple.left - windowOrigin.x) * page.x + viewOrigin.x - outputOrigin.x) * outputScale.x,
            y: ((y * simple.y + simple.top - windowOrigin.y) * page.y + viewOrigin.y - outputOrigin.y) * outputScale.y
        };
    }

    // Returns the rest of the transformation, for the coordinates in the result, or null if there is none.
    getMatrix() {
        const { world, windowOrigin, viewOrigin } = this.state;
        if (Math.abs(world[1]) < 1e-9 && Math.abs(world[2]) < 1e-9) {
            return null;
        }
        const page = this.getPageScale(), { outputScale, outputOrigin } = this, simple = this.getSimpleTransform();
        const view = [ page.x * outputScale.x, 0, 0, page.y * outputScale.y, (viewOrigin.x - windowOrigin.x * page.x - outputOrigin.x) * outputScale.x, (viewOrigin.y - windowOrigin.y * page.y - outputOrigin.y) * outputScale.y ];
        const matrix = emfMultiply(emfMultiply(view, world), emfInvert(emfMultiply(view, [ simple.x, 0, 0, simple.y, 0, 0 ])));
        return matrix.every(Number.isFinite) ? matrix : null;
    }

    formatMatrix(matrix) {
        return "matrix(" + matrix.map((value) => String(Number(value.toFixed(6)))).join(" ") + ")";
    }

    addElement(element) {
        const matrix = this.getMatrix();
        super.addElement(matrix ? "<g transform=\"" + this.formatMatrix(matrix) + "\">" + element + "</g>" : element);
    }

    // Clipping. Layers can also consist of a path, and have a transformation.

    addClip(boxes, isExcluded) {
        const matrix = this.getMatrix();
        if (!matrix) {
            super.addClip(boxes, isExcluded);
            return;
        }
        this.state.clip = this.state.clip.concat({ boxes: null, path: boxes.map((box) => this.getBoxPath(this.mapBox(box))).join(""), isExcluded, matrix });
    }

    simplifyClip() {
        if (this.state.clip.slice(-2).every(({ boxes, matrix }) => boxes && !matrix)) {
            super.simplifyClip();
        }
    }

    moveClip(offset) {
        if (this.state.clip.every(({ boxes }) => boxes)) {
            super.moveClip(offset);
        }
    }

    getClipAttribute() {
        const current = this.getMatrix(), inverse = current ? emfInvert(current) : null;
        let attribute = "";
        for (const { boxes, path, isExcluded, isWinding, matrix } of this.state.clip) {
            const transform = matrix || inverse ? emfMultiply(inverse || EMF_IDENTITY, matrix || EMF_IDENTITY) : null;
            const shape = (isExcluded ? "M-1e5 -1e5H1e5V1e5H-1e5Z" : "") + (path || boxes.map((box) => this.getBoxPath(box)).join(""));
            const id = this.define("clipPath", attribute, "<path d=\"" + shape + "\"" + (isExcluded || (path && !isWinding) ? " clip-rule=\"evenodd\"" : "") + (transform ? " transform=\"" + this.formatMatrix(transform) + "\"" : "") + "/>");
            attribute = " clip-path=\"url(#" + id + ")\"";
        }
        return attribute;
    }

    // Combines the clipping area with a new layer.
    combineClip(layer, mode) {
        const { state } = this;
        if (mode === EMF_CLIP_AND) {
            state.clip = state.clip.concat(layer);
            this.simplifyClip();
        } else if (mode === EMF_CLIP_DIFFERENCE) {
            state.clip = state.clip.concat({ ...layer, isExcluded: true });
        } else if (mode === EMF_CLIP_COPY) {
            state.clip = [ layer ];
        } else {
            this.warnings.add("A complex clipping area isn't fully applied.");
        }
    }

    selectClipRectangles({ value, rectangles }) {
        if (!rectangles) {
            this.state.clip = [];
            return;
        }
        // These are in pixels of the device.
        const { outputScale, outputOrigin } = this;
        this.combineClip({ boxes: rectangles.map(({ left, top, right, bottom }) => ({ left: (left - outputOrigin.x) * outputScale.x, top: (top - outputOrigin.y) * outputScale.y, right: (right - outputOrigin.x) * outputScale.x, bottom: (bottom - outputOrigin.y) * outputScale.y })), isExcluded: false }, value);
    }

    selectClipPath(mode) {
        if (this.path) {
            this.combineClip({ boxes: null, path: this.path.join("") || "M0 0", isExcluded: false, isWinding: this.state.isWinding, matrix: this.getMatrix() }, mode);
        }
        this.path = null;
    }

    // Drawing. While a path is being defined, shapes become a part of it.

    drawPath(path, isFilled) {
        if (this.isInPath) {
            this.path.push(path);
            this.outputSize += path.length;
            this.pathEnd = null;
            return;
        }
        super.drawPath(path, isFilled);
    }

    finishPath(isFilled, hasBorder) {
        const { state, path } = this, { pen } = state;
        this.path = null;
        this.isInPath = false;
        if (path && path.length > 0) {
            state.pen = hasBorder ? pen : { style: 5, width: 0, color: 0 };
            this.drawPath(path.join(""), isFilled);
            state.pen = pen;
        }
    }

    getCurves(points) {
        let path = "";
        for (let i = 0; i + 2 < points.length; i += 3) {
            path += "C" + points.slice(i, i + 3).map((point) => this.formatPoint(this.map(point))).join(" ");
        }
        return path;
    }

    // Draws lines or curves from the current position, and moves it to their end.
    drawContinued(path, end) {
        if (!end) {
            return;
        }
        const start = "M" + this.formatPoint(this.map(this.state.position));
        if (this.isInPath) {
            this.path.push(this.pathEnd === start ? path : start + path);
            this.outputSize += path.length;
            this.pathEnd = "M" + this.formatPoint(this.map(end));
        } else {
            this.drawPath(start + path, false);
        }
        this.state.position = end;
    }

    drawMixed({ polygons, pointTypes }) {
        const [ points ] = polygons;
        let path = "M" + this.formatPoint(this.map(this.state.position));
        for (let i = 0; i < points.length; i++) {
            const kind = pointTypes[i] & 6;
            if (kind === 4 && i + 2 < points.length) {
                path += this.getCurves(points.slice(i, i + 3));
                i += 2;
            } else {
                path += (kind === 6 ? "M" : "L") + this.formatPoint(this.map(points[i]));
            }
            if (pointTypes[i] & 1) {
                path += "Z";
            }
        }
        this.drawPath(path, false);
        this.state.position = points[points.length - 1] || this.state.position;
    }

    // Draws a line from the current position to the start of an arc, and the arc.
    drawArcTo({ box, start, end }) {
        const center = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }, radius = { x: Math.abs(box.right - box.left) / 2, y: Math.abs(box.bottom - box.top) / 2 };
        if (radius.x === 0 || radius.y === 0) {
            return;
        }
        const [ from, to ] = [ start, end ].map(({ x, y }) => Math.atan2((center.y - y) / radius.y, (x - center.x) / radius.x) * 180 / Math.PI);
        const sweep = this.state.isClockwise ? -((from - to + 720) % 360 || 360) : (to - from + 720) % 360 || 360;
        this.drawCurvedArc(center, radius, from, sweep);
    }

    drawAngleArc({ point, radius, startAngle, sweepAngle }) {
        this.drawCurvedArc(point, { x: radius, y: radius }, startAngle, sweepAngle);
    }

    // Angles are counterclockwise, in degrees.
    drawCurvedArc(center, radius, startAngle, sweepAngle) {
        const count = Math.max(1, Math.min(64, Math.ceil(Math.abs(sweepAngle) / 90))), step = sweepAngle / count * Math.PI / 180, handle = 4 / 3 * Math.tan(step / 4), points = [];
        const at = (angle, offset) => ({ x: center.x + radius.x * (Math.cos(angle) - offset * Math.sin(angle)), y: center.y - radius.y * (Math.sin(angle) + offset * Math.cos(angle)) });
        let angle = startAngle * Math.PI / 180;
        const first = at(angle, 0);
        for (let i = 0; i < count; i++, angle += step) {
            points.push(at(angle, handle), at(angle + step, -handle), at(angle + step, 0));
        }
        this.drawContinued("L" + this.formatPoint(this.map(first)) + this.getCurves(points), points[points.length - 1]);
    }

    drawGradients({ gradients, mode }) {
        gradients.forEach((vertices) => {
            const colors = vertices.map(({ color }) => this.getColor(color));
            if (mode === 2) {
                const average = [ 0, 8, 16 ].reduce((sum, shift) => sum | Math.round(vertices.reduce((total, { color }) => total + (color >> shift & 0xFF), 0) / 3) << shift, 0);
                this.warnings.add("Triangles with several colors are shown with a single one.");
                this.addElement("<path d=\"M" + vertices.map((vertex) => this.formatPoint(this.map(vertex))).join("L") + "Z\" fill=\"" + this.getColor(average) + "\"" + this.getClipAttribute() + "/>");
                return;
            }
            const id = this.define("linearGradient", mode === 1 ? " x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"" : "", "<stop offset=\"0\" stop-color=\"" + colors[0] + "\"/><stop offset=\"1\" stop-color=\"" + colors[1] + "\"/>");
            this.fillBox({ left: vertices[0].x, top: vertices[0].y, right: vertices[1].x, bottom: vertices[1].y }, "url(#" + id + ")");
        });
    }

    // Bitmaps

    drawTransparentBitmap(record) {
        const { emfType, operation, bitmap } = record;
        if (!bitmap) {
            return;
        }
        let opacity = 1;
        if (emfType === 114) {
            opacity = (operation >> 16 & 0xFF) / 255;
            if (operation >>> 24 === 1) {
                this.applyAlpha(bitmap);
            }
        } else {
            this.warnings.add("The transparent parts of a bitmap are shown with their color.");
        }
        const first = this.elements.length;
        this.drawBitmap({ ...record, operation: 0xCC0020 });
        if (opacity < 1 && this.elements.length > first) {
            this.elements[first] = "<g opacity=\"" + this.format(opacity) + "\">" + this.elements[first] + "</g>";
        }
    }

    // Browsers ignore the transparency of common bitmaps with 32 bits per pixel, so use another header. Colors have already been
    // multiplied with their opacity.
    applyAlpha(bitmap) {
        const { width, height, bits, source } = bitmap;
        if (bits !== 32 || width <= 0 || height <= 0 || width * height * 4 > source.length()) {
            return;
        }
        const start = source.uintLeAt(0) + (source.uintLeAt(0) === 40 && source.uintLeAt(16) === 3 ? 12 : 0), pixels = source.bytesAt(start, width * height * 4), imageData = new ImageData(width, height), isUpward = source.intLeAt(8) > 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const from = ((isUpward ? height - 1 - y : y) * width + x) * 4, to = (y * width + x) * 4, alpha = pixels[from + 3], factor = alpha > 0 ? 255 / alpha : 0;
                imageData.data.set([ pixels[from + 2] * factor, pixels[from + 1] * factor, pixels[from] * factor, alpha ], to);
            }
        }
        bitmap.bytes = encodeBmpBytes(imageData);
    }

    // Draws a bitmap into the shape given by three of its corners.
    drawParallelogram({ corners, source, bitmap }) {
        const url = bitmap && this.getBitmapUrl(bitmap);
        if (!url || source.width === 0 || source.height === 0) {
            return;
        }
        const [ a, b, c ] = corners.map((corner) => this.map(corner)), matrix = [ (b.x - a.x) / source.width, (b.y - a.y) / source.width, (c.x - a.x) / source.height, (c.y - a.y) / source.height, a.x, a.y ];
        const clip = this.define("clipPath", "", "<path d=\"" + this.getBoxPath({ left: source.x, top: source.y, right: source.x + source.width, bottom: source.y + source.height }) + "\"/>");
        this.addElement("<g" + this.getClipAttribute() + "><g transform=\"" + this.formatMatrix(emfMultiply(matrix, [ 1, 0, 0, 1, -source.x, -source.y ])) + "\"><image width=\"" + bitmap.width + "\" height=\"" + bitmap.height + "\" clip-path=\"url(#" + clip + ")\" xlink:href=\"" + url + "\"/></g></g>");
    }

    // Unlike in the older format, texts normally have 16 bits per character.
    decodeCharacters(text) {
        return typeof text === "string" ? Array.from(text, (character) => ({ text: character.replace(/[\0-\x1F\x7F-\x9F\uD800-\uDFFF\uFFFE\uFFFF]/g, (c) => character.length > 1 ? c : " "), size: character.length })) : super.decodeCharacters(text);
    }
}
