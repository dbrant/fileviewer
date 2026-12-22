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

const CUT_HEADER_SIZE = 6;
const CUT_MAX_SIZE = 32767;

// Up to which size to show what there is of a truncated image
const CUT_MAX_TRUNCATED_PIXELS = 1 << 25;

function parseCut(reader) {
    const results = new ResultNode("CUT structure");
    try {
        const width = reader.length() >= CUT_HEADER_SIZE ? reader.ushortLeAt(0) : 0;
        const height = reader.length() >= CUT_HEADER_SIZE ? reader.ushortLeAt(2) : 0;
        if (width < 1 || height < 1 || width > CUT_MAX_SIZE || height > CUT_MAX_SIZE || !cutCheckFirstRow(reader, width)) {
            throw new Error("This doesn't seem to be a Dr. Halo image.");
        }
        results.add("Width", width);
        results.add("Height", height);
        results.add("Bits per pixel", 8);
        results.add("Compression", "Run-length encoded");
        results.add("Palette", "None. The colors are in a separate PAL file, so the image is shown in shades of gray.");
        if (reader.ushortLeAt(4) !== 0) {
            results.add("Reserved", reader.ushortLeAt(4));
        }

        // Each row takes up a certain space at least, so wrong dimensions can't lead to a huge image.
        const minSize = CUT_HEADER_SIZE + height * (3 + 2 * Math.ceil(width / 127));
        if (minSize > reader.length() && width * height > CUT_MAX_TRUNCATED_PIXELS) {
            throw new Error("The image data is truncated.");
        }
        const image = new ImageData(width, height);
        const { rows, end } = cutDecode(reader.bytesAt(0), image);
        if (rows < height) {
            reader.addWarning("The image data is truncated. It has " + rows + " of " + height + " rows.");
        }
        results.add("Size of image data", (end - CUT_HEADER_SIZE) + " bytes");
        if (end < reader.length()) {
            results.add("Data after the image", (reader.length() - end) + " bytes");
        }
        reader.setContent({ type: "bitmap", imageData: image });
    } catch (e) {
        reader.addWarning("Error while reading CUT: " + e);
    }
    return results;
}

// The format has no signature, but each row starts with its length, which has to agree with the
// runs that it consists of.
function cutCheckFirstRow(reader, width) {
    if (reader.length() < CUT_HEADER_SIZE + 3) {
        return false;
    }
    const end = CUT_HEADER_SIZE + 2 + reader.ushortLeAt(CUT_HEADER_SIZE);
    const data = reader.bytesAt(0, end + 1);
    let position = CUT_HEADER_SIZE + 2, x = 0;
    while (position < data.length) {
        const code = data[position++], count = code & 0x7F;
        if (count === 0) {
            return position === end && x <= width + 1;
        }
        x += count;
        position += code & 0x80 ? 1 : count;
    }
    // The file might be truncated within this row.
    return end > reader.length() && x <= width + 1;
}

// Returns the number of complete rows, and where the data ends.
function cutDecode(data, image) {
    const { width, height } = image, pixels = new Uint32Array(image.data.buffer);
    const colors = new Uint32Array(new Uint8Array(1024).map((_, i) => i % 4 === 3 ? 255 : i >> 2).buffer);
    pixels.fill(colors[0]);
    let position = CUT_HEADER_SIZE, y = 0;
    while (y < height && position + 2 < data.length) {
        position += 2;
        const row = pixels.subarray(y * width, (y + 1) * width);
        let x = 0, isComplete = false;
        while (position < data.length && !isComplete) {
            const code = data[position++], count = code & 0x7F;
            isComplete = count === 0;
            if (code & 0x80 && !isComplete) {
                row.fill(colors[data[position++]], x, x + count);
            } else {
                for (let i = 0; i < count && position < data.length; i++) {
                    const value = data[position++];
                    if (x + i < width) {
                        row[x + i] = colors[value];
                    }
                }
            }
            x += count;
        }
        if (isComplete) {
            y++;
        } else {
            break;
        }
    }
    return { rows: y, end: position };
}
