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

function parseGif(reader) {
    const results = new ResultNode("GIF structure");
    try {
        const stream = new DataStream(reader);
        results.add("Version", stream.readAsciiString(6));
        results.add("Width", stream.readUShortLe());
        results.add("Height", stream.readUShortLe());
        const flags = stream.readByte(), background = stream.readByte(), aspect = stream.readByte();
        results.add("Color resolution", ((flags >> 4) & 7) + 1 + " bits per channel");
        if (flags & 0x80) {
            gifAddColorTable(results, "Global color table", stream, flags, (flags & 8) !== 0);
            results.add("Background color index", background);
        }
        if (aspect > 0) {
            results.add("Pixel aspect ratio", formatNumber((aspect + 15) / 64));
        }

        const summary = results.add("Images");
        let imageCount = 0, duration = 0, ended = false;
        while (!stream.eof() && !ended) {
            const type = stream.readByte();
            if (type === 0x2C) {
                imageCount++;
                gifAddImage(results.add("Image " + imageCount), stream);
            } else if (type === 0x21) {
                duration += gifAddExtension(results, stream);
            } else if (type === 0x3B) {
                results.add("End of file");
                ended = true;
            } else if (type !== 0) {
                // Stray zeros between the blocks are common, and harmless.
                throw new Error("Invalid block type " + toHex(type) + " at offset " + (stream.position - 1) + ".");
            }
        }
        summary.value = imageCount;
        if (imageCount > 1) {
            summary.add("Total duration", formatDuration(duration));
        }
        if (!ended) {
            reader.addWarning("The GIF data has no end marker, so the file is probably truncated.");
        } else if (!stream.eof()) {
            results.add("Data after the image", (reader.length() - stream.position) + " bytes");
        }
    } catch (e) {
        reader.addWarning("Error while reading GIF: " + e);
    }
    return results;
}

function gifAddColorTable(node, name, stream, flags, isSorted) {
    const colors = 2 << (flags & 7);
    node.add(name, colors + " colors" + (isSorted ? ", sorted by importance" : ""));
    stream.skip(colors * 3);
}

// Reads a series of sub-blocks. Returns their total size, and the first part of the data.
function gifReadSubBlocks(stream) {
    const data = [];
    let size = 0;
    for (let length = stream.readByte(); length > 0; length = stream.readByte()) {
        if (size < 0x10000) {
            data.push(...stream.reader.bytesAt(stream.position, length));
        }
        size += length;
        stream.skip(length);
    }
    return { size, data: new Uint8Array(data) };
}

function gifAddImage(node, stream) {
    const x = stream.readUShortLe(), y = stream.readUShortLe(), width = stream.readUShortLe(), height = stream.readUShortLe();
    const flags = stream.readByte();
    node.add("Position", x + ", " + y);
    node.add("Size", width + " × " + height);
    node.add("Interlaced", flags & 0x40 ? "Yes" : "No");
    if (flags & 0x80) {
        gifAddColorTable(node, "Local color table", stream, flags, (flags & 0x20) !== 0);
    }
    node.add("Minimum LZW code size", stream.readByte());
    node.add("Compressed data", gifReadSubBlocks(stream).size + " bytes");
}

// Returns the delay in seconds, if it's a graphic control extension.
function gifAddExtension(results, stream) {
    const type = stream.readByte();
    if (type === 0xF9) {
        const node = results.add("Graphic control");
        const { data } = gifReadSubBlocks(stream);
        const flags = data[0], delay = (data[1] | (data[2] << 8)) / 100;
        node.add("Delay", delay + " seconds");
        node.add("Disposal", describeEnum((flags >> 2) & 7, [ "Not specified", "None", "Restore to background", "Restore to previous" ]));
        if (flags & 1) {
            node.add("Transparent color index", data[3]);
        }
        if (flags & 2) {
            node.add("Waits for user input", "Yes");
        }
        return delay;
    }
    if (type === 0xFE) {
        results.add("Comment", decodeText(gifReadSubBlocks(stream).data));
    } else if (type === 0x01) {
        const node = results.add("Plain text");
        const length = stream.readByte(), position = stream.position;
        const read = (i) => stream.reader.ushortLeAt(position + i * 2);
        node.add("Position", read(0) + ", " + read(1));
        node.add("Size", read(2) + " × " + read(3));
        stream.skip(length);
        node.add("Text", decodeText(gifReadSubBlocks(stream).data));
    } else if (type === 0xFF) {
        const length = stream.readByte();
        const name = stream.readAsciiString(length);
        const start = stream.position;
        const { size, data } = gifReadSubBlocks(stream);
        const node = results.add("Application data", name);
        if (/^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(name) && data[0] === 1) {
            node.add("Repetitions", (data[1] | (data[2] << 8)) || "Infinite");
        } else if (name === "XMP DataXMP") {
            // This isn't divided into sub-blocks. It ends with a 257-byte trailer that makes
            // it possible to skip it like any other extension.
            addXmp(node, stream.reader.bytesAt(start, stream.position - start - 258));
        } else if (name === "ICCRGBG1012") {
            addIccProfile(node, data);
        } else {
            node.add("Size", size + " bytes");
        }
    } else {
        results.add("Extension " + toHex(type), gifReadSubBlocks(stream).size + " bytes");
    }
    return 0;
}
