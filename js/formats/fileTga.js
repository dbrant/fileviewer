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

const TGA_IMAGE_TYPES = {
    0: "No image", 1: "Palette", 2: "RGB", 3: "Grayscale", 9: "Palette, run-length encoded", 10: "RGB, run-length encoded", 11: "Grayscale, run-length encoded",
    32: "Palette, Huffman and delta encoded", 33: "Palette, Huffman and delta encoded, four passes"
};

const TGA_ALPHA_TYPES = [ "None", "Undefined, can be ignored", "Undefined, should be retained", "Alpha", "Premultiplied alpha" ];

function parseTga(reader) {
    const results = new ResultNode("TGA structure");
    try {
        const header = tgaReadHeader(reader, results);
        const extension = tgaReadExtension(reader, results);
        if (header.imageType === 0) {
            return results;
        }
        const { isEncoded, dataOffset, bytesPerPixel, width, height } = header;
        const pixels = new Uint8Array(width * height * bytesPerPixel);
        const input = reader.bytesAt(dataOffset);
        const count = isEncoded ? tgaDecompress(input, pixels, bytesPerPixel) : Math.min(input.length, pixels.length);
        if (!isEncoded) {
            pixels.set(input.subarray(0, count));
        }
        if (count < pixels.length) {
            reader.addWarning("The image data is truncated.");
        }
        const alphaType = extension ? extension.alphaType : 3;
        reader.setContent({ type: "bitmap", imageData: tgaToImageData(header, pixels, width, height, alphaType) });
        if (extension && extension.stampOffset > 0) {
            const stampWidth = reader.byteAt(extension.stampOffset), stampHeight = reader.byteAt(extension.stampOffset + 1);
            if (stampWidth > 0 && stampHeight > 0) {
                const stamp = reader.bytesAt(extension.stampOffset + 2, stampWidth * stampHeight * bytesPerPixel);
                addDecodedImage(extension.node, "Thumbnail", tgaToImageData(header, stamp, stampWidth, stampHeight, alphaType));
            }
        }
    } catch (e) {
        reader.addWarning("Error while reading TGA: " + e);
    }
    return results;
}

function tgaReadHeader(reader, results) {
    const idLength = reader.byteAt(0), mapType = reader.byteAt(1), imageType = reader.byteAt(2);
    const mapStart = reader.ushortLeAt(3), mapLength = reader.ushortLeAt(5), mapBits = reader.byteAt(7);
    const width = reader.ushortLeAt(12), height = reader.ushortLeAt(14), bits = reader.byteAt(16), flags = reader.byteAt(17);
    if (idLength > 0) {
        results.add("Image ID", decodeText(reader.bytesAt(18, idLength)).replace(/\0[^]*/, ""));
    }
    results.add("Image type", describeEnum(imageType, TGA_IMAGE_TYPES));
    results.add("Width", width);
    results.add("Height", height);
    results.add("Bits per pixel", bits);
    results.add("Alpha bits per pixel", flags & 0xF);
    results.add("Position", reader.ushortLeAt(8) + ", " + reader.ushortLeAt(10));
    results.add("Row order", flags & 0x20 ? "Top to bottom" : "Bottom to top");
    results.add("Column order", flags & 0x10 ? "Right to left" : "Left to right");

    const header = { imageType, width, height, bits, flags, mapStart, mapBits, isEncoded: imageType >= 9 };
    header.bytesPerPixel = Math.ceil(bits / 8);
    header.dataOffset = 18 + idLength;
    if (mapType === 1) {
        results.add("Palette", mapLength + " colors, " + mapBits + "-bit, starting at index " + mapStart);
        header.map = reader.bytesAt(header.dataOffset, mapLength * Math.ceil(mapBits / 8));
        header.dataOffset += mapLength * Math.ceil(mapBits / 8);
        if (mapLength > 0 && ![ 15, 16, 24, 32 ].includes(mapBits)) {
            throw new Error("Unsupported number of bits in palette: " + mapBits);
        }
    } else if (mapType > 1) {
        throw new Error("This is not a valid TGA file.");
    }
    if (imageType !== 0) {
        if (![ 1, 2, 3, 9, 10, 11 ].includes(imageType)) {
            throw new Error("Unsupported image type: " + describeEnum(imageType, TGA_IMAGE_TYPES));
        }
        const type = imageType & 7;
        const isValid = type === 2 ? [ 15, 16, 24, 32 ].includes(bits) : type === 1 ? [ 8, 15, 16 ].includes(bits) : [ 8, 16 ].includes(bits);
        if (!isValid || width === 0 || height === 0) {
            throw new Error("This image has an unsupported size or number of bits per pixel.");
        }
    }
    return header;
}

// Reads the footer and extension area that were added in version 2.0. Returns null if the file
// doesn't have them.
function tgaReadExtension(reader, results) {
    const footer = reader.length() - 26;
    if (footer < 18 || !reader.matches(footer + 8, "TRUEVISION-XFILE.")) {
        return null;
    }
    const start = reader.uintLeAt(footer), developerOffset = reader.uintLeAt(footer + 4);
    const node = results.add("TGA 2.0 extension");
    if (developerOffset > 0) {
        node.add("Developer directory", "at offset " + developerOffset);
    }
    if (start === 0 || start + 495 > reader.length() || reader.ushortLeAt(start) < 495) {
        return null;
    }
    const text = (offset, length) => decodeText(reader.bytesAt(start + offset, length)).replace(/\0[^]*/, "").trim();
    const number = (offset) => reader.ushortLeAt(start + offset);
    const pad = (offset) => String(number(offset)).padStart(2, "0");
    const addIf = (condition, name, value) => condition && node.add(name, value);

    addIf(text(2, 41), "Author", text(2, 41));
    const comments = [ 0, 1, 2, 3 ].map((i) => text(43 + i * 81, 81)).join("\n").trim();
    addIf(comments, "Comments", comments);
    addIf(number(367), "Date", number(371) + "-" + pad(367) + "-" + pad(369) + " " + pad(373) + ":" + pad(375) + ":" + pad(377));
    addIf(text(379, 41), "Job name", text(379, 41));
    addIf(number(420) || number(422) || number(424), "Job time", number(420) + ":" + pad(422) + ":" + pad(424));
    addIf(text(426, 41), "Software", text(426, 41) + " " + number(467) / 100 + text(469, 1));
    addIf(reader.uintLeAt(start + 470), "Key color", toHex(reader.uintLeAt(start + 470), 8));
    addIf(number(476), "Pixel aspect ratio", formatNumber(number(474) / number(476)));
    addIf(number(480), "Gamma", formatNumber(number(478) / number(480)));
    const alphaType = reader.byteAt(start + 494);
    node.add("Alpha channel", describeEnum(alphaType, TGA_ALPHA_TYPES));
    return { node, alphaType, stampOffset: reader.uintLeAt(start + 486) };
}

// Returns the number of bytes that were decompressed. Runs can continue on the next row.
function tgaDecompress(input, output, bytesPerPixel) {
    let position = 0, end = 0;
    while (end < output.length && position < input.length) {
        const packet = input[position++];
        const size = Math.min(((packet & 0x7F) + 1) * bytesPerPixel, output.length - end);
        if (packet & 0x80) {
            for (let i = 0; i < size; i++) {
                output[end + i] = input[position + i % bytesPerPixel];
            }
            position += bytesPerPixel;
        } else {
            output.set(input.subarray(position, position + size), end);
            position += size;
        }
        end += size;
    }
    return end;
}

// Converts uncompressed pixels to an image. The alpha type is from the extension area.
function tgaToImageData(header, data, width, height, alphaType) {
    const { bits, flags, bytesPerPixel, map, mapStart, mapBits } = header;
    const type = header.imageType & 7;
    const image = new ImageData(width, height);
    const pixels = image.data;
    const usesMap = type === 1 && map;
    const mapEntrySize = Math.ceil(mapBits / 8);
    const colorBits = usesMap ? mapBits : bits;
    // With 16 bits, the topmost bit is meaningful only if the header says so.
    const hasAlpha = alphaType >= 3 && (colorBits === 32 || (colorBits === 16 && ((flags & 0xF) > 0 || type === 3)));
    let anyAlpha = false;

    for (let y = 0, source = 0; y < height; y++) {
        const row = flags & 0x20 ? y : height - 1 - y;
        for (let x = 0; x < width; x++, source += bytesPerPixel) {
            const p = (row * width + (flags & 0x10 ? width - 1 - x : x)) * 4;
            let colors = data, c = source;
            if (usesMap) {
                colors = map;
                c = ((bytesPerPixel === 2 ? data[source] | (data[source + 1] << 8) : data[source]) - mapStart) * mapEntrySize;
            }
            let alpha = 255;
            if (type === 3 || (type === 1 && !map)) {
                pixels[p] = pixels[p + 1] = pixels[p + 2] = data[source];
                alpha = bits === 16 ? data[source + 1] : 255;
            } else if (colorBits <= 16) {
                const value = colors[c] | (colors[c + 1] << 8);
                for (let i = 0; i < 3; i++) {
                    const component = (value >> (10 - i * 5)) & 0x1F;
                    pixels[p + i] = (component << 3) | (component >> 2);
                }
                alpha = value & 0x8000 ? 255 : 0;
            } else {
                pixels[p] = colors[c + 2];
                pixels[p + 1] = colors[c + 1];
                pixels[p + 2] = colors[c];
                alpha = colors[c + 3];
            }
            pixels[p + 3] = hasAlpha ? alpha : 255;
            anyAlpha = anyAlpha || pixels[p + 3] !== 0;
        }
    }
    for (let p = 0; p < pixels.length; p += 4) {
        if (!anyAlpha) {
            // Many programs leave the alpha channel empty, rather than meaning it to be transparent.
            pixels[p + 3] = 255;
        } else if (alphaType === 4 && pixels[p + 3] > 0) {
            for (let i = 0; i < 3; i++) {
                pixels[p + i] = pixels[p + i] * 255 / pixels[p + 3];
            }
        }
    }
    return image;
}
