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
 Executable files of DOS, Windows, and OS/2. All of them start with a DOS program. In files for later systems,
 this only prints a message, and points to another header:
 PE: 32-bit and 64-bit Windows, and .NET (Microsoft's "PE Format" specification)
 NE: 16-bit Windows and OS/2
 LE and LX: drivers of 16-bit Windows, and 32-bit OS/2
 */

const EXE_MAX_NAME = 512;
const EXE_MAX_SHOWN = 2000;
const EXE_MAX_NET_MEMBERS = 50000;
// In damaged files, many libraries can seem to share the same long list of functions.
const EXE_MAX_IMPORTS = 200000;
const EXE_MAX_NESTING = 3;
const EXE_MAX_NESTED_FILES = 50;

const EXE_MACHINES = {
    0: "Any", 0x14C: "x86", 0x162: "MIPS R3000", 0x166: "MIPS R4000", 0x168: "MIPS R10000", 0x169: "MIPS WCE v2", 0x184: "Alpha AXP", 0x1A2: "SH3", 0x1A6: "SH4", 0x1A8: "SH5", 0x1C0: "ARM", 0x1C2: "ARM Thumb",
    0x1C4: "ARM Thumb-2", 0x1D3: "AM33", 0x1F0: "PowerPC", 0x1F1: "PowerPC with FPU", 0x200: "Itanium", 0x266: "MIPS16", 0x284: "Alpha 64", 0x366: "MIPS with FPU", 0x466: "MIPS16 with FPU", 0xEBC: "EFI byte code",
    0x5032: "RISC-V 32-bit", 0x5064: "RISC-V 64-bit", 0x6232: "LoongArch 32-bit", 0x6264: "LoongArch 64-bit", 0x8664: "x64", 0x9041: "M32R", 0xAA64: "ARM64", 0xC0EE: "CEE"
};
const EXE_FILE_FLAGS = {
    1: "relocations removed", 2: "executable", 4: "line numbers removed", 8: "local symbols removed", 0x10: "trim working set", 0x20: "can use more than 2 GB", 0x80: "little-endian", 0x100: "32-bit",
    0x200: "debug information removed", 0x400: "copy from removable media", 0x800: "copy from network", 0x1000: "system file", 0x2000: "DLL", 0x4000: "single processor", 0x8000: "big-endian"
};
const EXE_SUBSYSTEMS = {
    0: "Unknown", 1: "Native (driver or system program)", 2: "Windows", 3: "Console", 5: "OS/2 console", 7: "POSIX console", 8: "Windows 9x driver", 9: "Windows CE", 10: "EFI application", 11: "EFI boot driver", 12: "EFI runtime driver",
    13: "EFI ROM", 14: "Xbox", 16: "Windows boot application", 17: "Xbox code catalog"
};
const EXE_DLL_FLAGS = {
    0x20: "high-entropy addresses", 0x40: "can be relocated (ASLR)", 0x80: "code integrity checks", 0x100: "no execution of data (DEP)", 0x200: "no isolation", 0x400: "no exception handlers", 0x800: "no binding",
    0x1000: "app container", 0x2000: "WDM driver", 0x4000: "control flow guard", 0x8000: "aware of terminal servers"
};
const EXE_DIRECTORY_NAMES = [ "Exports", "Imports", "Resources", "Exceptions", "Certificates", "Relocations", "Debug", "Architecture", "Global pointer", "Thread-local storage", "Load configuration", "Bound imports",
    "Import addresses", "Delayed imports", ".NET", "Reserved" ];
const EXE_SECTION_FLAGS = {
    0x20: "code", 0x40: "initialized data", 0x80: "uninitialized data", 0x1000000: "extended relocations", 0x2000000: "discardable", 0x4000000: "not cached", 0x8000000: "not paged", 0x10000000: "shared", 0x20000000: "execute",
    0x40000000: "read", 0x80000000: "write"
};
const EXE_DEBUG_TYPES = {
    1: "COFF", 2: "CodeView", 3: "Frame pointer omission", 4: "Separate file", 5: "Exceptions", 6: "Fixups", 7: "Map to source addresses", 8: "Map from source addresses", 9: "Borland", 11: "CLSID", 12: "Visual C++ features",
    13: "Profile-guided optimization", 14: "Incremental linking", 16: "Reproducible build", 17: "Embedded debug information", 19: "Checksum of the debug information", 20: "Extended DLL characteristics"
};
// Names of sections that are made by programs that compress or protect other programs
const EXE_PACKERS = {
    "UPX0": "UPX", "UPX1": "UPX", ".aspack": "ASPack", ".adata": "ASPack", "PEC2": "PECompact", "pec1": "PECompact", "PEC2TO": "PECompact", ".petite": "Petite", ".MPRESS1": "MPRESS", ".MPRESS2": "MPRESS", ".nsp0": "NsPack", ".nsp1": "NsPack",
    ".vmp0": "VMProtect", ".vmp1": "VMProtect", ".themida": "Themida", ".winlice": "WinLicense", ".perplex": "Perplex", ".yP": "Y0da Protector", ".enigma1": "Enigma Protector", ".neolit": "NeoLite", ".WWPACK": "WWPack32", "FSG!": "FSG", "MEW": "MEW"
};
// Version numbers of Microsoft's linker, from the newest. The second one is the minimum minor version.
const EXE_VISUAL_STUDIO = [ [ 14, 50, "2026" ], [ 14, 30, "2022" ], [ 14, 20, "2019" ], [ 14, 10, "2017" ], [ 14, 0, "2015" ], [ 12, 0, "2013" ], [ 11, 0, "2012" ], [ 10, 0, "2010" ], [ 9, 0, "2008" ], [ 8, 0, "2005" ],
    [ 7, 10, ".NET 2003" ], [ 7, 0, ".NET 2002" ], [ 6, 0, "6.0" ], [ 5, 0, "97" ] ];

// Data that installers and self-extracting archives keep after the program
const EXE_APPENDED = [ [ 4, [ 0xEF, 0xBE, 0xAD, 0xDE, 0x4E, 0x75, 0x6C, 0x6C ], "NSIS installer" ], [ 0, "MSCF", "Cabinet file" ], [ 0, "Inno Setup", "Inno Setup installer" ], [ 0, "zlb\x1A", "Inno Setup installer" ],
    [ 0, "idska32\x1A", "Inno Setup installer" ], [ 0, "ISSetupStream", "InstallShield installer" ], [ 0, "InstallShield", "InstallShield installer" ], [ 0, "NB0", "CodeView debug information" ],
    [ 0, "NB1", "CodeView debug information" ], [ 0, "FB0", "Borland debug information" ], [ 0, "FBOV", "Borland overlay" ], [ 0, "FBPR", "Borland Pascal data" ] ];
// Marks that some programs leave in the header of DOS programs
const EXE_DOS_TOOLS = [ [ 0x1E, "PKLITE", "PKLITE (compressed)" ], [ 0x1C, "LZ09", "LZEXE 0.90 (compressed)" ], [ 0x1C, "LZ91", "LZEXE 0.91 (compressed)" ], [ 0x1C, "RJSX", "ARJ self-extracting archive" ], [ 0x25, "LHarc's SFX", "LHarc self-extracting archive" ],
    [ 0x24, "LHa's SFX", "LHA self-extracting archive" ], [ 0x24, "LHA's SFX", "LHA self-extracting archive" ], [ 0x24, "LH's SFX", "LH self-extracting archive" ], [ 0x20, "SFX by LARC", "LARC self-extracting archive" ],
    [ 0x1C, "diet", "DIET (compressed)" ], [ 0x1C, [ 0x01, 0x00, 0xFB ], "Borland TLINK" ] ];

const EXE_GO_SYSTEMS = { aix: "AIX", android: "Android", dragonfly: "DragonFly BSD", freebsd: "FreeBSD", illumos: "illumos", linux: "Linux", netbsd: "NetBSD", openbsd: "OpenBSD", solaris: "Solaris" };

const EXE_NE_SYSTEMS = { 0: "Unknown", 1: "OS/2", 2: "Windows", 3: "European DOS 4", 4: "Windows 386", 5: "Borland Operating System Services" };
const EXE_NE_FLAGS = { 1: "single data segment", 2: "multiple data segments", 4: "global initialization", 8: "protected mode only", 0x800: "self-loading", 0x2000: "link errors", 0x8000: "library" };
const EXE_NE_WINDOW_TYPES = { 1: "Full screen", 2: "Text, can run in a window", 3: "Graphical" };
const EXE_NE_SEGMENT_FLAGS = { 1: "data", 0x10: "movable", 0x20: "shareable", 0x40: "preloaded", 0x80: "read or execute only", 0x100: "relocations", 0x1000: "discardable" };
const EXE_LE_SYSTEMS = { 1: "OS/2", 2: "Windows", 3: "DOS 4", 4: "Windows 386" };
const EXE_LE_PROCESSORS = { 1: "80286", 2: "80386", 3: "80486", 4: "Pentium", 0x20: "i860", 0x40: "MIPS" };
const EXE_LE_OBJECT_FLAGS = { 1: "read", 2: "write", 4: "execute", 8: "resource", 0x10: "discardable", 0x20: "shared", 0x40: "preloaded", 0x2000: "32-bit" };

function parseExe(reader) {
    const results = new ResultNode("EXE structure");
    try {
        const header = exeReadDosHeader(reader);
        const parser = { "PE": ExePeParser, "NE": ExeNeParser, "LE": ExeLeParser, "LX": ExeLeParser }[header.type] || ExeDosParser;
        new parser(reader, results, header).parse();
    } catch (e) {
        reader.addWarning("Error while reading EXE: " + e);
    }
    return results;
}

// Reads the header that all files start with, and finds out which other header there is.
function exeReadDosHeader(reader) {
    const names = [ "lastPage", "pages", "relocations", "headerSize", "minMemory", "maxMemory", "ss", "sp", "checksum", "ip", "cs", "relocationOffset", "overlay" ];
    const header = { type: "DOS", next: 0 };
    names.forEach((name, i) => { header[name] = 2 + i * 2 + 2 <= reader.length() ? reader.ushortLeAt(2 + i * 2) : 0; });
    header.start = header.headerSize * 16;
    header.end = header.pages * 512 - (header.lastPage > 0 && header.lastPage < 512 ? 512 - header.lastPage : 0);
    const next = reader.length() >= 64 ? reader.uintLeAt(0x3C) : 0;
    const type = [ "PE\0\0", "NE", "LE", "LX" ].find((signature) => next > 0 && reader.matches(next, signature));
    if (type) {
        header.type = type.substring(0, 2);
        header.next = next;
    }
    return header;
}

// Reads text that ends with a zero.
function exeReadText(reader, position, encoding) {
    return position >= 0 && position < reader.length() ? reader.getStringAt(position, EXE_MAX_NAME, encoding) : "";
}

// Text that starts with its length
function exeReadCountedText(reader, position) {
    return position < reader.length() ? reader.getStringAt(position + 1, reader.byteAt(position)) : "";
}

function exeAddDosHeader(results, reader, header) {
    const node = results.add("DOS header");
    node.add("Size of the program", header.end + " bytes");
    node.add("Size of the header", header.start + " bytes");
    node.add("Relocations", header.relocations);
    node.add("Memory needed", "at least " + header.minMemory * 16 + ", at most " + header.maxMemory * 16 + " bytes more than the program");
    node.add("Entry point (CS:IP)", toHex(header.cs, 4) + ":" + toHex(header.ip, 4));
    node.add("Stack (SS:SP)", toHex(header.ss, 4) + ":" + toHex(header.sp, 4));
    node.add("Checksum", header.checksum === 0 ? "None" : toHex(header.checksum, 4));
    if (header.overlay > 0) {
        node.add("Overlay number", header.overlay);
    }
    if (header.next > 0) {
        node.add("Offset of the next header", header.next);
        // The DOS program normally prints a message that ends with a dollar sign.
        const size = Math.min(header.next, header.end, 0x1000) - header.start;
        const text = size > 0 ? reader.getAsciiStringAt(header.start, Math.min(size, reader.length() - header.start)) : "";
        const message = /[\r\n -~]{12,}(?=\$)/.exec(text) || /[\r\n -~]{24,}/.exec(text);
        if (message) {
            // The code before it often ends with an instruction whose last byte is an exclamation mark.
            node.add("Message", message[0].replace(/^!/, "").trim());
        }
    }
    return node;
}

// Describes a file inside the executable, along with its own structure. Returns whether it's in a known format.
function exeAddNestedFile(node, reader, offset, size) {
    const root = reader.exeRoot || reader, file = reader.subReader(offset, size);
    file.exeRoot = root;
    file.depth = (reader.depth || 0) + 1;
    root.nestedCount = (root.nestedCount || 0) + 1;
    if (file.depth > EXE_MAX_NESTING || root.nestedCount > EXE_MAX_NESTED_FILES || file.length() < 16) {
        return false;
    }
    const format = detectFileFormat(file, "");
    if (format.name === UnknownFileFormat.name || format.name === "Text") {
        return false;
    }
    node.add("Format", format.name + (format.description ? ": " + format.description : ""));
    if (format.parse) {
        try {
            loadFormatScripts(FileFormatList.find((other) => other.parse === format.parse).name);
            node.addResult(format.parse(file));
        } catch (e) {
            reader.addWarning("Error while reading an embedded file: " + e);
        }
    }
    return true;
}

// Describes what comes after the program.
function exeAddAppendedData(results, reader, start, end) {
    if (end - start < 16) {
        return;
    }
    const node = results.add("Data after the program", (end - start) + " bytes");
    node.add("Offset", start);
    const known = EXE_APPENDED.find(([ offset, signature ]) => reader.matches(start + offset, signature));
    if (known) {
        node.add("Contents", known[2]);
        return;
    }
    // Installers made with 7-Zip have settings before the archive.
    if (reader.matches(start, ";!@Install@!UTF-8!")) {
        const archive = reader.indexOf("7z\xBC\xAF\x27\x1C", start, Math.min(end, start + 0x10000));
        node.add("Settings of the 7-Zip installer", reader.getStringAt(start, Math.min(4096, (archive < 0 ? end : archive) - start), "utf-8").trim());
        start = archive < 0 ? end : archive;
    }
    exeAddNestedFile(node, reader, start, end - start);
}

// Describes what the compiler of the Go language stores in programs of all systems: its version, and the modules that
// the program consists of. Returns the version and the system that the program is for, or null.
function exeAddGoInfo(results, reader, offset, size) {
    if (!reader.matches(offset, "\xFF Go buildinf:")) {
        return null;
    }
    // Older versions have only pointers here.
    if (!(reader.byteAt(offset + 15) & 2)) {
        return { version: "Go", system: "" };
    }
    let position = offset + 32;
    const readText = () => {
        let length = 0, scale = 1, byte;
        do {
            byte = reader.byteAt(position++);
            length += (byte & 0x7F) * scale;
            scale *= 128;
        } while (byte & 0x80 && scale < 2 ** 35);
        const bytes = reader.bytesAt(position, Math.min(length, offset + size - position));
        position += length;
        return bytes;
    };
    const version = decodeString(readText(), "utf-8").replace(/^go/, "Go "), modules = readText(), node = results.add("Build information (Go)");
    node.add("Version", version);
    // There are marks of 16 bytes around the text.
    const lines = modules.length > 32 ? new TextDecoder().decode(modules.subarray(16, modules.length - 16)).split("\n").map((line) => line.split("\t")) : [], needed = lines.filter(([ type ]) => type === "dep");
    let system = "";
    lines.forEach(([ type, name = "", detail = "" ]) => {
        if (type === "path" || type === "mod") {
            node.add(type === "path" ? "Package" : "Module", name + (detail ? " " + detail : ""));
        } else if (type === "build") {
            node.add("Setting", name);
            system = name.startsWith("GOOS=") ? EXE_GO_SYSTEMS[name.substring(5)] || "" : system;
        }
    });
    if (needed.length > 0) {
        const list = node.add("Needed modules", needed.length);
        addLimited(list, needed.length, (i) => {
            list.add(needed[i][1] || "", needed[i][2] || "");
        }, EXE_MAX_SHOWN);
    }
    return { version, system };
}

class ExeDosParser {

    constructor(reader, results, header) {
        Object.assign(this, { reader, results, header });
    }

    parse() {
        const { reader, results, header } = this;
        const tool = EXE_DOS_TOOLS.find(([ offset, signature ]) => reader.matches(offset, signature));
        // These can't be run by themselves, so they claim to need more memory than there is.
        const isQuickLibrary = header.minMemory === 0xFFFF;
        results.add("Type", isQuickLibrary ? "Library for QuickBASIC and similar languages, for DOS" : "DOS program");
        if (tool) {
            results.add("Made with", tool[2]);
        }
        const node = exeAddDosHeader(results, reader, header);
        const count = Math.min(header.relocations, Math.floor((reader.length() - header.relocationOffset) / 4));
        const list = node.nodes.find((child) => child.key === "Relocations");
        addLimited(list, count, (i) => {
            const position = header.relocationOffset + i * 4;
            list.add(String(i + 1), toHex(reader.ushortLeAt(position + 2), 4) + ":" + toHex(reader.ushortLeAt(position), 4));
        });
        if (header.end > reader.length()) {
            // The size of libraries includes memory that isn't in the file.
            if (!isQuickLibrary) {
                reader.addWarning("The file is truncated.");
            }
        } else {
            exeAddAppendedData(results, reader, header.end, reader.length());
        }
        reader.setFormatDetails({ description: isQuickLibrary ? "DOS library." : "DOS program.", wikiTitle: "DOS MZ executable" });
    }
}

class ExePeParser {

    constructor(reader, results, header) {
        Object.assign(this, { reader, results, header });
        this.sections = [];
        this.directories = [];
        this.importCount = 0;
        this.isReproducible = false;
    }

    // Returns the position in the file of an address in memory, or -1.
    getOffset(address) {
        const section = this.getSection(address);
        if (section) {
            const distance = address - section.start;
            return distance < section.rawSize ? section.offset + distance : -1;
        }
        return address < this.headersSize ? address : -1;
    }

    // Reads the null-terminated text at an address in memory.
    readText(address) {
        return exeReadText(this.reader, this.getOffset(address), "utf-8");
    }

    parse() {
        const { reader, results } = this, start = this.header.next + 4, optional = start + 20;
        const read16 = (offset) => reader.ushortLeAt(optional + offset), read32 = (offset) => reader.uintLeAt(optional + offset);
        const machine = reader.ushortLeAt(start), sectionCount = reader.ushortLeAt(start + 2), optionalSize = reader.ushortLeAt(start + 16);
        this.flags = reader.ushortLeAt(start + 18);
        const magic = optionalSize >= 2 ? read16(0) : 0;
        this.is64 = magic === 0x20B;
        this.isDll = (this.flags & 0x2000) !== 0;
        this.machine = machine;
        const hasOptional = (magic === 0x10B || magic === 0x20B) && optionalSize >= 68;
        const pointerSize = this.is64 ? 8 : 4, imageBase = !hasOptional ? 0 : this.is64 ? reader.ulongLeAt(optional + 24) : read32(28);
        this.imageBase = imageBase;
        this.headersSize = hasOptional ? read32(60) : 0;
        const fileAlignment = hasOptional ? read32(36) : 512;

        for (let i = 0; i < sectionCount && optional + optionalSize + (i + 1) * 40 <= reader.length(); i++) {
            const p = optional + optionalSize + i * 40;
            const offset = reader.uintLeAt(p + 20);
            this.sections.push({ name: this.readSectionName(p, start), size: reader.uintLeAt(p + 8), start: reader.uintLeAt(p + 12), rawSize: reader.uintLeAt(p + 16),
                // Windows ignores the lowest bits.
                offset: fileAlignment >= 512 ? offset - offset % 512 : offset, flags: reader.uintLeAt(p + 36) });
        }
        const tables = optional + (this.is64 ? 112 : 96), tableCount = hasOptional ? Math.min(16, reader.uintLeAt(tables - 4), Math.floor((optional + optionalSize - tables) / 8)) : 0;
        for (let i = 0; i < tableCount; i++) {
            this.directories.push({ address: reader.uintLeAt(tables + i * 8), size: reader.uintLeAt(tables + i * 8 + 4) });
        }

        const summary = results.add("Type");
        const infoPosition = results.nodes.length;
        exeAddDosHeader(results, reader, this.header);
        this.addRichHeader();

        const file = results.add("File header");
        file.add("Processor", describeEnum(machine, EXE_MACHINES));
        const time = file.add("Created", this.formatTime(reader.uintLeAt(start + 4)));
        const symbolOffset = reader.uintLeAt(start + 8), symbolCount = reader.uintLeAt(start + 12);
        if (symbolOffset > 0) {
            file.add("Symbols", symbolCount + ", at offset " + symbolOffset);
        }
        file.add("Characteristics", describeFlags(this.flags, EXE_FILE_FLAGS));

        let subsystem = 0;
        if (hasOptional) {
            subsystem = read16(68);
            const node = results.add("Image header", this.is64 ? "64-bit (PE32+)" : "32-bit (PE32)");
            const linker = [ reader.byteAt(optional + 2), reader.byteAt(optional + 3) ], studio = this.getVisualStudio(linker);
            const version = (offset) => read16(offset) + "." + read16(offset + 2);
            node.add("Linker version", linker[0] + "." + String(linker[1]).padStart(2, "0") + (studio ? " (Visual Studio " + studio + ")" : ""));
            node.add("Size of code", read32(4) + " bytes");
            node.add("Size of initialized data", read32(8) + " bytes");
            node.add("Size of uninitialized data", read32(12) + " bytes");
            node.add("Entry point", read32(16) === 0 ? "None" : this.describeAddress(read32(16)));
            node.add("Preferred base address", "0x" + imageBase.toString(16).toUpperCase());
            node.add("Alignment", read32(32) + " bytes in memory, " + fileAlignment + " in the file");
            node.add("Windows version needed", version(40));
            node.add("Version", version(44));
            node.add("Subsystem version", version(48));
            node.add("Size in memory", read32(56) + " bytes");
            node.add("Size of the headers", read32(60) + " bytes");
            this.addChecksum(node, read32(64));
            node.add("Subsystem", describeEnum(subsystem, EXE_SUBSYSTEMS));
            node.add("DLL characteristics", describeFlags(read16(70), EXE_DLL_FLAGS));
            const memory = [ "Stack reserved", "Stack committed", "Heap reserved", "Heap committed" ];
            if (optional + 72 + pointerSize * 4 <= tables) {
                memory.forEach((name, i) => node.add(name, this.readPointer(optional + 72 + i * pointerSize) + " bytes"));
            }
        } else {
            reader.addWarning("The image header is missing or damaged.");
        }
        this.addDirectories();
        this.addSections();

        this.addPart("Imports", 1, (address, size) => this.addImports(address, size));
        this.addPart("Delayed imports", 13, (address, size) => this.addDelayedImports(address, size));
        this.addPart("Exports", 0, (address, size) => this.addExports(address, size));
        const resources = this.addPart("Resources", 2, (address, size) => this.addResources(address, size));
        const net = this.addPart(".NET", 14, (address) => new ExeNetParser(this, address).parse());
        this.addPart("Debug information", 6, (address, size) => this.addDebug(address, size));
        this.addPart("Thread-local storage", 9, (address) => this.addThreadStorage(address));
        this.addPart("Load configuration", 10, (address) => this.addLoadConfiguration(address));
        this.addPart("Exceptions", 3, (address, size) => this.addExceptions(size));
        this.addPart("Relocations", 5, (address, size) => this.addRelocations(address, size));
        const go = this.sections.filter(({ flags }) => flags & 0x40).map((section) => exeAddGoInfo(results, reader, section.offset, section.rawSize)).find((info) => info);
        const certificates = this.addCertificates();
        this.addRest(certificates);

        if (this.isReproducible) {
            time.key = "Hash of the contents";
            time.value = toHex(reader.uintLeAt(start + 4), 8) + " (in place of the time)";
        }
        this.finish(summary, infoPosition, subsystem, resources, net, this.signer, go ? go.version : "");
    }

    // Adds a summary, and chooses the name and description of the format.
    finish(summary, position, subsystem, resources, net, signer, go) {
        const { reader, results } = this, bits = this.is64 ? "64-bit" : "32-bit";
        const isDriver = subsystem === 1 && !this.isDll || (this.flags & 0x1000) !== 0, isEfi = subsystem >= 10 && subsystem <= 13;
        const hasCode = this.sections.some((section) => section.flags & 0x20);
        const kind = isEfi ? "EFI program" : isDriver ? "Windows driver or system program" : this.isDll ? (hasCode ? "Windows library" : "Windows resource library")
            : subsystem === 3 ? "Windows console program" : subsystem === 9 ? "Windows CE program" : "Windows program";
        const isAnyProcessor = net && net.isAnyProcessor;
        const target = isAnyProcessor ? "for any processor" : bits + ", " + (EXE_MACHINES[this.machine] || "unknown processor");
        summary.value = kind + ", " + target + (net ? ", .NET" : "");
        const items = [];
        const add = (key, value) => {
            if (value) {
                items.push(new ResultNode(key, value));
            }
        };
        const packer = this.sections.map(({ name }) => EXE_PACKERS[name]).find((name) => name);
        const info = resources ? resources.versionStrings : new Map();
        add("Description", info.get("FileDescription"));
        add("Product", info.get("ProductName"));
        add("Company", info.get("CompanyName"));
        add("Version", info.get("FileVersion"));
        add("Copyright", info.get("LegalCopyright"));
        add("Signed by", signer);
        add("Made with", go);
        add("Compressed or protected with", packer);
        results.nodes.splice(position, 0, ...items);
        reader.setFormatDetails({ name: isEfi ? "EFI" : this.isDll ? "DLL" : isDriver ? "SYS" : "EXE", description: kind + ", " + (isAnyProcessor ? ".NET" : bits + (net ? ", .NET" : "")) + ".", wikiTitle: "Portable Executable" });
        if (resources) {
            resources.setContent();
        }
    }

    readPointer(position) {
        return this.is64 ? this.reader.ulongLeAt(position) : this.reader.uintLeAt(position);
    }

    // Long names are in the table of strings, which comes after the symbols.
    readSectionName(position, fileHeader) {
        const { reader } = this, name = reader.getStringAt(position, 8, "utf-8"), match = /^\/(\d+)$/.exec(name);
        const symbols = reader.uintLeAt(fileHeader + 8);
        return match && symbols > 0 ? exeReadText(reader, symbols + reader.uintLeAt(fileHeader + 12) * 18 + parseInt(match[1], 10)) || name : name;
    }

    formatTime(seconds) {
        return seconds === 0 || seconds === 0xFFFFFFFF ? "Not specified" : formatDate(seconds * 1000);
    }

    getVisualStudio([ major, minor ]) {
        // Other linkers use different numbers. The ones from GNU start at 2.
        const item = EXE_VISUAL_STUDIO.find(([ first, second ]) => major === first && minor >= second);
        return this.hasRichHeader && item ? item[2] : "";
    }

    getSection(address) {
        return this.sections.find(({ start, size, rawSize }) => address >= start && address < start + Math.max(size, rawSize));
    }

    describeAddress(address) {
        const section = this.getSection(address), offset = this.getOffset(address);
        return toHex(address, 8) + (section ? " in " + section.name : "") + (offset >= 0 ? ", at offset " + offset : "");
    }

    // Adds a part of the file that the header points to. Returns the result of the function, or null.
    addPart(name, index, describe) {
        const directory = this.directories[index];
        if (!directory || directory.address === 0) {
            return null;
        }
        const node = new ResultNode(name);
        this.part = node;
        let result = null;
        try {
            if (this.getOffset(directory.address) < 0) {
                throw new Error("It's not in the file.");
            }
            result = describe(directory.address, directory.size) || null;
        } catch (e) {
            this.reader.addWarning("Error while reading EXE part (" + name + "): " + e);
        }
        if (node.value !== "" || node.nodes.length > 0) {
            this.results.addResult(node);
        }
        return result;
    }

    addChecksum(node, expected) {
        const { reader } = this, length = reader.length();
        if (expected === 0) {
            node.add("Checksum", "None");
            return;
        }
        let state = "";
        if (length <= READER_SCAN_LIMIT) {
            // This is the sum of all 16-bit words except for the checksum itself, plus the size of the file.
            let sum = -(expected & 0xFFFF) - (expected >>> 16);
            for (let start = 0; start < length; start += 0x10000) {
                const bytes = reader.bytesAt(start, Math.min(0x10000, length - start));
                for (let i = 0; i < bytes.length; i += 2) {
                    sum += bytes[i] | bytes[i + 1] << 8;
                }
            }
            while (sum > 0xFFFF) {
                sum = sum % 0x10000 + Math.floor(sum / 0x10000);
            }
            const actual = sum + length;
            state = actual === expected ? " (correct)" : " (incorrect, should be " + toHex(actual, 8) + ")";
        }
        node.add("Checksum", toHex(expected, 8) + state);
    }

    // Microsoft's linker lists the tools that made the parts of the program. The list is encrypted, and comes before the header.
    addRichHeader() {
        const { reader, header } = this, end = Math.min(header.next, 0x1000);
        let position = -1;
        for (let i = 0x40; i + 8 <= end; i += 4) {
            if (reader.matches(i, "Rich")) {
                position = i;
            }
        }
        if (position < 0) {
            return;
        }
        const key = reader.uintLeAt(position + 4), entries = [];
        let start = position - 4;
        while (start >= 0x40 && (reader.uintLeAt(start) ^ key) >>> 0 !== 0x536E6144) {
            start -= 4;
        }
        if (start < 0x40) {
            return;
        }
        for (let i = start + 16; i + 8 <= position; i += 8) {
            const value = (reader.uintLeAt(i) ^ key) >>> 0;
            entries.push({ id: value >>> 16, build: value & 0xFFFF, count: (reader.uintLeAt(i + 4) ^ key) >>> 0 });
        }
        this.hasRichHeader = true;
        const node = this.results.add("Microsoft tools used", entries.length);
        node.add("Key", toHex(key, 8));
        entries.forEach(({ id, build, count }) => node.add(id === 1 ? "Imports" : "Tool " + toHex(id, 4), (id === 1 ? "" : "build " + build + ", ") + count + (count === 1 ? " time" : " times")));
    }

    addDirectories() {
        const node = this.results.add("Data directories", this.directories.filter(({ address }) => address > 0).length);
        this.directories.forEach(({ address, size }, i) => {
            if (address > 0) {
                // The one for certificates has a position in the file instead of an address.
                node.add(EXE_DIRECTORY_NAMES[i], (i === 4 ? "at offset " + address : this.describeAddress(address)) + ", " + size + " bytes");
            }
        });
    }

    addSections() {
        const { reader, sections } = this, node = this.results.add("Sections", sections.length);
        sections.forEach((section) => {
            const child = node.add(section.name || "(No name)", section.rawSize + " bytes");
            child.add("Offset", section.rawSize > 0 ? section.offset : "None");
            child.add("Address", toHex(section.start, 8));
            child.add("Size in memory", section.size + " bytes");
            child.add("Flags", describeFlags(section.flags, EXE_SECTION_FLAGS));
        });
        if (sections.some(({ offset, rawSize }) => rawSize > 0 && offset + rawSize > reader.length())) {
            reader.addWarning("The file is truncated.");
        }
    }

    addImports(address, size) {
        const { reader, part } = this;
        let functionCount = 0, moduleCount = 0;
        for (let p = this.getOffset(address); p + 20 <= reader.length() && moduleCount < 10000; p += 20) {
            const [ names, , , nameAddress, addresses ] = [ 0, 4, 8, 12, 16 ].map((offset) => reader.uintLeAt(p + offset));
            if (nameAddress === 0 || names === 0 && addresses === 0) {
                break;
            }
            moduleCount++;
            // Some linkers leave out the first table.
            functionCount += this.addImportedFunctions(part.add(this.readText(nameAddress)), names || addresses, 0);
        }
        part.value = functionCount + (functionCount === 1 ? " function from " : " functions from ") + moduleCount + (moduleCount === 1 ? " file" : " files");
    }

    // Describes the functions of one library, and returns how many there are. In old files, the addresses include the base address.
    addImportedFunctions(node, address, base) {
        const { reader } = this, size = this.is64 ? 8 : 4, start = this.getOffset(address);
        let count = 0;
        for (let p = start; p >= 0 && p + size <= reader.length() && this.importCount < EXE_MAX_IMPORTS; p += size) {
            const low = reader.uintLeAt(p), high = this.is64 ? reader.uintLeAt(p + 4) : low;
            if (low === 0 && high === 0) {
                break;
            }
            count++;
            this.importCount++;
            if (count > EXE_MAX_SHOWN) {
                continue;
            }
            if (high >= 0x80000000) {
                node.add("Number " + (low & 0xFFFF));
            } else {
                node.add(this.readText(low - base + 2) || toHex(low, 8));
            }
        }
        if (count > EXE_MAX_SHOWN) {
            node.add("…", "and " + (count - EXE_MAX_SHOWN) + " more");
        }
        node.value = count + (count === 1 ? " function" : " functions");
        return count;
    }

    addDelayedImports(address, size) {
        const { reader, part } = this;
        let functionCount = 0, moduleCount = 0;
        for (let p = this.getOffset(address); p + 32 <= reader.length() && moduleCount < 10000; p += 32) {
            const base = reader.uintLeAt(p) & 1 ? 0 : this.imageBase, name = reader.uintLeAt(p + 4);
            if (name === 0) {
                break;
            }
            moduleCount++;
            functionCount += this.addImportedFunctions(part.add(this.readText(name - base)), reader.uintLeAt(p + 16) - base, base);
        }
        part.value = functionCount + (functionCount === 1 ? " function from " : " functions from ") + moduleCount + (moduleCount === 1 ? " file" : " files");
    }

    addExports(address, size) {
        const { reader, part } = this, p = this.getOffset(address);
        const [ time, , name, base, count, nameCount, functions, names, ordinals ] = [ 4, 8, 12, 16, 20, 24, 28, 32, 36 ].map((offset) => reader.uintLeAt(p + offset));
        const functionTable = this.getOffset(functions), nameTable = this.getOffset(names), ordinalTable = this.getOffset(ordinals);
        const functionCount = functionTable < 0 ? 0 : Math.min(count, Math.floor((reader.length() - functionTable) / 4));
        const namesByIndex = new Map();
        for (let i = 0; i < nameCount && nameTable >= 0 && ordinalTable >= 0 && nameTable + i * 4 + 4 <= reader.length() && ordinalTable + i * 2 + 2 <= reader.length(); i++) {
            const index = reader.ushortLeAt(ordinalTable + i * 2);
            if (!namesByIndex.has(index)) {
                namesByIndex.set(index, []);
            }
            namesByIndex.get(index).push(reader.uintLeAt(nameTable + i * 4));
        }
        part.add("Original file name", this.readText(name));
        if (time !== 0 && time !== 0xFFFFFFFF) {
            part.add("Created", this.formatTime(time));
        }
        part.add("First number", base);
        const items = [];
        for (let i = 0; i < functionCount; i++) {
            const target = reader.uintLeAt(functionTable + i * 4);
            // Numbers can be left out.
            if (target > 0) {
                (namesByIndex.get(i) || [ 0 ]).forEach((nameAddress) => items.push({ number: base + i, target, nameAddress }));
            }
        }
        const list = part.add("Functions", items.length);
        addLimited(list, items.length, (i) => {
            const { number, target, nameAddress } = items[i];
            // A target within the table is the name of a function in another library.
            const isForwarded = target >= address && target < address + size;
            list.add(nameAddress > 0 ? this.readText(nameAddress) : "(No name)", "number " + number + (isForwarded ? ", forwarded to " + this.readText(target) : ", " + toHex(target, 8)));
        }, EXE_MAX_SHOWN);
        part.value = items.length + (items.length === 1 ? " function" : " functions");
    }

    addResources(address, size) {
        const { reader, part } = this, start = this.getOffset(address), items = [];
        const readName = (value) => value < 0x80000000 ? value : reader.getStringAt(start + value - 0x80000000 + 2, reader.ushortLeAt(start + value - 0x80000000) * 2, "utf-16le");
        const visited = new Set();
        // There are three levels: the type, the name, and the language.
        const readDirectory = (offset, path) => {
            const p = start + offset;
            if (visited.has(offset) || path.length > 3 || p + 16 > reader.length()) {
                return;
            }
            visited.add(offset);
            const count = reader.ushortLeAt(p + 12) + reader.ushortLeAt(p + 14);
            for (let i = 0; i < count && p + 24 + i * 8 <= reader.length(); i++) {
                const name = readName(reader.uintLeAt(p + 16 + i * 8)), target = reader.uintLeAt(p + 20 + i * 8);
                if (target >= 0x80000000) {
                    readDirectory(target - 0x80000000, path.concat(name));
                } else if (start + target + 16 <= reader.length()) {
                    const [ type, id = 0, language = 0 ] = path.concat(name), dataAddress = reader.uintLeAt(start + target), dataSize = reader.uintLeAt(start + target + 4);
                    const position = this.getOffset(dataAddress);
                    items.push({ type, name: id, language, offset: position, size: position < 0 ? 0 : Math.min(dataSize, reader.length() - position), address: dataAddress });
                }
            }
        };
        readDirectory(0, []);
        const resources = new ExeResources(reader, items, false);
        resources.describe(part);
        return resources;
    }

    addDebug(address, size) {
        const { reader, part } = this, start = this.getOffset(address), count = Math.min(Math.floor(size / 28), 100);
        part.value = count;
        for (let i = 0; i < count && start + (i + 1) * 28 <= reader.length(); i++) {
            const p = start + i * 28, type = reader.uintLeAt(p + 12), dataSize = reader.uintLeAt(p + 16), dataAddress = reader.uintLeAt(p + 20);
            const offset = reader.uintLeAt(p + 24) || this.getOffset(dataAddress), time = reader.uintLeAt(p + 4);
            const node = part.add(EXE_DEBUG_TYPES[type] || "Type " + type, dataSize + " bytes");
            node.add("Offset", offset);
            if (type === 16) {
                this.isReproducible = true;
            } else if (type === 2 && reader.matches(offset, "RSDS")) {
                node.add("Debug file", reader.getStringAt(offset + 24, Math.max(0, dataSize - 24), "utf-8"));
                node.add("GUID", formatGuid(reader, offset + 4));
                node.add("Age", reader.uintLeAt(offset + 20));
            } else if (type === 2 && (reader.matches(offset, "NB10") || reader.matches(offset, "NB09"))) {
                node.add("Created", this.formatTime(reader.uintLeAt(offset + 8)));
                node.add("Debug file", reader.getStringAt(offset + 16, Math.max(0, dataSize - 16)));
            } else if (type === 4 && dataSize > 12) {
                node.add("Debug file", reader.getStringAt(offset + 12, dataSize - 12));
            } else if (type === 20 && dataSize >= 4) {
                node.add("Flags", describeFlags(reader.uintLeAt(offset), { 1: "shadow stack (CET)", 2: "strict shadow stack", 0x40: "forward-edge control flow" }));
            }
            node.timeValue = time;
        }
        // The times aren't meaningful either in a reproducible build.
        part.nodes.forEach((node) => {
            if (!this.isReproducible && node.timeValue > 0 && node.key !== "Reproducible build") {
                node.add("Time", this.formatTime(node.timeValue));
            }
            delete node.timeValue;
        });
    }

    addThreadStorage(address) {
        const { reader, part } = this, start = this.getOffset(address), size = this.is64 ? 8 : 4;
        const [ first, last, , callbacks ] = [ 0, 1, 2, 3 ].map((i) => this.readPointer(start + i * size));
        part.add("Size of the data", last - first + " bytes");
        let count = 0;
        const list = callbacks > 0 ? this.getOffset(callbacks - this.imageBase) : -1;
        while (list >= 0 && list + (count + 1) * size <= reader.length() && count < 1000 && this.readPointer(list + count * size) !== 0) {
            count++;
        }
        part.add("Functions that are called", count);
    }

    addLoadConfiguration(address) {
        const { reader, part } = this, start = this.getOffset(address), size = reader.uintLeAt(start), pointer = this.is64 ? 8 : 4;
        part.add("Size", size + " bytes");
        const time = reader.uintLeAt(start + 4);
        if (time > 0 && !this.isReproducible) {
            part.add("Created", this.formatTime(time));
        }
        const addPointer = (name, offset) => {
            if (offset + pointer <= size) {
                const value = this.readPointer(start + offset);
                part.add(name, value === 0 ? "None" : "0x" + value.toString(16).toUpperCase());
            }
        };
        const addCount = (name, offset) => {
            if (offset + pointer <= size) {
                part.add(name, this.readPointer(start + offset));
            }
        };
        addPointer("Security cookie", this.is64 ? 88 : 60);
        if (!this.is64) {
            addCount("Safe exception handlers", 68);
        }
        addCount("Functions for control flow guard", this.is64 ? 136 : 84);
        const flags = this.is64 ? 144 : 88;
        if (flags + 4 <= size) {
            part.add("Guard flags", describeFlags(reader.uintLeAt(start + flags) & 0xFFFFFFF, { 0x100: "instrumented", 0x200: "write checks", 0x400: "table of functions", 0x800: "no security cookie", 0x1000: "read-only delayed imports",
                0x4000: "export suppression", 0x10000: "table of long jumps", 0x20000: "return flow guard", 0x400000: "exception handling continuation" }));
        }
    }

    addExceptions(size) {
        const entrySize = { 0x8664: 12, 0xAA64: 8, 0x1C4: 8, 0x200: 12, 0x184: 20 }[this.machine];
        this.part.value = entrySize ? Math.floor(size / entrySize) + " functions" : size + " bytes";
    }

    addRelocations(address, size) {
        const { reader } = this, start = this.getOffset(address), end = Math.min(start + size, reader.length());
        let count = 0, blocks = 0;
        for (let p = start; p + 8 <= end;) {
            const blockSize = reader.uintLeAt(p + 4);
            if (blockSize < 8) {
                break;
            }
            for (let i = p + 8; i + 2 <= Math.min(end, p + blockSize); i += 2) {
                // Type 0 is only for alignment.
                count += reader.ushortLeAt(i) >> 12 ? 1 : 0;
            }
            blocks++;
            p += blockSize;
        }
        this.part.value = count + " in " + blocks + (blocks === 1 ? " page" : " pages");
    }

    // Returns the range of the file that has certificates.
    addCertificates() {
        const { reader, results } = this, directory = this.directories[4], none = { start: 0, end: 0 };
        if (!directory || directory.address === 0 || directory.size < 8) {
            return none;
        }
        const start = directory.address, end = Math.min(start + directory.size, reader.length());
        if (start + 8 > reader.length()) {
            reader.addWarning("The digital signature is missing. The file could be truncated.");
            return none;
        }
        const node = results.add("Digital signature", "Not verified here");
        for (let p = start, i = 0; p + 8 <= end && i < 100; i++) {
            const size = reader.uintLeAt(p), type = reader.ushortLeAt(p + 6);
            if (size < 8) {
                break;
            }
            try {
                if (type === 2) {
                    const signer = exeAddSignature(node, reader.bytesAt(p + 8, Math.min(size, end - p) - 8), 0);
                    this.signer = this.signer || signer;
                } else {
                    node.add("Certificate", "type " + type + ", " + size + " bytes");
                }
            } catch (e) {
                reader.addWarning("Error while reading the digital signature: " + e);
            }
            p += Math.ceil(size / 8) * 8;
        }
        return { start, end };
    }

    addRest(certificates) {
        const { reader } = this, length = reader.length();
        const symbolOffset = reader.uintLeAt(this.header.next + 12);
        let end = this.sections.reduce((max, { offset, rawSize }) => rawSize > 0 ? Math.max(max, offset + rawSize) : max, this.headersSize);
        if (symbolOffset >= end && symbolOffset < length) {
            end = symbolOffset + reader.uintLeAt(this.header.next + 16) * 18;
            end += end + 4 <= length ? reader.uintLeAt(end) : 0;
        }
        exeAddAppendedData(this.results, reader, end, certificates.start >= end ? certificates.start : length);
        if (certificates.start > 0) {
            exeAddAppendedData(this.results, reader, Math.max(end, certificates.end), length);
        }
    }
}

class ExeNeParser {

    constructor(reader, results, header) {
        Object.assign(this, { reader, results, header });
    }

    parse() {
        const { reader, results } = this, start = this.header.next;
        const read = (offset) => reader.ushortLeAt(start + offset);
        const flags = read(0x0C), system = reader.byteAt(start + 0x36), isLibrary = (flags & 0x8000) !== 0;
        this.alignment = 2 ** Math.min(read(0x32), 16);
        this.isOs2 = system === 1;
        const summary = results.add("Type"), names = this.readNames(start + read(0x26)), otherNames = this.readNames(reader.uintLeAt(start + 0x2C));
        const infoPosition = results.nodes.length;
        exeAddDosHeader(results, reader, this.header);

        const node = results.add("Header", "16-bit (NE)");
        node.add("Module name", names.length > 0 ? names[0].name : "None");
        node.add("Linker version", reader.byteAt(start + 2) + "." + String(reader.byteAt(start + 3)).padStart(2, "0"));
        node.add("System", describeEnum(system, EXE_NE_SYSTEMS));
        const version = read(0x3E);
        if (version > 0 && !this.isOs2) {
            node.add("Windows version needed", (version >> 8) + "." + String(version & 0xFF).padStart(2, "0"));
        }
        const windowType = (flags >> 8) & 3;
        node.add("Flags", describeFlags(flags & ~0x700, EXE_NE_FLAGS));
        if (!isLibrary && windowType > 0) {
            node.add("Kind of program", describeEnum(windowType, EXE_NE_WINDOW_TYPES));
        }
        node.add("Entry point (CS:IP)", read(0x16) + ":" + toHex(read(0x14), 4));
        node.add("Stack (SS:SP)", read(0x1A) + ":" + toHex(read(0x18), 4));
        node.add("Size of the heap", read(0x10) + " bytes");
        node.add("Size of the stack", read(0x12) + " bytes");
        node.add("Data segment", read(0x0E) || "None");
        const checksum = reader.uintLeAt(start + 8);
        node.add("Checksum", checksum === 0 ? "None" : toHex(checksum, 8));

        this.imports = new Map();
        this.relocationCount = 0;
        const modules = [];
        for (let i = 0; i < read(0x1E); i++) {
            const position = start + read(0x28) + i * 2;
            modules.push(position + 2 <= reader.length() ? exeReadCountedText(reader, start + read(0x2A) + reader.ushortLeAt(position)) : "");
        }
        this.addSegments(start + read(0x22), read(0x1C), start + read(0x2A), modules);
        this.addImports(modules);
        this.addExports(names, otherNames);
        let resources = null;
        // In files for OS/2, this table is different.
        if (!this.isOs2 && read(0x24) < read(0x26)) {
            try {
                resources = this.addResources(start + read(0x24));
            } catch (e) {
                reader.addWarning("Error while reading EXE part (Resources): " + e);
            }
        }

        const isFont = !!resources && resources.hasFonts && isLibrary, target = this.isOs2 ? "OS/2" : "Windows";
        const kind = isFont ? "Windows font" : target + (isLibrary ? " library or driver" : " program");
        summary.value = kind + ", 16-bit";
        const items = [], add = (key, value) => {
            if (value) {
                items.push(new ResultNode(key, value));
            }
        };
        const info = resources ? resources.versionStrings : new Map();
        add("Description", info.get("FileDescription") || (otherNames.length > 0 ? otherNames[0].name : ""));
        add("Product", info.get("ProductName"));
        add("Company", info.get("CompanyName"));
        add("Version", info.get("FileVersion"));
        add("Copyright", info.get("LegalCopyright"));
        results.nodes.splice(infoPosition, 0, ...items);
        const end = Math.max(this.end || 0, resources ? resources.end : 0, reader.uintLeAt(start + 0x2C) + read(0x20));
        if (end <= reader.length()) {
            exeAddAppendedData(results, reader, Math.ceil(end / this.alignment) * this.alignment, reader.length());
        } else {
            reader.addWarning("The file is truncated.");
        }
        reader.setFormatDetails({ name: isFont ? "FON" : isLibrary ? "DLL" : "EXE", description: kind + ", 16-bit.", wikiTitle: "New Executable" });
        if (resources) {
            resources.setContent();
        }
    }

    // Names with their numbers. The first one is the name of the module, or its description.
    readNames(position) {
        const { reader } = this, names = [];
        while (position < reader.length() && names.length < 65536) {
            const size = reader.byteAt(position);
            if (size === 0 || position + size + 3 > reader.length()) {
                break;
            }
            names.push({ name: reader.getStringAt(position + 1, size), number: reader.ushortLeAt(position + 1 + size) });
            position += size + 3;
        }
        return names;
    }

    addSegments(position, count, importedNames, modules) {
        const { reader } = this, node = this.results.add("Segments", count);
        for (let i = 0; i < count && position + (i + 1) * 8 <= reader.length(); i++) {
            const p = position + i * 8, sector = reader.ushortLeAt(p), flags = reader.ushortLeAt(p + 4);
            const offset = sector * this.alignment, size = sector === 0 ? 0 : reader.ushortLeAt(p + 2) || 65536;
            const child = node.add("Segment " + (i + 1), (flags & 1 ? "data, " : "code, ") + size + " bytes");
            child.add("Offset", sector === 0 ? "None" : offset);
            child.add("Size in memory", (reader.ushortLeAt(p + 6) || 65536) + " bytes");
            child.add("Flags", describeFlags(flags, EXE_NE_SEGMENT_FLAGS));
            let end = offset + size;
            if (flags & 0x100 && sector > 0 && end + 2 <= reader.length()) {
                const relocations = reader.ushortLeAt(end);
                child.add("Relocations", relocations);
                this.readRelocations(end + 2, relocations, importedNames, modules);
                end += 2 + relocations * 8;
            }
            this.end = Math.max(this.end || 0, end);
        }
    }

    // These tell which functions of other libraries are used.
    readRelocations(position, count, importedNames, modules) {
        const { reader } = this;
        // There can't be more of them than fit in the file, unless the file is damaged.
        for (let i = 0; i < count && position + (i + 1) * 8 <= reader.length() && this.relocationCount * 8 < reader.length(); i++) {
            this.relocationCount++;
            const p = position + i * 8, type = reader.byteAt(p + 1) & 3, module = modules[reader.ushortLeAt(p + 4) - 1], value = reader.ushortLeAt(p + 6);
            if (module === undefined || type !== 1 && type !== 2) {
                continue;
            }
            const functions = this.imports.get(module) || new Set();
            functions.add(type === 1 ? value : exeReadCountedText(reader, importedNames + value));
            this.imports.set(module, functions);
        }
    }

    addImports(modules) {
        const node = this.results.add("Imports", modules.length + (modules.length === 1 ? " file" : " files"));
        new Set(modules).forEach((module) => {
            const functions = [ ...(this.imports.get(module) || []) ].sort((a, b) => typeof a === typeof b ? (a < b ? -1 : 1) : typeof a === "number" ? -1 : 1);
            const child = node.add(module, functions.length + (functions.length === 1 ? " function" : " functions"));
            addLimited(child, functions.length, (i) => child.add(typeof functions[i] === "number" ? "Number " + functions[i] : functions[i]), EXE_MAX_SHOWN);
        });
    }

    addExports(names, otherNames) {
        const list = names.slice(1).concat(otherNames.slice(1)).sort((a, b) => a.number - b.number);
        if (list.length > 0) {
            const node = this.results.add("Exports", list.length + (list.length === 1 ? " function" : " functions"));
            addLimited(node, list.length, (i) => node.add(list[i].name, "number " + list[i].number), EXE_MAX_SHOWN);
        }
    }

    addResources(start) {
        const { reader } = this, items = [], unit = 2 ** Math.min(reader.ushortLeAt(start), 16);
        const readName = (value) => value & 0x8000 ? value & 0x7FFF : exeReadCountedText(reader, start + value);
        let position = start + 2;
        while (position + 8 <= reader.length()) {
            const typeId = reader.ushortLeAt(position), count = reader.ushortLeAt(position + 2);
            if (typeId === 0) {
                break;
            }
            const type = readName(typeId);
            position += 8;
            for (let i = 0; i < count && position + 12 <= reader.length(); i++, position += 12) {
                const offset = reader.ushortLeAt(position) * unit;
                items.push({ type, name: readName(reader.ushortLeAt(position + 6)), language: -1, offset, size: Math.max(0, Math.min(reader.ushortLeAt(position + 2) * unit, reader.length() - offset)) });
            }
        }
        if (items.length === 0) {
            return null;
        }
        const resources = new ExeResources(reader, items, true);
        resources.end = items.reduce((max, { offset, size }) => Math.max(max, offset + size), 0);
        resources.describe(this.results.add("Resources"));
        return resources;
    }
}

class ExeLeParser {

    constructor(reader, results, header) {
        Object.assign(this, { reader, results, header });
    }

    parse() {
        const { reader, results, header } = this, start = header.next, isLx = header.type === "LX";
        const read = (offset) => reader.uintLeAt(start + offset), system = reader.ushortLeAt(start + 10), flags = read(0x10);
        // For all but OS/2, this is a virtual device driver.
        const isLibrary = (flags & 0x38000) !== 0, isDriver = system === 4 || (flags & 0x20000) !== 0;
        // OS/2 uses only LX. The LE files that claim to be for it are DOS programs that run in 32-bit mode.
        const target = system === 1 && !isLx ? "DOS extender" : EXE_LE_SYSTEMS[system] || "Unknown system", kind = system === 4 ? "Windows virtual device driver" : target + (isDriver ? " driver" : isLibrary ? " library" : " program");
        results.add("Type", kind + ", 32-bit");
        const names = ExeNeParser.prototype.readNames.call(this, start + read(0x58)), otherNames = read(0x88) > 0 ? ExeNeParser.prototype.readNames.call(this, read(0x88)) : [];
        if (otherNames.length > 0) {
            results.add("Description", otherNames[0].name);
        }
        exeAddDosHeader(results, reader, header);
        const node = results.add("Header", header.type);
        node.add("Module name", names.length > 0 ? names[0].name.trim() : "None");
        node.add("Processor", describeEnum(reader.ushortLeAt(start + 8), EXE_LE_PROCESSORS));
        node.add("System", describeEnum(system, EXE_LE_SYSTEMS));
        node.add("Module version", read(0x0C));
        node.add("Flags", describeFlags(flags, { 4: "initialized for each process", 0x10: "no internal fixups", 0x20: "no external fixups", 0x2000: "not loadable", 0x8000: "library", 0x20000: "driver" }));
        node.add("Entry point", "object " + read(0x18) + ", " + toHex(read(0x1C), 8));
        node.add("Stack", "object " + read(0x20) + ", " + toHex(read(0x24), 8));
        node.add("Pages", read(0x14) + " of " + read(0x28) + " bytes");

        const objects = results.add("Objects", read(0x44));
        addLimited(objects, read(0x44), (i) => {
            const p = start + read(0x40) + i * 24;
            if (p + 24 > reader.length()) {
                return false;
            }
            const child = objects.add("Object " + (i + 1), reader.uintLeAt(p) + " bytes in memory");
            child.add("Address", toHex(reader.uintLeAt(p + 4), 8));
            child.add("Flags", describeFlags(reader.uintLeAt(p + 8), EXE_LE_OBJECT_FLAGS));
            child.add("Pages", reader.uintLeAt(p + 16));
        });
        const count = read(0x74), imports = results.add("Imports", count + (count === 1 ? " file" : " files"));
        let position = start + read(0x70);
        addLimited(imports, count, () => {
            if (position >= reader.length()) {
                return false;
            }
            imports.add(exeReadCountedText(reader, position));
            position += reader.byteAt(position) + 1;
        });
        ExeNeParser.prototype.addExports.call(this, names, otherNames);
        reader.setFormatDetails({ name: system === 4 ? "VXD" : isLibrary ? "DLL" : "EXE", description: kind + ", 32-bit.", wikiTitle: system === 4 ? "VxD" : ".exe" });
    }
}
