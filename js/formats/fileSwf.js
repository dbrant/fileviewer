/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Flash movies: https://open-flash.github.io/mirrors/swf-spec-19.pdf

const SWF_TAGS = {
    0: "End", 1: "Show frame", 2: "Shape", 4: "Place object", 5: "Remove object", 6: "JPEG image", 7: "Button", 8: "JPEG tables", 9: "Background color", 10: "Font", 11: "Text", 12: "Actions", 13: "Font information", 14: "Sound", 15: "Start sound",
    17: "Button sound", 18: "Sound stream", 19: "Sound stream data", 20: "Lossless image", 21: "JPEG image", 22: "Shape", 23: "Button colors", 24: "Protection", 26: "Place object", 28: "Remove object", 32: "Shape", 33: "Text", 34: "Button",
    35: "JPEG image with alpha channel", 36: "Lossless image", 37: "Text field", 39: "Sprite", 41: "Product information", 43: "Frame label", 45: "Sound stream", 46: "Morphing shape", 48: "Font", 56: "Exported names", 57: "Imported names", 58: "Debugging password",
    59: "Initialization actions", 60: "Video stream", 61: "Video frame", 62: "Font information", 63: "Debugging identifier", 64: "Debugging password", 65: "Script limits", 66: "Tab order", 69: "Attributes", 70: "Place object", 71: "Imported names",
    72: "ActionScript 3 code", 73: "Alignment of font", 74: "Text rendering", 75: "Font", 76: "Class names", 77: "Metadata", 78: "Scaling grid", 82: "ActionScript 3 code", 83: "Shape", 84: "Morphing shape", 86: "Scenes and frame labels", 87: "Binary data",
    88: "Font name and copyright", 89: "Start sound", 90: "JPEG image with alpha channel", 91: "Font", 93: "Telemetry"
};
// The ones that define an object with a number
const SWF_CHARACTER_TAGS = new Set([ 2, 6, 7, 10, 11, 14, 20, 21, 22, 32, 33, 34, 35, 36, 37, 39, 46, 48, 60, 75, 83, 84, 87, 90, 91 ]);
const SWF_SOUND_FORMATS = { 0: "Uncompressed", 1: "ADPCM", 2: "MP3", 3: "Uncompressed (little-endian)", 4: "Nellymoser 16 kHz", 5: "Nellymoser 8 kHz", 6: "Nellymoser", 11: "Speex" };
const SWF_VIDEO_CODECS = { 2: "Sorenson H.263", 3: "Screen video", 4: "VP6", 5: "VP6 with alpha channel", 6: "Screen video 2" };
const SWF_ACTIONS = {
    0x04: "Next frame", 0x05: "Previous frame", 0x06: "Play", 0x07: "Stop", 0x08: "Toggle quality", 0x09: "Stop sounds", 0x0A: "Add", 0x0B: "Subtract", 0x0C: "Multiply", 0x0D: "Divide", 0x0E: "Equals", 0x0F: "Less", 0x10: "And", 0x11: "Or", 0x12: "Not",
    0x13: "String equals", 0x14: "String length", 0x15: "String extract", 0x17: "Pop", 0x18: "To integer", 0x1C: "Get variable", 0x1D: "Set variable", 0x20: "Set target", 0x21: "String add", 0x22: "Get property", 0x23: "Set property", 0x24: "Clone sprite",
    0x25: "Remove sprite", 0x26: "Trace", 0x27: "Start drag", 0x28: "End drag", 0x30: "Random number", 0x34: "Get time", 0x3A: "Delete", 0x3C: "Define local", 0x3D: "Call function", 0x3E: "Return", 0x40: "New object", 0x41: "Define local", 0x42: "Init array",
    0x43: "Init object", 0x44: "Type of", 0x47: "Add", 0x48: "Less", 0x49: "Equals", 0x4C: "Push duplicate", 0x4E: "Get member", 0x4F: "Set member", 0x50: "Increment", 0x51: "Decrement", 0x52: "Call method", 0x53: "New method", 0x69: "Extends",
    0x81: "Go to frame", 0x83: "Get URL", 0x87: "Store register", 0x88: "Constants", 0x8A: "Wait for frame", 0x8B: "Set target", 0x8C: "Go to label", 0x8E: "Function", 0x94: "With", 0x96: "Push", 0x99: "Jump", 0x9A: "Get URL", 0x9B: "Function", 0x9D: "If", 0x9E: "Call", 0x9F: "Go to frame"
};
const SWF_MAX_TAGS = 1000, SWF_MAX_SIZE = 1 << 28, SWF_MAX_CHARACTERS = 65536;

function parseSwf(reader) {
    const results = new ResultNode("SWF structure");
    try {
        new SwfFile(reader).read(results);
    } catch (e) {
        reader.addWarning("Error while reading SWF: " + e);
    }
    return results;
}

class SwfFile {
    constructor(reader) {
        this.reader = reader;
        this.characters = new Map();
        this.background = "#ffffff";
        this.jpegTables = null;
        this.fontNames = new Map();
        this.warnings = new Set();
        this.isDynamic = false;
    }

    warn(text) {
        if (this.warnings.size < 10 && !this.warnings.has(text)) {
            this.warnings.add(text);
            this.reader.addWarning(text);
        }
    }

    read(results) {
        const { reader } = this, signature = reader.getAsciiStringAt(0, 3), version = reader.byteAt(3), size = reader.uintLeAt(4), header = results.add("Header", "");
        header.add("Version", version);
        header.add("Compression", describeEnum(signature, { FWS: "None", CWS: "ZLIB", ZWS: "LZMA" }));
        header.add("Uncompressed size", size + " bytes");
        const wanted = Math.min(SWF_MAX_SIZE, Math.max(0, size - 8)), packed = reader.bytesAt(signature === "ZWS" ? 17 : 8, reader.length());
        let bytes = packed;
        if (signature !== "FWS") {
            const { data, complete } = signature === "CWS" ? inflate(packed, { size: wanted, maxSize: SWF_MAX_SIZE }) : unlzma(packed, reader.byteAt(12), wanted);
            bytes = data;
            if (!complete) {
                reader.addWarning("The compressed data is damaged or truncated.");
            }
        } else if (reader.length() < size) {
            reader.addWarning("The file is truncated.");
        }
        const bits = new SwfBits(bytes);
        this.box = bits.box();
        const rate = bits.ushort() / 256, frameCount = bits.ushort(), [ left, right, top, bottom ] = this.box;
        header.add("Size", (right - left) / 20 + " x " + (bottom - top) / 20 + " pixels");
        header.add("Frame rate", Number(rate.toFixed(2)) + " frames per second");
        header.add("Number of frames", frameCount);
        header.value = "Version " + version;
        const list = results.add("Tags", "");
        this.results = results;
        this.sounds = 0;
        this.timeline = this.readTags(list, bytes, bits.position, bytes.length, 0);
        const counts = new Map();
        this.characters.forEach(({ typeName }) => counts.set(typeName, (counts.get(typeName) || 0) + 1));
        const summary = new ResultNode("Objects", String(this.characters.size));
        counts.forEach((count, name) => summary.add(name, count));
        results.nodes.splice(1, 0, summary);
        if (right <= left || bottom <= top || (right - left) > 200000 || (bottom - top) > 200000) {
            // The usual size
            this.box = [ 0, 11000, 0, 8000 ];
        }
        if (this.timeline.frames.length === 0) {
            return;
        }
        const player = new SwfPlayer(this), count = player.getFrameCount(), { labels, stop } = this.timeline;
        if (this.isDynamic) {
            reader.addWarning("Programs in the movie aren't run, so it can look different from what's intended.");
        }
        reader.setContent(count === 1 ? { type: "image", blob: player.getFrame(0) } : {
            // The first frames can be empty.
            type: "image", pageCount: count, pageLabel: "Frame", firstPage: Math.max(0, this.timeline.frames.findIndex((frame) => frame.some(({ type }) => type === "place"))), getPage: (i) => player.getFrame(i), getPageName: (i) => labels.get(i) || "", getDuration: () => 1000 / (rate || 12), autoPlay: stop < 0 || this.timeline.frames.length === 1
        });
    }

    // Reads a list of tags, and returns its timeline.
    readTags(node, bytes, position, end, depth) {
        const timeline = { frames: [], labels: new Map(), stop: -1 };
        let frame = [], count = 0;
        while (position + 2 <= end) {
            const code = bytes[position] | bytes[position + 1] << 8, type = code >> 6;
            let length = code & 63;
            position += 2;
            if (length === 63) {
                length = (bytes[position] | bytes[position + 1] << 8 | bytes[position + 2] << 16 | bytes[position + 3] << 24) >>> 0;
                position += 4;
            }
            if (type === 0) {
                break;
            }
            if (position + length > end) {
                this.warn("The file is damaged or truncated.");
            }
            const data = bytes.subarray(position, Math.min(end, position + length)), item = count++ < SWF_MAX_TAGS ? new ResultNode(SWF_TAGS[type] || "Unknown tag " + type, length + " bytes") : null;
            if (item) {
                node.nodes.push(item);
            }
            try {
                if (type === 1) {
                    if (item) {
                        item.value = "Frame " + (timeline.frames.length + 1);
                    }
                    timeline.frames.push(frame);
                    frame = [];
                } else {
                    this.readTag(type, data, item || new ResultNode("", ""), frame, timeline, depth);
                }
            } catch (e) {
                this.warn("Error while reading a tag of type " + type + ": " + e.message);
            }
            position += length;
        }
        if (frame.length > 0) {
            timeline.frames.push(frame);
        }
        if (count > SWF_MAX_TAGS) {
            node.add("...", count - SWF_MAX_TAGS + " more");
        }
        node.value = String(count);
        return timeline;
    }

    define(id, character, typeName) {
        if (!this.characters.has(id) && this.characters.size < SWF_MAX_CHARACTERS) {
            this.characters.set(id, Object.assign(character, { id, typeName }));
        }
    }

    readTag(type, data, node, frame, timeline, depth) {
        const bits = new SwfBits(data);
        let id = -1;
        if (SWF_CHARACTER_TAGS.has(type)) {
            id = bits.ushort();
            node.value = "Object " + id + ", " + data.length + " bytes";
        }
        const size = ([ left, right, top, bottom ]) => (right - left) / 20 + " x " + (bottom - top) / 20 + " pixels";
        switch (type) {
            case 2:
            case 22:
            case 32:
            case 83: {
                const version = { 2: 1, 22: 2, 32: 3, 83: 4 }[type], box = bits.box();
                node.add("Size", size(box));
                if (version === 4) {
                    bits.box();
                    bits.byte();
                }
                this.define(id, { type: "shape", box, load: () => {
                    const styles = swfReadStyles(bits, version, false);
                    return { styles, records: swfReadRecords(bits, version, true, false) };
                } }, "Shapes");
                break;
            }
            case 46:
            case 84: {
                const box = bits.box(), version = type === 84 ? 4 : 3;
                bits.box();
                node.add("Size at the start", size(box));
                if (type === 84) {
                    bits.box();
                    bits.box();
                    bits.byte();
                }
                this.define(id, { type: "morph", box, load() {
                    if (!this.data) {
                        const offset = bits.uint(), secondBits = new SwfBits(data, bits.position + offset), styles = swfReadStyles(bits, version, true);
                        this.data = { styles, first: swfReadRecords(bits, version, false, true), second: swfReadRecords(secondBits, version, false, true) };
                    }
                    return this.data;
                } }, "Morphing shapes");
                break;
            }
            case 8:
                this.jpegTables = data;
                break;
            case 6:
            case 21:
            case 35:
            case 90:
                this.readJpeg(type, id, bits, node);
                break;
            case 20:
            case 36: {
                const version = type === 36 ? 2 : 1, format = data[2], load = () => {
                    const image = swfReadLosslessImage(new SwfBits(data, 2), version);
                    return { width: image.width, height: image.height, type: "image/bmp", bytes: encodeBmpBytes(image) };
                };
                node.add("Size", (data[3] | data[4] << 8) + " x " + (data[5] | data[6] << 8));
                node.add("Colors", describeEnum(format, { 3: "Palette", 4: "15 bits", 5: version === 2 ? "24 bits with alpha channel" : "24 bits" }));
                this.addImage(node, load);
                this.define(id, { type: "bitmap", load }, "Images");
                break;
            }
            case 9:
                this.background = swfFormatColor(bits.color(false));
                node.value = this.background;
                break;
            case 10:
            case 48:
            case 75:
                this.readFont(type, id, bits, node);
                break;
            case 13:
            case 62: {
                const font = this.characters.get(bits.ushort()), length = bits.byte(), name = decodeText(data.slice(3, 3 + length)).replace(/\0.*$/, "");
                bits.position += length;
                const flags = bits.byte();
                bits.position += type === 62 ? 1 : 0;
                node.value = name;
                if (font && font.type === "font") {
                    font.name = name;
                    font.isBold = (flags & 2) !== 0;
                    font.isItalic = (flags & 4) !== 0;
                    const isWide = flags & 1 || type === 62;
                    for (let i = 0; !bits.isAtEnd(); i++) {
                        font.extraCodes.set(isWide ? bits.ushort() : bits.byte(), i);
                    }
                }
                break;
            }
            case 88:
                node.value = "Object " + bits.ushort();
                node.add("Name", bits.string());
                node.add("Copyright", bits.string());
                break;
            case 11:
            case 33:
                this.readText(type, id, bits, node);
                break;
            case 37:
                this.readField(id, bits, node);
                break;
            case 7:
            case 34:
                this.readButton(type, id, bits, node);
                break;
            case 39: {
                node.add("Number of frames", bits.ushort());
                const child = depth < SWF_MAX_DEPTH ? this.readTags(node.add("Tags", ""), data, 4, data.length, depth + 1) : { frames: [], labels: new Map(), stop: -1 };
                this.define(id, { type: "sprite", timeline: child }, "Sprites");
                break;
            }
            case 4:
                id = bits.ushort();
                frame.push({ type: "place", id, depth: bits.ushort(), matrix: bits.matrix(), color: bits.isAtEnd() ? undefined : bits.colorTransform(false) });
                node.value = "Object " + id;
                break;
            case 26:
            case 70:
                this.readPlacement(type, bits, node, frame);
                break;
            case 5:
            case 28:
                bits.position = type === 5 ? 2 : 0;
                frame.push({ type: "remove", depth: bits.ushort() });
                node.value = "Depth " + frame[frame.length - 1].depth;
                break;
            case 12:
            case 59: {
                if (type === 59) {
                    node.value = "Sprite " + bits.ushort();
                }
                const { hasStop, count } = this.readActions(node, data, type === 59 ? 2 : 0);
                if (type === 12 && hasStop && timeline.stop < 0) {
                    timeline.stop = timeline.frames.length;
                }
                this.isDynamic = this.isDynamic || (type === 12 && count > 2);
                break;
            }
            case 14: {
                const flags = bits.byte(), samples = bits.uint();
                this.addSound(node, flags);
                node.add("Duration", formatDuration(samples / [ 5512.5, 11025, 22050, 44100 ][flags >> 2 & 3]));
                this.define(id, { type: "sound" }, "Sounds");
                break;
            }
            case 18:
            case 45:
                bits.byte();
                this.addSound(node, bits.byte());
                break;
            case 43: {
                const label = bits.string();
                node.value = label;
                timeline.labels.set(timeline.frames.length, label);
                break;
            }
            case 56:
            case 76: {
                const count = bits.ushort();
                addLimited(node, count, () => {
                    const number = bits.ushort();
                    return node.add("Object " + number, bits.string());
                }, 200);
                node.value = String(count);
                break;
            }
            case 57:
            case 71:
                node.value = bits.string();
                break;
            case 60:
                node.add("Number of frames", bits.ushort());
                node.add("Size", bits.ushort() + " x " + bits.ushort());
                bits.byte();
                node.add("Codec", describeEnum(bits.byte(), SWF_VIDEO_CODECS));
                this.define(id, { type: "video" }, "Videos");
                this.warn("Videos in the movie aren't shown.");
                break;
            case 69:
                node.value = describeFlags(data[0], { 1: "Uses the network", 8: "ActionScript 3", 16: "Has metadata", 32: "Uses the graphics processor", 64: "Uses direct blitting" });
                break;
            case 72:
            case 82:
                if (type === 82) {
                    bits.position = 4;
                    node.value = bits.string() || node.value;
                }
                this.isDynamic = true;
                break;
            case 77:
                addXmp(this.results, data);
                break;
            case 86:
                this.readScenes(bits, node, timeline);
                break;
            case 87: {
                bits.uint();
                const inner = bits.rest().slice(), format = detectFileFormat(new DataReader(inner), "");
                node.add("Type", format === UnknownFileFormat ? "Unknown" : format.name);
                this.define(id, { type: "data" }, "Binary data");
                break;
            }
            case 91:
                bits.byte();
                node.add("Name", bits.string());
                this.define(id, { type: "font", name: node.nodes[0].value, extraCodes: new Map(), unitsPerEm: 1024, load: () => ({ glyphs: [], codes: new Map(), advances: [] }) }, "Fonts");
                break;
        }
    }

    // Makes the pictures of the structure, for a limited number of images.
    addImage(node, load) {
        this.imageCount = (this.imageCount || 0) + 1;
        if (this.imageCount <= 200) {
            const { bytes, type } = load();
            node.add("Image", new ResultImage(new Blob([ bytes ], { type })));
        }
    }

    readJpeg(type, id, bits, node) {
        const dataSize = type === 6 || type === 21 ? -1 : bits.uint();
        if (type === 90) {
            bits.ushort();
        }
        const rest = bits.rest(), alpha = dataSize >= 0 ? rest.subarray(dataSize) : null, isTiny = rest.length < 4;
        const load = () => {
            let bytes = dataSize >= 0 ? rest.subarray(0, dataSize) : rest;
            const start = new DataReader(bytes);
            const other = start.matches(0, [ 0x89, 0x50, 0x4E, 0x47 ]) ? "image/png" : start.matches(0, "GIF8") ? "image/gif" : "";
            if (other) {
                const isPng = other === "image/png";
                return { width: isPng ? start.uintBeAt(16) : start.ushortLeAt(6), height: isPng ? start.uintBeAt(20) : start.ushortLeAt(8), type: other, bytes };
            }
            bytes = swfCleanJpeg(type === 6 && this.jpegTables ? swfJoinBytes(this.jpegTables, bytes) : bytes);
            if (alpha && alpha.length > 0) {
                const image = jpegDecodeToImageData(bytes), { data } = inflate(alpha, { size: image.width * image.height });
                for (let i = 0; i < data.length && i < image.width * image.height; i++) {
                    const factor = data[i] > 0 ? 255 / data[i] : 0;
                    image.data[i * 4] *= factor;
                    image.data[i * 4 + 1] *= factor;
                    image.data[i * 4 + 2] *= factor;
                    image.data[i * 4 + 3] = data[i];
                }
                return { width: image.width, height: image.height, type: "image/bmp", bytes: encodeBmpBytes(image) };
            }
            for (let i = 2; i + 9 < bytes.length && bytes[i] === 0xFF; i += 2 + (bytes[i + 2] << 8 | bytes[i + 3])) {
                if (bytes[i + 1] >= 0xC0 && bytes[i + 1] <= 0xC2) {
                    return { width: bytes[i + 7] << 8 | bytes[i + 8], height: bytes[i + 5] << 8 | bytes[i + 6], type: "image/jpeg", bytes };
                }
            }
            throw new Error("Invalid JPEG image");
        };
        this.define(id, { type: "bitmap", load }, "Images");
        // Placeholders for pictures of the program that made the file can be empty.
        if (!isTiny) {
            this.addImage(node, load);
        }
    }

    readFont(type, id, bits, node) {
        const font = { type: "font", name: "", unitsPerEm: type === 75 ? 20480 : 1024, extraCodes: new Map(), isBold: false, isItalic: false }, { bytes } = bits, start = bits.position;
        let load = null;
        if (type === 10) {
            const count = (bytes[start] | bytes[start + 1] << 8) >> 1;
            node.add("Glyphs", count);
            load = () => {
                const getOffset = (i) => i < count ? start + (bytes[start + i * 2] | bytes[start + i * 2 + 1] << 8) : bytes.length;
                return { glyphs: Array.from({ length: count }, (_, i) => ({ bytes: bytes.subarray(getOffset(i), getOffset(i + 1)) })), codes: font.extraCodes, advances: [], ascent: 0, descent: 0 };
            };
        } else {
            const flags = bits.byte();
            bits.byte();
            const nameLength = bits.byte();
            font.name = decodeText(bytes.slice(bits.position, bits.position + nameLength)).replace(/\0.*$/, "");
            font.isBold = (flags & 1) !== 0;
            font.isItalic = (flags & 2) !== 0;
            bits.position += nameLength;
            const count = bits.ushort(), table = bits.position, isWide = flags & 8, isWideCode = flags & 4 || type === 75;
            node.add("Name", font.name + (font.isBold ? ", bold" : "") + (font.isItalic ? ", italic" : ""));
            node.add("Glyphs", count);
            load = () => {
                const getOffset = (i) => {
                    const reader = new SwfBits(bytes, table + i * (isWide ? 4 : 2));
                    return table + (isWide ? reader.uint() : reader.ushort());
                };
                const result = { glyphs: [], codes: new Map(), advances: [], ascent: 0, descent: 0 };
                for (let i = 0; i < count; i++) {
                    result.glyphs.push({ bytes: bytes.subarray(getOffset(i), getOffset(i + 1)) });
                }
                if (count > 0) {
                    const codes = new SwfBits(bytes, getOffset(count));
                    for (let i = 0; i < count; i++) {
                        result.codes.set(isWideCode ? codes.ushort() : codes.byte(), i);
                    }
                    if (flags & 0x80) {
                        result.ascent = codes.ushort();
                        result.descent = codes.ushort();
                        codes.ushort();
                        for (let i = 0; i < count; i++) {
                            result.advances.push(codes.short());
                        }
                    }
                }
                return result;
            };
        }
        font.load = () => {
            font.data = font.data || load();
            return font.data;
        };
        this.define(id, font, "Fonts");
    }

    readText(type, id, bits, node) {
        const box = bits.box(), matrix = bits.matrix();
        node.add("Size", (box[1] - box[0]) / 20 + " x " + (box[3] - box[2]) / 20 + " pixels");
        const start = bits.position, load = () => {
            const reader = new SwfBits(bits.bytes, start), glyphBits = reader.byte(), advanceBits = reader.byte(), records = [];
            let font = -1, height = 240, x = 0, y = 0, color = [ 0, 0, 0, 255 ];
            while (!reader.isAtEnd()) {
                const flags = reader.byte();
                if (flags === 0) {
                    break;
                }
                font = flags & 8 ? reader.ushort() : font;
                color = flags & 4 ? reader.color(type === 33) : color;
                x = flags & 1 ? reader.short() : x;
                y = flags & 2 ? reader.short() : y;
                height = flags & 8 ? reader.ushort() : height;
                const glyphs = [];
                for (let i = reader.byte(); i > 0; i--) {
                    glyphs.push({ index: reader.unsigned(glyphBits), advance: reader.signed(advanceBits) });
                }
                records.push({ font, height, x, y, color, glyphs });
                x += glyphs.reduce((sum, { advance }) => sum + advance, 0);
            }
            return records;
        };
        // Fonts can have a table of characters.
        const text = load().map(({ font, glyphs }) => {
            const item = this.characters.get(font);
            if (!item || item.type !== "font") {
                return "";
            }
            if (!item.letters) {
                const { codes } = item.load();
                item.letters = new Map(Array.from(codes.size > 0 ? codes : item.extraCodes, ([ code, index ]) => [ index, String.fromCharCode(code) ]));
            }
            return glyphs.map(({ index }) => item.letters.get(index) || "").join("");
        }).join(" ").trim();
        if (text) {
            node.add("Text", text);
        }
        this.define(id, { type: "text", matrix, load }, "Texts");
    }

    readField(id, bits, node) {
        const field = { type: "field", box: bits.box(), text: "", color: [ 0, 0, 0, 255 ], align: 0 }, flags = bits.byte(), moreFlags = bits.byte();
        field.isWrapped = (flags & 0x40) !== 0;
        field.isMultiline = (flags & 0x20) !== 0;
        if (flags & 1) {
            field.font = bits.ushort();
        }
        if (moreFlags & 0x80) {
            node.add("Font class", bits.string());
        }
        if (flags & 1 || moreFlags & 0x80) {
            field.height = bits.ushort();
        }
        field.color = flags & 4 ? bits.color(true) : field.color;
        if (flags & 2) {
            bits.ushort();
        }
        if (moreFlags & 0x20) {
            field.align = bits.byte();
            field.leftMargin = bits.ushort();
            field.rightMargin = bits.ushort();
            bits.ushort();
            field.leading = bits.short();
        }
        const variable = bits.string();
        if (variable) {
            node.add("Variable", variable);
        }
        if (flags & 0x80) {
            const text = bits.string();
            field.text = text;
            if (moreFlags & 2) {
                const color = /color="#([0-9a-f]{6})"/i.exec(text), height = / size="(\d+)"/i.exec(text), align = /align="(left|right|center|justify)"/i.exec(text);
                field.text = text.replace(/<\/p>|<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&nbsp;/g, " ").replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/\n$/, "");
                field.color = color ? [ 0, 2, 4 ].map((i) => parseInt(color[1].substring(i, i + 2), 16)).concat(255) : field.color;
                field.height = height ? Number(height[1]) * 20 : field.height;
                field.align = align ? [ "left", "right", "center", "justify" ].indexOf(align[1].toLowerCase()) : field.align;
            }
            node.add("Text", field.text);
        }
        this.define(id, field, "Text fields");
    }

    readButton(type, id, bits, node) {
        const objects = [];
        if (type === 34) {
            bits.byte();
            bits.ushort();
        }
        for (let flags = bits.byte(); flags !== 0 && !bits.isAtEnd(); flags = bits.byte()) {
            const object = { id: bits.ushort(), depth: bits.ushort(), matrix: bits.matrix() };
            if (type === 34) {
                object.color = bits.colorTransform(true);
                if (flags & 0x10) {
                    this.skipFilters(bits);
                }
                if (flags & 0x20) {
                    bits.byte();
                }
            }
            // The state in which nothing happens
            if (flags & 1) {
                objects.push(object);
            }
        }
        node.add("Objects", objects.map((object) => object.id).join(", "));
        this.define(id, { type: "button", objects: objects.sort((a, b) => a.depth - b.depth) }, "Buttons");
    }

    // Returns whether any of the filters would be visible.
    skipFilters(bits) {
        const count = bits.byte();
        for (let i = 0; i < count; i++) {
            const type = bits.byte();
            if (type === 4 || type === 7) {
                bits.position += 1 + bits.bytes[bits.position] * 5 + 19;
            } else if (type === 5) {
                bits.position += 2 + bits.bytes[bits.position] * bits.bytes[bits.position + 1] * 4 + 13;
            } else {
                bits.position += { 0: 23, 1: 9, 2: 15, 3: 27, 6: 80 }[type] || 0;
            }
        }
        if (count > 0) {
            this.warn("Filters such as shadows aren't shown.");
        }
    }

    readPlacement(type, bits, node, frame) {
        const flags = bits.byte(), moreFlags = type === 70 ? bits.byte() : 0, object = { type: "place", isMove: (flags & 1) !== 0, depth: bits.ushort() };
        if (moreFlags & 8 || (moreFlags & 0x10 && flags & 2)) {
            node.add("Class", bits.string());
        }
        object.id = flags & 2 ? bits.ushort() : undefined;
        object.matrix = flags & 4 ? bits.matrix() : undefined;
        object.color = flags & 8 ? bits.colorTransform(true) : undefined;
        object.ratio = flags & 16 ? bits.ushort() : undefined;
        if (flags & 32) {
            node.add("Name", bits.string());
        }
        object.clipDepth = flags & 64 ? bits.ushort() : undefined;
        if (moreFlags & 1) {
            this.skipFilters(bits);
        }
        object.blendMode = moreFlags & 2 ? bits.byte() : undefined;
        if (moreFlags & 4) {
            bits.byte();
        }
        object.isHidden = moreFlags & 0x20 ? bits.byte() === 0 : undefined;
        node.value = (object.id === undefined ? "" : "Object " + object.id + ", ") + "depth " + object.depth;
        frame.push(object);
    }

    addSound(node, flags) {
        node.add("Format", describeEnum(flags >> 4, SWF_SOUND_FORMATS));
        node.add("Sample rate", [ 5512, 11025, 22050, 44100 ][flags >> 2 & 3] + " Hz");
        node.add("Bits per sample", flags & 2 ? 16 : 8);
        node.add("Channels", flags & 1 ? 2 : 1);
        this.warn("Sounds of the movie aren't played.");
    }

    readScenes(bits, node, timeline) {
        const readNumber = () => {
            let result = 0;
            for (let shift = 0; shift < 35; shift += 7) {
                const byte = bits.byte();
                result += (byte & 127) * 2 ** shift;
                if (byte < 128) {
                    break;
                }
            }
            return result;
        };
        const count = readNumber();
        for (let i = 0; i < Math.min(count, 200) && !bits.isAtEnd(); i++) {
            const start = readNumber(), name = bits.string();
            node.add("Scene at frame " + (start + 1), name);
            if (count > 1) {
                timeline.labels.set(start, name);
            }
        }
    }

    // Lists the instructions of ActionScript 1 and 2.
    readActions(node, data, position) {
        const names = [], end = data.length;
        let hasStop = false, count = 0, functionEnd = 0;
        while (position < end && data[position] !== 0) {
            const code = data[position], length = code >= 0x80 ? data[position + 1] | data[position + 2] << 8 : 0, start = position + (code >= 0x80 ? 3 : 1), bits = new SwfBits(data, start);
            count++;
            hasStop = hasStop || (code === 7 && position >= functionEnd);
            if (names.length < 300) {
                const item = { name: SWF_ACTIONS[code] || "Action " + toHex(code, 2), value: "" };
                if (code === 0x88) {
                    item.value = Array.from({ length: Math.min(bits.ushort(), 1000) }, () => bits.string()).join(", ");
                } else if (code === 0x83) {
                    item.value = bits.string() + " " + bits.string();
                } else if (code === 0x8C || code === 0x8B || code === 0x9B || code === 0x8E) {
                    item.value = bits.string();
                } else if (code === 0x81) {
                    item.value = String(bits.ushort() + 1);
                }
                names.push(item);
            }
            position = start + length;
            if (code === 0x9B || code === 0x8E) {
                // The size of the instructions of a function is at the end.
                functionEnd = Math.max(functionEnd, position + (data[position - 2] | data[position - 1] << 8));
            }
        }
        if (count > 0) {
            const list = node.add("Instructions", count);
            names.forEach(({ name, value }) => list.add(name, value));
            if (count > names.length) {
                list.add("...", count - names.length + " more");
            }
        }
        return { hasStop, count };
    }
}
