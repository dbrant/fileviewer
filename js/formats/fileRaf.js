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

const RAF_TAGS = {
    0x100: "Sensor size", 0x110: "Crop position", 0x111: "Cropped size", 0x115: "Aspect ratio", 0x121: "Active size", 0x130: "Pixel layout",
    0x131: "X-Trans color layout", 0x2FF0: "White balance", 0xC000: "Raw data info"
};

function parseRaf(reader) {
    const results = new ResultNode("RAF structure");
    try {
        const text = (offset, length) => reader.getStringAt(offset, length).trim();
        results.add("Format version", text(0x10, 4));
        results.add("Camera number", text(0x14, 8));
        results.add("Camera model", text(0x1C, 32));
        results.add("Firmware version", text(0x3C, 4));

        const describe = (name, position) => {
            const offset = reader.uintBeAt(position), length = reader.uintBeAt(position + 4);
            const node = results.add(name, length > 0 ? length + " bytes at offset " + offset : "None");
            return { node, offset, length };
        };
        const jpeg = describe("Preview image", 0x54);
        // The header is longer in newer versions, and the JPEG image follows immediately after it.
        const header = describe("Raw image header", 0x5C);
        describe("Raw image data", 0x64);
        if (jpeg.offset >= 0x88) {
            describe("Second raw image header", 0x78);
            describe("Second raw image data", 0x80);
        }
        if (header.length > 0) {
            try {
                rafAddTags(header.node, reader, header.offset, header.offset + header.length);
            } catch (e) {
                reader.addWarning("Error while reading raw image header: " + e);
            }
        }
        if (jpeg.length > 0) {
            const previews = new PreviewFinder(reader);
            previews.addImage(jpeg.node, "JPEG image", jpeg.offset, jpeg.length);
            const blob = previews.getBlob();
            if (blob) {
                reader.setEmbeddedPreview(blob);
            }
        }
    } catch (e) {
        reader.addWarning("Error while reading RAF: " + e);
    }
    return results;
}

function rafAddTags(node, reader, position, end) {
    const count = reader.uintBeAt(position);
    position += 4;
    addLimited(node, count, () => {
        if (position + 4 > end) {
            return false;
        }
        const tag = reader.ushortBeAt(position), size = reader.ushortBeAt(position + 2), start = position + 4;
        const isSize = [ 0x100, 0x110, 0x111, 0x115, 0x121 ].includes(tag) && size === 4;
        // Sizes and positions have the vertical value first.
        const value = isSize ? reader.ushortBeAt(start + 2) + (tag === 0x110 ? ", " : " × ") + reader.ushortBeAt(start) : formatHexBytes(reader.bytesAt(start, size), 36);
        node.add("[" + toHex(tag) + "] " + (RAF_TAGS[tag] || "Unknown tag"), value);
        position = start + size;
    });
}
