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
 ELF: programs, libraries, object files, and core dumps of Linux, Android, the BSDs, Solaris, and other systems. The
 file is described in two ways: segments tell how to load it into memory, and sections (which can be missing) divide
 it by purpose.
 */

const ELF_MAX_NAME = 1024;
const ELF_MAX_SHOWN = 2000;
const ELF_MAX_SECTIONS_SHOWN = 1000;
// Damaged files can claim to have any number of these.
const ELF_MAX_SYMBOLS = 2000000;
const ELF_MAX_NOTES = 5000;

const ELF_TYPES = [ "None", "Object file", "Program", "Program or library that can be loaded anywhere", "Core dump" ];
const ELF_SYSTEMS = { 0: "Unspecified (System V)", 1: "HP-UX", 2: "NetBSD", 3: "Linux", 4: "GNU Hurd", 6: "Solaris", 7: "AIX", 8: "IRIX", 9: "FreeBSD", 10: "Tru64", 11: "Novell Modesto", 12: "OpenBSD", 13: "OpenVMS", 14: "NonStop",
    15: "AROS", 16: "FenixOS", 17: "CloudABI", 18: "OpenVOS", 51: "AMD HSA", 52: "AMD PAL", 53: "AMD Mesa 3D", 64: "ARM EABI", 97: "ARM", 102: "Cell LV2", 202: "Cafe OS", 255: "Standalone" };
const ELF_MACHINES = {
    0: "None", 1: "WE 32100", 2: "SPARC", 3: "x86", 4: "Motorola 68000", 5: "Motorola 88000", 6: "Intel MCU", 7: "Intel 80860", 8: "MIPS", 9: "System/370", 10: "MIPS (little-endian)", 15: "PA-RISC", 17: "VPP500", 18: "SPARC v8+",
    19: "Intel 80960", 20: "PowerPC", 21: "PowerPC 64-bit", 22: "IBM Z", 23: "Cell SPU", 36: "NEC V800", 37: "FR20", 39: "Motorola RCE", 40: "ARM", 41: "Alpha", 42: "SuperH", 43: "SPARC v9", 44: "TriCore", 45: "ARC", 46: "H8/300",
    47: "H8/300H", 48: "H8S", 50: "Itanium", 52: "ColdFire", 53: "68HC12", 58: "StarCore", 62: "x64", 75: "VAX", 76: "CRIS", 80: "MMIX", 83: "AVR", 84: "FR30", 87: "V850", 88: "M32R", 89: "MN10300", 90: "MN10200", 91: "picoJava", 92: "OpenRISC",
    93: "ARC Compact", 94: "Xtensa", 95: "VideoCore", 105: "MSP430", 106: "Blackfin", 113: "Nios II", 115: "C166", 116: "M16C", 140: "TI C6000", 164: "Hexagon", 167: "NDS32", 183: "ARM64", 185: "AVR32", 186: "STM8", 187: "TILE64",
    188: "TILEPro", 189: "MicroBlaze", 190: "CUDA", 191: "TILE-Gx", 195: "ARC Compact v2", 197: "RL78", 201: "78K0R", 203: "RX", 220: "Z80", 224: "AMD GPU", 243: "RISC-V", 244: "Lanai", 247: "BPF", 252: "C-SKY", 258: "LoongArch", 0x9026: "Alpha"
};
const ELF_SEGMENT_TYPES = {
    0: "Unused", 1: "Loaded into memory", 2: "Dynamic linking", 3: "Interpreter", 4: "Notes", 5: "Reserved", 6: "Program headers", 7: "Thread-local storage", 0x6474E550: "Exception frames", 0x6474E551: "Stack permissions",
    0x6474E552: "Read-only after relocation", 0x6474E553: "GNU properties", 0x65A3DBE5: "OpenBSD mutable", 0x65A3DBE6: "OpenBSD random data", 0x65A3DBE7: "OpenBSD W^X exemption", 0x65A3DBE9: "OpenBSD syscalls", 0x65A41BE6: "OpenBSD boot data",
    0x6FFFFFFA: "Solaris BSS", 0x6FFFFFFB: "Solaris stack", 0x6464E550: "Solaris unwinding"
};
// The meaning of these depends on the processor.
const ELF_PROCESSOR_SEGMENTS = { 8: { 0x70000000: "Registers", 0x70000001: "Runtime procedures", 0x70000002: "Options", 0x70000003: "ABI flags" }, 40: { 0x70000001: "Exception index" }, 183: { 0x70000002: "Memory tagging" }, 243: { 0x70000003: "Processor attributes" } };
const ELF_SECTION_TYPES = {
    0: "Unused", 1: "Data", 2: "Symbols", 3: "Strings", 4: "Relocations with addends", 5: "Hash table", 6: "Dynamic linking", 7: "Notes", 8: "Uninitialized data", 9: "Relocations", 10: "Reserved", 11: "Dynamic symbols", 14: "Initialization functions",
    15: "Termination functions", 16: "Early initialization functions", 17: "Group", 18: "Extended section numbers", 19: "Compact relocations", 0x60000001: "Android relocations", 0x60000002: "Android relocations with addends", 0x6FFF4C00: "LLVM bitcode",
    0x6FFF4C03: "Significant addresses", 0x6FFFFF00: "Android compact relocations", 0x6FFFFFF5: "GNU attributes", 0x6FFFFFF6: "GNU hash table", 0x6FFFFFF7: "GNU prelink libraries", 0x6FFFFFFD: "Defined versions", 0x6FFFFFFE: "Needed versions", 0x6FFFFFFF: "Versions of symbols"
};
const ELF_SECTION_FLAGS = { 1: "write", 2: "loaded", 4: "code", 0x10: "merged", 0x20: "strings", 0x40: "information link", 0x80: "ordered", 0x200: "group", 0x400: "thread-local", 0x800: "compressed", 0x200000: "retained" };
const ELF_SEGMENT_FLAGS = [ [ 4, "read" ], [ 2, "write" ], [ 1, "execute" ] ];
const ELF_SYMBOL_TYPES = [ "Other", "Data", "Functions", "Sections", "Source files", "Common data", "Thread-local data", "", "", "", "Indirect functions" ];
const ELF_DYNAMIC_TAGS = {
    2: "Size of the relocations for functions", 3: "Global offset table", 4: "Hash table", 5: "String table", 6: "Symbol table", 7: "Relocations with addends", 8: "Size of the relocations with addends", 10: "Size of the string table",
    12: "Initialization function", 13: "Termination function", 16: "Symbolic", 17: "Relocations", 18: "Size of the relocations", 20: "Type of the relocations for functions", 21: "Debugging", 22: "Changes to code", 23: "Relocations for functions",
    24: "Resolve all symbols at the start", 25: "Array of initialization functions", 26: "Array of termination functions", 27: "Size of the initialization array", 28: "Size of the termination array", 32: "Early initialization array",
    33: "Size of the early initialization array", 36: "Compact relocations", 35: "Size of the compact relocations", 0x6FFFFEF5: "GNU hash table", 0x6FFFFFF0: "Versions of symbols", 0x6FFFFFF9: "Number of relative relocations with addends",
    0x6FFFFFFA: "Number of relative relocations", 0x6FFFFFFC: "Defined versions", 0x6FFFFFFD: "Number of defined versions", 0x6FFFFFFE: "Needed versions", 0x6FFFFFFF: "Number of needed versions"
};
// The ones that are shown in some other way, or are the same for all files
const ELF_DYNAMIC_HIDDEN = [ 0, 1, 9, 11, 14, 15, 19, 29, 30, 0x6FFFFFFB ];
const ELF_DYNAMIC_FLAGS = { 1: "uses its own path", 2: "symbolic", 4: "changes code", 8: "resolves all symbols at the start", 0x10: "static thread-local storage" };
const ELF_DYNAMIC_FLAGS_1 = { 1: "resolves all symbols at the start", 2: "global", 4: "group", 8: "can't be unloaded", 0x10: "loads filters immediately", 0x20: "initialized first", 0x40: "can't be loaded by programs", 0x80: "uses its own path", 0x100: "direct binding",
    0x400: "interposes", 0x800: "no default libraries", 0x1000: "no dumps", 0x8000000: "position-independent program" };
const ELF_MIPS_LEVELS = [ "MIPS I", "MIPS II", "MIPS III", "MIPS IV", "MIPS V", "MIPS32", "MIPS64", "MIPS32 release 2", "MIPS64 release 2", "MIPS32 release 6", "MIPS64 release 6" ];
const ELF_CORE_NOTES = { 1: "Process status", 2: "Floating-point registers", 3: "Process information", 4: "Task structure", 6: "System information", 0x46494C45: "Mapped files", 0x53494749: "Signal information", 0x202: "Extended registers", 0x46E62B7F: "SSE registers",
    0x400: "ARM registers", 0x401: "ARM thread-local storage" };
const ELF_SIGNALS = { 3: "SIGQUIT", 4: "SIGILL", 5: "SIGTRAP", 6: "SIGABRT", 7: "SIGBUS", 8: "SIGFPE", 9: "SIGKILL", 11: "SIGSEGV", 15: "SIGTERM", 31: "SIGSYS" };
const ELF_MODULE_FIELDS = { description: "Description", author: "Author", license: "License", version: "Version", vermagic: "Made for the kernel", depends: "Needs the modules", name: "Name of the module", srcversion: "Source version", alias: "Alias", parm: "Parameter",
    parmtype: "Type of a parameter", firmware: "Firmware", softdep: "Optional module", retpoline: "Protected against Spectre", intree: "Part of the kernel", import_ns: "Namespace", staging: "In development" };

function parseElf(reader) {
    const results = new ResultNode("ELF structure");
    try {
        new ElfParser(reader, results).parse();
    } catch (e) {
        reader.addWarning("Error while reading ELF: " + e);
    }
    return results;
}

class ElfParser {

    constructor(reader, results) {
        Object.assign(this, { reader, results });
        this.is64 = reader.byteAt(4) === 2;
        this.isLittle = reader.byteAt(5) !== 2;
        this.wordSize = this.is64 ? 8 : 4;
        this.segments = [];
        this.sections = [];
        this.dynamic = [];
        this.libraries = [];
        // AppImage files have a mark in the unused part of the header.
        this.info = { isAppImage: reader.matches(8, "AI") && [ 1, 2 ].includes(reader.byteAt(10)) };
    }

    read16(position) {
        return this.reader.ushortAt(position, this.isLittle);
    }

    read32(position) {
        return this.reader.uintAt(position, this.isLittle);
    }

    // A number that takes up 4 or 8 bytes, depending on the file
    readWord(position) {
        return !this.is64 ? this.read32(position) : this.isLittle ? this.reader.ulongLeAt(position) : this.reader.ulongBeAt(position);
    }

    // Large addresses aren't exact as a number.
    readAddress(position) {
        if (!this.is64) {
            return toHex(this.read32(position), 8);
        }
        const [ high, low ] = this.isLittle ? [ 4, 0 ] : [ 0, 4 ], digits = this.read32(position + high).toString(16) + this.read32(position + low).toString(16).padStart(8, "0");
        return "0x" + digits.toUpperCase().replace(/^0+(?=.{8})/, "");
    }

    readText(position) {
        return position >= 0 && position < this.reader.length() ? this.reader.getStringAt(position, ELF_MAX_NAME, "utf-8") : "";
    }

    parse() {
        const { reader, results } = this, size = this.wordSize, after = 24 + size * 3;
        this.type = this.read16(16);
        this.machine = this.read16(18);
        this.flags = this.read32(after);
        this.readSegments(this.readWord(24 + size), this.read16(after + 6), this.read16(after + 8));
        this.readSections(this.readWord(24 + size * 2), this.read16(after + 10), this.read16(after + 12), this.read16(after + 14));

        const summary = results.add("Type"), position = results.nodes.length;
        this.addHeader(after);
        const steps = [ [ "segments", () => this.addSegments() ], [ "sections", () => this.addSections() ], [ "dynamic linking", () => this.addDynamic() ], [ "imports and exports", () => this.addDynamicSymbols() ], [ "symbols", () => this.addSymbols() ],
            [ "notes", () => this.addNotes() ], [ "module information", () => this.addModuleInfo() ], [ "build information", () => this.addBuildInfo() ], [ "relocations", () => this.addRelocations() ], [ "the end", () => this.addRest() ] ];
        steps.forEach(([ name, step ]) => {
            try {
                step();
            } catch (e) {
                reader.addWarning("Error while reading ELF (" + name + "): " + e);
            }
        });
        this.finish(summary, position);
    }

    readSegments(start, entrySize, count) {
        const size = this.wordSize, needed = 8 + size * 6;
        for (let i = 0; start > 0 && entrySize >= needed && i < count && start + (i + 1) * entrySize <= this.reader.length(); i++) {
            const p = start + i * entrySize, words = this.is64 ? p + 8 : p + 4;
            const [ offset, address, , fileSize, memorySize ] = [ 0, 1, 2, 3, 4 ].map((index) => this.readWord(words + index * size));
            this.segments.push({ type: this.read32(p), flags: this.read32(this.is64 ? p + 4 : p + 24), offset, address, addressText: this.readAddress(words + size), fileSize, memorySize, alignment: this.readWord(p + (this.is64 ? 48 : 28)) });
        }
    }

    readSections(start, entrySize, count, namesIndex) {
        const { reader } = this, size = this.wordSize, needed = 16 + size * 6;
        if (start === 0 || entrySize < needed || start + entrySize > reader.length()) {
            this.hasBrokenSections = start > 0;
            return;
        }
        // Numbers that are too large are in the first section.
        count = count || this.readWord(start + 8 + size * 3);
        namesIndex = namesIndex === 0xFFFF ? this.read32(start + 8 + size * 4) : namesIndex;
        for (let i = 0; i < count && start + (i + 1) * entrySize <= reader.length(); i++) {
            const p = start + i * entrySize, words = p + 8, links = words + size * 4;
            this.sections.push({ index: i, nameOffset: this.read32(p), name: "", type: this.read32(p + 4), flags: this.readWord(words), address: this.readWord(words + size), addressText: this.readAddress(words + size), offset: this.readWord(words + size * 2), size: this.readWord(words + size * 3),
                link: this.read32(links), info: this.read32(links + 4), entrySize: this.readWord(links + 8 + size) });
        }
        this.hasBrokenSections = this.sections.length < count;
        const names = this.sections[namesIndex];
        if (names) {
            this.sections.forEach((section) => { section.name = this.readText(names.offset + section.nameOffset); });
        }
    }

    getSection(name) {
        return this.sections.find((section) => section.name === name && section.type !== 8);
    }

    // Returns the position in the file for an address in memory, or -1.
    getOffset(address) {
        const segment = this.segments.find(({ type, address: start, fileSize }) => type === 1 && address >= start && address < start + fileSize);
        return segment ? address - segment.address + segment.offset : -1;
    }

    addHeader(after) {
        const { reader, results } = this, node = results.add("File header");
        node.add("Class", this.is64 ? "64-bit" : "32-bit");
        node.add("Byte order", this.isLittle ? "Little-endian" : "Big-endian");
        node.add("System", describeEnum(reader.byteAt(7), ELF_SYSTEMS));
        if (reader.byteAt(8) > 0 && !this.info.isAppImage) {
            node.add("ABI version", reader.byteAt(8));
        }
        node.add("Type", describeEnum(this.type, ELF_TYPES));
        node.add("Processor", describeEnum(this.machine, ELF_MACHINES));
        node.add("Flags", toHex(this.flags) + this.describeProcessorFlags());
        const entry = this.readWord(24), section = entry > 0 ? this.sections.find((item) => entry >= item.address && entry < item.address + item.size && item.flags & 2) : null, offset = this.getOffset(entry);
        node.add("Entry point", entry === 0 ? "None" : this.readAddress(24) + (section ? " in " + section.name : "") + (offset >= 0 ? ", at offset " + offset : ""));
        node.add("Program headers", this.read16(after + 8) + ", at offset " + this.readWord(24 + this.wordSize));
        node.add("Section headers", this.sections.length + ", at offset " + this.readWord(24 + this.wordSize * 2));
    }

    describeProcessorFlags() {
        const { machine, flags } = this, parts = [];
        if (machine === 40) {
            parts.push(flags >>> 24 ? "EABI version " + (flags >>> 24) : "", flags & 0x200 ? "software floating point" : "", flags & 0x400 ? "hardware floating point" : "", flags & 0x800000 ? "BE8" : "");
        } else if (machine === 8 || machine === 10) {
            const abi = flags & 0x20 ? "N32" : { 1: "O32", 2: "O64", 3: "EABI32", 4: "EABI64" }[flags >> 12 & 15] || (this.is64 ? "N64" : "");
            parts.push(ELF_MIPS_LEVELS[flags >>> 28] || "", abi, flags & 2 ? "position-independent code" : "");
        } else if (machine === 243) {
            parts.push(flags & 1 ? "compressed instructions" : "", [ "software", "single-precision", "double-precision", "quad-precision" ][flags >> 1 & 3] + " floating point", flags & 8 ? "16 registers" : "");
        } else if (machine === 21) {
            parts.push(flags & 3 ? "ABI version " + (flags & 3) : "");
        }
        const text = parts.filter((part) => part).join(", ");
        return text ? " (" + text + ")" : "";
    }

    addSegments() {
        if (this.segments.length === 0) {
            return;
        }
        const node = this.results.add("Segments", this.segments.length), names = Object.assign({}, ELF_SEGMENT_TYPES, ELF_PROCESSOR_SEGMENTS[this.machine === 10 ? 8 : this.machine]);
        addLimited(node, this.segments.length, (i) => {
            const { type, flags, offset, addressText, fileSize, memorySize, alignment } = this.segments[i], child = node.add(names[type] || "Unknown (" + toHex(type) + ")");
            child.value = ELF_SEGMENT_FLAGS.filter(([ bit ]) => flags & bit).map(([ , text ]) => text).join(", ");
            child.add("Offset", offset);
            child.add("Size", fileSize + " bytes" + (memorySize !== fileSize ? ", " + memorySize + " in memory" : ""));
            child.add("Address", addressText);
            child.add("Alignment", alignment);
        }, ELF_MAX_SECTIONS_SHOWN);
        const interpreter = this.segments.find(({ type }) => type === 3);
        if (interpreter) {
            this.info.interpreter = this.readText(interpreter.offset);
        }
    }

    addSections() {
        const list = this.sections.filter(({ type, index }) => type !== 0 || index > 0);
        if (this.hasBrokenSections) {
            this.reader.addWarning("The section headers are missing. The file might be truncated.");
        }
        if (list.length === 0) {
            return;
        }
        const node = this.results.add("Sections", list.length);
        addLimited(node, list.length, (i) => {
            const { name, type, flags, offset, size, address, addressText } = list[i], child = node.add(name || "(No name)", size + " bytes");
            child.add("Type", ELF_SECTION_TYPES[type] || "Unknown (" + toHex(type) + ")");
            child.add("Flags", describeFlags(flags % 0x100000000, ELF_SECTION_FLAGS));
            if (type !== 8) {
                child.add("Offset", offset);
            }
            if (address > 0) {
                child.add("Address", addressText);
            }
        }, ELF_MAX_SECTIONS_SHOWN);
        // Compilers and linkers leave their name here.
        const comment = this.getSection(".comment");
        if (comment) {
            const names = new Set(new TextDecoder().decode(this.reader.bytesAt(comment.offset, Math.min(comment.size, 65536))).split("\0").map((name) => name.trim()).filter((name) => name));
            this.info.compilers = [ ...names ].slice(0, 20);
        }
        const link = this.getSection(".gnu_debuglink");
        if (link) {
            this.info.debugFile = this.readText(link.offset);
        }
        this.info.hasDebugInfo = this.sections.some(({ name, type }) => /^\.z?debug_info$/.test(name) && type !== 8);
    }

    addDynamic() {
        const { reader } = this, section = this.sections.find(({ type }) => type === 6), segment = this.segments.find(({ type }) => type === 2), size = this.wordSize;
        const table = segment ? { offset: segment.offset, size: segment.fileSize } : section;
        if (!table) {
            return;
        }
        for (let p = table.offset; p + size * 2 <= Math.min(reader.length(), table.offset + table.size) && this.dynamic.length < 10000; p += size * 2) {
            const tag = this.readWord(p);
            if (tag === 0) {
                break;
            }
            this.dynamic.push({ tag, value: this.readWord(p + size), text: this.readAddress(p + size) });
        }
        if (this.dynamic.length === 0) {
            return;
        }
        // The addresses are those in memory, except in a few files.
        const strings = this.getOffset(this.getTag(5)), stringSection = section && this.sections[section.link];
        this.stringsOffset = strings >= 0 ? strings : stringSection ? stringSection.offset : -1;
        const readString = (value) => this.stringsOffset < 0 ? "" : this.readText(this.stringsOffset + value);

        const node = this.results.add("Dynamic linking");
        for (const { tag, value, text } of this.dynamic) {
            if (tag === 1) {
                this.libraries.push(readString(value));
                node.add("Needed library", readString(value));
            } else if (tag === 14) {
                this.info.libraryName = readString(value);
                node.add("Name of the library", this.info.libraryName);
            } else if (tag === 15 || tag === 29) {
                node.add("Path for finding libraries" + (tag === 15 ? " (old kind)" : ""), readString(value));
            } else if (tag === 30) {
                node.add("Flags", describeFlags(value, ELF_DYNAMIC_FLAGS));
            } else if (tag === 0x6FFFFFFB) {
                node.add("More flags", describeFlags(value, ELF_DYNAMIC_FLAGS_1));
            } else if (tag === 0x7FFFFFFF || tag === 0x7FFFFFFD) {
                node.add(tag === 0x7FFFFFFF ? "Filter" : "Auxiliary filter", readString(value));
            } else if (!ELF_DYNAMIC_HIDDEN.includes(tag)) {
                node.add(ELF_DYNAMIC_TAGS[tag] || "Entry " + toHex(tag), /^(Size|Number)/.test(ELF_DYNAMIC_TAGS[tag] || "") ? value : text);
            }
        }
        node.value = this.libraries.length + (this.libraries.length === 1 ? " library" : " libraries");
    }

    getTag(tag) {
        const entry = this.dynamic.find((item) => item.tag === tag);
        return entry ? entry.value : -1;
    }

    // Returns { offset, count, strings } for the symbols that are used by other files, or null. Without sections, their
    // number is only known from the hash tables.
    findDynamicSymbols() {
        const section = this.sections.find(({ type }) => type === 11), strings = section && this.sections[section.link], entrySize = this.is64 ? 24 : 16;
        if (section && strings) {
            return { offset: section.offset, count: Math.floor(section.size / entrySize), strings: strings.offset };
        }
        const offset = this.getOffset(this.getTag(6)), hash = this.getOffset(this.getTag(4)), gnuHash = this.getOffset(this.getTag(0x6FFFFEF5));
        if (offset < 0 || this.stringsOffset < 0) {
            return null;
        }
        let count = 0;
        if (hash >= 0) {
            count = this.read32(hash + 4);
        } else if (gnuHash >= 0) {
            const bucketCount = this.read32(gnuHash), first = this.read32(gnuHash + 4), buckets = gnuHash + 16 + this.read32(gnuHash + 8) * this.wordSize, chains = buckets + bucketCount * 4;
            for (let i = 0; i < bucketCount && buckets + i * 4 + 4 <= this.reader.length(); i++) {
                count = Math.max(count, this.read32(buckets + i * 4));
            }
            if (count >= first && count > 0) {
                // The last chain ends with an odd number.
                while (count < ELF_MAX_SYMBOLS && (this.read32(chains + (count - first) * 4) & 1) === 0) {
                    count++;
                }
                count++;
            } else {
                count = first;
            }
        }
        return { offset, count, strings: this.stringsOffset };
    }

    readSymbol(table, i) {
        const p = table.offset + i * (this.is64 ? 24 : 16), [ info, other, section, value, size ] = this.is64 ? [ 4, 5, 6, 8, 16 ] : [ 12, 13, 14, 4, 8 ];
        const kind = this.reader.byteAt(p + info);
        return { name: this.read32(p), type: kind & 15, binding: kind >> 4, visibility: this.reader.byteAt(p + other) & 3, section: this.read16(p + section), value: this.readWord(p + value), address: p + value, size: this.readWord(p + size) };
    }

    getSymbolCount(table) {
        return Math.max(0, Math.min(ELF_MAX_SYMBOLS, table.count, Math.floor((this.reader.length() - table.offset) / (this.is64 ? 24 : 16))));
    }

    // Returns the versions of symbols by number, each with the name of the library that they come from.
    readVersions() {
        const versions = new Map(), needed = this.sections.find(({ type }) => type === 0x6FFFFFFE), defined = this.sections.find(({ type }) => type === 0x6FFFFFFD);
        const table = this.sections.find(({ type }) => type === 0x6FFFFFFF), strings = this.stringsOffset;
        const start = table ? table.offset : this.getOffset(this.getTag(0x6FFFFFF0));
        if (start < 0 || !(strings >= 0)) {
            return null;
        }
        let p = needed ? needed.offset : this.getOffset(this.getTag(0x6FFFFFFE)), budget = 100000;
        while (p >= 0 && budget-- > 0) {
            const library = this.readText(strings + this.read32(p + 4)), next = this.read32(p + 12);
            for (let entry = p + this.read32(p + 8), left = this.read16(p + 2); left > 0 && budget-- > 0; left--) {
                versions.set(this.read16(entry + 6), { library, name: this.readText(strings + this.read32(entry + 8)) });
                entry += this.read32(entry + 12);
            }
            p = next > 0 ? p + next : -1;
        }
        p = defined ? defined.offset : this.getOffset(this.getTag(0x6FFFFFFC));
        while (p >= 0 && budget-- > 0) {
            const next = this.read32(p + 16);
            versions.set(this.read16(p + 4), { library: "", name: this.readText(strings + this.read32(p + this.read32(p + 12))) });
            p = next > 0 ? p + next : -1;
        }
        return { start, versions };
    }

    addDynamicSymbols() {
        const table = this.findDynamicSymbols();
        if (!table) {
            return;
        }
        const count = this.getSymbolCount(table), exports = [], groups = new Map(this.libraries.map((name) => [ name, [] ]));
        let versions = null;
        try {
            versions = this.readVersions();
        } catch (e) {
            this.reader.addWarning("The versions of the symbols are damaged.");
        }
        for (let i = 1; i < count; i++) {
            const symbol = this.readSymbol(table, i);
            if (symbol.name === 0 || symbol.type === 3 || symbol.type === 4) {
                continue;
            }
            symbol.index = i;
            if (symbol.section !== 0) {
                if (symbol.binding !== 0 && symbol.visibility !== 1 && symbol.visibility !== 2) {
                    exports.push(symbol);
                }
                continue;
            }
            const position = versions ? versions.start + i * 2 : -1, version = position >= 0 && position + 2 <= this.reader.length() ? versions.versions.get(this.read16(position) & 0x7FFF) : null;
            const library = version && version.library || "";
            symbol.version = version && version.library ? version.name : "";
            if (!groups.has(library)) {
                groups.set(library, []);
            }
            groups.get(library).push(symbol);
        }
        const getName = (symbol) => this.readText(table.strings + symbol.name) || "(No name)";
        const importCount = [ ...groups.values() ].reduce((sum, list) => sum + list.length, 0);
        if (importCount > 0) {
            const node = this.results.add("Imports", importCount + (importCount === 1 ? " symbol" : " symbols"));
            // Only the versions tell which library a symbol comes from.
            groups.forEach((list, library) => {
                if (list.length === 0) {
                    return;
                }
                const child = node.add(library || "From any library", list.length + (list.length === 1 ? " symbol" : " symbols"));
                addLimited(child, list.length, (i) => {
                    const name = getName(list[i]);
                    this.checkImport(name);
                    child.add(name, [ list[i].version, list[i].type === 1 ? "data" : "", list[i].binding === 2 ? "optional" : "" ].filter((part) => part).join(", "));
                }, ELF_MAX_SHOWN);
            });
        }
        if (exports.length > 0) {
            const node = this.results.add("Exports", exports.length + (exports.length === 1 ? " symbol" : " symbols"));
            addLimited(node, exports.length, (i) => {
                const symbol = exports[i], kind = symbol.type === 1 ? "data, " : symbol.type === 6 ? "thread-local data, " : "";
                node.add(getName(symbol), kind + (symbol.type === 6 ? "" : this.readAddress(symbol.address) + ", ") + symbol.size + " bytes");
            }, ELF_MAX_SHOWN);
        }
    }

    checkImport(name) {
        if (name === "__stack_chk_fail" || name === "__stack_smash_handler") {
            this.info.hasStackProtection = true;
        } else if (/^__\w+_chk$/.test(name)) {
            this.info.hasFortify = true;
        }
    }

    addSymbols() {
        const section = this.sections.find(({ type, size }) => type === 2 && size > 0), strings = section && this.sections[section.link];
        if (!section || !strings) {
            return;
        }
        const table = { offset: section.offset, count: Math.floor(section.size / (this.is64 ? 24 : 16)) }, count = this.getSymbolCount(table), groups = {};
        for (let i = 1; i < count; i++) {
            const symbol = this.readSymbol(table, i), isMissing = symbol.section === 0 && symbol.type !== 4, name = isMissing ? "Undefined" : ELF_SYMBOL_TYPES[symbol.type] || "Other";
            const group = groups[name] = groups[name] || { count: 0, list: [] };
            group.count++;
            if (group.list.length < ELF_MAX_SHOWN) {
                group.list.push(symbol);
            }
        }
        this.info.hasSymbols = count > 1;
        const node = this.results.add("Symbols", Math.max(0, count - 1));
        Object.keys(groups).filter((name) => name !== "Sections").forEach((name) => {
            const { count: total, list } = groups[name], child = node.add(name, total);
            for (const symbol of list) {
                const text = this.readText(strings.offset + symbol.name);
                if (name === "Undefined") {
                    this.checkImport(text);
                }
                child.add(text || "(No name)", name === "Source files" || name === "Undefined" ? "" : this.readAddress(symbol.address) + (symbol.size > 0 ? ", " + symbol.size + " bytes" : "") + (symbol.binding === 0 ? ", local" : ""));
            }
            if (total > list.length) {
                child.add("…", "and " + (total - list.length) + " more");
            }
        });
    }

    addNotes() {
        // The same notes are usually in a section and in a segment.
        const areas = this.segments.filter(({ type, fileSize }) => type === 4 && fileSize > 0).map(({ offset, fileSize, alignment }) => ({ offset, size: fileSize, alignment })), seen = new Set(), notes = [];
        areas.push(...this.sections.filter(({ type }) => type === 7).map(({ offset, size }) => ({ offset, size, alignment: 4 })));
        for (const { offset, size, alignment } of areas) {
            const end = Math.min(this.reader.length(), offset + size), unit = alignment === 8 ? 8 : 4, align = (value) => Math.ceil(value / unit) * unit;
            for (let p = offset; p + 12 <= end && notes.length < ELF_MAX_NOTES;) {
                const nameSize = this.read32(p), dataSize = this.read32(p + 4), type = this.read32(p + 8), data = offset + align(p + 12 + nameSize - offset);
                if (data + dataSize > end) {
                    break;
                }
                if (!seen.has(p)) {
                    seen.add(p);
                    notes.push({ owner: this.reader.getStringAt(p + 12, nameSize), type, offset: data, size: dataSize });
                }
                p = offset + align(data + dataSize - offset);
            }
        }
        if (notes.length === 0) {
            return;
        }
        const node = this.results.add("Notes", notes.length);
        notes.forEach((note) => {
            const child = node.add(note.owner || "(No name)");
            try {
                child.value = this.describeNote(note, child) || "Type " + toHex(note.type) + ", " + note.size + " bytes";
            } catch (e) {
                child.value = "Damaged";
            }
        });
    }

    // Adds the details of a note, and returns a summary.
    describeNote({ owner, type, offset, size }, node) {
        const { reader, info } = this, hex = () => Array.from(reader.bytesAt(offset, Math.min(size, 64)), (value) => value.toString(16).padStart(2, "0")).join("");
        const readVersion = (value) => formatNumber(value / 100000, 1);
        if (owner === "GNU" && type === 1) {
            const system = { 0: "Linux", 1: "GNU Hurd", 2: "Solaris", 3: "FreeBSD", 4: "NetBSD", 5: "Syllable" }[this.read32(offset)] || "Unknown system", version = [ 4, 8, 12 ].map((i) => this.read32(offset + i)).join(".");
            info.system = system;
            info.systemVersion = version;
            return "Needs " + system + " " + version + " or later";
        } else if (owner === "GNU" && type === 3) {
            info.buildId = hex();
            return "Build ID: " + hex();
        } else if (owner === "GNU" && type === 4) {
            return "Linker: gold " + reader.getStringAt(offset, size);
        } else if (owner === "GNU" && type === 5) {
            return "Properties: " + (this.readProperties(offset, size).join(", ") || "none that are known");
        } else if (owner === "Go" && type === 4) {
            info.goBuildId = reader.getStringAt(offset, size);
            return "Go build ID: " + info.goBuildId;
        } else if (owner === "Android" && type === 1) {
            info.system = "Android";
            info.systemVersion = "API level " + this.read32(offset);
            const kit = size > 4 ? reader.getStringAt(offset + 4, Math.min(64, size - 4)) : "";
            return "Needs Android with API level " + this.read32(offset) + (kit ? ", made with NDK " + kit : "");
        } else if (owner === "FreeBSD" && type === 1) {
            info.system = "FreeBSD";
            info.systemVersion = readVersion(this.read32(offset));
            return "Made for FreeBSD " + info.systemVersion;
        } else if (owner === "NetBSD" && type === 1) {
            const version = this.read32(offset);
            info.system = "NetBSD";
            info.systemVersion = Math.floor(version / 100000000) + "." + Math.floor(version / 1000000) % 100;
            return "Made for NetBSD " + info.systemVersion;
        } else if (owner === "OpenBSD" && type === 1) {
            info.system = "OpenBSD";
            return "Made for OpenBSD";
        } else if (owner === "FDO" && type === 0xCAFE1A7E) {
            info.packageText = reader.getStringAt(offset, Math.min(size, 65536), "utf-8");
            return "Package: " + info.packageText;
        } else if (owner === "stapsdt") {
            const names = offset + this.wordSize * 3, [ provider, name ] = new TextDecoder().decode(reader.bytesAt(names, Math.min(size, 1024))).split("\0");
            return "Trace point: " + provider + ":" + name;
        } else if (owner === "CORE" || owner === "LINUX") {
            return this.describeCoreNote(type, offset, size, node);
        }
        // Many are only a text.
        const text = size > 3 && size < 4096 ? reader.getStringAt(offset, size, "utf-8") : "";
        return /^[ -~\n]{4,}$/.test(text) ? "Type " + toHex(type) + ": " + text : "";
    }

    // Returns the names of the protections that a program is made for.
    readProperties(offset, size) {
        const unit = this.wordSize, names = [];
        for (let p = offset; p + 8 <= offset + size;) {
            const type = this.read32(p), length = this.read32(p + 4), value = length >= 4 ? this.read32(p + 8) : 0;
            const known = type === 0xC0000002 ? { 1: "indirect branch tracking (IBT)", 2: "shadow stack (SHSTK)" } : type === 0xC0000000 ? { 1: "branch target identification (BTI)", 2: "pointer authentication (PAC)", 4: "guarded control stack (GCS)" }
                : type === 0xC0008002 ? { 1: "x64 baseline", 2: "x86-64-v2", 4: "x86-64-v3", 8: "x86-64-v4" } : {};
            names.push(...Object.keys(known).filter((bit) => value & bit).map((bit) => known[bit] + (type === 0xC0008002 ? " is needed" : "")));
            p += 8 + Math.ceil(length / unit) * unit;
        }
        return names;
    }

    describeCoreNote(type, offset, size, node) {
        const { reader, info } = this, name = ELF_CORE_NOTES[type] || "", is64 = this.is64;
        if (type === 1) {
            const signal = this.read16(offset + 12), pid = this.read32(offset + (is64 ? 32 : 24));
            info.signal = info.signal || (signal > 0 ? describeEnum(signal, ELF_SIGNALS) : "");
            node.add("Process", pid);
            node.add("Signal", describeEnum(signal, ELF_SIGNALS));
        } else if (type === 3) {
            const start = offset + (is64 ? 40 : 28);
            info.program = reader.getStringAt(start, 16);
            info.command = reader.getStringAt(start + 16, 80).trim();
            node.add("Program", info.program);
            node.add("Command", info.command);
        } else if (type === 0x46494C45) {
            const unit = this.wordSize, count = Math.min(this.readWord(offset), Math.floor(size / unit / 3)), names = new TextDecoder().decode(reader.bytesAt(offset + unit * (2 + count * 3), size)).split("\0");
            addLimited(node, count, (i) => {
                node.add(names[i], this.readAddress(offset + unit * (2 + i * 3)) + " to " + this.readAddress(offset + unit * (3 + i * 3)));
            });
        }
        return name ? name + ", " + size + " bytes" : "";
    }

    // Modules of the Linux kernel have a list of names and values.
    addModuleInfo() {
        const section = this.getSection(".modinfo"), { reader, info } = this;
        if (!section) {
            return;
        }
        const items = new TextDecoder().decode(reader.bytesAt(section.offset, Math.min(section.size, 1 << 20))).split("\0").filter((item) => item.includes("="));
        info.module = {};
        const node = this.results.add("Module information", items.length);
        addLimited(node, items.length, (i) => {
            const position = items[i].indexOf("="), key = items[i].substring(0, position), value = items[i].substring(position + 1);
            info.module[key] = info.module[key] || value;
            node.add(ELF_MODULE_FIELDS[key] || key, value);
        }, ELF_MAX_SHOWN);
    }

    addBuildInfo() {
        const section = this.getSection(".go.buildinfo");
        if (section) {
            const go = exeAddGoInfo(this.results, this.reader, section.offset, section.size);
            if (go) {
                this.info.go = go.version;
                this.info.system = this.info.system || go.system;
            }
        }
    }

    addRelocations() {
        const list = this.sections.filter(({ type, size }) => (type === 4 || type === 9) && size > 0);
        if (list.length === 0) {
            return;
        }
        const node = this.results.add("Relocations"), count = ({ type, size }) => Math.floor(size / (this.wordSize * (type === 4 ? 3 : 2)));
        node.value = list.reduce((sum, section) => sum + count(section), 0);
        addLimited(node, list.length, (i) => {
            node.add(list[i].name, count(list[i]));
        }, ELF_MAX_SECTIONS_SHOWN);
    }

    addRest() {
        const { reader, results } = this, length = reader.length(), size = this.wordSize, after = 24 + size * 3;
        const ends = this.segments.map(({ offset, fileSize }) => offset + fileSize).concat(this.sections.filter(({ type }) => type !== 8 && type !== 0).map((section) => section.offset + section.size));
        const tableEnd = this.sections.length > 0 ? this.readWord(24 + size * 2) + this.sections.length * this.read16(after + 10) : 0, end = Math.max(after + 16, tableEnd, ...ends);
        if (end > length) {
            reader.addWarning("The file is truncated: " + (end - length) + " bytes are missing at the end.");
            return;
        }
        const mark = "~Module signature appended~\n", markStart = length - mark.length;
        if (this.info.module && reader.matches(markStart, mark)) {
            const start = markStart - 12, signatureSize = reader.uintBeAt(start + 8), node = results.add("Signature of the module", signatureSize + " bytes");
            if (reader.byteAt(start + 2) === 2 && signatureSize <= start - end) {
                this.info.signer = exeAddSignature(node, reader.bytesAt(start - signatureSize, signatureSize), 0);
            }
            return;
        }
        if (this.info.isAppImage && reader.matches(end, "hsqs")) {
            const node = results.add("Data after the program", (length - end) + " bytes");
            node.add("Offset", end);
            node.add("Contents", "SquashFS file system");
            node.add("Files and folders", reader.uintLeAt(end + 4));
            if (reader.uintLeAt(end + 8) > 0) {
                node.add("Created", formatDate(reader.uintLeAt(end + 8) * 1000));
            }
            node.add("Compression", describeEnum(reader.ushortLeAt(end + 20), { 1: "Deflate", 2: "LZMA", 3: "LZO", 4: "XZ", 5: "LZ4", 6: "Zstandard" }));
            return;
        }
        exeAddAppendedData(results, reader, end, length);
    }

    // Adds a summary, and chooses the description of the format.
    finish(summary, position) {
        const { reader, results, info, type } = this, processor = ELF_MACHINES[this.machine] || "unknown processor", bits = this.is64 ? "64-bit" : "32-bit";
        const isPie = (Math.max(0, this.getTag(0x6FFFFFFB)) & 0x8000000) !== 0, isLibrary = type === 3 && !info.interpreter && !isPie;
        const abi = reader.byteAt(7), isAbiKnown = ![ 0, 64, 97, 255 ].includes(abi) && ELF_SYSTEMS[abi], interpreter = info.interpreter || "";
        const system = info.system || (isAbiKnown ? ELF_SYSTEMS[abi] : info.module || this.libraries.some((name) => /^libc\.(so\.6|musl)/.test(name)) || /ld-(linux|musl|uClibc)|ld64?\.so/.test(interpreter) ? "Linux" : /\/linker(64)?$/.test(interpreter) ? "Android" : /^\/usr\/lib\/(amd64|64|sparcv9)?\/?ld\.so\.1/.test(interpreter) ? "Solaris" : "");
        const noun = info.isAppImage ? "AppImage" : info.module ? "kernel module" : type === 1 ? "object file" : type === 4 ? "core dump" : isLibrary ? "library" : type === 2 || type === 3 ? "program" : "ELF file";
        const kind = (system && noun !== "ELF file" ? system + " " + noun : noun.charAt(0).toUpperCase() + noun.slice(1));
        summary.value = kind + ", " + bits + ", " + processor;

        const items = [], add = (key, value) => {
            if (value) {
                items.push(new ResultNode(key, value));
            }
        };
        add("Name of the library", info.libraryName);
        if (info.module) {
            [ "description", "author", "license", "version" ].forEach((key) => add(ELF_MODULE_FIELDS[key], info.module[key]));
        }
        add("Program", info.command || info.program);
        add("Ended by", info.signal);
        add("Signed by", info.signer);
        add("System needed", info.systemVersion ? system + " " + info.systemVersion : "");
        add("Interpreter", interpreter);
        if (type === 2 || type === 3) {
            add("Linking", this.libraries.length > 0 ? "Dynamic, with " + this.libraries.length + (this.libraries.length === 1 ? " library" : " libraries") : interpreter ? "Dynamic" : isLibrary ? "" : "Static");
        }
        add("Made with", info.go || (info.compilers || []).join("; ") || (info.goBuildId ? "Go" : ""));
        add("Build ID", info.buildId);
        add("Debug information", info.hasDebugInfo ? "Yes" : info.debugFile ? "In a separate file: " + info.debugFile : "");
        if (this.sections.length > 0 && type !== 4) {
            add("Symbols", info.hasSymbols ? "" : "Removed");
        }
        add("Protections", type === 2 || type === 3 ? this.getProtections(isPie || type === 3) : "");
        results.nodes.splice(position, 0, ...items);
        reader.setFormatDetails({ description: kind + ", " + bits + ", " + processor + "." });
    }

    getProtections(isRelocatable) {
        const stack = this.segments.find(({ type }) => type === 0x6474E551), hasRelro = this.segments.some(({ type }) => type === 0x6474E552), { info } = this;
        const resolvesEarly = this.getTag(24) >= 0 || (Math.max(0, this.getTag(30)) & 8) !== 0 || (Math.max(0, this.getTag(0x6FFFFFFB)) & 1) !== 0;
        return [ isRelocatable ? "random addresses" : "", stack && !(stack.flags & 1) ? "no execution of the stack" : "", hasRelro ? (resolvesEarly ? "full" : "partial") + " read-only relocations" : "", info.hasStackProtection ? "stack checks" : "",
            info.hasFortify ? "checked functions (FORTIFY)" : "" ].filter((name) => name).join(", ") || "None";
    }
}
