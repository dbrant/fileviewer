/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Photos of the first digital cameras of Casio, such as the QV-10. The file consists of numbered parts. In older cameras,
 the photo is a JPEG image without its usual headers, and with separate data for each color component.
 */

const CASIO_PART_NAMES = { 1: "Camera", 2: "Thumbnail", 3: "Photo", 11: "Photo", 12: "Photo", 16: "Settings" };
const CASIO_THUMBNAIL_WIDTH = 52, CASIO_THUMBNAIL_HEIGHT = 36;
const CASIO_WIDTH = 480, CASIO_HEIGHT = 240;

// How many codes there are of each length, and their symbols, as in the JPEG specification
const CASIO_HUFFMAN_TABLES = [
    [ 0x00, "00010501010101010100000000000000", "000102030405060708090a0b" ],
    [ 0x10, "0002010303020403050504040000017d", "01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa" ],
    [ 0x01, "00030101010101010101010000000000", "000102030405060708090a0b" ],
    [ 0x11, "00020102040403040705040400010277", "000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa" ]
];

function parseCasio(reader) {
    const results = new ResultNode("Casio photo structure");
    try {
        const count = reader.ushortBeAt(4);
        let position = 6 + count * 16;
        for (let i = 0; i < count; i++) {
            const type = reader.ushortBeAt(6 + i * 16), size = reader.uintBeAt(8 + i * 16), start = position, node = results.add(CASIO_PART_NAMES[type] || "Part of type " + type, size + " bytes");
            position += size;
            if (position > reader.length()) {
                reader.addWarning("The file is truncated.");
            }
            if (type === 1) {
                const text = decodeString(reader.bytesAt(start, size).filter((byte) => byte >= 32 && byte < 127));
                node.value = text.trim();
            } else if (type === 2 && size === CASIO_THUMBNAIL_WIDTH * CASIO_THUMBNAIL_HEIGHT * 3) {
                const imageData = new ImageData(CASIO_THUMBNAIL_WIDTH, CASIO_THUMBNAIL_HEIGHT), input = reader.bytesAt(start, size);
                for (let from = 0, to = 0; from < input.length; to += 4) {
                    imageData.data.set([ input[from++], input[from++], input[from++], 255 ], to);
                }
                node.value = new ResultImage(encodeBmp(imageData));
                reader.setFallbackContent(() => ({ type: "bitmap", imageData }));
            } else if (type === 3) {
                node.add("Size", CASIO_WIDTH + " × " + CASIO_HEIGHT + ", with pixels that are 1.5 times as high as wide");
                [ "Brightness", "Blue difference", "Red difference" ].forEach((name, k) => node.add(name, reader.ushortBeAt(start + 2 + k * 2) + " bytes"));
                reader.setContent({ type: "bitmap", imageData: casioStretch(jpegDecodeToImageData(casioMakeJpeg(reader.bytesAt(start, size)))) });
            } else if (reader.matches(start, [ 0xFF, 0xD8, 0xFF ])) {
                const blob = addEmbeddedImage(node, "Image", reader, start, size);
                if (blob) {
                    reader.setContent({ type: "image", blob });
                }
            }
        }
    } catch (e) {
        reader.addWarning("Error while reading Casio photo: " + e);
    }
    return results;
}

// Adds the headers that are missing.
function casioMakeJpeg(input) {
    const sizes = [ 2, 4, 6 ].map((offset) => input[offset] << 8 | input[offset + 1]), bytes = (hex) => hex.match(/../g).map((digits) => parseInt(digits, 16));
    const parts = [ [ 0xFF, 0xD8 ] ], addSegment = (marker, data) => parts.push([ 0xFF, marker, data.length + 2 >> 8, data.length + 2 & 0xFF ], data);
    addSegment(0xDB, [ 0, ...input.subarray(8, 72) ]);
    addSegment(0xDB, [ 1, ...input.subarray(72, 136) ]);
    addSegment(0xC0, [ 8, CASIO_HEIGHT >> 8, CASIO_HEIGHT & 0xFF, CASIO_WIDTH >> 8, CASIO_WIDTH & 0xFF, 3, 1, 0x32, 0, 2, 0x11, 1, 3, 0x11, 1 ]);
    CASIO_HUFFMAN_TABLES.forEach(([ id, counts, symbols ]) => addSegment(0xC4, [ id, ...bytes(counts), ...bytes(symbols) ]));
    sizes.reduce((position, size, i) => {
        addSegment(0xDA, [ 1, i + 1, i === 0 ? 0 : 0x11, 0, 63, 0 ]);
        parts.push(input.subarray(position, position + size));
        return position + size;
    }, 136);
    parts.push([ 0xFF, 0xD9 ]);
    return Uint8Array.from(parts.flatMap((part) => [ ...part ]));
}

// Makes the pixels square by adding lines.
function casioStretch(source) {
    const { width } = source, height = source.height * 3 / 2, result = new ImageData(width, height);
    for (let y = 0; y < height; y++) {
        const from = Math.max(0, Math.min(source.height - 1, (y + 0.5) / 1.5 - 0.5)), line = Math.floor(from), next = Math.min(source.height - 1, line + 1), weight = from - line;
        for (let i = 0; i < width * 4; i++) {
            result.data[y * width * 4 + i] = Math.round(source.data[line * width * 4 + i] * (1 - weight) + source.data[next * width * 4 + i] * weight);
        }
    }
    return result;
}
