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

const MOV_BOX_NAMES = {
    "ftyp": "File type", "styp": "Segment type", "moov": "Movie", "mdat": "Media data", "free": "Free space", "skip": "Free space", "wide": "Reserved space",
    "mvhd": "Movie header", "trak": "Track", "tkhd": "Track header", "edts": "Edits", "elst": "Edit list", "mdia": "Media", "mdhd": "Media header", "hdlr": "Handler",
    "minf": "Media information", "vmhd": "Video header", "smhd": "Sound header", "hmhd": "Hint header", "nmhd": "Null header", "gmhd": "Generic header",
    "dinf": "Data information", "dref": "Data references", "stbl": "Sample table", "stsd": "Sample descriptions", "stts": "Sample durations",
    "ctts": "Composition offsets", "stss": "Keyframes", "stsc": "Samples per chunk", "stsz": "Sample sizes", "stz2": "Compact sample sizes", "stco": "Chunk offsets",
    "co64": "Chunk offsets", "sdtp": "Sample dependencies", "sbgp": "Sample to group", "sgpd": "Sample group descriptions", "udta": "User data", "meta": "Metadata",
    "ilst": "Metadata items", "keys": "Metadata keys", "mvex": "Movie extension", "trex": "Track defaults", "mehd": "Movie extension header", "moof": "Movie fragment",
    "mfhd": "Fragment header", "traf": "Track fragment", "tfhd": "Track fragment header", "tfdt": "Fragment decode time", "trun": "Fragment samples",
    "mfra": "Fragment index", "sidx": "Segment index", "tref": "Track references", "chpl": "Chapters", "uuid": "Extension", "pssh": "Protection header",
    "CNCV": "Canon compressor version", "THMB": "Thumbnail", "PRVW": "Preview", "CMT1": "Metadata", "CMT2": "Exif", "CMT3": "Maker note", "CMT4": "GPS",
    "iloc": "Item locations", "iinf": "Item information", "infe": "Item", "iref": "Item references", "pitm": "Primary item", "iprp": "Item properties",
    "ipco": "Property list", "ipma": "Property associations", "idat": "Item data", "ispe": "Image size", "colr": "Color information", "pixi": "Bits per channel",
    "irot": "Rotation", "imir": "Mirroring", "auxC": "Auxiliary type", "av1C": "AV1 configuration", "hvcC": "HEVC configuration", "avcC": "AVC configuration",
    "esds": "Elementary stream descriptor", "pasp": "Pixel aspect ratio", "clap": "Clean aperture", "btrt": "Bit rate", "wave": "Sound parameters",
    "dOps": "Opus configuration", "dfLa": "FLAC configuration", "alac": "ALAC configuration", "sinf": "Protection", "frma": "Original format", "clef": "Clean aperture size",
    "prof": "Production aperture size", "enof": "Encoded size", "tapt": "Aperture sizes", "pnot": "Preview", "PICT": "Picture", "data": "Data", "mean": "Domain",
    "name": "Name"
};

const MOV_CONTAINERS = [ "moov", "trak", "edts", "mdia", "minf", "dinf", "stbl", "udta", "mvex", "moof", "traf", "mfra", "iprp", "ipco", "sinf", "schi", "gmhd",
    "tapt", "wave", "ilst", "tref", "strk", "strd" ];

const MOV_ITEM_NAMES = {
    "\xA9nam": "Title", "\xA9ART": "Artist", "aART": "Album artist", "\xA9alb": "Album", "\xA9wrt": "Composer", "\xA9too": "Encoder", "\xA9day": "Date", "\xA9cmt": "Comment",
    "\xA9gen": "Genre", "\xA9grp": "Grouping", "\xA9lyr": "Lyrics", "\xA9enc": "Encoded by", "\xA9cpy": "Copyright", "\xA9des": "Description", "\xA9inf": "Information",
    "\xA9swr": "Software", "\xA9mak": "Make", "\xA9mod": "Model", "\xA9xyz": "Location", "\xA9wrk": "Work", "\xA9mvn": "Movement", "\xA9PRD": "Producer",
    "covr": "Cover art", "gnre": "Genre", "trkn": "Track number", "disk": "Disc number", "tmpo": "Beats per minute", "cpil": "Part of a compilation",
    "pgap": "Gapless playback", "cprt": "Copyright", "desc": "Description", "ldes": "Long description", "stik": "Media type", "rtng": "Rating", "hdvd": "HD video",
    "tvsh": "TV show", "tven": "TV episode ID", "tvsn": "TV season", "tves": "TV episode", "tvnn": "TV network", "purd": "Purchase date", "apID": "Apple ID",
    "sonm": "Title, for sorting", "soar": "Artist, for sorting", "soaa": "Album artist, for sorting", "soal": "Album, for sorting", "soco": "Composer, for sorting",
    "pcst": "Podcast", "catg": "Category", "keyw": "Keywords", "purl": "Podcast URL", "egid": "Episode ID", "----": "Custom"
};

const MOV_CODEC_NAMES = {
    "avc1": "H.264", "avc3": "H.264", "hvc1": "H.265", "hev1": "H.265", "vvc1": "H.266", "av01": "AV1", "vp08": "VP8", "vp09": "VP9", "mp4v": "MPEG-4 Visual",
    "s263": "H.263", "h263": "H.263", "jpeg": "Photo JPEG", "mjpa": "Motion JPEG A", "mjpb": "Motion JPEG B", "mjp2": "Motion JPEG 2000", "rle ": "Animation",
    "rpza": "Apple Video", "smc ": "Graphics", "cvid": "Cinepak", "SVQ1": "Sorenson Video 1", "SVQ3": "Sorenson Video 3", "png ": "PNG", "raw ": "Uncompressed",
    "yuv2": "Uncompressed 4:2:2", "2vuy": "Uncompressed 4:2:2", "v210": "Uncompressed 4:2:2, 10-bit", "dvc ": "DV NTSC", "dvcp": "DV PAL", "apcn": "ProRes 422",
    "apch": "ProRes 422 HQ", "apcs": "ProRes 422 LT", "apco": "ProRes 422 Proxy", "ap4h": "ProRes 4444", "encv": "Encrypted video", "enca": "Encrypted audio",
    "mp4a": "AAC or other MPEG audio", ".mp3": "MP3", "alac": "Apple Lossless", "ac-3": "AC-3", "ec-3": "E-AC-3", "Opus": "Opus", "fLaC": "FLAC", "samr": "AMR",
    "sawb": "AMR wideband", "sowt": "PCM, little-endian", "twos": "PCM, big-endian", "lpcm": "PCM", "in24": "PCM, 24-bit", "in32": "PCM, 32-bit",
    "fl32": "PCM, 32-bit floating point", "fl64": "PCM, 64-bit floating point", "ulaw": "µ-law", "alaw": "A-law", "ima4": "IMA ADPCM", "MAC3": "MACE 3:1",
    "MAC6": "MACE 6:1", "QDM2": "QDesign Music 2", "Qclp": "QUALCOMM PureVoice", "tx3g": "Timed text", "text": "Text", "wvtt": "WebVTT", "stpp": "TTML",
    "tmcd": "Time code", "mebx": "Timed metadata", "rtp ": "RTP hints", "gpmd": "GoPro telemetry"
};

const MOV_HANDLER_NAMES = {
    "vide": "Video", "soun": "Sound", "hint": "Hints", "text": "Text", "sbtl": "Subtitles", "subt": "Subtitles", "clcp": "Closed captions", "tmcd": "Time code", "meta": "Metadata",
    "mdir": "iTunes metadata", "mdta": "QuickTime metadata", "pict": "Picture", "odsm": "Object descriptors", "sdsm": "Scene description", "auxv": "Auxiliary video"
};

const MOV_AUDIO_OBJECTS = { 0x40: "AAC", 0x66: "MPEG-2 AAC Main", 0x67: "MPEG-2 AAC LC", 0x68: "MPEG-2 AAC SSR", 0x69: "MPEG-2 audio", 0x6B: "MP3", 0x20: "MPEG-4 Visual",
    0x21: "H.264", 0x6C: "JPEG", 0xA5: "AC-3", 0xA6: "E-AC-3", 0xDD: "Vorbis" };

// Extensions that contain boxes of their own, and the position of the first one
const MOV_EXTENSION_CONTAINERS = {
    "85c0b687820f11e08111f4ce462b6a48": { name: "Canon metadata", offset: 16 },
    "eaf42b5e1c984b88b9fbb7dc406e4d16": { name: "Canon preview", offset: 24 }
};

const MOV_MAX_DEPTH = 20;
// Seconds from the start of 1904, which times are relative to, until 1970
const MOV_EPOCH_OFFSET = 2082844800;

function parseMov(reader) {
    const results = new ResultNode("MOV structure");
    const parser = new MovParser(reader);
    try {
        parser.addBoxes(results, 0, reader.length(), "", 0);
        parser.addItemMetadata(results);
        const preview = parser.previews.getBlob();
        if (preview) {
            reader.setEmbeddedPreview(preview);
        }
    } catch (e) {
        reader.addWarning("Error while reading MOV: " + e);
    }
    return results;
}

// A file consists of boxes (or "atoms"), which can contain other boxes.
class MovParser {

    constructor(reader) {
        this.reader = reader;
        this.handler = "";
        this.timescale = 0;
        this.keys = [];
        this.items = new Map();
        this.itemDataOffset = 0;
        // Used only for Canon's raw images, whose first track has a JPEG image.
        this.isRaw = reader.matches(4, "ftypcrx ");
        this.previews = new PreviewFinder(reader);
        this.firstSample = {};
    }

    addBoxes(node, position, end, parent, depth) {
        const { reader } = this;
        let count = 0;
        while (position + 8 <= end) {
            let size = reader.uintBeAt(position), headerSize = 8;
            const type = reader.getAsciiStringAt(position + 4, 4);
            if (size === 1) {
                size = reader.ulongBeAt(position + 8);
                headerSize = 16;
            } else if (size === 0) {
                if (parent === "udta") {
                    // This kind of list can end with a zero.
                    return;
                }
                size = end - position;
            }
            const isItem = parent === "ilst";
            if (size < headerSize || (!isItem && !/^[\x20-\x7E\xA9]{4}$/.test(type))) {
                reader.addWarning("Invalid box at offset " + position + ".");
                return;
            }
            if (position + size > end) {
                reader.addWarning("The " + type.trim() + " box is truncated.");
            }
            // Each of the outermost boxes is likely to be in a different part of the file.
            if (++count > (depth === 0 ? 1000 : 5000)) {
                node.add("…", "and more");
                return;
            }
            const start = position + headerSize, boxEnd = Math.min(position + size, end);
            const names = isItem || parent === "udta" ? Object.assign({}, MOV_BOX_NAMES, MOV_ITEM_NAMES) : MOV_BOX_NAMES;
            // Metadata items can also be identified by an index into the list of keys.
            const key = isItem ? this.keys[reader.uintBeAt(position + 4) - 1] : null;
            const label = key || type + (names[type] ? " (" + names[type] + ")" : "");
            const child = node.add(label, (size - headerSize) + " bytes");
            try {
                this.addBox(child, type, start, boxEnd, parent, depth);
            } catch (e) {
                reader.addWarning("Error while reading the " + type.trim() + " box: " + e);
            }
            position += size;
        }
    }

    // Reads a list of entries of the same size. Returns the number of entries.
    addEntries(node, position, end, entrySize, describe) {
        const count = this.reader.uintBeAt(position);
        const available = Math.min(count, Math.floor((end - position - 4) / entrySize));
        node.add("Entries", count);
        addLimited(node, available, (i) => describe(position + 4 + i * entrySize, i), 100);
        return count;
    }

    formatTime(position, isLong) {
        const seconds = isLong ? this.reader.ulongBeAt(position) : this.reader.uintBeAt(position);
        return seconds === 0 ? "Not specified" : formatDate((seconds - MOV_EPOCH_OFFSET) * 1000);
    }

    addBox(node, type, start, end, parent, depth) {
        const { reader } = this;
        const size = end - start;
        // Most boxes start with a version and flags.
        const version = size > 0 ? reader.byteAt(start) : 0;
        const isLong = version === 1;
        const uint = (offset) => reader.uintBeAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset);
        const code = (offset) => reader.getAsciiStringAt(start + offset, 4);
        const fixed = (offset) => formatNumber(reader.intBeAt(start + offset) / 65536);

        if (depth >= MOV_MAX_DEPTH) {
            return;
        }
        if (parent === "ilst") {
            this.addBoxes(node, start, end, type, depth + 1);
            return;
        }
        if (type === "data" && size >= 8) {
            this.addItemValue(node, start, end, parent);
            return;
        }
        if (parent === "udta" && type.startsWith("\xA9") && size >= 4) {
            node.value = this.readUserText(start, end);
            return;
        }
        if (parent === "tref") {
            const tracks = Array.from({ length: Math.min(100, size >> 2) }, (_, i) => uint(i * 4));
            node.value = "Track " + tracks.join(", ");
            return;
        }
        if (type === "alac" && parent === "wave") {
            return;
        }
        if (MOV_CONTAINERS.includes(type)) {
            if (type === "trak") {
                this.handler = "";
                this.firstSample = {};
            }
            this.addBoxes(node, start, end, type, depth + 1);
            if (type === "trak" && this.isRaw) {
                this.previews.addImage(node, "JPEG image", this.firstSample.offset, this.firstSample.size);
            }
            return;
        }

        switch (type) {
            case "ftyp":
            case "styp": {
                node.add("Major brand", code(0));
                node.add("Minor version", uint(4));
                const brands = Array.from({ length: Math.min(100, (size - 8) >> 2) }, (_, i) => code(8 + i * 4).trim());
                node.add("Compatible brands", brands.filter((brand) => brand).join(", "));
                break;
            }
            case "mvhd": {
                const p = isLong ? 16 : 8;
                const timescale = uint(4 + p), duration = isLong ? reader.ulongBeAt(start + 8 + p) : uint(8 + p);
                this.movieTimescale = timescale;
                node.add("Created", this.formatTime(start + 4, isLong));
                node.add("Modified", this.formatTime(start + (isLong ? 12 : 8), isLong));
                node.add("Time units per second", timescale);
                node.add("Duration", formatDuration(duration / timescale));
                const rest = p + (isLong ? 16 : 12);
                node.add("Playback rate", fixed(rest));
                node.add("Volume", formatNumber(ushort(rest + 4) / 256));
                node.add("Next track ID", uint(rest + 76));
                break;
            }
            case "tkhd": {
                const p = isLong ? 20 : 12;
                node.add("Flags", describeFlags(uint(0) & 0xFFFFFF, { 1: "enabled", 2: "used in the movie", 4: "used in the preview" }));
                node.add("Created", this.formatTime(start + 4, isLong));
                node.add("Modified", this.formatTime(start + (isLong ? 12 : 8), isLong));
                node.add("Track ID", uint(p));
                const duration = isLong ? reader.ulongBeAt(start + p + 8) : uint(p + 8);
                if (this.movieTimescale) {
                    node.add("Duration", formatDuration(duration / this.movieTimescale));
                }
                const rest = p + (isLong ? 24 : 20);
                node.add("Layer", reader.shortBeAt(start + rest));
                node.add("Volume", formatNumber(ushort(rest + 4) / 256));
                const matrix = Array.from({ length: 4 }, (_, i) => reader.intBeAt(start + rest + 8 + [ 0, 4, 12, 16 ][i]) / 65536);
                const angle = Math.round(Math.atan2(matrix[1], matrix[0]) * 180 / Math.PI);
                node.add("Rotation", (angle + 360) % 360 + "°");
                node.add("Size", fixed(rest + 44) + " × " + fixed(rest + 48));
                break;
            }
            case "mdhd": {
                const p = isLong ? 20 : 12;
                const timescale = this.timescale = uint(p), duration = isLong ? reader.ulongBeAt(start + p + 4) : uint(p + 4);
                const language = ushort(p + (isLong ? 12 : 8));
                node.add("Created", this.formatTime(start + 4, isLong));
                node.add("Time units per second", timescale);
                node.add("Duration", formatDuration(duration / timescale));
                // Either three letters with 5 bits each, or a Macintosh language code
                node.add("Language", language < 0x400 ? "Macintosh code " + language : String.fromCharCode(...[ 10, 5, 0 ].map((shift) => ((language >> shift) & 0x1F) + 0x60)));
                break;
            }
            case "hdlr": {
                const handler = code(8);
                if (parent === "mdia") {
                    this.handler = handler;
                }
                node.add("Type", (MOV_HANDLER_NAMES[handler] || "Unknown") + " (" + handler + ")");
                const bytes = reader.bytesAt(start + 24, size - 24);
                // QuickTime has the length of the name in front of it.
                const isPascal = bytes.length > 0 && bytes[0] === bytes.length - 1;
                const name = decodeString(isPascal ? bytes.subarray(1) : bytes, "utf-8");
                if (name) {
                    node.add("Name", name);
                }
                break;
            }
            case "stsd":
                this.addSampleDescriptions(node, start + 4, end, depth);
                break;
            case "dref":
                node.add("Entries", uint(4));
                this.addBoxes(node, start + 8, end, type, depth + 1);
                break;
            case "stts": {
                let samples = 0, duration = 0;
                const count = Math.min(uint(4), Math.floor((size - 8) / 8));
                for (let i = 0; i < count; i++) {
                    samples += uint(8 + i * 8);
                    duration += uint(8 + i * 8) * uint(12 + i * 8);
                }
                node.add("Samples", samples);
                if (this.handler === "vide" && duration > 0) {
                    node.add("Average frame rate", formatNumber(samples * this.timescale / duration, 3) + " fps");
                }
                this.addEntries(node, start + 4, end, 8, (p) => node.add(reader.uintBeAt(p) + " samples", "duration " + reader.uintBeAt(p + 4)));
                break;
            }
            case "ctts":
                this.addEntries(node, start + 4, end, 8, (p) => node.add(reader.uintBeAt(p) + " samples", "offset " + reader.intBeAt(p + 4)));
                break;
            case "stss":
                this.addEntries(node, start + 4, end, 4, (p, i) => node.add("Keyframe " + (i + 1), "sample " + reader.uintBeAt(p)));
                break;
            case "stsc":
                this.addEntries(node, start + 4, end, 12, (p) => node.add("From chunk " + reader.uintBeAt(p), reader.uintBeAt(p + 4) + " samples per chunk"));
                break;
            case "stco":
            case "co64":
                if (size >= 16 || (type === "stco" && size >= 12)) {
                    this.firstSample.offset = type === "co64" ? reader.ulongBeAt(start + 8) : uint(8);
                }
                this.addEntries(node, start + 4, end, type === "co64" ? 8 : 4, (p, i) => {
                    node.add("Chunk " + (i + 1), "at offset " + (type === "co64" ? reader.ulongBeAt(p) : reader.uintBeAt(p)));
                });
                break;
            case "stsz":
                this.firstSample.size = uint(4) || (size >= 16 ? uint(12) : 0);
                node.add("Sample size", uint(4) > 0 ? uint(4) + " bytes" : "Varies");
                if (uint(4) > 0) {
                    node.add("Samples", uint(8));
                } else {
                    this.addEntries(node, start + 8, end, 4, (p, i) => node.add("Sample " + (i + 1), reader.uintBeAt(p) + " bytes"));
                }
                break;
            case "elst":
                this.addEntries(node, start + 4, end, isLong ? 20 : 12, (p, i) => {
                    const duration = isLong ? reader.ulongBeAt(p) : reader.uintBeAt(p);
                    const time = isLong ? reader.longBeAt(p + 8) : reader.intBeAt(p + 4);
                    node.add("Edit " + (i + 1), (time === -1 ? "empty" : "from media time " + time) + (this.movieTimescale ? ", for " + formatDuration(duration / this.movieTimescale) : ""));
                });
                break;
            case "meta": {
                // In QuickTime files, this box doesn't have a version.
                const isPlain = size >= 8 && /^(hdlr|keys|ilst|mhdr)$/.test(code(4));
                this.addBoxes(node, start + (isPlain ? 0 : 4), end, type, depth + 1);
                break;
            }
            case "keys": {
                this.keys = [];
                let p = 8;
                for (let i = 0; i < uint(4) && p + 8 <= size; i++) {
                    const length = uint(p);
                    const key = reader.getStringAt(start + p + 8, length - 8, "utf-8");
                    this.keys.push(key);
                    node.add("Key " + (i + 1), key);
                    p += Math.max(8, length);
                }
                break;
            }
            case "mean":
            case "name":
                node.value = decodeString(reader.bytesAt(start + (parent === "udta" ? 0 : 4), size), "utf-8");
                break;
            case "chpl": {
                const count = reader.byteAt(start + 8);
                let p = start + 9;
                for (let i = 0; i < count && p + 9 <= end; i++) {
                    const length = reader.byteAt(p + 8);
                    node.add(reader.getStringAt(p + 9, length, "utf-8"), formatDuration(reader.ulongBeAt(p) / 10000000));
                    p += 9 + length;
                }
                break;
            }
            case "uuid": {
                const id = Array.from(reader.bytesAt(start, 16), (b) => b.toString(16).padStart(2, "0")).join("");
                node.add("Identifier", id);
                const container = MOV_EXTENSION_CONTAINERS[id];
                if (container) {
                    node.add("Contents", container.name);
                    this.addBoxes(node, start + container.offset, end, type, depth + 1);
                }
                if (id === "be7acfcb97a942e89c71999491e3afac") {
                    addXmp(node, reader.bytesAt(start + 16, size - 16));
                }
                break;
            }
            case "CNCV":
                node.value = reader.getAsciiStringAt(start, size).replace(/\0+$/, "");
                break;
            case "THMB":
            case "PRVW": {
                const isPreview = type === "PRVW";
                node.add("Size", isPreview ? ushort(6) + " × " + ushort(8) : ushort(4) + " × " + ushort(6));
                this.previews.addImage(node, "JPEG image", start + 16, uint(isPreview ? 12 : 8) || size - 16);
                break;
            }
            case "CMT1":
            case "CMT2":
            case "CMT3":
            case "CMT4": {
                const names = { "CMT3": TIFF_CANON_TAGS, "CMT4": TIFF_GPS_TAGS }[type] || TIFF_TAGS;
                const { tiff, directories } = addTiffStructure(node, reader, start, { names });
                if (type === "CMT1" && directories.length > 0) {
                    this.previews.orientation = tiff.getNumber(directories[0], 274, 0);
                }
                break;
            }
            case "XMP_":
                addXmp(node, reader.bytesAt(start, size));
                break;
            case "mfhd":
                node.add("Sequence number", uint(4));
                break;
            case "tfhd":
            case "trex":
                node.add("Track ID", uint(4));
                break;
            case "trun":
                node.add("Samples", uint(4));
                break;
            case "mehd":
                if (this.movieTimescale) {
                    node.add("Duration", formatDuration((isLong ? reader.ulongBeAt(start + 4) : uint(4)) / this.movieTimescale));
                }
                break;
            default:
                this.addImageBox(node, type, start, end, depth);
        }
    }

    // Boxes that describe the images in HEIF and AVIF files, or the properties of video
    addImageBox(node, type, start, end, depth) {
        const { reader } = this;
        const version = end > start ? reader.byteAt(start) : 0;
        const uint = (offset) => reader.uintBeAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset), byte = (offset) => reader.byteAt(start + offset);
        switch (type) {
            case "pitm":
                node.value = "Item " + (version === 0 ? ushort(4) : uint(4));
                break;
            case "iinf":
                node.add("Entries", version === 0 ? ushort(4) : uint(4));
                this.addBoxes(node, start + (version === 0 ? 6 : 8), end, type, depth + 1);
                break;
            case "infe": {
                if (version < 2) {
                    break;
                }
                const isLong = version >= 3;
                const id = isLong ? uint(4) : ushort(4), p = isLong ? 10 : 8;
                const itemType = reader.getAsciiStringAt(start + p, 4);
                const name = reader.getStringAt(start + p + 4, end - start - p - 4, "utf-8");
                node.value = "Item " + id + ", type " + itemType;
                if (name) {
                    node.add("Name", name);
                }
                let contentType = "";
                if (itemType === "mime") {
                    const nameEnd = reader.bytesAt(start + p + 4, end - start - p - 4).indexOf(0);
                    contentType = reader.getStringAt(start + p + 5 + nameEnd, end - start - p - 5 - nameEnd);
                    node.add("Content type", contentType);
                }
                this.getItem(id).type = itemType;
                this.getItem(id).contentType = contentType;
                break;
            }
            case "iloc":
                this.readItemLocations(node, start, version);
                break;
            case "idat":
                this.itemDataOffset = start;
                break;
            case "ispe":
                node.value = uint(4) + " × " + uint(8);
                break;
            case "pixi":
                node.value = Array.from(reader.bytesAt(start + 5, byte(4))).join(", ");
                break;
            case "irot":
                node.value = (byte(0) & 3) * 90 + "° counterclockwise";
                break;
            case "imir":
                node.value = byte(0) & 1 ? "Left and right" : "Top and bottom";
                break;
            case "auxC":
                node.value = reader.getStringAt(start + 4, end - start - 4);
                break;
            case "colr": {
                const colorType = reader.getAsciiStringAt(start, 4);
                if (colorType === "nclx" || colorType === "nclc") {
                    node.add("Color primaries", ushort(4));
                    node.add("Transfer characteristics", ushort(6));
                    node.add("Matrix coefficients", ushort(8));
                    if (colorType === "nclx") {
                        node.add("Full range", byte(10) & 0x80 ? "Yes" : "No");
                    }
                } else {
                    addIccProfile(node, reader.bytesAt(start + 4, end - start - 4));
                }
                break;
            }
            case "pasp":
                node.value = uint(0) + ":" + uint(4);
                break;
            case "btrt":
                node.add("Maximum", uint(4) / 1000 + " kbps");
                node.add("Average", uint(8) / 1000 + " kbps");
                break;
            case "avcC":
                node.add("Profile", describeEnum(byte(1), { 66: "Baseline", 77: "Main", 88: "Extended", 100: "High", 110: "High 10", 122: "High 4:2:2", 244: "High 4:4:4" }));
                node.add("Level", byte(3) / 10);
                break;
            case "hvcC":
                node.add("Profile", describeEnum(byte(1) & 0x1F, { 1: "Main", 2: "Main 10", 3: "Main Still Picture", 4: "Range Extensions" }));
                node.add("Level", formatNumber(byte(12) / 30, 1));
                node.add("Bits per sample", (byte(17) & 7) + 8);
                break;
            case "av1C": {
                node.add("Profile", describeEnum(byte(1) >> 5, [ "Main", "High", "Professional" ]));
                const level = byte(1) & 0x1F;
                node.add("Level", (level >> 2) + 2 + "." + (level & 3));
                node.add("Bits per sample", byte(2) & 0x40 ? (byte(2) & 0x20 ? 12 : 10) : 8);
                break;
            }
            case "dOps":
                node.add("Channels", byte(1));
                node.add("Original sample rate", uint(4) + " Hz");
                break;
            case "esds":
                this.addStreamDescriptor(node, start + 4, end);
                break;
            case "frma":
                node.value = reader.getAsciiStringAt(start, 4);
                break;
            case "clef":
            case "prof":
            case "enof":
                node.value = formatNumber(uint(4) / 65536) + " × " + formatNumber(uint(8) / 65536);
                break;
        }
    }

    getItem(id) {
        if (!this.items.has(id)) {
            this.items.set(id, { type: "", extents: [] });
        }
        return this.items.get(id);
    }

    readItemLocations(node, start, version) {
        const { reader } = this;
        const sizes = reader.ushortBeAt(start + 4);
        const [ offsetSize, lengthSize, baseSize, indexSize ] = [ 12, 8, 4, 0 ].map((shift) => (sizes >> shift) & 0xF);
        let position = start + 6;
        const read = (size) => {
            let value = 0;
            for (let i = 0; i < size; i++) {
                value = value * 256 + reader.byteAt(position++);
            }
            return value;
        };
        const count = read(version < 2 ? 2 : 4);
        addLimited(node, count, () => {
            const item = this.getItem(read(version < 2 ? 2 : 4));
            item.method = version > 0 ? read(2) & 0xF : 0;
            read(2);
            const base = read(baseSize);
            const extentCount = read(2);
            item.extents = [];
            for (let i = 0; i < extentCount; i++) {
                if (version > 0) {
                    read(indexSize);
                }
                const offset = base + read(offsetSize);
                item.extents.push({ offset, length: read(lengthSize) });
            }
            const id = Array.from(this.items.entries()).find((entry) => entry[1] === item)[0];
            node.add("Item " + id, item.extents.map(({ offset, length }) => length + " bytes at " + (item.method === 1 ? "item data offset " : "offset ") + offset).join(", "));
        }, 1000);
    }

    // The Exif and XMP metadata of images are items whose data is elsewhere in the file.
    addItemMetadata(results) {
        const { reader } = this;
        for (const item of this.items.values()) {
            const isXmp = item.type === "mime" && item.contentType === "application/rdf+xml";
            if ((item.type !== "Exif" && !isXmp) || item.extents.length !== 1 || item.method > 1) {
                continue;
            }
            const { offset, length } = item.extents[0];
            const start = offset + (item.method === 1 ? this.itemDataOffset : 0);
            try {
                if (isXmp) {
                    addXmp(results, reader.bytesAt(start, length));
                } else {
                    // Starts with the number of bytes to skip.
                    const { preview } = addTiffStructure(results.add("Exif"), reader, start + 4 + reader.uintBeAt(start), { isExif: true });
                    if (preview) {
                        reader.setEmbeddedPreview(preview);
                    }
                }
            } catch (e) {
                reader.addWarning("Error while reading image metadata: " + e);
            }
        }
    }

    addSampleDescriptions(node, start, end, depth) {
        const { reader } = this;
        const count = reader.uintBeAt(start);
        let position = start + 4;
        node.add("Entries", count);
        for (let i = 0; i < Math.min(count, 100) && position + 16 <= end; i++) {
            const size = reader.uintBeAt(position), type = reader.getAsciiStringAt(position + 4, 4);
            const entryEnd = Math.min(end, position + size), p = position + 16;
            if (size < 16) {
                break;
            }
            const child = node.add(type + (MOV_CODEC_NAMES[type] ? " (" + MOV_CODEC_NAMES[type] + ")" : ""), size + " bytes");
            let boxes = 0;
            if (this.handler === "vide" || this.handler === "pict" || this.handler === "auxv") {
                const compressor = reader.getStringAt(p + 35, Math.min(31, reader.byteAt(p + 34)), "utf-8");
                child.add("Size", reader.ushortBeAt(p + 16) + " × " + reader.ushortBeAt(p + 18));
                child.add("Resolution", formatNumber(reader.uintBeAt(p + 20) / 65536) + " × " + formatNumber(reader.uintBeAt(p + 24) / 65536) + " dpi");
                if (compressor) {
                    child.add("Compressor", compressor);
                }
                child.add("Bits per pixel", reader.ushortBeAt(p + 66));
                // Canon's raw images have more fields.
                boxes = p + (type === "CRAW" ? 74 : 70);
            } else if (this.handler === "soun") {
                const version = reader.ushortBeAt(p);
                child.add("Channels", version === 2 ? reader.uintBeAt(p + 32) : reader.ushortBeAt(p + 8));
                child.add("Bits per sample", version === 2 ? reader.uintBeAt(p + 40) : reader.ushortBeAt(p + 10));
                child.add("Sample rate", (version === 2 ? reader.doubleBeAt(p + 24) : reader.uintBeAt(p + 16) / 65536) + " Hz");
                boxes = p + 20 + [ 0, 16, 36 ][version];
            }
            if (boxes > 0 && boxes + 8 <= entryEnd) {
                this.addBoxes(child, boxes, entryEnd, type, depth + 1);
            }
            position += size;
        }
    }

    // Finds the actual codec, and its configuration, within nested descriptors.
    addStreamDescriptor(node, position, end) {
        const { reader } = this;
        while (position + 2 <= end) {
            const tag = reader.byteAt(position++);
            let size = 0, byte;
            do {
                byte = reader.byteAt(position++);
                size = (size << 7) | (byte & 0x7F);
            } while (byte & 0x80);
            if (tag === 3) {
                const flags = reader.byteAt(position + 2);
                position += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + reader.byteAt(position + 3) : 0) + (flags & 0x20 ? 2 : 0);
            } else if (tag === 4) {
                node.add("Codec", describeEnum(reader.byteAt(position), MOV_AUDIO_OBJECTS));
                node.add("Maximum bit rate", reader.uintBeAt(position + 5) / 1000 + " kbps");
                node.add("Average bit rate", reader.uintBeAt(position + 9) / 1000 + " kbps");
                position += 13;
            } else {
                if (tag === 5 && this.handler === "soun" && size >= 2) {
                    const profile = reader.byteAt(position) >> 3;
                    node.add("Profile", describeEnum(profile, { 1: "AAC Main", 2: "AAC LC", 3: "AAC SSR", 4: "AAC LTP", 5: "HE-AAC", 29: "HE-AAC v2", 42: "xHE-AAC" }));
                }
                position += size;
            }
        }
    }

    // User data has one or more texts, each with a length and a language.
    readUserText(start, end) {
        const { reader } = this;
        const texts = [];
        let position = start;
        while (position + 4 <= end) {
            const length = reader.ushortBeAt(position), language = reader.ushortBeAt(position + 2);
            if (length === 0 || position + 4 + length > end) {
                break;
            }
            const bytes = reader.bytesAt(position + 4, length);
            texts.push(language < 0x400 ? decodeString(bytes, "macintosh") : decodeText(bytes));
            position += 4 + length;
        }
        return texts.join("; ") || decodeText(reader.bytesAt(start, end - start)).replace(/\0/g, "");
    }

    addItemValue(node, start, end, parent) {
        const { reader } = this;
        const type = reader.uintBeAt(start) & 0xFFFFFF, position = start + 8, size = end - position;
        if (parent === "covr" || type === 13 || type === 14 || type === 27) {
            const blob = addEmbeddedImage(node, "Image", reader, position, size);
            if (blob) {
                reader.setEmbeddedPreview(blob);
            }
        } else if (parent === "trkn" || parent === "disk") {
            const total = size >= 6 ? reader.ushortBeAt(position + 4) : 0;
            node.value = reader.ushortBeAt(position + 2) + (total > 0 ? " of " + total : "");
        } else if (type === 1) {
            const text = decodeString(reader.bytesAt(position, size), "utf-8");
            node.value = [ "\xA9ART", "\xA9alb", "aART" ].includes(parent) ? wikiLinkifyString(text) : text;
        } else if (type === 2) {
            node.value = reader.getStringAt(position, size, "utf-16be");
        } else if ((type === 21 || type === 22 || type === 0) && [ 1, 2, 3, 4, 8 ].includes(size)) {
            let value = reader.bytesAt(position, size).reduce((sum, b) => sum * 256 + b, 0);
            if (type === 21 && value >= Math.pow(2, size * 8 - 1)) {
                value -= Math.pow(2, size * 8);
            }
            node.value = value;
        } else if (type === 23) {
            node.value = reader.floatBeAt(position);
        } else if (type === 24) {
            node.value = reader.doubleBeAt(position);
        } else {
            node.value = size > 32 ? size + " bytes" : formatHexBytes(reader.bytesAt(position, size));
        }
    }
}
