/*
 Copyright (c) 2016 Dmitry Brant.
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

const DICOM_IMPLICIT_LITTLE = "1.2.840.10008.1.2";
const DICOM_EXPLICIT_BIG = "1.2.840.10008.1.2.2";
const DICOM_DEFLATED = "1.2.840.10008.1.2.1.99";
const DICOM_RLE = "1.2.840.10008.1.2.5";

const DICOM_UNDEFINED_LENGTH = 0xFFFFFFFF;
const DICOM_ITEM = 0xFFFEE000;
const DICOM_ITEM_END = 0xFFFEE00D;
const DICOM_SEQUENCE_END = 0xFFFEE0DD;
const DICOM_PIXEL_DATA = 0x7FE00010;
const DICOM_FLOAT_PIXEL_DATA = 0x7FE00008;
const DICOM_DOUBLE_PIXEL_DATA = 0x7FE00009;
const DICOM_MAX_DEPTH = 32;

// Types of elements. The ones listed first have a 32-bit length instead of 16 bits.
const DICOM_LONG_TYPES = [ "OB", "OD", "OF", "OL", "OV", "OW", "SQ", "SV", "UC", "UN", "UR", "UT", "UV" ];
const DICOM_TYPES = DICOM_LONG_TYPES.concat("AE", "AS", "AT", "CS", "DA", "DS", "DT", "FD", "FL", "IS", "LO", "LT", "PN", "SH", "SL", "SS", "ST", "TM", "UI", "UL", "US");

// Names of the text encodings, by the last part of their names in DICOM
const DICOM_ENCODINGS = {
    "100": "windows-1252", "101": "iso-8859-2", "109": "iso-8859-3", "110": "iso-8859-4", "144": "iso-8859-5", "127": "iso-8859-6", "126": "iso-8859-7",
    "138": "iso-8859-8", "148": "windows-1254", "203": "iso-8859-15", "166": "windows-874", "13": "shift_jis", "192": "utf-8", "87": "iso-2022-jp", "159": "iso-2022-jp",
    "149": "euc-kr", "58": "gbk", "GB18030": "gb18030", "GBK": "gbk"
};

function parseDicom(reader) {
    const results = new ResultNode("DICOM structure");
    try {
        const file = dicomReadFile(reader, results);
        const image = new DicomImage(file.dataSet, file.transferSyntax);
        const count = image.getFrameCount();
        if (count > 0) {
            const getDuration = count > 1 ? dicomGetFrameDurations(file.dataSet) : null;
            reader.setContent({ type: "bitmap", pageCount: count, pageLabel: "Frame", getPage: (i) => image.decodeFrame(i), getDuration });
        }
    } catch (e) {
        reader.addWarning("Error while reading DICOM: " + e);
    }
    return results;
}

// Returns a function that gives the duration of a frame in milliseconds, or null if the frames
// aren't a sequence in time.
function dicomGetFrameDurations(dataSet) {
    const durations = dataSet.getNumbers(0x00181065);
    if (durations.length > 1) {
        // Each number is the time since the previous frame, so the first is always zero.
        return (i) => durations[i + 1] || durations[1];
    }
    const rate = dataSet.getNumber(0x00082144, 0) || dataSet.getNumber(0x00180040, 0);
    const duration = dataSet.getNumber(0x00181063, 0) || (rate > 0 ? 1000 / rate : 0);
    return duration > 0 ? () => duration : null;
}

function dicomIsType(reader, position) {
    return position + 2 <= reader.length() && DICOM_TYPES.includes(reader.getAsciiStringAt(position, 2));
}

function dicomReadFile(reader, results) {
    let position = reader.matches(128, "DICM") ? 132 : reader.matches(0, "DICM") ? 4 : 0;
    // The first group is always encoded in the same way.
    const headerEnd = dicomFindHeaderEnd(reader, position);
    let transferSyntax = "";
    if (headerEnd > position) {
        const header = new DicomDataSet(reader, true);
        header.read(position, headerEnd, dicomIsType(reader, position + 4), 0);
        header.describe(results.add("File header"));
        transferSyntax = header.getString(0x00020010);
        position = headerEnd;
    }

    let data = reader;
    if (transferSyntax === DICOM_DEFLATED) {
        const { data: inflated, complete } = inflate(reader.bytesAt(position), { raw: true });
        data = new DataReader(inflated);
        position = 0;
        if (!complete) {
            reader.addWarning("The compressed data is damaged.");
        }
    }
    if (position + 8 > data.length()) {
        throw new Error("The file has no data.");
    }

    // The transfer syntax is wrong often enough that it's better to look at the first element.
    // The number of its group is always small.
    let little = transferSyntax !== DICOM_EXPLICIT_BIG;
    const group = data.ushortAt(position, little), swapped = data.ushortAt(position, !little);
    if (group > 0xFF && swapped <= 0xFF) {
        little = !little;
    }
    const isExplicit = dicomIsType(data, position + 4);
    const dataSet = new DicomDataSet(data, little);
    dataSet.read(position, data.length(), isExplicit, 0);
    if (dataSet.isDamaged) {
        reader.addWarning("Part of the data is damaged or missing.");
    }
    dataSet.describe(results.add("Data set", (isExplicit ? "Explicit" : "Implicit") + " types, " + (little ? "little" : "big") + "-endian"));
    return { dataSet, transferSyntax };
}

// Returns the position after the elements of group 2.
function dicomFindHeaderEnd(reader, position) {
    while (position + 8 <= reader.length() && reader.ushortLeAt(position) === 2) {
        let next;
        if (!dicomIsType(reader, position + 4)) {
            next = position + 8 + reader.uintLeAt(position + 4);
        } else if (DICOM_LONG_TYPES.includes(reader.getAsciiStringAt(position + 4, 2))) {
            next = position + 12 + reader.uintLeAt(position + 8);
        } else {
            next = position + 8 + reader.ushortLeAt(position + 6);
        }
        if (next > reader.length()) {
            break;
        }
        position = next;
    }
    return position;
}

function dicomGetTagInfo(tag) {
    // Overlays and curves can be in any of several groups.
    const group = tag >>> 24;
    const key = group === 0x60 || group === 0x50 ? (tag & 0xFF00FFFF) >>> 0 : tag;
    const entry = DICOM_TAGS[key];
    if (entry) {
        const space = entry.indexOf(" ");
        return { type: entry.substring(0, space), name: entry.substring(space + 1) };
    }
    const isPrivate = (tag >>> 16) % 2 === 1;
    return { type: "", name: (tag & 0xFFFF) === 0 ? "Group length" : isPrivate ? "Private element" : "Unknown element" };
}

/*
 A list of elements. Each is { tag, type, offset, length, items, fragments }, where the items are
 other data sets that are nested inside, and the fragments are the parts of compressed pixel data.
 */
class DicomDataSet {

    constructor(reader, littleEndian, parent) {
        this.reader = reader;
        this.littleEndian = littleEndian;
        this.parent = parent;
        this.elements = new Map();
        this.isDamaged = false;
    }

    ushortAt(position) {
        return this.reader.ushortAt(position, this.littleEndian);
    }

    uintAt(position) {
        return this.reader.uintAt(position, this.littleEndian);
    }

    tagAt(position) {
        return this.ushortAt(position) * 0x10000 + this.ushortAt(position + 2);
    }

    // Reads elements up to the given end, or the end of the item. Returns the position after them.
    read(position, end, isExplicit, depth) {
        while (position + 8 <= end) {
            const tag = this.tagAt(position);
            if (tag === DICOM_ITEM_END || tag === DICOM_SEQUENCE_END) {
                position += 8;
                if (depth > 0) {
                    return position;
                }
                continue;
            }
            const element = { tag, type: "" };
            let length;
            // Some files mix elements with and without types.
            if (isExplicit && dicomIsType(this.reader, position + 4)) {
                element.type = this.reader.getAsciiStringAt(position + 4, 2);
                if (DICOM_LONG_TYPES.includes(element.type)) {
                    if (position + 12 > end) {
                        break;
                    }
                    length = this.uintAt(position + 8);
                    position += 12;
                } else {
                    length = this.ushortAt(position + 6);
                    position += 8;
                }
            } else {
                length = this.uintAt(position + 4);
                position += 8;
            }
            element.offset = position;
            element.length = 0;
            const isPixelData = [ DICOM_PIXEL_DATA, DICOM_FLOAT_PIXEL_DATA, DICOM_DOUBLE_PIXEL_DATA ].includes(tag);
            const isUndefined = length === DICOM_UNDEFINED_LENGTH;
            // The contents of sequences with an unknown type never have types themselves.
            const isUnknown = element.type === "UN";
            const type = element.type && !isUnknown ? element.type : dicomGetTagInfo(tag).type;

            if (isPixelData && isUndefined) {
                position = this.readFragments(element, position, end);
            } else if (isUndefined || (type === "SQ" && (length === 0 || this.isItemAt(position)))) {
                if (depth >= DICOM_MAX_DEPTH) {
                    this.isDamaged = true;
                    return end;
                }
                const sequenceEnd = isUndefined ? end : Math.min(position + length, end);
                position = this.readItems(element, position, sequenceEnd, isExplicit && !isUnknown, isUnknown || this.littleEndian, depth);
                if (!isUndefined) {
                    position = sequenceEnd;
                }
            } else {
                if (position + length > end) {
                    this.isDamaged = true;
                }
                element.length = Math.min(length, end - position);
                position += element.length;
            }
            if (!this.elements.has(tag)) {
                this.elements.set(tag, element);
            }
        }
        return position;
    }

    isItemAt(position) {
        return position + 8 <= this.reader.length() && (this.tagAt(position) === DICOM_ITEM || this.reader.matches(position, [ 0xFE, 0xFF, 0x00, 0xE0 ]));
    }

    readItems(element, position, end, isExplicit, littleEndian, depth) {
        element.items = [];
        while (position + 8 <= end) {
            const item = new DicomDataSet(this.reader, littleEndian, this);
            const tag = item.tagAt(position), length = item.uintAt(position + 4);
            if (tag !== DICOM_ITEM) {
                if (tag === DICOM_SEQUENCE_END) {
                    return position + 8;
                }
                this.isDamaged = true;
                return end;
            }
            position += 8;
            const itemEnd = length === DICOM_UNDEFINED_LENGTH ? end : Math.min(position + length, end);
            const next = item.read(position, itemEnd, isExplicit, depth + 1);
            position = length === DICOM_UNDEFINED_LENGTH ? next : itemEnd;
            this.isDamaged = this.isDamaged || item.isDamaged;
            element.items.push(item);
        }
        return position;
    }

    readFragments(element, position, end) {
        element.fragments = [];
        while (position + 8 <= end) {
            const tag = this.tagAt(position), length = this.uintAt(position + 4);
            position += 8;
            if (tag !== DICOM_ITEM) {
                break;
            }
            element.fragments.push({ offset: position, length: Math.min(length, end - position) });
            position += length;
        }
        return Math.min(position, end);
    }

    getType(element) {
        return element.type && element.type !== "UN" ? element.type : dicomGetTagInfo(element.tag).type;
    }

    getEncoding() {
        const element = this.elements.get(0x00080005);
        if (element) {
            const names = this.reader.getAsciiStringAt(element.offset, element.length).split("\\").map((name) => name.trim()).filter((name) => name);
            const last = (names[names.length - 1] || "").split(/[ _]/).pop();
            return DICOM_ENCODINGS[last] || "windows-1252";
        }
        return this.parent ? this.parent.getEncoding() : "windows-1252";
    }

    getString(tag) {
        const element = this.elements.get(tag);
        return element && !element.items && !element.fragments ? decodeString(this.getBytes(element)).trim() : "";
    }

    getBytes(element) {
        return this.reader.bytesAt(element.offset, element.length);
    }

    getItems(tag) {
        const element = this.elements.get(tag);
        return element && element.items || [];
    }

    // Returns the values of an element, or an empty array if it's missing or isn't numeric. The
    // type of some elements depends on whether the image has signed samples.
    getNumbers(tag, isSigned) {
        const element = this.elements.get(tag);
        return element && !element.items && !element.fragments ? this.readNumbers(element, isSigned) : [];
    }

    readNumbers(element, isSigned, limit) {
        const type = this.getType(element);
        const readers = {
            US: [ 2, isSigned ? "getInt16" : "getUint16" ], SS: [ 2, "getInt16" ], OW: [ 2, "getUint16" ], UL: [ 4, "getUint32" ], SL: [ 4, "getInt32" ],
            OL: [ 4, "getUint32" ], AT: [ 4, "getUint32" ], FL: [ 4, "getFloat32" ], OF: [ 4, "getFloat32" ], FD: [ 8, "getFloat64" ], OD: [ 8, "getFloat64" ],
            OV: [ 8, "getBigUint64" ], UV: [ 8, "getBigUint64" ], SV: [ 8, "getBigInt64" ]
        };
        if (readers[type]) {
            const [ size, method ] = readers[type];
            const count = Math.min(Math.floor(element.length / size), limit || Infinity);
            const view = this.reader.viewAt(element.offset, count * size);
            return Array.from({ length: count }, (_, i) => Number(view[method](i * size, this.littleEndian)));
        }
        const result = [];
        if (type === "IS" || type === "DS") {
            for (const text of decodeString(this.getBytes(element)).split("\\")) {
                const value = parseFloat(text);
                if (isNaN(value)) {
                    break;
                }
                result.push(value);
            }
        }
        return result;
    }

    getNumber(tag, defaultValue) {
        const values = this.getNumbers(tag);
        return values.length > 0 && isFinite(values[0]) ? values[0] : defaultValue;
    }

    describe(node) {
        const elements = Array.from(this.elements.values());
        const encoding = this.getEncoding();
        addLimited(node, elements.length, (i) => {
            const element = elements[i];
            const hex = element.tag.toString(16).toUpperCase().padStart(8, "0");
            const child = node.add("(" + hex.substring(0, 4) + "," + hex.substring(4) + ") " + dicomGetTagInfo(element.tag).name);
            if (element.items) {
                child.value = element.items.length + (element.items.length === 1 ? " item" : " items");
                addLimited(child, element.items.length, (k) => element.items[k].describe(child.add("Item " + (k + 1))));
            } else if (element.fragments) {
                child.value = "Compressed, in " + element.fragments.length + " fragments";
            } else {
                child.value = this.describeValue(element, encoding);
            }
        }, 5000);
    }

    describeValue(element, encoding) {
        const type = this.getType(element);
        const { length } = element;
        if (type === "UI") {
            const uid = this.getString(element.tag);
            return DICOM_UIDS[uid] ? DICOM_UIDS[uid] + " (" + uid + ")" : uid;
        }
        if ([ "AE", "AS", "CS", "DA", "DS", "DT", "IS", "LO", "LT", "PN", "SH", "ST", "TM", "UC", "UR", "UT" ].includes(type)) {
            const text = decodeString(this.getBytes(element), encoding).trim();
            if (type === "DA") {
                return text.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
            } else if (type === "TM") {
                return text.replace(/^(\d\d)(\d\d)(\d\d)/, "$1:$2:$3");
            } else if (type === "PN") {
                // The parts of the name, and up to three ways to write it
                return text.split("=").map((name) => name.replace(/\^+$/, "").split("^").join(" ").trim()).filter((name) => name).join(" / ");
            }
            return [ "LT", "ST", "UT", "UR" ].includes(type) ? text : text.split("\\").join("; ");
        }
        if (type === "AT") {
            return this.readNumbers(element, false, 32).map((_, i) => "(" + this.tagAt(element.offset + i * 4).toString(16).toUpperCase().padStart(8, "0") + ")").join(", ");
        }
        if ([ "US", "SS", "UL", "SL", "FL", "FD", "SV", "UV" ].includes(type)) {
            const values = this.readNumbers(element, false, 32);
            return values.map((value) => Number.isInteger(value) ? value : Number(value.toPrecision(7))).join("; ") + (length > values.length * 8 ? " …" : "");
        }
        const bytes = this.getBytes(element);
        if (type === "" && length > 0 && bytes.every((b, i) => (b >= 0x20 && b < 0x7F) || (b === 0 && i === length - 1))) {
            return decodeString(bytes).trim();
        }
        return length === 0 ? "" : length > 32 ? length + " bytes" : formatHexBytes(bytes);
    }
}

/*
 The pixels of a DICOM file. Decoded frames are { width, height, components, samples }, and also have
 a precision (in bits) and colorConverted if they were compressed.
 */
class DicomImage {

    constructor(dataSet, transferSyntax) {
        this.dataSet = dataSet;
        this.reader = dataSet.reader;
        this.transferSyntax = transferSyntax;
        this.height = dataSet.getNumber(0x00280010, 0);
        this.width = dataSet.getNumber(0x00280011, 0);
        this.components = Math.max(1, dataSet.getNumber(0x00280002, 1));
        this.isPlanar = dataSet.getNumber(0x00280006, 0) === 1;
        this.frameCount = Math.max(1, dataSet.getNumber(0x00280008, 1));
        this.photometric = dataSet.getString(0x00280004).toUpperCase().replace(/ /g, "") || (this.components >= 3 ? "RGB" : "MONOCHROME2");
        this.isSigned = dataSet.getNumber(0x00280103, 0) === 1;

        const pixelData = this.pixelData = dataSet.elements.get(DICOM_PIXEL_DATA);
        this.floatData = pixelData ? null : dataSet.elements.get(DICOM_FLOAT_PIXEL_DATA) || dataSet.elements.get(DICOM_DOUBLE_PIXEL_DATA);
        this.pixelCount = this.width * this.height;
        const sampleCount = this.pixelCount * this.components;
        this.bitsAllocated = dataSet.getNumber(0x00280100, 0);
        if (this.bitsAllocated < 1 || this.bitsAllocated > 32) {
            this.bitsAllocated = pixelData && !pixelData.fragments && pixelData.length >= sampleCount * this.frameCount * 2 ? 16 : 8;
        }
        const isBetween = (value, low, high) => value >= low && value <= high;
        const bitsStored = dataSet.getNumber(0x00280101, this.bitsAllocated);
        this.bitsStored = isBetween(bitsStored, 1, this.bitsAllocated) ? bitsStored : this.bitsAllocated;
        const highBit = dataSet.getNumber(0x00280102, this.bitsStored - 1);
        this.highBit = isBetween(highBit, this.bitsStored - 1, this.bitsAllocated - 1) ? highBit : this.bitsStored - 1;
        this.isSubsampled = this.photometric === "YBR_FULL_422" && this.bitsAllocated === 8 && this.components === 3;
    }

    getFrameCount() {
        const { pixelData, floatData } = this;
        if (floatData || (pixelData && !pixelData.fragments && pixelData.length > 0)) {
            const bits = floatData ? (floatData.tag === DICOM_DOUBLE_PIXEL_DATA ? 64 : 32) : this.isSubsampled ? 16 : this.components * this.bitsAllocated;
            const frameSize = this.pixelCount * bits / 8;
            return frameSize > 0 ? Math.max(1, Math.min(this.frameCount, Math.floor((floatData || pixelData).length / frameSize))) : 0;
        }
        return pixelData && pixelData.fragments ? this.getFrameFragments().length : 0;
    }

    // Returns the list of fragments that make up each frame.
    getFrameFragments() {
        if (this.frames) {
            return this.frames;
        }
        const { reader, frameCount, dataSet } = this;
        const isStart = ({ offset, length }) => length >= 2 && (reader.matches(offset, [ 0xFF, 0xD8 ]) || reader.matches(offset, [ 0xFF, 0x4F ]));
        let [ table, ...fragments ] = this.pixelData.fragments;
        if (table && isStart(table)) {
            // The first fragment ought to be a table, but some files don't have one.
            fragments = this.pixelData.fragments;
            table = null;
        }
        const starts = [];
        fragments.forEach((fragment, i) => (isStart(fragment) || i === 0) && starts.push(i));

        this.frames = [];
        if (fragments.length === 0) {
            return this.frames;
        }
        if (frameCount === 1) {
            this.frames.push(fragments);
            return this.frames;
        }
        let offsets = dataSet.getNumbers(0x7FE00001);
        if (offsets.length !== frameCount && table) {
            offsets = Array.from({ length: Math.floor(table.length / 4) }, (_, i) => dataSet.uintAt(table.offset + i * 4));
        }
        if (offsets.length === frameCount) {
            offsets.forEach((offset, i) => {
                const end = i + 1 < frameCount ? offsets[i + 1] : Infinity;
                const parts = fragments.filter((fragment) => {
                    const relative = fragment.offset - fragments[0].offset;
                    return relative >= offset && relative < end;
                });
                if (parts.length > 0) {
                    this.frames.push(parts);
                }
            });
        } else if (fragments.length <= frameCount) {
            this.frames = fragments.map((fragment) => [ fragment ]);
        } else {
            this.frames = starts.map((start, i) => fragments.slice(start, starts[i + 1]));
        }
        return this.frames;
    }

    decodeFrame(index) {
        const { width, height, pixelCount, components } = this;
        if (width < 1 || height < 1 || pixelCount * components > 1 << 28) {
            throw new Error("The DICOM image has invalid dimensions.");
        }
        if (this.floatData) {
            return this.renderFloat(index);
        }
        let image, isRaw = false;
        const compressed = this.getCompressedFrame(index);
        if (compressed) {
            image = this.decompress(compressed);
            isRaw = image.isRaw;
        } else {
            image = this.readFrame(index);
            isRaw = true;
        }

        const precision = isRaw ? this.bitsStored : image.precision;
        if (isRaw) {
            this.extractStoredBits(image.samples, image.components);
        } else if (this.isSigned && !image.isSigned && image.components === 1) {
            dicomExtendSign(image.samples, Math.min(this.bitsStored, image.precision));
        }
        if (image.components <= 2) {
            const palette = this.photometric === "PALETTECOLOR" ? this.readPalette() : null;
            return palette ? this.renderPalette(image, palette) : this.renderGrayscale(image, index);
        }
        return this.renderColor(image, precision);
    }

    // Returns the compressed data of a frame, or null if it's not compressed.
    getCompressedFrame(index) {
        const { reader, pixelData } = this;
        if (pixelData.fragments) {
            const parts = this.getFrameFragments()[index];
            const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
            parts.reduce((position, part) => {
                result.set(reader.bytesAt(part.offset, part.length), position);
                return position + part.length;
            }, 0);
            return result;
        }
        // Some files have compressed data that isn't marked as such.
        const { offset, length } = pixelData;
        const isCompressed = reader.matches(offset, [ 0xFF, 0xD8, 0xFF ]) || reader.matches(offset, [ 0xFF, 0x4F, 0xFF, 0x51 ]);
        return isCompressed && length < this.pixelCount * this.components * this.bitsAllocated / 8 ? reader.bytesAt(offset, length) : null;
    }

    decompress(data) {
        const startsWith = (...bytes) => bytes.every((b, i) => data[i] === b);
        if (startsWith(0xFF, 0xD8)) {
            // JPEG-LS differs only by the marker of its frame header.
            for (let p = 2; p + 4 <= data.length && data[p] === 0xFF;) {
                const marker = data[p + 1];
                if (marker === 0xF7) {
                    return jpegLsDecode(data);
                }
                p += marker === 0xFF ? 1 : 2 + ((data[p + 2] << 8) | data[p + 3]);
            }
            if (this.photometric === "RGB") {
                // This takes precedence over the usual rules, except for those about the Adobe marker.
                const image = jpegDecode(data, false);
                if (!image.adobe) {
                    return image;
                }
            }
            return jpegDecode(data, true);
        }
        if (startsWith(0xFF, 0x4F, 0xFF, 0x51) || startsWith(0, 0, 0, 0x0C, 0x6A, 0x50)) {
            return jpeg2000Decode(data);
        }
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        if (data.length >= 64 && (this.transferSyntax === DICOM_RLE || (view.getUint32(0, true) <= 15 && view.getUint32(4, true) === 64))) {
            return this.decompressRle(data, view);
        }
        throw new Error("Unsupported DICOM compression: " + (DICOM_UIDS[this.transferSyntax] || this.transferSyntax || "unknown"));
    }

    // Each segment has one byte of one component for all pixels, starting with the most
    // significant byte.
    decompressRle(data, view) {
        const { width, height, components, pixelCount } = this;
        const sampleSize = Math.ceil(this.bitsAllocated / 8);
        const count = Math.min(view.getUint32(0, true), 15, components * sampleSize);
        const samples = this.createSamples();
        const plane = new Uint8Array(pixelCount);
        let isTruncated = count < components * sampleSize;
        for (let i = 0; i < count; i++) {
            const start = view.getUint32(4 + i * 4, true);
            const next = i < 14 ? view.getUint32(8 + i * 4, true) : 0;
            plane.fill(0);
            isTruncated = unpackBits(data, start, next > start ? next : data.length, plane, 0, pixelCount) < pixelCount || isTruncated;
            for (let k = 0, p = Math.floor(i / sampleSize); k < pixelCount; k++, p += components) {
                samples[p] = samples[p] * 256 + plane[k];
            }
        }
        if (isTruncated) {
            this.reader.addWarning("The image data is truncated.");
        }
        return { width, height, components, samples, isRaw: true };
    }

    createSamples() {
        const count = this.pixelCount * this.components;
        return this.bitsAllocated > 31 ? new Float64Array(count) : new Int32Array(count);
    }

    readFrame(index) {
        const { width, height, components, pixelCount, bitsAllocated, pixelData, dataSet } = this;
        const samples = this.createSamples();
        const bytes = this.reader.bytesAt(pixelData.offset, pixelData.length);
        const result = { width, height, components, samples };
        const setSamples = (read) => {
            for (let i = 0; i < samples.length; i++) {
                // Either all components of each pixel are together, or all pixels of each component.
                const position = this.isPlanar && components > 1 ? (i % components) * pixelCount + Math.floor(i / components) : i;
                samples[i] = read(position);
            }
        };
        if (this.isSubsampled) {
            // Every two pixels are stored as Y1 Y2 Cb Cr.
            const start = index * pixelCount * 2;
            for (let i = 0; i < pixelCount; i++) {
                const pair = start + (i - (i % width) % 2) * 2;
                samples[i * 3] = bytes[pair + (i % width) % 2];
                samples[i * 3 + 1] = bytes[pair + 2];
                samples[i * 3 + 2] = bytes[pair + 3];
            }
        } else if (bitsAllocated === 1) {
            const start = index * samples.length;
            setSamples((i) => (bytes[(start + i) >> 3] >> ((start + i) & 7)) & 1);
        } else if (bitsAllocated === 12) {
            // Two samples are packed into three bytes.
            const start = index * samples.length * 1.5;
            setSamples((i) => {
                const p = start + (i >> 1) * 3;
                return i & 1 ? (bytes[p + 1] >> 4) | (bytes[p + 2] << 4) : bytes[p] | ((bytes[p + 1] & 0xF) << 8);
            });
        } else {
            const size = Math.ceil(bitsAllocated / 8), start = index * samples.length * size;
            const isLittle = dataSet.littleEndian;
            if (size === 1) {
                // In big-endian files, 8-bit samples can be swapped in pairs.
                const swap = !isLittle && pixelData.type === "OW" ? 1 : 0;
                setSamples((i) => bytes[(start + i) ^ swap]);
            } else {
                setSamples((i) => {
                    let value = 0;
                    for (let k = 0; k < size; k++) {
                        value = value * 256 + (bytes[start + i * size + (isLittle ? size - 1 - k : k)] || 0);
                    }
                    return value;
                });
            }
        }
        if (bytes.length < Math.floor(this.getFrameBits() / 8) * (index + 1)) {
            this.reader.addWarning("The image data is truncated.");
        }
        return result;
    }

    getFrameBits() {
        return this.pixelCount * (this.isSubsampled ? 16 : this.components * this.bitsAllocated);
    }

    // Removes the bits that aren't part of the sample, and applies the sign.
    extractStoredBits(samples, components) {
        const divisor = Math.pow(2, this.highBit + 1 - this.bitsStored), range = Math.pow(2, this.bitsStored);
        if (divisor > 1 || this.bitsStored < this.bitsAllocated) {
            for (let i = 0; i < samples.length; i++) {
                samples[i] = Math.floor(samples[i] / divisor) % range;
            }
        }
        if (this.isSigned && components === 1) {
            dicomExtendSign(samples, this.bitsStored);
        }
    }

    // Finds the data set that has an attribute. With multiple frames, it can be specific to
    // the frame.
    findAttribute(tag, group, frame) {
        const { dataSet } = this;
        if (dataSet.elements.has(tag)) {
            return dataSet;
        }
        const candidates = [ dataSet.getItems(0x52009230)[frame], dataSet.getItems(0x52009229)[0] ];
        return candidates.map((item) => item && item.getItems(group)[0]).find((item) => item && item.elements.has(tag)) || null;
    }

    // Reads a table that maps the values of samples. Returns a function.
    readTable(dataSet, descriptorTag, dataTag, outputRange) {
        const descriptor = dataSet.getNumbers(descriptorTag);
        const element = dataSet.elements.get(dataTag);
        if (descriptor.length < 3 || !element || element.length === 0) {
            return null;
        }
        const count = descriptor[0] || 65536;
        const first = this.isSigned && descriptor[1] >= 32768 ? descriptor[1] - 65536 : descriptor[1];
        const is8Bit = element.length <= count + 1;
        const bytes = dataSet.getBytes(element);
        const available = is8Bit ? Math.min(count, bytes.length) : Math.min(count, bytes.length >> 1);
        const values = Array.from({ length: available }, (_, i) => is8Bit ? bytes[i] : dataSet.ushortAt(element.offset + i * 2));
        const lookUp = (value) => values[Math.max(0, Math.min(values.length - 1, Math.round(value) - first))];
        if (!outputRange) {
            return lookUp;
        }
        // The number of bits in the descriptor isn't reliable, so scale by the actual values.
        const max = values.reduce((a, b) => Math.max(a, b), 1);
        return (value) => lookUp(value) * 255 / max;
    }

    /*
     Grayscale samples go through two steps: the "modality" transform turns them into physical
     units, and the "values of interest" transform selects the range that is displayed.
     */
    renderGrayscale(image, frame) {
        const { samples, components, width, height } = image;
        const { dataSet } = this;
        const hasPadding = dataSet.elements.has(0x00280120);
        const padding = hasPadding ? dataSet.getNumbers(0x00280120, this.isSigned)[0] : NaN;

        const rescale = this.findAttribute(0x00281053, 0x00289145, frame) || this.findAttribute(0x00281052, 0x00289145, frame);
        const slope = rescale && rescale.getNumber(0x00281053, 1) || 1, intercept = rescale ? rescale.getNumber(0x00281052, 0) : 0;
        const modalityItem = rescale ? null : dataSet.getItems(0x00283000)[0];
        const table = modalityItem ? this.readTable(modalityItem, 0x00283002, 0x00283006) : null;
        const toPhysical = table || ((value) => value * slope + intercept);

        let min = Infinity, max = -Infinity, low = Infinity, high = -Infinity;
        for (let i = 0; i < samples.length; i += components) {
            const value = samples[i];
            if (value < min) {
                min = value;
            }
            if (value > max) {
                max = value;
            }
            if (value !== padding) {
                low = value < low ? value : low;
                high = value > high ? value : high;
            }
        }
        if (low > high) {
            [ low, high ] = [ min, max ];
        }
        let [ lowest, highest ] = [ toPhysical(low), toPhysical(high) ];
        if (table) {
            // The table can be in any order.
            for (let value = low; value <= high; value++) {
                lowest = Math.min(lowest, table(value));
                highest = Math.max(highest, table(value));
            }
        }
        const toDisplay = this.getDisplayFunction(frame, Math.min(lowest, highest), Math.max(lowest, highest));
        const isInverted = this.photometric === "MONOCHROME1";
        const convert = (value) => {
            const result = toDisplay(toPhysical(value));
            return isInverted ? 255 - Math.max(0, Math.min(255, result)) : result;
        };
        // Look up the results if there are few different values.
        const cached = max - min < 0x20000 ? new Uint8ClampedArray(max - min + 1).map((_, i) => convert(min + i)) : null;
        const result = new ImageData(width, height);
        for (let i = 0, p = 0; p < result.data.length; i += components, p += 4) {
            result.data[p] = result.data[p + 1] = result.data[p + 2] = cached ? cached[samples[i] - min] : convert(samples[i]);
            result.data[p + 3] = 255;
        }
        return result;
    }

    // Returns the function that turns physical values into brightness, from 0 to 255.
    getDisplayFunction(frame, lowest, highest) {
        const window = this.findAttribute(0x00281050, 0x00289132, frame);
        if (window) {
            const center = window.getNumber(0x00281050, NaN), width = window.getNumber(0x00281051, NaN);
            const type = window.getString(0x00281056).toUpperCase();
            const isExact = type === "LINEAR_EXACT" || this.floatData;
            // Ignore ranges that don't include any of the image.
            if (width > 0 && (width >= 1 || isExact) && center + width / 2 >= lowest && center - width / 2 <= highest) {
                if (type === "SIGMOID") {
                    return (value) => 255 / (1 + Math.exp(-4 * (value - center) / width));
                } else if (isExact) {
                    return (value) => ((value - center) / width + 0.5) * 255;
                } else if (width === 1) {
                    return (value) => value > center - 0.5 ? 255 : 0;
                }
                return (value) => ((value - (center - 0.5)) / (width - 1) + 0.5) * 255;
            }
        }
        const item = this.dataSet.getItems(0x00283010)[0];
        const table = item ? this.readTable(item, 0x00283002, 0x00283006, true) : null;
        if (table) {
            return table;
        }
        return highest > lowest ? (value) => (value - lowest) * 255 / (highest - lowest) : () => 128;
    }

    renderFloat(index) {
        const { width, height, pixelCount, floatData, dataSet } = this;
        const size = floatData.tag === DICOM_DOUBLE_PIXEL_DATA ? 8 : 4;
        const start = index * pixelCount * size;
        const view = this.reader.viewAt(floatData.offset + start, Math.min(pixelCount * size, floatData.length - start));
        const samples = new Float64Array(pixelCount);
        for (let i = 0; (i + 1) * size <= view.byteLength; i++) {
            const value = size === 8 ? view.getFloat64(i * 8, dataSet.littleEndian) : view.getFloat32(i * 4, dataSet.littleEndian);
            samples[i] = isFinite(value) ? value : 0;
        }
        return this.renderGrayscale({ width, height, components: 1, samples }, index);
    }

    // Returns the lookup functions for red, green, and blue, or null if there is no valid palette.
    readPalette() {
        const { dataSet } = this;
        const tables = [ 1, 2, 3 ].map((i) => {
            const segments = dataSet.getNumbers(0x00281220 + i);
            const descriptor = dataSet.getNumbers(0x00281100 + i);
            const table = this.readTable(dataSet, 0x00281100 + i, 0x00281200 + i);
            if (table || segments.length === 0 || descriptor.length < 3) {
                return table;
            }
            const values = dicomExpandSegments(segments);
            const first = this.isSigned && descriptor[1] >= 32768 ? descriptor[1] - 65536 : descriptor[1];
            return (value) => values[Math.max(0, Math.min(values.length - 1, value - first))];
        });
        return tables.every((table) => table) ? tables : null;
    }

    renderPalette(image, tables) {
        const { samples, components, width, height } = image;
        const result = new ImageData(width, height), pixels = result.data;
        let max = 0;
        const colors = new Uint16Array(width * height * 3);
        for (let i = 0, p = 0; p < colors.length; i += components, p += 3) {
            for (let c = 0; c < 3; c++) {
                colors[p + c] = tables[c](samples[i]);
                max = Math.max(max, colors[p + c]);
            }
        }
        // Some files have values from 0 to 255 although they claim to have 16 bits.
        const shift = max > 255 ? 8 : 0;
        for (let i = 0, p = 0; i < colors.length; i += 3, p += 4) {
            pixels[p] = colors[i] >> shift;
            pixels[p + 1] = colors[i + 1] >> shift;
            pixels[p + 2] = colors[i + 2] >> shift;
            pixels[p + 3] = 255;
        }
        return result;
    }

    renderColor(image, precision) {
        const { samples, components, width, height } = image;
        const result = new ImageData(width, height), pixels = result.data;
        const type = image.colorConverted ? "RGB" : this.photometric;
        const scale = 255 / (Math.pow(2, precision) - 1);
        // The obsolete ARGB type has its alpha channel first.
        const first = type === "ARGB" && components >= 4 ? 1 : 0;
        for (let i = first, p = 0; p < pixels.length; i += components, p += 4) {
            const a = samples[i] * scale, b = samples[i + 1] * scale, c = samples[i + 2] * scale;
            let red = a, green = b, blue = c;
            if (type.startsWith("YBR_PARTIAL")) {
                const y = 1.1644 * (a - 16);
                red = y + 1.596 * (c - 128);
                green = y - 0.3918 * (b - 128) - 0.813 * (c - 128);
                blue = y + 2.0172 * (b - 128);
            } else if (type === "YBR_RCT") {
                green = a - Math.floor((b - 128 + c - 128) / 4);
                red = c - 128 + green;
                blue = b - 128 + green;
            } else if (type.startsWith("YBR")) {
                red = a + 1.402 * (c - 128);
                green = a - 0.344136 * (b - 128) - 0.714136 * (c - 128);
                blue = a + 1.772 * (b - 128);
            } else if (type === "CMYK" && components >= 4) {
                const white = 1 - samples[i + 3] * scale / 255;
                red = (255 - a) * white;
                green = (255 - b) * white;
                blue = (255 - c) * white;
            }
            pixels[p] = red;
            pixels[p + 1] = green;
            pixels[p + 2] = blue;
            pixels[p + 3] = 255;
        }
        return result;
    }
}

function dicomExtendSign(samples, bits) {
    const half = Math.pow(2, bits - 1);
    for (let i = 0; i < samples.length; i++) {
        if (samples[i] >= half) {
            samples[i] -= half * 2;
        }
    }
}

// Expands a palette that is stored as segments, each of which is a list of values, a gradient, or
// a repetition of earlier segments.
function dicomExpandSegments(data) {
    const result = [];
    const expand = (position, count, canRepeat) => {
        for (let n = 0; n < count && position + 1 < data.length && result.length < 65536; n++) {
            const type = data[position], length = data[position + 1];
            position += 2;
            if (type === 0) {
                result.push(...data.slice(position, position + length));
                position += length;
            } else if (type === 1) {
                const from = result.length > 0 ? result[result.length - 1] : 0, to = data[position++];
                for (let i = 1; i <= length; i++) {
                    result.push(Math.round(from + (to - from) * i / length));
                }
            } else if (type === 2 && canRepeat) {
                // The offset is in bytes.
                expand((data[position] + data[position + 1] * 65536) / 2, length, false);
                position += 2;
            } else {
                return;
            }
        }
    };
    expand(0, Infinity, true);
    return result;
}
