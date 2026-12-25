/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Draws the frames of Flash movies as SVG. Programs in the movie don't run, except that a simple command to stop is respected.

 A timeline is { frames, labels, stop }. Each frame is a list of { type: "place" or "remove", depth, ... }, and "stop" is the
 index of the first frame where it stops, or -1.
 */

const SWF_BLEND_MODES = { 3: "multiply", 4: "screen", 5: "lighten", 6: "darken", 7: "difference", 8: "plus-lighter", 13: "overlay", 14: "hard-light" };
const SWF_MAX_DEPTH = 20, SWF_MAX_LOOP = 600, SWF_MAX_FRAME_SIZE = 1 << 28;

class SwfPlayer {
    constructor(movie) {
        this.movie = movie;
        this.cache = new Map();
    }

    get(id) {
        return this.movie.characters.get(id);
    }

    // The number of frames to show. A movie with only one frame can have animations inside.
    getFrameCount() {
        const { timeline } = this.movie, count = timeline.frames.length;
        if (count !== 1) {
            return count;
        }
        const visit = (current, depth) => {
            let longest = 1;
            if (depth < SWF_MAX_DEPTH) {
                const frames = current.stop < 0 ? current.frames.length : current.stop + 1, seen = new Set();
                longest = frames;
                current.frames.forEach((frame) => frame.forEach(({ id }) => {
                    const character = this.get(id);
                    if (id !== undefined && !seen.has(id) && character && character.type === "sprite") {
                        seen.add(id);
                        longest = Math.max(longest, visit(character.timeline, depth + 1));
                    }
                }));
            }
            return longest;
        };
        return Math.min(SWF_MAX_LOOP, visit(timeline, 0));
    }

    // Returns what's visible in a frame of a timeline, as a map of depths to objects.
    getDisplayList(timeline, index) {
        let state = timeline.state;
        if (!state || state.index > index) {
            state = timeline.state = { index: -1, objects: new Map() };
        }
        const { objects } = state;
        while (state.index < index) {
            state.index++;
            for (const item of timeline.frames[state.index]) {
                const previous = objects.get(item.depth);
                if (item.type === "remove") {
                    objects.delete(item.depth);
                } else if (item.isMove && previous) {
                    const changes = Object.fromEntries(Object.entries(item).filter(([ , value ]) => value !== undefined));
                    objects.set(item.depth, Object.assign({}, previous, changes, { start: item.id !== undefined && item.id !== previous.id ? state.index : previous.start }));
                } else if (item.id !== undefined) {
                    objects.set(item.depth, Object.assign({ start: state.index }, item));
                }
            }
        }
        return objects;
    }

    getFrame(index) {
        const { box, background, timeline } = this.movie, [ left, right, top, bottom ] = box, width = right - left, height = bottom - top;
        this.definitions = new Map();
        this.size = 0;
        this.nextId = 1;
        const content = this.drawTimeline(timeline, index, 0);
        return new Blob([
            "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"" + width / 20 + "\" height=\"" + height / 20 + "\" viewBox=\"" + [ left, top, width, height ].join(" ") + "\"><rect x=\"" + left + "\" y=\"" + top
                + "\" width=\"" + width + "\" height=\"" + height + "\" fill=\"" + background + "\"/><defs>", ...this.definitions.values(), "</defs>", content, "</svg>"
        ], { type: "image/svg+xml" });
    }

    drawTimeline(timeline, time, depth) {
        const count = timeline.frames.length;
        if (count === 0 || depth > SWF_MAX_DEPTH) {
            return "";
        }
        const index = timeline.stop >= 0 && depth > 0 ? Math.min(time, timeline.stop) : depth > 0 ? time % count : Math.min(time, count - 1), objects = this.getDisplayList(timeline, index), parts = [];
        // Some objects only limit the area of the ones above them.
        const clips = [];
        for (const key of Array.from(objects.keys()).sort((a, b) => a - b)) {
            while (clips.length > 0 && key > clips[clips.length - 1]) {
                clips.pop();
                parts.push("</g>");
            }
            const object = objects.get(key), character = this.get(object.id);
            if (!character || object.isHidden) {
                continue;
            }
            const matrix = object.matrix || [ 1, 0, 0, 1, 0, 0 ], ratio = (object.ratio || 0) / 65535, innerTime = time - object.start;
            if (object.clipDepth !== undefined) {
                const id = "k" + this.nextId++;
                this.definitions.set(id, "<clipPath id=\"" + id + "\">" + (this.getClipPaths(character, matrix, ratio, innerTime, depth) || "<path d=\"M0 0\"/>") + "</clipPath>");
                parts.push("<g clip-path=\"url(#" + id + ")\">");
                clips.push(object.clipDepth);
                continue;
            }
            const drawing = this.drawCharacter(character, ratio, innerTime, depth);
            if (drawing) {
                const attributes = (swfIsIdentity(matrix) ? "" : " transform=\"" + swfFormatMatrix(matrix) + "\"") + this.getColorAttributes(object.color) + (SWF_BLEND_MODES[object.blendMode] ? " style=\"mix-blend-mode:" + SWF_BLEND_MODES[object.blendMode] + "\"" : "");
                parts.push(attributes ? "<g" + attributes + ">" + drawing + "</g>" : drawing);
                this.size += drawing.length;
                if (this.size > SWF_MAX_FRAME_SIZE) {
                    throw new Error("The frame is too large.");
                }
            }
        }
        clips.forEach(() => parts.push("</g>"));
        return parts.join("");
    }

    getColorAttributes(color) {
        if (!color) {
            return "";
        }
        const { multiply, add } = color;
        if (add.every((value) => value === 0) && multiply.slice(0, 3).every((value) => value === 1)) {
            return multiply[3] === 1 ? "" : " opacity=\"" + Math.max(0, Math.round(multiply[3] * 1000) / 1000) + "\"";
        }
        const values = multiply.map((value, i) => [ 0, 1, 2, 3 ].map((j) => i === j ? Number(value.toFixed(4)) : 0).concat(Number(add[i].toFixed(4))).join(" ")).join(" "), id = "f" + values.replace(/[^\d]+/g, "_");
        this.definitions.set(id, "<filter id=\"" + id + "\" color-interpolation-filters=\"sRGB\"><feColorMatrix values=\"" + values + "\"/></filter>");
        return " filter=\"url(#" + id + ")\"";
    }

    drawCharacter(character, ratio, time, depth) {
        const { type, id } = character;
        if (type === "sprite") {
            return this.drawTimeline(character.timeline, time, depth + 1);
        }
        if (type === "button") {
            return character.objects.map((object) => {
                const inner = depth < SWF_MAX_DEPTH && this.get(object.id);
                return inner ? "<g transform=\"" + swfFormatMatrix(object.matrix) + "\"" + this.getColorAttributes(object.color) + ">" + this.drawCharacter(inner, 0, time, depth + 1) + "</g>" : "";
            }).join("");
        }
        // Everything else is defined once in the image.
        const key = "c" + id + (type === "morph" ? "_" + Math.round(ratio * 65535) : "");
        if (!this.definitions.has(key)) {
            if (!this.cache.has(key)) {
                this.cache.set(key, this.makeDefinition(character, key, ratio));
            }
            const { drawing, needs } = this.cache.get(key);
            this.definitions.set(key, drawing);
            needs.forEach((bitmap) => this.addBitmap(bitmap));
        }
        return this.definitions.get(key) ? "<use xlink:href=\"#" + key + "\"/>" : "";
    }

    makeDefinition(character, key, ratio) {
        const needs = [];
        let content = "";
        try {
            if (character.type === "shape" || character.type === "morph") {
                content = this.getShapePaths(character, ratio).map((part, i) => this.makePath(part, key + "_" + i, ratio, needs)).join("");
            } else if (character.type === "text") {
                content = this.drawText(character);
            } else if (character.type === "field") {
                content = this.drawField(character);
            } else if (character.type === "bitmap") {
                needs.push(character);
                content = "<use xlink:href=\"#b" + character.id + "\" transform=\"scale(20)\"/>";
            }
        } catch (e) {
            this.movie.warn("Error while reading character " + character.id + ": " + e.message);
        }
        return { drawing: content ? "<g id=\"" + key + "\">" + content + "</g>" : "", needs };
    }

    // Returns a list of outlines with their styles.
    getShapePaths(character, ratio) {
        if (character.type === "morph") {
            const { first, second, styles } = character.load();
            return swfMakePaths(swfMixRecords(first, second, ratio), styles);
        }
        if (!character.paths) {
            const { records, styles } = character.load();
            character.paths = swfMakePaths(records, styles);
        }
        return character.paths;
    }

    getClipPaths(character, matrix, ratio, time, depth) {
        const { type } = character, add = (path) => path ? "<path transform=\"" + swfFormatMatrix(matrix) + "\" clip-rule=\"evenodd\" d=\"" + path + "\"/>" : "";
        if (type === "shape" || type === "morph") {
            return this.getShapePaths(character, ratio).filter(({ fill }) => fill).map(({ path }) => add(path)).join("");
        }
        if (type === "sprite" && depth < SWF_MAX_DEPTH && character.timeline.frames.length > 0) {
            const { timeline } = character, index = timeline.stop >= 0 ? Math.min(time, timeline.stop) : time % timeline.frames.length;
            return Array.from(this.getDisplayList(timeline, index).values()).map((object) => {
                const inner = this.get(object.id);
                return inner ? this.getClipPaths(inner, swfMultiply(object.matrix || [ 1, 0, 0, 1, 0, 0 ], matrix), (object.ratio || 0) / 65535, time - object.start, depth + 1) : "";
            }).join("");
        }
        if (type === "text") {
            return this.getTextGlyphs(character).map(({ path, matrix: inner }) => path ? "<path transform=\"" + swfFormatMatrix(swfMultiply(inner, matrix)) + "\" d=\"" + path + "\"/>" : "").join("");
        }
        return "";
    }

    makePath({ path, fill, line }, key, ratio, needs) {
        const mix = (list) => list.length > 1 ? list[0] + (list[1] - list[0]) * ratio : list[0];
        if (line) {
            const color = line.fill ? { value: this.makeFill(line.fill, key, ratio, needs), extra: "" } : this.formatColor(line.colors, ratio);
            const joins = [ "round", "bevel", "miter" ], caps = [ "round", "butt", "square" ];
            // Lines are at least as wide as a pixel.
            return (color.value.definition || "") + "<path d=\"" + path + "\" fill=\"none\" stroke=\"" + (color.value.reference || color.value) + "\"" + (color.extra ? " stroke-opacity=\"" + color.extra + "\"" : "") + " stroke-width=\"" + Math.max(20, mix(line.widths))
                + "\" stroke-linejoin=\"" + joins[line.join] + "\" stroke-linecap=\"" + caps[line.cap] + "\"" + (line.join === 2 ? " stroke-miterlimit=\"" + Math.max(1, line.miter) + "\"" : "") + "/>";
        }
        if (fill.type === 0) {
            const { value, extra } = this.formatColor(fill.colors, ratio);
            return "<path d=\"" + path + "\" fill=\"" + value + "\" fill-rule=\"evenodd\"" + (extra ? " fill-opacity=\"" + extra + "\"" : "") + "/>";
        }
        const { definition, reference } = this.makeFill(fill, key, ratio, needs);
        return definition + "<path d=\"" + path + "\" fill=\"" + reference + "\" fill-rule=\"evenodd\"/>";
    }

    mixColors(colors, ratio) {
        return colors.length > 1 ? colors[0].map((value, i) => Math.round(value + (colors[1][i] - value) * ratio)) : colors[0];
    }

    formatColor(colors, ratio) {
        const color = this.mixColors(colors, ratio);
        return { value: swfFormatColor(color), extra: color[3] < 255 ? (color[3] / 255).toFixed(3) : "" };
    }

    // Returns the definition of a gradient or image, and a reference to it.
    makeFill(fill, key, ratio, needs) {
        if (fill.type === 0) {
            return { definition: "", reference: this.formatColor(fill.colors, ratio).value };
        }
        const { matrices } = fill, matrix = matrices.length > 1 ? matrices[0].map((value, i) => value + (matrices[1][i] - value) * ratio) : matrices[0], id = key + "g", reference = "url(#" + id + ")";
        if (fill.type >= 0x40) {
            const bitmap = this.get(fill.bitmap);
            if (!bitmap || bitmap.type !== "bitmap" || !this.loadBitmap(bitmap)) {
                return { definition: "", reference: "none" };
            }
            needs.push(bitmap);
            const { width, height } = bitmap.image;
            return { definition: "<pattern id=\"" + id + "\" patternUnits=\"userSpaceOnUse\" width=\"" + width + "\" height=\"" + height + "\" patternTransform=\"" + swfFormatMatrix(matrix) + "\"><use xlink:href=\"#b" + bitmap.id + "\"/></pattern>", reference };
        }
        const stops = fill.stops.map((stop) => {
            const position = stop.length > 1 ? stop[0].ratio + (stop[1].ratio - stop[0].ratio) * ratio : stop[0].ratio, { value, extra } = this.formatColor(stop.map(({ color }) => color), ratio);
            return "<stop offset=\"" + (position / 255).toFixed(3) + "\" stop-color=\"" + value + "\"" + (extra ? " stop-opacity=\"" + extra + "\"" : "") + "/>";
        }).join("");
        const common = " id=\"" + id + "\" gradientUnits=\"userSpaceOnUse\" gradientTransform=\"" + swfFormatMatrix(matrix) + "\"" + (fill.spread === 1 ? " spreadMethod=\"reflect\"" : fill.spread === 2 ? " spreadMethod=\"repeat\"" : "");
        return {
            definition: fill.type === 0x10 ? "<linearGradient" + common + " x1=\"-16384\" x2=\"16384\">" + stops + "</linearGradient>"
                : "<radialGradient" + common + " cx=\"0\" cy=\"0\" r=\"16384\" fx=\"" + (fill.focus[0] * 16384).toFixed(0) + "\">" + stops + "</radialGradient>",
            reference
        };
    }

    loadBitmap(bitmap) {
        if (bitmap.image === undefined) {
            try {
                bitmap.image = bitmap.load();
            } catch (e) {
                bitmap.image = null;
                this.movie.warn("Error while reading image " + bitmap.id + ": " + e.message);
            }
        }
        return bitmap.image;
    }

    addBitmap(bitmap) {
        const image = this.loadBitmap(bitmap), key = "b" + bitmap.id;
        if (image && !this.definitions.has(key)) {
            let text = "";
            for (let i = 0; i < image.bytes.length; i += 0x4000) {
                text += String.fromCharCode.apply(null, image.bytes.subarray(i, i + 0x4000));
            }
            bitmap.element = bitmap.element || "<image id=\"" + key + "\" width=\"" + image.width + "\" height=\"" + image.height + "\" preserveAspectRatio=\"none\" xlink:href=\"data:" + image.type + ";base64," + btoa(text) + "\"/>";
            this.definitions.set(key, bitmap.element);
        }
    }

    // Returns a list of { path, matrix, color } of static text.
    getTextGlyphs(character) {
        const result = [];
        for (const { font: fontId, height, x, y, color, glyphs } of character.load()) {
            const font = this.get(fontId), scale = font ? height / font.unitsPerEm : 1;
            let position = x;
            for (const { index, advance } of glyphs) {
                const path = font && font.type === "font" ? this.getGlyph(font, index) : "";
                result.push({ path, color, matrix: swfMultiply([ scale, 0, 0, scale, position, y ], character.matrix) });
                position += advance;
            }
        }
        return result;
    }

    getGlyph(font, index) {
        const { glyphs } = font.load();
        if (!glyphs[index]) {
            return "";
        }
        if (glyphs[index].path === undefined) {
            glyphs[index].path = swfMakePaths(swfReadRecords(new SwfBits(glyphs[index].bytes), 1, false, false)).map(({ path }) => path).join("");
        }
        return glyphs[index].path;
    }

    drawText(character) {
        return this.getTextGlyphs(character).map(({ path, color, matrix }) => {
            const { value, extra } = this.formatColor([ color ], 0);
            return path ? "<path transform=\"" + swfFormatMatrix(matrix) + "\" fill=\"" + value + "\"" + (extra ? " fill-opacity=\"" + extra + "\"" : "") + " d=\"" + path + "\"/>" : "";
        }).join("");
    }

    // Fields can have a font of the movie, or one of the system.
    drawField(field) {
        const { box: [ left, right, top ], text, color, align, isMultiline, isWrapped, leading } = field, font = field.font === undefined ? null : this.get(field.font), height = field.height || 240;
        if (!text) {
            return "";
        }
        const outlines = font && font.type === "font" ? font.load() : null, isEmbedded = outlines && outlines.glyphs.length > 0 && outlines.codes.size > 0, scale = isEmbedded ? height / font.unitsPerEm : 0, fill = this.formatColor([ color ], 0).value;
        const getWidth = (character) => {
            const index = isEmbedded ? outlines.codes.get(character.codePointAt(0)) : undefined;
            return index !== undefined && outlines.advances[index] ? outlines.advances[index] * scale : height * (character === " " ? 0.28 : 0.52);
        };
        const lines = [], available = right - left - 80 - (field.leftMargin || 0) - (field.rightMargin || 0);
        for (const paragraph of (isMultiline ? text.split(/\r\n|\r|\n/) : [ text.replace(/[\r\n]+/g, " ") ])) {
            let line = "", width = 0;
            for (const word of (isWrapped ? paragraph.match(/\S+\s*|\s+/g) || [ "" ] : [ paragraph ])) {
                const size = Array.from(word).reduce((sum, character) => sum + getWidth(character), 0);
                if (line && width + size > available) {
                    lines.push({ line, width });
                    line = "";
                    width = 0;
                }
                line += word;
                width += size;
            }
            lines.push({ line, width });
        }
        const ascent = outlines && outlines.ascent ? outlines.ascent * height / font.unitsPerEm : height * 0.9, step = (outlines && outlines.ascent ? (outlines.ascent + outlines.descent) * height / font.unitsPerEm : height * 1.2) + (leading || 0);
        return lines.map(({ line, width }, i) => {
            const y = top + 40 + ascent + i * step;
            let x = left + 40 + (field.leftMargin || 0) + (align === 1 ? available - width : align === 2 ? (available - width) / 2 : 0);
            if (!isEmbedded) {
                const names = { _sans: "sans-serif", _serif: "serif", _typewriter: "monospace" }, name = font && font.name || "_serif", anchor = align === 1 ? "end" : align === 2 ? "middle" : "start";
                x = align === 1 ? right - 40 : align === 2 ? (left + right) / 2 : x;
                return "<text x=\"" + x + "\" y=\"" + y + "\" font-size=\"" + height + "\" text-anchor=\"" + anchor + "\" fill=\"" + fill + "\" font-family=\"" + swfEscape(names[name] || "'" + name.replace(/'/g, "") + "', sans-serif") + "\"" + (font && font.isBold ? " font-weight=\"bold\"" : "")
                    + (font && font.isItalic ? " font-style=\"italic\"" : "") + ">" + swfEscape(line) + "</text>";
            }
            return Array.from(line).map((character) => {
                const index = outlines.codes.get(character.codePointAt(0)), path = index === undefined ? "" : this.getGlyph(font, index), start = x;
                x += getWidth(character);
                return path ? "<path transform=\"" + swfFormatMatrix([ scale, 0, 0, scale, start, y ]) + "\" fill=\"" + fill + "\" d=\"" + path + "\"/>" : "";
            }).join("");
        }).join("");
    }
}

function swfMultiply([ a, b, c, d, e, f ], [ g, h, i, j, k, l ]) {
    return [ a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l ];
}

function swfEscape(text) {
    return text.replace(/[\0-\x1F\uFFFE\uFFFF]/g, " ").replace(/[&<>"]/g, (character) => "&#" + character.charCodeAt(0) + ";");
}
