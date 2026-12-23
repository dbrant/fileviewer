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
 JPEG XL (ISO/IEC 18181). A file is either just a codestream, or a container made of boxes, in which the codestream
 can be split into several parts. This describes the structure and the headers, but the browser decodes the image.
 */

const JXL_BOX_NAMES = {
    "JXL ": "Signature", "ftyp": "File type", "jxll": "Level", "jxlc": "Image data", "jxlp": "Part of the image data", "jxli": "Frame index", "jbrd": "JPEG reconstruction", "brob": "Compressed metadata", "Exif": "Exif", "xml ": "XML",
    "jumb": "JUMBF metadata", "jumd": "Description", "jhgm": "HDR gain map", "json": "JSON", "cbor": "CBOR", "uuid": "Extension", "free": "Free space", "skip": "Free space"
};
const JXL_RATIOS = [ null, [ 1, 1 ], [ 12, 10 ], [ 4, 3 ], [ 3, 2 ], [ 16, 9 ], [ 5, 4 ], [ 2, 1 ] ];
const JXL_ORIENTATIONS = {
    1: "Normal", 2: "Flipped horizontally", 3: "Rotated 180°", 4: "Flipped vertically", 5: "Transposed", 6: "Rotated 90° clockwise", 7: "Transposed along the other diagonal", 8: "Rotated 90° counterclockwise"
};
const JXL_COLOR_SPACES = [ "RGB", "Grayscale", "XYB", "Unknown" ];
const JXL_WHITE_POINTS = { 1: "D65", 2: "Custom", 10: "E", 11: "DCI" };
const JXL_PRIMARIES = { 1: "sRGB (BT.709)", 2: "Custom", 9: "BT.2100", 11: "P3" };
const JXL_TRANSFER_FUNCTIONS = { 1: "BT.709", 2: "Unknown", 8: "Linear", 13: "sRGB", 16: "PQ", 17: "DCI", 18: "HLG" };
const JXL_INTENTS = [ "Perceptual", "Relative colorimetric", "Saturation", "Absolute colorimetric" ];
const JXL_CHANNEL_TYPES = { 0: "Alpha", 1: "Depth", 2: "Spot color", 3: "Selection mask", 4: "Black", 5: "Color filter array", 6: "Thermal", 15: "Unknown, required", 16: "Unknown, optional" };
const JXL_FRAME_TYPES = [ "Regular", "Low frequencies", "Reference only", "Regular, not shown progressively" ];
const JXL_FRAME_FLAGS = { 1: "noise", 2: "patches", 0x10: "splines", 0x20: "uses a frame of low frequencies", 0x80: "no smoothing of low frequencies" };
const JXL_BLEND_MODES = [ "Replace", "Add", "Blend", "Add, weighted by alpha", "Multiply" ];

const JXL_MAX_DEPTH = 8;
const JXL_MAX_FRAMES = 10000;
const JXL_MAX_TEXT = 65536;
// For metadata, after decompression
const JXL_MAX_METADATA = 1 << 26;

function parseJxl(reader) {
    const results = new ResultNode("JPEG XL structure");
    const parser = new JxlParser(reader);
    try {
        if (reader.matches(0, [ 0xFF, 0x0A ])) {
            parser.parts.push({ index: 0, start: 0, size: reader.length() });
        } else {
            parser.addBoxes(results.add("Container"), reader, 0, reader.length(), 0);
        }
    } catch (e) {
        reader.addWarning("Error while reading JPEG XL: " + e);
    }
    if (parser.parts.length > 0) {
        try {
            parser.addCodestream(results);
        } catch (e) {
            reader.addWarning("Error while reading JPEG XL image: " + e);
        }
    } else {
        reader.addWarning("The file has no image data.");
    }
    return results;
}

class JxlParser {

    constructor(reader) {
        this.reader = reader;
        // The parts of the codestream: index, start, and size
        this.parts = [];
        this.hasJpegData = false;
    }

    // The boxes can come from decompressed data, so the reader isn't always the one for the file.
    addBoxes(node, reader, position, end, depth) {
        while (position + 8 <= end) {
            let size = reader.uintBeAt(position), headerSize = 8;
            const type = reader.getAsciiStringAt(position + 4, 4);
            if (size === 1) {
                size = reader.ulongBeAt(position + 8);
                headerSize = 16;
            } else if (size === 0) {
                size = end - position;
            }
            if (size < headerSize || !/^[\x20-\x7E]{4}$/.test(type)) {
                reader.addWarning("Invalid box at offset " + position + ".");
                return;
            }
            if (position + size > end) {
                reader.addWarning("The " + type.trim() + " box is truncated.");
            }
            const start = position + headerSize, boxEnd = Math.min(position + size, end);
            const child = node.add(type.trim() + (JXL_BOX_NAMES[type] && JXL_BOX_NAMES[type] !== type ? " (" + JXL_BOX_NAMES[type] + ")" : ""), (size - headerSize) + " bytes");
            child.add("Offset", position);
            try {
                this.addBox(child, reader, type, start, boxEnd, depth);
            } catch (e) {
                reader.addWarning("Error while reading the " + type.trim() + " box: " + e);
            }
            position += size;
        }
    }

    addBox(node, reader, type, start, end, depth) {
        const size = Math.max(0, end - start);
        switch (type) {
            case "ftyp": {
                const brands = [];
                for (let p = start + 8; p + 4 <= end; p += 4) {
                    brands.push(reader.getAsciiStringAt(p, 4).trim());
                }
                node.add("Brand", reader.getAsciiStringAt(start, 4).trim());
                node.add("Version", reader.uintBeAt(start + 4));
                node.add("Compatible brands", brands.join(", "));
                break;
            }
            case "jxll":
                node.add("Level", reader.byteAt(start));
                break;
            case "jxlc":
                this.parts.push({ index: 0, start, size });
                break;
            case "jxlp": {
                // The highest bit marks the last part.
                const value = reader.uintBeAt(start), index = value % 0x80000000;
                node.add("Part", (index + 1) + (value >= 0x80000000 ? " (last)" : ""));
                this.parts.push({ index, start: start + 4, size: size - 4 });
                break;
            }
            case "jxli":
                this.addFrameIndex(node, start, end);
                break;
            case "jbrd":
                this.hasJpegData = true;
                node.add("Purpose", "Restoring the JPEG file that the image was made from");
                break;
            case "brob": {
                const inner = reader.getAsciiStringAt(start, 4);
                node.add("Type", inner.trim() + (JXL_BOX_NAMES[inner] && JXL_BOX_NAMES[inner] !== inner ? " (" + JXL_BOX_NAMES[inner] + ")" : ""));
                node.add("Compression", "Brotli");
                // These are the ones that the standard forbids.
                if (depth < JXL_MAX_DEPTH && !/^(jxl|JXL|jbrd|brob|ftyp)/.test(inner)) {
                    const { data, complete } = unbrotli(reader.bytesAt(start + 4, size - 4), JXL_MAX_METADATA), unpacked = new DataReader(data);
                    unpacked.addWarning = reader.addWarning.bind(reader);
                    node.add("Size when unpacked", data.length + " bytes" + (complete ? "" : " (damaged)"));
                    if (!complete) {
                        reader.addWarning("Some of the compressed metadata (" + inner.trim() + ") is damaged.");
                    }
                    this.addBox(node, unpacked, inner, 0, data.length, depth + 1);
                }
                break;
            }
            case "Exif": {
                // It starts with the distance to the TIFF header.
                const { preview } = addTiffStructure(node, reader, start + 4 + reader.uintBeAt(start), { isExif: true });
                if (preview) {
                    this.reader.setEmbeddedPreview(preview);
                }
                break;
            }
            case "xml ":
                addXmp(node, reader.bytesAt(start, size));
                break;
            case "jumb":
                if (depth < JXL_MAX_DEPTH) {
                    this.addBoxes(node, reader, start, end, depth + 1);
                }
                break;
            case "jumd": {
                node.add("Type", formatHexBytes(reader.bytesAt(start, 16)));
                const flags = reader.byteAt(start + 16);
                if (flags & 2) {
                    node.add("Label", reader.getStringAt(start + 17, Math.min(size - 17, 1024), "utf-8"));
                }
                break;
            }
            case "json":
                node.add("Text", reader.getStringAt(start, Math.min(size, JXL_MAX_TEXT), "utf-8"));
                break;
        }
    }

    // Lists frames that can be displayed without decoding the ones before them.
    addFrameIndex(node, start, end) {
        const { reader } = this;
        let position = start;
        const readNumber = () => {
            let value = 0, scale = 1, byte;
            do {
                if (position >= end || scale > 2 ** 63) {
                    throw new RangeError("Unexpected end of data.");
                }
                byte = reader.byteAt(position++);
                value += (byte & 0x7F) * scale;
                scale *= 128;
            } while (byte & 0x80);
            return value;
        };
        const count = readNumber(), numerator = reader.uintBeAt(position), denominator = reader.uintBeAt(position + 4);
        position += 8;
        node.add("Unit of time", numerator + "/" + denominator + " seconds");
        const list = node.add("Frames", count);
        let offset = 0;
        addLimited(list, count, (i) => {
            offset += readNumber();
            const duration = readNumber(), frames = readNumber();
            list.add("Entry " + (i + 1), "offset " + offset + ", duration " + duration + ", " + frames + (frames === 1 ? " frame" : " frames"));
        });
    }

    addCodestream(results) {
        const { reader } = this;
        this.parts.sort((a, b) => a.index - b.index);
        const bits = new JxlBitReader(reader, this.parts);
        if (bits.read(8) !== 0xFF || bits.read(8) !== 0x0A) {
            throw new Error("The image data has no signature.");
        }
        const image = new JxlImageHeader(bits), node = results.add("Image", image.width + " × " + image.height);
        image.describe(node, this.hasJpegData);
        reader.setFormatDetails({ description: image.animation ? "JPEG XL animation." : "JPEG XL image." });
        if (image.hasIcc) {
            node.add("Frames", "Unknown (they come after the ICC profile, which is compressed)");
            return;
        }
        this.addFrames(results, bits, image);
    }

    addFrames(results, bits, image) {
        const { reader } = this, list = results.add("Frames");
        let count = 0, shown = 0, duration = 0, isComplete = false;
        try {
            // The frame for the preview comes first, and isn't one of the others.
            let isPreview = !!image.preview;
            while (!isComplete && count < JXL_MAX_FRAMES) {
                bits.align();
                const start = bits.position, frame = new JxlFrameHeader(bits, image, isPreview);
                const dataSize = frame.readDataSize(bits);
                count += isPreview ? 0 : 1;
                duration += frame.duration;
                shown += !isPreview && frame.isShown(image) ? 1 : 0;
                if (count <= 1000) {
                    const child = list.add(isPreview ? "Preview" : "Frame " + count, frame.width + " × " + frame.height);
                    frame.describe(child, image);
                    child.add("Offset", start === null ? "Unknown" : bits.getFileOffset(start));
                    child.add("Size", dataSize < 0 ? "Unknown" : (bits.position - start + dataSize) + " bytes");
                }
                isComplete = !isPreview && frame.isLast;
                isPreview = false;
                if (dataSize < 0) {
                    break;
                }
                if (bits.position + dataSize > bits.length) {
                    reader.addWarning("The image data is truncated.");
                    break;
                }
                bits.position += dataSize;
            }
        } catch (e) {
            reader.addWarning("Error while reading JPEG XL frame " + (count + 1) + ": " + e);
        }
        list.value = (isComplete ? "" : "At least ") + count;
        if (count > 1000) {
            list.add("…", "and " + (count - 1000) + " more");
        }
        if (image.animation) {
            const { numerator, denominator } = image.animation;
            results.add("Animation", (isComplete ? "" : "At least ") + shown + (shown === 1 ? " frame" : " frames") + ", " + formatDuration(duration * denominator / numerator));
        }
    }
}

// Reads the codestream, of which each byte starts with its lowest bit.
class JxlBitReader {

    constructor(reader, parts) {
        this.reader = reader;
        this.parts = [];
        this.length = 0;
        for (const { start, size } of parts) {
            if (size > 0) {
                this.parts.push({ start, size, position: this.length });
                this.length += size;
            }
        }
        this.part = this.parts[0];
        // The next byte, and how many of its bits have been read
        this.position = 0;
        this.bit = 0;
    }

    // Returns the position in the file of a position in the codestream.
    getFileOffset(position) {
        const isInside = (part) => part && position >= part.position && position < part.position + part.size;
        if (!isInside(this.part)) {
            this.part = this.parts.find(isInside);
            if (!this.part) {
                throw new RangeError("Unexpected end of data.");
            }
        }
        return this.part.start + position - this.part.position;
    }

    read(count) {
        let value = 0;
        for (let done = 0; done < count;) {
            const size = Math.min(count - done, 8 - this.bit), byte = this.reader.byteAt(this.getFileOffset(this.position));
            value += (byte >> this.bit & (1 << size) - 1) * 2 ** done;
            done += size;
            this.bit += size;
            if (this.bit === 8) {
                this.bit = 0;
                this.position++;
            }
        }
        return value;
    }

    readBool() {
        return this.read(1) === 1;
    }

    // Two bits choose one of four ways to store the number. Each is an array of what to add and the number of bits.
    readNumber(...choices) {
        const [ offset, size ] = choices[this.read(2)];
        return offset + this.read(size);
    }

    readEnum() {
        return this.readNumber([ 0, 0 ], [ 1, 0 ], [ 2, 4 ], [ 18, 6 ]);
    }

    // A number of up to 64 bits, which is exact up to 2^53
    readLong() {
        const kind = this.read(2);
        if (kind < 3) {
            return [ 0, 1, 17 ][kind] + this.read([ 0, 4, 8 ][kind]);
        }
        let value = this.read(12);
        for (let shift = 12; this.readBool(); shift += 8) {
            if (shift === 60) {
                return value + this.read(4) * 2 ** 60;
            }
            value += this.read(8) * 2 ** shift;
        }
        return value;
    }

    // A floating-point number of 16 bits
    readFloat() {
        const value = this.read(16), exponent = value >> 10 & 31, fraction = value & 0x3FF;
        return (value & 0x8000 ? -1 : 1) * (exponent === 0 ? fraction * 2 ** -24 : (1024 + fraction) * 2 ** (exponent - 25));
    }

    readText() {
        const size = this.readNumber([ 0, 0 ], [ 0, 4 ], [ 16, 5 ], [ 48, 10 ]);
        return decodeString(Uint8Array.from({ length: size }, () => this.read(8)), "utf-8");
    }

    // Data for future versions of the format
    skipExtensions() {
        const extensions = this.readLong();
        let size = 0;
        for (let i = 0; i < 64; i++) {
            size += Math.floor(extensions / 2 ** i) % 2 ? this.readLong() : 0;
        }
        this.skip(size);
    }

    skip(count) {
        const total = this.bit + count;
        this.position += Math.floor(total / 8);
        this.bit = total % 8;
    }

    align() {
        if (this.bit > 0) {
            this.bit = 0;
            this.position++;
        }
    }
}

function jxlReadSize(bits) {
    const isSmall = bits.readBool();
    const read = () => isSmall ? (bits.read(5) + 1) * 8 : bits.readNumber([ 1, 9 ], [ 1, 13 ], [ 1, 18 ], [ 1, 30 ]);
    return jxlReadSizeWithRatio(bits, read);
}

// The width can be given by a ratio.
function jxlReadSizeWithRatio(bits, read) {
    const height = read(), ratio = JXL_RATIOS[bits.read(3)];
    return { width: ratio ? Math.floor(height * ratio[0] / ratio[1]) : read(), height };
}

function jxlReadPreviewSize(bits) {
    const isSmall = bits.readBool();
    return jxlReadSizeWithRatio(bits, () => isSmall ? bits.readNumber([ 16, 0 ], [ 32, 0 ], [ 1, 5 ], [ 33, 9 ]) * 8 : bits.readNumber([ 1, 6 ], [ 65, 8 ], [ 321, 10 ], [ 1345, 12 ]));
}

function jxlReadBitDepth(bits) {
    if (bits.readBool()) {
        const size = bits.readNumber([ 32, 0 ], [ 16, 0 ], [ 24, 0 ], [ 1, 6 ]);
        return size + "-bit floating point, " + (bits.read(4) + 1) + " of them for the exponent";
    }
    return String(bits.readNumber([ 8, 0 ], [ 10, 0 ], [ 12, 0 ], [ 1, 6 ]));
}

// A point in the CIE xy diagram
function jxlReadPoint(bits) {
    return [ 0, 1 ].map(() => {
        const value = bits.readNumber([ 0, 19 ], [ 0x80000, 19 ], [ 0x100000, 20 ], [ 0x200000, 21 ]);
        return formatNumber((value % 2 ? -(value + 1) / 2 : value / 2) / 1000000);
    }).join(", ");
}

// The header of the whole image
class JxlImageHeader {

    constructor(bits) {
        Object.assign(this, jxlReadSize(bits));
        this.orientation = 1;
        this.intrinsicSize = null;
        this.preview = null;
        this.animation = null;
        this.bitDepth = "8";
        this.channels = [];
        this.isXyb = true;
        this.color = [ [ "Color space", "sRGB" ] ];
        this.hasIcc = false;
        this.toneMapping = [];
        if (!bits.readBool()) {
            this.readMetadata(bits);
        }
        if (!bits.readBool()) {
            this.skipTransforms(bits);
        }
    }

    readMetadata(bits) {
        const hasExtraFields = bits.readBool();
        if (hasExtraFields) {
            this.orientation = bits.read(3) + 1;
            this.intrinsicSize = bits.readBool() ? jxlReadSize(bits) : null;
            this.preview = bits.readBool() ? jxlReadPreviewSize(bits) : null;
            if (bits.readBool()) {
                this.animation = {
                    numerator: bits.readNumber([ 100, 0 ], [ 1000, 0 ], [ 1, 10 ], [ 1, 30 ]),
                    denominator: bits.readNumber([ 1, 0 ], [ 1001, 0 ], [ 1, 8 ], [ 1, 10 ]),
                    loops: bits.readNumber([ 0, 0 ], [ 0, 3 ], [ 0, 16 ], [ 0, 32 ]),
                    hasTimeCodes: bits.readBool()
                };
            }
        }
        this.bitDepth = jxlReadBitDepth(bits);
        // Whether 16 bits are enough for decoding
        bits.readBool();
        const channelCount = bits.readNumber([ 0, 0 ], [ 1, 0 ], [ 2, 4 ], [ 1, 12 ]);
        for (let i = 0; i < channelCount; i++) {
            this.channels.push(this.readChannel(bits));
        }
        this.isXyb = bits.readBool();
        this.readColor(bits);
        if (hasExtraFields && !bits.readBool()) {
            this.toneMapping.push([ "Brightness of white", formatNumber(bits.readFloat()) + " nits" ], [ "Brightness of black", formatNumber(bits.readFloat()) + " nits" ]);
            const isRelative = bits.readBool(), linear = bits.readFloat();
            if (linear !== 0) {
                this.toneMapping.push([ "Unchanged below", formatNumber(linear) + (isRelative ? " of the display's brightness" : " nits") ]);
            }
        }
        bits.skipExtensions();
    }

    readChannel(bits) {
        const channel = { type: 0, bitDepth: "8", shift: 0, name: "", isPremultiplied: false };
        if (bits.readBool()) {
            return channel;
        }
        channel.type = bits.readEnum();
        channel.bitDepth = jxlReadBitDepth(bits);
        channel.shift = bits.readNumber([ 0, 0 ], [ 3, 0 ], [ 4, 0 ], [ 1, 3 ]);
        channel.name = bits.readText();
        if (channel.type === 0) {
            channel.isPremultiplied = bits.readBool();
        } else if (channel.type === 2) {
            channel.spotColor = [ 0, 1, 2, 3 ].map(() => formatNumber(bits.readFloat())).join(", ");
        } else if (channel.type === 5) {
            bits.readNumber([ 1, 0 ], [ 0, 2 ], [ 3, 4 ], [ 19, 8 ]);
        }
        return channel;
    }

    readColor(bits) {
        if (bits.readBool()) {
            return;
        }
        this.hasIcc = bits.readBool();
        const space = bits.readEnum(), color = [ [ "Color space", describeEnum(space, JXL_COLOR_SPACES) ] ];
        this.color = color;
        if (this.hasIcc) {
            return;
        }
        if (space !== 2) {
            const whitePoint = bits.readEnum();
            color.push([ "White point", whitePoint === 2 ? jxlReadPoint(bits) : describeEnum(whitePoint, JXL_WHITE_POINTS) ]);
            if (space !== 1) {
                const primaries = bits.readEnum();
                color.push([ "Primaries", primaries === 2 ? [ 0, 1, 2 ].map(() => jxlReadPoint(bits)).join("; ") : describeEnum(primaries, JXL_PRIMARIES) ]);
            }
            const hasGamma = bits.readBool();
            color.push([ "Transfer function", hasGamma ? "Gamma " + formatNumber(10000000 / bits.read(24)) : describeEnum(bits.readEnum(), JXL_TRANSFER_FUNCTIONS) ]);
        }
        color.push([ "Rendering intent", describeEnum(bits.readEnum(), JXL_INTENTS) ]);
    }

    // Parameters for converting colors and for enlarging
    skipTransforms(bits) {
        if (this.isXyb && !bits.readBool()) {
            bits.skip(16 * 16);
        }
        const mask = bits.read(3);
        [ 15, 55, 210 ].forEach((count, i) => bits.skip(mask >> i & 1 ? count * 16 : 0));
    }

    describe(node, hasJpegData) {
        node.add("Width", this.width);
        node.add("Height", this.height);
        node.add("Orientation", describeEnum(this.orientation, JXL_ORIENTATIONS));
        node.add("Bits per channel", this.bitDepth);
        const color = node.add("Color", this.hasIcc ? "ICC profile (compressed, can't be shown)" : "");
        this.color.forEach(([ key, value ]) => color.add(key, value));
        node.add("Stored as", this.isXyb ? "XYB (lossy)" : hasJpegData ? "JPEG data, compressed further without loss" : "Original colors");
        if (this.channels.length > 0) {
            const list = node.add("Extra channels", this.channels.length);
            this.channels.forEach((channel) => {
                const child = list.add(JXL_CHANNEL_TYPES[channel.type] || "Type " + channel.type, channel.name);
                child.add("Bits", channel.bitDepth);
                if (channel.shift > 0) {
                    child.add("Resolution", "1/" + 2 ** channel.shift);
                }
                if (channel.type === 0) {
                    child.add("Colors are premultiplied", channel.isPremultiplied ? "Yes" : "No");
                }
                if (channel.spotColor) {
                    child.add("Color", channel.spotColor);
                }
            });
        }
        if (this.intrinsicSize) {
            node.add("Intended size", this.intrinsicSize.width + " × " + this.intrinsicSize.height);
        }
        if (this.preview) {
            node.add("Preview", this.preview.width + " × " + this.preview.height);
        }
        if (this.animation) {
            const { numerator, denominator, loops, hasTimeCodes } = this.animation;
            node.add("Ticks per second", formatNumber(numerator / denominator));
            node.add("Repetitions", loops || "Forever");
            node.add("Time codes", hasTimeCodes ? "Yes" : "No");
        }
        this.toneMapping.forEach(([ key, value ]) => node.add(key, value));
    }
}

class JxlFrameHeader {

    constructor(bits, image, isPreview) {
        const { width, height } = isPreview ? image.preview : image;
        Object.assign(this, { type: 0, isModular: false, flags: 0, isYcc: false, upsampling: 1, groupSize: 256, passes: 1, level: 0, left: 0, top: 0, width, height, isPartial: false, blendMode: 0, duration: 0, timeCode: null, isLast: true,
            reference: 0, name: "" });
        if (!bits.readBool()) {
            this.read(bits, image, isPreview);
        }
    }

    read(bits, image, isPreview) {
        const scales = [ [ 1, 0 ], [ 2, 0 ], [ 4, 0 ], [ 8, 0 ] ], fullWidth = this.width, fullHeight = this.height;
        this.type = bits.read(2);
        this.isModular = bits.readBool();
        this.flags = bits.readLong();
        const usesLowFrequencies = Math.floor(this.flags / 32) % 2 === 1;
        this.isYcc = !image.isXyb && bits.readBool();
        if (!usesLowFrequencies) {
            if (this.isYcc) {
                // Chroma subsampling
                bits.read(6);
            }
            this.upsampling = bits.readNumber(...scales);
            image.channels.forEach(() => bits.readNumber(...scales));
        }
        if (this.isModular) {
            this.groupSize = 128 << bits.read(2);
        } else if (image.isXyb) {
            // Quantization of the X and B channels
            bits.read(6);
        }
        if (this.type !== 2) {
            this.passes = bits.readNumber([ 1, 0 ], [ 2, 0 ], [ 3, 0 ], [ 4, 3 ]);
            if (this.passes > 1) {
                const count = bits.readNumber([ 0, 0 ], [ 1, 0 ], [ 2, 0 ], [ 3, 1 ]);
                bits.read(2 * (this.passes - 1));
                for (let i = 0; i < count; i++) {
                    bits.readNumber(...scales);
                }
                for (let i = 0; i < count; i++) {
                    bits.readNumber([ 0, 0 ], [ 1, 0 ], [ 2, 0 ], [ 0, 3 ]);
                }
            }
        }
        if (this.type === 1) {
            this.level = bits.read(2) + 1;
        } else if (bits.readBool()) {
            const readSize = () => bits.readNumber([ 0, 8 ], [ 256, 11 ], [ 2304, 14 ], [ 18688, 30 ]), readPosition = () => {
                const value = readSize();
                return value % 2 ? -(value + 1) / 2 : value / 2;
            };
            if (this.type !== 2) {
                this.left = readPosition();
                this.top = readPosition();
            }
            this.width = readSize();
            this.height = readSize();
            this.isPartial = this.left > 0 || this.top > 0 || this.left + this.width < fullWidth || this.top + this.height < fullHeight;
        }
        const isNormal = this.type === 0 || this.type === 3;
        this.isLast = false;
        if (isNormal) {
            this.blendMode = this.readBlending(bits, image);
            image.channels.forEach(() => this.readBlending(bits, image));
            // A preview isn't part of the animation.
            if (image.animation && !isPreview) {
                this.duration = bits.readNumber([ 0, 0 ], [ 1, 0 ], [ 0, 8 ], [ 0, 32 ]);
                this.timeCode = image.animation.hasTimeCodes ? bits.read(32) : null;
            }
            this.isLast = bits.readBool();
        }
        if (this.type !== 1 && !this.isLast) {
            this.reference = bits.read(2);
        }
        // Whether the frame is kept for others before its colors are converted
        const canBeReferenced = !this.isLast && (this.duration === 0 || this.reference !== 0);
        if (this.type === 2 || isNormal && canBeReferenced && this.blendMode === 0 && !this.isPartial) {
            bits.readBool();
        }
        this.name = bits.readText();
        this.skipFilters(bits);
        bits.skipExtensions();
    }

    // Returns how the frame is combined with an earlier one.
    readBlending(bits, image) {
        const mode = bits.readNumber([ 0, 0 ], [ 1, 0 ], [ 2, 0 ], [ 3, 2 ]), usesAlpha = image.channels.length > 0 && (mode === 2 || mode === 3);
        if (usesAlpha) {
            bits.readNumber([ 0, 0 ], [ 1, 0 ], [ 2, 0 ], [ 3, 3 ]);
        }
        if (usesAlpha || mode === 4) {
            bits.readBool();
        }
        if (mode !== 0 || this.isPartial) {
            bits.read(2);
        }
        return mode;
    }

    // Parameters for smoothing the image after decoding
    skipFilters(bits) {
        if (bits.readBool()) {
            return;
        }
        if (bits.readBool() && bits.readBool()) {
            bits.skip(6 * 16);
        }
        if (bits.read(2) > 0) {
            if (!this.isModular && bits.readBool()) {
                bits.skip(8 * 16);
            }
            if (bits.readBool()) {
                bits.skip(5 * 16);
            }
            if (bits.readBool()) {
                bits.skip((this.isModular ? 3 : 4) * 16);
            }
            if (this.isModular) {
                bits.skip(16);
            }
        }
        bits.skipExtensions();
    }

    // Reads the table with the sizes of all sections of the frame. Returns their sum, or -1 if it's unknown.
    readDataSize(bits) {
        const scale = this.upsampling * 8 ** this.level, count = (size) => Math.ceil(Math.ceil(this.width / scale) / size) * Math.ceil(Math.ceil(this.height / scale) / size);
        const groups = count(this.groupSize), sections = groups === 1 && this.passes === 1 ? 1 : 2 + count(this.groupSize * 8) + groups * this.passes;
        if (bits.readBool()) {
            // The sections are in a different order, which is given in a compressed form before the table.
            return -1;
        }
        bits.align();
        // Each size takes at least 12 bits.
        if (sections * 1.5 > bits.length - bits.position) {
            throw new RangeError("Unexpected end of data.");
        }
        let total = 0;
        for (let i = 0; i < sections; i++) {
            total += bits.readNumber([ 0, 10 ], [ 1024, 14 ], [ 17408, 22 ], [ 4211712, 30 ]);
        }
        bits.align();
        return total;
    }

    // Frames without a duration are layers of the next one.
    isShown(image) {
        return (this.type === 0 || this.type === 3) && (!image.animation || this.duration > 0 || this.isLast);
    }

    describe(node, image) {
        node.add("Type", describeEnum(this.type, JXL_FRAME_TYPES));
        node.add("Encoding", this.isModular ? "Modular" : "VarDCT");
        if (this.name) {
            node.add("Name", this.name);
        }
        if (this.flags > 0) {
            node.add("Features", describeFlags(this.flags % 2 ** 31, JXL_FRAME_FLAGS));
        }
        if (!image.isXyb) {
            node.add("Colors", this.isYcc ? "YCbCr" : "Unchanged");
        }
        if (this.upsampling > 1) {
            node.add("Enlarged", this.upsampling + "×");
        }
        node.add("Passes", this.passes);
        if (this.isPartial || this.left !== 0 || this.top !== 0) {
            node.add("Position", this.left + ", " + this.top);
        }
        if (this.type === 0 || this.type === 3) {
            node.add("Blending", describeEnum(this.blendMode, JXL_BLEND_MODES));
        }
        if (image.animation && (this.type === 0 || this.type === 3)) {
            const { numerator, denominator } = image.animation;
            node.add("Duration", formatNumber(this.duration * denominator * 1000 / numerator, 2) + " ms");
        }
        if (this.timeCode !== null) {
            node.add("Time code", [ 24, 16, 8, 0 ].map((shift) => String(this.timeCode >>> shift & 0xFF).padStart(2, "0")).join(":"));
        }
    }
}
