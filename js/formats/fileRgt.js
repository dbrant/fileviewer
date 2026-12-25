/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Registration memories of Yamaha keyboards: settings of the panel for each of the registration buttons. The format isn't documented.

function parseRgt(reader) {
    const results = new ResultNode("RGT structure");
    try {
        results.add("Format version", reader.byteAt(4) + "." + reader.byteAt(5));
        results.add("Size", reader.uintBeAt(16) + " bytes");
        const names = [];
        let position = reader.indexOf("BHd", 12);
        while (position >= 0 && position + 6 <= reader.length() && reader.matches(position, "BHd")) {
            const size = reader.ushortBeAt(position + 4), end = Math.min(position + 6 + size, reader.length()), blocks = [];
            for (let p = position + 6; p + 6 <= end && reader.matches(p, "GPm"); p += 6 + reader.ushortBeAt(p + 4)) {
                blocks.push({ type: reader.byteAt(p + 3), start: p + 6, size: reader.ushortBeAt(p + 4) });
            }
            if (blocks.length > 0) {
                const title = blocks.find(({ type }) => type === 1), name = title ? decodeText(reader.bytesAt(title.start, title.size)).replace(/\0/g, "").trim() : "", node = results.add("Registration " + (names.length + 1), name);
                names.push(name);
                blocks.filter((block) => block !== title).forEach(({ type, size: blockSize }) => node.add("Block " + toHex(type, 2), blockSize + " bytes"));
            }
            position = end;
        }
        if (position < reader.uintBeAt(16) && position < reader.length()) {
            results.add("Other data", (reader.length() - position) + " bytes");
        }
    } catch (e) {
        reader.addWarning("Error while reading RGT: " + e);
    }
    return results;
}
