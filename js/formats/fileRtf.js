/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Rich Text Format: https://interoperability.blob.core.windows.net/files/Archive_References/[MSFT-RTF].pdf

const RTF_CHARSETS = { 0: "windows-1252", 77: "macintosh", 128: "shift_jis", 129: "euc-kr", 134: "gbk", 136: "big5", 161: "windows-1253", 162: "windows-1254", 163: "windows-1258", 177: "windows-1255", 178: "windows-1256", 186: "windows-1257",
    204: "windows-1251", 222: "windows-874", 238: "windows-1250", 255: "cp437" };
const RTF_CODE_PAGES = { 437: "cp437", 850: "cp437", 874: "windows-874", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 10000: "macintosh", 65001: "utf-8" };
const RTF_SYMBOLS = { par: "\n", line: "\n", sect: "\n\n", page: "\n\n", row: "\n", nestrow: "\n", tab: "\t", cell: "\t", nestcell: "\t", emdash: "—", endash: "–", emspace: "\u2003", enspace: "\u2002", bullet: "•", lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”" };
const RTF_INFO = { title: "Title", subject: "Subject", author: "Author", manager: "Manager", company: "Company", operator: "Last changed by", category: "Category", keywords: "Keywords", comment: "Comment", doccomm: "Comments", creatim: "Created", revtim: "Changed",
    printim: "Printed", buptim: "Backed up" };
const RTF_NUMBERS = { version: "Version", edmins: "Minutes of editing", nofpages: "Pages", nofwords: "Words", nofchars: "Characters" };
// Groups that aren't part of the text
const RTF_HIDDEN = new Set("fonttbl colortbl stylesheet info listtable listoverridetable revtbl rsidtbl generator fldinst header headerl headerr headerf footer footerl footerr footerf footnote pict object objdata xmlnstbl themedata colorschememapping datastore latentstyles pntext filetbl bkmkstart bkmkend nonshppict".split(" "));
const RTF_PICTURE_TYPES = [ "pngblip", "jpegblip", "emfblip", "wmetafile", "dibitmap", "wbitmap", "macpict", "pmmetafile" ];

const RTF_MAX_SIZE = 1 << 27;
const RTF_MAX_PICTURES = 100;

function parseRtf(reader) {
    const results = new ResultNode("RTF structure");
    try {
        const rtf = new RtfDocument(reader);
        rtf.read();
        if (rtf.generator) {
            results.add("Program", rtf.generator.replace(/;$/, ""));
        }
        if (rtf.info.length > 0) {
            const info = results.add("Information");
            rtf.info.forEach(([ name, value ]) => info.add(name, value));
        }
        const fonts = Array.from(rtf.fonts.values()).filter(({ name }) => name);
        if (fonts.length > 0) {
            const node = results.add("Fonts", fonts.length);
            fonts.forEach(({ name, encoding }) => node.add(name, encoding || undefined));
        }
        if (rtf.pictures.length > 0) {
            const node = results.add("Pictures", rtf.pictures.length);
            addLimited(node, Math.min(rtf.pictures.length, RTF_MAX_PICTURES), (i) => {
                const { type, bytes } = rtf.pictures[i];
                if (type === "wmetafile" || type === "dibitmap") {
                    // These don't have a file header.
                    addInnerPicture(node, "Picture " + (i + 1), reader, type === "dibitmap" ? rtfAddBitmapHeader(bytes) : bytes);
                } else {
                    addInnerPicture(node, "Picture " + (i + 1), reader, bytes);
                }
            });
        }
        reader.setContent({ type: "text", text: rtf.text.join("").trim(), note: reader.length() > RTF_MAX_SIZE ? "Only the start of this document is shown." : "" });
        if (rtf.isIncomplete && reader.length() <= RTF_MAX_SIZE) {
            reader.addWarning("The document is truncated.");
        }
    } catch (e) {
        reader.addWarning("Error while reading RTF: " + e);
    }
    return results;
}

function rtfAddBitmapHeader(bytes) {
    const dib = new DataReader(bytes), result = new Uint8Array(bytes.length + 14), view = new DataView(result.buffer);
    const headerSize = dib.uintLeAt(0), depth = dib.ushortLeAt(14), colors = headerSize >= 40 ? dib.uintLeAt(32) || (depth <= 8 ? 1 << depth : 0) : 0;
    result.set([ 0x42, 0x4D ]);
    view.setUint32(2, result.length, true);
    view.setUint32(10, 14 + headerSize + colors * 4 + (headerSize === 40 && dib.uintLeAt(16) === 3 ? 12 : 0), true);
    result.set(bytes, 14);
    return result;
}

class RtfDocument {

    constructor(reader) {
        this.reader = reader;
        this.bytes = reader.bytesAt(0, Math.min(reader.length(), RTF_MAX_SIZE));
        this.text = [];
        this.info = [];
        this.fonts = new Map();
        this.pictures = [];
        this.generator = "";
        this.isIncomplete = false;
    }

    read() {
        const { bytes, text, fonts } = this, stack = [];
        let position = 0, defaultEncoding = "windows-1252", skip = 0;
        // "target" is what to do with the text of the current group: "text", "hidden", or something to collect.
        let state = { target: "text", encoding: null, unicodeSkip: 1, font: null, picture: null, value: null, isStart: false };
        // Bytes in the encoding of the font, which are only decoded in one go, since characters can have several bytes
        let pending = [];

        const append = (string) => {
            if (state.target === "text") {
                text.push(string);
            } else if (state.value) {
                state.value.text += string;
            }
        };
        const flush = () => {
            if (pending.length > 0) {
                append(decodeString(Uint8Array.from(pending), state.encoding || defaultEncoding));
                pending = [];
            }
        };
        const addByte = (value) => {
            if (skip > 0) {
                skip--;
            } else if (state.target !== "hidden") {
                pending.push(value);
            }
        };
        const isLetter = (c) => c >= 97 && c <= 122 || c >= 65 && c <= 90, isDigit = (c) => c >= 48 && c <= 57;

        while (position < bytes.length) {
            const c = bytes[position++];
            if (c === 0x7B) {
                flush();
                skip = 0;
                stack.push(state);
                state = Object.assign({}, state, { isStart: true });
            } else if (c === 0x7D) {
                flush();
                skip = 0;
                this.finishGroup(state, stack[stack.length - 1]);
                if (stack.length === 0) {
                    break;
                }
                state = stack.pop();
                if (stack.length === 0) {
                    break;
                }
            } else if (c === 0x5C) {
                const next = bytes[position++];
                if (next === 0x27) {
                    const value = parseInt(String.fromCharCode(bytes[position], bytes[position + 1]), 16);
                    position += 2;
                    if (value >= 0) {
                        addByte(value);
                    }
                } else if (!isLetter(next)) {
                    if (next === 0x2A) {
                        state.isOptional = true;
                        continue;
                    }
                    if (next === 0x5C || next === 0x7B || next === 0x7D) {
                        addByte(next);
                    } else {
                        flush();
                        append(next === 0x7E ? "\u00A0" : next === 0x5F ? "-" : next === 0x0A || next === 0x0D ? "\n" : "");
                    }
                } else {
                    const start = position - 1;
                    while (isLetter(bytes[position])) {
                        position++;
                    }
                    const word = String.fromCharCode(...bytes.subarray(start, Math.min(position, start + 40)));
                    const numberStart = position;
                    if (bytes[position] === 0x2D) {
                        position++;
                    }
                    while (isDigit(bytes[position])) {
                        position++;
                    }
                    const number = position > numberStart ? parseInt(String.fromCharCode(...bytes.subarray(numberStart, Math.min(position, numberStart + 12))), 10) : null;
                    if (bytes[position] === 0x20) {
                        position++;
                    }
                    if (word === "u" && number !== null) {
                        if (state.target !== "hidden") {
                            flush();
                            append(String.fromCharCode(number & 0xFFFF));
                        }
                        // It's followed by a replacement for programs that don't know Unicode.
                        skip = state.unicodeSkip;
                        continue;
                    }
                    if (word === "bin" && number > 0) {
                        if (state.picture) {
                            state.picture.parts.push(bytes.subarray(position, position + number));
                        }
                        position += number;
                        continue;
                    }
                    flush();
                    if (RTF_SYMBOLS[word] !== undefined) {
                        append(RTF_SYMBOLS[word]);
                    } else if (word === "uc") {
                        state.unicodeSkip = Math.max(0, number || 0);
                    } else if (word === "ansicpg") {
                        defaultEncoding = this.getEncoding(number) || defaultEncoding;
                    } else if (word === "mac") {
                        defaultEncoding = "macintosh";
                    } else if (word === "pc" || word === "pca") {
                        defaultEncoding = "cp437";
                    } else if (word === "f" && number !== null) {
                        if (state.target === "fonts") {
                            state.font = { name: "", encoding: null };
                            state.value = { text: "" };
                            fonts.set(number, state.font);
                        } else {
                            state.encoding = fonts.has(number) ? fonts.get(number).encoding : null;
                        }
                    } else if (word === "fcharset" && state.font) {
                        state.font.encoding = RTF_CHARSETS[number] || null;
                        state.encoding = state.font.encoding;
                    } else if (word === "cpg" && state.font) {
                        state.font.encoding = this.getEncoding(number) || state.font.encoding;
                    } else {
                        this.handleWord(state, word, number);
                    }
                }
                state.isStart = false;
            } else if (c !== 0x0D && c !== 0x0A && c !== 0) {
                if (state.picture) {
                    state.picture.digits.push(c);
                } else {
                    addByte(c);
                    if (c === 0x3B && state.font && state.target === "fonts") {
                        flush();
                        state.font.name = state.value.text.replace(/;$/, "").trim();
                        state.font = null;
                        state.value = null;
                    }
                }
            }
        }
        flush();
        this.isIncomplete = stack.length > 0;
    }

    getEncoding(codePage) {
        return RTF_CODE_PAGES[codePage] || (codePage >= 1250 && codePage <= 1258 ? "windows-" + codePage : null);
    }

    // Handles words that change what the current group is for.
    handleWord(state, word, number) {
        if (state.picture) {
            if (RTF_PICTURE_TYPES.includes(word)) {
                state.picture.type = word;
            }
            return;
        }
        const { isStart, isOptional } = state;
        if (!isStart && !isOptional) {
            if (state.target === "info" && RTF_NUMBERS[word] && number !== null) {
                this.info.push([ RTF_NUMBERS[word], number ]);
            } else if (state.time && number !== null) {
                state.time[word] = number;
            }
            return;
        }
        state.isOptional = false;
        if (word === "pict") {
            state.target = "hidden";
            state.picture = { type: "", digits: [], parts: [] };
            state.ownsPicture = true;
        } else if (word === "fonttbl") {
            state.target = "fonts";
        } else if (word === "info") {
            state.target = "info";
        } else if (word === "generator") {
            state.target = "value";
            state.value = { name: "generator", text: "" };
        } else if (state.target === "info" && RTF_INFO[word]) {
            state.target = "value";
            state.value = { name: RTF_INFO[word], text: "" };
            state.time = /tim$/.test(word) ? {} : null;
        } else if (state.target === "info" && RTF_NUMBERS[word] && number !== null) {
            this.info.push([ RTF_NUMBERS[word], number ]);
        } else if (state.time && number !== null) {
            state.time[word] = number;
        } else if (word === "shppict") {
            // This holds a picture.
        } else if (isOptional || RTF_HIDDEN.has(word)) {
            state.target = "hidden";
        }
    }

    finishGroup(state, parent) {
        const { value, time, picture } = state;
        if (picture && !(parent && parent.picture)) {
            const { digits, parts, type } = picture, bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0) || digits.length >> 1);
            if (parts.length > 0) {
                parts.reduce((position, part) => {
                    bytes.set(part, position);
                    return position + part.length;
                }, 0);
            } else {
                const hex = digits.filter((c) => c > 32).map((c) => c <= 57 ? c - 48 : (c & 0xDF) - 55);
                bytes.forEach((unused, i) => { bytes[i] = hex[i * 2] << 4 | hex[i * 2 + 1]; });
            }
            if (bytes.length > 0) {
                this.pictures.push({ type, bytes });
                if (parent && parent.target === "text") {
                    this.text.push("[Picture " + this.pictures.length + "]");
                }
            }
        }
        if (!value || (parent && parent.value === value)) {
            return;
        }
        if (value.name === "generator") {
            this.generator = value.text;
        } else if (value.name) {
            const digits = (number) => String(number || 0).padStart(2, "0");
            const text = time ? time.yr ? time.yr + "-" + digits(time.mo) + "-" + digits(time.dy) + " " + digits(time.hr) + ":" + digits(time.min) : "" : value.text.trim();
            if (text) {
                this.info.push([ value.name, text ]);
            }
        }
    }
}
