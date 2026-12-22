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

const PNG_CHUNK_NAMES = {
    "IHDR": "Header", "PLTE": "Palette", "IDAT": "Image data", "IEND": "End", "tRNS": "Transparency", "cHRM": "Chromaticities", "gAMA": "Gamma",
    "iCCP": "ICC profile", "sBIT": "Significant bits", "sRGB": "sRGB", "cICP": "Coding-independent code points", "tEXt": "Text", "zTXt": "Compressed text",
    "iTXt": "International text", "bKGD": "Background color", "hIST": "Palette histogram", "pHYs": "Pixel dimensions", "sPLT": "Suggested palette",
    "eXIf": "Exif", "tIME": "Modification time", "acTL": "Animation control", "fcTL": "Frame control", "fdAT": "Frame data",
    "oFFs": "Image offset", "pCAL": "Pixel value calibration", "sCAL": "Physical scale", "gIFg": "GIF graphic control", "gIFx": "GIF application data",
    "CgBI": "Apple optimization", "mDCV": "Mastering display color volume", "cLLI": "Content light level", "caBX": "Content credentials"
};

const PNG_COLOR_TYPES = { 0: "Grayscale", 2: "RGB", 3: "Palette", 4: "Grayscale with alpha", 6: "RGB with alpha" };

function parsePng(reader) {
    const results = new ResultNode("PNG structure");
    try {
        const state = {};
        let position = 8, ended = false;
        // Files usually have many data chunks in a row, so describe them together.
        let dataNode = null, dataCount = 0, dataSize = 0;

        while (position + 12 <= reader.length() && !ended) {
            const length = reader.uintBeAt(position), type = reader.getAsciiStringAt(position + 4, 4);
            const start = position + 8;
            if (!/^[A-Za-z]{4}$/.test(type)) {
                throw new Error("Invalid chunk type at offset " + position + ".");
            }
            if (start + length + 4 > reader.length()) {
                results.add(type, length + " bytes");
                throw new Error("The " + type + " chunk is truncated.");
            }
            if (crc32(reader.bytesAt(position + 4, length + 4)) !== reader.uintBeAt(start + length)) {
                reader.addWarning("The checksum of the " + type + " chunk is incorrect, so the file is probably damaged.");
            }
            const label = type + (PNG_CHUNK_NAMES[type] ? " (" + PNG_CHUNK_NAMES[type] + ")" : "");
            if (type === "IDAT" || type === "fdAT") {
                if (!dataNode || dataNode.key !== label) {
                    dataNode = results.add(label);
                    dataCount = dataSize = 0;
                }
                dataCount++;
                dataSize += length;
                dataNode.value = dataSize + " bytes" + (dataCount > 1 ? " in " + dataCount + " chunks" : "");
            } else {
                dataNode = null;
                const node = results.add(label, length + " bytes");
                try {
                    pngAddChunk(node, type, reader, start, length, state);
                } catch (e) {
                    reader.addWarning("Error while reading PNG chunk " + type + ": " + e);
                }
            }
            position = start + length + 4;
            ended = type === "IEND";
        }
        if (!ended) {
            reader.addWarning("The PNG data has no end chunk, so the file is probably truncated.");
        } else if (position < reader.length()) {
            results.add("Data after the image", (reader.length() - position) + " bytes");
        }
    } catch (e) {
        reader.addWarning("Error while reading PNG: " + e);
    }
    return results;
}

function pngAddChunk(node, type, reader, start, length, state) {
    const bytes = reader.bytesAt(start, length);
    const ushorts = (count) => Array.from({ length: count }, (_, i) => reader.ushortBeAt(start + i * 2));
    // Splits off a null-terminated string from the start of the chunk.
    const keywordEnd = bytes.indexOf(0) < 0 ? length : bytes.indexOf(0);
    const keyword = decodeString(bytes.subarray(0, keywordEnd));

    switch (type) {
        case "IHDR":
            state.colorType = bytes[9];
            node.add("Width", reader.uintBeAt(start));
            node.add("Height", reader.uintBeAt(start + 4));
            node.add("Bits per sample", bytes[8]);
            node.add("Color type", describeEnum(bytes[9], PNG_COLOR_TYPES));
            node.add("Compression method", describeEnum(bytes[10], [ "Deflate" ]));
            node.add("Filter method", describeEnum(bytes[11], [ "Adaptive" ]));
            node.add("Interlacing", describeEnum(bytes[12], [ "None", "Adam7" ]));
            break;
        case "PLTE":
            node.add("Colors", length / 3);
            break;
        case "tRNS":
            if (state.colorType === 3) {
                node.add("Alpha values", Array.from(bytes).join(" "));
            } else {
                node.add("Transparent color", ushorts(length / 2).join(", "));
            }
            break;
        case "bKGD":
            node.add(state.colorType === 3 ? "Palette index" : "Color", state.colorType === 3 ? bytes[0] : ushorts(length / 2).join(", "));
            break;
        case "gAMA":
            node.add("Gamma", reader.uintBeAt(start) / 100000);
            break;
        case "cHRM":
            [ "White point", "Red", "Green", "Blue" ].forEach((name, i) => {
                node.add(name, reader.uintBeAt(start + i * 8) / 100000 + ", " + reader.uintBeAt(start + i * 8 + 4) / 100000);
            });
            break;
        case "sRGB":
            node.add("Rendering intent", describeEnum(bytes[0], ICC_INTENT_NAMES));
            break;
        case "cICP":
            [ "Color primaries", "Transfer characteristics", "Matrix coefficients", "Full range" ].forEach((name, i) => node.add(name, bytes[i]));
            break;
        case "sBIT":
            node.add("Bits per channel", Array.from(bytes).join(", "));
            break;
        case "pHYs": {
            const isMeters = bytes[8] === 1;
            [ "Horizontal", "Vertical" ].forEach((name, i) => {
                const value = reader.uintBeAt(start + i * 4);
                node.add(name, isMeters ? value + " pixels per meter (" + formatNumber(value * 0.0254, 1) + " dpi)" : value);
            });
            break;
        }
        case "tIME": {
            const pad = (n) => String(n).padStart(2, "0");
            node.add("Time", reader.ushortBeAt(start) + "-" + pad(bytes[2]) + "-" + pad(bytes[3]) + " " + pad(bytes[4]) + ":" + pad(bytes[5]) + ":" + pad(bytes[6]) + " UTC");
            break;
        }
        case "oFFs":
            node.add("Offset", reader.intBeAt(start) + ", " + reader.intBeAt(start + 4) + (bytes[8] === 1 ? " micrometers" : " pixels"));
            break;
        case "tEXt":
            pngAddText(node, keyword, bytes.subarray(keywordEnd + 1), "windows-1252");
            break;
        case "zTXt":
            pngAddText(node, keyword, inflate(bytes.subarray(keywordEnd + 2), { maxSize: 1 << 24 }).data, "windows-1252");
            break;
        case "iTXt": {
            const isCompressed = bytes[keywordEnd + 1] === 1;
            const languageEnd = bytes.indexOf(0, keywordEnd + 3), translatedEnd = bytes.indexOf(0, languageEnd + 1);
            const language = decodeString(bytes.subarray(keywordEnd + 3, languageEnd)), translated = decodeString(bytes.subarray(languageEnd + 1, translatedEnd), "utf-8");
            const text = bytes.subarray(translatedEnd + 1);
            if (language) {
                node.add("Language", language);
            }
            if (translated) {
                node.add("Translated keyword", translated);
            }
            pngAddText(node, keyword, isCompressed ? inflate(text, { maxSize: 1 << 24 }).data : text, "utf-8");
            break;
        }
        case "iCCP":
            node.add("Name", keyword);
            addIccProfile(node, inflate(bytes.subarray(keywordEnd + 2), { maxSize: 1 << 24 }).data);
            break;
        case "eXIf": {
            // Some software includes the prefix that Exif has in JPEG files.
            const { preview } = addTiffStructure(node, reader, start + (reader.matches(start, "Exif\0\0") ? 6 : 0), { isExif: true });
            if (preview) {
                reader.setEmbeddedPreview(preview);
            }
            break;
        }
        case "sPLT":
            node.add("Name", keyword);
            node.add("Bits per sample", bytes[keywordEnd + 1]);
            break;
        case "acTL":
            node.add("Frames", reader.uintBeAt(start));
            node.add("Repetitions", reader.uintBeAt(start + 4) || "Infinite");
            break;
        case "fcTL": {
            const denominator = reader.ushortBeAt(start + 22) || 100;
            node.add("Sequence number", reader.uintBeAt(start));
            node.add("Size", reader.uintBeAt(start + 4) + " × " + reader.uintBeAt(start + 8));
            node.add("Position", reader.uintBeAt(start + 12) + ", " + reader.uintBeAt(start + 16));
            node.add("Delay", formatNumber(reader.ushortBeAt(start + 20) / denominator, 3) + " seconds");
            node.add("Disposal", describeEnum(bytes[24], [ "None", "Clear to background", "Restore to previous" ]));
            node.add("Blending", describeEnum(bytes[25], [ "Replace", "Blend" ]));
            break;
        }
    }
}

function pngAddText(node, keyword, bytes, encoding) {
    if (keyword === "XML:com.adobe.xmp") {
        addXmp(node, bytes);
        return;
    }
    const text = decodeString(bytes, encoding);
    const profile = text.match(/^\s*(\w+)\s+(\d+)\s+([0-9a-fA-F\s]+)$/);
    if (/^Raw profile type /.test(keyword) && profile) {
        // ImageMagick stores binary metadata as hexadecimal text.
        const data = new Uint8Array(profile[3].replace(/\s/g, "").match(/../g).map((hex) => parseInt(hex, 16)));
        const child = node.add(keyword, data.length + " bytes");
        const reader = new DataReader(new DataView(data.buffer));
        if (reader.matches(0, "Exif\0\0")) {
            addTiffStructure(child, reader, 6, { isExif: true });
        } else if (reader.matches(0, "8BIM")) {
            addPsdImageResources(child, reader, 0, data.length);
        } else if (reader.matches(0, [ 0x1C ])) {
            addIptc(child, data);
        } else if (/xmp/i.test(keyword)) {
            addXmp(child, data);
        } else if (/icc|icm/i.test(keyword)) {
            addIccProfile(child, data);
        }
        return;
    }
    node.add(keyword || "Text", text);
}
