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
 Lytro cameras record the direction of the light along with its intensity, which makes it possible
 to focus a picture after it was taken.

 A file is a series of sections, which have either metadata or a binary resource, and are
 identified by a hash of their contents. The first metadata section is the table of contents.
 The pictures can be:

 - The raw data from the sensor, which has an array of tiny lenses in front of it. It's displayed
   with the correct colors, but looks like it's seen through a honeycomb. Making an ordinary
   photo from it takes calibration data for the specific camera.
 - A "refocus stack" made by Lytro's software: JPEG images focused at different depths.
 */
const LFP_SIGNATURE_END = [ 0x0D, 0x0A, 0x1A, 0x0A ];
const LFP_SECTION_HEADER_SIZE = 16;
const LFP_SECTION_NAME_SIZE = 80;
const LFP_MAX_METADATA_SIZE = 1 << 24;
const LFP_MAX_DEPTH = 20;

function parseLfp(reader) {
    const results = new ResultNode("LFP structure");
    try {
        results.add("Version", reader.uintBeAt(8));
        const file = new LfpFile(reader);
        file.addSections(results);
        if (file.pages.length > 0) {
            reader.setContent({
                type: "bitmap",
                pageCount: file.pages.length,
                pageLabel: "Image",
                getPage: (i) => file.getPage(i),
                getPageName: (i) => file.pages[i].name,
                firstPage: file.firstPage
            });
        } else {
            reader.addWarning("The file has no images that can be displayed.");
        }
    } catch (e) {
        reader.addWarning("Error while reading LFP: " + e);
    }
    return results;
}

class LfpFile {

    constructor(reader) {
        this.reader = reader;
        this.sections = new Map();
        this.pages = [];
        this.firstPage = 0;
        this.readSections();
        const contents = Array.from(this.sections.values()).find((section) => section.isMetadata);
        if (!contents) {
            throw new Error("The file has no table of contents.");
        }
        this.contents = contents;
        this.findPages(this.readMetadata(contents));
    }

    readSections() {
        const { reader } = this;
        const headerSize = LFP_SECTION_HEADER_SIZE + LFP_SECTION_NAME_SIZE;
        let position = LFP_SECTION_HEADER_SIZE + reader.uintBeAt(12);
        while (position + headerSize <= reader.length()) {
            const size = reader.uintBeAt(position + 12), start = position + headerSize;
            if (!reader.matches(position, [ 0x89, 0x4C, 0x46 ]) || !reader.matches(position + 4, LFP_SIGNATURE_END)) {
                reader.addWarning("Invalid section at offset " + position + ".");
                break;
            }
            const name = reader.getAsciiStringAt(position + LFP_SECTION_HEADER_SIZE, LFP_SECTION_NAME_SIZE).replace(/\0[^]*/, "");
            if (start + size > reader.length()) {
                reader.addWarning("The last section is truncated.");
                break;
            }
            if (!this.sections.has(name)) {
                this.sections.set(name, { name, start, size, isMetadata: reader.byteAt(position + 3) === 0x4D });
            }
            // Sections are padded to a multiple of 16 bytes.
            position = start + Math.ceil(size / 16) * 16;
        }
    }

    // Returns the contents of a metadata section, or null if it's something else.
    readMetadata(section) {
        const { reader } = this;
        if (!section || section.size > LFP_MAX_METADATA_SIZE || !reader.matches(section.start, "{")) {
            return null;
        }
        try {
            return JSON.parse(decodeText(reader.bytesAt(section.start, section.size)).replace(/\0+$/, ""));
        } catch (e) {
            reader.addWarning("A section has invalid metadata: " + e.message);
            return null;
        }
    }

    // The table of contents has two versions: an older one with a "picture" that has arrays of
    // frames and accelerations, and a newer one in which each frame has its own accelerations.
    findPages(contents) {
        const { sections, pages } = this;
        const has = (name) => typeof name === "string" && sections.has(name);
        const list = (value) => Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : [];
        contents = contents || {};
        const picture = contents.picture || {};
        const frames = list(picture.frameArray).concat(list(contents.frames));
        frames.forEach(({ frame }) => {
            if (frame && has(frame.imageRef) && has(frame.metadataRef)) {
                pages.push({ name: "Raw image from the sensor", image: sections.get(frame.imageRef), metadata: sections.get(frame.metadataRef) });
            }
        });

        const accelerations = list(picture.accelerationArray).concat(...frames.map((frame) => list(frame.accelerations)));
        accelerations.forEach((acceleration) => {
            const stack = lfpFindParent(acceleration, "imageArray", 0);
            const images = list(stack && stack.imageArray).filter((image) => image.representation === "jpeg" && has(image.imageRef));
            if (images.length === 0) {
                return;
            }
            images.sort((a, b) => a.lambda - b.lambda);
            // Start with the image that is focused closest to the default depth.
            const getDistance = (image) => {
                const distance = Math.abs(image.lambda - stack.defaultLambda);
                return isNaN(distance) ? Infinity : distance;
            };
            const nearest = images.reduce((best, image, i) => getDistance(image) < getDistance(images[best]) ? i : best, 0);
            if (!this.hasStack) {
                this.firstPage = pages.length + nearest;
                this.hasStack = true;
            }
            images.forEach((image) => {
                const name = typeof image.lambda === "number" ? "Focused at depth " + formatNumber(image.lambda, 2) : "";
                pages.push({ name, image: sections.get(image.imageRef) });
            });
        });

        if (pages.length === 0) {
            list(contents.thumbnailArray).concat(list(contents.thumbnails)).forEach((thumbnail) => {
                const name = thumbnail.thumbnailRef || thumbnail.imageRef;
                if (has(name)) {
                    pages.push({ name: "Thumbnail", image: sections.get(name) });
                }
            });
        }
    }

    addSections(node) {
        const { reader } = this;
        const usage = new Map(this.pages.map((page) => [ page.image, page.name ]));
        addLimited(node, this.sections.size, (i) => {
            const section = Array.from(this.sections.values())[i];
            const { start, size } = section;
            const metadata = section === this.contents || !usage.has(section) ? this.readMetadata(section) : null;
            const title = section === this.contents ? "Table of contents" : metadata ? "Metadata" : usage.get(section) || "Resource";
            const child = node.add(title, size + " bytes");
            child.add("Name", section.name);
            child.add("Offset", start);
            if (metadata) {
                lfpAddMetadata(child, metadata, 0);
            } else if (reader.matches(start, [ 0xFF, 0xD8, 0xFF ]) || reader.matches(start, [ 0x89, 0x50, 0x4E, 0x47 ])) {
                addEmbeddedImage(child, "Image", reader, start, size);
            } else if (size < 100000 && reader.matches(start, "<")) {
                child.add("Text", decodeText(reader.bytesAt(start, size)).slice(0, 10000));
            }
        });
    }

    getPage(index) {
        const { image, metadata } = this.pages[index];
        if (metadata) {
            return new LfpRawImage(this.readMetadata(metadata)).decode(this.reader.bytesAt(image.start, image.size));
        }
        if (!this.reader.matches(image.start, [ 0xFF, 0xD8 ])) {
            throw new Error("Unsupported image format.");
        }
        return this.reader.blobAt(image.start, image.size, "image/jpeg");
    }
}

// Finds the first object that has a certain property.
function lfpFindParent(value, key, depth) {
    if (!value || typeof value !== "object" || depth > LFP_MAX_DEPTH) {
        return null;
    }
    if (key in value) {
        return value;
    }
    for (const child of Object.values(value)) {
        const result = lfpFindParent(child, key, depth + 1);
        if (result) {
            return result;
        }
    }
    return null;
}

function lfpAddMetadata(node, value, depth) {
    const describe = (item) => typeof item === "boolean" ? (item ? "Yes" : "No") : item === null ? "None" : String(item);
    const entries = Object.entries(value);
    addLimited(node, entries.length, (i) => {
        const [ key, item ] = entries[i];
        const name = Array.isArray(value) ? "Item " + (i + 1) : key;
        const isList = Array.isArray(item) && item.length > 0 && item.every((element) => element === null || typeof element !== "object");
        if (isList) {
            node.add(name, item.slice(0, 100).map(describe).join(", ") + (item.length > 100 ? " … (" + item.length + " values)" : ""));
        } else if (item && typeof item === "object") {
            const child = node.add(name, Object.keys(item).length === 0 ? "None" : "");
            if (depth < LFP_MAX_DEPTH) {
                lfpAddMetadata(child, item, depth + 1);
            }
        } else {
            node.add(name, describe(item));
        }
    });
}

// Raw data has one sample per pixel, behind a color filter. The metadata describes the pattern of
// the filters, the range of the samples, and how to convert the colors.
class LfpRawImage {

    constructor(metadata) {
        const image = metadata && metadata.image || {}, details = image.rawDetails || {};
        const packing = details.pixelPacking || {}, format = details.pixelFormat || {}, color = image.color || {};
        const sensor = metadata && metadata.devices && metadata.devices.sensor || {};
        const number = (value, defaultValue) => typeof value === "number" ? value : defaultValue;
        if (image.representation && image.representation !== "rawPacked") {
            throw new Error("Unsupported image representation: " + image.representation);
        }
        this.width = Math.trunc(number(image.width, 0));
        this.height = Math.trunc(number(image.height, 0));
        if (this.width < 1 || this.height < 1 || this.width * this.height > 0x1FFFFFFF) {
            throw new Error("The image has invalid dimensions.");
        }
        this.bits = number(packing.bitsPerPixel, 0);
        this.bigEndian = packing.endianness !== "little";
        this.rightShift = number(format.rightShift, 0);
        if (!(this.bigEndian ? [ 8, 10, 12, 14, 16 ] : [ 8, 10, 16 ]).includes(this.bits)) {
            throw new Error("Unsupported pixel packing: " + this.bits + " bits, " + packing.endianness + "-endian");
        }

        // The pattern is given as rows of filter names, such as "r,gr:gb,b", together with the
        // name of the filter at the top left of the image.
        const mosaic = details.mosaic || sensor.mosaic || {};
        const rows = String(mosaic.tile).split(":").map((row) => row.split(","));
        const patternWidth = this.patternWidth = rows[0].length, patternHeight = rows.length;
        const start = rows.flat().indexOf(mosaic.upperLeftPixel);
        if (start < 0 || rows.some((row) => row.length !== patternWidth)) {
            throw new Error("Invalid color filter pattern.");
        }
        const names = rows.flat().map((_, i) => {
            const y = Math.floor(start / patternWidth) + Math.floor(i / patternWidth), x = start % patternWidth + i % patternWidth;
            return rows[y % patternHeight][x % patternWidth];
        });
        this.filters = names.map((name) => ({ r: 0, g: 1, gr: 1, gb: 1, b: 2 })[name]);
        if (this.filters.includes(undefined)) {
            throw new Error("Unsupported color filters: " + names.join(", "));
        }
        this.black = names.map((name) => number((format.black || {})[name], 0));
        this.scale = names.map((name, i) => {
            const white = number((format.white || {})[name], (1 << this.bits) - 1);
            if (white <= this.black[i]) {
                throw new Error("Invalid black and white levels.");
            }
            return number((color.whiteBalanceGain || {})[name], 1) * 65535 / (white - this.black[i]);
        });

        const matrix = color.ccmRgbToSrgbArray;
        this.matrix = Array.isArray(matrix) && matrix.length === 9 && matrix.every((v) => typeof v === "number") ? matrix : [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ];
        this.gamma = number(color.gamma, 1 / 2.2);
    }

    decode(data) {
        const { width, height, filters, patternWidth, matrix, gamma } = this;
        const samples = this.unpack(data);
        const toOutput = Uint8Array.from({ length: 65536 }, (_, i) => Math.pow(i / 65535, gamma) * 255 + 0.5);
        const clamp = (v) => v <= 0 ? 0 : v >= 65535 ? 65535 : (v + 0.5) | 0;
        const image = new ImageData(width, height), pixels = image.data;
        const row = new Int32Array(width * 3);
        for (let y = 0, p = 0; y < height; y++) {
            demosaicRow(samples, width, height, filters, patternWidth, y, row);
            for (let x = 0; x < row.length; x += 3, p += 4) {
                const r = row[x], g = row[x + 1], b = row[x + 2];
                pixels[p] = toOutput[clamp(matrix[0] * r + matrix[1] * g + matrix[2] * b)];
                pixels[p + 1] = toOutput[clamp(matrix[3] * r + matrix[4] * g + matrix[5] * b)];
                pixels[p + 2] = toOutput[clamp(matrix[6] * r + matrix[7] * g + matrix[8] * b)];
                pixels[p + 3] = 255;
            }
        }
        return image;
    }

    // Returns the samples from 0 to 65535, with the white balance applied.
    unpack(data) {
        const { width, height, bits, bigEndian, rightShift, patternWidth, black, scale } = this;
        const count = width * height, patternHeight = black.length / patternWidth;
        const packedSize = !bigEndian && bits === 10 ? Math.ceil(count / 4) * 5 : Math.ceil(count * bits / 8);
        if (data.length < packedSize) {
            throw new Error("The image data is truncated.");
        }
        const samples = new Uint16Array(count);
        if (!bigEndian && bits === 10) {
            // Four bytes with the upper eight bits of each sample are followed by one with the rest.
            for (let i = 0, p = 0; i < count; p += 5) {
                for (let k = 0; k < 4 && i < count; k++, i++) {
                    samples[i] = (data[p + k] << 2) | ((data[p + 4] >> (k * 2)) & 3);
                }
            }
        } else if (!bigEndian && bits === 16) {
            for (let i = 0; i < count; i++) {
                samples[i] = data[i * 2] | (data[i * 2 + 1] << 8);
            }
        } else {
            const mask = (1 << bits) - 1;
            for (let i = 0, p = 0, buffer = 0, available = 0; i < count; i++) {
                while (available < bits) {
                    buffer = ((buffer & 0xFFFF) << 8) | data[p++];
                    available += 8;
                }
                available -= bits;
                samples[i] = (buffer >> available) & mask;
            }
        }
        for (let y = 0, i = 0; y < height; y++) {
            const patternRow = (y % patternHeight) * patternWidth;
            for (let x = 0; x < width; x++, i++) {
                const k = patternRow + x % patternWidth;
                const value = ((samples[i] >> rightShift) - black[k]) * scale[k];
                samples[i] = value <= 0 ? 0 : value >= 65535 ? 65535 : value + 0.5;
            }
        }
        return samples;
    }
}
