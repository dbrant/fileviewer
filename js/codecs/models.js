/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Tools for reading 3D models. The parts of models are described in js/viewers/modelViewer.js.

// A list of numbers that grows as needed.
class NumberList {
    constructor(Type, capacity = 1024) {
        this.data = new Type(capacity);
        this.length = 0;
    }

    reserve(count) {
        const needed = this.length + count;
        if (needed > this.data.length) {
            const larger = new this.data.constructor(Math.max(needed, this.data.length * 2));
            larger.set(this.data);
            this.data = larger;
        }
    }

    push(value) {
        if (this.length === this.data.length) {
            this.reserve(1);
        }
        this.data[this.length++] = value;
    }

    push3(a, b, c) {
        this.reserve(3);
        this.data[this.length++] = a;
        this.data[this.length++] = b;
        this.data[this.length++] = c;
    }

    finish() {
        return this.data.length === this.length ? this.data : this.data.slice(0, this.length);
    }
}

// Reads words and numbers of text files, which can be very large.
class TextScanner {
    constructor(bytes, position = 0) {
        this.bytes = bytes;
        this.position = position;
    }

    isAtEnd() {
        return this.position >= this.bytes.length;
    }

    // Skips spaces and other control characters, but not the end of the line.
    skipSpaces() {
        const { bytes } = this;
        let position = this.position;
        while (bytes[position] <= 32 && bytes[position] !== 10 && bytes[position] !== 13) {
            position++;
        }
        this.position = position;
    }

    skipLine() {
        const { bytes } = this;
        let position = this.position;
        while (position < bytes.length && bytes[position] !== 10 && bytes[position] !== 13) {
            position++;
        }
        if (bytes[position] === 13 && bytes[position + 1] === 10) {
            position++;
        }
        this.position = position + 1;
    }

    isAtLineEnd() {
        this.skipSpaces();
        const byte = this.bytes[this.position];
        return byte === undefined || byte === 10 || byte === 13;
    }

    // Returns the next word of the line, or an empty string.
    word() {
        this.skipSpaces();
        const { bytes, position: start } = this;
        let position = start;
        while (position < bytes.length && bytes[position] > 32) {
            position++;
        }
        this.position = position;
        return String.fromCharCode.apply(null, bytes.subarray(start, Math.min(position, start + 1000)));
    }

    // Returns the rest of the line.
    line() {
        this.skipSpaces();
        const start = this.position;
        this.skipLine();
        return decodeText(this.bytes.slice(start, Math.min(this.position, start + 10000))).trim();
    }

    skipWhiteSpace() {
        const { bytes } = this;
        while (bytes[this.position] <= 32) {
            this.position++;
        }
    }

    // Returns the next number of the line, or NaN.
    number() {
        this.skipSpaces();
        const { bytes } = this;
        let position = this.position, value = 0, digits = 0, exponent = 0, isNegative = false, byte = bytes[position];
        if (byte === 45 || byte === 43) {
            isNegative = byte === 45;
            byte = bytes[++position];
        }
        while (byte >= 48 && byte <= 57) {
            value = value * 10 + byte - 48;
            digits++;
            byte = bytes[++position];
        }
        if (byte === 46) {
            byte = bytes[++position];
            while (byte >= 48 && byte <= 57) {
                value = value * 10 + byte - 48;
                digits++;
                exponent--;
                byte = bytes[++position];
            }
        }
        if (digits === 0) {
            // Texts such as "nan"
            while (position < bytes.length && bytes[position] > 32) {
                position++;
            }
            this.position = position;
            return NaN;
        }
        if (byte === 101 || byte === 69) {
            let sign = 1, power = 0;
            byte = bytes[++position];
            if (byte === 45 || byte === 43) {
                sign = byte === 45 ? -1 : 1;
                byte = bytes[++position];
            }
            while (byte >= 48 && byte <= 57) {
                power = power * 10 + byte - 48;
                byte = bytes[++position];
            }
            exponent += sign * power;
        }
        this.position = position;
        if (exponent !== 0) {
            value = exponent < 0 && exponent > -23 ? value / 10 ** -exponent : value * 10 ** exponent;
        }
        return isNegative ? -value : value;
    }
}

// Adds the triangles of a polygon, whose corners are given as numbers of vertices.
function addPolygon(indices, corners, count = corners.length) {
    for (let i = 2; i < count; i++) {
        indices.push3(corners[0], corners[i - 1], corners[i]);
    }
}

/*
 Makes triangles from a flat polygon of any shape. It has a list of loops, each with points as [ x, y ]. The first one is
 the outline, and the others are holes. Returns the corners of the triangles, as numbers of points in the order of all loops.
 */
function triangulatePolygon(loops) {
    const points = [].concat(...loops), result = [];
    const cross = (a, b, c) => (points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) - (points[b][1] - points[a][1]) * (points[c][0] - points[a][0]);
    const isSame = (a, b) => points[a][0] === points[b][0] && points[a][1] === points[b][1];
    const isInside = (a, b, c, p) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
    let start = 0;
    const lists = loops.map((loop, n) => {
        const list = loop.map((_, i) => start + i), area = loop.reduce((sum, [ x, y ], i) => {
            const [ nextX, nextY ] = loop[(i + 1) % loop.length];
            return sum + x * nextY - nextX * y;
        }, 0);
        start += loop.length;
        // The outline has to be counterclockwise, and the holes clockwise.
        return (area > 0) === (n === 0) ? list : list.reverse();
    });
    const outline = lists[0], getRight = (list) => list.reduce((best, p) => points[p][0] > points[best][0] ? p : best, list[0]);
    // Connects each hole to the outline, beginning at the right.
    const holes = lists.slice(1).filter((list) => list.length > 2).map((list) => ({ list, right: getRight(list) })).sort((a, b) => points[b.right][0] - points[a.right][0]);
    for (const { list, right } of holes) {
        const [ x, y ] = points[right];
        let nearest = Infinity, position = -1;
        outline.forEach((a, i) => {
            const b = outline[(i + 1) % outline.length], [ ax, ay ] = points[a], [ bx, by ] = points[b];
            if (ay <= y && by >= y && ay !== by) {
                const crossing = ax + (y - ay) / (by - ay) * (bx - ax);
                if (crossing >= x && crossing < nearest) {
                    nearest = crossing;
                    position = ax > bx ? i : (i + 1) % outline.length;
                }
            }
        });
        if (position < 0) {
            continue;
        }
        // If other corners are in the way, use the one with the smallest angle.
        const end = points[outline[position]], limit = [ nearest, y ], getSide = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), isBelow = end[1] < y;
        let slope = Infinity, best = position;
        outline.forEach((p, i) => {
            const point = points[p], triangle = isBelow ? [ points[right], end, limit ] : [ points[right], limit, end ];
            const last = outline[(i + outline.length - 1) % outline.length], next = outline[(i + 1) % outline.length], isLeft = cross(last, p, right) >= 0, isNextLeft = cross(p, next, right) >= 0;
            // Points can occur twice, at the connections to other holes. Only one of them is on the right side.
            const isOpen = cross(last, p, next) >= 0 ? isLeft && isNextLeft : isLeft || isNextLeft;
            if (isOpen && point[0] >= x && triangle.every((corner, k) => getSide(corner, triangle[(k + 1) % 3], point) >= 0)) {
                const value = point[0] === x ? Infinity : Math.abs(point[1] - y) / (point[0] - x);
                if (value < slope || (value === slope && point[0] < points[outline[best]][0])) {
                    slope = value;
                    best = i;
                }
            }
        });
        const first = list.indexOf(right);
        outline.splice(best + 1, 0, ...list.slice(first), ...list.slice(0, first + 1), outline[best]);
    }
    // Cuts off corners that have no other point inside.
    let i = 0, failures = 0;
    while (outline.length > 2) {
        const count = outline.length, a = outline[(i + count - 1) % count], b = outline[i % count], c = outline[(i + 1) % count], area = cross(a, b, c);
        const isEar = area > 0 && !outline.some((p) => p !== a && p !== b && p !== c && !isSame(p, a) && !isSame(p, b) && !isSame(p, c) && isInside(a, b, c, p));
        if (isEar || area === 0 || failures > count) {
            if (area > 0) {
                result.push(a, b, c);
            }
            outline.splice(i % count, 1);
            failures = 0;
            // Goes on with the next corner but one, which makes fewer thin triangles.
            i = i % count + (isEar ? 1 : 0);
        } else {
            i = (i + 1) % count;
            failures++;
        }
    }
    return result;
}

/*
 Returns new positions and normals that are smooth within a limited angle, for a model whose vertices are shared by faces.
 Returns { positions, normals, sources }, where sources has the original number of each vertex.
 */
function smoothModel(positions, indices, maxAngle = 40) {
    const faceCount = Math.floor(indices.length / 3), faceNormals = new Float32Array(faceCount * 3), vertexCount = positions.length / 3, starts = new Uint32Array(vertexCount + 1);
    for (let f = 0; f < faceCount; f++) {
        const a = indices[f * 3] * 3, b = indices[f * 3 + 1] * 3, c = indices[f * 3 + 2] * 3;
        const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2], vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
        faceNormals[f * 3] = uy * vz - uz * vy;
        faceNormals[f * 3 + 1] = uz * vx - ux * vz;
        faceNormals[f * 3 + 2] = ux * vy - uy * vx;
        for (let k = 0; k < 3; k++) {
            starts[indices[f * 3 + k] + 1]++;
        }
    }
    for (let i = 0; i < vertexCount; i++) {
        starts[i + 1] += starts[i];
    }
    const faces = new Uint32Array(indices.length), next = starts.slice();
    for (let i = 0; i < faceCount * 3; i++) {
        faces[next[indices[i]]++] = Math.floor(i / 3);
    }
    const limit = Math.cos(maxAngle * Math.PI / 180), newPositions = new Float32Array(faceCount * 9), normals = new Float32Array(faceCount * 9);
    for (let i = 0; i < faceCount * 3; i++) {
        const vertex = indices[i], f = Math.floor(i / 3) * 3, nx = faceNormals[f], ny = faceNormals[f + 1], nz = faceNormals[f + 2], length = Math.hypot(nx, ny, nz) || 1;
        let x = 0, y = 0, z = 0;
        // Vertices with an extreme number of faces would take too long.
        for (let j = starts[vertex], end = Math.min(starts[vertex + 1], j + 64); j < end; j++) {
            const g = faces[j] * 3, gx = faceNormals[g], gy = faceNormals[g + 1], gz = faceNormals[g + 2], other = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
            if ((nx * gx + ny * gy + nz * gz) >= limit * length * other) {
                x += gx;
                y += gy;
                z += gz;
            }
        }
        newPositions[i * 3] = positions[vertex * 3];
        newPositions[i * 3 + 1] = positions[vertex * 3 + 1];
        newPositions[i * 3 + 2] = positions[vertex * 3 + 2];
        const sum = Math.hypot(x, y, z) || 1;
        normals[i * 3] = x / sum;
        normals[i * 3 + 1] = y / sum;
        normals[i * 3 + 2] = z / sum;
    }
    return { positions: newPositions, normals };
}

// Applies a matrix with 16 numbers, column by column, to positions or normals.
function transformModel(values, m, isNormal) {
    const result = new Float32Array(values.length);
    for (let i = 0; i + 2 < values.length; i += 3) {
        const x = values[i], y = values[i + 1], z = values[i + 2], move = isNormal ? 0 : 1;
        result[i] = m[0] * x + m[4] * y + m[8] * z + m[12] * move;
        result[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13] * move;
        result[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14] * move;
    }
    return result;
}

// Returns the matrix that applies b first, and then a.
function multiplyMatrices(a, b) {
    const result = new Array(16);
    for (let column = 0; column < 4; column++) {
        for (let row = 0; row < 4; row++) {
            result[column * 4 + row] = a[row] * b[column * 4] + a[4 + row] * b[column * 4 + 1] + a[8 + row] * b[column * 4 + 2] + a[12 + row] * b[column * 4 + 3];
        }
    }
    return result;
}

const IDENTITY_MATRIX = [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];

// Returns the matrix of a scale, then a rotation (as a quaternion x, y, z, w), and then a move.
function makeModelMatrix([ tx, ty, tz ] = [ 0, 0, 0 ], [ x, y, z, w ] = [ 0, 0, 0, 1 ], [ sx, sy, sz ] = [ 1, 1, 1 ]) {
    return [
        (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
        2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
        2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
        tx, ty, tz, 1
    ];
}

// Adds the size of a model to the structure.
function addModelSize(node, parts) {
    const low = [ Infinity, Infinity, Infinity ], high = [ -Infinity, -Infinity, -Infinity ];
    parts.forEach(({ positions }) => {
        for (let i = 0; i < positions.length; i++) {
            const axis = i % 3, value = positions[i];
            low[axis] = value < low[axis] ? value : low[axis];
            high[axis] = value > high[axis] ? value : high[axis];
        }
    });
    if (high[0] >= low[0]) {
        node.add("Size", low.map((value, i) => Number((high[i] - value).toPrecision(6))).join(" x "));
    }
}
