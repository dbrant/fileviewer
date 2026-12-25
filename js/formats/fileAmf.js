/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// AMF models for 3D printing, which are XML files, or ZIP files that contain one.

const AMF_MAX_OBJECTS = 1000;

function parseAmf(reader) {
    const results = new ResultNode("AMF structure");
    try {
        showAmf(reader, results, reader.bytesAt(0, reader.length()));
    } catch (e) {
        reader.addWarning("Error while reading AMF: " + e);
    }
    return results;
}

function showAmf(reader, results, bytes) {
    const tags = new XmlTagReader(bytes), objects = [], materials = new Map(), instances = [], open = [];
    let unit = "millimeter", object = null, volume = null, instance = null, color = null, values = null;
    while (tags.next()) {
        const { name } = tags;
        if (tags.isEnd) {
            open.pop();
            if (name === "coordinates" && object && values) {
                object.positions.push3(values.x, values.y, values.z);
            } else if (name === "normal" && object && values) {
                object.normals.push3(values.nx, values.ny, values.nz);
            } else if (name === "triangle" && volume && values) {
                volume.indices.push3(values.v1, values.v2, values.v3);
                if (color) {
                    volume.colors[volume.indices.length / 3 - 1] = color;
                }
            } else if (name === "color" && color) {
                // The color applies to the element that it is in.
                const parent = open[open.length - 1], target = parent === "object" ? object : parent === "volume" ? volume : null;
                color = [ color.r, color.g, color.b, color.a === undefined ? 1 : color.a ].map((value) => Math.max(0, Math.min(1, value || 0)));
                if (parent === "material") {
                    materials.get(materials.current).color = color;
                } else if (target) {
                    target.color = color;
                }
                if (parent !== "triangle") {
                    color = null;
                }
                values = parent === "triangle" ? values.outer : null;
                continue;
            } else if (name === "instance" && instance) {
                instances.push(instance);
                instance = null;
            }
            if (name === "coordinates" || name === "normal" || name === "triangle") {
                values = color = null;
            }
            continue;
        }
        if (!tags.isEmpty) {
            open.push(name);
        }
        switch (name) {
            case "amf":
                unit = tags.getAttribute("unit") || unit;
                break;
            case "object":
                object = { id: tags.getAttribute("id"), positions: new NumberList(Float32Array), normals: new NumberList(Float32Array), volumes: [] };
                objects.push(object);
                volume = null;
                break;
            case "volume":
                volume = { material: tags.getAttribute("materialid"), indices: new NumberList(Uint32Array), colors: [] };
                if (object) {
                    object.volumes.push(volume);
                }
                break;
            case "material":
                materials.current = tags.getAttribute("id");
                materials.set(materials.current, {});
                break;
            case "metadata": {
                const type = tags.getAttribute("type"), text = tags.isEmpty ? "" : tags.readText(), parent = open[open.length - 2];
                if (type && parent === "amf") {
                    results.add(type, text);
                } else if (type === "name" && (parent === "object" || parent === "material")) {
                    (parent === "object" ? object : materials.get(materials.current)).name = text;
                }
                break;
            }
            case "instance":
                instance = { id: tags.getAttribute("objectid") };
                break;
            case "coordinates":
            case "normal":
            case "triangle":
                values = {};
                break;
            case "color":
                color = {};
                color.outer = values;
                values = color;
                break;
            default:
                if (tags.isEmpty) {
                    break;
                }
                if (instance && /^(delta|r)[xyz]$/.test(name)) {
                    instance[name] = tags.readNumber();
                } else if (values && name.length <= 2) {
                    values[name] = tags.readNumber();
                }
        }
    }
    results.add("Unit", unit);
    const list = results.add("Objects", String(objects.length)), parts = [];
    addLimited(list, objects.length, (i) => {
        const { id, name, positions, volumes } = objects[i], node = list.add(name || "Object " + id, "");
        node.add("Vertices", formatNumber(positions.length / 3));
        volumes.forEach((item) => {
            const material = materials.get(item.material);
            node.add("Volume", formatNumber(item.indices.length / 3) + " triangles" + (item.material !== null ? ", material " + (material && material.name || item.material) : ""));
        });
    }, AMF_MAX_OBJECTS);
    if (materials.size > 0) {
        const node = results.add("Materials", String(materials.size));
        addLimited(node, materials.size, (i) => {
            const [ id, { name, color: value } ] = Array.from(materials)[i];
            node.add(name || "Material " + id, value ? value.map((item) => Number(item.toFixed(3))).join(", ") : "");
        }, AMF_MAX_OBJECTS);
    }
    for (const item of objects) {
        const models = getAmfParts(reader, item, materials), places = instances.filter(({ id }) => id === item.id);
        if (places.length === 0) {
            parts.push(...models);
        }
        for (const place of places.slice(0, AMF_MAX_OBJECTS)) {
            const turn = (axis, angle) => makeModelMatrix(undefined, [ 0, 1, 2 ].map((i) => i === axis ? Math.sin(angle * Math.PI / 360) : 0).concat(Math.cos(angle * Math.PI / 360)));
            const matrix = [ makeModelMatrix([ place.deltax || 0, place.deltay || 0, place.deltaz || 0 ]), turn(2, place.rz || 0), turn(1, place.ry || 0), turn(0, place.rx || 0) ].reduce(multiplyMatrices);
            models.forEach((part) => parts.push(Object.assign({}, part, { positions: transformModel(part.positions, matrix, false), normals: transformModel(part.normals, matrix, true), colors: part.colors && part.colors.slice() })));
        }
    }
    if (parts.length > 0) {
        addModelSize(results, parts);
        reader.setContent({ type: "model", parts, up: "z" });
    }
}

function getAmfParts(reader, object, materials) {
    const positions = object.positions.finish(), vertexCount = positions.length / 3;
    return object.volumes.filter(({ indices }) => indices.length > 0).map((volume) => {
        const indices = volume.indices.finish();
        if (indices.some((index) => index >= vertexCount)) {
            reader.addWarning("An object is damaged.");
            return null;
        }
        const part = smoothModel(positions, indices), material = materials.get(volume.material), color = volume.color || object.color || material && material.color;
        if (volume.colors.length > 0) {
            part.colors = new Uint8Array(indices.length * 4);
            for (let i = 0; i < indices.length; i++) {
                part.colors.set((volume.colors[Math.floor(i / 3)] || color || [ 0.7, 0.72, 0.78, 1 ]).map((value) => value * 255), i * 4);
            }
        } else if (color) {
            part.color = color;
        }
        return part;
    }).filter(Boolean);
}
