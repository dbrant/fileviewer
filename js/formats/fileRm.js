/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// RealMedia files, and the older RealAudio files, which consist of a single stream

const RM_CHUNK_NAMES = { ".RMF": "File header", ".RMP": "File header", "PROP": "Properties", "MDPR": "Stream", "CONT": "Content description", "DATA": "Data", "INDX": "Index", "RMMD": "Metadata", "RMJE": "Metadata", "RJMD": "Metadata" };
const RM_FLAGS = { 1: "can be saved", 2: "\"perfect play\"", 4: "live" };

const RM_AUDIO_CODECS = { "lpcJ": "RealAudio 1 (VSELP, 14.4 kbps)", "14_4": "RealAudio 1 (VSELP, 14.4 kbps)", "28_8": "RealAudio 2 (G.728)", "dnet": "AC-3", "sipr": "Sipro ACELP-NET", "cook": "RealAudio G2 (Cook)", "atrc": "Sony ATRAC3",
    "raac": "AAC", "racp": "HE-AAC", "ralf": "RealAudio Lossless" };
const RM_VIDEO_CODECS = { "RV10": "RealVideo 1", "RV13": "RealVideo 1", "RV20": "RealVideo G2", "RV30": "RealVideo 8", "RV40": "RealVideo 9 or 10" };

function parseRm(reader) {
    const results = new ResultNode("RealMedia structure");
    try {
        if (reader.matches(0, ".ra\xFD")) {
            const node = results.add("Sound");
            rmReadAudio(node, reader, 0, reader.length());
            return results;
        }
        let position = 0;
        while (position + 10 <= reader.length()) {
            const type = reader.getAsciiStringAt(position, 4), size = reader.uintBeAt(position + 4), start = position + 10;
            if (!/^[.A-Za-z][A-Za-z0-9 ]{3}$/.test(type) || size < 8) {
                results.add("Data after the last chunk", (reader.length() - position) + " bytes");
                break;
            }
            const node = results.add(type + (RM_CHUNK_NAMES[type] ? " (" + RM_CHUNK_NAMES[type] + ")" : ""), size + " bytes");
            if (position + size > reader.length()) {
                reader.addWarning("The chunk \"" + type + "\" is truncated.");
            }
            try {
                rmReadChunk(node, reader, type, start, Math.min(position + size, reader.length()));
            } catch (e) {
                reader.addWarning("The chunk \"" + type + "\" is damaged.");
            }
            position += size;
        }
    } catch (e) {
        reader.addWarning("Error while reading RealMedia: " + e);
    }
    return results;
}

function rmReadChunk(node, reader, type, start, end) {
    const stream = new DataStream(reader, start), kbps = (value) => formatNumber(value / 1000, 1) + " kbps", seconds = (value) => formatDuration(value / 1000);
    switch (type) {
        case ".RMF":
            node.add("Version", stream.readUIntBe());
            node.add("Headers", stream.readUIntBe());
            break;
        case "PROP":
            node.add("Maximum bit rate", kbps(stream.readUIntBe()));
            node.add("Average bit rate", kbps(stream.readUIntBe()));
            node.add("Largest packet", stream.readUIntBe() + " bytes");
            node.add("Average packet", stream.readUIntBe() + " bytes");
            node.add("Packets", stream.readUIntBe());
            node.add("Duration", seconds(stream.readUIntBe()));
            node.add("Buffering time", seconds(stream.readUIntBe()));
            node.add("Offset of the index", stream.readUIntBe());
            node.add("Offset of the data", stream.readUIntBe());
            node.add("Streams", stream.readUShortBe());
            node.add("Flags", describeFlags(stream.readUShortBe(), RM_FLAGS));
            break;
        case "CONT":
            [ "Title", "Author", "Copyright", "Comment" ].forEach((name) => {
                const text = stream.readString(stream.readUShortBe()).trim();
                if (text) {
                    node.add(name, text);
                }
            });
            break;
        case "DATA":
            node.add("Packets", stream.readUIntBe());
            break;
        case "INDX":
            node.add("Entries", stream.readUIntBe());
            node.add("Stream number", stream.readUShortBe());
            break;
        case "MDPR": {
            node.add("Stream number", stream.readUShortBe());
            node.add("Maximum bit rate", kbps(stream.readUIntBe()));
            node.add("Average bit rate", kbps(stream.readUIntBe()));
            node.add("Largest packet", stream.readUIntBe() + " bytes");
            node.add("Average packet", stream.readUIntBe() + " bytes");
            node.add("Start time", seconds(stream.readUIntBe()));
            node.add("Buffering time", seconds(stream.readUIntBe()));
            node.add("Duration", seconds(stream.readUIntBe()));
            const name = stream.readString(stream.readByte()), mimeType = stream.readString(stream.readByte()), size = stream.readUIntBe(), data = stream.position;
            node.add("Name", name);
            node.add("MIME type", mimeType);
            node.value = name || mimeType;
            if (reader.matches(data, ".ra\xFD")) {
                rmReadAudio(node, reader, data, Math.min(end, data + size));
            } else if (size >= 26 && reader.matches(data + 4, "VIDO")) {
                const codec = reader.getAsciiStringAt(data + 8, 4);
                node.add("Codec", (RM_VIDEO_CODECS[codec] || "Unknown") + " (" + codec + ")");
                node.add("Dimensions", reader.ushortBeAt(data + 12) + " × " + reader.ushortBeAt(data + 14));
                node.add("Frame rate", formatNumber(reader.uintBeAt(data + 22) / 65536, 3) + " fps");
            } else if (mimeType === "logical-fileinfo") {
                rmReadFileInfo(node.add("Properties"), reader, data, Math.min(end, data + size));
            } else if (size > 0) {
                node.add("Settings", size + " bytes");
            }
            break;
        }
    }
}

function rmReadAudio(node, reader, start, end) {
    const stream = new DataStream(reader, start + 4), version = stream.readUShortBe();
    node.add("RealAudio version", version);
    const addTexts = () => [ "Title", "Author", "Copyright", "Comment" ].forEach((name) => {
        const text = stream.position < end ? stream.readString(stream.readByte()).trim() : "";
        if (text) {
            node.add(name, text);
        }
    });
    const addCodec = (code) => node.add("Codec", (RM_AUDIO_CODECS[code] || "Unknown") + (code ? " (" + code + ")" : ""));
    if (version === 3) {
        const headerSize = stream.readUShortBe(), headerEnd = stream.position + headerSize;
        stream.skip(10);
        const size = stream.readUIntBe();
        addTexts();
        if (stream.position + 5 <= headerEnd) {
            stream.skip(1);
            addCodec(stream.readString(stream.readByte()));
        } else {
            addCodec("lpcJ");
        }
        node.add("Sample rate", "8000 Hz");
        node.add("Channels", 1);
        node.add("Size of the audio", size + " bytes");
        // 20 bytes are 20 ms.
        node.add("Duration", formatDuration(size / 1000));
        return;
    }
    stream.skip(2);
    stream.skip(4);
    const size = stream.readUIntBe();
    stream.skip(6);
    node.add("Flavor", stream.readUShortBe());
    node.add("Coded frame", stream.readUIntBe() + " bytes");
    stream.skip(4);
    const bytesPerMinute = stream.readUIntBe();
    stream.skip(4);
    node.add("Interleaving", stream.readUShortBe() + " packets of " + stream.readUShortBe() + " bytes");
    stream.skip(4);
    if (version === 5) {
        stream.skip(6);
    }
    node.add("Sample rate", stream.readUShortBe() + " Hz");
    stream.skip(2);
    node.add("Bits per sample", stream.readUShortBe());
    node.add("Channels", stream.readUShortBe());
    if (version === 5) {
        stream.skip(4);
        addCodec(stream.readString(4));
    } else {
        stream.skip(stream.readByte());
        addCodec(stream.readString(stream.readByte()));
        stream.skip(3);
        addTexts();
    }
    if (bytesPerMinute > 0 && size > 0 && start === 0) {
        node.add("Duration", formatDuration(size / bytesPerMinute * 60));
    }
}

function rmReadFileInfo(node, reader, start, end) {
    const stream = new DataStream(reader, start + 6), streams = stream.readUShortBe();
    stream.skip(streams * 6);
    stream.skip(stream.readUShortBe() * 2);
    addLimited(node, stream.readUShortBe(), () => {
        const next = stream.position + stream.readUIntBe();
        if (next <= stream.position || next > end) {
            return false;
        }
        stream.skip(2);
        const name = stream.readString(stream.readByte()), type = stream.readUIntBe(), size = stream.readUShortBe();
        node.add(name, type === 0 && size === 4 ? stream.readUIntBe() : type === 2 ? stream.readString(size).trim() : formatHexBytes(reader.bytesAt(stream.position, size)));
        stream.seek(next - stream.initialOffset);
        return true;
    });
}
