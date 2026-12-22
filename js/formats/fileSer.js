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

const SER_COLOR_NAMES = {
    0: "Monochrome", 8: "Bayer pattern RGGB", 9: "Bayer pattern GRBG", 10: "Bayer pattern GBRG", 11: "Bayer pattern BGGR",
    16: "Bayer pattern CYYM", 17: "Bayer pattern YCMY", 18: "Bayer pattern YMCY", 19: "Bayer pattern MYYC", 100: "RGB", 101: "BGR"
};

// The channel of each pixel of the pattern: red, green, and blue, or cyan, yellow, and magenta
const SER_PATTERNS = {
    8: [ 0, 1, 1, 2 ], 9: [ 1, 0, 2, 1 ], 10: [ 1, 2, 0, 1 ], 11: [ 2, 1, 1, 0 ],
    16: [ 0, 1, 1, 2 ], 17: [ 1, 0, 2, 1 ], 18: [ 1, 2, 0, 1 ], 19: [ 2, 1, 1, 0 ]
};

const SER_HEADER_SIZE = 178;
const SER_MAX_PIXELS = 1 << 28;

// Used if the frames have no timestamps, in milliseconds
const SER_DEFAULT_DURATION = 40;
// Limits for videos that were recorded very fast, or as a time lapse
const SER_MIN_DURATION = 10;
const SER_MAX_DURATION = 1000;

function parseSer(reader) {
    const results = new ResultNode("SER structure");
    try {
        const video = new SerVideo(reader);
        video.describe(results);
        video.checkFormat();
        const interval = video.getAverageInterval();
        const duration = interval ? Math.max(SER_MIN_DURATION, Math.min(SER_MAX_DURATION, interval)) : SER_DEFAULT_DURATION;
        reader.setContent({
            type: "bitmap",
            pageLabel: "Frame",
            pageCount: video.frameCount,
            getPage: (i) => video.getFrame(i),
            getPageName: (i) => {
                const time = video.getTimestamp(i);
                return time === null ? "" : formatDate(time);
            },
            getDuration: () => duration,
            autoPlay: true
        });
    } catch (e) {
        reader.addWarning("Error while reading SER: " + e);
    }
    return results;
}

class SerVideo {

    constructor(reader) {
        this.reader = reader;
        this.colorId = reader.intLeAt(18);
        // The specification says that 1 means little-endian, but nearly all programs do the opposite.
        this.isLittleEndian = reader.intLeAt(22) === 0;
        this.width = reader.intLeAt(26);
        this.height = reader.intLeAt(30);
        this.depth = reader.intLeAt(34);
        this.declaredCount = reader.intLeAt(38);

        this.pattern = SER_PATTERNS[this.colorId];
        this.planes = this.colorId >= 100 ? 3 : 1;
        this.sampleSize = this.depth > 8 ? 2 : 1;
        this.frameSize = Math.max(0, this.width) * Math.max(0, this.height) * this.planes * this.sampleSize;

        // The number of frames can be wrong if the recording was interrupted.
        const available = this.frameSize > 0 ? Math.max(0, reader.length() - SER_HEADER_SIZE) / this.frameSize : 0;
        this.frameCount = this.declaredCount > 0 ? Math.min(this.declaredCount, Math.ceil(available)) : Math.floor(available);
        this.isTruncated = this.declaredCount > available;

        this.trailerOffset = SER_HEADER_SIZE + this.frameCount * this.frameSize;
        this.timestampCount = 0;
        if (this.frameSize > 0 && this.declaredCount > 0 && !this.isTruncated) {
            this.timestampCount = Math.min(this.frameCount, Math.floor((reader.length() - this.trailerOffset) / 8));
        }
    }

    // Returns a time in milliseconds since 1970, or null. They're stored as the number of tenths of
    // microseconds since the year 1. The meaning of the two highest bits is unknown.
    readTime(offset) {
        const ticks = this.reader.viewAt(offset, 8).getBigUint64(0, true) & 0x3FFFFFFFFFFFFFFFn;
        return ticks > 0n ? Number(ticks - 621355968000000000n) / 10000 : null;
    }

    getTimestamp(index) {
        return index < this.timestampCount ? this.readTime(this.trailerOffset + index * 8) : null;
    }

    getAverageInterval() {
        const last = this.timestampCount - 1;
        const start = this.getTimestamp(0), end = this.getTimestamp(last);
        return last > 0 && start !== null && end > start ? (end - start) / last : 0;
    }

    checkFormat() {
        if (!SER_COLOR_NAMES[this.colorId]) {
            throw new Error("Unsupported color format: " + this.colorId);
        }
        if (this.depth < 1 || this.depth > 16) {
            throw new Error("Unsupported number of bits per sample: " + this.depth);
        }
        if (this.width < 1 || this.height < 1 || this.width * this.height > SER_MAX_PIXELS) {
            throw new Error("This video has invalid dimensions.");
        }
        if (this.frameCount < 1) {
            throw new Error("The file has no frames.");
        }
        if (this.isTruncated) {
            this.reader.addWarning("The file is truncated. It has fewer frames than expected.");
        }
    }

    describe(results) {
        const { reader } = this;
        results.add("Camera series (LuID)", reader.intLeAt(14));
        results.add("Color format", describeEnum(this.colorId, SER_COLOR_NAMES));
        results.add("Byte order flag", reader.intLeAt(22) + (this.sampleSize === 2 ? " (interpreted as " + (this.isLittleEndian ? "little-endian)" : "big-endian)") : " (not relevant for 8-bit samples)"));
        results.add("Width", this.width);
        results.add("Height", this.height);
        results.add("Bits per sample", this.depth);
        results.add("Frames", this.frameCount + (this.frameCount === this.declaredCount ? "" : " (" + this.declaredCount + " according to the header)"));
        results.add("Frame size", this.frameSize + " bytes");
        [ [ "Observer", 42 ], [ "Instrument", 82 ], [ "Telescope", 122 ] ].forEach(([ name, offset ]) => {
            const text = reader.getStringAt(offset, 40).trim();
            if (text) {
                results.add(name, text);
            }
        });
        const localTime = this.readTime(162), utcTime = this.readTime(170);
        if (localTime !== null) {
            results.add("Start (local time)", formatDate(localTime).replace(" UTC", ""));
        }
        if (utcTime !== null) {
            results.add("Start", formatDate(utcTime));
        }

        if (this.timestampCount > 0) {
            const node = results.add("Timestamps", this.timestampCount);
            const interval = this.getAverageInterval();
            if (interval) {
                node.add("Duration", formatDuration(interval * (this.timestampCount - 1) / 1000));
                node.add("Average frame rate", formatNumber(1000 / interval, 3) + " per second");
            }
            const start = this.getTimestamp(0);
            addLimited(node, this.timestampCount, (i) => {
                const time = this.getTimestamp(i);
                node.add("Frame " + (i + 1), time === null ? "None" : formatDate(time) + (i > 0 && start !== null ? " (+" + formatNumber(time - start, 1) + " ms)" : ""));
            });
        } else {
            results.add("Timestamps", "None");
        }
    }

    // Returns the samples of a frame, and the value that stands for white.
    readSamples(index) {
        let bytes = this.reader.bytesAt(SER_HEADER_SIZE + index * this.frameSize, this.frameSize);
        if (bytes.length < this.frameSize) {
            const padded = new Uint8Array(this.frameSize);
            padded.set(bytes);
            bytes = padded;
        }
        if (this.sampleSize === 1) {
            return { samples: bytes, white: 255 };
        }
        const samples = new Uint16Array(this.frameSize / 2);
        const low = this.isLittleEndian ? 0 : 1, high = 1 - low;
        let highest = 0;
        for (let i = 0, p = 0; i < samples.length; i++, p += 2) {
            const value = bytes[p + low] | (bytes[p + high] << 8);
            samples[i] = value;
            if (value > highest) {
                highest = value;
            }
        }
        // Some programs align samples to the most significant bit, although they shouldn't.
        const white = (1 << this.depth) - 1;
        return { samples, white: highest > white ? 0xFFFF : white };
    }

    // Returns a table to convert samples to 8 bits.
    getLevels(white) {
        if (this.white !== white) {
            this.white = white;
            this.levels = new Uint8Array(white + 1).map((_, i) => Math.floor((i * 255 + (white >> 1)) / white));
        }
        return this.levels;
    }

    getFrame(index) {
        const { width, height } = this;
        const { samples, white } = this.readSamples(index);
        const levels = this.getLevels(white);
        const image = new ImageData(width, height), output = image.data;
        if (this.pattern) {
            this.convertMosaic(samples, levels, output);
        } else if (this.planes === 3) {
            const red = this.colorId === 100 ? 0 : 2, blue = 2 - red;
            for (let i = 0, p = 0; p < output.length; i += 3, p += 4) {
                output[p] = levels[samples[i + red]];
                output[p + 1] = levels[samples[i + 1]];
                output[p + 2] = levels[samples[i + blue]];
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

    convertMosaic(samples, levels, output) {
        const { width, height } = this;
        const isComplementary = this.colorId >= 16;
        const row = new Int32Array(width * 3);
        for (let y = 0, p = 0; y < height; y++) {
            demosaicRow(samples, width, height, this.pattern, 2, y, row);
            for (let i = 0; i < row.length; i += 3, p += 4) {
                let red = row[i], green = row[i + 1], blue = row[i + 2];
                if (isComplementary) {
                    // Each filter passes two primary colors: cyan is green and blue, yellow is
                    // red and green, and magenta is red and blue.
                    const cyan = red, yellow = green, magenta = blue;
                    red = Math.max(0, Math.min(levels.length - 1, (yellow + magenta - cyan) >> 1));
                    green = Math.max(0, Math.min(levels.length - 1, (yellow + cyan - magenta) >> 1));
                    blue = Math.max(0, Math.min(levels.length - 1, (cyan + magenta - yellow) >> 1));
                }
                output[p] = levels[red];
                output[p + 1] = levels[green];
                output[p + 2] = levels[blue];
                output[p + 3] = 255;
            }
        }
    }
}
