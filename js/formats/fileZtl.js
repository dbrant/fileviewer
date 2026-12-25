/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Tools (models) of ZBrush. There's no public description of this format, so this is based on what can be seen in files of
 versions 3 and 4. They consist of nested blocks, each with a signature, type, and size. The compression of the vertices
 isn't known, so what can be shown is the picture of the model.
 */

const ZTL_BLOCK = [ 0x03, 0x80, 0x01, 0x00 ];
const ZTL_BLOCK_ARRAY = 3, ZTL_BLOCK_DATA = 5, ZTL_BLOCK_TEXT = 12;
const ZTL_ARRAY_NAMES = { 12: "Vertices", 16: "Faces" };
const ZTL_THUMBNAIL_SIZE = 96, ZTL_METHOD_PLANES = 2, ZTL_MAX_LISTED = 1000;

function parseZtl(reader) {
    const results = new ResultNode("ZTL structure");
    try {
        results.add("Copyright", reader.getStringAt(12, 36, "latin1"));
        const version = /\d+\.\d+/.exec(decodeString(reader.bytesAt(84, 12).map((b) => b || 32), "latin1"));
        if (version) {
            results.add("Version", version[0]);
        }
        const counts = new Map(), arrays = results.add("Arrays", "");
        let arrayCount = 0, blockCount = 0, hasPicture = false;
        for (let position = reader.indexOf(ZTL_BLOCK, 0); position >= 0 && position + 10 <= reader.length(); position = reader.indexOf(ZTL_BLOCK, position + 4)) {
            const type = reader.ushortLeAt(position + 4), size = reader.uintLeAt(position + 6), start = position + 10;
            counts.set(type, (counts.get(type) || 0) + 1);
            blockCount++;
            if (type === ZTL_BLOCK_TEXT) {
                // Begins with an exclamation mark if it's a path.
                const text = reader.getStringAt(start + 2, Math.min(size, 1024)).replace(/^!:/, "");
                if (/[/\\]/.test(text)) {
                    results.add("Path", text);
                }
            } else if (type === ZTL_BLOCK_ARRAY && start + 13 <= reader.length()) {
                const itemSize = reader.uintLeAt(start + 4), count = reader.uintLeAt(start + 9);
                if (++arrayCount <= ZTL_MAX_LISTED) {
                    arrays.add(ZTL_ARRAY_NAMES[itemSize] || "Unknown", count + " with " + itemSize + " bytes each");
                }
            } else if (type === ZTL_BLOCK_DATA && !hasPicture && start + 26 <= reader.length() && reader.uintLeAt(start) === ZTL_THUMBNAIL_SIZE * ZTL_THUMBNAIL_SIZE * 4) {
                const imageData = decodeZtlPicture(reader, start);
                if (imageData) {
                    hasPicture = true;
                    results.add("Thumbnail", ZTL_THUMBNAIL_SIZE + " x " + ZTL_THUMBNAIL_SIZE + " pixels");
                    reader.setContent({ type: "bitmap", imageData });
                }
            }
        }
        arrays.value = arrayCount;
        const blocks = results.add("Blocks", blockCount);
        [ ...counts ].sort((a, b) => a[0] - b[0]).forEach(([ type, count ]) => blocks.add("Type " + type, count));
    } catch (e) {
        reader.addWarning("Error while reading ZTL: " + e);
    }
    return results;
}

// Decodes a picture that has its blue, green, and red pixels one after the other, each compressed with run lengths.
function decodeZtlPicture(reader, start) {
    const count = reader.uintLeAt(start + 16), pixels = ZTL_THUMBNAIL_SIZE * ZTL_THUMBNAIL_SIZE, planes = new Uint8Array(pixels * 4);
    if (reader.ushortLeAt(start + 14) !== ZTL_METHOD_PLANES || count > 16) {
        return null;
    }
    const size = reader.uintLeAt(start + 20), data = reader.bytesAt(start + 20 + count * 4, size);
    let position = 0, output = 0;
    while (position < data.length && output < planes.length) {
        const length = data[position++];
        if (length < 0x80) {
            planes.fill(data[position++], output, output + length);
            output += length;
        } else {
            const end = position + 256 - length;
            planes.set(data.subarray(position, Math.min(end, position + planes.length - output)), output);
            output += end - position;
            position = end;
        }
    }
    const imageData = new ImageData(ZTL_THUMBNAIL_SIZE, ZTL_THUMBNAIL_SIZE);
    for (let i = 0; i < pixels; i++) {
        imageData.data[i * 4] = planes[pixels * 2 + i];
        imageData.data[i * 4 + 1] = planes[pixels + i];
        imageData.data[i * 4 + 2] = planes[i];
        imageData.data[i * 4 + 3] = 255;
    }
    return imageData;
}
