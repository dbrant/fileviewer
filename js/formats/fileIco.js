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

function parseIco(reader) {
    const results = new ResultNode("ICO structure");
    try {
        const isCursor = reader.ushortLeAt(2) === 2, count = reader.ushortLeAt(4);
        const images = [];
        results.add("Type", isCursor ? "Cursor (2)" : "Icon (1)");
        const list = results.add("Images", count);
        for (let i = 0; i < count; i++) {
            const entry = 6 + i * 16;
            const size = reader.uintLeAt(entry + 8), offset = reader.uintLeAt(entry + 12);
            const node = list.add("Image " + (i + 1));
            if (size === 0 || offset + size > reader.length()) {
                reader.addWarning("Image " + (i + 1) + " is truncated.");
            }
            try {
                const image = icoDescribeImage(node, reader, { entry, offset, size, isCursor });
                node.value = image.name;
                images.push(image);
            } catch (e) {
                reader.addWarning("Error while reading image " + (i + 1) + ": " + e);
            }
        }
        if (images.length > 0) {
            reader.setContent({
                type: "image",
                pageLabel: "Image",
                pageCount: images.length,
                getPage: (i) => images[i].isPng ? reader.blobAt(images[i].offset, images[i].size, "image/png") : icoMakeSingle(reader, images[i]),
                getPageName: (i) => images[i].name
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading ICO: " + e);
    }
    return results;
}

function icoDescribeImage(node, reader, image) {
    const { entry, offset, size, isCursor } = image;
    let width, height, bits;
    image.isPng = reader.matches(offset, [ 0x89, 0x50, 0x4E, 0x47 ]);
    if (image.isPng) {
        width = reader.uintBeAt(offset + 16);
        height = reader.uintBeAt(offset + 20);
        bits = reader.byteAt(offset + 24) * ({ 2: 3, 4: 2, 6: 4 }[reader.byteAt(offset + 25)] || 1);
    } else {
        // The height includes the mask, which has one bit per pixel.
        width = reader.intLeAt(offset + 4);
        height = Math.abs(reader.intLeAt(offset + 8)) / 2;
        bits = reader.ushortLeAt(offset + 14);
    }
    image.name = width + " × " + height + ", " + bits + "-bit";
    node.add("Width", width);
    node.add("Height", height);
    node.add("Bits per pixel", bits);
    node.add("Format", image.isPng ? "PNG" : "BMP");
    if (isCursor) {
        node.add("Hotspot", reader.ushortLeAt(entry + 4) + ", " + reader.ushortLeAt(entry + 6));
    }
    node.add("Offset", offset);
    node.add("Size", size + " bytes");
    if (image.isPng) {
        addEmbeddedImage(node, "Image", reader, offset, size);
    }
    return image;
}

// Makes a file with just one of the images, because browsers choose by themselves which one
// to display.
function icoMakeSingle(reader, { entry, offset, size }) {
    const header = new Uint8Array(22);
    header.set(reader.bytesAt(0, 4));
    header[4] = 1;
    header.set(reader.bytesAt(entry, 12), 6);
    header[18] = 22;
    return new Blob([ header, reader.blobAt(offset, size) ], { type: "image/x-icon" });
}
