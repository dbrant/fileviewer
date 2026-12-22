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

var DataReader = function(dView) {
    this.dataView = dView;

    // What the format module produced, besides the structure tree that it returns.
    this.content = null;
    this.fallbackContent = null;
    this.embeddedPreview = null;
    this.warnings = [];

    // Sets what gets displayed for this file. The content's type selects the viewer
    // (see ContentViewers in js/app/document.js).
    this.setContent = function(content) {
        this.content = content;
    };

    // Offers an image found inside the file (thumbnail, cover art), which is displayed
    // if the file itself can't be.
    this.setEmbeddedPreview = function(blob) {
        this.embeddedPreview = blob;
    };

    // Reports a problem to the user.
    this.addWarning = function(message) {
        message = message.toString().replace(/RangeError: (Offset is outside|Out of bounds|out of bounds|argument).*/, "Unexpected end of data.");
        if (this.warnings.indexOf(message) < 0) {
            this.warnings.push(message);
        }
    };

    this.createImageData = function(bmpWidth, bmpHeight) {
        return new ImageData(bmpWidth, bmpHeight);
    };

    // Offers something to display if the browser turns out not to support a format that
    // it's supposed to. The function is called only in that case, and returns the content.
    this.setFallbackContent = function(getContent) {
        this.fallbackContent = getContent;
    };

    // Returns part of the file, clamped to the bounds of the file. This is a view of the
    // file's data and not a copy, so don't modify it.
    this.bytesAt = function(offset, length) {
        var start = Math.max(0, Math.min(offset, this.length()));
        var size = Math.max(0, Math.min(length === undefined ? Infinity : length, this.length() - start));
        return new Uint8Array(this.dataView.buffer, this.dataView.byteOffset + start, size);
    };

    // Returns part of the file as a Blob, clamped to the bounds of the file.
    this.blobAt = function(offset, length, mimeType) {
        return new Blob([ this.bytesAt(offset, length) ], { type: mimeType || "" });
    };

    // Returns a reader for a file that is embedded in this one, in which offsets start from
    // zero. Its warnings are passed on, but not its content.
    this.subReader = function(offset, length) {
        var bytes = this.bytesAt(offset, length);
        var result = new DataReader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        result.addWarning = this.addWarning.bind(this);
        return result;
    };

    // Checks for a signature, given as an ASCII string or an array of bytes.
    // Returns false if it would extend past the end of the file.
    this.matches = function(offset, signature) {
        if (offset + signature.length > this.length()) {
            return false;
        }
        for (var i = 0; i < signature.length; i++) {
            var expected = typeof signature === "string" ? signature.charCodeAt(i) : signature[i];
            if (this.byteAt(offset + i) !== expected) {
                return false;
            }
        }
        return true;
    };

    this.length = function() {
        return this.dataView.byteLength;
    };

    this.byteAt = function(offset) {
        return this.dataView.getUint8(offset);
    };

    this.ushortLeAt = function(offset) {
        return this.dataView.getUint16(offset, true);
    };

    this.ushortBeAt = function(offset) {
        return this.dataView.getUint16(offset, false);
    };

    this.shortLeAt = function(offset) {
        return this.dataView.getInt16(offset, true);
    };

    this.shortBeAt = function(offset) {
        return this.dataView.getInt16(offset, false);
    };

    this.uintLeAt = function(offset) {
        return this.dataView.getUint32(offset, true);
    };

    this.uintBeAt = function(offset) {
        return this.dataView.getUint32(offset, false);
    };

    this.intLeAt = function(offset) {
        return this.dataView.getInt32(offset, true);
    };

    this.intBeAt = function(offset) {
        return this.dataView.getInt32(offset, false);
    };

    this.floatLeAt = function(offset) {
        return this.dataView.getFloat32(offset, true);
    };

    this.floatBeAt = function(offset) {
        return this.dataView.getFloat32(offset, false);
    };

    this.doubleLeAt = function(offset) {
        return this.dataView.getFloat64(offset, true);
    };

    this.doubleBeAt = function(offset) {
        return this.dataView.getFloat64(offset, false);
    };

    // The 64-bit functions are exact up to 2^53, which is more than any file size or offset.
    this.ulongLeAt = function(offset) {
        return this.uintLeAt(offset + 4) * 0x100000000 + this.uintLeAt(offset);
    };

    this.ulongBeAt = function(offset) {
        return this.uintBeAt(offset) * 0x100000000 + this.uintBeAt(offset + 4);
    };

    this.longLeAt = function(offset) {
        return this.intLeAt(offset + 4) * 0x100000000 + this.uintLeAt(offset);
    };

    this.longBeAt = function(offset) {
        return this.intBeAt(offset) * 0x100000000 + this.uintBeAt(offset + 4);
    };

    // One character per byte, so this also works for searching in binary data.
    this.getAsciiStringAt = function(offset, length) {
        var result = "";
        for (var i = 0; i < length; i++) {
            result += String.fromCharCode(this.byteAt(offset + i));
        }
        return result;
    };

    // Decodes text up to the first null character, if any. The encoding is a name that
    // TextDecoder accepts. The range is clamped to the bounds of the file.
    this.getStringAt = function(offset, length, encoding) {
        return decodeString(this.bytesAt(offset, length), encoding);
    };

};

var DataStream = function(dReader, initialOffset) {
    this.reader = dReader;
    this.initialOffset = initialOffset || 0;
    this.position = this.initialOffset;

    this.length = function() {
        return this.reader.length();
    };

    this.eof = function() {
        return this.position >= this.length();
    };

    this.reset = function() {
        this.position = this.initialOffset;
    };

    this.skip = function(offset) {
        this.position += offset;
        if (this.position < 0) {
            this.position = 0;
        }
    };

    // The offset is relative to the initial position (whence = 0), the current position (1),
    // or the end of the file (2).
    this.seek = function(offset, whence) {
        var origin = whence == 1 ? this.position : whence == 2 ? this.length() : this.initialOffset;
        this.position = Math.max(0, origin + offset);
    };

    this.readByte = function() {
        var b = this.reader.byteAt(this.position);
        this.position++;
        return b;
    };

    this.readUShortLe = function() {
        var r = this.reader.ushortLeAt(this.position);
        this.position += 2;
        return r;
    };

    this.readUShortBe = function() {
        var r = this.reader.ushortBeAt(this.position);
        this.position += 2;
        return r;
    };

    this.readShortLe = function() {
        var r = this.reader.shortLeAt(this.position);
        this.position += 2;
        return r;
    };

    this.readShortBe = function() {
        var r = this.reader.shortBeAt(this.position);
        this.position += 2;
        return r;
    };

    this.readUIntLe = function() {
        var r = this.reader.uintLeAt(this.position);
        this.position += 4;
        return r;
    };

    this.readUIntBe = function() {
        var r = this.reader.uintBeAt(this.position);
        this.position += 4;
        return r;
    };

    this.readIntLe = function() {
        var r = this.reader.intLeAt(this.position);
        this.position += 4;
        return r;
    };

    this.readIntBe = function() {
        var r = this.reader.intBeAt(this.position);
        this.position += 4;
        return r;
    };

    this.readULongLe = function() {
        var r = this.reader.ulongLeAt(this.position);
        this.position += 8;
        return r;
    };

    this.readULongBe = function() {
        var r = this.reader.ulongBeAt(this.position);
        this.position += 8;
        return r;
    };

    this.readLongLe = function() {
        var r = this.reader.longLeAt(this.position);
        this.position += 8;
        return r;
    };

    this.readLongBe = function() {
        var r = this.reader.longBeAt(this.position);
        this.position += 8;
        return r;
    };

    this.readFloatLe = function() {
        var r = this.reader.floatLeAt(this.position);
        this.position += 4;
        return r;
    };

    this.readFloatBe = function() {
        var r = this.reader.floatBeAt(this.position);
        this.position += 4;
        return r;
    };

    this.readDoubleLe = function() {
        var r = this.reader.doubleLeAt(this.position);
        this.position += 8;
        return r;
    };

    this.readDoubleBe = function() {
        var r = this.reader.doubleBeAt(this.position);
        this.position += 8;
        return r;
    };

    this.readBytes = function(length) {
        var bytes = [];
        for (var i = 0; i < length; i++) {
            bytes.push(this.readByte());
        }
        return bytes;
    };

    this.readAsciiString = function(length) {
        var result = "";
        for (var i = 0; i < length; i++) {
            result += String.fromCharCode(this.readByte());
        }
        return result;
    };

    // Decodes a string that takes up the given number of bytes, stopping at a null character.
    this.readString = function(length, encoding) {
        var result = this.reader.getStringAt(this.position, length, encoding);
        this.position += length;
        return result;
    };
};

const stringDecoders = {};

// Decodes text up to the first null character, if any. Without an encoding, it's Windows-1252.
function decodeString(bytes, encoding) {
    encoding = encoding || "windows-1252";
    if (!stringDecoders[encoding]) {
        stringDecoders[encoding] = new TextDecoder(encoding);
    }
    var result = stringDecoders[encoding].decode(bytes);
    var end = result.indexOf("\0");
    return end >= 0 ? result.substring(0, end) : result;
}

function wikipediaUrl(title) {
    return "https://en.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_"));
}

function wikiLinkifyString(str) {
    var title = str.replace(/\0/g, "").trim();
    return new ResultLink(title, title.length > 0 ? wikipediaUrl(title) : "");
}
