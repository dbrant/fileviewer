/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 The BSAVE command of BASIC writes part of the memory to a file. Often, that's the memory of the video card,
 or an array with an image that was captured with GET. The file doesn't say which, so this goes by the size.
 */

const BSV_HEADER_SIZE = 7;

const BSV_SEGMENTS = { 0xA000: "Video memory of EGA and VGA", 0xB000: "Video memory of monochrome cards", 0xB800: "Video memory of CGA, and text" };

function parseBsv(reader) {
    const results = new ResultNode("BSAVE structure");
    try {
        const segment = reader.ushortLeAt(1), size = reader.ushortLeAt(5);
        results.add("Segment", toHex(segment, 4) + (BSV_SEGMENTS[segment] ? " (" + BSV_SEGMENTS[segment] + ")" : ""));
        results.add("Offset", toHex(reader.ushortLeAt(3), 4));
        results.add("Size", size + " bytes");
        const extra = reader.length() - BSV_HEADER_SIZE - size;
        if (extra > 0) {
            results.add("Data at the end", extra + " bytes");
        }
        const data = reader.bytesAt(BSV_HEADER_SIZE, size);
        const image = bsvDecode(data, segment);
        if (image) {
            results.add("Interpreted as", image.description);
            results.add("Width", image.width);
            results.add("Height", image.height);
            const palettes = [ { name: "Standard colors", colors: image.palette } ];
            if (image.palette.length === 768) {
                palettes[bsvIsSmooth(image) ? "unshift" : "push"]({ name: "Shades of gray", colors: Uint8Array.from({ length: 768 }, (_, i) => i / 3) });
                results.add("Palette", "Not in the file");
            }
            reader.setContent({
                type: "bitmap",
                pageCount: palettes.length,
                pageLabel: "Palette",
                getPage: (i) => bsvDraw(image, palettes[i].colors),
                getPageName: (i) => palettes[i].name
            });
        } else {
            results.add("Interpreted as", "Unknown data");
        }
    } catch (e) {
        reader.addWarning("Error while reading BSAVE: " + e);
    }
    return results;
}

function bsvDraw({ width, height, getPixel }, palette) {
    const result = new ImageData(width, height);
    for (let y = 0, p = 0; y < height; y++) {
        for (let x = 0; x < width; x++, p += 4) {
            const color = getPixel(x, y) * 3;
            result.data.set([ palette[color], palette[color + 1], palette[color + 2], 255 ], p);
        }
    }
    return result;
}

// Programs that show photos usually change the palette to shades of gray. In that case, pixels next to each other
// tend to have similar values.
function bsvIsSmooth({ width, height, getPixel }) {
    let count = 0, sum = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 1; x < width; x++) {
            const difference = Math.abs(getPixel(x, y) - getPixel(x - 1, y));
            if (difference > 0) {
                count++;
                sum += difference;
            }
        }
    }
    return count > width * height / 10 && sum / count < 24;
}

// Returns null if the data doesn't look like an image.
function bsvDecode(data, segment) {
    const { length } = data, cgaColors = [ 0, 11, 13, 15 ].flatMap((i) => Array.from(EGA_COLORS.subarray(i * 3, i * 3 + 3)));
    if (length >= 64000) {
        return { description: "Screen with 256 colors (mode 13)", width: 320, height: 200, palette: createVgaPalette(), getPixel: (x, y) => data[y * 320 + x] };
    }
    if (segment === 0xB800 && length >= 16192 && length <= 16384) {
        // Odd rows are in the second half. The other possibility is 640 pixels in two colors, which can't be told apart.
        return {
            description: "Screen of a CGA with 4 colors (mode 1)", width: 320, height: 200, palette: cgaColors,
            getPixel: (x, y) => data[(y & 1) * 8192 + (y >> 1) * 80 + (x >> 2)] >> (6 - (x & 3) * 2) & 3
        };
    }
    // Images from GET start with their width in bits and their height.
    if (length >= 5) {
        const bits = data[0] | data[1] << 8, height = data[2] | data[3] << 8;
        const isLongEnough = (size) => height > 0 && height <= 480 && 4 + size <= length && 4 + size >= length - 16;
        if (bits > 0 && bits % 8 === 0 && isLongEnough(bits / 8 * height)) {
            return { description: "Image with 256 colors", width: bits / 8, height, palette: createVgaPalette(), getPixel: (x, y) => data[4 + y * (bits / 8) + x] };
        }
        const rowSize = (bits + 7) >> 3;
        if (bits > 0 && bits % 2 === 0 && isLongEnough(rowSize * height)) {
            return { description: "Image with 4 colors", width: bits / 2, height, palette: cgaColors, getPixel: (x, y) => data[4 + y * rowSize + (x >> 2)] >> (6 - (x & 3) * 2) & 3 };
        }
        if (bits > 0 && isLongEnough(rowSize * 4 * height)) {
            // Every row consists of four planes.
            return {
                description: "Image with 16 colors", width: bits, height, palette: EGA_COLORS,
                getPixel: (x, y) => [ 0, 1, 2, 3 ].reduce((value, plane) => value | (data[4 + (y * 4 + plane) * rowSize + (x >> 3)] >> (7 - (x & 7)) & 1) << plane, 0)
            };
        }
    }
    return null;
}
