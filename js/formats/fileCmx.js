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
 Corel Presentation Exchange (CMX), the metafile that CorelDRAW exports, and that Corel's clipart
 collections used (compressed, as .cpx files). It's a RIFF file: a header in a "cont" chunk, tables of
 colors, pens, line styles, outlines and fonts, and each page as a list of instructions. Coordinates
 have 16 or 32 bits. With 16 bits, the parameters of an instruction follow one another; with 32 bits,
 they are in tagged parts. (The layouts of records follow libcdr; those of text were worked out from
 sample files, and only the 16-bit kind is read.)
 */

const CMX_CHUNK_NAMES = {
    cont: "Header", ccmm: "Color management", DISP: "Preview image", page: "Page", rlst: "Reference list", plns: "Paths",
    rfnt: "Fonts", rotl: "Outlines", rott: "Line styles", rpen: "Pens", rdot: "Dashes", rota: "Arrowheads",
    rclr: "Colors", rscr: "Screens", indx: "Index", INFO: "Information", imag: "Image", arrw: "Arrowheads",
    ixmr: "Master index", ixpg: "Page index", ixtl: "Index", ixpc: "Procedure index", ixlr: "Layer index", ixef: "Embedded files"
};

const CMX_INSTRUCTION_LIMIT = 2000000;

class CmxParser extends CdrParserBase {

    constructor(reader) {
        super(reader);
        this.version = 0;
        this.colors = new Map();
        this.dashArrays = new Map();
        this.pens = new Map();
        this.lineStyles = new Map();
        this.cmxOutlines = new Map();
        this.fontList = [];
        this.pageOffset = [ 0, 0 ];
        this.textGroup = null;
        this.charStyle = null;
        this.instructions = 0;
    }

    parse(results) {
        const { reader } = this;
        if (!reader.matches(12, "cont")) {
            throw new Error("The header is missing.");
        }
        const header = 20;
        const text = (offset, length) => reader.getAsciiStringAt(header + offset, length).replace(/\0.*$/s, "").trim();
        const node = results.add("Header");
        node.add("Platform", text(32, 16));
        node.add("Version", text(62, 4) + "." + text(66, 4));
        const byteOrder = text(48, 4), coordinateSize = text(52, 2);
        node.add("Byte order", byteOrder === "4" ? "Big-endian" : "Little-endian");
        node.add("Coordinates", coordinateSize === "4" ? "32-bit" : "16-bit");
        if (byteOrder === "4") {
            this.drawing.warnings.add("Big-endian CMX files aren't supported.");
            return this.drawing;
        }
        this.is16 = coordinateSize !== "4";
        const indexOffset = reader.uintLeAt(header + 84), previewOffset = reader.uintLeAt(header + 92);

        // The chunks at the top, and the tables
        const chunks = results.add("Chunks");
        const pages = [];
        let position = 12, count = 0;
        while (position + 8 <= reader.length()) {
            const type = reader.getAsciiStringAt(position, 4), length = Math.min(reader.uintLeAt(position + 4), reader.length() - position - 8);
            const start = position + 8;
            if (count++ < 200) {
                const listType = type === "LIST" ? reader.getAsciiStringAt(start, 4) : "";
                const name = listType || type;
                chunks.add(type + (listType ? " " + listType : ""), (CMX_CHUNK_NAMES[name] ? CMX_CHUNK_NAMES[name] + ", " : "") + length + " bytes");
            }
            const s = this.stream(reader, start);
            switch (type) {
                case "rclr":
                    this.readColors(s);
                    break;
                case "rdot":
                    this.readTable(s, (i) => this.dashArrays.set(i, this.readDashes(s)));
                    break;
                case "rpen":
                    this.readTable(s, (i) => this.pens.set(i, this.readPen(s)));
                    break;
                case "rott":
                    this.readTable(s, (i) => this.lineStyles.set(i, this.readTagged(s, 1, () => ({ spec: s.u8(), capAndJoin: s.u8() }))));
                    break;
                case "rotl":
                    this.readTable(s, (i) => this.cmxOutlines.set(i, this.readTagged(s, 1, () => ({
                        lineStyle: s.u16(), screen: s.u16(), color: s.u16(), arrowHeads: s.u16(), pen: s.u16(), dashes: s.u16()
                    }))));
                    break;
                case "rfnt":
                    this.readFonts(s, start + length);
                    break;
                case "page":
                    pages.push([ start, length ]);
                    break;
            }
            position = start + length + (length & 1);
        }
        if (this.fontList.length > 0) {
            results.add("Fonts", this.fontList.map((font) => font.name).filter((name, i, list) => list.indexOf(name) === i).join(", "));
        }

        if (previewOffset > 0 && previewOffset + 8 < reader.length() && reader.matches(previewOffset, "DISP")) {
            const preview = results.add("Preview");
            this.addPreview(preview, reader, previewOffset + 8, Math.min(reader.uintLeAt(previewOffset + 4), reader.length() - previewOffset - 8));
        }
        if (indexOffset > 0 && indexOffset < reader.length() && reader.matches(indexOffset, "ixmr")) {
            this.readIndex(indexOffset);
        }

        for (const [ start, length ] of pages) {
            try {
                this.readInstructions(start, length);
            } catch (e) {
                this.drawing.warnings.add("A page couldn't be read completely: " + e.message);
            }
        }
        // Objects are drawn in the order of the instructions, while those of CDR files are listed
        // from the top down.
        const reverse = (items) => {
            items.reverse();
            items.forEach((item) => item.items && reverse(item.items));
        };
        this.drawing.pages.forEach((page) => reverse(page.items));
        if (this.drawing.pages.length > 1) {
            results.add("Pages", this.drawing.pages.length);
        }
        this.addSummary(results);
        return this.drawing;
    }

    // A count, then the records, which are numbered from 1
    readTable(s, readRecord) {
        const count = Math.min(s.u16(), 65535);
        for (let i = 1; i <= count && s.pos < this.reader.length(); i++) {
            readRecord(i);
        }
    }

    // In 32-bit files, a record is in tagged parts that end with a tag of 255.
    readTagged(s, wantedTag, read) {
        if (this.is16) {
            return read();
        }
        let result = null;
        this.forEachTag(s, this.reader.length(), (tag) => {
            if (tag === wantedTag) {
                result = read();
            }
        });
        return result;
    }

    forEachTag(s, end, handle) {
        while (s.pos < end) {
            const start = s.pos;
            const tag = s.u8();
            if (tag === 255) {
                return;
            }
            const length = Math.max(s.u16(), 3);
            handle(tag, Math.min(start + length, end));
            s.pos = start + length;
        }
    }

    readColors(s) {
        this.readTable(s, (i) => {
            let color = null;
            if (this.is16) {
                const model = s.u8();
                s.skip(1);
                color = this.readColor(s, model);
            } else {
                let model = 0;
                this.forEachTag(s, this.reader.length(), (tag) => {
                    if (tag === 1) {
                        model = s.u8();
                    } else if (tag === 2) {
                        color = this.readColor(s, model);
                    }
                });
            }
            if (color) {
                this.colors.set(i, color);
                this.colorModels.set(color.model, (this.colorModels.get(color.model) || 0) + 1);
            }
        });
    }

    // Colors, with the color models of CDR files
    readColor(s, model) {
        switch (model) {
            case 1: {
                const id = s.u16(), density = s.u16();
                return { model: 0, value: (id | (density << 16)) >>> 0 };
            }
            case 2:
            case 3:
                return { model, value: (s.u8() | (s.u8() << 8) | (s.u8() << 16) | (s.u8() << 24)) >>> 0 };
            case 4:
                return { model, value: s.u8() | (s.u8() << 8) | (s.u8() << 16) };
            case 5: {
                const [ r, g, b ] = s.bytes(3);
                return { model, value: b | (g << 8) | (r << 16) };
            }
            case 6:
            case 7:
                return { model, value: (s.u16() | (s.u8() << 16) | (s.u8() << 24)) >>> 0 };
            case 8:
            case 9:
                return { model, value: s.u8() };
            case 10:
                return { model: 11, value: ((s.u8() << 8) | (s.u8() << 16) | (s.u8() << 24)) >>> 0 };
            case 11:
            case 12:
                return { model: 12, value: s.u8() | (s.u8() << 8) | (s.u8() << 16) };
            default:
                return null;
        }
    }

    readDashes(s) {
        return this.readTagged(s, 1, () => {
            const count = Math.min(s.u16(), 256);
            const dashes = [];
            for (let i = 0; i < count; i++) {
                dashes.push(s.u16());
            }
            return dashes;
        });
    }

    readPen(s) {
        return this.readTagged(s, 1, () => {
            const width = s.coordinate(), aspect = s.u16() / 100, angle = s.angle();
            if (this.is16) {
                s.skip(2);
            }
            return { width, aspect, angle, matrix: this.readMatrix(s) };
        });
    }

    // Each font has its name, its style, and a description (PANOSE).
    readFonts(s, end) {
        while (s.pos + 2 < end && this.fontList.length < 1000) {
            const length = s.u16();
            if (length === 0 || s.pos + length + 14 > end) {
                break;
            }
            const name = decodeString(this.reader.bytesAt(s.pos, length), "windows-1252").replace(/\0.*$/s, "");
            s.skip(length);
            const style = s.u16();
            s.skip(12);
            this.fontList.push({ name, bold: (style & 8) !== 0, italic: (style & 0x10) !== 0 });
        }
    }

    // The tables of bitmaps and images, which the index points to
    readIndex(position) {
        const { reader } = this;
        const s = this.stream(reader, position + 8);
        s.skip(4);
        const count = Math.min(s.u16(), 1000);
        const offsets = new Map();
        for (let i = 0; i < count; i++) {
            offsets.set(s.u16(), s.u32());
        }
        const valid = (offset) => offset > 0 && offset + 10 < reader.length();
        // Two-color patterns, which are BMP files
        const patterns = offsets.get(5);
        if (valid(patterns) && reader.matches(patterns, "ixtl")) {
            const t = this.stream(reader, patterns + 8);
            const records = Math.min(t.u16(), 10000);
            const size = this.is16 ? 4 : t.u16();
            const type = t.u16();
            for (let i = 1; i <= records && type === 5 && size >= 4; i++) {
                const start = t.pos;
                this.readImage(t.u32(), i, true);
                t.pos = start + size;
            }
        }
        // Bitmaps
        const embedded = offsets.get(8);
        if (valid(embedded) && reader.matches(embedded, "ixef")) {
            const t = this.stream(reader, embedded + 8);
            const records = Math.min(t.u16(), 10000);
            for (let i = 1; i <= records; i++) {
                const size = this.is16 ? 6 : t.u16();
                const start = t.pos;
                const offset = t.u32(), type = t.u16();
                if (type === 0x11) {
                    this.readImage(offset, i, false);
                }
                t.pos = start + Math.max(size, 6);
            }
        }
    }

    // A list of an image's information and data. The data is a BMP file for patterns, and an
    // image like those of CDR files for bitmaps.
    readImage(position, id, isPattern) {
        const { reader } = this;
        while (position < reader.length() && reader.byteAt(position) === 0) {
            position++;
        }
        if (position + 12 > reader.length() || !reader.matches(position, "LIST") || !reader.matches(position + 8, "imag")) {
            return;
        }
        const end = Math.min(reader.length(), position + 8 + reader.uintLeAt(position + 4));
        let pos = position + 12;
        while (pos + 8 <= end) {
            const type = reader.getAsciiStringAt(pos, 4), length = Math.min(reader.uintLeAt(pos + 4), end - pos - 8);
            const start = pos + 8;
            if (type === "data" && this.is16) {
                try {
                    if (isPattern && reader.matches(start, "BM")) {
                        this.addPattern(id, reader, start + 14, reader.uintLeAt(start + 2) - 14, false);
                    } else if (!isPattern && reader.matches(start, "RI")) {
                        this.readRImage(null, reader, this.stream(reader, start + 14), id, start + length);
                    }
                } catch (e) {
                    this.drawing.warnings.add("A bitmap couldn't be read: " + e.message);
                }
            }
            pos = start + length + (length & 1);
        }
    }

    // A matrix of doubles, or just its type if it's the identity
    readMatrix(s) {
        const type = s.u16();
        if (type <= 1) {
            return CDR_IDENTITY;
        }
        const [ a, d, b, e ] = [ s.double(), s.double(), s.double(), s.double() ];
        const unit = this.is16 ? 1000 : 254000;
        const x = s.double() / unit, y = s.double() / unit;
        return [ a, b, x, d, e, y ].map((value) => (Number.isFinite(value) ? value : 0));
    }

    readBox(s) {
        const x0 = s.coordinate(), y0 = s.coordinate(), x1 = s.coordinate(), y1 = s.coordinate();
        return [ Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1) ];
    }

    readInstructions(start, length) {
        const { reader } = this;
        const end = Math.min(reader.length(), start + length);
        let page = null;
        const stack = [];
        let items = null;
        const getItems = () => {
            if (!items) {
                page = this.drawing.addPage(0, 0);
                items = page.items;
            }
            return items;
        };
        let pos = start;
        while (pos + 4 <= end) {
            if (++this.instructions > CMX_INSTRUCTION_LIMIT) {
                this.drawing.warnings.add("The drawing has too many instructions.");
                return;
            }
            const s = this.stream(reader, pos);
            let size = s.s16(), minimum = 4;
            if (size < 0) {
                size = s.s32();
                minimum = 8;
            }
            size = Math.max(size, minimum);
            const code = Math.abs(s.s16());
            let next = pos + size;
            const instructionEnd = Math.min(next, end);
            switch (code) {
                case 9: { // Beginning of a page
                    let box = null;
                    if (this.is16) {
                        s.skip(6);
                        box = this.readBox(s);
                    } else {
                        this.forEachTag(s, instructionEnd, (tag) => {
                            if (tag === 1) {
                                s.skip(6);
                                box = this.readBox(s);
                            }
                        });
                    }
                    const [ x0, y0, x1, y1 ] = box || [ 0, 0, 0, 0 ];
                    page = this.drawing.addPage(x1 - x0, y1 - y0);
                    items = page.items;
                    stack.length = 0;
                    this.pageOffset = [ (x0 + x1) / 2, (y0 + y1) / 2 ];
                    break;
                }
                case 13: { // Beginning of a group
                    const group = { items: [] };
                    getItems().push(group);
                    stack.push(items);
                    items = group.items;
                    break;
                }
                case 14: // End of a group
                    if (stack.length > 0) {
                        items = stack.pop();
                    }
                    break;
                case 66:
                case 67:
                case 68:
                case 69: {
                    const object = this.readShape(s, code, instructionEnd);
                    if (object) {
                        getItems().push(object);
                        this.drawing.objectCount++;
                    }
                    break;
                }
                case 72: // Beginning of text
                    this.textGroup = this.is16 ? this.readTextGroup(s, instructionEnd) : null;
                    break;
                case 73:
                    this.textGroup = null;
                    break;
                case 85:
                    if (this.is16) {
                        this.charStyle = this.readCharStyle(s, instructionEnd);
                    }
                    break;
                case 65:
                    if (this.is16 && this.textGroup) {
                        const object = this.readCharacters(s, instructionEnd);
                        if (object) {
                            getItems().push(object);
                            this.drawing.objectCount++;
                        }
                    } else if (!this.is16) {
                        this.drawing.warnings.add("The text of 32-bit CMX files isn't shown.");
                    }
                    break;
                case 111: // Jump
                    if (this.is16) {
                        next = s.u32();
                    } else {
                        this.forEachTag(s, instructionEnd, (tag) => {
                            if (tag === 1) {
                                next = s.u32();
                            }
                        });
                    }
                    break;
            }
            if (next <= pos) {
                break;
            }
            pos = next;
        }
    }

    // Moves the page's center to the origin.
    placeTransform(transform) {
        return cdrMultiply(transform, [ 1, 0, -this.pageOffset[0], 0, 1, -this.pageOffset[1] ]);
    }

    // A rotation about a point
    rotation(angle, cx, cy) {
        const cos = Math.cos(angle), sin = Math.sin(angle);
        return [ cos, -sin, cx - cx * cos + cy * sin, sin, cos, cy - cx * sin - cy * cos ];
    }

    readShape(s, code, end) {
        const object = {};
        if (this.is16) {
            if (!this.readAttributes(s, end, object)) {
                return null;
            }
            this.readShapeData(s, code, object);
        } else {
            this.forEachTag(s, end, (tag, tagEnd) => {
                if (tag === 1) {
                    this.readAttributes(s, tagEnd, object);
                } else if (tag === 2) {
                    this.readShapeData(s, code, object);
                }
            });
        }
        if (!object.path) {
            return null;
        }
        object.transform = this.placeTransform(object.transform || CDR_IDENTITY);
        return object;
    }

    readShapeData(s, code, object) {
        switch (code) {
            case 66: { // Ellipse
                const cx = s.coordinate(), cy = s.coordinate(), rx = Math.abs(s.coordinate() / 2), ry = Math.abs(s.coordinate() / 2);
                let start = s.angle(), end = s.angle();
                const rotation = s.angle(), isPie = s.u8() !== 0;
                const path = [];
                const normalize = (angle) => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
                start = normalize(start);
                end = normalize(end);
                if (Math.abs(start - end) < 1e-6) {
                    path.push([ "M", cx + rx, cy ]);
                    cdrAddArc(path, cx, cy, rx, ry, 0, 2 * Math.PI);
                    path.push([ "Z" ]);
                } else {
                    if (end < start) {
                        end += 2 * Math.PI;
                    }
                    path.push([ "M", cx + rx * Math.cos(start), cy + ry * Math.sin(start) ]);
                    cdrAddArc(path, cx, cy, rx, ry, start, end);
                    if (isPie) {
                        path.push([ "L", cx, cy ], [ "Z" ]);
                    }
                }
                object.path = path;
                object.transform = this.rotation(rotation, cx, cy);
                break;
            }
            case 67: { // Curves
                const count = s.u16();
                if (count === 0 || s.pos + count * (this.is16 ? 5 : 9) > this.reader.length()) {
                    return;
                }
                const points = s.points(count);
                object.path = cdrMakePath(points, s.bytes(count));
                break;
            }
            case 68: { // Rectangle
                const cx = s.coordinate(), cy = s.coordinate(), width = Math.abs(s.coordinate()), height = Math.abs(s.coordinate());
                const radius = s.coordinate(), angle = s.angle();
                object.path = cdrTransformPath(cdrRectanglePath(width, height, radius), [ 1, 0, cx - width / 2, 0, 1, cy - height / 2 ]);
                object.transform = this.rotation(angle, cx, cy);
                break;
            }
            case 69: { // Bitmap
                const [ x0, y0, x1, y1 ] = this.readBox(s);
                this.readBox(s);
                object.transform = this.readMatrix(s);
                s.skip(2);
                const id = s.u16();
                object.bitmap = { id, x1: x0, y1: y0, x2: x1, y2: y1 };
                object.path = [ [ "M", x0, y0 ], [ "L", x0, y1 ], [ "L", x1, y1 ], [ "L", x1, y0 ], [ "Z" ] ];
                break;
            }
        }
    }

    // The fill, outline, and transparency of an object. In 16-bit files, the object can't be read
    // after a kind of attribute that isn't known.
    readAttributes(s, end, object) {
        const mask = s.u8();
        object.fill = { type: 0 };
        object.outline = this.makeOutline({ type: 1 });
        const parts = [
            [ 1, (tagEnd) => this.readFill(s, tagEnd, object) ],
            [ 2, () => {
                object.outline = this.getOutline(s.u16());
                return true;
            } ],
            [ 4, () => this.readLens(s, object) ],
            [ 8, () => false ],
            [ 0x10, () => false ]
        ];
        for (const [ bit, read ] of parts) {
            if (!(mask & bit)) {
                continue;
            }
            if (this.is16) {
                if (!read(end)) {
                    return false;
                }
            } else {
                this.forEachTag(s, end, (tag, tagEnd) => {
                    if (tag === 1) {
                        read(tagEnd);
                    }
                });
            }
        }
        return true;
    }

    getColor(id) {
        return this.colors.get(id) || { model: 9, value: 0 };
    }

    readFill(s, end, object) {
        const type = s.u16();
        const fill = { type };
        object.fill = fill;
        const forEachPart = (read) => {
            if (this.is16) {
                read(1, end);
            } else {
                this.forEachTag(s, end, read);
            }
        };
        switch (type) {
            case 0:
                break;
            case 1:
                forEachPart((tag) => {
                    if (tag === 1) {
                        fill.color = this.getColor(s.u16());
                        s.skip(2);
                    }
                });
                break;
            case 2: {
                const gradient = { stops: [] };
                const readStops = () => {
                    const count = Math.min(s.u16(), 256);
                    for (let i = 0; i < count; i++) {
                        const color = this.getColor(s.u16());
                        gradient.stops.push({ color, offset: s.u16() / 100 });
                    }
                };
                forEachPart((tag) => {
                    if (tag === 1) {
                        gradient.type = (s.u16() & 0xFF) + 1;
                        s.skip(2);
                        gradient.edge = s.u16();
                        gradient.angle = s.angle();
                        if (this.is16) {
                            s.skip(2);
                        }
                        gradient.cx = s.integer();
                        gradient.cy = s.integer();
                        s.skip(2);
                        gradient.mode = s.u16() & 0xFF;
                        if (this.is16) {
                            readStops();
                        }
                    } else if (tag === 2) {
                        readStops();
                    }
                });
                fill.gradient = gradient;
                break;
            }
            case 6:
                // PostScript fills are shown in gray.
                fill.type = 10;
                if (this.is16) {
                    s.skip(4);
                    s.skip(Math.min(s.u16(), 1000) * 2);
                    s.skip(s.u16());
                }
                break;
            case 7:
            case 8:
            case 9:
            case 10:
            case 11:
                forEachPart((tag) => {
                    if (tag !== 1) {
                        return;
                    }
                    const id = s.u16();
                    if (!this.is16) {
                        s.skip(3);
                    }
                    const width = this.is16 ? s.u16() : s.s32(), height = this.is16 ? s.u16() : s.s32();
                    s.skip(6);
                    const flags = s.u16() & 0xFF;
                    if (!this.is16) {
                        s.skip(1);
                    }
                    const isRelative = (flags & 4) !== 0, unit = isRelative ? 100 : this.is16 ? 1000 : 254000;
                    fill.pattern = { id, width: width / unit, height: height / unit, isRelative };
                    if (type === 7 || type === 8) {
                        fill.color = this.getColor(s.u16());
                        fill.color2 = this.getColor(s.u16());
                        s.skip(2);
                    } else {
                        this.readBox(s);
                        if (type === 11 && this.is16) {
                            // The resolution, then the texture's library, name and style, and its parameters
                            s.skip(7);
                            for (let i = 0; i < 3; i++) {
                                s.skip(s.u16());
                            }
                            s.skip(Math.min(s.u16(), 1000) * 8);
                        }
                    }
                });
                if (type === 8) {
                    fill.type = 7;
                } else if (type === 11) {
                    fill.type = 9;
                }
                break;
            default:
                return false;
        }
        return true;
    }

    readLens(s, object) {
        const type = s.u8();
        switch (type) {
            case 1: {
                const method = s.u8(), rate = s.u16();
                s.skip(4);
                if (method === 0) {
                    object.opacity = Math.max(0, Math.min(1, rate / 1000));
                }
                return true;
            }
            case 2:
            case 3:
                s.skip(4);
                return true;
            case 4:
                s.skip(8);
                return true;
            default:
                return !this.is16;
        }
    }

    // An outline from the table, with its line style, pen and dashes
    getOutline(id) {
        const outline = this.cmxOutlines.get(id);
        if (!outline) {
            return this.makeOutline({ type: 1 });
        }
        const style = this.lineStyles.get(outline.lineStyle) || { spec: 2, capAndJoin: 0 };
        const pen = this.pens.get(outline.pen) || { width: 0, aspect: 1, angle: 0, matrix: CDR_IDENTITY };
        const [ sx, sy ] = [ pen.matrix[0], pen.matrix[4] ];
        return this.makeOutline({
            type: style.spec,
            caps: style.capAndJoin & 0xF,
            join: (style.capAndJoin >> 4) & 0xF,
            width: pen.width * (Math.abs(sx) + Math.abs(sy)) / 2,
            stretch: (sy ? Math.abs(sx / sy) : 1) * (pen.aspect || 1),
            angle: pen.angle,
            color: this.getColor(outline.color),
            dashes: this.dashArrays.get(outline.dashes) || []
        });
    }

    // The fill, outline and position of the text that follows
    readTextGroup(s, end) {
        const object = {};
        if (!this.readAttributes(s, end, object)) {
            return null;
        }
        object.transform = this.readMatrix(s);
        return object;
    }

    // The fill and outline of the characters that follow (if they have their own), their font and size
    readCharStyle(s, end) {
        const attributes = {};
        if (!this.readAttributes(s, end, attributes)) {
            return null;
        }
        const font = this.fontList[s.u16() - 1];
        const style = { size: Math.abs(s.coordinate()) };
        if (font) {
            Object.assign(style, { font: font.name, bold: font.bold, italic: font.italic });
        }
        if (attributes.fill.type !== 0) {
            style.fill = attributes.fill;
        }
        if (!attributes.outline.isNone) {
            style.outline = attributes.outline;
        }
        return style;
    }

    // Characters, each with its position
    readCharacters(s, end) {
        const count = s.u16();
        if (count === 0 || s.pos + count * 6 > end) {
            return null;
        }
        const codes = [];
        for (let i = 0; i < count; i++) {
            codes.push(s.u16());
        }
        const positions = s.points(count);
        const text = codes.map((code) => (code < 256 ? decodeString(new Uint8Array([ code ]), "windows-1252") : String.fromCharCode(code))).join("");
        const group = this.textGroup;
        return {
            fill: group.fill,
            outline: group.outline,
            transform: this.placeTransform(group.transform),
            text: { runs: [ { text, positions, style: this.charStyle || {} } ] }
        };
    }
}
