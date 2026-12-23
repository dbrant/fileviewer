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

// The metadata of .NET programs, which describes all of their types (ECMA-335, partition II).

const EXE_NET_FLAGS = { 1: "only .NET code", 2: "32-bit required", 4: "library of precompiled code", 8: "strong name", 0x10: "native entry point", 0x10000: "track debug data", 0x20000: "32-bit preferred" };
const EXE_NET_TABLES = {
    0: "Module", 1: "TypeRef", 2: "TypeDef", 3: "FieldPtr", 4: "Field", 5: "MethodPtr", 6: "MethodDef", 7: "ParamPtr", 8: "Param", 9: "InterfaceImpl", 10: "MemberRef", 11: "Constant", 12: "CustomAttribute", 13: "FieldMarshal",
    14: "DeclSecurity", 15: "ClassLayout", 16: "FieldLayout", 17: "StandAloneSig", 18: "EventMap", 19: "EventPtr", 20: "Event", 21: "PropertyMap", 22: "PropertyPtr", 23: "Property", 24: "MethodSemantics", 25: "MethodImpl", 26: "ModuleRef",
    27: "TypeSpec", 28: "ImplMap", 29: "FieldRVA", 30: "EncLog", 31: "EncMap", 32: "Assembly", 33: "AssemblyProcessor", 34: "AssemblyOS", 35: "AssemblyRef", 36: "AssemblyRefProcessor", 37: "AssemblyRefOS", 38: "File", 39: "ExportedType",
    40: "ManifestResource", 41: "NestedClass", 42: "GenericParam", 43: "MethodSpec", 44: "GenericParamConstraint"
};
// Columns of each table: a size in bytes, S (text), G (GUID), B (blob), T with a table's number, or C with the name of a
// combination of tables
const EXE_NET_COLUMNS = {
    0: "2 S G G G", 1: "CResolutionScope S S", 2: "4 S S CTypeDefOrRef T4 T6", 3: "T4", 4: "2 S B", 5: "T6", 6: "4 2 2 S B T8", 7: "T8", 8: "2 2 S", 9: "T2 CTypeDefOrRef", 10: "CMemberRefParent S B", 11: "2 CHasConstant B",
    12: "CHasCustomAttribute CCustomAttributeType B", 13: "CHasFieldMarshal B", 14: "2 CHasDeclSecurity B", 15: "2 4 T2", 16: "4 T4", 17: "B", 18: "T2 T20", 19: "T20", 20: "2 S CTypeDefOrRef", 21: "T2 T23", 22: "T23", 23: "2 S B",
    24: "2 T6 CHasSemantics", 25: "T2 CMethodDefOrRef CMethodDefOrRef", 26: "S", 27: "B", 28: "2 CMemberForwarded S T26", 29: "4 T4", 30: "4 4", 31: "4", 32: "4 2 2 2 2 4 B S S", 33: "4", 34: "4 4 4", 35: "2 2 2 2 4 B S S B",
    36: "4 T35", 37: "4 4 4 T35", 38: "4 S B", 39: "4 4 S S CImplementation", 40: "4 4 S CImplementation", 41: "T2 T2", 42: "2 2 CTypeOrMethodDef S", 43: "CMethodDefOrRef B", 44: "T42 CTypeDefOrRef"
};
// The number of bits for choosing the table, and the tables
const EXE_NET_COMBINATIONS = {
    TypeDefOrRef: [ 2, 2, 1, 27 ], HasConstant: [ 2, 4, 8, 23 ], HasCustomAttribute: [ 5, 6, 4, 1, 2, 8, 9, 10, 0, 14, 23, 20, 17, 26, 27, 32, 35, 38, 39, 40, 42, 44, 43 ], HasFieldMarshal: [ 1, 4, 8 ], HasDeclSecurity: [ 2, 2, 6, 32 ],
    MemberRefParent: [ 3, 2, 1, 26, 6, 27 ], HasSemantics: [ 1, 20, 23 ], MethodDefOrRef: [ 1, 6, 10 ], MemberForwarded: [ 1, 4, 6 ], Implementation: [ 2, 38, 35, 39 ], CustomAttributeType: [ 3, -1, -1, 6, 10, -1 ],
    ResolutionScope: [ 2, 0, 26, 35, 1 ], TypeOrMethodDef: [ 1, 2, 6 ]
};
// Attributes of the assembly that have only a text
const EXE_NET_ATTRIBUTES = {
    TargetFrameworkAttribute: "Target framework", AssemblyTitleAttribute: "Title", AssemblyDescriptionAttribute: "Description", AssemblyCompanyAttribute: "Company", AssemblyProductAttribute: "Product", AssemblyCopyrightAttribute: "Copyright",
    AssemblyConfigurationAttribute: "Configuration", AssemblyInformationalVersionAttribute: "Informational version", AssemblyFileVersionAttribute: "File version", GuidAttribute: "GUID"
};

class ExeNetParser {

    // The program is an ExePeParser.
    constructor(program, address) {
        this.program = program;
        this.reader = program.reader;
        this.start = program.getOffset(address);
        this.streams = {};
        this.tables = {};
    }

    // Adds a description to program.part, and returns information about the program.
    parse() {
        const { reader, program, start } = this, node = program.part;
        const flags = reader.uintLeAt(start + 16), entry = reader.uintLeAt(start + 20);
        node.value = "Runtime version " + reader.ushortLeAt(start + 4) + "." + reader.ushortLeAt(start + 6);
        node.add("Flags", describeFlags(flags, EXE_NET_FLAGS));
        this.resources = program.getOffset(reader.uintLeAt(start + 24));
        const nativeHeader = reader.uintLeAt(start + 64);
        if (nativeHeader > 0) {
            const position = program.getOffset(nativeHeader);
            node.add("Precompiled code", reader.matches(position, "RTR") ? "ReadyToRun" : "Native image");
        }
        const result = { isAnyProcessor: program.machine === 0x14C && !program.is64 && (flags & 3) === 1 };
        this.root = program.getOffset(reader.uintLeAt(start + 8));
        if (this.root < 0 || !reader.matches(this.root, "BSJB")) {
            throw new Error("The metadata is missing or encrypted.");
        }
        this.readStreams(node);
        if (this.streams["#~"] || this.streams["#-"]) {
            this.readTables(this.streams["#~"] || this.streams["#-"]);
            this.addAssembly(node, entry);
            this.addReferences(node);
            this.addTypes(node);
            this.addNativeMethods(node);
            this.addResources(node);
            const list = node.add("Tables", Object.keys(this.tables).length);
            for (const id in this.tables) {
                list.add(EXE_NET_TABLES[id] || "Table " + id, this.tables[id].count);
            }
        }
        return result;
    }

    readStreams(node) {
        const { reader, root } = this, versionSize = reader.uintLeAt(root + 12);
        node.add("Metadata version", reader.getStringAt(root + 16, Math.min(versionSize, 255), "utf-8"));
        let position = root + 16 + versionSize;
        const count = reader.ushortLeAt(position + 2), list = node.add("Streams", count);
        position += 4;
        for (let i = 0; i < count && i < 100; i++) {
            const offset = reader.uintLeAt(position), size = reader.uintLeAt(position + 4), name = reader.getStringAt(position + 8, 32);
            list.add(name, size + " bytes");
            // Obfuscators add false ones with the same name. The last one counts.
            this.streams[name] = { start: root + offset, size };
            position += 8 + Math.ceil((name.length + 1) / 4) * 4;
        }
    }

    readTables({ start }) {
        const { reader, tables } = this, sizes = reader.byteAt(start + 6), present = [ reader.uintLeAt(start + 8), reader.uintLeAt(start + 12) ];
        let position = start + 24;
        for (let id = 0; id < 64; id++) {
            if ((present[id >> 5] >>> (id & 31)) & 1) {
                tables[id] = { count: reader.uintLeAt(position) };
                position += 4;
            }
        }
        position += sizes & 0x40 ? 4 : 0;
        const getCount = (id) => tables[id] ? tables[id].count : 0;
        const getSize = (column) => {
            const kind = column[0];
            if (kind === "S" || kind === "G" || kind === "B") {
                return sizes & { S: 1, G: 2, B: 4 }[kind] ? 4 : 2;
            }
            if (kind === "T") {
                return getCount(column.substring(1)) < 0x10000 ? 2 : 4;
            }
            if (kind === "C") {
                const [ bits, ...ids ] = EXE_NET_COMBINATIONS[column.substring(1)];
                return ids.every((id) => getCount(id) < 2 ** (16 - bits)) ? 2 : 4;
            }
            return Number(column);
        };
        for (const id in tables) {
            if (!EXE_NET_COLUMNS[id]) {
                // The positions of the next ones are unknown.
                break;
            }
            const table = tables[id];
            let offset = 0;
            table.start = position;
            table.columns = EXE_NET_COLUMNS[id].split(" ").map((column) => {
                const result = { offset, size: getSize(column) };
                offset += result.size;
                return result;
            });
            table.rowSize = offset;
            position += offset * table.count;
        }
    }

    // Rows are counted from 1.
    getValue(id, row, column) {
        const table = this.tables[id], { offset, size } = table.columns[column], position = table.start + (row - 1) * table.rowSize + offset;
        return size === 2 ? this.reader.ushortLeAt(position) : this.reader.uintLeAt(position);
    }

    getText(id, row, column) {
        const strings = this.streams["#Strings"];
        return strings ? exeReadText(this.reader, strings.start + this.getValue(id, row, column), "utf-8") : "";
    }

    // The number of rows that are in the file
    getCount(id) {
        const table = this.tables[id];
        return table && table.start ? Math.max(0, Math.min(table.count, Math.floor((this.reader.length() - table.start) / table.rowSize))) : 0;
    }

    // Splits a reference to one of several tables into the table and row.
    decode(combination, value) {
        const [ bits, ...ids ] = EXE_NET_COMBINATIONS[combination];
        return { id: ids[value % 2 ** bits], row: Math.floor(value / 2 ** bits) };
    }

    // Returns the range of a blob, which starts with its size in a compressed form.
    getBlob(id, row, column) {
        const { reader } = this, blobs = this.streams["#Blob"];
        const position = blobs ? blobs.start + this.getValue(id, row, column) : reader.length(), first = position < reader.length() ? reader.byteAt(position) : 0;
        if (first < 0x80) {
            return { start: position + 1, size: first };
        }
        return first < 0xC0 ? { start: position + 2, size: reader.ushortBeAt(position) & 0x3FFF } : { start: position + 4, size: reader.uintBeAt(position) & 0x1FFFFFFF };
    }

    getVersion(id, row, column) {
        return [ 0, 1, 2, 3 ].map((i) => this.getValue(id, row, column + i)).join(".");
    }

    getTypeName(id, row, nameColumn) {
        const space = this.getText(id, row, nameColumn + 1);
        return (space ? space + "." : "") + this.getText(id, row, nameColumn);
    }

    addAssembly(node, entry) {
        const { reader } = this;
        if (this.getCount(0) > 0) {
            node.add("Module", this.getText(0, 1, 1));
            const guids = this.streams["#GUID"], index = this.getValue(0, 1, 2);
            if (guids && index > 0 && index * 16 <= guids.size) {
                node.add("Module ID", formatGuid(reader, guids.start + (index - 1) * 16));
            }
        }
        if (this.getCount(32) > 0) {
            const assembly = node.add("Assembly", this.getText(32, 1, 7));
            assembly.add("Version", this.getVersion(32, 1, 1));
            assembly.add("Culture", this.getText(32, 1, 8) || "Neutral");
            assembly.add("Hash algorithm", describeEnum(this.getValue(32, 1, 0), { 0: "None", 0x8003: "MD5", 0x8004: "SHA-1", 0x800C: "SHA-256", 0x800D: "SHA-384", 0x800E: "SHA-512" }));
            const key = this.getBlob(32, 1, 6);
            assembly.add("Public key", key.size > 0 ? key.size + " bytes" : "None");
            this.addAttributes(assembly);
        }
        // The highest byte is the number of the table.
        if (entry >>> 24 === 6 && (entry & 0xFFFFFF) > 0 && (entry & 0xFFFFFF) <= this.getCount(6)) {
            const method = entry & 0xFFFFFF, type = this.findOwner(method);
            node.add("Entry point", (type ? this.getTypeName(2, type, 1) + "." : "") + this.getText(6, method, 3));
        }
    }

    // Returns the row of the type that a method belongs to, or 0.
    findOwner(method) {
        let result = 0;
        for (let row = 1; row <= this.getCount(2) && this.getValue(2, row, 5) <= method; row++) {
            result = row;
        }
        return result;
    }

    addAttributes(node) {
        const { reader } = this;
        for (let row = 1; row <= this.getCount(12); row++) {
            const target = this.decode("HasCustomAttribute", this.getValue(12, row, 0)), constructor = this.decode("CustomAttributeType", this.getValue(12, row, 1));
            // Only attributes of the assembly, whose types are in other files
            if (target.id !== 32 || constructor.id !== 10 || constructor.row > this.getCount(10)) {
                continue;
            }
            const type = this.decode("MemberRefParent", this.getValue(10, constructor.row, 0));
            const name = type.id === 1 && type.row <= this.getCount(1) ? EXE_NET_ATTRIBUTES[this.getText(1, type.row, 1)] : "";
            const { start, size } = this.getBlob(12, row, 2);
            // It starts with a fixed number, followed by the length of the text.
            if (name && size > 3 && reader.ushortLeAt(start) === 1 && reader.byteAt(start + 2) !== 0xFF) {
                const first = reader.byteAt(start + 2), isLong = first >= 0x80, length = isLong ? reader.ushortBeAt(start + 2) & 0x3FFF : first;
                node.add(name, reader.getStringAt(start + 2 + (isLong ? 2 : 1), Math.min(length, size - 3), "utf-8"));
            }
        }
    }

    addReferences(node) {
        const count = this.getCount(35);
        if (count > 0) {
            const list = node.add("Assemblies used", count);
            addLimited(list, count, (i) => list.add(this.getText(35, i + 1, 6), "version " + this.getVersion(35, i + 1, 0)), EXE_MAX_SHOWN);
        }
    }

    addTypes(node) {
        const count = this.getCount(2), methodCount = this.getCount(6), fieldCount = this.getCount(4);
        if (count === 0) {
            return;
        }
        const list = node.add("Types", count);
        const parents = new Map();
        for (let row = 1; row <= this.getCount(41); row++) {
            parents.set(this.getValue(41, row, 0), this.getValue(41, row, 1));
        }
        const getFullName = (row, depth) => {
            const parent = parents.get(row);
            return (parent > 0 && parent <= count && depth < 20 ? getFullName(parent, depth + 1) + "+" : "") + this.getTypeName(2, row, 1);
        };
        // The members of a type end where those of the next one start.
        const getRange = (row, column, total) => {
            const first = Math.max(1, this.getValue(2, row, column)), next = row < count ? this.getValue(2, row + 1, column) : total + 1;
            return { first, count: Math.max(0, Math.min(next, total + 1) - first) };
        };
        let shown = 0;
        addLimited(list, count, (i) => {
            const row = i + 1, flags = this.getValue(2, row, 0), methods = getRange(row, 5, methodCount), fields = getRange(row, 4, fieldCount);
            const child = list.add(getFullName(row, 0), flags & 0x20 ? "Interface" : [ 1, 2 ].includes(flags & 7) ? "Public" : "Not public");
            for (const [ name, range, table, column ] of [ [ "Fields", fields, 4, 1 ], [ "Methods", methods, 6, 3 ] ]) {
                // Limit the total size, too, since some programs have hundreds of thousands of them.
                if (range.count > 0 && shown < EXE_MAX_NET_MEMBERS) {
                    const members = child.add(name, range.count);
                    addLimited(members, range.count, (j) => members.add(this.getText(table, range.first + j, column)), 500);
                    shown += Math.min(500, range.count);
                } else if (range.count > 0) {
                    child.add(name, range.count);
                }
            }
        }, EXE_MAX_SHOWN);
    }

    // Functions of other libraries that aren't .NET
    addNativeMethods(node) {
        const count = this.getCount(28), modules = new Map();
        for (let row = 1; row <= count; row++) {
            const module = this.getValue(28, row, 3), name = module > 0 && module <= this.getCount(26) ? this.getText(26, module, 0) : "Unknown";
            if (!modules.has(name)) {
                modules.set(name, []);
            }
            modules.get(name).push(this.getText(28, row, 2));
        }
        if (count > 0) {
            const list = node.add("Native functions used", count);
            for (const [ name, functions ] of modules) {
                const child = list.add(name, functions.length);
                addLimited(child, functions.length, (i) => child.add(functions[i]));
            }
        }
    }

    addResources(node) {
        const { reader, resources } = this, count = this.getCount(40);
        if (count === 0) {
            return;
        }
        const list = node.add("Embedded files", count);
        addLimited(list, count, (i) => {
            const name = this.getText(40, i + 1, 2), owner = this.getValue(40, i + 1, 3), position = resources + this.getValue(40, i + 1, 0);
            const child = list.add(name);
            if (owner !== 0 || resources < 0 || position + 4 > reader.length()) {
                child.value = "In another file";
                return;
            }
            const size = reader.uintLeAt(position);
            child.value = size + " bytes";
            child.add("Offset", position + 4);
            if (reader.matches(position + 4, [ 0xCE, 0xCA, 0xEF, 0xBE ])) {
                child.add("Format", ".NET resources");
            } else {
                exeAddNestedFile(child, reader, position + 4, size);
            }
        });
    }
}
