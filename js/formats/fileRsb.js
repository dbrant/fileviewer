/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Textures of Red Storm Entertainment's games, such as Rainbow Six and Rogue Spear. Only version 0 is
// known well enough to display it.

const RSB_MAX_PIXELS = 100000000;

function parseRsb(reader) {
    const results = new ResultNode("RSB structure");
    try {
        const width = reader.uintLeAt(4), height = reader.uintLeAt(8), hasPalette = reader.uintLeAt(12) === 1;
        // The image can be stored with a palette first, and then with direct colors.
        const depthsStart = hasPalette ? 16 + 1024 + width * height : 16, dataStart = depthsStart + 16;
        const depths = [ 0, 4, 8, 12 ].map((offset) => reader.uintLeAt(depthsStart + offset)), bits = depths.reduce((sum, depth) => sum + depth, 0);
        results.add("Version", 0);
        results.add("Width", width);
        results.add("Height", height);
        results.add("Bits per pixel", bits);
        [ "Red", "Green", "Blue", "Alpha" ].forEach((name, i) => results.add(name + " bits", depths[i]));
        if (hasPalette) {
            const palette = reader.bytesAt(16, 1024), node = results.add("Palette", "256 colors");
            for (let i = 0; i < 256; i++) {
                node.add(String(i), "#" + Array.from(palette.subarray(i * 4, i * 4 + 3), (value) => value.toString(16).toUpperCase().padStart(2, "0")).join(""));
            }
            results.add("Image data with palette", width * height + " bytes at offset " + (16 + 1024));
        }
        const size = width * height * bits / 8;
        results.add("Image data", size + " bytes at offset " + dataStart);
        const extra = reader.length() - dataStart - size;
        if (extra > 0) {
            results.add("Data after the image", extra + " bytes");
        }
        if (width * height > RSB_MAX_PIXELS) {
            throw new Error("This image is too large.");
        }

        const image = new ImageData(width, height), data = reader.bytesAt(dataStart, size), pixelSize = bits / 8;
        // Alpha is in the highest bits, followed by red, green, and blue.
        const shifts = [ depths[1] + depths[2], depths[2], 0, depths[0] + depths[1] + depths[2] ];
        for (let i = 0; i < width * height; i++) {
            let value = 0;
            for (let k = pixelSize - 1; k >= 0; k--) {
                value = value << 8 | data[i * pixelSize + k];
            }
            for (let k = 0; k < 4; k++) {
                const max = (1 << depths[k]) - 1;
                image.data[i * 4 + k] = max > 0 ? Math.round((value >>> shifts[k] & max) * 255 / max) : 255;
            }
        }
        reader.setContent({ type: "bitmap", imageData: image });
    } catch (e) {
        reader.addWarning("Error while reading RSB: " + e);
    }
    return results;
}
