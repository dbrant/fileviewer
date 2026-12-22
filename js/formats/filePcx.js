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

const PCX_VERSION_NAMES = {
    0: "PC Paintbrush 2.5", 2: "PC Paintbrush 2.8, with palette", 3: "PC Paintbrush 2.8, without palette", 4: "PC Paintbrush for Windows",
    5: "PC Paintbrush 3.0 or later"
};

const PCX_EGA_COLORS = [ 0x000000, 0x0000AA, 0x00AA00, 0x00AAAA, 0xAA0000, 0xAA00AA, 0xAA5500, 0xAAAAAA,
    0x555555, 0x5555FF, 0x55FF55, 0x55FFFF, 0xFF5555, 0xFF55FF, 0xFFFF55, 0xFFFFFF ];
const PCX_CGA_COLORS = [ 0x000000, 0x55FFFF, 0xFF55FF, 0xFFFFFF ];

function parsePcx(reader) {
    const results = new ResultNode("PCX structure");
    try {
        reader.setContent({ type: "bitmap", imageData: pcxDecode(reader, results) });
    } catch (e) {
        reader.addWarning("Error while reading PCX: " + e);
    }
    return results;
}

// A DCX file has up to 1023 complete PCX files. It starts with a list of their offsets.
function parseDcx(reader) {
    const results = new ResultNode("DCX structure");
    try {
        const offsets = [];
        for (let p = 4; offsets.length < 1023 && p + 4 <= reader.length() && reader.uintLeAt(p) > 0; p += 4) {
            offsets.push(reader.uintLeAt(p));
        }
        results.add("Pages", offsets.length);
        const pages = [];
        offsets.forEach((offset, i) => {
            const end = offsets.reduce((nearest, other) => other > offset ? Math.min(nearest, other) : nearest, reader.length());
            const node = results.add("Page " + (i + 1), Math.max(0, end - offset) + " bytes");
            node.add("Offset", offset);
            try {
                const page = reader.subReader(offset, end - offset);
                pcxReadHeader(page, node);
                pages.push(page);
            } catch (e) {
                reader.addWarning("Error while reading page " + (i + 1) + ": " + e);
            }
        });
        if (pages.length > 0) {
            reader.setContent({ type: "bitmap", pageCount: pages.length, getPage: (i) => pcxDecode(pages[i], new ResultNode()) });
        }
    } catch (e) {
        reader.addWarning("Error while reading DCX: " + e);
    }
    return results;
}

// Adds the description of an image to the results, and returns what's needed to decode it.
function pcxReadHeader(reader, results) {
    const version = reader.byteAt(1), encoding = reader.byteAt(2), bits = reader.byteAt(3);
    const left = reader.ushortLeAt(4), top = reader.ushortLeAt(6);
    const width = reader.ushortLeAt(8) - left + 1, height = reader.ushortLeAt(10) - top + 1;
    const planes = reader.byteAt(65), paletteType = reader.ushortLeAt(68);
    const bytesPerLine = reader.ushortLeAt(66) || Math.ceil(width * bits / 8);
    results.add("Version", describeEnum(version, PCX_VERSION_NAMES));
    results.add("Compression", describeEnum(encoding, [ "None", "Run-length encoding" ]));
    results.add("Width", width);
    results.add("Height", height);
    results.add("Position", left + ", " + top);
    results.add("Bits per pixel", bits + (planes === 1 ? "" : " in each of " + planes + " planes"));
    results.add("Resolution", reader.ushortLeAt(12) + " × " + reader.ushortLeAt(14) + " dpi");
    results.add("Bytes per line", bytesPerLine);
    results.add("Palette type", describeEnum(paletteType, { 0: "Not specified", 1: "Color", 2: "Grayscale" }));
    if (reader.ushortLeAt(70) > 0) {
        results.add("Screen size", reader.ushortLeAt(70) + " × " + reader.ushortLeAt(72));
    }
    if (width < 1 || height < 1) {
        throw new Error("This image has invalid dimensions.");
    }
    const isRgb = bits === 8 && (planes === 3 || planes === 4);
    if (planes < 1 || (bits * planes > 8 && !isRgb)) {
        throw new Error("Unsupported combination of " + planes + " planes with " + bits + " bits each.");
    }

    const palette = isRgb ? null : pcxGetPalette(reader, results, version, bits, planes, paletteType);
    return { width, height, encoding, bits, planes, bytesPerLine, isRgb, palette };
}

// Returns the image, and adds its description to the results.
function pcxDecode(reader, results) {
    const { width, height, encoding, bits, planes, bytesPerLine, isRgb, palette } = pcxReadHeader(reader, results);
    const data = new Uint8Array(bytesPerLine * planes * height);
    const input = reader.bytesAt(128);
    let count = Math.min(input.length, data.length);
    if (encoding === 0) {
        data.set(input.subarray(0, count));
    } else {
        count = pcxDecompress(input, data);
    }
    if (count < data.length) {
        reader.addWarning("The image data is truncated.");
    }

    const image = new ImageData(width, height);
    const pixels = image.data;
    const mask = (1 << bits) - 1;
    const hasAlpha = planes === 4 && isRgb && data.some((value, i) => Math.floor(i / bytesPerLine) % 4 === 3 && value !== 0);
    for (let y = 0, p = 0; y < height; y++) {
        const row = y * bytesPerLine * planes;
        for (let x = 0; x < width; x++, p += 4) {
            pixels[p + 3] = 255;
            // Lines can be shorter than the image, but only in damaged files.
            if (x * bits >= bytesPerLine * 8) {
                continue;
            }
            if (isRgb) {
                for (let i = 0; i < (hasAlpha ? 4 : 3); i++) {
                    pixels[p + i] = data[row + i * bytesPerLine + x];
                }
                continue;
            }
            let index = 0;
            const position = row + (x * bits >> 3), shift = 8 - bits - (x * bits & 7);
            for (let i = 0; i < planes; i++) {
                index |= ((data[position + i * bytesPerLine] >> shift) & mask) << (i * bits);
            }
            const color = palette[index];
            pixels[p] = color >> 16;
            pixels[p + 1] = (color >> 8) & 0xFF;
            pixels[p + 2] = color & 0xFF;
        }
    }
    return image;
}

// Returns the number of bytes that were decompressed.
function pcxDecompress(input, output) {
    let position = 0, end = 0;
    while (end < output.length && position < input.length) {
        const value = input[position++];
        if (value < 0xC0) {
            output[end++] = value;
        } else if (position < input.length) {
            const runEnd = Math.min(end + (value & 0x3F), output.length);
            output.fill(input[position++], end, runEnd);
            end = runEnd;
        }
    }
    return end;
}

// Returns the colors as packed RGB values. The many versions of the format, and of the programs
// that write it, make it necessary to guess which palette is meant.
function pcxGetPalette(reader, results, version, bits, planes, paletteType) {
    const readColors = (offset, count) => Array.from({ length: count }, (_, i) =>
        (reader.byteAt(offset + i * 3) << 16) | (reader.byteAt(offset + i * 3 + 1) << 8) | reader.byteAt(offset + i * 3 + 2));
    const count = 1 << (bits * planes);
    const getGrays = () => Array.from({ length: count }, (_, i) => Math.round(i * 255 / (count - 1)) * 0x010101);
    const describe = (name) => results.add("Palette", name);

    if (count > 16) {
        const position = reader.length() - 769;
        if (count === 256 && position >= 128 && reader.byteAt(position) === 0x0C) {
            describe("256 colors, at the end of the file");
            return readColors(position + 1, 256);
        }
        describe("None, displayed as grayscale");
        return getGrays();
    }

    const header = readColors(16, 16);
    const isEmpty = header.every((color) => color === 0);
    if (count === 2) {
        // Few programs set the palette correctly for black and white images. Trust it only if
        // it has two different colors, and nothing else.
        if (version !== 3 && header[0] !== header[1] && header.slice(2).every((color) => color === 0)) {
            describe("2 colors");
            return header;
        }
        describe("Black and white");
        return getGrays();
    }
    if (paletteType === 2 && isEmpty) {
        describe("Grayscale");
        return getGrays();
    }
    if (version !== 3 && version !== 4 && !isEmpty) {
        describe(count + " colors");
        return header;
    }
    if (count === 4) {
        describe("Standard CGA colors");
        return PCX_CGA_COLORS;
    }
    describe("Standard EGA colors");
    return count === 8 ? [ 0 ].concat(PCX_EGA_COLORS.slice(9)) : PCX_EGA_COLORS;
}
