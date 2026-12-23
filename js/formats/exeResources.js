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

// The resources of Windows executables: icons, pictures, fonts, dialogs, texts, and so on.

const EXE_RESOURCE_TYPES = {
    1: "Cursor images", 2: "Bitmaps", 3: "Icon images", 4: "Menus", 5: "Dialogs", 6: "Strings", 7: "Font directory", 8: "Fonts", 9: "Keyboard shortcuts", 10: "Data", 11: "Messages", 12: "Cursors", 14: "Icons", 15: "Name table",
    16: "Version", 17: "Included dialogs", 19: "Plug and Play", 20: "Virtual device drivers", 21: "Animated cursors", 22: "Animated icons", 23: "HTML", 24: "Manifests", 240: "Dialog data", 241: "Toolbars"
};
// By the lowest 10 bits of the language number
const EXE_LANGUAGES = {
    1: "Arabic", 2: "Bulgarian", 3: "Catalan", 4: "Chinese", 5: "Czech", 6: "Danish", 7: "German", 8: "Greek", 9: "English", 10: "Spanish", 11: "Finnish", 12: "French", 13: "Hebrew", 14: "Hungarian", 15: "Icelandic", 16: "Italian",
    17: "Japanese", 18: "Korean", 19: "Dutch", 20: "Norwegian", 21: "Polish", 22: "Portuguese", 23: "Romansh", 24: "Romanian", 25: "Russian", 26: "Croatian or Serbian", 27: "Slovak", 28: "Albanian", 29: "Swedish", 30: "Thai", 31: "Turkish",
    32: "Urdu", 33: "Indonesian", 34: "Ukrainian", 35: "Belarusian", 36: "Slovenian", 37: "Estonian", 38: "Latvian", 39: "Lithuanian", 40: "Tajik", 41: "Persian", 42: "Vietnamese", 43: "Armenian", 44: "Azerbaijani", 45: "Basque",
    46: "Sorbian", 47: "Macedonian", 50: "Tswana", 52: "Xhosa", 53: "Zulu", 54: "Afrikaans", 55: "Georgian", 56: "Faroese", 57: "Hindi", 58: "Maltese", 60: "Irish", 62: "Malay", 63: "Kazakh", 64: "Kyrgyz", 65: "Swahili", 67: "Uzbek",
    68: "Tatar", 69: "Bangla", 70: "Punjabi", 71: "Gujarati", 72: "Odia", 73: "Tamil", 74: "Telugu", 75: "Kannada", 76: "Malayalam", 77: "Assamese", 78: "Marathi", 80: "Mongolian", 82: "Welsh", 83: "Khmer", 84: "Lao", 86: "Galician",
    87: "Konkani", 91: "Sinhala", 94: "Amharic", 97: "Nepali", 98: "Frisian", 100: "Filipino", 110: "Luxembourgish", 129: "Maori"
};
const EXE_REGIONS = {
    0x404: "Taiwan", 0x804: "China", 0xC04: "Hong Kong", 0x407: "Germany", 0x807: "Switzerland", 0xC07: "Austria", 0x409: "United States", 0x809: "United Kingdom", 0xC09: "Australia", 0x1009: "Canada", 0x40A: "Spain, traditional sort",
    0x80A: "Mexico", 0xC0A: "Spain", 0x40C: "France", 0x80C: "Belgium", 0xC0C: "Canada", 0x413: "Netherlands", 0x813: "Belgium", 0x416: "Brazil", 0x816: "Portugal", 0x41A: "Croatia", 0x81A: "Serbia, Latin", 0xC1A: "Serbia, Cyrillic"
};
const EXE_CONTROLS = { 0x80: "Button", 0x81: "Edit", 0x82: "Static", 0x83: "List box", 0x84: "Scroll bar", 0x85: "Combo box" };
const EXE_KEYS = {
    8: "Backspace", 9: "Tab", 13: "Enter", 19: "Pause", 27: "Escape", 32: "Space", 33: "Page Up", 34: "Page Down", 35: "End", 36: "Home", 37: "Left", 38: "Up", 39: "Right", 40: "Down", 44: "Print Screen", 45: "Insert", 46: "Delete",
    106: "Numpad *", 107: "Numpad +", 109: "Numpad -", 110: "Numpad .", 111: "Numpad /", 186: ";", 187: "=", 188: ",", 189: "-", 190: ".", 191: "/", 192: "`", 219: "[", 220: "\\", 221: "]", 222: "'"
};
const EXE_FILE_TYPES = { 1: "Program", 2: "Library", 3: "Driver", 4: "Font", 5: "Virtual device driver", 7: "Static library" };
const EXE_VERSION_FLAGS = { 1: "debug", 2: "prerelease", 4: "patched", 8: "private build", 0x10: "information inferred", 0x20: "special build" };
const EXE_FONT_CHARSETS = {
    0: "Western", 1: "Default", 2: "Symbols", 77: "Macintosh", 128: "Japanese", 129: "Korean", 134: "Simplified Chinese", 136: "Traditional Chinese", 161: "Greek", 162: "Turkish", 177: "Hebrew", 178: "Arabic", 186: "Baltic", 204: "Cyrillic",
    222: "Thai", 238: "Central European", 255: "DOS"
};
const EXE_MAX_TEXT = 65536;
const EXE_MAX_FONT_PIXELS = 1 << 24;
const EXE_MAX_DEPTH = 16;

function exeDescribeLanguage(language) {
    if (language === 0) {
        return "Neutral";
    }
    const name = EXE_LANGUAGES[language & 0x3FF];
    return (name ? name + (EXE_REGIONS[language] ? " (" + EXE_REGIONS[language] + ")" : "") : "Language") + ", " + toHex(language, 4);
}

// Describes XML as a tree.
function exeAddXml(node, element, depth) {
    const child = node.add(element.name, element.children.length === 0 ? element.text.trim() : "");
    element.attributes.forEach(({ name, value }) => child.add(name, value));
    if (depth < EXE_MAX_DEPTH) {
        element.children.forEach((item) => exeAddXml(child, item, depth + 1));
    }
}

class ExeResources {

    // Each item has these properties: type, name, language (-1 if unknown), offset (-1 if it's not in the file), and
    // size. The type and name are numbers or strings. The structures of 16-bit programs are different.
    constructor(reader, items, is16) {
        this.reader = reader;
        this.items = items;
        this.is16 = is16;
        this.versionStrings = new Map();
        this.hasFonts = items.some(({ type }) => type === 8);
        // What can be displayed, by kind
        this.pages = { icons: [], bitmaps: [], cursors: [], fonts: [], others: [] };
    }

    describe(node) {
        const { reader, items } = this;
        node.value = items.length;
        const types = new Map();
        for (const item of items) {
            if (!types.has(item.type)) {
                types.set(item.type, []);
            }
            types.get(item.type).push(item);
        }
        let totalSize = 0;
        this.images = { 1: new Map(), 3: new Map() };
        for (const type of [ 1, 3 ]) {
            (types.get(type) || []).forEach((item) => this.images[type].set(item.name + "/" + item.language, item).set(item.name, item));
        }
        for (const [ type, list ] of types) {
            const isKnown = typeof type === "number";
            const parent = node.add(isKnown ? EXE_RESOURCE_TYPES[type] || "Type " + type : type, list.length);
            addLimited(parent, list.length, (i) => {
                const item = list[i], child = parent.add(this.describeName(item), item.size + " bytes");
                if (item.offset < 0) {
                    child.value = "Not in the file";
                    return;
                }
                if (item.language >= 0) {
                    child.add("Language", exeDescribeLanguage(item.language));
                }
                child.add("Offset", item.offset);
                totalSize += item.size;
                if (totalSize > reader.length() * 2) {
                    reader.addWarning("Some resources aren't described, because they overlap others. The file is probably damaged.");
                    return;
                }
                try {
                    const data = reader.subReader(item.offset, item.size);
                    // For limiting how deeply files can be nested
                    data.exeRoot = reader.exeRoot || reader;
                    data.depth = reader.depth;
                    this.describeItem(child, item, data);
                } catch (e) {
                    reader.addWarning("Error while reading EXE resource (" + parent.key + ", " + child.key + "): " + e);
                }
            }, EXE_MAX_SHOWN);
        }
    }

    describeName({ type, name }) {
        if (type === 6 && typeof name === "number") {
            return "Strings " + (name - 1) * 16 + " to " + (name * 16 - 1);
        }
        return typeof name === "number" ? "Number " + name : name || "(No name)";
    }

    describeItem(node, item, data) {
        const { is16 } = this;
        switch (item.type) {
        case 1: case 3:
            // They are described along with their group.
            break;
        case 2:
            this.addBitmap(node, item, data);
            break;
        case 4:
            this.addMenu(node, data);
            break;
        case 5:
            this.addDialog(node, data);
            break;
        case 6:
            this.addStrings(node, item, data);
            break;
        case 7:
            node.add("Fonts", data.ushortLeAt(0));
            break;
        case 8:
            this.addFont(node, data);
            break;
        case 9:
            this.addShortcuts(node, data);
            break;
        case 11:
            this.addMessages(node, data);
            break;
        case 12: case 14:
            this.addImageGroup(node, item, data);
            break;
        case 16:
            this.addVersion(node, data, 0, data.length(), 0, is16);
            break;
        case 24:
            this.addText(node, data, true);
            break;
        case 23: case "REGISTRY": case "REGINST":
            this.addText(node, data, false);
            break;
        default:
            this.addOther(node, item, data);
        }
    }

    // Icons and cursors are groups of images of different sizes. The best one is displayed.
    addImageGroup(node, item, data) {
        const { reader } = this, isCursor = item.type === 12, count = data.ushortLeAt(4), entries = [];
        for (let i = 0; i < count && 6 + (i + 1) * 14 <= data.length(); i++) {
            const id = data.ushortLeAt(6 + i * 14 + 12), images = this.images[isCursor ? 1 : 3];
            const image = images.get(id + "/" + item.language) || images.get(id), child = node.add("Image " + (i + 1));
            if (!image || image.offset < 0) {
                child.value = "Missing (number " + id + ")";
                continue;
            }
            // The image of a cursor starts with its hotspot.
            const extra = isCursor ? 4 : 0, position = image.offset + extra, size = image.size - extra;
            const isPng = reader.matches(position, [ 0x89, 0x50, 0x4E, 0x47 ]);
            if (!isPng && !reader.matches(position, [ 40, 0, 0, 0 ])) {
                child.value = image.size + " bytes, in an old format";
                child.add("Number", id);
                continue;
            }
            const entry = { entry: 0, offset: position, size, isCursor: false };
            icoDescribeImage(child, reader, entry);
            child.value = entry.name;
            if (isCursor) {
                child.add("Hotspot", reader.ushortLeAt(image.offset) + ", " + reader.ushortLeAt(image.offset + 2));
            }
            child.add("Number", id);
            const [ width, , bits ] = entry.name.match(/\d+/g).map(Number);
            entry.getBlob = () => isPng ? reader.blobAt(position, size, "image/png") : this.makeIcon(position, size, bits);
            if (!isPng) {
                child.add("Image", new ResultImage(entry.getBlob()));
            }
            entries.push(Object.assign(entry, { rank: width * 100 + bits }));
        }
        node.value = entries.length + (entries.length === 1 ? " image" : " images");
        const best = entries.reduce((a, b) => !a || b.rank > a.rank ? b : a, null);
        if (best) {
            this.pages[isCursor ? "cursors" : "icons"].push({ name: (isCursor ? "Cursor " : "Icon ") + item.name + ", " + best.name, getBlob: best.getBlob });
        }
    }

    // Makes an ICO file with one image.
    makeIcon(offset, size, bits) {
        const { reader } = this, view = new DataView(new ArrayBuffer(22));
        view.setUint16(2, 1, true);
        view.setUint16(4, 1, true);
        // Sizes of 256 and more are written as 0.
        [ reader.uintLeAt(offset + 4), reader.uintLeAt(offset + 8) >>> 1 ].forEach((value, i) => view.setUint8(6 + i, value < 256 ? value : 0));
        view.setUint16(10, 1, true);
        view.setUint16(12, bits, true);
        view.setUint32(14, size, true);
        view.setUint32(18, 22, true);
        return new Blob([ view.buffer, reader.blobAt(offset, size) ], { type: "image/x-icon" });
    }

    // These are BMP files without the first header.
    addBitmap(node, item, data) {
        const headerSize = data.uintLeAt(0), isOld = headerSize === 12;
        if (data.matches(0, "BM") || data.matches(0, [ 0x89, 0x50, 0x4E, 0x47 ])) {
            this.addPicture(node, item, data);
            return;
        }
        if (!isOld && (headerSize < 40 || headerSize > 124)) {
            node.add("Format", "Unknown");
            return;
        }
        const width = isOld ? data.ushortLeAt(4) : data.intLeAt(4), height = Math.abs(isOld ? data.ushortLeAt(6) : data.intLeAt(8)), bits = data.ushortLeAt(isOld ? 10 : 14);
        const compression = isOld ? 0 : data.uintLeAt(16), colors = isOld ? 0 : data.uintLeAt(32);
        const paletteSize = (bits <= 8 ? Math.min(colors || 1 << bits, 1 << bits) : colors) * (isOld ? 3 : 4);
        const masksSize = headerSize === 40 ? { 3: 12, 6: 16 }[compression] || 0 : 0;
        node.add("Width", width);
        node.add("Height", height);
        node.add("Bits per pixel", bits);
        node.add("Compression", describeEnum(compression, [ "None", "RLE, 8 bits per pixel", "RLE, 4 bits per pixel", "Color masks", "JPEG", "PNG" ]));
        const view = new DataView(new ArrayBuffer(14));
        view.setUint16(0, 0x424D);
        view.setUint32(2, 14 + data.length(), true);
        view.setUint32(10, 14 + headerSize + masksSize + paletteSize, true);
        const blob = new Blob([ view.buffer, data.blobAt(0, data.length()) ], { type: "image/bmp" });
        node.add("Image", new ResultImage(blob));
        if (width > 0 && height > 0) {
            this.pages.bitmaps.push({ name: "Bitmap " + item.name + ", " + width + " × " + height + ", " + bits + "-bit", getBlob: () => blob });
        }
    }

    // A picture in a format that the browser can display
    addPicture(node, item, data) {
        const blob = addEmbeddedImage(node, "Image", data, 0);
        if (blob) {
            const type = typeof item.type === "string" ? item.type : "Picture";
            this.pages.others.push({ name: type + " " + item.name, getBlob: () => blob });
        }
    }

    addText(node, data, isXml) {
        const size = Math.min(data.length(), EXE_MAX_TEXT), bytes = data.bytesAt(0, size);
        const isWide = size >= 2 && (bytes[0] === 0xFF && bytes[1] === 0xFE || bytes[1] === 0);
        const text = decodeString(bytes, isWide ? "utf-16le" : "utf-8").trim();
        if (isXml) {
            try {
                exeAddXml(node, parseXml(text), 0);
                return;
            } catch (e) {
                // Show it as text.
            }
        }
        node.add("Text", text + (size < data.length() ? "…" : ""));
    }

    addOther(node, item, data) {
        const isPicture = [ [ 0xFF, 0xD8, 0xFF ], [ 0x89, 0x50, 0x4E, 0x47 ], "GIF8" ].some((signature) => data.matches(0, signature))
            || data.matches(0, "BM") && data.matches(6, [ 0, 0, 0, 0 ]) || data.matches(0, "RIFF") && data.matches(8, "WEBP");
        if (isPicture) {
            this.addPicture(node, item, data);
        } else if (data.matches(0, "TPF0")) {
            node.add("Format", "Delphi form");
            node.add("Class", exeReadCountedText(data, 4));
            node.add("Name", exeReadCountedText(data, 5 + data.byteAt(4)));
        } else if (data.matches(0, "MSFT") || data.matches(0, "SLTG")) {
            node.add("Format", "Type library");
        } else if (!exeAddNestedFile(node, data, 0, data.length()) && data.length() > 0) {
            node.add("Data", formatHexBytes(data.bytesAt(0, 33)));
        }
    }

    // Each resource has 16 strings, some of which can be empty.
    addStrings(node, item, data) {
        const first = typeof item.name === "number" ? (item.name - 1) * 16 : 0;
        let position = 0, count = 0;
        for (let i = 0; i < 16 && position + (this.is16 ? 1 : 2) <= data.length(); i++) {
            const length = this.is16 ? data.byteAt(position) : data.ushortLeAt(position) * 2;
            position += this.is16 ? 1 : 2;
            if (length > 0) {
                node.add(String(first + i), data.getStringAt(position, length, this.is16 ? "" : "utf-16le"));
                count++;
            }
            position += length;
        }
        node.value = count + (count === 1 ? " string" : " strings");
    }

    addMessages(node, data) {
        const blocks = data.uintLeAt(0);
        let count = 0;
        for (let i = 0; i < blocks && 4 + (i + 1) * 12 <= data.length(); i++) {
            const [ first, last, offset ] = [ 0, 4, 8 ].map((field) => data.uintLeAt(4 + i * 12 + field));
            let position = offset;
            for (let id = first; id <= last && position + 4 <= data.length() && count * 4 < data.length(); id++) {
                const size = data.ushortLeAt(position), isWide = data.ushortLeAt(position + 2) === 1;
                if (size < 4) {
                    break;
                }
                if (count++ < EXE_MAX_SHOWN) {
                    node.add(toHex(id, 8), data.getStringAt(position + 4, size - 4, isWide ? "utf-16le" : "").trim());
                }
                position += size;
            }
        }
        if (count > EXE_MAX_SHOWN) {
            node.add("…", "and " + (count - EXE_MAX_SHOWN) + " more");
        }
        node.value = count + (count === 1 ? " message" : " messages");
    }

    // Returns functions for reading text that ends with a zero, and for reading a number.
    makeTextReader(data, start) {
        const { is16 } = this;
        const state = { position: start };
        state.readText = () => {
            let end = state.position;
            const step = is16 ? 1 : 2;
            while (end + step <= data.length() && (is16 ? data.byteAt(end) : data.ushortLeAt(end)) !== 0) {
                end += step;
            }
            const text = data.getStringAt(state.position, end - state.position, is16 ? "" : "utf-16le");
            state.position = end + step;
            return text;
        };
        state.readWord = () => {
            state.position += 2;
            return data.ushortLeAt(state.position - 2);
        };
        // Text, or a number that comes after a mark
        state.readTextOrNumber = () => {
            if (is16 ? data.byteAt(state.position) === 0xFF : data.ushortLeAt(state.position) === 0xFFFF) {
                state.position += is16 ? 1 : 2;
                return state.readWord();
            }
            return state.readText();
        };
        state.align = () => {
            state.position = is16 ? state.position : Math.ceil(state.position / 4) * 4;
        };
        return state;
    }

    addMenu(node, data) {
        const { is16 } = this, isExtended = !is16 && data.ushortLeAt(0) === 1;
        const text = this.makeTextReader(data, 4 + data.ushortLeAt(2));
        const addItem = (parent, label, id, isPopup) => {
            const child = parent.add(label.replace(/\t/g, "  ") || (isPopup ? "(No text)" : "(Separator)"), isPopup || label === "" ? "" : "Command " + id);
            return child;
        };
        const readMenu = (parent, depth) => {
            let isLast = false;
            while (!isLast && text.position + 4 <= data.length() && depth < EXE_MAX_DEPTH) {
                if (isExtended) {
                    text.align();
                    const id = data.uintLeAt(text.position + 8), flags = data.ushortLeAt(text.position + 12);
                    text.position += 14;
                    const child = addItem(parent, text.readText(), id, (flags & 1) !== 0);
                    isLast = (flags & 0x80) !== 0;
                    if (flags & 1) {
                        text.align();
                        text.position += 4;
                        readMenu(child, depth + 1);
                    }
                } else {
                    const flags = text.readWord(), isPopup = (flags & 0x10) !== 0, id = isPopup ? 0 : text.readWord();
                    const child = addItem(parent, text.readText(), id, isPopup);
                    isLast = (flags & 0x80) !== 0;
                    if (isPopup) {
                        readMenu(child, depth + 1);
                    }
                }
            }
        };
        readMenu(node, 0);
    }

    addDialog(node, data) {
        const { is16 } = this, isExtended = !is16 && data.ushortLeAt(0) === 1 && data.ushortLeAt(2) === 0xFFFF;
        const start = isExtended ? 16 : is16 ? 4 : 8, style = data.uintLeAt(isExtended ? 12 : 0);
        const count = is16 ? data.byteAt(4) : data.ushortLeAt(start), text = this.makeTextReader(data, start + (is16 ? 1 : 2));
        const [ , , width, height ] = [ 0, 0, 0, 0 ].map(() => text.readWord());
        const menu = text.readTextOrNumber(), windowClass = text.readTextOrNumber(), title = text.readText();
        node.add("Title", title || "None");
        node.add("Size", width + " × " + height);
        if (menu) {
            node.add("Menu", menu);
        }
        if (windowClass) {
            node.add("Window class", windowClass);
        }
        if (style & 0x40) {
            const size = text.readWord();
            text.position += isExtended ? 4 : 0;
            node.add("Font", text.readText() + ", " + size + " pt");
        }
        const list = node.add("Controls", count);
        for (let i = 0; i < count && text.position < data.length(); i++) {
            text.align();
            let id, controlWidth, controlHeight;
            if (is16) {
                [ , , controlWidth, controlHeight, id ] = [ 0, 0, 0, 0, 0 ].map(() => text.readWord());
                text.position += 4;
            } else {
                text.position += isExtended ? 12 : 8;
                [ , , controlWidth, controlHeight, id ] = [ 0, 0, 0, 0, 0 ].map(() => text.readWord());
                text.position += isExtended ? 2 : 0;
            }
            let type;
            if (is16 && data.byteAt(text.position) & 0x80) {
                type = data.byteAt(text.position++);
            } else {
                type = text.readTextOrNumber();
            }
            const label = text.readTextOrNumber();
            const child = list.add(typeof type === "number" ? EXE_CONTROLS[type] || "Type " + type : type, typeof label === "number" ? "Resource " + label : label);
            child.add("Number", id === 0xFFFF ? "None" : id);
            child.add("Size", controlWidth + " × " + controlHeight);
            // Data for creating the control
            if (is16) {
                text.position += 1 + data.byteAt(text.position);
            } else {
                const extra = text.readWord();
                text.position += isExtended ? extra : Math.max(0, extra - 2);
            }
        }
    }

    addShortcuts(node, data) {
        const size = this.is16 ? 5 : 8, count = Math.floor(data.length() / size);
        let shown = 0;
        for (let i = 0; i < count; i++) {
            const p = i * size, flags = data.byteAt(p), key = data.ushortLeAt(p + (this.is16 ? 1 : 2)), id = data.ushortLeAt(p + (this.is16 ? 3 : 4));
            const modifiers = (flags & 8 ? "Ctrl+" : "") + (flags & 0x10 ? "Alt+" : "") + (flags & 4 ? "Shift+" : "");
            let name;
            if (flags & 1) {
                name = EXE_KEYS[key] || (key >= 112 && key <= 135 ? "F" + (key - 111) : key >= 96 && key <= 105 ? "Numpad " + (key - 96) : key >= 48 && key <= 90 ? String.fromCharCode(key) : "Key " + key);
            } else {
                name = key < 32 ? "Ctrl+" + String.fromCharCode(key + 64) : String.fromCharCode(key);
            }
            node.add(modifiers + name, "Command " + id);
            shown++;
            if (flags & 0x80) {
                break;
            }
        }
        node.value = shown + (shown === 1 ? " shortcut" : " shortcuts");
    }

    // A tree of blocks, each with a name, a value, and more blocks.
    addVersion(node, data, start, limit, depth, is16) {
        const length = data.ushortLeAt(start), valueLength = data.ushortLeAt(start + 2), end = Math.min(start + length, limit), text = this.makeTextReader(data, start + (is16 ? 4 : 6));
        const align = (position) => Math.ceil(position / 4) * 4;
        const isText = !is16 && data.ushortLeAt(start + 4) === 1;
        const key = text.readText();
        let position = align(text.position), parent = node;
        if (depth === 0) {
            if (valueLength >= 52 && data.uintLeAt(position) === 0xFEEF04BD) {
                this.addFixedVersion(node, data, position);
            }
        } else if (depth === 3) {
            // Some compilers count characters, and others bytes.
            const value = is16 ? data.getStringAt(position, Math.min(valueLength, end - position)) : data.getStringAt(position, end - position, "utf-16le");
            if (key === "Translation" && (is16 || !isText)) {
                const list = [];
                for (let p = position; p + 4 <= Math.min(end, position + valueLength); p += 4) {
                    list.push(exeDescribeLanguage(data.ushortLeAt(p)) + ", code page " + data.ushortLeAt(p + 2));
                }
                node.add("Translation", list.join("; "));
                return length;
            }
            node.add(key, value.trim());
            if (!this.versionStrings.has(key)) {
                this.versionStrings.set(key, value.trim());
            }
            return length;
        } else if (key === "VarFileInfo") {
            parent = node.add("Languages");
        } else if (depth === 2 && /^[0-9a-f]{8}$/i.test(key)) {
            parent = node.add("Text", exeDescribeLanguage(parseInt(key.substring(0, 4), 16)) + ", code page " + parseInt(key.substring(4), 16));
        } else if (depth === 2) {
            // This level is absent from the list of languages.
            return this.addVersion(node, data, start, limit, 3, is16);
        }
        position = align(position + (depth === 0 ? valueLength : 0));
        while (position + 6 <= end && depth < 3) {
            const size = this.addVersion(parent, data, position, end, depth + 1, is16);
            if (size < 6) {
                break;
            }
            position = align(position + size);
        }
        return length;
    }

    addFixedVersion(node, data, position) {
        const read = (offset) => data.uintLeAt(position + offset);
        const version = (offset) => [ read(offset) >>> 16, read(offset) & 0xFFFF, read(offset + 4) >>> 16, read(offset + 4) & 0xFFFF ].join(".");
        node.add("File version", version(8));
        node.add("Product version", version(16));
        node.add("Flags", describeFlags((read(24) & read(28)) >>> 0, EXE_VERSION_FLAGS));
        node.add("System", describeEnum(read(32) >>> 16, { 0: "Unknown", 1: "DOS", 2: "OS/2, 16-bit", 3: "OS/2, 32-bit", 4: "Windows NT" }));
        node.add("Kind of file", describeEnum(read(36), EXE_FILE_TYPES));
        const time = read(44) * 0x100000000 + read(48);
        if (time > 0) {
            // Counted in units of 100 nanoseconds since 1601
            node.add("Date", formatDate(Math.floor(time / 10000) - 11644473600000));
        }
    }

    addFont(node, data) {
        const font = exeReadFont(data);
        node.value = font.name;
        node.add("Name", font.face);
        node.add("Copyright", data.getStringAt(6, 60));
        node.add("Format version", (font.version >> 8) + "." + (font.version & 0xFF));
        node.add("Kind", font.isVector ? "Lines" : "Pixels");
        node.add("Size", font.points + " pt, " + (font.width || "variable") + " × " + font.height + " pixels");
        node.add("Average width", data.ushortLeAt(91));
        node.add("Largest width", font.maxWidth);
        node.add("Height above the baseline", data.ushortLeAt(74));
        if (!font.isVector) {
            node.add("Designed for", data.ushortLeAt(72) + " × " + data.ushortLeAt(70) + " dpi");
        }
        node.add("Weight", data.ushortLeAt(83));
        const styles = [ "italic", "underlined", "struck out" ].filter((name, i) => data.byteAt(80 + i) !== 0);
        node.add("Style", styles.join(", ") || "Normal");
        node.add("Character set", describeEnum(data.byteAt(85), EXE_FONT_CHARSETS));
        node.add("Characters", font.first + " to " + font.last);
        this.pages.fonts.push({ name: font.name, getBlob: () => encodeBmp(exeDrawFont(data, font)) });
    }

    // Shows everything that can be displayed, starting with the icon of the program.
    setContent() {
        const { fonts, icons, bitmaps, others, cursors } = this.pages, pages = [].concat(fonts, icons, bitmaps, others, cursors);
        if (pages.length > 0) {
            this.reader.setContent({
                type: "image",
                pageLabel: fonts.length === pages.length ? "Font" : "Picture",
                pageCount: pages.length,
                getPage: (i) => pages[i].getBlob(),
                getPageName: (i) => pages[i].name
            });
        }
    }
}

// Reads the header of a font, and the positions of its characters.
function exeReadFont(data) {
    const version = data.ushortLeAt(0), isVector = (data.ushortLeAt(66) & 1) !== 0, width = data.ushortLeAt(86), height = data.ushortLeAt(88);
    const font = { version, isVector, width, height, points: data.ushortLeAt(68), maxWidth: data.ushortLeAt(93), first: data.byteAt(95), last: data.byteAt(96), glyphs: [] };
    font.face = exeReadText(data, data.uintLeAt(105)) || "Unknown";
    font.name = font.face + (isVector ? "" : ", " + font.points + " pt, " + (width ? width + " × " : "") + height + " pixels");
    const bits = data.uintLeAt(113), count = font.last - font.first + 1;
    for (let i = 0; i < count; i++) {
        let glyph = null;
        if (isVector) {
            // A font with a fixed width has no list of widths.
            const p = 117 + i * (width ? 2 : 4);
            glyph = p + 4 <= data.length() ? { width: width || data.ushortLeAt(p + 2), offset: bits + data.ushortLeAt(p) } : null;
        } else if (version >= 0x300) {
            const p = 148 + i * 6;
            glyph = p + 6 <= data.length() ? { width: data.ushortLeAt(p), offset: data.uintLeAt(p + 2) } : null;
        } else if (version >= 0x200) {
            const p = 118 + i * 4;
            glyph = p + 4 <= data.length() ? { width: data.ushortLeAt(p), offset: data.ushortLeAt(p + 2) } : null;
        }
        font.glyphs.push(glyph);
    }
    return font;
}

// Draws all characters of a font in a table with 16 columns.
function exeDrawFont(data, font) {
    const glyphs = font.glyphs.filter((glyph) => glyph && glyph.width > 0), margin = Math.max(2, Math.ceil(font.height / 8));
    if (glyphs.length === 0) {
        throw new Error("This kind of font can't be shown.");
    }
    const row = font.first >> 4, rows = (font.last >> 4) - row + 1;
    const cellWidth = glyphs.reduce((max, { width }) => Math.max(max, width), 1) + margin * 2, cellHeight = font.height + margin * 2;
    if (cellWidth * cellHeight * 16 * rows > EXE_MAX_FONT_PIXELS) {
        throw new Error("This font is too large to show.");
    }
    const image = new ImageData(cellWidth * 16, cellHeight * rows), pixels = new Uint32Array(image.data.buffer);
    pixels.fill(0xFFFFFFFF);
    font.glyphs.forEach((glyph, i) => {
        if (!glyph) {
            return;
        }
        const code = font.first + i, left = (code & 15) * cellWidth + margin, top = ((code >> 4) - row) * cellHeight + margin;
        const setPixel = (x, y) => {
            if (x >= -margin && x < cellWidth - margin && y >= -margin && y < cellHeight - margin) {
                pixels[(top + y) * image.width + left + x] = 0xFF000000;
            }
        };
        if (font.isVector) {
            exeDrawStrokes(data, glyph.offset, i + 1 < font.glyphs.length && font.glyphs[i + 1] ? font.glyphs[i + 1].offset : data.length(), setPixel);
            return;
        }
        // The pixels are stored in columns that are 8 pixels wide.
        for (let x = 0; x < glyph.width; x++) {
            for (let y = 0; y < font.height; y++) {
                const position = glyph.offset + (x >> 3) * font.height + y;
                if (position < data.length() && data.byteAt(position) & (0x80 >> (x & 7))) {
                    setPixel(x, y);
                }
            }
        }
    });
    return image;
}

// Draws lines, each of which is given by the distance to its end. A mark means to move without drawing.
function exeDrawStrokes(data, position, end, setPixel) {
    let x = 0, y = 0, isDrawing = true;
    end = Math.min(end, data.length());
    while (position + 1 < end) {
        if (data.byteAt(position) === 0x80) {
            isDrawing = false;
            position++;
            continue;
        }
        const dx = data.sbyteAt(position), dy = data.sbyteAt(position + 1), steps = Math.max(Math.abs(dx), Math.abs(dy));
        for (let i = 0; isDrawing && i <= steps; i++) {
            setPixel(Math.round(x + (steps && dx * i / steps)), Math.round(y + (steps && dy * i / steps)));
        }
        x += dx;
        y += dy;
        isDrawing = true;
        position += 2;
    }
}
