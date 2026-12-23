/*
 Copyright (c) 2026 Dmitry Brant.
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

/*
 The text of DXF drawings: formatting codes, fonts, and the layout of paragraphs.

 The layout functions return a list of chunks, each of which is drawn as one piece:
 { x, y, height, widthFactor, slant, anchor, length, spans }
 The position is the baseline, with y pointing upwards. The anchor is "start", "middle" or "end".
 If there's a length, the text is stretched or squeezed to it. A span is { text, style }.
 */

// The height of a text is that of its capital letters, relative to which this is the size of the font.
const DXF_FONT_SIZE_RATIO = 1 / 0.716;
const DXF_LINE_SPACING = 5 / 3;
const DXF_STACK_SIZE = 0.7;

// Windows fonts, by the name of their file
const DXF_FONT_FILES = {
    arial: [ "Arial" ], arialbd: [ "Arial", true ], ariali: [ "Arial", false, true ], arialbi: [ "Arial", true, true ], arialn: [ "Arial Narrow" ], arialnb: [ "Arial Narrow", true ], ariblk: [ "Arial Black" ],
    times: [ "Times New Roman" ], timesbd: [ "Times New Roman", true ], timesi: [ "Times New Roman", false, true ], timesbi: [ "Times New Roman", true, true ],
    cour: [ "Courier New" ], courbd: [ "Courier New", true ], couri: [ "Courier New", false, true ], verdana: [ "Verdana" ], verdanab: [ "Verdana", true ], tahoma: [ "Tahoma" ], tahomabd: [ "Tahoma", true ],
    calibri: [ "Calibri" ], calibrib: [ "Calibri", true ], comic: [ "Comic Sans MS" ], georgia: [ "Georgia" ], gothic: [ "Century Gothic" ], impact: [ "Impact" ], trebuc: [ "Trebuchet MS" ],
    symbol: [ "Symbol" ], wingding: [ "Wingdings" ], simsun: [ "SimSun" ], simhei: [ "SimHei" ], msgothic: [ "MS Gothic" ], msmincho: [ "MS Mincho" ], gulim: [ "Gulim" ]
};

// AutoCAD's font of symbols for geometric dimensioning and tolerancing
const DXF_GDT_SYMBOLS = {
    a: "∠", b: "⊥", c: "⏥", d: "⌓", e: "○", f: "∥", g: "⌭", h: "↗", i: "⌯", j: "⌖", k: "⌒", l: "Ⓛ", m: "Ⓜ", n: "⌀", p: "Ⓟ", r: "◎", s: "Ⓢ", t: "⌰", u: "⏤", v: "⌴", w: "⌵", x: "↧", y: "⌲", z: "⌳"
};

// Returns the font of a text style as { family, isBold, isItalic }. AutoCAD's own fonts consist of
// lines, and are replaced with similar ones.
function dxfGetFont(fileName, familyName, flags) {
    if (familyName) {
        return { family: dxfQuoteFont(familyName) + ", sans-serif", isBold: (flags & 0x2000000) !== 0, isItalic: (flags & 0x1000000) !== 0 };
    }
    const name = String(fileName || "").toLowerCase().replace(/^.*[\\/]/, "");
    const base = name.replace(/\.\w+$/, "");
    const known = !name.endsWith(".shx") && DXF_FONT_FILES[base];
    if (known) {
        return { family: dxfQuoteFont(known[0]) + ", sans-serif", isBold: !!known[1], isItalic: !!known[2] };
    }
    if (/^(amgdt|gdt)/.test(base)) {
        return { family: "sans-serif", isGdt: true };
    }
    if (/^(monotxt|isoct)/.test(base)) {
        return { family: "monospace" };
    }
    if (/^italic/.test(base)) {
        return { family: "serif", isItalic: true };
    }
    if (/^script/.test(base)) {
        return { family: "cursive" };
    }
    return { family: /^(romanc|romant|complex|times)/.test(base) ? "serif" : "sans-serif" };
}

function dxfQuoteFont(name) {
    return "'" + name.replace(/['"\\;<>&\0-\x1F]/g, "") + "'";
}

let dxfMeasuringContext;

// Returns the width of a text, relative to its height.
function dxfMeasure(text, font) {
    if (dxfMeasuringContext === undefined) {
        dxfMeasuringContext = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1).getContext("2d") : null;
    }
    if (!dxfMeasuringContext) {
        return text.length * 0.55 * DXF_FONT_SIZE_RATIO;
    }
    dxfMeasuringContext.font = (font.isItalic ? "italic " : "") + (font.isBold ? "bold " : "") + "100px " + font.family;
    return dxfMeasuringContext.measureText(text).width / 100 * DXF_FONT_SIZE_RATIO;
}

function dxfReplaceSymbols(text, font) {
    return font.isGdt ? text.replace(/[a-z]/g, (letter) => DXF_GDT_SYMBOLS[letter] || letter) : text;
}

// A caret followed by a letter stands for a control character.
function dxfReplaceCarets(text) {
    return text.replace(/\^([ -~])/g, (match, letter) => letter === " " ? "^" : letter === "I" ? "    " : letter === "J" ? "\n" : /[A-Z\[\\\]_]/.test(letter) ? "" : match);
}

const DXF_PERCENT_SYMBOLS = { d: "°", p: "±", c: "⌀", "%": "%" };

// Splits a single line of text into spans.
function dxfParseLine(text, style) {
    const spans = [];
    let current = style, start = 0;
    const input = dxfReplaceCarets(dxfDecodeText(text)).replace(/\n/g, " ");
    const pattern = /%%(\d{3}|[a-z%])/gi;
    let plain = "";
    const flush = () => {
        if (plain) {
            spans.push({ text: dxfReplaceSymbols(plain, current.font), style: current });
            plain = "";
        }
    };
    for (let match; (match = pattern.exec(input)); start = pattern.lastIndex) {
        plain += input.substring(start, match.index);
        const code = match[1].toLowerCase(), toggled = { u: "isUnderlined", o: "isOverlined", k: "isStruckOut" }[code];
        if (toggled) {
            flush();
            current = Object.assign({}, current, { [toggled]: !current[toggled] });
        } else if (DXF_PERCENT_SYMBOLS[code]) {
            plain += DXF_PERCENT_SYMBOLS[code];
        } else if (/\d/.test(code)) {
            plain += decodeString(new Uint8Array([ parseInt(code, 10) & 0xFF ]));
        }
    }
    plain += input.substring(start);
    flush();
    return spans;
}

/*
 Splits formatted text into paragraphs of { pieces, align, style, isColumnStart }. A piece is a span with { text, style }
 or a fraction with { upper, lower, hasLine, style }. The style has these properties: height,
 widthFactor, slant, font, color (as in DxfRenderer, or undefined), isUnderlined, isOverlined, isStruckOut.
 */
function dxfParseParagraphs(text, style, align) {
    const input = dxfReplaceCarets(dxfDecodeText(text).replace(/%%([dpc%])/gi, (match, code) => DXF_PERCENT_SYMBOLS[code.toLowerCase()])
        .replace(/%%(\d{3})/g, (match, code) => decodeString(new Uint8Array([ parseInt(code, 10) & 0xFF ])))
        // The caret also separates the two parts of a fraction.
        .replace(/\\S[^;]*;/g, (match) => match.replace(/\^ ?/g, "\x01")));
    const paragraphs = [], stack = [];
    let current = style, plain = "", paragraph;
    const startParagraph = () => {
        paragraph = { pieces: [], align, style: current };
        paragraphs.push(paragraph);
    };
    const flush = () => {
        if (plain) {
            paragraph.pieces.push({ text: dxfReplaceSymbols(plain, current.font), style: current });
            plain = "";
        }
    };
    const change = (properties) => {
        flush();
        current = Object.assign({}, current, properties);
    };
    startParagraph();
    for (let i = 0; i < input.length; i++) {
        const letter = input[i];
        if (letter === "\n") {
            flush();
            startParagraph();
        } else if (letter === "{") {
            flush();
            stack.push(current);
        } else if (letter === "}") {
            flush();
            current = stack.pop() || current;
        } else if (letter !== "\\" || i + 1 === input.length) {
            plain += letter;
        } else {
            const code = input[++i];
            if ("\\{}".includes(code)) {
                plain += code;
                continue;
            }
            switch (code) {
                case "~": plain += "\u00A0"; continue;
                case "P": case "X": flush(); startParagraph(); continue;
                case "N": flush(); startParagraph(); paragraph.isColumnStart = true; continue;
                case "L": change({ isUnderlined: true }); continue;
                case "l": change({ isUnderlined: false }); continue;
                case "O": change({ isOverlined: true }); continue;
                case "o": change({ isOverlined: false }); continue;
                case "K": change({ isStruckOut: true }); continue;
                case "k": change({ isStruckOut: false }); continue;
            }
            if (!"ACcFfHpQSTW".includes(code)) {
                plain += code;
                continue;
            }
            // The other codes have a parameter that ends with a semicolon, which can be missing after a number.
            const simple = "FfpS".includes(code) ? null : /^[ ]*[+-]?\d*\.?\d*x?/i.exec(input.substring(i + 1, i + 30))[0];
            let end = simple ? i + 1 + simple.length : input.indexOf(";", i);
            if (end < 0) {
                end = input.length;
            }
            const parameter = input.substring(i + 1, end), number = parseFloat(parameter);
            i = input[end] === ";" ? end : end - 1;
            switch (code) {
                case "C": change({ color: isNaN(number) ? undefined : number === 256 ? undefined : dxfGetIndexedColor(number) }); break;
                case "c": change({ color: isNaN(number) ? undefined : (number & 0xFF) << 16 | number & 0xFF00 | number >> 16 & 0xFF }); break;
                case "H": change({ height: number > 0 ? (/x$/i.test(parameter) ? current.height * number : number) : current.height }); break;
                case "W": change({ widthFactor: number > 0 ? (/x$/i.test(parameter) ? current.widthFactor * number : number) : current.widthFactor }); break;
                case "Q": change({ slant: number || 0 }); break;
                case "F": case "f": {
                    const [ name, ...options ] = parameter.split("|");
                    const isFile = /\.shx/i.test(name) || code === "F" && !options.length;
                    const flags = (options.includes("b1") ? 0x2000000 : 0) + (options.includes("i1") ? 0x1000000 : 0);
                    change({ font: isFile || /gdt/i.test(name) ? dxfGetFont(name) : dxfGetFont("", name, flags) });
                    break;
                }
                case "p": {
                    const match = /q([lrcjd])/.exec(parameter);
                    if (match) {
                        align = { l: "start", j: "start", d: "start", r: "end", c: "middle" }[match[1]];
                        paragraph.align = align;
                    }
                    break;
                }
                case "S": {
                    flush();
                    const separator = /[\x01/#]/.exec(parameter);
                    const parts = separator ? [ parameter.substring(0, separator.index), parameter.substring(separator.index + 1) ] : [ parameter, "" ];
                    if (separator && separator[0] === "#") {
                        paragraph.pieces.push({ text: parts.join("/"), style: Object.assign({}, current, { height: current.height * DXF_STACK_SIZE }) });
                    } else {
                        const [ upper, lower ] = parts.map((part) => dxfReplaceSymbols(part.replace(/\\(.)/g, "$1"), current.font));
                        paragraph.pieces.push({ upper, lower, hasLine: !!separator && separator[0] === "/", style: current });
                    }
                }
            }
        }
    }
    flush();
    if (paragraphs.length > 1 && paragraph.isColumnStart && paragraph.pieces.length === 0) {
        paragraphs.pop();
    }
    return paragraphs;
}

function dxfMeasurePiece({ text, upper, lower, style }) {
    const measure = (content, height) => dxfMeasure(content, style.font) * height * style.widthFactor;
    return text !== undefined ? measure(text, style.height) : Math.max(measure(upper, style.height * DXF_STACK_SIZE), measure(lower, style.height * DXF_STACK_SIZE));
}

/*
 Lays out paragraphs, wrapping lines at a width unless that's zero. Returns { chunks, lines, bounds },
 relative to the attachment point: 1 to 9, for the top left to the bottom right. The lines are those
 of fractions, as [ x1, x2, y ]. Columns are given as { width, gutter, heights, isReversed }.
 */
function dxfLayOutParagraphs(paragraphs, { width, attachment, spacing, isExact, height, columns }) {
    const rows = [];
    width = columns ? columns.width : width;
    paragraphs.forEach(({ pieces, align, style, isColumnStart }) => {
        let row = { pieces: [], width: 0, align, height: 0, isColumnStart };
        const add = (piece, pieceWidth) => {
            const last = row.pieces[row.pieces.length - 1];
            if (last && last.text !== undefined && piece.text !== undefined && last.style === piece.style) {
                last.text += piece.text;
                last.width += pieceWidth;
            } else {
                row.pieces.push(Object.assign({}, piece, { width: pieceWidth }));
            }
            row.width += pieceWidth;
            row.height = Math.max(row.height, piece.style.height);
        };
        pieces.forEach((piece) => {
            const parts = piece.text === undefined || !(width > 0) ? [ piece ] : (piece.text.match(/[^ ]* *|[^ ]+$/g) || []).filter((text) => text).map((text) => ({ text, style: piece.style }));
            parts.forEach((part) => {
                const partWidth = dxfMeasurePiece(part);
                const visibleWidth = part.text !== undefined && part.text.endsWith(" ") ? dxfMeasurePiece({ text: part.text.trimEnd(), style: part.style }) : partWidth;
                if (width > 0 && row.pieces.length > 0 && row.width + visibleWidth > width * 1.001) {
                    rows.push(row);
                    row = { pieces: [], width: 0, align, height: 0 };
                }
                add(part, partWidth);
            });
        });
        row.height = row.height || style.height;
        rows.push(row);
    });

    // From the top of the first row's capital letters to the baseline of the last one
    let bottom = 0, y = 0, column = 0;
    rows.forEach((row, i) => {
        const next = y + (isExact ? height : row.height) * DXF_LINE_SPACING * spacing;
        // The last height applies to all other columns.
        if (columns && i > 0 && (row.isColumnStart || next > columns.heights[Math.min(column, columns.heights.length - 1)] * 1.001)) {
            column++;
            y = row.height;
        } else {
            y = i === 0 ? row.height : next;
        }
        bottom = Math.max(bottom, y);
        row.y = -y;
        row.column = column;
    });
    const columnCount = column + 1, columnStep = columns ? columns.width + columns.gutter : 0;
    const vertical = Math.floor((attachment - 1) / 3), horizontal = (attachment - 1) % 3;
    const offset = vertical === 0 ? 0 : vertical === 1 ? bottom / 2 : bottom;
    const textWidth = rows.reduce((max, row) => Math.max(max, row.width), 0), boxWidth = Math.max(width > 0 ? width : 0, textWidth);
    const totalWidth = boxWidth + (columnCount - 1) * columnStep, left = -totalWidth * horizontal / 2;
    const chunks = [], lines = [];
    rows.forEach((row) => {
        const rowY = row.y + offset, last = row.pieces[row.pieces.length - 1], columnLeft = left + (columns && columns.isReversed ? columnCount - 1 - row.column : row.column) * columnStep;
        if (!last) {
            return;
        }
        if (last.text !== undefined) {
            last.text = last.text.trimEnd();
            row.width += dxfMeasurePiece(last) - last.width;
        }
        const anchorX = columnLeft + (row.align === "middle" ? boxWidth / 2 : row.align === "end" ? boxWidth : 0);
        const { widthFactor, slant } = row.pieces[0].style;
        const makeChunk = (x, chunkY, chunkHeight, anchor, style, spans) => chunks.push({ x, y: chunkY, height: chunkHeight, widthFactor: style.widthFactor, slant: style.slant, anchor, spans });
        if (row.pieces.every((piece) => piece.text !== undefined && piece.style.widthFactor === widthFactor && piece.style.slant === slant)) {
            makeChunk(anchorX, rowY, row.pieces[0].style.height, row.align, row.pieces[0].style, row.pieces);
            return;
        }
        // These can't be combined, so their positions depend on how wide the text is.
        let x = anchorX - (row.align === "middle" ? row.width / 2 : row.align === "end" ? row.width : 0);
        row.pieces.forEach((piece) => {
            const { style } = piece;
            if (piece.text !== undefined) {
                makeChunk(x, rowY, style.height, "start", style, [ piece ]);
            } else {
                const size = style.height * DXF_STACK_SIZE, small = Object.assign({}, style, { height: size }), center = x + piece.width / 2;
                const anchor = piece.hasLine ? "middle" : "start", stackX = piece.hasLine ? center : x;
                if (piece.upper.trim()) {
                    makeChunk(stackX, rowY + style.height * 0.6, size, anchor, small, [ { text: piece.upper, style: small } ]);
                }
                if (piece.lower.trim()) {
                    makeChunk(stackX, rowY - style.height * 0.35, size, anchor, small, [ { text: piece.lower, style: small } ]);
                }
                if (piece.hasLine) {
                    lines.push([ x, x + piece.width, rowY + style.height * 0.45 ]);
                }
            }
            x += piece.width;
        });
    });
    const descent = rows[rows.length - 1].height * 0.3;
    // Text in a narrower box is aligned to the box, but doesn't fill it.
    const textLeft = left + (rows[0].align === "middle" ? (boxWidth - textWidth) / 2 : rows[0].align === "end" ? boxWidth - textWidth : 0);
    return { chunks, lines, bounds: [ textLeft, offset - bottom - descent, textLeft + textWidth + (columnCount - 1) * columnStep, offset ] };
}
