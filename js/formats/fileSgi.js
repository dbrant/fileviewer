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

const SGI_COLOR_MAP_NAMES = [ "Normal", "Dithered (3 bits red, 3 bits green, 2 bits blue)", "Indexed", "Color map only" ];

function parseSgi(reader) {
    const results = new ResultNode("SGI structure");
    try {
        const isEncoded = reader.byteAt(2) === 1, sampleSize = reader.byteAt(3), dimensions = reader.ushortBeAt(4);
        const width = reader.ushortBeAt(6);
        const height = dimensions >= 2 ? reader.ushortBeAt(8) : 1;
        const channels = dimensions >= 3 ? reader.ushortBeAt(10) : 1;
        const colorMap = reader.uintBeAt(104);
        results.add("Compression", isEncoded ? "Run-length encoding" : "None");
        results.add("Bits per sample", sampleSize * 8);
        results.add("Dimensions", dimensions);
        results.add("Width", width);
        results.add("Height", height);
        results.add("Channels", channels);
        results.add("Minimum value", reader.uintBeAt(12));
        results.add("Maximum value", reader.uintBeAt(16));
        const name = decodeText(reader.bytesAt(24, 80)).replace(/\0[^]*/, "").trim();
        if (name) {
            results.add("Image name", name);
        }
        results.add("Color map", describeEnum(colorMap, SGI_COLOR_MAP_NAMES));
        if (width === 0 || height === 0 || channels === 0) {
            throw new Error("This image has invalid dimensions.");
        }

        // Rows are stored from bottom to top, with all rows of one channel after another.
        const usedChannels = Math.min(channels, 4);
        const image = new ImageData(width, height);
        const pixels = image.data;
        pixels.fill(255);
        const input = reader.bytesAt(0);
        const row = new Uint8Array(width);
        const isGray = channels < 3;
        let isTruncated = false;
        for (let channel = 0; channel < usedChannels; channel++) {
            for (let y = 0; y < height; y++) {
                const index = channel * height + y;
                row.fill(0);
                let count;
                if (isEncoded) {
                    const entry = 512 + index * 4;
                    const start = entry + 4 <= input.length ? reader.uintBeAt(entry) : input.length;
                    count = sgiDecompressRow(input, start, row, sampleSize);
                } else {
                    const start = 512 + index * width * sampleSize;
                    count = Math.min(width, Math.max(0, Math.floor((input.length - start) / sampleSize)));
                    // Only the more significant byte of 16-bit samples is used.
                    for (let x = 0; x < count; x++) {
                        row[x] = input[start + x * sampleSize];
                    }
                }
                isTruncated = isTruncated || count < width;

                for (let x = 0, p = (height - 1 - y) * width * 4; x < width; x++, p += 4) {
                    if (isGray && channel === 0) {
                        pixels[p] = pixels[p + 1] = pixels[p + 2] = row[x];
                    } else {
                        pixels[p + (isGray ? 3 : channel)] = row[x];
                    }
                }
            }
        }
        if (colorMap === 1 && channels === 1) {
            for (let p = 0; p < pixels.length; p += 4) {
                const value = pixels[p];
                pixels[p] = (value & 7) * 255 / 7;
                pixels[p + 1] = ((value >> 3) & 7) * 255 / 7;
                pixels[p + 2] = (value >> 6) * 255 / 3;
            }
        }
        if (isTruncated) {
            reader.addWarning("The image data is truncated.");
        }
        reader.setContent({ type: "bitmap", imageData: image });
    } catch (e) {
        reader.addWarning("Error while reading SGI: " + e);
    }
    return results;
}

// Decompresses a row into 8-bit samples, and returns how many there were.
function sgiDecompressRow(input, position, row, sampleSize) {
    let end = 0;
    while (end < row.length && position + sampleSize <= input.length) {
        const packet = input[position + sampleSize - 1];
        const count = Math.min(packet & 0x7F, row.length - end);
        position += sampleSize;
        if ((packet & 0x7F) === 0) {
            break;
        }
        if (packet & 0x80) {
            for (let i = 0; i < count; i++) {
                row[end + i] = input[position + i * sampleSize];
            }
            position += count * sampleSize;
        } else {
            row.fill(input[position], end, end + count);
            position += sampleSize;
        }
        end += count;
    }
    return end;
}
