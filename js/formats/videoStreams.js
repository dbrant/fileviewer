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
 Reads the headers of video streams that consist of units with a start code (0, 0, 1) in front: MPEG-1 and MPEG-2,
 H.264 (ISO 14496-10), and H.265 (ISO 23008-2). The pictures themselves aren't decoded.
 */

const VIDEO_MAX_GROUPS_SHOWN = 1000;
const VIDEO_MAX_USER_TEXTS = 20;

const VIDEO_FORMATS = [ "Component", "PAL", "NTSC", "SECAM", "MAC", "Unspecified" ];
const VIDEO_PRIMARIES = { 1: "BT.709", 2: "Unspecified", 4: "BT.470 M", 5: "BT.470 B/G", 6: "SMPTE 170M", 7: "SMPTE 240M", 8: "Film", 9: "BT.2020", 10: "XYZ", 11: "DCI-P3", 12: "Display P3", 22: "EBU 3213" };
const VIDEO_TRANSFERS = { 1: "BT.709", 2: "Unspecified", 4: "BT.470 M (gamma 2.2)", 5: "BT.470 B/G (gamma 2.8)", 6: "SMPTE 170M", 7: "SMPTE 240M", 8: "Linear", 9: "Logarithmic (100:1)", 10: "Logarithmic (316:1)",
    11: "IEC 61966-2-4", 12: "BT.1361", 13: "sRGB", 14: "BT.2020 (10 bits)", 15: "BT.2020 (12 bits)", 16: "PQ (HDR)", 17: "SMPTE 428", 18: "HLG (HDR)" };
const VIDEO_MATRICES = { 0: "RGB", 1: "BT.709", 2: "Unspecified", 4: "FCC", 5: "BT.470 B/G", 6: "SMPTE 170M", 7: "SMPTE 240M", 8: "YCgCo", 9: "BT.2020", 10: "BT.2020 (constant luminance)", 14: "ICtCp" };
const VIDEO_CHROMA_FORMATS = [ "Grayscale", "4:2:0", "4:2:2", "4:4:4" ];
const VIDEO_PIXEL_RATIOS = [ null, [ 1, 1 ], [ 12, 11 ], [ 10, 11 ], [ 16, 11 ], [ 40, 33 ], [ 24, 11 ], [ 20, 11 ], [ 32, 11 ], [ 80, 33 ], [ 18, 11 ], [ 15, 11 ], [ 64, 33 ], [ 160, 99 ], [ 4, 3 ], [ 3, 2 ], [ 2, 1 ] ];
const VIDEO_PICTURE_NAMES = { I: "Complete (I)", P: "Predicted (P)", B: "Predicted in both directions (B)", D: "Thumbnails (D)", S: "Switching", "?": "Unknown type" };

const H264_PROFILES = { 44: "CAVLC 4:4:4 Intra", 66: "Baseline", 77: "Main", 83: "Scalable Baseline", 86: "Scalable High", 88: "Extended", 100: "High", 110: "High 10", 118: "Multiview High", 122: "High 4:2:2", 128: "Stereo High", 244: "High 4:4:4 Predictive" };
// The ones whose headers have more fields
const H264_HIGH_PROFILES = [ 44, 83, 86, 100, 110, 118, 122, 128, 134, 135, 138, 139, 244 ];
const H265_PROFILES = { 1: "Main", 2: "Main 10", 3: "Main Still Picture", 4: "Range Extensions", 5: "High Throughput", 6: "Multiview Main", 7: "Scalable Main", 8: "3D Main", 9: "Screen Content Coding", 10: "Scalable Range Extensions" };
const H264_FRAME_PACKING = [ "Checkerboard", "Alternating columns", "Alternating rows", "Side by side", "Top and bottom", "Alternating frames", "None", "Tiled" ];

const NAL_MDPM_ID = "17EE8C60F84D11D98CD60800200C9A66";

// Goes through a stream that is given in parts of any size, and calls readUnit with the units that are of interest.
class VideoUnitParser {

    constructor() {
        // The last bytes of the previous part, which could be the start of a start code
        this.carry = new Uint8Array(0);
        this.carryOffset = 0;
        // The unit that is being read, starting with the byte after 0, 0, 1
        this.unit = null;
        this.codes = new Set();

        this.groups = [];
        this.pictureCounts = {};
        this.userTexts = new Map();
        this.captions = "";
    }

    // To be overridden: how many bytes of a unit are needed, and what to do with them.
    getUnitLimit() {
        return 0;
    }

    readUnit() {
    }

    feed(data, offset) {
        const carrySize = this.carry.length, bytes = new Uint8Array(carrySize + data.length);
        bytes.set(this.carry);
        bytes.set(data, carrySize);
        const getOffset = (i) => i < carrySize ? this.carryOffset + i : offset + i - carrySize;
        let i = 0, unitStart = 0;
        const last = bytes.length - 3;
        while (i < last) {
            if (bytes[i + 2] > 1) {
                i += 3;
            } else if (bytes[i + 2] === 1 && bytes[i + 1] === 0 && bytes[i] === 0) {
                this.addToUnit(bytes, unitStart, i);
                this.finishUnit();
                const code = bytes[i + 3];
                this.codes.add(code);
                this.unit = { code, offset: getOffset(i), limit: this.getUnitLimit(code), parts: [], size: 0 };
                i += 4;
                unitStart = i;
            } else {
                i++;
            }
        }
        const rest = Math.max(unitStart, last, 0);
        this.addToUnit(bytes, unitStart, rest);
        this.carryOffset = getOffset(rest);
        this.carry = bytes.slice(rest);
    }

    addToUnit(bytes, start, end) {
        const { unit } = this;
        if (unit && end > start && unit.size < unit.limit) {
            const part = bytes.slice(start, Math.min(end, start + unit.limit - unit.size));
            unit.parts.push(part);
            unit.size += part.length;
        }
    }

    finishUnit() {
        const { unit } = this;
        this.unit = null;
        if (unit && unit.limit > 0) {
            this.readUnit(unit.code, videoJoin(unit.parts), unit.offset);
        }
    }

    finish() {
        this.addToUnit(this.carry, 0, this.carry.length);
        this.finishUnit();
    }

    addPicture(type, offset, startsGroup, details) {
        this.pictureCounts[type] = (this.pictureCounts[type] || 0) + 1;
        if (startsGroup || this.groups.length === 0) {
            this.groups.push(Object.assign({ offset, types: "" }, details));
        }
        this.groups[this.groups.length - 1].types += type;
    }

    // Text by the encoder or camera, or a few bytes if it's something else
    addUserText(data) {
        let end = data.length;
        while (end > 0 && data[end - 1] === 0) {
            end--;
        }
        data = data.subarray(0, end);
        const isText = end > 3 && data.every((value) => value >= 32 && value < 127 || value === 10 || value === 13 || value === 9);
        const text = isText ? decodeString(data).trim() : formatHexBytes(data, 16);
        if (text && (this.userTexts.has(text) || this.userTexts.size < VIDEO_MAX_USER_TEXTS)) {
            this.userTexts.set(text, (this.userTexts.get(text) || 0) + 1);
        }
    }

    get pictureCount() {
        return Object.values(this.pictureCounts).reduce((sum, count) => sum + count, 0);
    }

    describeUserData(node) {
        this.userTexts.forEach((count, text) => node.add("User data", text + (count > 1 ? " (" + count + " times)" : "")));
        if (this.captions) {
            node.add("Closed captions", "Yes (" + this.captions + ")");
        }
    }

    // Adds the numbers of pictures and the groups. The structures are pairs of a name and a number.
    describePictures(node, atLeast, structures) {
        const pictures = node.add("Pictures", atLeast + this.pictureCount);
        Object.keys(VIDEO_PICTURE_NAMES).filter((type) => this.pictureCounts[type]).forEach((type) => pictures.add(VIDEO_PICTURE_NAMES[type], this.pictureCounts[type]));
        structures.filter(([ , count ]) => count > 0).forEach(([ name, count ]) => pictures.add(name, count));
        const groups = node.add("Groups of pictures", atLeast + this.groups.length);
        addLimited(groups, this.groups.length, (i) => {
            const { offset, types, time, isClosed, isBroken, start } = this.groups[i];
            const child = groups.add("Group " + (i + 1), types.length + (types.length === 1 ? " picture" : " pictures") + (time ? ", time code " + time : ""));
            child.add("Position", "at offset " + offset);
            child.add("Pictures, as stored", types.length > 100 ? types.substring(0, 100) + "…" : types);
            if (time) {
                child.add("Closed", isClosed ? "Yes" : "No");
                child.add("Broken link", isBroken ? "Yes" : "No");
            }
            if (start) {
                child.add("Starts with", start);
            }
        }, VIDEO_MAX_GROUPS_SHOWN);
    }
}

function videoJoin(parts) {
    const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let position = 0;
    parts.forEach((part) => {
        result.set(part, position);
        position += part.length;
    });
    return result;
}

// Reads bits, starting with the highest one of each byte.
class VideoBitReader {

    constructor(bytes, position) {
        this.bytes = bytes;
        this.position = (position || 0) * 8;
    }

    read(count) {
        let value = 0;
        if (this.position + count > this.bytes.length * 8) {
            throw new RangeError("Unexpected end of data.");
        }
        for (let i = 0; i < count; i++, this.position++) {
            value = value * 2 + (this.bytes[this.position >> 3] >> (7 - (this.position & 7)) & 1);
        }
        return value;
    }

    flag() {
        return this.read(1) === 1;
    }

    skip(count) {
        this.position += count;
    }

    // Numbers with a variable size (Exp-Golomb)
    unsigned() {
        let zeros = 0;
        while (this.read(1) === 0) {
            if (++zeros > 32) {
                throw new Error("Invalid number in the video.");
            }
        }
        return 2 ** zeros - 1 + this.read(zeros);
    }

    signed() {
        const value = this.unsigned();
        return value & 1 ? (value + 1) / 2 : -value / 2;
    }
}

// Reads H.264 or H.265.
class NalVideoParser extends VideoUnitParser {

    constructor(isH265) {
        super();
        this.isH265 = isH265;
        this.sequence = null;
        this.sequences = new Map();
        this.pictureSets = new Map();
        this.sizes = new Set();
        this.previousField = null;
        this.fieldPairCount = 0;
        this.frameCount = 0;
        this.isRecoveryPoint = false;
        this.messages = new Map();
        this.camera = null;
        this.hasSecondView = false;
        this.hasDolbyVision = false;
    }

    getType(code) {
        return this.isH265 ? code >> 1 & 0x3F : code & 0x1F;
    }

    getUnitLimit(code) {
        const type = this.getType(code);
        if (this.isH265) {
            return type < 10 || type >= 16 && type < 22 ? 32 : type === 33 || type === 34 || type === 39 ? 4096 : type === 62 ? 1 : 0;
        }
        return type === 1 || type === 5 ? 32 : type === 6 || type === 7 || type === 8 ? 4096 : type === 15 || type === 20 ? 1 : 0;
    }

    readUnit(code, bytes, offset) {
        const type = this.getType(code);
        try {
            // Some bytes are inserted so that there's nothing that looks like a start code.
            const data = nalRemoveEscapes(bytes);
            if (this.isH265) {
                this.readH265Unit(type, data.subarray(1), offset);
            } else {
                this.readH264Unit(type, data, offset);
            }
        } catch (e) {
            // The stream can be damaged, and a cut file ends in the middle of a unit.
        }
    }

    readH264Unit(type, data, offset) {
        switch (type) {
            case 1:
            case 5:
                this.readH264Slice(type === 5, new VideoBitReader(data), offset);
                break;
            case 6:
                this.readMessages(data);
                break;
            case 7:
                this.addSequence(nalReadH264Sequence(data));
                break;
            case 8: {
                const reader = new VideoBitReader(data), id = reader.unsigned();
                this.pictureSets.set(id, { sequence: reader.unsigned() });
                break;
            }
            case 15:
            case 20:
                this.hasSecondView = true;
                break;
        }
    }

    readH265Unit(type, data, offset) {
        if (type < 10 || type >= 16 && type < 22) {
            const reader = new VideoBitReader(data), isFirst = reader.flag();
            if (!isFirst) {
                return;
            }
            if (type >= 16) {
                reader.skip(1);
            }
            const pictureSet = this.pictureSets.get(reader.unsigned());
            reader.skip(pictureSet ? pictureSet.extraBits : 0);
            const letter = pictureSet ? [ "B", "P", "I" ][reader.unsigned()] || "?" : "?", isStart = type >= 16;
            this.frameCount++;
            this.addPicture(letter, offset, isStart, { start: isStart ? [ "a clean break", "a clean break", "a clean break", "an IDR picture", "an IDR picture", "a CRA picture" ][type - 16] : "" });
        } else if (type === 33) {
            this.addSequence(nalReadH265Sequence(data));
        } else if (type === 34) {
            const reader = new VideoBitReader(data), id = reader.unsigned(), sequence = reader.unsigned();
            reader.skip(2);
            this.pictureSets.set(id, { sequence, extraBits: reader.read(3) });
        } else if (type === 39) {
            this.readMessages(data);
        } else if (type === 62) {
            this.hasDolbyVision = true;
        }
    }

    addSequence(sequence) {
        this.sequence = this.sequence || sequence;
        this.sequences.set(sequence.id, sequence);
        this.sizes.add(sequence.width + " × " + sequence.height);
    }

    readH264Slice(isIdr, reader, offset) {
        if (reader.unsigned() !== 0) {
            return;
        }
        const type = [ "P", "B", "I", "S", "S" ][reader.unsigned() % 5], pictureSet = this.pictureSets.get(reader.unsigned());
        const sequence = pictureSet && this.sequences.get(pictureSet.sequence) || this.sequence;
        const previous = this.previousField;
        this.previousField = null;
        if (sequence) {
            reader.skip(sequence.hasSeparatePlanes ? 2 : 0);
            const number = reader.read(sequence.frameNumberBits), isField = !sequence.isFrameOnly && reader.flag();
            if (isField) {
                const isBottom = reader.flag();
                if (previous && previous.number === number && previous.isBottom !== isBottom) {
                    // The second half of the same picture
                    this.fieldPairCount++;
                    return;
                }
                this.previousField = { number, isBottom };
            } else {
                this.frameCount++;
            }
        }
        const isStart = isIdr || this.isRecoveryPoint || type === "I";
        this.addPicture(type, offset, isStart, { start: isIdr ? "an IDR picture" : this.isRecoveryPoint ? "a recovery point" : "" });
        this.isRecoveryPoint = false;
    }

    // Supplemental information (SEI)
    readMessages(data) {
        let position = 0;
        const readNumber = () => {
            let value = 0;
            while (data[position] === 0xFF) {
                value += 255;
                position++;
            }
            return value + data[position++];
        };
        while (position + 2 < data.length) {
            const type = readNumber(), size = readNumber(), message = data.subarray(position, position + size);
            position += size;
            if (!(position <= data.length)) {
                break;
            }
            this.readMessage(type, message);
        }
    }

    readMessage(type, data) {
        const view = new DataReader(data);
        if (type === 4 && data[0] === 0xB5) {
            if (view.matches(3, "GA94") && data[7] === 3) {
                this.captions = "ATSC";
            } else if (data[1] === 0 && data[2] === 0x3C) {
                this.messages.set("Dynamic HDR metadata", "Yes (HDR10+)");
            }
        } else if (type === 5 && data.length > 16) {
            const id = Array.from(data.subarray(0, 16), (value) => value.toString(16).toUpperCase().padStart(2, "0")).join("");
            if (id === NAL_MDPM_ID && view.matches(16, "MDPM")) {
                this.camera = this.camera || new CameraMetadata();
                this.camera.read(data.subarray(20));
            } else if (id !== NAL_MDPM_ID) {
                this.addUserText(data.subarray(16));
            }
        } else if (type === 6 && !this.isH265) {
            this.isRecoveryPoint = true;
        } else if (type === 45) {
            const reader = new VideoBitReader(data);
            reader.unsigned();
            if (!reader.flag()) {
                this.messages.set("3D frame packing", describeEnum(reader.read(7), H264_FRAME_PACKING));
            }
        } else if (type === 137 && data.length >= 24) {
            const point = (offset) => formatNumber(view.ushortBeAt(offset) / 50000) + ", " + formatNumber(view.ushortBeAt(offset + 2) / 50000);
            this.messages.set("Mastering display", "Green " + point(0) + "; blue " + point(4) + "; red " + point(8) + "; white " + point(12) + "; from " + formatNumber(view.uintBeAt(20) / 10000) + " to " + formatNumber(view.uintBeAt(16) / 10000) + " cd/m²");
        } else if (type === 144 && data.length >= 4) {
            this.messages.set("Light level", "Up to " + view.ushortBeAt(0) + " cd/m² (average of a picture up to " + view.ushortBeAt(2) + ")");
        }
    }

    get frameRate() {
        return this.sequence ? this.sequence.frameRate : 0;
    }

    get isInterlaced() {
        return this.sequence !== null && (this.sequence.isInterlaced || !this.isH265 && !this.sequence.isFrameOnly);
    }

    getSummary() {
        const { sequence } = this, name = this.isH265 ? "H.265" : "H.264";
        if (!sequence) {
            return name;
        }
        const { width, height, pixelRatio } = sequence, parts = [ name, width + " × " + height ];
        if (pixelRatio && pixelRatio[0] !== pixelRatio[1]) {
            parts.push("shown as " + Math.round(width * pixelRatio[0] / pixelRatio[1]) + " × " + height);
        }
        if (sequence.frameRate > 0) {
            parts.push(formatNumber(sequence.frameRate, 3) + " fps");
        }
        if (this.isInterlaced) {
            parts.push("interlaced");
        }
        return parts.join(", ");
    }

    describe(node, isPartial) {
        const { sequence } = this, atLeast = isPartial ? "At least " : "";
        if (sequence) {
            const child = node.add("Sequence parameters"), { profile, colors, pixelRatio } = sequence;
            const isConstrained = !this.isH265 && (sequence.constraints & 0x40) !== 0 && profile === 66;
            child.add("Profile", (isConstrained ? "Constrained " : "") + describeEnum(profile, this.isH265 ? H265_PROFILES : H264_PROFILES));
            child.add("Level", formatNumber(sequence.level, 1) + (sequence.isHighTier ? " (High tier)" : ""));
            child.add("Size", sequence.width + " × " + sequence.height);
            if (sequence.codedWidth !== sequence.width || sequence.codedHeight !== sequence.height) {
                child.add("Size before cropping", sequence.codedWidth + " × " + sequence.codedHeight);
            }
            if (this.sizes.size > 1) {
                child.add("All sizes", [ ...this.sizes ].join(", "));
            }
            child.add("Color components", describeEnum(sequence.chroma, VIDEO_CHROMA_FORMATS));
            child.add("Bits per component", sequence.bitDepth);
            if (pixelRatio) {
                child.add("Pixel aspect ratio", pixelRatio.join(":"));
            }
            if (sequence.frameRate > 0) {
                child.add("Frame rate", formatNumber(sequence.frameRate, 3) + " fps" + (sequence.isFixedRate ? "" : " (can vary)"));
            }
            child.add("Interlaced", this.isInterlaced ? "Yes" : "No");
            if (sequence.referenceCount !== undefined) {
                child.add("Reference pictures", "Up to " + sequence.referenceCount);
            }
            if (sequence.videoFormat !== undefined) {
                child.add("Video format", describeEnum(sequence.videoFormat, VIDEO_FORMATS));
                child.add("Range of values", sequence.isFullRange ? "Full" : "Limited");
            }
            if (colors) {
                child.add("Color primaries", describeEnum(colors[0], VIDEO_PRIMARIES));
                child.add("Transfer characteristics", describeEnum(colors[1], VIDEO_TRANSFERS));
                child.add("Color matrix", describeEnum(colors[2], VIDEO_MATRICES));
            }
        }
        if (this.hasSecondView) {
            node.add("3D", "This has data for a second view");
        }
        if (this.hasDolbyVision) {
            node.add("Dolby Vision", "Yes");
        }
        this.messages.forEach((value, name) => node.add(name, value));
        if (this.camera) {
            this.camera.describe(node);
        }
        this.describeUserData(node);
        this.describePictures(node, atLeast, this.isH265 || this.fieldPairCount === 0 ? [] : [ [ "Stored as whole frames", this.frameCount ], [ "Stored as separate fields", this.fieldPairCount ] ]);
    }
}

function nalRemoveEscapes(bytes) {
    const result = new Uint8Array(bytes.length);
    let size = 0, zeros = 0;
    for (const value of bytes) {
        if (zeros >= 2 && value === 3) {
            zeros = 0;
            continue;
        }
        zeros = value === 0 ? zeros + 1 : 0;
        result[size++] = value;
    }
    return result.subarray(0, size);
}

function nalReadH264Sequence(data) {
    const profile = data[0], constraints = data[1], levelCode = data[2], reader = new VideoBitReader(data, 3), id = reader.unsigned();
    const result = { id, profile, constraints, level: levelCode === 11 && constraints & 0x10 && profile < 100 ? 1 : levelCode / 10, chroma: 1, bitDepth: 8, hasSeparatePlanes: false, frameRate: 0 };
    if (H264_HIGH_PROFILES.includes(profile)) {
        result.chroma = reader.unsigned();
        result.hasSeparatePlanes = result.chroma === 3 && reader.flag();
        result.bitDepth = 8 + reader.unsigned();
        reader.unsigned();
        reader.skip(1);
        if (reader.flag()) {
            for (let i = 0; i < (result.chroma === 3 ? 12 : 8); i++) {
                if (reader.flag()) {
                    for (let j = 0, last = 8, next = 8; j < (i < 6 ? 16 : 64) && next !== 0; j++) {
                        next = (last + reader.signed()) & 0xFF;
                        last = next || last;
                    }
                }
            }
        }
    }
    result.frameNumberBits = 4 + reader.unsigned();
    const orderType = reader.unsigned();
    if (orderType === 0) {
        reader.unsigned();
    } else if (orderType === 1) {
        reader.skip(1);
        reader.signed();
        reader.signed();
        for (let count = reader.unsigned(); count > 0; count--) {
            reader.signed();
        }
    }
    result.referenceCount = reader.unsigned();
    reader.skip(1);
    result.codedWidth = (reader.unsigned() + 1) * 16;
    const heightUnits = reader.unsigned() + 1;
    result.isFrameOnly = reader.flag();
    result.codedHeight = heightUnits * (result.isFrameOnly ? 16 : 32);
    reader.skip(result.isFrameOnly ? 1 : 2);
    nalReadCropping(result, reader, result.isFrameOnly ? 1 : 2);
    if (reader.flag()) {
        try {
            nalReadDisplayInfo(result, reader);
            if (reader.flag()) {
                nalReadTiming(result, reader, 2);
                result.isFixedRate = reader.flag();
            }
        } catch (e) {
            // This part isn't essential.
        }
    }
    return result;
}

function nalReadCropping(result, reader, lines) {
    const [ left, right, top, bottom ] = reader.flag() ? [ 0, 0, 0, 0 ].map(() => reader.unsigned()) : [ 0, 0, 0, 0 ];
    const unitX = result.chroma === 1 || result.chroma === 2 ? 2 : 1, unitY = (result.chroma === 1 ? 2 : 1) * lines;
    result.width = result.codedWidth - (left + right) * unitX;
    result.height = result.codedHeight - (top + bottom) * unitY;
    if (!(result.width > 0 && result.height > 0 && result.width <= 65536 && result.height <= 65536)) {
        throw new Error("Invalid size of the video.");
    }
}

function nalReadDisplayInfo(result, reader) {
    if (reader.flag()) {
        const code = reader.read(8), ratio = code === 255 ? [ reader.read(16), reader.read(16) ] : VIDEO_PIXEL_RATIOS[code];
        result.pixelRatio = ratio && ratio[0] > 0 && ratio[1] > 0 ? ratio : null;
    }
    if (reader.flag()) {
        reader.skip(1);
    }
    if (reader.flag()) {
        result.videoFormat = reader.read(3);
        result.isFullRange = reader.flag();
        result.colors = reader.flag() ? [ reader.read(8), reader.read(8), reader.read(8) ] : null;
    }
    if (reader.flag()) {
        reader.unsigned();
        reader.unsigned();
    }
}

function nalReadTiming(result, reader, fields) {
    const units = reader.read(32), scale = reader.read(32);
    result.frameRate = units > 0 && scale > 0 ? scale / units / fields : 0;
}

function nalReadH265Sequence(data) {
    const reader = new VideoBitReader(data), result = { frameRate: 0, isFixedRate: true };
    reader.skip(4);
    const layers = reader.read(3);
    reader.skip(3);
    result.isHighTier = reader.flag();
    result.profile = reader.read(5);
    reader.skip(32);
    const isProgressive = reader.flag();
    result.isInterlaced = reader.flag() && !isProgressive;
    reader.skip(46);
    result.level = reader.read(8) / 30;
    const parts = Array.from({ length: layers }, () => [ reader.flag(), reader.flag() ]);
    reader.skip(layers > 0 ? (8 - layers) * 2 : 0);
    parts.forEach(([ hasProfile, hasLevel ]) => reader.skip((hasProfile ? 88 : 0) + (hasLevel ? 8 : 0)));
    result.id = reader.unsigned();
    result.chroma = reader.unsigned();
    if (result.chroma === 3) {
        reader.skip(1);
    }
    result.codedWidth = reader.unsigned();
    result.codedHeight = reader.unsigned();
    nalReadCropping(result, reader, 1);
    result.bitDepth = 8 + reader.unsigned();
    try {
        nalReadH265Rest(result, reader, layers);
    } catch (e) {
        // This part isn't essential.
    }
    return result;
}

// Skips everything that comes before the frame rate and colors.
function nalReadH265Rest(result, reader, layers) {
    reader.unsigned();
    const orderBits = reader.unsigned() + 4;
    for (let i = reader.flag() ? 0 : layers; i <= layers; i++) {
        reader.unsigned();
        reader.unsigned();
        reader.unsigned();
    }
    for (let i = 0; i < 6; i++) {
        reader.unsigned();
    }
    if (reader.flag() && reader.flag()) {
        for (let size = 0; size < 4; size++) {
            for (let i = 0; i < 6; i += size === 3 ? 3 : 1) {
                if (!reader.flag()) {
                    reader.unsigned();
                    continue;
                }
                for (let j = Math.min(64, 16 << size * 2) + (size > 1 ? 1 : 0); j > 0; j--) {
                    reader.signed();
                }
            }
        }
    }
    reader.skip(2);
    if (reader.flag()) {
        reader.skip(8);
        reader.unsigned();
        reader.unsigned();
        reader.skip(1);
    }
    const setCount = reader.unsigned();
    if (setCount > 64) {
        throw new Error("Invalid number in the video.");
    }
    // The sets of reference pictures, each as the differences of their positions. A set can be based on the one before it.
    let negative = [], positive = [];
    for (let i = 0; i < setCount; i++) {
        if (i > 0 && reader.flag()) {
            const isNegative = reader.flag(), change = (reader.unsigned() + 1) * (isNegative ? -1 : 1);
            const differences = [ ...negative, ...positive, 0 ].map((value) => ({ value: value + change, isUsed: reader.flag() || reader.flag() }));
            const kept = differences.filter(({ isUsed }) => isUsed).map(({ value }) => value);
            negative = kept.filter((value) => value < 0).sort((a, b) => b - a);
            positive = kept.filter((value) => value > 0).sort((a, b) => a - b);
        } else {
            const counts = [ reader.unsigned(), reader.unsigned() ];
            if (counts[0] > 16 || counts[1] > 16) {
                throw new Error("Invalid number in the video.");
            }
            [ negative, positive ] = counts.map((count, sign) => {
                let value = 0;
                return Array.from({ length: count }, () => {
                    value += (reader.unsigned() + 1) * (sign === 0 ? -1 : 1);
                    reader.skip(1);
                    return value;
                });
            });
        }
    }
    if (reader.flag()) {
        reader.skip(reader.unsigned() * (orderBits + 1));
    }
    reader.skip(2);
    if (reader.flag()) {
        nalReadDisplayInfo(result, reader);
        reader.skip(3);
        if (reader.flag()) {
            for (let i = 0; i < 4; i++) {
                reader.unsigned();
            }
        }
        if (reader.flag()) {
            nalReadTiming(result, reader, 1);
        }
    }
}

/*
 What camcorders store with each picture: the date, the settings of the camera, and the location. This is called MDPM
 (modified digital video pack metadata), and consists of numbered entries of four bytes. It isn't publicly documented,
 and most of this is known from ExifTool.
 */
const CAMERA_MAKERS = { 0x0103: "Panasonic", 0x0108: "Sony", 0x1011: "Canon", 0x1104: "JVC" };
const CAMERA_MODES = [ "Program", "Gain priority", "Shutter priority", "Aperture priority", "Manual" ];
const CAMERA_PROGRAMS = [ "Not defined", "Manual", "Program", "Aperture priority", "Shutter priority", "Creative (slow speed)", "Action (high speed)", "Portrait", "Landscape" ];
const CAMERA_SCENES = [ "Standard", "Landscape", "Portrait", "Night" ];
const CAMERA_DIRECTIONS = { M: "magnetic north", T: "true north" };
const CAMERA_SPEEDS = { K: "km/h", M: "mph", N: "knots" };

class CameraMetadata {

    constructor() {
        this.entries = null;
        this.firstDate = "";
        this.lastDate = "";
        this.count = 0;
    }

    read(data) {
        const entries = new Map();
        for (let i = 0; i < data[0] && i * 5 + 6 <= data.length; i++) {
            entries.set(data[i * 5 + 1], data.slice(i * 5 + 2, i * 5 + 6));
        }
        this.count++;
        this.entries = this.entries || entries;
        const date = this.readDate(entries);
        if (date) {
            this.firstDate = this.firstDate || date;
            this.lastDate = date;
        }
    }

    readDate(entries) {
        const first = entries.get(0x18), second = entries.get(0x19);
        if (!first || !second || first[0] === 0xFF && first[1] === 0xFF) {
            return "";
        }
        const [ zone, century, year, month ] = first, digits = (value) => value.toString(16).padStart(2, "0");
        const text = digits(century) + digits(year) + "-" + digits(month) + "-" + digits(second[0]) + " " + [ ...second.subarray(1) ].map(digits).join(":");
        return /^[\d: -]+$/.test(text) ? text + (zone & 0x80 ? "" : " " + (zone & 0x20 ? "-" : "+") + String(zone >> 1 & 15).padStart(2, "0") + ":" + (zone & 1 ? "30" : "00") + (zone & 0x40 ? " (daylight saving time)" : "")) : "";
    }

    // Joins the entries starting with the given one. The text ends at the first zero.
    getText(first, count) {
        return decodeString(videoJoin(Array.from({ length: count }, (value, i) => this.entries.get(first + i) || new Uint8Array(0)))).trim();
    }

    getRatio(id, isSigned) {
        const data = this.entries.get(id);
        if (!data) {
            return NaN;
        }
        const reader = new DataReader(data), top = isSigned ? reader.shortBeAt(0) : reader.ushortBeAt(0), bottom = isSigned ? reader.shortBeAt(2) : reader.ushortBeAt(2);
        return bottom === 0 ? NaN : top / bottom;
    }

    getNumber(id) {
        const data = this.entries.get(id);
        return data ? new DataReader(data).uintBeAt(0) : -1;
    }

    get maker() {
        const data = this.entries.get(0xE0);
        return data ? CAMERA_MAKERS[data[0] << 8 | data[1]] || "" : "";
    }

    get model() {
        const model = this.maker === "Sony" ? this.getText(0xE4, 3) : "";
        return /^[ -~]+$/.test(model) ? model : "";
    }

    get name() {
        return [ this.maker, this.model ].filter((part) => part).join(" ");
    }

    describe(parent) {
        const node = parent.add("Camera metadata"), { entries } = this;
        const add = (name, value) => {
            if (value !== "" && value !== undefined && value !== null) {
                node.add(name, value);
            }
        };
        const addRatio = (name, id, format, isSigned) => {
            const value = this.getRatio(id, isSigned);
            add(name, isNaN(value) ? "" : format(value));
        };
        const exposure = (value) => value > 0 ? (value < 0.3 ? "1/" + formatNumber(1 / value, 0) : formatNumber(value, 2)) + " s" : "";
        const enumerated = (name, id, names) => add(name, entries.has(id) ? describeEnum(this.getNumber(id), names) : "");

        add("Camera make", this.maker);
        add("Camera model", this.model);
        add("Recorded", this.firstDate);
        add("Date of the last picture", this.lastDate !== this.firstDate ? this.lastDate : "");
        const time = entries.get(0x13);
        if (time) {
            const text = [ ...time ].reverse().map((value) => value.toString(16).padStart(2, "0")).join(":");
            add("Time code", /^[\d:]+$/.test(text) ? text : "");
        }
        const shutter = entries.get(0x7F);
        if (shutter) {
            const value = (shutter[3] & 0x7F) << 8 | shutter[2];
            add("Shutter speed", value === 0x7FFF ? "" : exposure(value / 28125));
        }
        const settings = entries.get(0x70);
        if (settings) {
            const [ aperture, gain, balance, focus ] = settings;
            add("Aperture", aperture === 0xFF ? "Automatic" : aperture === 0xFE ? "Closed" : "f/" + formatNumber(2 ** ((aperture & 0x3F) / 8), 1));
            add("Gain", (gain & 15) === 15 ? "" : ((gain & 15) - 1) * 3 + " dB");
            add("Exposure mode", gain >> 4 === 15 ? "" : describeEnum(gain >> 4, CAMERA_MODES));
            add("White balance", balance >> 5 === 7 ? "" : describeEnum(balance >> 5, [ "Automatic", "Hold", "One push", "Daylight" ]));
            add("Focus", focus === 0xFF ? "" : focus & 0x80 ? "Manual" : "Automatic");
        }
        const other = entries.get(0x71);
        if (other && other[1] !== 0xFF) {
            add("Image stabilization", (other[1] === 0x3F || other[1] !== 0xBF && other[1] & 0x10 ? "On" : "Off") + " (" + toHex(other[1], 2) + ")");
        }
        addRatio("Exposure time", 0xA0, exposure);
        addRatio("F-number", 0xA1, (value) => value > 0 ? "f/" + formatNumber(value, 1) : "");
        enumerated("Exposure program", 0xA2, CAMERA_PROGRAMS);
        addRatio("Brightness", 0xA3, (value) => formatNumber(value, 2) + " EV", true);
        addRatio("Exposure compensation", 0xA4, (value) => formatNumber(value, 2) + " EV", true);
        addRatio("Largest aperture", 0xA5, (value) => "f/" + formatNumber(2 ** (value / 2), 1));
        add("Flash", entries.has(0xA6) ? (this.getNumber(0xA6) & 1 ? "Fired" : "Not fired") : "");
        enumerated("Custom processing", 0xA7, [ "No", "Yes" ]);
        enumerated("White balance setting", 0xA8, [ "Automatic", "Manual" ]);
        addRatio("Focal length (35 mm equivalent)", 0xA9, (value) => value > 0 ? formatNumber(value, 1) + " mm" : "");
        enumerated("Scene type", 0xAA, CAMERA_SCENES);
        this.describeLocation(add, addRatio);

        const known = [ [ 0x13, 0x13 ], [ 0x18, 0x19 ], [ 0x70, 0x71 ], [ 0x7F, 0x7F ], [ 0xA0, 0xAA ], [ 0xB0, 0xC8 ], [ 0xCA, 0xCC ], [ 0xE0, 0xE0 ] ].concat(this.model ? [ [ 0xE4, 0xE6 ] ] : []);
        const unknown = [ ...entries ].filter(([ id ]) => !known.some(([ first, last ]) => id >= first && id <= last));
        if (unknown.length > 0) {
            const child = node.add("Unknown entries", unknown.length);
            unknown.forEach(([ id, data ]) => child.add(toHex(id, 2), formatHexBytes(data)));
        }
        node.add("Repeated", this.count + (this.count === 1 ? " time" : " times"));
    }

    describeLocation(add, addRatio) {
        const position = (id) => {
            const [ degrees, minutes, seconds ] = [ 0, 1, 2 ].map((i) => this.getRatio(id + i));
            return isNaN(degrees) ? NaN : degrees + (minutes || 0) / 60 + (seconds || 0) / 3600;
        };
        const latitude = position(0xB2), longitude = position(0xB6);
        if (!isNaN(latitude) && !isNaN(longitude)) {
            add("Location", formatNumber(latitude, 6) + "° " + this.getText(0xB1, 1) + ", " + formatNumber(longitude, 6) + "° " + this.getText(0xB5, 1));
            addRatio("Altitude", 0xBA, (value) => formatNumber(value, 1) + " m " + (this.getNumber(0xB9) > 0 ? "below" : "above") + " sea level");
        }
        const time = [ 0xBB, 0xBC, 0xBD ].map((id) => this.getRatio(id)), date = this.getText(0xCA, 3);
        if (!time.some(isNaN)) {
            add("GPS time", (date ? date.replace(/:/g, "-") + " " : "") + time.map((value) => String(Math.floor(value)).padStart(2, "0")).join(":") + " UTC");
        }
        const status = this.getText(0xBE, 1);
        add("GPS status", { A: "Active", V: "No signal" }[status]);
        addRatio("GPS precision (DOP)", 0xC0, (value) => formatNumber(value, 1));
        addRatio("Speed", 0xC2, (value) => formatNumber(value, 1) + " " + (CAMERA_SPEEDS[this.getText(0xC1, 1)] || ""));
        addRatio("Direction of movement", 0xC4, (value) => formatNumber(value, 1) + "° from " + (CAMERA_DIRECTIONS[this.getText(0xC3, 1)] || "north"));
        addRatio("Direction of the camera", 0xC6, (value) => formatNumber(value, 1) + "° from " + (CAMERA_DIRECTIONS[this.getText(0xC5, 1)] || "north"));
        add("Map datum", this.getText(0xC7, 2));
    }
}
