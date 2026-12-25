/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Documents of Adobe InDesign. They consist of a database in pages of 4 KB with an unknown structure, which is followed by
 other objects, such as XMP metadata with pictures of the pages. This part is described in the XMP specification, part 3.
 */

const INDD_PAGE_SIZE = 4096;
const INDD_OBJECT_ID = [ 0xDE, 0x39, 0x39, 0x79, 0x51, 0x88, 0x4B, 0x6C, 0x8E, 0x63, 0xEE, 0xF8, 0xAE, 0xE0, 0xDD, 0x38 ];

function parseIndd(reader) {
    const results = new ResultNode("InDesign structure");
    try {
        // There are two copies of the header, and the one with the higher number is in use.
        const master = reader.ulongLeAt(INDD_PAGE_SIZE + 264) > reader.ulongLeAt(264) ? INDD_PAGE_SIZE : 0, isLittle = reader.byteAt(master + 24) !== 2, header = results.add("Header");
        const pageCount = reader.uintLeAt(master + 280);
        header.add("Type", reader.getAsciiStringAt(master + 16, 8));
        header.add("Byte order of the document", isLittle ? "little-endian" : "big-endian");
        header.add("Version", reader.uintAt(master + 29, isLittle) + "." + reader.uintAt(master + 33, isLittle));
        header.add("Number of changes", reader.ulongLeAt(master + 264));
        header.add("Database size", pageCount * INDD_PAGE_SIZE + " bytes");

        const pictures = [];
        let position = pageCount * INDD_PAGE_SIZE;
        while (reader.matches(position, INDD_OBJECT_ID)) {
            const size = reader.uintLeAt(position + 24), start = position + 32, isXmp = reader.matches(start + 4, "<?xpacket");
            const node = results.add("Object", size + " bytes");
            if (isXmp) {
                inddAddXmp(node, reader.bytesAt(start + 4, size - 4), pictures);
            }
            position = start + size + 32;
        }

        const pages = pictures.filter((picture) => picture.page > 0), shown = pages.length > 0 ? pages : pictures.slice(0, 1);
        if (shown.length > 0) {
            reader.setContent({ type: "image", pageCount: shown.length, getPage: (i) => shown[i].blob, getPageName: () => "Preview" });
        } else {
            reader.addWarning("The file has no preview.");
        }
    } catch (e) {
        reader.addWarning("Error while reading InDesign: " + e);
    }
    return results;
}

// Pictures are stored in the metadata as text.
function inddAddXmp(node, bytes, pictures) {
    const text = decodeString(bytes, "utf-8"), list = node.add("Pictures"), pageInfo = text.search(/<(xmp|xap):PageInfo>/), pageInfoEnd = text.search(/<\/(xmp|xap):PageInfo>/);
    let page = 0;
    for (const match of text.matchAll(/<(?:xmpGImg|xapGImg):image>([^<]*)</g)) {
        const isPage = match.index > pageInfo && match.index < pageInfoEnd;
        page += isPage ? 1 : 0;
        const data = Uint8Array.from(atob(match[1].replace(/&#x?[0-9A-Fa-f]+;|\s/g, "")), (c) => c.charCodeAt(0));
        const blob = addEmbeddedImage(list, isPage ? "Page " + page : "Thumbnail", new DataReader(data), 0, data.length);
        if (blob) {
            pictures.push({ blob, page: isPage ? page : 0 });
        }
    }
    list.value = list.nodes.length;
    addXmp(node, new TextEncoder().encode(text.replace(/(<(?:xmpGImg|xapGImg):image>)[^<]*/g, "$1(image)")));
}
