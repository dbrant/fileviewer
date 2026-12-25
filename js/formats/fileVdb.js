/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 OpenVDB volumes, for clouds, fire, and shapes. Each grid is a tree whose nodes have bit masks that tell which of their
 parts are nodes of the next level, and which are active. The values of the voxels are separate from this and usually
 compressed, so they aren't read. What is shown is the surface around all active voxels.
 https://github.com/AcademySoftwareFoundation/openvdb/blob/master/openvdb/openvdb/tree/InternalNode.h
 */

const VDB_VALUE_SIZES = { float: 4, double: 8, int32: 4, int64: 8, vec3s: 12, vec3d: 24, vec3i: 12, bool: 1, ptdataidx32: 4, ptidx32: 4 };
const VDB_COMPRESSION = [ "Zip", "Only active values", "Blosc" ];
const VDB_MAX_CELLS = 256, VDB_MAX_GRIDS = 1000, VDB_SMOOTHING_STEPS = 3;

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
            const node = list.add(name || "Without a name", type), content = new VdbReader(reader, start, file.version), grid = { name, type, blocks };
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
        const shapes = grids.filter(({ metadata }) => metadata.get("class") === "level set"), selected = shapes.length > 0 ? shapes : grids.filter(({ name }) => name === "density").concat(grids).slice(0, 1), parts = [];
        for (const grid of selected) {
            try {
                const part = makeVdbSurface(new VdbTree(reader, grid, file.version).readBoxes(), grid);
                if (part) {
                    parts.push(part);
                }
            } catch (e) {
                reader.addWarning("The grid \"" + grid.name + "\" can't be shown: " + e.message);
            }
        }
        if (parts.length > 0) {
            addModelSize(results, parts);
            reader.setContent({ type: "model", parts, note: grids.length > parts.length ? "Grid: " + selected.map(({ name }) => name).join(", ") : undefined });
        }
    } catch (e) {
        reader.addWarning("Error while reading VDB: " + e);
    }
    return results;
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
        this.storedSize = match[3] ? this.valueSize / (match[1].endsWith("d") || match[1] === "double" ? 4 : 2) : this.valueSize;
        // How many bits of the coordinates each level has
        this.levels = match[2].substring(1).split("_").map(Number);
        this.bytes = reader.bytesAt(grid.position, grid.blocks - grid.position);
        this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.length);
        this.compression = grid.compression;
        this.version = version;
        this.position = 0;
        // Active parts as x, y, z, and size, and the leaves as x, y, z, and the position of their mask
        this.tiles = new NumberList(Int32Array);
        this.leaves = new NumberList(Int32Array);
    }

    readInt() {
        this.position += 4;
        return this.view.getInt32(this.position - 4, true);
    }

    readBoxes() {
        // The number of buffers and the value of the background
        this.position += 4 + this.valueSize;
        const tileCount = this.readInt(), childCount = this.readInt(), size = 1 << this.levels.reduce((sum, bits) => sum + bits, 0);
        for (let i = 0; i < tileCount; i++) {
            const [ x, y, z ] = [ this.readInt(), this.readInt(), this.readInt() ];
            this.position += this.valueSize;
            if (this.bytes[this.position++]) {
                this.addTile(x, y, z, size);
            }
        }
        for (let i = 0; i < childCount; i++) {
            const [ x, y, z ] = [ this.readInt(), this.readInt(), this.readInt() ];
            this.readNode(0, x, y, z);
        }
        return this;
    }

    addTile(x, y, z, size) {
        this.tiles.push3(x, y, z);
        this.tiles.push(size);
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
        this.skipValues(children, values, maskSize);
        for (let i = 0; i < maskSize * 8; i++) {
            const isChild = bytes[children + (i >> 3)] >> (i & 7) & 1, isActive = bytes[values + (i >> 3)] >> (i & 7) & 1;
            if (isChild || isActive) {
                const cx = x + ((i >> (bits * 2)) << childBits), cy = y + ((i >> bits & mask) << childBits), cz = z + ((i & mask) << childBits);
                if (isChild) {
                    this.readNode(level + 1, cx, cy, cz);
                } else {
                    this.addTile(cx, cy, cz, 1 << childBits);
                }
            }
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

    // Skips the values of the parts of a node that have no child.
    skipValues(children, values, maskSize) {
        let count = maskSize * 8;
        if (this.version >= 222) {
            // Which of the inactive values are stored
            const kind = this.bytes[this.position++];
            this.position += (kind === 2 || kind === 4 ? 1 : kind === 5 ? 2 : 0) * this.valueSize + (kind >= 3 && kind <= 5 ? maskSize : 0);
            if ((this.compression & 2) && kind !== 6) {
                count = this.countBits(values, maskSize);
            }
        } else {
            count -= this.countBits(children, maskSize);
        }
        if (count === 0 && this.storedSize < this.valueSize) {
            // Nothing is written for no values with half the precision, but there is a size of 0 otherwise.
        } else if (this.compression & 5) {
            const size = Number(this.view.getBigInt64(this.position, true));
            this.position += 8 + Math.abs(size);
        } else {
            this.position += count * this.storedSize;
        }
    }
}

/*
 Makes a surface around the active voxels. Large grids are reduced first. Each cube of eight neighbors that aren't all
 the same gets a vertex, and these are then smoothed, because otherwise the voxels would look like steps.
 */
function makeVdbSurface({ tiles, leaves, bytes, levels }, { matrix }) {
    const low = [ Infinity, Infinity, Infinity ], high = [ -Infinity, -Infinity, -Infinity ], leafBits = levels[levels.length - 1], leafSize = 1 << leafBits, leafMask = leafSize - 1;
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
        extend(leaves.data, i, leafSize);
    }
    if (!(high[0] > low[0])) {
        return null;
    }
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
