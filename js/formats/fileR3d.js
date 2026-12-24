/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Videos of RED cameras (REDCODE). Each frame is a JPEG 2000 file with four planes of half the size, which hold the
 raw pixels of the sensor: the two kinds of green pixels, and the differences of red and blue from green.
 This works only for the first generation of cameras, since the frames of later ones are encrypted.
 */

const R3D_CHUNK_NAMES = { "RED1": "Header", "RED2": "Header", "REDV": "Video", "REDA": "Sound", "RDVO": "Positions of the video", "RDVS": "Sizes of the video", "RDAO": "Positions of the sound", "RDAS": "Sizes of the sound", "REOB": "End" };
const R3D_TAGS = {
    0x1000: "Start edge code", 0x1001: "Start time code", 0x1002: "Edited", 0x1003: "Edited", 0x1004: "Edited", 0x1005: "Camera firmware date", 0x1006: "Serial number", 0x1019: "Camera type", 0x101A: "Reel number", 0x101B: "Take",
    0x1023: "Date", 0x1024: "Time", 0x1025: "Firmware version", 0x1029: "Reel time code", 0x102A: "Storage type", 0x1030: "Storage formatted on", 0x1031: "Storage formatted at", 0x1032: "Storage serial number", 0x1033: "Storage model",
    0x1036: "Aspect ratio", 0x1042: "Revision", 0x1056: "Original file name", 0x106E: "Lens make", 0x106F: "Lens number", 0x1070: "Lens model", 0x1071: "Camera model", 0x107C: "Camera operator", 0x1086: "Video format", 0x1096: "Filter",
    0x10A0: "Brain", 0x10A1: "Sensor", 0x200D: "Color temperature", 0x2066: "Original frame rate", 0x403B: "ISO speed", 0x406A: "F-number (× 10)", 0x406B: "Focal length"
};
const R3D_FRAME_HEADER_SIZE = 20;
// The planes have 12 bits. Differences are halved, so that they fit too.
const R3D_ZERO = 2048;

function parseR3d(reader) {
    const results = new ResultNode("R3D structure");
    try {
        const frames = [], chunks = results.add("Chunks"), counts = new Map();
        let position = 0, header = null;
        while (position + 8 <= reader.length()) {
            const size = reader.uintBeAt(position), type = reader.getAsciiStringAt(position + 4, 4);
            if (size < 8 || !/^[A-Z0-9]{4}$/.test(type)) {
                break;
            }
            if (position + size > reader.length()) {
                reader.addWarning("The last chunk is truncated.");
                break;
            }
            counts.set(type, (counts.get(type) || 0) + 1);
            if (type === "RED1") {
                header = r3dReadHeader(results, reader, position + 8);
            } else if (type === "REDV") {
                frames.push({ position: position + R3D_FRAME_HEADER_SIZE, size: size - R3D_FRAME_HEADER_SIZE });
            }
            position += size;
        }
        counts.forEach((count, type) => chunks.add(type + (R3D_CHUNK_NAMES[type] ? " (" + R3D_CHUNK_NAMES[type] + ")" : ""), count));
        results.add("Frames", frames.length);
        if (header && header.frameRate > 0) {
            results.add("Duration", formatDuration(frames.length / header.frameRate));
        }
        if (frames.length > 0) {
            const { position: start, size } = frames[0];
            r3dAddMetadata(results.add("Camera settings"), reader, start, size);
            if (reader.matches(start + 4, "jP  ") && reader.indexOf("jp2c", start, start + Math.min(size, 65536)) > 0) {
                reader.setContent({ type: "bitmap", pageLabel: "Frame", pageCount: frames.length, getPage: (i) => r3dDecodeFrame(reader.bytesAt(frames[i].position, frames[i].size)) });
            } else {
                reader.addWarning("Video of this kind of camera can't be displayed.");
            }
        }
    } catch (e) {
        reader.addWarning("Error while reading R3D: " + e);
    }
    return results;
}

function r3dReadHeader(results, reader, start) {
    const node = results.add("Header"), frameRate = reader.ushortBeAt(start + 54) / reader.ushortBeAt(start + 56), channels = reader.byteAt(start + 58);
    node.add("Version", reader.byteAt(start) + "." + reader.byteAt(start + 1));
    node.add("Dimensions", reader.uintBeAt(start + 44) + " × " + reader.uintBeAt(start + 48));
    node.add("Frame rate", formatNumber(frameRate, 3) + " fps");
    node.add("Sound channels", channels || "None");
    node.add("File name", reader.getStringAt(start + 59, 257).split("\0")[0]);
    return { frameRate };
}

// The first frame has settings in front of the picture. Each one starts with its size and a tag, of which the
// first digit tells the type of the value.
function r3dAddMetadata(node, reader, start, size) {
    const uuid = reader.indexOf("uuid", start, start + Math.min(size, 4096));
    if (uuid < 0) {
        return;
    }
    const end = uuid - 4 + reader.uintBeAt(uuid - 4);
    let position = reader.indexOf([ 0x10, 0x00 ], uuid + 20, end) - 2;
    while (position > 0 && position + 4 <= end) {
        const length = reader.ushortBeAt(position), tag = reader.ushortBeAt(position + 2), data = position + 4, dataSize = length - 4;
        if (length < 4 || position + length > end) {
            break;
        }
        const list = (bytes, read) => Array.from({ length: Math.min(64, Math.floor(dataSize / bytes)) }, (_, i) => read(data + i * bytes)).join(" ");
        const type = tag >> 12;
        const value = type === 1 ? reader.getStringAt(data, dataSize).split("\0")[0] : type === 2 ? list(4, (p) => formatNumber(reader.floatBeAt(p), 4)) : type === 4 ? list(2, (p) => reader.ushortBeAt(p))
            : type === 6 ? list(4, (p) => reader.intBeAt(p)) : type === 8 ? list(4, (p) => reader.uintBeAt(p)) : list(1, (p) => reader.byteAt(p));
        node.add(R3D_TAGS[tag] || "Unknown (" + toHex(tag, 4) + ")", value);
        position += length;
    }
}

function r3dDecodeFrame(bytes) {
    const image = jpeg2000Decode(bytes), { width, height, components, samples } = image;
    if (components !== 4) {
        throw new Error("Unsupported number of planes.");
    }
    const mosaic = new Uint16Array(width * height * 4), rowSize = width * 2, histogram = new Uint32Array(4096), limit = (value) => Math.max(0, Math.min(4095, value));
    for (let y = 0, p = 0; y < height; y++) {
        for (let x = 0; x < width; x++, p += 4) {
            const q = y * rowSize * 2 + x * 2, green = (samples[p] + samples[p + 3]) / 2;
            mosaic[q] = limit(samples[p]);
            mosaic[q + 1] = limit(green + (samples[p + 1] - R3D_ZERO) * 2);
            mosaic[q + rowSize] = limit(green + (samples[p + 2] - R3D_ZERO) * 2);
            mosaic[q + rowSize + 1] = limit(samples[p + 3]);
            histogram[mosaic[q]]++;
        }
    }
    // The values are already logarithmic, so only spread them over the whole range.
    const findLevel = (count) => {
        let level = 0;
        for (let sum = histogram[0]; sum < count && level < 4095;) {
            sum += histogram[++level];
        }
        return level;
    };
    const black = findLevel(width * height * 0.001), white = Math.max(black + 1, findLevel(width * height * 0.999));
    const levels = Uint8ClampedArray.from({ length: 4096 }, (_, i) => (i - black) / (white - black) * 255);
    const result = new ImageData(rowSize, height * 2), pixels = result.data, row = new Float32Array(rowSize * 3), filters = [ 1, 0, 2, 1 ];
    for (let y = 0, p = 0; y < height * 2; y++) {
        demosaicRow(mosaic, rowSize, height * 2, filters, 2, y, row);
        for (let i = 0; i < row.length; i += 3, p += 4) {
            pixels[p] = levels[row[i] | 0];
            pixels[p + 1] = levels[row[i + 1] | 0];
            pixels[p + 2] = levels[row[i + 2] | 0];
            pixels[p + 3] = 255;
        }
    }
    return result;
}
