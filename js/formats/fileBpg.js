/*
 Copyright (c) 2016 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const BPG_PIXEL_FORMATS = [ "Grayscale", "4:2:0 (centered)", "4:2:2 (centered)", "4:4:4", "4:2:0", "4:2:2" ];
const BPG_COLOR_SPACES = [ "YCbCr (BT.601)", "RGB", "YCgCo", "YCbCr (BT.709)", "YCbCr (BT.2020)", "YCbCr (BT.2020, constant luminance)" ];
const BPG_EXTENSIONS = { 1: "Exif", 2: "ICC profile", 3: "XMP", 4: "Thumbnail", 5: "Animation control" };
const BPG_MAX_NESTING = 4;
const BPG_MAX_UNITS = 1000;

// Optional methods of compression, in the order in which their bits are stored
const BPG_RANGE_EXTENSIONS = [
    "rotation of blocks without transform", "context for blocks without transform", "implicit residual DPCM", "explicit residual DPCM", "extended precision",
    "no smoothing", "high-precision offsets", "adaptive Rice coding", "aligned bypass"
];

// Types of units in an HEVC stream
const BPG_UNIT_NAMES = {
    0: "Picture", 1: "Picture", 19: "Independent picture", 20: "Independent picture", 21: "Independent picture", 32: "Video parameters", 33: "Sequence parameters",
    34: "Picture parameters", 35: "Start of a picture", 36: "End of the sequence", 37: "End of the stream", 38: "Filler", 39: "Additional information", 40: "Additional information"
};
const BPG_SLICE_TYPES = [ "Predicted in both directions (B)", "Predicted (P)", "Complete (I)" ];
const BPG_FRAME_DURATION = 257;

function parseBpg(reader) {
    return bpgParse(reader, 0);
}

function bpgParse(reader, depth) {
    const results = new ResultNode("BPG structure");
    try {
        new BpgParser(reader, results, depth).parse();
    } catch (e) {
        reader.addWarning("Error while reading BPG: " + e);
    }
    return results;
}

class BpgParser {

    constructor(reader, results, depth) {
        this.reader = reader;
        this.results = results;
        this.depth = depth;
        this.position = 6;
        this.frameDuration = 0;
        // Settings of the color image, and of the alpha channel, which is compressed separately
        this.layers = [];
        this.alphaName = "alpha channel";
        this.pictureSettings = new Map();
        this.frames = [];
        this.nextDuration = 1;
    }

    // Numbers have 7 bits per byte, and the highest bit is set in all but the last.
    readNumber() {
        let value = 0, byte;
        do {
            byte = this.reader.byteAt(this.position++);
            value = value * 128 + (byte & 0x7F);
        } while (byte & 0x80);
        return value;
    }

    parse() {
        const { reader, results } = this;
        const first = reader.byteAt(4), second = reader.byteAt(5);
        const alpha1 = (first >> 4) & 1, alpha2 = (second >> 2) & 1, isAnimated = (second & 1) !== 0;
        const width = this.readNumber(), height = this.readNumber(), pixelFormat = first >> 5;
        results.add("Width", width);
        results.add("Height", height);
        results.add("Pixel format", describeEnum(pixelFormat, BPG_PIXEL_FORMATS));
        results.add("Bits per sample", (first & 0xF) + 8);
        results.add("Color space", describeEnum(second >> 4, BPG_COLOR_SPACES));
        results.add("Alpha channel", alpha1 ? (alpha2 ? "Premultiplied" : "Yes") : alpha2 ? "None, but has a black channel (CMYK)" : "None");
        results.add("Limited range", second & 2 ? "Yes" : "No");
        results.add("Animated", isAnimated ? "Yes" : "No");
        const dataLength = this.readNumber();
        if (second & 8) {
            this.addExtensions(results.add("Extensions"));
        }

        const start = this.position, available = Math.max(0, reader.length() - start);
        const node = results.add("Image data (HEVC)", (dataLength || available) + " bytes" + (dataLength === 0 ? ", until the end of the file" : ""));
        node.add("Offset", start);
        if (dataLength > available) {
            reader.addWarning("The file is truncated: " + (dataLength - available) + " bytes are missing at the end.");
        }
        const end = start + (dataLength > 0 ? Math.min(dataLength, available) : available);
        if (!alpha1 && alpha2) {
            this.alphaName = "black channel";
        }
        if (alpha1 || alpha2) {
            this.addSettings(node.add("Settings of the " + this.alphaName), 1, 0, width, height);
        }
        this.addSettings(node.add("Settings"), 0, pixelFormat, width, height);
        this.addUnits(node, end);
        if (isAnimated) {
            this.addFrames();
        }
        if (end < reader.length()) {
            results.add("Data after the end of the image", (reader.length() - end) + " bytes, at offset " + end);
        }
    }

    addExtensions(node) {
        const { reader } = this;
        const length = this.readNumber(), end = this.position + length;
        while (this.position < end) {
            const tag = this.readNumber(), size = this.readNumber(), start = this.position;
            const child = node.add(BPG_EXTENSIONS[tag] || "Unknown (" + tag + ")", size + " bytes");
            try {
                this.addExtension(child, tag, start, size);
            } catch (e) {
                reader.addWarning("Error while reading an extension: " + e);
            }
            this.position = start + size;
        }
        this.position = end;
    }

    addExtension(node, tag, start, size) {
        const { reader } = this;
        if (tag === 1) {
            const { preview } = addTiffStructure(node, reader.subReader(start, size), reader.matches(start, "Exif\0\0") ? 6 : 0, { isExif: true });
            if (preview) {
                reader.setEmbeddedPreview(preview);
            }
        } else if (tag === 2) {
            addIccProfile(node, reader.bytesAt(start, size));
        } else if (tag === 3) {
            addXmp(node, reader.bytesAt(start, size));
        } else if (tag === 4 && reader.matches(start, "BPG\xFB") && this.depth < BPG_MAX_NESTING) {
            node.addResult(bpgParse(reader.subReader(start, size), this.depth + 1));
        } else if (tag === 5) {
            const repetitions = this.readNumber(), numerator = this.readNumber(), denominator = this.readNumber();
            this.frameDuration = denominator > 0 ? numerator / denominator : 0;
            node.add("Repetitions", repetitions || "Infinite");
            node.add("Frame duration", formatNumber(this.frameDuration, 3) + " seconds");
        } else {
            node.add("Data", formatHexBytes(reader.bytesAt(start, Math.min(size, 64))));
        }
    }

    addSettings(node, layer, chroma, width, height) {
        const length = this.readNumber(), bits = new VideoBitReader(this.reader.bytesAt(this.position, length));
        this.position += length;
        try {
            this.layers[layer] = this.readSettings(node, bits, chroma, width, height);
        } catch (e) {
            this.reader.addWarning("The settings of the image are damaged.");
        }
    }

    // This has only those settings that can vary. The others are defined by the format.
    readSettings(node, bits, chroma, width, height) {
        const describe = (value) => value ? "Yes" : "No";
        const readSize = (smallest) => {
            const power = bits.unsigned();
            if (power > 4) {
                throw new Error("Invalid size.");
            }
            return smallest * 2 ** power;
        };
        const blockSize = readSize(8), largestBlock = readSize(blockSize);
        const transformSize = readSize(4), largestTransform = readSize(transformSize);
        node.add("Coded size", Math.ceil(width / blockSize) * blockSize + " × " + Math.ceil(height / blockSize) * blockSize);
        node.add("Size of blocks", blockSize + " to " + largestBlock);
        node.add("Size of transforms", transformSize + " to " + largestTransform);
        node.add("Depth of transforms", bits.unsigned());
        const hasOffsets = bits.flag(), hasPcm = bits.flag();
        node.add("Sample adaptive offset", describe(hasOffsets));
        node.add("Uncompressed blocks", describe(hasPcm));
        if (hasPcm) {
            node.add("Bits in uncompressed blocks", (bits.read(4) + 1) + " (brightness), " + (bits.read(4) + 1) + " (color)");
            const pcmSize = readSize(8);
            node.add("Size of uncompressed blocks", pcmSize + " to " + readSize(pcmSize));
            bits.skip(1);
        }
        node.add("Strong smoothing", describe(bits.flag()));
        if (bits.flag()) {
            const hasRange = bits.flag();
            bits.skip(7);
            const names = hasRange ? BPG_RANGE_EXTENSIONS.filter(() => bits.flag()) : [];
            node.add("Range extensions", names.join(", ") || "None");
        }
        return { hasOffsets, hasColor: chroma !== 0, quantizer: null };
    }

    // The data is an HEVC stream, except that the first unit has no start code.
    addUnits(parent, end) {
        const { reader } = this;
        const node = parent.add("Units"), limit = Math.min(end, this.position + READER_SCAN_LIMIT);
        let count = 0, start = this.position;
        while (start + 2 <= limit) {
            const found = reader.indexOf([ 0, 0, 1 ], start, limit), next = found < 0 ? limit : found;
            let unitEnd = next;
            // The start code can have more zeros in front of it.
            while (found >= 0 && unitEnd > start && reader.byteAt(unitEnd - 1) === 0) {
                unitEnd--;
            }
            if (unitEnd >= start + 2) {
                this.addUnit(count < BPG_MAX_UNITS ? node : new ResultNode(), start, unitEnd - start);
                count++;
            }
            start = next + 3;
        }
        if (count > BPG_MAX_UNITS) {
            node.add("…", "and " + (count - BPG_MAX_UNITS) + " more");
        }
        node.value = (limit < end ? "At least " : "") + count;
        if (limit < end) {
            reader.addWarning("The image is very large, so only the first part was examined.");
        }
        [ "Quantizer", "Quantizer of the " + this.alphaName ].forEach((name, layer) => {
            const settings = this.layers[layer];
            if (settings && settings.quantizer !== null) {
                parent.add(name, settings.quantizer + " (lower values mean better quality)");
            }
        });
    }

    addUnit(parent, offset, size) {
        const { reader } = this;
        const code = reader.ushortBeAt(offset), type = (code >> 9) & 0x3F, layer = (code >> 3) & 0x3F;
        const node = parent.add(BPG_UNIT_NAMES[type] || (type >= 48 ? "Private" : "Reserved"), size + " bytes" + (layer === 1 ? ", for the " + this.alphaName : ""));
        node.add("Offset", offset);
        node.add("Type of unit", type);
        try {
            // Bytes that are inserted to avoid start codes are left out.
            const bytes = nalRemoveEscapes(reader.bytesAt(offset + 2, Math.min(size - 2, 4096)));
            if (type < 32) {
                this.readSlice(node, new VideoBitReader(bytes), type, layer);
            } else if (type === 34) {
                this.readPictureSettings(node, new VideoBitReader(bytes), layer);
            } else if (type === 39) {
                this.readMessages(node, bytes);
            }
        } catch (e) {
            node.add("Error", "This unit is damaged or incomplete");
        }
    }

    readPictureSettings(node, bits, layer) {
        const id = bits.unsigned(), settings = {};
        bits.unsigned();
        bits.skip(1);
        settings.hasOutputFlag = bits.flag();
        settings.extraBits = bits.read(3);
        bits.skip(2);
        bits.unsigned();
        bits.unsigned();
        settings.quantizer = 26 + bits.signed();
        this.pictureSettings.set(layer + "/" + id, settings);
        bits.skip(1);
        const canSkipTransform = bits.flag(), isAdaptive = bits.flag();
        if (isAdaptive) {
            bits.unsigned();
        }
        const offsets = [ bits.signed(), bits.signed() ];
        bits.skip(3);
        const canBeLossless = bits.flag(), hasTiles = bits.flag(), hasWavefronts = bits.flag();
        node.add("Initial quantizer", settings.quantizer);
        if (offsets.some((value) => value !== 0)) {
            node.add("Quantizer offsets for color", offsets.join(", "));
        }
        node.add("Quantizer varies within the picture", isAdaptive ? "Yes" : "No");
        node.add("Blocks without transform", canSkipTransform ? "Allowed" : "No");
        node.add("Lossless blocks", canBeLossless ? "Allowed" : "No");
        node.add("Tiles", hasTiles ? (bits.unsigned() + 1) + " × " + (bits.unsigned() + 1) : "None");
        node.add("Wavefront processing", hasWavefronts ? "Yes" : "No");
    }

    // A picture consists of one or more slices.
    readSlice(node, bits, type, layer) {
        if (!bits.flag()) {
            node.add("Continues the picture", "Yes");
            return;
        }
        const frame = { type: "Unknown type", duration: this.nextDuration };
        if (layer === 0) {
            this.frames.push(frame);
            this.nextDuration = 1;
        }
        bits.skip(type >= 16 ? 1 : 0);
        const settings = this.pictureSettings.get(layer + "/" + bits.unsigned());
        if (!settings) {
            return;
        }
        bits.skip(settings.extraBits);
        frame.type = BPG_SLICE_TYPES[bits.unsigned()] || "Unknown type";
        node.add("Type", frame.type);
        // Other pictures have more in front of the quantizer.
        const image = this.layers[layer];
        if ((type === 19 || type === 20) && image) {
            bits.skip((settings.hasOutputFlag ? 1 : 0) + (image.hasOffsets ? (image.hasColor ? 2 : 1) : 0));
            const quantizer = settings.quantizer + bits.signed();
            node.add("Quantizer", quantizer);
            if (image.quantizer === null) {
                image.quantizer = quantizer;
            }
        }
    }

    readMessages(node, bytes) {
        let position = 0;
        const readValue = () => {
            let value = 0;
            while (bytes[position] === 0xFF) {
                value += 255;
                position++;
            }
            return position < bytes.length ? value + bytes[position++] : 0;
        };
        // The last byte marks the end.
        while (position + 2 < bytes.length) {
            const type = readValue(), size = readValue();
            if (type === BPG_FRAME_DURATION && size >= 2 && position + 2 <= bytes.length) {
                this.nextDuration = (bytes[position] << 8) + bytes[position + 1];
                node.add("Duration of the next frame", formatNumber(this.nextDuration * this.frameDuration, 3) + " seconds");
            } else {
                node.add("Message of type " + type, size + " bytes");
            }
            position += size;
        }
    }

    addFrames() {
        const { frames, frameDuration } = this;
        const total = frames.reduce((sum, frame) => sum + frame.duration, 0) * frameDuration;
        const node = this.results.add("Frames", frames.length + (total > 0 ? ", " + formatDuration(total) : ""));
        addLimited(node, frames.length, (i) => {
            node.add("Frame " + (i + 1), frames[i].type + ", " + formatNumber(frames[i].duration * frameDuration, 3) + " seconds");
        });
    }
}
