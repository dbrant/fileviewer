/*
 Copyright (c) 2016 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const BMP_TYPE_NAMES = { "BM": "Bitmap", "CI": "Color icon", "CP": "Color pointer", "IC": "Icon", "PT": "Pointer" };

const BMP_HEADER_NAMES = {
    12: "OS/2 1.x or Windows 2.x (BITMAPCOREHEADER)", 16: "OS/2 2.x, short form", 40: "Windows 3.x (BITMAPINFOHEADER)", 52: "Windows, with color masks (BITMAPV2INFOHEADER)",
    56: "Windows, with alpha mask (BITMAPV3INFOHEADER)", 64: "OS/2 2.x (OS22XBITMAPHEADER)", 108: "Windows 95 (BITMAPV4HEADER)", 124: "Windows 98 (BITMAPV5HEADER)"
};

const BMP_ENCODING_NAMES = {
    none: "None", rle8: "RLE, 8 bits per pixel", rle4: "RLE, 4 bits per pixel", rle24: "RLE, 24 bits per pixel", huffman: "Huffman 1D",
    masks: "Color masks", alphaMasks: "Color and alpha masks", jpeg: "JPEG", png: "PNG", unknown: "Unknown"
};

const BMP_HALFTONING_NAMES = [ "None", "Error diffusion", "PANDA", "Super-circle" ];

const BMP_MAX_PIXELS = 400000000;
// Damaged headers can give any size, so don't use more memory than this for a picture that is mostly missing.
const BMP_MAX_TRUNCATED_PIXELS = 64000000;
const BMP_MAX_ARRAY_SIZE = 1000;

function parseBmp(reader) {
    const results = new ResultNode("BMP structure");
    try {
        const type = reader.getAsciiStringAt(0, 2);
        if (type === "BM") {
            bmpParseSingle(results, reader);
            return results;
        }
        const pages = type === "BA" ? bmpParseArray(results, reader) : [ bmpAddPicture(results, reader, 0) ];
        if (pages.length > 0) {
            reader.setContent({
                type: "bitmap",
                pageCount: pages.length,
                pageLabel: "Image",
                getPage: (i) => bmpDecodePicture(reader, pages[i]),
                getPageName: (i) => pages[i].name
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading BMP: " + e);
    }
    return results;
}

// Browsers can display most of these files.
function bmpParseSingle(results, reader) {
    const image = bmpAddImage(results, reader, 0);
    if (image.encoding === "jpeg" || image.encoding === "png") {
        const blob = addEmbeddedImage(results, "Embedded image", reader, image.dataOffset, image.dataSize || undefined);
        if (blob) {
            reader.setContent({ type: "image", blob });
        }
    } else {
        reader.setFallbackContent(() => ({ type: "bitmap", imageData: bmpDecode(reader, image) }));
    }

    const gap = image.dataOffset - Math.max(image.paletteEnd, image.profileOffset < image.dataOffset ? image.profileEnd : 0);
    if (gap > 0) {
        results.add("Data before the image", gap + " bytes");
    }
    const end = Math.max(image.dataEnd, image.profileEnd);
    if (image.dataEnd > reader.length()) {
        reader.addWarning("The image data is truncated.");
    } else if (end < reader.length()) {
        results.add("Data after the image", (reader.length() - end) + " bytes");
    }
}

// Describes versions of a picture for different kinds of screens. Each has a header that gives the
// position of the next one. Returns a list of what bmpAddPicture returns.
function bmpParseArray(results, reader) {
    const pages = [], positions = new Set();
    const list = results.add("Images");
    for (let position = 0; positions.size < BMP_MAX_ARRAY_SIZE;) {
        if (positions.has(position) || !reader.matches(position, "BA") || position + 14 > reader.length()) {
            reader.addWarning("The array of images is damaged.");
            break;
        }
        positions.add(position);
        const next = reader.uintLeAt(position + 6), screenWidth = reader.ushortLeAt(position + 10), screenHeight = reader.ushortLeAt(position + 12);
        const isForScreen = screenWidth > 0 && screenHeight > 0;
        const node = list.add("Image " + positions.size);
        node.add("Offset", position);
        node.add("Size of the headers", reader.uintLeAt(position + 2) + " bytes");
        node.add("Offset of the next image", next || "None");
        node.add("Size of the screen", isForScreen ? screenWidth + " × " + screenHeight : "Any");
        try {
            const picture = bmpAddPicture(node, reader, position + 14);
            if (isForScreen) {
                picture.name += ", for a screen of " + screenWidth + " × " + screenHeight;
            }
            node.value = picture.name;
            pages.push(picture);
        } catch (e) {
            reader.addWarning("Error while reading image " + positions.size + ": " + e);
        }
        if (next === 0) {
            break;
        }
        position = next;
    }
    list.value = String(positions.size);
    return pages;
}

/*
 Describes a bitmap, icon, or pointer, starting at its file header. Returns { name, image, mask }.
 Icons and pointers start with a mask, which is an image of its own. If they have no color, that is
 all there is.
 */
function bmpAddPicture(node, reader, position) {
    const type = reader.getAsciiStringAt(position, 2);
    let image = null, mask = null;
    if (type === "BM") {
        image = bmpAddImage(node, reader, position);
    } else if (type === "IC" || type === "PT") {
        mask = bmpAddImage(node, reader, position);
    } else if (type === "CI" || type === "CP") {
        mask = bmpAddImage(node.add("Mask"), reader, position);
        image = bmpAddImage(node.add("Color image"), reader, mask.paletteEnd);
    } else {
        throw new Error("Unknown type of image.");
    }
    const { width, height, bits } = image || Object.assign({}, mask, { height: mask.height >> 1 });
    return { name: width + " × " + height + ", " + bits + "-bit", image, mask };
}

// Describes an image, starting at its file header.
function bmpAddImage(node, reader, position) {
    const type = reader.getAsciiStringAt(position, 2), dataOffset = reader.uintLeAt(position + 10);
    const image = bmpReadHeader(reader, position + 14, dataOffset);
    const { start, headerSize, isOs2 } = image;

    const fileHeader = node.add("File header");
    const size = reader.uintLeAt(position + 2), reserved = [ reader.ushortLeAt(position + 6), reader.ushortLeAt(position + 8) ];
    fileHeader.add("Type", (BMP_TYPE_NAMES[type] || "Unknown") + " (" + type + ")");
    // Programs for OS/2 often leave out the rest of the file here.
    fileHeader.add(size === 14 + headerSize ? "Size of the headers" : "File size", size + " bytes");
    if (type !== "BM") {
        fileHeader.add("Hotspot", reserved.join(", "));
    } else if (reserved[0] || reserved[1]) {
        fileHeader.add("Reserved", reserved.join(", "));
    }
    fileHeader.add("Offset of image data", dataOffset);

    const header = node.add("Image header", describeEnum(headerSize, BMP_HEADER_NAMES));
    header.add("Width", image.width);
    header.add("Height", image.height);
    header.add("Row order", image.isTopDown ? "Top to bottom" : "Bottom to top");
    header.add("Planes", image.planes);
    header.add("Bits per pixel", image.bits);
    if (headerSize >= 20) {
        header.add("Compression", BMP_ENCODING_NAMES[image.encoding] + " (" + image.compression + ")");
    }
    if (headerSize >= 24) {
        header.add("Size of image data", image.dataSize > 0 ? image.dataSize + " bytes" : "Not specified");
    }
    if (headerSize >= 32) {
        [ "Horizontal resolution", "Vertical resolution" ].forEach((name, i) => {
            const value = reader.intLeAt(start + 24 + i * 4);
            header.add(name, value === 0 ? "Not specified" : value + " pixels per meter (" + formatNumber(value * 0.0254, 1) + " dpi)");
        });
    }
    if (headerSize >= 40) {
        header.add("Colors used", image.colorsUsed || "All");
        header.add("Important colors", reader.uintLeAt(start + 36) || "All");
    }
    image.masks.forEach((mask, i) => header.add([ "Red", "Green", "Blue", "Alpha" ][i] + " mask", toHex(mask, 8)));
    if (isOs2 && headerSize === 64) {
        const halftoning = reader.ushortLeAt(start + 46);
        header.add("Halftoning", describeEnum(halftoning, BMP_HALFTONING_NAMES));
        if (halftoning === 1) {
            header.add("Error damping", reader.uintLeAt(start + 48) + "%");
        } else if (halftoning !== 0) {
            header.add("Halftoning pattern", reader.uintLeAt(start + 48) + " × " + reader.uintLeAt(start + 52));
        }
        header.add("Color encoding", describeEnum(reader.uintLeAt(start + 56), [ "RGB" ]));
        header.add("Identifier", reader.uintLeAt(start + 60));
    } else if (headerSize >= 108) {
        bmpAddColorSpace(header, reader, image);
    }

    if (image.paletteCount > 0) {
        const palette = node.add("Palette", image.paletteCount + " colors");
        image.palette.forEach((color, i) => {
            palette.add("Color " + i, "#" + [ 0, 8, 16 ].map((shift) => (color >> shift & 0xFF).toString(16).toUpperCase().padStart(2, "0")).join(""));
        });
    }
    const data = node.add("Image data", Math.max(0, Math.min(image.dataEnd, reader.length()) - image.dataOffset) + " bytes");
    data.add("Offset", image.dataOffset);
    if (!image.isCompressed) {
        data.add("Size of a row", image.rowSize + " bytes");
    }
    return image;
}

/*
 Reads the header of an image, and its palette, of which each color is a number with red in the
 lowest bits. The masks are in the order of red, green, blue, and alpha.
 */
function bmpReadHeader(reader, start, dataOffset) {
    const headerSize = reader.uintLeAt(start), isOld = headerSize === 12;
    // The headers of OS/2 can leave out any number of fields at the end.
    const isOs2 = headerSize <= 64 && ![ 40, 52, 56 ].includes(headerSize);
    const width = isOld ? reader.ushortLeAt(start + 4) : reader.intLeAt(start + 4);
    const height = isOld ? reader.ushortLeAt(start + 6) : reader.intLeAt(start + 8);
    const planes = reader.ushortLeAt(start + (isOld ? 8 : 12)), bits = reader.ushortLeAt(start + (isOld ? 10 : 14));
    const [ compression, dataSize, colorsUsed ] = [ 16, 20, 32 ].map((offset) => headerSize >= offset + 4 ? reader.uintLeAt(start + offset) : 0);

    // Some of the numbers have a different meaning for OS/2, whose files can also have the header of Windows.
    let encoding = [ "none", "rle8", "rle4", "masks", "jpeg", "png", "alphaMasks" ][compression] || "unknown";
    if (compression === 3 && (isOs2 || bits === 1)) {
        encoding = "huffman";
    } else if (compression === 4 && (isOs2 || bits === 24) && !reader.matches(dataOffset, [ 0xFF, 0xD8 ])) {
        encoding = "rle24";
    }
    const isCompressed = ![ "none", "masks", "alphaMasks" ].includes(encoding);

    // With the oldest of these headers, the masks come after it.
    let maskCount = { masks: 3, alphaMasks: 4 }[encoding] || 0;
    if (headerSize === 52) {
        maskCount = 3;
    } else if (headerSize === 56 || headerSize >= 108) {
        maskCount = 4;
    }
    const masks = Array.from({ length: maskCount }, (item, i) => reader.uintLeAt(start + 40 + i * 4));
    const paletteStart = Math.max(start + headerSize, maskCount > 0 ? start + 40 + maskCount * 4 : 0);

    const entrySize = isOld ? 3 : 4;
    const wanted = colorsUsed || (bits > 0 && bits <= 8 ? 1 << bits : 0);
    const room = Math.floor(((dataOffset > paletteStart ? Math.min(dataOffset, reader.length()) : reader.length()) - paletteStart) / entrySize);
    const paletteCount = Math.max(0, Math.min(wanted, room));
    const entries = reader.bytesAt(paletteStart, Math.min(paletteCount, 256) * entrySize);
    const palette = Array.from({ length: entries.length / entrySize }, (item, i) => entries[i * entrySize + 2] | entries[i * entrySize + 1] << 8 | entries[i * entrySize] << 16);
    const paletteEnd = paletteStart + paletteCount * entrySize;

    const image = {
        start, headerSize, isOs2, width, height: Math.abs(height), isTopDown: height < 0, planes, bits, compression, encoding, isCompressed, dataSize, colorsUsed, masks,
        palette, paletteCount, paletteEnd, dataOffset: dataOffset || paletteEnd, profileOffset: 0, profileEnd: 0
    };
    image.rowSize = Math.ceil(width * bits / 32) * 4;
    image.dataEnd = image.dataOffset + image.rowSize * image.height;
    if (isCompressed) {
        image.dataEnd = dataSize > 0 ? image.dataOffset + dataSize : Math.max(reader.length(), image.dataOffset);
    }
    return image;
}

function bmpAddColorSpace(header, reader, image) {
    const { start, headerSize } = image;
    // The type is a four-character code, stored as a little-endian number.
    const type = reader.uintLeAt(start + 56);
    const names = { 0: "Calibrated RGB", 0x73524742: "sRGB", 0x57696E20: "Windows default", 0x4C494E4B: "Linked ICC profile", 0x4D424544: "Embedded ICC profile" };
    header.add("Color space", names[type] || toHex(type));
    if (type === 0) {
        [ "Red", "Green", "Blue" ].forEach((name, i) => {
            const xyz = [ 0, 4, 8 ].map((offset) => formatNumber(reader.uintLeAt(start + 60 + i * 12 + offset) / 0x40000000));
            header.add(name + " endpoint", xyz.join(", "));
            header.add(name + " gamma", formatNumber(reader.uintLeAt(start + 96 + i * 4) / 65536));
        });
    }
    if (headerSize >= 124) {
        const intents = { 1: "Saturation", 2: "Relative colorimetric", 4: "Perceptual", 8: "Absolute colorimetric" };
        header.add("Rendering intent", describeEnum(reader.uintLeAt(start + 108), intents));
        const offset = start + reader.uintLeAt(start + 112), size = reader.uintLeAt(start + 116);
        if ((type !== 0x4D424544 && type !== 0x4C494E4B) || size === 0) {
            return;
        }
        if (offset + size > reader.length()) {
            reader.addWarning("The ICC profile is truncated.");
        }
        if (type === 0x4D424544) {
            addIccProfile(header, reader.bytesAt(offset, size));
        } else {
            header.add("Profile path", decodeString(reader.bytesAt(offset, size), "windows-1252").split("\0")[0]);
        }
        image.profileOffset = offset;
        image.profileEnd = offset + size;
    }
}


// Decodes a bitmap, icon, or pointer, as returned by bmpAddPicture.
function bmpDecodePicture(reader, { image, mask }) {
    if (!mask) {
        return bmpDecode(reader, image);
    }
    // This consists of two masks of the same size. The upper one is where the background is visible,
    // and the lower one is where it's inverted. Without a color image, the latter is also the image.
    const masks = bmpDecode(reader, mask);
    const width = masks.width, height = masks.height >> 1, count = width * height;
    const result = image ? bmpDecode(reader, image) : new ImageData(width, height);
    if (result.width !== width || result.height !== height) {
        throw new Error("The mask doesn't have the same size as the image.");
    }
    const input = new Uint32Array(masks.data.buffer), output = new Uint32Array(result.data.buffer);
    for (let i = 0; i < count; i++) {
        const isBackground = (input[i] & 0xFF) >= 0x80, lower = input[i + count];
        if (isBackground) {
            // Inverted pixels are shown in black, because that depends on what is behind the picture.
            output[i] = (lower & 0xFF) >= 0x80 ? 0xFF000000 : 0;
        } else if (!image) {
            output[i] = lower;
        }
    }
    return result;
}

function bmpDecode(reader, image) {
    const { width, height, encoding, bits, isTopDown, isCompressed, dataOffset, rowSize } = image;
    if (!(width > 0 && height > 0)) {
        throw new Error("This image has invalid dimensions.");
    }
    const count = width * height, available = reader.length() - dataOffset;
    if (count > BMP_MAX_PIXELS || (count > BMP_MAX_TRUNCATED_PIXELS && !isCompressed && available < rowSize * height / 2)) {
        throw new Error("This image is too large: " + width + " × " + height);
    }
    const result = new ImageData(width, height);
    // Each pixel is a number with red in the lowest bits, and alpha in the highest.
    const pixels = new Uint32Array(result.data.buffer);
    const palette = new Uint32Array(256).fill(0xFF000000);
    image.palette.forEach((color, i) => {
        palette[i] |= color;
    });
    const getRowStart = (y) => (isTopDown ? y : height - 1 - y) * width;

    if (encoding === "rle8" || encoding === "rle4" || encoding === "rle24") {
        bmpDecodeRle(reader.bytesAt(dataOffset, image.dataEnd - dataOffset), pixels, width, height, getRowStart, encoding, palette);
    } else if (encoding === "huffman") {
        const input = ccittDecode(reader.bytesAt(dataOffset, image.dataEnd - dataOffset), width, height, { scheme: "G3" });
        for (let y = 0, i = 0; y < height; y++) {
            for (let x = 0, p = getRowStart(y); x < width; x++) {
                pixels[p++] = palette[input[i++]];
            }
        }
    } else if (!isCompressed) {
        const decodeRow = bmpGetRowDecoder(image, palette);
        for (let y = 0; y < height; y++) {
            const row = reader.viewAt(dataOffset + y * rowSize, rowSize);
            // The last row might be incomplete.
            decodeRow(row, pixels, getRowStart(y), Math.min(width, Math.floor(row.byteLength * 8 / bits)));
            if (row.byteLength < rowSize) {
                break;
            }
        }
        // Many programs write an alpha channel without using it, in which case it's zero everywhere.
        if (!pixels.some((pixel) => pixel > 0xFFFFFF)) {
            for (let i = 0; i < count; i++) {
                pixels[i] |= 0xFF000000;
            }
        }
    } else {
        throw new Error("Unsupported compression: " + image.compression);
    }
    return result;
}

// Returns a function that decodes a number of pixels from the start of a row.
function bmpGetRowDecoder({ bits, encoding, masks }, palette) {
    if ([ 1, 2, 4, 8 ].includes(bits)) {
        const perByte = 8 / bits, valueMask = (1 << bits) - 1;
        return (row, pixels, p, count) => {
            for (let x = 0; x < count; x++) {
                pixels[p++] = palette[row.getUint8(Math.floor(x / perByte)) >> (perByte - 1 - x % perByte) * bits & valueMask];
            }
        };
    }
    if (bits === 24) {
        return (row, pixels, p, count) => {
            for (let x = 0, i = 0; x < count; x++, i += 3) {
                pixels[p++] = row.getUint8(i + 2) | row.getUint8(i + 1) << 8 | row.getUint8(i) << 16 | 0xFF000000;
            }
        };
    }
    if (bits === 64) {
        // Fixed-point numbers with 13 bits after the point, in linear light
        return (row, pixels, p, count) => {
            const readColor = (i) => linearToSrgbByte(row.getInt16(i, true) / 8192);
            for (let x = 0, i = 0; x < count; x++, i += 8) {
                const alpha = Math.max(0, Math.min(255, Math.round(row.getInt16(i + 6, true) / 8192 * 255)));
                pixels[p++] = readColor(i + 4) | readColor(i + 2) << 8 | readColor(i) << 16 | alpha << 24;
            }
        };
    }
    if (bits !== 16 && bits !== 32) {
        throw new Error("Unsupported number of bits per pixel: " + bits);
    }

    const usedMasks = encoding !== "none" ? masks : bits === 16 ? [ 0x7C00, 0x3E0, 0x1F ] : [ 0xFF0000, 0xFF00, 0xFF ];
    const channels = usedMasks.map((mask, i) => {
        const shift = 31 - Math.clz32(mask & -mask);
        return { mask, shift, scale: 255 / (mask >>> shift), position: i * 8 };
    }).filter((channel) => channel.mask !== 0);
    const initial = usedMasks[3] ? 0 : 0xFF000000;
    return (row, pixels, p, count) => {
        for (let x = 0; x < count; x++) {
            const value = bits === 16 ? row.getUint16(x * 2, true) : row.getUint32(x * 4, true);
            let pixel = initial;
            for (const { mask, shift, scale, position } of channels) {
                pixel |= Math.round(((value & mask) >>> shift) * scale) << position;
            }
            pixels[p++] = pixel;
        }
    };
}

// Pixels that are skipped remain transparent.
function bmpDecodeRle(input, pixels, width, height, getRowStart, encoding, palette) {
    const colorSize = encoding === "rle24" ? 3 : 1;
    let position = 0, x = 0, y = 0;
    const readColor = () => input[position + 2] | input[position + 1] << 8 | input[position] << 16 | 0xFF000000;
    const put = (color) => {
        if (x < width) {
            pixels[getRowStart(y) + x] = color;
        }
        x++;
    };
    while (position + 1 < input.length && y < height) {
        const count = input[position++], code = input[position];
        if (count > 0) {
            // A repeated color, or for 4 bits per pixel, two alternating colors
            if (position + colorSize > input.length) {
                return;
            }
            const first = encoding === "rle24" ? readColor() : palette[encoding === "rle8" ? code : code >> 4];
            const second = encoding === "rle4" ? palette[code & 0xF] : first;
            for (let i = 0; i < count; i++) {
                put(i & 1 ? second : first);
            }
            position += colorSize;
            continue;
        }
        position++;
        if (code === 0) {
            x = 0;
            y++;
        } else if (code === 1) {
            return;
        } else if (code === 2) {
            if (position + 2 > input.length) {
                return;
            }
            x += input[position];
            y += input[position + 1];
            position += 2;
        } else {
            // Colors that aren't repeated, padded to an even number of bytes
            const size = encoding === "rle4" ? (code + 1) >> 1 : code * colorSize, end = position + size + (size & 1);
            for (let i = 0; i < code && position + colorSize <= input.length; i++) {
                if (encoding === "rle4") {
                    put(palette[i & 1 ? input[position] & 0xF : input[position] >> 4]);
                    position += i & 1;
                } else {
                    put(encoding === "rle24" ? readColor() : palette[input[position]]);
                    position += colorSize;
                }
            }
            position = end;
        }
    }
}
