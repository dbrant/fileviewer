/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Files that were compressed with COMPRESS.EXE, as on the installation disks of old Microsoft programs

const SZDD_WINDOW_SIZE = 4096;
const KWAJ_METHODS = [ "None", "Inverted bytes", "LZSS", "LZ and Huffman", "MSZIP" ];

function parseSzdd(reader) {
    const results = new ResultNode("SZDD structure");
    try {
        let size = 0, start = 14, windowStart = SZDD_WINDOW_SIZE - 16, method = 2, name = "";
        if (reader.matches(0, "KWAJ")) {
            method = reader.ushortLeAt(8);
            start = reader.ushortLeAt(10);
            const flags = reader.ushortLeAt(12);
            results.add("Variant", "KWAJ");
            results.add("Compression", describeEnum(method, KWAJ_METHODS));
            let position = 14;
            if (flags & 1) {
                size = reader.uintLeAt(position);
                position += 4;
            }
            position += flags & 2 ? 2 : 0;
            if (flags & 4) {
                position += 2 + reader.ushortLeAt(position);
            }
            [ 8, 16 ].forEach((flag, i) => {
                if (flags & flag) {
                    const text = reader.getAsciiStringAt(position, 9 - i * 5).split("\0")[0];
                    name += (i > 0 ? "." : "") + text;
                    position += text.length + 1;
                }
            });
            if (name) {
                results.add("Name", name);
            }
        } else if (reader.matches(0, "SZDD")) {
            results.add("Variant", "SZDD");
            results.add("Compression", "LZSS");
            const letter = reader.byteAt(9);
            results.add("Last letter of the extension", letter > 32 ? String.fromCharCode(letter) : "Not specified");
            size = reader.uintLeAt(10);
        } else {
            results.add("Variant", "SZ (older)");
            results.add("Compression", "LZSS");
            size = reader.uintLeAt(8);
            start = 12;
            windowStart = SZDD_WINDOW_SIZE - 18;
        }
        const input = reader.bytesAt(start, Math.min(reader.length() - start, INNER_FILE_MAX_SIZE));
        results.add("Compressed size", input.length + " bytes");
        if (size > 0) {
            results.add("Size", size + " bytes");
        }
        // One byte can stand for up to 18, but there is also an extra byte for every 8 pairs.
        const maxSize = Math.min(INNER_FILE_MAX_SIZE, size || input.length * 9);
        let data;
        if (method === 0) {
            data = input;
        } else if (method === 1) {
            data = input.map((b) => b ^ 0xFF);
        } else if (method === 2) {
            data = szddUnpack(input, windowStart, maxSize);
        } else {
            reader.addWarning("Unsupported compression method: " + (KWAJ_METHODS[method] || method));
            return results;
        }
        if (data.length < size) {
            reader.addWarning("The compressed data is truncated.");
        }
        addInnerFile(results, reader, data, name);
    } catch (e) {
        reader.addWarning("Error while reading SZDD: " + e);
    }
    return results;
}

function szddUnpack(input, windowStart, maxSize) {
    const output = new Uint8Array(maxSize), history = new Uint8Array(SZDD_WINDOW_SIZE).fill(32), mask = SZDD_WINDOW_SIZE - 1;
    let size = 0, position = 0, current = windowStart;
    const write = (value) => {
        history[current] = value;
        current = (current + 1) & mask;
        if (size < maxSize) {
            output[size++] = value;
        }
    };
    while (position < input.length && size < maxSize) {
        const flags = input[position++];
        for (let bit = 0; bit < 8 && position < input.length && size < maxSize; bit++) {
            if (flags >> bit & 1) {
                write(input[position++]);
            } else {
                const low = input[position], high = input[position + 1], source = low | (high & 0xF0) << 4;
                position += 2;
                for (let i = 0; i < (high & 15) + 3; i++) {
                    write(history[(source + i) & mask]);
                }
            }
        }
    }
    return output.subarray(0, size);
}
