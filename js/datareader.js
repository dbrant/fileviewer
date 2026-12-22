/*
 Copyright (c) 2016 Dmitry Brant.
 http://dmitrybrant.com

 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at

 http://www.apache.org/licenses/LICENSE-2.0

 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License.
 */

const READER_BLOCK_SIZE = 1 << 17;
const READER_MAX_BLOCKS = 64;
const READER_MAX_REQUEST = 1 << 24;
const READER_MAX_SIZE = 1 << 30;

// How much data a format module should go through at most, if that's not needed to display the
// file. Reading this much takes about a second.
const READER_SCAN_LIMIT = 1 << 26;

// Data that is entirely in memory
class MemoryData {

    constructor(bytes) {
        this.bytes = bytes;
        this.length = bytes.length;
    }

    getPart() {
        return { start: 0, bytes: this.bytes };
    }

    slice(offset, length, mimeType) {
        return new Blob([ this.bytes.subarray(offset, offset + length) ], { type: mimeType });
    }
}

// A file on disk, of which only the parts that are needed are read. The most recent parts are kept
// in memory, in blocks of the same size.
class FileData {

    constructor(file) {
        this.file = file;
        this.length = file.size;
        this.blocks = new Map();
    }

    // Returns { start, bytes }, which includes at least the given range of the file.
    getPart(offset, length) {
        const index = Math.floor(offset / READER_BLOCK_SIZE), start = index * READER_BLOCK_SIZE;
        if (offset + length <= start + READER_BLOCK_SIZE) {
            return { start, bytes: this.getBlock(index) };
        }
        if (length > READER_BLOCK_SIZE) {
            return { start: offset, bytes: this.read(offset, length) };
        }
        const bytes = new Uint8Array(length), first = this.getBlock(index).subarray(offset - start);
        bytes.set(first);
        bytes.set(this.getBlock(index + 1).subarray(0, length - first.length), first.length);
        return { start: offset, bytes };
    }

    getBlock(index) {
        let block = this.blocks.get(index);
        if (block) {
            // Blocks are in order of last use.
            this.blocks.delete(index);
        } else {
            const start = index * READER_BLOCK_SIZE;
            block = this.read(start, Math.min(READER_BLOCK_SIZE, this.length - start));
            if (this.blocks.size >= READER_MAX_BLOCKS) {
                this.blocks.delete(this.blocks.keys().next().value);
            }
        }
        this.blocks.set(index, block);
        return block;
    }

    read(offset, length) {
        const result = new Uint8Array(length);
        for (let position = 0; position < length; position += READER_MAX_REQUEST) {
            this.request(offset + position, result.subarray(position, position + READER_MAX_REQUEST));
        }
        return result;
    }

    // Fills an array from the file without waiting. Browsers have no function for that, other than
    // this kind of request, and only as text. This encoding preserves all bytes in the lower half
    // of each character. The extra character at the start prevents the data from being mistaken
    // for a byte order mark.
    request(offset, output) {
        const url = URL.createObjectURL(new Blob([ "x", this.file.slice(offset, offset + output.length) ]));
        let text = "";
        try {
            const request = new XMLHttpRequest();
            request.open("GET", url, false);
            request.overrideMimeType("text/plain; charset=x-user-defined");
            request.send();
            text = request.responseText;
        } catch (e) {
            // Has the same consequence as incomplete data.
        } finally {
            URL.revokeObjectURL(url);
        }
        if (text.length !== output.length + 1) {
            throw new Error("The file can't be read. It might have been changed, moved, or deleted.");
        }
        for (let i = 0; i < output.length; i++) {
            output[i] = text.charCodeAt(i + 1);
        }
    }

    slice(offset, length, mimeType) {
        return this.file.slice(offset, offset + length, mimeType);
    }
}

// Returns a DataReader for a file.
async function openFileReader(file) {
    const data = new FileData(file);
    if (file.size > 0) {
        try {
            data.getBlock(0);
        } catch (e) {
            // Perhaps the browser doesn't support reading without waiting. If so, load all of it.
            return new DataReader(new Uint8Array(await file.arrayBuffer()));
        }
    }
    return new DataReader(data);
}

/*
 Reads binary data from a file, or from an array of bytes. Offsets are relative to the start of
 the reader's range. The functions that return a number throw a RangeError if it's not entirely
 within the range.

 Files can be larger than the available memory, and only the parts that are used are loaded. So
 don't ask for all of the data at once, unless it's to decode something that takes as much memory
 anyway, such as an image.
 */
class DataReader {

    constructor(data, start, length) {
        this.data = ArrayBuffer.isView(data) ? new MemoryData(data) : data;
        this.start = start || 0;
        this.size = length === undefined ? this.data.length - this.start : length;
        // The part of the data that was used last
        this.view = new DataView(new ArrayBuffer(0));
        this.viewStart = 0;

        // What the format module produced, besides the structure tree that it returns.
        this.content = null;
        this.fallbackContent = null;
        this.embeddedPreview = null;
        this.formatDetails = null;
        this.warnings = [];
    }

    length() {
        return this.size;
    }

    // Sets what gets displayed for this file. The content's type selects the viewer
    // (see ContentViewers in js/app/document.js).
    setContent(content) {
        this.content = content;
    }

    // Offers something to display if the browser turns out not to support a format that
    // it's supposed to. The function is called only in that case, and returns the content.
    setFallbackContent(getContent) {
        this.fallbackContent = getContent;
    }

    // Offers an image found inside the file (thumbnail, cover art), which is displayed
    // if the file itself can't be.
    setEmbeddedPreview(blob) {
        this.embeddedPreview = blob;
    }

    // Tells which format the file really has, if that takes more than looking at its first few
    // bytes. The details are properties of FileFormat, such as name and description.
    setFormatDetails(details) {
        this.formatDetails = details;
    }

    // Reports a problem to the user.
    addWarning(message) {
        message = message.toString().replace(/RangeError: (Offset is outside|Out of bounds|out of bounds|argument|Unexpected end).*/, "Unexpected end of data.");
        if (!this.warnings.includes(message)) {
            this.warnings.push(message);
        }
    }

    // Makes this.view include the given range, and returns the range's position in it.
    locate(offset, length) {
        const position = offset - this.viewStart;
        if (position >= 0 && position + length <= this.view.byteLength) {
            return position;
        }
        if (!(offset >= 0 && offset + length <= this.size)) {
            throw new RangeError("Unexpected end of data.");
        }
        const part = this.data.getPart(this.start + offset, length);
        const partStart = part.start - this.start;
        this.viewStart = Math.max(0, partStart);
        const end = Math.min(this.size, partStart + part.bytes.length);
        this.view = new DataView(part.bytes.buffer, part.bytes.byteOffset + this.viewStart - partStart, end - this.viewStart);
        return offset - this.viewStart;
    }

    // Fits a range into the bounds of the data. Without a length, it extends to the end.
    clampRange(offset, length) {
        const start = Math.max(0, Math.min(offset, this.size)) || 0;
        return { start, size: Math.max(0, Math.min(length === undefined ? Infinity : length, this.size - start)) || 0 };
    }

    // Returns part of the data, clamped to its bounds. This can be shared with other users of the
    // data, so don't modify it.
    bytesAt(offset, length) {
        const { start, size } = this.clampRange(offset, length);
        if (size === 0) {
            return new Uint8Array(0);
        }
        if (size > READER_MAX_SIZE) {
            throw new Error("This data is too large to load.");
        }
        if (size > READER_BLOCK_SIZE) {
            // Don't hold on to it.
            const part = this.data.getPart(this.start + start, size);
            const position = this.start + start - part.start;
            return part.bytes.subarray(position, position + size);
        }
        const position = this.locate(start, size);
        return new Uint8Array(this.view.buffer, this.view.byteOffset + position, size);
    }

    // Does the same, but returns a DataView.
    viewAt(offset, length) {
        const bytes = this.bytesAt(offset, length);
        return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    // Returns part of the data as a Blob, clamped to its bounds. This doesn't load it.
    blobAt(offset, length, mimeType) {
        const { start, size } = this.clampRange(offset, length);
        return this.data.slice(this.start + start, size, mimeType || "");
    }

    // Returns a reader for a file that is embedded in this one, in which offsets start from
    // zero. Its warnings are passed on, but not its content.
    subReader(offset, length) {
        const { start, size } = this.clampRange(offset, length);
        const result = new DataReader(this.data, this.start + start, size);
        result.addWarning = this.addWarning.bind(this);
        return result;
    }

    // Checks for a signature, given as an ASCII string or an array of bytes.
    // Returns false if it would extend past the end of the data.
    matches(offset, signature) {
        if (!(offset >= 0 && offset + signature.length <= this.size)) {
            return false;
        }
        for (let i = 0; i < signature.length; i++) {
            if (this.byteAt(offset + i) !== (typeof signature === "string" ? signature.charCodeAt(i) : signature[i])) {
                return false;
            }
        }
        return true;
    }

    // Returns the position of the first signature that starts within the given range, or -1.
    indexOf(signature, start, end) {
        const first = typeof signature === "string" ? signature.charCodeAt(0) : signature[0];
        end = Math.min(end === undefined ? Infinity : end, this.size);
        while (start < end) {
            const position = this.locate(start, 1);
            const bytes = new Uint8Array(this.view.buffer, this.view.byteOffset, Math.min(this.view.byteLength, end - this.viewStart));
            const found = bytes.indexOf(first, position);
            if (found < 0) {
                start = this.viewStart + bytes.length;
                continue;
            }
            start = this.viewStart + found;
            if (signature.length === 1 || this.matches(start, signature)) {
                return start;
            }
            start++;
        }
        return -1;
    }

    byteAt(offset) {
        const position = this.locate(offset, 1);
        return this.view.getUint8(position);
    }

    sbyteAt(offset) {
        const position = this.locate(offset, 1);
        return this.view.getInt8(position);
    }

    // These two are for formats in which the byte order can vary.
    ushortAt(offset, littleEndian) {
        const position = this.locate(offset, 2);
        return this.view.getUint16(position, littleEndian);
    }

    uintAt(offset, littleEndian) {
        const position = this.locate(offset, 4);
        return this.view.getUint32(position, littleEndian);
    }

    ushortLeAt(offset) {
        return this.ushortAt(offset, true);
    }

    ushortBeAt(offset) {
        return this.ushortAt(offset, false);
    }

    shortLeAt(offset) {
        const position = this.locate(offset, 2);
        return this.view.getInt16(position, true);
    }

    shortBeAt(offset) {
        const position = this.locate(offset, 2);
        return this.view.getInt16(position, false);
    }

    uintLeAt(offset) {
        return this.uintAt(offset, true);
    }

    uintBeAt(offset) {
        return this.uintAt(offset, false);
    }

    intLeAt(offset) {
        const position = this.locate(offset, 4);
        return this.view.getInt32(position, true);
    }

    intBeAt(offset) {
        const position = this.locate(offset, 4);
        return this.view.getInt32(position, false);
    }

    floatLeAt(offset) {
        const position = this.locate(offset, 4);
        return this.view.getFloat32(position, true);
    }

    floatBeAt(offset) {
        const position = this.locate(offset, 4);
        return this.view.getFloat32(position, false);
    }

    doubleLeAt(offset) {
        const position = this.locate(offset, 8);
        return this.view.getFloat64(position, true);
    }

    doubleBeAt(offset) {
        const position = this.locate(offset, 8);
        return this.view.getFloat64(position, false);
    }

    // The 64-bit functions are exact up to 2^53, which is more than any file size or offset.
    ulongLeAt(offset) {
        return this.uintLeAt(offset + 4) * 0x100000000 + this.uintLeAt(offset);
    }

    ulongBeAt(offset) {
        return this.uintBeAt(offset) * 0x100000000 + this.uintBeAt(offset + 4);
    }

    longLeAt(offset) {
        return this.intLeAt(offset + 4) * 0x100000000 + this.uintLeAt(offset);
    }

    longBeAt(offset) {
        return this.intBeAt(offset) * 0x100000000 + this.uintBeAt(offset + 4);
    }

    // One character per byte, so this also works for searching in binary data.
    getAsciiStringAt(offset, length) {
        let result = "";
        for (let i = 0; i < length; i++) {
            result += String.fromCharCode(this.byteAt(offset + i));
        }
        return result;
    }

    // Decodes text up to the first null character, if any. The encoding is a name that
    // TextDecoder accepts. The range is clamped to the bounds of the data.
    getStringAt(offset, length, encoding) {
        return decodeString(this.bytesAt(offset, length), encoding);
    }
}

// Reads data in sequence.
class DataStream {

    constructor(reader, initialOffset) {
        this.reader = reader;
        this.initialOffset = initialOffset || 0;
        this.position = this.initialOffset;
    }

    length() {
        return this.reader.length();
    }

    eof() {
        return this.position >= this.length();
    }

    skip(offset) {
        this.position += offset;
        if (this.position < 0) {
            this.position = 0;
        }
    }

    // The offset is relative to the initial position (whence = 0), the current position (1),
    // or the end of the file (2).
    seek(offset, whence) {
        const origin = whence === 1 ? this.position : whence === 2 ? this.length() : this.initialOffset;
        this.position = Math.max(0, origin + offset);
    }

    readByte() {
        const b = this.reader.byteAt(this.position);
        this.position++;
        return b;
    }

    readUShortLe() {
        const r = this.reader.ushortLeAt(this.position);
        this.position += 2;
        return r;
    }

    readUShortBe() {
        const r = this.reader.ushortBeAt(this.position);
        this.position += 2;
        return r;
    }

    readShortLe() {
        const r = this.reader.shortLeAt(this.position);
        this.position += 2;
        return r;
    }

    readShortBe() {
        const r = this.reader.shortBeAt(this.position);
        this.position += 2;
        return r;
    }

    readUIntLe() {
        const r = this.reader.uintLeAt(this.position);
        this.position += 4;
        return r;
    }

    readUIntBe() {
        const r = this.reader.uintBeAt(this.position);
        this.position += 4;
        return r;
    }

    readIntLe() {
        const r = this.reader.intLeAt(this.position);
        this.position += 4;
        return r;
    }

    readIntBe() {
        const r = this.reader.intBeAt(this.position);
        this.position += 4;
        return r;
    }

    readULongLe() {
        const r = this.reader.ulongLeAt(this.position);
        this.position += 8;
        return r;
    }

    readULongBe() {
        const r = this.reader.ulongBeAt(this.position);
        this.position += 8;
        return r;
    }

    readLongLe() {
        const r = this.reader.longLeAt(this.position);
        this.position += 8;
        return r;
    }

    readLongBe() {
        const r = this.reader.longBeAt(this.position);
        this.position += 8;
        return r;
    }

    readFloatLe() {
        const r = this.reader.floatLeAt(this.position);
        this.position += 4;
        return r;
    }

    readFloatBe() {
        const r = this.reader.floatBeAt(this.position);
        this.position += 4;
        return r;
    }

    readDoubleLe() {
        const r = this.reader.doubleLeAt(this.position);
        this.position += 8;
        return r;
    }

    readDoubleBe() {
        const r = this.reader.doubleBeAt(this.position);
        this.position += 8;
        return r;
    }

    readAsciiString(length) {
        let result = "";
        for (let i = 0; i < length; i++) {
            result += String.fromCharCode(this.readByte());
        }
        return result;
    }

    // Decodes a string that takes up the given number of bytes, stopping at a null character.
    readString(length, encoding) {
        const result = this.reader.getStringAt(this.position, length, encoding);
        this.position += length;
        return result;
    }
}

const stringDecoders = {};

// Decodes text up to the first null character, if any. Without an encoding, it's Windows-1252.
function decodeString(bytes, encoding) {
    encoding = encoding || "windows-1252";
    if (!stringDecoders[encoding]) {
        stringDecoders[encoding] = new TextDecoder(encoding);
    }
    const result = stringDecoders[encoding].decode(bytes);
    const end = result.indexOf("\0");
    return end >= 0 ? result.substring(0, end) : result;
}

function wikipediaUrl(title) {
    return "https://en.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_"));
}

function wikiLinkifyString(str) {
    const title = str.replace(/\0/g, "").trim();
    return new ResultLink(title, title.length > 0 ? wikipediaUrl(title) : "");
}
