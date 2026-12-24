/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const APE_COMPRESSION_LEVELS = { 1000: "Fast", 2000: "Normal", 3000: "High", 4000: "Extra high", 5000: "Insane" };
const APE_FLAGS = { 1: "8 bits per sample", 2: "CRC", 4: "peak level", 8: "24 bits per sample", 16: "seek table size", 32: "WAV header can be recreated" };

function parseApe(reader) {
    const results = new ResultNode("APE structure");
    try {
        let end = reader.length();
        if (reader.matches(end - 128, "TAG")) {
            end -= 128;
            mp3AddId3v1(results, reader, end);
        }
        if (reader.matches(end - 32, "APETAGEX")) {
            end = mp3AddApeTag(results, reader, end - 32);
        }

        const version = reader.ushortLeAt(4), header = results.add("Header");
        header.add("Version", formatNumber(version / 1000, 3));
        const info = version >= 3980 ? apeReadHeader(reader, header) : apeReadOldHeader(reader, header, version);
        header.add("Compression level", describeEnum(info.level, APE_COMPRESSION_LEVELS));
        header.add("Flags", describeFlags(info.flags, APE_FLAGS));
        header.add("Frames", info.frames);
        header.add("Samples per frame", info.blocksPerFrame);
        header.add("Samples in the last frame", info.finalBlocks);
        header.add("Bits per sample", info.bits);
        header.add("Channels", info.channels);
        header.add("Sample rate", info.rate + " Hz");

        if (info.wavSize > 0 && reader.matches(info.wavStart, "RIFF")) {
            results.add("Original header", info.wavSize + " bytes, from a WAV file");
        }
        const samples = info.frames > 0 ? (info.frames - 1) * info.blocksPerFrame + info.finalBlocks : 0, duration = samples / info.rate;
        if (duration > 0) {
            results.add("Duration", formatDuration(duration));
            results.add("Average bit rate", Math.round(end * 8 / duration / 1000) + " kbps");
            results.add("Compression", formatNumber(end / (samples * info.channels * info.bits / 8) * 100, 1) + "% of the original size");
        }
    } catch (e) {
        reader.addWarning("Error while reading APE: " + e);
    }
    return results;
}

function apeReadHeader(reader, node) {
    const stream = new DataStream(reader, 8), descriptorSize = stream.readUIntLe(), headerSize = stream.readUIntLe();
    const seekTableSize = stream.readUIntLe(), wavSize = stream.readUIntLe(), dataSize = stream.readUIntLe() + stream.readUIntLe() * 0x100000000, footerSize = stream.readUIntLe();
    node.add("Size of the audio data", dataSize + " bytes");
    node.add("Size of the seek table", seekTableSize + " bytes");
    if (footerSize > 0) {
        node.add("Data from the end of the original", footerSize + " bytes");
    }
    node.add("MD5 checksum", formatHexBytes(reader.bytesAt(stream.position, 16)).replace(/ /g, ""));
    stream.seek(descriptorSize - 8);
    const info = { level: stream.readUShortLe(), flags: stream.readUShortLe(), blocksPerFrame: stream.readUIntLe(), finalBlocks: stream.readUIntLe(), frames: stream.readUIntLe(), bits: stream.readUShortLe(),
        channels: stream.readUShortLe(), rate: stream.readUIntLe() };
    return Object.assign(info, { wavStart: descriptorSize + headerSize + seekTableSize, wavSize });
}

function apeReadOldHeader(reader, node, version) {
    const stream = new DataStream(reader, 6);
    const level = stream.readUShortLe(), flags = stream.readUShortLe(), channels = stream.readUShortLe(), rate = stream.readUIntLe();
    const wavSize = stream.readUIntLe(), footerSize = stream.readUIntLe(), frames = stream.readUIntLe(), finalBlocks = stream.readUIntLe();
    if (flags & 4) {
        node.add("Peak level", stream.readUIntLe());
    }
    const seekCount = flags & 16 ? stream.readUIntLe() : frames;
    if (footerSize > 0) {
        node.add("Data from the end of the original", footerSize + " bytes");
    }
    const blocksPerFrame = version >= 3950 ? 73728 * 4 : version >= 3900 || (version >= 3800 && level === 4000) ? 73728 : 9216;
    return { level, flags, blocksPerFrame, finalBlocks, frames, bits: flags & 1 ? 8 : flags & 8 ? 24 : 16, channels, rate, wavStart: stream.position + (version >= 3810 ? 0 : seekCount), wavSize };
}
