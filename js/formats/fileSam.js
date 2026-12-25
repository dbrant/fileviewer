/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Documents of Ami Pro, a word processor for Windows. These are text files with sections, whose lines are indented by their level.

const SAM_DESCRIPTION = [ "Description", null, null, null, "Keywords" ];

function parseSam(reader) {
    const results = new ResultNode("Ami Pro structure");
    try {
        const source = decodeString(reader.bytesAt(0)), documentStart = source.search(/^\[edoc\]/m), header = documentStart < 0 ? source : source.substring(0, documentStart), sections = new Map();
        let lines = null;
        header.split(/\r\n|\r|\n/).forEach((line) => {
            const match = /^\[(\w+)\]$/.exec(line);
            if (match) {
                lines = [];
                sections.set(match[1], (sections.get(match[1]) || []).concat([ lines ]));
            } else if (lines) {
                lines.push(line.trim());
            }
        });
        const getValue = (name) => sections.has(name) ? sections.get(name)[0].filter(Boolean).join(", ") : "";
        [ [ "ver", "Version" ], [ "sty", "Style sheet" ], [ "charset", "Character set" ], [ "prn", "Printer" ], [ "files", "Linked files" ] ].forEach(([ name, title ]) => {
            if (getValue(name)) {
                results.add(title, getValue(name));
            }
        });
        const description = sections.has("desc") ? sections.get("desc")[0] : [];
        SAM_DESCRIPTION.forEach((name, i) => {
            if (name && description[i]) {
                results.add(name, description[i]);
            }
        });
        [ [ 7, "Created" ], [ 5, "Changed" ] ].forEach(([ index, name ]) => {
            const time = Number(description[index]);
            if (time > 0) {
                results.add(name, formatDate(time * 1000));
            }
        });
        if (sections.has("tag")) {
            const styles = sections.get("tag"), node = results.add("Paragraph styles", styles.length);
            styles.forEach((style) => {
                const font = style.indexOf("[fnt]");
                node.add(style[0], font >= 0 ? style[font + 1] + ", " + Number(style[font + 2]) / 20 + " points" : undefined);
            });
        }
        if (documentStart >= 0) {
            // The text ends with a line that has only the closing bracket, and can be followed by pictures.
            const body = source.substring(documentStart).replace(/^\[edoc\]\s*/, ""), end = body.search(/^>\s*$/m), text = samGetText(end < 0 ? body : body.substring(0, end));
            reader.setContent({ type: "text", text });
        }
        // The position of the list is at the end of the file.
        const end = reader.length(), listStart = Number(reader.getStringAt(end - 10, 10));
        const list = listStart > 0 && listStart < end ? reader.getStringAt(listStart, Math.min(end - listStart, 100000)).split(/\r?\n/) : [];
        const files = list.map((line) => /^(\S+ ?\.\w+) (\d+) (\d+)/.exec(line)).filter(Boolean);
        if (files.length > 0) {
            const node = results.add("Embedded files", files.length);
            files.forEach(([ , name, start, size ]) => {
                if (Number(size) > 0 && Number(start) + Number(size) <= reader.length()) {
                    addInnerPicture(node, name, reader, reader.bytesAt(Number(start), Number(size)));
                } else {
                    node.add(name);
                }
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading Ami Pro document: " + e);
    }
    return results;
}

// Lines are wrapped, and paragraphs end with an empty one. Formats and special characters are in angle brackets.
function samGetText(text) {
    return text.replace(/\r\n?/g, "\n").split(/\n\n/).map((paragraph) => paragraph
        .replace(/^@[^@\n]*@/, "")
        .replace(/\n/g, "")
        .replace(/<<>/g, "\x01").replace(/<>>/g, "\x02")
        .replace(/<\/R>/g, "’").replace(/<\/([^<>])>/g, "$1")
        .replace(/<\\(.)>/g, (match, c) => String.fromCharCode(c.charCodeAt(0) | 0x80)).replace(/<\[>/g, "[").replace(/@@/g, "@")
        .replace(/<[^<>]*>/g, "")
        .replace(/\x01/g, "<").replace(/\x02/g, ">")).join("\n").trim();
}
