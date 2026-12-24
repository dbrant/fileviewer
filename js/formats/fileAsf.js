/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Advanced Systems Format, the container of Windows Media. It consists of objects, each identified by a GUID.

const ASF_OBJECT_HEADER_SIZE = 24;
const ASF_MAX_DEPTH = 8;

const ASF_OBJECTS = {
    "75B22630-668E-11CF-A6D9-00AA0062CE6C": "Header", "75B22636-668E-11CF-A6D9-00AA0062CE6C": "Data", "33000890-E5B1-11CF-89F4-00A0C90349CB": "Simple index", "D6E229D3-35DA-11D1-9034-00A0C90349BE": "Index",
    "FEB103F8-12AD-4C64-840F-2A1D2F7AD48C": "Media object index", "3CB73FD0-0C4A-4803-953D-EDF7B6228F0C": "Time code index", "8CABDCA1-A947-11CF-8EE4-00C00C205365": "File properties",
    "B7DC0791-A9B7-11CF-8EE6-00C00C205365": "Stream properties", "5FBF03B5-A92E-11CF-8EE3-00C00C205365": "Header extension", "86D15240-311D-11D0-A3A4-00A0C90348F6": "Codec list",
    "1EFB1A30-0B62-11D0-A39B-00A0C90348F6": "Script commands", "F487CD01-A951-11CF-8EE6-00C00C205365": "Markers", "D6E229DC-35DA-11D1-9034-00A0C90349BE": "Bit rate mutual exclusion",
    "75B22635-668E-11CF-A6D9-00AA0062CE6C": "Error correction", "75B22633-668E-11CF-A6D9-00AA0062CE6C": "Content description", "D2D0A440-E307-11D2-97F0-00A0C95EA850": "Extended content description",
    "2211B3FA-BD23-11D2-B4B7-00A0C955FC6E": "Content branding", "7BF875CE-468D-11D1-8D82-006097C9A2B2": "Stream bit rates", "2211B3FB-BD23-11D2-B4B7-00A0C955FC6E": "Content encryption",
    "298AE614-2622-4C17-B935-DAE07EE9289C": "Extended content encryption", "2211B3FC-BD23-11D2-B4B7-00A0C955FC6E": "Digital signature", "1806D474-CADF-4509-A4BA-9AABCB96AAE8": "Padding",
    "14E6A5CB-C672-4332-8399-A96952065B5A": "Extended stream properties", "A08649CF-4775-4670-8A16-6E35357566CD": "Advanced mutual exclusion", "D1465A40-5A79-4338-B71B-E36B8FD6C249": "Group mutual exclusion",
    "D4FED15B-88D3-454F-81F0-ED5C45999E24": "Stream priorities", "A69609E6-517B-11D2-B6AF-00C04FD908E9": "Bandwidth sharing", "7C4346A9-EFE0-4BFC-B229-393EDE415C85": "Languages",
    "C5F8CBEA-5BAF-4877-8467-AA8C44FA4CCA": "Metadata", "44231C94-9498-49D1-A141-1D134E457054": "Metadata library", "D6E229DF-35DA-11D1-9034-00A0C90349BE": "Index parameters",
    "6B203BAD-3F11-48E4-ACA8-D7613DE2CFA7": "Media object index parameters", "F55E496D-9797-4B5D-8C8B-604DFE9BFB24": "Time code index parameters", "26F18B5D-4584-47EC-9F5F-0E651F0452C9": "Compatibility",
    "43058533-6981-49E6-9B74-AD12CB86D58C": "Advanced content encryption"
};

const ASF_STREAM_TYPES = {
    "F8699E40-5B4D-11CF-A8FD-00805F5C442B": "Audio", "BC19EFC0-5B4D-11CF-A8FD-00805F5C442B": "Video", "59DACFC0-59E6-11D0-A3AC-00A0C90348F6": "Commands", "B61BE100-5B4E-11CF-A8FD-00805F5C442B": "JPEG images",
    "35907DE0-E415-11CF-A917-00805F5C442B": "Degradable JPEG images", "91BD222C-F21C-497A-8B6D-5AA86BFC0185": "Files", "3AFB65E2-47EF-40F2-AC2C-70A90D71D343": "Binary data"
};

const ASF_FLAGS = { 1: "broadcast", 2: "seekable" };

// Milliseconds between 1601, which Windows counts from, and 1970
const ASF_EPOCH = 11644473600000;

function parseAsf(reader) {
    const results = new ResultNode("ASF structure");
    try {
        const asf = new AsfParser(reader);
        asf.readObjects(results, 0, reader.length(), 0);
        const { streams } = asf, has = (type) => streams.some((stream) => stream === type);
        if (has("Video")) {
            reader.setFormatDetails({ name: "WMV", description: "Windows Media video.", extensions: [ "wmv", "asf" ], wikiTitle: "Windows Media Video" });
        } else if (has("Audio")) {
            reader.setFormatDetails({ name: "WMA", description: "Windows Media audio.", extensions: [ "wma" ], wikiTitle: "Windows Media Audio" });
        }
        if (asf.preview) {
            reader.setEmbeddedPreview(asf.preview);
        }
    } catch (e) {
        reader.addWarning("Error while reading ASF: " + e);
    }
    return results;
}

class AsfParser {

    constructor(reader) {
        this.reader = reader;
        this.streams = [];
        this.preview = null;
    }

    readObjects(node, position, end, depth) {
        const { reader } = this;
        while (position + ASF_OBJECT_HEADER_SIZE <= end) {
            const id = formatGuid(reader, position), size = reader.ulongLeAt(position + 16), name = ASF_OBJECTS[id];
            if (size < ASF_OBJECT_HEADER_SIZE) {
                reader.addWarning("The object at offset " + position + " has an invalid size.");
                return;
            }
            const child = node.add(name || "Unknown object (" + id + ")", size + " bytes");
            if (position + size > end) {
                reader.addWarning("The object \"" + (name || id) + "\" is truncated.");
            }
            try {
                this.readObject(child, name, position + ASF_OBJECT_HEADER_SIZE, Math.min(position + size, end), depth);
            } catch (e) {
                reader.addWarning("The object \"" + (name || id) + "\" is damaged.");
            }
            position += size;
        }
        if (position < end) {
            node.add("Data after the last object", (end - position) + " bytes");
        }
    }

    readObject(node, name, start, end, depth) {
        const { reader } = this, stream = new DataStream(reader, start), text = (length) => stream.readString(length, "utf-16le");
        switch (name) {
            case "Header":
                node.add("Objects", stream.readUIntLe());
                if (depth < ASF_MAX_DEPTH) {
                    this.readObjects(node, start + 6, end, depth + 1);
                }
                break;
            case "Header extension":
                if (depth < ASF_MAX_DEPTH) {
                    this.readObjects(node, start + 22, Math.min(end, start + 22 + reader.uintLeAt(start + 18)), depth + 1);
                }
                break;
            case "Data":
                stream.skip(16);
                node.add("Packets", stream.readULongLe());
                break;
            case "File properties": {
                node.add("File ID", formatGuid(reader, start));
                stream.skip(16);
                const size = stream.readULongLe(), created = stream.readULongLe(), packets = stream.readULongLe(), playTime = stream.readULongLe(), sendTime = stream.readULongLe(), preroll = stream.readULongLe(), flags = stream.readUIntLe();
                node.add("File size", size + " bytes");
                node.add("Created", created ? formatDate(created / 10000 - ASF_EPOCH) : "Unknown");
                node.add("Packets", packets);
                node.add("Duration", formatDuration(Math.max(0, playTime / 10000000 - preroll / 1000)));
                node.add("Time to send", formatDuration(sendTime / 10000000));
                node.add("Buffering time", formatDuration(preroll / 1000));
                node.add("Flags", describeFlags(flags, ASF_FLAGS));
                node.add("Packet size", stream.readUIntLe() + " to " + stream.readUIntLe() + " bytes");
                node.add("Maximum bit rate", formatNumber(stream.readUIntLe() / 1000, 1) + " kbps");
                break;
            }
            case "Stream properties":
                this.readStream(node, start);
                break;
            case "Extended stream properties": {
                stream.skip(16);
                node.add("Bit rate", formatNumber(stream.readUIntLe() / 1000, 1) + " kbps");
                stream.skip(28);
                node.add("Stream number", stream.readUShortLe());
                node.add("Language", stream.readUShortLe());
                const frameTime = stream.readULongLe(), nameCount = stream.readUShortLe(), extensionCount = stream.readUShortLe();
                if (frameTime > 0) {
                    node.add("Average time per frame", formatNumber(frameTime / 10000, 3) + " ms (" + formatNumber(10000000 / frameTime, 3) + " fps)");
                }
                for (let i = 0; i < nameCount && stream.position < end; i++) {
                    stream.skip(2);
                    node.add("Name", text(stream.readUShortLe()));
                }
                for (let i = 0; i < extensionCount && stream.position < end; i++) {
                    stream.skip(18);
                    stream.skip(stream.readUIntLe());
                }
                // It can contain the usual properties of the stream.
                if (stream.position < end && depth < ASF_MAX_DEPTH) {
                    this.readObjects(node, stream.position, end, depth + 1);
                }
                break;
            }
            case "Content description": {
                const sizes = [ 0, 1, 2, 3, 4 ].map(() => stream.readUShortLe());
                [ "Title", "Author", "Copyright", "Description", "Rating" ].forEach((label, i) => {
                    const value = text(sizes[i]);
                    if (value) {
                        node.add(label, value);
                    }
                });
                break;
            }
            case "Extended content description": {
                const count = stream.readUShortLe();
                for (let i = 0; i < count && stream.position < end; i++) {
                    const key = text(stream.readUShortLe()), type = stream.readUShortLe(), size = stream.readUShortLe();
                    this.addAttribute(node, key, type, stream.position, size);
                    stream.skip(size);
                }
                break;
            }
            case "Metadata":
            case "Metadata library": {
                const count = stream.readUShortLe();
                for (let i = 0; i < count && stream.position < end; i++) {
                    stream.skip(2);
                    const streamNumber = stream.readUShortLe(), nameSize = stream.readUShortLe(), type = stream.readUShortLe(), size = stream.readUIntLe(), key = text(nameSize);
                    this.addAttribute(node, key + (streamNumber > 0 ? " (stream " + streamNumber + ")" : ""), type, stream.position, size);
                    stream.skip(size);
                }
                break;
            }
            case "Codec list": {
                stream.skip(16);
                const count = stream.readUIntLe();
                for (let i = 0; i < count && stream.position < end; i++) {
                    const type = stream.readUShortLe(), codec = text(stream.readUShortLe() * 2), description = text(stream.readUShortLe() * 2);
                    stream.skip(stream.readUShortLe());
                    const child = node.add({ 1: "Video", 2: "Audio" }[type] || "Unknown", codec.trim());
                    if (description.trim()) {
                        child.add("Description", description.trim());
                    }
                }
                break;
            }
            case "Stream bit rates":
                addLimited(node, stream.readUShortLe(), () => {
                    const number = stream.readUShortLe() & 0x7F;
                    node.add("Stream " + number, formatNumber(stream.readUIntLe() / 1000, 1) + " kbps");
                });
                break;
            case "Script commands": {
                stream.skip(16);
                const count = stream.readUShortLe(), typeCount = stream.readUShortLe();
                const types = Array.from({ length: Math.min(typeCount, 1000) }, () => text(stream.readUShortLe() * 2));
                addLimited(node, count, () => {
                    const time = stream.readUIntLe(), type = types[stream.readUShortLe()];
                    node.add(formatDuration(time / 1000), type + ": " + text(stream.readUShortLe() * 2));
                });
                break;
            }
            case "Markers": {
                stream.skip(16);
                const count = stream.readUIntLe();
                stream.skip(2);
                node.add("Name", text(stream.readUShortLe()));
                addLimited(node, count, () => {
                    stream.skip(8);
                    const time = stream.readULongLe();
                    stream.skip(10);
                    const length = stream.readUIntLe();
                    node.add("Marker at " + formatDuration(time / 10000000), text(length * 2));
                });
                break;
            }
            case "Languages":
                addLimited(node, stream.readUShortLe(), (i) => {
                    node.add("Language " + i, text(stream.readByte()));
                });
                break;
            case "Simple index":
                stream.skip(16);
                node.add("Time between entries", formatDuration(stream.readULongLe() / 10000000));
                stream.skip(4);
                node.add("Entries", stream.readUIntLe());
                break;
            case "Content encryption": {
                stream.skip(stream.readUIntLe());
                node.add("Type of protection", stream.readString(stream.readUIntLe()));
                node.add("Key ID", stream.readString(stream.readUIntLe()));
                node.add("License URL", stream.readString(stream.readUIntLe()));
                break;
            }
        }
    }

    readStream(node, start) {
        const { reader } = this, type = ASF_STREAM_TYPES[formatGuid(reader, start)], size = reader.uintLeAt(start + 40), flags = reader.ushortLeAt(start + 48), data = start + 54;
        this.streams.push(type);
        node.value = "Stream " + (flags & 0x7F) + (type ? ", " + type.toLowerCase() : "");
        node.add("Type", type || "Unknown (" + formatGuid(reader, start) + ")");
        node.add("Encrypted", flags & 0x8000 ? "Yes" : "No");
        const delay = reader.ulongLeAt(start + 32);
        if (delay > 0) {
            node.add("Time offset", formatDuration(delay / 10000000));
        }
        if (type === "Audio" && size >= 16) {
            new RiffParser(reader).addAudioFormat(node, data, size);
        } else if (type === "Video" && size >= 51) {
            const code = reader.getAsciiStringAt(data + 27, 4);
            node.add("Dimensions", reader.uintLeAt(data) + " × " + reader.uintLeAt(data + 4));
            node.add("Codec", /^[\x20-\x7E]{4}$/.test(code) ? code : toHex(reader.uintLeAt(data + 27)));
            node.add("Bits per pixel", reader.ushortLeAt(data + 25));
        }
    }

    addAttribute(node, key, type, position, size) {
        const { reader } = this;
        if (/^WM\/Picture/.test(key) && type === 1 && size > 5) {
            // The type and size, a MIME type, and a description come before the picture.
            const bytes = reader.bytesAt(position, size), child = node.add(key, size + " bytes");
            let p = 5;
            const readText = () => {
                const begin = p;
                while (p + 1 < bytes.length && (bytes[p] || bytes[p + 1])) {
                    p += 2;
                }
                p += 2;
                return decodeString(bytes.subarray(begin, p), "utf-16le");
            };
            child.add("Type", describeEnum(bytes[0], ID3_PICTURE_TYPES));
            child.add("MIME type", readText());
            const description = readText();
            if (description) {
                child.add("Description", description);
            }
            this.preview = addEmbeddedImage(child, "Image", reader, position + p, size - p) || this.preview;
            return;
        }
        let value;
        switch (type) {
            case 0:
                value = reader.getStringAt(position, size, "utf-16le");
                break;
            case 2:
                value = (size >= 4 ? reader.uintLeAt(position) : reader.ushortLeAt(position)) ? "Yes" : "No";
                break;
            case 3:
                value = reader.uintLeAt(position);
                break;
            case 4:
                value = reader.ulongLeAt(position);
                break;
            case 5:
                value = reader.ushortLeAt(position);
                break;
            case 6:
                value = formatGuid(reader, position);
                break;
            default:
                value = size + " bytes: " + formatHexBytes(reader.bytesAt(position, Math.min(size, 33)));
        }
        node.add(key, value);
    }
}
