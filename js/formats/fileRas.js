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

const RAS_TYPE_NAMES = { 0: "Old", 1: "Standard", 2: "Run-length encoded", 3: "RGB order", 4: "TIFF", 5: "IFF", 0xFFFF: "Experimental" };
const RAS_MAP_NAMES = [ "None", "RGB", "Raw" ];

function parseRas(reader) {
    const results = new ResultNode("Sun Raster structure");
    try {
        const width = reader.uintBeAt(4), height = reader.uintBeAt(8);
        const type = reader.uintBeAt(20), mapType = reader.uintBeAt(24);
        let bits = reader.uintBeAt(12), mapLength = reader.uintBeAt(28);
        results.add("Width", width);
        results.add("Height", height);
        results.add("Bits per pixel", bits);
        results.add("Size of image data", reader.uintBeAt(16) + " bytes");
        results.add("Type", describeEnum(type, RAS_TYPE_NAMES));
        results.add("Color map", describeEnum(mapType, RAS_MAP_NAMES) + (mapLength > 0 ? ", " + mapLength + " bytes" : ""));
        if (width === 0 || height === 0 || width > 0x7FFF || height > 0x7FFF) {
            throw new Error("This image has invalid dimensions.");
        }

        // Some old files have a depth of zero, and an undeclared color map.
        const getRowSize = () => Math.ceil(width * bits / 16) * 2;
        let hasMap = mapType === 1;
        if (bits === 0) {
            bits = 8;
            if (mapLength === 0 && reader.length() >= 32 + 768 + getRowSize() * height) {
                mapLength = 768;
                hasMap = true;
            }
        }
        if (![ 1, 4, 8, 16, 24, 32 ].includes(bits)) {
            throw new Error("Unsupported number of bits per pixel: " + bits);
        }

        let palette = null;
        const colorCount = Math.floor(mapLength / 3);
        if (hasMap && colorCount > 0) {
            const map = reader.bytesAt(32, mapLength);
            palette = (index) => index < colorCount ? (map[index] << 16) | (map[colorCount + index] << 8) | map[colorCount * 2 + index] : 0;
        }

        // Rows are supposed to be padded to a multiple of 16 bits, but not all programs do so.
        const input = reader.bytesAt(32 + mapLength);
        let rowSize = getRowSize();
        const unpaddedRowSize = Math.ceil(width * bits / 8);
        const data = new Uint8Array(rowSize * height);
        let count = Math.min(input.length, data.length);
        if (type === 2) {
            count = rasDecompress(input, data);
        } else {
            data.set(input.subarray(0, count));
        }
        if (count < data.length) {
            if (count >= unpaddedRowSize * height) {
                rowSize = unpaddedRowSize;
            } else {
                reader.addWarning("The image data is truncated.");
            }
        }

        const image = new ImageData(width, height);
        const pixels = image.data;
        const setColor = (p, color) => {
            pixels[p] = color >> 16;
            pixels[p + 1] = (color >> 8) & 0xFF;
            pixels[p + 2] = color & 0xFF;
        };
        const [ red, blue ] = type === 3 ? [ 0, 2 ] : [ 2, 0 ];
        const colorOffset = bits === 32 ? rasFindColorOffset(data) : 0;
        for (let y = 0, p = 0; y < height; y++) {
            const row = y * rowSize;
            for (let x = 0; x < width; x++, p += 4) {
                pixels[p + 3] = 255;
                if (bits === 16) {
                    // This isn't part of the original format. Unlike the header, it's little-endian.
                    const value = data[row + x * 2] | (data[row + x * 2 + 1] << 8);
                    const r = value >> 11, g = (value >> 5) & 0x3F, b = value & 0x1F;
                    setColor(p, (((r << 3) | (r >> 2)) << 16) | (((g << 2) | (g >> 4)) << 8) | (b << 3) | (b >> 2));
                } else if (bits > 16) {
                    const source = row + x * bits / 8 + colorOffset;
                    const index = data[source] | (data[source + 1] << 8) | (data[source + 2] << 16);
                    if (palette) {
                        // Here the map isn't a palette, but has a curve for each component.
                        setColor(p, (palette(data[source + red]) & 0xFF0000) | (palette(data[source + 1]) & 0xFF00) | (palette(data[source + blue]) & 0xFF));
                    } else {
                        setColor(p, red === 2 ? index : (data[source] << 16) | (data[source + 1] << 8) | data[source + 2]);
                    }
                } else {
                    const shift = 8 - bits - (x * bits & 7);
                    const index = (data[row + (x * bits >> 3)] >> shift) & ((1 << bits) - 1);
                    if (palette) {
                        setColor(p, palette(index));
                    } else {
                        // Without a palette, a 1 is black in black and white images.
                        setColor(p, (bits === 1 ? 1 - index : index / ((1 << bits) - 1)) * 255 * 0x010101);
                    }
                }
            }
        }
        reader.setContent({ type: "bitmap", imageData: image });
    } catch (e) {
        reader.addWarning("Error while reading RAS: " + e);
    }
    return results;
}

// Returns the number of bytes that were decompressed.
function rasDecompress(input, output) {
    let position = 0, end = 0;
    while (end < output.length && position < input.length) {
        const value = input[position++];
        if (value !== 0x80) {
            output[end++] = value;
            continue;
        }
        const count = input[position++];
        if (!count) {
            output[end++] = 0x80;
            continue;
        }
        const runEnd = Math.min(end + count + 1, output.length);
        output.fill(input[position++], end, runEnd);
        end = runEnd;
    }
    return end;
}

// 32-bit pixels normally start with the unused byte, but some programs put it last.
function rasFindColorOffset(data) {
    const isUnused = (offset) => {
        for (let i = offset; i < data.length; i += 4) {
            if (data[i] !== 0) {
                return false;
            }
        }
        return true;
    };
    return isUnused(3) && !isUnused(0) ? 0 : 1;
}
