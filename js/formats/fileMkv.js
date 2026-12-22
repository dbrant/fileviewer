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

const MKV_CODEC_NAMES = {
    "V_MPEG4/ISO/AVC": "H.264", "V_MPEGH/ISO/HEVC": "H.265", "V_MPEGI/ISO/VVC": "H.266", "V_AV1": "AV1", "V_AVS2": "AVS2", "V_AVS3": "AVS3", "V_VP8": "VP8", "V_VP9": "VP9",
    "V_MPEG1": "MPEG-1", "V_MPEG2": "MPEG-2", "V_MPEG4/ISO/SP": "MPEG-4 Simple Profile", "V_MPEG4/ISO/ASP": "MPEG-4 Advanced Simple Profile",
    "V_MPEG4/ISO/AP": "MPEG-4 Advanced Profile", "V_MPEG4/MS/V3": "Microsoft MPEG-4 V3", "V_THEORA": "Theora", "V_DIRAC": "Dirac", "V_PRORES": "ProRes", "V_FFV1": "FFV1",
    "V_MJPEG": "Motion JPEG", "V_UNCOMPRESSED": "Uncompressed", "V_REAL/RV10": "RealVideo 1", "V_REAL/RV20": "RealVideo G2", "V_REAL/RV30": "RealVideo 8",
    "V_REAL/RV40": "RealVideo 9", "V_QUICKTIME": "QuickTime codec", "V_MS/VFW/FOURCC": "Windows codec",
    "A_AAC": "AAC", "A_AC3": "AC-3", "A_EAC3": "E-AC-3", "A_DTS": "DTS", "A_DTS/EXPRESS": "DTS Express", "A_DTS/LOSSLESS": "DTS-HD Master Audio", "A_TRUEHD": "TrueHD", "A_MLP": "MLP",
    "A_OPUS": "Opus", "A_VORBIS": "Vorbis", "A_FLAC": "FLAC", "A_ALAC": "Apple Lossless", "A_MPEG/L1": "MP1", "A_MPEG/L2": "MP2", "A_MPEG/L3": "MP3", "A_TTA1": "True Audio",
    "A_WAVPACK4": "WavPack", "A_PCM/INT/LIT": "PCM, little-endian", "A_PCM/INT/BIG": "PCM, big-endian", "A_PCM/FLOAT/IEEE": "PCM, floating point", "A_ATRAC/AT1": "ATRAC1",
    "A_REAL/14_4": "RealAudio 1", "A_REAL/28_8": "RealAudio 2", "A_REAL/COOK": "RealAudio Cook", "A_REAL/SIPR": "RealAudio Sipro", "A_REAL/ATRC": "RealAudio ATRAC3",
    "A_QUICKTIME": "QuickTime codec", "A_QUICKTIME/QDMC": "QDesign Music", "A_QUICKTIME/QDM2": "QDesign Music 2", "A_MS/ACM": "Windows codec",
    "S_TEXT/UTF8": "SubRip", "S_TEXT/ASCII": "SubRip", "S_TEXT/ASS": "Advanced SubStation Alpha", "S_TEXT/SSA": "SubStation Alpha", "S_ASS": "Advanced SubStation Alpha",
    "S_SSA": "SubStation Alpha", "S_TEXT/WEBVTT": "WebVTT", "S_TEXT/USF": "Universal Subtitle Format", "S_VOBSUB": "DVD subtitles", "S_HDMV/PGS": "Blu-ray subtitles (PGS)",
    "S_HDMV/TEXTST": "Blu-ray text subtitles", "S_DVBSUB": "DVB subtitles", "S_KATE": "Kate", "S_ARIBSUB": "ARIB captions", "S_IMAGE/BMP": "Bitmaps", "B_VOBBTN": "DVD buttons",
    "D_WEBVTT/SUBTITLES": "WebVTT", "D_WEBVTT/CAPTIONS": "WebVTT captions", "D_WEBVTT/DESCRIPTIONS": "WebVTT descriptions", "D_WEBVTT/METADATA": "WebVTT metadata"
};

// Sound formats that many browsers don't support, with the type to ask the browser about
const MKV_SOUND_TYPES = { "A_AC3": "ac-3", "A_EAC3": "ec-3", "A_DTS": "dtsc", "A_TRUEHD": "mlpa", "A_MLP": "mlpa" };

const MKV_TRACK_TYPES = { 1: "Video", 2: "Audio", 3: "Mixed", 16: "Logo", 17: "Subtitles", 18: "Buttons", 32: "Control", 33: "Metadata" };
const MKV_LACING_NAMES = [ "", "Xiph", "fixed-size", "EBML" ];

const MKV_EBML = 0x1A45DFA3, MKV_SEGMENT = 0x18538067, MKV_CLUSTER = 0x1F43B675, MKV_VOID = 0xEC, MKV_CRC = 0xBF;
const MKV_TIMESTAMP = 0xE7, MKV_SIMPLE_BLOCK = 0xA3, MKV_BLOCK_GROUP = 0xA0, MKV_BLOCK = 0xA1, MKV_BLOCK_DURATION = 0x9B, MKV_REFERENCE_BLOCK = 0xFB;

// The main parts of a segment: clusters, information, tracks, seek information, index, attachments,
// chapters, and tags
const MKV_SEGMENT_PARTS = [ MKV_CLUSTER, 0x1549A966, 0x1654AE6B, 0x114D9B74, 0x1C53BB6B, 0x1941A469, 0x1043A770, 0x1254C367 ];

const MKV_MAX_DEPTH = 20;
const MKV_MAX_CHILDREN = 1000;
const MKV_MAX_CUE_POINTS = 200;
const MKV_MAX_CLUSTERS = 1000;
// The blocks inside of clusters are listed only for this many.
const MKV_MAX_DETAILED_CLUSTERS = 10;
const MKV_MAX_BLOCKS = 200;
// How many clusters to skip one by one when there's no other way to find what comes after them
const MKV_MAX_SKIPPED_CLUSTERS = 2000;
const MKV_MAX_DAMAGE_WARNINGS = 10;
const MKV_MAX_CRC_SIZE = 1 << 24;
const MKV_MAX_TEXT_SHOWN = 1000;
// Any size beyond this is the result of damage.
const MKV_MAX_FILE_SIZE = Math.pow(2, 45);

function parseMkv(reader) {
    const results = new ResultNode("Matroska structure");
    const parser = new MkvParser(reader);
    const elements = new ResultNode("Elements");
    try {
        parser.read(elements);
    } catch (e) {
        reader.addWarning("Error while reading Matroska: " + e);
    }
    try {
        parser.addSummary(results);
    } catch (e) {
        reader.addWarning("Error while describing the tracks: " + e);
    }
    results.addResult(elements);
    if (parser.cover) {
        reader.setEmbeddedPreview(parser.cover.blob);
    }
    return results;
}

// Formats a time in nanoseconds, as a position within the recording.
function mkvFormatTime(time) {
    const pad = (n, digits) => String(n).padStart(digits, "0");
    const total = Math.round(Math.abs(time) / 1000000), seconds = Math.floor(total / 1000);
    return (time < 0 ? "-" : "") + Math.floor(seconds / 3600) + ":" + pad(Math.floor(seconds / 60) % 60, 2) + ":" + pad(seconds % 60, 2) + "." + pad(total % 1000, 3);
}

// The values of the elements inside of another are kept by name, since there can be several of each.
// Returns the first one.
function mkvGet(values, name, fallback) {
    const items = values && values.get(name);
    return items && items[0].value !== null ? items[0].value : fallback;
}

function mkvDescribeLanguage(code) {
    let name = "";
    try {
        name = new Intl.DisplayNames([ "en" ], { type: "language", fallback: "none" }).of(code);
    } catch (e) {
        // Not a valid code
    }
    return name ? name + " (" + code + ")" : code;
}

/*
 A file consists of elements in the EBML format, a binary equivalent of XML. The first one is a header.
 The other, called a segment, has everything else. Its largest part is a series of clusters, which
 contain blocks, each with one or more frames of a track.
 */
class MkvParser {

    constructor(reader) {
        this.reader = reader;
        this.header = null;
        this.segments = [];
        this.segment = null;
        this.damageCount = 0;
        this.isTruncated = false;
        this.hasBadChecksum = false;
        this.cover = null;
    }

    read(node) {
        const { reader } = this;
        const length = reader.length();
        let position = 0;
        while (position < length) {
            const element = this.readHeader(position, length);
            if (element && element.id === MKV_SEGMENT) {
                position = this.readSegment(node, element);
            } else if (element && [ MKV_EBML, MKV_VOID ].includes(element.id)) {
                this.clampEnd(element, length);
                const { value } = this.addElement(node, element, 0);
                if (element.id === MKV_EBML && !this.header) {
                    this.header = value;
                }
                position = element.end;
            } else {
                node.add("Other data", (length - position) + " bytes, at offset " + position);
                break;
            }
        }
        if (this.segments.length === 0) {
            reader.addWarning("The file has no content.");
        }
        if (this.damageCount > MKV_MAX_DAMAGE_WARNINGS) {
            reader.addWarning("The file is damaged in " + (this.damageCount - MKV_MAX_DAMAGE_WARNINGS) + " more places.");
        }
    }

    addDamage(message) {
        this.damageCount++;
        if (this.damageCount <= MKV_MAX_DAMAGE_WARNINGS) {
            this.reader.addWarning(message);
        }
    }

    // Reads the identifier and size of an element. Both have a variable length, given by the number of
    // zero bits that they start with. Returns null if there's no valid element.
    readHeader(position, end) {
        const { reader } = this;
        const idLength = Math.clz32(reader.byteAt(position)) - 23;
        if (idLength > 4 || position + idLength >= end) {
            return null;
        }
        let id = 0;
        for (let i = 0; i < idLength; i++) {
            id = id * 256 + reader.byteAt(position + i);
        }
        const sizeStart = position + idLength, first = reader.byteAt(sizeStart), sizeLength = Math.clz32(first) - 23;
        if (sizeLength > 8 || sizeStart + sizeLength > end) {
            return null;
        }
        const mask = 0xFF >> sizeLength;
        let size = first & mask, isUnknown = size === mask;
        for (let i = 1; i < sizeLength; i++) {
            const byte = reader.byteAt(sizeStart + i);
            size = size * 256 + byte;
            isUnknown = isUnknown && byte === 0xFF;
        }
        const start = sizeStart + sizeLength;
        const [ name, type ] = MATROSKA_ELEMENTS[id] || [ "Unknown element " + toHex(id), "b" ];
        // Live recordings don't have the size of a segment or cluster. It ends where another one starts.
        return { id, name, type, position, start, end: isUnknown ? end : start + size, isUnknown };
    }

    // Makes sure that an element doesn't extend beyond the one that contains it.
    clampEnd(element, end) {
        if (element.end <= end) {
            return;
        }
        if (end < this.reader.length()) {
            this.addDamage("The " + element.name + " at offset " + element.position + " is larger than the element that contains it.");
        } else if (element.end > MKV_MAX_FILE_SIZE) {
            this.addDamage("The " + element.name + " at offset " + element.position + " has an invalid size.");
        } else if (!this.isTruncated) {
            this.isTruncated = true;
            this.reader.addWarning("The file is truncated. At least " + (element.end - end) + " bytes are missing.");
        }
        element.end = end;
    }

    readSegment(parent, segment) {
        const { reader } = this;
        const node = parent.add("Segment", segment.isUnknown ? "Unknown size" : (segment.end - segment.start) + " bytes, at offset " + segment.position);
        this.clampEnd(segment, reader.length());
        const state = this.segment = {
            start: segment.start, end: segment.end, timestampScale: 1000000, info: null, tracks: [], stats: new Map(), seekTargets: [],
            clusterCount: 0, clusterTime: 0, skippedCount: 0, isPartial: false, lastTime: 0
        };
        this.segments.push(state);
        let position = segment.start;
        while (position < segment.end) {
            const element = this.readHeader(position, segment.end);
            if (element && segment.isUnknown && [ MKV_EBML, MKV_SEGMENT ].includes(element.id)) {
                return position;
            }
            if (!element || !this.isSegmentPart(element, segment.end)) {
                position = this.recover(position, segment.end);
                continue;
            }
            if (element.id === MKV_CLUSTER) {
                position = position - segment.start > READER_SCAN_LIMIT ? this.skipCluster(element) : this.readCluster(node, element);
                continue;
            }
            this.clampEnd(element, segment.end);
            this.addElement(node, element, 1);
            position = element.end;
        }
        if (state.clusterCount > MKV_MAX_CLUSTERS) {
            node.add("…", "and " + (state.clusterCount - MKV_MAX_CLUSTERS) + " more Cluster elements");
        }
        if (state.isPartial) {
            node.add("…", "and more Cluster elements, which weren't examined because the file is large");
        }
        return segment.end;
    }

    // Unknown elements are allowed. But if there's nothing valid after it, it's probably not an element.
    isSegmentPart(element, end) {
        if (MKV_SEGMENT_PARTS.includes(element.id) || element.id === MKV_VOID || element.id === MKV_CRC) {
            return true;
        }
        if (element.end >= end) {
            return element.end === end && !element.isUnknown;
        }
        const next = this.readHeader(element.end, end);
        return next !== null && (MKV_SEGMENT_PARTS.includes(next.id) || next.id === MKV_VOID);
    }

    // Returns the position of the next part of the segment, or its end.
    recover(position, end) {
        const limit = Math.min(end, position + READER_SCAN_LIMIT);
        const next = MKV_SEGMENT_PARTS.reduce((nearest, id) => {
            const found = this.reader.indexOf([ id >>> 24, (id >> 16) & 0xFF, (id >> 8) & 0xFF, id & 0xFF ], position + 1, nearest);
            return found >= 0 ? found : nearest;
        }, limit);
        this.addDamage("The file is damaged. There is no valid element at offset " + position + (next < limit ? ", and the next one is at " + next + "." : "."));
        return next < limit ? next : end;
    }

    // In large files, only the first clusters are examined. Uses the seek information to find what comes
    // after them. Returns its position.
    skipCluster(cluster) {
        const { segment } = this;
        segment.isPartial = true;
        const targets = segment.seekTargets.filter((target) => target > cluster.position && target < segment.end);
        if (targets.length > 0) {
            return Math.min(...targets);
        }
        if (!cluster.isUnknown && segment.skippedCount < MKV_MAX_SKIPPED_CLUSTERS) {
            segment.skippedCount++;
            this.clampEnd(cluster, segment.end);
            return cluster.end;
        }
        this.reader.addWarning("This file is very large, so only a part of it was examined.");
        return segment.end;
    }

    readCluster(parent, cluster) {
        const { reader, segment } = this;
        const isListed = segment.clusterCount < MKV_MAX_CLUSTERS, isDetailed = segment.clusterCount < MKV_MAX_DETAILED_CLUSTERS;
        const node = isListed ? parent.add("Cluster") : new ResultNode();
        const sizeText = cluster.isUnknown ? "Unknown size" : (cluster.end - cluster.start) + " bytes";
        this.clampEnd(cluster, segment.end);
        segment.clusterCount++;
        segment.clusterTime = 0;
        let position = cluster.start, blockCount = 0;
        while (position < cluster.end) {
            const element = this.readHeader(position, cluster.end);
            if (element && cluster.isUnknown && (MKV_SEGMENT_PARTS.includes(element.id) || element.id === MKV_EBML || element.id === MKV_SEGMENT)) {
                break;
            }
            if (!element) {
                position = this.leaveCluster(cluster, position);
                break;
            }
            this.clampEnd(element, cluster.end);
            if (element.id === MKV_TIMESTAMP) {
                segment.clusterTime = Number(this.readValue(element) || 0);
            }
            const isBlock = element.id === MKV_SIMPLE_BLOCK || element.id === MKV_BLOCK_GROUP;
            if (isBlock) {
                blockCount++;
                this.countBlock(element);
            } else if (element.id === MKV_CRC) {
                this.verifyChecksum(element, cluster.end);
            }
            if (isDetailed && (!isBlock || blockCount <= MKV_MAX_BLOCKS)) {
                this.addElement(node, element, 2);
            }
            position = element.end;
        }
        if (isDetailed && blockCount > MKV_MAX_BLOCKS) {
            node.add("…", "and " + (blockCount - MKV_MAX_BLOCKS) + " more blocks");
        }
        node.value = mkvFormatTime(segment.clusterTime * segment.timestampScale) + ", " + blockCount + (blockCount === 1 ? " block, " : " blocks, ") + sizeText
            + ", at offset " + cluster.position;
        return position;
    }

    // Continues after a cluster that has invalid data.
    leaveCluster(cluster, position) {
        if (this.isTruncated && cluster.end === this.segment.end) {
            return cluster.end;
        }
        const next = cluster.end < this.segment.end ? this.readHeader(cluster.end, this.segment.end) : null;
        if (!cluster.isUnknown && (cluster.end === this.segment.end || (next && this.isSegmentPart(next, this.segment.end)))) {
            this.addDamage("The file is damaged. The Cluster at offset " + cluster.position + " has invalid data at offset " + position + ".");
            return cluster.end;
        }
        return this.recover(position, this.segment.end);
    }

    // Adds a block to the totals of its track.
    countBlock(element) {
        const { segment } = this;
        let block = element, isKeyframe = false, duration = 0;
        if (element.id === MKV_BLOCK_GROUP) {
            block = null;
            isKeyframe = true;
            for (let position = element.start; position < element.end;) {
                const child = this.readHeader(position, element.end);
                if (!child) {
                    break;
                }
                child.end = Math.min(child.end, element.end);
                if (child.id === MKV_BLOCK) {
                    block = child;
                } else if (child.id === MKV_REFERENCE_BLOCK) {
                    // Depends on another block.
                    isKeyframe = false;
                } else if (child.id === MKV_BLOCK_DURATION) {
                    duration = Number(this.readValue(child) || 0);
                }
                position = child.end;
            }
        }
        const info = block ? this.readBlock(block) : null;
        if (!info) {
            return;
        }
        if (!segment.stats.has(info.track)) {
            segment.stats.set(info.track, { frames: 0, keyframes: 0, size: 0, first: Infinity, last: -Infinity });
        }
        const stats = segment.stats.get(info.track);
        stats.frames += info.frames;
        stats.size += info.size;
        stats.keyframes += info.isKeyframe || isKeyframe ? 1 : 0;
        stats.first = Math.min(stats.first, info.time);
        stats.last = Math.max(stats.last, info.time);
        segment.lastTime = Math.max(segment.lastTime, info.time + duration);
    }

    // Reads the header of a block. Returns null if it's too short.
    readBlock({ id, start, end }) {
        const { reader } = this;
        const trackLength = start < end ? Math.clz32(reader.byteAt(start)) - 23 : 9;
        const position = start + trackLength;
        if (trackLength > 4 || position + 3 > end) {
            return null;
        }
        let track = reader.byteAt(start) & (0xFF >> trackLength);
        for (let i = 1; i < trackLength; i++) {
            track = track * 256 + reader.byteAt(start + i);
        }
        const flags = reader.byteAt(position + 2), lacing = (flags >> 1) & 3;
        return {
            track, lacing,
            time: this.segment.clusterTime + reader.shortBeAt(position),
            isKeyframe: id === MKV_SIMPLE_BLOCK && (flags & 0x80) !== 0,
            isInvisible: (flags & 8) !== 0,
            isDiscardable: id === MKV_SIMPLE_BLOCK && (flags & 1) !== 0,
            ...this.readLacing(lacing, position + 3, end)
        };
    }

    // Counts the frames in the data of a block, and the size of all of them. If there are several, the
    // data starts with a list of their sizes, except for the last one.
    readLacing(lacing, position, end) {
        const { reader } = this;
        if (!lacing || position >= end) {
            return { frames: 1, size: end - position };
        }
        const frames = reader.byteAt(position++) + 1;
        for (let i = 1; i < frames && lacing !== 2 && position < end; i++) {
            if (lacing === 3) {
                position += Math.clz32(reader.byteAt(position)) - 23;
            } else {
                while (position < end && reader.byteAt(position) === 255) {
                    position++;
                }
                position++;
            }
        }
        return { frames, size: Math.max(0, end - position) };
    }

    describeBlock(element) {
        const block = this.segment ? this.readBlock(element) : null;
        if (!block) {
            this.addDamage("The block at offset " + element.position + " is incomplete.");
            return (element.end - element.start) + " bytes";
        }
        return "Track " + block.track + ", " + mkvFormatTime(block.time * this.segment.timestampScale) + ", " + block.size + " bytes"
            + (block.lacing ? ", " + block.frames + " frames (" + MKV_LACING_NAMES[block.lacing] + " lacing)" : "")
            + (block.isKeyframe ? ", keyframe" : "") + (block.isDiscardable ? ", discardable" : "") + (block.isInvisible ? ", invisible" : "");
    }

    // Adds an element to the tree, and those inside of it. Returns the new node, the element's value,
    // and its position.
    addElement(parent, element, depth) {
        const { name, type, start, end } = element;
        const node = parent.add(name);
        let value = null;
        if (type === "m") {
            if (depth <= 1) {
                node.value = (end - start) + " bytes, at offset " + element.position;
            }
            value = depth < MKV_MAX_DEPTH ? this.addChildren(node, element, depth + 1) : new Map();
            this.finishElement(node, name, value);
        } else {
            value = this.readValue(element);
            node.value = this.describeValue(element, value);
            if (name === "TimestampScale" && value > 0 && this.segment) {
                this.segment.timestampScale = Number(value);
            }
        }
        return { node, value, start, end };
    }

    addChildren(node, parent, depth) {
        const values = new Map(), hidden = new Map();
        let position = parent.start;
        while (position < parent.end) {
            const element = this.readHeader(position, parent.end);
            if (!element) {
                if (!this.isTruncated || parent.end < this.reader.length()) {
                    this.addDamage("The file is damaged. The " + parent.name + " at offset " + parent.position + " has invalid data at offset " + position + ".");
                }
                break;
            }
            this.clampEnd(element, parent.end);
            const { name } = element;
            if (!values.has(name)) {
                values.set(name, []);
            }
            const items = values.get(name);
            if (items.length < (name === "CuePoint" ? MKV_MAX_CUE_POINTS : MKV_MAX_CHILDREN)) {
                items.push(this.addElement(node, element, depth));
            } else {
                hidden.set(name, (hidden.get(name) || 0) + 1);
            }
            if (element.id === MKV_CRC && position === parent.start) {
                this.verifyChecksum(element, parent.end);
            }
            position = element.end;
        }
        hidden.forEach((count, name) => node.add("…", "and " + count + " more " + name + " elements"));
        return values;
    }

    // The checksum is for everything that follows it in the same element.
    verifyChecksum(element, end) {
        const { reader } = this;
        if (this.hasBadChecksum || this.isTruncated || element.end - element.start !== 4 || end - element.end > MKV_MAX_CRC_SIZE) {
            return;
        }
        if (crc32(reader.bytesAt(element.end, end - element.end)) !== reader.uintLeAt(element.start)) {
            this.hasBadChecksum = true;
            reader.addWarning("The checksum at offset " + element.position + " is incorrect, so the file is probably damaged.");
        }
    }

    // Returns null for binary data, and for anything invalid. Integers that are too large for a number
    // are returned as a BigInt.
    readValue({ type, start, end }) {
        const { reader } = this;
        const size = end - start;
        switch (type[0]) {
            case "u":
            case "i": {
                if (size > 8) {
                    return null;
                }
                const bytes = reader.bytesAt(start, size);
                const isNegative = type[0] === "i" && size > 0 && bytes[0] >= 0x80;
                const value = bytes.reduce((sum, b) => sum * 256 + b, 0);
                if (value <= Number.MAX_SAFE_INTEGER) {
                    return isNegative ? value - Math.pow(256, size) : value;
                }
                const large = bytes.reduce((sum, b) => sum * 256n + BigInt(b), 0n);
                const exact = isNegative ? BigInt.asIntN(64, large) : large;
                return exact >= -BigInt(Number.MAX_SAFE_INTEGER) && exact < 0n ? Number(exact) : exact;
            }
            case "f":
                return size === 0 ? 0 : size === 4 ? reader.floatBeAt(start) : size === 8 ? reader.doubleBeAt(start) : null;
            case "s":
                return reader.getStringAt(start, Math.min(size, 1 << 20), "utf-8");
            case "d":
                // In nanoseconds since the start of 2001
                return size === 8 ? reader.longBeAt(start) / 1000000 + Date.UTC(2001, 0, 1) : null;
        }
        return null;
    }

    describeValue(element, value) {
        const { reader, segment } = this;
        const { id, type, name, start, end } = element;
        const scale = segment ? segment.timestampScale : 1000000;
        if (id === MKV_SIMPLE_BLOCK || id === MKV_BLOCK) {
            return this.describeBlock(element);
        }
        if (name === "SeekID") {
            const target = MATROSKA_ELEMENTS[end - start === 4 ? reader.uintBeAt(start) : 0];
            return target ? target[0] : formatHexBytes(reader.bytesAt(start, end - start));
        }
        if (value === null) {
            return id === MKV_VOID || end - start > 32 ? (end - start) + " bytes" : formatHexBytes(reader.bytesAt(start, end - start));
        }
        if (type[0] === "s") {
            return value.length > MKV_MAX_TEXT_SHOWN ? value.substring(0, MKV_MAX_TEXT_SHOWN) + "…" : value;
        }
        if (type === "d") {
            return formatDate(value);
        }
        const number = Number(value);
        switch (type[1]) {
            case "t":
                return name === "Duration" ? formatDuration(number * scale / 1000000000) : mkvFormatTime(number * scale);
            case "r":
                return formatNumber(number * scale / 1000000) + " ms";
            case "c":
                return mkvFormatTime(number);
            case "n":
                return formatNumber(number / 1000000) + " ms";
            case "p":
                return value + (segment ? " (offset " + (segment.start + number) + " in the file)" : "");
            case "y":
                return value === 1 ? "Yes" : value === 0 ? "No" : value;
        }
        const names = MATROSKA_ELEMENTS[id][2];
        return names ? describeEnum(value, names) : type === "f" ? formatNumber(value, 6) : value;
    }

    // Uses the values of the elements inside of another one, once all of them have been read.
    finishElement(node, name, values) {
        const { segment, reader } = this;
        if (!segment) {
            return;
        }
        const first = (key) => values.get(key) ? values.get(key)[0] : null;
        switch (name) {
            case "Seek": {
                const id = first("SeekID"), position = mkvGet(values, "SeekPosition");
                node.value = id ? id.node.value : "";
                if (position !== undefined && node.value !== "Cluster") {
                    segment.seekTargets.push(segment.start + Number(position));
                }
                break;
            }
            case "Info":
                segment.info = segment.info || values;
                if (first("Duration")) {
                    // The scale that it depends on can come after it.
                    first("Duration").node.value = formatDuration(first("Duration").value * segment.timestampScale / 1000000000);
                }
                break;
            case "TrackEntry":
                this.addTrack(node, values);
                break;
            case "BlockGroup":
                node.value = first("Block") ? first("Block").node.value : "";
                break;
            case "CuePoint":
                node.value = first("CueTime") ? first("CueTime").node.value : "";
                break;
            case "ChapterDisplay":
                node.value = mkvGet(values, "ChapString", "");
                break;
            case "ChapterAtom": {
                const title = mkvGet(mkvGet(values, "ChapterDisplay"), "ChapString", "");
                node.value = (first("ChapterTimeStart") ? first("ChapterTimeStart").node.value : "") + (title ? ", " + title : "");
                break;
            }
            case "SimpleTag":
                node.value = [ mkvGet(values, "TagName", ""), first("TagString") ? first("TagString").node.value : "" ].filter((text) => text).join(": ");
                break;
            case "AttachedFile": {
                const data = first("FileData"), fileName = mkvGet(values, "FileName", "");
                node.value = fileName;
                if (data && /^image\//.test(mkvGet(values, "FileMediaType", ""))) {
                    const blob = addEmbeddedImage(data.node, "Image", reader, data.start, data.end - data.start);
                    // The main picture has this name. There can be smaller ones.
                    const rank = /^cover\./i.test(fileName) ? 2 : /cover/i.test(fileName) ? 1 : 0;
                    if (blob && (!this.cover || rank > this.cover.rank)) {
                        this.cover = { blob, rank };
                    }
                }
                break;
            }
        }
    }

    addTrack(node, values) {
        const { segment } = this;
        const track = {
            values,
            number: Number(mkvGet(values, "TrackNumber", 0)),
            type: mkvGet(values, "TrackType", 0),
            codecId: mkvGet(values, "CodecID", ""),
            language: mkvGet(values, "LanguageBCP47", mkvGet(values, "Language", "eng"))
        };
        // The names of some variants have more parts.
        const parts = track.codecId.split("/");
        const known = parts.map((_, i) => parts.slice(0, parts.length - i).join("/")).find((id) => MKV_CODEC_NAMES[id]);
        track.codec = MKV_CODEC_NAMES[known] || track.codecId || "unknown codec";
        const frameTime = Number(mkvGet(values, "DefaultDuration", 0));
        if (track.type === 1 && frameTime > 0) {
            track.frameRate = 1000000000 / frameTime;
            values.get("DefaultDuration")[0].node.value += " (" + formatNumber(track.frameRate, 3) + " fps)";
        }
        const encodings = mkvGet(values, "ContentEncodings"), scope = mkvGet(mkvGet(encodings, "ContentEncoding"), "ContentEncodingScope", 1);
        const codecData = values.get("CodecPrivate");
        if (codecData && !(Number(scope) & 2)) {
            try {
                this.describeCodecData(codecData[0], track);
            } catch (e) {
                this.reader.addWarning("The configuration of track " + track.number + " can't be read: " + e);
            }
        }
        node.value = "Track " + track.number + ", " + (MKV_TRACK_TYPES[track.type] || "unknown type").toLowerCase() + ", " + track.codec;
        segment.tracks.push(track);
    }

    describeCodecData({ node, start, end }, track) {
        const { reader } = this;
        const data = reader.subReader(start, end - start), size = data.length();
        const { codecId } = track;
        const movTypes = { "V_MPEG4/ISO/AVC": "avcC", "V_MPEGH/ISO/HEVC": "hvcC", "V_AV1": "av1C" };
        if (size === 0) {
            return;
        }
        if (movTypes[codecId]) {
            new MovParser(data).addImageBox(node, movTypes[codecId], 0, size, 0);
        } else if (codecId === "V_MS/VFW/FOURCC") {
            const compression = data.getAsciiStringAt(16, 4);
            node.add("Codec", compression);
            node.add("Size", data.intLeAt(4) + " × " + Math.abs(data.intLeAt(8)));
            node.add("Bits per pixel", data.ushortLeAt(14));
            track.codec = compression.trim() || track.codec;
        } else if (codecId === "A_MS/ACM") {
            const { tag } = new RiffParser(data).addAudioFormat(node, 0, size);
            track.codec = RIFF_AUDIO_FORMATS[tag] || track.codec;
        } else if (codecId === "V_QUICKTIME" || codecId === "A_QUICKTIME") {
            // Either just the codec, or a description that starts with its own size
            const code = data.getAsciiStringAt(size >= 8 ? 4 : 0, 4);
            node.add("Codec", code + (MOV_CODEC_NAMES[code] ? " (" + MOV_CODEC_NAMES[code] + ")" : ""));
            track.codec = MOV_CODEC_NAMES[code] || code;
        } else if (codecId === "A_AAC") {
            const profile = data.byteAt(0) >> 3;
            node.add("Profile", describeEnum(profile, { 1: "AAC Main", 2: "AAC LC", 3: "AAC SSR", 4: "AAC LTP", 5: "HE-AAC", 29: "HE-AAC v2", 42: "xHE-AAC" }));
        } else if (codecId === "A_OPUS") {
            oggDescribeStream(node, { packets: [ data.bytesAt(0, size) ], lastGranule: 0 }, reader);
        } else if (codecId === "A_VORBIS" || codecId === "V_THEORA") {
            oggDescribeStream(node, { packets: this.splitCodecData(data), lastGranule: 0 }, reader);
        } else if (codecId === "A_FLAC") {
            // In Ogg files, this has a few more bytes in front of it.
            const packet = new Uint8Array(size + 9);
            packet.set([ 0x7F, 0x46, 0x4C, 0x41, 0x43 ]);
            packet.set(data.bytesAt(0, size), 9);
            oggDescribeStream(node, { packets: [ packet ], lastGranule: 0 }, reader);
        } else if (codecId === "V_VP9") {
            const names = { 1: "Profile", 2: "Level", 3: "Bits per sample", 4: "Chroma subsampling" };
            for (let position = 0; position + 3 <= size; position += 2 + data.byteAt(position + 1)) {
                const id = data.byteAt(position), value = data.byteAt(position + 2);
                node.add(names[id] || "Feature " + id, id === 2 ? formatNumber(value / 10, 1) : id === 4 ? describeEnum(value, [ "4:2:0", "4:2:0", "4:2:2", "4:4:4" ]) : value);
            }
        } else if (codecId.startsWith("S_")) {
            const text = decodeText(data.bytesAt(0, Math.min(size, 1 << 20)));
            if (!/[\0-\x08\x0E-\x1F]/.test(text)) {
                node.add("Text", text.length > MKV_MAX_TEXT_SHOWN ? text.substring(0, MKV_MAX_TEXT_SHOWN) + "…" : text);
            }
        }
    }

    // Some codecs start with several packets. The first byte is the number of packets, without the
    // last one. It's followed by their sizes, in the same form as in an Ogg file.
    splitCodecData(data) {
        const sizes = [];
        let position = 1;
        for (let i = data.byteAt(0); i > 0; i--) {
            let size = 0, byte;
            do {
                byte = data.byteAt(position++);
                size += byte;
            } while (byte === 255);
            sizes.push(size);
        }
        const packets = sizes.map((size) => {
            position += size;
            return data.bytesAt(position - size, size);
        });
        return packets.concat(data.bytesAt(position, data.length() - position));
    }

    addSummary(results) {
        const docType = mkvGet(this.header, "DocType", "matroska");
        results.add("Document type", docType + ", version " + mkvGet(this.header, "DocTypeVersion", 1));
        this.segments.forEach((segment, i) => {
            const node = this.segments.length > 1 ? results.add("Segment " + (i + 1)) : results;
            const { info, isPartial } = segment;
            const duration = Number(mkvGet(info, "Duration", 0)) * segment.timestampScale / 1000000000;
            [ [ "Title", "Title" ], [ "Created", "DateUTC" ], [ "Written by", "WritingApp" ], [ "Library", "MuxingApp" ] ].forEach(([ label, name ]) => {
                const item = info && info.get(name);
                if (item && item[0].node.value !== "") {
                    node.add(label, item[0].node.value);
                }
            });
            if (duration > 0) {
                node.add("Duration", formatDuration(duration));
            } else if (segment.lastTime > 0) {
                node.add("Duration", (isPartial ? "Not specified, but at least " : "Not specified, but about ") + formatDuration(segment.lastTime * segment.timestampScale / 1000000000));
            }
            segment.tracks.forEach((track) => this.addTrackSummary(node, track, segment));
        });

        const types = this.segments.flatMap((segment) => segment.tracks.map((track) => track.type));
        const isWebm = docType === "webm", kind = types.includes(1) ? "video" : types.includes(2) ? "audio" : null;
        const details = { native: kind };
        if (types.length > 0) {
            details.description = (isWebm ? "WebM " : "Matroska ") + (kind || (types.includes(17) ? "subtitles" : "data")) + ".";
        }
        if (kind) {
            details.mimeType = kind + (isWebm ? "/webm" : "/x-matroska");
            const sounds = this.segments[0].tracks.filter((track) => track.type === 2).map((track) => MKV_SOUND_TYPES[track.codecId.split("/")[0]]);
            if (sounds.every((codec) => codec)) {
                details.soundTypes = sounds.map((codec) => "audio/mp4; codecs=\"" + codec + "\"");
            }
        }
        if (!isWebm && kind === "audio") {
            details.name = "MKA";
        }
        this.reader.setFormatDetails(details);
    }

    addTrackSummary(parent, track, segment) {
        const { values, type } = track;
        const stats = segment.stats.get(track.number);
        const video = mkvGet(values, "Video"), audio = mkvGet(values, "Audio");
        const seconds = stats ? (stats.last - stats.first) * segment.timestampScale / 1000000000 : 0;
        const description = [ MKV_TRACK_TYPES[type] || "Unknown type", track.codec ];
        const node = parent.add("Track " + track.number);
        if (video) {
            const width = Number(mkvGet(video, "PixelWidth", 0)), height = Number(mkvGet(video, "PixelHeight", 0));
            const displayWidth = Number(mkvGet(video, "DisplayWidth", width)), displayHeight = Number(mkvGet(video, "DisplayHeight", height));
            description.push(width + " × " + height);
            if (displayWidth && displayHeight && Math.abs(displayWidth * height / (displayHeight * width) - 1) > 0.01) {
                description.push("shown as " + displayWidth + " × " + displayHeight);
            }
            const frameRate = track.frameRate || (stats && seconds > 0 ? (stats.frames - 1) / seconds : 0);
            if (frameRate > 0) {
                description.push((track.frameRate ? "" : "about ") + formatNumber(frameRate, 3) + " fps");
            }
        }
        if (audio) {
            const channels = mkvGet(audio, "Channels", 1);
            const rate = mkvGet(audio, "OutputSamplingFrequency", mkvGet(audio, "SamplingFrequency", 8000));
            description.push(formatNumber(rate, 3) + " Hz", channels + (channels === 1 ? " channel" : " channels"));
        }
        node.value = description.join(", ");
        const name = mkvGet(values, "Name", "");
        if (name) {
            node.add("Name", name);
        }
        if (track.language !== "und") {
            node.add("Language", mkvDescribeLanguage(track.language));
        }
        const flags = [ [ "FlagDefault", "default", 1 ], [ "FlagForced", "forced", 0 ], [ "FlagHearingImpaired", "for hearing impaired", 0 ], [ "FlagVisualImpaired", "for visually impaired", 0 ],
            [ "FlagOriginal", "original language", 0 ], [ "FlagCommentary", "commentary", 0 ] ].filter(([ key, , fallback ]) => mkvGet(values, key, fallback) === 1);
        if (flags.length > 0) {
            node.add("Flags", flags.map(([ , label ]) => label).join(", "));
        }
        if (mkvGet(values, "FlagEnabled", 1) === 0) {
            node.add("Enabled", "No");
        }
        if (stats) {
            const atLeast = segment.isPartial ? "At least " : "";
            node.add("Frames", atLeast + stats.frames);
            if (type === 1) {
                node.add("Keyframes", atLeast + stats.keyframes);
            }
            node.add("Size", atLeast + stats.size + " bytes");
            if (seconds > 0 && stats.frames > 1 && (type === 1 || type === 2)) {
                node.add("Average bit rate", formatNumber(stats.size * 8 / seconds / 1000, 1) + " kbps" + (segment.isPartial ? ", in the first " + formatDuration(seconds) : ""));
            }
        }
    }
}
