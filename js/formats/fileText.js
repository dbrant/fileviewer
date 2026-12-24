/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Browsers become unresponsive when laying out much more text than this.
var textMaxBytes = 4 * 1024 * 1024;

function parseText(reader)
{
    var results = new ResultNode("Text structure");
    var truncated = reader.length() > textMaxBytes;
    var bytes = reader.bytesAt(0, textMaxBytes);

    var encoding = "utf-8";
    var byteOrderMark = true;
    if (reader.matches(0, [ 0xFF, 0xFE ])) {
        encoding = "utf-16le";
    } else if (reader.matches(0, [ 0xFE, 0xFF ])) {
        encoding = "utf-16be";
    } else if (!reader.matches(0, [ 0xEF, 0xBB, 0xBF ])) {
        byteOrderMark = false;
    }

    var text;
    try {
        // In stream mode, a character that is cut off at the end is not an error.
        text = new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: truncated });
    } catch(e) {
        if (!byteOrderMark) {
            encoding = "windows-1252";
        }
        text = new TextDecoder(encoding).decode(bytes);
    }

    results.add("Encoding", encoding.toUpperCase());
    results.add("Byte order mark", byteOrderMark ? "Yes" : "No");
    if (!truncated) {
        var crlf = (text.match(/\r\n/g) || []).length;
        var lf = (text.match(/\n/g) || []).length - crlf;
        var cr = (text.match(/\r/g) || []).length - crlf;
        var node = results.add("Line breaks", crlf + lf + cr);
        if (crlf > 0) { node.add("CR LF (DOS, Windows)", crlf); }
        if (lf > 0) { node.add("LF (Unix)", lf); }
        if (cr > 0) { node.add("CR (classic Mac OS)", cr); }
    }

    reader.setContent({
        type: "text",
        text: text,
        note: truncated ? "This file is too large to display in full. Only the first " + (textMaxBytes / 1048576) + " MB is shown." : ""
    });
    return results;
}
