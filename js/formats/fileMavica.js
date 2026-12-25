/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Thumbnails that the Mavica cameras of Sony stored next to each photo. They always have the same size, and no header.

const MAVICA_WIDTH = 64, MAVICA_HEIGHT = 48;
const MAVICA_FILE_SIZE = MAVICA_WIDTH * MAVICA_HEIGHT * 3 / 2;

function parseMavica(reader) {
    const results = new ResultNode("411 structure"), input = reader.bytesAt(0), imageData = new ImageData(MAVICA_WIDTH, MAVICA_HEIGHT);
    results.add("Size", MAVICA_WIDTH + " × " + MAVICA_HEIGHT);
    results.add("Colors", "YCbCr 4:1:1");
    // Four pixels are followed by the color that they share.
    for (let from = 0, to = 0; from < input.length; from += 6) {
        const blue = input[from + 4] - 128, red = input[from + 5] - 128;
        for (let i = 0; i < 4; i++, to += 4) {
            const y = input[from + i];
            imageData.data.set([ y + 1.402 * red, y - 0.344136 * blue - 0.714136 * red, y + 1.772 * blue, 255 ], to);
        }
    }
    reader.setContent({ type: "bitmap", imageData });
    return results;
}
