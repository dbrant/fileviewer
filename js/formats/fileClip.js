/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Drawings of Clip Studio Paint. The file is a list of chunks. One of them is an SQLite database that describes the canvas
 and its layers, and has a picture of the whole drawing. The others have the pixels of the layers.
 */

const CLIP_CHUNKS = { Head: "Header", Exta: "Data of a layer", SQLi: "Database", Foot: "End of file" };
const CLIP_UNITS = [ "pixels", "cm", "mm", "inches", "points" ];
const CLIP_BLEND_MODES = [
    "Normal", "Darken", "Multiply", "Color burn", "Linear burn", "Subtract", "Darker color", "Lighten", "Screen", "Color dodge", "Glow dodge", "Add", "Add (glow)", "Lighter color",
    "Overlay", "Soft light", "Hard light", "Vivid light", "Linear light", "Pin light", "Hard mix", "Difference", "Exclusion", "Hue", "Saturation", "Color", "Brightness"
];
const CLIP_BLEND_DIVIDE = 36, CLIP_BLEND_PASS_THROUGH = 30;
const CLIP_LAYER_TYPES = { 0: "No pixels", 1: "Pixels", 2: "Mask", 3: "Pixels with a mask", 256: "All layers", 800: "Information about the story", 1584: "Paper", 4098: "Adjustment" };
const CLIP_MAX_DEPTH = 64;

function parseClip(reader) {
    const results = new ResultNode("CLIP structure");
    try {
        const chunks = new Map(), order = [];
        let position = reader.uintBeAt(20), database = null;
        while (position + 16 <= reader.length() && reader.matches(position, "CHNK")) {
            const type = reader.getStringAt(position + 4, 4), size = reader.ulongBeAt(position + 8);
            if (!chunks.has(type)) {
                chunks.set(type, { count: 0, size: 0 });
                order.push(type);
            }
            const chunk = chunks.get(type);
            chunk.count++;
            chunk.size += size;
            if (type === "SQLi") {
                database = { start: position + 16, size };
            }
            position += 16 + size;
        }
        const list = results.add("Chunks", order.reduce((sum, type) => sum + chunks.get(type).count, 0));
        order.forEach((type) => {
            const { count, size } = chunks.get(type);
            list.add(type, (CLIP_CHUNKS[type] || "Unknown") + ", " + (count > 1 ? count + " chunks, " : "") + size + " bytes");
        });
        if (!chunks.has("Foot")) {
            reader.addWarning("The end of the file is missing.");
        }
        if (database) {
            const tables = new SqliteDatabase(reader.subReader(database.start, database.size));
            readClipCanvas(reader, results, tables);
            readClipLayers(results, tables);
            const node = results.add("Tables of the database", tables.tables.length);
            tables.tables.forEach(({ name, columns }) => node.add(name, columns.length + " columns"));
        }
    } catch (e) {
        reader.addWarning("Error while reading CLIP: " + e);
    }
    return results;
}

// Returns the rows of a table as objects.
function readClipTable(database, name) {
    const table = database.getTable(name);
    return table ? database.readRows(table).map((row) => Object.fromEntries(table.columns.map((column, i) => [ column.name, row[i] ]))) : [];
}

function readClipCanvas(reader, results, database) {
    const [ project ] = readClipTable(database, "Project");
    if (project && project.ProjectInternalVersion) {
        results.add("Version", project.ProjectInternalVersion);
    }
    readClipTable(database, "Canvas").forEach((canvas) => {
        const node = results.add("Canvas", canvas.CanvasWidth + " x " + canvas.CanvasHeight + " " + (CLIP_UNITS[canvas.CanvasUnit] || ""));
        node.add("Resolution", canvas.CanvasResolution + " dpi");
        if (canvas.CanvasSrcProfileName) {
            node.add("Color profile", canvas.CanvasSrcProfileName);
        }
    });
    const [ preview ] = readClipTable(database, "CanvasPreview");
    if (preview && preview.ImageData instanceof Uint8Array) {
        const blob = addInnerPicture(results, "Preview", reader, preview.ImageData);
        if (blob) {
            reader.setContent({ type: "image", blob });
        }
    }
}

function describeClipLayer(layer) {
    if (layer.LayerFolder > 0 && layer.LayerType !== 256) {
        return "Folder";
    }
    if (layer.TextLayerString) {
        return "Text";
    }
    return layer.VectorNormalType !== undefined && layer.VectorNormalType !== null ? "Vectors" : CLIP_LAYER_TYPES[layer.LayerType] || "Type " + layer.LayerType;
}

// Returns the texts of a layer. If there are several, each has its size in front of it.
function readClipTexts(layer) {
    const list = layer.TextLayerStringArray, first = layer.TextLayerString, texts = [];
    if (list instanceof Uint8Array) {
        const reader = new DataReader(list);
        for (let position = 0; position + 4 <= list.length;) {
            const size = reader.uintLeAt(position);
            texts.push(decodeString(reader.bytesAt(position + 4, size), "utf-8"));
            position += 4 + size;
        }
    }
    return texts.length > 0 ? texts : first ? [ first instanceof Uint8Array ? decodeString(first, "utf-8") : first ] : [];
}

// Each layer has the numbers of the next one and of the first one inside it, from bottom to top.
function readClipLayers(results, database) {
    const layers = new Map(readClipTable(database, "Layer").map((layer) => [ layer.MainId, layer ])), visited = new Set();
    const parent = results.add("Layers", layers.size);
    const addLayers = (node, first, depth) => {
        const siblings = [];
        for (let layer = layers.get(first); layer && !visited.has(layer); layer = layers.get(layer.LayerNextIndex)) {
            visited.add(layer);
            siblings.push(layer);
        }
        siblings.reverse().forEach((layer) => {
            const child = node.add(layer.LayerName || (layer.LayerType === 256 ? "Canvas" : "Without a name"), describeClipLayer(layer));
            readClipTexts(layer).forEach((text) => child.add("Text", text));
            if (!(layer.LayerVisibility & 1)) {
                child.add("Visible", "No");
            }
            if (layer.LayerOpacity !== 256) {
                child.add("Opacity", Math.round(layer.LayerOpacity / 2.56) + "%");
            }
            if (layer.LayerComposite) {
                child.add("Blend mode", layer.LayerComposite === CLIP_BLEND_DIVIDE ? "Divide" : layer.LayerComposite === CLIP_BLEND_PASS_THROUGH ? "Pass through" : describeEnum(layer.LayerComposite, CLIP_BLEND_MODES));
            }
            if (layer.LayerClip) {
                child.add("Limited to the layer below", "Yes");
            }
            if (layer.LayerFirstChildIndex && depth < CLIP_MAX_DEPTH) {
                addLayers(child, layer.LayerFirstChildIndex, depth + 1);
            }
        });
    };
    readClipTable(database, "Canvas").forEach((canvas) => addLayers(parent, canvas.CanvasRootFolder, 0));
}
