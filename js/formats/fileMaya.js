/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Scenes of Autodesk Maya. The text form (MA) consists of commands that create nodes and set their attributes. The binary
 form (MB) has the same nodes and attributes in chunks like those of IFF files, and isn't documented. Its meshes have a
 list of coordinates, a list of edges with two vertices each, and a list with the edges of all faces, where bit 31 is for
 edges that go backwards, and bits 29 and 30 are for the last edge of a face.
 */

const MAYA_NODE_TYPES = {
    XFRM: "transform", DMSH: "mesh", DCAM: "camera", JOIN: "joint", NSRF: "nurbsSurface", NCRV: "nurbsCurve", SHAD: "shadingEngine", DMTI: "materialInfo", SCRP: "script", RLLK: "lightLinker", DPLM: "displayLayerManager", DSPL: "displayLayer",
    RNLM: "renderLayerManager", RNDL: "renderLayer", RLAM: "lambert", RPHO: "phong", RBLN: "blinn", RTFT: "file", RPL2: "place2dTexture", DIRL: "directionalLight", PSPH: "polySphere", HSYS: "hairSystem", BRSH: "brush", GPID: "groupId"
};
const MAYA_HEADER_FIELDS = { VERS: "Version", UVER: "UI version", MADE: "Created", CHNG: "Modified", LUNI: "Unit of length", TUNI: "Unit of time", AUNI: "Unit of angles" };
const MAYA_TRANSFORMS = new Set([ "transform", "joint" ]), MAYA_ROTATION_ORDERS = [ "XYZ", "YZX", "ZXY", "XZY", "YXZ", "ZYX" ];
const MAYA_VECTORS = new Set([ "t", "r", "s", "rp", "sp", "rpt", "spt", "jo", "ra" ]), MAYA_FLAGS = new Set([ "v", "io", "ro" ]);
const MAYA_MAX_DEPTH = 100, MAYA_MAX_LISTED = 300, MAYA_MAX_PARTS = 5000, MAYA_SURFACE_STEPS = 6;

function parseMaya(reader) {
    const results = new ResultNode("Maya structure");
    try {
        const isText = reader.matches(0, "//"), scene = new MayaScene(reader);
        results.add("Type", isText ? "Text" : "Binary");
        if (isText) {
            new MayaTextReader(reader, scene).read(results);
        } else {
            new MayaBinaryReader(reader, scene).read(results);
        }
        scene.addStructure(results);
        const parts = scene.getParts();
        if (parts.length > 0) {
            addModelSize(results, parts);
            reader.setContent({ type: "model", parts, up: scene.up });
        }
    } catch (e) {
        reader.addWarning("Error while reading Maya scene: " + e);
    }
    return results;
}

class MayaScene {
    constructor(reader) {
        this.reader = reader;
        this.nodes = [];
        this.names = new Map();
        this.connectionCount = 0;
        this.up = "y";
    }

    createNode(type, name, parentName) {
        const parent = parentName ? this.findNode(parentName) : null, node = { type, name, parent, path: (parent ? parent.path : "") + "|" + name, attributes: {}, children: [], mesh: null, surface: null };
        this.nodes.push(node);
        if (parent) {
            parent.children.push(node);
        }
        if (!this.names.has(name)) {
            this.names.set(name, []);
        }
        this.names.get(name).push(node);
        return node;
    }

    // Finds a node by its name, which can have the names of its parents in front.
    findNode(name) {
        const list = this.names.get(name.replace(/^.*\|/, "")) || [], path = name[0] === "|" ? name : "|" + name;
        return list.find((node) => name[0] === "|" ? node.path === path : node.path.endsWith(path)) || list[list.length - 1] || null;
    }

    getMesh(node) {
        node.mesh = node.mesh || { positions: new NumberList(Float32Array), edges: new NumberList(Uint32Array), corners: new NumberList(Uint32Array), counts: new NumberList(Uint32Array), offsets: new Map() };
        return node.mesh;
    }

    addStructure(results) {
        const counts = new Map(), types = results.add("Types of nodes", ""), list = results.add("Nodes", String(this.nodes.length)), roots = this.nodes.filter(({ parent }) => !parent);
        this.nodes.forEach(({ type }) => counts.set(type, (counts.get(type) || 0) + 1));
        Array.from(counts).sort((a, b) => b[1] - a[1]).forEach(([ type, count ]) => types.add(type, count));
        if (this.connectionCount > 0) {
            results.add("Connections", formatNumber(this.connectionCount));
        }
        const add = (parent, node, depth) => {
            const item = parent.add(node.name, node.type);
            [ [ "t", "Location" ], [ "r", "Rotation" ], [ "s", "Scale" ] ].filter(([ key ]) => node.attributes[key]).forEach(([ key, name ]) => item.add(name, node.attributes[key].map((value) => Number(value.toPrecision(6))).join(", ")));
            if (node.mesh) {
                item.add("Vertices", formatNumber(node.mesh.positions.length / 3));
                item.add("Faces", formatNumber(node.mesh.counts.length));
            }
            if (depth < MAYA_MAX_DEPTH) {
                addLimited(item, node.children.length, (i) => add(item, node.children[i], depth + 1), MAYA_MAX_LISTED);
            }
        };
        addLimited(list, roots.length, (i) => add(list, roots[i], 0), MAYA_MAX_LISTED * 4);
    }

    getMatrix(node, depth = 0) {
        // The place of joints that depend on other nodes isn't stored, except for the one in the original pose, relative to the scene.
        if (!node.matrix && node.attributes.bps && !node.attributes.t) {
            node.matrix = node.attributes.bps;
        }
        if (!node.matrix) {
            const { attributes } = node, zero = [ 0, 0, 0 ], get = (name) => attributes[name] || zero, move = ([ x, y, z ], sign = 1) => makeModelMatrix([ x * sign, y * sign, z * sign ]);
            const rotate = (angles, order = "XYZ") => order.split("").reduce((matrix, axis) => {
                const i = "XYZ".indexOf(axis), angle = angles[i] * Math.PI / 360, axes = [ 0, 0, 0 ];
                axes[i] = Math.sin(angle);
                return multiplyMatrices(makeModelMatrix(undefined, axes.concat(Math.cos(angle))), matrix);
            }, IDENTITY_MATRIX);
            const local = [
                move(get("t")), move(get("rpt")), move(get("rp")), rotate(get("jo")), rotate(get("r"), MAYA_ROTATION_ORDERS[attributes.ro]), rotate(get("ra")), move(get("rp"), -1), move(get("spt")), move(get("sp")), makeModelMatrix(undefined, undefined, attributes.s), move(get("sp"), -1)
            ].reduce(multiplyMatrices);
            node.matrix = node.parent && depth < MAYA_MAX_DEPTH ? multiplyMatrices(this.getMatrix(node.parent, depth + 1), local) : local;
        }
        return node.matrix;
    }

    getParts() {
        const isVisible = (node) => {
            for (let item = node, i = 0; item && i < MAYA_MAX_DEPTH; item = item.parent, i++) {
                if (item.attributes.v === 0) {
                    return false;
                }
            }
            return true;
        };
        // If only the mesh from before a deformation is stored, it is in another node with the same parent.
        this.nodes.filter((node) => node.type === "mesh" && !node.mesh && node.attributes.io !== 1 && node.parent).forEach((node) => {
            const original = node.parent.children.filter((other) => other.mesh && other.attributes.io === 1).pop();
            node.mesh = original ? original.mesh : null;
        });
        const shapes = this.nodes.filter((node) => (node.mesh || node.surface) && node.attributes.io !== 1), visible = shapes.filter(isVisible), parts = [];
        for (const node of (visible.length > 0 ? visible : shapes).slice(0, MAYA_MAX_PARTS)) {
            const part = node.surface ? makeMayaSurface(node.surface) : this.makeMesh(node.mesh);
            if (part) {
                const matrix = this.getMatrix(node);
                parts.push({ positions: transformModel(part.positions, matrix, false), normals: transformModel(part.normals, matrix, true) });
            }
        }
        return parts;
    }

    // Edges are numbers of edges, plus 0x80000000 for those that go backwards.
    makeMesh({ positions: list, edges, corners, counts, offsets }) {
        const positions = list.finish().slice(), vertexCount = Math.floor(positions.length / 3), edgeCount = edges.length / 2, indices = new NumberList(Uint32Array);
        offsets.forEach((offset, vertex) => {
            for (let k = 0; k < 3 && vertex < vertexCount; k++) {
                positions[vertex * 3 + k] += offset[k];
            }
        });
        for (let i = 0, start = 0; i < counts.length; start += counts.data[i++]) {
            const polygon = Array.from(corners.data.subarray(start, start + counts.data[i]), (corner) => {
                const edge = corner & 0x7FFFFFFF;
                return edge < edgeCount ? edges.data[edge * 2 + (corner >>> 31)] : Infinity;
            });
            if (polygon.every((vertex) => vertex < vertexCount)) {
                addPolygon(indices, polygon);
            }
        }
        return indices.length > 0 ? smoothModel(positions, indices.finish()) : null;
    }
}

// Reads the commands of the text form.
class MayaTextReader {
    constructor(reader, scene) {
        this.scanner = new TextScanner(reader.bytesAt(0, reader.length()));
        this.scene = scene;
        this.node = null;
    }

    read(results) {
        const { scanner, scene } = this, header = results.add("Header", ""), plugins = [];
        header.add("Version", scanner.line().replace(/^\/\/\s*/, ""));
        for (let words = this.readCommand(); words; words = this.readCommand()) {
            switch (words[0]) {
                case "createNode": {
                    const getOption = (name) => words.includes(name) ? String(words[words.indexOf(name) + 1]) : "";
                    this.node = scene.createNode(String(words[1]), getOption("-n") || String(words[1]), getOption("-p"));
                    break;
                }
                case "setAttr":
                    if (this.node) {
                        this.setAttribute(this.node, words);
                    }
                    break;
                case "select":
                    this.node = null;
                    break;
                case "connectAttr":
                    scene.connectionCount++;
                    break;
                case "fileInfo":
                    header.add(String(words[1]), String(words[2]).trim());
                    break;
                case "currentUnit":
                    header.add("Units", words.slice(1).filter((word) => !/^-/.test(word)).join(", "));
                    break;
                case "requires":
                    plugins.push(words.slice(1).filter((word) => !/^-/.test(word)).join(" "));
                    break;
                case "file":
                    header.add("Other file", String(words[words.length - 1]));
                    break;
            }
        }
        if (plugins.length > 0) {
            header.add("Requires", plugins.join(", "));
        }
    }

    // Returns the words and numbers up to the next semicolon, or null at the end.
    readCommand() {
        const { scanner } = this, { bytes } = scanner, words = [];
        for (;;) {
            scanner.skipWhiteSpace();
            const byte = bytes[scanner.position];
            if (byte === undefined) {
                return words.length > 0 ? words : null;
            } else if (byte === 0x3B) {
                scanner.position++;
                if (words.length > 0) {
                    return words;
                }
            } else if (byte === 0x2F && bytes[scanner.position + 1] === 0x2F) {
                scanner.skipLine();
            } else if (byte === 0x22) {
                const start = ++scanner.position;
                while (scanner.position < bytes.length && bytes[scanner.position] !== 0x22) {
                    scanner.position += bytes[scanner.position] === 0x5C ? 2 : 1;
                }
                words.push(decodeText(bytes.slice(start, scanner.position++)).replace(/\\n/g, "\n").replace(/\\(.)/g, "$1"));
            } else if ((byte >= 0x30 && byte <= 0x39) || ((byte === 0x2D || byte === 0x2E) && bytes[scanner.position + 1] >= 0x2E && bytes[scanner.position + 1] <= 0x39)) {
                words.push(scanner.number());
            } else {
                const start = scanner.position;
                while (scanner.position < bytes.length && bytes[scanner.position] > 32 && bytes[scanner.position] !== 0x3B && bytes[scanner.position] !== 0x22) {
                    scanner.position++;
                }
                words.push(String.fromCharCode.apply(null, bytes.subarray(start, Math.min(scanner.position, start + 1000))));
            }
        }
    }

    setAttribute(node, words) {
        const index = words.findIndex((word) => typeof word === "string" && word[0] === "."), match = index < 0 ? null : /^\.(\w+)(?:\[(\d+)(?::(\d+))?\])?$/.exec(words[index]);
        if (!match) {
            return;
        }
        const name = match[1], start = Number(match[2] || 0), values = words[index + 1] === "-type" ? words.slice(index + 3) : words.slice(index + 1), numbers = values.filter((value) => typeof value === "number");
        if (MAYA_VECTORS.has(name) && numbers.length === 3) {
            node.attributes[name] = numbers;
        } else if (name === "bps" && numbers.length === 16) {
            node.attributes.bps = numbers;
        } else if (MAYA_FLAGS.has(name) && values.length === 1) {
            node.attributes[name] = values[0] === "no" ? 0 : values[0] === "yes" ? 1 : values[0];
        } else if (node.type === "nurbsSurface" && name === "cc" && values.length > 20) {
            node.surface = readMayaSurface(values);
        } else if (node.type === "mesh") {
            const mesh = this.scene.getMesh(node);
            if (name === "vt") {
                numbers.forEach((value) => mesh.positions.push(value));
            } else if (name === "ed") {
                // The third number tells whether the edge is smooth.
                for (let i = 0; i + 2 < numbers.length; i += 3) {
                    mesh.edges.push(numbers[i]);
                    mesh.edges.push(numbers[i + 1]);
                }
            } else if (name === "pt") {
                for (let i = 0; i + 2 < numbers.length; i += 3) {
                    mesh.offsets.set(start + i / 3, numbers.slice(i, i + 3));
                }
            } else if (name === "fc") {
                for (let i = 0; i < values.length; i++) {
                    if (values[i] === "f") {
                        const count = values[++i];
                        for (let k = 0; k < count; k++) {
                            const edge = values[++i];
                            mesh.corners.push(edge < 0 ? (-edge - 1 | 0x80000000) >>> 0 : edge);
                        }
                        mesh.counts.push(count);
                    }
                }
            }
        }
    }
}

class MayaBinaryReader {
    constructor(reader, scene) {
        this.reader = reader;
        this.scene = scene;
        // Since version 2014, files can have sizes with 64 bits.
        this.isLong = reader.matches(0, "FOR8");
        this.headerSize = this.isLong ? 16 : 8;
        this.node = null;
    }

    read(results) {
        const { reader } = this, end = Math.min(reader.length(), this.headerSize + this.readSize(0));
        this.header = results.add("Header", "");
        this.results = results;
        if (this.headerSize + this.readSize(0) > reader.length()) {
            reader.addWarning("The file is truncated.");
        }
        this.readChunks(this.headerSize + 4, end, 0);
    }

    readSize(position) {
        return this.isLong ? this.reader.ulongBeAt(position + 8) : this.reader.uintBeAt(position + 4);
    }

    readChunks(position, end, depth) {
        const { reader } = this;
        while (position + this.headerSize <= end) {
            const type = reader.getAsciiStringAt(position, 4), size = this.readSize(position), start = position + this.headerSize, chunkEnd = Math.min(end, start + size);
            if (/^(FOR|CAT|LIS|PRO)[48]$/.test(type)) {
                this.group = reader.getAsciiStringAt(start, 4);
                this.node = null;
                if (depth < 10) {
                    this.readChunks(start + 4, chunkEnd, depth + 1);
                }
            } else {
                this.readChunk(type, start, chunkEnd);
            }
            const alignment = this.isLong ? 8 : 4;
            position = start + Math.ceil(size / alignment) * alignment;
        }
    }

    // Returns the text up to the next zero, and the position after it.
    readText(position, end) {
        const bytes = this.reader.bytesAt(position, end - position), zero = bytes.indexOf(0), length = zero < 0 ? bytes.length : zero;
        return { text: decodeText(bytes.slice(0, length)), next: position + length + 1 };
    }

    readChunk(type, start, end) {
        const { reader, scene, node } = this;
        if (type === "CREA") {
            // A byte with flags is in front of the names.
            const name = this.readText(start + 1, end), parent = name.next < end ? this.readText(name.next, end).text : "";
            this.node = scene.createNode(MAYA_NODE_TYPES[this.group] || this.group, name.text, parent);
            return;
        } else if (type === "CWFL") {
            scene.connectionCount++;
            return;
        } else if (this.group === "HEAD") {
            if (MAYA_HEADER_FIELDS[type]) {
                const { text } = this.readText(start, end);
                if (text !== "undef") {
                    this.header.add(MAYA_HEADER_FIELDS[type], text);
                }
            } else if (type === "FINF" || type === "PLUG") {
                const name = this.readText(start, end);
                this.header.add(type === "FINF" ? name.text : "Requires", (type === "FINF" ? "" : name.text + " ") + this.readText(name.next, end).text.trim());
            }
            return;
        } else if (!node || !/^(DBLE|DBL3|FLT3|MESH)$/.test(type)) {
            return;
        }
        // The name of the attribute, a byte with flags, and the values
        const { text, next } = this.readText(start, end), match = /^(\w+)(?:\[(\d+)(?::(\d+))?\])?$/.exec(text), position = next + 1;
        if (!match) {
            return;
        }
        const name = match[1];
        if (type === "DBL3" && MAYA_VECTORS.has(name) && position + 24 <= end) {
            node.attributes[name] = [ 0, 8, 16 ].map((offset) => reader.doubleBeAt(position + offset) * (name === "r" || name === "jo" || name === "ra" ? 180 / Math.PI : 1));
        } else if (type === "DBLE" && MAYA_FLAGS.has(name) && position + 8 <= end) {
            node.attributes[name] = reader.doubleBeAt(position);
        } else if (type === "FLT3" && name === "pt" && node.type === "mesh") {
            for (let i = 0; position + i * 12 + 12 <= end; i++) {
                scene.getMesh(node).offsets.set(Number(match[2] || 0) + i, [ 0, 4, 8 ].map((offset) => reader.floatBeAt(position + i * 12 + offset)));
            }
        } else if (type === "MESH") {
            this.readMesh(node, position, end);
        }
    }

    readMesh(node, position, end) {
        const { reader } = this, lists = [];
        for (let i = 0; i < 3; i++) {
            const count = reader.uintBeAt(position);
            if (position + 4 + count * 4 > end) {
                reader.addWarning("A mesh is damaged.");
                return;
            }
            lists.push({ start: position + 4, count });
            position += 4 + count * 4;
        }
        // Later data of the same node replaces it.
        node.mesh = node.mesh && { offsets: node.mesh.offsets, positions: new NumberList(Float32Array), edges: new NumberList(Uint32Array), corners: new NumberList(Uint32Array), counts: new NumberList(Uint32Array) };
        const mesh = this.scene.getMesh(node), [ positions, edges, corners ] = lists;
        for (let i = 0; i < positions.count; i++) {
            mesh.positions.push(reader.floatBeAt(positions.start + i * 4));
        }
        for (let i = 0; i < edges.count; i++) {
            mesh.edges.push(reader.uintBeAt(edges.start + i * 4) & 0x7FFFFFFF);
        }
        let count = 0;
        for (let i = 0; i < corners.count; i++) {
            const value = reader.uintBeAt(corners.start + i * 4);
            mesh.corners.push((value & 0x9FFFFFFF) >>> 0);
            count++;
            if (value & 0x60000000) {
                mesh.counts.push(count);
                count = 0;
            }
        }
    }
}

// Reads the degrees, forms, knots and control points of a NURBS surface. Returns null if there is something unexpected.
function readMayaSurface(values) {
    let position = 5;
    const isRational = values[4] === "yes", degrees = [ values[0], values[1] ], knots = degrees.map(() => {
        const count = values[position++], list = values.slice(position, position + count);
        position += count;
        // Maya leaves out the first and last one.
        return [ list[0] ].concat(list, list[list.length - 1]);
    });
    const counts = knots.map((list, i) => list.length - degrees[i] - 1), size = isRational ? 4 : 3, count = values[position++], points = values.slice(position, position + count * size);
    if (count !== counts[0] * counts[1] || points.length < count * size || degrees.some((degree) => !(degree >= 1 && degree <= 9)) || knots.some((list) => list.some((value, i) => typeof value !== "number" || value < list[i - 1]))) {
        return null;
    }
    return { degrees, knots, counts, size, points };
}

function makeMayaSurface({ degrees, knots, counts, size, points }) {
    // Returns the number of the first control point, and the weights of the points at each position.
    const sample = (axis) => {
        const list = knots[axis], degree = degrees[axis], result = [];
        for (let span = degree; span < counts[axis]; span++) {
            const from = list[span], to = list[span + 1], steps = degree === 1 ? 1 : MAYA_SURFACE_STEPS;
            for (let i = 0; from < to && i <= (span === counts[axis] - 1 ? steps : steps - 1); i++) {
                const value = from + (to - from) * i / steps, weights = [ 1 ];
                for (let d = 1; d <= degree; d++) {
                    let saved = 0;
                    for (let k = 0; k < d; k++) {
                        const right = list[span + k + 1] - value, left = value - list[span + 1 - d + k], weight = weights[k] / (right + left || 1);
                        weights[k] = saved + right * weight;
                        saved = left * weight;
                    }
                    weights[d] = saved;
                }
                result.push({ first: span - degree, weights });
            }
        }
        return result;
    };
    const rows = sample(0), columns = sample(1), positions = new Float32Array(rows.length * columns.length * 3), indices = new NumberList(Uint32Array);
    rows.forEach((row, r) => columns.forEach((column, c) => {
        const sum = [ 0, 0, 0, 0 ];
        row.weights.forEach((u, i) => column.weights.forEach((v, k) => {
            const start = ((row.first + i) * counts[1] + column.first + k) * size, weight = u * v;
            // The coordinates of rational surfaces are already multiplied with their weight.
            for (let n = 0; n < size; n++) {
                sum[n] += points[start + n] * weight;
            }
        }));
        for (let n = 0; n < 3; n++) {
            positions[(r * columns.length + c) * 3 + n] = sum[n] / (size === 4 && sum[3] ? sum[3] : 1);
        }
        if (r > 0 && c > 0) {
            const last = r * columns.length + c;
            addPolygon(indices, [ last - columns.length - 1, last - 1, last, last - columns.length ]);
        }
    }));
    return indices.length > 0 ? smoothModel(positions, indices.finish()) : null;
}
