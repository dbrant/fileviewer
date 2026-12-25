/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 OpenVDB volumes, for clouds, fire, and shapes. Each grid is a tree whose nodes have bit masks that tell which of their
 parts are nodes of the next level, and which are active. The values of the voxels come after the whole tree. They are
 used for clouds and fire. For everything else, the surface around all active voxels is shown.
 https://github.com/AcademySoftwareFoundation/openvdb/blob/master/openvdb/openvdb/tree/InternalNode.h
 https://github.com/AcademySoftwareFoundation/openvdb/blob/master/openvdb/openvdb/io/Compression.h
 */

const VDB_VALUE_SIZES = { float: 4, double: 8, int32: 4, int64: 8, vec3s: 12, vec3d: 24, vec3i: 12, bool: 1, ptdataidx32: 4, ptidx32: 4 };
const VDB_COMPRESSION = [ "Zip", "Only active values", "Blosc" ];
const VDB_COMPRESSED = 5, VDB_ONLY_ACTIVE = 2, VDB_BLOSC = 4;
const VDB_MAX_CELLS = 256, VDB_MAX_GRIDS = 1000, VDB_SMOOTHING_STEPS = 3, VDB_WINDOW_SIZE = 1 << 24;
// Names of grids that glow, best first
const VDB_HEAT_NAMES = [ /^(flames?|fire)$/i, /^heat$/i, /^temperature$/i ];

function parseVdb(reader) {
    const results = new ResultNode("VDB structure");
    try {
        const file = new VdbReader(reader, 8), header = results.add("Header", "");
        file.version = file.readInt();
        header.add("Version of the format", file.version);
        header.add("Version of the library", file.readInt() + "." + file.readInt());
        const hasOffsets = file.readByte() === 1;
        header.add("ID", file.readText(36));
        addVdbMetadata(header, file.readMetadata());
        const count = file.readInt(), grids = [], list = results.add("Grids", String(count));
        for (let i = 0; i < Math.min(count, VDB_MAX_GRIDS); i++) {
            const name = file.readString().split("\x1E")[0], type = file.readString(), instanceOf = file.readString(), start = file.readLong(), blocks = file.readLong(), end = file.readLong();
            const node = list.add(name || "Without a name", type), content = new VdbReader(reader, start, file.version), grid = { name, type, blocks, end };
            node.add("Offset", start);
            node.add("Offset of the values", blocks);
            node.add("Size", (end - start) + " bytes");
            if (instanceOf) {
                node.add("Shares its values with", instanceOf);
            }
            grid.compression = file.version >= 222 ? content.readInt() : 1;
            node.add("Compression", grid.compression === 0 ? "None" : describeFlags(grid.compression, VDB_COMPRESSION));
            grid.metadata = content.readMetadata();
            addVdbMetadata(node, grid.metadata);
            readVdbTransform(grid, content, node);
            grid.position = content.position;
            grids.push(grid);
            if (!hasOffsets) {
                reader.addWarning("Only the first grid of this file can be read.");
                break;
            }
            file.position = end;
        }
        // Several shapes can be shown together, but not several properties of the same cloud.
        const shapes = grids.filter(({ metadata }) => metadata.get("class") === "level set"), others = grids.filter(({ name }) => name === "density").concat(grids.filter(isVdbVolume), grids);
        const selected = shapes.length > 0 ? shapes : others.slice(0, 1), names = selected.map(({ name }) => name), parts = [];
        for (const grid of selected) {
            try {
                const heat = findVdbHeat(grids, grid), volume = makeVdbVolume(reader, grid, heat, file.version), part = volume || makeVdbSurface(new VdbTree(reader, grid, file.version), grid);
                if (volume && volume.hasHeat && heat !== grid) {
                    names.push(heat.name);
                }
                if (part) {
                    parts.push(part);
                }
            } catch (e) {
                reader.addWarning("The grid \"" + grid.name + "\" can't be shown: " + e.message);
            }
        }
        if (parts.length > 0) {
            addModelSize(results, parts);
            reader.setContent({ type: "model", parts, up: parts[0].up, note: grids.length > parts.length ? (names.length > 1 ? "Grids: " : "Grid: ") + names.join(", ") : undefined });
        }
    } catch (e) {
        reader.addWarning("Error while reading VDB: " + e);
    }
    return results;
}

// Level sets contain the distance to a surface instead.
function isVdbVolume({ type, metadata, isUnsupported }) {
    return /^Tree_(float|double)_/.test(type) && metadata.get("class") !== "level set" && !isUnsupported;
}

// Returns the grid with the fire that belongs to a cloud, or undefined.
function findVdbHeat(grids, { matrix }) {
    const candidates = grids.filter((grid) => isVdbVolume(grid) && grid.matrix.every((value, i) => value === matrix[i]));
    return VDB_HEAT_NAMES.map((pattern) => candidates.find(({ name }) => pattern.test(name))).find(Boolean);
}

class VdbReader {
    constructor(reader, position, version) {
        this.reader = reader;
        this.position = position;
        this.version = version;
    }

    readByte() {
        return this.reader.byteAt(this.position++);
    }

    readInt() {
        this.position += 4;
        return this.reader.intLeAt(this.position - 4);
    }

    readLong() {
        this.position += 8;
        return this.reader.longLeAt(this.position - 8);
    }

    readDoubles(count) {
        this.position += count * 8;
        return Array.from({ length: count }, (_, i) => this.reader.doubleLeAt(this.position - (count - i) * 8));
    }

    readText(length) {
        if (length < 0 || this.position + length > this.reader.length()) {
            throw new Error("Unexpected end of data.");
        }
        this.position += length;
        return decodeString(this.reader.bytesAt(this.position - length, length), "utf-8");
    }

    readString() {
        return this.readText(this.readInt());
    }

    readMetadata() {
        const result = new Map(), count = this.readInt();
        for (let i = 0; i < count; i++) {
            const name = this.readString(), type = this.readString(), size = this.readInt(), start = this.position, { reader } = this;
            const readList = (length, step, read) => Array.from({ length }, (_, k) => Number(read.call(reader, start + k * step).toPrecision(7))).join(", ");
            this.position += size;
            if (size < 0 || this.position > reader.length()) {
                throw new Error("Unexpected end of data.");
            }
            switch (type) {
                case "string":
                    result.set(name, decodeString(reader.bytesAt(start, size), "utf-8"));
                    break;
                case "bool":
                    result.set(name, reader.byteAt(start) ? "Yes" : "No");
                    break;
                case "int32":
                case "vec2i":
                case "vec3i":
                    result.set(name, readList(size / 4, 4, reader.intLeAt));
                    break;
                case "int64":
                    result.set(name, String(reader.longLeAt(start)));
                    break;
                case "float":
                case "vec2s":
                case "vec3s":
                    result.set(name, readList(size / 4, 4, reader.floatLeAt));
                    break;
                case "double":
                case "vec2d":
                case "vec3d":
                    result.set(name, readList(size / 8, 8, reader.doubleLeAt));
                    break;
                default:
                    result.set(name, size + " bytes");
            }
        }
        return result;
    }
}

function addVdbMetadata(node, metadata) {
    metadata.forEach((value, name) => node.add(name, value));
}

// Reads how the coordinates of the grid are turned into those of the scene.
function readVdbTransform(grid, content, node) {
    const type = content.readString(), round = (values) => values.map((value) => Number(value.toPrecision(6))).join(", ");
    let scale = [ 1, 1, 1 ], move = [ 0, 0, 0 ];
    grid.matrix = IDENTITY_MATRIX;
    if (/^(Uniform)?Scale(Translate)?Map$/.test(type)) {
        move = /Translate/.test(type) ? content.readDoubles(3) : move;
        scale = content.readDoubles(3);
        // The same information in other forms: size of voxels, inverse, squares, and half of the inverse
        content.position += 4 * 24;
        grid.matrix = makeModelMatrix(move, undefined, scale);
    } else if (type === "TranslationMap") {
        move = content.readDoubles(3);
        grid.matrix = makeModelMatrix(move);
    } else if (/^(Affine|Unitary)Map$/.test(type)) {
        grid.matrix = content.readDoubles(16);
    } else {
        grid.isUnsupported = true;
    }
    const child = node.add("Position in the scene", type);
    if (scale.some((value) => value !== 1)) {
        child.add("Size of voxels", round(scale));
    }
    if (move.some((value) => value !== 0)) {
        child.add("Location", round(move));
    }
}

class VdbTree {
    constructor(reader, grid, version) {
        const match = /^Tree_(.+?)((?:_\d+)+)(_HalfFloat)?$/.exec(grid.type);
        if (!match || !VDB_VALUE_SIZES[match[1]] || grid.isUnsupported) {
            throw new Error("Its type isn't supported.");
        }
        this.valueSize = VDB_VALUE_SIZES[match[1]];
        this.isNumber = match[1] === "float" || match[1] === "double";
        this.storedSize = match[3] ? this.valueSize / (match[1].endsWith("d") || match[1] === "double" ? 4 : 2) : this.valueSize;
        // How many bits of the coordinates each level has
        this.levels = match[2].substring(1).split("_").map(Number);
        this.bytes = reader.bytesAt(grid.position, grid.blocks - grid.position);
        this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.length);
        this.compression = grid.compression;
        this.version = version;
        this.position = 0;
        this.background = 0;
        // Active parts as x, y, z, and size, and the leaves as x, y, z, and the position of their mask
        this.tiles = new NumberList(Int32Array);
        this.tileValues = new NumberList(Float64Array);
        this.leaves = new NumberList(Int32Array);
        this.readBoxes();
    }

    readInt() {
        this.position += 4;
        return this.view.getInt32(this.position - 4, true);
    }

    readBoxes() {
        // The number of buffers
        this.position += 4;
        this.background = this.readValue();
        const tileCount = this.readInt(), childCount = this.readInt(), size = 1 << this.levels.reduce((sum, bits) => sum + bits, 0);
        for (let i = 0; i < tileCount; i++) {
            const [ x, y, z ] = [ this.readInt(), this.readInt(), this.readInt() ];
            const value = this.readValue();
            if (this.bytes[this.position++]) {
                this.addTile(x, y, z, size, value);
            }
        }
        for (let i = 0; i < childCount; i++) {
            const [ x, y, z ] = [ this.readInt(), this.readInt(), this.readInt() ];
            this.readNode(0, x, y, z);
        }
    }

    readValue() {
        this.position += this.valueSize;
        return !this.isNumber ? 0 : this.valueSize === 8 ? this.view.getFloat64(this.position - 8, true) : this.view.getFloat32(this.position - 4, true);
    }

    addTile(x, y, z, size, value) {
        this.tiles.push3(x, y, z);
        this.tiles.push(size);
        this.tileValues.push(value);
    }

    readNode(level, x, y, z) {
        const bits = this.levels[level], maskSize = 1 << (bits * 3 - 3), { bytes } = this;
        if (this.position + maskSize > bytes.length) {
            throw new Error("Its tree is damaged.");
        }
        if (level === this.levels.length - 1) {
            this.leaves.push3(x, y, z);
            this.leaves.push(this.position);
            this.position += maskSize;
            return;
        }
        const children = this.position, values = children + maskSize, childBits = this.levels.slice(level + 1).reduce((sum, value) => sum + value, 0), mask = (1 << bits) - 1;
        this.position += maskSize * 2;
        const hasTiles = this.isNumber && this.version >= 222 && bytes.subarray(values, values + maskSize).some((value, i) => value & ~bytes[children + i]);
        const { numbers, isPacked } = this.readValues(children, values, maskSize, hasTiles);
        let activeCount = 0;
        for (let i = 0; i < maskSize * 8; i++) {
            const isChild = bytes[children + (i >> 3)] >> (i & 7) & 1, isActive = bytes[values + (i >> 3)] >> (i & 7) & 1;
            if (isChild || isActive) {
                const cx = x + ((i >> (bits * 2)) << childBits), cy = y + ((i >> bits & mask) << childBits), cz = z + ((i & mask) << childBits);
                if (isChild) {
                    this.readNode(level + 1, cx, cy, cz);
                } else {
                    this.addTile(cx, cy, cz, 1 << childBits, numbers ? numbers[isPacked ? activeCount : i] : 0);
                }
            }
            activeCount += isActive;
        }
    }

    countBits(start, size) {
        let count = 0;
        for (let i = start; i < start + size; i++) {
            for (let value = this.bytes[i]; value; value &= value - 1) {
                count++;
            }
        }
        return count;
    }

    // Reads the values of a node, or just skips them. If they are packed, only those of the active parts exist.
    readValues(children, values, maskSize, isWanted) {
        let count = maskSize * 8, isPacked = false;
        if (this.version >= 222) {
            // Which of the inactive values are stored
            const kind = this.bytes[this.position++];
            this.position += (kind === 2 || kind === 4 ? 1 : kind === 5 ? 2 : 0) * this.valueSize + (kind >= 3 && kind <= 5 ? maskSize : 0);
            if ((this.compression & VDB_ONLY_ACTIVE) && kind !== 6) {
                count = this.countBits(values, maskSize);
                isPacked = true;
            }
        } else {
            count -= this.countBits(children, maskSize);
        }
        let size = count * this.storedSize, isCompressed = false;
        if (count === 0 && this.storedSize < this.valueSize) {
            // Nothing is written for no values with half the precision, but there is a size of 0 otherwise.
        } else if (this.compression & VDB_COMPRESSED) {
            // Values that can't be compressed have a negative size.
            size = Number(this.view.getBigInt64(this.position, true));
            this.position += 8;
            isCompressed = size > 0;
            size = Math.abs(size);
        }
        const start = this.position;
        this.position += size;
        if (!isWanted) {
            return { numbers: null, isPacked };
        }
        if (this.position > this.bytes.length) {
            throw new Error("Its values are damaged.");
        }
        let bytes = this.bytes.subarray(start, this.position);
        const unpackedSize = count * this.storedSize;
        if (isCompressed) {
            bytes = this.compression & VDB_BLOSC ? unpackBlosc(bytes, unpackedSize) : inflate(bytes, { size: unpackedSize }).data;
        }
        return { numbers: this.decodeNumbers(bytes, count), isPacked };
    }

    decodeNumbers(bytes, count) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), numbers = new Float32Array(count), half = getHalfFloatTable(), { storedSize } = this;
        if (bytes.length < count * storedSize) {
            throw new Error("Its values are damaged.");
        }
        for (let i = 0; i < count; i++) {
            numbers[i] = storedSize === 2 ? half[view.getUint16(i * 2, true)] : storedSize === 4 ? view.getFloat32(i * 4, true) : view.getFloat64(i * 8, true);
        }
        return numbers;
    }

    // Calls a function with the location of each leaf, its values, whether these are packed, and the mask of its active
    // voxels. The leaves are in the same order as in the tree. After this, the tree itself can't be read anymore.
    readLeaves(reader, { blocks, end }, callback) {
        const { data, length } = this.leaves, maskSize = 1 << (this.levels[this.levels.length - 1] * 3 - 3), largest = maskSize * 8 * (this.valueSize + 1) + 1000;
        let start = blocks;
        this.position = this.bytes.length;
        for (let i = 0; i < length; i += 4) {
            if (this.position + largest > this.bytes.length && (i === 0 || start + this.bytes.length < end)) {
                start += i === 0 ? 0 : this.position;
                this.position = 0;
                this.bytes = reader.bytesAt(start, Math.min(VDB_WINDOW_SIZE, end - start));
                this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.length);
            }
            const mask = this.position;
            this.position += maskSize;
            const { numbers, isPacked } = this.readValues(0, mask, maskSize, true);
            callback(data[i], data[i + 1], data[i + 2], numbers, isPacked, this.bytes.subarray(mask, mask + maskSize));
        }
    }

    // Returns the lowest and highest coordinates of everything that is active, or null.
    getBounds() {
        const { tiles, leaves, levels } = this, low = [ Infinity, Infinity, Infinity ], high = [ -Infinity, -Infinity, -Infinity ];
        const extend = (data, i, size) => {
            for (let k = 0; k < 3; k++) {
                low[k] = Math.min(low[k], data[i + k]);
                high[k] = Math.max(high[k], data[i + k] + size);
            }
        };
        for (let i = 0; i < tiles.length; i += 4) {
            extend(tiles.data, i, tiles.data[i + 3]);
        }
        for (let i = 0; i < leaves.length; i += 4) {
            extend(leaves.data, i, 1 << levels[levels.length - 1]);
        }
        return high[0] > low[0] ? { low, high } : null;
    }
}

// Makes a cloud from a grid, and optionally another one with its fire. Returns null if the grid is something else.
function makeVdbVolume(reader, grid, heatGrid, version) {
    if (!isVdbVolume(grid) || version < 222) {
        return null;
    }
    const tree = new VdbTree(reader, grid, version), bounds = tree.getBounds();
    // The outside of a shape has a distance instead of 0.
    if (!bounds || tree.background !== 0) {
        return null;
    }
    const { low, high } = bounds, { matrix, metadata } = grid, step = getVolumeStep(high.map((value, k) => value - low[k]));
    // An empty cell at each side
    const size = high.map((value, k) => Math.ceil((value - low[k]) / step) + 2);
    let density, heat = null;
    try {
        density = readVdbCells(tree, grid, reader, low, size, step);
    } catch (e) {
        reader.addWarning("Only the surface of the grid \"" + grid.name + "\" can be shown: " + e.message);
        return null;
    }
    if (heatGrid === grid) {
        heat = density.slice();
    } else if (heatGrid) {
        try {
            heat = readVdbCells(new VdbTree(reader, heatGrid, version), heatGrid, reader, low, size, step);
        } catch (e) {
            reader.addWarning("The grid \"" + heatGrid.name + "\" can't be shown: " + e.message);
        }
    }
    // The values belong to the centers of the voxels.
    const toScene = multiplyMatrices(matrix, makeModelMatrix(low.map((value) => value - step - 0.5), undefined, size.map((value) => value * step)));
    const corners = Array.from({ length: 8 }, (_, i) => [ 0, 1, 2 ].map((k) => (i >> k & 1 ? high[k] : low[k]) - 0.5)).flat();
    // Blender's axes are different from those of other programs.
    const up = metadata.has("file_base_resolution") || metadata.has("embergen_version") ? "z" : "y";
    const part = makeVolumePart({ density, heat, size, matrix: toScene, positions: transformModel(corners, matrix, false), up });
    return part && Object.assign(part, { up });
}

// Adds up the values of the active voxels in each cell of a box. X changes fastest.
function readVdbCells(tree, grid, reader, low, [ width, height, depth ], step) {
    const cells = new Float32Array(width * height * depth), { tiles, tileValues, levels } = tree, bits = levels[levels.length - 1], mask = (1 << bits) - 1, share = 1 / step ** 3;
    const toCell = (value, axis) => Math.floor((value - low[axis]) / step) + 1;
    for (let i = 0; i < tiles.length; i += 4) {
        const [ x, y, z, size ] = tiles.data.subarray(i, i + 4), value = tileValues.data[i / 4], start = [ x, y, z ].map((position, k) => Math.max(0, toCell(position, k))), last = [ x, y, z ].map((position, k) => Math.min([ width, height, depth ][k] - 1, toCell(position + size - 1, k)));
        for (let cz = start[2]; cz <= last[2]; cz++) {
            for (let cy = start[1]; cy <= last[1]; cy++) {
                const row = (cz * height + cy) * width;
                cells.fill(value, row + start[0], row + Math.max(start[0], last[0] + 1));
            }
        }
    }
    tree.readLeaves(reader, grid, (x, y, z, numbers, isPacked, active) => {
        for (let i = 0, next = 0; i <= mask * ((1 << bits * 2) + (1 << bits) + 1); i++) {
            if (active[i >> 3] >> (i & 7) & 1) {
                const value = numbers[isPacked ? next++ : i], cx = toCell(x + (i >> bits * 2), 0), cy = toCell(y + (i >> bits & mask), 1), cz = toCell(z + (i & mask), 2);
                if (cx >= 0 && cy >= 0 && cz >= 0 && cx < width && cy < height && cz < depth) {
                    cells[(cz * height + cy) * width + cx] += value * share;
                }
            }
        }
    });
    return cells;
}

/*
 Makes a surface around the active voxels. Large grids are reduced first. Each cube of eight neighbors that aren't all
 the same gets a vertex, and these are then smoothed, because otherwise the voxels would look like steps.
 */
function makeVdbSurface(tree, { matrix }) {
    const { tiles, leaves, bytes, levels } = tree, bounds = tree.getBounds(), leafBits = levels[levels.length - 1], leafMask = (1 << leafBits) - 1;
    if (!bounds) {
        return null;
    }
    const { low, high } = bounds;
    const step = Math.max(1, Math.ceil(Math.max(...high.map((value, k) => value - low[k])) / VDB_MAX_CELLS));
    // Two empty cells at each side
    const [ width, height, depth ] = high.map((value, k) => Math.ceil((value - low[k]) / step) + 4), cells = new Uint8Array(width * height * depth), toCell = (value, axis) => Math.floor((value - low[axis]) / step) + 2;
    for (let i = 0; i < tiles.length; i += 4) {
        const [ x, y, z, size ] = tiles.data.subarray(i, i + 4);
        for (let cx = toCell(x, 0); cx <= toCell(x + size - 1, 0); cx++) {
            for (let cy = toCell(y, 1); cy <= toCell(y + size - 1, 1); cy++) {
                const start = (cx * height + cy) * depth;
                cells.fill(1, start + toCell(z, 2), start + toCell(z + size - 1, 2) + 1);
            }
        }
    }
    for (let i = 0; i < leaves.length; i += 4) {
        const { data } = leaves, start = data[i + 3];
        for (let n = 0; n < 1 << leafBits * 3; n++) {
            if (bytes[start + (n >> 3)] >> (n & 7) & 1) {
                cells[(toCell(data[i] + (n >> leafBits * 2), 0) * height + toCell(data[i + 1] + (n >> leafBits & leafMask), 1)) * depth + toCell(data[i + 2] + (n & leafMask), 2)] = 1;
            }
        }
    }
    const strides = [ height * depth, depth, 1 ], corners = [ 0, 1, depth, depth + 1, height * depth, height * depth + 1, (height + 1) * depth, (height + 1) * depth + 1 ], vertices = new Int32Array(cells.length).fill(-1), positions = new NumberList(Float32Array, 1 << 16), indices = new NumberList(Uint32Array, 1 << 16);
    for (let x = 0; x < width - 1; x++) {
        for (let y = 0; y < height - 1; y++) {
            for (let z = 0, i = (x * height + y) * depth; z < depth - 1; z++, i++) {
                let sum = 0;
                for (let k = 0; k < 8; k++) {
                    sum += cells[i + corners[k]];
                }
                if (sum > 0 && sum < 8) {
                    vertices[i] = positions.length / 3;
                    positions.push3(x + 0.5, y + 0.5, z + 0.5);
                }
            }
        }
    }
    // A face between two neighbors, of which only one is active, has the vertices of the four cubes around it as corners.
    for (let i = strides[0]; i < cells.length - strides[0]; i++) {
        for (let axis = 0; axis < 3; axis++) {
            const a = cells[i], b = cells[i + strides[axis]];
            if (a !== b) {
                const u = strides[(axis + 1) % 3], v = strides[(axis + 2) % 3], quad = [ vertices[i], vertices[i - u], vertices[i - u - v], vertices[i - v] ];
                addPolygon(indices, a ? quad : quad.reverse());
            }
        }
    }
    let current = positions.finish();
    const faces = indices.finish();
    for (let repeat = 0; repeat < VDB_SMOOTHING_STEPS; repeat++) {
        const sums = new Float32Array(current.length), counts = new Uint8Array(current.length / 3);
        for (let i = 0; i < faces.length; i += 3) {
            for (let k = 0; k < 3; k++) {
                const from = faces[i + k], to = faces[i + (k + 1) % 3];
                for (let n = 0; n < 3; n++) {
                    sums[to * 3 + n] += current[from * 3 + n];
                }
                counts[to]++;
            }
        }
        current = sums.map((value, i) => counts[Math.floor(i / 3)] > 0 ? value / counts[Math.floor(i / 3)] : current[i]);
    }
    const normals = new Float32Array(current.length);
    for (let i = 0; i < faces.length; i += 3) {
        const [ a, b, c ] = [ faces[i] * 3, faces[i + 1] * 3, faces[i + 2] * 3 ], ux = current[b] - current[a], uy = current[b + 1] - current[a + 1], uz = current[b + 2] - current[a + 2], vx = current[c] - current[a], vy = current[c + 1] - current[a + 1], vz = current[c + 2] - current[a + 2];
        for (const vertex of [ a, b, c ]) {
            normals[vertex] += uy * vz - uz * vy;
            normals[vertex + 1] += uz * vx - ux * vz;
            normals[vertex + 2] += ux * vy - uy * vx;
        }
    }
    // Back to the coordinates of the grid, and then to those of the scene
    const toScene = multiplyMatrices(matrix, makeModelMatrix(low.map((value) => value + (0.5 - 2) * step), undefined, [ step, step, step ]));
    return { positions: transformModel(current, toScene, false), normals: transformModel(normals, toScene, true), indices: faces };
}
