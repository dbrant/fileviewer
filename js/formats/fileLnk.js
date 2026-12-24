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
 LNK: shortcuts of Windows. The target is stored in several ways, so that it can be found again if it was moved: as a
 list of the folders that lead to it (which can also be virtual folders, like the Control Panel), as a path along with
 the drive or network share, and by the IDs that NTFS gives to files. The format is documented in [MS-SHLLINK], except
 for the contents of the items in the list.
 */

const LNK_HEADER_SIZE = 76;
const LNK_MAX_PADDING = 40;
const LNK_MAX_TEXT = 260;

const LNK_FLAGS = {
    1: "list of folders", 2: "link information", 4: "comment", 8: "relative path", 0x10: "working folder", 0x20: "arguments", 0x40: "icon", 0x80: "Unicode", 0x100: "ignore the link information", 0x200: "path with variables", 0x400: "separate process", 0x1000: "Windows Installer",
    0x2000: "run as administrator", 0x4000: "icon path with variables", 0x8000: "no alias for the folders", 0x20000: "compatibility layer", 0x40000: "no tracking", 0x80000: "properties of the target", 0x100000: "no tracking of the path", 0x200000: "no tracking of known folders",
    0x400000: "no alias for known folders", 0x800000: "link to another shortcut", 0x1000000: "remove alias when saving", 0x2000000: "prefer the path with variables", 0x4000000: "keep the local list for network paths"
};
const LNK_ATTRIBUTES = {
    1: "read-only", 2: "hidden", 4: "system", 0x10: "folder", 0x20: "archive", 0x40: "device", 0x80: "normal", 0x100: "temporary", 0x200: "sparse", 0x400: "reparse point", 0x800: "compressed", 0x1000: "offline", 0x2000: "not indexed", 0x4000: "encrypted",
    0x8000: "integrity stream", 0x20000: "no scrub data", 0x80000: "pinned", 0x100000: "unpinned", 0x400000: "recall on access"
};
const LNK_WINDOWS = { 1: "Normal", 3: "Maximized", 7: "Minimized" };
const LNK_DRIVE_TYPES = [ "Unknown", "No root directory", "Removable drive", "Hard disk", "Network drive", "CD-ROM", "RAM disk" ];
const LNK_NETWORK_TYPES = { 0x20000: "Windows (SMB)", 0x250000: "Clearcase", 0x2E0000: "WebDAV", 0x2F0000: "Hummingbird", 0x340000: "RSA", 0x3B0000: "ObjectiveDFS", 0x3D0000: "NFS (Citrix)", 0x400000: "VMware", 0x410000: "VirtualBox", 0x420000: "NFS (Microsoft)", 0x430000: "Google Drive" };
const LNK_KEYS = { 0x08: "Backspace", 0x09: "Tab", 0x0D: "Enter", 0x1B: "Esc", 0x20: "Space", 0x21: "Page Up", 0x22: "Page Down", 0x23: "End", 0x24: "Home", 0x25: "Left", 0x26: "Up", 0x27: "Right", 0x28: "Down", 0x2D: "Insert", 0x2E: "Delete", 0x90: "Num Lock", 0x91: "Scroll Lock" };
const LNK_BLOCKS = {
    0xA0000001: "Path with variables", 0xA0000002: "Console window", 0xA0000003: "Tracking", 0xA0000004: "Code page of the console", 0xA0000005: "Special folder", 0xA0000006: "Windows Installer", 0xA0000007: "Icon path with variables", 0xA0000008: "Compatibility layer",
    0xA0000009: "Properties", 0xA000000B: "Known folder", 0xA000000C: "List of folders (Windows Vista and later)"
};
const LNK_SPECIAL_FOLDERS = {
    0: "Desktop", 2: "Programs", 3: "Control Panel", 4: "Printers", 5: "Documents", 6: "Favorites", 7: "Startup", 8: "Recent", 9: "Send To", 10: "Recycle Bin", 11: "Start Menu", 13: "Music", 14: "Videos", 16: "Desktop folder", 17: "This PC", 18: "Network", 20: "Fonts",
    21: "Templates", 22: "Start Menu (all users)", 23: "Programs (all users)", 24: "Startup (all users)", 25: "Desktop (all users)", 26: "Application data", 28: "Application data (local)", 35: "Application data (all users)", 36: "Windows", 37: "System", 38: "Program Files", 39: "Pictures", 40: "User profile",
    41: "System (32-bit)", 42: "Program Files (32-bit)", 43: "Common Files", 44: "Common Files (32-bit)", 46: "Documents (all users)", 47: "Administrative Tools (all users)", 48: "Administrative Tools"
};
const LNK_PANEL_CATEGORIES = [ "All Control Panel items", "Appearance and Personalization", "Hardware and Sound", "Network and Internet", "Sounds, Speech, and Audio Devices", "System and Security", "Clock, Language, and Region", "Ease of Access", "Programs", "User Accounts", "Security Center", "Mobile PC" ];
// Items that contain a set of properties. For the first one, there is also the ID of a folder.
const LNK_KNOWN_FOLDER_ITEM = 0x23FEBBEE;
const LNK_PROPERTY_ITEMS = [ LNK_KNOWN_FOLDER_ITEM, 0x10141981, 0x23A3DFD5, 0x3B93AFBB, 0xBEEBEE00 ];
// Phones, cameras, and players
const LNK_DEVICE_ITEMS = { 0x08312006: "Portable device", 0x10312005: "Storage of a portable device", 0x07192006: "File on a portable device" };
// The digits of numbers in base 85, as used by the Windows Installer
const LNK_INSTALLER_DIGITS = "!$%&'()*+,-.0123456789=?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{}~";

function parseLnk(reader) {
    const results = new ResultNode("Shortcut structure");
    try {
        new LnkParser(reader, results).parse();
    } catch (e) {
        reader.addWarning("Error while reading LNK: " + e);
    }
    return results;
}

// Formats a time as used by Windows, in units of 100 ns since 1601.
function lnkFormatTime(reader, position) {
    const value = reader.ulongLeAt(position);
    return value === 0 ? "None" : formatDate(Math.floor(value / 10000) - 11644473600000);
}

function lnkGetFolderName(guid) {
    return LNK_FOLDER_NAMES[guid] || "";
}

function lnkFormatFolder(guid) {
    const name = lnkGetFolderName(guid);
    return name ? name + " (" + guid + ")" : guid;
}

class LnkParser {

    constructor(reader, results) {
        Object.assign(this, { reader, results });
        this.info = {};
        this.texts = {};
    }

    // Reads text up to a zero, but not beyond the given end.
    readText(position, end, isWide) {
        return position < end ? this.reader.getStringAt(position, end - position, isWide ? "utf-16le" : "windows-1252") : "";
    }

    parse() {
        const { reader, results } = this, flags = this.flags = reader.uintLeAt(20), summary = results.add("Type"), summaryEnd = results.nodes.length;
        this.position = LNK_HEADER_SIZE;
        try {
            this.addHeader();
            if (flags & 1) {
                const size = reader.ushortLeAt(this.position), node = results.add("List of folders");
                this.info.items = this.addItems(node, this.position + 2, this.position + 2 + size);
                this.position += 2 + size;
            }
            if (flags & 2) {
                this.addLinkInfo();
            }
            this.addTexts();
            this.addBlocks();
        } catch (e) {
            reader.addWarning("Some of the shortcut is missing or damaged: " + e);
        }
        this.finish(summary, summaryEnd);
    }

    addHeader() {
        const { reader, results, flags, info } = this, node = results.add("Header");
        node.add("Contents and options", describeFlags(flags, LNK_FLAGS));
        info.attributes = reader.uintLeAt(24);
        node.add("Attributes of the target", describeFlags(info.attributes, LNK_ATTRIBUTES));
        node.add("Target created", lnkFormatTime(reader, 28));
        node.add("Target last accessed", lnkFormatTime(reader, 36));
        node.add("Target modified", lnkFormatTime(reader, 44));
        // Only the lowest 32 bits of the size are stored.
        node.add("Size of the target", reader.uintLeAt(52) + " bytes");
        info.iconIndex = reader.intLeAt(56);
        node.add("Index of the icon", info.iconIndex);
        info.window = LNK_WINDOWS[reader.uintLeAt(60)] || "";
        node.add("Window", describeEnum(reader.uintLeAt(60), LNK_WINDOWS));
        info.key = this.describeKey(reader.byteAt(64), reader.byteAt(65));
        node.add("Keyboard shortcut", info.key || "None");
    }

    describeKey(key, modifiers) {
        if (key === 0) {
            return "";
        }
        const name = (key >= 0x30 && key <= 0x39) || (key >= 0x41 && key <= 0x5A) ? String.fromCharCode(key) : key >= 0x70 && key <= 0x87 ? "F" + (key - 0x6F) : LNK_KEYS[key] || "Key " + toHex(key);
        return [ modifiers & 2 ? "Ctrl" : "", modifiers & 4 ? "Alt" : "", modifiers & 1 ? "Shift" : "", name ].filter((part) => part).join("+");
    }

    // Describes a list of items that lead to the target. Returns { path, kind, isFolder }.
    addItems(node, start, end) {
        const { reader } = this, result = { path: "", kind: "", isFolder: false };
        let count = 0;
        end = Math.min(end, reader.length());
        for (let p = start; p + 2 <= end;) {
            const size = reader.ushortLeAt(p);
            if (size === 0) {
                break;
            }
            if (size < 3 || p + size > end) {
                reader.addWarning("The list of folders is damaged.");
                break;
            }
            count++;
            const child = node.add("Item");
            try {
                this.addItem(child, p, size, result);
            } catch (e) {
                child.value = child.value || "Damaged";
            }
            p += size;
        }
        node.value = count;
        return result;
    }

    // Each item has a type, and its contents depend on it.
    addItem(node, start, size, result) {
        const { reader } = this, type = reader.byteAt(start + 2), group = type & 0x70, end = start + size;
        const signature = size >= 10 ? reader.uintLeAt(start + 6) : 0;
        const append = (name) => { result.path += (result.path && !result.path.endsWith("\\") ? "\\" : "") + name; };
        const set = (key, name, kind) => {
            node.key = key;
            node.value = name;
            result.kind = kind;
            result.isFolder = kind === "folder";
        };
        if (LNK_PROPERTY_ITEMS.includes(signature)) {
            const guid = signature === LNK_KNOWN_FOLDER_ITEM && reader.ushortLeAt(start + 12) === 16 && size >= 30 ? formatGuid(reader, start + 14) : "", name = lnkGetFolderName(guid);
            set(guid ? "Virtual folder" : "Virtual item", guid ? lnkFormatFolder(guid) : "", guid ? "folder" : "item");
            const title = this.addItemProperties(node, start, end);
            node.value = node.value || title;
            append(name || title || guid || "?");
        } else if (LNK_DEVICE_ITEMS[signature]) {
            const texts = this.findTexts(start + 10, end);
            set(LNK_DEVICE_ITEMS[signature], texts[0] || "", "item on a portable device");
            texts.slice(1, 20).forEach((text) => node.add("Text", text));
            append(texts[0] || "?");
        } else if ((type === 0x1F || type === 0x2E) && size >= 20) {
            const guid = formatGuid(reader, start + 4), name = lnkGetFolderName(guid);
            set("Virtual folder", lnkFormatFolder(guid), "folder");
            // A path on a drive doesn't need the folders in front of it.
            append(name || guid);
        } else if (group === 0x20) {
            const drive = this.readText(start + 3, Math.min(end, start + 25), false);
            set("Drive", drive, "folder");
            result.path = drive;
        } else if (group === 0x30) {
            append(this.addFileItem(node, start, start, end, set));
        } else if (type === 0x74 && reader.matches(start + 6, "CFSF")) {
            append(this.addFileItem(node, start, start + 10, end, set));
        } else if (group === 0x40) {
            const options = reader.byteAt(start + 4), location = this.readText(start + 5, end, false);
            set({ 1: "Domain", 2: "Server", 3: "Network share", 6: "Network", 7: "Entire network" }[type & 0x0F] || "Network location", location, "folder");
            let position = start + 5 + location.length + 1;
            if (options & 0x80) {
                const text = this.readText(position, end, false);
                node.add("Description", text);
                position += text.length + 1;
            }
            const comment = options & 0x40 ? this.readText(position, end, false) : "";
            if (comment) {
                node.add("Comment", comment);
            }
            if (location.startsWith("\\\\")) {
                result.path = location;
            } else {
                append(location);
            }
        } else if (type === 0x61) {
            const isWide = (reader.byteAt(start + 3) & 0x80) !== 0, address = this.readText(start + 6 + reader.ushortLeAt(start + 4), end, isWide);
            set("Web address", address, "web address");
            result.path = address;
        } else if (type === 0x71 && size >= 30) {
            const guid = formatGuid(reader, start + 14);
            set("Control Panel item", lnkFormatFolder(guid), "Control Panel item");
            append(lnkGetFolderName(guid) || guid);
        } else if (size >= 12 && reader.uintLeAt(start + 4) === 0x39DE2184) {
            const name = LNK_PANEL_CATEGORIES[reader.uintLeAt(start + 8)] || "Unknown category";
            set("Control Panel category", name, "folder");
            append(name);
        } else {
            set("Other item", "", "item");
            node.add("Type", toHex(type, 2));
            const title = this.addItemProperties(node, start, end);
            if (reader.matches(start + 6, "APPS")) {
                node.key = "App";
                result.kind = "app";
            }
            const texts = title ? [] : this.findTexts(start + 3, end);
            node.value = title || texts[0] || "";
            texts.slice(1, 20).forEach((text) => node.add("Text", text));
            if (!title && texts.length === 0) {
                node.add("Data", formatHexBytes(reader.bytesAt(start + 2, size - 2)));
            }
            append(node.value || "?");
        }
        this.addExtensions(node, start, end);
    }

    // Adds the properties of a file or folder, and returns its name. They can be inside another item.
    addFileItem(node, itemStart, start, end, set) {
        const { reader } = this, type = reader.byteAt(start + 2), isWide = (type & 4) !== 0, isFolder = (type & 1) !== 0, unit = isWide ? 2 : 1;
        const size = reader.uintLeAt(start + 4), date = reader.ushortLeAt(start + 8), time = reader.ushortLeAt(start + 10), attributes = reader.ushortLeAt(start + 12);
        const name = this.readText(start + 14, end, isWide), next = start + 14 + (name.length + 1) * unit;
        const extension = this.findExtensions(itemStart, end).find(({ signature }) => signature === 0xBEEF0004), details = extension ? this.readFileExtension(extension) : {};
        const longName = details.name || name;
        set(isFolder ? "Folder" : "File", longName, isFolder ? "folder" : "file");
        // Before Windows XP, the short name came second, and there can be a zero in front of it for alignment.
        const shortName = details.name ? name : extension || next >= end ? "" : this.readText(next + (reader.byteAt(next) === 0 ? unit : 0), end, isWide);
        if (shortName && shortName !== longName) {
            node.add("Short name", shortName);
        }
        if (!isFolder) {
            node.add("Size", size + " bytes");
        }
        node.add("Modified", formatDosDate(date, time) + (date > 0 ? " UTC" : ""));
        if (details.created) {
            node.add("Created", details.created);
            node.add("Last accessed", details.accessed);
        }
        node.add("Attributes", describeFlags(attributes, LNK_ATTRIBUTES));
        if (details.reference) {
            node.add("Number of the file (NTFS)", details.reference);
        }
        if (details.localizedName) {
            node.add("Localized name", details.localizedName);
        }
        return longName;
    }

    // Returns the additional blocks of an item. The item ends with the position of the first one.
    findExtensions(start, end) {
        const { reader } = this, blocks = [], offset = end - start >= 14 ? reader.ushortLeAt(end - 2) : 0;
        for (let p = start + offset; offset >= 4 && p + 8 <= end;) {
            const size = reader.ushortLeAt(p), signature = reader.uintLeAt(p + 4);
            if (size < 8 || p + size > end || signature >>> 16 !== 0xBEEF) {
                break;
            }
            blocks.push({ start: p, end: p + size, version: reader.ushortLeAt(p + 2), signature });
            p += size;
        }
        return blocks;
    }

    // Reads the block with the long name and the dates of a file.
    readFileExtension({ start, end, version }) {
        const { reader } = this, date = (position) => formatDosDate(reader.ushortLeAt(position), reader.ushortLeAt(position + 2)) + (reader.ushortLeAt(position) > 0 ? " UTC" : "");
        const result = { created: date(start + 8), accessed: date(start + 12) };
        let p = start + 18, localizedSize = 0;
        if (version >= 7) {
            const low = reader.uintLeAt(p + 2), high = reader.ushortLeAt(p + 6), sequence = reader.ushortLeAt(p + 8);
            result.reference = low + high > 0 ? high * 2 ** 32 + low + (sequence > 0 ? ", sequence number " + sequence : "") : "";
            p += 18;
        }
        if (version >= 3) {
            localizedSize = reader.ushortLeAt(p);
            p += 2 + (version >= 9 ? 4 : 0) + (version >= 8 ? 4 : 0);
            result.name = this.readText(p, end - 2, true);
            if (localizedSize > 0) {
                result.localizedName = this.readText(p + (result.name.length + 1) * 2, end - 2, version >= 7);
            }
        }
        return result;
    }

    // Adds the additional blocks, except for the one that is already part of the file's properties.
    addExtensions(node, start, end) {
        const { reader } = this;
        for (const block of this.findExtensions(start, end)) {
            const { start: p, end: blockEnd, signature } = block, size = blockEnd - p;
            if (signature === 0xBEEF0004) {
                continue;
            } else if (signature === 0xBEEF0003 && size >= 24) {
                node.add("Class", lnkFormatFolder(formatGuid(reader, p + 8)));
            } else if (signature === 0xBEEF0019 && size >= 40) {
                node.add("Provided by", lnkFormatFolder(formatGuid(reader, p + 8)));
            } else if (signature === 0xBEEF001D) {
                node.add("Program", this.readText(p + 10, blockEnd, true));
            } else if (signature === 0xBEEF001E) {
                node.add("Pinned as", this.readText(p + 10, blockEnd, true));
            } else if (signature === 0xBEEF0026 && size >= 36) {
                [ "Created", "Modified", "Last accessed" ].forEach((name, i) => node.add(name + " (exact)", lnkFormatTime(reader, p + 12 + i * 8)));
            } else if (signature === 0xBEEF0027) {
                this.addProperties(node, p + 8, blockEnd);
            } else {
                node.add("Unknown block " + toHex(signature), size + " bytes");
            }
        }
    }

    // Some items contain properties at varying positions. Returns the name of the item, if that is one of them.
    addItemProperties(node, start, end) {
        const position = this.reader.indexOf("1SPS", start, end);
        if (position < start + 4) {
            return "";
        }
        const values = this.addProperties(node, position - 4, end), names = [ "ItemNameDisplay", "Tile.DisplayName", "AppUserModel.ID" ];
        return String(values.get(names.find((name) => values.get(name))) || "");
    }

    // Adds a list of properties, which are in sets that are identified by a GUID. Returns the values by name.
    addProperties(node, start, end) {
        const { reader } = this, values = new Map();
        for (let p = start; p + 24 <= end;) {
            const size = reader.uintLeAt(p), setEnd = p + size;
            if (size < 24 || setEnd > end || !reader.matches(p + 4, "1SPS")) {
                break;
            }
            const guid = formatGuid(reader, p + 8), names = LNK_PROPERTY_NAMES[guid] || {}, hasNames = guid === "D5CDD505-2E9C-101B-9397-08002B2CF9AE";
            for (let q = p + 24; q + 9 <= setEnd;) {
                const valueSize = reader.uintLeAt(q), id = reader.uintLeAt(q + 4);
                if (valueSize < 9 || q + valueSize > setEnd) {
                    break;
                }
                const name = hasNames ? this.readText(q + 9, Math.min(q + 9 + id, setEnd), true) : names[id] || guid + ", " + id;
                let value = "";
                try {
                    value = this.readProperty(q + 9 + (hasNames ? id : 0), q + valueSize);
                } catch (e) {
                    value = "Damaged";
                }
                values.set(name, value);
                node.add(name, /^Tile\..*ground$/.test(name) ? toHex(value, 8) : value);
                q += valueSize;
            }
            p = setEnd;
        }
        return values;
    }

    readProperty(position, end) {
        const { reader } = this, type = reader.ushortLeAt(position);
        if (type === 0x1011 || type === 0x42) {
            const size = reader.uintLeAt(position + 4);
            return size + " bytes" + (type === 0x1011 && size <= 32 ? ": " + formatHexBytes(reader.bytesAt(position + 8, Math.min(size, end - position - 8))) : "");
        }
        const value = oleReadPropertyValue(reader.subReader(position, end - position), 0, "windows-1252");
        return typeof value === "object" ? (value.time > 0 ? formatDate(Math.floor(value.time / 10000) - 11644473600000) : "None") : value;
    }

    // Finds texts in data whose format is unknown.
    findTexts(start, end) {
        const bytes = this.reader.bytesAt(start, end - start), find = (text) => text.match(/[^\0-\x1F\x7F-\xA0\u0100-\uFFFF]{4,}/g) || [];
        const wide = [ 0, 1 ].map((offset) => find(new TextDecoder("utf-16le").decode(bytes.subarray(offset)))).sort((a, b) => b.join("").length - a.join("").length)[0];
        return wide.length > 0 ? wide : find(decodeString(bytes.map((value) => value || 1)));
    }

    // Describes where the target is: on a drive, or in the network.
    addLinkInfo() {
        const { reader, results, info } = this, start = this.position, size = reader.uintLeAt(start), end = Math.min(reader.length(), start + size), node = results.add("Link information");
        this.position += Math.max(4, size);
        if (size < 28) {
            node.value = "Empty";
            return;
        }
        const headerSize = reader.uintLeAt(start + 4), flags = reader.uintLeAt(start + 8), hasWide = headerSize >= 0x24;
        // Texts can be there twice, and only the second one can have all characters.
        const read = (base, offset, wideOffset) => {
            const wide = wideOffset > 0 ? this.readText(base + wideOffset, end, true) : "";
            return wide || (offset > 0 ? this.readText(base + offset, end, false) : "");
        };
        const suffix = read(start, reader.uintLeAt(start + 24), hasWide ? reader.uintLeAt(start + 32) : 0);
        const join = (base) => base + (base && suffix && !base.endsWith("\\") ? "\\" : "") + suffix;
        if (flags & 1) {
            const volume = start + reader.uintLeAt(start + 12), labelOffset = reader.uintLeAt(volume + 12), type = reader.uintLeAt(volume + 4), base = read(start, reader.uintLeAt(start + 16), hasWide ? reader.uintLeAt(start + 28) : 0);
            const serial = toHex(reader.uintLeAt(volume + 8), 8).substring(2), label = labelOffset === 0x14 ? read(volume, 0, reader.uintLeAt(volume + 16)) : read(volume, labelOffset, 0);
            info.localPath = join(base);
            // Without Unicode, the characters can be wrong.
            info.isExact = hasWide || /^[\x20-\x7E]*$/.test(info.localPath);
            node.add("Path", info.localPath);
            node.add("Kind of drive", describeEnum(type, LNK_DRIVE_TYPES));
            node.add("Serial number of the drive", serial.substring(0, 4) + "-" + serial.substring(4));
            node.add("Name of the drive", label || "None");
            info.drive = type === 3 ? "" : LNK_DRIVE_TYPES[type] || "";
        }
        if (flags & 2) {
            const network = start + reader.uintLeAt(start + 20), nameOffset = reader.uintLeAt(network + 8), networkFlags = reader.uintLeAt(network + 4), deviceOffset = reader.uintLeAt(network + 12), hasWideNames = nameOffset > 0x14;
            const share = read(network, nameOffset, hasWideNames ? reader.uintLeAt(network + 20) : 0);
            info.networkPath = join(share);
            node.add("Path in the network", info.networkPath);
            if (networkFlags & 1) {
                node.add("Drive letter", read(network, deviceOffset, hasWideNames ? reader.uintLeAt(network + 24) : 0));
            }
            if (networkFlags & 2) {
                node.add("Kind of network", describeEnum(reader.uintLeAt(network + 16), LNK_NETWORK_TYPES));
            }
        }
    }

    // Texts that the user can change
    addTexts() {
        const { reader, results, flags, texts } = this, isWide = (flags & 0x80) !== 0, list = [ [ 4, "Comment" ], [ 8, "Relative path" ], [ 0x10, "Working folder" ], [ 0x20, "Arguments" ], [ 0x40, "Icon" ] ].filter(([ flag ]) => flags & flag);
        if (list.length === 0) {
            return;
        }
        const node = results.add("Texts");
        for (const [ , name ] of list) {
            let length = reader.ushortLeAt(this.position);
            // Windows reads only the start of these texts, and expects the next one right after that, whatever the
            // length in the file is.
            if (length > LNK_MAX_TEXT && name !== "Arguments" && name !== "Icon") {
                reader.addWarning("The length of \"" + name + "\" is given as " + length + " characters, but Windows reads only " + LNK_MAX_TEXT + ". This has been used to hide what a shortcut does.");
                length = LNK_MAX_TEXT;
            }
            const size = length * (isWide ? 2 : 1);
            texts[name] = reader.getStringAt(this.position + 2, size, isWide ? "utf-16le" : "windows-1252");
            node.add(name, texts[name]);
            this.position += 2 + size;
        }
    }

    addBlocks() {
        const { reader, results } = this;
        let node = null;
        while (this.position + 4 <= reader.length()) {
            const start = this.position, size = reader.uintLeAt(start);
            // The last block consists of only a size.
            if (size < 4) {
                this.position += 4;
                break;
            }
            if (size < 8 || start + size > reader.length()) {
                reader.addWarning("The additional data is damaged.");
                return;
            }
            node = node || results.add("Additional data");
            const type = reader.uintLeAt(start + 4), child = node.add(LNK_BLOCKS[type] || "Unknown block " + toHex(type));
            try {
                this.addBlock(child, type, start, start + size);
            } catch (e) {
                child.value = "Damaged";
            }
            this.position += size;
        }
        const rest = reader.length() - this.position;
        if (rest > 0) {
            const child = results.add("Data after the shortcut", rest + " bytes");
            child.add("Offset", this.position);
            // Files that were recovered from a disk can have zeros at the end.
            const isEmpty = reader.bytesAt(this.position, Math.min(rest, 1 << 20)).every((value) => value === 0);
            if (isEmpty) {
                child.add("Contents", "Zeros");
            } else {
                exeAddNestedFile(child, reader, this.position, rest);
            }
            if (rest >= 16 && !isEmpty) {
                reader.addWarning("There are " + rest + " bytes after the end of the shortcut, which isn't usual.");
            }
        }
    }

    addBlock(node, type, start, end) {
        const { reader, info } = this, word = (offset) => reader.ushortLeAt(start + offset), number = (offset) => reader.uintLeAt(start + offset);
        // The same text without and with Unicode
        const readBoth = () => this.readText(start + 268, end, true) || this.readText(start + 8, start + 268, false);
        switch (type) {
            case 0xA0000001:
                node.value = info.variablePath = readBoth();
                break;
            case 0xA0000002:
                node.add("Size of the window", word(16) + " × " + word(18));
                node.add("Size of the buffer", word(12) + " × " + word(14));
                node.add("Position", number(124) ? "Automatic" : reader.shortLeAt(start + 20) + ", " + reader.shortLeAt(start + 22));
                node.add("Font", this.readText(start + 44, start + 108, true) + ", " + word(34) + " pixels high");
                node.add("Weight of the font", number(40));
                node.add("Size of the cursor", number(108) + "%");
                [ [ 112, "Full screen" ], [ 116, "Quick edit" ], [ 120, "Insert" ], [ 136, "No duplicates in the history" ] ].forEach(([ offset, name ]) => node.add(name, number(offset) ? "Yes" : "No"));
                node.add("History", number(132) + " buffers of " + number(128) + " commands");
                node.add("Colors", "Text " + (word(8) & 15) + ", background " + (word(8) >> 4 & 15));
                node.add("Palette", Array.from({ length: 16 }, (item, i) => "#" + [ 0, 1, 2 ].map((part) => reader.byteAt(start + 140 + i * 4 + part).toString(16).toUpperCase().padStart(2, "0")).join("")).join(" "));
                break;
            case 0xA0000003:
                node.value = info.computer = this.readText(start + 16, start + 32, false);
                [ "Volume ID", "File ID", "Original volume ID", "Original file ID" ].forEach((name, i) => this.addTrackingId(node, name, start + 32 + i * 16));
                break;
            case 0xA0000004:
                node.value = number(8);
                break;
            case 0xA0000005:
                node.value = number(8) === 0xFFFFFFFF ? "None" : describeEnum(number(8), LNK_SPECIAL_FOLDERS);
                break;
            case 0xA0000006:
                this.addInstallerId(node, readBoth());
                break;
            case 0xA0000007:
                node.value = info.variableIcon = readBoth();
                break;
            case 0xA0000008:
                node.value = this.readText(start + 8, end, true);
                break;
            case 0xA0000009:
                info.properties = this.addProperties(node, start + 8, end);
                node.value = info.properties.size;
                break;
            case 0xA000000B:
                node.value = lnkFormatFolder(formatGuid(reader, start + 8));
                break;
            case 0xA000000C:
                info.items = this.addItems(node, start + 8, end);
                break;
            default:
                node.value = (end - start) + " bytes";
        }
    }

    // These IDs can contain the time when they were made, and the network address of the computer.
    addTrackingId(node, name, position) {
        const { reader } = this, child = node.add(name, formatGuid(reader, position)), high = reader.ushortLeAt(position + 6);
        if (high >>> 12 === 1 && (reader.byteAt(position + 8) & 0xC0) === 0x80) {
            // The time is in units of 100 ns since October 15, 1582. The lowest bit of the volume's ID has another use.
            const time = (high & 0xFFF) * 2 ** 48 + reader.ushortLeAt(position + 4) * 2 ** 32 + reader.uintLeAt(position);
            child.add("Created", formatDate(Math.floor(time / 10000) - 12219292800000));
            const address = Array.from(reader.bytesAt(position + 10, 6), (value) => value.toString(16).toUpperCase().padStart(2, "0")).join(":");
            child.add("Network address", address);
            this.info.networkAddress = this.info.networkAddress || address;
        }
    }

    // Programs that were installed by the Windows Installer are identified by a product, a feature, and a component.
    addInstallerId(node, text) {
        node.value = this.info.installerId = text;
        const readGuid = (part) => {
            const bytes = new DataView(new ArrayBuffer(16)), digits = Array.from(part, (character) => LNK_INSTALLER_DIGITS.indexOf(character));
            if (digits.length !== 20 || digits.includes(-1)) {
                return "";
            }
            for (let i = 0; i < 4; i++) {
                bytes.setUint32(i * 4, digits.slice(i * 5, i * 5 + 5).reduceRight((value, digit) => value * 85 + digit, 0) % 2 ** 32, true);
            }
            return formatGuid(new DataReader(new Uint8Array(bytes.buffer)), 0);
        };
        const product = readGuid(text.substring(0, 20)), match = /^([^<>]*)([<>])(.*)$/s.exec(text.substring(20));
        if (product && match) {
            node.add("Product", product);
            this.info.product = product;
            node.add("Feature", match[1] || "The only one");
            if (match[2] === ">") {
                node.add("Component", readGuid(match[3].substring(0, 20)) || match[3]);
            }
        }
    }

    // Adds a summary, and chooses the description of the format.
    finish(summary, position) {
        const { reader, results, info, texts, flags } = this, items = info.items || { path: "", kind: "", isFolder: false }, list = [], add = (key, value) => {
            if (value) {
                list.push(new ResultNode(key, value));
            }
        };
        const isPath = (text) => /^([a-z]:|\\\\)/i.test(text || ""), linkPath = flags & 0x100 ? "" : (info.isExact || !isPath(items.path) ? info.localPath : "") || (info.localPath ? "" : info.networkPath);
        const target = linkPath || (flags & 0x2000000 ? info.variablePath : "") || items.path || info.variablePath || texts["Relative path"] || "";
        const isProgram = /\.(exe|com|bat|cmd|msc|scr)$/i.test(target) || info.installerId, isRealPath = isPath(target) || target.startsWith("%");
        const kind = !isRealPath && items.kind && ![ "file", "item" ].includes(items.kind) ? items.kind : items.isFolder || (info.attributes & 0x10) ? "folder" : isProgram ? "program" : items.kind === "item" || !target ? "" : "file";
        const app = info.properties && info.properties.get("AppUserModel.ID");
        const description = kind ? " to " + (/^[aeiou]/.test(kind) ? "an " : "a ") + kind : "";
        summary.value = "Shortcut" + description;
        add("Target", target);
        add("Target with variables", (info.variablePath || "").toLowerCase() !== target.toLowerCase() ? info.variablePath : "");
        add("Arguments", texts.Arguments);
        add("Working folder", texts["Working folder"]);
        add("Comment", texts.Comment);
        const icon = info.variableIcon || texts.Icon;
        add("Icon", icon ? icon + (info.iconIndex !== 0 ? ", " + (info.iconIndex < 0 ? "ID " + -info.iconIndex : "number " + (info.iconIndex + 1)) : "") : "");
        add("Window", info.window !== "Normal" ? info.window : "");
        add("Keyboard shortcut", info.key);
        add("Run as administrator", flags & 0x2000 ? "Yes" : "");
        add("Product (Windows Installer)", info.product);
        add("App ID", app);
        add("Kind of drive", info.drive);
        add("Made on the computer", info.computer);
        results.nodes.splice(position, 0, ...list);
        // Windows shows only the start of the arguments, which has been used to hide what a shortcut does.
        const longest = Math.max(0, ...((texts.Arguments || "").match(/[\s\u200B]+/g) || []).map((text) => text.length));
        if (longest >= LNK_MAX_PADDING) {
            reader.addWarning("The arguments contain " + longest + " blank characters in a row, which can hide the rest of them in Windows.");
        }
        reader.setFormatDetails({ description: "Windows shortcut" + description + "." });
    }
}
