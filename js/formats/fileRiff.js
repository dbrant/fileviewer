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

const RIFF_AUDIO_FORMATS = {
    0x0001: "PCM", 0x0002: "Microsoft ADPCM", 0x0003: "Floating point PCM", 0x0006: "A-law", 0x0007: "µ-law", 0x0009: "DRM", 0x0011: "IMA ADPCM", 0x0016: "G.723 ADPCM",
    0x0031: "GSM 6.10", 0x0040: "G.721 ADPCM", 0x0050: "MPEG audio", 0x0055: "MP3", 0x0061: "Duck DK4 ADPCM", 0x0062: "Duck DK3 ADPCM", 0x0075: "Voxware RT29",
    0x00FF: "AAC", 0x0130: "ACELP.net", 0x0160: "Windows Media Audio 1", 0x0161: "Windows Media Audio 2", 0x0162: "Windows Media Audio Pro",
    0x0163: "Windows Media Audio Lossless", 0x0270: "Sony ATRAC3", 0x0401: "Intel Music Coder", 0x1610: "AAC (HE)", 0x2000: "AC-3", 0x2001: "DTS",
    0x566F: "Vorbis", 0x674F: "Vorbis mode 1", 0x6750: "Vorbis mode 2", 0x6751: "Vorbis mode 3", 0xF1AC: "FLAC", 0xFFFE: "Extensible"
};

const RIFF_INFO_NAMES = {
    IARL: "Archival location", IART: "Artist", ICMS: "Commissioned by", ICMT: "Comment", ICOP: "Copyright", ICRD: "Creation date", ICRP: "Cropped",
    IDIM: "Dimensions", IDPI: "Dots per inch", IENG: "Engineer", IGNR: "Genre", IKEY: "Keywords", ILGT: "Lightness", IMED: "Medium", INAM: "Title",
    IPLT: "Palette setting", IPRD: "Album", IPRT: "Part", ISBJ: "Subject", ISFT: "Software", ISHP: "Sharpness", ISMP: "Time code", ISRC: "Source",
    ISRF: "Source form", ITCH: "Technician", ITRK: "Track number", IDIT: "Digitization date"
};

const RIFF_CHUNK_NAMES = {
    "RIFF:": "Container", "LIST": "List", "JUNK": "Padding", "PAD ": "Padding", "data": "Data", "fmt ": "Audio format", "fact": "Sample count", "cue ": "Cue points",
    "smpl": "Sampler", "inst": "Instrument", "bext": "Broadcast extension", "plst": "Playlist", "ds64": "64-bit sizes", "PEAK": "Peak values", "iXML": "Production metadata",
    "id3 ": "ID3 tag", "ID3 ": "ID3 tag", "_PMX": "XMP metadata", "DISP": "Clipboard data", "avih": "AVI header", "strh": "Stream header", "strf": "Stream format",
    "strn": "Stream name", "strd": "Stream data", "indx": "OpenDML index", "idx1": "Index", "dmlh": "OpenDML header", "vprp": "Video properties",
    "VP8 ": "Lossy image", "VP8L": "Lossless image", "VP8X": "Extended header", "ALPH": "Alpha channel", "ANIM": "Animation", "ANMF": "Animation frame",
    "ICCP": "ICC profile", "EXIF": "Exif", "XMP ": "XMP metadata", "anih": "Animation header", "rate": "Frame durations", "seq ": "Frame sequence", "icon": "Icon"
};

const RIFF_MAX_DEPTH = 10;

function parseRiff(reader) {
    const results = new ResultNode("RIFF structure");
    try {
        new RiffParser(reader).parse(results);
    } catch (e) {
        reader.addWarning("Error while reading RIFF: " + e);
    }
    return results;
}

class RiffParser {

    constructor(reader) {
        this.reader = reader;
        this.littleEndian = !reader.matches(0, "RIFX");
        this.type = "";
        this.dataSize = 0;
        this.sizes = {};
        // The frames of an animated cursor
        this.icons = [];
        this.sequence = [];
        this.stepDurations = [];
        this.stepDuration = 0;
        // How much more of the frames to go through
        this.scanLimit = READER_SCAN_LIMIT;
    }

    uintAt(position) {
        return this.reader.uintAt(position, this.littleEndian);
    }

    ushortAt(position) {
        return this.reader.ushortAt(position, this.littleEndian);
    }

    parse(results) {
        const { reader } = this;
        // Large AVI files consist of several of these.
        this.addChunks(results, 0, reader.length(), "", 0);
        if (this.icons.length > 0) {
            this.setCursorContent();
        }
        if (this.type === "WAVE" || this.type === "RMP3") {
            const { format } = this;
            const samples = format && format.tag !== 1 && this.sampleCount ? this.sampleCount : 0;
            const duration = !format ? 0 : samples && format.sampleRate ? samples / format.sampleRate : format.byteRate ? this.dataSize / format.byteRate : 0;
            if (duration > 0) {
                results.add("Duration", formatDuration(duration));
            }
        }
    }

    setCursorContent() {
        const { icons, stepDurations } = this;
        const steps = this.sequence.filter((index) => index < icons.length);
        this.reader.setContent({
            type: "image",
            pageLabel: "Frame",
            pageCount: steps.length || icons.length,
            getPage: (i) => icons[steps.length > 0 ? steps[i] : i],
            getDuration: (i) => (stepDurations[i] || this.stepDuration) * 1000 / 60,
            autoPlay: true
        });
    }

    addChunks(node, position, end, listType, depth) {
        const { reader } = this;
        let count = 0;
        while (position + 8 <= end) {
            const id = reader.getAsciiStringAt(position, 4);
            let size = this.uintAt(position + 4);
            if (!/^[\x20-\x7E\xA9]{4}$/.test(id)) {
                if (depth === 0 && position > 0) {
                    node.add("Data after the last chunk", (end - position) + " bytes");
                } else {
                    reader.addWarning("Invalid RIFF chunk at offset " + position + ".");
                }
                return;
            }
            // The actual sizes of very large files are in another chunk, which is inside the first one.
            if (size === 0xFFFFFFFF) {
                size = depth === 0 ? end - position - 8 : this.sizes[id] || size;
            }
            const start = position + 8;
            const chunkEnd = Math.min(start + size, end);
            if (start + size > end) {
                reader.addWarning("The " + id.trim() + " chunk is truncated.");
            }
            if (++count > 10000) {
                node.add("…", "and more");
                return;
            }
            const name = listType === "INFO" ? RIFF_INFO_NAMES[id] : RIFF_CHUNK_NAMES[id];
            const child = node.add(id + (name ? " (" + name + ")" : ""), size + " bytes");
            try {
                this.addChunk(child, id, start, chunkEnd, listType, depth);
            } catch (e) {
                reader.addWarning("Error while reading RIFF chunk " + id.trim() + ": " + e);
            }
            // Chunks are padded to an even size.
            position = start + size + size % 2;
        }
    }

    addChunk(node, id, start, end, listType, depth) {
        const { reader } = this;
        const size = end - start;
        const uint = (offset) => this.uintAt(start + offset), ushort = (offset) => this.ushortAt(start + offset);

        if ([ "RIFF", "RIFX", "RF64", "BW64", "LIST" ].includes(id)) {
            const type = reader.getAsciiStringAt(start, 4);
            node.add("Type", type);
            if (depth === 0) {
                this.type = this.type || type;
            }
            if (type === "cmpr") {
                // CorelDRAW stores compressed lists this way.
                node.add("Compressed data", (end - start - 4) + " bytes");
            } else if (type === "movi") {
                this.summarizeMovie(node, start + 4, end);
            } else if (depth < RIFF_MAX_DEPTH) {
                this.addChunks(node, start + 4, end, type, depth + 1);
            }
            return;
        }
        if (listType === "INFO") {
            node.value = decodeText(reader.bytesAt(start, size)).replace(/\0[^]*/, "").trim();
            return;
        }
        switch (id) {
            case "ds64":
                this.sizes = { data: reader.ulongLeAt(start + 8) };
                this.sampleCount = reader.ulongLeAt(start + 16);
                node.add("RIFF size", reader.ulongLeAt(start));
                node.add("Data size", this.sizes.data);
                node.add("Sample count", this.sampleCount);
                break;
            case "fmt ":
                this.format = this.addAudioFormat(node, start, size);
                break;
            case "fact":
                this.sampleCount = this.sampleCount || uint(0);
                node.add("Samples", uint(0));
                break;
            case "data":
                this.dataSize = size;
                if (this.type === "RMID") {
                    node.add("Format", "MIDI");
                }
                break;
            case "cue ":
                addLimited(node, Math.min(uint(0), Math.floor((size - 4) / 24)), (i) => {
                    node.add("Cue " + uint(4 + i * 24), "at sample " + uint(4 + i * 24 + 20));
                });
                break;
            case "smpl":
                node.add("MIDI note", uint(12));
                addLimited(node, Math.min(uint(28), Math.floor((size - 36) / 24)), (i) => {
                    const p = 36 + i * 24;
                    node.add("Loop", "from sample " + uint(p + 8) + " to " + uint(p + 12) + ", " + (uint(p + 20) ? uint(p + 20) + " times" : "infinite"));
                });
                break;
            case "bext":
                [ [ "Description", 0, 256 ], [ "Originator", 256, 32 ], [ "Originator reference", 288, 32 ], [ "Date", 320, 10 ], [ "Time", 330, 8 ] ].forEach(([ name, offset, length ]) => {
                    node.add(name, reader.getStringAt(start + offset, length).trim());
                });
                node.add("Time reference", reader.ulongLeAt(start + 338) + " samples");
                break;
            case "id3 ":
            case "ID3 ": {
                const { preview } = addId3(node, reader, start);
                if (preview) {
                    reader.setEmbeddedPreview(preview);
                }
                break;
            }
            case "_PMX":
            case "XMP ":
                addXmp(node, reader.bytesAt(start, size));
                break;
            case "iXML":
                node.add("Text", reader.getStringAt(start, size, "utf-8"));
                break;
            case "avih":
                this.addAviHeader(node, start);
                break;
            case "strh": {
                const type = reader.getAsciiStringAt(start, 4), scale = uint(20), rate = uint(24);
                this.streamType = type;
                node.add("Type", { "vids": "Video", "auds": "Audio", "txts": "Text", "mids": "MIDI", "iavs": "Interleaved audio and video" }[type] || type);
                node.add("Codec", this.describeCode(start + 4));
                node.add(type === "vids" ? "Frame rate" : "Rate", scale ? formatNumber(rate / scale, 3) + (type === "vids" ? " fps" : " per second") : "Unknown");
                node.add("Length", uint(32));
                if (scale && rate) {
                    node.add("Duration", formatDuration(uint(32) * scale / rate));
                }
                break;
            }
            case "strf":
                if (this.streamType === "vids") {
                    node.add("Width", reader.intLeAt(start + 4));
                    node.add("Height", Math.abs(reader.intLeAt(start + 8)));
                    node.add("Bits per pixel", ushort(14));
                    node.add("Compression", this.describeCode(start + 16));
                } else if (this.streamType === "auds") {
                    this.addAudioFormat(node, start, size);
                }
                break;
            case "strn":
                node.value = reader.getStringAt(start, size);
                break;
            case "dmlh":
                node.add("Total frames", uint(0));
                break;
            case "idx1":
                node.add("Entries", Math.floor(size / 16));
                break;
            case "icon":
                // These are complete ICO or CUR files. Very old files can have plain bitmaps instead.
                if (reader.matches(start, [ 0, 0, 1, 0 ]) || reader.matches(start, [ 0, 0, 2, 0 ])) {
                    this.icons.push(reader.blobAt(start, size, "image/x-icon"));
                }
                break;
            case "seq ":
            case "rate": {
                if (this.type !== "ACON") {
                    break;
                }
                const numbers = Array.from({ length: Math.min(Math.floor(size / 4), 10000) }, (_, i) => uint(i * 4));
                node.add(id === "rate" ? "Durations in 1/60 seconds" : "Frames", numbers.join(" "));
                this[id === "rate" ? "stepDurations" : "sequence"] = numbers;
                break;
            }
            case "anih": {
                this.stepDuration = uint(28);
                node.add("Frames", uint(4));
                node.add("Steps", uint(8));
                node.add("Size", uint(12) + " × " + uint(16));
                node.add("Default frame duration", formatNumber(uint(28) / 60, 3) + " seconds");
                node.add("Flags", describeFlags(uint(32), { 1: "icons", 2: "has a sequence" }));
                break;
            }
            default:
                if (this.type === "WEBP") {
                    this.addWebpChunk(node, id, start, end, depth);
                }
        }
    }

    // Codecs are identified by either four characters or a small number.
    describeCode(position) {
        const text = this.reader.getAsciiStringAt(position, 4);
        const value = this.reader.uintLeAt(position);
        return /^[\x20-\x7E]{4}$/.test(text) ? text : describeEnum(value, { 0: "None", 1: "RLE, 8 bits per pixel", 2: "RLE, 4 bits per pixel", 3: "Color masks" });
    }

    addAudioFormat(node, start, size) {
        const ushort = (offset) => this.ushortAt(start + offset);
        const format = { tag: ushort(0), sampleRate: this.uintAt(start + 4), byteRate: this.uintAt(start + 8) };
        node.add("Codec", describeEnum(format.tag, RIFF_AUDIO_FORMATS));
        node.add("Channels", ushort(2));
        node.add("Sample rate", format.sampleRate + " Hz");
        node.add("Bit rate", formatNumber(format.byteRate / 125, 3) + " kbps");
        node.add("Block size", ushort(12) + " bytes");
        if (size >= 16) {
            node.add("Bits per sample", ushort(14));
        }
        if (format.tag === 0xFFFE && size >= 40) {
            node.add("Valid bits per sample", ushort(18));
            node.add("Speaker positions", describeFlags(this.uintAt(start + 20), { 1: "front left", 2: "front right", 4: "front center", 8: "low frequency",
                0x10: "back left", 0x20: "back right", 0x40: "front left of center", 0x80: "front right of center", 0x100: "back center", 0x200: "side left",
                0x400: "side right" }));
            // The rest of this identifier is always the same.
            format.tag = ushort(24);
            node.add("Actual codec", describeEnum(format.tag, RIFF_AUDIO_FORMATS));
        }
        return format;
    }

    addAviHeader(node, start) {
        const uint = (offset) => this.uintAt(start + offset);
        const microseconds = uint(0);
        node.add("Frame rate", microseconds ? formatNumber(1000000 / microseconds, 3) + " fps" : "Unknown");
        node.add("Maximum data rate", uint(4) + " bytes per second");
        node.add("Flags", describeFlags(uint(12), { 0x10: "has an index", 0x20: "must use the index", 0x100: "interleaved", 0x800: "trusted chunk types",
            0x10000: "captured", 0x20000: "copyrighted" }));
        node.add("Frames", uint(16));
        node.add("Streams", uint(24));
        node.add("Size", uint(32) + " × " + uint(36));
        node.add("Duration", formatDuration(uint(16) * microseconds / 1000000));
    }

    // The data of a movie has a chunk for each frame, so show just the totals for each stream.
    summarizeMovie(node, position, end) {
        const { reader } = this;
        const totals = new Map();
        const scanEnd = position + this.scanLimit;
        const addAll = (from, to) => {
            while (from + 8 <= to && from < scanEnd) {
                const id = reader.getAsciiStringAt(from, 4), size = this.uintAt(from + 4);
                if (id === "LIST") {
                    addAll(from + 12, Math.min(to, from + 8 + size));
                } else {
                    const total = totals.get(id) || { count: 0, size: 0 };
                    total.count++;
                    total.size += size;
                    totals.set(id, total);
                }
                from += 8 + size + size % 2;
            }
        };
        addAll(position, end);
        this.scanLimit = Math.max(0, scanEnd - end);
        if (scanEnd < end) {
            node.add("Examined", "Only the first " + (scanEnd - position) + " bytes");
        }
        const types = { "dc": "compressed video", "db": "uncompressed video", "wb": "audio", "tx": "text", "pc": "palette change" };
        addLimited(node, totals.size, (i) => {
            const [ id, total ] = Array.from(totals)[i];
            const type = types[id.substring(2)];
            node.add(id + (type ? " (" + type + ")" : ""), total.count + " chunks, " + total.size + " bytes");
        }, 100);
    }

    addWebpChunk(node, id, start, end, depth) {
        const { reader } = this;
        const read24 = (offset) => reader.ushortLeAt(start + offset) | (reader.byteAt(start + offset + 2) << 16);
        if (id === "VP8X") {
            node.add("Features", describeFlags(reader.byteAt(start), { 2: "animation", 4: "XMP", 8: "Exif", 16: "alpha", 32: "ICC profile" }));
            node.add("Canvas size", (read24(4) + 1) + " × " + (read24(7) + 1));
        } else if (id === "VP8 ") {
            if (reader.matches(start + 3, [ 0x9D, 0x01, 0x2A ])) {
                node.add("Size", (reader.ushortLeAt(start + 6) & 0x3FFF) + " × " + (reader.ushortLeAt(start + 8) & 0x3FFF));
            }
        } else if (id === "VP8L") {
            const bits = reader.uintLeAt(start + 1);
            node.add("Size", ((bits & 0x3FFF) + 1) + " × " + (((bits >>> 14) & 0x3FFF) + 1));
            node.add("Alpha channel used", (bits >>> 28) & 1 ? "Yes" : "No");
        } else if (id === "ANIM") {
            const color = reader.bytesAt(start, 4);
            node.add("Background color", "red " + color[2] + ", green " + color[1] + ", blue " + color[0] + ", alpha " + color[3]);
            node.add("Repetitions", reader.ushortLeAt(start + 4) || "Infinite");
        } else if (id === "ANMF") {
            node.add("Position", read24(0) * 2 + ", " + read24(3) * 2);
            node.add("Size", (read24(6) + 1) + " × " + (read24(9) + 1));
            node.add("Duration", read24(12) + " ms");
            this.addChunks(node, start + 16, end, "ANMF", depth + 1);
        } else if (id === "ALPH") {
            node.add("Compression", describeEnum(reader.byteAt(start) & 3, [ "None", "Lossless" ]));
        } else if (id === "ICCP") {
            addIccProfile(node, reader.bytesAt(start, end - start));
        } else if (id === "EXIF") {
            const { preview } = addTiffStructure(node, reader, start + (reader.matches(start, "Exif\0\0") ? 6 : 0), { isExif: true });
            if (preview) {
                reader.setEmbeddedPreview(preview);
            }
        }
    }
}
