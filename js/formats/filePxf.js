/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Embroidery designs of Pulse Microsystems (also sold by Tajima). The stitches are in an unknown form, but there's a picture
 of the design, and ZIP archives with descriptions as XML.
 */

function parsePxf(reader) {
    const results = new ResultNode("PXF structure");
    try {
        results.add("Version", reader.getAsciiStringAt(6, 2));
        const end = reader.uintLeAt(16);
        let position = reader.uintLeAt(8) + 1;
        // Names and values, each with their length
        while (position + 2 < end) {
            const name = reader.getStringAt(position + 2, reader.ushortLeAt(position), "windows-1252"), start = position + 2 + reader.ushortLeAt(position);
            const value = reader.getStringAt(start + 2, reader.ushortLeAt(start), "windows-1252");
            position = start + 2 + reader.ushortLeAt(start);
            if (name.trim()) {
                results.add(name.replace(/:\s*$/, ""), value.trim());
            }
        }

        const picture = reader.indexOf([ 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A ], end, end + 4096);
        if (picture < 0) {
            reader.addWarning("The file has no picture of the design.");
            return results;
        }
        results.add("Copyright", reader.getStringAt(end, picture - end, "windows-1252"));
        position = picture + 8;
        for (let type = ""; type !== "IEND" && position < reader.length();) {
            type = reader.getAsciiStringAt(position + 4, 4);
            position += reader.uintBeAt(position) + 12;
        }
        const blob = addEmbeddedImage(results, "Picture", reader, picture, position - picture);
        if (blob) {
            reader.setContent({ type: "image", blob });
        }

        while (position < reader.length()) {
            const header = reader.indexOf("PK\x03\x04", position, position + 256);
            if (header < 0) {
                break;
            }
            const nameLength = reader.ushortLeAt(header + 26), start = header + 30 + nameLength + reader.ushortLeAt(header + 28), packedSize = reader.uintLeAt(header + 18), size = reader.uintLeAt(header + 22);
            const node = results.add(reader.getAsciiStringAt(header + 30, nameLength), size + " bytes");
            position = start + packedSize;
            if (size < 1 << 24 && reader.ushortLeAt(header + 8) === 8) {
                pxfAddElement(node, parseXml(decodeString(inflate(reader.bytesAt(start, packedSize), { raw: true, size }).data)));
            }
            // The directory of the archive comes last.
            const directory = reader.indexOf("PK\x05\x06", position, position + 4096);
            position = directory < 0 ? position : directory + 22;
        }
        const notice = reader.getStringAt(position, 80, "windows-1252"), rest = position + (/^Copyright[^\0]*Ltd\./.exec(notice) || [ "" ])[0].length;
        results.add("Design data", (reader.length() - rest) + " bytes");
    } catch (e) {
        reader.addWarning("Error while reading PXF: " + e);
    }
    return results;
}

function pxfAddElement(parent, element) {
    const { name, attributes, children, text } = element, title = attributes.find((attribute) => attribute.name === "name");
    const node = parent.add(name, title ? title.value : children.length === 0 ? text.trim() : "");
    attributes.forEach((attribute) => {
        if (attribute !== title) {
            node.add(attribute.name, attribute.value);
        }
    });
    children.forEach((child) => pxfAddElement(node, child));
}
