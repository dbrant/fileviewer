/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Wavefront OBJ models. Their colors and textures are in other files, so they aren't shown.

const OBJ_MAX_SMOOTH_FACES = 300000, OBJ_MAX_ITEMS = 1000;

function parseObj(reader) {
    const results = new ResultNode("OBJ structure");
    try {
        const model = readObj(reader), node = results.add("Contents", ""), { positions, corners, lines, points } = model;
        model.comments.forEach((comment) => results.add("Comment", comment));
        node.add("Vertices", formatNumber(positions.length / 3));
        node.add("Normals", formatNumber(model.normals.length / 3));
        node.add("Texture coordinates", formatNumber(model.textureCount));
        node.add("Faces", formatNumber(model.faceCount));
        if (lines.length > 0) {
            node.add("Lines", formatNumber(lines.length / 2));
        }
        model.libraries.forEach((name) => results.add("Material library", name));
        [ [ "Objects", model.objects ], [ "Groups", model.groups ], [ "Materials", model.materials ] ].forEach(([ name, map ]) => {
            if (map.size > 0) {
                const list = results.add(name, String(map.size)), entries = Array.from(map);
                addLimited(list, entries.length, (i) => list.add(entries[i][0] || "Without a name", entries[i][1] + " faces"), OBJ_MAX_ITEMS);
            }
        });
        const parts = [], vertices = positions.finish(), colors = model.colors.length === vertices.length / 3 * 4 ? model.colors.finish() : undefined;
        if (corners.length > 0) {
            if (!model.hasNormals) {
                const indices = corners.finish();
                parts.push(!colors && indices.length < OBJ_MAX_SMOOTH_FACES * 3 ? smoothModel(vertices, indices) : { positions: vertices, indices, colors });
            } else {
                parts.push(expandObj(vertices, model.normals.finish(), corners.finish(), model.cornerNormals.finish(), colors));
            }
        }
        if (lines.length > 0) {
            parts.push({ positions: vertices.slice(), indices: lines.finish(), mode: "lines", color: [ 0.3, 0.35, 0.45 ] });
        }
        if (points.length > 0 || (corners.length === 0 && lines.length === 0 && vertices.length > 0)) {
            parts.push({ positions: vertices.slice(), indices: points.length > 0 ? points.finish() : undefined, colors: colors && colors.slice(), mode: "points" });
        }
        if (parts.length > 0) {
            addModelSize(results, parts);
            reader.setContent({ type: "model", parts });
        }
    } catch (e) {
        reader.addWarning("Error while reading OBJ: " + e);
    }
    return results;
}

function readObj(reader) {
    const scanner = new TextScanner(reader.bytesAt(0, reader.length())), positions = new NumberList(Float32Array, 1 << 16), normals = new NumberList(Float32Array, 1 << 10), colors = new NumberList(Uint8Array, 16);
    const corners = new NumberList(Uint32Array, 1 << 16), cornerNormals = new NumberList(Int32Array, 1 << 10), lines = new NumberList(Uint32Array, 16), points = new NumberList(Uint32Array, 16);
    const model = { positions, normals, colors, corners, cornerNormals, lines, points, textureCount: 0, faceCount: 0, hasNormals: false, comments: [], libraries: [], objects: new Map(), groups: new Map(), materials: new Map() };
    const { bytes } = scanner, vertexList = [], normalList = [];
    let object = null, group = null, material = null, invalidCount = 0;
    // Negative numbers count from the end.
    const resolve = (value, count) => value > 0 ? value - 1 : count + value;
    const readCorners = () => {
        const count = positions.length / 3, normalCount = normals.length / 3;
        let isValid = true;
        vertexList.length = normalList.length = 0;
        while (!scanner.isAtLineEnd()) {
            // A line can continue on the next one.
            if (bytes[scanner.position] === 0x5C) {
                scanner.skipLine();
                continue;
            }
            const vertex = resolve(scanner.number(), count);
            let normal = -1;
            if (bytes[scanner.position] === 47) {
                scanner.position++;
                if (bytes[scanner.position] !== 47 && bytes[scanner.position] > 32) {
                    scanner.number();
                }
                if (bytes[scanner.position] === 47) {
                    scanner.position++;
                    normal = resolve(scanner.number(), normalCount);
                }
            }
            isValid = isValid && vertex >= 0 && vertex < count;
            vertexList.push(vertex);
            normalList.push(normal >= 0 && normal < normalCount ? normal : -1);
        }
        return isValid;
    };
    const countFace = (map, name) => {
        if (name !== null) {
            map.set(name, (map.get(name) || 0) + 1);
        }
    };
    while (!scanner.isAtEnd()) {
        const word = scanner.word();
        switch (word) {
            case "v": {
                const x = scanner.number(), y = scanner.number();
                positions.push3(x, y, scanner.number());
                if (!scanner.isAtLineEnd()) {
                    const values = [ scanner.number(), scanner.number(), scanner.number() ];
                    if (values.every((value) => value >= 0 && value <= 1)) {
                        values.forEach((value) => colors.push(value * 255));
                        colors.push(255);
                    }
                }
                break;
            }
            case "vn": {
                const x = scanner.number(), y = scanner.number();
                normals.push3(x, y, scanner.number());
                break;
            }
            case "vt":
                model.textureCount++;
                break;
            case "f": {
                if (!readCorners()) {
                    invalidCount++;
                    break;
                }
                addPolygon(corners, vertexList);
                if (model.hasNormals || normalList.some((index) => index >= 0)) {
                    // Faces before this one have no normals.
                    while (!model.hasNormals && cornerNormals.length < corners.length - (vertexList.length - 2) * 3) {
                        cornerNormals.push(-1);
                    }
                    model.hasNormals = true;
                    addPolygon(cornerNormals, normalList);
                }
                model.faceCount++;
                countFace(model.objects, object);
                countFace(model.groups, group);
                countFace(model.materials, material);
                break;
            }
            case "l":
                if (readCorners()) {
                    for (let i = 1; i < vertexList.length; i++) {
                        lines.push(vertexList[i - 1]);
                        lines.push(vertexList[i]);
                    }
                }
                break;
            case "p":
                if (readCorners()) {
                    vertexList.forEach((index) => points.push(index));
                }
                break;
            case "o":
                object = scanner.line();
                continue;
            case "g":
                group = scanner.line();
                continue;
            case "usemtl":
                material = scanner.line();
                continue;
            case "mtllib":
                model.libraries.push(scanner.line());
                continue;
            default:
                if (word[0] === "#" && positions.length === 0 && model.comments.length < 20) {
                    const comment = (word.substring(1) + " " + scanner.line()).trim();
                    if (comment && !/^#*$/.test(comment)) {
                        model.comments.push(comment);
                    }
                    continue;
                }
        }
        scanner.skipLine();
    }
    if (invalidCount > 0) {
        reader.addWarning(invalidCount + " faces are damaged.");
    }
    return model;
}

// Gives every corner of a triangle its own vertex, because normals can differ between faces.
function expandObj(vertices, normals, corners, cornerNormals, colors) {
    const count = corners.length, result = { positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), colors: colors ? new Uint8Array(count * 4) : undefined };
    for (let i = 0; i < count; i++) {
        const v = corners[i] * 3, n = cornerNormals[i] * 3;
        for (let k = 0; k < 3; k++) {
            result.positions[i * 3 + k] = vertices[v + k];
            result.normals[i * 3 + k] = n >= 0 ? normals[n + k] : 0;
        }
        if (colors) {
            for (let k = 0; k < 4; k++) {
                result.colors[i * 4 + k] = colors[corners[i] * 4 + k];
            }
        }
    }
    return result;
}
