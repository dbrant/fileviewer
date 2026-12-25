/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 TrueType and OpenType fonts, also in the packed forms for the web:
 https://learn.microsoft.com/en-us/typography/opentype/spec/
 https://www.w3.org/TR/WOFF/ and https://www.w3.org/TR/WOFF2/
 */

const TTF_TABLES = {
    "cmap": "Characters", "head": "Header", "hhea": "Horizontal header", "hmtx": "Horizontal metrics", "maxp": "Maximum profile", "name": "Names", "OS/2": "Windows metrics", "post": "PostScript information",
    "cvt ": "Values for instructions", "fpgm": "Font program", "prep": "Program for sizes", "glyf": "Glyphs", "loca": "Locations of glyphs", "gasp": "Smoothing", "CFF ": "Compact Font Format", "CFF2": "Compact Font Format 2",
    "VORG": "Vertical origins", "EBDT": "Bitmaps", "EBLC": "Locations of bitmaps", "EBSC": "Scaling of bitmaps", "CBDT": "Color bitmaps", "CBLC": "Locations of color bitmaps", "sbix": "Bitmaps (Apple)", "COLR": "Color layers",
    "CPAL": "Color palettes", "SVG ": "SVG glyphs", "BASE": "Baselines", "GDEF": "Glyph definitions", "GPOS": "Glyph positions", "GSUB": "Glyph substitutions", "JSTF": "Justification", "MATH": "Mathematical layout",
    "DSIG": "Digital signature", "hdmx": "Horizontal device metrics", "kern": "Kerning", "LTSH": "Linear thresholds", "MERG": "Merging", "meta": "Metadata", "PCLT": "PCL 5 data", "VDMX": "Vertical device metrics",
    "vhea": "Vertical header", "vmtx": "Vertical metrics", "avar": "Axis variations", "cvar": "Variations of instruction values", "fvar": "Font variations", "gvar": "Glyph variations", "HVAR": "Horizontal metrics variations",
    "MVAR": "Metrics variations", "STAT": "Style attributes", "VVAR": "Vertical metrics variations", "FFTM": "FontForge timestamps", "feat": "Features (Apple)", "morx": "Glyph metamorphosis (Apple)", "mort": "Glyph metamorphosis (Apple)"
};
// The order of the numbers for known tables in WOFF 2
const WOFF2_TAGS = [ "cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB",
    "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill" ];
const TTF_NAMES = [ "Copyright", "Family", "Style", "Identifier", "Full name", "Version", "PostScript name", "Trademark", "Manufacturer", "Designer", "Description", "Vendor URL", "Designer URL", "License", "License URL", undefined,
    "Typographic family", "Typographic style", "Compatible full name", "Sample text", "PostScript CID name", "WWS family", "WWS style", "Light background palette", "Dark background palette", "PostScript name prefix" ];
const TTF_WEIGHTS = { 100: "Thin", 200: "Extra light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Extra bold", 900: "Black" };
const TTF_WIDTHS = [ undefined, "Ultra condensed", "Extra condensed", "Condensed", "Semi-condensed", "Normal", "Semi-expanded", "Expanded", "Extra expanded", "Ultra expanded" ];
const TTF_PLATFORMS = [ "Unicode", "Macintosh", "ISO", "Windows", "Custom" ];
const TTF_WINDOWS_ENCODINGS = [ "Symbol", "Unicode BMP", "Shift-JIS", "PRC", "Big5", "Wansung", "Johab", undefined, undefined, undefined, "Unicode" ];

const TTF_MAX_UNPACKED = 1 << 27, TTF_MAX_FONTS = 256;
const TTF_ROWS = 10, TTF_COLUMNS = 16, TTF_CELL_WIDTH = 60, TTF_CELL_HEIGHT = 76;

function parseTtf(reader) {
    const results = new ResultNode("TTF structure");
    try {
        const signature = reader.getAsciiStringAt(0, 4), fonts = [];
        if (signature === "wOFF" || signature === "wOF2") {
            reader.setFormatDetails(signature === "wOFF" ? { name: "WOFF", description: "Web Open Font Format.", extensions: [ "woff" ], wikiTitle: "Web Open Font Format", archiveTitle: "WOFF" }
                : { name: "WOFF2", description: "Web Open Font Format 2.", extensions: [ "woff2" ], wikiTitle: "Web Open Font Format", archiveTitle: "WOFF2" });
            const inner = signature === "wOFF" ? ttfReadWoff(reader, results) : ttfReadWoff2(reader, results);
            inner.forEach((tables) => fonts.push(new TtfFont(reader, tables)));
        } else if (signature === "ttcf") {
            const count = reader.uintBeAt(8);
            reader.setFormatDetails({ name: "TTC", description: "TrueType or OpenType font collection.", extensions: [ "ttc", "otc" ], wikiTitle: "TrueType#TrueType Collection" });
            results.add("Version", reader.ushortBeAt(4) + "." + reader.ushortBeAt(6));
            results.add("Fonts", count);
            for (let i = 0; i < Math.min(count, TTF_MAX_FONTS); i++) {
                fonts.push(new TtfFont(reader, ttfReadTables(reader, reader.uintBeAt(12 + i * 4))));
            }
        } else {
            fonts.push(new TtfFont(reader, ttfReadTables(reader, 0)));
            if (signature === "OTTO") {
                reader.setFormatDetails({ name: "OTF", description: "OpenType font.", extensions: [ "otf" ], wikiTitle: "OpenType" });
            }
        }
        for (const font of fonts) {
            font.addTo(fonts.length > 1 ? results.addResult(new ResultNode("Font", font.getName(4) || font.getName(1))) : results);
        }
        const pages = fonts.flatMap((font) => font.getPages());
        if (pages.length > 0) {
            reader.setContent({ type: "image", pageCount: pages.length, pageLabel: "Page", getPageName: (i) => pages[i].name, getPage: (i) => pages[i].draw() });
        }
    } catch (e) {
        reader.addWarning("Error while reading TTF: " + e);
    }
    return results;
}

// Returns the tables as { tag, reader, checksum }.
function ttfReadTables(reader, position) {
    const count = reader.ushortBeAt(position + 4), tables = [];
    for (let i = 0; i < count; i++) {
        const p = position + 12 + i * 16, offset = reader.uintBeAt(p + 8), length = reader.uintBeAt(p + 12);
        if (offset <= reader.length()) {
            tables.push({ tag: reader.getAsciiStringAt(p, 4), offset, length, reader: reader.subReader(offset, Math.min(length, reader.length() - offset)) });
        }
    }
    return tables;
}

function ttfReadWoff(reader, results) {
    const count = reader.ushortBeAt(12), tables = [];
    results.add("Type", reader.matches(4, "OTTO") ? "OpenType" : "TrueType");
    results.add("Version", reader.ushortBeAt(20) + "." + reader.ushortBeAt(22));
    results.add("Unpacked size", reader.uintBeAt(16) + " bytes");
    let total = 0;
    for (let i = 0; i < count; i++) {
        const p = 44 + i * 20, offset = reader.uintBeAt(p + 4), packedSize = reader.uintBeAt(p + 8), length = reader.uintBeAt(p + 12);
        let bytes = reader.bytesAt(offset, packedSize);
        total += length;
        if (packedSize < length && total < TTF_MAX_UNPACKED) {
            bytes = inflate(bytes, { size: length }).data;
        }
        tables.push({ tag: reader.getAsciiStringAt(p, 4), offset, length, packedSize, reader: new DataReader(bytes) });
    }
    ttfAddWoffMetadata(results, reader, 24, (bytes) => inflate(bytes, { maxSize: 1 << 24 }).data);
    return [ tables ];
}

function ttfAddWoffMetadata(results, reader, position, unpack) {
    const offset = reader.uintBeAt(position), size = reader.uintBeAt(position + 4), privateSize = reader.uintBeAt(position + 16);
    if (offset > 0 && size > 0) {
        results.add("Metadata", decodeString(unpack(reader.bytesAt(offset, size)), "utf-8"));
    }
    if (privateSize > 0) {
        results.add("Private data", privateSize + " bytes at offset " + reader.uintBeAt(position + 12));
    }
}

function ttfReadWoff2(reader, results) {
    const count = reader.ushortBeAt(12), entries = [], isCollection = reader.matches(4, "ttcf");
    results.add("Type", isCollection ? "Collection" : reader.matches(4, "OTTO") ? "OpenType" : "TrueType");
    results.add("Version", reader.ushortBeAt(24) + "." + reader.ushortBeAt(26));
    results.add("Unpacked size", reader.uintBeAt(16) + " bytes");
    results.add("Compression", "Brotli, " + reader.uintBeAt(20) + " bytes");
    let position = 48;
    const readBase128 = () => {
        let value = 0;
        for (let i = 0; i < 5; i++) {
            const byte = reader.byteAt(position++);
            value = value * 128 + (byte & 0x7F);
            if (byte < 128) {
                break;
            }
        }
        return value;
    };
    const readShort = () => {
        const byte = reader.byteAt(position++);
        if (byte === 253) {
            position += 2;
            return reader.ushortBeAt(position - 2);
        }
        return byte === 255 ? 253 + reader.byteAt(position++) : byte === 254 ? 506 + reader.byteAt(position++) : byte;
    };
    let total = 0;
    for (let i = 0; i < count; i++) {
        const flags = reader.byteAt(position++), known = flags & 63;
        position += known === 63 ? 4 : 0;
        const tag = known === 63 ? reader.getAsciiStringAt(position - 4, 4) : WOFF2_TAGS[known], length = readBase128(), isGlyphs = tag === "glyf" || tag === "loca";
        // For the glyphs, version 0 is the transformed one, and version 3 is not.
        const isTransformed = isGlyphs ? flags >> 6 === 0 : flags >> 6 !== 0, storedSize = isTransformed ? readBase128() : length;
        entries.push({ tag, length, storedSize, isTransformed, start: total });
        total += storedSize;
    }
    let fonts = [ entries ];
    if (isCollection) {
        position += 4;
        fonts = Array.from({ length: Math.min(readShort(), TTF_MAX_FONTS) }, () => {
            const tableCount = readShort();
            position += 4;
            return Array.from({ length: tableCount }, () => entries[readShort()]).filter(Boolean);
        });
    }
    if (total > TTF_MAX_UNPACKED) {
        throw new Error("The font is too large.");
    }
    const { data } = unbrotli(reader.bytesAt(position, reader.uintBeAt(20)), total), unpacked = new DataReader(data);
    for (const entry of entries) {
        entry.reader = unpacked.subReader(Math.min(entry.start, data.length), Math.max(0, Math.min(entry.storedSize, data.length - entry.start)));
    }
    ttfAddWoffMetadata(results, reader, 28, (bytes) => unbrotli(bytes, 1 << 24).data);
    return fonts;
}

/*
 The glyphs of WOFF 2, where the parts of all glyphs are in separate streams. This converts them to a normal table, with
 long offsets, and also returns the left side of each glyph.
 */
function ttfRestoreGlyphs(reader) {
    const count = reader.ushortBeAt(4), sizes = Array.from({ length: 7 }, (_, i) => reader.uintBeAt(8 + i * 4));
    let start = 36;
    const [ contours, pointCounts, flags, coordinates, composites, boxes, instructions ] = sizes.map((size) => {
        const stream = { position: start, end: start + size };
        start += size;
        return stream;
    });
    const boxFlags = boxes.position;
    boxes.position += (count + 31 >> 5) * 4;
    const read = (stream) => reader.byteAt(stream.position++);
    const readWord = (stream) => (stream.position += 2, reader.ushortBeAt(stream.position - 2));
    const readShort = (stream) => {
        const byte = read(stream);
        return byte === 253 ? readWord(stream) : byte === 255 ? 253 + read(stream) : byte === 254 ? 506 + read(stream) : byte;
    };
    const output = [], offsets = [ 0 ], lefts = [];
    const writeWord = (value) => output.push(value >> 8 & 0xFF, value & 0xFF);
    for (let i = 0; i < count; i++) {
        const contourCount = readWord(contours) << 16 >> 16, hasBox = reader.byteAt(boxFlags + (i >> 3)) >> 7 - (i & 7) & 1;
        let box = hasBox ? [ 0, 0, 0, 0 ].map(() => readWord(boxes)) : null;
        if (contourCount < 0) {
            writeWord(contourCount);
            box.forEach(writeWord);
            let more = true, hasInstructions = false;
            while (more) {
                const part = readWord(composites);
                writeWord(part);
                more = (part & 0x20) !== 0;
                hasInstructions = hasInstructions || (part & 0x100) !== 0;
                for (let size = 2 + (part & 1 ? 4 : 2) + (part & 8 ? 2 : part & 0x40 ? 4 : part & 0x80 ? 8 : 0); size > 0; size--) {
                    output.push(read(composites));
                }
            }
            if (hasInstructions) {
                instructions.position += readShort(coordinates);
            }
        } else if (contourCount > 0) {
            const ends = [], points = [];
            for (let j = 0, total = 0; j < contourCount; j++) {
                total += readShort(pointCounts);
                ends.push(total - 1);
            }
            let x = 0, y = 0;
            for (let j = 0; j <= ends[contourCount - 1]; j++) {
                const flag = read(flags), [ dx, dy ] = ttfReadTriplet(flag & 0x7F, () => read(coordinates));
                x += dx;
                y += dy;
                points.push({ x, y, dx, dy, isOn: flag < 128 });
            }
            instructions.position += readShort(coordinates);
            box = box || [ Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.x)), Math.max(...points.map((p) => p.y)) ];
            writeWord(contourCount);
            box.forEach(writeWord);
            ends.forEach(writeWord);
            writeWord(0);
            points.forEach((point) => output.push(point.isOn ? 1 : 0));
            points.forEach((point) => writeWord(point.dx));
            points.forEach((point) => writeWord(point.dy));
        }
        lefts.push(box ? box[0] << 16 >> 16 : 0);
        offsets.push(output.length);
    }
    return { reader: new DataReader(Uint8Array.from(output)), offsets, lefts };
}

function ttfReadTriplet(flag, read) {
    const sign = (bit, value) => flag & bit ? value : -value;
    if (flag < 10) {
        return [ 0, sign(1, ((flag & 14) << 7) + read()) ];
    }
    if (flag < 20) {
        return [ sign(1, ((flag - 10 & 14) << 7) + read()), 0 ];
    }
    if (flag < 84) {
        const b = flag - 20, byte = read();
        return [ sign(1, 1 + (b & 0x30) + (byte >> 4)), sign(2, 1 + ((b & 0x0C) << 2) + (byte & 15)) ];
    }
    if (flag < 120) {
        const b = flag - 84, dx = read(), dy = read();
        return [ sign(1, 1 + (Math.floor(b / 12) << 8) + dx), sign(2, 1 + ((b % 12 >> 2) << 8) + dy) ];
    }
    if (flag < 124) {
        const first = read(), second = read(), third = read();
        return [ sign(1, (first << 4) + (second >> 4)), sign(2, ((second & 15) << 8) + third) ];
    }
    const x = read() << 8 | read(), y = read() << 8 | read();
    return [ sign(1, x), sign(2, y) ];
}

class TtfFont {
    constructor(owner, tables) {
        this.owner = owner;
        this.list = tables;
        this.tables = {};
        tables.forEach((table) => this.tables[table.tag] = this.tables[table.tag] || table.reader);
        const { head, hhea, maxp } = this.tables;
        this.unitsPerEm = head && head.ushortBeAt(18) || 1000;
        this.glyphCount = maxp ? maxp.ushortBeAt(4) : 0;
        this.ascent = hhea ? hhea.shortBeAt(4) : 0;
        this.descent = hhea ? hhea.shortBeAt(6) : 0;
        this.metricCount = hhea ? hhea.ushortBeAt(34) : 0;
        this.names = this.readNames();
        this.maps = this.readMaps();
        this.glyphs = null;
    }

    warn(what, e) {
        this.owner.addWarning("Error while reading the " + what + " of the font: " + e);
    }

    readNames() {
        const table = this.tables.name, names = [];
        if (!table) {
            return names;
        }
        const count = table.ushortBeAt(2), start = table.ushortBeAt(4);
        for (let i = 0; i < count && 6 + i * 12 < table.length(); i++) {
            const p = 6 + i * 12, platform = table.ushortBeAt(p), encoding = table.ushortBeAt(p + 2), language = table.ushortBeAt(p + 4), id = table.ushortBeAt(p + 6);
            const length = Math.min(table.ushortBeAt(p + 8), 1 << 14), offset = start + table.ushortBeAt(p + 10);
            const text = table.getStringAt(offset, length, platform === 1 ? "macintosh" : "utf-16be");
            names.push({ platform, encoding, language, id, text });
        }
        return names;
    }

    // Prefers English names.
    getName(id) {
        const list = this.names.filter((name) => name.id === id && name.text);
        const found = list.find((name) => name.platform === 3 && name.language === 0x409) || list.find((name) => name.platform === 1 && name.language === 0) || list.find((name) => name.platform !== 1) || list[0];
        return found ? found.text : "";
    }

    readMaps() {
        const table = this.tables.cmap, maps = [];
        for (let i = 0; table && i < table.ushortBeAt(2) && i < 100; i++) {
            const p = 4 + i * 8, position = table.uintBeAt(p + 4);
            maps.push({ platform: table.ushortBeAt(p), encoding: table.ushortBeAt(p + 2), format: table.ushortBeAt(position), position });
        }
        return maps;
    }

    // Returns the best list of characters, as an array of [ code, glyph ].
    getCharacters() {
        const rank = ({ platform, encoding, format }) => format === 14 ? 0 : platform === 3 && encoding === 10 ? 6 : platform === 0 && encoding >= 4 ? 5 : platform === 3 && encoding === 1 ? 4 : platform === 0 ? 3 : platform === 3 ? 2 : 1;
        const map = this.maps.slice().sort((a, b) => rank(b) - rank(a))[0];
        this.isSymbolic = !!map && map.platform === 3 && map.encoding === 0;
        this.isMacintosh = !!map && map.platform === 1;
        return map ? ttfReadCharacterMap(this.tables.cmap, map.position, map.format, this.glyphCount) : [];
    }

    loadGlyphs() {
        if (this.glyphs) {
            return this.glyphs;
        }
        const { glyf, loca, head, hmtx } = this.tables, cff = this.tables["CFF "], entry = this.list.find((table) => table.tag === "glyf");
        this.advances = [];
        const metrics = this.list.find((table) => table.tag === "hmtx"), start = metrics && metrics.isTransformed ? 1 : 0, step = metrics && metrics.isTransformed ? 2 : 4;
        for (let i = 0; hmtx && i < this.metricCount && i < 65536; i++) {
            this.advances.push(hmtx.ushortBeAt(start + i * step));
        }
        if (cff) {
            this.glyphs = new CffFont(cff);
            this.glyphCount = this.glyphCount || this.glyphs.count;
        } else if (glyf && entry.isTransformed) {
            const restored = ttfRestoreGlyphs(glyf);
            this.glyphs = new TrueTypeGlyphs(restored.reader, restored.offsets);
        } else if (glyf && loca && head) {
            const isLong = head.ushortBeAt(50) === 1, offsets = [];
            for (let i = 0; i <= this.glyphCount; i++) {
                offsets.push(isLong ? loca.uintBeAt(i * 4) : loca.ushortBeAt(i * 2) * 2);
            }
            this.glyphs = new TrueTypeGlyphs(glyf, offsets);
        }
        return this.glyphs;
    }

    getAdvance(index) {
        const { advances } = this;
        return advances.length > 0 ? advances[Math.min(index, advances.length - 1)] : this.unitsPerEm / 2;
    }

    addTo(node) {
        const names = [ 1, 2, 16, 17, 5, 0, 7, 8, 9, 10, 13, 14, 19 ];
        names.forEach((id) => this.getName(id) && node.add(TTF_NAMES[id], this.getName(id)));
        const { head } = this.tables;
        if (head) {
            node.add("Created", ttfFormatDate(head, 20));
            node.add("Modified", ttfFormatDate(head, 28));
            node.add("Units per em", this.unitsPerEm);
            node.add("Bounding box", [ 36, 38, 40, 42 ].map((p) => head.shortBeAt(p)).join(", "));
        }
        node.add("Glyphs", this.glyphCount);
        node.add("Outlines", this.tables["CFF "] || this.tables.CFF2 ? "Compact Font Format (cubic)" : this.tables.glyf ? "TrueType (quadratic)" : "None");
        const parts = [ [ "metrics", () => this.addMetrics(node) ], [ "characters", () => this.addCharacterMaps(node) ], [ "variations", () => this.addVariations(node) ], [ "features", () => this.addFeatures(node) ],
            [ "bitmaps", () => this.addBitmaps(node) ], [ "names", () => this.addNames(node) ] ];
        for (const [ what, add ] of parts) {
            try {
                add();
            } catch (e) {
                this.warn(what, e);
            }
        }
        const tables = node.add("Tables", this.list.length);
        for (const { tag, offset, length, packedSize, storedSize } of this.list) {
            const packed = packedSize < length ? packedSize : storedSize < length ? storedSize : 0;
            tables.add(tag.trim(), (TTF_TABLES[tag] ? TTF_TABLES[tag] + ", " : "") + length + " bytes" + (packed ? ", stored as " + packed : "") + (offset === undefined ? "" : " at offset " + offset));
        }
    }

    addMetrics(node) {
        const os2 = this.tables["OS/2"], { post } = this.tables;
        if (this.tables.hhea) {
            node.add("Ascent and descent", this.ascent + ", " + this.descent + ", with a line gap of " + this.tables.hhea.shortBeAt(8));
        }
        if (os2) {
            const embedding = os2.ushortBeAt(8), panose = Array.from(os2.bytesAt(32, 10));
            node.add("Weight", describeEnum(os2.ushortBeAt(4), TTF_WEIGHTS));
            node.add("Width", describeEnum(os2.ushortBeAt(6), TTF_WIDTHS));
            node.add("Embedding", [ embedding & 2 ? "Not allowed" : embedding & 8 ? "Allowed, also for editing" : embedding & 4 ? "For viewing and printing" : "Allowed", embedding & 0x100 ? "without subsets" : "", embedding & 0x200 ? "only bitmaps" : "" ].filter(Boolean).join(", "));
            if (panose.some((value) => value > 0)) {
                node.add("Panose", panose.join(" "));
            }
            node.add("Vendor", os2.getAsciiStringAt(58, 4).trim());
            const style = os2.ushortBeAt(62);
            node.add("Style flags", describeFlags(style, { 1: "Italic", 2: "Underscore", 4: "Negative", 8: "Outlined", 0x10: "Strikeout", 0x20: "Bold", 0x40: "Regular", 0x80: "Use typographic metrics", 0x200: "Oblique" }));
        }
        if (post) {
            const angle = post.intBeAt(4) / 65536;
            if (angle !== 0) {
                node.add("Italic angle", formatNumber(angle, 2) + "°");
            }
            node.add("Monospaced", post.uintBeAt(12) ? "Yes" : "No");
        }
    }

    addCharacterMaps(node) {
        const list = node.add("Character maps", this.maps.length);
        for (const { platform, encoding, format, position } of this.maps) {
            const child = list.add(TTF_PLATFORMS[platform] || "Platform " + platform, (platform === 3 && TTF_WINDOWS_ENCODINGS[encoding] || "Encoding " + encoding) + ", format " + format);
            if (format !== 14) {
                child.add("Characters", ttfReadCharacterMap(this.tables.cmap, position, format, this.glyphCount).length);
            }
        }
    }

    addVariations(node) {
        const { fvar } = this.tables;
        if (!fvar) {
            return;
        }
        const start = fvar.ushortBeAt(4), count = fvar.ushortBeAt(8), size = fvar.ushortBeAt(10), instanceCount = fvar.ushortBeAt(12), instanceSize = fvar.ushortBeAt(14), axes = node.add("Axes", count);
        for (let i = 0; i < Math.min(count, 100); i++) {
            const p = start + i * size, [ min, value, max ] = [ 4, 8, 12 ].map((o) => formatNumber(fvar.intBeAt(p + o) / 65536, 2));
            axes.add(this.getName(fvar.ushortBeAt(p + 18)) || fvar.getAsciiStringAt(p, 4), fvar.getAsciiStringAt(p, 4) + ", from " + min + " to " + max + ", normally " + value);
        }
        const instances = node.add("Named instances", instanceCount);
        for (let i = 0; i < Math.min(instanceCount, 100); i++) {
            const p = start + count * size + i * instanceSize;
            instances.add(this.getName(fvar.ushortBeAt(p)) || String(i + 1), Array.from({ length: count }, (_, j) => formatNumber(fvar.intBeAt(p + 4 + j * 4) / 65536, 2)).join(", "));
        }
    }

    addFeatures(node) {
        for (const tag of [ "GSUB", "GPOS" ]) {
            const table = this.tables[tag];
            if (!table) {
                continue;
            }
            const readTags = (start) => Array.from({ length: Math.min(table.ushortBeAt(start), 1000) }, (_, i) => table.getAsciiStringAt(start + 2 + i * 6, 4).trim());
            const child = node.add(TTF_TABLES[tag]);
            child.add("Scripts", [ ...new Set(readTags(table.ushortBeAt(4))) ].join(", "));
            child.add("Features", [ ...new Set(readTags(table.ushortBeAt(6))) ].join(", "));
        }
    }

    addBitmaps(node) {
        const table = this.tables.EBLC || this.tables.CBLC;
        if (table) {
            const count = table.uintBeAt(4), list = node.add("Sizes with bitmaps", count);
            addLimited(list, count, (i) => {
                const p = 8 + i * 48;
                list.add(table.byteAt(p + 44) + " × " + table.byteAt(p + 45) + " pixels", "Glyphs " + table.ushortBeAt(p + 40) + " to " + table.ushortBeAt(p + 42) + ", " + table.byteAt(p + 46) + " bits per pixel");
            }, 100);
        }
        const palettes = this.tables.CPAL;
        if (palettes) {
            node.add("Color palettes", palettes.ushortBeAt(4) + ", with " + palettes.ushortBeAt(2) + " colors");
        }
    }

    addNames(node) {
        const list = node.add("All names", this.names.length);
        addLimited(list, this.names.length, (i) => {
            const { platform, language, id, text } = this.names[i];
            list.add(TTF_NAMES[id] || "Name " + id, text).add("Language", (TTF_PLATFORMS[platform] || "Platform " + platform) + ", " + toHex(language, 4));
        }, 500);
    }

    // The first page has samples, and the others have a table of all glyphs.
    getPages() {
        try {
            if (!this.loadGlyphs()) {
                this.owner.addWarning(this.tables.CFF2 ? "The outlines of this type of font (CFF2) aren't supported." : "This font has no outlines.");
                return [];
            }
        } catch (e) {
            this.warn("glyphs", e);
            return [];
        }
        const characters = this.getCharacters(), used = new Set(characters.map(([ , glyph ]) => glyph)), entries = characters.map(([ code, glyph ]) => ({ code, glyph }));
        for (let i = 0; i < this.glyphCount; i++) {
            if (!used.has(i)) {
                entries.push({ code: null, glyph: i });
            }
        }
        const size = TTF_ROWS * TTF_COLUMNS, name = this.getName(4) || this.getName(1) || "Font", pages = [ { name: name + ": sample", draw: () => this.drawSample(name, characters) } ];
        const describe = ({ code, glyph }) => code === null ? "glyph " + glyph : this.formatCode(code);
        for (let start = 0; start < entries.length; start += size) {
            const part = entries.slice(start, start + size);
            pages.push({ name: name + ": " + describe(part[0]) + " to " + describe(part[part.length - 1]), draw: () => this.drawTable(part) });
        }
        return pages;
    }

    formatCode(code) {
        return this.isSymbolic || this.isMacintosh ? toHex(code, 2) : "U+" + code.toString(16).toUpperCase().padStart(4, "0");
    }

    getGlyphPath(index, scale, x, y) {
        try {
            return glyphToSvg(transformGlyph(this.glyphs.getPath(index), [ scale, 0, 0, -scale, x, y ]));
        } catch (e) {
            if (!this.hasBadGlyphs) {
                this.hasBadGlyphs = true;
                this.warn("glyphs", e);
            }
            return "";
        }
    }

    drawSample(name, characters) {
        const map = new Map(characters), elements = [], width = 1000, margin = 30;
        const getGlyphs = (text) => Array.from(text, (character) => map.get(character.codePointAt(0)) || map.get(0xF000 + character.codePointAt(0)) || 0);
        const isReadable = (text) => getGlyphs(text).every((glyph, i) => glyph > 0 || text[i] === " ");
        const height = Math.max(this.unitsPerEm * 0.8, this.ascent - this.descent) / this.unitsPerEm, ascent = Math.max(this.unitsPerEm * 0.7, this.ascent) / this.unitsPerEm;
        let y = 20;
        const label = (text) => {
            elements.push("<text x=\"" + margin + "\" y=\"" + (y + 12) + "\" font-family=\"sans-serif\" font-size=\"12\" fill=\"#777\">" + ttfEscape(text) + "</text>");
            y += 20;
        };
        const addLine = (glyphs, size) => {
            const scale = size / this.unitsPerEm;
            let x = margin, path = "";
            for (const glyph of glyphs) {
                const advance = this.getAdvance(glyph) * scale;
                if (x + advance > width - margin && x > margin) {
                    break;
                }
                path += this.getGlyphPath(glyph, scale, x, y + ascent * size);
                x += advance;
            }
            elements.push("<path d=\"" + path + "\"/>");
            y += height * size * 1.15;
        };
        const alphabets = [ "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz", "1234567890.:,;'\"(!?)+-*/=" ], isLatin = !this.isSymbolic && isReadable("ABCabcxyz");
        let sentence = getGlyphs("The quick brown fox jumps over the lazy dog. 1234567890");
        if (isLatin) {
            label(name);
            alphabets.forEach((text) => addLine(getGlyphs(text), 36));
        } else {
            label(name);
            const visible = characters.filter(([ code, glyph ]) => glyph > 0 && (this.isSymbolic ? (code & 0xFF) > 0x20 : code > 0xFF)), list = (visible.length > 20 ? visible : characters).map(([ , glyph ]) => glyph);
            const glyphs = list.length > 0 ? list : Array.from({ length: Math.min(200, this.glyphCount) }, (_, i) => i);
            for (let i = 0; i < 3; i++) {
                addLine(glyphs.slice(i * 26, i * 26 + 26), 36);
            }
            const sample = this.getName(19);
            sentence = sample && isReadable(sample) ? getGlyphs(sample) : glyphs.slice(0, 40);
        }
        for (const size of [ 12, 18, 24, 36, 48, 60, 72 ]) {
            y += 8;
            label(String(size));
            addLine(sentence, size);
        }
        return ttfMakeSvg(width, y + 20, elements);
    }

    drawTable(entries) {
        const elements = [], width = TTF_COLUMNS * TTF_CELL_WIDTH, rows = Math.ceil(entries.length / TTF_COLUMNS);
        const total = Math.max(this.ascent - this.descent, this.unitsPerEm), scale = 44 / total, baseline = 6 + (this.ascent + (total - this.ascent + this.descent) / 2) * scale;
        let grid = "", labels = "";
        entries.forEach(({ code, glyph }, i) => {
            const x = i % TTF_COLUMNS * TTF_CELL_WIDTH, y = Math.floor(i / TTF_COLUMNS) * TTF_CELL_HEIGHT, path = this.getGlyphPath(glyph, scale, x + (TTF_CELL_WIDTH - this.getAdvance(glyph) * scale) / 2, y + baseline);
            grid += "M" + x + " " + y + "h" + TTF_CELL_WIDTH + "v" + TTF_CELL_HEIGHT + "h-" + TTF_CELL_WIDTH + "z";
            labels += "<text x=\"" + (x + TTF_CELL_WIDTH / 2) + "\" y=\"" + (y + TTF_CELL_HEIGHT - 6) + "\">" + (code === null ? "#" + glyph : this.formatCode(code)) + "</text>";
            if (path) {
                elements.push("<path d=\"" + path + "\"/>");
            }
        });
        elements.push("<path d=\"" + grid + "\" fill=\"none\" stroke=\"#ddd\"/>", "<g font-family=\"sans-serif\" font-size=\"10\" text-anchor=\"middle\" fill=\"#777\">" + labels + "</g>");
        return ttfMakeSvg(width, rows * TTF_CELL_HEIGHT, elements);
    }
}

// Returns a list of [ code, glyph ].
function ttfReadCharacterMap(table, position, format, glyphCount) {
    const result = [], add = (code, glyph) => {
        if (glyph > 0 && glyph < glyphCount && result.length < 0x20000) {
            result.push([ code, glyph ]);
        }
    };
    if (format === 0) {
        for (let i = 0; i < 256; i++) {
            add(i, table.byteAt(position + 6 + i));
        }
    } else if (format === 4) {
        const count = table.ushortBeAt(position + 6) / 2, ends = position + 14, starts = ends + count * 2 + 2, deltas = starts + count * 2, offsets = deltas + count * 2;
        for (let i = 0; i < count; i++) {
            const first = table.ushortBeAt(starts + i * 2), last = table.ushortBeAt(ends + i * 2), delta = table.ushortBeAt(deltas + i * 2), offset = table.ushortBeAt(offsets + i * 2);
            for (let code = first; code <= last && code < 0xFFFF; code++) {
                const p = offsets + i * 2 + offset + (code - first) * 2, glyph = offset === 0 ? code : p + 2 <= table.length() ? table.ushortBeAt(p) : 0;
                add(code, offset !== 0 && glyph === 0 ? 0 : glyph + delta & 0xFFFF);
            }
        }
    } else if (format === 6) {
        const first = table.ushortBeAt(position + 6), count = table.ushortBeAt(position + 8);
        for (let i = 0; i < count && position + 12 + i * 2 <= table.length(); i++) {
            add(first + i, table.ushortBeAt(position + 10 + i * 2));
        }
    } else if (format === 12 || format === 13) {
        const count = table.uintBeAt(position + 12);
        for (let i = 0; i < count && position + 28 + i * 12 <= table.length(); i++) {
            const p = position + 16 + i * 12, first = table.uintBeAt(p), last = Math.min(table.uintBeAt(p + 4), 0x10FFFF), glyph = table.uintBeAt(p + 8);
            for (let code = first; code <= last && result.length < 0x20000; code++) {
                add(code, format === 12 ? glyph + code - first : glyph);
            }
        }
    }
    return result;
}

// Seconds since 1904
function ttfFormatDate(reader, position) {
    const seconds = reader.uintBeAt(position) * 0x100000000 + reader.uintBeAt(position + 4);
    return seconds > 0 && seconds < 1e11 ? formatDate((seconds - 2082844800) * 1000) : "Unknown";
}

function ttfEscape(text) {
    return text.replace(/[\0-\x1F\uFFFE\uFFFF]/g, " ").replace(/[&<>]/g, (character) => "&#" + character.charCodeAt(0) + ";");
}

function ttfMakeSvg(width, height, elements) {
    return new Blob([ "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + width + "\" height=\"" + Math.ceil(height) + "\" viewBox=\"0 0 " + width + " " + Math.ceil(height) + "\"><rect width=\"100%\" height=\"100%\" fill=\"#fff\"/>\n",
        elements.join("\n"), "</svg>" ], { type: "image/svg+xml" });
}
