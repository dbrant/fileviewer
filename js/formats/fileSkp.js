/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 SketchUp models. There's no public description of this format, so this is based on what can be seen in files of
 versions 5 to 8. They are written with the serialization of the Microsoft Foundation Classes: a class is described when it
 first occurs, and objects and classes are numbered in the order of the file, so that others can refer to them.
 https://learn.microsoft.com/en-us/cpp/mfc/tn002-persistent-object-data-format

 The model and each component in it have the same structure: materials, layers, definitions of components, and then the
 edges, faces, and copies of components. Since version 2021, the header is followed by a ZIP archive.
 */

const SKP_HEADER = "\xFF\xFE\xFF\x0E" + Array.from("SketchUp Model", (c) => c + "\0").join("");
const SKP_ENTITY_NAMES = {
    CEdge: "Edges", CFace: "Faces", CComponentInstance: "Copies of components", CGroup: "Groups", CImage: "Pictures", CConstructionPoint: "Guide points", CConstructionLine: "Guide lines",
    CText: "Texts", CDimensionLinear: "Dimensions", CDimensionRadial: "Radius dimensions", CSectionPlane: "Section planes", CPolyline3d: "Polylines"
};
// Attributes have the type of the value in front of it.
const SKP_NO_VALUE = 0, SKP_BYTE = 2, SKP_SHORT = 3, SKP_INT = 4, SKP_FLOAT = 5, SKP_DOUBLE = 6, SKP_BOOLEAN = 7, SKP_COLOR = 8, SKP_TIME = 9, SKP_STRING = 10, SKP_LIST = 11, SKP_VECTOR = 17;
const SKP_MAX_LISTED = 500, SKP_MAX_DEPTH = 40, SKP_MAX_TRIANGLES = 4000000, SKP_MAX_VALUE_LENGTH = 200;
const SKP_FACE_COLOR = [ 1, 1, 1, 1 ], SKP_EDGE_COLOR = [ 0.15, 0.15, 0.15, 0.4 ];

function parseSkp(reader) {
    const results = new ResultNode("SKP structure");
    try {
        const file = new SkpReader(reader);
        file.readString();
        const version = file.readString().replace(/[{}]/g, "");
        results.add("Version", version);
        const archive = reader.indexOf("PK\x03\x04", file.position, file.position + 256);
        if (archive >= 0) {
            addInnerFile(results, reader, reader.bytesAt(archive, reader.length() - archive), "");
            return results;
        }
        results.add("ID", formatGuid(reader, file.position));
        file.position += 16;
        const title = file.readString();
        if (title) {
            results.add("Title", title);
        }
        results.add("Created", formatDate(file.readUint() * 1000));
        file.readVersions(results);
        const thumbnail = file.findPicture(file.position, 64);
        if (thumbnail) {
            file.position = thumbnail.end;
            const blob = addInnerPicture(results, "Thumbnail", reader, thumbnail.bytes);
            if (blob) {
                reader.setEmbeddedPreview(blob);
                reader.setFallbackContent(() => ({ type: "image", blob, note: "Thumbnail" }));
            }
        }
        let model = null;
        try {
            file.findModel();
            model = file.readComponent();
        } catch (e) {
            reader.addWarning("The 3D model of this file can't be read: " + e.message);
        }
        if (model) {
            addSkpModel(results, reader, model, file);
        } else {
            addSkpPictures(results, reader, file);
        }
    } catch (e) {
        reader.addWarning("Error while reading SKP: " + e);
    }
    return results;
}

class SkpReader {
    constructor(reader) {
        this.reader = reader;
        this.bytes = reader.bytesAt(0, reader.length());
        this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.length);
        this.position = 0;
        // Classes (as { name, version }) and objects by their number. The version map is the first of them.
        this.objects = [ null ];
        this.versions = new Map();
        this.depth = 0;
    }

    readByte() {
        return this.view.getUint8(this.position++);
    }

    readShort() {
        this.position += 2;
        return this.view.getUint16(this.position - 2, true);
    }

    readUint() {
        this.position += 4;
        return this.view.getUint32(this.position - 4, true);
    }

    readDouble() {
        this.position += 8;
        return this.view.getFloat64(this.position - 8, true);
    }

    readDoubles(count) {
        return Array.from({ length: count }, () => this.readDouble());
    }

    isString() {
        return this.bytes[this.position] === 0xFF && this.bytes[this.position + 1] === 0xFE && this.bytes[this.position + 2] === 0xFF;
    }

    readString() {
        if (!this.isString()) {
            throw new Error("There is no text at offset " + this.position + ".");
        }
        this.position += 3;
        let length = this.readByte();
        if (length === 0xFF) {
            length = this.readShort();
            length = length === 0xFFFF ? this.readUint() : length;
        }
        if (this.position + length * 2 > this.bytes.length) {
            throw new Error("Unexpected end of data.");
        }
        this.position += length * 2;
        return decodeString(this.bytes.subarray(this.position - length * 2, this.position), "utf-16le");
    }

    readClass() {
        const version = this.readShort(), length = this.readShort(), name = decodeString(this.bytes.subarray(this.position, this.position + length), "latin1");
        if (!/^C\w+$/.test(name) || name.length !== length) {
            throw new Error("There is an invalid class at offset " + this.position + ".");
        }
        this.position += length;
        const item = { name, version, isClass: true };
        this.objects.push(item);
        return item;
    }

    readVersions(results) {
        this.readShort();
        this.readClass();
        this.objects.push({});
        const node = results.add("Versions of the classes", "");
        while (this.position < this.bytes.length) {
            const name = this.readString();
            if (name === "End-Of-Version-Map") {
                break;
            }
            this.versions.set(name, this.readUint());
            node.add(name, this.versions.get(name));
        }
    }

    // Finds a picture that has its size in front of it, close after an offset.
    findPicture(start, range) {
        const { bytes, view } = this;
        for (let i = start; i < start + range && i + 20 < bytes.length; i++) {
            const isPicture = (bytes[i + 4] === 0x89 && bytes[i + 5] === 0x50 && bytes[i + 6] === 0x4E && bytes[i + 7] === 0x47) || (bytes[i + 4] === 0xFF && bytes[i + 5] === 0xD8 && bytes[i + 6] === 0xFF) || (bytes[i + 4] === 0x42 && bytes[i + 5] === 0x4D);
            if (isPicture) {
                const size = view.getUint32(i, true);
                if (size > 20 && i + 4 + size <= bytes.length) {
                    return { start: i, bytes: bytes.subarray(i + 4, i + 4 + size), end: i + 4 + size };
                }
            }
        }
        return null;
    }

    /*
     The model comes after various settings. These aren't read exactly, but it's necessary to count the objects in them.
     Stops at the number of materials, or at the number of layers if there are no materials.
     */
    findModel() {
        // The picture that was already read
        this.objects.push({ name: "CDib", version: this.versions.get("CDib"), isClass: true }, {});
        const { bytes, view } = this;
        while (this.position + 16 < bytes.length) {
            const start = this.position, tag = view.getUint16(start, true);
            if (this.isString()) {
                this.readString();
            } else if (tag === 0xFFFF && bytes[start + 5] === 0 && bytes[start + 6] === 0x43 && bytes[start + 4] > 3 && bytes[start + 4] < 64) {
                const name = decodeString(bytes.subarray(start + 6, start + 6 + bytes[start + 4]), "latin1");
                if (name === "CMaterial" || name === "CLayer") {
                    this.position = start - (name === "CLayer" ? 12 : 4);
                    return;
                }
                this.position += 2;
                this.readClass();
                this.objects.push({});
            } else if (tag > 0x8000 && this.objects[tag & 0x7FFF] && this.objects[tag & 0x7FFF].isClass && (this.objects[tag & 0x7FFF].name === "CDib" ? this.findPicture(start + 6, 1) : view.getUint16(start + 2, true) === 0)) {
                this.objects.push({});
                this.position += 2;
            } else {
                const picture = this.findPicture(start, 1);
                this.position = picture ? picture.end : start + 1;
            }
        }
        throw new Error("Its start wasn't found.");
    }

    // Reads an object, or a reference to one. Returns null if there is none.
    readObject() {
        const start = this.position, short = this.readShort();
        let isClass = short >= 0x8000, number = short & 0x7FFF, item;
        if (short === 0) {
            return null;
        }
        if (short === 0xFFFF) {
            item = this.readClass();
        } else {
            if (short === 0x7FFF) {
                const long = this.readUint();
                isClass = long >= 0x80000000;
                number = long % 0x80000000;
            }
            item = this.objects[number];
            if (!item || Boolean(item.isClass) !== isClass) {
                throw new Error("There is an invalid reference at offset " + start + ".");
            }
            if (!isClass) {
                return item;
            }
        }
        const read = SKP_CLASSES[item.name], result = { type: item.name };
        if (!read) {
            throw new Error("There is an unknown type of object: " + item.name + ".");
        }
        if (++this.depth > SKP_MAX_DEPTH) {
            throw new Error("There are too many levels.");
        }
        this.objects.push(result);
        read(this, result, item.version);
        this.depth--;
        return result;
    }

    readObjects(count) {
        const list = [];
        for (let i = 0; i < count; i++) {
            list.push(this.readObject());
        }
        return list;
    }

    readList() {
        const list = [];
        for (let item = this.readObject(); item; item = this.readObject()) {
            list.push(item);
        }
        return list;
    }

    // The part that all visible objects have
    readElement(item) {
        item.attributes = this.readObject();
        item.material = this.readObject();
        item.isHidden = this.readByte() === 1;
        this.position += 2;
        // These two are only used for edges.
        item.isSoft = this.readByte() === 1;
        item.isSmooth = this.readByte() === 1;
        this.position++;
        item.layer = this.readObject();
    }

    readComponent() {
        const materials = this.readObjects(this.readUint());
        this.position += 4;
        const layers = this.readObjects(this.readUint());
        this.readObject();
        const definitions = this.readObjects(this.readUint()), entities = this.readObjects(this.readUint());
        return { materials, layers, definitions, entities };
    }

    readMaterial(item) {
        item.attributes = this.readObject();
        item.name = this.readString();
        item.kind = this.readByte();
    }

    readValue(depth = 0) {
        const type = this.readByte();
        switch (type) {
            case SKP_NO_VALUE:
                return "";
            case SKP_BYTE:
                return this.readByte();
            case SKP_SHORT:
                return this.readShort();
            case SKP_INT:
                return this.readUint() | 0;
            case SKP_FLOAT:
                this.position += 4;
                return Number(this.view.getFloat32(this.position - 4, true).toPrecision(7));
            case SKP_DOUBLE:
                return this.readDouble();
            case SKP_BOOLEAN:
                return this.readByte() ? "Yes" : "No";
            case SKP_COLOR:
                return toHex(this.readUint(), 8);
            case SKP_TIME:
                return formatDate(this.readUint() * 1000);
            case SKP_STRING:
                return this.readString();
            case SKP_LIST:
                if (depth < SKP_MAX_DEPTH) {
                    const count = this.readUint(), list = [];
                    for (let i = 0; i < count; i++) {
                        list.push(this.readValue(depth + 1));
                    }
                    return list.join(", ");
                }
                break;
            case SKP_VECTOR:
                return this.readDoubles(3).join(", ");
        }
        throw new Error("There is an unknown type of attribute at offset " + this.position + ".");
    }
}

// Each function reads an object of a class.
const SKP_CLASSES = {
    CAttributeContainer(file, item) {
        item.attributes = file.readObject();
        item.list = file.readList();
    },

    CAttributeNamed(file, item, version) {
        item.attributes = file.readObject();
        file.position += 4;
        item.name = file.readString();
        item.values = [];
        for (let name = file.readString(); name; name = file.readString()) {
            item.values.push([ name, file.readValue() ]);
        }
        file.position += version > 0 ? 4 : 0;
    },

    CDib(file, item, version) {
        const type = file.readUint(), size = file.readUint();
        if (file.position + size > file.bytes.length) {
            throw new Error("Unexpected end of data.");
        }
        item.bytes = file.bytes.subarray(file.position, file.position + size);
        // JPEG also has its quality.
        file.position += size + (version > 2 && type === 1 ? 4 : 0);
    },

    CMaterial(file, item) {
        item.attributes = file.readObject();
        item.name = file.readString();
        if (file.readByte() !== 0) {
            if (file.versions.get("CTexture") > 4) {
                file.readObject();
                item.picture = file.readObject();
            } else {
                file.position++;
                item.picture = {};
                SKP_CLASSES.CDib(file, item.picture, 2);
            }
            item.textureSize = file.readDoubles(2);
            item.fileName = file.readString();
            file.position += 4;
        }
        file.position++;
        item.color = [ file.readByte(), file.readByte(), file.readByte(), 255 ];
        file.position++;
        file.readString();
        file.position += 8;
        const opacity = file.readDouble();
        if (file.readByte() && opacity >= 0 && opacity < 1) {
            item.color[3] = Math.round(opacity * 255);
        }
    },

    CLayer(file, item) {
        item.attributes = file.readObject();
        item.name = file.readString();
        item.isHidden = file.readByte() !== 0;
        item.material = {};
        SKP_CLASSES.CMaterial(file, item.material);
        file.position += 4;
    },

    CVertex(file, item) {
        item.attributes = file.readObject();
        item.point = file.readDoubles(3);
    },

    CEdge(file, item) {
        file.readElement(item);

        item.start = file.readObject();
        item.end = file.readObject();
        item.curve = file.readObject();
    },

    CCurve(file, item) {
        item.attributes = file.readObject();
        file.position += 5;
    },

    CArcCurve(file, item) {
        SKP_CLASSES.CCurve(file, item);
        file.position += 14 * 8;
    },

    CFace(file, item) {
        file.readElement(item);
        item.plane = file.readDoubles(4);
        item.loops = file.readObjects(file.readUint());
        item.backMaterial = file.readObject();
    },

    CLoop(file, item) {
        item.attributes = file.readObject();
        file.position += 2;
        item.uses = file.readList();
    },

    CEdgeUse(file, item) {
        item.attributes = file.readObject();
        item.edge = file.readObject();
        item.isReversed = file.readByte() === 1;
        item.loop = file.readObject();
    },

    // Matrixes for the front and back, each followed by a vector for projected pictures
    CFaceTextureCoords(file, item) {
        item.attributes = file.readObject();
        file.position += 4;
        item.front = file.readDoubles(9);
        file.position += 24;
        item.back = file.readDoubles(9);
        file.position += 24;
        // Points that hold the picture in place
        for (let i = 0; i < 2; i++) {
            const count = file.readUint();
            file.position += count * 32;
        }
        file.position += 8;
    },

    CComponentDefinition(file, item) {
        file.readElement(item);
        file.position += 2;
        Object.assign(item, file.readComponent());
        file.readObjects(file.readUint());
        file.position += 2;
        item.id = file.bytes.subarray(file.position, file.position + 16);
        file.position += 16;
        item.name = file.readString();
        item.description = file.readString();
        item.fileName = file.readString();

        // The time it was loaded, and how copies behave
        file.position += file.versions.get("CComponentBehavior") > 4 ? 46 : 42;
        item.thumbnail = file.readObject();
    },

    CRelationship(file, item) {
        item.attributes = file.readObject();
        file.readObjects(2);
    },

    CComponentInstance(file, item) {
        file.readElement(item);
        item.definition = file.readObject();
        // This is stored row by row, and everything has to be divided by the last number.
        const values = file.readDoubles(13), m = values.map((value) => value / (values[12] || 1));
        item.matrix = [ m[0], m[3], m[6], 0, m[1], m[4], m[7], 0, m[2], m[5], m[8], 0, m[9], m[10], m[11], 1 ];
        item.name = file.readString();
    },

    CConstructionPoint(file, item) {
        file.readElement(item);
        file.position += 6 * 8 + 1;
    },

    CCamera(file, item, version) {
        while (!file.isString()) {
            file.readByte();
        }
        file.readString();
        file.position += version > 4 ? 33 : 8;
    },

    CThumbnail(file, item) {
        item.attributes = file.readObject();
        file.readObject();
        const picture = file.readObject();
        item.picture = picture ? picture.bytes : null;
    }
};
SKP_CLASSES.CGroup = SKP_CLASSES.CImage = SKP_CLASSES.CComponentInstance;

function addSkpAttributes(node, container) {
    const lists = container && container.list ? container.list.filter(({ values }) => values && values.length > 0) : [];
    lists.forEach(({ name, values }) => {
        const child = node.add("Attributes", name);
        values.forEach(([ key, value ]) => child.add(key, String(value).substring(0, SKP_MAX_VALUE_LENGTH)));
    });
}

function addSkpContents(node, entities) {
    Object.entries(SKP_ENTITY_NAMES).forEach(([ type, name ]) => {
        const count = entities.filter((item) => item && item.type === type).length;
        if (count > 0) {
            node.add(name, count);
        }
    });
}

function addSkpModel(results, reader, model) {
    const { materials, layers, definitions, entities } = model;
    addSkpContents(results.add("Model", ""), entities);
    const materialList = results.add("Materials", materials.length);
    addLimited(materialList, materials.length, (i) => {
        const { name, color, picture, textureSize, fileName, attributes } = materials[i], node = materialList.add(name, picture ? "Picture" : "Color");
        node.add("Color", "#" + color.slice(0, 3).map((c) => toHex(c, 2).substring(2)).join(""));
        if (color[3] < 255) {
            node.add("Opacity", Math.round(color[3] / 2.55) + "%");
        }
        if (picture) {
            materials[i].blob = addInnerPicture(node, "Picture", reader, picture.bytes);
            node.add("File", fileName);
            node.add("Size", textureSize.map((value) => Number(value.toPrecision(6))).join(" x ") + " inches");
        }
        addSkpAttributes(node, attributes);
    }, SKP_MAX_LISTED);
    const layerList = results.add("Layers", layers.length);
    layers.forEach(({ name, isHidden }) => layerList.add(name, isHidden ? "Hidden" : "Visible"));
    const definitionList = results.add("Components", definitions.length);
    addLimited(definitionList, definitions.length, (i) => {
        const { name, description, fileName, entities: list, attributes, thumbnail } = definitions[i], node = definitionList.add(name || "Without a name", description);
        if (fileName) {
            node.add("File", fileName);
        }
        addSkpContents(node, list);
        addSkpAttributes(node, attributes);
        if (thumbnail && thumbnail.picture) {
            addInnerPicture(node, "Thumbnail", reader, thumbnail.picture);
        }
    }, SKP_MAX_LISTED);

    const scene = new SkpScene();
    scene.add(entities, IDENTITY_MATRIX, null, 0);
    const parts = scene.getParts();
    if (parts.length > 0) {
        if (scene.isIncomplete) {
            reader.addWarning("Only a part of this model is shown, because it's very large.");
        }
        addModelSize(results, parts);
        reader.setContent({ type: "model", parts, up: "z" });
    }
}

// Lists all pictures of a file whose model can't be read.
function addSkpPictures(results, reader, file) {
    const node = results.add("Pictures", "");
    let position = file.position, count = 0;
    for (let picture = file.findPicture(position, Infinity); picture; picture = file.findPicture(position, Infinity)) {
        if (++count <= SKP_MAX_LISTED) {
            addInnerPicture(node, String(count), reader, picture.bytes);
        }
        position = picture.end;
    }
    node.value = count;
}

class SkpScene {
    constructor() {
        this.groups = new Map();
        this.lines = new NumberList(Float32Array);
        this.meshes = new Map();
        this.triangleCount = 0;
        this.isIncomplete = false;
    }

    // Faces without a material get that of the component they are in.
    add(entities, matrix, material, depth) {
        if (!this.meshes.has(entities)) {
            this.meshes.set(entities, this.makeMeshes(entities));
        }
        const { faces, lines } = this.meshes.get(entities);
        // Normals need the inverse of the matrix, or anything that is proportional to it.
        const [ a, b, c, , d, e, f, , g, h, i ] = matrix, normalMatrix = [ e * i - f * h, f * g - d * i, d * h - e * g, 0, c * h - b * i, a * i - c * g, b * g - a * h, 0, b * f - c * e, c * d - a * f, a * e - b * d, 0, 0, 0, 0, 1 ];
        faces.forEach((mesh, own) => {
            const used = own || material, count = mesh.positions.length / 9;
            if (this.triangleCount + count > SKP_MAX_TRIANGLES) {
                this.isIncomplete = true;
                return;
            }
            this.triangleCount += count;
            if (!this.groups.has(used)) {
                this.groups.set(used, { positions: new NumberList(Float32Array), normals: new NumberList(Float32Array), texturePositions: new NumberList(Float32Array) });
            }
            const group = this.groups.get(used), [ width, height ] = used && used.picture ? used.textureSize : [ 1, 1 ];
            const positions = transformModel(mesh.positions, matrix, false), normals = transformModel(mesh.normals, normalMatrix, true);
            for (let k = 0; k < positions.length; k += 3) {
                group.positions.push3(positions[k], positions[k + 1], positions[k + 2]);
                const length = Math.hypot(normals[k], normals[k + 1], normals[k + 2]) || 1;
                group.normals.push3(normals[k] / length, normals[k + 1] / length, normals[k + 2] / length);
                group.texturePositions.push(mesh.texturePositions[k / 3 * 2] / width);
                group.texturePositions.push(1 - mesh.texturePositions[k / 3 * 2 + 1] / height);
            }
        });
        const moved = transformModel(lines, matrix, false);
        for (let k = 0; k < moved.length && this.lines.length < SKP_MAX_TRIANGLES * 3; k += 3) {
            this.lines.push3(moved[k], moved[k + 1], moved[k + 2]);
        }
        entities.forEach((item) => {
            if (item && item.definition && item.definition.entities && this.isVisible(item) && depth < SKP_MAX_DEPTH && !this.isIncomplete) {
                this.add(item.definition.entities, multiplyMatrices(matrix, item.matrix), item.material || material, depth + 1);
            }
        });
    }

    isVisible({ isHidden, layer }) {
        return !isHidden && !(layer && layer.isHidden);
    }

    // Returns the triangles of each material, and lines for the edges.
    makeMeshes(entities) {
        const faces = new Map(), lines = new NumberList(Float32Array), visible = entities.filter((item) => item && item.type === "CFace" && item.loops.length > 0 && this.isVisible(item));
        // Normals of the faces that meet smoothly at a vertex
        const smoothNormals = new Map();
        const getCorners = ({ uses }) => uses.filter(({ edge }) => edge && edge.start && edge.end).map(({ edge, isReversed }) => ({ edge, vertex: isReversed ? edge.end : edge.start }));
        visible.forEach((face) => {
            face.corners = face.loops.filter((loop) => loop && loop.uses).map(getCorners).filter((corners) => corners.length > 2);
            face.corners.forEach((corners) => corners.forEach((corner, i) => {
                corner.isSmooth = corner.edge.isSmooth || corners[(i + corners.length - 1) % corners.length].edge.isSmooth;
                if (corner.isSmooth) {
                    smoothNormals.set(corner.vertex, (smoothNormals.get(corner.vertex) || []).concat([ face.plane ]));
                }
            }));
        });
        visible.filter(({ corners }) => corners.length > 0).forEach((face) => {
            const [ nx, ny, nz ] = face.plane, corners = [].concat(...face.corners), project = makeSkpProjection(face.plane);
            const coordinates = face.attributes && face.attributes.list ? face.attributes.list.find(({ type }) => type === "CFaceTextureCoords") : null, isFront = Boolean(face.material) || !face.backMaterial;
            const toTexture = coordinates ? invertSkpMatrix(isFront ? coordinates.front : coordinates.back) : null, flat = corners.map(({ vertex }) => project(vertex.point)), material = face.material || face.backMaterial;
            if (!faces.has(material)) {
                faces.set(material, { positions: new NumberList(Float32Array), normals: new NumberList(Float32Array), texturePositions: new NumberList(Float32Array) });
            }
            const mesh = faces.get(material);
            triangulatePolygon(face.corners.map((list) => list.map(({ vertex }) => project(vertex.point)))).forEach((index) => {
                const { vertex, isSmooth } = corners[index];
                let normal = [ nx, ny, nz ];
                if (isSmooth) {
                    normal = [ 0, 0, 0 ];
                    smoothNormals.get(vertex).forEach((other) => {
                        if (nx * other[0] + ny * other[1] + nz * other[2] > 0) {
                            normal = normal.map((value, k) => value + other[k]);
                        }
                    });
                }
                mesh.positions.push3(...vertex.point);
                mesh.normals.push3(...normal);
                let [ u, v ] = flat[index];
                if (toTexture) {
                    const m = toTexture, w = u * m[2] + v * m[5] + m[8] || 1;
                    [ u, v ] = [ (u * m[0] + v * m[3] + m[6]) / w, (u * m[1] + v * m[4] + m[7]) / w ];
                }
                mesh.texturePositions.push(u);
                mesh.texturePositions.push(v);
            });
        });
        entities.forEach((item) => {
            if (item && item.type === "CEdge" && !item.isSoft && this.isVisible(item) && item.start && item.end) {
                lines.push3(...item.start.point);
                lines.push3(...item.end.point);
            }
        });
        faces.forEach((mesh) => ["positions", "normals", "texturePositions"].forEach((name) => { mesh[name] = mesh[name].finish(); }));
        return { faces, lines: lines.finish() };
    }

    getParts() {
        const parts = [];
        this.groups.forEach((group, material) => {
            const color = material ? material.color.map((c) => c / 255) : SKP_FACE_COLOR, part = { positions: group.positions.finish(), normals: group.normals.finish(), color };
            if (material && material.blob) {
                part.texturePositions = group.texturePositions.finish();
                part.texture = material.blob;
                part.color = [ 1, 1, 1, color[3] ];
            }
            parts.push(part);
        });
        if (this.lines.length > 0) {
            parts.push({ positions: this.lines.finish(), color: SKP_EDGE_COLOR, mode: "lines" });
        }
        return parts;
    }
}

// Returns a function that gives the position of a point on the plane of a face, relative to the default axes of that plane.
function makeSkpProjection([ x, y, z ]) {
    const isLevel = Math.abs(x) < 1 / 64 && Math.abs(y) < 1 / 64;
    let first = isLevel ? [ z, 0, -x ] : [ -y, x, 0 ];
    const length = Math.hypot(...first) || 1;
    first = first.map((value) => value / length);
    const second = [ y * first[2] - z * first[1], z * first[0] - x * first[2], x * first[1] - y * first[0] ];
    return (p) => [ p[0] * first[0] + p[1] * first[1] + p[2] * first[2], p[0] * second[0] + p[1] * second[1] + p[2] * second[2] ];
}

function invertSkpMatrix([ a, b, c, d, e, f, g, h, i ]) {
    const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    return determinant ? [ e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d ].map((value) => value / determinant) : null;
}
