/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Files in which Android's gallery keeps thumbnails. There are two types: one has a JPEG image in each block of 10000 bytes,
 at a position that depends on the number of the photo, and the other has records of any size.
 */

const ANDROID_THUMB_SLOT_SIZE = 10000;
const ANDROID_CACHE_ID = [ 0x10, 0x85, 0x24, 0xBD ];

function parseAndroidThumbnails(reader) {
    const results = new ResultNode("Android thumbnails structure"), pictures = [];
    try {
        const isCache = reader.matches(0, ANDROID_CACHE_ID), node = results.add("Thumbnails");
        if (isCache) {
            for (let position = 4; position + 20 <= reader.length();) {
                const size = reader.uintLeAt(position + 16), start = position + 20, end = start + size, image = reader.indexOf([ 0xFF, 0xD8, 0xFF ], start, Math.min(end, start + 2048));
                if (size === 0 || end > reader.length()) {
                    break;
                }
                if (image >= 0) {
                    // The path of the photo is in front of the image, and a date or number may follow it.
                    const path = reader.getStringAt(start, (image - start) & ~1, "utf-16le").match(/^[\x20-\x7E]*/)[0];
                    pictures.push({ name: path, start: image, size: end - image });
                }
                position = end;
            }
        } else {
            for (let slot = 0; slot * ANDROID_THUMB_SLOT_SIZE < reader.length(); slot++) {
                const position = slot * ANDROID_THUMB_SLOT_SIZE;
                if (isAndroidThumbnailAt(reader, position)) {
                    pictures.push({ name: "Photo " + slot, start: position + 13, size: reader.uintBeAt(position + 9) });
                }
            }
        }
        node.value = pictures.length;
        addLimited(node, pictures.length, (i) => {
            const { name, start, size } = pictures[i];
            node.add(name, new ResultImage(reader.blobAt(start, size, "image/jpeg")));
        }, 2000);
        if (pictures.length > 0) {
            reader.setContent({ type: "image", pageCount: pictures.length, getPage: (i) => reader.blobAt(pictures[i].start, pictures[i].size, "image/jpeg"), pageLabel: "Thumbnail", getPageName: (i) => pictures[i].name });
        }
    } catch (e) {
        reader.addWarning("Error while reading thumbnails: " + e);
    }
    return results;
}
