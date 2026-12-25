/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Documents of the first versions of Word for Windows. Their header is similar to that of later versions, which are described at
 https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-doc
 */

const WORD2_FLAGS = { 1: "template", 2: "glossary", 4: "incremental save", 8: "contains pictures", 0x100: "encrypted" };
const WORD2_LANGUAGES = { 0x407: "German", 0x409: "English (US)", 0x809: "English (UK)", 0x40C: "French", 0x410: "Italian", 0x40A: "Spanish", 0x413: "Dutch", 0x41D: "Swedish" };

function parseWord2(reader) {
    const results = new ResultNode("Word structure");
    try {
        const version = reader.ushortLeAt(2), flags = reader.ushortLeAt(10), textStart = reader.uintLeAt(24), textEnd = reader.uintLeAt(28), length = reader.uintLeAt(52);
        results.add("Version", version >= 45 ? "Word for Windows 2 (" + version + ")" : "Word for Windows 1 (" + version + ")");
        results.add("Language", describeEnum(reader.ushortLeAt(6), WORD2_LANGUAGES));
        results.add("Flags", describeFlags(flags, WORD2_FLAGS));
        results.add("Text", length + " characters");
        [ "Footnotes", "Headers and footers", "Macros", "Annotations" ].forEach((name, i) => {
            const size = reader.uintLeAt(56 + i * 4);
            if (size > 0 && size < textEnd - textStart) {
                results.add(name, size + " characters");
            }
        });
        if (flags & 0x100) {
            reader.addWarning("This document is encrypted.");
            return results;
        }
        if (flags & 4) {
            reader.addWarning("This document was changed with incremental saves, so parts of the text can be out of order.");
        }
        const text = decodeString(reader.bytesAt(textStart, Math.min(length, textEnd - textStart)));
        reader.setContent({ type: "text", text: wordCleanText(text) });
    } catch (e) {
        reader.addWarning("Error while reading Word document: " + e);
    }
    return results;
}

// Replaces the special characters. Fields consist of an instruction and a result.
function wordCleanText(text) {
    let previous;
    do {
        previous = text;
        text = text.replace(/\x13[^\x13-\x15]*\x14([^\x13-\x15]*)\x15/g, "$1").replace(/\x13[^\x13-\x15]*\x15/g, "");
    } while (text !== previous);
    return text.replace(/\r\n?|\x0B/g, "\n").replace(/\x07/g, "\t").replace(/\x0C/g, "\n\n").replace(/\x1E/g, "-").replace(/\x01/g, "[Picture]").replace(/[\0-\x08\x0E-\x1F]/g, "").trim();
}
