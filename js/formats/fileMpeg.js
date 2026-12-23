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
 MPEG-1 and MPEG-2 videos. These are either a program stream, which consists of packs that contain packets
 of video and sound, or only the video stream by itself. Everything in them starts with a start code: the
 bytes 0, 0, 1, and the type. The formats are specified in ISO 11172-1 and 13818-1 (program streams), and
 ISO 11172-2 and 13818-2 (video).
 */

const MPEG_START_CODE = [ 0, 0, 1 ];
// Types of start codes. The ones below 0xB9 are parts of a video stream.
const MPEG_PICTURE = 0x00, MPEG_USER_DATA = 0xB2, MPEG_SEQUENCE = 0xB3, MPEG_SEQUENCE_ERROR = 0xB4, MPEG_EXTENSION = 0xB5, MPEG_SEQUENCE_END = 0xB7, MPEG_GROUP = 0xB8;
const MPEG_PROGRAM_END = 0xB9, MPEG_PACK = 0xBA, MPEG_SYSTEM_HEADER = 0xBB, MPEG_STREAM_MAP = 0xBC, MPEG_PRIVATE_1 = 0xBD, MPEG_PADDING = 0xBE, MPEG_PRIVATE_2 = 0xBF;

const MPEG_CLOCK = 90000;
const MPEG_CHUNK_SIZE = 1 << 16;
const MPEG_TAIL_SIZE = 1 << 21;
const MPEG_MAX_PACKETS_SHOWN = 2000;
const MPEG_MAX_GROUPS_SHOWN = 1000;
// How much to keep of each part of a video stream, and of the start of each sound stream
const MPEG_MAX_UNIT_SIZE = 1024;
const MPEG_AUDIO_PROBE_SIZE = 1 << 14;
// If the time jumps by more than this, a different recording begins. In seconds.
const MPEG_MAX_BACKWARD_JUMP = 5, MPEG_MAX_FORWARD_JUMP = 30;

const MPEG_STREAM_NAMES = {
    0xB8: "All audio streams", 0xB9: "All video streams", 0xBC: "Program stream map", 0xBD: "Private stream 1", 0xBE: "Padding", 0xBF: "Private stream 2", 0xF0: "Conditional access (ECM)",
    0xF1: "Conditional access (EMM)", 0xF2: "DSM-CC", 0xF3: "MHEG", 0xF8: "H.222.1 type E", 0xF9: "Ancillary data", 0xFA: "MPEG-4 packets", 0xFB: "MPEG-4 FlexMux", 0xFC: "Metadata",
    0xFD: "Extended stream", 0xFF: "Program stream directory"
};
const MPEG_STREAM_TYPES = {
    0x01: "MPEG-1 video", 0x02: "MPEG-2 video", 0x03: "MPEG-1 audio", 0x04: "MPEG-2 audio", 0x05: "Private sections", 0x06: "Private data", 0x0F: "AAC", 0x10: "MPEG-4 video", 0x11: "AAC (LATM)",
    0x1B: "H.264", 0x24: "H.265", 0x80: "PCM", 0x81: "AC-3", 0x82: "DTS", 0x87: "E-AC-3"
};

// The codes from 9 aren't part of the standard, but some encoders use them.
const MPEG_FRAME_RATES = [ 0, 24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60, 15, 5, 10, 12, 15 ];
const MPEG_ASPECT_RATIOS = { 2: [ 4, 3 ], 3: [ 16, 9 ], 4: [ 221, 100 ] };
// Height of a pixel divided by its width, in MPEG-1
const MPEG_PIXEL_RATIOS = [ 0, 1, 0.6735, 0.7031, 0.7615, 0.8055, 0.8437, 0.8935, 0.9157, 0.9815, 1.0255, 1.0695, 1.095, 1.1575, 1.2015 ];
const MPEG_PROFILES = { 1: "High", 2: "Spatially scalable", 3: "SNR scalable", 4: "Main", 5: "Simple" };
const MPEG_LEVELS = { 4: "High", 6: "High 1440", 8: "Main", 10: "Low" };
const MPEG_SPECIAL_PROFILES = { 0x82: "4:2:2 profile, High level", 0x85: "4:2:2 profile, Main level", 0x8A: "Multi-view profile, High level", 0x8B: "Multi-view profile, High 1440 level", 0x8D: "Multi-view profile, Main level",
    0x8E: "Multi-view profile, Low level" };
const MPEG_CHROMA_FORMATS = [ "Reserved", "4:2:0", "4:2:2", "4:4:4" ];
const MPEG_VIDEO_FORMATS = [ "Component", "PAL", "NTSC", "SECAM", "MAC", "Unspecified" ];
const MPEG_COLOR_PRIMARIES = { 1: "BT.709", 2: "Unspecified", 4: "BT.470 M", 5: "BT.470 B/G", 6: "SMPTE 170M", 7: "SMPTE 240M" };
const MPEG_TRANSFERS = { 1: "BT.709", 2: "Unspecified", 4: "BT.470 M (gamma 2.2)", 5: "BT.470 B/G (gamma 2.8)", 6: "SMPTE 170M", 7: "SMPTE 240M", 8: "Linear" };
const MPEG_MATRICES = { 1: "BT.709", 2: "Unspecified", 4: "FCC", 5: "BT.470 B/G", 6: "SMPTE 170M", 7: "SMPTE 240M" };
const MPEG_PICTURE_TYPES = [ "?", "I", "P", "B", "D", "?", "?", "?" ];

const MPEG_AC3_RATES = [ 48000, 44100, 32000 ];
const MPEG_AC3_BIT_RATES = [ 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640 ];
const MPEG_AC3_CHANNELS = [ [ 2, "dual mono" ], [ 1, "mono" ], [ 2, "stereo" ], [ 3, "3/0" ], [ 3, "2/1" ], [ 4, "3/1" ], [ 4, "2/2" ], [ 5, "3/2" ] ];
const MPEG_AC3_SERVICES = [ "Main audio", "Music and effects", "For visually impaired", "For hearing impaired", "Dialogue", "Commentary", "Emergency", "Voice over or karaoke" ];
const MPEG_DTS_CHANNELS = [ 1, 2, 2, 2, 2, 3, 3, 4, 4, 5, 6, 6, 6, 7, 8, 8 ];
const MPEG_DTS_RATES = { 1: 8000, 2: 16000, 3: 32000, 6: 11025, 7: 22050, 8: 44100, 11: 12000, 12: 24000, 13: 48000 };
const MPEG_DTS_BIT_RATES = [ 32, 56, 64, 96, 112, 128, 192, 224, 256, 320, 384, 448, 512, 576, 640, 768, 960, 1024, 1152, 1280, 1344, 1408, 1411.2, 1472, 1536 ];
const MPEG_AAC_RATES = [ 96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350 ];

function parseMpeg(reader) {
    const results = new ResultNode("MPEG structure");
    try {
        // Transport streams have packets of 188 bytes, sometimes with 4 more in front of each.
        if ([ [ 0, 188 ], [ 4, 192 ] ].some(([ first, size ]) => [ 0, 1, 2, 3 ].every((i) => reader.matches(first + i * size, [ 0x47 ])))) {
            reader.addWarning("This is an MPEG transport stream, which isn't supported yet.");
            return results;
        }
        const start = mpegFindStart(reader);
        if (start < 0) {
            reader.addWarning("No MPEG video was found.");
        } else if (reader.byteAt(start + 3) >= MPEG_PROGRAM_END) {
            new MpegProgramParser(reader, results).parse(start);
        } else {
            mpegParseVideoFile(reader, results, start);
        }
    } catch (e) {
        reader.addWarning("Error while reading MPEG: " + e);
    }
    return results;
}

// Returns the position of the first start code that is likely to be one, or -1. Files that were cut
// don't necessarily start with one.
function mpegFindStart(reader) {
    const end = Math.min(reader.length(), READER_SCAN_LIMIT);
    let fallback = -1;
    for (let position = reader.indexOf(MPEG_START_CODE, 0, end); position >= 0 && position + 12 <= reader.length(); position = reader.indexOf(MPEG_START_CODE, position + 1, end)) {
        const code = reader.byteAt(position + 3), next = reader.byteAt(position + 4);
        if (code === MPEG_PACK && ((next & 0xF1) === 0x21 || (next & 0xC4) === 0x44)) {
            return position;
        }
        if (code === MPEG_SEQUENCE && mpegReadSequence(reader.bytesAt(position + 4, 8))) {
            return position;
        }
        if (code >= MPEG_SYSTEM_HEADER && reader.matches(position + 6 + reader.ushortBeAt(position + 4), MPEG_START_CODE)) {
            return position;
        }
        // Without any headers, a group of pictures is the best place to start.
        if (code === MPEG_GROUP && fallback < 0) {
            fallback = position;
        }
    }
    return fallback;
}

// Describes a file that is only a video stream.
function mpegParseVideoFile(reader, results, start) {
    const video = new MpegVideoParser(), length = reader.length(), end = Math.min(length, start + READER_SCAN_LIMIT);
    for (let position = start; position < end; position += MPEG_CHUNK_SIZE) {
        video.feed(reader.bytesAt(position, Math.min(MPEG_CHUNK_SIZE, end - position)), position);
    }
    video.finish();
    if (!video.sequence) {
        reader.addWarning("The start of the video is missing, so its size and frame rate aren't known.");
    }
    const type = video.isMpeg2 ? "MPEG-2" : "MPEG-1", isPartial = end < length;
    results.add("Format", type + " video stream, without sound");
    if (start > 0) {
        results.add("Start of the video", "at offset " + start);
    }
    if (video.duration > 0) {
        const duration = isPartial ? video.duration * (length - start) / (end - start) : video.duration;
        results.add("Duration", (isPartial ? "About " : "") + formatDuration(duration));
        results.add("Average bit rate", formatNumber((end - start) * 8 / video.duration / 1000, 1) + " kbps");
    }
    const node = results.add("Video", video.getSummary());
    video.describe(node, isPartial);
    reader.setFormatDetails({ description: type + " video." });
}

function mpegReadTime(bytes, position) {
    return ((bytes[position] >> 1) & 7) * 0x40000000 + ((bytes[position + 1] << 8 | bytes[position + 2]) >> 1) * 0x8000 + ((bytes[position + 3] << 8 | bytes[position + 4]) >> 1);
}

function mpegFormatTime(ticks) {
    return formatNumber(ticks / MPEG_CLOCK, 3) + " s";
}

// Keeps track of how much time the time stamps cover.
class MpegTimeline {

    constructor() {
        this.first = -1;
        this.last = -1;
        this.previous = 0;
        this.jumps = 0;
    }

    add(ticks) {
        if (this.first < 0) {
            this.first = this.last = ticks;
        } else if (ticks < this.last - MPEG_MAX_BACKWARD_JUMP * MPEG_CLOCK || ticks > this.last + MPEG_MAX_FORWARD_JUMP * MPEG_CLOCK) {
            this.previous += this.last - this.first;
            this.jumps++;
            this.first = this.last = ticks;
        } else {
            // Pictures aren't necessarily stored in the order in which they're shown.
            this.first = Math.min(this.first, ticks);
            this.last = Math.max(this.last, ticks);
        }
    }

    // In seconds
    get duration() {
        return this.first < 0 ? 0 : (this.previous + this.last - this.first) / MPEG_CLOCK;
    }
}

class MpegProgramParser {

    constructor(reader, results) {
        this.reader = reader;
        this.results = results;
        this.streams = new Map();
        this.timeline = new MpegTimeline();
        this.isMpeg2 = false;
        this.packCount = 0;
        this.packetCount = 0;
        this.shownPacketCount = 0;
        this.muxRates = new Set();
        this.systemHeader = null;
        this.streamMap = null;
        this.streamTypes = new Map();
        this.packs = new ResultNode("Packs");
        this.pack = null;
        this.shownPackCount = 0;
        this.isEncrypted = false;
        this.hasEnd = false;
        this.isTail = false;
        this.camera = "";
        // The parts of a DVD: units that start with a navigation packet, and the cells that they belong to
        this.unitCount = 0;
        this.cells = new Set();
    }

    parse(start) {
        const { reader, results } = this, length = reader.length(), isPartial = length - start > READER_SCAN_LIMIT;
        const end = isPartial ? start + READER_SCAN_LIMIT : length;
        this.readPackets(start, end);
        this.streams.forEach((stream) => {
            if (stream.video) {
                stream.video.finish();
            }
        });

        const isDvd = this.unitCount > 0, type = this.isMpeg2 ? "MPEG-2" : "MPEG-1";
        results.add("Format", isDvd ? "DVD video (" + type + " program stream)" : type + (this.isMpeg2 ? " program stream" : " system stream"));
        if (start > 0) {
            results.add("Start of the first pack", "at offset " + start);
        }
        this.addDuration(start, end, isPartial);
        if (this.camera) {
            results.add("Camera", this.camera);
        }
        if (this.muxRates.size > 0) {
            // This is measured in units of 50 bytes per second.
            const rates = [ ...this.muxRates ].map((rate) => rate * 0.4), low = Math.min(...rates), high = Math.max(...rates);
            results.add("Multiplex rate", (low === high ? "" : formatNumber(low, 1) + " to ") + formatNumber(high, 1) + " kbps");
        }
        if (isDvd) {
            results.add("Video object units", (isPartial ? "At least " : "") + this.unitCount);
            const node = results.add("DVD cells", (isPartial ? "At least " : "") + this.cells.size);
            const cells = [ ...this.cells ];
            addLimited(node, cells.length, (i) => node.add("Cell", cells[i]));
        }
        [ ...this.streams.values() ].sort((a, b) => a.order - b.order).forEach((stream) => this.describeStream(stream, isPartial));
        if (this.systemHeader) {
            results.addResult(this.systemHeader);
        }
        if (this.streamMap) {
            results.addResult(this.streamMap);
        }
        this.packs.value = (isPartial ? "At least " : "") + this.packCount;
        if (this.packCount > this.shownPackCount) {
            this.packs.add("…", "and " + (this.packCount - this.shownPackCount) + " more");
        }
        results.addResult(this.packs);
        if (!isPartial) {
            results.add("End code", this.hasEnd ? "Yes" : "No");
        }

        if (this.isEncrypted) {
            reader.addWarning("This video is encrypted" + (isDvd ? ", like most commercial DVDs" : "") + ", so some of its details can't be shown.");
        }
        const hasVideo = [ ...this.streams.values() ].some((stream) => stream.video && stream.video.sequence);
        reader.setFormatDetails({ description: isDvd ? "DVD video." : type + (hasVideo ? " video." : " program stream.") });
    }

    addDuration(start, end, isPartial) {
        const { reader, results, timeline } = this;
        const video = [ ...this.streams.values() ].find((stream) => stream.video && stream.video.frameRate > 0);
        // The last picture is also shown for some time.
        const extra = video ? 1 / video.video.frameRate : 0;
        let seconds = timeline.duration, prefix = "";
        if (seconds <= 0) {
            return;
        }
        if (isPartial) {
            // The time at the end of the file is reliable only if it fits with what came before.
            const estimate = seconds * (reader.length() - start) / (end - start);
            const tail = new MpegTimeline(), length = reader.length();
            this.timeline = tail;
            this.isTail = true;
            this.readPackets(Math.max(end, length - MPEG_TAIL_SIZE), length);
            this.timeline = timeline;
            const total = (tail.last - timeline.first) / MPEG_CLOCK;
            const isReliable = timeline.jumps === 0 && tail.jumps === 0 && tail.last > timeline.last && total > estimate / 3 && total < estimate * 3;
            seconds = isReliable ? total : estimate;
            prefix = isReliable ? "" : "About ";
        }
        results.add("Duration", prefix + formatDuration(seconds + extra));
        if (timeline.jumps > 0) {
            results.add("Jumps in time", (isPartial ? "At least " : "") + timeline.jumps);
        }
        results.add("Average bit rate", formatNumber((end - start) * 8 / (timeline.duration + extra) / 1000, 1) + " kbps");
    }

    // Goes through the packs and packets up to a certain position. In the last part of a large file, only the time
    // stamps are read.
    readPackets(position, end) {
        const { reader } = this, length = reader.length();
        let isLost = this.isTail;
        while (position + 4 <= end) {
            const code = reader.matches(position, MPEG_START_CODE) ? reader.byteAt(position + 3) : 0;
            if (code < MPEG_PROGRAM_END) {
                const next = this.findNext(position, end);
                if (!isLost && this.hasData(position, next < 0 ? length : next)) {
                    reader.addWarning("There is unexpected data between the packets, at offset " + position + ".");
                }
                if (next < 0) {
                    break;
                }
                position = next;
                isLost = false;
                continue;
            }
            const next = code === MPEG_PROGRAM_END ? position + 4 : code === MPEG_PACK ? this.readPack(position) : this.readPacket(position, code);
            if (code === MPEG_PROGRAM_END) {
                this.hasEnd = true;
            }
            if (next > length) {
                reader.addWarning("The file ends in the middle of a packet.");
            }
            position = next;
        }
    }

    findNext(position, end) {
        do {
            position = this.reader.indexOf(MPEG_START_CODE, position + 1, end);
        } while (position >= 0 && position + 4 <= end && this.reader.byteAt(position + 3) < MPEG_PROGRAM_END);
        return position + 4 <= end ? position : -1;
    }

    // Packs can be padded with zeros.
    hasData(position, end) {
        return this.reader.bytesAt(position, Math.min(end - position, MPEG_CHUNK_SIZE)).some((value) => value !== 0);
    }

    // Returns the position after the header of a pack.
    readPack(start) {
        const { reader } = this, size = Math.min(14, reader.length() - start), b = reader.bytesAt(start, size);
        if (size < 12) {
            return start + 12;
        }
        let time, rate, next;
        if ((b[4] & 0xC0) === 0x40) {
            if (size < 14) {
                return start + 14;
            }
            const base = ((b[4] >> 3) & 7) * 0x40000000 + ((b[4] & 3) << 13 | b[5] << 5 | b[6] >> 3) * 0x8000 + ((b[6] & 3) << 13 | b[7] << 5 | b[8] >> 3);
            time = base + ((b[8] & 3) << 7 | b[9] >> 1) / 300;
            rate = (b[10] << 16 | b[11] << 8 | b[12]) >>> 2;
            next = start + 14 + (b[13] & 7);
            this.isMpeg2 = true;
        } else if ((b[4] & 0xF0) === 0x20) {
            time = mpegReadTime(b, 4);
            rate = (b[9] << 16 | b[10] << 8 | b[11]) >>> 1 & 0x3FFFFF;
            next = start + 12;
        } else {
            this.reader.addWarning("The pack at offset " + start + " is damaged.");
            return start + 4;
        }
        if (this.isTail) {
            return next;
        }
        this.packCount++;
        if (rate > 0) {
            this.muxRates.add(rate);
        }
        this.pack = null;
        if (this.shownPacketCount < MPEG_MAX_PACKETS_SHOWN) {
            this.shownPackCount++;
            this.shownPacketCount++;
            this.pack = this.packs.add("Pack " + this.packCount, "at offset " + start + ", time " + mpegFormatTime(time));
        }
        return next;
    }

    // Returns the position after a packet.
    readPacket(start, code) {
        const { reader } = this;
        if (start + 6 > reader.length()) {
            return start + 6;
        }
        const size = reader.ushortBeAt(start + 4), body = start + 6;
        let next = body + size;
        if (size === 0 && code >= 0xE0 && code < 0xF0) {
            // The size isn't known for some packets of video, so they end where another one starts.
            const found = this.findNext(body, reader.length());
            next = found < 0 ? reader.length() : found;
        }
        const end = Math.min(next, reader.length());
        if (this.isTail) {
            if (this.hasHeader(code)) {
                this.readPacketHeader(body, end);
            }
            return next;
        }
        this.packetCount++;
        try {
            if (code === MPEG_SYSTEM_HEADER) {
                this.addPacketNode("System header", start, next);
                this.systemHeader = this.systemHeader || this.describeSystemHeader(reader.bytesAt(body, end - body));
            } else if (code === MPEG_STREAM_MAP) {
                this.addPacketNode("Program stream map", start, next);
                this.streamMap = this.streamMap || this.describeStreamMap(reader.bytesAt(body, end - body));
            } else {
                this.readStreamPacket(start, code, body, end, next);
            }
        } catch (e) {
            reader.addWarning("Error while reading MPEG packet at offset " + start + ": " + e);
        }
        return next;
    }

    hasHeader(code) {
        return ![ MPEG_SYSTEM_HEADER, MPEG_STREAM_MAP, MPEG_PADDING, MPEG_PRIVATE_2, 0xF0, 0xF1, 0xF2, 0xF8, 0xFF ].includes(code);
    }

    addPacketNode(name, start, end, time) {
        if (this.pack && this.shownPacketCount < MPEG_MAX_PACKETS_SHOWN) {
            this.shownPacketCount++;
            this.pack.add(name, "at offset " + start + ", " + (end - start) + " bytes" + (time >= 0 ? ", time " + mpegFormatTime(time) : ""));
        }
    }

    // Reads the header of a packet, and returns the position of its data.
    readPacketHeader(position, end) {
        const { reader } = this, header = { data: position, time: -1, isEncrypted: false, isDvbText: false };
        const b = reader.bytesAt(position, Math.min(64, end - position));
        let i = 0;
        if ((b[0] & 0xC0) === 0x80 && b.length >= 3) {
            header.isEncrypted = (b[0] & 0x30) !== 0;
            header.data = position + 3 + b[2];
            header.isDvbText = b[2] === 0x24;
            i = b[1] & 0x80 && b[2] >= 5 ? 3 : -1;
        } else {
            // MPEG-1 has padding and a buffer size before the time.
            while (i < b.length && b[i] === 0xFF) {
                i++;
            }
            if ((b[i] & 0xC0) === 0x40) {
                i += 2;
            }
            const kind = b[i] >> 4;
            header.data = position + i + (kind === 2 ? 5 : kind === 3 ? 10 : 1);
            i = kind === 2 || kind === 3 ? i : -1;
        }
        if (i >= 0 && i + 5 <= b.length) {
            header.time = mpegReadTime(b, i);
            this.timeline.add(header.time);
        }
        header.data = Math.min(header.data, end);
        return header;
    }

    readStreamPacket(start, code, body, end, next) {
        const { reader } = this;
        const header = this.hasHeader(code) ? this.readPacketHeader(body, end) : { data: body, time: -1 };
        const stream = this.getStream(code, header, end);
        stream.packets++;
        stream.size += end - header.data;
        if (header.time >= 0) {
            stream.timeline.add(header.time);
        }
        this.addPacketNode(stream.name, start, next, header.time);
        if (header.isEncrypted) {
            this.isEncrypted = stream.isEncrypted = true;
        } else if (stream.video) {
            stream.video.feed(reader.bytesAt(header.data, end - header.data), header.data);
        } else if (stream.kind === "Audio" && stream.probeSize < MPEG_AUDIO_PROBE_SIZE) {
            // On DVDs, the sound comes after the number of the stream and the position of its first frame.
            const data = Math.min(end, header.data + (stream.sub >= 0 ? 4 : 0));
            if (stream.packets === 1) {
                stream.start = reader.bytesAt(header.data, Math.min(16, end - header.data));
            }
            stream.probe.push(reader.bytesAt(data, end - data));
            stream.probeSize += end - data;
        } else if (code === MPEG_PRIVATE_2) {
            this.readNavigation(body, end);
        } else if (stream.packets === 1 && reader.matches(header.data + 1, "MVI_DATA")) {
            // Camcorders by Sony store the maker and the model, each followed by a zero.
            const [ maker, model ] = reader.getAsciiStringAt(header.data + 13, Math.min(64, Math.max(0, end - header.data - 13))).split("\0");
            if (/^[ -~]+$/.test(maker) && /^[ -~]+$/.test(model)) {
                this.camera = maker + " " + model;
            }
        }
    }

    getStream(code, header, end) {
        const { reader } = this;
        let sub = -1, key = code, name = MPEG_STREAM_NAMES[code] || "Stream " + toHex(code), kind = "", codec = "", order = 1000 + code;
        if (code >= 0xC0 && code < 0xE0) {
            [ name, kind, order ] = [ "Audio stream " + (code - 0xC0 + 1), "Audio", 100 + code ];
        } else if (code >= 0xE0 && code < 0xF0) {
            [ name, kind, order ] = [ "Video stream " + (code - 0xE0 + 1), "Video", code - 0xE0 ];
        } else if (code === 0xFD) {
            [ kind, order ] = [ "Video", 50 ];
        } else if (code === MPEG_PRIVATE_1 && header.data < end) {
            const known = this.streams.get(code), first = reader.byteAt(header.data);
            if (known && known.kind) {
                return known;
            }
            if (reader.matches(header.data, [ 0x0B, 0x77 ])) {
                [ name, kind, codec, order ] = [ "AC-3 audio stream", "Audio", "AC-3", 100 ];
            } else if (reader.matches(header.data, [ 0x7F, 0xFE, 0x80, 0x01 ])) {
                [ name, kind, codec, order ] = [ "DTS audio stream", "Audio", "DTS", 100 ];
            } else if (header.isDvbText && first >= 0x10 && first < 0x20) {
                [ name, kind, order ] = [ "Teletext stream", "Teletext", 800 ];
            } else {
                // On DVDs, the first byte is the number of the stream.
                sub = first;
                key = code * 0x100 + sub;
                order = 200 + sub;
                const number = (base) => " stream " + (sub - base + 1);
                if (sub >= 0x20 && sub < 0x40) {
                    [ name, kind, order ] = [ "Subtitle" + number(0x20), "Subtitles", 600 + sub ];
                } else if (sub >= 0x80 && sub < 0x88 || sub >= 0xC0 && sub < 0xC8) {
                    [ name, kind, codec ] = [ "AC-3 audio" + number(sub & 0xC0), "Audio", "AC-3" ];
                } else if (sub >= 0x88 && sub < 0x90) {
                    [ name, kind, codec ] = [ "DTS audio" + number(0x88), "Audio", "DTS" ];
                } else if (sub >= 0xA0 && sub < 0xB0) {
                    [ name, kind, codec ] = [ "PCM audio" + number(0xA0), "Audio", "PCM" ];
                } else {
                    name += ", type " + toHex(sub, 2);
                    order = 900 + sub;
                }
            }
        }
        let stream = this.streams.get(key);
        if (!stream) {
            stream = { code, sub, name, kind, codec, order, packets: 0, size: 0, timeline: new MpegTimeline(), isEncrypted: false, probe: [], probeSize: 0, start: null, video: null };
            const type = this.streamTypes.get(code);
            if (kind === "Video" && (type === undefined || type === 1 || type === 2)) {
                stream.video = new MpegVideoParser();
            }
            this.streams.set(key, stream);
        }
        return stream;
    }

    // The packets that a DVD player uses for navigation. There are two in each unit.
    readNavigation(position, end) {
        const size = end - position, type = size > 0 ? this.reader.byteAt(position) : -1;
        if (type === 1 && size === 1018) {
            this.unitCount++;
            this.cells.add("Video object " + this.reader.ushortBeAt(position + 25) + ", cell " + this.reader.byteAt(position + 28));
        }
    }

    describeSystemHeader(b) {
        const node = new ResultNode("System header");
        node.add("Highest multiplex rate", formatNumber(((b[0] & 0x7F) << 15 | b[1] << 7 | b[2] >> 1) * 0.4, 1) + " kbps");
        node.add("Audio streams", "Up to " + (b[3] >> 2));
        node.add("Video streams", "Up to " + (b[4] & 0x1F));
        node.add("Fixed bit rate", b[3] & 2 ? "Yes" : "No");
        node.add("Constrained parameters", b[3] & 1 ? "Yes" : "No");
        node.add("Audio locked to the system clock", b[4] & 0x80 ? "Yes" : "No");
        node.add("Video locked to the system clock", b[4] & 0x40 ? "Yes" : "No");
        for (let i = 6; i + 3 <= b.length && b[i] & 0x80; i += 3) {
            const size = ((b[i + 1] & 0x1F) << 8 | b[i + 2]) * (b[i + 1] & 0x20 ? 1024 : 128);
            node.add("Buffer for " + this.getCodeName(b[i]), size + " bytes");
        }
        return node;
    }

    getCodeName(code) {
        return code >= 0xC0 && code < 0xE0 ? "audio stream " + (code - 0xC0 + 1) : code >= 0xE0 && code < 0xF0 ? "video stream " + (code - 0xE0 + 1)
            : code in MPEG_STREAM_NAMES ? MPEG_STREAM_NAMES[code].charAt(0).toLowerCase() + MPEG_STREAM_NAMES[code].substring(1) : "stream " + toHex(code);
    }

    describeStreamMap(b) {
        const node = new ResultNode("Program stream map");
        const view = new DataReader(b), infoSize = view.ushortBeAt(2);
        node.add("Version", b[0] & 0x1F);
        this.addDescriptors(node, b, 4, 4 + infoSize);
        const mapStart = 6 + infoSize, mapEnd = Math.min(b.length, mapStart + view.ushortBeAt(4 + infoSize));
        for (let i = mapStart; i + 4 <= mapEnd;) {
            const size = view.ushortBeAt(i + 2);
            this.streamTypes.set(b[i + 1], b[i]);
            this.addDescriptors(node.add("Type of " + this.getCodeName(b[i + 1]), describeEnum(b[i], MPEG_STREAM_TYPES)), b, i + 4, i + 4 + size);
            i += 4 + size;
        }
        return node;
    }

    addDescriptors(node, b, position, end) {
        while (position + 2 <= Math.min(end, b.length)) {
            const tag = b[position], data = b.subarray(position + 2, position + 2 + b[position + 1]);
            if (tag === 10 && data.length >= 3) {
                node.add("Language", decodeString(data.subarray(0, 3)));
            } else if (tag === 5 && data.length >= 4) {
                node.add("Registered format", decodeString(data.subarray(0, 4)));
            } else {
                node.add("Descriptor " + tag, formatHexBytes(data, 16));
            }
            position += 2 + b[position + 1];
        }
    }

    describeStream(stream, isPartial) {
        const atLeast = isPartial ? "At least " : "", node = this.results.add(stream.name), type = this.streamTypes.get(stream.code);
        node.add("Stream ID", toHex(stream.code, 2) + (stream.sub >= 0 ? ", " + toHex(stream.sub, 2) : ""));
        if (stream.isEncrypted) {
            node.add("Encrypted", "Yes");
        }
        if (stream.video) {
            node.value = stream.video.getSummary();
        } else if (stream.kind === "Audio") {
            node.value = this.describeAudio(node, stream);
        }
        if (!node.value && type !== undefined) {
            node.value = MPEG_STREAM_TYPES[type] || "";
        }
        node.add("Packets", atLeast + stream.packets);
        node.add("Size", atLeast + stream.size + " bytes");
        if (stream.timeline.first >= 0) {
            node.add("First time stamp", mpegFormatTime(stream.timeline.first));
            const { duration } = stream.timeline;
            if (stream.kind === "Video" && duration > 1) {
                node.add("Average bit rate", formatNumber(stream.size * 8 / duration / 1000, 1) + " kbps");
            }
        }
        if (stream.video) {
            stream.video.describe(node, isPartial);
        }
    }

    // Describes the format of a sound stream, and returns a summary.
    describeAudio(node, { probe, codec, start }) {
        const bytes = new Uint8Array(probe.reduce((sum, part) => sum + part.length, 0));
        let position = 0;
        probe.forEach((part) => {
            bytes.set(part, position);
            position += part.length;
        });
        const channelText = (count) => count + (count === 1 ? " channel" : " channels");
        const add = (name, items) => {
            node.add("Format", name);
            items.filter(([ , value ]) => value !== undefined).forEach(([ label, value ]) => node.add(label, value));
        };
        if (codec === "PCM") {
            if (!start || start.length < 6) {
                return codec;
            }
            const bits = [ 16, 20, 24, 0 ][start[5] >> 6], rate = [ 48000, 96000, 44100, 32000 ][(start[5] >> 4) & 3], channels = (start[5] & 7) + 1;
            add("PCM", [ [ "Sample rate", rate + " Hz" ], [ "Bits per sample", bits || "Unknown" ], [ "Channels", channels ] ]);
            return "PCM, " + rate + " Hz, " + (bits ? bits + " bits, " : "") + channelText(channels);
        }
        const header = codec === "AC-3" ? mpegFindFrame(bytes, mpegReadAc3) : codec === "DTS" ? mpegFindFrame(bytes, mpegReadDts) : null;
        if (header) {
            add(header.name, [ [ "Sample rate", header.rate + " Hz" ], [ "Channels", header.channelText ], [ "Bit rate", header.bitRate ? formatNumber(header.bitRate, 1) + " kbps" : undefined ], [ "Purpose", header.service ],
                [ "Dialogue level", header.dialogue ? "-" + header.dialogue + " dB" : undefined ] ]);
            return header.name + ", " + header.rate + " Hz, " + header.channelText;
        }
        if (codec) {
            return codec;
        }
        const reader = new DataReader(bytes);
        const mpeg = mpegFindFrame(bytes, (b, i) => {
            const frame = b[i] === 0xFF ? mp3ReadFrameHeader(reader, i) : null;
            return frame && frame.bitRate > 0 ? Object.assign(frame, { key: [ frame.version, frame.layer, frame.sampleRate ].join() }) : null;
        });
        if (mpeg) {
            const name = "MPEG-" + MP3_VERSION_NAMES[mpeg.version] + " layer " + "I".repeat(mpeg.layer), mode = MP3_CHANNEL_MODES[mpeg.channelMode];
            add(name, [ [ "Sample rate", mpeg.sampleRate + " Hz" ], [ "Channels", mode ], [ "Bit rate", mpeg.bitRate / 1000 + " kbps" ], [ "Checksums", mpeg.hasCrc ? "Yes" : "No" ],
                [ "Copyrighted", mpeg.isCopyrighted ? "Yes" : "No" ], [ "Original", mpeg.isOriginal ? "Yes" : "No" ] ]);
            return name + ", " + mpeg.sampleRate + " Hz, " + mode.toLowerCase();
        }
        const aac = mpegFindFrame(bytes, mpegReadAdts);
        if (aac) {
            add("AAC", [ [ "Sample rate", aac.rate + " Hz" ], [ "Channels", aac.channels || "Unknown" ] ]);
            return "AAC, " + aac.rate + " Hz" + (aac.channels ? ", " + channelText(aac.channels) : "");
        }
        return "";
    }
}

// Finds the first frame of sound that is followed by a similar one, unless the data ends before that.
// The function returns { length, key }, or null if there is no valid frame at a position.
function mpegFindFrame(bytes, read) {
    for (let i = 0; i + 8 <= bytes.length; i++) {
        const frame = read(bytes, i);
        if (frame && frame.length > 0) {
            const next = i + frame.length, other = next + 8 <= bytes.length ? read(bytes, next) : null;
            if (next + 8 > bytes.length || other && other.key === frame.key) {
                return frame;
            }
        }
    }
    return null;
}

function mpegReadAc3(b, i) {
    if (b[i] !== 0x0B || b[i + 1] !== 0x77) {
        return null;
    }
    const version = b[i + 5] >> 3, rateCode = b[i + 4] >> 6;
    if (version > 10) {
        const rate = rateCode < 3 ? MPEG_AC3_RATES[rateCode] : MPEG_AC3_RATES[(b[i + 4] >> 4) & 3] / 2, blocks = rateCode < 3 ? [ 1, 2, 3, 6 ][(b[i + 4] >> 4) & 3] : 6;
        const [ channels, layout ] = MPEG_AC3_CHANNELS[(b[i + 4] >> 1) & 7], hasLfe = b[i + 4] & 1, length = 2 * (((b[i + 2] & 7) << 8 | b[i + 3]) + 1);
        return version > 16 || !rate ? null : { name: "E-AC-3", rate, length, key: "e" + rate, bitRate: length * 8 * rate / (blocks * 256) / 1000, channelText: (hasLfe ? channels + ".1" : channels) + " (" + layout + ")" };
    }
    const bitRate = MPEG_AC3_BIT_RATES[(b[i + 4] & 0x3F) >> 1], [ channels, layout ] = MPEG_AC3_CHANNELS[b[i + 6] >> 5], mode = b[i + 6] >> 5;
    if (rateCode === 3 || bitRate === undefined) {
        return null;
    }
    const rate = MPEG_AC3_RATES[rateCode];
    const length = 2 * (rateCode === 0 ? bitRate * 2 : rateCode === 2 ? bitRate * 3 : Math.floor(bitRate * 1000 * 96 / 44100) + (b[i + 4] & 1));
    // The mix levels come before the next two values, depending on the channels.
    let bit = 3 + (mode & 1 && mode !== 1 ? 2 : 0) + (mode & 4 ? 2 : 0) + (mode === 2 ? 2 : 0);
    const bits = b[i + 6] << 8 | b[i + 7], hasLfe = bits >> (15 - bit) & 1;
    bit++;
    return { name: "AC-3", rate, bitRate, length, key: rate + "," + bitRate, channelText: (hasLfe ? channels + ".1" : channels) + " (" + layout + ")",
        service: MPEG_AC3_SERVICES[b[i + 5] & 7], dialogue: bits >> (11 - bit) & 0x1F };
}

function mpegReadDts(b, i) {
    if (b[i] !== 0x7F || b[i + 1] !== 0xFE || b[i + 2] !== 0x80 || b[i + 3] !== 0x01 || i + 11 > b.length) {
        return null;
    }
    const length = ((b[i + 5] & 3) << 12 | b[i + 6] << 4 | b[i + 7] >> 4) + 1, mode = (b[i + 7] & 15) << 2 | b[i + 8] >> 6;
    const rate = MPEG_DTS_RATES[(b[i + 8] >> 2) & 15], bitRate = MPEG_DTS_BIT_RATES[(b[i + 8] & 3) << 3 | b[i + 9] >> 5], channels = MPEG_DTS_CHANNELS[mode], hasLfe = (b[i + 10] >> 1 & 3) !== 0;
    return rate && length > 95 ? { name: "DTS", rate, bitRate, length, key: String(rate), channelText: channels === undefined ? "custom channels" : hasLfe ? channels + ".1 channels" : channels + (channels === 1 ? " channel" : " channels") } : null;
}

function mpegReadAdts(b, i) {
    if (b[i] !== 0xFF || (b[i + 1] & 0xF6) !== 0xF0) {
        return null;
    }
    const rate = MPEG_AAC_RATES[(b[i + 2] >> 2) & 15], length = (b[i + 3] & 3) << 11 | b[i + 4] << 3 | b[i + 5] >> 5;
    return rate && length > 7 ? { rate, length, key: String(rate), channels: [ 0, 1, 2, 3, 4, 5, 6, 8 ][(b[i + 2] & 1) << 2 | b[i + 3] >> 6] } : null;
}

// Reads the header of a video sequence, without the start code. Returns null if it's not valid.
function mpegReadSequence(b) {
    const width = b[0] << 4 | b[1] >> 4, height = (b[1] & 15) << 8 | b[2], aspect = b[3] >> 4, rateCode = b[3] & 15;
    if (b.length < 8 || width === 0 || height === 0 || aspect === 0 || aspect === 15 || !MPEG_FRAME_RATES[rateCode] || !(b[6] & 0x20)) {
        return null;
    }
    const hasIntraMatrix = (b[7] & 2) !== 0;
    return { width, height, aspect, rateCode, bitRate: b[4] << 10 | b[5] << 2 | b[6] >> 6, bufferSize: (b[6] & 0x1F) << 5 | b[7] >> 3, isConstrained: (b[7] & 4) !== 0,
        hasIntraMatrix, hasOtherMatrix: ((hasIntraMatrix ? b[71] : b[7]) & 1) !== 0 };
}

/*
 Reads a video stream, which can be given in parts of any size. Only the headers are of interest, and not
 the slices that contain the actual pictures.
 */
class MpegVideoParser {

    constructor() {
        // The last bytes of the previous part, which could be the start of a start code
        this.carry = new Uint8Array(0);
        this.carryOffset = 0;
        // The start code that is being read, and what came after it so far
        this.unit = null;
        this.codes = new Set();
        this.sequence = null;
        this.sequenceCount = 0;
        this.isMpeg2 = false;
        this.extension = null;
        this.display = null;
        this.sizes = new Set();
        this.groups = [];
        this.pendingGroup = null;
        this.hasGroupHeaders = false;
        this.picture = null;
        this.pictureCounts = {};
        this.fieldCount = 0;
        this.structures = { progressive: 0, interlaced: 0, fields: 0, repeated: 0 };
        this.userData = new Map();
        this.captions = "";
        this.errorCount = 0;
        this.hasEnd = false;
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
                this.codes.add(bytes[i + 3]);
                this.unit = { code: bytes[i + 3], offset: getOffset(i), parts: [], size: 0 };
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
        if (unit && end > start && unit.size < MPEG_MAX_UNIT_SIZE && (unit.code === MPEG_PICTURE || unit.code >= MPEG_USER_DATA)) {
            unit.parts.push(bytes.slice(start, Math.min(end, start + MPEG_MAX_UNIT_SIZE - unit.size)));
            unit.size += unit.parts[unit.parts.length - 1].length;
        }
    }

    finish() {
        this.addToUnit(this.carry, 0, this.carry.length);
        this.finishUnit();
        this.finishPicture();
    }

    finishUnit() {
        const { unit } = this;
        this.unit = null;
        if (!unit || unit.code > 0 && unit.code < MPEG_USER_DATA) {
            return;
        }
        const b = new Uint8Array(unit.size);
        let position = 0;
        unit.parts.forEach((part) => {
            b.set(part, position);
            position += part.length;
        });
        switch (unit.code) {
            case MPEG_SEQUENCE: {
                this.finishPicture();
                const sequence = mpegReadSequence(b);
                if (sequence) {
                    this.sequenceCount++;
                    this.sequence = this.sequence || sequence;
                    this.sizes.add(sequence.width + " × " + sequence.height);
                    this.pendingGroup = this.pendingGroup || { offset: unit.offset };
                }
                break;
            }
            case MPEG_EXTENSION:
                this.readExtension(b);
                break;
            case MPEG_GROUP:
                if (b.length >= 4) {
                    this.finishPicture();
                    const pad = (value) => String(value).padStart(2, "0"), minutes = (b[0] & 3) << 4 | b[1] >> 4, seconds = (b[1] & 7) << 3 | b[2] >> 5;
                    const frame = (b[2] & 0x1F) << 1 | b[3] >> 7;
                    this.hasGroupHeaders = true;
                    this.pendingGroup = { offset: this.pendingGroup ? this.pendingGroup.offset : unit.offset, isClosed: (b[3] & 0x40) !== 0, isBroken: (b[3] & 0x20) !== 0,
                        time: pad(b[0] >> 2 & 0x1F) + ":" + pad(minutes) + ":" + pad(seconds) + (b[0] & 0x80 ? ";" : ":") + pad(frame) };
                }
                break;
            case MPEG_PICTURE:
                if (b.length >= 2) {
                    this.finishPicture();
                    this.picture = { type: (b[1] >> 3) & 7, offset: unit.offset, structure: 3 };
                }
                break;
            case MPEG_USER_DATA:
                this.readUserData(b);
                break;
            case MPEG_SEQUENCE_ERROR:
                this.errorCount++;
                break;
            case MPEG_SEQUENCE_END:
                this.hasEnd = true;
                break;
        }
    }

    readExtension(b) {
        const type = b[0] >> 4;
        if (type === 1 && b.length >= 6) {
            this.isMpeg2 = true;
            this.extension = this.extension || {
                profile: (b[0] & 15) << 4 | b[1] >> 4, isProgressive: (b[1] & 8) !== 0, chroma: (b[1] >> 1) & 3, width: (b[1] & 1) << 1 | b[2] >> 7, height: (b[2] >> 5) & 3,
                bitRate: (b[2] & 0x1F) << 7 | b[3] >> 1, bufferSize: b[4], isLowDelay: (b[5] & 0x80) !== 0, rateFactor: ((b[5] >> 5 & 3) + 1) / ((b[5] & 0x1F) + 1)
            };
        } else if (type === 2 && !this.display) {
            const hasColors = (b[0] & 1) !== 0, i = hasColors ? 4 : 1;
            if (b.length >= i + 4) {
                this.display = { format: (b[0] >> 1) & 7, colors: hasColors ? [ b[1], b[2], b[3] ] : null, width: b[i] << 6 | b[i + 1] >> 2, height: (b[i + 1] & 1) << 13 | b[i + 2] << 5 | b[i + 3] >> 3 };
            }
        } else if (type === 8 && b.length >= 5 && this.picture) {
            Object.assign(this.picture, { structure: b[2] & 3, isTopFirst: (b[3] & 0x80) !== 0, isRepeated: (b[3] & 2) !== 0, isProgressive: (b[4] & 0x80) !== 0 });
        }
    }

    readUserData(b) {
        const matches = (text) => b.length >= text.length && [ ...text ].every((letter, i) => b[i] === letter.charCodeAt(0));
        if (matches("GA94")) {
            this.captions = this.captions || (b[4] === 3 ? "ATSC" : "");
        } else if (matches("CC\x01\xF8")) {
            this.captions = "DVD";
        } else if (b.length > 0) {
            let end = b.length;
            while (end > 0 && b[end - 1] === 0) {
                end--;
            }
            const data = b.subarray(0, end), isText = end > 3 && data.every((value) => value >= 32 && value < 127 || value === 10 || value === 13 || value === 9);
            const text = isText ? decodeString(data).trim() : formatHexBytes(data, 16);
            if (text && (this.userData.has(text) || this.userData.size < 20)) {
                this.userData.set(text, (this.userData.get(text) || 0) + 1);
            }
        }
    }

    // Counts a picture, when everything about it is known.
    finishPicture() {
        const { picture, structures } = this;
        this.picture = null;
        if (!picture) {
            return;
        }
        const type = MPEG_PICTURE_TYPES[picture.type], isField = picture.structure === 1 || picture.structure === 2;
        // The second of two fields belongs to the same picture.
        const isSecond = isField && this.isSecondField;
        this.isSecondField = isField && !isSecond;
        let fields = isField ? 1 : 2;
        if (picture.isRepeated && !isField) {
            structures.repeated++;
            fields = this.extension && this.extension.isProgressive ? (picture.isTopFirst ? 6 : 4) : 3;
        }
        this.fieldCount += fields;
        if (isSecond) {
            return;
        }
        structures[isField ? "fields" : picture.isProgressive ? "progressive" : "interlaced"]++;
        this.pictureCounts[type] = (this.pictureCounts[type] || 0) + 1;
        let group = this.groups[this.groups.length - 1];
        if (!group || this.pendingGroup || type === "I" && !this.hasGroupHeaders) {
            group = Object.assign({ offset: picture.offset, types: "" }, this.pendingGroup);
            this.pendingGroup = null;
            this.groups.push(group);
        }
        group.types += type;
    }

    // Streams of newer formats use the same start codes, but with other types.
    get otherFormat() {
        const { codes } = this, has = (...list) => list.every((group) => group.some((code) => codes.has(code)));
        if (this.sequence) {
            return "";
        }
        return has([ 0x27, 0x47, 0x67 ], [ 0x28, 0x48, 0x68 ]) ? "H.264" : has([ 0x40 ], [ 0x42 ], [ 0x44 ]) ? "H.265" : has([ 0xB6 ]) ? "MPEG-4" : "";
    }

    get frameRate() {
        return this.sequence ? MPEG_FRAME_RATES[this.sequence.rateCode] * (this.extension ? this.extension.rateFactor : 1) : 0;
    }

    // In seconds, going by the number of pictures
    get duration() {
        return this.frameRate > 0 ? this.fieldCount / 2 / this.frameRate : 0;
    }

    get size() {
        const { sequence, extension } = this;
        return [ sequence.width + (extension ? extension.width << 12 : 0), sequence.height + (extension ? extension.height << 12 : 0) ];
    }

    // Returns the size at which the pictures are shown, if their pixels aren't square.
    get shownSize() {
        const { sequence } = this, [ width, height ] = this.size;
        if (!this.isMpeg2) {
            return [ Math.round(width / MPEG_PIXEL_RATIOS[sequence.aspect]), height ];
        }
        const ratio = MPEG_ASPECT_RATIOS[sequence.aspect], { display } = this;
        if (!ratio) {
            return [ width, height ];
        }
        let shape = ratio[0] / ratio[1];
        if (display && display.width > 0 && display.height > 0) {
            // The ratio is that of the display area, which can be a part of the picture. But that area is
            // wrong in some files, so use it only if the picture gets one of the usual shapes.
            const actual = shape * width / display.width * display.height / height;
            shape = [ 4 / 3, 16 / 9 ].some((usual) => Math.abs(actual / usual - 1) < 0.02) ? actual : shape;
        }
        return [ Math.round(height * shape), height ];
    }

    getSummary() {
        if (!this.sequence) {
            return this.otherFormat;
        }
        const [ width, height ] = this.size, [ shownWidth, shownHeight ] = this.shownSize, { structures } = this;
        const parts = [ this.isMpeg2 ? "MPEG-2" : "MPEG-1", width + " × " + height ];
        if (Math.abs(shownWidth / width - 1) > 0.01) {
            parts.push("shown as " + shownWidth + " × " + shownHeight);
        }
        parts.push(formatNumber(this.frameRate, 3) + " fps");
        if (this.isMpeg2 && !this.extension.isProgressive && structures.interlaced + structures.fields > structures.progressive) {
            parts.push("interlaced");
        }
        return parts.join(", ");
    }

    describe(node, isPartial) {
        if (this.otherFormat) {
            return;
        }
        const { sequence, extension, display, structures } = this, atLeast = isPartial ? "At least " : "";
        if (sequence) {
            const child = node.add("Sequence header");
            child.add("Size", this.size.join(" × "));
            if (this.sizes.size > 1) {
                child.add("All sizes", [ ...this.sizes ].join(", "));
            }
            if (this.isMpeg2) {
                const ratio = MPEG_ASPECT_RATIOS[sequence.aspect];
                child.add("Aspect ratio", (sequence.aspect === 1 ? "Square pixels" : ratio ? (sequence.aspect === 4 ? "2.21:1" : ratio.join(":")) : "Unknown") + " (" + sequence.aspect + ")");
            } else {
                child.add("Aspect ratio", (sequence.aspect === 1 ? "Square pixels" : "Pixels are " + formatNumber(1 / MPEG_PIXEL_RATIOS[sequence.aspect]) + " times as wide as high") + " (" + sequence.aspect + ")");
            }
            child.add("Frame rate", formatNumber(this.frameRate, 3) + " fps" + (sequence.rateCode > 8 ? " (not a standard rate)" : ""));
            const bitRate = sequence.bitRate + (extension ? extension.bitRate * 0x40000 : 0);
            child.add("Highest bit rate", !this.isMpeg2 && bitRate === 0x3FFFF ? "Variable" : formatNumber(bitRate * 0.4, 1) + " kbps");
            child.add("Buffer size", (sequence.bufferSize + (extension ? extension.bufferSize << 10 : 0)) * 2048 + " bytes");
            if (!this.isMpeg2) {
                child.add("Constrained parameters", sequence.isConstrained ? "Yes" : "No");
            }
            child.add("Quantization", sequence.hasIntraMatrix || sequence.hasOtherMatrix ? "Custom tables" : "Default tables");
            if (extension) {
                const profile = extension.profile;
                child.add("Profile", profile & 0x80 ? describeEnum(profile, MPEG_SPECIAL_PROFILES)
                    : (MPEG_PROFILES[profile >> 4] || "Unknown") + " profile, " + (MPEG_LEVELS[profile & 15] || "Unknown") + " level");
                child.add("Progressive", extension.isProgressive ? "Yes" : "No");
                child.add("Color components", describeEnum(extension.chroma, MPEG_CHROMA_FORMATS));
                child.add("Low delay", extension.isLowDelay ? "Yes" : "No");
            }
            child.add("Repeated", atLeast + this.sequenceCount + (this.sequenceCount === 1 ? " time" : " times"));
        }
        if (display) {
            const child = node.add("Display");
            child.add("Video format", describeEnum(display.format, MPEG_VIDEO_FORMATS));
            if (display.colors) {
                child.add("Color primaries", describeEnum(display.colors[0], MPEG_COLOR_PRIMARIES));
                child.add("Transfer characteristics", describeEnum(display.colors[1], MPEG_TRANSFERS));
                child.add("Color matrix", describeEnum(display.colors[2], MPEG_MATRICES));
            }
            child.add("Size", display.width + " × " + display.height);
        }
        this.userData.forEach((count, text) => node.add("User data", text + (count > 1 ? " (" + count + " times)" : "")));
        if (this.captions) {
            node.add("Closed captions", "Yes (" + this.captions + ")");
        }
        if (this.errorCount > 0) {
            node.add("Marked errors", this.errorCount);
        }

        const pictureCount = Object.values(this.pictureCounts).reduce((sum, count) => sum + count, 0);
        const pictures = node.add("Pictures", atLeast + pictureCount);
        [ [ "I", "Complete (I)" ], [ "P", "Predicted (P)" ], [ "B", "Predicted in both directions (B)" ], [ "D", "Thumbnails (D)" ], [ "?", "Unknown type" ] ].filter(([ type ]) => this.pictureCounts[type]).forEach(([ type, name ]) => pictures.add(name, this.pictureCounts[type]));
        if (this.isMpeg2 && pictureCount > 0) {
            [ [ "progressive", "Progressive" ], [ "interlaced", "Interlaced" ], [ "fields", "Stored as separate fields" ], [ "repeated", "With repeated fields" ] ].filter(([ key ]) => structures[key] > 0).forEach(([ key, name ]) => pictures.add(name, structures[key]));
        }
        const groups = node.add("Groups of pictures", atLeast + this.groups.length);
        addLimited(groups, this.groups.length, (i) => {
            const { offset, types, time, isClosed, isBroken } = this.groups[i];
            const child = groups.add("Group " + (i + 1), types.length + (types.length === 1 ? " picture" : " pictures") + (time ? ", time code " + time : ""));
            child.add("Position", "at offset " + offset);
            child.add("Pictures, as stored", types.length > 100 ? types.substring(0, 100) + "…" : types);
            if (time) {
                child.add("Closed", isClosed ? "Yes" : "No");
                child.add("Broken link", isBroken ? "Yes" : "No");
            }
        }, MPEG_MAX_GROUPS_SHOWN);
    }
}
