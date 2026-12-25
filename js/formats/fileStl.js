/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// STL models, which consist of separate triangles.

const STL_HEADER_SIZE = 84, STL_FACE_SIZE = 50;

function parseStl(reader) {
    const results = new ResultNode("STL structure");
    try {
        const isBinary = reader.length() >= STL_HEADER_SIZE && reader.length() >= STL_HEADER_SIZE + reader.uintLeAt(80) * STL_FACE_SIZE && !isStlText(reader), part = isBinary ? readStlBinary(results, reader) : readStlText(results, reader);
        addModelSize(results, [ part ]);
        if (part.positions.length > 0) {
            reader.setContent({ type: "model", parts: [ part ], up: "z" });
        }
    } catch (e) {
        reader.addWarning("Error while reading STL: " + e);
    }
    return results;
}

function readStlBinary(results, reader) {
    const count = reader.uintLeAt(80), header = reader.getAsciiStringAt(0, 80).replace(/[^ -~]+/g, " ").trim(), bytes = reader.bytesAt(STL_HEADER_SIZE, count * STL_FACE_SIZE), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    results.add("Type", "Binary");
    if (header) {
        results.add("Header", header);
    }
    results.add("Number of triangles", formatNumber(count));
    const positions = new Float32Array(count * 9), isMagics = /COLOR=/.test(header), colors = new Uint8Array(count * 12), colorPosition = isMagics ? reader.indexOf("COLOR=", 0, 80) + 6 : 0;
    const defaultColor = isMagics && reader.byteAt(colorPosition + 3) > 0 ? Array.from(reader.bytesAt(colorPosition, 4)) : [ 184, 191, 204, 255 ];
    let colorCount = 0, isUsed = false;
    for (let i = 0; i < count && !isUsed; i++) {
        isUsed = view.getUint16(i * STL_FACE_SIZE + 48, true) !== 0;
    }
    for (let i = 0; i < count; i++) {
        const start = i * STL_FACE_SIZE + 12;
        for (let k = 0; k < 9; k++) {
            positions[i * 9 + k] = view.getFloat32(start + k * 4, true);
        }
        // Some programs store a color with 15 bits. They don't agree about the order, and whether the highest bit means that there is one.
        const value = view.getUint16(start + 36, true), has = isUsed && isMagics !== value >= 0x8000, low = (value & 31) * 255 / 31, middle = (value >> 5 & 31) * 255 / 31, high = (value >> 10 & 31) * 255 / 31;
        colorCount += has ? 1 : 0;
        for (let k = 0; k < 3; k++) {
            colors.set(!has ? defaultColor : isMagics ? [ low, middle, high, 255 ] : [ high, middle, low, 255 ], (i * 3 + k) * 4);
        }
    }
    const hasColors = isMagics || colorCount === count;
    results.add("Colors", hasColors ? "Yes" : "No");
    return { positions, colors: hasColors ? colors : undefined };
}

function readStlText(results, reader) {
    const scanner = new TextScanner(reader.bytesAt(0, reader.length())), positions = new NumberList(Float32Array, 1 << 16), names = [];
    results.add("Type", "Text");
    while (!scanner.isAtEnd()) {
        const word = scanner.word().toLowerCase();
        if (word === "vertex") {
            const x = scanner.number(), y = scanner.number();
            positions.push3(x, y, scanner.number());
        } else if (word === "solid") {
            names.push(scanner.line());
            continue;
        }
        scanner.skipLine();
    }
    positions.length -= positions.length % 9;
    results.add("Number of triangles", formatNumber(positions.length / 9));
    const node = results.add("Solids", String(names.length));
    addLimited(node, names.length, (i) => node.add("Solid " + (i + 1), names[i] || "Without a name"), 200);
    return { positions: positions.finish() };
}
