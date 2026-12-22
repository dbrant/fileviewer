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

// Frames of ID3 version 2. The names with three letters are from version 2.2.
const ID3_FRAME_NAMES = {
    AENC: "Audio encryption", APIC: "Picture", ASPI: "Audio seek point index", CHAP: "Chapter", COMM: "Comment", COMR: "Commercial frame",
    CTOC: "Table of contents", ENCR: "Encryption method", EQU2: "Equalization", EQUA: "Equalization", ETCO: "Event timing codes",
    GEOB: "Encapsulated object", GRID: "Group identification", GRP1: "Grouping", IPLS: "Involved people", LINK: "Linked information", MCDI: "Music CD identifier",
    MLLT: "MPEG location lookup table", MVIN: "Movement number", MVNM: "Movement name", OWNE: "Ownership", PCNT: "Play counter", PCST: "Podcast",
    POPM: "Popularimeter", POSS: "Position synchronization", PRIV: "Private data", RBUF: "Recommended buffer size", RVA2: "Relative volume adjustment",
    RVAD: "Relative volume adjustment", RVRB: "Reverb", SEEK: "Seek", SIGN: "Signature", SYLT: "Synchronized lyrics", SYTC: "Synchronized tempo codes",
    TALB: "Album", TBPM: "Beats per minute", TCAT: "Podcast category", TCMP: "Part of a compilation", TCOM: "Composer", TCON: "Genre", TCOP: "Copyright",
    TDAT: "Date", TDEN: "Encoding time", TDES: "Podcast description", TDLY: "Playlist delay", TDOR: "Original release time", TDRC: "Recording time",
    TDRL: "Release time", TDTG: "Tagging time", TENC: "Encoded by", TEXT: "Lyricist", TFLT: "File type", TGID: "Podcast identifier", TIME: "Time",
    TIPL: "Involved people", TIT1: "Content group", TIT2: "Title", TIT3: "Subtitle", TKEY: "Initial key", TLAN: "Language", TLEN: "Length in milliseconds",
    TMCL: "Musician credits", TMED: "Media type", TMOO: "Mood", TOAL: "Original album", TOFN: "Original file name", TOLY: "Original lyricist",
    TOPE: "Original artist", TORY: "Original release year", TOWN: "File owner", TPE1: "Artist", TPE2: "Album artist", TPE3: "Conductor", TPE4: "Remixed by",
    TPOS: "Part of a set", TPRO: "Produced notice", TPUB: "Publisher", TRCK: "Track number", TRDA: "Recording dates", TRSN: "Internet radio station",
    TRSO: "Internet radio station owner", TSIZ: "Size", TSO2: "Album artist, for sorting", TSOA: "Album, for sorting", TSOC: "Composer, for sorting",
    TSOP: "Artist, for sorting", TSOT: "Title, for sorting", TSRC: "ISRC", TSSE: "Encoder settings", TSST: "Set subtitle", TXXX: "User-defined text",
    TYER: "Year", UFID: "Unique file identifier", USER: "Terms of use", USLT: "Lyrics", WCOM: "Commercial information", WCOP: "Copyright information",
    WFED: "Podcast feed", WOAF: "Audio file web page", WOAR: "Artist web page", WOAS: "Audio source web page", WORS: "Radio station web page", WPAY: "Payment",
    WPUB: "Publisher web page", WXXX: "User-defined URL",
    BUF: "Recommended buffer size", CNT: "Play counter", COM: "Comment", CRA: "Audio encryption", CRM: "Encrypted meta frame", EQU: "Equalization",
    ETC: "Event timing codes", GEO: "Encapsulated object", IPL: "Involved people", LNK: "Linked information", MCI: "Music CD identifier",
    MLL: "MPEG location lookup table", PIC: "Picture", POP: "Popularimeter", REV: "Reverb", RVA: "Relative volume adjustment", SLT: "Synchronized lyrics",
    STC: "Synchronized tempo codes", TAL: "Album", TBP: "Beats per minute", TCM: "Composer", TCO: "Genre", TCP: "Part of a compilation", TCR: "Copyright",
    TDA: "Date", TDY: "Playlist delay", TEN: "Encoded by", TFT: "File type", TIM: "Time", TKE: "Initial key", TLA: "Language", TLE: "Length in milliseconds",
    TMT: "Media type", TOA: "Original artist", TOF: "Original file name", TOL: "Original lyricist", TOR: "Original release year", TOT: "Original album",
    TP1: "Artist", TP2: "Album artist", TP3: "Conductor", TP4: "Remixed by", TPA: "Part of a set", TPB: "Publisher", TRC: "ISRC", TRD: "Recording dates",
    TRK: "Track number", TSI: "Size", TSS: "Encoder settings", TT1: "Content group", TT2: "Title", TT3: "Subtitle", TXT: "Lyricist", TXX: "User-defined text",
    TYE: "Year", UFI: "Unique file identifier", ULT: "Lyrics", WAF: "Audio file web page", WAR: "Artist web page", WAS: "Audio source web page",
    WCM: "Commercial information", WCP: "Copyright information", WPB: "Publisher web page", WXX: "User-defined URL"
};

const ID3_WIKI_FRAMES = [ "TALB", "TPE1", "TPE2", "TAL", "TP1", "TP2" ];

const ID3_PICTURE_TYPES = [ "Other", "File icon", "Other file icon", "Front cover", "Back cover", "Leaflet page", "Media", "Lead artist", "Artist", "Conductor",
    "Band", "Composer", "Lyricist", "Recording location", "During recording", "During performance", "Screen capture", "Bright colored fish", "Illustration",
    "Band logotype", "Publisher logotype" ];

const ID3_GENRES = ("Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,"
    + "Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,"
    + "Sound Clip,Gospel,Noise,Alternative Rock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,"
    + "Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native American,Cabaret,New Wave,Psychedelic,"
    + "Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock,Folk,Folk-Rock,National Folk,Swing,Fast Fusion,Bebop,"
    + "Latin,Revival,Celtic,Bluegrass,Avantgarde,Gothic Rock,Progressive Rock,Psychedelic Rock,Symphonic Rock,Slow Rock,Big Band,Chorus,Easy Listening,Acoustic,"
    + "Humour,Speech,Chanson,Opera,Chamber Music,Sonata,Symphony,Booty Bass,Primus,Porn Groove,Satire,Slow Jam,Club,Tango,Samba,Folklore,Ballad,Power Ballad,"
    + "Rhythmic Soul,Freestyle,Duet,Punk Rock,Drum Solo,A Cappella,Euro-House,Dance Hall,Goa,Drum & Bass,Club-House,Hardcore,Terror,Indie,BritPop,Afro-Punk,"
    + "Polsk Punk,Beat,Christian Gangsta Rap,Heavy Metal,Black Metal,Crossover,Contemporary Christian,Christian Rock,Merengue,Salsa,Thrash Metal,Anime,JPop,"
    + "Synthpop,Abstract,Art Rock,Baroque,Bhangra,Big Beat,Breakbeat,Chillout,Downtempo,Dub,EBM,Eclectic,Electro,Electroclash,Emo,Experimental,Garage,Global,"
    + "IDM,Illbient,Industro-Goth,Jam Band,Krautrock,Leftfield,Lounge,Math Rock,New Romantic,Nu-Breakz,Post-Punk,Post-Rock,Psytrance,Shoegaze,Space Rock,"
    + "Trop Rock,World Music,Neoclassical,Audiobook,Audio Theatre,Neue Deutsche Welle,Podcast,Indie Rock,G-Funk,Dubstep,Garage Rock,Psybient").split(",");

const MP3_VERSION_NAMES = [ "2.5", "", "2", "1" ];
const MP3_SAMPLE_RATES = [ 44100, 48000, 32000 ];
// In kbps, for MPEG-1 layers I to III, and then for MPEG-2 layer I, and layers II and III
const MP3_BIT_RATES = [
    [ 0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448 ],
    [ 0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384 ],
    [ 0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320 ],
    [ 0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256 ],
    [ 0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160 ]
];
const MP3_CHANNEL_MODES = [ "Stereo", "Joint stereo", "Dual channel", "Mono" ];

function parseMp3(reader) {
    const results = new ResultNode("MP3 structure");
    try {
        let position = 0;
        // There can be more than one tag.
        while (reader.matches(position, "ID3") && position + 10 <= reader.length()) {
            const tag = addId3(results, reader, position);
            if (tag.preview) {
                reader.setEmbeddedPreview(tag.preview);
            }
            position += tag.size;
        }
        let end = reader.length();
        const id3v1 = end - 128;
        if (id3v1 >= position && reader.matches(id3v1, "TAG")) {
            mp3AddId3v1(results, reader, id3v1);
            end = id3v1;
        }
        if (end - 32 >= position && reader.matches(end - 32, "APETAGEX")) {
            end = mp3AddApeTag(results, reader, end - 32);
        }
        mp3AddAudio(results, reader, position, end);
    } catch (e) {
        reader.addWarning("Error while reading MP3: " + e);
    }
    return results;
}

// Some values are stored with only 7 bits per byte, so that they can't be mistaken for audio.
function id3ReadSyncSafe(bytes, position) {
    return ((bytes[position] & 0x7F) << 21) | ((bytes[position + 1] & 0x7F) << 14) | ((bytes[position + 2] & 0x7F) << 7) | (bytes[position + 3] & 0x7F);
}

// Removes the zeros that were inserted after each FF byte for the same reason.
function id3Resynchronize(bytes) {
    const result = new Uint8Array(bytes.length);
    let end = 0;
    for (let i = 0; i < bytes.length; i++) {
        result[end++] = bytes[i];
        if (bytes[i] === 0xFF && bytes[i + 1] === 0) {
            i++;
        }
    }
    return result.subarray(0, end);
}

// Describes an ID3 version 2 tag. Returns { size, preview }, where the preview is a picture.
function addId3(node, reader, start) {
    const version = reader.byteAt(start + 3), flags = reader.byteAt(start + 5);
    const size = id3ReadSyncSafe(reader.bytesAt(start + 6, 4), 0);
    const result = { size: 10 + size + (version >= 4 && flags & 0x10 ? 10 : 0), preview: null };
    const tag = node.add("ID3 tag", size + " bytes");
    tag.add("Version", "2." + version + "." + reader.byteAt(start + 4));
    if (version < 2 || version > 4) {
        reader.addWarning("Unsupported ID3 version: 2." + version);
        return result;
    }
    let bytes = reader.bytesAt(start + 10, size);
    if (bytes.length < size) {
        reader.addWarning("The ID3 tag is truncated.");
    }
    if (flags & 0x80 && version < 4) {
        bytes = id3Resynchronize(bytes);
    }
    const uintAt = (p) => ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
    let position = 0;
    if (flags & 0x40 && version >= 3) {
        // Only the older version doesn't include the size of the size.
        position = version === 3 ? uintAt(0) + 4 : id3ReadSyncSafe(bytes, 0);
    }

    const idLength = version === 2 ? 3 : 4, headerLength = version === 2 ? 6 : 10;
    while (position + headerLength < bytes.length && bytes[position] !== 0) {
        const id = decodeString(bytes.subarray(position, position + idLength));
        if (!/^[A-Z0-9 ]+$/.test(id)) {
            reader.addWarning("The ID3 tag has an invalid frame.");
            break;
        }
        let length = version === 2 ? uintAt(position + 2) & 0xFFFFFF : uintAt(position + 4);
        const frameFlags = version === 2 ? 0 : (bytes[position + 8] << 8) | bytes[position + 9];
        if (version === 4) {
            // Some programs, such as older versions of iTunes, don't use the correct encoding for
            // the size. Check which one leads to the next frame.
            const safeLength = id3ReadSyncSafe(bytes, position + 4);
            const isFrameAt = (p) => p >= bytes.length || bytes[p] === 0 || /^[A-Z0-9]{4}$/.test(decodeString(bytes.subarray(p, p + 4)));
            if (length === safeLength || isFrameAt(position + 10 + safeLength) || !isFrameAt(position + 10 + length)) {
                length = safeLength;
            }
        }
        position += headerLength;
        let data = bytes.subarray(position, position + length);
        position += length;
        const child = tag.add(id + (ID3_FRAME_NAMES[id] ? " (" + ID3_FRAME_NAMES[id] + ")" : ""), length + " bytes");
        try {
            data = id3UnpackFrame(data, version, frameFlags, child);
            if (data) {
                result.preview = id3AddFrame(child, id, data, reader, version) || result.preview;
            }
        } catch (e) {
            reader.addWarning("Error while reading ID3 frame " + id + ": " + e);
        }
    }
    return result;
}

// Undoes the transformations of a frame that its flags indicate. Returns null if it's encrypted.
function id3UnpackFrame(data, version, flags, node) {
    const isCompressed = version === 3 ? flags & 0x80 : version === 4 && flags & 0x08;
    const isEncrypted = version === 3 ? flags & 0x40 : version === 4 && flags & 0x04;
    const hasGroup = version === 3 ? flags & 0x20 : version === 4 && flags & 0x40;
    if (isEncrypted) {
        node.value = "Encrypted";
        return null;
    }
    let skip = hasGroup ? 1 : 0;
    if (version === 3 ? isCompressed : version === 4 && flags & 0x01) {
        skip += 4;
    }
    data = data.subarray(skip);
    if (version === 4 && flags & 0x02) {
        data = id3Resynchronize(data);
    }
    return isCompressed ? inflate(data, { maxSize: 1 << 26 }).data : data;
}

// Describes the contents of a frame. Returns a Blob if it's a picture.
function id3AddFrame(node, id, data, reader, version) {
    const encodings = [ "windows-1252", "utf-16", "utf-16be", "utf-8" ];
    // Returns the strings in the data, which are separated by nulls. If there is a limit, the rest
    // of the data is also returned.
    const readText = (bytes, encoding, limit) => {
        const isWide = encoding === 1 || encoding === 2, unit = isWide ? 2 : 1;
        const strings = [];
        let position = 0;
        while (position < bytes.length && strings.length < (limit || Infinity)) {
            let end = position;
            while (end < bytes.length && (bytes[end] !== 0 || (isWide && bytes[end + 1] !== 0))) {
                end += unit;
            }
            const text = bytes.subarray(position, end);
            let name = encodings[encoding] || "windows-1252";
            if (encoding === 1) {
                name = text[0] === 0xFE && text[1] === 0xFF ? "utf-16be" : "utf-16le";
            }
            strings.push(decodeString(text, name));
            position = end + unit;
        }
        return { strings, rest: bytes.subarray(position) };
    };
    const encoding = data[0], content = data.subarray(1);

    if (id === "TXXX" || id === "TXX" || id === "WXXX" || id === "WXX") {
        const { strings: [ name ], rest } = readText(content, encoding, 1);
        node.key += name ? ": " + name : "";
        node.value = readText(rest, id[0] === "W" ? 0 : encoding).strings.join("; ");
    } else if (id[0] === "T") {
        let text = readText(content, encoding).strings.filter((s) => s).join("; ");
        if (id === "TCON" || id === "TCO") {
            text = text.replace(/\((\d+)\)|\b(\d+)\b/g, (match, a, b) => ID3_GENRES[a || b] || match);
        }
        node.value = text;
        if (ID3_WIKI_FRAMES.includes(id)) {
            node.value = wikiLinkifyString(text);
        }
    } else if (id[0] === "W") {
        node.value = decodeString(data);
    } else if ([ "COMM", "COM", "USLT", "ULT" ].includes(id)) {
        const { strings: [ description ], rest } = readText(data.subarray(4), encoding, 1);
        node.value = readText(rest, encoding).strings.join("\n");
        node.add("Language", decodeString(data.subarray(1, 4)));
        if (description) {
            node.add("Description", description);
        }
    } else if (id === "APIC" || id === "PIC") {
        // Version 2.2 has a three-letter format instead of a MIME type.
        const typeEnd = version === 2 ? 3 : content.indexOf(0);
        const { strings: [ description ], rest } = readText(content.subarray(typeEnd + (version === 2 ? 1 : 2)), encoding, 1);
        node.add("Format", decodeString(content.subarray(0, typeEnd)));
        node.add("Type", describeEnum(content[typeEnd + (version === 2 ? 0 : 1)], ID3_PICTURE_TYPES));
        if (description) {
            node.add("Description", description);
        }
        const picture = new DataReader(rest);
        picture.addWarning = reader.addWarning.bind(reader);
        return addEmbeddedImage(node, "Image", picture, 0, rest.length);
    } else if (id === "POPM" || id === "POP") {
        const { strings: [ user ], rest } = readText(data, 0, 1);
        node.value = "";
        node.add("User", user);
        node.add("Rating", rest[0]);
        node.add("Play count", rest.subarray(1).reduce((sum, b) => sum * 256 + b, 0));
    } else if (id === "PCNT" || id === "CNT") {
        node.value = data.reduce((sum, b) => sum * 256 + b, 0);
    } else if (id === "UFID" || id === "UFI" || id === "PRIV") {
        const { strings: [ owner ], rest } = readText(data, 0, 1);
        const isText = rest.every((b) => b >= 0x20 && b < 0x7F);
        node.value = owner + ": " + (isText ? decodeString(rest) : formatHexBytes(rest));
    } else if (id === "GEOB" || id === "GEO") {
        const { strings: [ type ], rest } = readText(content, 0, 1);
        const { strings: [ name, description ], rest: object } = readText(rest, encoding, 2);
        node.value = [ type, name, description, object.length + " bytes" ].filter((s) => s).join(", ");
    } else if (id === "CHAP") {
        const { strings: [ name ], rest } = readText(data, 0, 1);
        const view = new DataView(rest.buffer, rest.byteOffset, rest.byteLength);
        node.value = name + ", from " + formatDuration(view.getUint32(0) / 1000) + " to " + formatDuration(view.getUint32(4) / 1000);
    }
    return null;
}

function mp3AddId3v1(node, reader, start) {
    const tag = node.add("ID3 tag");
    const text = (offset, length) => decodeText(reader.bytesAt(start + offset, length)).replace(/\0[^]*/, "").trim();
    // In version 1.1, the last byte of the comment is the track number.
    const hasTrack = reader.byteAt(start + 125) === 0 && reader.byteAt(start + 126) !== 0;
    tag.add("Version", hasTrack ? "1.1" : "1.0");
    tag.add("Title", text(3, 30));
    tag.add("Artist", wikiLinkifyString(text(33, 30)));
    tag.add("Album", wikiLinkifyString(text(63, 30)));
    tag.add("Year", text(93, 4));
    tag.add("Comment", text(97, hasTrack ? 28 : 30));
    if (hasTrack) {
        tag.add("Track number", reader.byteAt(start + 126));
    }
    const genre = reader.byteAt(start + 127);
    tag.add("Genre", genre === 255 ? "None" : describeEnum(genre, ID3_GENRES));
}

// Describes an APE tag, given the position of its footer. Returns the position of its start.
function mp3AddApeTag(node, reader, footer) {
    const version = reader.uintLeAt(footer + 8), size = reader.uintLeAt(footer + 12), count = reader.uintLeAt(footer + 16);
    const hasHeader = reader.uintLeAt(footer + 20) >= 0x80000000;
    const end = footer + 32;
    const tag = node.add("APE tag", size + " bytes");
    tag.add("Version", version / 1000);
    let position = Math.max(0, end - size);
    addLimited(tag, count, () => {
        if (position + 9 > footer) {
            return false;
        }
        const length = reader.uintLeAt(position), isBinary = (reader.uintLeAt(position + 4) & 6) === 2;
        const key = reader.getStringAt(position + 8, 256);
        position += 8 + key.length + 1;
        const value = reader.bytesAt(position, length);
        tag.add(key, isBinary ? length + " bytes" : decodeText(value).replace(/\0/g, "; "));
        position += length;
    });
    return Math.max(0, end - size - (hasHeader ? 32 : 0));
}

// Reads the header of a frame, or returns null if it's not valid.
function mp3ReadFrameHeader(reader, position) {
    if (position + 4 > reader.length()) {
        return null;
    }
    const value = reader.uintBeAt(position);
    const version = (value >>> 19) & 3, layerBits = (value >>> 17) & 3, bitRateIndex = (value >>> 12) & 15, rateIndex = (value >>> 10) & 3;
    if ((value >>> 21) !== 0x7FF || version === 1 || layerBits === 0 || bitRateIndex === 15 || rateIndex === 3) {
        return null;
    }
    const isMpeg1 = version === 3, layer = 4 - layerBits;
    const bitRate = MP3_BIT_RATES[isMpeg1 ? layer - 1 : layer === 1 ? 3 : 4][bitRateIndex] * 1000;
    const sampleRate = MP3_SAMPLE_RATES[rateIndex] >> (isMpeg1 ? 0 : version === 2 ? 1 : 2);
    const samples = layer === 1 ? 384 : layer === 2 || isMpeg1 ? 1152 : 576;
    const padding = (value >>> 9) & 1;
    const length = layer === 1 ? (Math.floor(12 * bitRate / sampleRate) + padding) * 4 : Math.floor(samples / 8 * bitRate / sampleRate) + padding;
    return { version, layer, bitRate, sampleRate, samples, length, isMpeg1, hasCrc: ((value >>> 16) & 1) === 0, channelMode: (value >>> 6) & 3,
        isCopyrighted: (value & 8) !== 0, isOriginal: (value & 4) !== 0 };
}

function mp3AddAudio(results, reader, start, end) {
    // The first frame isn't always right at the start. To avoid false positives, also check that
    // another frame comes after it.
    let position = start, header = null;
    const isSame = (a, b) => b && a.version === b.version && a.layer === b.layer && a.sampleRate === b.sampleRate;
    for (; position < Math.min(end, start + 0x20000); position++) {
        header = reader.byteAt(position) === 0xFF ? mp3ReadFrameHeader(reader, position) : null;
        if (header && header.bitRate > 0) {
            const next = position + header.length;
            if (next >= end || isSame(header, mp3ReadFrameHeader(reader, next))) {
                break;
            }
        }
        header = null;
    }
    if (!header) {
        reader.addWarning("No MPEG audio was found.");
        return;
    }

    const node = results.add("Audio");
    node.add("Position", "at offset " + position);
    node.add("Format", "MPEG-" + MP3_VERSION_NAMES[header.version] + " layer " + "I".repeat(header.layer));
    node.add("Sample rate", header.sampleRate + " Hz");
    node.add("Channels", describeEnum(header.channelMode, MP3_CHANNEL_MODES));
    node.add("Checksums", header.hasCrc ? "Yes" : "No");
    node.add("Copyrighted", header.isCopyrighted ? "Yes" : "No");
    node.add("Original", header.isOriginal ? "Yes" : "No");

    // The first frame can have information about the whole file instead of audio.
    const isMono = header.channelMode === 3;
    const sideInfoSize = header.isMpeg1 ? (isMono ? 17 : 32) : (isMono ? 9 : 17);
    const xing = position + 4 + (header.hasCrc ? 2 : 0) + sideInfoSize, vbri = position + 4 + 32;
    let frameCount = 0, byteCount = end - position;
    const addVariable = (name, frames, bytes, quality) => {
        const child = node.add(name);
        if (frames) {
            child.add("Frames", frames);
        }
        if (bytes) {
            child.add("Size", bytes + " bytes");
        }
        if (quality !== undefined) {
            child.add("Quality", quality);
        }
        return child;
    };
    let skippedSamples = 0, isEstimate = false;
    if (reader.matches(xing, "Xing") || reader.matches(xing, "Info")) {
        const flags = reader.uintBeAt(xing + 4);
        let p = xing + 8;
        const read = (flag, size) => {
            if (!(flags & flag)) {
                return undefined;
            }
            p += size;
            return reader.uintBeAt(p - size);
        };
        frameCount = read(1, 4) || 0;
        const bytes = read(2, 4);
        read(4, 100);
        const quality = read(8, 4);
        const child = addVariable(reader.matches(xing, "Xing") ? "Variable bit rate header" : "Constant bit rate header", frameCount, bytes, quality);
        byteCount = bytes || byteCount;
        const encoder = reader.getStringAt(p, 9).trim();
        if (/^[\x20-\x7E]{4,}$/.test(encoder)) {
            child.add("Encoder", encoder);
            const delays = (reader.byteAt(p + 21) << 16) | (reader.byteAt(p + 22) << 8) | reader.byteAt(p + 23);
            if (/^(LAME|Lavc|Lavf|GOGO)/.test(encoder) && delays > 0) {
                child.add("Encoder delay", (delays >> 12) + " samples");
                child.add("Padding", (delays & 0xFFF) + " samples");
                skippedSamples = (delays >> 12) + (delays & 0xFFF);
            }
        }
    } else if (reader.matches(vbri, "VBRI")) {
        frameCount = reader.uintBeAt(vbri + 14);
        byteCount = reader.uintBeAt(vbri + 10) || byteCount;
        addVariable("Variable bit rate header (Fraunhofer)", frameCount, byteCount, reader.ushortBeAt(vbri + 8));
    } else {
        // Go through the frames, since the bit rate could still be variable.
        let current = header, p = position;
        const scanEnd = Math.min(end, position + READER_SCAN_LIMIT);
        while (current && current.length > 0 && p + current.length <= scanEnd) {
            frameCount++;
            p += current.length;
            current = mp3ReadFrameHeader(reader, p);
        }
        if (scanEnd < end && current && p + current.length > scanEnd) {
            // Assume that the rest is similar.
            isEstimate = true;
            frameCount = Math.round(frameCount * byteCount / (p - position));
            node.add("Frames", "About " + frameCount);
        } else {
            byteCount = p - position;
            node.add("Frames", frameCount);
        }
    }
    const duration = (frameCount * header.samples - skippedSamples) / header.sampleRate;
    if (duration > 0) {
        node.add("Average bit rate", Math.round(byteCount * 8 / (frameCount * header.samples / header.sampleRate) / 1000) + " kbps");
        node.add("Duration", (isEstimate ? "About " : "") + formatDuration(duration));
    }
}
