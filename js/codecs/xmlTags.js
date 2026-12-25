/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Reads the tags of an XML file one after the other, for files that are too large for parseXml().
class XmlTagReader {
    constructor(bytes) {
        this.scanner = new TextScanner(bytes);
        this.name = "";
        // Whether the tag is the end of an element, and whether the element ends in the same tag
        this.isEnd = false;
        this.isEmpty = false;
        this.tag = "";
    }

    // Goes to the next tag. Names have no prefix. Returns false at the end.
    next() {
        const { scanner } = this, { bytes } = scanner;
        for (;;) {
            const start = bytes.indexOf(0x3C, scanner.position);
            if (start < 0) {
                return false;
            }
            let end = start + 1, quote = 0;
            if (bytes[end] === 0x21 && bytes[end + 1] === 0x2D) {
                // A comment
                while (end < bytes.length && !(bytes[end] === 0x3E && bytes[end - 1] === 0x2D && bytes[end - 2] === 0x2D)) {
                    end++;
                }
                scanner.position = end + 1;
                continue;
            }
            for (; end < bytes.length && (quote || bytes[end] !== 0x3E); end++) {
                const byte = bytes[end];
                if (quote ? byte === quote : byte === 0x22 || byte === 0x27) {
                    quote = quote ? 0 : byte;
                }
            }
            scanner.position = end + 1;
            if (end >= bytes.length) {
                return false;
            }
            const first = bytes[start + 1];
            if (first === 0x3F || first === 0x21) {
                continue;
            }
            this.isEnd = first === 0x2F;
            this.isEmpty = bytes[end - 1] === 0x2F;
            // Most tags are short, and this is faster than TextDecoder for them.
            const content = bytes.subarray(start + (this.isEnd ? 2 : 1), this.isEmpty ? end - 1 : end);
            this.tag = content.length < 500 && content.every((byte) => byte < 0x80) ? String.fromCharCode.apply(null, content) : decodeString(content, "utf-8");
            this.name = /^(?:[^\s:]*:)?([^\s:]*)/.exec(this.tag)[1];
            return true;
        }
    }

    // Returns null if there is no such attribute.
    getAttribute(name) {
        const match = new RegExp("\\s(?:[^\\s:=]+:)?" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')").exec(this.tag);
        return match ? this.decode(match[1] === undefined ? match[2] : match[1]) : null;
    }

    getNumber(name) {
        // Attributes are searched for without a regular expression, since models have millions of them.
        const start = this.tag.indexOf(" " + name + "=");
        return start < 0 ? NaN : parseFloat(this.tag.substring(start + name.length + 3));
    }

    // Returns the text up to the next tag.
    readText() {
        const { scanner } = this, { bytes } = scanner, start = scanner.position, end = bytes.indexOf(0x3C, start);
        scanner.position = end < 0 ? bytes.length : end;
        return this.decode(decodeString(bytes.subarray(start, scanner.position), "utf-8")).trim();
    }

    readNumber() {
        this.scanner.skipWhiteSpace();
        return this.scanner.number();
    }

    decode(text) {
        return text.includes("&") ? text.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[\da-f]+);/gi, (match, name) => {
            const code = name[0] !== "#" ? 0 : /^#x/i.test(name) ? parseInt(name.substring(2), 16) : parseInt(name.substring(1), 10);
            return code ? code <= 0x10FFFF ? String.fromCodePoint(code) : "\uFFFD" : { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" }[name.toLowerCase()];
        }) : text;
    }
}
