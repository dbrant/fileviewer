/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Recordings of security cameras by Dahua and others who sell them. Each frame has a header that starts with "DHAV",
 and a footer that starts with "dhav". The format isn't documented, so this is based on what others found out.
 */

const DAV_HEADER_SIZE = 24, DAV_FOOTER_SIZE = 8;

const DAV_FRAME_TYPES = { 0xF0: "Sound", 0xF1: "Data", 0xFB: "Watermark", 0xFC: "Video", 0xFD: "Video (key frame)", 0xFE: "Video (background)" };
const DAV_VIDEO_CODECS = { 1: "MPEG-4", 2: "H.264", 3: "Motion JPEG", 4: "H.264", 5: "Motion JPEG", 8: "H.264", 12: "H.265" };
const DAV_AUDIO_CODECS = { 7: "PCM, 8 bits", 8: "AMR", 10: "μ-law", 12: "PCM, 16 bits", 13: "IMA ADPCM", 14: "A-law", 16: "PCM, 16 bits", 22: "μ-law", 26: "AAC", 31: "MPEG layer II", 33: "MP3" };
const DAV_SAMPLE_RATES = [ 8000, 4000, 8000, 11025, 16000, 20000, 22050, 32000, 44100, 48000, 96000, 192000, 64000 ];
// Sizes of the fields between the header and the data, by type. The rest have 4 bytes.
const DAV_FIELD_SIZES = { 0x82: 8, 0x83: 4, 0x88: 8, 0x8C: 8, 0x91: 8, 0x92: 8, 0x93: 8, 0x95: 8, 0x9A: 8, 0x9B: 8, 0xB3: 8, 0xB4: 8 };

function parseDav(reader) {
    const results = new ResultNode("DAV structure");
    try {
        new DavParser(reader).parse(results);
    } catch (e) {
        reader.addWarning("Error while reading DAV: " + e);
    }
    return results;
}

class DavParser {

    constructor(reader) {
        this.reader = reader;
        this.info = {};
        this.counts = new Map();
        this.channels = new Set();
        this.video = [];
        this.sound = [];
        this.sequences = new Map();
        this.pictures = new Map();
        // Time stamps are the lowest 16 bits of the time in milliseconds, so they wrap around about every minute.
        this.lastStamp = -1;
        this.time = 0;
    }

    parse(results) {
        const { reader, info } = this, limit = reader.length();
        let position = 0, firstDate = "", lastDate = "", hasGap = false;
        while (position + DAV_HEADER_SIZE <= limit) {
            if (!reader.matches(position, "DHAV")) {
                hasGap = hasGap || position > 0;
                position = reader.indexOf("DHAV", position, limit);
                if (position < 0) {
                    break;
                }
                continue;
            }
            const type = reader.byteAt(position + 4), size = reader.uintLeAt(position + 12), date = reader.uintLeAt(position + 16), stamp = reader.ushortLeAt(position + 20), extraSize = reader.byteAt(position + 22);
            if (size < DAV_HEADER_SIZE + extraSize + DAV_FOOTER_SIZE) {
                position += 4;
                continue;
            }
            if (position + size > limit) {
                reader.addWarning("The last frame is truncated.");
                break;
            }
            const name = DAV_FRAME_TYPES[type] || "Unknown (" + toHex(type) + ")";
            this.counts.set(name, (this.counts.get(name) || 0) + 1);
            this.channels.add(reader.byteAt(position + 6) + 1);
            lastDate = this.formatDate(date);
            firstDate = firstDate || lastDate;
            this.readFields(position + DAV_HEADER_SIZE, extraSize);
            const start = position + DAV_HEADER_SIZE + extraSize, dataSize = size - DAV_HEADER_SIZE - extraSize - DAV_FOOTER_SIZE;
            if (this.lastStamp >= 0) {
                const step = stamp - this.lastStamp & 0xFFFF;
                // The sound can be slightly behind the video.
                this.time += step >= 0x8000 ? step - 0x10000 : step;
            }
            this.lastStamp = stamp;
            if (type === 0xFC || type === 0xFD || type === 0xFE) {
                this.addVideo(start, dataSize);
            } else if (type === 0xF0) {
                this.addSound(start, dataSize);
            }
            position += size;
        }
        if (hasGap) {
            reader.addWarning("Some parts of this file are damaged or contain unknown data.");
        }

        results.add("Recorded from", firstDate);
        results.add("Recorded until", lastDate);
        results.add("Camera channels", Array.from(this.channels).join(", "));
        const frames = results.add("Frames", Array.from(this.counts.values()).reduce((sum, count) => sum + count, 0));
        this.counts.forEach((count, name) => frames.add(name, count));
        if (this.video.length > 0) {
            const node = results.add("Video");
            node.add("Codec", describeEnum(info.videoCodec, DAV_VIDEO_CODECS));
            if (info.width) {
                node.add("Dimensions", info.width + " × " + info.height);
            }
            if (info.frameRate) {
                node.add("Frame rate", info.frameRate + " fps");
            }
        }
        if (this.sound.length > 0) {
            const node = results.add("Sound");
            node.add("Codec", describeEnum(info.audioCodec, DAV_AUDIO_CODECS));
            node.add("Sample rate", info.sampleRate ? info.sampleRate + " Hz" : "Unknown");
            node.add("Channels", info.channels || "Unknown");
        }
        results.add("Duration", formatDuration(this.time / 1000));
        this.setContent();
    }

    // Seconds, minutes, hours, days, months, and years, in local time
    formatDate(value) {
        const pad = (n) => String(n).padStart(2, "0");
        return (2000 + (value >>> 26)) + "-" + pad(value >>> 22 & 0xF) + "-" + pad(value >>> 17 & 0x1F) + " " + pad(value >>> 12 & 0x1F) + ":" + pad(value >>> 6 & 0x3F) + ":" + pad(value & 0x3F);
    }

    readFields(position, size) {
        const { reader, info } = this, end = position + size;
        while (position + 4 <= end) {
            const type = reader.byteAt(position), fieldSize = DAV_FIELD_SIZES[type] || 4, byte = (offset) => reader.byteAt(position + offset);
            if (position + fieldSize > end) {
                break;
            }
            if (type === 0x80) {
                info.width = byte(2) * 8;
                info.height = byte(3) * 8;
            } else if (type === 0x81) {
                info.videoCodec = byte(2);
                info.frameRate = byte(3);
            } else if (type === 0x82) {
                info.width = reader.ushortLeAt(position + 4);
                info.height = reader.ushortLeAt(position + 6);
            } else if (type === 0x83 || type === 0x8C) {
                const start = type === 0x83 ? 1 : 2;
                info.channels = byte(start);
                info.audioCodec = byte(start + 1);
                info.sampleRate = DAV_SAMPLE_RATES[byte(start + 2)];
            }
            position += fieldSize;
        }
    }

    // Splits the picture into NAL units, which start with 0, 0, 1.
    addVideo(start, size) {
        const { reader } = this, sample = { parts: [], size: 0, time: this.time, isKey: false };
        const bytes = reader.bytesAt(start, size), positions = [];
        for (let i = 0; i + 3 < bytes.length; i++) {
            if (bytes[i + 2] > 1) {
                i += 2;
            } else if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
                positions.push(i + 3);
                i += 2;
            }
        }
        positions.forEach((position, i) => {
            let end = i + 1 < positions.length ? positions[i + 1] - 3 : bytes.length;
            while (end > position && bytes[end - 1] === 0) {
                end--;
            }
            const type = bytes[position] & 0x1F, unitSize = end - position;
            if (type === 7 || type === 8) {
                const unit = bytes.slice(position, end);
                (type === 7 ? this.sequences : this.pictures).set(unit.join(), unit);
            } else if (type !== 9 && unitSize > 0) {
                sample.isKey = sample.isKey || type === 5;
                sample.parts.push(new Uint8Array([ unitSize >>> 24, unitSize >> 16 & 0xFF, unitSize >> 8 & 0xFF, unitSize & 0xFF ]), reader.blobAt(start + position, unitSize));
                sample.size += 4 + unitSize;
            }
        });
        if (sample.size > 0) {
            this.video.push(sample);
        }
    }

    addSound(start, size) {
        this.sound.push({ start, size, time: this.time });
    }

    setContent() {
        const { reader, info, video, sound } = this, tracks = [];
        const isH264 = DAV_VIDEO_CODECS[info.videoCodec] === "H.264" && this.sequences.size > 0 && this.pictures.size > 0;
        if (isH264) {
            const sequences = Array.from(this.sequences.values()), first = nalReadH264Sequence(nalRemoveEscapes(sequences[0].subarray(1)));
            const firstKey = video.findIndex(({ isKey }) => isKey);
            // Time stamps are only accurate to the frame, but must not go backward.
            const samples = video.slice(Math.max(0, firstKey));
            samples.forEach((sample, i) => { sample.time = i > 0 ? Math.max(sample.time, samples[i - 1].time + 1) : sample.time; });
            tracks.push({ type: "video", timescale: 1000, samples, codec: "avc1", config: createAvcConfig(sequences, Array.from(this.pictures.values())), width: first.width || info.width || first.codedWidth, height: first.height || info.height || first.codedHeight });
        } else if (video.length > 0) {
            reader.addWarning("Video in this format can't be played: " + (DAV_VIDEO_CODECS[info.videoCodec] || "unknown"));
        }
        if (info.audioCodec === 26 && sound.length > 0) {
            this.addAacTrack(tracks);
        } else if (sound.length > 0 && info.audioCodec !== 26) {
            reader.addWarning("The sound can't be played.");
        }
        if (isH264) {
            reader.setContent({ type: "video", blob: writeMp4(tracks) });
        }
    }

    // The sound consists of frames with a header of their own.
    addAacTrack(tracks) {
        const { reader, sound } = this, samples = [];
        let rate = 0, channels = 0, config = null, time = 0;
        for (const { start, size, time: chunkTime } of sound) {
            const bytes = reader.bytesAt(start, size);
            for (let p = 0; p + 8 <= bytes.length;) {
                const frame = mpegReadAdts(bytes, p);
                if (!frame || p + frame.length > bytes.length) {
                    break;
                }
                if (!config) {
                    rate = frame.rate;
                    channels = frame.channels || 1;
                    const profile = (bytes[p + 2] >> 6) + 1, rateIndex = bytes[p + 2] >> 2 & 15;
                    config = new Uint8Array([ profile << 3 | rateIndex >> 1, (rateIndex & 1) << 7 | channels << 3 ]);
                    time = Math.round(chunkTime * rate / 1000);
                }
                const headerSize = bytes[p + 1] & 1 ? 7 : 9;
                samples.push({ parts: [ reader.blobAt(start + p + headerSize, frame.length - headerSize) ], size: frame.length - headerSize, time, duration: 1024 });
                time += 1024;
                p += frame.length;
            }
        }
        if (config) {
            tracks.push({ type: "audio", timescale: rate, samples, codec: "mp4a", objectType: 0x40, config, channels, sampleRate: rate });
        }
    }
}
