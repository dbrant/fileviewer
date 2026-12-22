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

const CINE_COMPRESSION_NAMES = { 0: "None", 1: "JPEG", 2: "None, raw samples" };
const CINE_PIXEL_FORMAT_NAMES = { 0: "Uncompressed", 256: "Packed, 10 bits per sample", 1024: "Packed, 12 bits per sample" };

const CINE_BLOCK_NAMES = {
    1000: "Analog and digital signals", 1001: "Times and exposures of all recorded images", 1002: "Times of the images", 1003: "Exposures of the images",
    1004: "Range data", 1005: "Digital signals", 1006: "Analog signals", 1007: "Time codes"
};

const CINE_CFA_NAMES = { 0: "None (monochrome)", 1: "VRI (GBRG/RGGB)", 2: "VRI V6 (BGGR/GRBG)", 3: "Bayer (GB/RG)", 4: "Bayer, flipped (RG/GB)" };
const CINE_CFA_GRAY_NAMES = { 8: "top left", 4: "top right", 2: "bottom left", 1: "bottom right" };

// The channel (red, green, blue) of each pixel of a filter pattern, from the top left of the image
const CINE_PATTERNS = {
    1: { width: 4, filters: [ 1, 2, 0, 1, 0, 1, 1, 2 ] },
    2: { width: 4, filters: [ 2, 1, 1, 0, 1, 0, 2, 1 ] },
    3: { width: 2, filters: [ 1, 2, 0, 1 ] },
    4: { width: 2, filters: [ 0, 1, 1, 2 ] }
};

const CINE_HEADER_SIZE = 44;
const CINE_MAX_PIXELS = 1 << 28;
const CINE_MAX_ANNOTATION_SIZE = 1 << 24;

// Frames per second, unless the file has a suitable playback rate
const CINE_DEFAULT_PLAYBACK_RATE = 25;

// Offsets in the SETUP structure
const CINE_SETUP_MARK = 0x8C;
const CINE_SETUP_LENGTH = 0x8E;
const CINE_SETUP_FRAME_RATE = 0x300;
const CINE_SETUP_CFA = 0x328;
const CINE_SETUP_WHITE_BALANCE = 0x354;
const CINE_SETUP_REAL_BPP = 0x380;
const CINE_SETUP_META_WHITE_BALANCE = 0x165C;
const CINE_SETUP_BLACK_LEVEL = 0x1664;
const CINE_SETUP_WHITE_LEVEL = 0x1668;
const CINE_SETUP_PLAYBACK_RATE = 0x1B40;
const CINE_SETUP_EXACT_FRAME_RATE = 0x28A0;

/*
 The fields of the SETUP structure: offset, type, name, and optionally how to describe the value,
 which is a function, a unit, or an object with names. The type is a number for a string of that
 length, and it's followed by the number of values if there are several.

 The structure has grown over time, and each file has only the fields that fit into the length that
 it gives. Fields that were replaced by a more precise one later are listed only if they're still
 useful for older files.
 */
const CINE_SETUP_FIELDS = (function() {
    const yes = () => "Yes";
    const microseconds = (value) => formatNumber(value / 1000, 3) + " µs";
    const rectangle = ([ left, top, right, bottom ]) => "(" + left + ", " + top + ") to (" + right + ", " + bottom + ")";
    const redAndBlue = (values) => "red " + formatNumber(values[0]) + ", blue " + formatNumber(values[1]);
    const serial = (value) => value + (value >= 0x58000 && value < 0x60000 ? " (" + (value - 0x58000) + " on the FireWire camera)" : "");
    return [
        [ "Camera", [
            [ 0x2790, 256, "Camera model" ],
            [ 0x2E7, "u32", "Camera serial number", serial ],
            [ 0x318, "u32", "Camera version" ],
            [ 0x31C, "u32", "Firmware version" ],
            [ 0x320, "u32", "Software version" ],
            [ 0x61C, "u32", "Sensor code" ],
            [ 0x28A8, "u32", "Sensor mode" ],
            [ 0x5FC, "u32*4", "Serial numbers of the camera heads" ],
            [ 0x618, "u32", "Serial number of the master camera" ],
            [ 0x2898, "u32", "Serial number of the magazine" ],
            [ 0x289C, "u32", "Serial number of the device that saved the file" ],
            [ 0x166C, 256, "Lens" ],
            [ 0x176C, "f32", "Lens aperture", (value) => "f/" + formatNumber(value, 2) ],
            [ 0x1770, "f32", "Lens focus distance", "m" ],
            [ 0x1774, "f32", "Lens focal length", "mm" ]
        ] ],
        [ "Recording", [
            [ 0x1B48, 256, "Name" ],
            [ 0x2580, 256, "Unique identifier" ],
            [ 0x2680, 256, "Created by" ],
            [ 0x2480, 256, "GPS information" ],
            [ 0x2E1, "u16", "Width" ],
            [ 0x2E3, "u16", "Height" ],
            [ 0x300, "u32", "Frame rate", "per second" ],
            [ 0x28A0, "f64", "Exact frame rate", "per second" ],
            [ 0x304, "u32", "Exposure", "µs" ],
            [ 0x620, "u32", "Exact exposure", microseconds ],
            [ 0x308, "u32", "Exposure of bright areas (EDR)", "µs" ],
            [ 0x624, "u32", "Exact exposure of bright areas (EDR)", microseconds ],
            [ 0x310, "u32", "Frame delay", "µs" ],
            [ 0x628, "u32", "Exact frame delay", microseconds ],
            [ 0x30C, "u32", "Frames after the trigger" ],
            [ 0x11, "u8", "Synchronization", { 0: "Internal", 1: "External", 2: "Locked to IRIG" } ],
            [ 0x324, "i32", "Time zone", (value) => formatNumber(value / 3600) + " hours" ],
            [ 0x2780, "u32", "Bits per sample when recorded" ],
            [ 0x380, "u32", "Bits per sample" ],
            [ 0x2784, "u16", "Bits per sample of the lowest intermediate format" ],
            [ 0x2786, "u16", "Quality of the lowest intermediate format" ],
            [ 0x614, "u32", "Decimation when sent to the memory" ],
            [ 0x2894, "f32", "Decimation when saved" ],
            [ 0x62C, "u32*2", "Position of the recorded image" ],
            [ 0x634, "u32*2", "Size of the recorded image" ],
            [ 0x2F0, "u32", "Automatic exposure", { 0: "Off", 1: "Locked at the trigger", 3: "Active after the trigger" } ],
            [ 0x33C, "u32", "Automatic exposure level" ],
            [ 0x340, "u32", "Automatic exposure speed" ],
            [ 0x344, "i32*4", "Automatic exposure area", rectangle ],
            [ 0x4DC, "i32", "Memory partitions" ],
            [ 0x4E0, "f32*64", "Memory used by the partitions", (values) => values.filter((value) => value !== 0).map((value) => formatNumber(value) + "%").join(", ") ],
            [ 0x418, "u32", "Steps in the frame rate profile" ],
            [ 0x41C, "i32*16", "Image numbers of the steps" ],
            [ 0x45C, "u32*16", "Frame rates of the steps" ],
            [ 0x49C, "u32*16", "Exposures of the steps (ns)" ],
            [ 0x1AF8, "u32*16", "Shapes of the steps (0 = flat, 1 = ramp)" ],
            [ 0x163C, "i32", "Trigger at the rising edge", yes ],
            [ 0x1640, "u32", "Trigger filter time", "µs" ],
            [ 0x1644, "i32", "Ready signal during the whole recording", yes ],
            [ 0x1648, "i32", "Shutter off", yes ],
            [ 0x410, "u32", "Time stamp in the image", { 0: "None", 1: "Absolute time", 3: "Time from the trigger" } ],
            [ 0x414, "u32", "Sound device", { 0: "None", 1: "Speaker", 2: "Sound board" } ],
            [ 0x1B38, "u8*8", "Time code of the trigger", cineFormatTimeCode ],
            [ 0x1B44, "f32", "Frame rate of the time code", "per second" ],
            [ 0x1B40, "f32", "Playback rate", "per second" ]
        ] ],
        [ "Continuous recording", [
            [ 0x1AD, "i32", "First image" ],
            [ 0x1B1, "u32", "Number of images" ],
            [ 0x1B5, "i16", "Quality" ],
            [ 0x1B7, "u16", "File type" ],
            [ 0x1B9, 65, "Path 1" ],
            [ 0x1FA, 65, "Path 2" ],
            [ 0x23B, 65, "Path 3" ],
            [ 0x27C, 65, "Path 4" ]
        ] ],
        [ "Signals", [
            [ 0x92, "u16", "Options" ],
            [ 0x94, "i16", "Digital channels" ],
            [ 0x96, "u8", "Samples per image" ],
            [ 0x97, "11*8", "Names of the digital channels" ],
            [ 0xF1, "i16", "Analog channels" ],
            [ 0xF4, "u8", "Analog board", { 0: "None", 1: "DSP system kit", 2: "DSP system kit with signal acquisition module", 3: "Data Translation DT9802", 4: "Data Translation DT3010" } ],
            [ 0xEF, "u16", "Analog options" ],
            [ 0xF5, "i16*8", "Options of the analog channels" ],
            [ 0x105, "f32*8", "Gains of the analog channels" ],
            [ 0x125, "6*8", "Units of the analog channels" ],
            [ 0x155, "11*8", "Names of the analog channels" ],
            [ 0x60C, "u32", "Range data code" ],
            [ 0x610, "u32", "Range data size per image", "bytes" ]
        ] ],
        [ "Color", [
            [ 0x328, "u32", "Color filter", cineDescribeFilter ],
            [ 0x314, "i32", "Display color", { 0: "No", 1: "Yes" } ],
            [ 0x165C, "i32", "White balance is not applied to the samples", yes ],
            [ 0x354, "f32*2", "White balance gains", redAndBlue ],
            [ 0x35C, "f32*2", "White balance gains, top right", redAndBlue ],
            [ 0x364, "f32*2", "White balance gains, bottom left", redAndBlue ],
            [ 0x36C, "f32*2", "White balance gains, bottom right", redAndBlue ],
            [ 0x378, "f32*2", "White balance gains for viewing", redAndBlue ],
            [ 0x2890, "u32", "White balance storage", (value) => describeFlags(value, { 1: "Gains", 2: "Temperature and compensation" }) ],
            [ 0x1C78, "f32", "White balance temperature", "K" ],
            [ 0x1C7C, "f32", "White balance color compensation" ],
            [ 0x1C54, "f32*9", "Calibration matrix" ],
            [ 0x1C80, 1024, "Calibration information" ],
            [ 0x2080, 1024, "Optical filter" ],
            [ 0x1664, "i32", "Black level" ],
            [ 0x1668, "i32", "White level" ]
        ] ],
        [ "Adjustments for viewing", [
            [ 0x32C, "i32", "Brightness (-100 to 100)" ],
            [ 0x330, "i32", "Contrast (-100 to 100)" ],
            [ 0x334, "i32", "Gamma (-100 to 100)" ],
            [ 0x2EB, "i32", "Saturation (-100 to 100)" ],
            [ 0x1660, "i32", "Hue", "°" ],
            [ 0x1778, "f32", "Exact offset" ],
            [ 0x177C, "f32", "Exact gain" ],
            [ 0x1788, "f32", "Exact gamma" ],
            [ 0x178C, "f32", "Gamma added for red" ],
            [ 0x1790, "f32", "Gamma added for blue" ],
            [ 0x1780, "f32", "Exact saturation" ],
            [ 0x1784, "f32", "Exact hue", "°" ],
            [ 0x17A4, "f32", "Chroma" ],
            [ 0x1794, "f32", "Flare" ],
            [ 0x1798, "f32*3", "Pedestals (red, green, blue)" ],
            [ 0x1C48, "f32*3", "Gains (red, green, blue)" ],
            [ 0x1AF4, "f32", "Gain for the conversion to 8 bits" ],
            [ 0x384, "u32", "Black for the conversion to 8 bits" ],
            [ 0x388, "u32", "White for the conversion to 8 bits" ],
            [ 0x2788, "f32", "Toe" ],
            [ 0x278C, "u32", "Logarithmic mode" ],
            [ 0x17A8, 256, "Tone curve" ],
            [ 0x18A8, "i32", "Points of the tone curve" ],
            [ 0x18AC, "f32*64", "Coordinates of the tone curve" ],
            [ 0x19AC, 256, "User matrix" ],
            [ 0x1AAC, "i32", "Matrices enabled", yes ],
            [ 0x1AB0, "f32*9", "Coefficients of the user matrix" ],
            [ 0x374, "i32", "Rotation", "° counterclockwise" ],
            [ 0x2F4, "i32", "Flipped horizontally", yes ],
            [ 0x2F8, "i32", "Flipped vertically", yes ],
            [ 0x2FC, "u32", "Grid", (value) => value === 2 ? "Crosshair" : value + " intervals" ],
            [ 0x1AD4, "i32", "Cropped", yes ],
            [ 0x1AD8, "i32*4", "Crop area", rectangle ],
            [ 0x1AE8, "i32", "Resampled", yes ],
            [ 0x1AEC, "u32*2", "Resampled size" ],
            [ 0x38C, "i32", "Filter" ],
            [ 0x390, "i32", "Filter parameter" ],
            [ 0x394, "i32", "Size of the user filter" ],
            [ 0x398, "i32", "Shift of the user filter" ],
            [ 0x39C, "i32", "Bias of the user filter" ],
            [ 0x3A0, "i32*25", "Coefficients of the user filter" ]
        ] ],
        [ "Calibration", [
            [ 0x404, "u32", "Software version for black" ],
            [ 0x408, "u32", "Software version for white" ],
            [ 0x40C, "u32", "Software version for gray" ],
            [ 0x5E0, "u32", "Calibrated on the current image", (value) => describeFlags(value, { 1: "Black", 2: "White", 4: "Gray" }) ],
            [ 0x5E4, "u32", "Width" ],
            [ 0x5E8, "u32", "Height" ],
            [ 0x5EC, "u32", "Frame rate", "per second" ],
            [ 0x5F0, "u32", "Exposure", microseconds ],
            [ 0x5F4, "u32", "Exposure of bright areas (EDR)", microseconds ],
            [ 0x5F8, "u32", "Sensor temperature" ]
        ] ]
    ];
})();

function parseCine(reader) {
    const results = new ResultNode("Cine structure");
    try {
        const video = new CineVideo(reader);
        video.describe(results);
        video.checkFormat();
        reader.setContent({
            type: "bitmap",
            pageLabel: "Frame",
            pageCount: video.frameCount,
            getPage: (i) => video.getFrame(i),
            getPageName: (i) => video.getFrameName(i),
            getDuration: () => 1000 / video.playbackRate,
            autoPlay: true
        });
    } catch (e) {
        reader.addWarning("Error while reading Cine: " + e);
    }
    return results;
}

function cineDescribeFilter(value) {
    const gray = Object.keys(CINE_CFA_GRAY_NAMES).filter((bit) => ((value >>> 28) & bit) !== 0).map((bit) => CINE_CFA_GRAY_NAMES[bit]);
    return describeEnum(value & 0xFFFFFF, CINE_CFA_NAMES) + (gray.length > 0 ? ", with monochrome sensors at the " + gray.join(", ") : "");
}

// A time code as defined by SMPTE 12M, with a decimal digit in each half of a byte
function cineFormatTimeCode(bytes) {
    const digits = (value, mask) => String((value & mask) >> 4) + (value & 15);
    return [ digits(bytes[3], 0x30), digits(bytes[2], 0x70), digits(bytes[1], 0x70), digits(bytes[0], 0x30) ].join(":")
        + ", user bits " + formatHexBytes(bytes.slice(4));
}

class CineVideo {

    constructor(reader) {
        this.reader = reader;
        this.compression = reader.ushortLeAt(4);
        this.version = reader.ushortLeAt(6);
        this.firstMovieImage = reader.intLeAt(8);
        this.totalImageCount = reader.uintLeAt(12);
        this.firstImage = reader.intLeAt(16);
        this.imageCount = reader.uintLeAt(20);
        this.imageHeaderOffset = reader.uintLeAt(24);
        this.setupOffset = reader.uintLeAt(28);
        this.tableOffset = reader.uintLeAt(32);

        this.readImageHeader();
        this.setupLength = 0;
        if (reader.matches(this.setupOffset + CINE_SETUP_MARK, "ST")) {
            this.setupLength = Math.min(reader.ushortLeAt(this.setupOffset + CINE_SETUP_LENGTH), reader.length() - this.setupOffset);
        }
        this.readBlocks();
        this.readColorSettings();

        this.frameRate = this.getSetup(CINE_SETUP_EXACT_FRAME_RATE, "f64") || this.getSetup(CINE_SETUP_FRAME_RATE, "u32") || this.getSetup(0, "u16") || 0;
        const rate = this.getSetup(CINE_SETUP_PLAYBACK_RATE, "f32");
        this.playbackRate = rate >= 1 && rate <= 120 ? rate : CINE_DEFAULT_PLAYBACK_RATE;

        // The positions of the frames have 32 bits in the first version of the format, and 64 bits
        // in the next.
        this.tableItemSize = this.version === 0 ? 4 : 8;
        const available = Math.max(0, Math.floor((reader.length() - this.tableOffset) / this.tableItemSize));
        this.frameCount = Math.min(this.imageCount, available);
    }

    // The image header is the one of a Windows bitmap.
    readImageHeader() {
        const { reader, imageHeaderOffset: offset } = this;
        this.width = reader.intLeAt(offset + 4);
        const height = reader.intLeAt(offset + 8);
        this.height = Math.abs(height);
        this.bitCount = reader.ushortLeAt(offset + 14);
        this.pixelFormat = reader.uintLeAt(offset + 16);
        this.usedLevels = reader.uintLeAt(offset + 36);
        this.isPacked = this.pixelFormat === 256;
        this.isBottomUp = height > 0 && !this.isPacked;
        this.planes = !this.isPacked && (this.bitCount === 24 || this.bitCount === 48) ? 3 : 1;
        this.sampleSize = this.bitCount / this.planes / 8;
    }

    // Returns a field of the SETUP structure, or undefined if the structure is too short for it.
    // The types are described at CINE_SETUP_FIELDS.
    getSetup(offset, type) {
        const { reader } = this;
        const [ itemType, count ] = String(type).split("*");
        const position = this.setupOffset + offset;
        const [ size, read ] = {
            u8: [ 1, (p) => reader.byteAt(p) ],
            u16: [ 2, (p) => reader.ushortLeAt(p) ],
            i16: [ 2, (p) => reader.shortLeAt(p) ],
            u32: [ 4, (p) => reader.uintLeAt(p) ],
            i32: [ 4, (p) => reader.intLeAt(p) ],
            f32: [ 4, (p) => reader.floatLeAt(p) ],
            f64: [ 8, (p) => reader.doubleLeAt(p) ]
        }[itemType] || [ Number(itemType), (p) => reader.getStringAt(p, Number(itemType)).trim() ];
        if (offset + size * (count || 1) > this.setupLength) {
            return undefined;
        }
        return count ? Array.from({ length: Number(count) }, (_, i) => read(position + i * size)) : read(position);
    }

    // Finds the blocks of additional data between the SETUP structure and the table of frames.
    readBlocks() {
        const { reader } = this;
        this.blocks = [];
        if (this.setupLength === 0) {
            return;
        }
        const end = Math.min(this.tableOffset, reader.length());
        let position = this.setupOffset + this.setupLength;
        while (position + 8 <= end && this.blocks.length < 1000) {
            const size = reader.uintLeAt(position);
            if (size < 8 || position + size > end) {
                break;
            }
            this.blocks.push({ type: reader.ushortLeAt(position + 4), position: position + 8, size: size - 8 });
            position += size;
        }

        // Where to find the time and exposure of a frame
        const locate = (type, itemSize, count, first, start) => {
            const block = this.blocks.find((item) => item.type === type && item.size >= count * itemSize);
            return block && { position: block.position + start * count, first, count };
        };
        const all = locate(1001, 12, this.totalImageCount, this.firstImage - this.firstMovieImage, 0);
        this.times = locate(1002, 8, this.imageCount, 0, 0) || all;
        this.exposures = locate(1003, 4, this.imageCount, 0, 0) || (all && { ...all, position: all.position + 8 * all.count });
    }

    readColorSettings() {
        this.quadrantGains = null;
        if (this.compression === 2 && this.planes === 1) {
            // Old files don't tell the pattern. Color cameras of that time had this one.
            const setting = this.getSetup(CINE_SETUP_CFA, "u32");
            const filter = setting === undefined ? 1 : setting;
            this.pattern = CINE_PATTERNS[filter & 0xFFFFFF];
            this.grayQuadrants = filter >>> 28;
            if (this.pattern && this.getSetup(CINE_SETUP_META_WHITE_BALANCE, "i32")) {
                this.quadrantGains = this.getSetup(CINE_SETUP_WHITE_BALANCE, "f32*8").map((gain) => gain > 0 && gain < 100 ? gain : 1);
            }
        }

        if (this.isPacked) {
            // These apply to the 12-bit linear values that the samples are converted to.
            this.depth = 12;
            this.black = 64;
            this.white = 4064;
            return;
        }
        this.depth = 8;
        if (this.sampleSize === 2) {
            const depth = this.getSetup(CINE_SETUP_REAL_BPP, "u32"), levelBits = Math.log2(this.usedLevels);
            this.depth = depth > 8 && depth <= 16 ? depth : levelBits > 8 && levelBits <= 16 && Number.isInteger(levelBits) ? levelBits : 16;
        }
        this.black = 0;
        this.white = (1 << this.depth) - 1;
        if (this.planes === 1) {
            const black = this.getSetup(CINE_SETUP_BLACK_LEVEL, "i32"), white = this.getSetup(CINE_SETUP_WHITE_LEVEL, "i32");
            if (black >= 0 && black < white && white <= this.white) {
                this.black = black;
                this.white = white;
            }
        }
    }

    checkFormat() {
        if (this.compression === 1) {
            throw new Error("Cine files with JPEG compression aren't supported.");
        }
        if (!this.isPacked && !(this.pixelFormat === 0 && [ 8, 16, 24, 48 ].includes(this.bitCount))) {
            throw new Error("Unsupported pixel format: " + describeEnum(this.pixelFormat, CINE_PIXEL_FORMAT_NAMES) + " with " + this.bitCount + " bits per pixel");
        }
        if (this.width < 1 || this.height < 1 || this.width * this.height > CINE_MAX_PIXELS) {
            throw new Error("This video has invalid dimensions.");
        }
        if (this.frameCount < this.imageCount) {
            this.reader.addWarning("The file is truncated.");
        }
        if (this.frameCount < 1) {
            throw new Error("The file has no frames.");
        }
        const lastOffset = this.getFrameOffset(this.frameCount - 1);
        if (this.frameCount === this.imageCount && lastOffset >= this.reader.length()) {
            this.reader.addWarning("The file is truncated. Some of the frames are missing.");
        }
    }

    describe(results) {
        const { reader } = this;
        results.add("Compression", describeEnum(this.compression, CINE_COMPRESSION_NAMES));
        results.add("Version", this.version);
        results.add("Recorded images", this.totalImageCount + ", starting from number " + this.firstMovieImage);
        results.add("Images in this file", this.imageCount + ", starting from number " + this.firstImage);
        results.add("Trigger time", this.describeTime(36));
        results.add("Frame rate", this.frameRate ? formatNumber(this.frameRate) + " per second" : "Unknown");
        if (this.frameRate) {
            results.add("Duration", formatDuration(this.imageCount / this.frameRate));
        }
        results.add("Playback speed here", formatNumber(this.playbackRate) + " frames per second");

        const offset = this.imageHeaderOffset;
        const header = results.add("Image header", reader.uintLeAt(offset) + " bytes");
        header.add("Width", this.width);
        header.add("Height", reader.intLeAt(offset + 8) + (this.isBottomUp ? " (bottom-up)" : " (top-down)"));
        header.add("Planes", reader.ushortLeAt(offset + 12));
        header.add("Bits per pixel", this.bitCount);
        header.add("Pixel format", describeEnum(this.pixelFormat, CINE_PIXEL_FORMAT_NAMES));
        header.add("Image size", reader.uintLeAt(offset + 20) + " bytes");
        header.add("Pixels per meter", reader.intLeAt(offset + 24) + " × " + reader.intLeAt(offset + 28));
        header.add("Used levels", reader.uintLeAt(offset + 32));
        header.add("Important levels", this.usedLevels);

        this.describeSetup(results);

        this.blocks.forEach((block) => {
            results.add(CINE_BLOCK_NAMES[block.type] || "Unknown data (" + block.type + ")", block.size + " bytes");
        });

        const frames = results.add("Frames", this.frameCount + (this.frameCount === this.imageCount ? "" : " (" + this.imageCount + " according to the header)"));
        addLimited(frames, this.frameCount, (i) => {
            const exposure = this.getExposure(i);
            frames.add("Frame " + (i + 1), this.getFrameName(i) + (exposure === null ? "" : ", exposure " + formatNumber(exposure * 1e6, 3) + " µs")
                + ", at offset " + this.getFrameOffset(i));
        });
    }

    describeSetup(results) {
        if (this.setupLength === 0) {
            results.add("Setup", "None");
            return;
        }
        const node = results.add("Setup", this.setupLength + " bytes (settings that are zero or empty are left out)");
        const comment = this.getSetup(0x63C, 4096) || this.getSetup(0x13, 121);
        if (comment) {
            node.add("Description", comment);
        }
        CINE_SETUP_FIELDS.forEach(([ groupName, fields ]) => {
            const group = new ResultNode(groupName);
            fields.forEach(([ offset, type, name, format ]) => {
                const value = this.getSetup(offset, type), values = [].concat(value);
                const isEnum = typeof format === "object";
                if (value === undefined || (!isEnum && values.every((item) => !item))) {
                    return;
                }
                const toText = (item) => typeof item === "number" ? formatNumber(item) : item;
                group.add(name, typeof format === "function" ? format(value) : isEnum ? describeEnum(value, format)
                    : values.map(toText).join(", ") + (format ? (format[0] === "°" ? "" : " ") + format : ""));
            });
            if (group.nodes.length > 0) {
                node.addResult(group);
            }
        });
    }

    // Times consist of 32 bits for the fraction, followed by the seconds since 1970. The lowest two
    // bits of the fraction are flags.
    describeTime(offset) {
        const fraction = this.reader.uintLeAt(offset), seconds = this.reader.uintLeAt(offset + 4);
        if (seconds === 0 || seconds === 0xFFFFFFFF) {
            return "Unknown";
        }
        return formatDate(seconds * 1000 + Math.floor(fraction / 0x100000000 * 1000))
            + (fraction & 1 ? "" : ", synchronized to IRIG") + (fraction & 2 ? ", event input open" : "");
    }

    getExposure(index) {
        const { exposures } = this;
        const item = exposures ? exposures.first + index : -1;
        return item >= 0 && item < exposures.count ? this.reader.uintLeAt(exposures.position + item * 4) / 0x100000000 : null;
    }

    // Returns the time of a frame relative to the trigger in seconds, or null.
    getTime(index) {
        const { reader, times } = this;
        const item = times ? times.first + index : -1;
        const triggerSeconds = reader.uintLeAt(40);
        if (item >= 0 && item < times.count && triggerSeconds !== 0 && triggerSeconds !== 0xFFFFFFFF) {
            const position = times.position + item * 8;
            return reader.uintLeAt(position + 4) - triggerSeconds + (reader.uintLeAt(position) - reader.uintLeAt(36)) / 0x100000000;
        }
        return this.frameRate ? (this.firstImage + index) / this.frameRate : null;
    }

    getFrameName(index) {
        const time = this.getTime(index);
        const text = "Image " + (this.firstImage + index);
        return time === null ? text : text + ", " + formatNumber(Math.abs(time) * 1000, 3) + " ms " + (time < 0 ? "before" : "after") + " the trigger";
    }

    getFrameOffset(index) {
        const position = this.tableOffset + index * this.tableItemSize;
        return this.tableItemSize === 4 ? this.reader.uintLeAt(position) : this.reader.ulongLeAt(position);
    }

    // Returns the samples of a frame, starting from the top row.
    readSamples(index) {
        const { reader, width, height, sampleSize } = this;
        const offset = this.getFrameOffset(index);
        // Each frame starts with an annotation, which gives its own size, and ends with the size of
        // the image.
        const annotationSize = offset + 8 <= reader.length() ? reader.uintLeAt(offset) : 0;
        if (annotationSize < 8 || annotationSize > CINE_MAX_ANNOTATION_SIZE || offset + annotationSize >= reader.length()) {
            throw new Error("The position of this frame is invalid, or the file is truncated.");
        }
        const imageSize = reader.uintLeAt(offset + annotationSize - 4);
        const rowLength = width * this.planes, position = offset + annotationSize;
        if (this.isPacked) {
            return cineUnpackSamples(reader.bytesAt(position, Math.ceil(width * height * 1.25)), width * height);
        }

        // Rows are padded to a multiple of 4 bytes only in some files.
        const paddedSize = Math.ceil(rowLength * sampleSize / 4) * 4;
        const rowSize = imageSize === paddedSize * height ? paddedSize : rowLength * sampleSize;
        const bytes = reader.bytesAt(position, rowSize * height);
        const samples = sampleSize === 1 ? new Uint8Array(rowLength * height) : new Uint16Array(rowLength * height);
        for (let y = 0; y < height; y++) {
            const start = (this.isBottomUp ? height - 1 - y : y) * rowSize;
            if (sampleSize === 1) {
                samples.set(bytes.subarray(start, start + rowLength), y * rowLength);
            } else {
                for (let i = y * rowLength, p = start, end = i + rowLength; i < end; i++, p += 2) {
                    samples[i] = bytes[p] | (bytes[p + 1] << 8);
                }
            }
        }
        return samples;
    }

    // Returns a table to convert samples to 8 bits. This uses single precision to get the same
    // results as other software.
    getLevels(gain) {
        this.levels = this.levels || new Map();
        if (!this.levels.has(gain)) {
            const { fround } = Math;
            const { black, white } = this;
            this.levels.set(gain, new Uint8Array(this.depth === 8 ? 256 : 65536).map((_, i) => {
                const value = i <= black ? 0 : fround(fround(fround((i - black) * gain) * 255) / (white - black));
                return value >= 255 ? 255 : Math.floor(fround(value + 0.5));
            }));
        }
        return this.levels.get(gain);
    }

    getFrame(index) {
        const { width, height } = this;
        const samples = this.readSamples(index);
        const image = new ImageData(width, height), output = image.data;
        const levels = this.getLevels(1);
        if (this.pattern) {
            this.convertMosaic(samples, output);
        } else if (this.planes === 3) {
            for (let i = 0, p = 0; p < output.length; i += 3, p += 4) {
                output[p] = levels[samples[i + 2]];
                output[p + 1] = levels[samples[i + 1]];
                output[p + 2] = levels[samples[i]];
                output[p + 3] = 255;
            }
        } else {
            for (let i = 0, p = 0; p < output.length; i++, p += 4) {
                output[p] = output[p + 1] = output[p + 2] = levels[samples[i]];
                output[p + 3] = 255;
            }
        }
        return image;
    }

    convertMosaic(samples, output) {
        const { width, height, pattern } = this;
        const row = new Int32Array(width * 3);
        const middle = Math.floor(width / 2);
        for (let y = 0; y < height; y++) {
            demosaicRow(samples, width, height, pattern.filters, pattern.width, y, row);
            // Each quadrant can come from a separate sensor.
            const quadrant = y >= Math.floor(height / 2) ? 2 : 0;
            this.convertMosaicRow(samples, row, y, 0, middle, quadrant, output);
            this.convertMosaicRow(samples, row, y, middle, width, quadrant + 1, output);
        }
    }

    convertMosaicRow(samples, row, y, start, end, quadrant, output) {
        const levels = this.getLevels(1), gains = this.quadrantGains;
        const isGray = (this.grayQuadrants & (8 >> quadrant)) !== 0;
        const redLevels = gains ? this.getLevels(gains[quadrant * 2]) : levels, blueLevels = gains ? this.getLevels(gains[quadrant * 2 + 1]) : levels;
        for (let x = start, p = (y * this.width + start) * 4; x < end; x++, p += 4) {
            if (isGray) {
                output[p] = output[p + 1] = output[p + 2] = levels[samples[p >> 2]];
            } else {
                output[p] = redLevels[row[x * 3]];
                output[p + 1] = levels[row[x * 3 + 1]];
                output[p + 2] = blueLevels[row[x * 3 + 2]];
            }
            output[p + 3] = 255;
        }
    }
}

// Unpacks 10-bit samples, which have a gamma curve applied, into 12-bit linear values.
const cineUnpackSamples = (function() {

    // The specification has a table with the linear values. These are the differences between them,
    // up to the last 9, which are all 4095.
    const STEPS = "3111111111111011111111111111110111111111111111011111111111111101111111111111111011111111111111101111111111111111011111111111111101"
        + "1111111111101111111111111111121111111112111111211112111211121112112112112112121121212112121212121212212122121221221221221222122212"
        + "2212222212222222122222222222222222222222322222223222223222322232223223223223223232322323232323232323323232332332332332333233323332"
        + "3333323333333323333333333333333333433333333433334333343334334333433434334343343434343434343434434344344344344344434443444434444443"
        + "4444444444444444444444444454444454444544454445445445445445454544545454545455454545545545545545554555455554555555455555555555555555"
        + "5555555565555556555565556555655655655656556565656565656565656656656566566656665666566665666666665666666666666667666666667666676666"
        + "7666766766766767667676767676767676767767677677677767776777677777677777777777677777877777777777877777877778777877877877877878787787"
        + "87878788787878878878878878887888878888878888888888888888888888888988888988889888988988988988989898898988";
    let table = null;

    return function(bytes, count) {
        if (!table) {
            table = new Uint16Array(1024).fill(4095);
            table[0] = 2;
            for (let i = 0; i < STEPS.length; i++) {
                table[i + 1] = table[i] + Number(STEPS[i]);
            }
        }
        const samples = new Uint16Array(count);
        // There are 4 samples in every 5 bytes.
        for (let i = 0; i < count; i++) {
            const p = i + (i >> 2);
            samples[i] = table[(((bytes[p] << 8) | bytes[p + 1]) >> (6 - (i & 3) * 2)) & 0x3FF];
        }
        return samples;
    };
})();
