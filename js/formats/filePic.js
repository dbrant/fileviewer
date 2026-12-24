/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Several programs for DOS used the extension PIC for unrelated formats: PCPaint and Pictor, Autodesk
// Animator, and Animator Pro.

const PIC_MAX_PIXELS = 100000000;

const PIC_PALETTE_TYPES = [ "None", "CGA palette and border", "PCjr or non-ECD 16 colors", "EGA registers", "VGA colors" ];

const PIC_VIDEO_MODES = {
    A: "CGA, 320 × 200, 4 colors", B: "PCjr or Tandy, 320 × 200, 16 colors", C: "CGA, 640 × 200, 2 colors", D: "EGA, 640 × 200, 16 colors", E: "EGA, 640 × 350, 2 colors", F: "EGA, 640 × 350, 4 colors",
    G: "EGA, 640 × 350, 16 colors", H: "Hercules, 720 × 348, 2 colors", I: "VGA, 320 × 200, 16 colors", J: "EGA, 320 × 200, 16 colors", K: "AT&T or Toshiba, 640 × 400, 2 colors", L: "VGA, 320 × 200, 256 colors",
    M: "VGA, 640 × 480, 16 colors", N: "Hercules InColor, 720 × 348, 16 colors", O: "VGA, 640 × 480, 2 colors", 0: "Text, 40 columns", 1: "Text, 80 columns, monochrome", 2: "Text, 80 columns", 3: "Text, 80 columns, 43 or 50 rows"
};

// Colors that the first two palettes of a CGA consist of, in addition to the background. The bright variants are
// 8 higher.
const PIC_CGA_PALETTES = [ [ 2, 4, 6 ], [ 3, 5, 7 ], [ 3, 4, 7 ] ];

function parsePic(reader) {
    const results = new ResultNode("PIC structure");
    try {
        const image = reader.ushortLeAt(0) === 0x1234 ? picReadPictor(reader, results)
            : reader.ushortLeAt(0) === 0x9119 ? picReadAnimator(reader, results) : picReadAnimatorPro(reader, results);
        reader.setContent({ type: "bitmap", imageData: image });
    } catch (e) {
        reader.addWarning("Error while reading PIC: " + e);
    }
    return results;
}

function picCreateImage(width, height) {
    if (width === 0 || height === 0 || width * height > PIC_MAX_PIXELS) {
        throw new Error("This image has invalid dimensions.");
    }
    return new ImageData(width, height);
}

// Returns a function that sets a pixel to one of the colors, which are given as red, green, and blue. The scale is
// what to multiply them with.
function picGetPainter(image, palette, scale) {
    const colors = new Uint32Array(256).fill(0xFF000000);
    for (let i = 0; i * 3 + 2 < palette.length && i < 256; i++) {
        const [ r, g, b ] = [ 0, 1, 2 ].map((k) => Math.min(255, Math.round(palette[i * 3 + k] * scale)));
        colors[i] = 0xFF000000 | b << 16 | g << 8 | r;
    }
    const pixels = new Uint32Array(image.data.buffer);
    return (position, index) => { pixels[position] = colors[index]; };
}

function picReadPictor(reader, results) {
    const stream = new DataStream(reader, 2);
    const width = stream.readUShortLe(), height = stream.readUShortLe(), x = stream.readUShortLe(), y = stream.readUShortLe();
    const info = stream.readByte(), bits = info & 0xF, planes = (info >> 4) + 1;
    results.add("Program", "PCPaint or Pictor");
    results.add("Width", width);
    results.add("Height", height);
    results.add("Position", x + ", " + y);
    results.add("Bits per pixel", bits + (planes > 1 ? ", in each of " + planes + " planes" : ""));
    let mode = "", paletteType = 0, palette = new Uint8Array(0);
    if (stream.readByte() === 0xFF) {
        mode = String.fromCharCode(stream.readByte());
        paletteType = stream.readUShortLe();
        palette = reader.bytesAt(stream.position + 2, stream.readUShortLe());
        stream.skip(palette.length);
        results.add("Video mode", mode + " (" + (PIC_VIDEO_MODES[mode] || "Unknown") + ")");
        results.add("Type of palette", describeEnum(paletteType, PIC_PALETTE_TYPES));
        results.add("Size of palette", palette.length + " bytes");
    } else {
        // Files of the first version don't have a palette, and the image data starts right away.
        stream.skip(-1);
    }

    const image = picCreateImage(width, height), rowSize = Math.ceil(width * bits / 8);
    const data = new Uint8Array(rowSize * height * planes);
    const blockCount = stream.readUShortLe();
    results.add("Compressed blocks", blockCount || "None");
    let end = 0;
    const isComplete = blockCount === 0 ? (data.set(reader.bytesAt(stream.position, data.length)), reader.length() - stream.position >= data.length) : (() => {
        for (let i = 0; i < blockCount && end < data.length; i++) {
            if (stream.position + 5 > reader.length()) {
                return false;
            }
            const start = stream.position, size = stream.readUShortLe(), unpackedSize = stream.readUShortLe(), marker = stream.readByte();
            const input = reader.bytesAt(start + 5, size - 5);
            // Runs are given by the marker and their length, which takes up two more bytes if it's 0.
            for (let p = 0, blockEnd = Math.min(end + unpackedSize, data.length); p < input.length && end < blockEnd;) {
                let count = 1;
                if (input[p] === marker) {
                    count = input[p + 1];
                    p += 2;
                    if (count === 0) {
                        count = input[p] | input[p + 1] << 8;
                        p += 2;
                    }
                }
                data.fill(input[p++], end, Math.min(end + count, blockEnd));
                end = Math.min(end + count, blockEnd);
            }
            stream.seek(start + size - 2);
        }
        return end >= data.length;
    })();
    if (!isComplete) {
        reader.addWarning("The image data is truncated.");
    }

    const paint = picGetPainter(image, ...picGetPalette(paletteType, palette, bits * planes, mode));
    const mask = (1 << bits) - 1;
    for (let row = 0, position = 0; row < height; row++) {
        for (let column = 0; column < width; column++, position++) {
            let index = 0;
            for (let plane = 0; plane < planes; plane++) {
                const bit = column * bits;
                // Rows are stored from the bottom up.
                const value = data[plane * rowSize * height + (height - 1 - row) * rowSize + (bit >> 3)];
                index |= (value >> (8 - bits - (bit & 7)) & mask) << (plane * bits);
            }
            paint(position, index);
        }
    }
    return image;
}

// Returns the colors and what to multiply them with.
function picGetPalette(type, palette, bits, mode) {
    const pick = (indices) => indices.flatMap((i) => Array.from(EGA_COLORS.subarray(i * 3, i * 3 + 3)));
    if (type === 4 && palette.length > 0) {
        return [ palette, 255 / 63 ];
    }
    if (type === 1 && bits === 2 && palette.length > 0) {
        const number = palette[0], bright = number > 2 ? 8 : 0;
        return [ pick([ palette[1] & 0xF ].concat(PIC_CGA_PALETTES[number % 3].map((i) => i + bright))), 1 ];
    }
    if (type === 2 && palette.length > 0) {
        return [ pick(Array.from(palette, (i) => i & 0xF)), 1 ];
    }
    if (type === 3 && palette.length > 0) {
        // Every register has two bits for each component, of which the higher one is less significant.
        return [ Array.from(palette).flatMap((value) => [ 2, 1, 0 ].map((i) => (value >> i & 1) * 2 + (value >> (i + 3) & 1))), 85 ];
    }
    return bits === 1 ? [ [ 0, 0, 0, 255, 255, 255 ], 1 ] : bits === 2 ? [ pick([ 0, 11, 13, 15 ]), 1 ] : bits <= 4 ? [ EGA_COLORS, 1 ] : [ createVgaPalette(), 1 ];
}

function picReadAnimator(reader, results) {
    const width = reader.ushortLeAt(2), height = reader.ushortLeAt(4);
    results.add("Program", "Autodesk Animator");
    results.add("Width", width);
    results.add("Height", height);
    results.add("Position", reader.shortLeAt(6) + ", " + reader.shortLeAt(8));
    results.add("Bits per pixel", reader.byteAt(10));
    results.add("Compression", reader.byteAt(11));
    results.add("Size of image data", reader.uintLeAt(12) + " bytes");
    const image = picCreateImage(width, height);
    const paint = picGetPainter(image, reader.bytesAt(32, 768), 255 / 63);
    picPaintBytes(reader, 800, width * height, paint);
    return image;
}

function picPaintBytes(reader, position, count, paint) {
    const data = reader.bytesAt(position, count);
    if (data.length < count) {
        reader.addWarning("The image data is truncated.");
    }
    data.forEach((value, i) => paint(i, value));
}

function picReadAnimatorPro(reader, results) {
    const width = reader.ushortLeAt(6), height = reader.ushortLeAt(8);
    results.add("Program", "Autodesk Animator Pro");
    results.add("Size", reader.uintLeAt(0) + " bytes");
    results.add("Width", width);
    results.add("Height", height);
    results.add("Position", reader.shortLeAt(10) + ", " + reader.shortLeAt(12));
    results.add("User ID", reader.uintLeAt(14));
    results.add("Bits per pixel", reader.byteAt(18));
    const image = picCreateImage(width, height), blocks = results.add("Blocks");
    let palette = [ 0, 0, 0, 255, 255, 255 ];
    for (let position = 64; position + 6 <= reader.length();) {
        const size = reader.uintLeAt(position), type = reader.ushortLeAt(position + 4);
        blocks.add(describeEnum(type, [ "Color palette", "Image data", "Mask data" ]), size + " bytes");
        if (size < 6) {
            break;
        }
        const start = position + 6;
        if (type === 0) {
            palette = reader.bytesAt(start + 2, 768);
        } else if (type === 1) {
            picPaintBytes(reader, start, width * height, picGetPainter(image, palette, 1));
        } else if (type === 2) {
            const paint = picGetPainter(image, palette, 1), rowSize = (width + 7) >> 3, data = reader.bytesAt(start, rowSize * height);
            for (let i = 0; i < width * height; i++) {
                const x = i % width;
                paint(i, data[Math.floor(i / width) * rowSize + (x >> 3)] >> (7 - (x & 7)) & 1);
            }
        }
        position += size;
    }
    return image;
}
