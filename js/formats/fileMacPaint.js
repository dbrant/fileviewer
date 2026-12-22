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

const MACPAINT_WIDTH = 576;
const MACPAINT_HEIGHT = 720;

// The size of the version number, the patterns, and padding
const MACPAINT_HEADER_SIZE = 512;
const MACPAINT_PATTERN_COUNT = 38;

const MACBINARY_HEADER_SIZE = 128;

const MACBINARY_FLAGS = {
    0x01: "on the desktop", 0x40: "shared", 0x80: "no startup resources",
    0x100: "inited", 0x400: "custom icon", 0x800: "stationery", 0x1000: "name locked", 0x2000: "has bundle", 0x4000: "invisible", 0x8000: "alias"
};

const MACPAINT_CREATORS = { "MPNT": "MacPaint", "PANT": "FullPaint" };

function parseMacPaint(reader) {
    const results = new ResultNode("MacPaint structure");
    try {
        let start = 0;
        // This header is used by files that were transferred to other kinds of computers.
        if (reader.matches(65, "PNTG") && reader.byteAt(0) === 0) {
            macPaintAddMacBinary(results, reader);
            start = MACBINARY_HEADER_SIZE;
        }
        const version = reader.uintBeAt(start);
        results.add("Version", version + (version === 0 ? " (default patterns)" : ""));
        results.add("Width", MACPAINT_WIDTH);
        results.add("Height", MACPAINT_HEIGHT);
        results.add("Bits per pixel", 1);
        results.add("Compression", "PackBits");
        const patterns = reader.bytesAt(start + 4, MACPAINT_PATTERN_COUNT * 8);
        if (patterns.length === MACPAINT_PATTERN_COUNT * 8 && patterns.some((b) => b !== 0)) {
            addDecodedImage(results, "Patterns", macPaintDrawPatterns(patterns));
        }

        const data = reader.bytesAt(start + MACPAINT_HEADER_SIZE, MACPAINT_WIDTH * MACPAINT_HEIGHT);
        const rowSize = MACPAINT_WIDTH / 8, bits = new Uint8Array(rowSize * MACPAINT_HEIGHT);
        const size = unpackBits(data, 0, data.length, bits, 0, bits.length);
        if (size < bits.length) {
            reader.addWarning("The image data is truncated. It has " + Math.floor(size / rowSize) + " of " + MACPAINT_HEIGHT + " rows.");
        }
        reader.setContent({ type: "bitmap", imageData: macPaintToImageData(bits, MACPAINT_WIDTH, MACPAINT_HEIGHT) });
    } catch (e) {
        reader.addWarning("Error while reading MacPaint: " + e);
    }
    return results;
}

function macPaintAddMacBinary(results, reader) {
    const node = results.add("MacBinary header");
    const creator = reader.getStringAt(69, 4, "macintosh");
    const dataSize = reader.uintBeAt(83), resourceSize = reader.uintBeAt(87);
    node.add("File name", reader.getStringAt(2, Math.min(63, reader.byteAt(1)), "macintosh"));
    node.add("Type", reader.getStringAt(65, 4, "macintosh"));
    node.add("Creator", creator + (MACPAINT_CREATORS[creator] ? " (" + MACPAINT_CREATORS[creator] + ")" : ""));
    node.add("Finder flags", describeFlags((reader.byteAt(73) << 8) | reader.byteAt(101), MACBINARY_FLAGS));
    node.add("Position in window", reader.shortBeAt(77) + ", " + reader.shortBeAt(75));
    node.add("Folder ID", reader.shortBeAt(79));
    node.add("Protected", reader.byteAt(81) & 1 ? "Yes" : "No");
    node.add("Data fork", dataSize + " bytes");
    node.add("Resource fork", resourceSize + " bytes");
    // Dates are in seconds since 1904, in local time.
    [ [ "Created", 91 ], [ "Modified", 95 ] ].forEach(([ name, offset ]) => {
        const seconds = reader.uintBeAt(offset);
        node.add(name, seconds === 0 ? "None" : formatDate(Date.UTC(1904, 0, 1) + seconds * 1000).replace(" UTC", ""));
    });
    if (reader.byteAt(122) >= 129) {
        node.add("MacBinary version", reader.byteAt(122) - 127);
        node.add("Checksum", toHex(reader.ushortBeAt(124), 4));
    }
    if (dataSize > reader.length() - MACBINARY_HEADER_SIZE) {
        reader.addWarning("The file is shorter than its header says.");
    }
}

// Arranges the patterns in the same way as the original program, in two rows.
function macPaintDrawPatterns(patterns) {
    const columns = MACPAINT_PATTERN_COUNT / 2, rowSize = columns * 2;
    const bits = new Uint8Array(rowSize * 32);
    for (let y = 0; y < 32; y++) {
        for (let x = 0; x < rowSize; x++) {
            bits[y * rowSize + x] = patterns[((y >> 4) * columns + (x >> 1)) * 8 + y % 8];
        }
    }
    return macPaintToImageData(bits, rowSize * 8, 32);
}

function macPaintToImageData(bits, width, height) {
    const image = new ImageData(width, height), pixels = image.data;
    for (let i = 0; i < width * height; i++) {
        const isBlack = bits[i >> 3] & (0x80 >> (i & 7));
        pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = isBlack ? 0 : 255;
        pixels[i * 4 + 3] = 255;
    }
    return image;
}
