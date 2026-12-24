/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Sixel graphics are a stream of control sequences for DEC terminals and printers. Every character of
 the image data stands for a column of six pixels. They are described in the VT330/VT340 Programmer
 Reference Manual, chapter 14.
 */

const SIXEL_MAX_PIXELS = 100000000;

// The colors of a VT340, in percent, which apply until the file defines its own
const SIXEL_DEFAULT_COLORS = [ [ 0, 0, 0 ], [ 20, 20, 80 ], [ 80, 13, 13 ], [ 20, 80, 20 ], [ 80, 20, 80 ], [ 20, 80, 80 ], [ 80, 80, 20 ], [ 53, 53, 53 ],
    [ 26, 26, 26 ], [ 33, 33, 60 ], [ 60, 26, 26 ], [ 33, 60, 33 ], [ 60, 33, 60 ], [ 33, 60, 60 ], [ 60, 60, 33 ], [ 80, 80, 80 ] ];

const SIXEL_ASPECT_RATIOS = { 0: 2, 1: 2, 2: 5, 3: 3, 4: 3, 5: 2, 6: 2, 7: 1, 8: 1, 9: 1 };

function parseSixel(reader) {
    const results = new ResultNode("Sixel structure");
    try {
        const bytes = reader.bytesAt(0), images = [];
        for (let position = 0; (position = sixelFindImage(bytes, position)) >= 0;) {
            const image = sixelReadImage(bytes, position);
            images.push(image);
            position = image.end;
        }
        addLimited(results, images.length, (i) => sixelDescribe(images.length > 1 ? results.add("Image " + (i + 1)) : results, images[i]));
        const visible = images.filter(({ width, height }) => width > 0 && height > 0);
        if (visible.length === 0) {
            throw new Error("There is no image data.");
        }
        if (visible.some(({ isComplete }) => !isComplete)) {
            reader.addWarning("The image data is truncated.");
        }
        reader.setContent({ type: "bitmap", pageCount: visible.length, getPage: (i) => sixelDraw(bytes, visible[i]) });
    } catch (e) {
        reader.addWarning("Error while reading Sixel: " + e);
    }
    return results;
}

// Returns the position of the next control sequence that starts an image, or -1.
function sixelFindImage(bytes, position) {
    for (; position < bytes.length; position++) {
        const size = bytes[position] === 0x90 ? 1 : bytes[position] === 0x1B && bytes[position + 1] === 0x50 ? 2 : 0;
        if (size > 0) {
            let end = position + size;
            while (end < bytes.length && (bytes[end] >= 0x30 && bytes[end] <= 0x39 || bytes[end] === 0x3B)) {
                end++;
            }
            if (bytes[end] === 0x71) {
                return position + size;
            }
        }
    }
    return -1;
}

// Goes through the commands of an image, and calls draw(x, y, count, bits, color) for each column of pixels. Returns
// the dimensions and other properties.
function sixelReadImage(bytes, position, draw) {
    // Reads numbers that are separated by semicolons. Missing ones are 0.
    const readNumbers = () => {
        const numbers = [ 0 ];
        for (; position < bytes.length; position++) {
            const b = bytes[position];
            if (b >= 0x30 && b <= 0x39) {
                numbers[numbers.length - 1] = Math.min(numbers[numbers.length - 1] * 10 + b - 0x30, 1 << 24);
            } else if (b === 0x3B && numbers.length < 16) {
                numbers.push(0);
            } else {
                break;
            }
        }
        return numbers;
    };
    const start = position, parameters = readNumbers();
    // Skip the letter that ends the parameters.
    position++;
    const colors = new Map(SIXEL_DEFAULT_COLORS.map((color, i) => [ i, sixelPackColor(color) ]));
    let color = colors.get(0), x = 0, y = 0, width = 0, height = 0, raster = null, definitions = 0, isComplete = false;
    while (position < bytes.length) {
        const command = bytes[position++];
        let count = 1, bits = command;
        if (command === 0x1B || command === 0x9C) {
            isComplete = true;
            position += command === 0x1B ? 1 : 0;
            break;
        } else if (command === 0x24) {
            // $ goes back to the start of the line.
            x = 0;
            continue;
        } else if (command === 0x2D) {
            // - goes to the next line.
            x = 0;
            y += 6;
            continue;
        } else if (command === 0x22) {
            raster = readNumbers();
            continue;
        } else if (command === 0x23) {
            const [ index, system, a, b, c ] = readNumbers();
            if (c !== undefined) {
                colors.set(index, sixelPackColor(system === 1 ? sixelConvertHls(a, b, c) : [ a, b, c ]));
                definitions++;
            }
            color = colors.has(index) ? colors.get(index) : sixelPackColor(SIXEL_DEFAULT_COLORS[index & 15]);
            continue;
        } else if (command === 0x21) {
            count = Math.max(1, readNumbers()[0]);
            bits = bytes[position++];
        }
        if (bits >= 0x3F && bits <= 0x7E) {
            bits -= 0x3F;
            if (draw) {
                draw(x, y, count, bits, color);
            }
            x += count;
            if (bits > 0) {
                width = Math.max(width, x);
                height = Math.max(height, y + 32 - Math.clz32(bits));
            }
        }
    }
    if (raster && raster.length >= 4) {
        width = Math.max(width, raster[2]);
        height = Math.max(height, raster[3]);
    }
    return { start, end: position, parameters, raster, width, height, definitions, isComplete };
}

function sixelDescribe(node, { start, end, parameters, raster, width, height, definitions }) {
    node.add("Offset", start);
    node.add("Size", (end - start) + " bytes");
    node.add("Width", width);
    node.add("Height", height);
    node.add("Pixel aspect ratio", raster && raster[1] ? raster[0] + ":" + raster[1] : (SIXEL_ASPECT_RATIOS[parameters[0]] || 1) + ":1 (from the first parameter)");
    node.add("Background", describeEnum(parameters[1] || 0, { 0: "Filled with the first color", 1: "Unchanged", 2: "Filled with the first color" }));
    node.add("Declared dimensions", raster && raster.length >= 4 ? raster[2] + " × " + raster[3] : "None");
    node.add("Color definitions", definitions);
}

function sixelDraw(bytes, { start, width, height }) {
    if (width * height > SIXEL_MAX_PIXELS) {
        throw new Error("This image is too large.");
    }
    const image = new ImageData(width, height), pixels = new Uint32Array(image.data.buffer);
    sixelReadImage(bytes, start, (x, y, count, bits, color) => {
        const end = Math.min(x + count, width);
        for (let row = y; bits > 0 && row < height; row++, bits >>= 1) {
            if (bits & 1) {
                pixels.fill(color, row * width + x, row * width + end);
            }
        }
    });
    return image;
}

// Converts percentages of red, green, and blue to the memory layout of a pixel.
function sixelPackColor(color) {
    const [ r, g, b ] = color.map((value) => Math.round(Math.min(value, 100) * 2.55));
    return (0xFF000000 | b << 16 | g << 8 | r) >>> 0;
}

// The hue is in degrees, but starts at blue.
function sixelConvertHls(hue, lightness, saturation) {
    const l = Math.min(lightness, 100) / 100, amplitude = Math.min(saturation, 100) / 100 * Math.min(l, 1 - l);
    return [ 0, 8, 4 ].map((n) => {
        const k = (n + (hue + 240) / 30) % 12;
        return 100 * (l - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    });
}
