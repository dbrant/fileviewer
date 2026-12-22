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
        message = message.toString().replace(/RangeError: Offset is outside.*/, "Unexpected end of data.");
        if (this.warnings.indexOf(message) < 0) {
            this.warnings.push(message);
        }
    };

    this.createImageData = function(bmpWidth, bmpHeight) {
        return new ImageData(bmpWidth, bmpHeight);
    };

    // Returns part of the file as a Blob, clamped to the bounds of the file.
    this.blobAt = function(offset, length, mimeType) {
        var start = Math.min(offset, this.length());
        var size = Math.max(0, Math.min(length, this.length() - start));
        return new Blob([ new Uint8Array(this.dataView.buffer, this.dataView.byteOffset + start, size) ], { type: mimeType || "" });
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

    this.getAsciiStringAt = function(offset, length) {
        var result = "";
        for (var i = 0; i < length; i++) {
            result += String.fromCharCode(this.byteAt(offset + i));
        }
        return result;
    }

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

    this.seek = function(offset, whence) {
        if (whence == 0) {
            this.reset();
            this.skip(offset);
        } else if (whence == 1) {
            this.skip(offset);
        } else if (whence == 2) {
            this.reset();
            this.skip(this.length() + offset);
        }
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

    this.readLongLe = function() {
        var r = this.reader.intLeAt(this.position);
        this.position += 4;
        r = (this.reader.intLeAt(this.position) << 32) + r;
        this.position += 4;
        return r;
    };

    this.readLongBe = function() {
        var r = this.reader.intBeAt(this.position);
        this.position += 4;
        r = (r << 32) + this.reader.intBeAt(this.position);
        this.position += 4;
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

    this.readUtf16BeString = function(length, hasHeader) {
        var result = "";
        if (length <= 2) {
            return result;
        }
        var chars;
        if (hasHeader !== undefined && hasHeader == true) {
            this.skip(2);
            chars = (length - 2) / 2;
        } else {
            chars = length / 2;
        }
        for (var i = 0; i < chars; i++) {
            result += String.fromCharCode(this.readUShortBe());
        }
        return result;
    };

    this.readUtf16LeString = function(length, hasHeader) {
        var result = "";
        if (length <= 2) {
            return result;
        }
        var chars;
        if (hasHeader !== undefined && hasHeader == true) {
            this.skip(2);
            chars = (length - 2) / 2;
        } else {
            chars = length / 2;
        }
        for (var i = 0; i < chars; i++) {
            result += String.fromCharCode(this.readUShortLe());
        }
        return result;
    }
};

function uintToBytesBe(value) {
    var bytes = [];
    bytes.push((value >> 24) & 0xFF);
    bytes.push((value >> 16) & 0xFF);
    bytes.push((value >> 8) & 0xFF);
    bytes.push(value & 0xFF);
    return bytes;
}

function uintToBytesLe(value) {
    var bytes = [];
    bytes.push(value & 0xFF);
    bytes.push((value >> 8) & 0xFF);
    bytes.push((value >> 16) & 0xFF);
    bytes.push((value >> 24) & 0xFF);
    return bytes;
}

function uintToShortsBe(value) {
    var shorts = [];
    shorts.push((value >> 16) & 0xFFFF);
    shorts.push(value & 0xFFFF);
    return shorts;
}

function uintToShortsLe(value) {
    var shorts = [];
    shorts.push(value & 0xFFFF);
    shorts.push((value >> 16) & 0xFFFF);
    return shorts;
}

function wikipediaUrl(title) {
    return "https://en.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_"));
}

function wikiLinkifyString(str) {
    var title = str.replace(/\0/g, "").trim();
    return new ResultLink(title, title.length > 0 ? wikipediaUrl(title) : "");
}

