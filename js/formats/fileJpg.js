/*
 Copyright (c) 2016 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const JPG_FRAME_TYPES = {
    0xC0: "Baseline", 0xC1: "Extended sequential", 0xC2: "Progressive", 0xC3: "Lossless", 0xC5: "Differential sequential", 0xC6: "Differential progressive",
    0xC7: "Differential lossless", 0xC9: "Extended sequential, arithmetic coding", 0xCA: "Progressive, arithmetic coding", 0xCB: "Lossless, arithmetic coding",
    0xCD: "Differential sequential, arithmetic coding", 0xCE: "Differential progressive, arithmetic coding", 0xCF: "Differential lossless, arithmetic coding",
    0xF7: "JPEG-LS"
};

const JPG_MARKER_NAMES = {
    0x01: "TEM", 0xC4: "DHT", 0xC8: "JPG", 0xCC: "DAC", 0xD8: "SOI", 0xD9: "EOI", 0xDA: "SOS", 0xDB: "DQT", 0xDC: "DNL", 0xDD: "DRI", 0xDE: "DHP", 0xDF: "EXP",
    0xF7: "SOF55", 0xF8: "LSE", 0xFE: "COM"
};

const JPG_MARKER_DESCRIPTIONS = {
    0xC4: "Huffman tables", 0xCC: "Arithmetic coding conditions", 0xD8: "Start of image", 0xD9: "End of image", 0xDA: "Start of scan", 0xDB: "Quantization tables",
    0xDC: "Number of lines", 0xDD: "Restart interval", 0xDE: "Hierarchical progression", 0xDF: "Expand reference components", 0xF8: "JPEG-LS parameters", 0xFE: "Comment"
};

// Sum of the values in the standard luminance quantization table, which most encoders scale
// according to the quality setting
const JPG_STANDARD_LUMINANCE_SUM = 3688;

function jpgMarkerName(marker) {
    let name = JPG_MARKER_NAMES[marker];
    if (!name) {
        if (marker >= 0xC0 && marker <= 0xCF) {
            name = "SOF" + (marker - 0xC0);
        } else if (marker >= 0xD0 && marker <= 0xD7) {
            name = "RST" + (marker - 0xD0);
        } else if (marker >= 0xE0 && marker <= 0xEF) {
            name = "APP" + (marker - 0xE0);
        } else if (marker >= 0xF0 && marker <= 0xFD) {
            name = "JPG" + (marker - 0xF0);
        } else {
            name = "Reserved";
        }
    }
    return name + " (" + toHex(marker) + ")";
}

function parseJpg(reader) {
    const results = new ResultNode("JPEG structure");
    const parser = new JpgParser(reader, results);
    try {
        parser.parse();
    } catch (e) {
        reader.addWarning("Error while reading JPG: " + e);
    }
    const getContent = () => ({ type: "bitmap", pageCount: 1, getPage: () => jpegDecodeToImageData(reader.bytesAt(0)) });
    // Browsers don't support these, and Chrome shows some of them as an empty image instead
    // of reporting an error.
    const isUnusual = parser.isLossless || parser.isJpegLs || parser.bitsPerSample > 8;
    reader.isUnusualJpeg = isUnusual;
    const pictures = parser.getOtherPictures();
    if (pictures.length > 0) {
        reader.setContent({
            type: "image",
            pageLabel: "Image",
            pageCount: pictures.length + 1,
            getPage: (i) => i > 0 ? reader.blobAt(pictures[i - 1].position, pictures[i - 1].size, "image/jpeg")
                : isUnusual ? getContent().getPage() : reader.blobAt(0, reader.length(), "image/jpeg"),
            getPageName: (i) => i > 0 ? pictures[i - 1].type : parser.primaryType
        });
    } else if (isUnusual) {
        reader.setContent(getContent());
    }
    if (!isUnusual) {
        reader.setFallbackContent(getContent);
    }
    return results;
}

class JpgParser {

    constructor(reader, results) {
        this.reader = reader;
        this.results = results;
        this.iccParts = [];
        this.extendedXmp = {};
        this.multiPictures = [];
        this.primaryType = "";
    }

    parse() {
        const { reader, results } = this;
        const length = reader.length();
        let position = 0, ended = false;

        while (position < length && !ended) {
            // Markers can be preceded by any number of FF bytes. Skip anything else.
            const start = position;
            while (position < length && reader.byteAt(position) !== 0xFF) {
                position++;
            }
            if (position > start) {
                results.add("Unexpected data", (position - start) + " bytes");
            }
            while (position < length && reader.byteAt(position) === 0xFF) {
                position++;
            }
            if (position >= length) {
                break;
            }
            const marker = reader.byteAt(position++);
            if (marker === 0) {
                continue;
            }
            const node = results.add(jpgMarkerName(marker));
            const description = JPG_MARKER_DESCRIPTIONS[marker] || JPG_FRAME_TYPES[marker];
            if (marker === 0xD8 || marker === 0xD9 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
                node.value = description || "";
                ended = marker === 0xD9;
                continue;
            }

            const segmentLength = reader.ushortBeAt(position);
            node.value = (description ? description + ", " : "") + segmentLength + " bytes";
            if (segmentLength < 2 || position + segmentLength > length) {
                throw new Error("Invalid segment length at offset " + position + ".");
            }
            try {
                this.addSegment(node, marker, position + 2, segmentLength - 2);
            } catch (e) {
                reader.addWarning("Error while reading JPG segment " + jpgMarkerName(marker) + ": " + e);
            }
            position += segmentLength;
            if (marker === 0xDA) {
                position = this.skipScan(node, position);
            }
        }
        if (!ended) {
            reader.addWarning(reader.depth > 0 ? "An embedded JPEG image has no end marker, so it's probably incomplete."
                : "The JPEG data has no end marker, so the file is probably truncated.");
        }
        this.addMultiPartData();
        if (ended && position < length) {
            this.addTrailingData(position);
        }
    }

    // Finds the end of the entropy-coded data. The only markers within it are for restarting.
    skipScan(node, start) {
        const { reader } = this;
        let restarts = 0, position = start;
        if (this.isUnescaped) {
            // Anything in the data can look like a marker, so use the last end marker.
            position = reader.length();
            for (let i = reader.indexOf([ 0xFF, 0xD9 ], start); i >= 0; i = reader.indexOf([ 0xFF, 0xD9 ], i + 2)) {
                position = i;
            }
        }
        while (!this.isUnescaped) {
            position = reader.indexOf([ 0xFF ], position);
            if (position < 0 || position + 1 >= reader.length()) {
                position = reader.length();
                break;
            }
            const next = reader.byteAt(position + 1);
            if (next >= 0xD0 && next <= 0xD7) {
                restarts++;
            } else if (next !== 0 && next !== 0xFF && !(this.isJpegLs && next < 0x80)) {
                break;
            }
            position += next === 0xFF ? 1 : 2;
        }
        node.add("Compressed data", (position - start) + " bytes");
        if (restarts > 0) {
            node.add("Restart markers", restarts);
        }
        return position;
    }

    addSegment(node, marker, position, length) {
        const { reader } = this;
        const end = position + length;
        if (JPG_FRAME_TYPES[marker]) {
            this.addFrameHeader(node, marker, position);
        } else if (marker === 0xC4) {
            while (position + 17 <= end) {
                const id = reader.byteAt(position);
                const count = reader.bytesAt(position + 1, 16).reduce((sum, n) => sum + n, 0);
                node.add((id >> 4 ? "AC" : "DC") + " table " + (id & 0xF), count + " codes");
                position += 17 + count;
            }
        } else if (marker === 0xDB) {
            this.addQuantizationTables(node, position, end);
        } else if (marker === 0xDA) {
            const count = reader.byteAt(position);
            for (let i = 0; i < count; i++) {
                const tables = reader.byteAt(position + 2 + i * 2);
                node.add("Component " + this.componentName(reader.byteAt(position + 1 + i * 2)), "DC table " + (tables >> 4) + ", AC table " + (tables & 0xF));
            }
            const p = position + 1 + count * 2;
            if (this.isLossless) {
                // The standard ones are up to 7. Hasselblad cameras use 8 for their own kind of
                // compression, in which FF bytes aren't followed by a zero.
                const predictor = reader.byteAt(p);
                this.isUnescaped = predictor === 8;
                node.add("Predictor", predictor + (this.isUnescaped ? " (Hasselblad)" : ""));
                node.add("Point transform", reader.byteAt(p + 2) & 0xF);
            } else if (this.isJpegLs) {
                node.add("Near-lossless tolerance", reader.byteAt(p));
                node.add("Interleaving", describeEnum(reader.byteAt(p + 1), [ "None", "By line", "By sample" ]));
            } else {
                node.add("Coefficients", reader.byteAt(p) + " to " + reader.byteAt(p + 1));
                node.add("Successive approximation", "from bit " + (reader.byteAt(p + 2) >> 4) + " to " + (reader.byteAt(p + 2) & 0xF));
            }
        } else if (marker === 0xDD) {
            node.add("Interval", reader.ushortBeAt(position) + " blocks");
        } else if (marker === 0xDC) {
            node.add("Height", reader.ushortBeAt(position));
        } else if (marker === 0xFE) {
            node.add("Comment", decodeText(reader.bytesAt(position, length)));
        } else if (marker >= 0xE0 && marker <= 0xEF) {
            this.addApplicationData(node, marker - 0xE0, position, length);
        }
    }

    componentName(id) {
        const names = this.componentCount === 3 && this.isStandardIds ? { 1: "Y", 2: "Cb", 3: "Cr" } : {};
        return id + (names[id] ? " (" + names[id] + ")" : id > 0x40 && id < 0x5B ? " (" + String.fromCharCode(id) + ")" : "");
    }

    addFrameHeader(node, marker, position) {
        const { reader } = this;
        this.isLossless = [ 0xC3, 0xC7, 0xCB, 0xCF ].includes(marker);
        this.isJpegLs = marker === 0xF7;
        this.componentCount = reader.byteAt(position + 5);
        this.bitsPerSample = reader.byteAt(position);
        node.add("Bits per sample", this.bitsPerSample);
        node.add("Width", reader.ushortBeAt(position + 3));
        node.add("Height", reader.ushortBeAt(position + 1));
        const ids = [];
        for (let i = 0; i < this.componentCount; i++) {
            ids.push(reader.byteAt(position + 6 + i * 3));
        }
        this.isStandardIds = ids.join() === "1,2,3";
        const components = node.add("Components", this.componentCount);
        ids.forEach((id, i) => {
            const sampling = reader.byteAt(position + 7 + i * 3);
            components.add("Component " + this.componentName(id), "sampling " + (sampling >> 4) + "×" + (sampling & 0xF)
                + ", quantization table " + reader.byteAt(position + 8 + i * 3));
        });
    }

    addQuantizationTables(node, position, end) {
        const { reader } = this;
        while (position + 65 <= end) {
            const id = reader.byteAt(position++);
            const is16Bit = id >> 4 !== 0;
            const values = [];
            for (let i = 0; i < 64; i++, position += is16Bit ? 2 : 1) {
                values.push(is16Bit ? reader.ushortBeAt(position) : reader.byteAt(position));
            }
            const table = node.add("Table " + (id & 0xF), (is16Bit ? 16 : 8) + "-bit");
            table.add("Values", values.join(" "));
            if ((id & 0xF) === 0) {
                const scale = values.reduce((sum, value) => sum + value, 0) * 100 / JPG_STANDARD_LUMINANCE_SUM;
                const quality = values.every((value) => value === 1) ? 100 : scale <= 100 ? (200 - scale) / 2 : 5000 / scale;
                table.add("Estimated quality", Math.max(1, Math.min(100, Math.round(quality))) + "%");
            }
        }
    }

    addApplicationData(node, number, position, length) {
        const { reader } = this;
        const end = position + length;
        const signature = decodeString(reader.bytesAt(position, Math.min(length, 40)));
        const data = position + signature.length + 1;

        if (number === 0 && signature === "JFIF") {
            const jfif = node.add("JFIF");
            const unit = [ "", " dpi", " dots per cm" ][reader.byteAt(position + 7)] || "";
            jfif.add("Version", reader.byteAt(position + 5) + "." + String(reader.byteAt(position + 6)).padStart(2, "0"));
            jfif.add(unit ? "Horizontal density" : "Horizontal pixel aspect", reader.ushortBeAt(position + 8) + unit);
            jfif.add(unit ? "Vertical density" : "Vertical pixel aspect", reader.ushortBeAt(position + 10) + unit);
            this.addRgbThumbnail(jfif, reader.byteAt(position + 12), reader.byteAt(position + 13), position + 14, end);
        } else if (number === 0 && signature === "JFXX") {
            const jfxx = node.add("JFIF extension");
            const type = reader.byteAt(position + 5);
            if (type === 0x10) {
                addEmbeddedImage(jfxx, "Thumbnail", reader, position + 6, end - position - 6);
            } else {
                this.addRgbThumbnail(jfxx, reader.byteAt(position + 6), reader.byteAt(position + 7), position + 8, end, type === 0x11);
            }
        } else if (number === 1 && signature === "Exif") {
            const exif = addTiffStructure(node.add("Exif"), reader, position + 6, { isExif: true });
            if (exif.preview) {
                reader.setEmbeddedPreview(exif.preview);
            }
        } else if (number === 1 && signature.startsWith("http://ns.adobe.com/xap/1.0/")) {
            addXmp(node, reader.bytesAt(data, end - data));
        } else if (number === 1 && signature.startsWith("http://ns.adobe.com/xmp/extension/")) {
            const id = reader.getAsciiStringAt(data, 32), offset = reader.uintBeAt(data + 36);
            node.add("Extended XMP", "part at offset " + offset + " of " + reader.uintBeAt(data + 32) + " bytes");
            (this.extendedXmp[id] = this.extendedXmp[id] || []).push({ index: offset, bytes: reader.bytesAt(data + 40, end - data - 40) });
        } else if (number === 2 && signature === "ICC_PROFILE") {
            node.add("ICC profile", "part " + reader.byteAt(data) + " of " + reader.byteAt(data + 1));
            this.iccParts.push({ index: reader.byteAt(data), bytes: reader.bytesAt(data + 2, end - data - 2) });
        } else if (number === 2 && signature === "MPF") {
            const mpf = node.add("Multi-Picture Format");
            this.readMultiPictures(mpf, addTiffStructure(mpf, reader, data, { names: TIFF_MPF_TAGS }));
        } else if (number === 12 && signature.startsWith("Ducky")) {
            this.addDucky(node.add("Adobe Save for Web"), position + 5, end);
        } else if (number === 13 && signature.startsWith("Photoshop 3.0")) {
            addPsdImageResources(node.add("Photoshop image resources"), reader, position + 14, length - 14);
        } else if (number === 14 && signature.startsWith("Adobe")) {
            const adobe = node.add("Adobe");
            adobe.add("Version", reader.ushortBeAt(position + 5));
            adobe.add("Color transform", describeEnum(reader.byteAt(position + 11), [ "None (RGB or CMYK)", "YCbCr", "YCCK" ]));
        } else if (/^[\x20-\x7E]{3,}$/.test(signature)) {
            node.add("Type", signature);
        }
    }

    addRgbThumbnail(node, width, height, position, end, hasPalette) {
        const { reader } = this;
        const count = width * height;
        const pixels = position + (hasPalette ? 768 : 0);
        if (count === 0 || pixels + count * (hasPalette ? 1 : 3) > end) {
            return;
        }
        const image = new ImageData(width, height);
        for (let i = 0; i < count; i++) {
            const source = hasPalette ? position + reader.byteAt(pixels + i) * 3 : pixels + i * 3;
            image.data.set(reader.bytesAt(source, 3), i * 4);
            image.data[i * 4 + 3] = 255;
        }
        addDecodedImage(node, "Thumbnail", image);
    }

    addDucky(node, position, end) {
        const { reader } = this;
        while (position + 4 <= end) {
            const tag = reader.ushortBeAt(position), length = reader.ushortBeAt(position + 2);
            position += 4;
            if (tag === 1) {
                node.add("Quality", reader.uintBeAt(position));
            } else if (tag === 2 || tag === 3) {
                // The text is preceded by its length in characters.
                node.add(tag === 2 ? "Comment" : "Copyright", reader.getStringAt(position + 4, length - 4, "utf-16be"));
            } else {
                break;
            }
            position += length;
        }
    }

    // The entries for the individual images, whose offsets are relative to the MPF header
    readMultiPictures(node, { tiff, directories }) {
        const entry = directories.length > 0 ? directories[0].entries.get(0xB002) : null;
        if (!entry) {
            return;
        }
        const types = { 0x030000: "Primary image", 0x010001: "Large thumbnail (VGA)", 0x010002: "Large thumbnail (Full HD)", 0x020001: "Panorama",
            0x020002: "Stereo image", 0x020003: "Multi-angle image" };
        for (let p = entry.position; p + 16 <= entry.position + entry.size; p += 16) {
            const attributes = tiff.uintAt(p) & 0xFFFFFF, size = tiff.uintAt(p + 4), offset = tiff.uintAt(p + 8);
            const type = types[attributes] || "Image";
            node.add(type, size + " bytes, " + (offset === 0 ? "at the start of the file" : "at offset " + (tiff.origin + offset)));
            if (offset > 0) {
                this.multiPictures.push({ type, position: tiff.origin + offset, size, isThumbnail: attributes >> 16 === 1 });
            } else {
                this.primaryType = type;
            }
        }
    }

    // Returns the pictures besides the main one that are worth displaying.
    getOtherPictures() {
        return this.multiPictures.filter(({ position, isThumbnail }) => !isThumbnail && this.reader.matches(position, [ 0xFF, 0xD8, 0xFF ]));
    }

    // Combines data that was divided into several segments.
    addMultiPartData() {
        const combine = (parts) => {
            parts.sort((a, b) => a.index - b.index);
            const result = new Uint8Array(parts.reduce((sum, part) => sum + part.bytes.length, 0));
            parts.reduce((offset, part) => {
                result.set(part.bytes, offset);
                return offset + part.bytes.length;
            }, 0);
            return result;
        };
        try {
            if (this.iccParts.length > 0) {
                addIccProfile(this.results, combine(this.iccParts));
            }
            Object.values(this.extendedXmp).forEach((parts) => addXmp(this.results, combine(parts)));
        } catch (e) {
            this.reader.addWarning("Error while reading JPG metadata: " + e);
        }
    }

    addTrailingData(position) {
        const { reader, results } = this;
        const pictures = this.multiPictures.filter((picture) => picture.position >= position && picture.position + picture.size <= reader.length());
        const node = results.add("Data after the image", (reader.length() - position) + " bytes");
        pictures.forEach((picture) => addEmbeddedImage(node, picture.type, reader, picture.position, picture.size));
        // Some phones append a short video.
        const searchEnd = position + READER_SCAN_LIMIT;
        for (let i = reader.indexOf("ftyp", position + 4, searchEnd); i >= 0; i = reader.indexOf("ftyp", i + 1, searchEnd)) {
            if (reader.uintBeAt(i - 4) < 256) {
                node.add("MP4 video", "at offset " + (i - 4));
                break;
            }
        }
    }
}
