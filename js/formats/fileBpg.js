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

const BPG_PIXEL_FORMATS = [ "Grayscale", "4:2:0 (centered)", "4:2:2 (centered)", "4:4:4", "4:2:0", "4:2:2" ];
const BPG_COLOR_SPACES = [ "YCbCr (BT.601)", "RGB", "YCgCo", "YCbCr (BT.709)", "YCbCr (BT.2020)" ];
const BPG_EXTENSIONS = { 1: "Exif", 2: "ICC profile", 3: "XMP", 4: "Thumbnail", 5: "Animation control" };

function parseBpg(reader) {
    const results = new ResultNode("BPG structure");
    try {
        bpgAddHeader(results, reader);
    } catch (e) {
        reader.addWarning("Error while reading BPG header: " + e);
    }
    try {
        const image = new BPGDecoder({ createImageData: (width, height) => new ImageData(width, height) });
        const bytes = reader.bytesAt(0);
        image.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        if (image.imageData) {
            const { frames } = image;
            reader.setContent(frames.length === 1 ? { type: "bitmap", imageData: image.imageData } : {
                type: "bitmap",
                pageLabel: "Frame",
                pageCount: frames.length,
                getPage: (i) => frames[i].img,
                getDuration: (i) => frames[i].duration,
                autoPlay: true,
                loopCount: image.loop_count
            });
        } else {
            reader.addWarning("The image couldn't be decoded.");
        }
    } catch (e) {
        reader.addWarning("Error while decoding BPG: " + e);
    }
    return results;
}

function bpgAddHeader(results, reader) {
    let position = 6;
    // Numbers have 7 bits per byte, and the highest bit is set in all but the last.
    const readNumber = () => {
        let value = 0, byte;
        do {
            byte = reader.byteAt(position++);
            value = value * 128 + (byte & 0x7F);
        } while (byte & 0x80);
        return value;
    };
    const first = reader.byteAt(4), second = reader.byteAt(5);
    const alpha1 = (first >> 4) & 1, alpha2 = (second >> 2) & 1;
    results.add("Width", readNumber());
    results.add("Height", readNumber());
    results.add("Pixel format", describeEnum(first >> 5, BPG_PIXEL_FORMATS));
    results.add("Bits per sample", (first & 0xF) + 8);
    results.add("Color space", describeEnum(second >> 4, BPG_COLOR_SPACES));
    results.add("Alpha channel", alpha1 ? (alpha2 ? "Premultiplied" : "Yes") : alpha2 ? "None, but has a black channel (CMYK)" : "None");
    results.add("Limited range", second & 2 ? "Yes" : "No");
    results.add("Animated", second & 1 ? "Yes" : "No");
    const dataLength = readNumber();
    results.add("Size of image data", dataLength === 0 ? "Until the end of the file" : dataLength + " bytes");

    if (second & 8) {
        const node = results.add("Extensions");
        const length = readNumber(), end = position + length;
        while (position < end) {
            const tag = readNumber(), size = readNumber(), start = position;
            const child = node.add(BPG_EXTENSIONS[tag] || "Unknown (" + tag + ")", size + " bytes");
            if (tag === 1) {
                addTiffStructure(child, reader, start + (reader.matches(start, "Exif\0\0") ? 6 : 0), { isExif: true });
            } else if (tag === 2) {
                addIccProfile(child, reader.bytesAt(start, size));
            } else if (tag === 3) {
                addXmp(child, reader.bytesAt(start, size));
            } else if (tag === 5) {
                child.add("Repetitions", readNumber() || "Infinite");
                const numerator = readNumber(), denominator = readNumber();
                child.add("Frame duration", formatNumber(numerator / denominator, 3) + " seconds");
            }
            position = start + size;
        }
    }
}
