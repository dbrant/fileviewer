/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// 3MF models for 3D printing, which are ZIP files with XML inside: https://github.com/3MFConsortium/spec_core

const THREEMF_MAX_FILE_SIZE = 1 << 29, THREEMF_MAX_DEPTH = 20, THREEMF_MAX_PARTS = 5000, THREEMF_MAIN_FILE = "3D/3dmodel.model";

function show3mf(zip, results) {
    new ThreeMfModel(zip).show(results);
}

class ThreeMfModel {
    constructor(zip) {
        this.zip = zip;
        this.reader = zip.reader;
        // Models by the name of their file
        this.files = new Map();
        this.parts = [];
        this.filaments = [];
        this.extruders = new Map();
    }

    extract(name) {
        const file = this.zip.files.find((item) => item.name.toLowerCase() === name.replace(/^\//, "").toLowerCase());
        return file && file.size <= THREEMF_MAX_FILE_SIZE ? this.zip.extract(file) : null;
    }

    show(results) {
        const main = this.getFile(THREEMF_MAIN_FILE);
        if (!main) {
            this.reader.addWarning("The model couldn't be unpacked.");
            return;
        }
        const node = results.add("Model", "");
        node.add("Unit", main.unit);
        main.metadata.filter(([ , value ]) => value).forEach(([ name, value ]) => node.add(name, value));
        this.readSlicerSettings(node);
        main.items.forEach(({ id, matrix, path }) => this.place(path || THREEMF_MAIN_FILE, id, matrix, 0, null));
        const objects = node.add("Objects", "");
        this.files.forEach((file) => file && file.objects.forEach((object) => {
            const item = objects.add(object.name || "Object " + object.id, object.components.length > 0 ? object.components.length + " components" : "");
            if (object.positions.length > 0) {
                item.add("Vertices", formatNumber(object.positions.length / 3));
                item.add("Triangles", formatNumber(object.indices.length / 3));
            }
        }));
        if (this.parts.length > 0) {
            addModelSize(node, this.parts);
            this.reader.setContent({ type: "model", parts: this.parts, up: "z" });
        }
    }

    // Programs for printing keep the colors of the materials in their own files.
    readSlicerSettings(node) {
        const settings = this.extract("Metadata/project_settings.config"), objects = this.extract("Metadata/model_settings.config"), prusa = this.extract("Metadata/Slic3r_PE.config");
        try {
            if (settings) {
                this.filaments = JSON.parse(decodeString(settings, "utf-8")).filament_colour || [];
            } else if (prusa) {
                const match = /^; (?:extruder|filament)_colour = (.*#.*)$/m.exec(decodeString(prusa, "utf-8"));
                this.filaments = match ? match[1].trim().split(";").map((color) => color.replace(/"/g, "")) : [];
            }
        } catch (e) {
            // The model is shown without them.
        }
        this.filaments = this.filaments.filter((color) => typeof color === "string");
        if (this.filaments.length > 0) {
            node.add("Filament colors", this.filaments.join(", "));
        }
        if (objects) {
            const tags = new XmlTagReader(objects);
            let object = null;
            while (tags.next()) {
                if (!tags.isEnd && (tags.name === "object" || tags.name === "part")) {
                    object = tags.getAttribute("id");
                } else if (tags.name === "metadata" && tags.getAttribute("key") === "extruder") {
                    this.extruders.set(object, Number(tags.getAttribute("value")));
                }
            }
        }
    }

    getFile(name) {
        const key = name.replace(/^\//, "");
        if (!this.files.has(key)) {
            this.files.set(key, null);
            const bytes = this.extract(key);
            if (bytes) {
                this.files.set(key, this.readModel(bytes));
            }
        }
        return this.files.get(key);
    }

    readModel(bytes) {
        const tags = new XmlTagReader(bytes), file = { unit: "millimeter", metadata: [], objects: new Map(), items: [], groups: new Map(), textures: new Map() };
        let object = null, group = null, isInBuild = false;
        const getMatrix = () => {
            const values = (tags.getAttribute("transform") || "").trim().split(/\s+/).map(Number);
            return values.length === 12 && values.every(Number.isFinite) ? [ values[0], values[1], values[2], 0, values[3], values[4], values[5], 0, values[6], values[7], values[8], 0, values[9], values[10], values[11], 1 ] : IDENTITY_MATRIX;
        };
        while (tags.next()) {
            if (tags.isEnd) {
                continue;
            }
            switch (tags.name) {
                case "model":
                    file.unit = tags.getAttribute("unit") || file.unit;
                    break;
                case "metadata": {
                    const name = tags.getAttribute("name");
                    if (name && !tags.isEmpty) {
                        file.metadata.push([ name, tags.readText() ]);
                    }
                    break;
                }
                case "object":
                    object = { id: tags.getAttribute("id"), name: tags.getAttribute("name"), group: tags.getAttribute("pid"), index: tags.getNumber("pindex") || 0, positions: new NumberList(Float32Array), indices: new NumberList(Uint32Array), materials: [], components: [] };
                    file.objects.set(object.id, object);
                    break;
                case "vertex":
                    if (object) {
                        object.positions.push3(tags.getNumber("x"), tags.getNumber("y"), tags.getNumber("z"));
                    }
                    break;
                case "triangle":
                    if (object) {
                        const start = tags.tag, paint = start.includes("paint_color") || start.includes("mmu_segmentation");
                        object.indices.push3(tags.getNumber("v1"), tags.getNumber("v2"), tags.getNumber("v3"));
                        if (paint || start.includes(" pid=") || start.includes(" p1=")) {
                            const p1 = tags.getNumber("p1"), p2 = tags.getNumber("p2"), p3 = tags.getNumber("p3");
                            object.materials[object.indices.length / 3 - 1] = { group: tags.getAttribute("pid"), corners: [ p1, isNaN(p2) ? p1 : p2, isNaN(p3) ? p1 : p3 ], paint: paint ? tags.getAttribute("paint_color") || tags.getAttribute("mmu_segmentation") : null };
                        }
                    }
                    break;
                case "component":
                    if (object) {
                        object.components.push({ id: tags.getAttribute("objectid"), matrix: getMatrix(), path: tags.getAttribute("path") });
                    }
                    break;
                case "build":
                    isInBuild = true;
                    break;
                case "item":
                    if (isInBuild) {
                        file.items.push({ id: tags.getAttribute("objectid"), matrix: getMatrix(), path: tags.getAttribute("path") });
                    }
                    break;
                case "basematerials":
                case "colorgroup":
                case "texture2dgroup":
                    group = { colors: [], positions: [], texture: tags.getAttribute("texid") };
                    file.groups.set(tags.getAttribute("id"), group);
                    break;
                case "base":
                case "color":
                    if (group) {
                        group.colors.push(parse3mfColor(tags.getAttribute(tags.name === "base" ? "displaycolor" : "color")));
                    }
                    break;
                case "tex2coord":
                    if (group) {
                        group.positions.push([ tags.getNumber("u"), 1 - tags.getNumber("v") ]);
                    }
                    break;
                case "texture2d":
                    file.textures.set(tags.getAttribute("id"), { path: tags.getAttribute("path"), type: tags.getAttribute("contenttype") });
                    break;
            }
        }
        return file;
    }

    getTexture(file, id) {
        const texture = file.textures.get(id);
        if (texture && texture.blob === undefined) {
            const bytes = texture.path ? this.extract(texture.path) : null;
            texture.blob = bytes ? new Blob([ bytes ], { type: texture.type || "image/png" }) : null;
        }
        return texture ? texture.blob : null;
    }

    place(path, id, matrix, depth, extruder) {
        const file = this.getFile(path), object = file && file.objects.get(id);
        if (!object || depth > THREEMF_MAX_DEPTH || this.parts.length > THREEMF_MAX_PARTS) {
            return;
        }
        const current = this.extruders.get(id) || extruder;
        object.components.forEach((component) => this.place(component.path || path, component.id, multiplyMatrices(matrix, component.matrix), depth + 1, current));
        if (object.indices.length === 0) {
            return;
        }
        if (!object.parts) {
            object.parts = this.makeParts(file, object, parse3mfColor(this.filaments[(current || 1) - 1]));
        }
        object.parts.forEach((part) => this.parts.push(Object.assign({}, part, { positions: transformModel(part.positions, matrix, false), normals: transformModel(part.normals, matrix, true), colors: part.colors && part.colors.slice(), texturePositions: part.texturePositions && part.texturePositions.slice() })));
    }

    // Makes one part for all triangles with colors, and one for each texture.
    makeParts(file, object, defaultColor) {
        const positions = object.positions.finish(), indices = object.indices.finish(), count = indices.length / 3, vertexCount = positions.length / 3;
        if (indices.some((index) => index >= vertexCount)) {
            this.reader.addWarning("An object is damaged.");
            return [];
        }
        const smooth = smoothModel(positions, indices), parts = new Map(), main = file.groups.get(object.group), paints = new Map();
        let hasColors = Boolean(defaultColor);
        for (let i = 0; i < count; i++) {
            const material = object.materials[i], group = material && file.groups.get(material.group) || main, texture = group && group.texture !== null ? group.texture : null;
            if (!parts.has(texture)) {
                parts.set(texture, { triangles: [], texturePositions: texture === null ? null : [], colors: texture === null ? [] : null });
            }
            const part = parts.get(texture);
            part.triangles.push(i);
            for (let k = 0; k < 3; k++) {
                const index = material && !isNaN(material.corners[k]) ? material.corners[k] : object.index;
                if (texture !== null) {
                    part.texturePositions.push(...(group.positions[index] || [ 0, 0 ]));
                    continue;
                }
                let color = group && group.colors[index];
                if (material && material.paint) {
                    if (!paints.has(material.paint)) {
                        paints.set(material.paint, parse3mfColor(this.filaments[get3mfPaint(material.paint) - 1]));
                    }
                    color = paints.get(material.paint) || color;
                }
                hasColors = hasColors || Boolean(color);
                part.colors.push(...(color || defaultColor || [ 176, 184, 200, 255 ]));
            }
        }
        const select = (values, triangles) => {
            const result = new Float32Array(triangles.length * 9);
            triangles.forEach((triangle, i) => result.set(values.subarray(triangle * 9, triangle * 9 + 9), i * 9));
            return result;
        };
        return Array.from(parts, ([ texture, { triangles, texturePositions, colors } ]) => {
            const part = { positions: select(smooth.positions, triangles), normals: select(smooth.normals, triangles) }, blob = texture !== null && this.getTexture(file, texture);
            if (blob) {
                Object.assign(part, { texture: blob, texturePositions: Float32Array.from(texturePositions) });
            } else if (texture === null && hasColors) {
                part.colors = Uint8Array.from(colors);
            }
            return part;
        });
    }
}

// Returns the bytes of a color such as "#RRGGBB" or "#RRGGBBAA", or null.
function parse3mfColor(text) {
    const match = /^#([\da-f]{6})([\da-f]{2})?$/i.exec(text || "");
    const value = match ? parseInt(match[1], 16) : 0;
    return match ? [ value >> 16, value >> 8 & 0xFF, value & 0xFF, match[2] ? parseInt(match[2], 16) : 255 ] : null;
}

/*
 Returns the number of the material that covers the largest part of a painted triangle. The digits are read from the
 end. The low two bits of each say how many times the triangle is divided, and if it isn't, the others are the material.
 */
function get3mfPaint(code) {
    const areas = new Map();
    let position = code.length;
    const read = (area) => {
        if (position <= 0 || area < 1e-6) {
            return;
        }
        const digit = parseInt(code[--position], 16), sides = digit & 3;
        if (sides > 0) {
            for (let i = 0; i <= sides; i++) {
                read(area / (sides + 1));
            }
            return;
        }
        const state = digit >> 2 === 3 ? 3 + (position > 0 ? parseInt(code[--position], 16) : 0) : digit >> 2;
        areas.set(state, (areas.get(state) || 0) + area);
    };
    read(1);
    return Array.from(areas).reduce((best, item) => item[1] > best[1] ? item : best, [ 0, 0 ])[0];
}
