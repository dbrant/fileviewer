/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// glTF 2.0 models, and their binary form GLB: https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html

const GLTF_COMPONENTS = {
    0x1400: [ "getInt8", 1, "Int8", 127 ], 0x1401: [ "getUint8", 1, "Uint8", 255 ], 0x1402: [ "getInt16", 2, "Int16", 32767 ], 0x1403: [ "getUint16", 2, "Uint16", 65535 ], 0x1405: [ "getUint32", 4, "Uint32", 1 ], 0x1406: [ "getFloat32", 4, "Float", 1 ]
};
const GLTF_SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const GLTF_MODES = [ "Points", "Lines", "Line loop", "Line strip", "Triangles", "Triangle strip", "Triangle fan" ];
const GLTF_MAX_DEPTH = 100, GLTF_MAX_ITEMS = 500, GLTF_MAX_PARTS = 5000;

function parseGltf(reader) {
    const results = new ResultNode("glTF structure");
    try {
        const isBinary = reader.matches(0, "glTF");
        let json = null, binary = null;
        if (isBinary) {
            const version = reader.uintLeAt(4), size = reader.uintLeAt(8), header = results.add("Header", "Version " + version), chunks = results.add("Chunks", "");
            header.add("Size of the file", size + " bytes");
            if (size > reader.length()) {
                reader.addWarning("The file is truncated.");
            }
            if (version === 1) {
                json = decodeString(reader.bytesAt(20, reader.uintLeAt(12)), "utf-8");
                binary = reader.bytesAt(20 + reader.uintLeAt(12), reader.length());
            }
            for (let position = 12; version !== 1 && position + 8 <= reader.length();) {
                const length = reader.uintLeAt(position), type = reader.getAsciiStringAt(position + 4, 4).replace(/\0/g, "");
                chunks.add(type, length + " bytes");
                if (type === "JSON" && json === null) {
                    json = decodeString(reader.bytesAt(position + 8, length), "utf-8");
                } else if (type === "BIN" && !binary) {
                    binary = reader.bytesAt(position + 8, length);
                }
                position += 8 + length;
            }
        } else {
            json = decodeString(reader.bytesAt(0, reader.length()), "utf-8");
        }
        new GltfModel(reader, JSON.parse(json), binary).read(results);
    } catch (e) {
        reader.addWarning("Error while reading glTF: " + e);
    }
    return results;
}

class GltfModel {
    constructor(reader, data, binary) {
        this.reader = reader;
        this.data = data;
        this.binary = binary;
        this.warnings = new Set();
        this.textures = new Map();
        this.parts = [];
        this.buffers = new Map();
    }

    warn(text) {
        if (!this.warnings.has(text)) {
            this.warnings.add(text);
            this.reader.addWarning(text);
        }
    }

    get(list, index) {
        return Array.isArray(this.data[list]) ? this.data[list][index] : undefined;
    }

    read(results) {
        const { data } = this, asset = data.asset || {};
        if (/^1\./.test(asset.version || "1.0") && !Array.isArray(data.nodes)) {
            results.add("Version", asset.version || "1");
            this.reader.addWarning("Version 1 of glTF isn't supported.");
            return;
        }
        this.addStructure(results, data, asset);
        const scene = this.get("scenes", data.scene || 0), children = new Set((data.nodes || []).flatMap((node) => node.children || []));
        // Without a scene, everything is shown.
        const roots = scene ? scene.nodes || [] : (data.nodes || []).map((_, i) => i).filter((i) => !children.has(i));
        this.worlds = new Map();
        roots.forEach((index) => this.placeNode(index, IDENTITY_MATRIX, 0));
        this.worlds.forEach((matrix, index) => {
            const node = this.get("nodes", index);
            if (node.mesh !== undefined) {
                try {
                    this.addMesh(node, matrix);
                } catch (e) {
                    this.warn("A mesh can't be shown: " + e.message);
                }
            }
        });
        if (this.parts.length > 0) {
            addModelSize(results, this.parts);
            this.reader.setContent({ type: "model", parts: this.parts });
        }
    }

    addStructure(results, data, asset) {
        const about = results.add("Asset", asset.version || "");
        Object.entries(asset).forEach(([ name, value ]) => about.add(name[0].toUpperCase() + name.substring(1), typeof value === "object" ? JSON.stringify(value) : value));
        [ [ "Extensions", data.extensionsUsed ], [ "Required extensions", data.extensionsRequired ] ].forEach(([ name, list ]) => {
            if (Array.isArray(list) && list.length > 0) {
                results.add(name, list.join(", "));
            }
        });
        const addList = (key, name, describe) => {
            const list = data[key];
            if (!Array.isArray(list) || list.length === 0) {
                return;
            }
            const node = results.add(name, String(list.length));
            addLimited(node, list.length, (i) => describe(node.add(list[i].name || "Number " + i, ""), list[i], i), GLTF_MAX_ITEMS);
        };
        const getName = (key, index) => index === undefined ? "" : (this.get(key, index) || {}).name || "Number " + index;
        addList("scenes", "Scenes", (node, scene) => { node.value = (scene.nodes || []).length + " nodes"; });
        addList("nodes", "Nodes", (node, item) => {
            node.value = item.mesh !== undefined ? "Mesh" : item.camera !== undefined ? "Camera" : item.children ? "Group of " + item.children.length : "";
            [ "translation", "rotation", "scale", "matrix" ].filter((key) => item[key]).forEach((key) => node.add(key[0].toUpperCase() + key.substring(1), item[key].map((value) => Number(value.toPrecision(6))).join(", ")));
            if (item.mesh !== undefined) {
                node.add("Mesh", getName("meshes", item.mesh));
            }
        });
        addList("meshes", "Meshes", (node, mesh) => {
            node.value = mesh.primitives.length + (mesh.primitives.length === 1 ? " part" : " parts");
            mesh.primitives.slice(0, 50).forEach((primitive) => {
                const part = node.add("Part", describeEnum(primitive.mode === undefined ? 4 : primitive.mode, GLTF_MODES)), position = this.get("accessors", primitive.attributes.POSITION);
                part.add("Attributes", Object.keys(primitive.attributes).join(", "));
                if (position) {
                    part.add("Vertices", formatNumber(position.count));
                }
                if (primitive.material !== undefined) {
                    part.add("Material", getName("materials", primitive.material));
                }
            });
        });
        addList("materials", "Materials", (node, material) => {
            const { baseColorFactor, metallicFactor, roughnessFactor } = material.pbrMetallicRoughness || {};
            node.value = material.alphaMode ? material.alphaMode.toLowerCase() : "";
            [ [ "Color", baseColorFactor && baseColorFactor.join(", ") ], [ "Metallic", metallicFactor ], [ "Roughness", roughnessFactor ], [ "Double-sided", material.doubleSided ? "Yes" : undefined ], [ "Extensions", material.extensions && Object.keys(material.extensions).join(", ") ] ]
                .filter(([ , value ]) => value !== undefined).forEach(([ name, value ]) => node.add(name, value));
        });
        addList("images", "Images", (node, image, i) => {
            const blob = this.getImage(i);
            node.value = image.mimeType || image.uri && image.uri.substring(0, 100) || "";
            if (blob) {
                node.add("Image", new ResultImage(blob));
            }
        });
        addList("animations", "Animations", (node, animation) => {
            const times = animation.samplers.map(({ input }) => ((this.get("accessors", input) || {}).max || [ 0 ])[0]);
            node.value = animation.channels.length + " channels, " + formatDuration(times.reduce((max, time) => Math.max(max, time), 0));
        });
        addList("skins", "Skins", (node, skin) => { node.value = skin.joints.length + " joints"; });
        addList("cameras", "Cameras", (node, camera) => { node.value = camera.type; });
        [ [ "accessors", "Accessors" ], [ "bufferViews", "Buffer views" ] ].forEach(([ key, name ]) => {
            if (data[key]) {
                results.add(name, String(data[key].length));
            }
        });
        addList("buffers", "Buffers", (node, buffer) => { node.value = buffer.byteLength + " bytes" + (buffer.uri && !buffer.uri.startsWith("data:") ? " in " + buffer.uri : ""); });
    }

    // Data

    getBuffer(index) {
        if (!this.buffers.has(index)) {
            const { uri } = this.get("buffers", index) || {};
            this.buffers.set(index, uri === undefined ? this.binary : this.readUri(uri));
        }
        return this.buffers.get(index);
    }

    // Returns the bytes of a "data" address, or null for other files.
    readUri(uri) {
        const match = /^data:[^,]*,/.exec(uri);
        if (!match) {
            this.warn("A part of the model is in another file, " + uri + ", so it isn't shown completely.");
            return null;
        }
        const text = uri.substring(match[0].length);
        return Uint8Array.from(/;base64,$/.test(match[0]) ? atob(text) : decodeURIComponent(text), (character) => character.charCodeAt(0));
    }

    getView(index) {
        const view = this.get("bufferViews", index), buffer = view && this.getBuffer(view.buffer);
        if (view && view.extensions && (view.extensions.EXT_meshopt_compression || view.extensions.KHR_meshopt_compression)) {
            throw new Error("Its compression (meshopt) isn't supported.");
        }
        return buffer ? { bytes: buffer.subarray(view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength), stride: view.byteStride || 0 } : null;
    }

    // Returns all values of an accessor, or null.
    readAccessor(index, isInteger) {
        const accessor = this.get("accessors", index), component = accessor && GLTF_COMPONENTS[accessor.componentType];
        if (!component) {
            return null;
        }
        const size = GLTF_SIZES[accessor.type], { count } = accessor, total = count * size, scale = accessor.normalized ? 1 / component[3] : 1;
        if (!(total >= 0 && total < 1 << 28)) {
            throw new Error("Invalid number of values");
        }
        const result = isInteger ? new Uint32Array(total) : new Float32Array(total);
        const copy = (viewIndex, offset, target, items, itemSize, [ method, length ]) => {
            const view = this.getView(viewIndex);
            if (!view) {
                return;
            }
            const { bytes } = view, data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), stride = view.stride && itemSize === size ? view.stride : length * itemSize;
            for (let i = 0; i < items; i++) {
                const start = offset + i * stride, to = target(i);
                if (start + length * itemSize > bytes.length) {
                    break;
                }
                for (let k = 0; k < itemSize; k++) {
                    result[to + k] = data[method](start + k * length, true) * scale;
                }
            }
        };
        if (accessor.bufferView !== undefined) {
            copy(accessor.bufferView, accessor.byteOffset || 0, (i) => i * size, count, size, component);
        }
        if (accessor.sparse) {
            // Only some of the values are different.
            const { count: changes, indices, values } = accessor.sparse, view = this.getView(indices.bufferView), [ method, length ] = GLTF_COMPONENTS[indices.componentType];
            if (view) {
                const data = new DataView(view.bytes.buffer, view.bytes.byteOffset, view.bytes.length);
                copy(values.bufferView, values.byteOffset || 0, (i) => data[method]((indices.byteOffset || 0) + i * length, true) * size, changes, size, component);
            }
        }
        return result;
    }

    getImage(index) {
        if (!this.textures.has(index)) {
            const image = this.get("images", index);
            let blob = null;
            if (image && image.bufferView !== undefined) {
                const view = this.getView(image.bufferView);
                blob = view && new Blob([ view.bytes ], { type: image.mimeType });
            } else if (image && image.uri && image.uri.startsWith("data:")) {
                blob = new Blob([ this.readUri(image.uri) ], { type: image.uri.substring(5).replace(/[;,].*$/s, "") });
            }
            this.textures.set(index, blob);
        }
        return this.textures.get(index);
    }

    // The scene

    placeNode(index, parent, depth) {
        const node = this.get("nodes", index);
        if (!node || depth > GLTF_MAX_DEPTH || this.worlds.has(index)) {
            return;
        }
        const matrix = multiplyMatrices(parent, node.matrix || makeModelMatrix(node.translation, node.rotation, node.scale));
        this.worlds.set(index, matrix);
        (node.children || []).forEach((child) => this.placeNode(child, matrix, depth + 1));
    }

    addMesh(node, matrix) {
        const mesh = this.get("meshes", node.mesh);
        for (const primitive of mesh ? mesh.primitives : []) {
            if (this.parts.length >= GLTF_MAX_PARTS) {
                this.warn("The model has too many parts, so it isn't shown completely.");
                return;
            }
            if (primitive.extensions && primitive.extensions.KHR_draco_mesh_compression) {
                this.warn("The model has Draco compression, which isn't supported.");
                continue;
            }
            const { attributes } = primitive, mode = primitive.mode === undefined ? 4 : primitive.mode;
            let positions = this.readAccessor(attributes.POSITION), normals = attributes.NORMAL === undefined ? undefined : this.readAccessor(attributes.NORMAL), indices = primitive.indices === undefined ? undefined : this.readAccessor(primitive.indices, true);
            if (!positions) {
                continue;
            }
            if (node.skin !== undefined && attributes.JOINTS_0 !== undefined) {
                ({ positions, normals } = this.applySkin(node.skin, positions, normals, this.readAccessor(attributes.JOINTS_0), this.readAccessor(attributes.WEIGHTS_0)));
            } else {
                // Normals keep their direction only approximately if the scale differs between the axes.
                normals = normals && transformModel(normals, matrix, true);
                positions = transformModel(positions, matrix, false);
            }
            indices = this.convertIndices(indices, positions.length / 3, mode);
            this.parts.push(Object.assign({ positions, normals: mode >= 4 ? normals : undefined, indices, mode: mode === 0 ? "points" : mode < 4 ? "lines" : "triangles" }, this.getColors(primitive, attributes)));
        }
    }

    // Turns strips and fans into separate triangles and lines, and checks the numbers of the vertices.
    convertIndices(indices, vertexCount, mode) {
        if (indices && indices.some((index) => index >= vertexCount)) {
            throw new Error("Invalid number of a vertex");
        }
        if (mode === 0 || mode === 1 || mode === 4) {
            return indices;
        }
        const count = indices ? indices.length : vertexCount, get = (i) => indices ? indices[i % count] : i % count, result = [];
        if (mode === 2 || mode === 3) {
            for (let i = 0; i + (mode === 3 ? 1 : 0) < count; i++) {
                result.push(get(i), get(i + 1));
            }
        } else {
            for (let i = 0; i + 2 < count; i++) {
                result.push(...(mode === 6 ? [ get(0), get(i + 1), get(i + 2) ] : i % 2 ? [ get(i + 1), get(i), get(i + 2) ] : [ get(i), get(i + 1), get(i + 2) ]));
            }
        }
        return Uint32Array.from(result);
    }

    // Returns the properties of a part that have to do with its color.
    getColors({ material: index }, attributes) {
        const material = this.get("materials", index) || {}, base = material.pbrMetallicRoughness || {}, old = material.extensions && material.extensions.KHR_materials_pbrSpecularGlossiness, result = { alphaMode: (material.alphaMode || "OPAQUE").toLowerCase() };
        const factor = old && old.diffuseFactor || base.baseColorFactor || [ 1, 1, 1, 1 ], information = old && old.diffuseTexture || base.baseColorTexture, texture = information && this.get("textures", information.index);
        result.color = index === undefined ? undefined : factor.slice(0, 3).map((value) => linearToSrgbByte(value) / 255).concat(result.alphaMode === "blend" ? factor[3] : 1);
        if (texture) {
            const settings = information.extensions && information.extensions.KHR_texture_transform, set = settings && settings.texCoord !== undefined ? settings.texCoord : information.texCoord || 0, coordinates = attributes["TEXCOORD_" + set];
            const source = texture.source !== undefined ? texture.source : texture.extensions && Object.values(texture.extensions).map((extension) => extension.source).find((value) => value !== undefined), blob = source === undefined ? null : this.getImage(source);
            if (blob && coordinates !== undefined) {
                result.texture = blob;
                result.texturePositions = this.readAccessor(coordinates);
                if (settings) {
                    const [ x, y ] = settings.offset || [ 0, 0 ], [ width, height ] = settings.scale || [ 1, 1 ], cosine = Math.cos(settings.rotation || 0), sine = Math.sin(settings.rotation || 0), list = result.texturePositions;
                    for (let i = 0; i < list.length; i += 2) {
                        const u = list[i] * width, v = list[i + 1] * height;
                        list[i] = cosine * u + sine * v + x;
                        list[i + 1] = -sine * u + cosine * v + y;
                    }
                }
            }
        }
        if (attributes.COLOR_0 !== undefined) {
            const values = this.readAccessor(attributes.COLOR_0), { type } = this.get("accessors", attributes.COLOR_0), size = GLTF_SIZES[type], count = values.length / size;
            result.colors = new Uint8Array(count * 4).fill(255);
            for (let i = 0; i < count; i++) {
                for (let k = 0; k < size; k++) {
                    result.colors[i * 4 + k] = k === 3 ? values[i * size + k] * 255 : linearToSrgbByte(values[i * size + k]);
                }
            }
        }
        return result;
    }

    // Moves the vertices to where the joints of a skeleton are.
    applySkin(index, positions, normals, joints, weights) {
        const skin = this.get("skins", index), inverse = skin.inverseBindMatrices === undefined ? null : this.readAccessor(skin.inverseBindMatrices);
        const matrices = skin.joints.map((joint, i) => multiplyMatrices(this.worlds.get(joint) || IDENTITY_MATRIX, inverse ? Array.from(inverse.subarray(i * 16, i * 16 + 16)) : IDENTITY_MATRIX));
        const result = { positions: new Float32Array(positions.length), normals: normals && new Float32Array(normals.length) }, m = new Float64Array(16);
        for (let v = 0; v < positions.length / 3; v++) {
            m.fill(0);
            for (let k = 0; k < 4; k++) {
                const weight = weights[v * 4 + k], matrix = matrices[joints[v * 4 + k]];
                for (let i = 0; weight > 0 && matrix && i < 16; i++) {
                    m[i] += matrix[i] * weight;
                }
            }
            result.positions.set(transformModel(positions.subarray(v * 3, v * 3 + 3), m, false), v * 3);
            if (normals) {
                result.normals.set(transformModel(normals.subarray(v * 3, v * 3 + 3), m, true), v * 3);
            }
        }
        return result;
    }
}
