/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Models of NewTek LightWave 3D: the older LWOB, and LWO2 since version 6
// http://paulbourke.net/dataformats/lightwave/

const LWO_TYPES = { LWOB: "Up to version 5", LWLO: "Up to version 5, with layers", LWO2: "Version 6 to 2015", LWO3: "Since version 2018" };
const LWO_CHUNKS = {
    SRFS: "Names of surfaces", TAGS: "Names of surfaces and parts", PNTS: "Points", POLS: "Polygons", PTAG: "Surfaces of polygons", SURF: "Surface", LAYR: "Layer", CLIP: "Image", ENVL: "Envelope", BBOX: "Bounds",
    VMAP: "Values of points", VMAD: "Values of corners", CRVS: "Curves", PCHS: "Patches", TEXT: "Text", DESC: "Description", ICON: "Icon"
};
const LWO_MAX_PARTS = 5000;

function parseLwo(reader) {
    const results = new ResultNode("LWO structure");
    try {
        const type = reader.getAsciiStringAt(8, 4), isOld = type === "LWOB" || type === "LWLO", chunks = results.add("Chunks", "");
        results.add("Type", describeEnum(type, LWO_TYPES));
        const model = { names: [], surfaces: new Map(), layers: [] }, end = Math.min(reader.length(), 8 + reader.uintBeAt(4));
        const getLayer = () => model.layers[model.layers.length - 1] || model.layers[model.layers.push({ points: new Float32Array(0), polygons: [], surfaces: [] }) - 1];
        if (8 + reader.uintBeAt(4) > reader.length()) {
            reader.addWarning("The file is truncated.");
        }
        for (let position = 12; position + 8 <= end;) {
            const name = reader.getAsciiStringAt(position, 4), size = reader.uintBeAt(position + 4), start = position + 8, chunkEnd = Math.min(end, start + size), node = chunks.add(name, (LWO_CHUNKS[name] ? LWO_CHUNKS[name] + ", " : "") + size + " bytes");
            switch (name) {
                case "SRFS":
                case "TAGS":
                    for (let p = start; p < chunkEnd;) {
                        const text = readLwoText(reader, p, chunkEnd);
                        model.names.push(text.value);
                        node.add(String(model.names.length), text.value);
                        p = text.end;
                    }
                    break;
                case "LAYR":
                    model.layers.push({ points: new Float32Array(0), polygons: [], surfaces: [] });
                    if (type !== "LWLO" && size > 16) {
                        node.add("Name", readLwoText(reader, start + 16, chunkEnd).value);
                    }
                    break;
                case "PNTS": {
                    let layer = getLayer();
                    if (layer.points.length > 0) {
                        layer = model.layers[model.layers.push({ points: null, polygons: [], surfaces: [] }) - 1];
                    }
                    layer.points = new Float32Array(Math.floor((chunkEnd - start) / 12) * 3);
                    for (let i = 0; i < layer.points.length; i++) {
                        // The Z axis points the other way.
                        layer.points[i] = reader.floatBeAt(start + i * 4) * (i % 3 === 2 ? -1 : 1);
                    }
                    node.add("Points", formatNumber(layer.points.length / 3));
                    break;
                }
                case "POLS": {
                    const layer = getLayer(), count = layer.polygons.length;
                    layer.firstPolygon = count;
                    readLwoPolygons(reader, layer, isOld ? start : start + 4, chunkEnd, isOld, isOld ? "FACE" : reader.getAsciiStringAt(start, 4));
                    node.add("Polygons", formatNumber(layer.polygons.length - count));
                    break;
                }
                case "PTAG":
                    node.add("Type", reader.getAsciiStringAt(start, 4));
                    if (reader.matches(start, "SURF")) {
                        const layer = getLayer();
                        for (let p = start + 4; p + 4 <= chunkEnd;) {
                            const index = readLwoIndex(reader, p);
                            layer.surfaces[(layer.firstPolygon || 0) + index.value] = reader.ushortBeAt(index.end);
                            p = index.end + 2;
                        }
                    }
                    break;
                case "SURF":
                    readLwoSurface(reader, node, start, chunkEnd, isOld, model);
                    break;
                case "TEXT":
                case "DESC":
                    node.add("Text", readLwoText(reader, start, chunkEnd).value);
                    break;
                case "CLIP":
                    for (let p = start + 4; p + 6 <= chunkEnd; p += 6 + reader.ushortBeAt(p + 4) + (reader.ushortBeAt(p + 4) & 1)) {
                        if (reader.matches(p, "STIL")) {
                            node.add("File", readLwoText(reader, p + 6, chunkEnd).value);
                        }
                    }
                    break;
            }
            position = start + size + (size & 1);
        }
        const parts = model.layers.flatMap((layer) => getLwoParts(layer, model));
        if (parts.length > 0) {
            addModelSize(results, parts);
            reader.setContent({ type: "model", parts });
        }
    } catch (e) {
        reader.addWarning("Error while reading LWO: " + e);
    }
    return results;
}

// Texts end with a zero, and have an even size.
function readLwoText(reader, position, end) {
    let zero = position;
    while (zero < end && reader.byteAt(zero) !== 0) {
        zero++;
    }
    return { value: reader.getStringAt(position, zero - position, "windows-1252"), end: zero + 1 + (zero + 1 - position & 1) };
}

// Numbers above 65279 take four bytes, the first of which is 255.
function readLwoIndex(reader, position) {
    return reader.byteAt(position) === 0xFF ? { value: reader.uintBeAt(position) & 0xFFFFFF, end: position + 4 } : { value: reader.ushortBeAt(position), end: position + 2 };
}

function readLwoPolygons(reader, layer, position, end, isOld, type) {
    while (position + 2 <= end) {
        const count = reader.ushortBeAt(position) & (isOld ? 0xFFFF : 0x3FF), polygon = [];
        position += 2;
        for (let i = 0; i < count && position + 2 <= end; i++) {
            const index = isOld ? { value: reader.ushortBeAt(position), end: position + 2 } : readLwoIndex(reader, position);
            polygon.push(index.value);
            position = index.end;
        }
        if (isOld && position + 2 <= end) {
            // A negative number means that polygons on top of this one follow, with a count of them.
            const surface = reader.shortBeAt(position);
            position += surface < 0 ? 4 : 2;
            layer.surfaces[layer.polygons.length] = Math.abs(surface) - 1;
        }
        // Bones and other kinds aren't surfaces.
        layer.polygons.push(type === "FACE" || type === "PTCH" || type === "SUBD" ? polygon : []);
    }
}

function readLwoSurface(reader, node, start, end, isOld, model) {
    const name = readLwoText(reader, start, end), surface = {};
    node.add("Name", name.value);
    for (let p = isOld ? name.end : readLwoText(reader, name.end, end).end; p + 6 <= end;) {
        const key = reader.getAsciiStringAt(p, 4), size = reader.ushortBeAt(p + 4), data = p + 6;
        if (key === "COLR") {
            surface.color = [ 0, 1, 2 ].map((i) => isOld ? reader.byteAt(data + i) / 255 : Math.max(0, Math.min(1, reader.floatBeAt(data + i * 4))));
            node.add("Color", "#" + toHex(surface.color.reduce((sum, value) => sum * 256 + Math.round(value * 255), 0), 6).replace(/^0x/i, ""));
        } else if (key === "VTRN" || (key === "TRAN" && !isOld)) {
            surface.opacity = 1 - reader.floatBeAt(data);
            node.add("Transparency", Number((1 - surface.opacity).toFixed(3)));
        } else if (key === "TIMG") {
            node.add("Texture", readLwoText(reader, data, data + size).value);
        }
        p = data + size + (size & 1);
    }
    model.surfaces.set(name.value, surface);
}

function getLwoParts({ points, polygons, surfaces }, model) {
    const groups = new Map(), pointCount = points.length / 3;
    polygons.forEach((polygon, i) => {
        if (polygon.length < 3 || polygon.some((index) => index >= pointCount)) {
            return;
        }
        const surface = surfaces[i] || 0;
        if (!groups.has(surface)) {
            groups.set(surface, new NumberList(Uint32Array));
        }
        addPolygon(groups.get(surface), polygon);
    });
    return Array.from(groups).slice(0, LWO_MAX_PARTS).map(([ surface, indices ]) => {
        const { color, opacity } = model.surfaces.get(model.names[surface]) || {}, part = smoothModel(points, indices.finish());
        if (color) {
            // Nothing would be visible of completely transparent surfaces, which usually have effects that aren't supported.
            part.color = color.concat(opacity === undefined ? 1 : Math.max(0.15, Math.min(1, opacity)));
        }
        return part;
    });
}
