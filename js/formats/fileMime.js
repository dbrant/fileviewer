/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Mail messages and saved web pages (RFC 5322 and RFC 2045)

const MIME_MAX_SIZE = 1 << 27;
const MIME_MAX_DEPTH = 8;
const MIME_MAX_PARTS = 2000;
const MIME_MAX_PICTURES = 200;

function parseMime(reader) {
    const results = new ResultNode("MIME structure");
    try {
        const source = reader.getAsciiStringAt(0, Math.min(reader.length(), MIME_MAX_SIZE)), message = mimeParsePart(source, 0), texts = [], pictures = [];
        if (/^Received:|^Message-ID:/im.test(source.substring(0, 8192)) && !/^(From: <?"?Saved by|Snapshot-Content-Location:)/im.test(source.substring(0, 4096))) {
            reader.setFormatDetails({ name: "EML", description: "Mail message.", extensions: [ "eml" ], wikiTitle: "MIME" });
        }
        const addPart = (node, part) => {
            const headers = node.add("Headers", part.headers.length);
            part.headers.forEach(([ name, value ]) => headers.add(name, mimeDecodeWords(value)));
            if (part.parts) {
                part.parts.forEach((child, i) => addPart(node.add("Part " + (i + 1), child.type), child));
                return;
            }
            const bytes = part.getBytes();
            node.add("Size", bytes.length + " bytes");
            if (part.type.startsWith("image/") && pictures.length < MIME_MAX_PICTURES) {
                const blob = part.type === "image/svg+xml" ? null : addInnerPicture(node, "Picture", reader, bytes);
                if (blob) {
                    pictures.push(blob);
                }
            } else if (/^text\/(plain|html)$/.test(part.type) && !/^attachment/i.test(part.getHeader("Content-Disposition"))) {
                const text = mimeDecodeText(bytes, part.parameters.charset);
                texts.push({ isHtml: part.type === "text/html", text: part.type === "text/html" ? htmlToText(text) : text, parent: part.parent });
            }
        };
        addPart(results, message);
        // Mail often contains the same text both with and without formatting.
        const shown = texts.filter((item) => !(item.isHtml && item.parent && item.parent.type === "multipart/alternative" && texts.some((other) => !other.isHtml && other.parent === item.parent)));
        const get = (name) => mimeDecodeWords(message.getHeader(name)), summary = [ "From", "To", "Cc", "Date", "Subject" ].filter(get).map((name) => name + ": " + get(name)).join("\n");
        reader.setContent({ type: "text", text: (summary + "\n\n" + shown.map(({ text }) => text.trim()).join("\n\n")).trim(), note: source.length < reader.length() ? "Only the start of this file is shown." : "" });
    } catch (e) {
        reader.addWarning("Error while reading MIME: " + e);
    }
    return results;
}

function mimeParsePart(source, depth, parent = null) {
    const split = /\r?\n\r?\n|\r\r/.exec(source), head = split ? source.substring(0, split.index) : source, body = split ? source.substring(split.index + split[0].length) : "";
    // Long lines are folded: the rest starts with a space.
    const headers = head.replace(/(\r?\n|\r)[ \t]+/g, " ").split(/\r?\n|\r/).map((line) => /^([!-9;-~]+)\s*:\s*(.*)$/.exec(line)).filter(Boolean).map(([ , name, value ]) => [ name, value ]);
    const getHeader = (name) => (headers.find(([ key ]) => key.toLowerCase() === name.toLowerCase()) || [ "", "" ])[1];
    const parameters = {}, contentType = getHeader("Content-Type");
    contentType.replace(/;\s*([\w*-]+)\s*=\s*("([^"]*)"|[^;\s]*)/g, (match, name, value, quoted) => { parameters[name.toLowerCase()] = quoted !== undefined ? quoted : value; });
    const part = { headers, getHeader, parameters, parent, type: contentType.split(";")[0].trim().toLowerCase() || "text/plain", parts: null, getBytes: () => mimeDecodeBody(body, getHeader("Content-Transfer-Encoding").trim().toLowerCase()) };
    if (part.type.startsWith("multipart/") && parameters.boundary && depth < MIME_MAX_DEPTH) {
        const boundary = "--" + parameters.boundary;
        part.parts = [];
        let position = body.startsWith(boundary) ? 0 : body.indexOf("\n" + boundary) + 1;
        while (part.parts.length < MIME_MAX_PARTS && body.startsWith(boundary, position) && !body.startsWith("--", position + boundary.length)) {
            const start = body.indexOf("\n", position) + 1, next = start > 0 ? body.indexOf("\n" + boundary, start - 1) : -1;
            if (start === 0) {
                break;
            }
            part.parts.push(mimeParsePart(body.substring(start, next < 0 ? body.length : next).replace(/\r$/, ""), depth + 1, part));
            if (next < 0) {
                break;
            }
            position = next + 1;
        }
    }
    return part;
}

function mimeDecodeBody(body, encoding) {
    if (encoding === "base64") {
        const text = body.replace(/[^A-Za-z0-9+/]/g, ""), decoded = atob(text.substring(0, text.length - (text.length % 4 === 1 ? 1 : 0)));
        return Uint8Array.from(decoded, (c) => c.charCodeAt(0));
    }
    const text = encoding === "quoted-printable" ? body.replace(/=[ \t]*\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (match, hex) => String.fromCharCode(parseInt(hex, 16))) : body;
    return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

function mimeDecodeText(bytes, charset) {
    try {
        return new TextDecoder(charset || "utf-8").decode(bytes);
    } catch (e) {
        return decodeText(bytes);
    }
}

// Decodes text such as =?utf-8?B?...?= in headers. Spaces between such parts don't count.
function mimeDecodeWords(value) {
    const text = value.replace(/(\?=)\s+(=\?)/g, "$1$2").replace(/=\?([^?\s]+)\?([BbQq])\?([^?]*)\?=/g, (match, charset, encoding, data) => {
        const isBase64 = encoding.toLowerCase() === "b";
        return mimeDecodeText(mimeDecodeBody(isBase64 ? data : data.replace(/_/g, " "), isBase64 ? "base64" : "quoted-printable"), charset.replace(/\*.*$/, ""));
    });
    // Without any encoding, it can only be UTF-8 or something older.
    return /[\x80-\xFF]/.test(text) && !/[^\0-\xFF]/.test(text) ? decodeText(Uint8Array.from(text, (c) => c.charCodeAt(0))) : text;
}
