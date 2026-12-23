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
 A FLAC file starts with a number of metadata blocks, followed by the frames of audio. The format is
 specified in RFC 9639.
 */

const FLAC_MAX_BLOCKS = 10000;
const FLAC_STREAM_INFO_SIZE = 34;

const FLAC_BLOCK_NAMES = [ "Stream information", "Padding", "Application data", "Seek table", "Comments", "Cue sheet", "Picture" ];

const FLAC_APPLICATIONS = {
    "ATCH": "FlacFile", "BSOL": "beSolo", "BUGS": "Bugs Player", "Cues": "GoldWave cue points", "Fica": "CUE Splitter", "Ftol": "flac-tools", "MOTB": "MOTB MetaCzar",
    "MPSE": "MP3 Stream Editor", "MuML": "Music Metadata Language", "RIFF": "Sound Devices RIFF chunks", "SFFL": "Sound Font FLAC", "SONY": "Sony Creative Software",
    "SQEZ": "flacsqueeze", "TtWv": "TwistedWave", "UITS": "UITS embedding tools", "aiff": "AIFF chunk", "imag": "flac-image", "peem": "Parseable Embedded Extensible Metadata",
    "qfst": "QFLAC Studio", "riff": "RIFF chunk", "tune": "TagTuner", "w64 ": "Wave64 chunk", "xbat": "XBAT", "xmcd": "xmcd"
};

const FLAC_CHANNELS = [ "Mono", "Left, right", "Left, right, center", "Front left and right, back left and right", "Front left, right, and center, back left and right",
    "Front left, right, and center, LFE, back left and right", "Front left, right, and center, LFE, back center, side left and right",
    "Front left, right, and center, LFE, back left and right, side left and right", "Left, side", "Side, right", "Mid, side" ];

function parseFlac(reader) {
    const results = new ResultNode("FLAC structure");
    try {
        // Some programs add the kinds of tags that belong in MP3 files.
        let position = 0, tagPreview = null;
        while (reader.matches(position, "ID3") && position + 10 <= reader.length()) {
            const tag = addId3(results, reader, position);
            tagPreview = tag.preview || tagPreview;
            position += tag.size;
        }
        if (!reader.matches(position, "fLaC")) {
            throw new Error("The file has no FLAC header.");
        }
        let end = reader.length();
        if (end - 128 > position && reader.matches(end - 128, "TAG")) {
            end -= 128;
            mp3AddId3v1(results, reader, end);
        }
        if (end - 32 > position && reader.matches(end - 32, "APETAGEX")) {
            end = mp3AddApeTag(results, reader, end - 32);
        }
        if (tagPreview) {
            reader.setEmbeddedPreview(tagPreview);
        }
        const { info, audioStart } = flacAddBlocks(results.add("Metadata blocks"), reader, position + 4, end);
        if (audioStart > 0) {
            flacAddAudio(results, reader, audioStart, end, info);
        }
    } catch (e) {
        reader.addWarning("Error while reading FLAC: " + e);
    }
    return results;
}

// Describes the metadata blocks. Returns the stream information, and the position after the blocks,
// which is zero if their end wasn't found.
function flacAddBlocks(node, reader, position, end) {
    let info = null, isLast = false, count = 0;
    let preview = null, hasFrontCover = false;
    while (!isLast) {
        if (position + 4 > end) {
            reader.addWarning("The file ends within the metadata.");
            break;
        }
        if (count === FLAC_MAX_BLOCKS) {
            reader.addWarning("The file has too many metadata blocks.");
            break;
        }
        const header = reader.uintBeAt(position);
        const type = (header >>> 24) & 0x7F, size = header & 0xFFFFFF, start = position + 4;
        if (type === 127) {
            reader.addWarning("The file has an invalid metadata block.");
            break;
        }
        isLast = header >>> 31 === 1;
        count++;
        position = start + size;
        const child = node.add(FLAC_BLOCK_NAMES[type] || "Reserved (" + type + ")", size + " bytes");
        if (position > end) {
            reader.addWarning("The file ends within the metadata.");
        }
        try {
            const block = reader.subReader(start, Math.min(size, end - start));
            switch (type) {
                case 0:
                    info = flacAddStreamInfo(child, block, 0);
                    flacAddDuration(child, info);
                    break;
                case 2:
                    flacAddApplication(child, block);
                    break;
                case 3:
                    flacAddSeekTable(child, block, info);
                    break;
                case 4:
                    addVorbisComments(child, block.bytesAt(0, block.length()), reader);
                    break;
                case 5:
                    flacAddCueSheet(child, block, info);
                    break;
                case 6: {
                    const blob = addFlacPicture(child, block, 0);
                    const isFrontCover = block.uintBeAt(0) === 3;
                    if (blob && (!preview || isFrontCover && !hasFrontCover)) {
                        preview = blob;
                        hasFrontCover = isFrontCover;
                    }
                    break;
                }
            }
        } catch (e) {
            reader.addWarning("Error while reading FLAC metadata block (" + child.key + "): " + e);
        }
    }
    node.value = count;
    if (preview) {
        reader.setEmbeddedPreview(preview);
    }
    return { info, audioStart: isLast && position <= end ? position : 0 };
}

// Returns { rate, channels, bits, samples }. The number of samples is zero if it's unknown.
function flacAddStreamInfo(node, reader, position) {
    if (position + FLAC_STREAM_INFO_SIZE > reader.length()) {
        throw new Error("The stream information is too short.");
    }
    const read24 = (offset) => (reader.byteAt(offset) << 16) | reader.ushortBeAt(offset + 1);
    const value = reader.uintBeAt(position + 10);
    const info = {
        rate: value >>> 12,
        channels: ((value >>> 9) & 7) + 1,
        bits: ((value >>> 4) & 0x1F) + 1,
        samples: (value & 0xF) * 0x100000000 + reader.uintBeAt(position + 14)
    };
    const addRange = (name, min, max, unit) => {
        if (min || max) {
            node.add(name, (min === max ? min : (min || "Unknown") + " to " + (max || "unknown")) + " " + unit);
        }
    };
    node.add("Sample rate", info.rate + " Hz");
    node.add("Channels", info.channels);
    node.add("Bits per sample", info.bits);
    node.add("Samples", info.samples || "Unknown");
    addRange("Block size", reader.ushortBeAt(position), reader.ushortBeAt(position + 2), "samples");
    addRange("Frame size", read24(position + 4), read24(position + 7), "bytes");
    const md5 = Array.from(reader.bytesAt(position + 18, 16));
    node.add("MD5 of the audio", md5.some((b) => b !== 0) ? md5.map((b) => b.toString(16).padStart(2, "0")).join("") : "Not set");
    return info;
}

function flacAddDuration(node, { rate, samples }) {
    if (rate > 0 && samples > 0) {
        node.add("Duration", formatDuration(samples / rate));
    }
}

// Describes a position in the audio.
function flacFormatSample(sample, info) {
    return "Sample " + sample + (info && info.rate > 0 ? ", " + formatDuration(sample / info.rate) : "");
}

function flacAddApplication(node, block) {
    const id = block.getAsciiStringAt(0, 4);
    node.add("Application", id + (FLAC_APPLICATIONS[id] ? " (" + FLAC_APPLICATIONS[id] + ")" : ""));
    if (block.length() <= 4) {
        return;
    }
    if (id === "riff" || id === "aiff") {
        // A piece of the original file: its header, or one of its chunks
        node.add("Chunk", block.getAsciiStringAt(4, 4));
    }
    node.add("Data", formatHexBytes(block.bytesAt(4, 33)));
}

function flacAddSeekTable(node, block, info) {
    const count = Math.floor(block.length() / 18);
    node.add("Seek points", count);
    let placeholders = 0;
    addLimited(node, count, (i) => {
        const position = i * 18;
        if (block.uintBeAt(position) === 0xFFFFFFFF && block.uintBeAt(position + 4) === 0xFFFFFFFF) {
            placeholders++;
            return;
        }
        const point = node.add("Seek point " + (i + 1), flacFormatSample(block.ulongBeAt(position), info));
        // This is relative to the first frame.
        point.add("Offset", block.ulongBeAt(position + 8));
        point.add("Samples in the frame", block.ushortBeAt(position + 16));
    });
    if (placeholders > 0) {
        node.add("Unused seek points", placeholders);
    }
}

function flacAddCueSheet(node, block, info) {
    const isCd = (block.byteAt(136) & 0x80) !== 0;
    const catalog = block.getStringAt(0, 128).replace(/\0.*$/, "");
    if (catalog) {
        node.add("Catalog number", catalog);
    }
    node.add("From a CD", isCd ? "Yes" : "No");
    if (isCd) {
        node.add("Lead-in", block.ulongBeAt(128) + " samples");
    }
    const count = block.byteAt(395);
    node.add("Tracks", count);
    let position = 396;
    for (let i = 0; i < count; i++) {
        if (position + 36 > block.length()) {
            throw new Error("The cue sheet is truncated.");
        }
        const start = block.ulongBeAt(position), number = block.byteAt(position + 8), flags = block.byteAt(position + 21), indexCount = block.byteAt(position + 35);
        // The last track stands for the end of the audio.
        const isLeadOut = i === count - 1 && (number === 170 || number === 255);
        const track = node.add(isLeadOut ? "Lead-out" : "Track " + number, flacFormatSample(start, info));
        const isrc = block.getStringAt(position + 9, 12).replace(/\0.*$/, "");
        if (isrc) {
            track.add("ISRC", isrc);
        }
        if (!isLeadOut) {
            track.add("Type", flags & 0x80 ? "Data" : "Audio");
        }
        if (flags & 0x40) {
            track.add("Pre-emphasis", "Yes");
        }
        position += 36;
        for (let k = 0; k < indexCount && position + 12 <= block.length(); k++, position += 12) {
            track.add("Index " + block.byteAt(position + 8), flacFormatSample(start + block.ulongBeAt(position), info));
        }
    }
}

// Describes the audio in general, and the header of its first frame.
function flacAddAudio(results, reader, start, end, info) {
    const size = end - start;
    const node = results.add("Audio", size + " bytes");
    node.add("Offset", start);
    if (info && info.rate > 0 && info.samples > 0) {
        const originalSize = info.samples * info.channels * info.bits / 8;
        node.add("Average bit rate", formatNumber(size * 8 * info.rate / info.samples / 1000, 1) + " kbps");
        node.add("Compression", formatNumber(size / originalSize * 100, 1) + "% of the original size");
    }
    if (size < 6 || reader.byteAt(start) !== 0xFF || (reader.byteAt(start + 1) & 0xFE) !== 0xF8) {
        reader.addWarning(size > 0 ? "The audio doesn't start with a valid frame." : "The file has no audio.");
        return;
    }
    const isVariable = (reader.byteAt(start + 1) & 1) !== 0;
    const sizeAndRate = reader.byteAt(start + 2), channelsAndBits = reader.byteAt(start + 3);
    const sizeCode = sizeAndRate >> 4, rateCode = sizeAndRate & 0xF, channelCode = channelsAndBits >> 4, bitsCode = (channelsAndBits >> 1) & 7;
    node.add("Block sizes", isVariable ? "Variable" : "Fixed");
    // The number of the frame or sample is stored in the same way as a character in UTF-8.
    const first = reader.byteAt(start + 4);
    let position = start + 5 + (first < 0x80 ? 0 : Math.max(0, Math.clz32(~(first << 24)) - 1));
    let blockSize = sizeCode === 1 ? 192 : sizeCode >= 8 ? 1 << sizeCode : sizeCode >= 2 ? 144 << sizeCode : 0;
    if (sizeCode === 6) {
        blockSize = reader.byteAt(position) + 1;
        position++;
    } else if (sizeCode === 7) {
        blockSize = reader.ushortBeAt(position) + 1;
        position += 2;
    }
    const rate = rateCode === 12 ? reader.byteAt(position) * 1000 : rateCode === 13 ? reader.ushortBeAt(position) : rateCode === 14 ? reader.ushortBeAt(position) * 10
        : [ info ? info.rate : 0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000 ][rateCode];
    const bits = [ info ? info.bits : 0, 8, 12, 0, 16, 20, 24, 32 ][bitsCode];
    const frame = node.add("First frame");
    frame.add("Block size", blockSize ? blockSize + " samples" : "Invalid");
    frame.add("Sample rate", rate ? rate + " Hz" : "Unknown");
    frame.add("Channels", FLAC_CHANNELS[channelCode] || "Reserved (" + channelCode + ")");
    frame.add("Bits per sample", bits || "Unknown");
}

// Describes a picture. Returns it as a Blob, or null if it isn't an image that can be shown.
function addFlacPicture(node, reader, position) {
    const typeLength = reader.uintBeAt(position + 4);
    const descriptionStart = position + 8 + typeLength, descriptionLength = reader.uintBeAt(descriptionStart);
    const start = descriptionStart + 4 + descriptionLength, dataLength = reader.uintBeAt(start + 16);
    if (start + 20 > reader.length()) {
        throw new Error("The picture is truncated.");
    }
    const format = reader.getStringAt(position + 8, typeLength);
    const width = reader.uintBeAt(start), height = reader.uintBeAt(start + 4), bits = reader.uintBeAt(start + 8), colors = reader.uintBeAt(start + 12);
    node.add("Type", describeEnum(reader.uintBeAt(position), ID3_PICTURE_TYPES));
    node.add("Format", format);
    if (descriptionLength > 0) {
        node.add("Description", reader.getStringAt(descriptionStart + 4, descriptionLength, "utf-8"));
    }
    // These are often left at zero.
    if (width && height) {
        node.add("Size", width + " × " + height);
    }
    if (bits) {
        node.add("Bits per pixel", bits);
    }
    if (colors) {
        node.add("Colors", colors);
    }
    if (format === "-->") {
        node.add("Address", reader.getStringAt(start + 20, dataLength));
        return null;
    }
    return addEmbeddedImage(node, "Image", reader, start + 20, dataLength);
}
