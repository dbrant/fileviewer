/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const FLIF_METADATA = { iCCP: "Color profile", eXif: "Exif", eXmp: "XMP" };
const FLIF_MAX_SAMPLES = 400000000, FLIF_MAX_METADATA = 1 << 26;

function parseFlif(reader) {
    const results = new ResultNode("FLIF structure");
    try {
        let position = 6;
        const readNumber = () => {
            for (let value = 0, i = 0; i < 5; i++) {
                const byte = reader.byteAt(position++);
                value = value * 128 + (byte & 0x7F);
                if (byte < 128) {
                    return value;
                }
            }
            throw new Error("A number in the header is invalid.");
        };
        const code = reader.byteAt(4) - 32, isAnimated = code > 47, type = isAnimated ? code - 32 : code, depthCode = reader.byteAt(5) - 48;
        const info = { channels: type & 15, isInterlaced: type >> 4 === 2, depthCode, width: readNumber() + 1, height: readNumber() + 1, frameCount: isAnimated ? readNumber() + 2 : 1 };
        const { width, height, channels, frameCount } = info;
        results.add("Size", width + " × " + height);
        results.add("Channels", describeEnum(channels, { 1: "Grayscale", 3: "RGB", 4: "RGB with alpha" }));
        results.add("Interlaced", info.isInterlaced ? "Yes" : "No");
        if (isAnimated) {
            results.add("Frames", frameCount);
        }
        while (position < reader.length() && reader.byteAt(position) >= 32) {
            const name = reader.getAsciiStringAt(position, 4);
            position += 4;
            const size = readNumber();
            addFlifMetadata(results.add(FLIF_METADATA[name] || name, size + " bytes"), name, reader.bytesAt(position, size), reader);
            position += size;
        }
        if (reader.byteAt(position++) !== 0) {
            reader.addWarning("This version of the format isn't supported.");
            return results;
        }

        if (width * height * frameCount * (channels + 1) > FLIF_MAX_SAMPLES) {
            reader.addWarning("This image is too large.");
            return results;
        }
        const decoder = new FlifDecoder(reader.bytesAt(position), 0, info);
        results.add("Largest value", [ ...new Set(decoder.maxValues) ].join(", "));
        if (channels > 3) {
            results.add("Colors of invisible pixels", decoder.hidesInvisible ? "Not stored" : "Stored");
        }
        const transforms = results.add("Transforms", decoder.transforms.length);
        for (const { type, colors } of decoder.transforms) {
            transforms.add(FLIF_TRANSFORMS[type], colors ? colors.length + " colors" : "");
        }
        if (isAnimated) {
            const copies = decoder.frames.filter((frame) => frame.copyOf >= 0).length;
            results.add("Duration", formatDuration(decoder.delays.reduce((sum, delay) => sum + delay, 0) / 1000));
            results.add("Repetitions", decoder.loopCount || "Endless");
            if (copies > 0) {
                results.add("Copied frames", copies);
            }
        }
        decoder.decode();
        if (decoder.checksum !== null) {
            results.add("Checksum", decoder.checksum ? "Correct" : "Wrong");
        }
        if (!decoder.isComplete) {
            reader.addWarning("The image data is truncated.");
        } else if (decoder.checksum === false) {
            reader.addWarning("The checksum of the image is wrong, so it may be damaged.");
        }
        if (isAnimated) {
            reader.setContent({ type: "bitmap", pageCount: frameCount, pageLabel: "Frame", autoPlay: true, getPage: (i) => decoder.toImageData(i), getDuration: (i) => decoder.delays[i] });
        } else {
            reader.setContent({ type: "bitmap", imageData: decoder.toImageData(0) });
        }
    } catch (e) {
        reader.addWarning("Error while reading FLIF: " + e);
    }
    return results;
}

function addFlifMetadata(node, name, bytes, reader) {
    const { data, complete } = inflate(bytes, { raw: true, maxSize: FLIF_MAX_METADATA });
    if (!complete) {
        reader.addWarning("Some of the metadata (" + name + ") is damaged.");
    }
    node.add("Size when unpacked", data.length + " bytes");
    if (name === "iCCP") {
        addIccProfile(node, data);
    } else if (name === "eXmp") {
        addXmp(node, data);
    } else if (name === "eXif") {
        const inner = new DataReader(data), { preview } = addTiffStructure(node, inner, inner.matches(0, "Exif\0\0") ? 6 : 0, { isExif: true });
        if (preview) {
            reader.setEmbeddedPreview(preview);
        }
    }
}
