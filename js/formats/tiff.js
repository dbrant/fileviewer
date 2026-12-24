/*
 Copyright (c) 2016 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Reads the TIFF structure, which is used not only by TIFF files, but also by Exif metadata
// and most camera raw formats. See fileTiff.js for decoding images.

const TIFF_TYPE_SIZES = [ 0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4, 0, 0, 8, 8, 8 ];
const TIFF_TYPE_ASCII = 2;
const TIFF_TYPE_UNDEFINED = 7;

const TIFF_MAX_DIRECTORIES = 10000;
const TIFF_MAX_DEPTH = 8;
const TIFF_MAX_VALUES_SHOWN = 64;

// Tags that contain the offsets of other directories
const TIFF_DIRECTORY_TAGS = [ 330, 400, 0x8290, 34665, 34853, 40965, 0xC6F5 ];

/*
 A TIFF structure within a file. Options:

 origin         Position that offsets in the structure are relative to.
 bigEndian      Byte order, for structures that have no header. Otherwise it's detected.
 */
class TiffStructure {

    constructor(reader, options) {
        this.reader = reader;
        this.origin = options && options.origin || 0;
        this.isBig = false;
        if (options && options.bigEndian !== undefined) {
            this.littleEndian = !options.bigEndian;
            return;
        }
        const order = reader.getAsciiStringAt(this.origin, 2);
        if (order !== "II" && order !== "MM") {
            throw new Error("This is not a valid TIFF header.");
        }
        this.littleEndian = order === "II";
        this.magic = this.ushortAt(this.origin + 2);
        this.isBig = this.magic === 43;
        this.isPanasonicRaw = this.magic === 85;
        this.firstDirectory = this.isBig ? this.ulongAt(this.origin + 8) : this.uintAt(this.origin + 4);
    }

    ushortAt(position) {
        return this.reader.ushortAt(position, this.littleEndian);
    }

    uintAt(position) {
        return this.reader.uintAt(position, this.littleEndian);
    }

    ulongAt(position) {
        return this.littleEndian ? this.reader.ulongLeAt(position) : this.reader.ulongBeAt(position);
    }

    // Reads the directory at an offset. Returns null if there is none.
    readDirectory(offset) {
        return offset > 0 ? this.readDirectoryAt(this.origin + offset) : null;
    }

    // Reads the directory at a position in the file. Returns { offset, entries, next }, where the
    // entries are a Map by tag, or null if the position is invalid. Damaged entries are left out.
    // In some maker notes, there are unused bytes (padding) between the count and the entries.
    readDirectoryAt(position, padding) {
        const length = this.reader.length(), offset = position - this.origin;
        const countSize = this.isBig ? 8 : 2, entrySize = this.isBig ? 20 : 12, inlineSize = this.isBig ? 8 : 4;
        if (position < 0 || position + countSize > length) {
            return null;
        }
        const count = this.isBig ? this.ulongAt(position) : this.ushortAt(position);
        position += countSize + (padding || 0);
        const entries = new Map();
        for (let i = 0; i < count && position + entrySize <= length; i++, position += entrySize) {
            const tag = this.ushortAt(position), type = this.ushortAt(position + 2);
            const valueCount = this.isBig ? this.ulongAt(position + 4) : this.uintAt(position + 4);
            const inlinePosition = position + entrySize - inlineSize;
            const size = valueCount * (TIFF_TYPE_SIZES[type] || 0);
            const valuePosition = size <= inlineSize ? inlinePosition
                : this.origin + (this.isBig ? this.ulongAt(inlinePosition) : this.uintAt(inlinePosition));
            if (TIFF_TYPE_SIZES[type] && valuePosition + size <= length && !entries.has(tag)) {
                entries.set(tag, { tag, type, count: valueCount, position: valuePosition, size });
            }
        }
        const next = position + inlineSize <= length ? (this.isBig ? this.ulongAt(position) : this.uintAt(position)) : 0;
        return { offset, entries, next };
    }

    // Reads a chain of directories.
    readDirectories(offset) {
        const result = [], visited = new Set();
        while (offset > 0 && !visited.has(offset) && result.length < TIFF_MAX_DIRECTORIES) {
            visited.add(offset);
            const directory = this.readDirectory(offset);
            if (!directory) {
                break;
            }
            result.push(directory);
            offset = directory.next;
        }
        return result;
    }

    // Returns the values of an entry as an array of numbers, or an empty array if it's missing.
    getNumbers(entry, limit) {
        const result = [];
        if (!entry) {
            return result;
        }
        const little = this.littleEndian;
        const size = TIFF_TYPE_SIZES[entry.type];
        const divide = (a, b) => b === 0 ? (a === 0 ? 0 : Infinity) : a / b;
        const count = Math.min(entry.count, limit || Infinity);
        const view = this.reader.viewAt(entry.position, count * size);
        for (let i = 0, p = 0; i < count; i++, p += size) {
            switch (entry.type) {
                case 3: result.push(view.getUint16(p, little)); break;
                case 4: case 13: result.push(view.getUint32(p, little)); break;
                case 5: result.push(divide(view.getUint32(p, little), view.getUint32(p + 4, little))); break;
                case 6: result.push(view.getInt8(p)); break;
                case 8: result.push(view.getInt16(p, little)); break;
                case 9: result.push(view.getInt32(p, little)); break;
                case 10: result.push(divide(view.getInt32(p, little), view.getInt32(p + 4, little))); break;
                case 11: result.push(view.getFloat32(p, little)); break;
                case 12: result.push(view.getFloat64(p, little)); break;
                case 16: case 18: result.push(this.ulongAt(entry.position + p)); break;
                case 17: result.push(little ? this.reader.longLeAt(entry.position + p) : this.reader.longBeAt(entry.position + p)); break;
                default: result.push(view.getUint8(p)); break;
            }
        }
        return result;
    }

    getNumber(directory, tag, defaultValue) {
        const values = this.getNumbers(directory.entries.get(tag), 1);
        return values.length > 0 ? values[0] : defaultValue;
    }

    // Tells whether a directory has data from a camera's sensor, which isn't an image yet. Its
    // color space is "color filter array" or "linear raw", or it has a filter pattern.
    isSensorData(directory) {
        return [ 32803, 34892 ].includes(this.getNumber(directory, 262, 0)) || directory.entries.has(33422);
    }

    getBytes(entry) {
        return entry ? this.reader.bytesAt(entry.position, entry.size) : null;
    }

    getText(entry) {
        // There can be several strings, separated by nulls.
        const bytes = this.getBytes(entry);
        return !bytes ? "" : decodeText(bytes).replace(/[\0 ]+$/, "").replace(/\0+/g, "; ");
    }
}

// Decodes text that ought to be ASCII, but in practice can be in any encoding.
function decodeText(bytes) {
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (e) {
        return new TextDecoder("windows-1252").decode(bytes);
    }
}

/*
 Describes a TIFF structure in the tree, including all directories that it refers to. Options:

 names          Names of the tags in the top-level directories.
 isExif         True for Exif metadata, in which the second directory is for the thumbnail.

 previews       PreviewFinder to add images to. The default is a new one.

 Returns { tiff, directories, preview }, where the preview is the largest JPEG image that was
 found, or null.
 */
function addTiffStructure(node, reader, origin, options) {
    options = options || {};
    const tiff = new TiffStructure(reader, { origin });
    const describer = new TiffDescriber(tiff, options.previews);
    node.add("Byte order", tiff.littleEndian ? "Little-endian" : "Big-endian");
    if (tiff.isBig) {
        node.add("Variant", "BigTIFF");
    }
    const directories = tiff.readDirectories(tiff.firstDirectory);
    addLimited(node, directories.length, (i) => {
        let parent = node;
        if (options.isExif && i > 0) {
            parent = node.add("Thumbnail");
        } else if (!options.names && !options.isExif) {
            parent = node.add("Image " + (i + 1));
        }
        describer.addDirectory(parent, directories[i], options.names || TIFF_TAGS, 0);
    });
    if (directories.length === 0) {
        reader.addWarning("The TIFF data has no valid directories.");
    }
    if (directories.length > 0 && !options.isExif && !options.names) {
        describer.previews.orientation = tiff.getNumber(directories[0], 274, 0);
    }
    return { tiff, directories, preview: describer.previews.getBlob() };
}

class TiffDescriber {

    constructor(tiff, previews) {
        this.tiff = tiff;
        this.previews = previews || new PreviewFinder(tiff.reader);
        this.visited = new Set();
    }

    addDirectory(node, directory, names, depth) {
        if (depth > TIFF_MAX_DEPTH || this.visited.has(directory.offset + this.tiff.origin)) {
            return;
        }
        this.visited.add(directory.offset + this.tiff.origin);
        const reader = this.tiff.reader;
        if (names === TIFF_TAGS && directory.entries.has(271)) {
            this.make = this.tiff.getText(directory.entries.get(271));
            this.model = this.tiff.getText(directory.entries.get(272));
        }
        for (const entry of directory.entries.values()) {
            const rawName = this.tiff.isPanasonicRaw && names === TIFF_TAGS ? TIFF_PANASONIC_RAW_TAGS[entry.tag] : null;
            const label = "[0x" + entry.tag.toString(16).toUpperCase() + "] " + (rawName || names[entry.tag] || "Unknown tag");
            const child = node.add(label);
            try {
                const canRepair = names === MAKER_MINOLTA_TAGS;
                // Tag 347 has only the tables that are shared by the parts of a JPEG image.
                if (entry.type === TIFF_TYPE_UNDEFINED && entry.size > 100 && entry.tag !== 347 && this.previews.addImage(child, "JPEG image", entry.position, entry.size, canRepair)) {
                    child.value = entry.size + " bytes";
                } else if (names !== TIFF_TAGS || rawName || !this.addSpecialValue(child, entry, directory, depth)) {
                    child.value = this.describeValue(entry, names);
                    this.addMakerNoteDirectory(child, entry, names, depth);
                }
            } catch (e) {
                reader.addWarning("Error while reading TIFF tag " + entry.tag + ": " + e);
            }
        }
        try {
            if (names === TIFF_GPS_TAGS) {
                this.addMapLinks(node, directory);
            } else if (names === TIFF_TAGS) {
                this.addJpegImage(node, directory);
            } else {
                this.addMakerNotePreviews(node, directory, names);
            }
        } catch (e) {
            reader.addWarning("Error while reading TIFF directory: " + e);
        }
    }

    // Handles tags whose value isn't just a list of numbers or a string. Returns false for
    // all others.
    addSpecialValue(node, entry, directory, depth) {
        const { tiff } = this;
        const { tag, size } = entry;
        if (TIFF_DIRECTORY_TAGS.includes(tag)) {
            const names = tag === 34853 ? TIFF_GPS_TAGS : tag === 0x8290 ? MAKER_KODAK_RAW_TAGS : TIFF_TAGS;
            const offsets = tiff.getNumbers(entry, 100);
            offsets.forEach((offset, i) => {
                const child = offsets.length > 1 ? node.add("Image " + (i + 1)) : node;
                const subdirectory = tiff.readDirectory(offset);
                if (subdirectory) {
                    directory.children = (directory.children || []).concat(subdirectory);
                    this.addDirectory(child, subdirectory, names, depth + 1);
                } else {
                    child.add("Invalid offset", offset);
                }
            });
            return true;
        }
        const bytes = tiff.getBytes(entry);
        switch (tag) {
            case 700:
                addXmp(node, bytes);
                return true;
            case 33723:
                node.value = size + " bytes";
                addIptc(node, bytes);
                return true;
            case 34377:
                node.value = size + " bytes";
                addPsdImageResources(node, tiff.reader, entry.position, size);
                return true;
            case 34310:
                node.value = size + " bytes";
                this.addLeafPackets(node, entry.position, entry.position + size, 0);
                return true;
            case 34675:
                addIccProfile(node, bytes);
                return true;
            case 37500:
                node.value = size + " bytes";
                this.addMakerNote(node, entry, directory, depth);
                return true;
            case 37510:
                node.value = this.describeUserComment(bytes);
                return true;
            case 40091: case 40092: case 40093: case 40094: case 40095:
                node.value = decodeString(bytes, "utf-16le");
                return true;
            case 36864: case 40960: case 2:
                // Versions are stored as four digits.
                node.value = decodeString(bytes);
                return true;
            case 37121:
                node.value = Array.from(bytes, (b) => [ "", "Y", "Cb", "Cr", "R", "G", "B" ][b] || "").join("");
                return true;
            case 50706: case 50707:
                node.value = Array.from(bytes).join(".");
                return true;
        }
        return false;
    }

    describeValue(entry, names) {
        const { tiff } = this;
        if (entry.type === TIFF_TYPE_ASCII) {
            let text = tiff.getText(entry);
            if (names !== TIFF_TAGS) {
                // Some cameras don't clear the rest of the space for a value after its text.
                text = text.replace(/; [^;]*[^\x20-\x7E][^]*$/, "");
            }
            const known = names === TIFF_GPS_TAGS && TIFF_GPS_VALUE_NAMES[entry.tag];
            if (known && known[text]) {
                return describeEnum(text, known);
            }
            return names === TIFF_TAGS && (entry.tag === 271 || entry.tag === 272) ? wikiLinkifyString(text) : text;
        }
        if (entry.type === TIFF_TYPE_UNDEFINED && entry.count > 4) {
            const bytes = tiff.getBytes(entry);
            const end = bytes.indexOf(0) < 0 ? bytes.length : bytes.indexOf(0);
            const isText = end > 3 && bytes.subarray(0, end).every((b) => b >= 0x20 && b < 0x7F) && bytes.subarray(end).every((b) => b === 0);
            return isText ? decodeString(bytes) : formatHexBytes(bytes, TIFF_MAX_VALUES_SHOWN) + " (" + bytes.length + " bytes)";
        }
        const values = tiff.getNumbers(entry, TIFF_MAX_VALUES_SHOWN);
        if (entry.type === TIFF_TYPE_UNDEFINED && entry.count === 4 && /^[0-9A-Za-z]{4}$/.test(String.fromCharCode(...values))) {
            // Versions are stored as four digits or letters.
            return String.fromCharCode(...values);
        }
        const known = names === TIFF_TAGS ? TIFF_VALUE_NAMES[entry.tag] : names === TIFF_GPS_TAGS ? TIFF_GPS_VALUE_NAMES[entry.tag] : null;
        if (known && values.length > 0) {
            return values.map((value) => describeEnum(value, known)).join(", ");
        }
        if (names === TIFF_TAGS) {
            const formatted = values.length === 1 ? this.describeCameraSetting(entry.tag, values[0]) : null;
            if (formatted) {
                return formatted;
            }
        }
        const text = values.map((value) => Number.isInteger(value) ? value : formatNumber(value, 6)).join(" ");
        return entry.count > values.length ? text + " … (" + entry.count + " values)" : text;
    }

    describeCameraSetting(tag, value) {
        const describeTime = (seconds) => (seconds > 0 && seconds < 0.4 ? "1/" + Math.round(1 / seconds) : formatNumber(seconds, 2)) + " seconds";
        switch (tag) {
            case 254:
                return describeFlags(value, { 1: "reduced-resolution image", 2: "page of a multi-page image", 4: "transparency mask", 16: "mixed raster content" });
            case 33434: return describeTime(value);
            case 37377: return describeTime(Math.pow(2, -value));
            case 33437: return "f/" + formatNumber(value, 2);
            case 37378: case 37381: return "f/" + formatNumber(Math.pow(2, value / 2), 1);
            case 37380: return formatNumber(value, 2) + " EV";
            case 37382: return value === 0xFFFFFFFF ? "Infinity" : formatNumber(value, 3) + " meters";
            case 37386: case 41989: return formatNumber(value, 2) + " mm";
            case 37385: {
                const parts = [ value & 1 ? "fired" : "did not fire" ];
                const returned = (value >> 1) & 3, mode = (value >> 3) & 3;
                if (returned > 1) {
                    parts.push(returned === 2 ? "return light not detected" : "return light detected");
                }
                if (mode > 0) {
                    parts.push([ "", "always on", "always off", "auto mode" ][mode]);
                }
                if (value & 0x20) {
                    parts.push("no flash function");
                }
                if (value & 0x40) {
                    parts.push("red-eye reduction");
                }
                return toHex(value) + " (" + parts.join(", ") + ")";
            }
        }
        return null;
    }

    describeUserComment(bytes) {
        const encoding = decodeString(bytes.subarray(0, 8), "windows-1252");
        const text = bytes.subarray(8);
        if (encoding === "UNICODE") {
            return decodeString(text, this.tiff.littleEndian ? "utf-16le" : "utf-16be").trim();
        } else if (encoding === "JIS") {
            return decodeString(text, "iso-2022-jp").trim();
        } else if (encoding === "ASCII" || encoding === "") {
            return decodeText(text).replace(/\0[^]*/, "").trim();
        }
        return decodeText(bytes).replace(/\0[^]*/, "").trim();
    }

    addMakerNote(node, entry, directory, depth) {
        const { reader } = this.tiff;
        const { position, size } = entry;
        for (const type of MAKER_NOTE_TYPES) {
            const isMatch = (!type.signature || reader.matches(position, type.signature)) && (!type.make || type.make.test(this.make || ""))
                && (!type.model || type.model.test(this.model || ""));
            if (!isMatch) {
                continue;
            }
            let { bigEndian } = type;
            if (type.order !== undefined) {
                bigEndian = reader.matches(position + type.order, "MM");
            }
            const start = position + (typeof type.start === "function" ? type.start(reader, position, bigEndian) : type.start || 0);
            if (bigEndian === undefined) {
                // A directory begins with the number of its entries, which is small.
                const little = reader.ushortLeAt(start), big = reader.ushortBeAt(start);
                bigEndian = little === big ? !this.tiff.littleEndian : big < little;
            }
            if (!type.signature && !this.isMakerNoteDirectory(start, position + size, bigEndian)) {
                break;
            }
            const origin = type.origin !== undefined ? position + type.origin : this.findMakerNoteOrigin(start, position, size, bigEndian);
            const tiff = new TiffStructure(reader, { origin, bigEndian });
            const makerNote = tiff.readDirectoryAt(start, type.padding);
            if (makerNote) {
                const describer = new TiffDescriber(tiff, this.previews);
                describer.visited = this.visited;
                describer.addDirectory(node, makerNote, type.names, depth + 1);
            }
            return;
        }
        // A few cameras store text instead.
        const [ text ] = /^[\x20-\x7E\r\n]*/.exec(reader.getAsciiStringAt(position, Math.min(size, 1000)));
        if (text.trim().length >= 10) {
            node.add("Text", text.trim());
        }
    }

    // Tells whether there seems to be a directory, for maker notes that have no signature.
    isMakerNoteDirectory(start, end, bigEndian) {
        const { reader } = this.tiff;
        const count = start + 2 <= end ? reader.ushortAt(start, !bigEndian) : 0;
        if (count === 0 || start + 2 + count * 12 > end) {
            return false;
        }
        const type = reader.ushortAt(start + 4, !bigEndian);
        return type > 0 && type < TIFF_TYPE_SIZES.length && TIFF_TYPE_SIZES[type] > 0;
    }

    // Finds what the offsets in a maker note are relative to, by checking where its values would be.
    // It's usually the start of the metadata, and sometimes the start of the maker note, which can
    // differ even between cameras of the same maker. If a program has moved the maker note without
    // updating the offsets, it's neither, but the values are still right after the directory.
    findMakerNoteOrigin(start, position, size, bigEndian) {
        const { reader, origin } = this.tiff;
        // Many Canon cameras store the original offset of the maker note at its end.
        const end = position + size - 8;
        if (/^canon/i.test(this.make || "") && reader.matches(end, bigEndian ? "MM\0*" : "II*\0")) {
            return position - reader.uintAt(end + 4, !bigEndian);
        }
        const count = reader.ushortAt(start, !bigEndian);
        const values = [];
        for (let i = 0, p = start + 2; i < count && p + 12 <= reader.length(); i++, p += 12) {
            const length = (TIFF_TYPE_SIZES[reader.ushortAt(p + 2, !bigEndian)] || 0) * reader.uintAt(p + 4, !bigEndian);
            if (length > 4) {
                values.push({ offset: reader.uintAt(p + 8, !bigEndian), length });
            }
        }
        const firstValue = start + 2 + count * 12;
        const countMatches = (base) => values.filter(({ offset, length }) => base + offset >= firstValue && base + offset + length <= position + size).length;
        const matches = countMatches(origin), noteMatches = countMatches(position);
        if (values.length >= 4 && Math.max(matches, noteMatches) < values.length / 2) {
            const moved = firstValue + 4 - values.reduce((lowest, { offset }) => Math.min(lowest, offset), Infinity);
            if (countMatches(moved) === values.length) {
                return moved;
            }
        }
        return noteMatches > matches ? position : origin;
    }

    // Adds a directory that a tag in a maker note refers to. It can also be the tag's value itself.
    addMakerNoteDirectory(node, entry, parentNames, depth) {
        const names = (MAKER_NOTE_DIRECTORIES.get(parentNames) || {})[entry.tag];
        if (!names) {
            return;
        }
        const { tiff } = this;
        const isInline = entry.type === TIFF_TYPE_UNDEFINED;
        if (!isInline && ![ 4, 13 ].includes(entry.type)) {
            return;
        }
        const directory = isInline ? tiff.readDirectoryAt(entry.position) : tiff.readDirectory(tiff.getNumbers(entry, 1)[0]);
        if (directory) {
            node.value = "";
            this.addDirectory(node, directory, names, depth + 1);
        }
    }

    addMakerNotePreviews(node, directory, names) {
        const { tiff } = this;
        for (const [ positionTag, sizeTag ] of MAKER_NOTE_PREVIEWS.get(names) || []) {
            const offset = tiff.getNumber(directory, positionTag, 0);
            if (offset > 0) {
                this.previews.addImage(node, "Preview image", tiff.origin + offset, tiff.getNumber(directory, sizeTag, 0), names === MAKER_MINOLTA_TAGS);
            }
        }
    }

    // Leaf cameras store their settings as a series of named values.
    addLeafPackets(node, position, end, depth) {
        const { reader } = this.tiff;
        while (position + 52 <= end && reader.matches(position, "PKTS")) {
            const name = reader.getAsciiStringAt(position + 8, 40).replace(/\0[^]*/, "");
            const start = position + 52, size = Math.min(reader.uintBeAt(position + 48), end - start);
            const child = node.add(name, size + " bytes");
            if (reader.matches(start, "PKTS") && depth < TIFF_MAX_DEPTH) {
                this.addLeafPackets(child, start, start + size, depth + 1);
            } else if (!this.previews.addImage(child, "JPEG image", start, size) && size < 1000) {
                const text = reader.getAsciiStringAt(start, size).replace(/\0+$/, "");
                child.value = /^[\x20-\x7E\s]*$/.test(text) ? text : formatHexBytes(reader.bytesAt(start, size), TIFF_MAX_VALUES_SHOWN);
            }
            position = start + size;
        }
    }

    addMapLinks(node, directory) {
        const { tiff } = this;
        const getCoordinate = (tag, negative) => {
            const values = tiff.getNumbers(directory.entries.get(tag));
            const reference = directory.entries.get(tag - 1);
            if (values.length === 0) {
                return NaN;
            }
            const degrees = values[0] + (values[1] || 0) / 60 + (values[2] || 0) / 3600;
            return reference && tiff.getText(reference).startsWith(negative) ? -degrees : degrees;
        };
        const latitude = getCoordinate(2, "S"), longitude = getCoordinate(4, "W");
        if (!isFinite(latitude) || !isFinite(longitude) || (latitude === 0 && longitude === 0)) {
            return;
        }
        const position = latitude.toFixed(6) + "," + longitude.toFixed(6);
        const text = position.replace(",", ", ");
        node.add("OpenStreetMap", new ResultLink(text, "https://www.openstreetmap.org/?mlat=" + latitude.toFixed(6) + "&mlon=" + longitude.toFixed(6) + "&zoom=12"));
        node.add("Google Maps", new ResultLink(text, "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(position)));
    }

    // Adds the JPEG image that a directory contains, if any. Usually it's a thumbnail or a
    // preview of a raw image.
    addJpegImage(node, directory) {
        const { tiff } = this;
        const { entries } = directory;
        let offset = tiff.getNumber(directory, 513, 0), length = tiff.getNumber(directory, 514, 0);
        // The image can also be in the usual place. Some Sony cameras divide it into tiles, but
        // also describe all of them together as a single strip.
        const isTiled = entries.has(324);
        const [ offsetTag, sizeTag ] = isTiled ? [ 324, 325 ] : [ 273, 279 ];
        let partCount = 1;
        if (offset === 0 && entries.has(offsetTag)) {
            partCount = entries.get(offsetTag).count;
            offset = tiff.getNumber(directory, offsetTag, 0);
            length = tiff.getNumber(directory, sizeTag, 0);
        }
        const position = tiff.origin + offset;
        if (offset === 0 || !tiff.reader.matches(position, [ 0xFF, 0xD8, 0xFF ])) {
            return;
        }
        if (partCount > 1) {
            // Each part is a JPEG image of its own, and they usually have the same structure.
            const part = node.add("First " + (isTiled ? "tile" : "strip") + " of " + partCount, length + " bytes");
            part.addResult(parseJpg(tiff.reader.subReader(position, length)));
        } else if (tiff.isSensorData(directory) && !entries.has(513)) {
            addEmbeddedImage(node, "JPEG image", tiff.reader, position, length);
        } else {
            this.previews.addImage(node, "JPEG image", position, length);
        }
    }
}
