/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Models of Microsoft's DirectX. The text and binary forms consist of the same objects, which are read as
 { type, name, values, texts, references, children }, with all numbers in one list. Either form can be compressed.
 http://paulbourke.net/dataformats/directx/
 */

const X_MAX_OBJECTS = 200000, X_MAX_DEPTH = 100, X_MAX_LISTED = 200, X_BLOCK_SIZE = 32768;
const X_TOKENS = { NAME: 1, STRING: 2, INTEGER: 3, GUID: 5, INTEGERS: 6, FLOATS: 7, OPEN: 10, CLOSE: 11, SEMICOLON: 20, TEMPLATE: 31 };

function parseX(reader) {
    const results = new ResultNode("X structure");
    try {
        const kind = reader.getAsciiStringAt(8, 4), floatSize = reader.getAsciiStringAt(12, 4) === "0064" ? 8 : 4, isCompressed = kind === "tzip" || kind === "bzip";
        results.add("Version", Number(reader.getAsciiStringAt(4, 2)) + "." + Number(reader.getAsciiStringAt(6, 2)));
        results.add("Type", (kind[0] === "t" ? "Text" : "Binary") + (isCompressed ? ", compressed" : ""));
        results.add("Size of numbers", floatSize * 8 + " bits");
        const bytes = isCompressed ? xUnpack(reader) : reader.bytesAt(16, reader.length()), file = kind[0] === "t" ? new XTextReader(bytes) : new XBinaryReader(bytes, floatSize), objects = [];
        try {
            file.readObjects(objects, 0);
        } catch (e) {
            reader.addWarning("The file is damaged or truncated: " + e.message);
        }
        if (file.templates.length > 0) {
            results.add("Templates", file.templates.join(", "));
        }
        const node = results.add("Objects", String(file.count));
        addLimited(node, objects.length, (i) => addXObject(node, objects[i], 0), X_MAX_LISTED);
        const parts = new XModel(reader, objects).getParts();
        if (parts.length > 0) {
            addModelSize(results, parts);
            reader.setContent({ type: "model", parts });
        }
    } catch (e) {
        reader.addWarning("Error while reading X: " + e);
    }
    return results;
}

// Each block can refer to the data of the previous one, which is added in front of it as uncompressed data.
function xUnpack(reader) {
    const output = new Uint8Array(Math.min(Math.max(0, reader.uintLeAt(16) - 16), 1 << 29));
    let position = 20, length = 0;
    while (position + 6 <= reader.length() && length < output.length) {
        const size = reader.ushortLeAt(position), packedSize = reader.ushortLeAt(position + 2);
        if (!reader.matches(position + 4, "CK") || size > X_BLOCK_SIZE) {
            reader.addWarning("The compressed data is damaged.");
            break;
        }
        const packed = reader.bytesAt(position + 6, packedSize - 2), previous = output.subarray(Math.max(0, length - X_BLOCK_SIZE), length), input = new Uint8Array(packed.length + previous.length + 5);
        input.set([ 0, previous.length & 0xFF, previous.length >> 8, ~previous.length & 0xFF, ~previous.length >> 8 & 0xFF ]);
        input.set(previous, 5);
        input.set(packed, 5 + previous.length);
        const data = inflate(input, { raw: true, size: previous.length + Math.min(size, output.length - length) }).data.subarray(previous.length);
        output.set(data, length);
        length += size;
        position += 4 + packedSize;
    }
    return output.subarray(0, length);
}

function makeXObject(type, name) {
    return { type, name, values: new NumberList(Float64Array, 4), texts: [], references: [], children: [] };
}

class XBinaryReader {
    constructor(bytes, floatSize) {
        this.reader = new DataReader(bytes);
        this.position = 0;
        this.floatSize = floatSize;
        this.templates = [];
        this.count = 0;
    }

    // Reads the text of a name or string, and goes after it.
    readText() {
        const length = this.reader.uintLeAt(this.position), text = this.reader.getStringAt(this.position + 4, length, "windows-1252");
        this.position += 4 + length;
        return text;
    }

    // Reads objects, up to the end of the object that contains them.
    readObjects(list, depth, parent) {
        const { reader } = this;
        let names = [];
        while (this.position + 2 <= reader.length()) {
            const token = reader.ushortLeAt(this.position);
            this.position += 2;
            switch (token) {
                case X_TOKENS.NAME:
                    names.push(this.readText());
                    break;
                case X_TOKENS.STRING: {
                    const text = this.readText();
                    if (parent) {
                        parent.texts.push(text);
                    }
                    break;
                }
                case X_TOKENS.INTEGER:
                    if (parent) {
                        parent.values.push(reader.uintLeAt(this.position));
                    }
                    this.position += 4;
                    break;
                case X_TOKENS.GUID:
                    this.position += 16;
                    break;
                case X_TOKENS.INTEGERS:
                case X_TOKENS.FLOATS: {
                    const count = reader.uintLeAt(this.position), size = token === X_TOKENS.FLOATS ? this.floatSize : 4;
                    this.position += 4;
                    if (this.position + count * size > reader.length()) {
                        throw new Error("Unexpected end of data.");
                    }
                    for (let i = 0; parent && i < count; i++) {
                        const position = this.position + i * size;
                        parent.values.push(token === X_TOKENS.INTEGERS ? reader.uintLeAt(position) : size === 8 ? reader.doubleLeAt(position) : reader.floatLeAt(position));
                    }
                    this.position += count * size;
                    break;
                }
                case X_TOKENS.TEMPLATE:
                    if (reader.ushortLeAt(this.position) === X_TOKENS.NAME) {
                        this.position += 2;
                        this.templates.push(this.readText());
                    }
                    this.skipTemplate();
                    break;
                case X_TOKENS.OPEN:
                    if (names.length === 0) {
                        // A name in braces refers to another object.
                        if (reader.ushortLeAt(this.position) === X_TOKENS.NAME) {
                            this.position += 2;
                            const name = this.readText();
                            if (parent) {
                                parent.references.push(name);
                            }
                        }
                        break;
                    } else {
                        const object = makeXObject(names[0], names[1] || "");
                        list.push(object);
                        if (++this.count > X_MAX_OBJECTS || depth > X_MAX_DEPTH) {
                            throw new Error("Too many objects");
                        }
                        this.readObjects(object.children, depth + 1, object);
                        names = [];
                    }
                    break;
                case X_TOKENS.CLOSE:
                    if (parent && !this.isClosingReference()) {
                        return;
                    }
                    break;
                default:
                    if ((token < X_TOKENS.OPEN || token > X_TOKENS.SEMICOLON) && (token < 40 || token > 52)) {
                        throw new Error("Unknown item " + token);
                    }
            }
        }
    }

    // Tells whether the brace that was just read ends a reference instead of an object.
    isClosingReference() {
        const { reader } = this, end = this.position - 2;
        // The opening brace, the token of the name, its length, and the name are before it.
        for (let length = 0; length < 200 && end - length - 8 >= 0; length++) {
            const start = end - length - 8;
            if (reader.ushortLeAt(start) === X_TOKENS.OPEN && reader.ushortLeAt(start + 2) === X_TOKENS.NAME && reader.uintLeAt(start + 4) === length) {
                return true;
            }
        }
        return false;
    }

    skipTemplate() {
        const { reader } = this;
        while (this.position + 2 <= reader.length()) {
            const token = reader.ushortLeAt(this.position);
            this.position += 2;
            if (token === X_TOKENS.CLOSE) {
                return;
            } else if (token === X_TOKENS.NAME || token === X_TOKENS.STRING) {
                this.readText();
            } else if (token === X_TOKENS.INTEGER) {
                this.position += 4;
            } else if (token === X_TOKENS.GUID) {
                this.position += 16;
            } else if (token === X_TOKENS.INTEGERS) {
                this.position += 4 + reader.uintLeAt(this.position) * 4;
            }
        }
    }
}

class XTextReader {
    constructor(bytes) {
        this.scanner = new TextScanner(bytes);
        this.templates = [];
        this.count = 0;
    }

    // Skips separators and comments. Returns the next character.
    peek() {
        const { scanner } = this, { bytes } = scanner;
        for (;;) {
            const byte = bytes[scanner.position];
            if (byte <= 32 || byte === 0x2C || byte === 0x3B) {
                scanner.position++;
            } else if (byte === 0x23 || (byte === 0x2F && bytes[scanner.position + 1] === 0x2F)) {
                scanner.skipLine();
            } else {
                return byte;
            }
        }
    }

    readWord() {
        const { scanner } = this, { bytes } = scanner, start = scanner.position;
        while (scanner.position < bytes.length && bytes[scanner.position] > 32 && ![ 0x2C, 0x3B, 0x7B, 0x7D, 0x3C, 0x22 ].includes(bytes[scanner.position])) {
            scanner.position++;
        }
        if (scanner.position === start) {
            scanner.position++;
        }
        return decodeString(bytes.subarray(start, scanner.position), "windows-1252");
    }

    skipTo(byte) {
        const end = this.scanner.bytes.indexOf(byte, this.scanner.position);
        this.scanner.position = end < 0 ? this.scanner.bytes.length : end + 1;
    }

    readObjects(list, depth, parent) {
        const { scanner } = this;
        let names = [];
        for (let byte = this.peek(); byte !== undefined; byte = this.peek()) {
            if (byte === 0x7D) {
                scanner.position++;
                return;
            } else if (byte === 0x22) {
                const start = ++scanner.position;
                this.skipTo(0x22);
                if (parent) {
                    parent.texts.push(decodeString(scanner.bytes.subarray(start, scanner.position - 1), "windows-1252"));
                }
            } else if (byte === 0x3C) {
                this.skipTo(0x3E);
            } else if (byte === 0x7B) {
                scanner.position++;
                if (names.length === 0) {
                    this.peek();
                    const start = scanner.position;
                    this.skipTo(0x7D);
                    if (parent) {
                        parent.references.push(decodeString(scanner.bytes.subarray(start, scanner.position - 1), "windows-1252").trim());
                    }
                } else if (names[0] === "template") {
                    this.templates.push(names[1] || "");
                    this.skipTo(0x7D);
                } else {
                    const object = makeXObject(names[0], names[1] || "");
                    list.push(object);
                    if (++this.count > X_MAX_OBJECTS || depth > X_MAX_DEPTH) {
                        throw new Error("Too many objects");
                    }
                    this.readObjects(object.children, depth + 1, object);
                }
                names = [];
            } else if (parent && names.length === 0 && ((byte >= 0x30 && byte <= 0x39) || byte === 0x2D || byte === 0x2B || byte === 0x2E)) {
                parent.values.push(scanner.number());
            } else {
                names.push(this.readWord());
            }
        }
    }
}

function addXObject(parent, object, depth) {
    const { type, name, values, texts, references, children } = object, node = parent.add(type, name);
    texts.forEach((text) => node.add("Text", text));
    references.forEach((reference) => node.add("Reference", reference));
    if (values.length > 0) {
        node.add("Numbers", values.length > 16 ? formatNumber(values.length) : Array.from(values.finish(), (value) => Number(value.toPrecision(6))).join(", "));
    }
    if (depth < 12) {
        addLimited(node, children.length, (i) => addXObject(node, children[i], depth + 1), X_MAX_LISTED);
    }
}

class XModel {
    constructor(reader, objects) {
        this.reader = reader;
        this.objects = objects;
        this.parts = [];
        this.named = new Map();
        const collect = (object) => {
            if (object.name) {
                this.named.set(object.name, object);
            }
            object.children.forEach(collect);
        };
        objects.forEach(collect);
    }

    getParts() {
        const { objects } = this;
        // Meshes outside of frames may only be there for references to them.
        const hasFrames = objects.some(({ type }) => type === "Frame");
        // DirectX has a coordinate system whose Z axis points the other way.
        const matrix = [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1 ];
        objects.filter(({ type }) => type === (hasFrames ? "Frame" : "Mesh")).forEach((object) => this.place(object, matrix, 0));
        return this.parts;
    }

    place(object, matrix, depth) {
        if (depth > X_MAX_DEPTH || this.parts.length > 5000) {
            return;
        }
        if (object.type === "Mesh") {
            try {
                this.addMesh(object, matrix);
            } catch (e) {
                this.reader.addWarning("A mesh can't be shown: " + e.message);
            }
        } else if (object.type === "Frame") {
            const children = object.children.concat(object.references.map((name) => this.named.get(name)).filter(Boolean)), move = children.find(({ type }) => type === "FrameTransformMatrix");
            const current = move && move.values.length >= 16 ? multiplyMatrices(matrix, Array.from(move.values.finish().subarray(0, 16))) : matrix;
            children.forEach((child) => this.place(child, current, depth + 1));
        }
    }

    // Reads the number of vertices, their values, and the faces with the numbers of their corners.
    readFaces(values, size) {
        const vertexCount = values[0] || 0, vertices = values.subarray(1, 1 + vertexCount * size), polygons = [];
        let position = 1 + vertexCount * size;
        const faceCount = values[position++] || 0;
        for (let i = 0; i < faceCount && position < values.length; i++) {
            const count = values[position++];
            polygons.push(values.subarray(position, position + count));
            position += count;
        }
        return { vertices, polygons };
    }

    addMesh(mesh, matrix) {
        const { vertices, polygons } = this.readFaces(mesh.values.finish(), 3), find = (type) => mesh.children.find((child) => child.type === type), vertexCount = vertices.length / 3;
        const normalObject = find("MeshNormals"), normals = normalObject ? this.readFaces(normalObject.values.finish(), 3) : null, list = find("MeshMaterialList"), colorObject = find("MeshVertexColors"), groups = new Map();
        const materials = list ? list.children.concat(list.references.map((name) => this.named.get(name)).filter(Boolean)).filter(({ type }) => type === "Material") : [], numbers = list ? list.values.finish() : [];
        const hasNormals = normals && normals.polygons.length === polygons.length;
        // Mesh colors are a number of a vertex and four components each.
        const colors = colorObject ? new Uint8Array(vertexCount * 4).fill(255) : null, colorValues = colorObject ? colorObject.values.finish() : [];
        for (let i = 1; colors && i + 4 < colorValues.length; i += 5) {
            if (colorValues[i] < vertexCount) {
                colors.set([ 1, 2, 3, 4 ].map((k) => colorValues[i + k] * 255), colorValues[i] * 4);
            }
        }
        polygons.forEach((polygon, i) => {
            if (!polygon.every((index) => index < vertexCount)) {
                return;
            }
            // If there are fewer numbers than faces, the last one is for the remaining faces.
            const material = numbers.length > 2 ? numbers[2 + Math.min(i, Math.max(0, numbers[1] - 1))] || 0 : 0;
            if (!groups.has(material)) {
                groups.set(material, { corners: new NumberList(Uint32Array), normals: new NumberList(Uint32Array) });
            }
            const group = groups.get(material);
            addPolygon(group.corners, polygon);
            if (hasNormals) {
                addPolygon(group.normals, normals.polygons[i].length === polygon.length ? normals.polygons[i] : polygon.map(() => 0));
            }
        });
        groups.forEach(({ corners, normals: normalCorners }, index) => {
            const indices = corners.finish(), part = hasNormals ? { positions: xPick(vertices, indices), normals: xPick(normals.vertices, normalCorners.finish()) } : smoothModel(vertices, indices), material = materials[index];
            part.positions = transformModel(part.positions, matrix, false);
            part.normals = transformModel(part.normals, matrix, true);
            if (colors) {
                part.colors = new Uint8Array(indices.length * 4);
                indices.forEach((vertex, i) => part.colors.set(colors.subarray(vertex * 4, vertex * 4 + 4), i * 4));
            }
            if (material && material.values.length >= 4) {
                part.color = Array.from(material.values.data.subarray(0, 4), (value) => Math.max(0, Math.min(1, value)));
            }
            this.parts.push(part);
        });
    }
}

function xPick(values, indices) {
    const result = new Float32Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) {
        for (let k = 0; k < 3; k++) {
            result[i * 3 + k] = values[indices[i] * 3 + k];
        }
    }
    return result;
}
