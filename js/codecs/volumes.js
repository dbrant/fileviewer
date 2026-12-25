/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Prepares clouds, smoke, and fire for the viewer of 3D models. The viewer gets three bytes for each cell: the square root
 of the density, the light that arrives from the sun, and the heat. The light doesn't depend on the point of view, so
 it's calculated only once.
 */

const VOLUME_MAX_SIDE = 512, VOLUME_MAX_CELLS = 1 << 25;
// The sun is above, to the front left.
const VOLUME_SUN = [ -0.45, 0.8, 0.4 ];
// How much of the light is absorbed on the way through an average part, on a logarithmic scale
const VOLUME_CLOUD_DEPTH = 7, VOLUME_SMOKE_DEPTH = 2.5;

// Returns how many voxels to combine along each side, so that the volume isn't too large.
function getVolumeStep(size) {
    let step = Math.max(1, Math.ceil(Math.max(...size) / VOLUME_MAX_SIDE));
    while (size.reduce((product, value) => product * (Math.ceil(value / step) + 2), 1) > VOLUME_MAX_CELLS) {
        step++;
    }
    return step;
}

/*
 Returns the part of a model for a volume, or null if it's empty.
     density, heat   Float32Array with a value for each cell, of which X changes fastest. The heat can be null.
     size            Number of cells along each axis.
     matrix          Turns coordinates from 0 to 1 into those of the scene.
     positions       Coordinates of the corners in the scene.
     up              The axis that points up in the scene: "y" or "z".
 */
function makeVolumePart({ density, heat, size, matrix, positions, up }) {
    const high = getVolumeHigh(density), hottest = heat ? getVolumeHigh(heat) : 0;
    if (high === 0) {
        return null;
    }
    for (let i = 0; i < density.length; i++) {
        density[i] = Math.min(1, density[i] / high);
    }
    const extinction = (hottest > 0 ? VOLUME_SMOKE_DEPTH : VOLUME_CLOUD_DEPTH) / getVolumeDepth(density, size), cells = new Uint8Array(density.length * 3);
    for (let i = 0, o = 0; i < density.length; i++, o += 3) {
        // Rounded up, so that thin parts don't disappear
        cells[o] = Math.ceil(Math.sqrt(density[i]) * 255);
        cells[o + 2] = hottest > 0 ? Math.min(255, heat[i] / hottest * 255) : 0;
    }
    addVolumeLight(cells, density, size, getVolumeSun(matrix, size, up), extinction);
    return { mode: "volume", positions, cells, size, matrix, extinction, hasHeat: hottest > 0 };
}

// Returns a value that only a few of the cells exceed.
function getVolumeHigh(values) {
    let high = 0, count = 0;
    for (let i = 0; i < values.length; i++) {
        // Also replaces values that aren't numbers
        if (!(values[i] > 0 && values[i] < Infinity)) {
            values[i] = 0;
        } else {
            count++;
            high = Math.max(high, values[i]);
        }
    }
    if (count === 0) {
        return 0;
    }
    const histogram = new Uint32Array(4096), scale = 4095 / high;
    for (let i = 0; i < values.length; i++) {
        if (values[i] > 0) {
            histogram[Math.floor(values[i] * scale)]++;
        }
    }
    let bin = 4095;
    for (let rest = count * 0.002; bin > 0; bin--) {
        rest -= histogram[bin];
        if (rest < 0) {
            break;
        }
    }
    return high * (bin + 1) / 4096;
}

// Returns the average sum of the densities along the lines through the volume that aren't empty.
function getVolumeDepth(density, [ width, height, depth ]) {
    const sums = [ new Float32Array(height * depth), new Float32Array(width * depth), new Float32Array(width * height) ];
    for (let z = 0, i = 0; z < depth; z++) {
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++, i++) {
                const value = density[i];
                if (value > 0) {
                    sums[0][z * height + y] += value;
                    sums[1][z * width + x] += value;
                    sums[2][y * width + x] += value;
                }
            }
        }
    }
    let total = 0, count = 0;
    sums.forEach((list) => list.forEach((value) => {
        // Almost empty lines would make everything else too dense.
        if (value > 0.05) {
            total += value;
            count++;
        }
    }));
    return count > 0 ? total / count : 0.05;
}

// Returns the direction to the sun, measured in cells.
function getVolumeSun(matrix, size, up) {
    const [ x, y, z ] = VOLUME_SUN, sun = up === "z" ? [ x, -z, y ] : [ x, y, z ];
    // This is exact only if the axes are perpendicular, which is good enough for light.
    const direction = [ 0, 1, 2 ].map((axis) => {
        const column = matrix.slice(axis * 4, axis * 4 + 3), square = column.reduce((sum, value) => sum + value * value, 0);
        return square > 0 ? column.reduce((sum, value, i) => sum + value * sun[i], 0) / square * size[axis] : 0;
    });
    const length = Math.hypot(...direction);
    return length > 0 ? direction.map((value) => value / length) : [ 0, 1, 0 ];
}

// Follows the light through the volume in slices. Each one is in the shadow of the one before it, which is moved
// because the light comes from the side.
function addVolumeLight(cells, density, size, sun, extinction) {
    const strides = [ 1, size[0], size[0] * size[1] ], main = [ 0, 1, 2 ].reduce((best, axis) => Math.abs(sun[axis]) > Math.abs(sun[best]) ? axis : best, 0), [ a, b ] = [ 0, 1, 2 ].filter((axis) => axis !== main);
    const slope = Math.abs(sun[main]), length = extinction / slope, moveA = sun[a] / slope, moveB = sun[b] / slope, wholeA = Math.floor(moveA), wholeB = Math.floor(moveB), partA = moveA - wholeA, partB = moveB - wholeB;
    // The slices have two empty cells at each side, so that all neighbors exist.
    const width = size[a] + 4, weights = [ (1 - partA) * (1 - partB), partA * (1 - partB), (1 - partA) * partB, partA * partB ];
    let last = new Float32Array(width * (size[b] + 4)), current = new Float32Array(last.length);
    for (let n = 0; n < size[main]; n++) {
        const slice = (sun[main] > 0 ? size[main] - 1 - n : n) * strides[main];
        for (let j = 0; j < size[b]; j++) {
            for (let i = 0, index = slice + j * strides[b]; i < size[a]; i++, index += strides[a]) {
                const from = (j + 2 + wholeB) * width + i + 2 + wholeA, own = density[index] * length;
                const shadow = weights[0] * last[from] + weights[1] * last[from + 1] + weights[2] * last[from + width] + weights[3] * last[from + width + 1];
                current[(j + 2) * width + i + 2] = shadow + own;
                // Light that is scattered several times gets further than direct light.
                const depth = shadow + own / 2;
                cells[index * 3 + 1] = 255 * (0.65 * Math.exp(-depth) + 0.25 * Math.exp(-depth * 0.3) + 0.1 * Math.exp(-depth * 0.08));
            }
        }
        [ last, current ] = [ current, last ];
    }
}
