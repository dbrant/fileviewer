/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 FBX models of Autodesk's software. Both the binary and the text form consist of nested nodes, which are read as
 { name, values, children }. Values are numbers, strings, or typed arrays.
 https://code.blender.org/2013/08/fbx-binary-file-format-specification/
 */

const FBX_SIGNATURE = "Kaydara FBX Binary  \0\x1A\0", FBX_MAX_NODES = 2000000, FBX_MAX_DEPTH = 60, FBX_MAX_LISTED = 200;
const FBX_ARRAY_TYPES = { f: [ "getFloat32", 4, Float32Array ], d: [ "getFloat64", 8, Float64Array ], i: [ "getInt32", 4, Int32Array ], l: [ "getBigInt64", 8, Float64Array ], b: [ "getUint8", 1, Uint8Array ], c: [ "getUint8", 1, Uint8Array ] };
const FBX_ROTATION_ORDERS = [ "XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX" ];

function parseFbx(reader) {
    const results = new ResultNode("FBX structure");
    try {
        const isBinary = reader.matches(0, FBX_SIGNATURE), file = isBinary ? new FbxBinaryReader(reader) : new FbxTextReader(reader), nodes = file.read();
        results.add("Type", isBinary ? "Binary" : "Text");
        if (isBinary) {
            results.add("Version", (file.version / 1000).toFixed(1));
        }
        if (file.isDamaged) {
            reader.addWarning("The file is damaged or truncated.");
        }
        new FbxScene(reader, nodes).read(results);
        const tree = results.add("Nodes", String(file.nodeCount));
        nodes.forEach((node) => addFbxNode(tree, node, 0));
    } catch (e) {
        reader.addWarning("Error while reading FBX: " + e);
    }
    return results;
}

class FbxBinaryReader {
    constructor(reader) {
        this.reader = reader;
        this.version = reader.uintLeAt(23);
        this.isLong = this.version >= 7500;
        this.nodeCount = 0;
        this.isDamaged = false;
    }

    read() {
        return this.readList(27, this.reader.length(), 0);
    }

    // Reads nodes up to an empty one.
    readList(position, end, depth) {
        const { reader, isLong } = this, headerSize = isLong ? 25 : 13, nodes = [];
        while (position + headerSize <= end) {
            const nodeEnd = isLong ? reader.ulongLeAt(position) : reader.uintLeAt(position), count = isLong ? reader.ulongLeAt(position + 8) : reader.uintLeAt(position + 4), size = isLong ? reader.ulongLeAt(position + 16) : reader.uintLeAt(position + 8);
            if (nodeEnd === 0) {
                break;
            }
            const nameLength = reader.byteAt(position + headerSize - 1), start = position + headerSize + nameLength;
            if (nodeEnd <= position || nodeEnd > end || start + size > nodeEnd || ++this.nodeCount > FBX_MAX_NODES) {
                this.isDamaged = true;
                break;
            }
            const node = { name: reader.getAsciiStringAt(position + headerSize, nameLength), values: [], children: [] };
            try {
                this.readValues(node.values, start, start + size, count);
            } catch (e) {
                this.isDamaged = true;
            }
            if (start + size < nodeEnd && depth < FBX_MAX_DEPTH) {
                node.children = this.readList(start + size, nodeEnd, depth + 1);
            }
            nodes.push(node);
            position = nodeEnd;
        }
        return nodes;
    }

    readValues(values, position, end, count) {
        const { reader } = this;
        for (let i = 0; i < count && position < end; i++) {
            const type = String.fromCharCode(reader.byteAt(position++));
            switch (type) {
                case "Y":
                    values.push(reader.shortLeAt(position));
                    position += 2;
                    break;
                case "C":
                case "B":
                    values.push(reader.byteAt(position++));
                    break;
                case "I":
                    values.push(reader.intLeAt(position));
                    position += 4;
                    break;
                case "F":
                    values.push(reader.floatLeAt(position));
                    position += 4;
                    break;
                case "D":
                    values.push(reader.doubleLeAt(position));
                    position += 8;
                    break;
                case "L":
                    values.push(reader.longLeAt(position));
                    position += 8;
                    break;
                case "S": {
                    // The separator between a name and its class is stored as two bytes, and the parts are in the opposite order of the text form.
                    const length = reader.uintLeAt(position), text = decodeText(reader.bytesAt(position + 4, length).slice()), parts = text.split("\0\x01");
                    values.push(parts.length === 2 ? parts[1] + "::" + parts[0] : text);
                    position += 4 + length;
                    break;
                }
                case "R": {
                    const length = reader.uintLeAt(position);
                    values.push(reader.bytesAt(position + 4, length));
                    position += 4 + length;
                    break;
                }
                default: {
                    const [ method, size, List ] = FBX_ARRAY_TYPES[type] || [];
                    if (!method) {
                        throw new Error("Unknown type of value: " + type);
                    }
                    const length = reader.uintLeAt(position), isPacked = reader.uintLeAt(position + 4) === 1, packedSize = reader.uintLeAt(position + 8), packed = reader.bytesAt(position + 12, packedSize);
                    const bytes = isPacked ? inflate(packed, { size: Math.min(length * size, 1 << 30) }).data : packed, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), result = new List(Math.min(length, Math.floor(bytes.length / size)));
                    for (let k = 0; k < result.length; k++) {
                        result[k] = Number(view[method](k * size, true));
                    }
                    values.push(result);
                    position += 12 + packedSize;
                }
            }
        }
    }
}

class FbxTextReader {
    constructor(reader) {
        this.scanner = new TextScanner(reader.bytesAt(0, reader.length()));
        this.nodeCount = 0;
        this.isDamaged = false;
    }

    read() {
        return this.readList(0);
    }

    // Skips white space and comments. Returns the next character.
    peek() {
        const { scanner } = this, { bytes } = scanner;
        for (;;) {
            scanner.skipWhiteSpace();
            if (bytes[scanner.position] !== 0x3B) {
                return bytes[scanner.position];
            }
            scanner.skipLine();
        }
    }

    readList(depth) {
        const { scanner } = this, { bytes } = scanner, nodes = [];
        for (let next = this.peek(); next !== undefined; next = this.peek()) {
            if (next === 0x7D) {
                scanner.position++;
                return nodes;
            }
            const start = scanner.position;
            while (scanner.position < bytes.length && bytes[scanner.position] !== 0x3A && bytes[scanner.position] !== 10) {
                scanner.position++;
            }
            if (bytes[scanner.position] !== 0x3A || ++this.nodeCount > FBX_MAX_NODES || scanner.position - start > 200) {
                this.isDamaged = true;
                scanner.skipLine();
                continue;
            }
            const node = { name: fbxGetText(bytes, start, scanner.position), values: [], children: [] };
            scanner.position++;
            this.readValues(node, depth);
            nodes.push(node);
        }
        return nodes;
    }

    readValues(node, depth) {
        const { scanner } = this, { bytes } = scanner;
        let numbers = null;
        for (;;) {
            scanner.skipSpaces();
            const byte = bytes[scanner.position];
            if (byte === undefined || byte === 10 || byte === 13 || byte === 0x3B || byte === 0x7D) {
                // Long lists continue after a comma, which can also be at the start of the next line. A list can also start on the line after its name.
                const position = scanner.position, next = byte === 10 || byte === 13 ? this.peek() : 0;
                if (next === 0x2C) {
                    scanner.position++;
                    this.peek();
                    continue;
                } else if (node.values.length === 0 && !numbers && ((next >= 0x30 && next <= 0x39) || next === 0x2D)) {
                    continue;
                }
                scanner.position = position;
                break;
            }
            if (byte === 0x2C) {
                scanner.position++;
                this.peek();
            } else if (byte === 0x7B) {
                scanner.position++;
                node.children = depth < FBX_MAX_DEPTH ? this.readList(depth + 1) : [];
                break;
            } else if (byte === 0x22) {
                const start = ++scanner.position;
                while (scanner.position < bytes.length && bytes[scanner.position] !== 0x22) {
                    scanner.position++;
                }
                node.values.push(decodeText(bytes.slice(start, scanner.position++)));
            } else if (byte === 0x2A) {
                // The size of a list, which is in a node with the name "a"
                scanner.word();
            } else if ((byte >= 0x30 && byte <= 0x39) || byte === 0x2D || byte === 0x2E || byte === 0x2B) {
                const value = scanner.number();
                if (node.values.length < 16 && !numbers) {
                    node.values.push(value);
                } else {
                    if (!numbers) {
                        numbers = new NumberList(Float64Array);
                        node.values.forEach((other) => numbers.push(Number(other)));
                    }
                    numbers.push(value);
                }
            } else {
                const start = scanner.position;
                while (scanner.position < bytes.length && bytes[scanner.position] > 32 && ![ 0x2C, 0x7B, 0x7D ].includes(bytes[scanner.position])) {
                    scanner.position++;
                }
                node.values.push(fbxGetText(bytes, start, scanner.position));
            }
        }
        if (numbers) {
            node.values = [ numbers.finish() ];
        }
        // The newer form of a list
        if (node.children.length === 1 && node.children[0].name === "a") {
            node.values = node.children[0].values;
            node.children = [];
        }
    }
}

function fbxGetText(bytes, start, end) {
    return String.fromCharCode.apply(null, bytes.subarray(start, Math.min(end, start + 1000))).trim();
}

function fbxFind(node, name) {
    return node && node.children.find((child) => child.name === name);
}

// Returns a list of numbers, which short lists of the text form have as separate values.
function fbxNumbers(node, name) {
    const child = fbxFind(node, name);
    return !child ? [] : ArrayBuffer.isView(child.values[0]) ? child.values[0] : child.values.filter((value) => typeof value === "number");
}

function addFbxNode(parent, { name, values, children }, depth) {
    const describe = (value) => ArrayBuffer.isView(value) ? value.length + (value instanceof Uint8Array ? " bytes" : " numbers") : typeof value === "string" ? value.substring(0, 200) : String(Number(value.toPrecision(8)));
    const node = parent.add(name, values.slice(0, 16).map(describe).join(", "));
    if (depth < 8) {
        addLimited(node, children.length, (i) => addFbxNode(node, children[i], depth + 1), FBX_MAX_LISTED);
    }
}

class FbxScene {
    constructor(reader, nodes) {
        this.reader = reader;
        this.nodes = nodes;
        // Objects by their number, or by their name in older files
        this.objects = new Map();
        this.parents = new Map();
        this.children = new Map();
        this.parts = [];
    }

    read(results) {
        const find = (name) => this.nodes.find((node) => node.name === name), objects = find("Objects"), connections = find("Connections"), header = find("FBXHeaderExtension"), counts = new Map();
        const creator = find("Creator") || fbxFind(header, "Creator"), time = fbxFind(header, "CreationTimeStamp"), getTime = (name) => (fbxNumbers(time, name)[0] || 0).toString().padStart(2, "0");
        if (creator) {
            results.add("Creator", creator.values[0]);
        }
        if (time) {
            results.add("Created", getTime("Year") + "-" + getTime("Month") + "-" + getTime("Day") + " " + getTime("Hour") + ":" + getTime("Minute") + ":" + getTime("Second"));
        }
        for (const node of objects ? objects.children : []) {
            const isNumbered = typeof node.values[0] === "number", key = node.values[0], kind = node.values[isNumbered ? 2 : 1];
            this.objects.set(key, { key, node, kind, type: node.name, name: String(node.values[isNumbered ? 1 : 0] || "").replace(/^.*::/, ""), properties: this.readProperties(node) });
            const label = node.name + (typeof kind === "string" && kind ? " (" + kind + ")" : "");
            counts.set(label, (counts.get(label) || 0) + 1);
        }
        const summary = results.add("Objects", String(this.objects.size));
        counts.forEach((count, name) => summary.add(name, count));
        for (const { values } of connections ? connections.children : []) {
            const [ , child, parent, property ] = values;
            if (!this.parents.has(child)) {
                this.parents.set(child, []);
            }
            if (!this.children.has(parent)) {
                this.children.set(parent, []);
            }
            this.parents.get(child).push(parent);
            this.children.get(parent).push({ key: child, property });
        }
        const settings = find("GlobalSettings") || fbxFind(objects, "GlobalSettings"), global = settings ? this.readProperties(settings) : new Map(), axis = (global.get("UpAxis") || [ 1 ])[0];
        if (settings) {
            results.add("Up axis", describeEnum(axis, [ "X", "Y", "Z" ]));
            const unit = global.get("UnitScaleFactor");
            if (unit && typeof unit[0] === "number") {
                results.add("Unit", Number(unit[0].toPrecision(6)) + " cm");
            }
        }
        this.addImages(results);
        for (const object of this.objects.values()) {
            if (this.parts.length > 5000) {
                break;
            }
            // In older files, the shape is a part of the model.
            const isGeometry = object.type === "Geometry" || (object.type === "Model" && fbxFind(object.node, "PolygonVertexIndex"));
            if (isGeometry && fbxFind(object.node, "Vertices")) {
                try {
                    this.addGeometry(object);
                } catch (e) {
                    this.reader.addWarning("A part of the model can't be shown: " + e.message);
                }
            }
        }
        if (this.parts.length > 0) {
            addModelSize(results, this.parts);
            this.reader.setContent({ type: "model", parts: this.parts, up: axis === 2 ? "z" : "y" });
        }
    }

    // Returns a map of names to lists of values.
    readProperties(node) {
        const list = fbxFind(node, "Properties70") || fbxFind(node, "Properties60"), result = new Map(), skip = list && list.name === "Properties70" ? 4 : 3;
        for (const { values } of list ? list.children : []) {
            result.set(values[0], values.slice(skip));
        }
        return result;
    }

    // Finds images inside the file.
    addImages(results) {
        const videos = Array.from(this.objects.values()).filter(({ type }) => type === "Video");
        if (videos.length === 0) {
            return;
        }
        const node = results.add("Images", String(videos.length));
        addLimited(node, videos.length, (i) => {
            const video = videos[i], content = fbxFind(video.node, "Content"), bytes = content && content.values[0], file = fbxFind(video.node, "RelativeFilename") || fbxFind(video.node, "Filename"), item = node.add(video.name || "Image", file ? file.values[0] : "");
            if (bytes instanceof Uint8Array && bytes.length > 0) {
                video.blob = addInnerPicture(item, "Image", this.reader, bytes.slice());
            }
        }, FBX_MAX_LISTED);
    }

    // Returns the matrix of a model with all of its parents.
    getWorldMatrix(object, depth = 0) {
        if (!object.matrix) {
            const parentKey = (this.parents.get(object.key) || []).find((key) => this.objects.has(key) && this.objects.get(key).type === "Model"), local = fbxMakeMatrix(object.properties);
            object.matrix = parentKey === undefined || depth > FBX_MAX_DEPTH ? local : multiplyMatrices(this.getWorldMatrix(this.objects.get(parentKey), depth + 1), local);
        }
        return object.matrix;
    }

    addGeometry(object) {
        const models = object.type === "Model" ? [ object ] : (this.parents.get(object.key) || []).map((key) => this.objects.get(key)).filter((parent) => parent && parent.type === "Model"), { node } = object;
        const vertices = fbxNumbers(node, "Vertices"), polygons = fbxNumbers(node, "PolygonVertexIndex"), vertexCount = Math.floor(vertices.length / 3), layers = {};
        for (const [ key, name, list, indexName, size ] of [ [ "normals", "LayerElementNormal", "Normals", "NormalsIndex", 3 ], [ "texture", "LayerElementUV", "UV", "UVIndex", 2 ], [ "colors", "LayerElementColor", "Colors", "ColorIndex", 4 ], [ "materials", "LayerElementMaterial", "Materials", "", 1 ] ]) {
            const layer = fbxFind(node, name);
            if (layer) {
                const values = fbxNumbers(layer, list), type = String((fbxFind(layer, "MappingInformationType") || { values: [] }).values[0]), indices = indexName && /^Index/.test(String((fbxFind(layer, "ReferenceInformationType") || { values: [] }).values[0])) ? fbxNumbers(layer, indexName) : null;
                if (values.length >= size) {
                    layers[key] = { values, size, indices, type };
                }
            }
        }
        // Each material is a separate part.
        const groups = new Map(), getGroup = (material) => {
            if (!groups.has(material)) {
                groups.set(material, { positions: new NumberList(Float32Array), normals: layers.normals && new NumberList(Float32Array), texture: layers.texture && new NumberList(Float32Array), colors: layers.colors && new NumberList(Uint8Array) });
            }
            return groups.get(material);
        };
        const read = (layer, corner, vertex, polygon, target, scale) => {
            const number = layer.type === "ByPolygonVertex" ? corner : /^ByVert/.test(layer.type) ? vertex : layer.type === "ByPolygon" ? polygon : 0, index = (layer.indices ? layer.indices[number] : number) * layer.size;
            for (let k = 0; k < layer.size; k++) {
                target.push((layer.values[index + k] || 0) * scale);
            }
        };
        const polygon = [];
        for (let i = 0, polygonIndex = 0; i < polygons.length; i++) {
            // A negative number marks the last corner.
            const isLast = polygons[i] < 0, vertex = isLast ? -polygons[i] - 1 : polygons[i];
            polygon.push({ corner: i, vertex });
            if (!isLast) {
                continue;
            }
            const { materials } = layers, material = materials ? materials.values[materials.type === "AllSame" ? 0 : polygonIndex] || 0 : 0;
            if (polygon.length > 2 && polygon.every((item) => item.vertex < vertexCount)) {
                const group = getGroup(material);
                for (let k = 2; k < polygon.length; k++) {
                    for (const { corner, vertex: v } of [ polygon[0], polygon[k - 1], polygon[k] ]) {
                        group.positions.push3(vertices[v * 3], vertices[v * 3 + 1], vertices[v * 3 + 2]);
                        if (group.normals) {
                            read(layers.normals, corner, v, polygonIndex, group.normals, 1);
                        }
                        if (group.texture) {
                            read(layers.texture, corner, v, polygonIndex, group.texture, 1);
                        }
                        if (group.colors) {
                            read(layers.colors, corner, v, polygonIndex, group.colors, 255);
                        }
                    }
                }
            }
            polygon.length = 0;
            polygonIndex++;
        }
        for (const model of models.length > 0 ? models : [ null ]) {
            const matrix = model ? multiplyMatrices(this.getWorldMatrix(model), fbxMakeMatrix(model.properties, "Geometric")) : IDENTITY_MATRIX, materials = model ? (this.children.get(model.key) || []).map(({ key }) => this.objects.get(key)).filter((item) => item && item.type === "Material") : [];
            groups.forEach((group, index) => {
                const part = { positions: transformModel(group.positions.finish(), matrix, false), normals: group.normals && transformModel(group.normals.finish(), matrix, true) }, material = materials[index] || materials[0];
                if (!part.normals) {
                    const indices = new Uint32Array(part.positions.length / 3).map((_, i) => i);
                    Object.assign(part, { indices });
                }
                if (material) {
                    this.applyMaterial(part, material, group.texture);
                }
                if (group.colors) {
                    part.colors = group.colors.finish();
                }
                this.parts.push(part);
            });
        }
    }

    applyMaterial(part, material, texturePositions) {
        const { properties } = material, color = properties.get("DiffuseColor") || properties.get("Diffuse"), factor = (properties.get("DiffuseFactor") || [ 1 ])[0], textures = (this.children.get(material.key) || []).filter(({ property }) => !property || /^Diffuse/.test(property)), blob = texturePositions && this.findTexture(textures);
        if (blob) {
            part.texture = blob;
            part.texturePositions = texturePositions.finish().slice();
            for (let i = 1; i < part.texturePositions.length; i += 2) {
                part.texturePositions[i] = 1 - part.texturePositions[i];
            }
            part.alphaMode = "mask";
        } else if (color && color.length >= 3) {
            // Materials whose texture is in another file are often black.
            const values = color.slice(0, 3).map((value) => Math.max(0, Math.min(1, value * factor)));
            part.color = Math.max(...values) > 0.02 ? values : undefined;
        }
    }

    findTexture(textures) {
        for (const { key } of textures) {
            const texture = this.objects.get(key), video = texture && (this.children.get(key) || []).map((child) => this.objects.get(child.key)).find((item) => item && item.blob);
            if (video) {
                return video.blob;
            }
        }
        return null;
    }
}

// Returns the matrix of a model, or of the additional move that only applies to its shape.
function fbxMakeMatrix(properties, prefix) {
    const get = (name, value) => {
        const list = properties.get(name);
        return list && list.length >= 3 && list.every((item) => typeof item === "number" || typeof item === "string") ? list.slice(0, 3).map(Number) : value;
    };
    const move = ([ x, y, z ], sign = 1) => [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x * sign, y * sign, z * sign, 1 ], zero = [ 0, 0, 0 ], one = [ 1, 1, 1 ];
    const rotate = (angles, order = "XYZ", isInverse = false) => {
        const axes = isInverse ? order.split("").reverse() : order.split("");
        return axes.reduce((result, axis) => {
            const i = "XYZ".indexOf(axis), angle = angles[i] * Math.PI / 180 * (isInverse ? -1 : 1), c = Math.cos(angle), s = Math.sin(angle);
            const matrix = i === 0 ? [ 1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1 ] : i === 1 ? [ c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1 ] : [ c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];
            return multiplyMatrices(matrix, result);
        }, IDENTITY_MATRIX);
    };
    const scale = ([ x, y, z ]) => [ x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1 ];
    if (prefix) {
        return [ move(get("GeometricTranslation", zero)), rotate(get("GeometricRotation", zero)), scale(get("GeometricScaling", one)) ].reduce(multiplyMatrices);
    }
    const order = FBX_ROTATION_ORDERS[(properties.get("RotationOrder") || [ 0 ])[0]] || "XYZ", rotationPivot = get("RotationPivot", zero), scalingPivot = get("ScalingPivot", zero);
    return [
        move(get("Lcl Translation", zero)), move(get("RotationOffset", zero)), move(rotationPivot), rotate(get("PreRotation", zero)), rotate(get("Lcl Rotation", zero), order), rotate(get("PostRotation", zero), "XYZ", true), move(rotationPivot, -1),
        move(get("ScalingOffset", zero)), move(scalingPivot), scale(get("Lcl Scaling", one)), move(scalingPivot, -1)
    ].reduce(multiplyMatrices);
}
