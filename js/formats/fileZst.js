/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Files that are compressed with Zstandard

const ZST_MAX_FRAMES = 500;

function parseZst(reader) {
    const results = new ResultNode("ZST structure");
    try {
        const { data, complete, inputSize, frames } = unzstd(reader.bytesAt(0, reader.length()), { maxSize: INNER_FILE_MAX_SIZE });
        if (!complete) {
            reader.addWarning("The compressed data is damaged, truncated, or too large.");
        }
        const list = results.add("Frames", String(frames.length));
        addLimited(list, frames.length, (i) => {
            const { position, size, contentSize, windowSize, hasChecksum, isSkippable } = frames[i], node = list.add("Frame " + (i + 1), isSkippable ? "Additional data" : "");
            node.add("Offset", position);
            node.add("Compressed size", size + " bytes");
            if (!isSkippable) {
                if (contentSize !== null) {
                    node.add("Size", contentSize + " bytes");
                }
                if (windowSize > 0) {
                    node.add("Window size", windowSize + " bytes");
                }
                node.add("Checksum", hasChecksum ? "Yes" : "No");
            }
        }, ZST_MAX_FRAMES);
        if (complete && inputSize < reader.length()) {
            results.add("Data after the end", (reader.length() - inputSize) + " bytes");
        }
        addInnerFile(results, reader, data, "");
    } catch (e) {
        reader.addWarning("Error while reading ZST: " + e);
    }
    return results;
}
