/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const INNER_FILE_MAX_SIZE = 1 << 28;
const INNER_FILE_MAX_DEPTH = 4;

/*
 For files that consist of a single other file in compressed form: detects the format of that file, adds its structure to
 the tree, and shows its content. The name is only used for formats that can't be recognized in another way.
 */
function addInnerFile(results, reader, bytes, name) {
    const inner = new DataReader(bytes), format = detectFileFormat(inner, name);
    const node = results.add("Contents", format === UnknownFileFormat ? "Unknown type of file" : format.name);
    node.add("Size", bytes.length + " bytes");
    // A file can even consist of itself.
    inner.innerDepth = (reader.innerDepth || 0) + 1;
    if (format === UnknownFileFormat || inner.innerDepth > INNER_FILE_MAX_DEPTH) {
        return;
    }
    const listed = FileFormatList.find((item) => item === format || item === Object.getPrototypeOf(format));
    loadFormatScripts(listed.name);
    if (format.parse) {
        node.addResult(format.parse(inner));
    }
    const { name: typeName, description, native, mimeType, soundTypes } = Object.assign(Object.create(format), inner.formatDetails);
    node.value = typeName;
    node.nodes.splice(1, 0, new ResultNode("Type", description));
    inner.warnings.forEach((warning) => reader.addWarning(warning));
    if (inner.content) {
        reader.setContent(inner.content);
    } else if (native) {
        reader.setContent({ type: native, blob: inner.blobAt(0, inner.length(), mimeType), cover: inner.embeddedPreview, soundTypes });
    }
    if (inner.fallbackContent) {
        reader.setFallbackContent(inner.fallbackContent);
    }
    if (inner.embeddedPreview) {
        reader.setEmbeddedPreview(inner.embeddedPreview);
    }
}
