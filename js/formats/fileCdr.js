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
 CorelDRAW drawings. Versions 1 and 2 have a format of their own, which starts with "WL". Versions 3
 to 13 are RIFF files, and later versions are ZIP files that contain one. Some programs (CorelDRAW 4
 and Corel's clipart collections) also compressed them with LHA, after a header of "CDRCOMP1" or "CDRCOMP2".
 The drawing is converted to SVG by cdrRenderer.js.

 The layout of the records follows libcdr (https://wiki.documentfoundation.org/DLP/Libraries/libcdr),
 the library that LibreOffice and Inkscape use.
 */

const CDR_CHUNK_NAMES = {
    vrsn: "Version", DISP: "Preview image", mcfg: "Page settings", loda: "Object data", lobj: "Object data", trfd: "Transformation", outl: "Outline",
    fild: "Fill", fill: "Fill", arrw: "Arrowhead", flgs: "Flags", bmp: "Bitmap", bmpf: "Pattern", font: "Font", stlt: "Styles", styd: "Style",
    txsm: "Text", bbox: "Bounding box", spnd: "Object number", iccd: "ICC profile", udta: "User data", obbx: "Bounding box", usdn: "Object number",
    ppdt: "Spline points", ftil: "Fill transformation", uidr: "Color palette", vpat: "Vector pattern", ole2: "Embedded objects", olel: "Embedded object",
    summ: "Summary", stsh: "Style sheet", tspc: "Text", btxt: "Text", strl: "Text", bshp: "Bitmap"
};

const CDR_LIST_NAMES = {
    doc: "Document", page: "Page", layr: "Layer", obj: "Object", grp: "Group", lnkg: "Link group", vect: "Vector pattern", clpt: "Clipping",
    cmpr: "Compressed", filt: "Fills", otlt: "Outlines", fntt: "Fonts", bmpt: "Bitmaps", stlt: "Styles", styl: "Style", arrt: "Arrowheads",
    gobj: "Objects", lgob: "Layer object", INFO: "Information", sytr: "Symbols", syml: "Symbol", masterpage: "Master page"
};

// The shapes of objects, which are numbered differently before version 4
const CDR_SHAPE_TYPES = { 1: "Rectangle", 2: "Ellipse", 3: "Curve", 4: "Artistic text", 5: "Bitmap", 6: "Paragraph text", 10: "Embedded object", 20: "Polygon", 37: "Path", 38: "Spline" };
const CDR_SHAPE_TYPES_3 = [ "Rectangle", "Ellipse", "Curve", "Artistic text", "Bitmap", "Paragraph text" ];
const CDR_FILL_TYPES = { 0: "None", 1: "Uniform", 2: "Fountain", 4: "Fountain (radial)", 7: "Two-color pattern", 8: "Pattern", 9: "Bitmap pattern", 10: "Full-color pattern", 11: "Texture" };
const CDR_GRADIENT_TYPES = { 1: "Linear", 2: "Radial", 3: "Conical", 4: "Square" };

// Limits on what is described in the structure tree
const CDR_MAX_NODES = 20000;
const CDR_MAX_INFLATED_SIZE = 1 << 28;

function parseCdr(reader) {
    const results = new ResultNode("CDR structure");
    try {
        const drawing = cdrRead(reader, results);
        if (drawing) {
            cdrSetContent(reader, drawing);
        }
    } catch (e) {
        reader.addWarning("Error while reading CDR: " + e);
    }
    return results;
}

// Whether anything that is drawn has a Pantone color that is shown in gray (see cdrPantoneToRgb).
function cdrUsesPantone(drawing) {
    const isPantone = (color) => color && color.model === 0 && !(color.palette === 3 && CDR5_PANTONE_COLORS[color.value & 0xFFFF]);
    const fillUses = (fill) => fill && (fill.type === 1 && isPantone(fill.color)
        || fill.type === 2 && fill.gradient && fill.gradient.stops.some((stop) => isPantone(stop.color))
        || fill.type === 7 && (isPantone(fill.color) || isPantone(fill.color2)));
    const outlineUses = (outline) => outline && !outline.isNone && isPantone(outline.color);
    const styleUses = (style) => style && (fillUses(style.fill) || outlineUses(style.outline));
    const itemUses = (item) => {
        if (item.items) {
            return item.items.some(itemUses);
        }
        const text = item.text;
        const spans = text ? (text.runs || (text.lines || []).flatMap((line) => line.spans)) : [];
        return fillUses(item.fill) || outlineUses(item.outline) || spans.some((span) => styleUses(span.style));
    };
    return drawing.pages.some((page) => page.items.some(itemUses)) || Array.from(drawing.vectorPatterns.values()).some(itemUses);
}

// Reads a CorelDRAW file of any kind, and returns its drawing.
function cdrRead(reader, results) {
    if (reader.matches(0, "WL")) {
        return new CdrWaldoParser(reader).parse(results);
    }
    if (reader.matches(0, "CDRCOMP1") || reader.matches(0, "CDRCOMP2")) {
        const size = reader.uintLeAt(8);
        results.add("Compression", "LHA (-lh5-)");
        results.add("Size when unpacked", size + " bytes");
        if (size > CDR_MAX_INFLATED_SIZE) {
            throw new Error("The compressed file is too large.");
        }
        const { data, complete } = unpackLh5(reader.bytesAt(12, reader.length() - 12), size);
        if (!complete) {
            reader.addWarning("The compressed data is incomplete.");
        }
        const inner = cdrInnerReader(reader, data);
        const node = results.add("Unpacked file", inner.matches(8, "CMX1") ? "Corel Presentation Exchange (CMX)" : "CorelDRAW drawing");
        if (inner.matches(8, "CMX1")) {
            reader.setFormatDetails({ name: "CPX", description: "Compressed Corel Presentation Exchange (CMX) drawing." });
            return new CmxParser(inner).parse(node);
        }
        reader.setFormatDetails({ name: "CDX", description: "Compressed CorelDRAW drawing." });
        return cdrRead(inner, node);
    }
    if (reader.matches(8, "CMX1")) {
        return new CmxParser(reader).parse(results);
    }
    return new CdrRiffParser(reader).parse(results);
}

// A reader for a drawing that was unpacked, which reports to the reader of the whole file
function cdrInnerReader(reader, data) {
    const inner = new DataReader(data);
    inner.addWarning = reader.addWarning.bind(reader);
    inner.setEmbeddedPreview = reader.setEmbeddedPreview.bind(reader);
    inner.setFormatDetails = reader.setFormatDetails.bind(reader);
    return inner;
}

// Shows the drawing that is in a ZIP file.
function cdrReadZipped(reader, results, data) {
    try {
        const drawing = cdrRead(cdrInnerReader(reader, data), results);
        if (drawing) {
            cdrSetContent(reader, drawing);
        }
    } catch (e) {
        reader.addWarning("Error while reading CDR: " + e);
    }
}

function cdrSetContent(reader, drawing) {
    if (cdrUsesPantone(drawing)) {
        drawing.warnings.add(CDR_PANTONE_WARNING);
    }
    drawing.warnings.forEach((warning) => reader.addWarning(warning));
    const pages = drawing.getPages();
    if (pages.length === 0) {
        return;
    }
    const blobs = new Map();
    const getPage = (i) => {
        if (!blobs.has(i)) {
            blobs.set(i, drawing.getSvg(pages[i]));
        }
        return blobs.get(i);
    };
    if (pages.length === 1) {
        const blob = getPage(0);
        if (blob) {
            reader.setContent({ type: "image", blob });
        }
        return;
    }
    reader.setContent({ type: "image", pageCount: pages.length, getPage, getPageName: (i) => pages[i].name || "Page " + (i + 1) });
}

// Gets values from the data of a record, in the units of the version.
class CdrStream {

    constructor(reader, position, is16) {
        this.reader = reader;
        this.pos = position;
        this.is16 = is16;
    }

    skip(count) {
        this.pos += count;
    }

    u8() {
        return this.reader.byteAt(this.pos++);
    }

    u16() {
        const value = this.reader.ushortLeAt(this.pos);
        this.pos += 2;
        return value;
    }

    s16() {
        const value = this.reader.shortLeAt(this.pos);
        this.pos += 2;
        return value;
    }

    u32() {
        const value = this.reader.uintLeAt(this.pos);
        this.pos += 4;
        return value;
    }

    s32() {
        const value = this.reader.intLeAt(this.pos);
        this.pos += 4;
        return value;
    }

    double() {
        const value = this.reader.doubleLeAt(this.pos);
        this.pos += 8;
        return value;
    }

    // 16.16 bits
    fixed() {
        const value = this.u32();
        return ((value >> 16) << 16 >> 16) + (value & 0xFFFF) / 0xFFFF;
    }

    // In inches
    coordinate() {
        return this.is16 ? this.s16() / 1000 : this.s32() / 254000;
    }

    unsigned() {
        return this.is16 ? this.u16() : this.u32();
    }

    integer() {
        return this.is16 ? this.s16() : this.s32();
    }

    // In radians
    angle() {
        return this.is16 ? Math.PI * this.s16() / 1800 : Math.PI * this.s32() / 180000000;
    }

    points(count, isSwapped) {
        const result = [];
        for (let i = 0; i < count; i++) {
            const x = this.coordinate(), y = this.coordinate();
            result.push(isSwapped ? [ y, x ] : [ x, y ]);
        }
        return result;
    }

    bytes(count) {
        const result = Array.from(this.reader.bytesAt(this.pos, count));
        this.pos += count;
        return result;
    }

    // A string that ends with a zero byte
    string(encoding) {
        const end = this.reader.indexOf([ 0 ], this.pos, Math.min(this.reader.length(), this.pos + 256));
        const length = (end >= 0 ? end : Math.min(this.reader.length(), this.pos + 256)) - this.pos;
        const text = decodeString(this.reader.bytesAt(this.pos, length), encoding || "windows-1252");
        this.pos += length + 1;
        return text;
    }
}

/*
 Reads the parts that versions 1 to 4 have in common, and those that are alike in all versions.
 */
class CdrParserBase {

    constructor(reader) {
        this.reader = reader;
        this.drawing = new CdrDrawing();
        this.version = 0;
        this.is16 = true;
        this.fills = new Map();
        this.outlines = new Map();
        this.arrows = new Map();
        this.fonts = new Map();
        this.styles = new Map();
        this.colorModels = new Map();
    }

    stream(reader, position) {
        return new CdrStream(reader, position, this.is16);
    }

    color(s) {
        let color;
        if (this.version >= 500) {
            let model = s.u16();
            let palette = 0;
            if (model === 1 && this.version >= 1300) {
                model = 25;
            }
            if (model === 0x1E) {
                model = 25;
                palette = 0x1E;
            } else {
                palette = s.u16();
                s.skip(4);
            }
            if (model === 1 && palette === 3) {
                // Pantone, which is model 0 in older versions (those use 1 for CMYK), with other numbers
                model = 0;
            }
            color = { model, palette, value: s.u32() };
        } else if (this.version >= 400) {
            const model = s.u16();
            const [ c, m, y, k ] = [ s.u16(), s.u16(), s.u16(), s.u16() ];
            s.skip(2);
            // Pantone colors have a number and a tint, instead of CMYK.
            color = { model, value: model === 0 ? (m << 16 | c) >>> 0 : ((k & 0xFF) << 24 | (y & 0xFF) << 16 | (m & 0xFF) << 8 | (c & 0xFF)) >>> 0 };
        } else {
            color = { model: s.u8(), value: s.u32() };
        }
        this.colorModels.set(color.model, (this.colorModels.get(color.model) || 0) + 1);
        if (color.model === 25 && color.palette && color.palette !== 5) {
            this.drawing.warnings.add("Colors from a palette of spot colors are shown in black.");
        }
        return color;
    }

    // The outlines of versions 1 to 3, which are part of their objects
    readOldOutline(s) {
        let type = s.u8();
        type = type ? type << 1 : 1;
        const width = s.coordinate(), stretch = s.u16() / 100, angle = s.angle(), color = this.color(s);
        s.skip(7);
        const count = s.u8(), start = s.pos;
        const dashes = s.bytes(count);
        s.pos = start + 10;
        const join = s.u16(), caps = s.u16();
        return this.makeOutline({ type, caps, join, width, stretch, angle, color, dashes });
    }

    makeOutline(outline) {
        const { type } = outline;
        outline.isNone = (type & 1) !== 0 || (type & 6) === 0;
        outline.isDashed = (type & 4) !== 0;
        outline.scalesWithObject = (type & 0x20) !== 0;
        outline.stretch = outline.stretch > 0 ? outline.stretch : 1;
        return outline;
    }

    // The fills of versions 1 to 3
    readOldFill(s) {
        const type = s.u8();
        const fill = { type };
        switch (type) {
            case 1:
                fill.color = this.color(s);
                break;
            case 2:
            case 4: {
                const gradient = { type: type === 4 ? 2 : 1, angle: s.angle() };
                const from = this.color(s), to = this.color(s);
                if (this.version >= 200) {
                    s.skip(7);
                    gradient.edge = s.s16();
                    gradient.cx = s.integer();
                    gradient.cy = s.integer();
                }
                gradient.stops = [ { color: from, offset: 0 }, { color: to, offset: 1 } ];
                fill.type = 2;
                fill.gradient = gradient;
                break;
            }
            case 7: {
                const id = this.version < 300 ? s.u16() : s.u32();
                fill.pattern = { id, width: s.coordinate(), height: s.coordinate() };
                s.skip(7);
                fill.color = this.color(s);
                fill.color2 = this.color(s);
                break;
            }
            case 10:
                fill.pattern = { id: s.u16(), width: s.coordinate(), height: s.coordinate() };
                break;
        }
        return fill;
    }

    // The outline of a shape, which is in the object's own coordinates.
    readShape(s, type, object) {
        switch (type) {
            case 1: {
                const width = s.coordinate(), height = s.coordinate();
                const radius = this.version < 1500 ? s.coordinate() : 0;
                object.path = cdrRectanglePath(width, height, radius);
                break;
            }
            case 2: {
                const width = s.coordinate(), height = s.coordinate(), start = s.angle(), end = s.angle(), isPie = s.unsigned() !== 0;
                object.path = cdrEllipsePath(width, height, start, end, isPie);
                break;
            }
            case 3:
            case 20: {
                const count = Math.min(s.u16(), 100000);
                s.skip(2);
                const points = s.points(count);
                object.path = cdrMakePath(points, s.bytes(count));
                if (type === 20) {
                    object.isPolygon = true;
                }
                break;
            }
            case 37: {
                s.skip(4);
                const count = Math.min(s.u16() + s.u16(), 100000);
                s.skip(16);
                const points = s.points(count);
                object.path = cdrMakePath(points, s.bytes(count));
                break;
            }
            case 5:
                this.readBitmapShape(s, object);
                break;
        }
    }

    readBitmapShape(s, object) {
        if (this.version < 600) {
            const x2 = s.coordinate(), y2 = s.coordinate();
            s.skip(this.version < 400 ? 10 : 8);
            const id = s.unsigned();
            object.bitmap = { id, x1: 0, y1: 0, x2, y2 };
            object.path = [ [ "M", 0, 0 ], [ "L", 0, y2 ], [ "L", x2, y2 ], [ "L", x2, 0 ], [ "Z" ] ];
            return;
        }
        const x1 = s.coordinate(), y1 = s.coordinate(), x2 = s.coordinate(), y2 = s.coordinate();
        s.skip(32);
        const id = s.unsigned();
        s.skip(this.version < 800 ? 8 : this.version < 900 ? 12 : 20);
        const count = Math.min(s.u16(), 100000);
        s.skip(2);
        const points = s.points(count);
        object.path = cdrMakePath(points, s.bytes(count));
        object.bitmap = { id, x1, y1, x2, y2 };
    }

    // A bitmap that is stored as a BMP file
    addBmpFile(id, reader, position, length) {
        if (!reader.matches(position, "BM")) {
            return null;
        }
        const size = Math.min(length, reader.length() - position);
        const bytes = reader.bytesAt(position, size).slice();
        const width = reader.intLeAt(position + 18), height = Math.abs(reader.intLeAt(position + 22)), bits = reader.ushortLeAt(position + 28);
        const bitmap = { id, width, height, bits, bytes, mimeType: "image/bmp" };
        this.drawing.bitmaps.set(id, bitmap);
        return bitmap;
    }

    // A pattern of 1 bit per pixel, which starts with the header of a BMP file
    addPattern(id, reader, position, length, isOld) {
        if (reader.uintLeAt(position) !== 40 || reader.ushortLeAt(position + 14) !== 1) {
            return;
        }
        const width = reader.uintLeAt(position + 4), height = reader.uintLeAt(position + 8), size = reader.uintLeAt(position + 20);
        if (!(width > 0 && height > 0 && width <= 4096 && height <= 4096 && size > 0)) {
            return;
        }
        const start = isOld ? position + 64 : position + length - size;
        this.drawing.patterns.set(id, { width, height, data: reader.bytesAt(start, size) });
    }

    // The preview: a bitmap without the header of a BMP file
    addPreview(node, reader, start, length) {
        if (reader.uintLeAt(start + 4) !== 40) {
            return;
        }
        const dib = start + 4;
        const bits = reader.ushortLeAt(dib + 14), used = reader.uintLeAt(dib + 32);
        const colors = bits <= 8 ? used || 1 << bits : used;
        const header = new DataView(new ArrayBuffer(14));
        header.setUint16(0, 0x424D);
        header.setUint32(2, 14 + length - 4, true);
        header.setUint32(10, 14 + 40 + colors * 4, true);
        const blob = new Blob([ header.buffer, reader.blobAt(dib, length - 4) ], { type: "image/bmp" });
        node.add("Image", new ResultImage(blob));
        this.reader.setEmbeddedPreview(blob);
    }

    // A bitmap with its color model, size and palette, and maybe a mask for transparency after it
    readRImage(node, reader, s, id, end) {
        const start = s.pos, length = end - start;
        const model = s.u32();
        s.skip(4);
        const width = s.u32(), height = s.u32();
        s.skip(4);
        const bits = s.u32();
        s.skip(4);
        const size = s.u32();
        s.skip(32);
        const palette = [];
        if (bits < 24 && model !== 5 && model !== 6) {
            s.skip(2);
            const count = Math.min(s.u16(), 256);
            for (let i = 0; i < count; i++) {
                const [ b, g, r ] = s.bytes(3);
                palette.push(b | (g << 8) | (r << 16));
            }
        }
        if (node) {
            node.value = width + " × " + height + ", " + bits + " bits per pixel";
        }
        if (!(width > 0 && height > 0) || width * height > 1 << 26 || size > reader.length() - s.pos) {
            return;
        }
        const data = reader.bytesAt(s.pos, size);
        s.skip(size);
        const pixels = cdrBitmapPixels(model, width, height, bits, palette, data);
        if (!pixels) {
            this.drawing.warnings.add("A bitmap of an unknown kind isn't shown.");
            return;
        }
        // A mask for transparency can follow.
        if (s.pos + 78 < start + length && reader.matches(s.pos, "RI")) {
            s.skip(2 + 20);
            const maskWidth = s.u32(), maskHeight = s.u32();
            s.skip(4);
            const maskBits = s.u32();
            s.skip(4);
            const maskSize = s.u32();
            s.skip(32);
            if (maskWidth === width && maskHeight === height && maskBits === 8 && maskSize >= width * height && maskSize <= reader.length() - s.pos) {
                const mask = reader.bytesAt(s.pos, maskSize), stride = Math.floor(maskSize / height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        pixels[y * width + x] = ((pixels[y * width + x] & 0xFFFFFF) | (mask[y * stride + x] << 24)) >>> 0;
                    }
                }
            }
        }
        this.drawing.bitmaps.set(id, { id, width, height, bits, pixels, isMonochrome: model === 6 });
    }

    // Describes the colors that are used, for the structure tree.
    addSummary(results) {
        const { drawing } = this;
        results.add("Objects", drawing.objectCount);
        if (this.fonts.size > 0) {
            results.add("Fonts", Array.from(new Set(Array.from(this.fonts.values()).map((font) => font.name))).join(", "));
        }
        if (this.colorModels.size > 0) {
            results.add("Color models", Array.from(this.colorModels.keys()).map((model) => CDR_COLOR_MODELS[model] || "Model " + model)
                .filter((name, i, list) => list.indexOf(name) === i).join(", "));
        }
        if (drawing.bitmaps.size > 0) {
            const node = results.add("Bitmaps", drawing.bitmaps.size);
            let count = 0;
            for (const bitmap of drawing.bitmaps.values()) {
                if (count++ >= 50) {
                    node.add("…", "and " + (drawing.bitmaps.size - 50) + " more");
                    break;
                }
                const child = node.add("Bitmap " + bitmap.id, bitmap.width + " × " + bitmap.height + (bitmap.bits ? ", " + bitmap.bits + " bits per pixel" : ""));
                if (bitmap.bytes) {
                    child.add("Image", new ResultImage(new Blob([ bitmap.bytes ], { type: bitmap.mimeType })));
                } else if (bitmap.pixels && bitmap.width * bitmap.height <= 1 << 24) {
                    child.add("Image", new ResultImage(new Blob([ cdrMakeBmp(bitmap.width, bitmap.height, bitmap.pixels) ], { type: "image/bmp" })));
                }
            }
        }
    }
}

/*
 CorelDRAW 1 and 2, which Corel called "Waldo". The file has lists of records, and their offsets. The
 records of the first type make a tree of objects and groups, and those of the second type have the
 shapes of the objects.
 */
class CdrWaldoParser extends CdrParserBase {

    parse(results) {
        const { reader } = this;
        this.textStyles = new Map();
        this.version = reader.byteAt(2) <= 0x65 ? 100 : 200;
        this.drawing.hasGroupTransforms = true;
        const header = results.add("Header");
        header.add("Version", this.version === 100 ? "CorelDRAW 1" : "CorelDRAW 2");
        reader.setFormatDetails({ name: "CDR", description: "CorelDRAW " + (this.version / 100) + " drawing." });

        const offsets = [];
        for (let i = 0; i < 8; i++) {
            offsets.push(reader.uintLeAt(4 + i * 4));
        }
        for (let i = 0; i < 10; i++) {
            offsets.push(reader.uintLeAt(0x25 + i * 4));
        }
        this.addThumbnail(results);

        // The page. (Patterns don't have one, and are shown with the size of their content.)
        let width = 0, height = 0;
        if (offsets[0] > 0) {
            const s = this.stream(reader, offsets[0] + 2);
            const [ x0, y0, x1, y1 ] = [ s.coordinate(), s.coordinate(), s.coordinate(), s.coordinate() ];
            width = Math.abs(x1 - x0);
            height = Math.abs(y1 - y0);
            header.add("Page size", formatNumber(width, 2) + " × " + formatNumber(height, 2) + " in");
        }
        const page = this.drawing.addPage(width, height);

        const records = new Map();
        [ 3, 5, 11 ].forEach((index) => {
            if (offsets[index] > 0 && offsets[index] < reader.length()) {
                this.readIndex(offsets[index], records);
            }
        });
        const counts = results.add("Records");
        const names = { 1: "Tree", 2: "Objects", 3: "Bitmaps", 4: "Type 4", 6: "Patterns", 7: "Group data", 8: "Type 8" };
        for (const [ type, map ] of records) {
            counts.add(names[type] || "Type " + type, map.size);
        }

        const get = (type) => records.get(type) || new Map();
        for (const [ id, offset ] of get(3)) {
            const length = reader.uintLeAt(offset);
            this.addBmpFile(id, reader, offset + 4, length);
        }
        for (const [ id, offset ] of get(6)) {
            this.addPattern(id, reader, offset, 0, true);
        }
        this.groupData = get(7);
        this.shapes = get(2);
        this.tree = new Map();
        for (const [ id, offset ] of get(1)) {
            this.tree.set(id, offset);
        }
        this.visited = new Set();
        if (this.tree.has(0)) {
            this.readTree(0, page.items, 0);
        } else {
            // Vector patterns have no page, and start with a group whose parent isn't there.
            for (const [ id, offset ] of this.tree) {
                if (!this.tree.has(reader.ushortLeAt(offset + 10))) {
                    this.readTree(id, page.items, 0);
                }
            }
        }
        this.addSummary(results);
        return this.drawing;
    }

    // The thumbnail has 1 bit per pixel, and a header like that of a Windows bitmap (BITMAP).
    addThumbnail(results) {
        const { reader } = this;
        const width = reader.ushortLeAt(0x49), height = reader.ushortLeAt(0x4B), rowSize = reader.ushortLeAt(0x4D), start = reader.uintLeAt(0x51);
        if (!(width > 0 && height > 0 && width <= 1024 && height <= 1024) || rowSize !== Math.ceil(width / 16) * 2 || reader.byteAt(0x4F) !== 1
            || reader.byteAt(0x50) !== 1 || start + rowSize * height > reader.length()) {
            return;
        }
        const pixels = new Uint32Array(width * height);
        const bytes = reader.bytesAt(start, rowSize * height);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const bit = (bytes[(height - 1 - y) * rowSize + (x >> 3)] >> (7 - (x & 7))) & 1;
                pixels[y * width + x] = bit ? 0xFFFFFFFF : 0xFF000000;
            }
        }
        const blob = new Blob([ cdrMakeBmp(width, height, pixels) ], { type: "image/bmp" });
        results.add("Thumbnail", new ResultImage(blob));
        reader.setEmbeddedPreview(blob);
    }

    readIndex(offset, records) {
        const { reader } = this;
        const count = Math.min(reader.ushortLeAt(offset), Math.floor((reader.length() - offset - 2) / 9));
        for (let i = 0; i < count; i++) {
            const position = offset + 2 + i * 9;
            const type = reader.byteAt(position), id = reader.uintLeAt(position + 1), recordOffset = reader.uintLeAt(position + 5);
            if (recordOffset < reader.length()) {
                if (!records.has(type)) {
                    records.set(type, new Map());
                }
                records.get(type).set(id, recordOffset);
            }
        }
    }

    // Goes through a list of siblings in the tree.
    readTree(id, items, depth) {
        const { reader } = this;
        while (this.tree.has(id) && !this.visited.has(id) && depth < 100) {
            this.visited.add(id);
            const offset = this.tree.get(id);
            if (reader.uintLeAt(offset) !== 0x18) {
                this.drawing.warnings.add("The tree of objects is damaged.");
                return;
            }
            const next = reader.ushortLeAt(offset + 4), child = reader.ushortLeAt(offset + 8);
            const extra = reader.ushortLeAt(offset + 16), flags = reader.ushortLeAt(offset + 26);
            if (flags & 1) {
                if (depth === 0) {
                    this.readTree(child, items, depth + 1);
                } else {
                    const group = { items: [], transform: this.getGroupTransform(extra) };
                    items.push(group);
                    this.readTree(child, group.items, depth + 1);
                }
            } else if (this.shapes.has(child)) {
                const object = this.readObject(this.shapes.get(child));
                if (object) {
                    items.push(object);
                }
            }
            if (!next) {
                return;
            }
            id = next;
        }
    }

    getGroupTransform(id) {
        const offset = this.groupData.get(id);
        if (!id || offset === undefined) {
            return null;
        }
        const s = this.stream(this.reader, offset + 0x12);
        const tag = s.u16();
        s.skip(4);
        const length = s.u32();
        if (tag !== 0x8C || length < 24 || length > 0x100) {
            return null;
        }
        s.skip(length - 24);
        return [ s.fixed(), s.fixed(), s.fixed() / 1000, s.fixed(), s.fixed(), s.fixed() / 1000 ];
    }

    readObject(offset) {
        const { reader } = this;
        const start = offset + 4;
        const s = this.stream(reader, start);
        const object = { path: null };
        let x = s.coordinate(), y = s.coordinate();
        const [ a, b ] = [ s.fixed(), s.fixed() ];
        x += s.fixed() / 1000;
        const [ d, e ] = [ s.fixed(), s.fixed() ];
        y += s.fixed() / 1000;
        object.transform = [ a, b, x, d, e, y ];
        const type = s.u8(), shapeOffset = s.u16(), outlineOffset = s.u16(), fillOffset = s.u16();
        object.shapeType = type;
        try {
            if (outlineOffset) {
                object.outline = this.readOldOutline(this.stream(reader, start + outlineOffset));
            }
            if (fillOffset) {
                object.fill = this.readOldFill(this.stream(reader, start + fillOffset));
            }
            if (shapeOffset) {
                if (type === 3 && this.version === 100) {
                    this.readText1(this.stream(reader, start + shapeOffset), object, start, start + reader.uintLeAt(offset));
                } else if (type === 3) {
                    this.readText(this.stream(reader, start + shapeOffset), object, reader.uintLeAt(offset) - shapeOffset);
                } else {
                    this.readShape(this.stream(reader, start + shapeOffset), type + 1, object);
                }
            }
        } catch (e) {
            this.drawing.warnings.add("An object couldn't be read: " + e.message);
        }
        this.drawing.objectCount++;
        return object;
    }

    // In version 1: a font number, style, size, alignment and the number of characters, then where
    // they are. They are one byte each, with escapes like those of PostScript strings.
    readText1(s, object, start, end) {
        s.skip(10);
        const style = this.textStyle(s.u8(), s.u16());
        const align = s.u8(), count = s.u16();
        s.skip(4);
        const position = start + s.u16();
        if (position + count > end) {
            return;
        }
        const text = cdrUnescapeText(decodeString(this.reader.bytesAt(position, count), "windows-1252"));
        object.text = { lines: text.split(/\r\n|\r|\n/).map((line) => ({ spans: line ? [ { text: line, style } ] : [], align, spacing: 1 })) };
    }

    // In version 2: a font number, style, size, spacing and alignment, then the characters, each with a byte of
    // flags. A character whose first flag is set has its own font, style, size, offset and angle.
    readText(s, object, length) {
        const end = s.pos + length;
        s.skip(2);
        const baseStyle = this.textStyle(s.u8(), s.u16());
        s.skip(6);
        const lineSpacing = s.u16() / 100;
        s.skip(8);
        const align = s.u16();
        s.skip(8);
        const count = s.u16();
        s.skip(2);
        if (count > 32000) {
            return;
        }
        const lines = [ { spans: [], align, spacing: lineSpacing || 1 } ];
        let codes = [], style = baseStyle;
        const flush = () => {
            if (codes.length > 0) {
                lines[lines.length - 1].spans.push({ text: decodeString(new Uint8Array(codes), "windows-1252"), style });
                codes = [];
            }
        };
        for (let i = 0; i < count && s.pos + 2 <= end; i++) {
            const flags = s.u8(), code = s.u8();
            let charStyle = baseStyle;
            if (flags & 1) {
                s.skip(3);
                charStyle = this.textStyle(s.u8(), s.u16());
                s.skip(6);
            }
            if (charStyle !== style) {
                flush();
                style = charStyle;
            }
            if (code === 13) {
                flush();
                lines.push({ spans: [], align, spacing: lineSpacing || 1 });
            } else if (code !== 10) {
                codes.push(code);
            }
        }
        flush();
        object.text = { lines };
    }

    // The fonts are numbered, and their names aren't in the file.
    textStyle(fontStyle, size) {
        const key = fontStyle + "," + size;
        if (!this.textStyles.has(key)) {
            this.textStyles.set(key, { size: size / 1000, bold: fontStyle === 2 || fontStyle === 4, italic: fontStyle === 3 || fontStyle === 4 });
        }
        return this.textStyles.get(key);
    }
}

// Replaces escapes like "\\(" and "\\251" (in octal), and drops control characters.
function cdrUnescapeText(text) {
    return text.replace(/\\([0-7]{1,3}|.?)/g, (match, escaped) => /^[0-7]/.test(escaped) ? String.fromCharCode(parseInt(escaped, 8) & 0xFF) : escaped)
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
}

/*
 Versions 3 and later, which are RIFF files. Lists contain the document's settings, pages, layers,
 groups, and objects, whose records have the shape and the transformation. Fills and outlines are
 listed once, and objects refer to them by their number.
 */
class CdrRiffParser extends CdrParserBase {

    constructor(reader) {
        super(reader);
        this.nodeCount = 0;
        this.inflatedSize = 0;
        this.pageSize = null;
        this.texts = new Map();
        this.textObjects = [];
        this.patternObjects = [];
        this.textCount4 = 0;
        this.discard = new ResultNode("");
    }

    parse(results) {
        const { reader } = this;
        const type = reader.getAsciiStringAt(8, 4);
        // The type of a template of version 4 doesn't have the version.
        this.version = type.toUpperCase() === "CDST" ? (reader.matches(12, "vrsn") ? reader.ushortLeAt(20) : 400) : cdrVersionFromCharacter(type.charCodeAt(3));
        this.is16 = this.version < 600;
        const name = type.toLowerCase() === "cdst" ? "template" : /^cdt/i.test(type) ? "template" : "drawing";
        reader.setFormatDetails({ name: "CDR", description: "CorelDRAW " + (this.version >= 300 ? this.version / 100 + " " : "") + name + "." });
        results.add("Version", this.version >= 300 ? "CorelDRAW " + this.version / 100 : "Unknown (" + type + ")");
        const context = { items: null, object: null, group: null, page: null, layer: null };
        this.addChunks(results.add("Chunks"), reader, 0, reader.length(), context, null, 0);
        this.resolveTexts();
        // Patterns come before the fills and outlines that their objects use.
        for (const object of this.patternObjects) {
            object.fill = this.fills.get(object.fillId) || object.fill;
            object.outline = this.outlines.get(object.outlineId) || object.outline;
        }
        if (this.facingPages) {
            this.drawing.pages.forEach((page, k) => {
                page.offsetX = (k % 2 === 0 ? 1 : -1) * page.width / 2;
            });
        }
        this.addSummary(results);
        return this.drawing;
    }

    // Lists within lists are described, up to a limit.
    addNode(node, key, value) {
        if (node === this.discard) {
            return node;
        }
        if (++this.nodeCount === CDR_MAX_NODES) {
            node.add("…", "There are more chunks, which aren't listed.");
        }
        return this.nodeCount >= CDR_MAX_NODES ? this.discard : node.add(key, value);
    }

    addChunks(node, reader, position, end, context, blockLengths, depth) {
        while (position + 8 <= end) {
            // Records are padded with zeros.
            if (reader.byteAt(position) === 0) {
                position++;
                continue;
            }
            const id = reader.getAsciiStringAt(position, 4);
            let size = reader.uintLeAt(position + 4);
            if (!/^[\x20-\x7E]{4}$/.test(id)) {
                this.drawing.warnings.add("Invalid chunk at offset " + position + ".");
                return;
            }
            if (blockLengths && size < blockLengths.length) {
                size = blockLengths[size];
            }
            const start = position + 8, chunkEnd = Math.min(start + size, end);
            try {
                if ((id === "RIFF" || id === "LIST") && size >= 4) {
                    const type = reader.getAsciiStringAt(start, 4);
                    const listName = CDR_LIST_NAMES[type.trim()];
                    const child = this.addNode(node, id + " " + type.trim() + (listName ? " (" + listName + ")" : ""), size + " bytes");
                    if (type === "stlt" && this.version >= 700) {
                        this.addRecord(child, reader, type, start + 4, chunkEnd, context);
                    } else if (depth < 64) {
                        this.addList(child, reader, type, start + 4, chunkEnd, context, blockLengths, depth);
                    }
                } else {
                    const name = CDR_CHUNK_NAMES[id.trim()];
                    const child = this.addNode(node, id.trim() + (name ? " (" + name + ")" : ""), size + " bytes");
                    this.addRecord(child, reader, id, start, chunkEnd, context);
                }
            } catch (e) {
                this.drawing.warnings.add("Error while reading the " + id.trim() + " chunk: " + (e.message || e));
            }
            position = start + size;
        }
    }

    addList(node, reader, type, start, end, context, blockLengths, depth) {
        const { drawing } = this;
        switch (type) {
            case "cmpr":
                this.addCompressed(node, reader, start, end, context, depth);
                return;
            case "sytr":
                return;
            case "page": {
                const size = this.pageSize || [ 0, 0 ];
                const page = drawing.addPage(size[0], size[1]);
                page.name = "Page " + drawing.pages.length;
                context = Object.assign({}, context, { items: page.items, page, object: null, group: null, flagsFor: page });
                break;
            }
            case "layr": {
                const layer = { items: [], isLayer: true };
                if (context.items) {
                    context.items.push(layer);
                }
                context = Object.assign({}, context, { items: layer.items, layer, object: null, group: null, flagsFor: layer });
                break;
            }
            case "grp ":
            case "lnkg": {
                const group = { items: [] };
                if (context.items && !context.object) {
                    context.items.push(group);
                } else if (context.isPatternList && !context.group) {
                    group.isPattern = true;
                }
                context = Object.assign({}, context, { items: group.items, group, object: null });
                break;
            }
            case "obj ": {
                const object = { path: null };
                if (context.items) {
                    context.items.push(object);
                    if (context.isPatternList) {
                        this.patternObjects.push(object);
                    } else {
                        drawing.objectCount++;
                    }
                }
                context = Object.assign({}, context, { object });
                break;
            }
            case "vect":
            case "clpt":
                // These aren't part of a page. Each group in "vect" is a pattern, which fills refer to.
                context = Object.assign({}, context, { items: null, object: null, group: null, page: null, flagsFor: null, isPatternList: type === "vect" });
                break;
            case "CDR3": case "CDR4": case "CDR5": case "CDR6": case "CDR7": case "CDR8": case "CDR9": case "CDRA": case "CDRB": case "CDRC": case "CDRD":
                if (depth > 0) {
                    // The type of a template of version 4 doesn't have the version.
        this.version = type.toUpperCase() === "CDST" ? (reader.matches(12, "vrsn") ? reader.ushortLeAt(20) : 400) : cdrVersionFromCharacter(type.charCodeAt(3));
                    this.is16 = this.version < 600;
                }
                break;
        }
        this.addChunks(node, reader, start, end, context, blockLengths, depth + 1);
    }

    // Compressed lists have two parts: the records, and the sizes of the records, to which their
    // size fields refer.
    addCompressed(node, reader, start, end, context, depth) {
        if (!(typeof inflate === "function") || end - start < 24 || !reader.matches(start + 16, "CPng")) {
            return;
        }
        const compressedSize = reader.uintLeAt(start);
        const dataStart = start + 24;
        const unpack = (from, length) => {
            const { data, complete } = inflate(reader.bytesAt(from, length), { maxSize: CDR_MAX_INFLATED_SIZE - this.inflatedSize });
            if (!complete) {
                this.drawing.warnings.add("Some compressed data is damaged.");
            }
            this.inflatedSize += data.length;
            return data;
        };
        const data = unpack(dataStart, Math.min(compressedSize, end - dataStart));
        const sizes = dataStart + compressedSize < end ? unpack(dataStart + compressedSize, end - dataStart - compressedSize) : new Uint8Array(0);
        const blockLengths = [];
        const sizeView = new DataView(sizes.buffer, sizes.byteOffset, sizes.byteLength);
        for (let i = 0; i + 4 <= sizes.length; i += 4) {
            blockLengths.push(sizeView.getUint32(i, true));
        }
        node.add("Size when unpacked", data.length + " bytes");
        const inner = new DataReader(data);
        this.addChunks(node, inner, 0, data.length, context, blockLengths, depth + 1);
    }

    addRecord(node, reader, id, start, end, context) {
        const s = this.stream(reader, start);
        const length = end - start;
        const { object } = context;
        switch (id) {
            case "vrsn":
                this.version = s.u16();
                this.is16 = this.version < 600;
                node.value = "CorelDRAW " + formatNumber(this.version / 100, this.version % 100 ? 1 : 0);
                break;
            case "DISP":
                this.addPreview(node, reader, start, length);
                break;
            case "mcfg":
                this.readPageSettings(node, s);
                break;
            case "loda":
            case "lobj":
                this.readObjectData(node, reader, start, length, context);
                break;
            case "trfd":
                this.readTransformation(s, length, context);
                break;
            case "outl":
                this.readOutline(node, s);
                break;
            case "fild":
            case "fill":
                this.readFill(node, s);
                break;
            case "arrw":
                this.readArrow(s);
                break;
            case "flgs":
                this.readFlags(node, s, context);
                break;
            case "bmp ":
                this.readBitmap(node, reader, start, length);
                break;
            case "bmpf":
                this.addPattern(s.u32(), reader, start + 4, length - 4, false);
                break;
            case "font":
                this.readFont(node, s);
                break;
            case "styd":
                this.readStyle(s);
                break;
            case "stlt":
                this.readStyles(node, s, end);
                break;
            case "txsm":
                this.readTextModel(s, length);
                break;
            case "spnd":
                if (object) {
                    object.spnd = s.unsigned();
                } else if (context.group && context.group.isPattern) {
                    this.drawing.vectorPatterns.set(s.unsigned(), context.group);
                }
                break;
            case "bbox":
                if (object || context.group && context.group.isPattern) {
                    (object || context.group).bbox = [ s.coordinate(), s.coordinate(), s.coordinate(), s.coordinate() ];
                }
                break;
        }
    }

    // The preview is a BMP file without its first header.
    readPageSettings(node, s) {
        if (this.version >= 1300) {
            s.skip(12);
        } else if (this.version >= 900) {
            s.skip(4);
        } else if (this.version >= 600 && this.version < 700) {
            s.skip(0x1C);
        }
        let width, height;
        if (this.version < 400) {
            s.skip(2);
            const [ x0, y0, x1, y1 ] = [ s.coordinate(), s.coordinate(), s.coordinate(), s.coordinate() ];
            width = Math.abs(x1 - x0);
            height = Math.abs(y1 - y0);
        } else {
            const start = s.pos;
            width = s.coordinate();
            height = s.coordinate();
            // Facing pages, of which the first is on the right of the origin
            if (this.version < 500 && this.reader.byteAt(start + 24) === 1) {
                this.facingPages = true;
            }
        }
        node.value = formatNumber(width, 2) + " × " + formatNumber(height, 2) + " in" + (this.facingPages ? ", facing pages" : "");
        this.setPageSize(width, height);
    }

    // The size of the first page is the default for the others.
    setPageSize(width, height) {
        const { pages } = this.drawing;
        if (pages.length === 0) {
            this.pageSize = [ width, height ];
        } else {
            pages[pages.length - 1].width = width;
            pages[pages.length - 1].height = height;
        }
    }

    // A page or layer's first flags tell whether it's shown. The first page of version 4 and later
    // is the master page, whose layers are on every page.
    readFlags(node, s, context) {
        const flags = s.u32();
        node.value = toHex(flags, 8);
        const target = context.flagsFor;
        if (!target || target.hasFlags) {
            return;
        }
        target.hasFlags = true;
        if (target === context.page && context.page && !context.layer) {
            if ((flags & 0xFF0000) && this.version >= 400) {
                context.page.items.length = 0;
                context.page.isMaster = true;
                const { pages } = this.drawing;
                const index = pages.indexOf(context.page);
                if (index >= 0) {
                    pages.splice(index, 1);
                    // Its items are still collected, but not drawn.
                    context.page.items = [];
                }
            }
        } else if (target === context.layer && !(flags & 0xFF0000) && (flags & 0x100)) {
            target.items.length = 0;
            target.isHidden = true;
        }
    }

    readObjectData(node, reader, start, length, context) {
        const s = this.stream(reader, start);
        const chunkLength = s.unsigned(), count = s.unsigned(), argsStart = s.unsigned(), typesStart = s.unsigned(), type = s.unsigned();
        if (argsStart >= length || typesStart >= length) {
            return;
        }
        const n = Math.min(count, Math.floor((length - argsStart) / (this.is16 ? 2 : 4)));
        const offsets = [], types = [];
        const a = this.stream(reader, start + argsStart), t = this.stream(reader, start + typesStart);
        for (let i = 0; i < n; i++) {
            offsets.push(a.unsigned());
        }
        for (let i = 0; i < n; i++) {
            types.unshift(t.unsigned());
        }
        const shapeType = this.version < 400 ? type + 1 : type;
        node.value = (CDR_SHAPE_TYPES[shapeType] || "Type " + type) + ", " + length + " bytes";
        const object = context.object;
        if (!object) {
            // The settings of a page or layer, or the transformation of a group in version 3
            types.forEach((argType, i) => {
                const p = this.stream(reader, start + offsets[i]);
                if (argType === 0x4ABA) {
                    this.setPageSize(p.coordinate(), p.coordinate());
                } else if (argType === 0x64 && this.version < 400 && context.group) {
                    context.group.transform = this.readOldTransform(p);
                    this.drawing.hasGroupTransforms = true;
                }
            });
            node.value = context.group ? "Group" : "Settings";
            return;
        }
        object.shapeType = shapeType;
        let textStyle = 0, hasShape = false;
        types.forEach((argType, i) => {
            if (argType === 0xC8) {
                textStyle = this.stream(reader, start + offsets[i]).unsigned();
            }
        });
        types.forEach((argType, i) => {
            const p = this.stream(reader, start + offsets[i]);
            if (offsets[i] >= length) {
                return;
            }
            switch (argType) {
                case 0x1E:
                    if (hasShape) {
                        break;
                    }
                    hasShape = true;
                    if (shapeType === 4) {
                        this.readArtisticText(p, object, textStyle);
                    } else if (shapeType === 6) {
                        this.readParagraphText(p, object);
                    } else {
                        this.readShape(p, shapeType, object);
                    }
                    break;
                case 0x14:
                    if (this.version < 400) {
                        object.fill = this.readOldFill(p);
                    } else {
                        const id = p.u32();
                        if (id) {
                            object.fill = this.fills.get(id) || null;
                            object.fillId = id;
                        }
                    }
                    break;
                case 0x0A:
                    if (this.version < 400) {
                        object.outline = this.readOldOutline(p);
                    } else {
                        const id = p.u32();
                        if (id) {
                            object.outline = this.outlines.get(id) || null;
                            object.outlineId = id;
                        }
                    }
                    break;
                case 0xC8:
                    object.style = textStyle;
                    break;
                case 0x2AF8:
                    object.polygon = this.readPolygon(p);
                    break;
                case 0x1F40:
                    p.skip(this.version < 1300 ? 10 : 14);
                    object.opacity = p.u16() / 1000;
                    break;
                case 0x64:
                    if (this.version < 400) {
                        object.transform = this.readOldTransform(p);
                    }
                    break;
                case 0x4ABA:
                    this.setPageSize(p.coordinate(), p.coordinate());
                    break;
            }
        });
        if (object.polygon && object.path) {
            object.path = cdrPolygonPath(object.path, object.polygon);
        }
        // Objects without a style of their own take those of their text style.
        if (object.style !== undefined && (!object.fill || !object.outline)) {
            const style = this.getStyle(object.style);
            object.fill = object.fill || style.fill || null;
            object.outline = object.outline || style.outline || null;
        }
    }

    readOldTransform(s) {
        const start = s.pos;
        s.skip(10);
        s.pos = start + s.unsigned();
        const a = s.fixed(), b = s.fixed(), c = s.s32() / 1000, d = s.fixed(), e = s.fixed(), f = s.s32() / 1000;
        return [ a, b, c, d, e, f ];
    }

    readPolygon(s) {
        if (this.version < 1300) {
            s.skip(4);
        }
        const count = s.u32();
        let next = s.u32();
        if (next <= 1) {
            next = s.u32();
        } else {
            s.skip(4);
        }
        if (this.version >= 1300) {
            s.skip(4);
        }
        const rx = s.double(), ry = s.double(), cx = s.coordinate(), cy = s.coordinate();
        return count > 0 && count < 1000 ? { count, next, rx, ry, cx, cy } : null;
    }

    // Transformations of an object, or of a group in version 3, which apply one after the other.
    readTransformation(s, length, context) {
        const start = s.pos;
        s.unsigned();
        const count = s.unsigned(), argsStart = s.unsigned();
        if (argsStart >= length) {
            return;
        }
        const offsets = [];
        s.pos = start + argsStart;
        for (let i = 0; i < Math.min(count, (length - argsStart) / 4); i++) {
            offsets.push(s.unsigned());
        }
        let transform = null;
        for (const offset of offsets) {
            s.pos = start + offset;
            if (this.version >= 1300) {
                s.skip(8);
            }
            if (s.u16() !== 8) {
                continue;
            }
            let m;
            if (this.version >= 500) {
                if (this.version >= 600) {
                    s.skip(6);
                }
                const unit = this.version < 600 ? 1000 : 254000;
                m = [ s.double(), s.double(), s.double() / unit, s.double(), s.double(), s.double() / unit ];
            } else {
                m = [ s.fixed(), s.fixed(), s.s32() / 1000, s.fixed(), s.fixed(), s.s32() / 1000 ];
            }
            transform = transform ? cdrMultiply(transform, m) : m;
        }
        if (!transform) {
            return;
        }
        if (context.object) {
            context.object.transform = transform;
        } else if (context.group && this.version < 400) {
            context.group.transform = transform;
            this.drawing.hasGroupTransforms = true;
        }
    }

    readOutline(node, s) {
        const id = s.u32();
        if (this.version >= 1300) {
            for (let tag = 0, length = 0; tag !== 1;) {
                s.skip(length);
                tag = s.u32();
                length = s.u32();
            }
        }
        const type = s.u16(), caps = s.u16(), join = s.u16();
        if (this.version >= 600 && this.version < 1300) {
            s.skip(2);
        }
        const width = s.coordinate(), stretch = s.u16() / 100;
        if (this.version >= 600) {
            s.skip(2);
        }
        const angle = s.angle();
        if (this.version >= 1300) {
            s.skip(46);
        } else if (this.version >= 600) {
            s.skip(52);
        }
        const color = this.color(s);
        s.skip(this.version < 600 ? 10 : 16);
        const count = Math.min(s.u16(), 100), dashStart = s.pos;
        const dashes = [];
        for (let i = 0; i < count; i++) {
            dashes.push(s.u16());
        }
        s.pos = dashStart + (this.version < 600 ? 20 : 22);
        const startArrow = this.arrows.get(s.u32()), endArrow = this.arrows.get(s.u32());
        const outline = this.makeOutline({ type, caps, join, width, stretch, angle, color, dashes, startArrow, endArrow });
        this.outlines.set(id, outline);
        node.value = id + ": " + (outline.isNone ? "none" : formatNumber(width * 72, 2) + " pt, " + cdrFormatColor(color));
    }

    readFill(node, s) {
        const id = s.u32();
        if (this.version >= 1300) {
            s.skip(8);
        }
        const type = s.u16();
        const fill = { type };
        const { version } = this;
        switch (type) {
            case 1:
                s.skip(version >= 1300 ? 13 : 2);
                fill.color = this.color(s);
                break;
            case 2: {
                s.skip(version >= 1300 ? 8 : 2);
                const gradient = { type: s.u8() };
                if (version >= 1300) {
                    s.skip(17);
                    gradient.edge = s.s16();
                } else if (version >= 600) {
                    s.skip(19);
                    gradient.edge = s.s32();
                } else {
                    s.skip(11);
                    gradient.edge = s.s16();
                }
                gradient.angle = s.angle();
                gradient.isObjectAngle = version >= 600;
                gradient.cx = s.integer();
                gradient.cy = s.integer();
                if (version >= 600) {
                    s.skip(2);
                }
                gradient.mode = s.unsigned() & 0xFF;
                gradient.midpoint = s.u8() / 100;
                s.skip(1);
                const count = Math.min(s.unsigned() & 0xFFFF, 256);
                if (version >= 1300) {
                    s.skip(3);
                }
                gradient.stops = [];
                for (let i = 0; i < count; i++) {
                    const color = this.color(s);
                    if (version >= 1500) {
                        s.skip(26);
                    } else if (version >= 1300) {
                        s.skip(5);
                    }
                    gradient.stops.push({ color, offset: (s.unsigned() & 0xFFFF) / 100 });
                    if (version >= 1300) {
                        s.skip(3);
                    }
                }
                fill.gradient = gradient;
                break;
            }
            case 7: {
                s.skip(version >= 1300 ? 8 : 2);
                fill.pattern = this.readTile(s, s.u32(), false);
                s.skip(version >= 1300 ? 6 : 1);
                fill.color = this.color(s);
                s.skip(version >= 1600 ? 31 : version >= 1300 ? 10 : 0);
                fill.color2 = this.color(s);
                break;
            }
            case 9:
            case 10:
            case 11: {
                if (version >= 1300) {
                    break;
                }
                s.skip(2);
                if (type === 11 && version < 600) {
                    // Textures cover the whole object.
                    fill.pattern = { id: s.unsigned(), width: 1, height: 1, isRelative: true };
                } else {
                    fill.pattern = this.readTile(s, s.unsigned(), true);
                }
                if (version < 600 && type !== 10) {
                    // These are vector patterns and textures.
                    fill.type = 10;
                } else if (version >= 600 && fill.pattern) {
                    s.skip(type === 10 ? 21 : 21);
                    fill.pattern.id = s.unsigned();
                }
                break;
            }
        }
        this.fills.set(id, fill);
        node.value = id + ": " + (CDR_FILL_TYPES[fill.type] || "Type " + fill.type) + (fill.color ? ", " + cdrFormatColor(fill.color) : "")
            + (fill.gradient ? ", " + (CDR_GRADIENT_TYPES[fill.gradient.type] || "") : "");
    }

    readTile(s, id, isUnsigned) {
        const width = isUnsigned ? s.unsigned() : s.integer(), height = isUnsigned ? s.unsigned() : s.integer();
        if (this.version < 900) {
            s.skip(4);
        } else {
            s.skip(4);
        }
        s.skip(2);
        const flags = s.u8();
        const unit = this.version < 600 ? 1000 : 254000;
        const isRelative = (flags & 4) !== 0 && this.version < 900;
        return { id, width: isRelative ? width / 100 : width / unit, height: isRelative ? height / 100 : height / unit, isRelative };
    }

    // Arrowheads are curves, with x and y swapped.
    readArrow(s) {
        if (this.version < 500) {
            return;
        }
        const id = s.u32();
        s.skip(this.version < 600 ? 2 : 4);
        const count = Math.min(s.u16(), 1000);
        s.skip(4);
        const types = s.bytes(count);
        s.skip(1);
        const points = s.points(count, true);
        this.arrows.set(id, cdrMakePath(points, types));
    }

    readBitmap(node, reader, start, length) {
        const s = this.stream(reader, start);
        const id = s.unsigned();
        if (this.version < 500) {
            const bitmap = this.addBmpFile(id, reader, s.pos, reader.uintLeAt(s.pos + 2));
            if (bitmap) {
                node.value = bitmap.width + " × " + bitmap.height;
            }
            return;
        }
        if (reader.matches(start + 8, "%!PS")) {
            node.value = "EPS file, " + (length - 8) + " bytes";
            return;
        }
        if (this.version >= 700 && reader.matches(start + 8, "UI")) {
            // The name of the file that the bitmap comes from can be before it.
            const imageStart = start + 8 + reader.uintLeAt(start + 20);
            if (imageStart < start + length && reader.matches(imageStart, "RI")) {
                this.readRImage(node, reader, this.stream(reader, imageStart + 14), id, start + length);
                return;
            }
        }
        s.skip(this.version < 600 ? 14 : this.version < 700 ? 46 : 50);
        this.readRImage(node, reader, s, id, start + length);
    }

    readFont(node, s) {
        const id = s.u16();
        let encoding = 0;
        if (this.version >= 500) {
            encoding = s.u16();
            s.skip(14);
        }
        let name;
        if (this.version >= 1200) {
            const start = s.pos;
            let end = start;
            while (end + 1 < this.reader.length() && end - start < 512 && s.reader.ushortLeAt(end) !== 0) {
                end += 2;
            }
            name = decodeString(s.reader.bytesAt(start, end - start), "utf-16le");
        } else {
            name = s.string();
        }
        if (!this.fonts.has(id)) {
            this.fonts.set(id, { name, encoding });
        }
        node.value = id + ": " + name;
    }

    // The styles of versions 4 to 6. Each refers to its parent, whose properties it changes.
    readStyle(s) {
        if (this.version >= 700) {
            return;
        }
        const id = s.u16();
        const start = s.pos;
        const chunkLength = s.unsigned(), count = s.unsigned(), argsStart = s.unsigned(), typesStart = s.unsigned();
        const style = { parent: s.unsigned() };
        if (argsStart >= chunkLength || typesStart >= chunkLength) {
            return;
        }
        const offsets = [], types = [];
        const a = this.stream(s.reader, start + argsStart), t = this.stream(s.reader, start + typesStart);
        for (let i = 0; i < Math.min(count, 64); i++) {
            offsets.push(a.unsigned());
            types.unshift(t.unsigned());
        }
        types.forEach((type, i) => {
            const p = this.stream(s.reader, start + offsets[i]);
            switch (type) {
                case 0xCD:
                    style.fill = this.fills.get(p.u32());
                    break;
                case 0xD2:
                    style.outline = this.outlines.get(p.u32());
                    break;
                case 0xDC: {
                    if (this.version >= 600) {
                        p.skip(4);
                    }
                    // The font's number, and the character set
                    const font = this.fonts.get(this.is16 ? p.u8() : p.u16());
                    p.skip(this.is16 ? 1 : 10);
                    if (font) {
                        style.font = font.name;
                    }
                    style.size = p.coordinate();
                    if (this.version < 500) {
                        const fontStyle = p.u16();
                        style.bold = fontStyle === 2;
                        style.italic = fontStyle === 4;
                    } else if (this.version < 600) {
                        Object.assign(style, cdrFontStyle(p.u16()));
                    }
                    break;
                }
                case 0xE1:
                    style.align = p.unsigned();
                    break;
                case 0xEB: {
                    p.skip(4);
                    const line = p.u16();
                    if (line > 0 && line < 10000) {
                        style.spacing = line / 100;
                    }
                    break;
                }
            }
        });
        this.styles.set(id, style);
    }

    // The styles of version 7 and later are in a single record.
    readStyles(node, s, end) {
        if (this.version >= 1600) {
            return;
        }
        const { pos } = s;
        try {
            try {
                this.readStyleTables(s, end, this.version > 800);
            } catch (e) {
                if (this.version !== 800) {
                    throw e;
                }
                // Some files of version 8 have the additional table of later versions.
                s.pos = pos;
                this.readStyleTables(s, end, true);
            }
            node.value = this.styles.size + (this.styles.size === 1 ? " style" : " styles");
        } catch (e) {
            this.drawing.warnings.add("The styles couldn't be read: " + e.message);
        }
    }

    // First there are tables of fills, outlines, fonts and so on, then the styles, which refer to
    // the rows of the tables by their numbers.
    readStyleTables(s, end, hasExtraTable) {
        const { version } = this;
        const check = (count, size) => {
            if (count * size > end - s.pos) {
                throw new Error("Unexpected end of data.");
            }
            return count;
        };
        const readTable = (size, read) => {
            const rows = new Map();
            for (let count = check(s.u32(), size); count > 0; count--) {
                const next = s.pos + size, id = s.u32();
                if (read) {
                    rows.set(id, read());
                }
                s.pos = next;
            }
            return rows;
        };
        const readReference = () => {
            s.skip(4);
            return s.u32();
        };
        const styles = new Map();
        const styleCount = s.u32();
        if (styleCount > 0) {
            const fills = readTable(version >= 1300 ? 60 : 12, readReference);
            const outlines = readTable(12, readReference);
            const fonts = readTable(version >= 1000 ? 60 : 44, () => {
                s.skip(version >= 1000 ? 20 : 12);
                const font = this.fonts.get(s.u16());
                s.skip(10);
                const size = s.coordinate();
                s.skip(version >= 1000 ? 8 : 0);
                return { font: font && font.name, size, ...cdrFontStyle(s.u32() & 0xFFFF) };
            });
            const alignments = readTable(12, readReference);
            const spacings = readTable(52, () => {
                s.skip(20);
                const line = s.s32();
                s.skip(20);
                // Either a share of the size of the font, or a length
                return s.u32() === 0 && line > 0 ? line / 1000000 : undefined;
            });
            readTable(152);
            readTable(784); // Tabs
            for (let count = check(s.u32(), 56); count > 0; count--) { // Bullets
                if (version >= 1300) {
                    s.skip(version > 1300 ? 44 : 40);
                    s.skip(s.u32() ? 68 : 12);
                } else {
                    s.skip(version >= 1000 ? 68 : 60);
                    s.skip(s.u32() ? 16 : 8);
                }
            }
            readTable(28); // Indents
            readTable(version >= 1300 ? 36 : 32); // Hyphenation
            readTable(28); // Drop caps
            if (hasExtraTable) {
                readTable(12);
            }
            for (let count = check(styleCount, 32); count > 0; count--) {
                const kind = s.u32(), id = s.u32(), style = { parent: s.u32() };
                s.skip(8);
                const nameLength = s.u32() * (version >= 1200 ? 2 : 1);
                s.skip(check(nameLength, 1));
                style.fill = this.fills.get(fills.get(s.u32()));
                style.outline = this.outlines.get(outlines.get(s.u32()));
                if (kind > 1) {
                    Object.assign(style, fonts.get(s.u32()));
                    style.align = alignments.get(s.u32());
                    style.spacing = spacings.get(s.u32());
                    s.skip(hasExtraTable ? 8 : 4);
                }
                if (kind > 2) {
                    s.skip(20);
                }
                styles.set(id, style);
            }
        }
        if (s.pos > end) {
            throw new Error("Unexpected end of data.");
        }
        this.styles = styles;
    }

    // The properties of a style, including those that it takes from its parents
    getStyle(id) {
        const chain = [];
        for (let style = this.styles.get(id); style && chain.length < 20 && !chain.includes(style); style = this.styles.get(style.parent)) {
            chain.unshift(style);
        }
        const result = {};
        for (const style of chain) {
            for (const key in style) {
                if (style[key] !== undefined && key !== "parent") {
                    result[key] = style[key];
                }
            }
        }
        return result;
    }

    // In version 4, the characters are part of the object.
    // The style of an object's text, without the fill and outline, since those of the object come first
    getTextStyle(id) {
        const style = this.getStyle(id);
        delete style.fill;
        delete style.outline;
        return style;
    }

    readArtisticText(s, object, styleId) {
        if (this.version >= 400 && this.version < 500) {
            s.skip(2);
            const count = Math.min(s.u16(), 10000);
            s.skip(2);
            const codes = [];
            for (let i = 0; i < count; i++) {
                const flags = s.u8();
                codes.push(s.u8());
                s.skip(flags & 1 ? 23 : 1);
            }
            const style = this.getTextStyle(styleId);
            const text = decodeString(new Uint8Array(codes), "windows-1252").replace(/^\r\n?/, "");
            const lines = text.split(/\r\n|\r|\n/).map((line) => ({ spans: [ { text: line, style } ], align: style.align, spacing: style.spacing }));
            object.text = { lines };
            object.textStyle = styleId;
            return;
        }
        // Version 5 has pointers here that mean nothing in a file.
        const hasPosition = this.version >= 600;
        const x = hasPosition ? s.coordinate() : 0, y = hasPosition ? s.coordinate() : 0;
        object.text = { lines: [], x, y, isPending: true, styleId };
        this.textObjects.push(object);
    }

    readParagraphText(s, object) {
        s.skip(this.version < 600 ? 2 : 4);
        const width = s.coordinate(), height = s.coordinate();
        object.text = { lines: [], isPending: true, isParagraph: true, width, height };
        this.textObjects.push(object);
    }

    // The characters and styles of texts in version 5 and later, which objects refer to.
    readTextModel(s, length) {
        if (this.version < 500 || this.version >= 800) {
            if (this.version >= 800) {
                this.drawing.warnings.add("Texts of this version aren't shown.");
            }
            return;
        }
        if (this.version < 600) {
            this.readTextModel5(s);
        } else if (this.version < 700) {
            this.readTextModel6(s);
        } else {
            this.readTextModel7(s, length);
        }
    }

    readTextModel5(s) {
        s.skip(2);
        const frames = s.u16();
        let textId = 0;
        for (let i = 0; i < Math.min(frames, 1000); i++) {
            textId = s.u16();
            s.skip(2);
        }
        const paragraphs = s.u16();
        for (let j = 0; j < Math.min(paragraphs, 1000); j++) {
            const styleId = s.u16(), styleCount = Math.min(s.u16(), 256);
            const styles = new Map();
            for (let i = 0; i < styleCount; i++) {
                const style = {};
                const flags = s.u8();
                s.skip(1);
                if (flags & 1) {
                    const font = this.fonts.get(s.u8());
                    s.skip(1);
                    if (font) {
                        style.font = font.name;
                    }
                } else {
                    s.skip(2);
                }
                if (flags & 2) {
                    Object.assign(style, cdrFontStyle(s.u16()));
                } else {
                    s.skip(2);
                }
                s.skip(4);
                if (flags & 4) {
                    style.size = s.coordinate();
                } else {
                    s.skip(2);
                }
                s.skip(2);
                if (flags & 0x10) {
                    style.fill = this.fills.get(s.u32());
                } else {
                    s.skip(4);
                }
                if (flags & 0x20) {
                    style.outline = this.outlines.get(s.u32());
                } else {
                    s.skip(4);
                }
                s.skip(14);
                styles.set(2 * i, style);
            }
            const count = Math.min(s.u16(), 100000);
            const codes = [], descriptions = [];
            for (let i = 0; i < count; i++) {
                s.skip(4);
                const code = s.u8();
                s.skip(1);
                const description = (s.u16() >> 3) & 0xFE;
                if (code === 0x0A && codes[codes.length - 1] === 0x0D) {
                    continue;
                }
                codes.push(code);
                descriptions.push(description);
            }
            this.addText(textId, styleId, codes, descriptions, styles);
        }
    }

    readTextModel6(s) {
        const frameFlag = s.u32();
        s.skip(0x18);
        if (s.u32() === 1) {
            s.skip(32);
        }
        const frames = s.u32();
        let textId = 0;
        for (let i = 0; i < Math.min(frames, 1000); i++) {
            textId = s.u32();
            s.skip(frameFlag ? 48 : 56);
        }
        this.readParagraphs6(s, textId);
    }

    readParagraphs6(s, textId) {
        const paragraphs = s.u32();
        for (let j = 0; j < Math.min(paragraphs, 1000); j++) {
            const styleId = s.u32(), styleCount = Math.min(s.u32(), 256);
            const styles = new Map();
            for (let i = 0; i < styleCount; i++) {
                const style = {};
                const flags = s.u8();
                s.skip(3);
                if (flags & 1) {
                    const font = this.fonts.get(s.u16());
                    s.skip(2);
                    if (font) {
                        style.font = font.name;
                    }
                } else {
                    s.skip(4);
                }
                s.skip(4);
                if (flags & 4) {
                    style.size = s.coordinate();
                } else {
                    s.skip(4);
                }
                s.skip(44);
                if (flags & 0x10) {
                    style.fill = this.fills.get(s.u32());
                }
                if (flags & 0x20) {
                    style.outline = this.outlines.get(s.u32());
                }
                styles.set(2 * i, style);
            }
            const count = Math.min(s.u32(), 100000);
            s.skip(4);
            const codes = [], descriptions = [];
            for (let i = 0; i < count; i++) {
                codes.push(s.u8());
                s.skip(5);
                descriptions.push(s.u8() << 1);
                s.skip(5);
            }
            this.addText(textId, styleId, codes, descriptions, styles);
        }
    }

    readTextModel7(s, length) {
        const frameFlag = s.u32();
        s.skip(0x20);
        if (s.u32() === 1) {
            s.skip(32);
        }
        const frames = s.u32();
        let textId = 0;
        for (let i = 0; i < Math.min(frames, 1000); i++) {
            textId = s.u32();
            s.skip(frameFlag ? 48 : 84);
        }
        const paragraphs = s.u32();
        for (let j = 0; j < Math.min(paragraphs, 1000); j++) {
            const styleId = s.u32();
            s.skip(1);
            const styleCount = Math.min(s.u32(), 256);
            const styles = new Map();
            for (let i = 0; i < styleCount; i++) {
                const style = {};
                s.skip(2);
                const flags = s.u8();
                if (flags & 1) {
                    const font = this.fonts.get(s.u16());
                    s.skip(2);
                    if (font) {
                        style.font = font.name;
                    }
                }
                if (flags & 2) {
                    Object.assign(style, cdrFontStyle(s.u32() & 0xFFFF));
                }
                if (flags & 4) {
                    style.size = s.coordinate();
                }
                s.skip(((flags >> 3) & 1) * 4 + ((flags >> 4) & 1) * 4 + ((flags >> 5) & 1) * 4);
                if (flags & 0x40) {
                    style.fill = this.fills.get(s.u32());
                }
                if (flags & 0x80) {
                    style.outline = this.outlines.get(s.u32());
                }
                styles.set(2 * i, style);
            }
            const count = Math.min(s.u32(), 100000);
            const descriptions = [];
            for (let i = 0; i < count; i++) {
                const description = s.u32();
                descriptions.push(((description >>> 16) & 0xFE) | (description & 1));
            }
            this.addTextBytes(textId, styleId, s.bytes(count), descriptions, styles);
            s.skip(1);
        }
    }

    addText(textId, styleId, codes, descriptions, styles) {
        if (codes[0] === 0x0D) {
            codes.shift();
            descriptions.shift();
        }
        if (codes.length === 0) {
            return;
        }
        const base = this.getTextStyle(styleId);
        const spans = [];
        let current = null;
        codes.forEach((code, i) => {
            const key = descriptions[i];
            if (!current || current.key !== key) {
                current = { key, codes: [], style: Object.assign({}, base, styles.get(key & 0xFE) || {}) };
                spans.push(current);
            }
            current.codes.push(code);
        });
        this.addParagraph(textId, spans.map((span) => ({ text: decodeString(new Uint8Array(span.codes), "windows-1252"), style: span.style })), base);
    }

    // In version 7, characters can have two bytes.
    addTextBytes(textId, styleId, bytes, descriptions, styles) {
        const base = this.getTextStyle(styleId);
        const spans = [];
        let position = 0;
        for (let i = 0; i < descriptions.length && position < bytes.length; i++) {
            const isWide = descriptions[i] & 1;
            const code = isWide ? bytes[position] | (bytes[position + 1] << 8) : bytes[position];
            position += isWide ? 2 : 1;
            const text = isWide ? String.fromCharCode(code) : decodeString(new Uint8Array([ code ]), "windows-1252");
            const key = descriptions[i] & 0xFE;
            if (spans.length === 0 || spans[spans.length - 1].key !== key) {
                spans.push({ key, text: "", style: Object.assign({}, base, styles.get(key) || {}) });
            }
            spans[spans.length - 1].text += text;
        }
        if (spans.length > 0 && spans[0].text.startsWith("\r")) {
            spans[0].text = spans[0].text.slice(1);
        }
        this.addParagraph(textId, spans, base);
    }

    addParagraph(textId, spans, style) {
        if (!this.texts.has(textId)) {
            this.texts.set(textId, []);
        }
        this.texts.get(textId).push({ spans, align: style.align, spacing: style.spacing });
    }

    // Texts that are kept apart from their objects are joined with them at the end.
    resolveTexts() {
        for (const object of this.textObjects) {
            const { text } = object;
            const paragraphs = this.texts.get(object.spnd);
            if (!paragraphs) {
                object.text = null;
                continue;
            }
            const lines = [];
            for (const paragraph of paragraphs) {
                // A paragraph can have several lines.
                let line = { spans: [], align: paragraph.align, spacing: paragraph.spacing };
                lines.push(line);
                for (const span of paragraph.spans) {
                    const parts = span.text.replace(/\r\n/g, "\r").split(/[\r\n]/);
                    parts.forEach((part, i) => {
                        if (i > 0) {
                            line = { spans: [], align: paragraph.align, spacing: paragraph.spacing };
                            lines.push(line);
                        }
                        if (part) {
                            line.spans.push({ text: part, style: span.style });
                        }
                    });
                }
            }
            text.lines = lines;
            if (text.isParagraph) {
                // Paragraphs start at the top of their frame.
                const size = Math.max(0.1, ...lines.flatMap((line) => line.spans.map((span) => span.style.size || 0)));
                text.x = 0;
                text.y = -size;
            }
            text.isPending = false;
        }
    }
}

// The character after "CDR" in the RIFF header gives the version.
function cdrVersionFromCharacter(c) {
    if (c === 0x20) {
        return 300;
    }
    if (c >= 0x31 && c <= 0x39) {
        return 100 * (c - 0x30);
    }
    if (c >= 0x41) {
        return 100 * (c - 0x37);
    }
    return 0;
}

// The word that gives the style of a font in version 5
function cdrFontStyle(value) {
    if (value === 0x40 || value === 0x80 || value === 0x1000 || value === 0x2000) {
        return { bold: value >= 0x1000, italic: value === 0x80 || value === 0x2000 };
    }
    return {};
}

// Converts the pixels of a bitmap into 0xAARRGGBB, from the bottom row up.
function cdrBitmapPixels(model, width, height, bits, palette, data) {
    const pixels = new Uint32Array(width * height);
    const rowSize = Math.floor(data.length / height);
    // The bitmap's color models are numbered differently.
    const models = { 0: 0, 1: 5, 2: 4, 3: 3, 4: 6, 5: 9, 6: 8, 7: 7, 10: 5, 11: 18 };
    const cache = new Map();
    const convert = (value) => {
        if (model === 8 || model === 9) {
            return value;
        }
        let result = cache.get(value);
        if (result === undefined) {
            result = cdrColorToRgb({ model: models[model] !== undefined ? models[model] : model, value });
            cache.set(value, result);
        }
        return result;
    };
    for (let y = 0; y < height; y++) {
        const row = y * rowSize;
        for (let x = 0; x < width; x++) {
            let color;
            if (model === 6) {
                color = (data[row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0xFFFFFF : 0;
            } else if (model === 5) {
                color = convert(data[row + x]);
            } else if (palette.length > 0) {
                const index = bits === 4 ? (data[row + (x >> 1)] >> (x & 1 ? 0 : 4)) & 15 : bits === 1 ? (data[row + (x >> 3)] >> (7 - (x & 7))) & 1 : data[row + x];
                color = convert(palette[Math.min(index, palette.length - 1)]);
            } else if (bits === 24) {
                const i = row + x * 3;
                color = convert(data[i] | (data[i + 1] << 8) | (data[i + 2] << 16));
            } else if (bits === 32) {
                const i = row + x * 4;
                color = convert((data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24)) >>> 0);
            } else {
                return null;
            }
            pixels[y * width + x] = (0xFF000000 | color) >>> 0;
        }
    }
    return pixels;
}
