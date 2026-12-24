/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// OptimFROG's compression isn't documented, but its blocks are known from programs that read tags.

const OFR_SAMPLE_TYPES = [ "8 bits, unsigned", "8 bits, signed", "16 bits, unsigned", "16 bits, signed", "24 bits, unsigned", "24 bits, signed", "32 bits, unsigned", "32 bits, signed",
    "32 bits, floating point from -1 to 1", "32 bits, floating point from -32768 to 32767", "32 bits, floating point from -8388608 to 8388607" ];
const OFR_CHANNELS = [ "Mono", "Stereo" ];
const OFR_COMPRESSION = [ "Fast", "Normal", "High", "Extra", "Best", "Ultra", "Insane", "Highnew", "Extranew", "Bestnew" ];
const OFR_SPEEDS = [ "1x", "2x", "4x" ];
const OFR_BLOCK_NAMES = { "OFR ": "Header", "HEAD": "Start of the original file", "TAIL": "End of the original file", "COMP": "Compressed audio", "RIFF": "Original format", "RECV": "Recovery data", "APET": "APE tag" };

function parseOfr(reader) {
    const results = new ResultNode("OFR structure");
    try {
        const blocks = results.add("Blocks");
        let position = 0, channels = 0, rate = 0, samples = 0, count = 0, compressed = 0;
        while (position + 8 <= reader.length()) {
            const type = reader.getAsciiStringAt(position, 4), size = reader.uintLeAt(position + 4), start = position + 8;
            if (reader.matches(position, "APETAGEX") || !/^[A-Z ]{4}$/.test(type)) {
                break;
            }
            const node = ++count <= 1000 ? blocks.add(OFR_BLOCK_NAMES[type] ? type.trim() + " (" + OFR_BLOCK_NAMES[type] + ")" : type.trim(), size + " bytes") : new ResultNode();
            if (type === "OFR " && size >= 12) {
                samples = reader.uintLeAt(start) + reader.ushortLeAt(start + 4) * 0x100000000;
                channels = reader.byteAt(start + 7) + 1;
                rate = reader.uintLeAt(start + 8);
                node.add("Samples", samples);
                node.add("Type of samples", describeEnum(reader.byteAt(start + 6), OFR_SAMPLE_TYPES));
                node.add("Channels", describeEnum(channels - 1, OFR_CHANNELS));
                node.add("Sample rate", rate + " Hz");
                if (size >= 15) {
                    const compression = reader.byteAt(start + 14);
                    node.add("Encoder version", formatNumber(((reader.ushortLeAt(start + 12) >> 4) + 4500) / 1000, 3));
                    node.add("Compression", (OFR_COMPRESSION[compression >> 3] || "Unknown") + ", " + (OFR_SPEEDS[compression & 7] || "unknown speed") + " (" + compression + ")");
                }
            } else if (type === "COMP" && size >= 12) {
                compressed += size;
                node.add("CRC", toHex(reader.uintLeAt(start), 8));
                node.add("Samples", reader.uintLeAt(start + 4));
                node.add("Type of samples", describeEnum(reader.byteAt(start + 8), OFR_SAMPLE_TYPES));
                node.add("Channels", describeEnum(reader.byteAt(start + 9), OFR_CHANNELS));
            } else if (type === "HEAD" && reader.matches(start, "RIFF")) {
                node.add("Type", "WAV");
            }
            position = start + size;
        }
        blocks.value = count;
        if (position > reader.length()) {
            reader.addWarning("The last block is truncated.");
        } else if (reader.matches(reader.length() - 32, "APETAGEX")) {
            mp3AddApeTag(results, reader, reader.length() - 32);
        } else if (position < reader.length()) {
            results.add("Data after the last block", (reader.length() - position) + " bytes");
        }
        // The number of samples counts every channel separately.
        const duration = samples / channels / rate;
        if (duration > 0) {
            results.add("Duration", formatDuration(duration));
            results.add("Average bit rate", Math.round(compressed * 8 / duration / 1000) + " kbps");
        }
    } catch (e) {
        reader.addWarning("Error while reading OFR: " + e);
    }
    return results;
}
