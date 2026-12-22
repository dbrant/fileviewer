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

// Camera raw formats that have a structure of their own: Canon CRW, Minolta MRW, and Sigma X3F.
// What gets displayed is the picture that the camera made from the raw data. The formats that are
// based on TIFF are in fileTiff.js, Canon CR3 is in fileMov.js, and Fujifilm RAF is in fileRaf.js.

const CRW_TAGS = {
    0x0805: "Description", 0x080A: "Make and model", 0x080B: "Firmware version", 0x080C: "Component version", 0x080D: "ROM operation mode", 0x0810: "Owner name",
    0x0815: "Image type", 0x0816: "Original file name", 0x0817: "Thumbnail file name", 0x100A: "Target image type", 0x1010: "Shutter release method",
    0x1011: "Shutter release timing", 0x1016: "Release setting", 0x101C: "Base ISO", 0x1028: "Flash info", 0x1029: "Focal length", 0x102A: "Shot info",
    0x102D: "Camera settings", 0x1030: "White sample", 0x1031: "Sensor info", 0x1033: "Custom functions", 0x1038: "AF info", 0x1093: "File info",
    0x10A9: "Color balance", 0x10AE: "Color temperature", 0x10B4: "Color space", 0x10B5: "Raw JPEG info", 0x1803: "Image format", 0x1804: "Record ID",
    0x1806: "Self-timer time", 0x1807: "Target distance setting", 0x180B: "Serial number", 0x180E: "Time stamp", 0x1810: "Image info", 0x1813: "Flash info",
    0x1814: "Measured EV", 0x1817: "File number", 0x1818: "Exposure info", 0x1834: "Model ID", 0x1835: "Decoder table", 0x183B: "Serial number format",
    0x2005: "Raw data", 0x2007: "Preview image", 0x2008: "Thumbnail image", 0x2804: "Image description", 0x2807: "Camera object", 0x3002: "Shooting record",
    0x3003: "Measured info", 0x3004: "Camera specification", 0x300A: "Image properties", 0x300B: "Exif information"
};

const X3F_SECTION_NAMES = {
    "PROP": "Properties", "IMAG": "Image", "IMA2": "Image", "CAMF": "Camera metadata", "ICCP": "ICC profile"
};
const X3F_IMAGE_TYPES = { 1: "Raw", 2: "Processed for preview", 3: "Raw" };
const X3F_IMAGE_FORMATS = {
    3: "Uncompressed, 24 bits per pixel", 6: "Huffman-coded, 10 bits per sample", 11: "Huffman-coded, 8 bits per sample", 18: "JPEG", 30: "TRUE engine",
    31: "TRUE engine", 35: "TRUE engine", 37: "TRUE engine"
};

const RAW_MAX_DEPTH = 8;

// Reads a CIFF file. It consists of nested heaps, which have a table of records at the end.
function parseCrw(reader) {
    const results = new ResultNode("CRW structure");
    const previews = new PreviewFinder(reader);
    try {
        const littleEndian = reader.matches(0, "II");
        const headerSize = reader.uintAt(2, littleEndian);
        results.add("Byte order", littleEndian ? "Little-endian" : "Big-endian");
        results.add("Header size", headerSize + " bytes");
        results.add("Version", reader.ushortAt(16, littleEndian) + "." + reader.ushortAt(14, littleEndian));
        if (headerSize < 14 || headerSize >= reader.length()) {
            throw new Error("Invalid header size.");
        }
        crwAddHeap(results, reader, headerSize, reader.length(), littleEndian, previews, 0);
    } catch (e) {
        reader.addWarning("Error while reading CRW: " + e);
    }
    rawSetPreview(reader, previews);
    return results;
}

function crwAddHeap(node, reader, start, end, littleEndian, previews, depth) {
    const table = end - start >= 6 ? start + reader.uintAt(end - 4, littleEndian) : end;
    if (table > end - 6) {
        reader.addWarning("A heap has no valid table of records.");
        return;
    }
    const count = Math.min(reader.ushortAt(table, littleEndian), Math.floor((end - table - 2) / 10));
    addLimited(node, count, (i) => {
        const record = table + 2 + i * 10;
        const code = reader.ushortAt(record, littleEndian);
        // The top two bits tell whether the value is in the table itself, and the next three
        // are the type of the value.
        const isInline = (code & 0xC000) === 0x4000;
        const tag = code & 0x3FFF, type = (tag >> 11) & 7;
        const size = isInline ? 8 : reader.uintAt(record + 2, littleEndian);
        const position = isInline ? record + 2 : start + reader.uintAt(record + 6, littleEndian);
        const child = node.add("[" + toHex(tag, 4) + "] " + (CRW_TAGS[tag] || "Unknown tag"));
        if (position + size > end) {
            child.value = "Invalid position";
            return;
        }
        if (type === 5 || type === 6) {
            child.value = size + " bytes";
            if (depth < RAW_MAX_DEPTH) {
                crwAddHeap(child, reader, position, position + size, littleEndian, previews, depth + 1);
            }
            return;
        }
        if ((tag === 0x2007 || tag === 0x2008) && previews.addImage(child, "JPEG image", position, size)) {
            child.value = size + " bytes";
            return;
        }
        crwDescribeValue(child, reader, tag, type, position, size, littleEndian);
        if (tag === 0x1810 && size >= 16) {
            const rotation = (((reader.uintAt(position + 12, littleEndian) | 0) % 360) + 360) % 360;
            previews.orientation = { 90: 6, 180: 3, 270: 8 }[rotation] || 1;
        }
    });
}

function crwDescribeValue(node, reader, tag, type, position, size, littleEndian) {
    const uint = (offset) => reader.uintAt(position + offset, littleEndian);
    if (tag === 0x1810 && size >= 28) {
        node.add("Size", uint(0) + " × " + uint(4));
        node.add("Pixel aspect ratio", formatNumber(littleEndian ? reader.floatLeAt(position + 8) : reader.floatBeAt(position + 8)));
        node.add("Rotation", (uint(12) | 0) + " degrees");
        node.add("Bits per component", uint(16));
        node.add("Bits per pixel", uint(20));
        node.add("Color", uint(24) ? "Yes" : "No");
    } else if (tag === 0x180E && size >= 8) {
        // The camera has no time zone, so this is really its local time.
        node.value = formatDate(uint(0) * 1000).replace(" UTC", "");
    } else if (type === 1) {
        node.value = reader.getAsciiStringAt(position, size).replace(/\0+$/, "").replace(/\0+/g, "; ");
    } else if (type === 2 || type === 3) {
        const itemSize = type === 2 ? 2 : 4, count = Math.min(Math.floor(size / itemSize), 64);
        const values = Array.from({ length: count }, (_, i) => type === 2 ? reader.ushortAt(position + i * 2, littleEndian) : uint(i * 4));
        node.value = values.join(" ") + (size > count * itemSize ? " … (" + Math.floor(size / itemSize) + " values)" : "");
    } else {
        node.value = size > 64 ? size + " bytes" : formatHexBytes(reader.bytesAt(position, size), 64);
    }
}

// Reads a Minolta file, which starts with a series of blocks, followed by the data from the sensor.
function parseMrw(reader) {
    const results = new ResultNode("MRW structure");
    const previews = new PreviewFinder(reader);
    try {
        const end = Math.min(8 + reader.uintBeAt(4), reader.length());
        results.add("Data from the sensor", "at offset " + (8 + reader.uintBeAt(4)));
        for (let position = 8; position + 8 <= end;) {
            const type = reader.getAsciiStringAt(position + 1, 3), size = reader.uintBeAt(position + 4), start = position + 8;
            const ushort = (offset) => reader.ushortBeAt(start + offset);
            const names = { "PRD": "Picture dimensions", "TTW": "Metadata", "WBG": "White balance gains", "RIF": "Requested image format" };
            const node = results.add(type + (names[type] ? " (" + names[type] + ")" : ""), size + " bytes");
            if (type === "PRD" && size >= 24) {
                node.add("Version", reader.getAsciiStringAt(start, 8));
                node.add("Sensor size", ushort(10) + " × " + ushort(8));
                node.add("Image size", ushort(14) + " × " + ushort(12));
                node.add("Bits per sample, as stored", reader.byteAt(start + 16));
                node.add("Bits per sample", reader.byteAt(start + 17));
                node.add("Storage method", describeEnum(reader.byteAt(start + 18), { 0x52: "Not packed", 0x59: "Packed" }));
                node.add("Color filter pattern", describeEnum(ushort(22), { 1: "RGGB", 4: "GBRG" }));
            } else if (type === "WBG" && size >= 12) {
                const gains = [ 0, 1, 2, 3 ].map((i) => ushort(4 + i * 2) / (64 << reader.byteAt(start + i)));
                node.add("Gains", gains.map((gain) => formatNumber(gain)).join(", "));
            } else if (type === "TTW") {
                addTiffStructure(node, reader, start, { previews });
            } else {
                node.add("Data", formatHexBytes(reader.bytesAt(start, Math.min(size, 64)), 64));
            }
            position = start + size;
        }
    } catch (e) {
        reader.addWarning("Error while reading MRW: " + e);
    }
    rawSetPreview(reader, previews);
    return results;
}

// Reads a Sigma file. It has a directory of sections, whose position is at the end of the file.
function parseX3f(reader) {
    const results = new ResultNode("X3F structure");
    const previews = new PreviewFinder(reader);
    const bitmaps = [];
    try {
        const minor = reader.ushortLeAt(4), major = reader.ushortLeAt(6);
        const header = results.add("Header");
        header.add("Version", major + "." + minor);
        header.add("Unique identifier", formatHexBytes(reader.bytesAt(8, 16), 16));
        if (major < 4) {
            header.add("Mark bits", toHex(reader.uintLeAt(24)));
            header.add("Image size", reader.uintLeAt(28) + " × " + reader.uintLeAt(32));
            header.add("Rotation", reader.uintLeAt(36) + " degrees");
            if (major * 100 + minor >= 201) {
                header.add("White balance", reader.getAsciiStringAt(40, 32).replace(/\0[^]*/, ""));
            }
        }

        const directory = reader.uintLeAt(reader.length() - 4);
        if (!reader.matches(directory, "SECd")) {
            throw new Error("The file has no valid directory of sections, so it's probably truncated.");
        }
        const count = Math.min(reader.uintLeAt(directory + 8), Math.floor((reader.length() - directory - 12) / 12));
        addLimited(results, count, (i) => {
            const entry = directory + 12 + i * 12;
            const start = reader.uintLeAt(entry), size = reader.uintLeAt(entry + 4), type = reader.getAsciiStringAt(entry + 8, 4);
            const node = results.add(type + (X3F_SECTION_NAMES[type] ? " (" + X3F_SECTION_NAMES[type] + ")" : ""), size + " bytes");
            node.add("Offset", start);
            try {
                if (type === "PROP") {
                    x3fAddProperties(node, reader, start);
                } else if (type === "IMAG" || type === "IMA2") {
                    x3fAddImage(node, reader, start, size, previews, bitmaps);
                }
            } catch (e) {
                reader.addWarning("Error while reading " + type + " section: " + e);
            }
        });
    } catch (e) {
        reader.addWarning("Error while reading X3F: " + e);
    }
    rawSetPreview(reader, previews);
    if (previews.candidates.length === 0 && bitmaps.length > 0) {
        const largest = bitmaps.reduce((a, b) => b.width * b.height > a.width * a.height ? b : a);
        reader.setContent({ type: "bitmap", pageCount: 1, getPage: () => x3fDecodeBitmap(reader, largest) });
    }
    return results;
}

function x3fAddImage(node, reader, start, size, previews, bitmaps) {
    if (!reader.matches(start, "SECi")) {
        throw new Error("Invalid signature.");
    }
    const [ type, format, width, height, rowSize ] = [ 8, 12, 16, 20, 24 ].map((offset) => reader.uintLeAt(start + offset));
    node.add("Type", describeEnum(type, X3F_IMAGE_TYPES));
    node.add("Format", describeEnum(format, X3F_IMAGE_FORMATS));
    node.add("Size", width + " × " + height);
    if (rowSize > 0) {
        node.add("Row size", rowSize + " bytes");
    }
    if (!previews.addImage(node, "JPEG image", start + 28, size - 28) && format === 3 && width > 0 && height > 0
        && rowSize >= width * 3 && start + 28 + rowSize * height <= reader.length()) {
        bitmaps.push({ position: start + 28, width, height, rowSize });
    }
}

function x3fDecodeBitmap(reader, { position, width, height, rowSize }) {
    const image = new ImageData(width, height);
    for (let y = 0, p = 0; y < height; y++) {
        const row = reader.bytesAt(position + y * rowSize, width * 3);
        for (let x = 0; x < width * 3; x += 3, p += 4) {
            image.data[p] = row[x];
            image.data[p + 1] = row[x + 1];
            image.data[p + 2] = row[x + 2];
            image.data[p + 3] = 255;
        }
    }
    return image;
}

// The properties are pairs of positions in a list of characters.
function x3fAddProperties(node, reader, start) {
    if (!reader.matches(start, "SECp")) {
        throw new Error("Invalid signature.");
    }
    const count = reader.uintLeAt(start + 8), characters = start + 24 + count * 8, end = characters + reader.uintLeAt(start + 20) * 2;
    const getText = (index) => {
        const position = characters + index * 2;
        return reader.getStringAt(position, Math.max(0, Math.min(1000, end - position)), "utf-16le").replace(/\0[^]*/, "");
    };
    addLimited(node, count, (i) => node.add(getText(reader.uintLeAt(start + 24 + i * 8)), getText(reader.uintLeAt(start + 28 + i * 8))));
}

function rawSetPreview(reader, previews) {
    const blob = previews.getBlob();
    if (blob) {
        reader.setEmbeddedPreview(blob);
    }
}
