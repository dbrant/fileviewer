/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Blender files are copies of the structures that Blender has in memory. The block "DNA1" describes the fields of all
 structures of the version that wrote the file, so they are read by name here.
 https://github.com/blender/blender/blob/main/source/blender/makesdna/DNA_sdna_types.h
 */

const BLEND_CODES = {
    SC: "Scene", OB: "Object", ME: "Mesh", CU: "Curve", MB: "Metaball", MA: "Material", TE: "Texture", IM: "Image", LT: "Lattice", LA: "Light", CA: "Camera", IP: "Animation curves", KE: "Shape key", WO: "World", SN: "Screen", TX: "Text", VF: "Font",
    SO: "Sound", GR: "Collection", AR: "Armature", AC: "Action", NT: "Node tree", BR: "Brush", PA: "Particle settings", GD: "Grease pencil", GP: "Grease pencil", WM: "Window manager", LS: "Line style", PL: "Palette", PC: "Paint curve", MC: "Movie clip",
    MS: "Mask", SK: "Speaker", SP: "Speaker", LI: "Library", WS: "Workspace", LP: "Light probe", CF: "Cache file", CV: "Curves", PT: "Point cloud", VO: "Volume"
};
const BLEND_OBJECT_TYPES = { 0: "Empty", 1: "Mesh", 2: "Curve", 3: "Surface", 4: "Text", 5: "Metaball", 10: "Light", 11: "Camera", 12: "Speaker", 13: "Light probe", 22: "Lattice", 25: "Armature", 26: "Grease pencil", 27: "Curves", 28: "Point cloud", 29: "Volume", 30: "Grease pencil" };
const BLEND_NUMBER_TYPES = { char: 1, uchar: 1, int8_t: 1, uint8_t: 1, short: 2, ushort: 2, int: 4, uint: 4, float: 4, double: 8, int64_t: 8, uint64_t: 8, long: 4, ulong: 4 };
const BLEND_ROTATION_ORDERS = [ "", "XYZ", "XZY", "YXZ", "YZX", "ZXY", "ZYX" ];
const BLEND_MAX_LISTED = 500, BLEND_MAX_LIST = 100000, BLEND_MAX_PARTS = 5000, BLEND_MAX_DEPTH = 50, BLEND_MAX_SIZE = 1 << 30, BLEND_MAX_TEXT = 100000;

function parseBlend(reader) {
    const results = new ResultNode("Blender structure");
    try {
        let source = reader;
        if (reader.matches(0, [ 0x28, 0xB5, 0x2F, 0xFD ])) {
            const { data, complete } = unzstd(reader.bytesAt(0, reader.length()), { maxSize: BLEND_MAX_SIZE });
            source = new DataReader(data);
            results.add("Compression", "Zstandard, " + data.length + " bytes when unpacked");
            if (!complete) {
                reader.addWarning("The compressed data is damaged or truncated.");
            }
        }
        const file = new BlendFile(source, reader);
        file.readBlocks(results);
        file.addPreview(results);
        file.addDataBlocks(results);
        const parts = new BlendModel(file).getParts();
        if (parts.length > 0) {
            addModelSize(results, parts);
            reader.setContent({ type: "model", parts, up: "z" });
        } else if (reader.embeddedPreview) {
            reader.setContent({ type: "image", blob: reader.embeddedPreview });
        }
    } catch (e) {
        reader.addWarning("Error while reading Blender file: " + e);
    }
    return results;
}

class BlendFile {
    constructor(reader, outer) {
        this.reader = reader;
        this.outer = outer;
        this.blocks = [];
        // Blocks by the address that they had in memory
        this.addresses = new Map();
        this.structs = [];
        this.structNames = new Map();
        this.scale = 1;
    }

    // Returns a number, or a text if the address is too large for an exact number, which is usual since version 5.
    readPointer(position) {
        if (this.pointerSize === 4) {
            return this.reader.uintAt(position, this.little);
        }
        const low = this.reader.uintAt(position + (this.little ? 0 : 4), this.little), high = this.reader.uintAt(position + (this.little ? 4 : 0), this.little);
        return high < 0x200000 ? high * 0x100000000 + low : high + ":" + low;
    }

    readLong(position) {
        return this.little ? this.reader.ulongLeAt(position) : this.reader.ulongBeAt(position);
    }

    readInt(position) {
        return this.reader.uintAt(position, this.little) | 0;
    }

    readBlocks(results) {
        const { reader } = this, isNew = /^\d/.test(reader.getAsciiStringAt(7, 1)), headerSize = isNew ? Number(reader.getAsciiStringAt(7, 2)) : 12;
        // Older: size of pointers, byte order, version. Newer: size of the header, "-", version of the format, byte order, version.
        this.pointerSize = isNew || reader.getAsciiStringAt(7, 1) === "-" ? 8 : 4;
        this.little = reader.getAsciiStringAt(isNew ? 12 : 8, 1) === "v";
        this.version = Number(reader.getAsciiStringAt(isNew ? 13 : 9, isNew ? 4 : 3));
        const header = results.add("Header", "");
        header.add("Version", Math.floor(this.version / 100) + "." + String(this.version % 100).padStart(2, "0").replace(/^0(?=\d$)/, this.version >= 280 ? "" : "0"));
        header.add("Pointers", this.pointerSize * 8 + " bits");
        header.add("Byte order", this.little ? "Little-endian" : "Big-endian");
        let dna = null, position = headerSize, isComplete = false;
        const blockHeader = isNew ? 32 : 16 + this.pointerSize;
        while (position + 8 <= reader.length()) {
            const code = reader.getAsciiStringAt(position, 4).replace(/\0+$/, "");
            if (code === "ENDB") {
                isComplete = true;
                break;
            }
            if (position + blockHeader > reader.length()) {
                break;
            }
            // Newer: code, structure, address, size, count, the last two with 64 bits. Older: code, size, address, structure, count.
            const old = this.readPointer(position + 8), size = isNew ? this.readLong(position + 16) : this.readInt(position + 4), block = {
                code, address: old, size, position: position + blockHeader, struct: this.readInt(isNew ? position + 4 : position + 8 + this.pointerSize), count: isNew ? this.readLong(position + 24) : this.readInt(position + 12 + this.pointerSize)
            };
            if (size < 0 || block.position + size > reader.length()) {
                break;
            }
            this.blocks.push(block);
            if (code === "DNA1") {
                dna = block;
            } else if (old !== 0 && !this.addresses.has(old)) {
                this.addresses.set(old, block);
            }
            position = block.position + size;
        }
        if (!isComplete) {
            this.outer.addWarning("The file is truncated or damaged.");
        }
        results.add("Blocks", formatNumber(this.blocks.length));
        if (!dna) {
            throw new Error("The description of the structures is missing.");
        }
        this.readDna(dna.position, dna.position + dna.size);
        results.add("Types of structures", formatNumber(this.structs.length));
        const global = this.blocks.find(({ code }) => code === "GLOB");
        this.global = global ? this.getStruct(global, "FileGlobal") : null;
        if (this.global && this.global.get("filename")) {
            header.add("Original file name", this.global.get("filename"));
        }
    }

    readDna(start, end) {
        const { reader } = this;
        let position = start + 4;
        const skipName = () => { position += (4 - (position - start) % 4) % 4 + 4; };
        const readList = () => {
            const count = this.readInt(position), bytes = reader.bytesAt(position + 4, end - position - 4), list = [];
            let from = 0;
            for (let i = 0; i < count && from < bytes.length; i++) {
                const to = bytes.indexOf(0, from);
                list.push(String.fromCharCode.apply(null, bytes.subarray(from, to < 0 ? bytes.length : Math.min(to, from + 1000))));
                from = to < 0 ? bytes.length : to + 1;
            }
            position += 4 + from;
            return list;
        };
        skipName();
        const names = readList();
        skipName();
        const types = readList();
        skipName();
        const sizes = types.map((_, i) => reader.ushortAt(position + i * 2, this.little));
        position += types.length * 2;
        skipName();
        const count = this.readInt(position);
        position += 4;
        const parsedNames = names.map((name) => ({ name: name.replace(/^[*(]+|\).*$|\[.*$/g, ""), isPointer: /^\(?\*/.test(name), count: (name.match(/\[\d+\]/g) || []).reduce((product, size) => product * Number(size.slice(1, -1)), 1) }));
        for (let i = 0; i < count && position + 4 <= end; i++) {
            const type = reader.ushortAt(position, this.little), fieldCount = reader.ushortAt(position + 2, this.little), struct = { name: types[type], size: sizes[type], fields: new Map() };
            position += 4;
            let offset = 0;
            for (let k = 0; k < fieldCount; k++, position += 4) {
                const fieldType = reader.ushortAt(position, this.little), field = parsedNames[reader.ushortAt(position + 2, this.little)];
                if (!field || fieldType >= types.length) {
                    throw new Error("The description of the structures is damaged.");
                }
                const size = field.isPointer ? this.pointerSize : sizes[fieldType];
                struct.fields.set(field.name, { type: types[fieldType], isPointer: field.isPointer, count: field.count, offset, size });
                offset += size * field.count;
            }
            this.structs.push(struct);
            this.structNames.set(struct.name, struct);
        }
    }

    // Returns the structure in a block, or one of several in sequence.
    getStruct(block, type, index = 0) {
        const struct = type ? this.structNames.get(type) : this.structs[block.struct];
        return struct && (index + 1) * struct.size <= block.size && index >= 0 ? new BlendStruct(this, struct, block.position + index * struct.size) : null;
    }

    // Returns the structure at an address, or null.
    follow(address, type) {
        const block = this.addresses.get(address);
        return block ? this.getStruct(block, type) : null;
    }

    // Returns the text at an address.
    followText(address) {
        const block = this.addresses.get(address);
        return block ? this.reader.getStringAt(block.position, Math.min(block.size, 10000), "utf-8") : "";
    }

    // Returns the pointers at an address.
    followPointers(address, count) {
        const block = this.addresses.get(address);
        return block ? Array.from({ length: Math.min(count, Math.floor(block.size / this.pointerSize)) }, (_, i) => this.readPointer(block.position + i * this.pointerSize)) : [];
    }

    // Returns the structures of a linked list.
    getList(list, type) {
        const result = [], seen = new Set();
        for (let address = list ? list.get("first") : 0; address && !seen.has(address) && result.length < BLEND_MAX_LIST;) {
            const item = this.follow(address, type);
            if (!item) {
                break;
            }
            seen.add(address);
            result.push(item);
            address = item.get("next");
        }
        return result;
    }

    getName(item) {
        const id = item && item.get("id");
        return id ? id.get("name").substring(2) : "";
    }

    // Shows the picture of the scene, which has its rows from the bottom to the top.
    addPreview(results) {
        const block = this.blocks.find(({ code }) => code === "TEST"), width = block ? this.readInt(block.position) : 0, height = block ? this.readInt(block.position + 4) : 0;
        if (width > 0 && height > 0 && width * height * 4 <= block.size - 8) {
            const image = new ImageData(width, height), bytes = this.reader.bytesAt(block.position + 8, width * height * 4);
            for (let y = 0; y < height; y++) {
                image.data.set(bytes.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
            }
            if (image.data.some((value) => value !== 0)) {
                const blob = encodeBmp(image);
                results.add("Preview image", new ResultImage(blob));
                this.outer.setEmbeddedPreview(blob);
            }
        }
    }

    addDataBlocks(results) {
        const node = results.add("Data", ""), kinds = new Map();
        this.blocks.forEach((block) => {
            if (block.code.length === 2) {
                kinds.set(block.code, (kinds.get(block.code) || []).concat(block));
            }
        });
        kinds.forEach((blocks, code) => {
            const list = node.add(BLEND_CODES[code] || code, String(blocks.length));
            addLimited(list, blocks.length, (i) => {
                const item = this.getStruct(blocks[i]), child = list.add(this.getName(item) || "Without a name", "");
                try {
                    this.addDataBlock(child, item, code);
                } catch (e) {
                    this.outer.addWarning("Part of this file is damaged.");
                }
            }, BLEND_MAX_LISTED);
        });
    }

    addDataBlock(node, item, code) {
        const addFields = (fields) => fields.forEach(([ field, name ]) => {
            const value = item.get(field);
            if (value !== null && value !== "") {
                node.add(name, Array.isArray(value) ? value.map((number) => Number(number.toPrecision(6))).join(", ") : typeof value === "number" ? Number(value.toPrecision(6)) : value);
            }
        });
        switch (code) {
            case "OB":
                node.value = describeEnum(item.get("type"), BLEND_OBJECT_TYPES).replace(/ \(\d+\)$/, "");
                node.add("Data", this.getName(this.follow(item.get("data"))));
                if (item.get("parent")) {
                    node.add("Parent", this.getName(this.follow(item.get("parent"), "Object")));
                }
                addFields([ [ "loc", "Location" ], [ "rot", "Rotation" ], [ "size", "Scale" ] ]);
                break;
            case "ME":
                addFields([ [ "totvert", "Vertices" ], [ "totedge", "Edges" ], [ item.get("totpoly") ? "totpoly" : "totface", "Faces" ] ]);
                break;
            case "MA":
                node.add("Color", [ "r", "g", "b" ].map((field) => Number((item.get(field) || 0).toFixed(3))).join(", "));
                break;
            case "CA":
                addFields([ [ "lens", "Focal length" ], [ "clipsta", "Nearest distance" ], [ "clipend", "Farthest distance" ] ]);
                break;
            case "IM": {
                addFields([ [ "name", "File" ] ]);
                const bytes = this.getPackedImage(item);
                if (bytes) {
                    item.blob = addInnerPicture(node, "Image", this.outer, bytes);
                    this.images = (this.images || new Map()).set(item.position, item.blob);
                }
                break;
            }
            case "TX": {
                const text = this.getList(item.get("lines"), "TextLine").map((line) => this.followText(line.get("line"))).join("\n");
                node.add("Text", text.length > BLEND_MAX_TEXT ? text.substring(0, BLEND_MAX_TEXT) + "…" : text);
                break;
            }
            case "SO":
            case "VF":
            case "LI":
            case "MC":
                addFields([ [ "name", "File" ] ]);
                break;
        }
    }

    // Returns the bytes of an image that is inside the file, or null.
    getPackedImage(image) {
        const list = image.get("packedfiles"), first = list ? this.getList(list, "ImagePackedFile")[0] : null, packed = this.follow(image.get("packedfile"), "PackedFile") || (first && this.follow(first.get("packedfile"), "PackedFile")), block = packed && this.addresses.get(packed.get("data"));
        return block ? this.reader.bytesAt(block.position, Math.min(block.size, packed.get("size"))).slice() : null;
    }
}

class BlendStruct {
    constructor(file, struct, position) {
        this.file = file;
        this.struct = struct;
        this.position = position;
    }

    // Returns a number, a list of numbers, a text, an address, or a structure. Returns null if this version has no such field.
    get(name) {
        const { file, struct } = this, field = struct.fields.get(name);
        if (!field) {
            return null;
        }
        const position = this.position + field.offset;
        if (field.isPointer) {
            return field.count === 1 ? file.readPointer(position) : Array.from({ length: field.count }, (_, i) => file.readPointer(position + i * file.pointerSize));
        }
        if (field.type === "char" && field.count > 1) {
            return file.reader.getStringAt(position, field.count, "utf-8");
        }
        if (!BLEND_NUMBER_TYPES[field.type]) {
            const inner = file.structNames.get(field.type);
            return inner ? new BlendStruct(file, inner, position) : null;
        }
        const read = (p) => blendReadNumber(file, field.type, p);
        return field.count === 1 ? read(position) : Array.from({ length: field.count }, (_, i) => read(position + i * field.size));
    }
}

function blendReadNumber({ reader, little }, type, position) {
    switch (type) {
        case "char":
        case "int8_t":
            return reader.sbyteAt(position);
        case "uchar":
        case "uint8_t":
            return reader.byteAt(position);
        case "short":
            return little ? reader.shortLeAt(position) : reader.shortBeAt(position);
        case "ushort":
            return reader.ushortAt(position, little);
        case "float":
            return little ? reader.floatLeAt(position) : reader.floatBeAt(position);
        case "double":
            return little ? reader.doubleLeAt(position) : reader.doubleBeAt(position);
        case "int64_t":
        case "uint64_t":
            return little ? reader.longLeAt(position) : reader.longBeAt(position);
        case "uint":
            return reader.uintAt(position, little);
        default:
            return reader.uintAt(position, little) | 0;
    }
}

class BlendModel {
    constructor(file) {
        this.file = file;
        this.parts = [];
        this.meshes = new Map();
        this.materials = new Map();
        this.matrices = new Map();
    }

    getParts() {
        const { file } = this, objects = this.getObjects(), isHidden = (object) => ((object.get("restrictflag") || object.get("visibility_flag") || 0) & 4) !== 0, meshes = objects.filter((object) => object.get("type") === 1), visible = meshes.filter((object) => !isHidden(object));
        for (const object of visible.length > 0 ? visible : meshes) {
            if (this.parts.length > BLEND_MAX_PARTS) {
                file.outer.addWarning("The scene has too many parts, so it isn't shown completely.");
                break;
            }
            try {
                this.addObject(object);
            } catch (e) {
                file.outer.addWarning("An object can't be shown: " + e.message);
            }
        }
        return this.parts;
    }

    // Returns the objects of the current scene that are on its visible layers.
    getObjects() {
        const { file } = this, all = file.blocks.filter(({ code }) => code === "OB").map((block) => file.getStruct(block, "Object")).filter(Boolean), scene = file.global && file.follow(file.global.get("curscene"), "Scene");
        if (!scene) {
            return all;
        }
        const bases = file.getList(scene.get("base"), "Base").filter((base) => !scene.get("lay") || (base.get("lay") & scene.get("lay")) !== 0).map((base) => base.get("object")), addresses = new Set(bases);
        const addCollection = (collection, depth) => {
            if (collection && depth < BLEND_MAX_DEPTH && ((collection.get("flag") || 0) & 4) === 0) {
                file.getList(collection.get("gobject"), "CollectionObject").forEach((item) => addresses.add(item.get("ob")));
                file.getList(collection.get("children"), "CollectionChild").forEach((item) => addCollection(file.follow(item.get("collection"), "Collection"), depth + 1));
            }
        };
        if (bases.length === 0) {
            addCollection(file.follow(scene.get("master_collection"), "Collection"), 0);
        }
        const objects = Array.from(addresses, (address) => file.follow(address, "Object")).filter(Boolean);
        return objects.length > 0 ? objects : all;
    }

    // Returns the matrix of an object with all of its parents.
    getMatrix(object, depth = 0) {
        const known = this.matrices.get(object.position);
        if (known) {
            return known;
        }
        let matrix = object.get("obmat");
        if (!matrix || matrix.every((value) => value === 0)) {
            const parent = depth < BLEND_MAX_DEPTH ? this.file.follow(object.get("parent"), "Object") : null, [ w, x, y, z ] = this.getRotation(object), size = object.get("size") || [ 1, 1, 1 ], factor = object.get("dscale") || [ 1, 1, 1 ];
            matrix = makeModelMatrix(object.get("loc"), [ x, y, z, w ], size.map((value, i) => value * (factor[i] || 1)));
            if (parent) {
                matrix = multiplyMatrices(this.getMatrix(parent, depth + 1), multiplyMatrices(object.get("parentinv") || IDENTITY_MATRIX, matrix));
            }
        }
        this.matrices.set(object.position, matrix);
        return matrix;
    }

    // Returns a quaternion as w, x, y, z.
    getRotation(object) {
        const mode = object.get("rotmode"), angles = object.get("rot") || [ 0, 0, 0 ];
        if (mode === 0 && object.get("quat")) {
            const quaternion = object.get("quat"), length = Math.hypot(...quaternion);
            return length > 0 ? quaternion.map((value) => value / length) : [ 1, 0, 0, 0 ];
        }
        const turn = (axis, angle) => {
            const length = Math.hypot(...axis) || 1;
            return [ Math.cos(angle / 2) ].concat(axis.map((value) => value / length * Math.sin(angle / 2)));
        };
        if (mode === -1) {
            return turn(object.get("rotAxis"), object.get("rotAngle"));
        }
        return (BLEND_ROTATION_ORDERS[mode] || "XYZ").split("").reduce((result, axis) => {
            const i = "XYZ".indexOf(axis), [ aw, ax, ay, az ] = turn([ 0, 1, 2 ].map((k) => k === i ? 1 : 0), angles[i]), [ bw, bx, by, bz ] = result;
            return [ aw * bw - ax * bx - ay * by - az * bz, aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw ];
        }, [ 1, 0, 0, 0 ]);
    }

    addObject(object) {
        const { file } = this, address = object.get("data"), mesh = file.follow(address, "Mesh");
        if (!mesh) {
            return;
        }
        if (!this.meshes.has(address)) {
            this.meshes.set(address, this.readMesh(mesh));
        }
        const groups = this.meshes.get(address), matrix = this.getMatrix(object), count = Math.max(mesh.get("totcol") || 0, object.get("totcol") || 0), own = file.followPointers(object.get("mat"), count), shared = file.followPointers(mesh.get("mat"), count);
        const isOwn = file.addresses.get(object.get("matbits"));
        groups.forEach((group, index) => {
            const material = this.getMaterial(isOwn && index < isOwn.size && file.reader.byteAt(isOwn.position + index) ? own[index] : shared[index] || own[index]);
            const part = { positions: transformModel(group.positions, matrix, false), normals: transformModel(group.normals, matrix, true), color: material.color };
            if (material.texture && group.texturePositions) {
                Object.assign(part, { texture: material.texture, texturePositions: group.texturePositions.slice(), alphaMode: "mask", color: undefined });
            }
            this.parts.push(part);
        });
    }

    // Returns the numbers of a field of all structures in a block.
    readFieldValues(address, type, field, count, Type) {
        const { file } = this, block = file.addresses.get(address), struct = file.structNames.get(type), { offset, type: fieldType, count: size, size: bytes } = struct.fields.get(field), result = new Type(Math.min(count, block ? Math.floor(block.size / struct.size) : 0) * size);
        for (let i = 0, position = block ? block.position + offset : 0; i < result.length; i += size, position += struct.size) {
            for (let k = 0; k < size; k++) {
                result[i + k] = blendReadNumber(file, fieldType, position + k * bytes);
            }
        }
        return result;
    }

    readValues(address, type, count, Type) {
        const { file } = this, block = file.addresses.get(address), bytes = BLEND_NUMBER_TYPES[type], result = new Type(Math.min(count, block ? Math.floor(block.size / bytes) : 0));
        for (let i = 0; i < result.length; i++) {
            result[i] = blendReadNumber(file, type, block.position + i * bytes);
        }
        return result;
    }

    // Finds the values of an attribute, which version 5 and those between 3.5 and 4.5 store in different places.
    readAttribute(mesh, layerField, isMatch, types, count, size) {
        const { file } = this, layers = mesh.get(layerField), storage = mesh.get("attribute_storage"), Type = types.isInteger ? Int32Array : Float32Array, type = types.isInteger ? "int" : "float";
        const layerList = layers ? file.addresses.get(layers.get("layers")) : null;
        for (let i = 0; layerList && i < layers.get("totlayer"); i++) {
            const layer = file.getStruct(layerList, "CustomDataLayer", i);
            if (layer && types.layers.includes(layer.get("type")) && isMatch(layer.get("name"))) {
                return this.readValues(layer.get("data"), type, count * size, Type);
            }
        }
        const attributes = storage ? file.addresses.get(storage.get("dna_attributes")) : null;
        for (let i = 0; attributes && i < storage.get("dna_attributes_num"); i++) {
            const attribute = file.getStruct(attributes, "Attribute", i);
            if (attribute && types.attributes.includes(attribute.get("data_type")) && attribute.get("domain") === types.domain && isMatch(file.followText(attribute.get("name")))) {
                const isSingle = attribute.get("storage_type") === 1, data = file.follow(attribute.get("data"), isSingle ? "AttributeSingle" : "AttributeArray"), values = data ? this.readValues(data.get("data"), type, isSingle ? size : count * size, Type) : new Type(0);
                return isSingle ? new Type(count * size).map((_, k) => values[k % size]) : values;
            }
        }
        return null;
    }

    // Returns the positions, normals and texture positions of all triangles, by the number of the material.
    readMesh(mesh) {
        const { file } = this, vertexCount = mesh.get("totvert"), polygonCount = mesh.get("totpoly") || 0, cornerCount = mesh.get("totloop") || 0, groups = new Map();
        const positions = mesh.get("mvert") ? this.readFieldValues(mesh.get("mvert"), "MVert", "co", vertexCount, Float32Array) : this.readAttribute(mesh, "vdata", (name) => name === "position", { layers: [ 48 ], attributes: [ 7 ], domain: 0 }, vertexCount, 3);
        if (!positions || positions.length === 0) {
            return groups;
        }
        const add = (material, corners, textures) => {
            if (corners.length < 3 || corners.some((vertex) => !(vertex >= 0 && vertex < vertexCount))) {
                return;
            }
            if (!groups.has(material)) {
                groups.set(material, { indices: new NumberList(Uint32Array), texturePositions: textures ? new NumberList(Float32Array) : null });
            }
            const group = groups.get(material);
            addPolygon(group.indices, corners);
            for (let i = 2; textures && i < corners.length; i++) {
                [ 0, i - 1, i ].forEach((k) => {
                    group.texturePositions.push(textures[k][0]);
                    group.texturePositions.push(1 - textures[k][1]);
                });
            }
        };
        if (polygonCount > 0) {
            const isOld = mesh.get("mpoly") && mesh.get("mloop"), corners = isOld ? this.readFieldValues(mesh.get("mloop"), "MLoop", "v", cornerCount, Int32Array) : this.readAttribute(mesh, "ldata", (name) => name === ".corner_vert", { layers: [ 11 ], attributes: [ 3 ], domain: 3, isInteger: true }, cornerCount, 1);
            const starts = isOld ? this.readFieldValues(mesh.get("mpoly"), "MPoly", "loopstart", polygonCount, Int32Array) : this.readValues(mesh.get("poly_offset_indices"), "int", polygonCount + 1, Int32Array), counts = isOld ? this.readFieldValues(mesh.get("mpoly"), "MPoly", "totloop", polygonCount, Int32Array) : starts.subarray(1).map((end, i) => end - starts[i]);
            const materials = isOld && file.structNames.get("MPoly").fields.has("mat_nr") ? this.readFieldValues(mesh.get("mpoly"), "MPoly", "mat_nr", polygonCount, Int32Array) : this.readAttribute(mesh, "pdata", (name) => name === "material_index", { layers: [ 11 ], attributes: [ 3 ], domain: 2, isInteger: true }, polygonCount, 1);
            const textures = mesh.get("mloopuv") ? this.readFieldValues(mesh.get("mloopuv"), "MLoopUV", "uv", cornerCount, Float32Array) : this.readAttribute(mesh, "ldata", (name) => !name.startsWith("."), { layers: [ 49 ], attributes: [ 6 ], domain: 3 }, cornerCount, 2);
            if (!corners) {
                throw new Error("Its faces are missing.");
            }
            for (let i = 0; i < counts.length; i++) {
                const start = starts[i], end = start + counts[i];
                if (start >= 0 && counts[i] < 100000 && end <= corners.length) {
                    add(materials ? materials[i] : 0, Array.from(corners.subarray(start, end)), textures && end * 2 <= textures.length ? Array.from({ length: counts[i] }, (_, k) => [ textures[(start + k) * 2], textures[(start + k) * 2 + 1] ]) : null);
                }
            }
        } else if (mesh.get("mface")) {
            const faceCount = mesh.get("totface"), [ a, b, c, d, materials ] = [ "v1", "v2", "v3", "v4", "mat_nr" ].map((field) => this.readFieldValues(mesh.get("mface"), "MFace", field, faceCount, Int32Array)), textures = mesh.get("mtface") ? this.readFieldValues(mesh.get("mtface"), "MTFace", "uv", faceCount, Float32Array) : null;
            for (let i = 0; i < a.length; i++) {
                // The last number is 0 for triangles.
                const corners = d[i] ? [ a[i], b[i], c[i], d[i] ] : [ a[i], b[i], c[i] ];
                add(materials[i], corners, textures ? corners.map((_, k) => [ textures[i * 8 + k * 2], textures[i * 8 + k * 2 + 1] ]) : null);
            }
        }
        // The surfaces of different materials are smoothed together.
        const all = new NumberList(Uint32Array);
        groups.forEach(({ indices }) => {
            all.reserve(indices.length);
            all.data.set(indices.finish(), all.length);
            all.length += indices.length;
        });
        const smooth = smoothModel(positions, all.finish()), result = new Map();
        let start = 0;
        groups.forEach(({ indices, texturePositions }, material) => {
            const end = start + indices.length * 3;
            result.set(material, { positions: smooth.positions.subarray(start, end), normals: smooth.normals.subarray(start, end), texturePositions: texturePositions && texturePositions.finish() });
            start = end;
        });
        return result;
    }

    getImage(address) {
        const image = address ? this.file.follow(address, "Image") : null;
        return image && this.file.images ? this.file.images.get(image.position) : null;
    }

    getMaterial(address) {
        if (!this.materials.has(address)) {
            this.materials.set(address, this.readMaterial(address));
        }
        return this.materials.get(address);
    }

    readMaterial(address) {
        const { file } = this, material = address ? file.follow(address, "Material") : null, toColor = (values) => values.map((value) => linearToSrgbByte(value) / 255);
        if (!material) {
            return {};
        }
        const result = { color: toColor([ "r", "g", "b" ].map((field) => material.get(field))) }, tree = material.get("use_nodes") !== 0 ? file.follow(material.get("nodetree"), "bNodeTree") : null;
        if (tree) {
            const nodes = file.getList(tree.get("nodes"), "bNode"), links = file.getList(tree.get("links"), "bNodeLink");
            for (const node of nodes) {
                const socket = file.getList(node.get("inputs"), "bNodeSocket").find((item) => /^(Base )?Color$/.test(item.get("name"))), value = socket && file.follow(socket.get("default_value"), "bNodeSocketValueRGBA");
                if (!value || !/Bsdf(Principled|Diffuse|Glossy|Glass)|Emission/.test(node.get("idname"))) {
                    continue;
                }
                result.color = toColor(value.get("value").slice(0, 3));
                const link = links.find((item) => {
                    const target = file.follow(item.get("tosock"), "bNodeSocket");
                    return target && target.position === socket.position;
                }), source = link && file.follow(link.get("fromnode"), "bNode");
                result.texture = source && /TexImage/.test(source.get("idname")) ? this.getImage(source.get("id")) : null;
                break;
            }
            return result;
        }
        for (const pointer of [].concat(material.get("mtex") || [])) {
            const slot = pointer ? file.follow(pointer, "MTex") : null, texture = slot && file.follow(slot.get("tex"), "Tex");
            // An image that is placed with texture positions, and changes the color
            if (texture && texture.get("type") === 8 && (slot.get("mapto") & 1) !== 0 && (slot.get("texco") & 16) !== 0) {
                result.texture = this.getImage(texture.get("ima"));
                if (result.texture) {
                    break;
                }
            }
        }
        return result;
    }
}
