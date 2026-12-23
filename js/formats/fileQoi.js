/*
 Copyright (c) 2026 Dmitry Brant.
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

/*
 The Quite OK Image format is specified at https://qoiformat.org/qoi-specification.pdf
 */

const QOI_HEADER_SIZE = 14;
const QOI_END_MARKER = [ 0, 0, 0, 0, 0, 0, 0, 1 ];
// The same limit as in the reference decoder
const QOI_MAX_PIXELS = 400000000;

const QOI_COLOR_SPACES = [ "sRGB with linear alpha", "Linear" ];

// The first four are given by the upper two bits of a chunk's first byte.
const QOI_CHUNK_NAMES = [ "Recent color", "Small difference", "Larger difference", "Repeated pixels", "RGB color", "RGBA color" ];

function parseQoi(reader) {
    const results = new ResultNode("QOI structure");
    try {
        const width = reader.uintBeAt(4), height = reader.uintBeAt(8), channels = reader.byteAt(12), colorSpace = reader.byteAt(13);
        results.add("Width", width);
        results.add("Height", height);
        results.add("Channels", describeEnum(channels, { 3: "RGB", 4: "RGBA" }));
        results.add("Color space", describeEnum(colorSpace, QOI_COLOR_SPACES));
        if (width === 0 || height === 0) {
            throw new Error("This image has invalid dimensions.");
        }
        if (width * height > QOI_MAX_PIXELS) {
            throw new Error("This image is too large.");
        }

        const image = new ImageData(width, height);
        const input = reader.bytesAt(QOI_HEADER_SIZE);
        const { position, isTruncated, counts, repeated } = qoiDecode(input, image.data);
        const chunks = results.add("Chunks", counts.reduce((sum, count) => sum + count, 0));
        counts.forEach((count, i) => {
            if (count > 0) {
                chunks.add(QOI_CHUNK_NAMES[i], count + (i === 3 ? ", for " + repeated + " pixels" : ""));
            }
        });
        const originalSize = width * height * (channels === 3 ? 3 : 4);
        results.add("Compression", formatNumber(position / originalSize * 100, 1) + "% of the original size");
        if (isTruncated) {
            reader.addWarning("The image data is truncated.");
        } else {
            const end = QOI_HEADER_SIZE + position;
            const hasMarker = reader.matches(end, QOI_END_MARKER);
            if (!hasMarker) {
                reader.addWarning("The end marker is missing.");
            }
            const extra = reader.length() - end - QOI_END_MARKER.length;
            if (hasMarker && extra > 0) {
                results.add("Extra data at the end", extra + " bytes");
            }
        }
        reader.setContent({ type: "bitmap", imageData: image });
    } catch (e) {
        reader.addWarning("Error while reading QOI: " + e);
    }
    return results;
}

// Decodes the chunks into RGBA pixels. Returns the position after the last chunk, the number of
// chunks of each kind, and how many pixels are repetitions.
function qoiDecode(input, pixels) {
    // The last color that was seen for each value of a hash function
    const recent = new Uint8Array(64 * 4);
    const counts = QOI_CHUNK_NAMES.map(() => 0);
    let r = 0, g = 0, b = 0, a = 255;
    let position = 0, repeated = 0, p = 0;
    while (p < pixels.length && position < input.length) {
        const first = input[position], kind = first === 0xFE ? 4 : first === 0xFF ? 5 : first >> 6;
        const size = kind === 5 ? 5 : kind === 4 ? 4 : kind === 2 ? 2 : 1;
        if (position + size > input.length) {
            break;
        }
        let run = 1;
        // Colors wrap around when they are stored as bytes.
        switch (kind) {
            case 0: {
                const i = first * 4;
                r = recent[i];
                g = recent[i + 1];
                b = recent[i + 2];
                a = recent[i + 3];
                break;
            }
            case 1:
                r = (r + ((first >> 4) & 3) - 2) & 0xFF;
                g = (g + ((first >> 2) & 3) - 2) & 0xFF;
                b = (b + (first & 3) - 2) & 0xFF;
                break;
            case 2: {
                // The differences of red and blue are relative to the one of green.
                const second = input[position + 1], green = (first & 0x3F) - 32;
                r = (r + green + (second >> 4) - 8) & 0xFF;
                g = (g + green) & 0xFF;
                b = (b + green + (second & 0xF) - 8) & 0xFF;
                break;
            }
            case 3:
                run = Math.min((first & 0x3F) + 1, (pixels.length - p) / 4);
                repeated += run;
                break;
            default:
                r = input[position + 1];
                g = input[position + 2];
                b = input[position + 3];
                if (kind === 5) {
                    a = input[position + 4];
                }
        }
        position += size;
        counts[kind]++;
        const i = ((r * 3 + g * 5 + b * 7 + a * 11) & 63) * 4;
        recent[i] = r;
        recent[i + 1] = g;
        recent[i + 2] = b;
        recent[i + 3] = a;
        for (; run > 0; run--, p += 4) {
            pixels[p] = r;
            pixels[p + 1] = g;
            pixels[p + 2] = b;
            pixels[p + 3] = a;
        }
    }
    return { position, isTruncated: p < pixels.length, counts, repeated };
}
