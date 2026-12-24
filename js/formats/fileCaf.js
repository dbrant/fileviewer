/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Apple's Core Audio Format, which can contain audio of any type

const CAF_CHUNK_NAMES = {
    "desc": "Audio description", "data": "Audio data", "pakt": "Packet table", "chan": "Channel layout", "kuki": "Decoder settings", "strg": "Strings", "mark": "Markers", "regn": "Regions",
    "inst": "Instrument", "midi": "MIDI", "ovvw": "Overview", "peak": "Peaks", "edct": "Edit comments", "info": "Information", "umid": "Unique material identifier", "uuid": "Custom data", "free": "Unused space"
};

const CAF_FORMATS = {
    "lpcm": "PCM", "ima4": "IMA 4:1 ADPCM", "aac ": "MPEG-4 AAC", "aach": "MPEG-4 HE-AAC", "aacp": "MPEG-4 HE-AAC v2", "aacl": "MPEG-4 AAC-LD", "MAC3": "MACE 3:1", "MAC6": "MACE 6:1", "ulaw": "μ-law", "alaw": "A-law",
    ".mp1": "MPEG Layer I", ".mp2": "MPEG Layer II", ".mp3": "MPEG Layer III", "alac": "Apple Lossless", "samr": "AMR narrowband", "ilbc": "iLBC", "opus": "Opus", "ac-3": "AC-3", "flac": "FLAC"
};

const CAF_CHANNEL_LAYOUTS = { 100: "Mono", 101: "Stereo", 102: "Stereo headphones", 108: "Quadraphonic", 109: "Pentagonal", 110: "Hexagonal", 111: "Octagonal", 121: "MPEG 5.1 A", 122: "MPEG 5.1 B", 123: "MPEG 5.1 C", 124: "MPEG 5.1 D" };

function parseCaf(reader) {
    const results = new ResultNode("CAF structure");
    try {
        results.add("Version", reader.ushortBeAt(4));
        results.add("Flags", toHex(reader.ushortBeAt(6), 4));
        const caf = { format: null, packets: null, cookie: null, dataStart: 0, dataSize: 0, frames: 0 };
        const chunks = results.add("Chunks");
        let position = 8;
        while (position + 12 <= reader.length()) {
            const type = reader.getAsciiStringAt(position, 4), start = position + 12, available = reader.length() - start;
            // The size of the audio data can be unknown, in which case it's the last chunk.
            const size = reader.uintBeAt(position + 4) >= 0x80000000 ? available : reader.ulongBeAt(position + 4);
            const node = chunks.add(type + (CAF_CHUNK_NAMES[type] ? " (" + CAF_CHUNK_NAMES[type] + ")" : ""), size + " bytes");
            if (size > available) {
                reader.addWarning("The chunk \"" + type + "\" is truncated.");
            }
            cafReadChunk(reader, node, caf, type, start, Math.min(size, available));
            position = start + size;
        }
        const { format } = caf;
        if (format) {
            const { rate, channels, framesPerPacket, bytesPerPacket } = format;
            const frames = caf.frames || (bytesPerPacket > 0 ? Math.floor(caf.dataSize / bytesPerPacket) * framesPerPacket : 0);
            if (frames > 0 && rate > 0) {
                results.add("Duration", formatDuration(frames / rate));
            }
            const parts = channels > 0 && rate > 0 ? cafDecode(reader, caf) : null;
            if (parts) {
                reader.setContent({ type: "audio", blob: encodeWav(parts, channels, rate) });
            } else {
                reader.addWarning("Audio in this format can't be played: " + (CAF_FORMATS[format.type] || format.type));
            }
        }
    } catch (e) {
        reader.addWarning("Error while reading CAF: " + e);
    }
    return results;
}

function cafReadChunk(reader, node, caf, type, start, size) {
    const end = start + size;
    switch (type) {
        case "desc": {
            const format = caf.format = {
                rate: reader.doubleBeAt(start), type: reader.getAsciiStringAt(start + 8, 4), flags: reader.uintBeAt(start + 12), bytesPerPacket: reader.uintBeAt(start + 16),
                framesPerPacket: reader.uintBeAt(start + 20), channels: reader.uintBeAt(start + 24), bits: reader.uintBeAt(start + 28)
            };
            node.add("Sample rate", formatNumber(format.rate) + " Hz");
            node.add("Format", CAF_FORMATS[format.type] ? CAF_FORMATS[format.type] + " (" + format.type.trim() + ")" : format.type);
            node.add("Flags", format.type === "lpcm" ? describeFlags(format.flags, { 1: "floating point", 2: "little-endian" }) : toHex(format.flags));
            node.add("Bytes per packet", format.bytesPerPacket || "Variable");
            node.add("Samples per packet", format.framesPerPacket || "Variable");
            node.add("Channels", format.channels);
            node.add("Bits per sample", format.bits || "Not applicable");
            break;
        }
        case "kuki":
            caf.cookie = reader.bytesAt(start, size);
            cafDescribeCookie(node, caf);
            break;
        case "pakt": {
            const count = reader.ulongBeAt(start), validFrames = reader.ulongBeAt(start + 8);
            node.add("Packets", count);
            node.add("Valid samples", validFrames);
            node.add("Samples to skip at the start", reader.uintBeAt(start + 16));
            node.add("Samples to skip at the end", reader.uintBeAt(start + 20));
            caf.frames = validFrames;
            caf.skip = reader.uintBeAt(start + 16);
            caf.packets = { start: start + 24, end, count };
            break;
        }
        case "data":
            node.add("Edit count", reader.uintBeAt(start));
            caf.dataStart = start + 4;
            caf.dataSize = Math.max(0, size - 4);
            break;
        case "chan":
            node.add("Layout", describeEnum(reader.uintBeAt(start) >>> 16, CAF_CHANNEL_LAYOUTS));
            node.add("Channel bitmap", toHex(reader.uintBeAt(start + 4), 8));
            node.add("Channel descriptions", reader.uintBeAt(start + 8));
            break;
        case "info": {
            const strings = reader.bytesAt(start + 4, Math.min(size - 4, 1 << 20)), texts = new TextDecoder().decode(strings).split("\0");
            addLimited(node, Math.min(reader.uintBeAt(start), texts.length >> 1), (i) => {
                node.add(texts[i * 2], texts[i * 2 + 1]);
            });
            break;
        }
        case "strg":
            addLimited(node, Math.min(reader.uintBeAt(start), Math.floor((size - 4) / 12)), (i) => {
                const entry = start + 4 + i * 12, text = start + 4 + reader.uintBeAt(start) * 12 + reader.ulongBeAt(entry + 4);
                node.add("String " + reader.uintBeAt(entry), reader.getStringAt(text, Math.min(1024, end - text), "utf-8"));
            });
            break;
        case "mark":
            node.add("Type of time code", reader.uintBeAt(start + 4));
            addLimited(node, Math.min(reader.uintBeAt(start), Math.floor((size - 8) / 28)), (i) => {
                const p = start + 8 + i * 28;
                node.add("Marker " + reader.uintBeAt(p + 12), "at sample " + formatNumber(reader.doubleBeAt(p + 4)));
            });
            break;
        case "peak":
            node.add("Edit count", reader.uintBeAt(start));
            addLimited(node, Math.floor((size - 4) / 12), (i) => {
                node.add("Channel " + (i + 1), formatNumber(reader.floatBeAt(start + 4 + i * 12)) + " at sample " + reader.ulongBeAt(start + 8 + i * 12));
            });
            break;
        case "inst":
            node.add("Base note", formatNumber(reader.floatBeAt(start)));
            node.add("Notes", reader.byteAt(start + 4) + " to " + reader.byteAt(start + 5));
            node.add("Velocities", reader.byteAt(start + 6) + " to " + reader.byteAt(start + 7));
            node.add("Gain", formatNumber(reader.floatBeAt(start + 8)) + " dB");
            break;
        case "uuid":
            node.add("ID", Array.from(reader.bytesAt(start, 16), (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(""));
            break;
    }
}

// Returns the settings for Apple Lossless, which can be wrapped into the atoms that QuickTime uses.
function cafGetAlacSettings(cookie) {
    let start = 0;
    [ "frma", "alac" ].forEach((type) => {
        if (cookie.length >= start + 12 && String.fromCharCode(...cookie.subarray(start + 4, start + 8)) === type) {
            start += 12;
        }
    });
    return alacReadSettings(cookie.subarray(start));
}

function cafDescribeCookie(node, { format, cookie }) {
    const settings = format && format.type === "alac" ? cafGetAlacSettings(cookie) : null;
    if (settings) {
        node.add("Samples per packet", settings.frameLength);
        node.add("Bits per sample", settings.bits);
        node.add("Channels", settings.channels);
        node.add("Largest packet", settings.maxFrameSize + " bytes");
        node.add("Average bit rate", settings.bitRate + " bps");
        node.add("Sample rate", settings.rate + " Hz");
    } else {
        node.add("Data", formatHexBytes(cookie));
    }
}

// Returns the samples as a list of Int16Array, or null if the format isn't supported.
function cafDecode(reader, caf) {
    const { format, dataStart, dataSize } = caf, { type, bits, flags, channels } = format;
    if (type === "lpcm" && (flags & 1 ? [ 32, 64 ] : [ 8, 16, 24, 32 ]).includes(bits)) {
        return [ decodePcm(reader.bytesAt(dataStart, dataSize), flags & 1 ? "float" : "int", bits, (flags & 2) !== 0) ];
    }
    if (type === "ulaw" || type === "alaw") {
        return [ decodePcm(reader.bytesAt(dataStart, dataSize), type === "ulaw" ? "mulaw" : "alaw", 8) ];
    }
    const settings = type === "alac" && caf.cookie && caf.packets ? cafGetAlacSettings(caf.cookie) : null;
    if (!settings || settings.channels !== channels || channels > 2) {
        return null;
    }
    const parts = [];
    let position = caf.packets.start, packetStart = dataStart, remaining = Math.min(caf.frames || Infinity, PCM_MAX_SAMPLES), skip = caf.skip;
    for (let i = 0; i < caf.packets.count && remaining > 0; i++) {
        // Sizes are stored with 7 bits per byte.
        let size = 0, b;
        do {
            if (position >= caf.packets.end) {
                reader.addWarning("The packet table is truncated.");
                return parts;
            }
            b = reader.byteAt(position++);
            size = size * 128 + (b & 0x7F);
        } while (b & 0x80);
        if (packetStart + size > dataStart + dataSize) {
            reader.addWarning("The audio data is truncated.");
            break;
        }
        let samples;
        try {
            samples = alacDecodePacket(settings, reader.bytesAt(packetStart, size));
        } catch (e) {
            reader.addWarning("Some of the audio data is damaged.");
            samples = new Int16Array(settings.frameLength * channels);
        }
        packetStart += size;
        const skipped = Math.min(skip, samples.length / channels), kept = Math.min(samples.length / channels - skipped, remaining);
        parts.push(samples.subarray(skipped * channels, (skipped + kept) * channels));
        skip -= skipped;
        remaining -= kept;
    }
    return parts;
}
