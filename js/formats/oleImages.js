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

// Image formats that are stored in OLE files: Microsoft Fax (AWD), and FlashPix (FPX).

const AWD_BAND_HEADER_SIZE = 12;
const AWD_MAX_DIMENSION = 32768;

const FPX_GLOBAL_NAMES = {
    1: "Code page", 0x10002: "Locked properties", 0x10003: "Title of transformed image", 0x10004: "Last modifier", 0x10100: "Visible outputs",
    0x10101: "Highest image number", 0x10102: "Highest transform number", 0x10103: "Highest operation number"
};
const FPX_CONTENTS_NAMES = {
    1: "Code page", 0x1000000: "Resolutions", 0x1000002: "Width", 0x1000003: "Height", 0x1000004: "Default display height", 0x1000005: "Default display width",
    0x1000006: "Display unit", 0x3000002: "Highest number of JPEG tables"
};
for (let i = 0; i < 16; i++) {
    [ "width", "height", "colors", "numerical format", "decimation method" ].forEach((name, k) => {
        FPX_CONTENTS_NAMES[0x2000000 + i * 0x10000 + k] = "Resolution " + i + ", " + name;
    });
}
for (let i = 1; i < 256; i++) {
    FPX_CONTENTS_NAMES[0x3000001 + i * 0x10000] = "JPEG tables " + i;
}
const FPX_INFO_NAMES = {
    1: "Code page", 0x21000000: "File source", 0x21000001: "Scene type", 0x21000002: "Creation path", 0x21000003: "Software", 0x21000004: "User-defined ID",
    0x21000005: "Sharpness approximation", 0x22000000: "Copyright", 0x22000001: "Legal broker for the original image", 0x22000002: "Legal broker for the digital image",
    0x22000003: "Authorship", 0x22000004: "Intellectual property notes", 0x23000000: "Test target", 0x23000002: "Group caption", 0x23000003: "Caption",
    0x23000004: "People", 0x23000007: "Things", 0x2300000A: "Date of the original image", 0x2300000B: "Events", 0x2300000C: "Places", 0x2300000F: "Content description notes",
    0x24000000: "Camera make", 0x24000001: "Camera model", 0x24000002: "Camera serial number", 0x25000000: "Capture date", 0x25000001: "Exposure time",
    0x25000002: "F-number", 0x25000003: "Exposure program", 0x25000004: "Brightness", 0x25000005: "Exposure bias", 0x25000006: "Subject distance",
    0x25000007: "Metering mode", 0x25000008: "Light source", 0x25000009: "Focal length", 0x2500000A: "Maximum aperture", 0x2500000B: "Flash", 0x2500000C: "Flash energy",
    0x2500000D: "Flash return", 0x2500000E: "Back light", 0x2500000F: "Subject location", 0x25000010: "Exposure index", 0x25000011: "Special effects filter",
    0x25000012: "Per-picture notes", 0x26000000: "Sensing method", 0x26000001: "Focal plane X resolution", 0x26000002: "Focal plane Y resolution",
    0x26000003: "Focal plane resolution unit", 0x26000007: "ISO speed", 0x27000000: "Film brand", 0x27000001: "Film category", 0x27000002: "Film size",
    0x27000003: "Film roll number", 0x27000004: "Film frame number", 0x28000000: "Scanner make", 0x28000001: "Scanner model", 0x28000002: "Scanner serial number",
    0x28000003: "Scan software", 0x28000004: "Scan software revision", 0x28000005: "Service bureau", 0x28000006: "Scan operator", 0x28000008: "Scan date",
    0x29000000: "Original scanned image size", 0x29000001: "Original document size", 0x29000002: "Original medium", 0x29000003: "Type of original"
};
const FPX_COMPRESSION_NAMES = { 0: "None", 1: "Single color", 2: "JPEG", 0xFFFFFFFF: "No data" };
const FPX_SPACES = [ "Colorless", "Monochrome", "PhotoYCC", "RGB" ];
const FPX_STREAM_HEADER_SIZE = 28;

function oleFindChild(storage, name) {
    return storage ? storage.children.find((entry) => entry.name.toLowerCase() === name.toLowerCase()) : undefined;
}

// Reads a fax. Each stream in the Documents storage is a document of one or more pages.
function awdAddDocuments(node, file, reader) {
    const documents = oleFindChild(file.root, "Documents");
    const streams = (documents ? documents.children : []).filter((entry) => entry.type === OLE_STREAM);
    const settings = oleFindChild(oleFindChild(file.root, "Persistent Information"), "Global Information");
    const order = oleFindChild(settings, "Display Order");
    if (order) {
        const names = decodeString(file.read(order), "windows-1252", true).toLowerCase().split("\0");
        const getIndex = (entry) => names.includes(entry.name.toLowerCase()) ? names.indexOf(entry.name.toLowerCase()) : names.length;
        streams.sort((a, b) => getIndex(a) - getIndex(b));
    }

    const pages = [];
    streams.forEach((entry) => {
        const child = node.add("Document", entry.name);
        const data = new DataReader(file.read(entry));
        try {
            awdReadDocument(child, data, pages, reader);
        } catch (e) {
            reader.addWarning("Error while reading fax document: " + e);
        }
    });
    if (pages.length > 0) {
        reader.setContent({ type: "bitmap", pageCount: pages.length, getPage: (i) => awdDecodePage(pages[i]) });
    } else {
        reader.addWarning("The fax has no pages.");
    }
}

// A document is a series of records, which are either markers or parts ("bands") of a page.
function awdReadDocument(node, data, pages, reader) {
    let resolution = [ 0, 0 ], bands = [], position = 0;
    const finishPage = () => {
        const width = Math.max(0, ...bands.map((band) => band.width)), height = bands.reduce((sum, band) => sum + band.height, 0);
        if (width > 0 && height > 0) {
            pages.push({ data, bands, width, height, resolution });
            const page = node.add("Page " + pages.length);
            page.add("Size", width + " × " + height);
            page.add("Bands", bands.length);
            page.add("Compressed size", bands.reduce((sum, band) => sum + band.size, 0) + " bytes");
        }
        bands = [];
    };
    while (position + 2 <= data.length()) {
        const size = data.ushortLeAt(position), start = position + 2;
        position = start + size;
        if (position > data.length()) {
            reader.addWarning("A fax document is truncated.");
            break;
        }
        const tag = size >= 4 ? data.getAsciiStringAt(start, 4) : "";
        if (tag === "AWPI" && size >= 18) {
            resolution = [ data.ushortLeAt(start + 14), data.ushortLeAt(start + 16) ];
            node.add("Page width", data.uintLeAt(start + 6));
            node.add("Band height", data.uintLeAt(start + 10));
            node.add("Resolution", resolution.join(" × ") + " dpi");
        } else if (tag === "PAGE") {
            finishPage();
        } else if (tag === "ENDJ") {
            break;
        } else if (size >= AWD_BAND_HEADER_SIZE && !/^[A-Z]{4}$/.test(tag)) {
            bands.push({ height: data.ushortLeAt(start + 8), width: data.ushortLeAt(start + 10), offset: start + AWD_BAND_HEADER_SIZE, size: size - AWD_BAND_HEADER_SIZE });
        }
    }
    finishPage();
}

function awdDecodePage({ data, bands, width, height, resolution }) {
    // The rows are repeated if the vertical resolution is lower.
    const [ xResolution, yResolution ] = resolution;
    const scale = xResolution > yResolution && yResolution > 0 ? Math.min(4, Math.round(xResolution / yResolution)) : 1;
    if (width > AWD_MAX_DIMENSION || height * scale > AWD_MAX_DIMENSION) {
        throw new Error("The page is too large.");
    }
    const image = new ImageData(width, height * scale);
    const pixels = new Uint32Array(image.data.buffer).fill(0xFFFFFFFF);
    let y = 0;
    for (const band of bands) {
        const bits = ccittDecode(data.bytesAt(band.offset, band.size), band.width, band.height, { scheme: "G4", lsbFirst: true });
        for (let row = 0; row < band.height; row++, y += scale) {
            const start = y * width;
            for (let x = 0; x < band.width; x++) {
                if (bits[row * band.width + x]) {
                    pixels[start + x] = 0xFF000000;
                }
            }
            for (let i = 1; i < scale; i++) {
                pixels.copyWithin(start + i * width, start, start + width);
            }
        }
    }
    return image;
}

// Reads a FlashPix file. It has one or more image objects, each with several resolutions.
function fpxAddImages(node, file, reader) {
    const describe = (parent, storage, name, label, names) => {
        const entry = oleFindChild(storage, name);
        try {
            if (entry) {
                oleAddProperties(parent.add(label), file.read(entry), names, reader);
            }
        } catch (e) {
            reader.addWarning("Error while reading FlashPix properties: " + e);
        }
    };
    describe(node, file.root, "\x05Global Info", "Global information", FPX_GLOBAL_NAMES);
    describe(node, file.root, "\x05Image Info", "Image information", FPX_INFO_NAMES);

    const isImage = (entry) => !!oleFindChild(entry, "\x05Image Contents");
    const objects = isImage(file.root) ? [ file.root ] : file.root.children.filter((entry) => /^Data Object Store /i.test(entry.name) && isImage(entry))
        .sort((a, b) => a.name < b.name ? -1 : 1);
    if (objects.length === 0) {
        throw new Error("The FlashPix file has no images.");
    }
    objects.forEach((storage) => {
        const child = node.add("Image", storage === file.root ? "" : storage.name);
        describe(child, storage, "\x05Image Contents", "Contents", FPX_CONTENTS_NAMES);
        fpxGetResolutions(storage).forEach((resolution) => {
            const part = child.add("Resolution " + resolution.index);
            try {
                fpxDescribeResolution(part, new FpxImage(file, storage, resolution));
            } catch (e) {
                part.value = e.message || String(e);
            }
        });
    });

    // The image to show can be the result of editing the original image, if it's stored.
    let selected = objects[0];
    const globalInfo = oleFindChild(file.root, "\x05Global Info");
    if (globalInfo) {
        const outputs = new FpxProperties(file.read(globalInfo)).getNumbers(0x10100);
        if (outputs && outputs.length > 0) {
            selected = objects.find((storage) => storage.name.toLowerCase() === "data object store " + String(outputs[0]).padStart(6, "0")) || selected;
        }
    }
    reader.setContent({
        type: "bitmap",
        pageCount: 1,
        getPage: () => {
            const resolutions = fpxGetResolutions(selected);
            if (resolutions.length === 0) {
                throw new Error("The FlashPix image has no resolutions.");
            }
            return new FpxImage(file, selected, resolutions[resolutions.length - 1]).decode();
        }
    });
}

function fpxGetResolutions(storage) {
    return storage.children.map((entry) => ({ storage: entry, index: /^Resolution \d+$/i.test(entry.name) ? Number(entry.name.slice(11)) : -1 }))
        .filter(({ index }) => index >= 0 && index < 256)
        .sort((a, b) => a.index - b.index);
}

function fpxDescribeResolution(node, image) {
    node.add("Size", image.width + " × " + image.height);
    node.add("Tile size", image.tileWidth + " × " + image.tileHeight);
    node.add("Tiles", image.tileCount);
    const counts = new Map();
    for (let i = 0; i < image.tileCount; i++) {
        const { compression } = image.getTile(i);
        counts.set(compression, (counts.get(compression) || 0) + 1);
    }
    node.add("Compression", Array.from(counts.entries(), ([ compression, count ]) => describeEnum(compression, FPX_COMPRESSION_NAMES)
        + (counts.size > 1 ? ": " + count + " tiles" : "")).join(", "));
    node.add("Channels", image.channelCount);
    node.add("Color space", (FPX_SPACES[image.space] || "Unknown") + (image.opacity >= 0 ? ", with opacity" : ""));
}

// Gives access to the values of a property set.
class FpxProperties {

    constructor(bytes) {
        const reader = this.reader = new DataReader(bytes);
        this.positions = new Map();
        const start = reader.uintLeAt(44), count = reader.uintLeAt(start + 4);
        for (let i = 0; i < count && start + 16 + i * 8 <= bytes.length; i++) {
            this.positions.set(reader.uintLeAt(start + 8 + i * 8), start + reader.uintLeAt(start + 12 + i * 8));
        }
    }

    getNumbers(id) {
        const { reader } = this;
        const position = this.positions.get(id);
        if (position === undefined || ![ 0x1003, 0x1013 ].includes(reader.uintLeAt(position))) {
            return null;
        }
        const count = Math.min(reader.uintLeAt(position + 4), (reader.length() - position - 8) >> 2);
        return Array.from({ length: count }, (_, i) => reader.uintLeAt(position + 8 + i * 4));
    }

    getBytes(id) {
        const { reader } = this;
        const position = this.positions.get(id);
        return position === undefined || reader.uintLeAt(position) !== 65 ? null : reader.bytesAt(position + 8, reader.uintLeAt(position + 4));
    }
}

// One resolution of an image. It's divided into tiles, which are compressed separately.
class FpxImage {

    constructor(file, imageStorage, resolution) {
        this.file = file;
        this.properties = new FpxProperties(file.read(oleFindChild(imageStorage, "\x05Image Contents")));
        const headerEntry = oleFindChild(resolution.storage, "Subimage 0000 Header");
        this.dataEntry = oleFindChild(resolution.storage, "Subimage 0000 Data");
        if (!headerEntry || !this.dataEntry) {
            throw new Error("The FlashPix image has no data.");
        }
        const header = this.header = new DataReader(file.read(headerEntry));
        const uint = (offset) => header.uintLeAt(FPX_STREAM_HEADER_SIZE + offset);
        this.width = uint(4);
        this.height = uint(8);
        this.tileWidth = uint(16);
        this.tileHeight = uint(20);
        this.channelCount = uint(24);
        this.tablePosition = FPX_STREAM_HEADER_SIZE + uint(28);
        this.entrySize = uint(32);
        if (this.width < 1 || this.height < 1 || this.width * this.height > 0x1FFFFFFF) {
            throw new Error("The FlashPix image has invalid dimensions.");
        }
        if (this.tileWidth < 1 || this.tileHeight < 1 || this.tileWidth > 4096 || this.tileHeight > 4096 || this.entrySize < 16) {
            throw new Error("The FlashPix image has invalid tiles.");
        }
        if (this.channelCount < 1 || this.channelCount > 4) {
            throw new Error("Unsupported number of FlashPix channels: " + this.channelCount);
        }
        this.tilesAcross = Math.ceil(this.width / this.tileWidth);
        this.tileCount = this.tilesAcross * Math.ceil(this.height / this.tileHeight);
        if (uint(12) < this.tileCount || this.tablePosition + this.tileCount * this.entrySize > header.length()) {
            throw new Error("The FlashPix image is missing some of its tiles.");
        }
        this.readColors(resolution.index * 0x10000);
    }

    // Finds out which channel has which color. In the codes, the upper half is the color space.
    readColors(resolutionId) {
        const { properties, channelCount } = this;
        const format = properties.getNumbers(0x2000003 + resolutionId);
        if (format && format.some((type) => type !== 17)) {
            throw new Error("Only FlashPix images with 8 bits per channel are supported.");
        }
        const bytes = properties.getBytes(0x2000002 + resolutionId);
        const data = bytes ? new DataReader(bytes) : null;
        if (!data || data.length() < 8 + channelCount * 4 || data.uintLeAt(4) !== channelCount) {
            throw new Error("The FlashPix image doesn't tell what its colors are.");
        }
        this.colors = [ -1, -1, -1 ];
        this.opacity = -1;
        this.isPremultiplied = false;
        let opacitySpace = -1;
        this.space = -1;
        for (let i = 0; i < channelCount; i++) {
            const code = data.uintLeAt(8 + i * 4);
            const space = (code >>> 16) & 0x7FFF, color = code & 0x7FFF;
            if (color === 0x7FFE) {
                this.opacity = i;
                opacitySpace = space;
            } else if (color > 2) {
                throw new Error("Unsupported FlashPix channel: " + color);
            } else {
                this.space = space;
                this.colors[color] = i;
                this.isPremultiplied = this.isPremultiplied || (code & 0x8000) !== 0;
            }
        }
        this.space = this.space < 0 ? opacitySpace : this.space;
        const needed = [ 0, 1, 3, 3 ][this.space];
        if (needed === undefined || this.colors.slice(0, needed).includes(-1) || (needed === 0 && this.opacity < 0)) {
            throw new Error("Unsupported FlashPix color space: " + this.space);
        }
    }

    getTile(index) {
        const position = this.tablePosition + index * this.entrySize;
        const [ offset, size, compression, subtype ] = [ 0, 4, 8, 12 ].map((k) => this.header.uintLeAt(position + k));
        return { offset, size, compression, subtype };
    }

    decode() {
        const { width, height, channelCount, tileWidth, tileHeight } = this;
        this.data = this.file.read(this.dataEntry);
        const samples = new Uint8Array(width * height * channelCount);
        let failed = 0, error = null;
        for (let i = 0; i < this.tileCount; i++) {
            const x = i % this.tilesAcross * tileWidth, y = Math.floor(i / this.tilesAcross) * tileHeight;
            try {
                const tile = this.decodeTile(this.getTile(i));
                if (!tile) {
                    continue;
                }
                const rows = Math.min(tileHeight, height - y, tile.height), rowSize = Math.min(tileWidth, width - x, tile.width) * channelCount;
                for (let row = 0; row < rows; row++) {
                    const start = row * tile.width * channelCount;
                    samples.set(tile.samples.subarray(start, start + rowSize), ((y + row) * width + x) * channelCount);
                }
            } catch (e) {
                failed++;
                error = e;
            }
        }
        if (failed === this.tileCount) {
            throw error;
        } else if (failed > 0) {
            this.file.reader.addWarning(failed + " tiles of the image are damaged: " + error);
        }
        return this.toImageData(samples);
    }

    decodeTile({ offset, size, compression, subtype }) {
        const { data, channelCount, tileWidth, tileHeight } = this;
        const input = data.subarray(FPX_STREAM_HEADER_SIZE + offset, FPX_STREAM_HEADER_SIZE + offset + size);
        const length = tileWidth * tileHeight * channelCount;
        switch (compression) {
            case 0:
                return { width: tileWidth, height: tileHeight, samples: input.subarray(0, length) };
            case 1:
                return { width: tileWidth, height: tileHeight, samples: new Uint8Array(length).map((_, i) => subtype >>> ((i % channelCount) * 8)) };
            case 2:
                return this.decodeJpegTile(input, ((subtype >>> 16) & 0xFF) === 1, subtype >>> 24);
            case 0xFFFFFFFF:
                return null;
        }
        throw new Error("Unsupported FlashPix compression: " + compression);
    }

    // The quantization and Huffman tables are usually shared by all tiles.
    decodeJpegTile(input, isConverted, tableIndex) {
        const { channelCount } = this;
        const tables = tableIndex > 0 ? this.properties.getBytes(0x3000001 + tableIndex * 0x10000) : null;
        const image = jpegDecode(jpegAddTables(tables, input), false);
        const { samples } = image;
        if (image.components !== channelCount || image.precision !== 8) {
            throw new Error("Unsupported kind of JPEG data in FlashPix image.");
        }
        if (isConverted && this.space === 3 && channelCount >= 3) {
            jpegConvertYccToRgb(samples, 8, channelCount);
            if (this.opacity >= 0) {
                // In this case the colors are stored inverted.
                for (let i = 0; i + 2 < samples.length; i += channelCount) {
                    samples[i] = 255 - samples[i];
                    samples[i + 1] = 255 - samples[i + 1];
                    samples[i + 2] = 255 - samples[i + 2];
                }
            }
        }
        return { width: image.width, height: image.height, samples };
    }

    toImageData(samples) {
        const { width, height, channelCount, colors, opacity, space } = this;
        const image = new ImageData(width, height), pixels = image.data;
        const isPremultiplied = this.isPremultiplied && opacity >= 0;
        for (let i = 0, p = 0; p < pixels.length; i += channelCount, p += 4) {
            const alpha = opacity >= 0 ? samples[i + opacity] : 255;
            const getColor = (k) => {
                const value = colors[k] >= 0 ? samples[i + colors[k]] : 0;
                return !isPremultiplied ? value : alpha === 0 ? 0 : Math.min(255, Math.floor((value * 255 + (alpha >> 1)) / alpha));
            };
            if (space === 0) {
                // Only opacity, which is shown as shades of gray.
                pixels[p] = pixels[p + 1] = pixels[p + 2] = alpha;
                pixels[p + 3] = 255;
                continue;
            }
            const first = getColor(0);
            if (space === 1) {
                pixels[p] = pixels[p + 1] = pixels[p + 2] = first;
            } else if (space === 2) {
                // PhotoYCC, as defined in section 5.3.1 of the FlashPix specification
                const luma = first * 1.402;
                const red = luma + (getColor(2) - 137) * 255 / 135.64, blue = luma + (getColor(1) - 156) * 255 / 111.4;
                pixels[p] = red;
                pixels[p + 1] = (luma - 0.299 * red - 0.114 * blue) / 0.587;
                pixels[p + 2] = blue;
            } else {
                pixels[p] = first;
                pixels[p + 1] = getColor(1);
                pixels[p + 2] = getColor(2);
            }
            pixels[p + 3] = alpha;
        }
        return image;
    }
}
