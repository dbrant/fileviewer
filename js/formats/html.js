/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const HTML_ENTITIES = { nbsp: " ", lt: "<", gt: ">", quot: "\"", amp: "&", apos: "'", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", laquo: "«", raquo: "»" };

// Returns the text of a web page or a formatted mail message.
function htmlToText(html) {
    return html.replace(/<!--[^]*?-->/g, "").replace(/<(style|script|head)\b[^]*?<\/\1\s*>/gi, "").replace(/\s+/g, " ").replace(/<(br|hr|p|div|\/p|\/div|\/tr|\/h\d|\/li|\/table|mbp:pagebreak)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")
        .replace(/&(\w+);/g, (match, name) => HTML_ENTITIES[name] || match).replace(/&#(x?)([0-9a-f]{1,6});/gi, (match, isHex, code) => {
            const value = parseInt(code, isHex ? 16 : 10);
            return value > 0 && value <= 0x10FFFF ? String.fromCodePoint(value) : "";
        }).replace(/[ \t\xA0]*\n[ \t\xA0]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
