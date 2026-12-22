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

const PNM_TYPE_NAMES = {
    "P1": "Bitmap, plain text", "P2": "Graymap, plain text", "P3": "Pixmap, plain text", "P4": "Bitmap", "P5": "Graymap", "P6": "Pixmap",
    "P7": "Arbitrary map (PAM)", "Pf": "Floating point graymap (PFM)", "PF": "Floating point pixmap (PFM)"
};

function parsePnm(reader) {
    const results = new ResultNode("PNM structure");
    try {
        const parser = new PnmParser(reader);
        const pages = [];
        // The binary formats can have several images in a row.
        while (parser.isAtImage() && pages.length < 10000) {
            const node = pages.length === 0 ? results : results.add("Image " + (pages.length + 1));
            const page = parser.readHeader(node);
            const next = parser.position + page.dataSize;
            pages.push(page);
            if (!page.isPlain && next > reader.length()) {
                reader.addWarning("The image data is truncated.");
            }
            if (page.isPlain || next >= reader.length()) {
                break;
            }
            parser.position = next;
            parser.skipWhitespace();
        }
        reader.setContent({ type: "bitmap", pageCount: pages.length, getPage: (i) => pnmDecode(reader, pages[i]) });
    } catch (e) {
        reader.addWarning("Error while reading PNM: " + e);
    }
    return results;
}

function pnmIsSpace(b) {
    return b === 0x20 || (b >= 9 && b <= 13);
}

class PnmParser {

    constructor(reader) {
        this.reader = reader;
        this.bytes = reader.bytesAt(0);
        this.position = 0;
    }

    isAtImage() {
        const { bytes, position } = this;
        return bytes[position] === 0x50 && PNM_TYPE_NAMES[String.fromCharCode(0x50, bytes[position + 1])] !== undefined && pnmIsSpace(bytes[position + 2]);
    }

    skipWhitespace() {
        while (pnmIsSpace(this.bytes[this.position])) {
            this.position++;
        }
    }

    // Reads up to the next line break, without including it.
    readLine() {
        const end = this.bytes.indexOf(0x0A, this.position);
        const line = this.bytes.subarray(this.position, end < 0 ? this.bytes.length : end);
        this.position += line.length + 1;
        return decodeText(line).trim();
    }

    // Reads the next word. Comments start with # and extend to the end of the line.
    readToken(node) {
        while (true) {
            this.skipWhitespace();
            if (this.bytes[this.position] !== 0x23) {
                break;
            }
            this.position++;
            node.add("Comment", this.readLine());
        }
        const start = this.position;
        while (this.position < this.bytes.length && !pnmIsSpace(this.bytes[this.position]) && this.bytes[this.position] !== 0x23) {
            this.position++;
        }
        return decodeString(this.bytes.subarray(start, this.position));
    }

    readHeader(node) {
        const type = decodeString(this.bytes.subarray(this.position, this.position + 2));
        this.position += 2;
        const page = { type, width: 0, height: 0, depth: type === "P3" || type === "P6" || type === "PF" ? 3 : 1, max: 1 };
        node.add("Type", PNM_TYPE_NAMES[type] + " (" + type + ")");
        page.isPlain = type >= "P1" && type <= "P3";
        page.isFloat = type === "Pf" || type === "PF";
        page.isBitmap = type === "P1" || type === "P4";
        if (type === "P7") {
            this.readPamHeader(page, node);
        } else {
            page.width = Number(this.readToken(node));
            page.height = Number(this.readToken(node));
            if (!page.isBitmap) {
                page.max = Number(this.readToken(node));
            }
            // Exactly one whitespace character separates the header from the data.
            this.position++;
        }
        if (page.isPlain) {
            // Comments can still follow at this point.
            const position = this.position;
            this.position--;
            this.skipWhitespace();
            while (this.bytes[this.position] === 0x23) {
                this.position++;
                node.add("Comment", this.readLine());
                this.skipWhitespace();
            }
            this.position = Math.max(position, this.position);
        }

        node.add("Width", page.width);
        node.add("Height", page.height);
        if (type === "P7") {
            node.add("Samples per pixel", page.depth);
        }
        if (page.isFloat) {
            node.add("Scale", Math.abs(page.max));
            node.add("Byte order", page.max < 0 ? "Little-endian" : "Big-endian");
        } else if (!page.isBitmap) {
            node.add("Maximum value", page.max);
        }
        const isValid = (n) => Number.isInteger(n) && n > 0;
        if (!isValid(page.width) || !isValid(page.height) || !isValid(page.depth) || !(page.isFloat ? page.max !== 0 : isValid(page.max) && page.max < 65536)) {
            throw new Error("This image has an invalid header.");
        }

        page.offset = this.position;
        page.sampleSize = page.isFloat ? 4 : page.max > 255 ? 2 : 1;
        page.dataSize = page.height * (page.isBitmap ? Math.ceil(page.width / 8) : page.width * page.depth * page.sampleSize);
        return page;
    }

    readPamHeader(page, node) {
        while (this.position < this.bytes.length) {
            const line = this.readLine();
            const [ , key, value ] = line.match(/^(\S*)\s*([^]*)$/);
            if (key === "ENDHDR") {
                return;
            } else if (key.startsWith("#")) {
                node.add("Comment", line.substring(1).trim());
            } else if (key === "WIDTH") {
                page.width = Number(value);
            } else if (key === "HEIGHT") {
                page.height = Number(value);
            } else if (key === "DEPTH") {
                page.depth = Number(value);
            } else if (key === "MAXVAL") {
                page.max = Number(value);
            } else if (key === "TUPLTYPE") {
                node.add("Tuple type", value);
            }
        }
        throw new Error("The header is incomplete.");
    }
}

// Returns the samples of all pixels as an array of numbers.
function pnmReadSamples(reader, page) {
    const { width, height, depth, offset, isBitmap, isPlain, isFloat, sampleSize } = page;
    const bytes = reader.bytesAt(offset);
    const count = width * height * depth;
    const samples = isFloat ? new Float32Array(count) : new Uint16Array(count);
    if (isPlain) {
        for (let i = 0, p = 0; i < count; i++) {
            while (p < bytes.length && (bytes[p] < 0x30 || bytes[p] > 0x39)) {
                p++;
            }
            if (p >= bytes.length) {
                reader.addWarning("The image data is truncated.");
                break;
            }
            let value = bytes[p++] - 0x30;
            // The digits of bitmaps don't need to be separated.
            while (!isBitmap && bytes[p] >= 0x30 && bytes[p] <= 0x39) {
                value = value * 10 + bytes[p++] - 0x30;
            }
            samples[i] = value;
        }
    } else if (isBitmap) {
        const rowSize = Math.ceil(width / 8);
        for (let y = 0, i = 0; y < height; y++) {
            for (let x = 0; x < width; x++, i++) {
                samples[i] = (bytes[y * rowSize + (x >> 3)] >> (7 - (x & 7))) & 1;
            }
        }
    } else {
        const available = Math.min(count, Math.floor(bytes.length / sampleSize));
        for (let i = 0; i < available; i++) {
            if (isFloat) {
                samples[i] = page.max < 0 ? reader.floatLeAt(offset + i * 4) : reader.floatBeAt(offset + i * 4);
            } else {
                samples[i] = sampleSize === 2 ? (bytes[i * 2] << 8) | bytes[i * 2 + 1] : bytes[i];
            }
        }
    }
    return samples;
}

function pnmDecode(reader, page) {
    const { width, height, depth, isBitmap, isFloat } = page;
    const image = new ImageData(width, height);
    const pixels = image.data;
    const samples = pnmReadSamples(reader, page);
    let min = 0, scale = 255 / page.max;
    if (isFloat) {
        // Fit the values to what can be displayed, if they are outside of the usual range.
        const [ low, high ] = samples.reduce(([ a, b ], value) => isFinite(value) ? [ Math.min(a, value), Math.max(b, value) ] : [ a, b ], [ 0, 0 ]);
        min = low;
        scale = 255 / (low < 0 || high > 1 ? high - low : 1);
    } else if (isBitmap) {
        // Here, a 1 is black.
        min = 1;
        scale = -255;
    }
    const isGray = depth < 3;
    const alphaIndex = depth === 2 ? 1 : depth >= 4 ? 3 : -1;
    for (let y = 0, i = 0; y < height; y++) {
        // Floating point images are stored from bottom to top.
        let p = (isFloat ? height - 1 - y : y) * width * 4;
        for (let x = 0; x < width; x++, i += depth, p += 4) {
            for (let c = 0; c < 3; c++) {
                pixels[p + c] = (samples[i + (isGray ? 0 : c)] - min) * scale;
            }
            pixels[p + 3] = alphaIndex >= 0 ? samples[i + alphaIndex] * scale : 255;
        }
    }
    return image;
}
