/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Documents of Microsoft Write, the word processor in Windows 1 to 3. The format is almost the same as that of Word for DOS.
 https://web.archive.org/web/20130831064118/http://msxnet.org/word2rtf/formats/write.txt
 */

const WRI_PAGE_SIZE = 128;
const WRI_BITMAP = 0xE3, WRI_OBJECT = 0xE4;
const WRI_OBJECT_TYPES = { 1: "Linked", 2: "Embedded", 5: "Picture only" };

function parseWri(reader) {
    const results = new ResultNode("Write structure");
    try {
        const textEnd = Math.min(reader.uintLeAt(14), reader.length()), paragraphPage = reader.ushortLeAt(18), fontPage = reader.ushortLeAt(28), pageCount = reader.ushortLeAt(96);
        results.add("Contains OLE objects", reader.byteAt(0) === 0x32 ? "Yes" : "No");
        results.add("Size", pageCount * WRI_PAGE_SIZE + " bytes");
        results.add("Text", (textEnd - WRI_PAGE_SIZE) + " bytes");
        if (fontPage < pageCount) {
            wriAddFonts(results, reader, fontPage * WRI_PAGE_SIZE, pageCount * WRI_PAGE_SIZE);
        }

        const parts = [], pictures = [];
        let textStart = WRI_PAGE_SIZE;
        const addText = (end) => {
            if (end > textStart) {
                parts.push(decodeString(reader.bytesAt(textStart, end - textStart)));
            }
        };
        wriReadParagraphs(reader, paragraphPage * WRI_PAGE_SIZE, textEnd).forEach(({ start, end, isPicture }) => {
            if (isPicture) {
                addText(start);
                pictures.push({ start, end });
                parts.push("[Picture " + pictures.length + "]\n");
                textStart = end;
            }
        });
        addText(textEnd);
        if (pictures.length > 0) {
            const node = results.add("Pictures", pictures.length);
            addLimited(node, pictures.length, (i) => { wriAddPicture(node, "Picture " + (i + 1), reader, pictures[i].start, pictures[i].end); });
        }
        // There are soft hyphens where words can be split, and a mark for each page.
        reader.setContent({ type: "text", text: parts.join("").replace(/\r\n/g, "\n").replace(/\x1F/g, "").replace(/\f/g, "\n\n").replace(/\x01/g, "(page)").trim() });
    } catch (e) {
        reader.addWarning("Error while reading Write document: " + e);
    }
    return results;
}

function wriAddFonts(results, reader, position, end) {
    const count = reader.ushortLeAt(position), node = results.add("Fonts", count);
    position += 2;
    for (let i = 0; i < count && position + 2 <= end;) {
        const size = reader.ushortLeAt(position);
        if (size === 0xFFFF) {
            // The table continues on the next page.
            position = (Math.floor(position / WRI_PAGE_SIZE) + 1) * WRI_PAGE_SIZE;
            continue;
        }
        if (size === 0) {
            break;
        }
        node.add(reader.getStringAt(position + 3, size - 1));
        position += 2 + size;
        i++;
    }
}

// The pages with the format of the paragraphs have a list of positions and formats, which grow towards each other.
function wriReadParagraphs(reader, position, textEnd) {
    const result = [];
    for (let start = WRI_PAGE_SIZE; start < textEnd && position + WRI_PAGE_SIZE <= reader.length(); position += WRI_PAGE_SIZE) {
        const count = reader.byteAt(position + 127);
        for (let i = 0; i < Math.min(count, 20); i++) {
            const end = reader.uintLeAt(position + 4 + i * 6), offset = reader.ushortLeAt(position + 8 + i * 6), format = position + 4 + offset;
            if (end <= start || end > textEnd) {
                return result;
            }
            const isPicture = offset !== 0xFFFF && offset < 123 && reader.byteAt(format) >= 17 && (reader.byteAt(format + 17) & 0x10) !== 0;
            result.push({ start, end, isPicture });
            start = end;
        }
        if (count === 0) {
            break;
        }
    }
    return result;
}

function wriAddPicture(node, name, reader, start, end) {
    const type = reader.ushortLeAt(start), headerSize = reader.ushortLeAt(start + 30), size = reader.uintLeAt(start + 32), dataStart = start + headerSize, data = reader.bytesAt(dataStart, Math.min(size, end - dataStart));
    if (type === WRI_BITMAP) {
        const imageData = wriDecodeBitmap(reader, start + 16, data);
        if (imageData) {
            addDecodedImage(node, name, imageData);
            return;
        }
    } else if (type === WRI_OBJECT) {
        wriAddObject(node.add(name, "OLE object"), reader, reader.bytesAt(dataStart, end - dataStart));
        return;
    }
    addInnerPicture(node, name, reader, data);
}

// Device-dependent bitmaps with one bit per pixel
function wriDecodeBitmap(reader, header, data) {
    const width = reader.ushortLeAt(header + 2), height = reader.ushortLeAt(header + 4), rowSize = reader.ushortLeAt(header + 6), depth = reader.byteAt(header + 8) * reader.byteAt(header + 9);
    if (depth !== 1 || width === 0 || height === 0 || rowSize * 8 < width || data.length < rowSize * height) {
        return null;
    }
    const imageData = new ImageData(width, height), pixels = new Uint32Array(imageData.data.buffer);
    for (let y = 0, i = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            pixels[i++] = data[y * rowSize + (x >> 3)] << (x & 7) & 0x80 ? 0xFFFFFFFF : 0xFF000000;
        }
    }
    return imageData;
}

// Objects of OLE 1: the name of the class, and native data, which can be followed by a picture
function wriAddObject(node, reader, data) {
    const object = new DataReader(data);
    let position = 8;
    node.add("Size", data.length + " bytes");
    const readString = () => {
        const length = object.uintLeAt(position), text = object.getStringAt(position + 4, length);
        position += 4 + length;
        return text;
    };
    if (object.length() < 24) {
        return;
    }
    node.add("Type", describeEnum(object.uintLeAt(4), WRI_OBJECT_TYPES));
    const type = readString();
    node.add("Class", type);
    readString();
    readString();
    const size = object.uintLeAt(position);
    if (/^(PBrush|Paint\.Picture)$/.test(type)) {
        addInnerPicture(node, "Contents", reader, object.bytesAt(position + 4, size));
    } else {
        node.add("Contents", size + " bytes");
    }
}
