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

const FITS_BLOCK_SIZE = 2880;
const FITS_CARD_SIZE = 80;
const FITS_MAX_CARDS = 100000;
const FITS_MAX_UNITS = 10000;
const FITS_MAX_PAGES = 100000;
const FITS_MAX_AXES = 999;
const FITS_MAX_COLUMNS = 999;
const FITS_MAX_PIXELS = 1 << 28;

// The range of values to display is between these percentiles.
const FITS_LOW_PERCENTILE = 0.25;
const FITS_HIGH_PERCENTILE = 99.75;
// With more values than this, the percentiles are estimated.
const FITS_MAX_SAMPLES = 1 << 22;

// Type codes of table columns
const FITS_TYPE_NAMES = {
    L: "logical", X: "bit", B: "8-bit integer", I: "16-bit integer", J: "32-bit integer", K: "64-bit integer", A: "character",
    E: "32-bit floating point", D: "64-bit floating point", C: "64-bit complex", M: "128-bit complex", P: "array", Q: "array (64-bit)"
};
const FITS_TYPE_SIZES = { L: 1, X: 1, B: 1, I: 2, J: 4, K: 8, A: 1, E: 4, D: 8, C: 8, M: 16, P: 8, Q: 16 };
const FITS_TEXT_TYPE_NAMES = { A: "text", I: "integer", F: "decimal number", E: "decimal number with exponent", D: "decimal number with exponent" };

// Names and column types of the values of BITPIX
const FITS_ELEMENT_TYPES = {
    "8": [ "8-bit unsigned integer", "B" ], "16": [ "16-bit integer", "I" ], "32": [ "32-bit integer", "J" ], "64": [ "64-bit integer", "K" ],
    "-32": [ "32-bit floating point", "E" ], "-64": [ "64-bit floating point", "D" ]
};

const FITS_COMPRESSION_NAMES = {
    RICE_1: "Rice", RICE_ONE: "Rice", GZIP_1: "GZIP", GZIP_2: "GZIP with shuffled bytes", PLIO_1: "IRAF pixel list", HCOMPRESS_1: "HCOMPRESS", NOCOMPRESS: "none"
};

function parseFits(reader) {
    const results = new ResultNode("FITS structure");
    try {
        const units = [];
        let offset = 0;
        while (offset < reader.length() && units.length < FITS_MAX_UNITS) {
            const unit = FitsUnit.read(reader, offset, units.length);
            if (!unit) {
                break;
            }
            units.push(unit);
            unit.describe(results);
            offset = unit.endOffset;
        }
        if (offset < reader.length()) {
            results.add("Unknown data", (reader.length() - offset) + " bytes, at offset " + offset);
        }

        const pages = fitsFindPages(units);
        if (pages.length > 0) {
            reader.setContent({
                type: "bitmap",
                pageLabel: "Image",
                pageCount: pages.length,
                getPage: (i) => fitsRenderPage(reader, pages[i]),
                getPageName: (i) => pages[i].unit.getPlaneName(pages[i].plane, units)
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading FITS: " + e);
    }
    return results;
}

// Every plane of an image is a page, except that three planes are taken to be red, green, and blue.
function fitsFindPages(units) {
    const pages = [];
    units.forEach((unit) => {
        if (!unit.isImage || unit.axes.length < 2 || !unit.axes.every((size) => size > 0)) {
            return;
        }
        if (unit.axes[0] * unit.axes[1] > FITS_MAX_PIXELS) {
            unit.reader.addWarning("An image is too large to display.");
            return;
        }
        if (unit.isRgb()) {
            pages.push({ unit, plane: 0, planeCount: 3 });
            return;
        }
        for (let plane = 0; plane < unit.getPlaneCount() && pages.length < FITS_MAX_PAGES; plane++) {
            pages.push({ unit, plane, planeCount: 1 });
        }
    });
    return pages;
}

// A header, which consists of lines ("cards") with a keyword, a value, and a comment, and the data
// that follows it.
class FitsUnit {

    // Returns null if there is no valid header.
    static read(reader, offset, index) {
        if (!reader.matches(offset, index === 0 ? "SIMPLE" : "XTENSION")) {
            return null;
        }
        return new FitsUnit(reader, offset, index);
    }

    constructor(reader, offset, index) {
        this.reader = reader;
        this.offset = offset;
        this.index = index;
        this.readHeader();

        this.bitpix = this.getNumber("BITPIX", 0);
        this.axes = this.getAxes("NAXIS");
        this.extensionType = index === 0 ? "" : this.getString("XTENSION");
        this.isTable = [ "BINTABLE", "A3DTABLE", "TABLE" ].includes(this.extensionType);

        // In "random groups" data, the first axis is 0, and doesn't count.
        this.isGroups = index === 0 && this.getString("GROUPS") === "T" && this.axes[0] === 0;
        const sizes = this.isGroups ? this.axes.slice(1) : this.axes;
        let count = sizes.length === 0 ? 0 : sizes.reduce((product, size) => product * size, 1);
        if (index > 0 || this.isGroups) {
            count = this.getNumber("GCOUNT", 1) * (this.getNumber("PCOUNT", 0) + count);
        }
        this.dataSize = Math.max(0, Math.ceil(count * Math.abs(this.bitpix) / 8)) || 0;
        this.endOffset = this.dataOffset + Math.ceil(this.dataSize / FITS_BLOCK_SIZE) * FITS_BLOCK_SIZE;
        if (this.dataOffset + this.dataSize > reader.length()) {
            reader.addWarning("The file is truncated.");
        }

        this.isImage = !this.isGroups && (index === 0 || this.extensionType === "IMAGE" || this.extensionType === "IUEIMAGE");
        // A compressed image is stored in a table.
        this.isCompressed = this.extensionType === "BINTABLE" && this.getString("ZIMAGE") === "T";
        if (this.isCompressed) {
            this.isImage = true;
            this.bitpix = this.getNumber("ZBITPIX", 0);
            this.axes = this.getAxes("ZNAXIS");
        }
        if (this.isImage && !FITS_ELEMENT_TYPES[this.bitpix]) {
            reader.addWarning("Invalid number of bits per value: " + this.bitpix);
            this.isImage = false;
        }
    }

    readHeader() {
        const { reader } = this;
        this.cards = [];
        this.values = new Map();
        let position = this.offset, isComplete = false;
        for (let count = 0; !isComplete && count < FITS_MAX_CARDS; count++, position += FITS_CARD_SIZE) {
            const bytes = reader.bytesAt(position, FITS_CARD_SIZE);
            if (bytes.length < FITS_CARD_SIZE) {
                break;
            }
            const text = String.fromCharCode.apply(null, bytes).replace(/\0/g, " ");
            const keyword = text.substring(0, 8).trimEnd();
            if (keyword === "END") {
                isComplete = true;
            } else {
                this.addCard(keyword, text);
            }
        }
        if (!isComplete) {
            reader.addWarning("The file is damaged. A header has no end.");
        }
        this.dataOffset = this.offset + Math.ceil((position - this.offset) / FITS_BLOCK_SIZE) * FITS_BLOCK_SIZE;
    }

    addCard(keyword, text) {
        const last = this.cards[this.cards.length - 1];
        // The convention for longer keywords
        const long = keyword === "HIERARCH" && /^HIERARCH +([^=]*[^= ]) *=/.exec(text);
        if (long || (keyword && text[8] === "=")) {
            const { value, comment } = this.parseValue(text.substring(long ? long[0].length : 10));
            const card = { keyword: long ? long[1] : keyword, value, comment };
            this.cards.push(card);
            if (!this.values.has(card.keyword)) {
                this.values.set(card.keyword, card);
            }
        } else if (keyword === "CONTINUE" && last && last.value !== undefined && last.value.endsWith("&")) {
            const { value, comment } = this.parseValue(text.substring(8));
            last.value = last.value.slice(0, -1) + value;
            last.comment = (last.comment + " " + comment).trim();
        } else if (text.trim()) {
            // Text without a value, such as COMMENT and HISTORY, often has many lines.
            const line = text.substring(8).trimEnd();
            if (last && last.keyword === keyword && last.value === undefined) {
                last.lines.push(line);
            } else {
                this.cards.push({ keyword, lines: [ line ] });
            }
        }
    }

    // Splits the text into the value and the comment. Strings are in quotes, which are doubled if
    // they're part of the string.
    parseValue(text) {
        const match = /^ *'((?:[^']|'')*)'?/.exec(text);
        const slash = text.indexOf("/", match ? match[0].length : 0);
        const value = match ? match[1].replace(/''/g, "'").trimEnd() : (slash >= 0 ? text.substring(0, slash) : text).trim();
        return { value, comment: slash >= 0 ? text.substring(slash + 1).trim() : "" };
    }

    has(keyword) {
        return this.values.has(keyword);
    }

    getString(keyword, defaultValue) {
        const card = this.values.get(keyword);
        return card ? card.value.trim() : defaultValue || "";
    }

    getNumber(keyword, defaultValue) {
        const text = this.getString(keyword).replace(/d/i, "E");
        const value = Number(text);
        return text === "" || isNaN(value) ? defaultValue : value;
    }

    getComment(keyword) {
        const card = this.values.get(keyword);
        return card ? card.comment : "";
    }

    getAxes(keyword) {
        const count = Math.max(0, Math.min(FITS_MAX_AXES, Math.trunc(this.getNumber(keyword, 0))));
        return Array.from({ length: count }, (_, i) => Math.max(0, Math.trunc(this.getNumber(keyword + (i + 1), 0))));
    }

    getPlaneCount() {
        return this.axes.slice(2).reduce((product, size) => product * size, 1);
    }

    isRgb() {
        return this.axes[2] === 3 && this.getPlaneCount() === 3;
    }

    // Size of the tiles of a compressed image along each axis. The default is one row.
    getTileSizes() {
        return this.axes.map((size, i) => Math.max(1, Math.trunc(this.getNumber("ZTILE" + (i + 1), i === 0 ? size : 1))));
    }

    // Returns the columns of a table. In a binary table, the type can be followed by the type of
    // the elements of an array of variable length.
    getColumns() {
        const count = Math.max(0, Math.min(FITS_MAX_COLUMNS, this.getNumber("TFIELDS", 0)));
        const columns = [];
        for (let i = 1, offset = 0; i <= count; i++) {
            const format = this.getString("TFORM" + i).toUpperCase();
            const match = /^(\d*)([A-Z])([A-Z]?)/.exec(format) || [ "", "", "", "" ];
            const column = { index: i, name: this.getString("TTYPE" + i), format, offset, count: match[1] === "" ? 1 : Number(match[1]), type: match[2], arrayType: match[3] };
            offset += column.type === "X" ? Math.ceil(column.count / 8) : column.count * (FITS_TYPE_SIZES[column.type] || 0);
            columns.push(column);
        }
        return columns;
    }

    getName() {
        return this.getString("EXTNAME") || this.getString("HDUNAME");
    }

    // Describes one plane of the image, if there is something to tell apart from its number.
    getPlaneName(plane, units) {
        const parts = [];
        const others = units.filter((unit) => unit.isImage && unit.axes.length >= 2 && unit.getName() === this.getName());
        const name = this.getName();
        if (name) {
            parts.push(name);
        }
        if (others.length > 1) {
            parts.push(this.has("EXTVER") ? "version " + this.getString("EXTVER") : this.index === 0 ? "primary" : "extension " + this.index);
        }
        if (this.isRgb()) {
            return parts.join(", ");
        }
        for (let i = 2, rest = plane; i < this.axes.length; i++) {
            const size = this.axes[i], coordinate = rest % size;
            rest = Math.floor(rest / size);
            if (size === 1) {
                continue;
            }
            const axis = this.getString("CTYPE" + (i + 1)), step = this.getNumber("CDELT" + (i + 1), 0);
            if (axis && step) {
                const value = this.getNumber("CRVAL" + (i + 1), 0) + (coordinate + 1 - this.getNumber("CRPIX" + (i + 1), 0)) * step;
                parts.push(axis + " " + Number(value.toPrecision(7)) + " " + this.getString("CUNIT" + (i + 1)));
            } else if (parts.length > 0 || this.axes.length > 3) {
                parts.push("plane " + (coordinate + 1) + " of " + size);
            }
        }
        return parts.map((part) => part.trim()).join(", ");
    }

    describe(results) {
        const kind = this.isCompressed ? "Compressed image" : this.isGroups ? "Random groups" : this.index === 0 ? "Primary data"
            : this.isImage ? "Image" : this.getString("ZTABLE") === "T" ? "Compressed table" : this.extensionType === "TABLE" ? "Text table" : this.isTable ? "Binary table"
            : "Extension of type " + (this.extensionType || "(unknown)");
        const node = results.add(kind, this.getName());
        node.add("Offset", this.offset);
        node.add("Data", this.dataSize > 0 ? this.dataSize + " bytes, at offset " + this.dataOffset : "None");
        if (this.isTable && !this.isCompressed) {
            node.add("Rows", this.axes[1] || 0);
            node.add("Row size", (this.axes[0] || 0) + " bytes");
            if (this.getNumber("PCOUNT", 0) > 0) {
                node.add("Additional data (heap)", this.getNumber("PCOUNT", 0) + " bytes");
            }
        } else if (this.axes.length > 0) {
            node.add("Dimensions", this.axes.join(" × "));
            this.describeElements(node);
        }
        if (this.isCompressed) {
            this.describeCompression(node);
        }
        if (this.isTable) {
            this.describeColumns(node);
        }

        const header = node.add("Header", this.cards.length + " entries, " + (this.dataOffset - this.offset) + " bytes");
        this.cards.forEach(({ keyword, value, comment, lines }) => {
            header.add(keyword || "(no keyword)", lines ? lines.join("\n") : value + (comment ? " / " + comment : ""));
        });
    }

    describeElements(node) {
        const zero = this.getNumber("BZERO", 0), scale = this.getNumber("BSCALE", 1);
        // There are no types for these, so they're stored with an offset.
        const isUnsigned = scale === 1 && this.bitpix > 8 && zero === Math.pow(2, this.bitpix - 1);
        const isSigned = scale === 1 && this.bitpix === 8 && zero === -128;
        const [ name ] = FITS_ELEMENT_TYPES[this.bitpix] || [ "Unknown (" + this.bitpix + ")" ];
        node.add("Type of values", isUnsigned ? name.replace("integer", "unsigned integer") : isSigned ? "8-bit integer" : name);
        if (!isUnsigned && !isSigned && (zero !== 0 || scale !== 1)) {
            node.add("Physical value", "value × " + scale + " + " + zero);
        }
        if (this.getString("BUNIT")) {
            node.add("Unit", this.getString("BUNIT"));
        }
    }

    describeCompression(node) {
        const algorithm = this.getString("ZCMPTYPE").toUpperCase(), name = FITS_COMPRESSION_NAMES[algorithm];
        const child = node.add("Compression", name ? name + " (" + algorithm + ")" : algorithm || "Unknown");
        child.add("Tile size", this.getTileSizes().join(" × "));
        child.add("Tiles", this.getNumber("NAXIS2", 0));
        for (let i = 1; this.has("ZNAME" + i); i++) {
            child.add("Parameter " + this.getString("ZNAME" + i), this.getString("ZVAL" + i));
        }
        if (this.bitpix < 0) {
            child.add("Quantization", this.getString("ZQUANTIZ") || "Not specified");
        }
        const size = this.getPlaneCount() * (this.axes[0] || 0) * (this.axes[1] || 0) * Math.abs(this.bitpix) / 8;
        if (size > 0 && this.dataSize > 0) {
            child.add("Compression ratio", formatNumber(size / this.dataSize, 2) + ":1");
        }
    }

    describeColumns(node) {
        const columns = this.getColumns();
        const child = node.add("Columns", columns.length);
        columns.forEach((column) => {
            const get = (keyword) => this.getString(keyword + column.index);
            const parts = [ this.extensionType === "TABLE" ? this.describeTextType(column) : this.describeType(column) ];
            if (get("TUNIT")) {
                parts.push("unit: " + get("TUNIT"));
            }
            if (get("TDIM")) {
                parts.push("dimensions: " + get("TDIM"));
            }
            if (this.getNumber("TSCAL" + column.index, 1) !== 1 || this.getNumber("TZERO" + column.index, 0) !== 0) {
                parts.push("scale: " + (get("TSCAL") || 1) + ", offset: " + (get("TZERO") || 0));
            }
            if (get("TNULL")) {
                parts.push("undefined if " + get("TNULL"));
            }
            const comment = this.getComment("TTYPE" + column.index);
            child.add(column.name || "Column " + column.index, parts.join(", ") + (comment ? " / " + comment : ""));
        });
    }

    describeType({ format, count, type, arrayType }) {
        const name = FITS_TYPE_NAMES[type];
        if (!name) {
            return "Unknown type (" + format + ")";
        }
        if (type === "P" || type === "Q") {
            return "Array of variable length, " + (FITS_TYPE_NAMES[arrayType] || "unknown type");
        }
        if (type === "A") {
            return "text, " + count + (count === 1 ? " character" : " characters");
        }
        return (count === 1 ? "" : count + " × ") + name;
    }

    describeTextType({ format, index }) {
        const width = parseInt(format.substring(1), 10);
        return (FITS_TEXT_TYPE_NAMES[format[0]] || "unknown type") + (width > 0 ? ", " + width + (width === 1 ? " character" : " characters") : "")
            + " at position " + this.getNumber("TBCOL" + index, 1);
    }

    // Returns the physical values of a plane as a Float32Array, in which undefined ones are NaN.
    readPlane(plane) {
        const { reader, bitpix } = this;
        if (this.isCompressed) {
            return fitsReadCompressedPlane(reader, this, plane);
        }
        const count = this.axes[0] * this.axes[1], size = Math.abs(bitpix) / 8;
        const bytes = reader.bytesAt(this.dataOffset + plane * count * size, count * size);
        const available = Math.floor(bytes.length / size);
        const values = fitsReadValues(bytes, FITS_ELEMENT_TYPES[bitpix][1], count);
        const zero = this.getNumber("BZERO", 0), scale = this.getNumber("BSCALE", 1) || 1;
        const blank = bitpix > 0 && this.has("BLANK") ? this.getNumber("BLANK", 0) : null;

        const output = new Float32Array(count);
        for (let i = 0; i < available; i++) {
            const value = values[i];
            output[i] = value === blank || !isFinite(value) ? NaN : zero + scale * value;
        }
        return output.fill(NaN, available);
    }
}

function fitsRenderPage(reader, { unit, plane, planeCount }) {
    const [ width, height ] = unit.axes;
    const planes = Array.from({ length: planeCount }, (_, i) => unit.readPlane(plane + i));
    // The values can have any range, except that 8-bit color is probably meant for display as it is.
    const isPlain = planeCount === 3 && unit.bitpix === 8 && unit.getNumber("BZERO", 0) === 0 && unit.getNumber("BSCALE", 1) === 1;
    const [ low, high ] = isPlain ? [ 0, 255 ] : fitsFindRange(planes);
    const scale = high > low ? 255 / (high - low) : 0;

    const image = new ImageData(width, height), output = image.data;
    planes.forEach((values, channel) => {
        for (let y = 0, i = 0; y < height; y++) {
            // The first row is at the bottom.
            let p = (height - 1 - y) * width * 4 + channel;
            for (const end = i + width; i < end; i++, p += 4) {
                const value = values[i];
                // NaN is the only value that isn't equal to itself.
                const level = value !== value ? 0 : scale === 0 ? 128 : (value - low) * scale + 0.5;
                output[p] = level <= 0 ? 0 : level >= 255 ? 255 : level | 0;
            }
        }
    });
    for (let p = 0; p < output.length; p += 4) {
        if (planeCount === 1) {
            output[p + 1] = output[p + 2] = output[p];
        }
        output[p + 3] = 255;
    }
    return image;
}

// Finds the range of values to display, ignoring the few that are very different from the others.
function fitsFindRange(planes) {
    const total = planes.reduce((sum, values) => sum + values.length, 0);
    const step = Math.max(1, Math.ceil(total / FITS_MAX_SAMPLES));
    const samples = new Float32Array(Math.ceil(total / step));
    let count = 0, start = 0;
    planes.forEach((values) => {
        let i = start;
        for (; i < values.length; i += step) {
            const value = values[i];
            if (value === value) {
                samples[count++] = value;
            }
        }
        start = i - values.length;
    });
    if (count === 0) {
        return [ 0, 0 ];
    }
    const sorted = samples.subarray(0, count).sort();
    const getPercentile = (percent) => {
        const rank = percent / 100 * (count - 1), i = Math.floor(rank);
        return i >= count - 1 ? sorted[count - 1] : sorted[i] + (sorted[i + 1] - sorted[i]) * (rank - i);
    };
    const low = getPercentile(FITS_LOW_PERCENTILE), high = getPercentile(FITS_HIGH_PERCENTILE);
    if (high > low) {
        return [ low, high ];
    }
    // Nearly all values are the same, so use the full range.
    let minimum = Infinity, maximum = -Infinity;
    planes.forEach((values) => {
        for (let i = 0; i < values.length; i++) {
            if (values[i] < minimum) {
                minimum = values[i];
            }
            if (values[i] > maximum) {
                maximum = values[i];
            }
        }
    });
    return [ minimum, maximum ];
}
