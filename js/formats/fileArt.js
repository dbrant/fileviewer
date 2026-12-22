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

const ART_HEADER_SIZE = 8;
const ART_MAX_CHUNKS = 1 << 16;
const ART_END = 0x0B;

// What a chunk contains depends on the version of the file.
const ART_COMMON_CHUNKS = {
    0x07: { name: "End of preview" }, 0x0B: { name: "End of file" }, 0x0F: { name: "Flush" }
};

const ART_DCT_CHUNKS = {
    0x02: { name: "Image header", role: "header", describe: artDescribeDctHeader },
    0x0C: { name: "First pass (preview)", role: "first" },
    0x04: { name: "Second pass tables", role: "secondTables", describe: (node, data) => node.add("Huffman tables", data[0]) },
    0x0A: { name: "Second pass (cosine transform)", role: "second" },
    0x0D: { name: "Third pass tables", role: "thirdTables" },
    0x0E: { name: "Third pass (detail)", role: "third" }
};

const ART_CHUNKS = {
    0x40: { name: "Photo header", role: "photoHeader", describe: artDescribePhotoHeader },
    0x41: { name: "Photo data", role: "photoData" }
};

// There can be several palette images. Each has its own types of chunks.
const ART_GRAPHICS = [
    { name: "Image", prefix: "", tags: [ 0x16, 0x17, 0x18, 0x19, 0x1B, 0x1C ] },
    { name: "Preview", prefix: "Preview: ", tags: [ 0x21, 0x22, 0x23, 0x24, 0x25 ] },
    { name: "Second image", prefix: "Second image: ", tags: [ 0x5D, 0x5E, 0x5F, 0x60, 0x61 ] }
];

ART_GRAPHICS.forEach(({ prefix, tags }, group) => {
    [
        { name: "Header", role: "header", describe: artDescribeGraphicHeader },
        { name: "Palette", role: "palette", describe: artDescribePalette },
        { name: "Compression tables", role: "tables" },
        { name: "Pixels", role: "rows", describe: artDescribeRows },
        { name: "Transparent color", role: "colorKey", describe: artDescribeColorKey },
        { name: "Background color", describe: artDescribeColorKey }
    ].slice(0, tags.length).forEach((type, i) => {
        ART_CHUNKS[tags[i]] = Object.assign({ group }, type, { name: prefix + type.name });
    });
});

const ART_PIXEL_KINDS = { 0: "Palette", 1: "Grayscale", 2: "Grayscale", 3: "Palette", 5: "RGB" };

const ART_FILTERS = { 0: "None", 1: "Different for each row", 2: "Pixel above", 3: "Pixel to the left", 4: "Average of the pixels above and to the left" };

// Images that consist of several chunks of the same type
const ART_LIST_ROLES = [ "rows", "photoData", "second", "third" ];

function parseArt(reader) {
    const results = new ResultNode("ART structure");
    const warn = (message) => reader.addWarning(message);
    try {
        const version = reader.byteAt(2);
        results.add("Version", version + "." + reader.byteAt(3));
        const type = results.add("Image type", "Unknown");
        const unknown = reader.bytesAt(4, 4);
        if (unknown.some((value) => value !== 0)) {
            results.add("Unknown header data", formatHexBytes(unknown));
        }

        const { chunks, end } = artReadChunks(reader);
        const isDct = version === 3;
        const types = Object.assign({}, ART_COMMON_CHUNKS, isDct ? ART_DCT_CHUNKS : ART_CHUNKS);
        const node = results.add("Chunks", chunks.length);
        const images = ART_GRAPHICS.map(() => ({}));
        let photo = null, error = null;

        chunks.forEach((chunk, i) => {
            const { name, role, describe, group } = types[chunk.tag] || { name: "Unknown" };
            const item = i < 1000 ? node.add(name + " (" + toHex(chunk.tag, 2) + ")", chunk.size + " bytes") : new ResultNode();
            if (!role) {
                if (!types[chunk.tag] && chunk.size > 0) {
                    item.add("Data", formatHexBytes(reader.bytesAt(chunk.position, Math.min(chunk.size, 33))));
                }
                if (!describe) {
                    return;
                }
            }
            const data = reader.bytesAt(chunk.position, chunk.size);
            try {
                if (describe) {
                    describe(item, data);
                }
                if (role === "photoHeader" && !photo) {
                    photo = new ArtCodec.ArtPhoto(data);
                } else if (role === "photoData" && photo) {
                    artDescribePhotoData(item, photo.add(data));
                }
            } catch (e) {
                error = error || e;
            }
            const image = images[group || 0];
            if (ART_LIST_ROLES.includes(role)) {
                (image[role] = image[role] || []).push(data);
            } else if (role && !image[role]) {
                image[role] = data;
            }
        });
        if (chunks.length > 1000) {
            node.add("…", "and " + (chunks.length - 1000) + " more");
        }
        if (end < reader.length()) {
            results.add("Data after the end", (reader.length() - end) + " bytes");
        }

        // Shows other images only in the structure, unless there's a problem with the main one.
        const [ main, ...others ] = images;
        let fallback = null;
        others.forEach((image, i) => {
            if (image.header) {
                const { name } = ART_GRAPHICS[i + 1];
                try {
                    const imageData = ArtCodec.decodeGraphic(Object.assign({ rows: [] }, image), warn);
                    addDecodedImage(results, name, imageData);
                    fallback = fallback || imageData;
                } catch (e) {
                    warn(name + ": " + e);
                }
            }
        });
        try {
            let imageData = null;
            if (isDct) {
                type.value = "Cosine transform, in three passes";
                if (main.header) {
                    imageData = ArtCodec.decodeDct(Object.assign({ second: [], third: [] }, main), warn);
                }
            } else if (main.photoHeader) {
                type.value = "Photo (wavelet transform)";
                if (!photo) {
                    throw error;
                }
                imageData = photo.decode(warn);
                if (!photo.isComplete()) {
                    warn("Part of the image is missing.");
                }
            } else if (main.header) {
                type.value = "Graphic (lossless)";
                imageData = ArtCodec.decodeGraphic(Object.assign({ rows: [] }, main), warn);
            }
            if (!imageData) {
                throw new Error("The file does not contain an image.");
            }
            reader.setContent({ type: "bitmap", imageData });
        } catch (e) {
            if (fallback) {
                reader.setContent({ type: "bitmap", imageData: fallback });
            }
            throw e;
        }
    } catch (e) {
        warn("Error while reading ART: " + e);
    }
    return results;
}

// Returns { chunks, end }, where each chunk has { tag, position, size }. A chunk starts with one of
// these headers, depending on its size:
//   11tttttt                     No data
//   10ssssss SSSttttt            Up to 511 bytes
//   0sssssss SSSSSSSS tttttttt   The size is stored plus one.
function artReadChunks(reader) {
    const length = reader.length(), chunks = [];
    let position = ART_HEADER_SIZE, isComplete = false;
    while (position < length && !isComplete && chunks.length < ART_MAX_CHUNKS) {
        const start = position, first = reader.byteAt(position++);
        let tag = first & 0x3F, size = 0;
        if (!(first & 0x40) || !(first & 0x80)) {
            if (position >= length) {
                break;
            }
            const second = reader.byteAt(position++);
            if (first & 0x80) {
                tag = second & 0x1F;
                size = (first & 0x3F) | ((second >> 5) << 6);
            } else {
                size = ((second << 7) | first) - 1;
                if (size >= 0 && position >= length) {
                    break;
                }
                tag = size < 0 ? 0 : reader.byteAt(position++);
            }
        }
        if (tag === 0) {
            reader.addWarning("Invalid data at offset " + start + ".");
            return { chunks, end: start };
        }
        chunks.push({ tag, position, size });
        position += size;
        isComplete = tag === ART_END;
    }
    if (!isComplete) {
        reader.addWarning("The file has no end chunk, so it's probably truncated.");
    }
    return { chunks, end: position };
}

function artDescribeSize(node, width, height) {
    node.add("Width", width);
    node.add("Height", height);
}

function artDescribePhotoHeader(node, data) {
    if (data.length < 6) {
        return;
    }
    node.add("Codec", data[0]);
    node.add("Flags", describeFlags(data[1], { 1: "Color", 2: "Alternative sampling" }));
    node.add("Components", data[1] & 1 ? "3 (YCbCr)" : "1 (grayscale)");
    artDescribeSize(node, data[2] | (data[3] << 8), data[4] | (data[5] << 8));
}

function artDescribePhotoData(node, { component, level, rowCount, isSkipped, steps }) {
    node.add("Component", component);
    node.add("Level", level + 1);
    node.add("Rows", rowCount + (isSkipped ? " (without detail)" : ""));
    if (steps) {
        node.add(steps.length > 1 ? "Quantization steps" : "Quantization step", steps.join(", "));
    }
}

function artDescribeGraphicHeader(node, data) {
    const header = ArtCodec.readGraphicHeader(data);
    node.add("Flags", toHex(header.flags, 4));
    node.add("Pixel type", describeEnum(header.kind, ART_PIXEL_KINDS));
    artDescribeSize(node, header.width, header.height);
    node.add("Row filter", describeEnum(header.filter, ART_FILTERS));
    node.add("Compression window", header.window);
    node.add("Minimum length of matches", header.minLength);
}

function artDescribePalette(node, data) {
    // The decoder reports it if there is a problem.
    const { count, flags, bits, colors } = ArtCodec.readPalette(data, () => {});
    node.add("Colors", count);
    node.add("Bits per component", bits.join(", "));
    node.add("Encoding", describeFlags(flags, { 1: "Uncompressed red", 2: "Uncompressed blue", 4: "Uncompressed green", 8: "Custom number of bits" }));
    node.add("Values", Array.from({ length: count }, (_, i) => artFormatColor(colors.subarray(i * 3, i * 3 + 3))).join(" "));
}

function artDescribeColorKey(node, data) {
    const key = ArtCodec.readColorKey(data);
    node.add("Color", !key ? "None" : key.color ? artFormatColor(key.color) : "Palette index " + key.index);
}

function artFormatColor(color) {
    return "#" + Array.from(color, (value) => value.toString(16).toUpperCase().padStart(2, "0")).join("");
}

function artDescribeRows(node, data) {
    if (data.length > 0) {
        node.add("Rows", (data[0] & 0x1F) + 1);
        node.add("Compression", data[0] & 0x80 ? "None" : "Lossless");
    }
}

function artDescribeDctHeader(node, data) {
    const header = ArtCodec.readDctHeader(data);
    node.add("Flags", toHex(header.flags, 4));
    artDescribeSize(node, header.width, header.height);
    node.add("Macroblocks", header.columns + " x " + header.rows);
    node.add("Quality", header.quality);
    node.add("Brightness step of the first pass", header.lumaStep);
    node.add("First pass", "Gradients" + (header.hasLuma ? ", brightness" : "") + (header.hasChroma ? ", color" : ""));
    node.add("Rows of macroblocks per band", header.bandRows);
    node.add("Coefficients per block", header.coefficientCount);
}
