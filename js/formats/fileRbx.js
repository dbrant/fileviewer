/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Places and models of Roblox: a tree of objects. Values of all objects of a class are stored together.
 https://dom.rojo.space/binary.html
 */

const RBX_TYPES = { 1: "String", 2: "Logical", 3: "Integer", 4: "Number", 5: "Double" };
const RBX_ZSTD_MAGIC = 0xFD2FB528;
const RBX_MAX_CHUNK_SIZE = 1 << 28;
const RBX_MAX_SHOWN = 5000, RBX_MAX_CHILDREN = 500;
const RBX_MAX_ROWS = 1000;
const RBX_MAX_VALUE = 200;
const RBX_MAX_DEPTH = 100;

function parseRbx(reader) {
    const results = new ResultNode("Roblox structure");
    try {
        const header = results.add("Header"), objects = new Map(), classes = new Map(), chunks = new Map();
        header.add("Version", reader.ushortLeAt(14));
        header.add("Classes", reader.intLeAt(16));
        header.add("Objects", reader.intLeAt(20));
        for (let position = 32; position + 16 <= reader.length();) {
            const type = reader.getAsciiStringAt(position, 4).replace(/\0+$/, ""), packedSize = reader.uintLeAt(position + 4), size = reader.uintLeAt(position + 8), stored = packedSize || size;
            chunks.set(type, (chunks.get(type) || 0) + 1);
            if (type === "END") {
                break;
            }
            if (position + 16 + stored > reader.length()) {
                reader.addWarning("The file is truncated.");
                break;
            }
            let bytes = reader.bytesAt(position + 16, stored);
            position += 16 + stored;
            if (packedSize > 0) {
                if (reader.uintLeAt(position - stored) === RBX_ZSTD_MAGIC) {
                    reader.addWarning("This file is compressed in a way that isn't supported.");
                    break;
                }
                bytes = unpackLz4(bytes, Math.min(size, RBX_MAX_CHUNK_SIZE));
            }
            try {
                rbxReadChunk(type, new DataReader(bytes), { objects, classes, header });
            } catch (e) {
                reader.addWarning("Part of this file is damaged.");
            }
        }

        const roots = [];
        objects.forEach((object) => {
            if (!object.parent) {
                roots.push(object);
            }
        });
        let shown = 0;
        const list = results.add("Objects", objects.size), add = (parent, object, depth) => {
            const node = parent.add(object.properties.get("Name") || object.type.name, object.type.name);
            shown++;
            object.properties.forEach((value, name) => {
                if (name !== "Name" && value !== "") {
                    const text = String(value);
                    node.add(name, text.length > RBX_MAX_VALUE ? text.substring(0, RBX_MAX_VALUE) + "…" : text);
                }
            });
            addLimited(node, shown < RBX_MAX_SHOWN && depth < RBX_MAX_DEPTH ? object.children.length : 0, (i) => add(node, object.children[i], depth + 1), RBX_MAX_CHILDREN);
        };
        roots.forEach((object) => add(list, object, 0));
        const counts = results.add("Classes", classes.size);
        classes.forEach(({ name, objects: items }) => counts.add(name, items.length));
        const parts = results.add("Parts of the file");
        chunks.forEach((count, type) => parts.add(type, count));

        const getPath = (object) => {
            const names = [];
            for (let item = object; item && names.length < RBX_MAX_DEPTH; item = item.parent) {
                names.unshift(item.properties.get("Name") || item.type.name);
            }
            return names.join("/");
        };
        const all = Array.from(objects.values()), scripts = all.filter(({ properties }) => properties.get("Source"));
        const pages = [ { name: "Objects", items: all, columns: [ "Path", "Class" ], getRow: (object) => [ getPath(object), object.type.name ] } ];
        if (scripts.length > 0) {
            pages.push({ name: "Scripts", items: scripts, columns: [ "Path", "Class", "Source" ], getRow: (object) => [ getPath(object), object.type.name, object.properties.get("Source") ] });
        }
        if (all.length > 0) {
            reader.setContent({ type: "table", pageCount: pages.length, names: pages.map(({ name, items }) => name + " (" + items.length + ")"), getPage: (i) => {
                const { items, columns, getRow } = pages[i];
                return { columns, rows: items.slice(0, RBX_MAX_ROWS).map(getRow), note: items.length > RBX_MAX_ROWS ? "These are the first " + RBX_MAX_ROWS + " rows of " + items.length + "." : "" };
            } });
        }
    } catch (e) {
        reader.addWarning("Error while reading Roblox file: " + e);
    }
    return results;
}

function rbxReadChunk(type, reader, { objects, classes, header }) {
    let position = 0;
    const readUint = () => {
        position += 4;
        return reader.uintLeAt(position - 4);
    };
    const readBytes = () => {
        const size = readUint();
        position += size;
        if (position > reader.length()) {
            throw new Error("A text is too long.");
        }
        return reader.bytesAt(position - size, size);
    };
    const readString = () => decodeText(readBytes());
    // The bytes of numbers are sorted by their significance, starting with the highest.
    const readNumbers = (count) => {
        const result = [], bytes = reader.bytesAt(position, count * 4);
        if (bytes.length < count * 4) {
            throw new Error("There is less data than expected.");
        }
        for (let i = 0; i < count; i++) {
            result.push((bytes[i] << 24 | bytes[i + count] << 16 | bytes[i + count * 2] << 8 | bytes[i + count * 3]) >>> 0);
        }
        position += count * 4;
        return result;
    };
    // The lowest bit is the sign.
    const readIntegers = (count) => readNumbers(count).map((value) => value >>> 1 ^ -(value & 1));
    const readReferences = (count) => {
        let sum = 0;
        return readIntegers(count).map((value) => sum = sum + value | 0);
    };

    if (type === "META") {
        for (let count = readUint(); count > 0; count--) {
            header.add(readString(), readString());
        }
    } else if (type === "INST") {
        const id = readUint(), item = { name: readString(), objects: [] };
        position++;
        item.objects = readReferences(readUint()).map((reference) => {
            const object = { type: item, properties: new Map(), parent: null, children: [] };
            objects.set(reference, object);
            return object;
        });
        classes.set(id, item);
    } else if (type === "PROP") {
        const item = classes.get(readUint()), name = readString(), valueType = reader.byteAt(position++), count = item ? item.objects.length : 0;
        let values = [];
        if (valueType === 1) {
            for (let i = 0; i < count; i++) {
                const bytes = readBytes();
                // This type is also used for other data.
                values.push(bytes.some((b) => b < 9) ? bytes.length + " bytes" : decodeText(bytes));
            }
        } else if (valueType === 2) {
            values = Array.from(reader.bytesAt(position, count), (value) => value ? "Yes" : "No");
        } else if (valueType === 3) {
            values = readIntegers(count);
        } else if (valueType === 4) {
            // The sign is the lowest bit here, too.
            const view = new DataView(new ArrayBuffer(4));
            values = readNumbers(count).map((value) => {
                view.setUint32(0, (value >>> 1 | value << 31) >>> 0);
                return Number(view.getFloat32(0).toPrecision(7));
            });
        }
        values.forEach((value, i) => item.objects[i].properties.set(name, value));
    } else if (type === "PRNT") {
        position++;
        const count = readUint(), children = readReferences(count), parents = readReferences(count);
        children.forEach((reference, i) => {
            const child = objects.get(reference), parent = objects.get(parents[i]);
            if (child && parent && child !== parent && !child.parent) {
                child.parent = parent;
                parent.children.push(child);
            }
        });
    }
}

// A block of LZ4 consists of sequences with some new bytes and a reference to earlier ones.
function unpackLz4(input, size) {
    const output = new Uint8Array(size);
    let position = 0, end = 0;
    const readLength = (length) => {
        if (length === 15) {
            let more;
            do {
                more = input[position++];
                length += more;
            } while (more === 255);
        }
        return length;
    };
    while (position < input.length && end < size) {
        const token = input[position++], literals = readLength(token >> 4);
        output.set(input.subarray(position, position + Math.min(literals, size - end)), end);
        position += literals;
        end += literals;
        if (position + 2 > input.length || end >= size) {
            break;
        }
        const distance = input[position] | input[position + 1] << 8;
        position += 2;
        if (distance === 0 || distance > end) {
            throw new Error("The compressed data is damaged.");
        }
        for (let length = readLength(token & 15) + 4; length > 0 && end < size; length--, end++) {
            output[end] = output[end - distance];
        }
    }
    return output;
}
