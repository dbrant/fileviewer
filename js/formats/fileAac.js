/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Files that consist only of audio frames, each with its own header: AAC (as ADTS) and AC-3

const FRAMES_MAX_SEARCH = 1 << 16;

const AAC_PROFILES = [ "Main", "Low complexity (LC)", "Scalable sample rate (SSR)", "Long term prediction (LTP)" ];
const AAC_SAMPLES_PER_BLOCK = 1024;
const AC3_SAMPLES_PER_BLOCK = 256;

function parseAac(reader) {
    const results = new ResultNode("AAC structure");
    try {
        let start = 0;
        while (reader.matches(start, "ID3") && start + 10 <= reader.length()) {
            const tag = addId3(results, reader, start);
            if (tag.preview) {
                reader.setEmbeddedPreview(tag.preview);
            }
            start += tag.size;
        }
        let blocks = 0;
        const scan = framesScan(reader, start, mpegReadAdts, (bytes) => { blocks += (bytes[6] & 3) + 1; });
        const { first, position, end, count, isPartial } = scan, header = reader.bytesAt(position, 7);
        const node = results.add("Audio");
        node.add("Position", "at offset " + position);
        node.add("Format", header[1] & 8 ? "MPEG-2 AAC" : "MPEG-4 AAC");
        node.add("Profile", describeEnum(header[2] >> 6, AAC_PROFILES));
        node.add("Sample rate", first.rate + " Hz");
        node.add("Channels", first.channels || "Defined in the stream");
        node.add("Checksums", header[1] & 1 ? "No" : "Yes");
        framesAddSummary(node, reader, scan, blocks * AAC_SAMPLES_PER_BLOCK, first.rate);
        if (!isPartial && count > 0) {
            framesAddRest(results, reader, end);
        }
    } catch (e) {
        reader.addWarning("Error while reading AAC: " + e);
    }
    return results;
}

function parseAc3(reader) {
    const results = new ResultNode("AC-3 structure");
    try {
        let blocks = 0;
        const scan = framesScan(reader, 0, mpegReadAc3, (bytes, frame) => {
            // The newer version can have fewer blocks per frame, and frames that belong to an earlier one.
            const isDependent = frame.name === "E-AC-3" && bytes[2] >> 6 === 1;
            blocks += isDependent ? 0 : frame.name === "E-AC-3" && bytes[4] >> 6 < 3 ? [ 1, 2, 3, 6 ][(bytes[4] >> 4) & 3] : 6;
        });
        const { first, position, end, isPartial } = scan, node = results.add("Audio");
        if (first.name !== "AC-3") {
            reader.setFormatDetails({ name: first.name, description: "Dolby Digital Plus audio.", wikiTitle: "Dolby Digital Plus" });
        }
        node.add("Position", "at offset " + position);
        node.add("Format", first.name);
        node.add("Sample rate", first.rate + " Hz");
        node.add("Channels", first.channelText);
        node.add("Bit rate", formatNumber(first.bitRate, 1) + " kbps");
        if (first.service) {
            node.add("Purpose", first.service);
        }
        if (first.dialogue) {
            node.add("Dialogue level", "-" + first.dialogue + " dB");
        }
        framesAddSummary(node, reader, scan, blocks * AC3_SAMPLES_PER_BLOCK, first.rate);
        if (!isPartial) {
            framesAddRest(results, reader, end);
        }
    } catch (e) {
        reader.addWarning("Error while reading AC-3: " + e);
    }
    return results;
}

// Goes through the frames, for each of which the function returns { length, key }, and calls onFrame with the start of
// each one. If the file is large, this stops early, and isPartial is set.
function framesScan(reader, start, readHeader, onFrame) {
    const read = (position) => {
        const bytes = reader.bytesAt(position, 16);
        return bytes.length >= 8 ? readHeader(bytes, 0) : null;
    };
    let position = start, first = null;
    for (; position < Math.min(reader.length(), start + FRAMES_MAX_SEARCH); position++) {
        first = read(position);
        if (first) {
            const next = position + first.length, other = read(next);
            if (next >= reader.length() || other && other.key === first.key) {
                break;
            }
            first = null;
        }
    }
    if (!first) {
        throw new Error("No audio was found.");
    }
    let end = position, count = 0, isTruncated = false;
    const limit = position + READER_SCAN_LIMIT;
    while (end < reader.length() && end < limit) {
        const frame = read(end);
        if (!frame) {
            break;
        }
        if (end + frame.length > reader.length()) {
            isTruncated = true;
            break;
        }
        onFrame(reader.bytesAt(end, 16), frame);
        count++;
        end += frame.length;
    }
    if (isTruncated) {
        reader.addWarning("The last frame is truncated.");
    }
    return { first, position, end, count, isPartial: end >= limit && end < reader.length(), isTruncated };
}

function framesAddSummary(node, reader, { position, end, count, isPartial }, samples, rate) {
    // Assume that the rest is similar.
    const factor = isPartial ? (reader.length() - position) / (end - position) : 1, prefix = isPartial ? "About " : "";
    const duration = samples / rate;
    node.add("Frames", prefix + Math.round(count * factor));
    if (duration > 0) {
        node.add("Average bit rate", Math.round((end - position) * 8 / duration / 1000) + " kbps");
        node.add("Duration", prefix + formatDuration(duration * factor));
    }
}

function framesAddRest(results, reader, end) {
    const rest = reader.length() - end;
    if (rest === 128 && reader.matches(end, "TAG")) {
        mp3AddId3v1(results, reader, end);
    } else if (rest > 0) {
        results.add("Data after the last frame", rest + " bytes");
    }
}
