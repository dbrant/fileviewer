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
 MPEG transport streams (ISO 13818-1), as used by digital television, Blu-ray discs, and camcorders. They consist of
 small packets of the same size, each of which belongs to the stream with the number (PID) in its header. Some streams
 contain tables that describe the other ones. Besides those of the standard, these can be tables for European and
 Japanese (DVB, EN 300 468) or American (ATSC, A/65) television.
 */

const TS_PACKET_SIZE = 188;
const TS_NULL_PID = 0x1FFF, TS_ATSC_PID = 0x1FFB;
const TS_TABLE_PIDS = { 0: "Program association", 1: "Conditional access", 2: "Descriptions", 0x10: "Network", 0x11: "Services", 0x12: "Events", 0x13: "Running status", 0x14: "Time", 0x1F: "Selection information", 0x1FFB: "ATSC tables" };
const TS_CHUNK_PACKETS = 640;
// How far to look for the tables that tell what the streams are, before going through all of the packets
const TS_PROBE_SIZE = 1 << 23;
const TS_TAIL_SIZE = 1 << 22;
const TS_MAX_PACKETS_SHOWN = 200;
const TS_MAX_EVENTS_SHOWN = 500;
const TS_MAX_TABLES = 5000;

const TS_STREAM_TYPES = {
    0x01: "MPEG-1 video", 0x02: "MPEG-2 video", 0x03: "MPEG-1 audio", 0x04: "MPEG-2 audio", 0x05: "Private sections", 0x06: "Private data", 0x07: "MHEG", 0x08: "DSM-CC", 0x09: "Auxiliary", 0x0A: "DSM-CC encapsulation",
    0x0B: "DSM-CC messages", 0x0C: "DSM-CC stream descriptors", 0x0D: "DSM-CC sections", 0x0E: "Auxiliary", 0x0F: "AAC", 0x10: "MPEG-4 video", 0x11: "AAC (LATM)", 0x12: "MPEG-4 packets", 0x13: "MPEG-4 sections",
    0x15: "Metadata", 0x16: "Metadata sections", 0x1B: "H.264", 0x1C: "MPEG-4 audio", 0x1D: "MPEG-4 text", 0x1E: "Auxiliary video", 0x1F: "H.264 (scalable)", 0x20: "H.264 (second view)", 0x21: "JPEG 2000 video",
    0x24: "H.265", 0x25: "H.265 (scalable)", 0x33: "H.266", 0x42: "AVS video", 0x80: "Private", 0x81: "AC-3", 0x82: "Subtitles (SCTE 27)", 0x83: "TrueHD", 0x84: "E-AC-3", 0x85: "DTS-HD High Resolution",
    0x86: "Splice information (SCTE 35)", 0x87: "E-AC-3", 0x8A: "DTS", 0xD1: "Dirac", 0xDB: "H.264 (encrypted)", 0xCF: "AAC (encrypted)", 0xC1: "AC-3 (encrypted)", 0xEA: "VC-1"
};
// On Blu-ray discs, and by camcorders
const TS_BLU_RAY_TYPES = { 0x80: "PCM", 0x82: "DTS", 0x85: "DTS-HD High Resolution", 0x86: "DTS-HD Master Audio", 0x90: "Subtitles (PGS)", 0x91: "Menus (IGS)", 0x92: "Text subtitles", 0xA1: "E-AC-3", 0xA2: "DTS-HD" };
const TS_VIDEO_TYPES = [ 0x01, 0x02, 0x10, 0x1B, 0x1E, 0x1F, 0x20, 0x21, 0x24, 0x25, 0x33, 0x42, 0xD1, 0xDB, 0xEA ];
const TS_AUDIO_TYPES = [ 0x03, 0x04, 0x0F, 0x11, 0x1C, 0x81, 0x83, 0x84, 0x87, 0x8A, 0xC1, 0xCF ];
const TS_SECTION_TYPES = [ 0x05, 0x0A, 0x0B, 0x0C, 0x0D, 0x13, 0x16, 0x86 ];
// What a stream contains, by the code of its registration
const TS_REGISTRATIONS = { "AC-3": [ "Audio", "AC-3" ], "EAC3": [ "Audio", "E-AC-3" ], "AC-4": [ "Audio", "AC-4" ], "DTS1": [ "Audio", "DTS" ], "DTS2": [ "Audio", "DTS" ], "DTS3": [ "Audio", "DTS" ], "DTSH": [ "Audio", "DTS-HD" ],
    "Opus": [ "Audio", "Opus" ], "BSSD": [ "Audio", "PCM (SMPTE 302M)" ], "HEVC": [ "Video", "H.265" ], "VC-1": [ "Video", "VC-1" ], "drac": [ "Video", "Dirac" ], "AV01": [ "Video", "AV1" ], "KLVA": [ "Metadata", "KLV" ], "ID3 ": [ "Metadata", "ID3" ],
    "CUEI": [ "Data", "Splice information (SCTE 35)" ], "VANC": [ "Data", "Ancillary data" ] };

const TS_DESCRIPTORS = {
    2: "Video stream", 3: "Audio stream", 4: "Hierarchy", 6: "Data alignment", 7: "Target grid", 8: "Video window", 9: "Conditional access", 11: "System clock", 12: "Multiplex buffer use", 13: "Copyright", 14: "Highest bit rate",
    15: "Private data", 16: "Smoothing buffer", 17: "STD", 18: "IBP", 19: "Carousel", 20: "Association", 27: "MPEG-4 video", 28: "MPEG-4 audio", 40: "AVC video", 42: "AVC timing", 43: "AAC audio", 56: "HEVC video", 0x41: "Service list", 0x42: "Stuffing",
    0x43: "Satellite delivery", 0x44: "Cable delivery", 0x47: "Bouquet name", 0x49: "Countries", 0x4A: "Linkage", 0x4F: "Time-shifted event", 0x50: "Component", 0x53: "CA identifier", 0x58: "Local time offset", 0x5A: "Terrestrial delivery",
    0x5F: "Private data specifier", 0x62: "Frequency list", 0x64: "Data broadcast type", 0x66: "Data broadcast", 0x69: "Program identification", 0x6A: "AC-3", 0x6F: "Application signaling", 0x76: "Content identifier", 0x7A: "E-AC-3", 0x7B: "DTS", 0x7C: "AAC", 0x7F: "Extension",
    0x81: "AC-3", 0x86: "Caption service", 0x87: "Content advisory", 0xA0: "Extended channel name", 0xA1: "Service location", 0xA2: "Time-shifted service", 0xA3: "Component name",
    0xC1: "Copy control", 0xC2: "Origin", 0xC3: "Partial stream time", 0xC4: "Audio component", 0xC8: "Video format"
};
const TS_AUDIO_PURPOSES = { 1: "Clean effects", 2: "Hearing impaired", 3: "Commentary for the visually impaired" };
const TS_SERVICE_TYPES = {
    1: "Digital television", 2: "Digital radio", 3: "Teletext", 4: "Near video on demand", 6: "Mosaic", 7: "FM radio", 10: "Digital radio (advanced codec)", 12: "Data broadcast", 16: "Interactive application (MHP)", 17: "HD television (MPEG-2)",
    22: "SD television (advanced codec)", 25: "HD television (advanced codec)", 31: "UHD television (H.265)", 0xC0: "Data (ARIB)"
};
const TS_RUNNING = [ "Undefined", "Not running", "Starting soon", "Pausing", "Running", "Off the air" ];
const TS_GENRES = [ "", "Movie or drama", "News or current affairs", "Show or game show", "Sports", "Children's program", "Music or dance", "Arts or culture", "Social, political, or economic", "Education, science, or facts", "Leisure or hobbies", "Special" ];
const TS_TELETEXT_TYPES = { 1: "teletext", 2: "teletext subtitles", 3: "additional information", 4: "program schedule", 5: "teletext subtitles for the hearing impaired" };
const TS_BLU_RAY_LAYOUTS = { 1: "mono", 3: "stereo", 4: "3/0", 5: "2/1", 6: "3/1", 7: "2/2", 8: "3/2", 9: "5.1", 10: "3/4", 11: "7.1" };
// Seconds from 1970 to 1980-01-06
const TS_GPS_EPOCH = 315964800;
// The characters from 0xA0 of ISO 6937. Those from 0xC0 to 0xCF are accents, which come before the letter.
const TS_LATIN = " ¡¢£€¥ §¤‘“«←↑→↓°±²³×µ¶·÷’”»¼½¾¿                ―¹®©™♪¬¦    ⅛⅜⅝⅞ΩÆĐªĦ ĲĿŁØŒºÞŦŊŉĸæđðħıĳŀłøœßþŧŋ\xAD";
const TS_ACCENTS = " \u0300\u0301\u0302\u0303\u0304\u0306\u0307\u0308 \u030A\u0327 \u030B\u0328\u030C";

function parseMpegTs(reader) {
    const results = new ResultNode("MPEG transport stream structure");
    try {
        const layout = findTransportPackets(reader, 1 << 16);
        if (!layout) {
            reader.addWarning("No packets of a transport stream were found.");
        } else {
            new TransportStreamParser(reader, results, layout).parse();
        }
    } catch (e) {
        reader.addWarning("Error while reading transport stream: " + e);
    }
    return results;
}

// Checksum of a table. It's zero if it includes the checksum that is at the end of the table.
function tsChecksum(bytes) {
    let crc = 0xFFFFFFFF;
    for (const value of bytes) {
        crc ^= value << 24;
        for (let bit = 0; bit < 8; bit++) {
            crc = crc < 0 ? crc << 1 ^ 0x04C11DB7 : crc << 1;
        }
    }
    return crc >>> 0;
}

function tsDecodeText(bytes) {
    const first = bytes[0];
    let encoding = "", start = 1;
    if (bytes.length === 0) {
        return "";
    }
    if (first >= 1 && first <= 0x0B) {
        encoding = "iso-8859-" + (first + 4);
    } else if (first === 0x10 && bytes.length > 2) {
        encoding = "iso-8859-" + bytes[2];
        start = 3;
    } else {
        encoding = { 0x11: "utf-16be", 0x12: "euc-kr", 0x13: "gb2312", 0x14: "big5", 0x15: "utf-8" }[first] || "";
        start = first < 0x20 ? 1 : 0;
    }
    let text = "";
    try {
        text = encoding ? new TextDecoder(encoding).decode(bytes.subarray(start)) : tsDecodeLatin(bytes.subarray(start));
    } catch (e) {
        text = decodeString(bytes.subarray(start));
    }
    // The control codes are for emphasis and line breaks.
    return text.replace(/[\x8A\uE08A]/g, "\n").replace(/[\0-\x09\x0B-\x1F\x80-\x9F\uE080-\uE09F]/g, "").trim();
}

function tsDecodeLatin(bytes) {
    let text = "";
    for (let i = 0; i < bytes.length; i++) {
        const accent = bytes[i] >= 0xC0 && bytes[i] < 0xD0 ? TS_ACCENTS[bytes[i] - 0xC0] : "";
        if (accent.trim() && i + 1 < bytes.length) {
            text += (String.fromCharCode(bytes[++i]) + accent).normalize("NFC");
        } else {
            text += bytes[i] < 0xA0 ? String.fromCharCode(bytes[i]) : TS_LATIN[bytes[i] - 0xA0];
        }
    }
    return text;
}

// Text of ATSC tables, which can be in several languages and is divided into segments
function tsDecodeMultiple(bytes) {
    const texts = [];
    let position = 1;
    for (let i = 0; i < bytes[0] && position + 4 <= bytes.length; i++) {
        let text = "", isCompressed = false;
        const segmentCount = bytes[position + 3];
        position += 4;
        for (let j = 0; j < segmentCount && position + 3 <= bytes.length; j++) {
            const [ compression, mode, size ] = bytes.subarray(position, position + 3), data = bytes.subarray(position + 3, position + 3 + size);
            position += 3 + size;
            if (compression !== 0) {
                isCompressed = true;
            } else if (mode === 0x3F) {
                text += new TextDecoder("utf-16be").decode(data);
            } else {
                text += String.fromCharCode(...Array.from(data, (value) => mode << 8 | value));
            }
        }
        texts.push(isCompressed ? "(compressed text, can't be shown)" : text);
    }
    return texts.join(" / ");
}

// Text of Japanese television (ARIB STD-B24). There are four active character sets, two of which are selected at a time,
// for the bytes below and above 0x80.
function tsDecodeJapanese(bytes) {
    const KANJI = 0x42, LETTERS = 0x4A, HIRAGANA = 0x30, KATAKANA = 0x31, decoder = new TextDecoder("euc-jp");
    const sets = [ { id: KANJI, size: 2 }, { id: LETTERS, size: 1 }, { id: HIRAGANA, size: 1 }, { id: KATAKANA, size: 1 } ];
    let low = 0, high = 2, single = -1, text = "";
    for (let i = 0; i < bytes.length;) {
        const value = bytes[i++];
        if (value === 0x1B) {
            // Changes the character sets
            const shifts = { 0x6E: [ 2, -1 ], 0x6F: [ 3, -1 ], 0x7E: [ -1, 1 ], 0x7D: [ -1, 2 ], 0x7C: [ -1, 3 ] }[bytes[i]];
            if (shifts) {
                low = shifts[0] < 0 ? low : shifts[0];
                high = shifts[1] < 0 ? high : shifts[1];
                i++;
                continue;
            }
            const size = bytes[i] === 0x24 ? 2 : 1;
            i += size - 1;
            const target = bytes[i] >= 0x28 && bytes[i] <= 0x2B ? bytes[i++] - 0x28 : 0;
            sets[target] = { id: bytes[i++], size };
        } else if (value === 0x0E || value === 0x0F) {
            low = value === 0x0E ? 1 : 0;
        } else if (value === 0x19 || value === 0x1D) {
            single = value === 0x19 ? 2 : 3;
        } else if (value === 0x0D || value === 0x0A) {
            text += "\n";
        } else if (value === 0x20 || value === 0xA0) {
            text += " ";
        } else if ((value & 0x7F) > 0x20 && (value & 0x7F) < 0x7F) {
            const { id, size } = sets[single >= 0 ? single : value < 0x80 ? low : high], code = value & 0x7F, isHiragana = id === HIRAGANA || id === 0x37;
            single = -1;
            if (size === 2) {
                const second = bytes[i++] & 0x7F;
                text += id === 0x3B || code >= 0x75 ? "□" : decoder.decode(Uint8Array.of(code | 0x80, second | 0x80));
            } else if (isHiragana || id === KATAKANA || id === 0x38) {
                text += code >= 0x77 ? (isHiragana ? "ゝゞ" : "ヽヾ")[code - 0x77] || "ー。「」、・"[code - 0x79] : decoder.decode(Uint8Array.of(isHiragana ? 0xA4 : 0xA5, code | 0x80));
            } else {
                text += id === LETTERS || id === 0x36 ? String.fromCharCode(code) : "□";
            }
        }
    }
    return text.normalize("NFKC").trim();
}

function tsReadDecimal(bytes) {
    return bytes.reduce((sum, value) => sum * 100 + (value >> 4) * 10 + (value & 15), 0);
}

// Reads a date (as the number of days since 1858) and time. Returns seconds since 1970, or -1.
function tsReadDate(bytes) {
    const days = bytes[0] << 8 | bytes[1];
    return days === 0xFFFF ? -1 : (days - 40587) * 86400 + tsReadDecimal([ bytes[2] ]) * 3600 + tsReadDecimal([ bytes[3] ]) * 60 + tsReadDecimal([ bytes[4] ]);
}

function tsFormatDuration(seconds) {
    const pad = (value) => String(value).padStart(2, "0");
    return Math.floor(seconds / 3600) + ":" + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

function tsReadLanguage(bytes, position) {
    const text = decodeString(bytes.subarray(position, position + 3));
    return /^[A-Za-z]{3}$/.test(text) ? text : "";
}

// Reads the header of a frame of AAC with LATM. Only some of them contain the format of the sound.
function tsReadLatm(b, i) {
    if (b[i] !== 0x56 || (b[i + 1] & 0xE0) !== 0xE0) {
        return null;
    }
    const length = ((b[i + 1] & 0x1F) << 8 | b[i + 2]) + 3, reader = new VideoBitReader(b.subarray(i + 3, i + length));
    const frame = { length, key: "LATM", rate: 0 }, readValue = () => reader.read((reader.read(2) + 1) * 8);
    try {
        if (reader.flag()) {
            return frame;
        }
        const version = reader.read(1);
        if (version === 1) {
            if (reader.flag()) {
                return frame;
            }
            readValue();
        }
        reader.skip(14);
        if (version === 1) {
            readValue();
        }
        const readType = () => {
            const type = reader.read(5);
            return type === 31 ? 32 + reader.read(6) : type;
        };
        const readRate = () => {
            const code = reader.read(4);
            return code === 15 ? reader.read(24) : MPEG_AAC_RATES[code] || 0;
        };
        const type = readType(), rate = readRate(), channels = reader.read(4);
        frame.name = { 1: "AAC Main", 2: "AAC LC", 5: "HE-AAC", 29: "HE-AAC v2" }[type] || "AAC (type " + type + ")";
        frame.rate = type === 5 || type === 29 ? readRate() : rate;
        frame.channels = [ 0, 1, 2, 3, 4, 5, 6, 8 ][channels] || 0;
    } catch (e) {
        // The configuration isn't complete.
    }
    return frame;
}

class TransportStreamParser {

    constructor(reader, results, layout) {
        Object.assign(this, { reader, results, layout });
        this.streams = new Map();
        this.programs = new Map();
        this.services = new Map();
        this.isBluRay = false;
        this.isJapanese = false;
        this.isProbe = true;
        this.isTail = false;
        this.tables = new ResultNode("Tables");
        this.knownTables = new Set();
        this.otherTables = new Map();
        this.atscPids = new Set([ TS_ATSC_PID ]);
        this.times = [];
        this.gpsOffset = 0;
        this.resetCounts();
    }

    resetCounts() {
        this.packetCount = 0;
        this.nullCount = 0;
        this.damagedCount = 0;
        this.lostCount = 0;
        this.syncLossCount = 0;
    }

    parse() {
        const { reader, results, layout } = this, length = reader.length(), { start, size } = layout;
        // The streams can come before the tables that describe them, so read those first.
        this.readPackets(start, Math.min(length, start + TS_PROBE_SIZE));
        this.isProbe = false;
        this.streams.clear();
        this.resetCounts();
        const isPartial = length - start > READER_SCAN_LIMIT, end = isPartial ? start + READER_SCAN_LIMIT : length;
        this.readPackets(start, end);
        this.streams.forEach((stream) => {
            if (stream.video) {
                stream.video.finish();
            }
        });
        if (isPartial) {
            this.isTail = true;
            this.readPackets(this.findNext(Math.max(end, length - TS_TAIL_SIZE), length), length);
        }

        const atLeast = isPartial ? "At least " : "", total = (length - start) / size;
        results.add("Format", "MPEG-2 transport stream" + (size === 192 ? ", with the time of arrival of each packet (as on Blu-ray discs and by camcorders)" : ""));
        results.add("Packets", (isPartial ? "About " : "") + Math.floor(total) + ", of " + size + " bytes each" + (size > 192 ? ", which includes " + (size - TS_PACKET_SIZE) + " bytes for error correction" : ""));
        const packetStart = start - layout.prefix;
        if (packetStart > 0) {
            results.add("Start of the first packet", "at offset " + packetStart);
        }
        const mainProgram = this.addDuration(start, end, isPartial);
        this.addTimes();
        const videos = [ ...this.streams.values() ].filter((stream) => stream.video), camera = videos.map((stream) => stream.video.camera).find((item) => item);
        if (camera) {
            if (camera.name) {
                results.add("Camera", camera.name);
            }
            if (camera.firstDate) {
                results.add("Recorded", camera.firstDate);
            }
        }
        if (this.nullCount > 0) {
            results.add("Empty packets", atLeast + this.nullCount + " (" + formatNumber(this.nullCount / this.packetCount * 100, 1) + "%)");
        }
        [ [ "Lost packets", this.lostCount, "At least " ], [ "Packets marked as damaged", this.damagedCount, atLeast ], [ "Interruptions by other data", this.syncLossCount, atLeast ] ].filter(([ , count ]) => count > 0).forEach(([ name, count, prefix ]) => results.add(name, prefix + count));

        this.describeAll(isPartial, mainProgram);
        this.otherTables.forEach((count, key) => this.tables.add("Other table", key + ", " + count + (count === 1 ? " time" : " times")));
        if (this.tables.nodes.length > 0) {
            this.tables.value = this.tables.nodes.length + " different";
            results.addResult(this.tables);
        }

        if (this.programs.size === 0) {
            reader.addWarning("The tables that describe the streams are missing, so these were recognized by their content.");
        }
        if ([ ...this.streams.values() ].some((stream) => stream.scrambledCount > stream.packetCount / 2)) {
            reader.addWarning("Some of the streams are encrypted, so their details can't be shown.");
        }
        const names = [ ...this.services.values() ].map((service) => service.name).filter((name) => name);
        const kind = videos.some((stream) => stream.video.sequence) ? "video" : [ ...this.streams.values() ].some((stream) => stream.kind === "Audio") ? "audio" : "data";
        reader.setFormatDetails({ description: "MPEG transport stream (" + (camera ? "AVCHD " + kind : names.length === 1 ? names[0] : this.programs.size > 1 ? this.programs.size + " programs" : kind) + ")." });
    }

    // Goes through the packets up to a certain position. The positions are those of the first byte of a header.
    readPackets(position, end) {
        const { reader } = this, { size } = this.layout;
        while (position >= 0 && position + TS_PACKET_SIZE <= end) {
            const count = Math.min(TS_CHUNK_PACKETS, Math.floor((end - position - TS_PACKET_SIZE) / size) + 1);
            const chunk = reader.bytesAt(position, (count - 1) * size + TS_PACKET_SIZE);
            let i = 0;
            while (i < count && chunk[i * size] === 0x47) {
                this.readPacket(chunk.subarray(i * size, i * size + TS_PACKET_SIZE), position + i * size);
                i++;
            }
            position += i * size;
            if (i < count) {
                this.syncLossCount++;
                position = this.findNext(position, end);
            }
        }
    }

    // Finds the next packet that is followed by two others, or by the end.
    findNext(position, end) {
        const { reader } = this, { size } = this.layout;
        for (;;) {
            position = reader.indexOf([ 0x47 ], position + 1, end);
            if (position < 0 || [ 1, 2 ].every((i) => position + i * size >= reader.length() || reader.byteAt(position + i * size) === 0x47)) {
                return position;
            }
        }
    }

    getStream(pid) {
        let stream = this.streams.get(pid);
        if (!stream) {
            stream = { pid, isTable: false, packetCount: 0, counter: -1, lostCount: 0, scrambledCount: 0, section: null, header: null, info: null, kind: "", codec: "", name: "", streamId: -1, unitCount: 0, size: 0, units: [],
                timeline: new MpegTimeline(), tail: new MpegTimeline(), clock: new MpegTimeline(), probe: [], probeSize: 0, video: null };
            for (const program of this.programs.values()) {
                stream.info = stream.info || program.streams.find((item) => item.pid === pid) || null;
            }
            if (stream.info) {
                Object.assign(stream, this.getKind(stream.info));
            }
            // Programs can use the numbers that are reserved for certain tables in European television.
            stream.isTable = !stream.info && (pid in TS_TABLE_PIDS || this.atscPids.has(pid) || [ ...this.programs.values() ].some((program) => program.pid === pid));
            this.setVideoParser(stream);
            this.streams.set(pid, stream);
        }
        return stream;
    }

    readPacket(b, offset) {
        const pid = (b[1] & 0x1F) << 8 | b[2], hasError = (b[1] & 0x80) !== 0, isStart = (b[1] & 0x40) !== 0, control = b[3] >> 4 & 3;
        if (!this.isTail) {
            this.packetCount++;
            this.damagedCount += hasError ? 1 : 0;
            this.nullCount += pid === TS_NULL_PID ? 1 : 0;
        }
        if (hasError || pid === TS_NULL_PID) {
            return;
        }
        const stream = this.getStream(pid), hasPayload = (control & 1) !== 0, counter = b[3] & 15;
        let position = 4, isDiscontinuous = false;
        if (control & 2) {
            const size = b[4];
            isDiscontinuous = size > 0 && (b[5] & 0x80) !== 0;
            if (size >= 7 && b[5] & 0x10 && !this.isProbe && !this.isTail) {
                stream.clock.add(((b[6] << 24 | b[7] << 16 | b[8] << 8 | b[9]) >>> 0) * 2 + (b[10] >> 7));
            }
            position += 1 + size;
        }
        if (!this.isTail) {
            stream.packetCount++;
        }
        if (!hasPayload || position >= TS_PACKET_SIZE) {
            return;
        }
        // The same packet can be sent twice.
        if (stream.counter === counter && !isDiscontinuous && !isStart) {
            return;
        }
        if (!this.isTail && stream.counter >= 0 && !isDiscontinuous && counter !== (stream.counter + 1 & 15)) {
            const lost = counter - stream.counter - 1 & 15;
            stream.lostCount += lost;
            this.lostCount += lost;
            stream.section = null;
        }
        stream.counter = counter;
        if (b[3] & 0xC0) {
            stream.scrambledCount++;
            return;
        }
        const data = b.subarray(position);
        if (stream.isTable && pid > 1 && isStart && data[0] === 0 && data[1] === 0 && data[2] === 1) {
            stream.isTable = false;
        }
        if (stream.isTable) {
            if (!this.isTail) {
                this.readTablePart(stream, data, isStart, offset);
            }
        } else if (!this.isProbe) {
            this.readStreamPart(stream, data, isStart, offset, offset + position);
        }
    }

    // Tables can span several packets, and a packet can contain several tables.
    readTablePart(stream, data, isStart, offset) {
        if (isStart) {
            const next = 1 + data[0];
            if (stream.section) {
                this.addToTable(stream, data.subarray(1, next), offset);
            }
            stream.section = { data: new Uint8Array(0), offset };
            this.addToTable(stream, data.subarray(next), offset);
        } else if (stream.section) {
            this.addToTable(stream, data, offset);
        }
    }

    addToTable(stream, data, offset) {
        let { section } = stream, bytes = videoJoin([ section.data, data ]);
        while (bytes.length >= 3) {
            const size = 3 + ((bytes[1] & 0x0F) << 8 | bytes[2]);
            if (bytes[0] === 0xFF) {
                // The rest of the packet is empty.
                stream.section = null;
                return;
            }
            if (bytes.length < size) {
                break;
            }
            this.readTable(stream.pid, bytes.subarray(0, size), section.offset);
            bytes = bytes.subarray(size);
            section = { data: null, offset };
        }
        stream.section = { data: bytes, offset: section.offset };
    }

    readTable(pid, b, offset) {
        const id = b[0], hasHeader = (b[1] & 0x80) !== 0;
        if (this.isProbe && id !== 0 && id !== 2 && id !== 0xC7 || !hasHeader && (id < 0x70 || id > 0x7E)) {
            return;
        }
        if (id === 0x70 || id === 0x73) {
            if (b.length >= 8) {
                this.times.push(tsReadDate(b.subarray(3, 8)));
            }
        } else if (id === 0xCD && b.length >= 14) {
            this.gpsOffset = b[13];
            this.times.push(TS_GPS_EPOCH + new DataReader(b).uintBeAt(9) - b[13]);
        }
        if (hasHeader && (b.length < 12 || tsChecksum(b) !== 0)) {
            return;
        }
        // Most tables are repeated all the time. The time is a new one each time.
        const isTime = id === 0x70 || id === 0x73 || id === 0xCD, key = (this.isProbe ? "?" : "") + pid + "," + id + "," + (isTime ? "" : tsChecksum(b.subarray(0, b.length - 4)) + "," + b.length);
        if (this.knownTables.has(key) || this.knownTables.size > TS_MAX_TABLES) {
            return;
        }
        this.knownTables.add(key);
        // Without the checksum
        const body = hasHeader ? b.subarray(0, b.length - 4) : b, node = this.describeTable(pid, body);
        if (node && !this.isProbe) {
            node.nodes.unshift(new ResultNode("Position", "at offset " + offset + ", " + b.length + " bytes" + (b.length > 183 ? " in several packets" : "")), new ResultNode("PID", toHex(pid, 4)));
            this.tables.addResult(node);
        } else if (!node && !this.isProbe) {
            const name = "Type " + toHex(id, 2) + ", PID " + toHex(pid, 4);
            this.otherTables.set(name, (this.otherTables.get(name) || 0) + 1);
        }
    }

    // Returns a description of a table, or null if it's not a known one.
    describeTable(pid, b) {
        const view = new DataReader(b), id = b[0], number = b.length >= 5 ? view.ushortBeAt(3) : 0;
        const start = (name) => {
            const node = new ResultNode(name);
            node.add("Version", b[5] >> 1 & 0x1F);
            return node;
        };
        try {
            if (id === 0x00) {
                return this.describeAssociation(start("Program association table"), view, number);
            } else if (id === 0x01) {
                const node = start("Conditional access table");
                this.addDescriptors(node, b.subarray(8));
                return node;
            } else if (id === 0x02) {
                return this.describeMap(start("Program map table"), pid, view, number);
            } else if (id === 0x40 || id === 0x41) {
                return this.describeNetwork(start(id === 0x40 ? "Network table" : "Network table (other network)"), view, number);
            } else if (id === 0x42 || id === 0x46) {
                return this.describeServices(start(id === 0x42 ? "Service table" : "Service table (other stream)"), view, number, id === 0x42);
            } else if (id === 0x4A) {
                const node = start("Bouquet table");
                node.add("Number of the bouquet", number);
                this.addDescriptors(node, b.subarray(10, 10 + (view.ushortBeAt(8) & 0xFFF)));
                return node;
            } else if (id >= 0x4E && id < 0x70) {
                return this.describeEvents(start(id < 0x50 ? "Current and next event" : "Schedule of events"), view, number, id === 0x4E || id >= 0x50 && id < 0x60);
            } else if (id === 0x70 || id === 0x73) {
                const node = new ResultNode(id === 0x70 ? "Time" : "Time and offset");
                node.value = this.formatTime(tsReadDate(b.subarray(3, 8)));
                return node;
            } else if (id === 0x7F) {
                return this.describeSelection(start("Selection information table"), view);
            } else if (id === 0xC7) {
                return this.describeAtscGuide(start("Master guide table (ATSC)"), view);
            } else if (id === 0xC8 || id === 0xC9) {
                return this.describeAtscChannels(start(id === 0xC8 ? "Terrestrial channels (ATSC)" : "Cable channels (ATSC)"), view, number);
            } else if (id === 0xCB) {
                return this.describeAtscEvents(start("Events (ATSC)"), view, number);
            } else if (id === 0xCC) {
                const node = start("Description of an event (ATSC)");
                node.add("Text", tsDecodeMultiple(b.subarray(13)));
                return node;
            } else if (id === 0xCD) {
                const node = start("Time (ATSC)");
                node.add("Time", this.formatTime(TS_GPS_EPOCH + view.uintBeAt(9) - b[13]));
                return node;
            }
        } catch (e) {
            // A table with a wrong size inside
            const node = new ResultNode("Damaged table");
            node.add("Type", toHex(id, 2));
            return node;
        }
        return null;
    }

    decodeText(bytes) {
        return this.isJapanese ? tsDecodeJapanese(bytes) : tsDecodeText(bytes);
    }

    formatTime(seconds) {
        return seconds < 0 ? "Undefined" : formatDate(seconds * 1000);
    }

    describeAssociation(node, view, number) {
        node.add("Number of the stream", number);
        for (let i = 8; i + 4 <= view.length(); i += 4) {
            const program = view.ushortBeAt(i), pid = view.ushortBeAt(i + 2) & 0x1FFF;
            node.add(program === 0 ? "Network table" : "Program " + program, "PID " + toHex(pid, 4));
            if (program > 0 && !this.programs.has(program)) {
                this.programs.set(program, { number: program, pid, clockPid: -1, streams: [], node: null, isKnown: false });
                const stream = this.streams.get(pid);
                if (stream) {
                    stream.isTable = true;
                }
            }
        }
        return node;
    }

    describeMap(node, pid, view, number) {
        const clockPid = view.ushortBeAt(8) & 0x1FFF, infoSize = view.ushortBeAt(10) & 0xFFF, streams = [];
        node.add("Program", number);
        node.add("PID of the clock", toHex(clockPid, 4));
        const info = this.addDescriptors(node, view.bytesAt(12, infoSize));
        if (info.registration === "HDMV") {
            this.isBluRay = true;
        }
        for (let i = 12 + infoSize; i + 5 <= view.length();) {
            const type = view.byteAt(i), size = view.ushortBeAt(i + 3) & 0xFFF, child = node.add("Stream " + toHex(view.ushortBeAt(i + 1) & 0x1FFF, 4), describeEnum(type, this.getTypeNames()));
            streams.push(Object.assign({ pid: view.ushortBeAt(i + 1) & 0x1FFF, type }, this.addDescriptors(child, view.bytesAt(i + 5, size))));
            i += 5 + size;
        }
        const program = this.programs.get(number) || { number, pid, node: null };
        // The list of streams can change during a recording.
        const known = program.isKnown ? program.streams : [];
        Object.assign(program, { clockPid, isKnown: true, streams: known.concat(streams.filter((stream) => !known.some((other) => other.pid === stream.pid))) });
        this.programs.set(number, program);
        return node;
    }

    getTypeNames() {
        return this.isBluRay ? Object.assign({}, TS_STREAM_TYPES, TS_BLU_RAY_TYPES) : TS_STREAM_TYPES;
    }

    describeNetwork(node, view, number) {
        node.add("Number of the network", number);
        const size = view.ushortBeAt(8) & 0xFFF;
        this.addDescriptors(node, view.bytesAt(10, size));
        for (let i = 12 + size; i + 6 <= view.length();) {
            const infoSize = view.ushortBeAt(i + 4) & 0xFFF, child = node.add("Stream " + view.ushortBeAt(i), "of network " + view.ushortBeAt(i + 2));
            this.addDescriptors(child, view.bytesAt(i + 6, infoSize));
            i += 6 + infoSize;
        }
        return node;
    }

    describeServices(node, view, number, isActual) {
        const network = view.ushortBeAt(8);
        node.add("Number of the stream", number);
        node.add("Original network", network);
        this.isJapanese = this.isJapanese || [ 4, 6, 7, 10 ].includes(network) || network >= 0x7880 && network < 0x7FE9;
        for (let i = 11; i + 5 <= view.length();) {
            const id = view.ushortBeAt(i), size = view.ushortBeAt(i + 3) & 0xFFF, child = node.add("Service " + id);
            const info = this.addDescriptors(child, view.bytesAt(i + 5, size));
            child.value = info.service ? info.service.name : "";
            child.add("Status", describeEnum(view.byteAt(i + 3) >> 5, TS_RUNNING));
            child.add("Encrypted", view.byteAt(i + 3) & 0x10 ? "Yes" : "No");
            if (isActual && info.service) {
                this.services.set(id, info.service);
            }
            i += 5 + size;
        }
        return node;
    }

    // This is in recordings of only some programs of a stream.
    describeSelection(node, view) {
        const size = view.ushortBeAt(8) & 0xFFF;
        this.addDescriptors(node, view.bytesAt(10, size));
        for (let i = 10 + size; i + 4 <= view.length();) {
            const number = view.ushortBeAt(i), infoSize = view.ushortBeAt(i + 2) & 0xFFF, child = node.add("Service " + number);
            const info = this.addDescriptors(child, view.bytesAt(i + 4, infoSize));
            if (info.service) {
                this.services.set(number, info.service);
            }
            if (info.title && this.programs.has(number)) {
                const program = this.programs.get(number);
                program.events = (program.events || new Set()).add(info.title);
            }
            i += 4 + infoSize;
        }
        return node;
    }

    describeEvents(node, view, number, isActual) {
        node.add("Service", number + (isActual ? "" : " (of another stream)"));
        const events = [];
        for (let i = 14; i + 12 <= view.length();) {
            const size = view.ushortBeAt(i + 10) & 0xFFF;
            events.push({ id: view.ushortBeAt(i), start: tsReadDate(view.bytesAt(i + 2, 5)), duration: view.bytesAt(i + 7, 3), status: view.byteAt(i + 10) >> 5, info: view.bytesAt(i + 12, size) });
            i += 12 + size;
        }
        addLimited(node, events.length, (i) => {
            const { id, start, duration, status, info } = events[i], child = node.add("Event " + id);
            child.add("Start", this.formatTime(start));
            child.add("Duration", duration.every((value) => value === 0xFF) ? "Undefined" : tsFormatDuration(tsReadDecimal([ duration[0] ]) * 3600 + tsReadDecimal([ duration[1] ]) * 60 + tsReadDecimal([ duration[2] ])));
            child.add("Status", describeEnum(status, TS_RUNNING));
            const { title } = this.addDescriptors(child, info);
            child.value = title || "";
            if (isActual && title && this.programs.has(number)) {
                const program = this.programs.get(number);
                program.events = (program.events || new Set()).add(title);
            }
        }, TS_MAX_EVENTS_SHOWN);
        return node;
    }

    describeAtscGuide(node, view) {
        for (let i = 11, count = view.ushortBeAt(9); count > 0 && i + 11 <= view.length(); count--) {
            const type = view.ushortBeAt(i), pid = view.ushortBeAt(i + 2) & 0x1FFF;
            const name = type < 2 ? "Terrestrial channels" : type < 4 ? "Cable channels" : type === 4 ? "Description of the channels" : type >= 0x100 && type < 0x180 ? "Events " + (type - 0x100) : type >= 0x200 && type < 0x280 ? "Descriptions of events " + (type - 0x200)
                : type >= 0x301 && type < 0x400 ? "Ratings" : "Type " + toHex(type, 4);
            node.add(name, "PID " + toHex(pid, 4) + ", " + view.uintBeAt(i + 5) + " bytes");
            this.atscPids.add(pid);
            if (this.streams.has(pid)) {
                this.streams.get(pid).isTable = true;
            }
            i += 11 + (view.ushortBeAt(i + 9) & 0xFFF);
        }
        return node;
    }

    describeAtscChannels(node, view, number) {
        node.add("Number of the stream", number);
        for (let i = 10, count = view.byteAt(9); count > 0 && i + 32 <= view.length(); count--) {
            const name = decodeString(view.bytesAt(i, 14), "utf-16be").trim(), bits = view.uintBeAt(i + 14) >>> 8, program = view.ushortBeAt(i + 24), size = view.ushortBeAt(i + 30) & 0x3FF;
            const major = bits >> 10 & 0x3FF, minor = bits & 0x3FF, channel = (major & 0x3F0) === 0x3F0 ? ((major & 15) << 10) + minor : major + "." + minor;
            const child = node.add("Channel " + channel, name);
            child.add("Program", program);
            child.add("Source", view.ushortBeAt(i + 28));
            this.addDescriptors(child, view.bytesAt(i + 32, size));
            this.services.set(program, { name: name + " (channel " + channel + ")", source: view.ushortBeAt(i + 28) });
            i += 32 + size;
        }
        return node;
    }

    describeAtscEvents(node, view, number) {
        node.add("Source", number);
        for (let i = 10, count = view.byteAt(9); count > 0 && i + 10 <= view.length(); count--) {
            const titleSize = view.byteAt(i + 9), title = tsDecodeMultiple(view.bytesAt(i + 10, titleSize)), size = view.ushortBeAt(i + 10 + titleSize) & 0xFFF, child = node.add("Event " + (view.ushortBeAt(i) & 0x3FFF), title);
            child.add("Start", this.formatTime(TS_GPS_EPOCH + view.uintBeAt(i + 2) - this.gpsOffset));
            child.add("Duration", tsFormatDuration(view.uintBeAt(i + 5) & 0xFFFFF));
            this.addDescriptors(child, view.bytesAt(i + 12 + titleSize, size));
            i += 12 + titleSize + size;
        }
        return node;
    }

    // Adds the descriptors to the node, and returns what's needed for describing the streams.
    addDescriptors(node, b) {
        const info = { registration: "", languages: [], notes: [], codec: "", kind: "", service: null, title: "" };
        for (let i = 0; i + 2 <= b.length; i += 2 + b[i + 1]) {
            const tag = b[i], data = b.subarray(i + 2, i + 2 + b[i + 1]), view = new DataReader(data);
            try {
                this.addDescriptor(node, tag, data, view, info);
            } catch (e) {
                node.add((TS_DESCRIPTORS[tag] || "Descriptor " + toHex(tag, 2)) + " (damaged)", formatHexBytes(data));
            }
        }
        return info;
    }

    addDescriptor(node, tag, data, view, info) {
        const setCodec = (kind, codec) => {
            info.kind = info.kind || kind;
            info.codec = info.codec || codec;
        };
        const addLanguage = (language, note) => {
            if (language && !info.languages.includes(language)) {
                info.languages.push(language);
            }
            if (note && !info.notes.includes(note)) {
                info.notes.push(note);
            }
        };
        const decimal = (position, count) => tsReadDecimal([ ...view.bytesAt(position, count) ]);
        switch (tag) {
            case 0x05: {
                const code = view.getAsciiStringAt(0, 4);
                node.add("Registration", /^[ -~]{4}$/.test(code) ? code : formatHexBytes(data));
                info.registration = info.registration || code;
                if (TS_REGISTRATIONS[code]) {
                    setCodec(...TS_REGISTRATIONS[code]);
                }
                return;
            }
            case 0x09:
                node.add("Conditional access", "System " + toHex(view.ushortBeAt(0), 4) + ", PID " + toHex(view.ushortBeAt(2) & 0x1FFF, 4));
                return;
            case 0x0A:
                for (let i = 0; i + 4 <= data.length; i += 4) {
                    const language = tsReadLanguage(data, i), purpose = TS_AUDIO_PURPOSES[data[i + 3]] || "";
                    node.add("Language", (language || formatHexBytes(data.subarray(i, i + 3))) + (purpose ? " (" + purpose.toLowerCase() + ")" : ""));
                    addLanguage(language, purpose.toLowerCase());
                }
                return;
            case 0x0E:
                node.add("Highest bit rate", formatNumber((view.uintBeAt(0) >>> 8 & 0x3FFFFF) * 0.4, 1) + " kbps");
                return;
            case 0x28:
                node.add("AVC video", describeEnum(data[0], H264_PROFILES) + ", level " + view.byteAt(2) / 10);
                return;
            case 0x40:
                node.add("Name of the network", this.decodeText(data));
                return;
            case 0x43:
                node.add("Satellite", formatNumber(decimal(0, 4) / 100000, 5) + " GHz, " + decimal(4, 2) / 10 + "° " + (data[6] & 0x80 ? "east" : "west") + ", " + formatNumber(Math.floor(decimal(7, 4) / 10) / 10000, 4) + " million symbols per second");
                return;
            case 0x44:
                node.add("Cable", formatNumber(decimal(0, 4) / 10000, 4) + " MHz, " + formatNumber(Math.floor(decimal(7, 4) / 10) / 10000, 4) + " million symbols per second");
                return;
            case 0x5D:
                for (let i = 0; i + 5 <= data.length;) {
                    const providerSize = view.byteAt(i + 3), nameSize = view.byteAt(i + 4 + providerSize), provider = this.decodeText(view.bytesAt(i + 4, providerSize));
                    node.add("Name in one language", this.decodeText(view.bytesAt(i + 5 + providerSize, nameSize)) + " (" + tsReadLanguage(data, i) + ")" + (provider ? ", by " + provider : ""));
                    i += 5 + providerSize + nameSize;
                }
                return;
            case 0xC2:
                this.isJapanese = this.isJapanese || view.matches(0, "JPN");
                break;
            case 0x5A:
                node.add("Terrestrial", formatNumber(view.uintBeAt(0) / 100000, 5) + " MHz, bandwidth " + ([ "8", "7", "6", "5" ][data[4] >> 5] || "unknown") + " MHz");
                return;
            case 0x48: {
                const providerSize = view.byteAt(1), nameSize = view.byteAt(2 + providerSize);
                info.service = { type: data[0], provider: this.decodeText(view.bytesAt(2, providerSize)), name: this.decodeText(view.bytesAt(3 + providerSize, nameSize)) };
                node.add("Name", info.service.name);
                node.add("Provider", info.service.provider);
                node.add("Type", describeEnum(data[0], TS_SERVICE_TYPES));
                return;
            }
            case 0x4D: {
                const titleSize = view.byteAt(3), title = this.decodeText(view.bytesAt(4, titleSize)), text = this.decodeText(view.bytesAt(5 + titleSize, view.byteAt(4 + titleSize)));
                node.add("Title", title + " (" + tsReadLanguage(data, 0) + ")");
                if (text) {
                    node.add("Text", text);
                }
                info.title = info.title || title;
                return;
            }
            case 0x4E: {
                const size = view.byteAt(4);
                for (let i = 5; i < 5 + size && i < data.length;) {
                    const nameSize = view.byteAt(i), textSize = view.byteAt(i + 1 + nameSize);
                    node.add(this.decodeText(view.bytesAt(i + 1, nameSize)) || "Detail", this.decodeText(view.bytesAt(i + 2 + nameSize, textSize)));
                    i += 2 + nameSize + textSize;
                }
                const text = this.decodeText(view.bytesAt(6 + size, view.byteAt(5 + size)));
                if (text) {
                    node.add("Description, part " + ((data[0] >> 4) + 1), text);
                }
                return;
            }
            case 0x52:
                node.add("Component number", view.byteAt(0));
                return;
            case 0x54:
                for (let i = 0; i + 2 <= data.length; i += 2) {
                    node.add("Genre", (TS_GENRES[data[i] >> 4] || "Unknown") + " (" + toHex(data[i], 2) + ")");
                }
                return;
            case 0x55:
                for (let i = 0; i + 4 <= data.length; i += 4) {
                    node.add("Age rating", (data[i + 3] > 0 && data[i + 3] < 16 ? "From " + (data[i + 3] + 3) + " years" : toHex(data[i + 3], 2)) + " (" + tsReadLanguage(data, i) + ")");
                }
                return;
            case 0x56:
            case 0x46:
                for (let i = 0; i + 5 <= data.length; i += 5) {
                    const language = tsReadLanguage(data, i), type = TS_TELETEXT_TYPES[data[i + 3] >> 3] || "unknown type";
                    node.add("Teletext", "Page " + ((data[i + 3] & 7) || 8) + data[i + 4].toString(16).padStart(2, "0") + ", " + type + (language ? " (" + language + ")" : ""));
                    addLanguage(language);
                }
                setCodec("Teletext", "Teletext");
                return;
            case 0x59:
                for (let i = 0; i + 8 <= data.length; i += 8) {
                    const language = tsReadLanguage(data, i), type = data[i + 3], isForDeaf = type >= 0x20 && type < 0x28;
                    node.add("Subtitles", (language || "Unknown language") + (isForDeaf ? ", for the hearing impaired" : ""));
                    addLanguage(language, isForDeaf ? "for the hearing impaired" : "");
                }
                setCodec("Subtitles", "DVB subtitles");
                return;
            case 0x6A:
            case 0x81:
                setCodec("Audio", "AC-3");
                break;
            case 0x7A:
                setCodec("Audio", "E-AC-3");
                break;
            case 0x7B:
                setCodec("Audio", "DTS");
                break;
            case 0x7C:
                setCodec("Audio", "AAC");
                break;
            case 0x7F:
                if (data[0] === 0x80 && info.codec === "Opus") {
                    node.add("Channels", view.byteAt(1) || "2 (dual mono)");
                    info.channels = data[1] || 2;
                    return;
                }
                if (data[0] === 0x15) {
                    setCodec("Audio", "AC-4");
                }
                break;
            case 0xA0: {
                const name = tsDecodeMultiple(data);
                if (name) {
                    node.add("Extended name", name);
                    return;
                }
                break;
            }
            case 0xFD:
                if (view.length() >= 2 && view.ushortBeAt(0) === 8) {
                    setCodec("Subtitles", "ARIB captions");
                    node.add("Data", "ARIB captions");
                    return;
                }
                break;
        }
        node.add(TS_DESCRIPTORS[tag] || "Descriptor " + toHex(tag, 2), data.length > 0 ? formatHexBytes(data) : "");
    }

    // Finds out what a stream of a program contains.
    getKind(info) {
        const { type } = info, isDisc = this.isBluRay && type in TS_BLU_RAY_TYPES, name = this.getTypeNames()[type];
        if (info.codec && (type === 0x06 || type >= 0x80 && !isDisc)) {
            return { kind: info.kind, codec: info.codec };
        }
        if (isDisc) {
            return { kind: type >= 0x90 && type < 0x93 ? "Subtitles" : "Audio", codec: name };
        }
        if (type === 0x80 && !this.isBluRay) {
            // American cable television uses this number for MPEG-2.
            return { kind: "Video", codec: "MPEG-2 video" };
        }
        if (type === 0x06 || type === 0x82) {
            // This will be recognized by its content.
            return { kind: "", codec: "" };
        }
        const kind = TS_VIDEO_TYPES.includes(type) ? "Video" : TS_AUDIO_TYPES.includes(type) ? "Audio" : type === 0x15 ? "Metadata" : "Data";
        return { kind, codec: name || "", isSections: TS_SECTION_TYPES.includes(type) };
    }

    setVideoParser(stream) {
        if (stream.kind === "Video" && !stream.video) {
            stream.video = /^MPEG-[12] video/.test(stream.codec) ? new MpegVideoParser() : /^H\.26[45]$/.test(stream.codec) ? new NalVideoParser(stream.codec === "H.265") : null;
        }
    }

    // Reads part of a stream of video, sound, or other data. This consists of units with a header.
    readStreamPart(stream, data, isStart, offset, dataOffset) {
        if (stream.isSections) {
            stream.size += data.length;
            return;
        }
        if (isStart) {
            stream.header = { parts: [], size: 0, offset };
        }
        const { header } = stream;
        if (!header) {
            // The start of the unit is missing, or its header is complete.
            this.readContent(stream, data, dataOffset);
            return;
        }
        // The header is usually in one packet, but doesn't have to be.
        header.parts.push(data);
        const bytes = header.parts.length === 1 ? data : videoJoin(header.parts), id = bytes[3];
        if (bytes.length < 9) {
            return;
        }
        if (bytes[0] !== 0 || bytes[1] !== 0 || bytes[2] !== 1) {
            stream.header = null;
            stream.isSections = stream.unitCount === 0 && !stream.kind;
            return;
        }
        const hasDetails = ![ MPEG_STREAM_MAP, MPEG_PADDING, MPEG_PRIVATE_2, 0xF0, 0xF1, 0xF2, 0xF8, 0xFF ].includes(id) && (bytes[6] & 0xC0) === 0x80, size = hasDetails ? 9 + bytes[8] : 6;
        if (bytes.length < size) {
            return;
        }
        stream.header = null;
        const time = hasDetails && bytes[7] & 0x80 && size >= 14 ? mpegReadTime(bytes, 9) : -1;
        if (this.isTail) {
            if (time >= 0) {
                stream.tail.add(time);
            }
            return;
        }
        if (hasDetails && bytes[6] & 0x30) {
            stream.scrambledCount = stream.packetCount;
        }
        stream.unitCount++;
        stream.streamId = id;
        if (time >= 0) {
            stream.timeline.add(time);
        }
        if (stream.units.length < TS_MAX_PACKETS_SHOWN) {
            stream.units.push({ offset: header.offset, time, start: stream.size });
        }
        const content = bytes.subarray(size);
        if (!stream.kind) {
            this.recognize(stream, id, content);
        }
        // On Blu-ray discs, the header of PCM is in front of each part.
        const isPcm = stream.codec === "PCM";
        if (isPcm && stream.unitCount === 1) {
            stream.start = content.slice(0, 4);
        }
        this.readContent(stream, content, dataOffset + data.length - content.length);
    }

    readContent(stream, data, offset) {
        if (this.isTail || stream.unitCount === 0 && !stream.kind) {
            return;
        }
        stream.size += data.length;
        if (stream.video) {
            stream.video.feed(data, offset);
        } else if (stream.kind === "Audio" && stream.probeSize < MPEG_AUDIO_PROBE_SIZE) {
            stream.probe.push(data.slice());
            stream.probeSize += data.length;
        }
    }

    // Finds out what a stream contains that isn't described by any table.
    recognize(stream, id, data) {
        const view = new DataReader(data);
        if (id >= 0xE0 && id < 0xF0) {
            for (let i = view.indexOf(MPEG_START_CODE, 0); i >= 0 && i + 5 < data.length; i = view.indexOf(MPEG_START_CODE, i + 1)) {
                const code = data[i + 3], next = data[i + 4];
                const codec = code === MPEG_SEQUENCE || code === MPEG_GROUP || code === MPEG_PICTURE ? "MPEG-2 video" : (code === 0x46 || code === 0x40) && next === 1 ? "H.265" : code === 9 || code === 0x67 || code === 0x27 ? "H.264" : "";
                if (codec) {
                    Object.assign(stream, { kind: "Video", codec });
                    this.setVideoParser(stream);
                    return;
                }
            }
        } else if (id >= 0xC0 && id < 0xE0) {
            Object.assign(stream, { kind: "Audio", codec: tsReadLatm(data, 0) ? "AAC (LATM)" : "" });
        } else if (id === MPEG_PRIVATE_1 || id === 0xFD) {
            if (mpegFindFrame(data, mpegReadAc3)) {
                Object.assign(stream, { kind: "Audio", codec: "AC-3" });
            } else if (mpegFindFrame(data, mpegReadDts)) {
                Object.assign(stream, { kind: "Audio", codec: "DTS" });
            } else if (data[0] >= 0x10 && data[0] < 0x20 && (data[1] === 2 || data[1] === 3) && data[2] === 0x2C) {
                Object.assign(stream, { kind: "Teletext", codec: "Teletext" });
            } else if (data[0] === 0x20 && data[1] === 0) {
                Object.assign(stream, { kind: "Subtitles", codec: "DVB subtitles" });
            }
        }
    }

    // The streams that tell how long something is
    getTimedStreams(list) {
        const main = list.filter((stream) => (stream.kind === "Video" || stream.kind === "Audio") && stream.timeline.first >= 0);
        return main.length > 0 ? main : list.filter((stream) => stream.timeline.first >= 0);
    }

    getProgramStreams(program) {
        return program.streams.map((info) => this.streams.get(info.pid)).filter((stream) => stream);
    }

    // In seconds. The property to use is that of the first part of the file.
    getDuration(streams) {
        const timed = this.getTimedStreams(streams), rate = Math.max(0, ...streams.map((stream) => stream.video ? stream.video.frameRate : 0));
        if (timed.length === 0) {
            return Math.max(0, ...streams.map((stream) => stream.clock.duration));
        }
        const first = Math.min(...timed.map((stream) => stream.timeline.first)), last = Math.max(...timed.map((stream) => stream.timeline.last));
        const longest = Math.max(...timed.map((stream) => stream.timeline.duration)), total = (last - first) / MPEG_CLOCK;
        // If there are jumps in time, each stream has its own.
        const isSimple = timed.every((stream) => stream.timeline.jumps === 0) && total < longest + 10;
        // The last picture is also shown for some time.
        return (isSimple ? total : longest) + (rate > 0 ? 1 / rate : 0);
    }

    // Returns the program that takes up the most space.
    addDuration(start, end, isPartial) {
        const { results, reader } = this, sizeOf = (program) => this.getProgramStreams(program).reduce((sum, stream) => sum + stream.packetCount, 0);
        const program = [ ...this.programs.values() ].sort((a, b) => sizeOf(b) - sizeOf(a))[0] || null;
        const own = program ? this.getProgramStreams(program) : [], streams = this.getTimedStreams(own).length > 0 || own.some((stream) => stream.clock.duration > 0) ? own : [ ...this.streams.values() ];
        const length = reader.length(), partial = this.getDuration(streams);
        if (partial <= 0) {
            return program;
        }
        let duration = partial, prefix = "";
        if (isPartial) {
            // The time at the end of the file is reliable only if it fits with what came before.
            const estimate = partial * (length - start) / (end - start), main = this.getTimedStreams(streams).sort((a, b) => b.packetCount - a.packetCount)[0];
            const total = main ? (main.tail.last - main.timeline.first) / MPEG_CLOCK : 0;
            const isReliable = main && main.timeline.jumps === 0 && main.tail.jumps === 0 && main.tail.last > main.timeline.last && total > estimate / 3 && total < estimate * 3;
            duration = isReliable ? total : estimate;
            prefix = isReliable ? "" : "About ";
        }
        results.add("Duration", prefix + formatDuration(duration));
        results.add("Average bit rate", formatNumber((end - start) * 8 / partial / 1000, 1) + " kbps");
        const jumps = Math.max(0, ...this.getTimedStreams(streams).map((stream) => stream.timeline.jumps));
        if (jumps > 0) {
            results.add("Jumps in time", (isPartial ? "At least " : "") + jumps);
        }
        return program;
    }

    // The time of the broadcast
    addTimes() {
        const times = this.times.filter((time) => time > 0);
        if (times.length > 0) {
            const first = this.formatTime(Math.min(...times.slice(0, 10000))), last = this.formatTime(times[times.length - 1]);
            this.results.add("Broadcast", first + (last === first ? "" : " to " + last));
        }
    }

    describeAll(isPartial, mainProgram) {
        const { results } = this, used = new Set(), counts = {};
        const programs = [ ...this.programs.values() ].filter((program) => this.getProgramStreams(program).length > 0);
        programs.sort((a, b) => (b === mainProgram) - (a === mainProgram) || a.number - b.number).forEach((program) => {
            const node = results.add("Program " + program.number), service = this.services.get(program.number);
            if (service) {
                node.value = service.name;
                if (service.provider) {
                    node.add("Provider", service.provider);
                }
                if (service.type !== undefined) {
                    node.add("Type", describeEnum(service.type, TS_SERVICE_TYPES));
                }
            }
            if (program.events) {
                node.add("Events", [ ...program.events ].slice(0, 20).join("; "));
            }
            node.add("PID of its table", toHex(program.pid, 4));
            node.add("PID of its clock", toHex(program.clockPid, 4));
            const streams = this.getProgramStreams(program), duration = this.getDuration(streams);
            if (programs.length > 1 && duration > 0 && !isPartial) {
                node.add("Duration", formatDuration(duration));
            }
            const ownCounts = {}, order = [ "Video", "Audio" ];
            streams.sort((a, b) => (order.indexOf(a.kind) + 3) % 3 - (order.indexOf(b.kind) + 3) % 3);
            streams.forEach((stream) => {
                used.add(stream.pid);
                this.describeStream(node, stream, isPartial, ownCounts);
            });
            const missing = program.streams.filter((info) => !this.streams.has(info.pid));
            if (missing.length > 0) {
                node.add("Streams without any data", missing.map((info) => toHex(info.pid, 4) + " (" + (this.getKind(info).codec || "unknown") + ")").join(", "));
            }
        });
        const empty = [ ...this.programs.values() ].filter((program) => !programs.includes(program));
        if (empty.length > 0) {
            results.add("Programs that aren't in this file", empty.map((program) => program.number + (this.services.has(program.number) ? " (" + this.services.get(program.number).name + ")" : "")).join(", "));
        }

        const others = [ ...this.streams.values() ].filter((stream) => !used.has(stream.pid) && !stream.isTable);
        const parent = programs.length > 0 && others.length > 0 ? results.add("Other streams", others.length) : results;
        others.sort((a, b) => a.pid - b.pid);
        addLimited(parent, others.length, (i) => {
            this.describeStream(parent, others[i], isPartial, counts);
        });
        const tables = [ ...this.streams.values() ].filter((stream) => stream.isTable).sort((a, b) => a.pid - b.pid);
        if (tables.length > 0) {
            const node = results.add("Streams of tables", tables.length);
            tables.forEach((stream) => {
                const program = [ ...this.programs.values() ].find((item) => item.pid === stream.pid);
                node.add("PID " + toHex(stream.pid, 4), (TS_TABLE_PIDS[stream.pid] || (program ? "Program map" : "ATSC tables")) + ", " + stream.packetCount + (stream.packetCount === 1 ? " packet" : " packets"));
            });
        }
    }

    describeStream(parent, stream, isPartial, counts) {
        const { info, kind, video } = stream, atLeast = isPartial ? "At least " : "", isEncrypted = stream.scrambledCount > stream.packetCount / 2;
        const label = kind || (stream.unitCount > 0 && !info ? "Unknown" : "Data");
        counts[label] = (counts[label] || 0) + 1;
        const node = parent.add(label + " stream " + counts[label]);
        node.add("PID", toHex(stream.pid, 4));
        if (info) {
            node.add("Type", describeEnum(info.type, this.getTypeNames()));
        }
        if (stream.streamId >= 0) {
            node.add("Stream ID", toHex(stream.streamId, 2));
        }
        const summary = video ? video.getSummary() : kind === "Audio" && !isEncrypted ? this.describeAudio(node, stream) : "";
        node.value = (summary || stream.codec || info && this.getTypeNames()[info.type] || "") + (info && info.languages.length > 0 ? " (" + info.languages.concat(info.notes).join(", ") + ")" : "");
        if (isEncrypted) {
            node.add("Encrypted", "Yes");
        }
        node.add("Transport packets", atLeast + stream.packetCount);
        if (stream.lostCount > 0) {
            node.add("Lost packets", "At least " + stream.lostCount);
        }
        if (stream.size > 0) {
            node.add("Size", atLeast + stream.size + " bytes");
        }
        const { timeline } = stream;
        if (timeline.first >= 0) {
            node.add("First time stamp", mpegFormatTime(timeline.first));
            if (timeline.duration > 1 && (kind === "Video" || kind === "Audio")) {
                node.add("Average bit rate", formatNumber(stream.size * 8 / timeline.duration / 1000, 1) + " kbps");
            }
        }
        if (video) {
            video.describe(node, isPartial);
        }
        if (stream.unitCount > 0) {
            const units = node.add("Units (PES packets)", atLeast + stream.unitCount);
            stream.units.forEach(({ offset, time, start }, i) => {
                const end = i + 1 < stream.units.length ? stream.units[i + 1].start : stream.unitCount === stream.units.length ? stream.size : -1;
                units.add("Unit " + (i + 1), "at offset " + offset + (end >= 0 ? ", " + (end - start) + " bytes" : "") + (time >= 0 ? ", time " + mpegFormatTime(time) : ""));
            });
            if (stream.unitCount > stream.units.length) {
                units.add("…", "and " + (stream.unitCount - stream.units.length) + " more");
            }
        }
    }

    describeAudio(node, stream) {
        const { codec, probe, start, info } = stream, channelText = (count) => count + (count === 1 ? " channel" : " channels");
        const add = (name, rate, channels) => {
            node.add("Sample rate", rate + " Hz");
            node.add("Channels", channels);
            return name + ", " + rate + " Hz, " + channels;
        };
        if (codec === "PCM") {
            if (!start || start.length < 4) {
                return codec;
            }
            const bits = [ 0, 16, 20, 24 ][start[3] >> 6], rate = { 1: 48000, 4: 96000, 5: 192000 }[start[2] & 15] || 0;
            node.add("Bits per sample", bits || "Unknown");
            return add("PCM", rate || "unknown", TS_BLU_RAY_LAYOUTS[start[2] >> 4] || "unknown channels") + (bits ? ", " + bits + " bits" : "");
        }
        if (codec === "Opus") {
            return codec + (info && info.channels ? ", 48000 Hz, " + channelText(info.channels) : "");
        }
        if (codec === "AAC (LATM)") {
            const bytes = videoJoin(probe);
            for (let i = 0; i + 8 < bytes.length; i++) {
                const frame = tsReadLatm(bytes, i);
                if (frame && frame.rate > 0 && (i + frame.length >= bytes.length || tsReadLatm(bytes, i + frame.length))) {
                    return add(frame.name + " (LATM)", frame.rate, frame.channels ? channelText(frame.channels) : "unknown channels");
                }
            }
            return codec;
        }
        const known = /AC-3/.test(codec) ? "AC-3" : /^DTS/.test(codec) ? "DTS" : /^(MPEG|AAC$|$)/.test(codec) ? "" : null;
        if (known === null) {
            return codec;
        }
        const summary = mpegDescribeAudio(node, { probe, codec: known });
        // DTS-HD consists of ordinary DTS and additional data.
        return codec.startsWith("DTS-HD") && summary !== known ? codec + summary.substring(3) : summary === known ? codec : summary;
    }
}
