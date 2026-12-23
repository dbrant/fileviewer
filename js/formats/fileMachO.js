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
 Mach-O: programs, libraries, and object files of macOS, iOS, and other systems by Apple. The header is followed by a
 list of commands that tell how to load the file, and where everything is. A universal file contains several of these
 files, each for a different processor.
 */

const MACHO_MAX_NAME = 2048;
const MACHO_MAX_SHOWN = 2000;
const MACHO_MAX_COMMANDS = 20000;
const MACHO_MAX_SYMBOLS = 2000000;
const MACHO_MAX_EXPORTS = 200000;
const MACHO_MAX_FILES = 40;

const MACHO_PROCESSORS = { 1: "VAX", 6: "Motorola 68000", 7: "x86", 8: "MIPS", 10: "Motorola 98000", 11: "PA-RISC", 12: "ARM", 13: "Motorola 88000", 14: "SPARC", 15: "Intel i860", 16: "Alpha", 18: "PowerPC", 0x01000007: "x64", 0x0100000C: "ARM64", 0x0200000C: "ARM64 (32-bit pointers)", 0x01000012: "PowerPC 64-bit" };
const MACHO_VARIANTS = {
    7: { 3: "all", 4: "80486", 5: "Pentium", 0x16: "Pentium Pro", 0x36: "Pentium II" }, 0x01000007: { 3: "all", 8: "Haswell" }, 12: { 0: "all", 5: "ARMv4T", 6: "ARMv6", 7: "ARMv5TEJ", 9: "ARMv7", 10: "ARMv7F", 11: "ARMv7s", 12: "ARMv7k", 14: "ARMv6-M", 15: "ARMv7-M", 16: "ARMv7E-M" },
    0x0100000C: { 0: "all", 1: "ARMv8", 2: "ARM64e" }, 0x0200000C: { 1: "ARMv8" }, 18: { 0: "all", 1: "601", 2: "602", 3: "603", 4: "603e", 5: "603ev", 6: "604", 7: "604e", 9: "750 (G3)", 10: "7400 (G4)", 11: "7450 (G4)", 100: "970 (G5)" }, 0x01000012: { 0: "all", 100: "970 (G5)" }
};
const MACHO_FILE_TYPES = [ "Unknown", "Object file", "Program", "Fixed library", "Core dump", "Preloaded program", "Library", "Dynamic linker", "Bundle", "Library stub", "Debug symbols", "Kernel extension", "File set" ];
const MACHO_FLAGS = {
    1: "no undefined symbols", 2: "incrementally linked", 4: "for the dynamic linker", 8: "bound early", 0x10: "prebound", 0x20: "split segments", 0x80: "two-level names", 0x100: "flat names", 0x200: "no multiple definitions", 0x400: "no prebinding", 0x800: "prebindable",
    0x1000: "all modules bound", 0x2000: "subsections by symbols", 0x4000: "canonical", 0x8000: "weak symbols defined", 0x10000: "uses weak symbols", 0x20000: "execution of the stack allowed", 0x40000: "safe for root", 0x80000: "safe for setuid", 0x100000: "no re-exported libraries",
    0x200000: "random addresses (PIE)", 0x400000: "can be removed if unused", 0x800000: "thread-local variables", 0x1000000: "no execution of the heap", 0x2000000: "safe for app extensions", 0x4000000: "names don't match the dynamic information", 0x8000000: "simulator support", 0x80000000: "in the shared cache"
};
const MACHO_COMMANDS = {
    0x01: "Segment", 0x02: "Symbols", 0x03: "GDB symbols", 0x04: "Thread", 0x05: "Thread (UNIX)", 0x06: "Fixed library", 0x07: "Fixed library name", 0x08: "Identification", 0x0B: "Dynamic symbols", 0x0C: "Library", 0x0D: "Name of this library", 0x0E: "Dynamic linker", 0x0F: "Name of the dynamic linker",
    0x10: "Prebound library", 0x11: "Initialization routine", 0x12: "Umbrella framework", 0x13: "Umbrella library", 0x14: "Client", 0x15: "Library in the umbrella", 0x16: "Two-level hints", 0x17: "Prebinding checksum", 0x18: "Library (optional)", 0x19: "Segment", 0x1A: "Initialization routine",
    0x1B: "UUID", 0x1C: "Path for finding libraries", 0x1D: "Code signature", 0x1E: "Information for split segments", 0x1F: "Library (re-exported)", 0x20: "Library (loaded when needed)", 0x21: "Encryption", 0x22: "Dynamic linking", 0x23: "Library (upward)", 0x24: "System needed", 0x25: "System needed", 0x26: "Starts of functions",
    0x27: "Environment of the dynamic linker", 0x28: "Entry point", 0x29: "Data in code", 0x2A: "Source version", 0x2B: "Requirements of libraries", 0x2C: "Encryption", 0x2D: "Linker option", 0x2E: "Hints for optimization", 0x2F: "System needed", 0x30: "System needed", 0x31: "Note", 0x32: "Build version",
    0x33: "Exported symbols", 0x34: "Chained fixups", 0x35: "File in the set", 0x36: "Atom information"
};
const MACHO_LIBRARY_COMMANDS = [ 0x0C, 0x18, 0x1F, 0x20, 0x23 ];
const MACHO_OLD_PLATFORMS = { 0x24: "macOS", 0x25: "iOS", 0x2F: "tvOS", 0x30: "watchOS" };
const MACHO_PLATFORMS = { 1: "macOS", 2: "iOS", 3: "tvOS", 4: "watchOS", 5: "bridgeOS", 6: "Mac Catalyst", 7: "iOS Simulator", 8: "tvOS Simulator", 9: "watchOS Simulator", 10: "DriverKit", 11: "visionOS", 12: "visionOS Simulator", 13: "Firmware", 14: "SEP OS" };
const MACHO_TOOLS = { 1: "Clang", 2: "Swift", 3: "ld", 4: "LLD", 1024: "Metal" };
const MACHO_SECTION_TYPES = [ "Regular", "Zeros", "Strings", "4-byte numbers", "8-byte numbers", "Pointers to numbers or strings", "Pointers to symbols", "Lazy pointers to symbols", "Symbol stubs", "Initialization functions", "Termination functions", "Merged", "Zeros (large)", "Interposing",
    "16-byte numbers", "DTrace objects", "Lazy pointers to symbols of libraries", "Thread-local data", "Thread-local zeros", "Thread-local variables", "Pointers to thread-local variables", "Thread-local initialization functions", "Offsets of initialization functions" ];
const MACHO_PROTECTION = { 1: "read", 2: "write", 4: "execute" };
const MACHO_SIGNATURE_PARTS = { 0: "Code directory", 1: "Hash of Info.plist", 2: "Requirements", 3: "Resources", 4: "Application", 5: "Entitlements", 6: "Disk image", 7: "Entitlements (binary)", 8: "Launch constraint", 9: "Launch constraint of the parent", 10: "Launch constraint of the responsible program", 11: "Library constraint", 0x10000: "Certificates", 0x10001: "Identification", 0x10002: "Ticket" };
const MACHO_SIGNATURE_FLAGS = { 1: "host", 2: "ad hoc", 4: "can get task access", 8: "installer", 0x100: "refuse invalid code", 0x200: "kill if invalid", 0x400: "checks expiration", 0x800: "restricted", 0x1000: "enforced", 0x2000: "libraries must be signed", 0x10000: "hardened runtime", 0x20000: "signed by the linker" };
const MACHO_HASHES = { 1: "SHA-1", 2: "SHA-256", 3: "SHA-256 (shortened)", 4: "SHA-384" };

function parseMachO(reader) {
    const results = new ResultNode("Mach-O structure");
    try {
        const magic = reader.uintBeAt(0);
        if (magic === 0xCAFEBABE || magic === 0xCAFEBABF) {
            machoAddUniversal(results, reader, magic === 0xCAFEBABF);
        } else {
            const summary = new MachOParser(reader, results).parse();
            reader.setFormatDetails({ description: summary + "." });
        }
    } catch (e) {
        reader.addWarning("Error while reading Mach-O: " + e);
    }
    return results;
}

function machoGetVariant(processor, variant) {
    const name = (MACHO_VARIANTS[processor] || {})[variant & 0xFFFFFF];
    return name && name !== "all" ? name : "";
}

function machoGetProcessor(processor, variant) {
    const name = MACHO_PROCESSORS[processor] || "Unknown (" + toHex(processor) + ")", detail = machoGetVariant(processor, variant);
    return detail === "ARM64e" ? detail : name + (detail ? " (" + detail + ")" : "");
}

// Describes a file that contains several others.
function machoAddUniversal(results, reader, is64) {
    const count = reader.uintBeAt(4), size = is64 ? 32 : 20, files = [];
    for (let i = 0; i < Math.min(count, MACHO_MAX_FILES) && 8 + (i + 1) * size <= reader.length(); i++) {
        const p = 8 + i * size;
        files.push({ processor: reader.uintBeAt(p), variant: reader.uintBeAt(p + 4), offset: is64 ? reader.ulongBeAt(p + 8) : reader.uintBeAt(p + 8), size: is64 ? reader.ulongBeAt(p + 16) : reader.uintBeAt(p + 12), alignment: reader.uintBeAt(p + (is64 ? 24 : 16)) });
    }
    const summary = results.add("Type"), summaries = [];
    for (const { processor, variant, offset, size: fileSize, alignment } of files) {
        const node = results.add("File for " + machoGetProcessor(processor, variant));
        node.add("Offset", offset);
        node.add("Size", fileSize + " bytes");
        node.add("Alignment", (alignment < 32 ? 2 ** alignment : "Invalid"));
        try {
            const file = reader.subReader(offset, fileSize);
            if (offset + fileSize > reader.length()) {
                reader.addWarning("The file is truncated.");
            }
            if (file.matches(0, "!<arch>\n")) {
                node.value = "Static library";
                summaries.push("Static library");
            } else {
                node.value = new MachOParser(file, node).parse();
                summaries.push(node.value.split(",")[0]);
            }
        } catch (e) {
            reader.addWarning("Error while reading Mach-O file for " + machoGetProcessor(processor, variant) + ": " + e);
        }
    }
    const kind = summaries[0] || "Mach-O file", names = files.map(({ processor, variant }) => machoGetProcessor(processor, variant)).join(", ");
    summary.value = "Universal file with " + files.length + (files.length === 1 ? " part" : " parts") + ": " + kind + ", " + names;
    reader.setFormatDetails({ description: kind + ", universal (" + names + ")." });
}

class MachOParser {

    constructor(reader, results) {
        const magic = reader.uintBeAt(0);
        Object.assign(this, { reader, results });
        this.isLittle = magic === 0xCEFAEDFE || magic === 0xCFFAEDFE;
        this.is64 = magic === 0xCFFAEDFE || magic === 0xFEEDFACF;
        if (!this.is64 && magic !== 0xCEFAEDFE && magic !== 0xFEEDFACE) {
            throw new Error("The header is damaged.");
        }
        this.segments = [];
        this.sections = [];
        this.libraries = [];
        this.info = { tools: [] };
        this.symbolTable = null;
        this.exportTable = null;
        this.hasTwoLevels = false;
    }

    read16(position) {
        return this.reader.ushortAt(position, this.isLittle);
    }

    read32(position) {
        return this.reader.uintAt(position, this.isLittle);
    }

    readWord(position) {
        return !this.is64 ? this.read32(position) : this.isLittle ? this.reader.ulongLeAt(position) : this.reader.ulongBeAt(position);
    }

    formatAddress(value) {
        return "0x" + value.toString(16).toUpperCase().padStart(8, "0");
    }

    // Version numbers are packed into 16, 8, and 8 bits.
    readVersion(position) {
        const value = this.read32(position), patch = value & 0xFF;
        return (value >>> 16) + "." + (value >> 8 & 0xFF) + (patch > 0 ? "." + patch : "");
    }

    readText(position, limit) {
        return this.reader.getStringAt(position, Math.max(0, Math.min(MACHO_MAX_NAME, limit === undefined ? MACHO_MAX_NAME : limit - position)), "utf-8");
    }

    // Returns a summary.
    parse() {
        const { reader, results } = this, start = this.is64 ? 32 : 28;
        this.processor = this.read32(4);
        this.type = this.read32(12);
        const variant = this.read32(8), count = this.read32(16), size = this.read32(20), flags = this.flags = this.read32(24);
        this.hasTwoLevels = (flags & 0x80) !== 0;

        const summary = results.add("Type"), position = results.nodes.length, node = results.add("File header");
        node.add("Class", this.is64 ? "64-bit" : "32-bit");
        node.add("Byte order", this.isLittle ? "Little-endian" : "Big-endian");
        node.add("Processor", machoGetProcessor(this.processor, variant));
        node.add("Type", describeEnum(this.type, MACHO_FILE_TYPES));
        node.add("Load commands", count + ", " + size + " bytes");
        node.add("Flags", describeFlags(flags, MACHO_FLAGS));

        const commands = results.add("Load commands", count), end = Math.min(reader.length(), start + size);
        let p = start, i = 0;
        for (; i < count && i < MACHO_MAX_COMMANDS && p + 8 <= end; i++) {
            const commandSize = this.read32(p + 4);
            if (commandSize < 8 || p + commandSize > end) {
                break;
            }
            this.addCommand(commands, p, commandSize);
            p += commandSize;
        }
        if (i < count) {
            reader.addWarning("Some of the load commands are missing or damaged.");
        }
        const steps = [ [ "imports", () => this.addSymbols() ], [ "exports", () => this.addExports() ], [ "embedded data", () => this.addEmbeddedData() ], [ "code signature", () => this.addSignature() ] ];
        steps.forEach(([ name, step ]) => {
            try {
                step();
            } catch (e) {
                reader.addWarning("Error while reading Mach-O (" + name + "): " + e);
            }
        });
        this.checkEnd();
        return this.finish(summary, position, variant);
    }

    addCommand(parent, p, size) {
        const { info } = this, type = this.read32(p) & 0x7FFFFFFF, node = parent.add(MACHO_COMMANDS[type] || "Unknown (" + toHex(type) + ")"), end = p + size;
        const text = (offset) => this.readText(p + this.read32(p + offset), end);
        try {
            if (type === 0x01 || type === 0x19) {
                this.addSegment(node, p, size, type === 0x19);
            } else if (MACHO_LIBRARY_COMMANDS.includes(type) || type === 0x0D) {
                node.value = text(8);
                node.add("Version", this.readVersion(p + 16));
                node.add("Compatible with version", this.readVersion(p + 20));
                if (type === 0x0D) {
                    info.libraryName = node.value;
                    info.libraryVersion = this.readVersion(p + 16);
                } else {
                    this.libraries.push(node.value);
                }
            } else if ([ 0x06, 0x07, 0x0E, 0x0F, 0x12, 0x13, 0x14, 0x15, 0x1C, 0x27 ].includes(type)) {
                node.value = text(8);
            } else if (type === 0x02) {
                this.symbolTable = { offset: this.read32(p + 8), count: this.read32(p + 12), strings: this.read32(p + 16), stringSize: this.read32(p + 20) };
                node.value = this.symbolTable.count + (this.symbolTable.count === 1 ? " symbol" : " symbols");
                node.add("Position", "at offset " + this.symbolTable.offset);
                node.add("Names", this.symbolTable.stringSize + " bytes, at offset " + this.symbolTable.strings);
            } else if (type === 0x0B) {
                [ "Local symbols", "Defined external symbols", "Undefined symbols" ].forEach((name, i) => node.add(name, this.read32(p + 12 + i * 8)));
                node.add("Indirect symbols", this.read32(p + 60));
            } else if (type === 0x1B) {
                const hex = Array.from(this.reader.bytesAt(p + 8, 16), (value) => value.toString(16).toUpperCase().padStart(2, "0")).join("");
                node.value = info.uuid = hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
            } else if (type in MACHO_OLD_PLATFORMS) {
                this.setPlatform(node, MACHO_OLD_PLATFORMS[type], this.readVersion(p + 8), this.read32(p + 12) > 0 ? this.readVersion(p + 12) : "");
            } else if (type === 0x32) {
                const platform = this.read32(p + 8);
                this.setPlatform(node, MACHO_PLATFORMS[platform] || "Unknown system (" + platform + ")", this.readVersion(p + 12), this.read32(p + 16) > 0 ? this.readVersion(p + 16) : "");
                for (let i = 0; i < this.read32(p + 20) && 24 + (i + 1) * 8 <= size; i++) {
                    const tool = this.read32(p + 24 + i * 8), name = MACHO_TOOLS[tool] || "Tool " + tool, version = this.readVersion(p + 28 + i * 8);
                    node.add("Made with", name + " " + version);
                    info.tools.push(name + " " + version);
                }
            } else if (type === 0x2A) {
                const high = this.read32(p + (this.isLittle ? 12 : 8)), low = this.read32(p + (this.isLittle ? 8 : 12));
                // Packed into 24 and four times 10 bits
                node.value = [ Math.floor(high / 256), (high & 0xFF) << 2 | low >>> 30, low >> 20 & 0x3FF, low >> 10 & 0x3FF, low & 0x3FF ].join(".").replace(/(\.0){1,3}$/, "");
            } else if (type === 0x28) {
                node.value = "at offset " + this.readLong(p + 8);
                if (this.readLong(p + 16) > 0) {
                    node.add("Size of the stack", this.readLong(p + 16) + " bytes");
                }
            } else if (type === 0x21 || type === 0x2C) {
                const isEncrypted = this.read32(p + 16) > 0;
                node.value = isEncrypted ? "Yes" : "Not encrypted";
                node.add("Range", this.read32(p + 12) + " bytes, at offset " + this.read32(p + 8));
                info.isEncrypted = info.isEncrypted || isEncrypted;
            } else if (type === 0x22) {
                [ "Relocations", "Bound symbols", "Weakly bound symbols", "Lazily bound symbols", "Exported symbols" ].forEach((name, i) => {
                    const [ offset, length ] = [ this.read32(p + 8 + i * 8), this.read32(p + 12 + i * 8) ];
                    node.add(name, length > 0 ? length + " bytes, at offset " + offset : "None");
                    if (i === 4 && length > 0) {
                        this.exportTable = { offset, size: length };
                    }
                });
            } else if ([ 0x1D, 0x1E, 0x26, 0x29, 0x2B, 0x2E, 0x33, 0x34, 0x36 ].includes(type)) {
                const [ offset, length ] = [ this.read32(p + 8), this.read32(p + 12) ];
                node.value = length + " bytes, at offset " + offset;
                if (type === 0x1D) {
                    this.signature = { offset, size: length };
                } else if (type === 0x33 && length > 0) {
                    this.exportTable = { offset, size: length };
                }
            } else if (type === 0x2D) {
                node.value = new TextDecoder().decode(this.reader.bytesAt(p + 12, size - 12)).split("\0").filter((part) => part).slice(0, this.read32(p + 8)).join(" ");
            } else if (type === 0x31) {
                node.value = this.reader.getStringAt(p + 8, 16);
                node.add("Range", this.readLong(p + 32) + " bytes, at offset " + this.readLong(p + 24));
            } else if (type === 0x35) {
                node.value = this.readText(p + this.read32(p + 24), end);
                node.add("Offset", this.readLong(p + 16));
            }
        } catch (e) {
            node.value = node.value || "Damaged";
        }
    }

    // A number that always takes up 8 bytes
    readLong(position) {
        return this.isLittle ? this.reader.ulongLeAt(position) : this.reader.ulongBeAt(position);
    }

    setPlatform(node, name, version, kit) {
        const { info } = this;
        node.value = name + " " + version + " or later";
        if (kit) {
            node.add("Made with the SDK", kit);
        }
        // Libraries for macOS can also be for Mac Catalyst.
        info.platform = info.platform || name;
        info.platformVersion = info.platformVersion || name + " " + version + " or later" + (kit ? " (made with SDK " + kit + ")" : "");
    }

    addSegment(node, p, size, is64) {
        const { reader } = this, name = reader.getStringAt(p + 8, 16), word = is64 ? 8 : 4, [ address, memorySize, offset, fileSize ] = [ 0, 1, 2, 3 ].map((i) => this.readWord(p + 24 + i * word));
        const rest = p + 24 + word * 4, count = this.read32(rest + 8), protection = (value) => Object.keys(MACHO_PROTECTION).filter((bit) => value & bit).map((bit) => MACHO_PROTECTION[bit]).join(", ") || "none";
        node.value = name;
        node.add("Offset", offset);
        node.add("Size", fileSize + " bytes" + (memorySize !== fileSize ? ", " + memorySize + " in memory" : ""));
        node.add("Address", this.formatAddress(address));
        node.add("Access", protection(this.read32(rest + 4)));
        this.segments.push({ name, address, offset, size: fileSize });
        const sectionSize = is64 ? 80 : 68;
        for (let i = 0; i < count && rest + 16 + (i + 1) * sectionSize <= p + size; i++) {
            const start = rest + 16 + i * sectionSize, next = start + 32 + word * 2, flags = this.read32(next + 16), type = flags & 0xFF;
            const section = { name: reader.getStringAt(start, 16), segment: reader.getStringAt(start + 16, 16), address: this.readWord(start + 32), size: this.readWord(start + 32 + word), offset: this.read32(next), type };
            this.sections.push(section);
            const child = node.add("Section " + section.name, section.size + " bytes");
            child.add("Type", (MACHO_SECTION_TYPES[type] || "Unknown") + (flags & 0x80000400 ? ", code" : ""));
            if (![ 1, 12, 18 ].includes(type)) {
                child.add("Offset", section.offset);
            }
            child.add("Address", this.formatAddress(section.address));
            if (this.read32(next + 12) > 0) {
                child.add("Relocations", this.read32(next + 12));
            }
        }
    }

    // Goes through the symbols, which tell what is needed from each library.
    addSymbols() {
        const { reader, symbolTable: table, info } = this;
        if (!table || table.count === 0) {
            return;
        }
        const size = this.is64 ? 16 : 12, count = Math.max(0, Math.min(table.count, MACHO_MAX_SYMBOLS, Math.floor((reader.length() - table.offset) / size))), stringEnd = Math.min(reader.length(), table.strings + table.stringSize);
        const imports = new Map(this.libraries.map((name) => [ name, [] ])), groups = { "Exported": [], "Local": [], "Debugging": [], "Absolute": [] }, counts = { "Exported": 0, "Local": 0, "Debugging": 0, "Absolute": 0 }, sources = new Set();
        const getName = (offset) => this.readText(table.strings + offset, stringEnd);
        this.definedSymbols = [];
        for (let i = 0; i < count; i++) {
            const p = table.offset + i * size, name = this.read32(p), kind = reader.byteAt(p + 4), description = this.read16(p + 6);
            if (kind & 0xE0) {
                counts.Debugging++;
                // The names of source files, and the directories that they are in
                if (kind === 0x64 && name > 0 && sources.size < MACHO_MAX_SHOWN) {
                    sources.add(getName(name));
                }
                continue;
            }
            const isExternal = (kind & 1) !== 0, type = kind & 0x0E;
            if (type === 0 || type === 0x0C) {
                const value = this.readWord(p + 8);
                if (type === 0 && value > 0) {
                    // Data whose place is chosen by the linker
                    continue;
                }
                const index = description >> 8, library = !this.hasTwoLevels ? "" : index > 0 && index <= this.libraries.length && index < 0xFD ? this.libraries[index - 1] : { 0: "This file", 0xFD: "Any weakly linked library", 0xFE: "Any library", 0xFF: "The main program" }[index] || "Unknown library";
                if (!imports.has(library)) {
                    imports.set(library, []);
                }
                imports.get(library).push({ name, isOptional: (description & 0x40) !== 0 });
                continue;
            }
            const group = type === 0x02 ? "Absolute" : isExternal ? "Exported" : "Local", symbol = { name, value: this.readWord(p + 8), isHidden: (kind & 0x10) !== 0 };
            if (isExternal && !symbol.isHidden) {
                this.definedSymbols.push(symbol);
            }
            counts[group]++;
            if (groups[group].length < MACHO_MAX_SHOWN) {
                groups[group].push(symbol);
            }
        }
        this.getSymbolName = getName;

        const importCount = [ ...imports.values() ].reduce((sum, list) => sum + list.length, 0);
        if (importCount > 0) {
            const node = this.results.add("Imports", importCount + (importCount === 1 ? " symbol" : " symbols"));
            imports.forEach((list, library) => {
                if (list.length === 0) {
                    return;
                }
                const child = node.add(library || "From any library", list.length + (list.length === 1 ? " symbol" : " symbols"));
                addLimited(child, list.length, (i) => {
                    const name = getName(list[i].name);
                    info.hasStackProtection = info.hasStackProtection || name === "___stack_chk_fail";
                    info.hasFortify = info.hasFortify || /^___\w+_chk$/.test(name);
                    info.hasReferenceCounting = info.hasReferenceCounting || name === "_objc_release";
                    child.add(name || "(No name)", list[i].isOptional ? "optional" : "");
                }, MACHO_MAX_SHOWN);
            });
        }
        const node = new ResultNode("Symbols", count);
        Object.keys(groups).filter((name) => counts[name] > 0 && (name !== "Exported" || !this.exportTable)).forEach((name) => {
            const child = node.add(name, counts[name]);
            groups[name].forEach((symbol) => child.add(getName(symbol.name) || "(No name)", this.formatAddress(symbol.value) + (symbol.isHidden ? ", hidden" : "")));
            if (counts[name] > groups[name].length && groups[name].length > 0) {
                child.add("…", "and " + (counts[name] - groups[name].length) + " more");
            }
        });
        if (sources.size > 0) {
            const child = node.add("Source files", sources.size);
            sources.forEach((name) => child.add(name));
        }
        info.hasLocalSymbols = counts.Local > 0 || counts.Debugging > 0;
        this.symbolNode = node;
    }

    addExports() {
        const { exportTable, definedSymbols = [], results } = this;
        const items = exportTable ? this.readExports() : definedSymbols.map(({ name, value }) => ({ name: this.getSymbolName(name), text: this.formatAddress(value) }));
        if (items.length > 0 && this.type !== 1) {
            const node = results.add("Exports", items.length + (items.length === 1 ? " symbol" : " symbols"));
            addLimited(node, items.length, (i) => {
                node.add(items[i].name || "(No name)", items[i].text);
            }, MACHO_MAX_SHOWN);
        }
        if (this.symbolNode) {
            results.addResult(this.symbolNode);
        }
    }

    readExports() {
        const items = [];
        try {
            this.readExportTree(items);
        } catch (e) {
            this.reader.addWarning("The table of exported symbols is damaged.");
        }
        return items;
    }

    // Exported symbols are in a tree, in which each step adds some letters to the name.
    readExportTree(items) {
        const { exportTable } = this, bytes = this.reader.bytesAt(exportTable.offset, exportTable.size), base = (this.segments.find(({ name }) => name === "__TEXT") || { address: 0 }).address, visited = new Set(), stack = [ { position: 0, name: "" } ], decoder = new TextDecoder();
        const readNumber = (state) => {
            let value = 0, scale = 1, byte;
            do {
                if (state.position >= bytes.length || scale > 2 ** 63) {
                    throw new Error("Damaged");
                }
                byte = bytes[state.position++];
                value += (byte & 0x7F) * scale;
                scale *= 128;
            } while (byte & 0x80);
            return value;
        };
        const readString = (state) => {
            const end = bytes.indexOf(0, state.position), text = decoder.decode(bytes.subarray(state.position, end < 0 ? bytes.length : end));
            state.position = end < 0 ? bytes.length : end + 1;
            return text;
        };
        while (stack.length > 0 && items.length < MACHO_MAX_EXPORTS) {
            const state = stack.pop(), { name } = state;
            if (visited.has(state.position) || name.length > 65536) {
                throw new Error("Damaged");
            }
            visited.add(state.position);
            const size = readNumber(state), next = state.position + size;
            if (size > 0) {
                const flags = readNumber(state);
                if (flags & 8) {
                    const library = this.libraries[readNumber(state) - 1] || "an unknown library", original = readString(state);
                    items.push({ name, text: "from " + library + (original ? ", where it's " + original : "") });
                } else {
                    const address = readNumber(state);
                    items.push({ name, text: this.formatAddress((flags & 3) === 2 ? address : base + address) + ((flags & 3) === 1 ? ", thread-local" : "") + (flags & 4 ? ", weak" : "") });
                }
            }
            state.position = next;
            if (next >= bytes.length) {
                throw new Error("Damaged");
            }
            const children = [];
            for (let i = bytes[state.position++]; i > 0; i--) {
                const part = readString(state);
                children.push({ position: readNumber(state), name: name + part });
            }
            stack.push(...children.reverse());
        }
    }

    getSection(name) {
        return this.sections.find((section) => section.name === name && section.offset > 0 && section.size > 0);
    }

    addEmbeddedData() {
        const { reader, results, info } = this, properties = this.getSection("__info_plist"), go = this.getSection("__go_buildinfo");
        if (properties) {
            const text = reader.getStringAt(properties.offset, Math.min(properties.size, 1 << 20), "utf-8");
            const list = machoReadPropertyList(text), node = results.add("Properties (Info.plist)", list.size);
            list.forEach((value, key) => node.add(key, value));
            info.properties = list;
        }
        if (go) {
            info.go = (exeAddGoInfo(results, reader, go.offset, go.size) || {}).version;
        }
        const classes = this.getSection("__objc_classname");
        if (classes && this.type !== 1) {
            const names = new TextDecoder().decode(reader.bytesAt(classes.offset, Math.min(classes.size, 1 << 20))).split("\0").filter((name) => /^[\w.$ -]+$/.test(name)), node = results.add("Objective-C classes and protocols", names.length);
            addLimited(node, names.length, (i) => {
                node.add(names[i]);
            }, MACHO_MAX_SHOWN);
        }
        info.hasSwift = this.sections.some(({ name }) => name.startsWith("__swift5_"));
        info.hasDebugInfo = this.sections.some(({ name }) => name === "__debug_info");
    }

    // The signature is always big-endian, and consists of numbered parts.
    addSignature() {
        const { reader, signature, results, info } = this;
        if (!signature || signature.size === 0) {
            return;
        }
        const start = signature.offset, node = results.add("Code signature");
        if (reader.uintBeAt(start) !== 0xFADE0CC0) {
            throw new Error("It's damaged.");
        }
        const count = Math.min(reader.uintBeAt(start + 8), 100);
        for (let i = 0; i < count; i++) {
            const type = reader.uintBeAt(start + 12 + i * 8), p = start + reader.uintBeAt(start + 16 + i * 8), magic = reader.uintBeAt(p), size = reader.uintBeAt(p + 4);
            const child = node.add(type >= 0x1000 && type < 0x1005 ? "Code directory (alternative)" : MACHO_SIGNATURE_PARTS[type] || "Part " + toHex(type));
            if (magic === 0xFADE0C02) {
                this.addCodeDirectory(child, p, size);
            } else if (magic === 0xFADE7171) {
                const list = machoReadPropertyList(reader.getStringAt(p + 8, Math.min(size - 8, 1 << 20), "utf-8"));
                child.value = list.size;
                list.forEach((value, key) => child.add(key, value));
            } else if (magic === 0xFADE0B01 && size > 8) {
                info.signer = exeAddSignature(child, reader.bytesAt(p + 8, size - 8), 0);
            } else {
                child.value = size <= 8 ? "Empty" : size + " bytes";
            }
        }
        node.value = info.signer || (info.isAdHoc ? "Without a certificate (ad hoc)" : "");
    }

    addCodeDirectory(node, p, size) {
        const { reader, info } = this, version = reader.uintBeAt(p + 8), flags = reader.uintBeAt(p + 12), teamOffset = version >= 0x20200 ? reader.uintBeAt(p + 48) : 0;
        const identifier = this.readText(p + reader.uintBeAt(p + 20), p + size), hashType = reader.byteAt(p + 37), pageSize = reader.byteAt(p + 39);
        node.value = identifier;
        node.add("Identifier", identifier);
        if (teamOffset > 0) {
            info.team = this.readText(p + teamOffset, p + size);
            node.add("Team", info.team);
        }
        node.add("Version", toHex(version));
        node.add("Flags", describeFlags(flags, MACHO_SIGNATURE_FLAGS));
        node.add("Hash algorithm", describeEnum(hashType, MACHO_HASHES));
        node.add("Hashes of the contents", reader.uintBeAt(p + 28) + (pageSize > 0 && pageSize < 32 ? ", for " + 2 ** pageSize + " bytes each" : ""));
        node.add("Signed part of the file", reader.uintBeAt(p + 32) + " bytes");
        info.isAdHoc = info.isAdHoc || (flags & 2) !== 0;
        info.isHardened = info.isHardened || (flags & 0x10000) !== 0;
    }

    checkEnd() {
        const { reader } = this, end = Math.max(0, ...this.segments.map(({ offset, size }) => offset + size));
        if (end > reader.length()) {
            reader.addWarning("The file is truncated: " + (end - reader.length()) + " bytes are missing at the end.");
        } else if (this.segments.length > 0 && this.type !== 1) {
            exeAddAppendedData(this.results, reader, end, reader.length());
        }
    }

    // Adds a summary, and returns it.
    finish(summary, position, variant) {
        const { info, results, flags } = this, bits = this.is64 ? "64-bit" : "32-bit", noun = (MACHO_FILE_TYPES[this.type] || "Mach-O file").toLowerCase();
        const kind = info.platform && !/^Unknown/.test(info.platform) ? info.platform + " " + noun : this.type === 2 || this.type === 6 || this.type === 8 ? "Mac " + noun : noun.charAt(0).toUpperCase() + noun.slice(1);
        summary.value = kind + ", " + bits + ", " + machoGetProcessor(this.processor, variant);
        const items = [], add = (key, value) => {
            if (value) {
                items.push(new ResultNode(key, value));
            }
        };
        const properties = info.properties || new Map();
        add("Name", properties.get("CFBundleDisplayName") || properties.get("CFBundleName"));
        add("Identifier", properties.get("CFBundleIdentifier"));
        add("Version", properties.get("CFBundleShortVersionString") || properties.get("CFBundleVersion"));
        add("Name of the library", info.libraryName);
        add("Version of the library", info.libraryVersion);
        add("System needed", info.platformVersion);
        add("Made with", info.go || [ ...new Set(info.tools) ].join(", "));
        add("Languages", [ info.hasSwift ? "Swift" : "", this.getSection("__objc_classname") ? "Objective-C" : "" ].filter((name) => name).join(", "));
        add("UUID", info.uuid);
        add("Signed by", info.signer || (info.isAdHoc ? "Nobody (the signature has no certificate)" : ""));
        add("Team", info.team);
        add("Encrypted", info.isEncrypted ? "Yes" : "");
        add("Debug information", info.hasDebugInfo ? "Yes" : "");
        if (this.type === 2 || this.type === 6 || this.type === 8) {
            add("Local symbols", info.hasLocalSymbols ? "" : "Removed");
            add("Protections", [ flags & 0x200000 || this.type !== 2 ? "random addresses" : "", flags & 0x20000 ? "" : "no execution of the stack", info.hasStackProtection ? "stack checks" : "", info.hasFortify ? "checked functions (FORTIFY)" : "", info.isHardened ? "hardened runtime" : "" ].filter((name) => name).join(", "));
        }
        results.nodes.splice(position, 0, ...items);
        return summary.value;
    }
}

// Reads the values at the top level of a property list in XML.
function machoReadPropertyList(text) {
    const decode = (value) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
    const result = new Map(), pattern = /<(\/?)([a-z]+)[^>]*?(\/?)>([^<]*)/g;
    let match, depth = 0, key = "", parts = [];
    while ((match = pattern.exec(text)) !== null) {
        const [ , isEnd, tag, isEmpty, content ] = match;
        if (tag === "plist") {
            continue;
        }
        if (tag === "dict" || tag === "array") {
            depth += isEmpty ? 0 : isEnd ? -1 : 1;
            if (isEnd && depth === 1 && key) {
                result.set(key, parts.join(", "));
                key = "";
            }
        } else if (tag === "key" && !isEnd) {
            if (depth === 1) {
                key = decode(content);
                parts = [];
            } else {
                parts.push(decode(content) + ":");
            }
        } else if (!isEnd) {
            const value = tag === "true" ? "Yes" : tag === "false" ? "No" : decode(content);
            if (depth === 1 && key) {
                result.set(key, value);
                key = "";
            } else if (depth > 1) {
                parts.push(value);
            }
        }
    }
    return result;
}
