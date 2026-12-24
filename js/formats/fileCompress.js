/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// The output of the Unix command "compress"

function parseCompress(reader) {
    const results = new ResultNode("Compress structure");
    try {
        const flags = reader.byteAt(2), maxBits = flags & 0x1F, isBlockMode = (flags & 0x80) !== 0;
        results.add("Compression", "LZW");
        results.add("Maximum code size", maxBits + " bits");
        results.add("Table can be reset", isBlockMode ? "Yes" : "No");
        const input = reader.bytesAt(3, Math.min(reader.length() - 3, INNER_FILE_MAX_SIZE)), { data, error } = compressUnpack(input, maxBits, isBlockMode, INNER_FILE_MAX_SIZE);
        if (error) {
            reader.addWarning(error);
        }
        results.add("Compressed size", input.length + " bytes");
        results.add("Size", data.length + " bytes");
        addInnerFile(results, reader, data, "");
    } catch (e) {
        reader.addWarning("Error while reading compressed data: " + e);
    }
    return results;
}

function compressUnpack(input, maxBits, isBlockMode, maxSize) {
    const prefixes = new Uint16Array(1 << 16), suffixes = new Uint8Array(1 << 16), lengths = new Uint32Array(1 << 16);
    for (let i = 0; i < 256; i++) {
        suffixes[i] = i;
        lengths[i] = 1;
    }
    let output = new Uint8Array(Math.min(maxSize, Math.max(4096, input.length * 4))), size = 0;
    const first = isBlockMode ? 257 : 256;
    let next = first, bits = 9, previous = -1, position = 0, groupStart = 0, error = "";
    const inputBits = input.length * 8;
    // Codes are stored in groups of 8, and the rest of a group is skipped when their size changes.
    const align = () => {
        const groupSize = bits * 8;
        position = groupStart + Math.ceil((position - groupStart) / groupSize) * groupSize;
        groupStart = position;
    };
    while (position + bits <= inputBits) {
        const index = position >> 3;
        const code = (input[index] | input[index + 1] << 8 | input[index + 2] << 16) >> (position & 7) & ((1 << bits) - 1);
        position += bits;
        if (code === 256 && isBlockMode) {
            align();
            bits = 9;
            next = first;
            previous = -1;
            continue;
        }
        if (code > next || code === next && previous < 0 || code >= 256 && code < first) {
            error = "The compressed data is damaged.";
            break;
        }
        const isNew = code === next, source = isNew ? previous : code, length = lengths[source] + (isNew ? 1 : 0);
        if (size + length > output.length) {
            if (size + length > maxSize) {
                error = "Only the first " + (maxSize >> 20) + " MB were decompressed.";
                break;
            }
            const larger = new Uint8Array(Math.min(maxSize, Math.max(output.length * 2, size + length)));
            larger.set(output);
            output = larger;
        }
        let end = size + length;
        if (isNew) {
            end--;
        }
        for (let c = source, p = end - 1; p >= size; p--) {
            output[p] = suffixes[c];
            c = prefixes[c];
        }
        if (isNew) {
            output[end] = output[size];
        }
        if (previous >= 0 && next < 1 << maxBits) {
            prefixes[next] = previous;
            suffixes[next] = output[size];
            lengths[next] = lengths[previous] + 1;
            next++;
            if (next === 1 << bits && bits < maxBits) {
                align();
                bits++;
            }
        }
        size += length;
        previous = code;
    }
    return { data: output.subarray(0, size), error };
}
