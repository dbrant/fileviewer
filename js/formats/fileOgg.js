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

const OGG_MAX_HEADER_PACKETS = 3;
const OGG_MAX_PACKET_SIZE = 1 << 26;
// Enough for several pages of each stream
const OGG_TAIL_SIZE = 1 << 20;

function parseOgg(reader) {
    const results = new ResultNode("Ogg structure");
    try {
        // In large files, look only at the start, and at the end to find the duration.
        const streams = [];
        const isPartial = reader.length() > READER_SCAN_LIMIT;
        oggReadPages(reader, streams, 0, isPartial ? READER_SCAN_LIMIT : reader.length());
        if (isPartial) {
            const position = reader.indexOf("OggS", reader.length() - OGG_TAIL_SIZE);
            if (position > READER_SCAN_LIMIT) {
                oggReadPages(reader, streams, position, reader.length());
            }
        }
        if (streams.length === 0) {
            throw new Error("The file has no valid pages.");
        }
        streams.forEach((stream, i) => {
            const node = results.add("Stream " + (i + 1));
            try {
                oggDescribeStream(node, stream, reader);
            } catch (e) {
                reader.addWarning("Error while reading Ogg stream: " + e);
            }
            node.add("Serial number", toHex(stream.serial, 8));
            const atLeast = isPartial ? "At least " : "";
            node.add("Pages", atLeast + stream.pageCount);
            node.add("Packets", atLeast + stream.packetCount);
            node.add("Size", atLeast + stream.size + " bytes");
        });
    } catch (e) {
        reader.addWarning("Error while reading Ogg: " + e);
    }
    return results;
}

// A file consists of pages, each belonging to one of the streams. The packets of a stream are
// divided into segments, and can span several pages. Only the first few packets are kept.
function oggReadPages(reader, streams, position, end) {
    const current = new Map(streams.map((stream) => [ stream.serial, stream ]));
    const length = reader.length();
    while (position + 27 <= length && position < end) {
        if (!reader.matches(position, "OggS")) {
            // Look for the next page, in case that part of the file is damaged.
            reader.addWarning("There is unexpected data between the pages.");
            position = reader.indexOf("OggS", position + 1, end);
            if (position < 0) {
                break;
            }
            continue;
        }
        const flags = reader.byteAt(position + 5);
        const serial = reader.uintLeAt(position + 14), segmentCount = reader.byteAt(position + 26);
        const segments = reader.bytesAt(position + 27, segmentCount);
        const dataStart = position + 27 + segmentCount;
        const dataSize = segments.reduce((sum, size) => sum + size, 0);
        // A stream with the same serial number can start again later in the file.
        let stream = current.get(serial);
        if (!stream || (flags & 2 && stream.pageCount > 0)) {
            stream = { serial, pageCount: 0, packetCount: 0, size: 0, packets: [], parts: [], lastGranule: 0 };
            streams.push(stream);
            current.set(serial, stream);
        }
        stream.pageCount++;
        stream.size += dataSize;
        // All bits are set if no packet ends on the page.
        if (!reader.matches(position + 6, [ 255, 255, 255, 255, 255, 255, 255, 255 ])) {
            stream.lastGranule = reader.ulongLeAt(position + 6);
        }
        let partStart = dataStart, partSize = 0;
        for (const size of segments) {
            partSize += size;
            if (size < 255) {
                oggFinishPacket(stream, reader, partStart, partSize);
                partStart += partSize;
                partSize = 0;
            }
        }
        if (partSize > 0 && stream.packets.length < OGG_MAX_HEADER_PACKETS) {
            stream.parts.push(reader.bytesAt(partStart, partSize));
        }
        position = dataStart + dataSize;
        if (position > length) {
            reader.addWarning("The file is truncated.");
        }
    }
}

function oggFinishPacket(stream, reader, position, size) {
    stream.packetCount++;
    if (stream.packets.length < OGG_MAX_HEADER_PACKETS) {
        const parts = stream.parts.concat(reader.bytesAt(position, size));
        const total = parts.reduce((sum, part) => sum + part.length, 0);
        const packet = new Uint8Array(Math.min(total, OGG_MAX_PACKET_SIZE));
        parts.reduce((offset, part) => {
            packet.set(part.subarray(0, Math.max(0, packet.length - offset)), Math.min(offset, packet.length));
            return offset + part.length;
        }, 0);
        stream.packets.push(packet);
        stream.parts = [];
    }
}

function oggDescribeStream(node, stream, reader) {
    const bytes = stream.packets[0] || new Uint8Array(0);
    const packet = new DataReader(bytes);
    const granule = stream.lastGranule;
    const addComments = (index, offset) => {
        if (stream.packets[index]) {
            addVorbisComments(node, stream.packets[index].subarray(offset), reader);
        }
    };
    const addDuration = (seconds) => seconds > 0 && node.add("Duration", formatDuration(seconds));

    if (packet.matches(0, "\x01vorbis")) {
        const rate = packet.uintLeAt(12);
        node.value = "Vorbis audio";
        node.add("Channels", packet.byteAt(11));
        node.add("Sample rate", rate + " Hz");
        [ [ "Maximum bit rate", 16 ], [ "Nominal bit rate", 20 ], [ "Minimum bit rate", 24 ] ].forEach(([ name, offset ]) => {
            if (packet.intLeAt(offset) > 0) {
                node.add(name, packet.intLeAt(offset) / 1000 + " kbps");
            }
        });
        node.add("Block sizes", (1 << (packet.byteAt(28) & 0xF)) + ", " + (1 << (packet.byteAt(28) >> 4)));
        addDuration(granule / rate);
        addComments(1, 7);
    } else if (packet.matches(0, "OpusHead")) {
        const preSkip = packet.ushortLeAt(10);
        node.value = "Opus audio";
        node.add("Version", packet.byteAt(8));
        node.add("Channels", packet.byteAt(9));
        node.add("Original sample rate", packet.uintLeAt(12) + " Hz");
        node.add("Skipped at the start", preSkip + " samples");
        node.add("Output gain", formatNumber(packet.shortLeAt(16) / 256) + " dB");
        node.add("Channel mapping family", packet.byteAt(18));
        // Positions are always at 48 kHz.
        addDuration((granule - preSkip) / 48000);
        addComments(1, 8);
    } else if (packet.matches(0, "\x80theora")) {
        const read24 = (offset) => (packet.byteAt(offset) << 16) | packet.ushortBeAt(offset + 1);
        const rate = packet.uintBeAt(22) / packet.uintBeAt(26);
        const aspect = [ read24(30), read24(33) ];
        const settings = packet.ushortBeAt(40);
        node.value = "Theora video";
        node.add("Version", packet.byteAt(7) + "." + packet.byteAt(8) + "." + packet.byteAt(9));
        node.add("Frame size", packet.ushortBeAt(10) * 16 + " × " + packet.ushortBeAt(12) * 16);
        node.add("Picture size", read24(14) + " × " + read24(17));
        node.add("Picture offset", packet.byteAt(20) + ", " + packet.byteAt(21));
        node.add("Frame rate", formatNumber(rate, 3) + " fps");
        if (aspect[0] && aspect[1]) {
            node.add("Pixel aspect ratio", aspect.join(":"));
        }
        node.add("Color space", describeEnum(packet.byteAt(36), [ "Not specified", "Rec. 470M", "Rec. 470BG" ]));
        node.add("Nominal bit rate", read24(37) > 0 ? read24(37) / 1000 + " kbps" : "Not specified");
        node.add("Quality", settings >> 10);
        node.add("Pixel format", describeEnum((settings >> 3) & 3, [ "4:2:0", "Reserved", "4:2:2", "4:4:4" ]));
        // Positions consist of the number of the last keyframe, and of the frames since then.
        const shift = (settings >> 5) & 0x1F;
        const keyframe = Math.floor(granule / Math.pow(2, shift));
        addDuration((keyframe + granule % Math.pow(2, shift)) / rate);
        addComments(1, 7);
    } else if (packet.matches(0, "Speex   ")) {
        const rate = packet.uintLeAt(36);
        node.value = "Speex audio";
        node.add("Version", packet.getStringAt(8, 20));
        node.add("Sample rate", rate + " Hz");
        node.add("Mode", describeEnum(packet.uintLeAt(40), [ "Narrowband", "Wideband", "Ultra-wideband" ]));
        node.add("Channels", packet.uintLeAt(48));
        node.add("Variable bit rate", packet.uintLeAt(60) ? "Yes" : "No");
        addDuration(granule / rate);
        addComments(1, 0);
    } else if (packet.matches(0, "\x7FFLAC")) {
        // This starts with the same header as a FLAC file.
        const value = packet.uintBeAt(17 + 10), rate = value >>> 12;
        node.value = "FLAC audio";
        node.add("Sample rate", rate + " Hz");
        node.add("Channels", ((value >>> 9) & 7) + 1);
        node.add("Bits per sample", ((value >>> 4) & 0x1F) + 1);
        // The number of samples can be zero if it wasn't known in advance.
        addDuration(((value & 0xF) * 0x100000000 + packet.uintBeAt(17 + 14) || granule) / rate);
        addComments(1, 4);
    } else if (packet.matches(0, "fishead\0")) {
        node.value = "Skeleton (information about other streams)";
        node.add("Version", packet.ushortLeAt(8) + "." + packet.ushortLeAt(10));
    } else if (packet.matches(0, "\x80kate\0\0\0")) {
        node.value = "Kate subtitles";
    } else if (packet.matches(0, "BBCD")) {
        node.value = "Dirac video";
    } else {
        node.value = "Unknown";
        node.add("Start of the first packet", formatHexBytes(bytes, 16));
    }
}

// Describes the comments that are used by several audio formats. Their length is in front of each.
function addVorbisComments(node, bytes, reader) {
    const comments = new DataReader(bytes);
    const parent = node.add("Comments");
    let position = 0;
    const readString = () => {
        const length = comments.uintLeAt(position);
        if (position + 4 + length > bytes.length) {
            throw new Error("Invalid length of comment.");
        }
        const text = decodeString(comments.bytesAt(position + 4, length), "utf-8");
        position += 4 + length;
        return text;
    };
    parent.add("Encoder", readString());
    const count = comments.uintLeAt(position);
    position += 4;
    addLimited(parent, count, () => {
        const comment = readString();
        const separator = comment.indexOf("=");
        const name = comment.substring(0, separator), value = comment.substring(separator + 1);
        if (/^METADATA_BLOCK_PICTURE$/i.test(name)) {
            const picture = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
            const block = new DataReader(picture);
            const blob = addFlacPicture(parent.add("Picture"), block, 0);
            if (blob) {
                reader.setEmbeddedPreview(blob);
            }
        } else {
            parent.add(name, /^(ARTIST|ALBUM|ALBUMARTIST)$/i.test(name) ? wikiLinkifyString(value) : value);
        }
    });
}

// Describes a picture in the format of FLAC files. Returns it as a Blob.
function addFlacPicture(node, reader, position) {
    const typeLength = reader.uintBeAt(position + 4);
    const descriptionStart = position + 8 + typeLength, descriptionLength = reader.uintBeAt(descriptionStart);
    const start = descriptionStart + 4 + descriptionLength;
    node.add("Type", describeEnum(reader.uintBeAt(position), ID3_PICTURE_TYPES));
    node.add("Format", reader.getStringAt(position + 8, typeLength));
    if (descriptionLength > 0) {
        node.add("Description", reader.getStringAt(descriptionStart + 4, descriptionLength, "utf-8"));
    }
    return addEmbeddedImage(node, "Image", reader, start + 20, reader.uintBeAt(start + 16));
}
