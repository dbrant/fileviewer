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

const BMP_HEADER_NAMES = {
    12: "OS/2 1.x or Windows 2.x (BITMAPCOREHEADER)", 16: "OS/2 2.x, short form", 40: "Windows 3.x (BITMAPINFOHEADER)", 52: "Windows, with color masks (BITMAPV2INFOHEADER)",
    56: "Windows, with alpha mask (BITMAPV3INFOHEADER)", 64: "OS/2 2.x (OS22XBITMAPHEADER)", 108: "Windows 95 (BITMAPV4HEADER)", 124: "Windows 98 (BITMAPV5HEADER)"
};

const BMP_COMPRESSION_NAMES = [ "None", "RLE, 8 bits per pixel", "RLE, 4 bits per pixel", "Color masks", "JPEG", "PNG", "Color and alpha masks" ];
const BMP_COMPRESSION_NAMES_OS2 = [ "None", "RLE, 8 bits per pixel", "RLE, 4 bits per pixel", "Huffman 1D", "RLE, 24 bits per pixel" ];

function parseBmp(reader) {
    const results = new ResultNode("BMP structure");
    try {
        const fileSize = reader.uintLeAt(2), dataOffset = reader.uintLeAt(10);
        const fileHeader = results.add("File header");
        fileHeader.add("File size", fileSize + " bytes");
        fileHeader.add("Offset of image data", dataOffset);

        const start = 14, headerSize = reader.uintLeAt(start);
        const header = results.add("Image header", describeEnum(headerSize, BMP_HEADER_NAMES));
        let width, height, bits, compression = 0, colorsUsed = 0;
        if (headerSize === 12) {
            width = reader.ushortLeAt(start + 4);
            height = reader.ushortLeAt(start + 6);
            bits = reader.ushortLeAt(start + 10);
        } else {
            width = reader.intLeAt(start + 4);
            height = reader.intLeAt(start + 8);
            bits = reader.ushortLeAt(start + 14);
        }
        header.add("Width", width);
        header.add("Height", Math.abs(height));
        header.add("Row order", height < 0 ? "Top to bottom" : "Bottom to top");
        header.add("Bits per pixel", bits);
        if (headerSize >= 40) {
            const isOs2 = headerSize === 64;
            compression = reader.uintLeAt(start + 16);
            colorsUsed = reader.uintLeAt(start + 32);
            header.add("Compression", describeEnum(compression, isOs2 ? BMP_COMPRESSION_NAMES_OS2 : BMP_COMPRESSION_NAMES));
            header.add("Size of image data", reader.uintLeAt(start + 20) + " bytes");
            [ "Horizontal resolution", "Vertical resolution" ].forEach((name, i) => {
                const value = reader.intLeAt(start + 24 + i * 4);
                header.add(name, value === 0 ? "Not specified" : value + " pixels per meter (" + formatNumber(value * 0.0254, 1) + " dpi)");
            });
            header.add("Colors used", colorsUsed || "All");
            header.add("Important colors", reader.uintLeAt(start + 36) || "All");
            // With the oldest of these headers, the masks come after it.
            const hasMasks = !isOs2 && (compression === 3 || compression === 6 || headerSize >= 52);
            if (hasMasks) {
                const names = [ "Red mask", "Green mask", "Blue mask" ].concat(headerSize >= 56 || compression === 6 ? [ "Alpha mask" ] : []);
                names.forEach((name, i) => header.add(name, toHex(reader.uintLeAt(start + 40 + i * 4), 8)));
            }
            if (headerSize >= 108) {
                bmpAddColorSpace(header, reader, start, headerSize);
            }
        }

        if (bits <= 8 && bits > 0) {
            const entrySize = headerSize === 12 ? 3 : 4;
            const paletteStart = start + headerSize;
            const available = Math.max(0, Math.floor((dataOffset - paletteStart) / entrySize));
            results.add("Palette", Math.min(colorsUsed || 1 << bits, available) + " colors");
        }
        results.add("Image data", Math.max(0, reader.length() - dataOffset) + " bytes");
        if (compression === 4 || compression === 5) {
            const blob = addEmbeddedImage(results, "Embedded image", reader, dataOffset);
            if (blob) {
                reader.setEmbeddedPreview(blob);
            }
        } else if (compression === 0 && dataOffset + Math.ceil(width * bits / 32) * 4 * Math.abs(height) > reader.length()) {
            reader.addWarning("The image data is truncated.");
        }
    } catch (e) {
        reader.addWarning("Error while reading BMP: " + e);
    }
    return results;
}

function bmpAddColorSpace(header, reader, start, headerSize) {
    // The type is a four-character code, stored as a little-endian number.
    const type = reader.uintLeAt(start + 56);
    const names = { 0: "Calibrated RGB", 0x73524742: "sRGB", 0x57696E20: "Windows default", 0x4C494E4B: "Linked ICC profile", 0x4D424544: "Embedded ICC profile" };
    header.add("Color space", names[type] || toHex(type));
    if (type === 0) {
        [ "Red", "Green", "Blue" ].forEach((name, i) => {
            const xyz = [ 0, 4, 8 ].map((offset) => formatNumber(reader.uintLeAt(start + 60 + i * 12 + offset) / 0x40000000));
            header.add(name + " endpoint", xyz.join(", "));
            header.add(name + " gamma", formatNumber(reader.uintLeAt(start + 96 + i * 4) / 65536));
        });
    }
    if (headerSize >= 124) {
        const intents = { 1: "Saturation", 2: "Relative colorimetric", 4: "Perceptual", 8: "Absolute colorimetric" };
        header.add("Rendering intent", describeEnum(reader.uintLeAt(start + 108), intents));
        const offset = start + reader.uintLeAt(start + 112), size = reader.uintLeAt(start + 116);
        if (type === 0x4D424544 && size > 0) {
            addIccProfile(header, reader.bytesAt(offset, size));
        } else if (type === 0x4C494E4B && size > 0) {
            header.add("Profile path", reader.getStringAt(offset, size));
        }
    }
}
