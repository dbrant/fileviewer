/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Files in which Windows keeps the thumbnails of a user's files:
 https://github.com/libyal/libwtcdb/blob/main/documentation/Windows%20Explorer%20Thumbnail%20Cache%20database%20format.asciidoc
 */

const THUMBCACHE_VERSIONS = { 0x14: "Windows Vista", 0x15: "Windows 7", 0x1A: "Windows 8 (preview)", 0x1C: "Windows 8 (preview)", 0x1E: "Windows 8", 0x1F: "Windows 8.1", 0x20: "Windows 10 and 11" };
const THUMBCACHE_MAX_LISTED = 2000;

function parseThumbcache(reader) {
    const results = new ResultNode("Thumbcache structure");
    try {
        const version = reader.uintLeAt(4), hasUnknownField = version >= 0x1A, first = reader.uintLeAt(hasUnknownField ? 16 : 12);
        results.add("Version", describeEnum(version, THUMBCACHE_VERSIONS));
        results.add("Type of cache", reader.uintLeAt(8));
        results.add("Offset of unused space", reader.uintLeAt(hasUnknownField ? 20 : 16));

        const pictures = [], node = results.add("Thumbnails"), headerSize = version === 0x15 ? 48 : 56;
        let position = Math.max(24, first), count = 0;
        while (reader.matches(position, "CMMM")) {
            const size = reader.uintLeAt(position + 4), start = position + (version === 0x14 ? 24 : 16), idSize = reader.uintLeAt(start), dataSize = reader.uintLeAt(start + 8), data = position + headerSize + idSize + reader.uintLeAt(start + 4);
            if (size < headerSize || data + dataSize > reader.length()) {
                break;
            }
            if (dataSize > 0) {
                const type = reader.matches(data, "BM") ? "image/bmp" : reader.matches(data, [ 0xFF, 0xD8 ]) ? "image/jpeg" : reader.matches(data, [ 0x89, 0x50, 0x4E, 0x47 ]) ? "image/png" : "";
                const name = reader.getStringAt(position + headerSize, idSize, "utf-16le");
                if (type) {
                    pictures.push({ name, type, data, size: dataSize });
                }
                if (count < THUMBCACHE_MAX_LISTED) {
                    // These are bitmaps with an alpha channel.
                    node.add(name || "Item", type ? new ResultImage(reader.blobAt(data, dataSize, type)) : dataSize + " bytes");
                }
                count++;
            }
            position += size;
        }
        node.value = count;
        if (count > THUMBCACHE_MAX_LISTED) {
            node.add("…", (count - THUMBCACHE_MAX_LISTED) + " more");
        }
        if (pictures.length > 0) {
            const getPage = (i) => {
                const { type, data, size } = pictures[i], picture = reader.subReader(data, size);
                if (type === "image/bmp") {
                    parseBmp(picture);
                }
                return picture.content && picture.content.imageData ? picture.content.imageData : reader.blobAt(data, size, type);
            };
            reader.setContent({ type: "image", pageCount: pictures.length, getPage, pageLabel: "Thumbnail", getPageName: (i) => pictures[i].name });
        }
    } catch (e) {
        reader.addWarning("Error while reading thumbnail cache: " + e);
    }
    return results;
}
