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

const FLI_TYPE_NAMES = { 0xAF11: "FLI (Animator)", 0xAF12: "FLC (Animator Pro)", 0xAF44: "FLC (extended)" };

const FLI_CHUNK_NAMES = {
    4: "256-level palette", 7: "Word-based changes", 11: "64-level palette", 12: "Byte-based changes", 13: "Black", 15: "Byte runs", 16: "Uncompressed", 18: "Thumbnail",
    25: "Pixel runs", 26: "Uncompressed pixels", 27: "Pixel-based changes"
};

const FLI_HEADER_SIZE = 128;
const FLI_FRAME = 0xF1FA;
const FLI_PREFIX = 0xF100;

// How much memory to use for copies of frames that make it faster to go back
const FLI_MAX_SNAPSHOT_SIZE = 1 << 26;

function parseFli(reader) {
    const results = new ResultNode("FLI structure");
    try {
        const animation = new FliAnimation(reader);
        animation.describe(results);
        if (animation.frames.length === 0) {
            throw new Error("The file has no frames.");
        }
        reader.setContent({
            type: "bitmap",
            pageLabel: "Frame",
            pageCount: animation.frames.length,
            getPage: (i) => animation.getFrame(i),
            getDuration: (i) => animation.frames[i].duration || animation.duration,
            autoPlay: true
        });
    } catch (e) {
        reader.addWarning("Error while reading FLI: " + e);
    }
    return results;
}

/*
 Most frames have only the changes from the previous frame, so they can be decoded only in
 sequence. The state after some of the frames is kept, to be able to continue from there.
 */
class FliAnimation {

    constructor(reader) {
        this.reader = reader;
        this.type = reader.ushortLeAt(4);
        this.declaredCount = reader.ushortLeAt(6);
        // Early files assume the dimensions of the screen.
        this.width = reader.ushortLeAt(8) || 320;
        this.height = reader.ushortLeAt(10) || 200;
        this.depth = reader.ushortLeAt(12) || 8;
        const speed = this.type === 0xAF11 ? reader.ushortLeAt(16) * 1000 / 70 : reader.uintLeAt(16);
        // This is the default of the original program.
        this.duration = speed || 5000 / 70;

        this.pixelSize = Math.ceil(this.depth / 8);
        this.rowSize = this.width * this.pixelSize;
        this.readFrames();

        const snapshotCount = Math.max(1, Math.floor(FLI_MAX_SNAPSHOT_SIZE / (this.rowSize * this.height)));
        this.snapshotInterval = Math.max(10, Math.ceil(this.frames.length / snapshotCount));
        this.snapshots = [];
        this.index = -1;
    }

    readFrames() {
        const { reader } = this;
        this.frames = [];
        this.others = [];
        let position = FLI_HEADER_SIZE;
        while (position + 6 <= reader.length()) {
            const size = reader.uintLeAt(position), type = reader.ushortLeAt(position + 4);
            if (size < 6 || (type === FLI_FRAME && size < 16)) {
                reader.addWarning("Invalid data at offset " + position + ".");
                break;
            }
            if (position + size > reader.length()) {
                reader.addWarning("The file is truncated.");
            }
            if (type !== FLI_FRAME) {
                this.others.push({ type, position, size });
            } else if (position + 16 <= reader.length()) {
                const duration = this.type === 0xAF11 ? 0 : reader.ushortLeAt(position + 8);
                this.frames.push({ position, size, chunkCount: reader.ushortLeAt(position + 6), duration });
            }
            position += size;
        }
        // There is usually one more frame, with the changes from the last frame to the first.
        this.hasRingFrame = this.declaredCount > 0 && this.frames.length === this.declaredCount + 1;
        if (this.hasRingFrame) {
            this.ringFrame = this.frames.pop();
        } else if (this.frames.length < this.declaredCount) {
            reader.addWarning("The file has fewer frames than expected.");
        }
    }

    describe(results) {
        const { reader, frames } = this;
        results.add("Type", describeEnum(this.type, FLI_TYPE_NAMES));
        results.add("Width", this.width);
        results.add("Height", this.height);
        results.add("Bits per pixel", this.depth);
        results.add("Frame duration", formatNumber(this.duration, 1) + " ms");
        results.add("Duration", formatDuration(frames.reduce((sum, frame) => sum + (frame.duration || this.duration), 0) / 1000));
        if (this.type !== 0xAF11) {
            // The specification says that these are MS-DOS dates, but actual files have the seconds
            // since 1970.
            const addDate = (name, offset) => {
                if (reader.uintLeAt(offset) > 0) {
                    results.add(name, formatDate(reader.uintLeAt(offset) * 1000));
                }
            };
            addDate("Created", 22);
            addDate("Modified", 30);
            if (reader.ushortLeAt(38) > 0 && reader.ushortLeAt(40) > 0) {
                results.add("Pixel aspect ratio", reader.ushortLeAt(38) + ":" + reader.ushortLeAt(40));
            }
        }
        this.others.forEach(({ type, size }) => results.add(type === FLI_PREFIX ? "Settings" : "Unknown data " + toHex(type), size + " bytes"));

        const node = results.add("Frames", frames.length + (frames.length === this.declaredCount ? "" : " (" + this.declaredCount + " according to the header)"));
        const addFrame = (name, frame) => {
            const chunks = this.getChunks(frame).map(({ type }) => FLI_CHUNK_NAMES[type] || "Unknown (" + type + ")");
            node.add(name, frame.size + " bytes" + (frame.duration ? ", " + frame.duration + " ms" : "") + ": " + (chunks.join(", ") || "No changes"));
        };
        addLimited(node, frames.length, (i) => addFrame("Frame " + (i + 1), frames[i]));
        if (this.hasRingFrame) {
            addFrame("Return to the first frame", this.ringFrame);
        }
    }

    getChunks(frame) {
        const { reader } = this;
        const end = Math.min(frame.position + frame.size, reader.length()), chunks = [];
        let position = frame.position + 16;
        while (chunks.length < frame.chunkCount && position + 6 <= end) {
            let size = reader.uintLeAt(position);
            if (size < 6 || position + size > end) {
                size = end - position;
            }
            chunks.push({ type: reader.ushortLeAt(position + 4), position: position + 6, size: size - 6 });
            position += size;
        }
        return chunks;
    }

    getFrame(index) {
        if (![ 8, 15, 16, 24 ].includes(this.depth)) {
            throw new Error("Unsupported number of bits per pixel: " + this.depth);
        }
        // Go back to the last known state, unless it's better to continue from the current one.
        const snapshot = this.snapshots.findLast((item) => item.index <= index);
        if (this.index < 0 || this.index > index || (snapshot && snapshot.index > this.index)) {
            this.index = snapshot ? snapshot.index : -1;
            this.pixels = snapshot ? snapshot.pixels.slice() : new Uint8Array(this.rowSize * this.height);
            this.palette = snapshot ? snapshot.palette.slice() : new Uint8Array(768);
        }
        while (this.index < index) {
            this.index++;
            this.getChunks(this.frames[this.index]).forEach((chunk) => this.decodeChunk(chunk));
            const last = this.snapshots[this.snapshots.length - 1];
            if (this.index % this.snapshotInterval === 0 && (!last || last.index < this.index)) {
                this.snapshots.push({ index: this.index, pixels: this.pixels.slice(), palette: this.palette.slice() });
            }
        }
        return this.toImageData();
    }

    decodeChunk({ type, position, size }) {
        const data = this.reader.bytesAt(position, size);
        switch (type) {
            case 4: this.readPalette(data, false); break;
            case 7: case 27: this.decodeWordChanges(data); break;
            case 11: this.readPalette(data, true); break;
            case 12: this.decodeByteChanges(data); break;
            case 13: this.pixels.fill(0); break;
            case 15: this.decodeRuns(data, 1); break;
            case 16: case 26: this.copyPixels(data); break;
            case 25: this.decodeRuns(data, this.pixelSize); break;
        }
    }

    readPalette(data, isSixBit) {
        let p = 2, index = 0;
        for (let packets = data[0] | (data[1] << 8); packets > 0 && p + 2 <= data.length; packets--) {
            index += data[p] * 3;
            const end = p + 2 + (data[p + 1] || 256) * 3;
            for (p += 2; p < end && p < data.length; p++, index++) {
                if (index < 768) {
                    const value = data[p] & 0x3F;
                    this.palette[index] = isSixBit ? (value << 2) | (value >> 4) : data[p];
                }
            }
        }
    }

    // Rows have an even number of pixels if there is more than one byte for each.
    copyPixels(data) {
        const stride = this.pixelSize === 1 ? this.rowSize : (this.width + this.width % 2) * this.pixelSize;
        for (let y = 0; y < this.height; y++) {
            this.pixels.set(data.subarray(y * stride, y * stride + this.rowSize), y * this.rowSize);
        }
    }

    // Writes one or more copies of a unit of the data, without going past the end of the row.
    fillRun(data, position, unitSize, count, output, rowEnd) {
        const end = Math.min(output + count * unitSize, rowEnd);
        for (let i = 0; output + i < end; i++) {
            this.pixels[output + i] = data[position + i % unitSize];
        }
    }

    copyRun(data, position, length, output, rowEnd) {
        this.pixels.set(data.subarray(position, position + Math.max(0, Math.min(length, rowEnd - output))), output);
    }

    // The whole picture
    decodeRuns(data, unitSize) {
        for (let y = 0, p = 0; y < this.height && p < data.length; y++) {
            // The number of packets doesn't fit in this byte for wide images, so ignore it.
            p++;
            const rowEnd = (y + 1) * this.rowSize;
            let output = y * this.rowSize;
            while (output < rowEnd && p < data.length) {
                const count = data[p++] << 24 >> 24;
                if (count >= 0) {
                    this.fillRun(data, p, unitSize, count, output, rowEnd);
                    p += unitSize;
                } else {
                    this.copyRun(data, p, -count * unitSize, output, rowEnd);
                    p -= count * unitSize;
                }
                output += Math.abs(count) * unitSize;
            }
        }
    }

    // A range of rows, in which each packet skips some bytes, followed by a run
    decodeByteChanges(data) {
        let p = 4;
        const start = data[0] | (data[1] << 8), end = start + (data[2] | (data[3] << 8));
        for (let y = start; y < Math.min(end, this.height) && p < data.length; y++) {
            const rowEnd = (y + 1) * this.rowSize;
            let output = y * this.rowSize;
            for (let packets = data[p++]; packets > 0 && p + 2 <= data.length; packets--) {
                output += data[p];
                const count = data[p + 1] << 24 >> 24;
                p += 2;
                if (count >= 0) {
                    this.copyRun(data, p, count, output, rowEnd);
                    p += count;
                } else {
                    this.fillRun(data, p, 1, -count, output, rowEnd);
                    p++;
                }
                output += Math.abs(count);
            }
        }
    }

    // A number of rows, in which the runs consist of pairs of bytes, or of whole pixels if
    // those are larger than one byte
    decodeWordChanges(data) {
        const { pixelSize } = this;
        const unitSize = Math.max(2, pixelSize);
        let p = 2, y = 0;
        for (let rows = data[0] | (data[1] << 8); rows > 0 && p + 2 <= data.length && y < this.height;) {
            const value = data[p] | (data[p + 1] << 8);
            p += 2;
            if (value >= 0xC000) {
                y += 0x10000 - value;
                continue;
            }
            const rowEnd = (y + 1) * this.rowSize;
            if (value >= 0x8000) {
                // The last pixel, for images with an odd width
                if (pixelSize === 1) {
                    this.pixels[rowEnd - 1] = value & 0xFF;
                }
                continue;
            }
            let output = y * this.rowSize;
            for (let packets = value; packets > 0 && p + 2 <= data.length; packets--) {
                output += data[p] * pixelSize;
                const count = data[p + 1] << 24 >> 24;
                p += 2;
                if (count >= 0) {
                    this.copyRun(data, p, count * unitSize, output, rowEnd);
                    p += count * unitSize;
                } else {
                    this.fillRun(data, p, unitSize, -count, output, rowEnd);
                    p += unitSize;
                }
                output += Math.abs(count) * unitSize;
            }
            y++;
            rows--;
        }
    }

    toImageData() {
        const { pixels, palette, depth } = this;
        const image = new ImageData(this.width, this.height), output = image.data;
        for (let i = 0, p = 0; p < output.length; i += this.pixelSize, p += 4) {
            if (depth === 8) {
                const color = pixels[i] * 3;
                output[p] = palette[color];
                output[p + 1] = palette[color + 1];
                output[p + 2] = palette[color + 2];
            } else if (depth === 24) {
                output[p] = pixels[i + 2];
                output[p + 1] = pixels[i + 1];
                output[p + 2] = pixels[i];
            } else {
                const value = pixels[i] | (pixels[i + 1] << 8);
                const red = (value >> (depth === 16 ? 11 : 10)) & 31, blue = value & 31;
                const green = (value >> 5) & (depth === 16 ? 63 : 31);
                output[p] = (red << 3) | (red >> 2);
                output[p + 1] = depth === 16 ? (green << 2) | (green >> 4) : (green << 3) | (green >> 2);
                output[p + 2] = (blue << 3) | (blue >> 2);
            }
            output[p + 3] = 255;
        }
        return image;
    }
}
