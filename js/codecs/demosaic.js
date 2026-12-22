/*
 Copyright (c) 2026 Dmitry Brant.
 http://dmitrybrant.com

 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at

 http://www.apache.org/licenses/LICENSE-2.0

 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License.
 */

/*
 Interpolates the colors of one row of an image from a sensor that has a color filter in front of
 each pixel, such as a Bayer pattern. The two missing channels of a pixel become the average of
 the neighboring pixels that have them.

 mosaic         One sample per pixel.
 filters        The channel (0 to 2) of each pixel of the pattern, row by row. Every channel has to
                occur within any 3 by 3 pixels.
 patternWidth   Width of the pattern in pixels.
 output         Receives three samples per pixel.
 */
function demosaicRow(mosaic, width, height, filters, patternWidth, y, output) {
    const patternHeight = filters.length / patternWidth;
    const top = Math.max(0, y - 1), bottom = Math.min(height - 1, y + 1);

    // Lists the positions of the neighbors that have each channel, relative to a pixel.
    const getNeighbors = (x, left, right) => {
        const neighbors = [ [], [], [] ];
        for (let row = top; row <= bottom; row++) {
            for (let column = left; column <= right; column++) {
                const channel = filters[(row % patternHeight) * patternWidth + column % patternWidth];
                neighbors[channel].push((row - y) * width + column - x);
            }
        }
        // A pixel's own channel doesn't need its neighbors.
        neighbors[filters[(y % patternHeight) * patternWidth + x % patternWidth]] = [ 0 ];
        return neighbors;
    };
    const interpolate = (neighbors, x, end, step) => {
        for (let channel = 0; channel < 3; channel++) {
            demosaicPixels(mosaic, neighbors[channel], y * width + x, y * width + end, step, output, x * 3 + channel);
        }
    };

    // Between the edges, all pixels at the same column of the pattern have the same neighbors.
    for (let x = 1; x <= patternWidth && x < width - 1; x++) {
        interpolate(getNeighbors(x, x - 1, x + 1), x, width - 1, patternWidth);
    }
    interpolate(getNeighbors(0, 0, Math.min(width - 1, 1)), 0, 1, 1);
    if (width > 1) {
        interpolate(getNeighbors(width - 1, width - 2, width - 1), width - 1, width, 1);
    }
}

// Averages the neighbors of every so many pixels of a row, for one channel.
function demosaicPixels(mosaic, neighbors, position, end, step, output, outPosition) {
    const count = neighbors.length, outStep = step * 3;
    const [ a, b, c, d ] = neighbors;
    if (count === 1) {
        for (; position < end; position += step, outPosition += outStep) {
            output[outPosition] = mosaic[position + a];
        }
    } else if (count === 2) {
        for (; position < end; position += step, outPosition += outStep) {
            output[outPosition] = (mosaic[position + a] + mosaic[position + b] + 1) >> 1;
        }
    } else if (count === 4) {
        for (; position < end; position += step, outPosition += outStep) {
            output[outPosition] = (mosaic[position + a] + mosaic[position + b] + mosaic[position + c] + mosaic[position + d] + 2) >> 2;
        }
    } else {
        for (; position < end; position += step, outPosition += outStep) {
            let sum = count >> 1;
            for (let i = 0; i < count; i++) {
                sum += mosaic[position + neighbors[i]];
            }
            output[outPosition] = count > 0 ? (sum / count) | 0 : 0;
        }
    }
}
