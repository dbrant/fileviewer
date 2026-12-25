/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// PLY models (Polygon File Format), which are often made by 3D scanners: http://paulbourke.net/dataformats/ply/

const PLY_TYPES = {
    char: [ "getInt8", 1 ], int8: [ "getInt8", 1 ], uchar: [ "getUint8", 1 ], uint8: [ "getUint8", 1 ], short: [ "getInt16", 2 ], int16: [ "getInt16", 2 ], ushort: [ "getUint16", 2 ], uint16: [ "getUint16", 2 ],
    int: [ "getInt32", 4 ], int32: [ "getInt32", 4 ], uint: [ "getUint32", 4 ], uint32: [ "getUint32", 4 ], float: [ "getFloat32", 4 ], float32: [ "getFloat32", 4 ], double: [ "getFloat64", 8 ], float64: [ "getFloat64", 8 ]
};
// Names of properties of vertices, and where they go
const PLY_CHANNELS = {
    x: [ "positions", 0 ], y: [ "positions", 1 ], z: [ "positions", 2 ], nx: [ "normals", 0 ], ny: [ "normals", 1 ], nz: [ "normals", 2 ],
    red: [ "colors", 0 ], green: [ "colors", 1 ], blue: [ "colors", 2 ], alpha: [ "colors", 3 ], diffuse_red: [ "colors", 0 ], diffuse_green: [ "colors", 1 ], diffuse_blue: [ "colors", 2 ], r: [ "colors", 0 ], g: [ "colors", 1 ], b: [ "colors", 2 ]
};
const PLY_MAX_HEADER = 1 << 16, PLY_MAX_VERTICES = 50000000, PLY_MAX_SMOOTH_FACES = 300000;

function parsePly(reader) {
    const results = new ResultNode("PLY structure");
    try {
        const { format, elements, dataStart } = readPlyHeader(results, reader), bytes = reader.bytesAt(dataStart, reader.length() - dataStart);
        const source = format === "ascii" ? new PlyTextSource(bytes) : new PlyBinarySource(bytes, format !== "binary_big_endian"), part = {};
        for (const element of elements) {
            if (element.name === "vertex") {
                readPlyVertices(element, source, part);
            } else if (element.name === "face" || element.name === "tristrips") {
                readPlyFaces(element, source, part);
            } else {
                skipPlyElement(element, source);
            }
        }
        if (source.isTruncated) {
            reader.addWarning("The file is truncated.");
        }
        if (!part.positions || part.positions.length === 0) {
            return results;
        }
        addModelSize(results, [ part ]);
        // Without faces, it's a cloud of points.
        if (!part.indices || part.indices.length === 0) {
            part.mode = "points";
            part.indices = undefined;
        } else if (!part.normals && !part.colors && part.indices.length < PLY_MAX_SMOOTH_FACES * 3) {
            Object.assign(part, smoothModel(part.positions, part.indices), { indices: undefined });
        }
        reader.setContent({ type: "model", parts: [ part ] });
    } catch (e) {
        reader.addWarning("Error while reading PLY: " + e);
    }
    return results;
}

function readPlyHeader(results, reader) {
    const scanner = new TextScanner(reader.bytesAt(0, PLY_MAX_HEADER)), elements = [], list = results.add("Elements", "");
    let format = "", node = null;
    scanner.skipLine();
    while (!scanner.isAtEnd()) {
        const word = scanner.word(), line = scanner.line();
        if (word === "end_header") {
            break;
        }
        if (word === "format") {
            [ format ] = line.split(/\s+/);
            results.nodes.unshift(new ResultNode("Data", describeEnum(format, { ascii: "Text", binary_little_endian: "Binary, little-endian", binary_big_endian: "Binary, big-endian" })));
        } else if (word === "comment" || word === "obj_info") {
            results.add(word === "comment" ? "Comment" : "Information", line);
        } else if (word === "element") {
            const [ name, count ] = line.split(/\s+/);
            elements.push({ name, count: Number(count) || 0, properties: [] });
            node = list.add(name, formatNumber(Number(count) || 0));
        } else if (word === "property" && node) {
            const parts = line.split(/\s+/), isList = parts[0] === "list", property = isList ? { name: parts[3], countType: parts[1], type: parts[2] } : { name: parts[1], type: parts[0] };
            if (!PLY_TYPES[property.type] || (isList && !PLY_TYPES[property.countType])) {
                throw new Error("Unknown type of property: " + line);
            }
            elements[elements.length - 1].properties.push(property);
            node.add(property.name, isList ? "List of " + property.type : property.type);
        }
    }
    list.value = String(elements.length);
    return { format, elements, dataStart: scanner.position };
}

// Both sources offer next(type) to read a value, and endRow().
class PlyTextSource {
    constructor(bytes) {
        this.scanner = new TextScanner(bytes);
    }

    get isTruncated() {
        return this.scanner.position > this.scanner.bytes.length + 2;
    }

    next() {
        const { scanner } = this;
        // Values can continue on the next line.
        scanner.skipWhiteSpace();
        return scanner.number();
    }

    isAtEnd() {
        return this.scanner.isAtEnd();
    }
}

class PlyBinarySource {
    constructor(bytes, isLittleEndian) {
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
        this.position = 0;
        this.isLittleEndian = isLittleEndian;
        this.isTruncated = false;
    }

    next(type) {
        const [ method, size ] = PLY_TYPES[type], { position } = this;
        if (position + size > this.view.byteLength) {
            this.isTruncated = true;
            return 0;
        }
        this.position = position + size;
        return this.view[method](position, this.isLittleEndian);
    }

    isAtEnd() {
        return this.position >= this.view.byteLength || this.isTruncated;
    }
}

function readPlyVertices({ count, properties }, source, part) {
    if (count > PLY_MAX_VERTICES) {
        throw new Error("The model has too many vertices.");
    }
    const lists = {}, targets = properties.map(({ name, type, countType }) => {
        const [ list, channel ] = (!countType && PLY_CHANNELS[name]) || [];
        if (!list) {
            return null;
        }
        lists[list] = lists[list] || (list === "colors" ? new Uint8Array(count * 4).fill(255) : new Float32Array(count * 3));
        const isFloat = type.startsWith("float") || type === "double";
        return { data: lists[list], channel, step: list === "colors" ? 4 : 3, scale: list === "colors" && isFloat ? 255 : 1 };
    });
    let i = 0;
    for (; i < count && !source.isAtEnd(); i++) {
        for (let p = 0; p < properties.length; p++) {
            const target = targets[p], { type, countType } = properties[p];
            if (countType) {
                skipPlyList(properties[p], source);
                continue;
            }
            const value = source.next(type);
            if (target) {
                target.data[i * target.step + target.channel] = value * target.scale;
            }
        }
    }
    Object.keys(lists).forEach((name) => { part[name] = i < count ? lists[name].slice(0, i * (name === "colors" ? 4 : 3)) : lists[name]; });
    source.isTruncated = source.isTruncated || i < count;
}

function skipPlyList({ countType, type }, source) {
    for (let i = source.next(countType); i > 0 && !source.isAtEnd(); i--) {
        source.next(type);
    }
}

function readPlyFaces({ name, count, properties }, source, part) {
    const indices = new NumberList(Uint32Array, Math.min(count * 3, PLY_MAX_VERTICES) + 3), vertexCount = part.positions ? part.positions.length / 3 : 0, corners = [];
    for (let i = 0; i < count && !source.isAtEnd(); i++) {
        for (const property of properties) {
            const { countType, type } = property;
            if (!countType) {
                source.next(type);
                continue;
            }
            if (!/^vert(ex_)?ind(ex|ices)$|^vertex_ind/.test(property.name)) {
                skipPlyList(property, source);
                continue;
            }
            const size = source.next(countType);
            let isValid = true;
            corners.length = 0;
            for (let j = 0; j < size && !source.isAtEnd(); j++) {
                const index = source.next(type);
                isValid = isValid && index < vertexCount;
                corners.push(index);
            }
            if (name === "tristrips") {
                addPlyStrips(indices, corners, vertexCount);
            } else if (corners.length < size && source.isAtEnd() && corners.length < 3) {
                break;
            } else if (isValid && corners.every((index) => index >= 0)) {
                addPolygon(indices, corners);
            }
        }
    }
    part.indices = indices.finish();
}

// Strips of triangles that share edges, separated by negative numbers
function addPlyStrips(indices, corners, vertexCount) {
    let start = 0;
    for (let i = 0; i < corners.length; i++) {
        if (corners[i] < 0) {
            start = i + 1;
        } else if (i >= start + 2 && corners[i] < vertexCount) {
            const isOdd = (i - start) % 2 === 1;
            indices.push3(corners[isOdd ? i - 1 : i - 2], corners[isOdd ? i - 2 : i - 1], corners[i]);
        }
    }
}

function skipPlyElement({ count, properties }, source) {
    for (let i = 0; i < count && !source.isAtEnd(); i++) {
        for (const property of properties) {
            if (property.countType) {
                skipPlyList(property, source);
            } else {
                source.next(property.type);
            }
        }
    }
}
