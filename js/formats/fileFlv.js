/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Flash Video, as specified in "Adobe Flash Video File Format Specification", version 10.1

const FLV_AUDIO_CODECS = [ "PCM (native byte order)", "ADPCM", "MP3", "PCM", "Nellymoser, 16 kHz, mono", "Nellymoser, 8 kHz, mono", "Nellymoser", "A-law", "μ-law", "Extended", "AAC", "Speex", "", "", "MP3, 8 kHz", "Device-specific" ];
const FLV_VIDEO_CODECS = { 1: "JPEG", 2: "Sorenson H.263", 3: "Screen video", 4: "VP6", 5: "VP6 with transparency", 6: "Screen video 2", 7: "H.264", 12: "H.265", 13: "AV1" };
const FLV_VIDEO_FOURCC = { "avc1": 7, "hvc1": 12, "av01": 13 };
const FLV_FRAME_TYPES = { 1: "Key frames", 2: "Predicted frames", 3: "Disposable predicted frames", 4: "Generated key frames", 5: "Commands" };

const FLV_MAX_AMF_DEPTH = 16;

function parseFlv(reader) {
    const results = new ResultNode("FLV structure");
    try {
        const flags = reader.byteAt(4);
        results.add("Version", reader.byteAt(3));
        results.add("Contents", [ flags & 1 ? "video" : "", flags & 4 ? "sound" : "" ].filter((text) => text).join(", ") || "Not specified");
        const flv = new FlvParser(reader);
        flv.readTags(reader.uintBeAt(5) + 4, results);
        flv.describe(results);
        flv.setContent();
    } catch (e) {
        reader.addWarning("Error while reading FLV: " + e);
    }
    return results;
}

class FlvParser {

    constructor(reader) {
        this.reader = reader;
        this.audio = { count: 0, size: 0, flags: 0, codec: -1, config: null, samples: [] };
        this.video = { count: 0, size: 0, codec: -1, frameTypes: new Map(), config: null, samples: [], start: 0 };
        this.duration = 0;
    }

    readTags(position, results) {
        const { reader } = this;
        while (position + 11 <= reader.length()) {
            const type = reader.byteAt(position) & 0x1F, size = reader.uintBeAt(position) & 0xFFFFFF, start = position + 11;
            const time = (reader.uintBeAt(position + 4) >>> 8) + reader.byteAt(position + 7) * 0x1000000;
            if (![ 8, 9, 18 ].includes(type)) {
                reader.addWarning("There is an unknown tag at offset " + position + ".");
                break;
            }
            if (start + size > reader.length()) {
                reader.addWarning("The last tag is truncated.");
                break;
            }
            this.duration = Math.max(this.duration, time);
            if (size > 0) {
                if (type === 8) {
                    this.addAudio(start, size, time);
                } else if (type === 9) {
                    this.addVideo(start, size, time);
                } else {
                    this.addScript(results, start, size);
                }
            }
            position = start + size + 4;
        }
    }

    addAudio(start, size, time) {
        const { reader, audio } = this, flags = reader.byteAt(start);
        if (audio.count === 0) {
            audio.flags = flags;
            audio.codec = flags >> 4;
        }
        audio.count++;
        audio.size += size;
        if (audio.codec === 10 && size >= 2) {
            if (reader.byteAt(start + 1) === 0) {
                audio.config = audio.config || reader.bytesAt(start + 2, size - 2).slice();
            } else {
                audio.samples.push({ parts: [ reader.blobAt(start + 2, size - 2) ], size: size - 2, time });
            }
        } else if (audio.codec === 2 || audio.codec === 14) {
            audio.samples.push({ parts: [ reader.blobAt(start + 1, size - 1) ], size: size - 1, time, start: start + 1 });
        } else if ([ 0, 3, 7, 8 ].includes(audio.codec)) {
            audio.samples.push({ start: start + 1, size: size - 1 });
        }
    }

    addVideo(start, size, time) {
        const { reader, video } = this, flags = reader.byteAt(start), isExtended = (flags & 0x80) !== 0;
        let frameType = flags >> 4, codec = flags & 0xF, packetType = 0, headerSize = 1, offset = 0;
        if (isExtended) {
            // The newer kind of header has a code for the codec instead of a number.
            frameType &= 7;
            packetType = codec;
            codec = FLV_VIDEO_FOURCC[reader.getAsciiStringAt(start + 1, 4)] || -1;
            headerSize = 5;
            if (packetType === 1 && codec !== 13) {
                offset = (reader.uintBeAt(start + 5) >> 8);
                headerSize = 8;
            } else if (packetType === 3) {
                packetType = 1;
            }
        } else if ((codec === 7 || codec === 12) && size >= 5) {
            packetType = reader.byteAt(start + 1);
            offset = reader.uintBeAt(start + 1) << 8 >> 8;
            headerSize = 5;
        }
        if (frameType === 5) {
            return;
        }
        if (video.count === 0) {
            video.codec = codec;
            video.start = start;
        }
        if (codec === 7 || codec === 12 || codec === 13) {
            if (packetType === 0) {
                video.config = video.config || reader.bytesAt(start + headerSize, size - headerSize).slice();
                return;
            }
            if (packetType !== 1) {
                return;
            }
            video.samples.push({ parts: [ reader.blobAt(start + headerSize, size - headerSize) ], size: size - headerSize, time, offset: Math.max(0, offset), isKey: frameType === 1 });
        }
        video.count++;
        video.size += size;
        const name = FLV_FRAME_TYPES[frameType] || "Unknown";
        video.frameTypes.set(name, (video.frameTypes.get(name) || 0) + 1);
    }

    // The data is in the Action Message Format, which consists of a name and its value.
    addScript(results, start, size) {
        const { reader } = this, stream = new DataStream(reader, start), end = start + size;
        try {
            const name = flvReadValue(stream, end, new ResultNode(), 0);
            const node = results.add("Script data", name);
            const value = flvReadValue(stream, end, node, 0);
            if (value) {
                node.add("Value", value);
            }
        } catch (e) {
            reader.addWarning("Some of the script data is invalid.");
        }
    }

    describe(results) {
        const { audio, video, reader } = this, seconds = this.duration / 1000;
        const addRate = (node, size) => {
            if (seconds > 0) {
                node.add("Average bit rate", formatNumber(size * 8 / seconds / 1000, 1) + " kbps");
            }
        };
        if (video.count > 0) {
            const node = results.add("Video", video.count + " frames");
            node.add("Codec", describeEnum(video.codec, FLV_VIDEO_CODECS));
            const dimensions = this.getDimensions();
            if (dimensions) {
                node.add("Dimensions", dimensions.width + " × " + dimensions.height);
            }
            video.frameTypes.forEach((count, name) => node.add(name, count));
            addRate(node, video.size);
        }
        if (audio.count > 0) {
            const node = results.add("Sound", audio.count + " packets");
            node.add("Codec", describeEnum(audio.codec, FLV_AUDIO_CODECS));
            if (audio.codec !== 10) {
                node.add("Sample rate", formatNumber(this.sampleRate) + " Hz");
                node.add("Bits per sample", audio.flags & 2 ? 16 : 8);
                node.add("Channels", audio.flags & 1 ? 2 : 1);
            } else if (audio.config) {
                const { rate, channels } = flvReadAacConfig(audio.config);
                node.add("Sample rate", rate + " Hz");
                node.add("Channels", channels);
            }
            addRate(node, audio.size);
        }
        results.add("Duration", formatDuration(seconds));
    }

    get sampleRate() {
        return this.audio.codec === 14 || this.audio.codec === 5 ? 8000 : this.audio.codec === 4 ? 16000 : [ 5512.5, 11025, 22050, 44100 ][this.audio.flags >> 2 & 3];
    }

    getDimensions() {
        const { reader, video } = this, { codec, start, config } = video;
        try {
            if (codec === 2) {
                const bits = new VideoBitReader(reader.bytesAt(start + 1, 16), 0);
                bits.skip(30);
                const type = bits.read(3), size = type === 0 ? 8 : type === 1 ? 16 : 0;
                const known = { 2: [ 352, 288 ], 3: [ 176, 144 ], 4: [ 128, 96 ], 5: [ 320, 240 ], 6: [ 160, 120 ] }[type];
                return size ? { width: bits.read(size), height: bits.read(size) } : known ? { width: known[0], height: known[1] } : null;
            }
            if (codec === 4 || codec === 5) {
                // The number of macroblocks is in the header of key frames. What to crop comes first.
                const crop = reader.byteAt(start + 1), data = start + (codec === 5 ? 5 : 2), hasOffset = (reader.byteAt(data) & 1) !== 0 || (reader.byteAt(data + 1) & 6) === 0;
                const position = data + (hasOffset ? 4 : 2);
                return { width: reader.byteAt(position + 1) * 16 - (crop >> 4), height: reader.byteAt(position) * 16 - (crop & 15) };
            }
            if (codec === 7 && config) {
                const size = config[6] << 8 | config[7], { width, height, codedWidth, codedHeight } = nalReadH264Sequence(nalRemoveEscapes(config.subarray(9, 8 + size)));
                return { width: width || codedWidth, height: height || codedHeight };
            }
        } catch (e) {
            // It's not essential.
        }
        return null;
    }

    setContent() {
        const { reader, audio, video } = this, isMp3 = audio.codec === 2 || audio.codec === 14, tracks = [];
        if (audio.codec === 10 && audio.config && audio.samples.length > 0) {
            const { rate, channels } = flvReadAacConfig(audio.config);
            tracks.push({ type: "audio", timescale: 1000, samples: audio.samples, codec: "mp4a", objectType: 0x40, config: audio.config, channels, sampleRate: rate });
        } else if (isMp3 && video.codec === 7) {
            tracks.push({ type: "audio", timescale: 1000, samples: audio.samples, codec: "mp4a", objectType: 0x6B, config: null, channels: audio.flags & 1 ? 2 : 1, sampleRate: this.sampleRate });
        }
        const dimensions = this.getDimensions();
        if (video.codec === 7 && video.config && video.samples.length > 0 && dimensions) {
            tracks.unshift(Object.assign({ type: "video", timescale: 1000, samples: video.samples, codec: "avc1", config: video.config }, dimensions));
            reader.setContent({ type: "video", blob: writeMp4(tracks) });
            return;
        }
        if (video.count > 0) {
            reader.addWarning("Video in this format can't be played: " + (FLV_VIDEO_CODECS[video.codec] || "unknown") + ".");
        }
        if (audio.samples.length === 0) {
            return;
        }
        let blob;
        if (audio.codec === 10) {
            blob = writeMp4(tracks);
        } else if (isMp3) {
            blob = new Blob(audio.samples.flatMap(({ parts }) => parts), { type: "audio/mpeg" });
        } else {
            const isWide = audio.codec < 7 && (audio.flags & 2) !== 0, encoding = audio.codec === 7 ? "alaw" : audio.codec === 8 ? "mulaw" : isWide ? "int" : "uint";
            blob = encodeWav(audio.samples.map(({ start, size }) => decodePcm(reader.bytesAt(start, size), encoding, isWide ? 16 : 8, true)), audio.flags & 1 ? 2 : 1, Math.round(this.sampleRate));
        }
        reader.setContent({ type: "audio", blob });
    }
}

function flvReadAacConfig(config) {
    const index = (config[0] & 7) << 1 | config[1] >> 7;
    if (index === 15) {
        return { rate: (config[1] & 0x7F) << 17 | config[2] << 9 | config[3] << 1 | config[4] >> 7, channels: config[4] >> 3 & 15 };
    }
    return { rate: MPEG_AAC_RATES[index] || 44100, channels: config[1] >> 3 & 15 };
}

// Returns a simple value as text, or adds the parts of a complex one to the node and returns an empty string.
function flvReadValue(stream, end, node, depth) {
    if (depth > FLV_MAX_AMF_DEPTH) {
        throw new Error("The data is nested too deeply.");
    }
    const readName = () => stream.readString(stream.readUShortBe(), "utf-8");
    const readProperties = () => {
        while (stream.position + 3 <= end) {
            const name = readName();
            if (stream.reader.byteAt(stream.position) === 9) {
                stream.skip(1);
                return;
            }
            const child = node.add(name);
            child.value = flvReadValue(stream, end, child, depth + 1);
        }
    };
    const type = stream.readByte();
    switch (type) {
        case 0:
            return formatNumber(stream.readDoubleBe());
        case 1:
            return stream.readByte() ? "Yes" : "No";
        case 2:
            return readName();
        case 3:
            readProperties();
            return "";
        case 5:
        case 6:
            return "None";
        case 7:
            return "Reference to " + stream.readUShortBe();
        case 8:
            stream.skip(4);
            readProperties();
            return "";
        case 9:
            return "";
        case 10: {
            const count = stream.readUIntBe(), values = [];
            let isSimple = true;
            for (let i = 0; i < count && stream.position < end; i++) {
                const child = new ResultNode(String(i + 1));
                child.value = flvReadValue(stream, end, child, depth + 1);
                isSimple = isSimple && child.nodes.length === 0;
                values.push(child);
            }
            if (isSimple) {
                return values.slice(0, 1000).map((child) => child.value).join(", ");
            }
            values.slice(0, 1000).forEach((child) => node.addResult(child));
            return "";
        }
        case 11: {
            const time = stream.readDoubleBe();
            stream.skip(2);
            return formatDate(time);
        }
        case 12:
        case 15:
            return stream.readString(stream.readUIntBe(), "utf-8");
        case 16:
            node.add("Class", readName());
            readProperties();
            return "";
    }
    throw new Error("Unknown type of value.");
}
