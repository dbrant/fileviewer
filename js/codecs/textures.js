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
 Decodes images with block compression, which consist of blocks of 4 x 4 pixels, of 8 or 16 bytes
 each. Requires color.js.

 textureDecode(format, input, image) decodes as much of the image as there is data for. The image
 is an ImageData. The format is one of these:

 BC1             RGB, with an optional transparent color (DXT1)
 BC2, BC3        BC1 with explicit (DXT2, DXT3) or interpolated alpha (DXT4, DXT5)
 BC4, BC4S       One channel, shown in gray (ATI1), and its signed variant
 BC5, BC5S       Two channels, shown as red and green (ATI2), and the signed variant
 BC6H, BC6HS     RGB in floating point, converted to sRGB, and the signed variant
 BC7             RGB or RGBA

 Signed values are mapped from the range -1 to 1 to the range 0 to 255.
 */
const TEXTURE_BLOCK_SIZES = { BC1: 8, BC2: 16, BC3: 16, BC4: 8, BC4S: 8, BC5: 16, BC5S: 16, BC6H: 16, BC6HS: 16, BC7: 16 };

const textureDecode = (function() {

    // For each pixel, which of two subsets of the block it belongs to, starting from the lowest bit
    const PARTITIONS_2 = [
        0xCCCC, 0x8888, 0xEEEE, 0xECC8, 0xC880, 0xFEEC, 0xFEC8, 0xEC80, 0xC800, 0xFFEC, 0xFE80, 0xE800, 0xFFE8, 0xFF00, 0xFFF0, 0xF000,
        0xF710, 0x008E, 0x7100, 0x08CE, 0x008C, 0x7310, 0x3100, 0x8CCE, 0x088C, 0x3110, 0x6666, 0x366C, 0x17E8, 0x0FF0, 0x718E, 0x399C,
        0xAAAA, 0xF0F0, 0x5A5A, 0x33CC, 0x3C3C, 0x55AA, 0x9696, 0xA55A, 0x73CE, 0x13C8, 0x324C, 0x3BDC, 0x6996, 0xC33C, 0x9966, 0x0660,
        0x0272, 0x04E4, 0x4E40, 0x2720, 0xC936, 0x936C, 0x39C6, 0x639C, 0x9336, 0x9CC6, 0x817E, 0xE718, 0xCCF0, 0x0FCC, 0x7744, 0xEE22
    ];

    // The same for three subsets, with two bits per pixel
    const PARTITIONS_3 = [
        0xAA685050, 0x6A5A5040, 0x5A5A4200, 0x5450A0A8, 0xA5A50000, 0xA0A05050, 0x5555A0A0, 0x5A5A5050,
        0xAA550000, 0xAA555500, 0xAAAA5500, 0x90909090, 0x94949494, 0xA4A4A4A4, 0xA9A59450, 0x2A0A4250,
        0xA5945040, 0x0A425054, 0xA5A5A500, 0x55A0A0A0, 0xA8A85454, 0x6A6A4040, 0xA4A45000, 0x1A1A0500,
        0x0050A4A4, 0xAAA59090, 0x14696914, 0x69691400, 0xA08585A0, 0xAA821414, 0x50A4A450, 0x6A5A0200,
        0xA9A58000, 0x5090A0A8, 0xA8A09050, 0x24242424, 0x00AA5500, 0x24924924, 0x24499224, 0x50A50A50,
        0x500AA550, 0xAAAA4444, 0x66660000, 0xA5A0A5A0, 0x50A050A0, 0x69286928, 0x44AAAA44, 0x66666600,
        0xAA444444, 0x54A854A8, 0x95809580, 0x96969600, 0xA85454A8, 0x80959580, 0xAA141414, 0x96960000,
        0xAAAA1414, 0xA05050A0, 0xA0A5A5A0, 0x96000000, 0x40804080, 0xA9A8A9A8, 0xAAAAAA44, 0x2A4A5254
    ];

    // The first pixel of each subset other than the first. The highest bit of its index is always
    // zero, and isn't stored.
    const ANCHORS_2 = [
        15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2,
        15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15
    ];
    const ANCHORS_3_SECOND = [
        3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3, 3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15,
        8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15, 3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3
    ];
    const ANCHORS_3_THIRD = [
        15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8, 15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8,
        15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8, 15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8
    ];

    // How much of the second endpoint is in each interpolated color, out of 64, by number of index bits
    const WEIGHTS = {
        2: [ 0, 21, 43, 64 ],
        3: [ 0, 9, 18, 27, 37, 46, 55, 64 ],
        4: [ 0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64 ]
    };

    // Number of subsets, then the number of bits of: partition, rotation, index selection, color,
    // alpha, extra bit per endpoint, extra bit per subset, index, second index
    const BC7_MODES = [
        [ 3, 4, 0, 0, 4, 0, 1, 0, 3, 0 ],
        [ 2, 6, 0, 0, 6, 0, 0, 1, 3, 0 ],
        [ 3, 6, 0, 0, 5, 0, 0, 0, 2, 0 ],
        [ 2, 6, 0, 0, 7, 0, 1, 0, 2, 0 ],
        [ 1, 0, 2, 1, 5, 6, 0, 0, 2, 3 ],
        [ 1, 0, 2, 0, 7, 8, 0, 0, 2, 2 ],
        [ 1, 0, 0, 0, 7, 7, 1, 0, 4, 0 ],
        [ 2, 6, 0, 0, 5, 5, 1, 0, 2, 0 ]
    ];

    // The order of the bits after the mode. The endpoints are w and x for the first subset, and y
    // and z for the second, and d is the partition. A range such as 9:0 is stored from its lowest
    // bit up, and 10:15 from its highest bit down.
    const BC6H_MODES = [
        [ 0, 2, true, 10, [ 5, 5, 5 ], "gy4 by4 bz4 rw9:0 gw9:0 bw9:0 rx4:0 gz4 gy3:0 gx4:0 bz0 gz3:0 bx4:0 bz1 by3:0 ry4:0 bz2 rz4:0 bz3 d4:0" ],
        [ 1, 2, true, 7, [ 6, 6, 6 ], "gy5 gz4 gz5 rw6:0 bz0 bz1 by4 gw6:0 by5 bz2 gy4 bw6:0 bz3 bz5 bz4 rx5:0 gy3:0 gx5:0 gz3:0 bx5:0 by3:0 ry5:0 rz5:0 d4:0" ],
        [ 2, 2, true, 11, [ 5, 4, 4 ], "rw9:0 gw9:0 bw9:0 rx4:0 rw10 gy3:0 gx3:0 gw10 bz0 gz3:0 bx3:0 bw10 bz1 by3:0 ry4:0 bz2 rz4:0 bz3 d4:0" ],
        [ 6, 2, true, 11, [ 4, 5, 4 ], "rw9:0 gw9:0 bw9:0 rx3:0 rw10 gz4 gy3:0 gx4:0 gw10 gz3:0 bx3:0 bw10 bz1 by3:0 ry3:0 bz0 bz2 rz3:0 gy4 bz3 d4:0" ],
        [ 10, 2, true, 11, [ 4, 4, 5 ], "rw9:0 gw9:0 bw9:0 rx3:0 rw10 by4 gy3:0 gx3:0 gw10 bz0 gz3:0 bx4:0 bw10 by3:0 ry3:0 bz1 bz2 rz3:0 bz4 bz3 d4:0" ],
        [ 14, 2, true, 9, [ 5, 5, 5 ], "rw8:0 by4 gw8:0 gy4 bw8:0 bz4 rx4:0 gz4 gy3:0 gx4:0 bz0 gz3:0 bx4:0 bz1 by3:0 ry4:0 bz2 rz4:0 bz3 d4:0" ],
        [ 18, 2, true, 8, [ 6, 5, 5 ], "rw7:0 gz4 by4 gw7:0 bz2 gy4 bw7:0 bz3 bz4 rx5:0 gy3:0 gx4:0 bz0 gz3:0 bx4:0 bz1 by3:0 ry5:0 rz5:0 d4:0" ],
        [ 22, 2, true, 8, [ 5, 6, 5 ], "rw7:0 bz0 by4 gw7:0 gy5 gy4 bw7:0 gz5 bz4 rx4:0 gz4 gy3:0 gx5:0 gz3:0 bx4:0 bz1 by3:0 ry4:0 bz2 rz4:0 bz3 d4:0" ],
        [ 26, 2, true, 8, [ 5, 5, 6 ], "rw7:0 bz1 by4 gw7:0 by5 gy4 bw7:0 bz5 bz4 rx4:0 gz4 gy3:0 gx4:0 bz0 gz3:0 bx5:0 by3:0 ry4:0 bz2 rz4:0 bz3 d4:0" ],
        [ 30, 2, false, 6, [ 6, 6, 6 ], "rw5:0 gz4 bz0 bz1 by4 gw5:0 gy5 by5 bz2 gy4 bw5:0 gz5 bz3 bz5 bz4 rx5:0 gy3:0 gx5:0 gz3:0 bx5:0 by3:0 ry5:0 rz5:0 d4:0" ],
        [ 3, 1, false, 10, [ 10, 10, 10 ], "rw9:0 gw9:0 bw9:0 rx9:0 gx9:0 bx9:0" ],
        [ 7, 1, true, 11, [ 9, 9, 9 ], "rw9:0 gw9:0 bw9:0 rx8:0 rw10 gx8:0 gw10 bx8:0 bw10" ],
        [ 11, 1, true, 12, [ 8, 8, 8 ], "rw9:0 gw9:0 bw9:0 rx7:0 rw10:11 gx7:0 gw10:11 bx7:0 bw10:11" ],
        [ 15, 1, true, 16, [ 4, 4, 4 ], "rw9:0 gw9:0 bw9:0 rx3:0 rw10:15 gx3:0 gw10:15 bx3:0 bw10:15" ]
    ];
    const BC6H_PARTITION_FIELD = 12;

    // The pixels of the current block, also as one number each
    const pixels = new Uint8Array(64), pixelWords = new Uint32Array(pixels.buffer);
    const channelColors = new Uint8Array(8);
    const endpoints = new Int32Array(24), extraBits = new Int32Array(6), indexes = new Int32Array(16);
    const fields = new Int32Array(13);
    const colors = new Uint8Array(16), colorWords = new Uint32Array(colors.buffer);

    let bits = null, bitStart = 0, bitPosition = 0;
    let colorTables = null, bc6hModes = null, halfTable = null;

    // Reads up to 16 bits.
    function readBits(count) {
        const i = bitStart + (bitPosition >> 3);
        const value = ((bits[i] | (bits[i + 1] << 8) | (bits[i + 2] << 16)) >> (bitPosition & 7)) & ((1 << count) - 1);
        bitPosition += count;
        return value;
    }

    // Tables of the colors between two values of 5 or 6 bits. Microsoft's decoders calculate them in
    // single precision, and round halves to even numbers, which this reproduces.
    function getColorTables() {
        if (!colorTables) {
            const { fround } = Math;
            const build = (max, weight) => {
                const table = new Uint8Array((max + 1) * (max + 1)), step = fround(1 / max);
                for (let i = 0; i < table.length; i++) {
                    const a = fround(Math.floor(i / (max + 1)) * step), b = fround((i & max) * step);
                    const value = fround(Math.min(1, fround(a + fround(fround(weight) * fround(b - a)))) * 255);
                    table[i] = value % 1 === 0.5 ? 2 * Math.round(value / 2) : Math.round(value);
                }
                return table;
            };
            colorTables = [ 0, 1, 1 / 3, 2 / 3, 1 / 2 ].map((weight) => [ build(31, weight), build(63, weight) ]);
        }
        return colorTables;
    }

    function decodeColors(input, p, alwaysFourColors) {
        const tables = getColorTables();
        const first = input[p] | (input[p + 1] << 8), second = input[p + 2] | (input[p + 3] << 8);
        const isFourColors = first > second || alwaysFourColors;
        const red = ((first >> 11) << 5) | (second >> 11);
        const green = (((first >> 5) & 63) << 6) | ((second >> 5) & 63);
        const blue = ((first & 31) << 5) | (second & 31);
        const setColor = (i, [ table5, table6 ]) => {
            colors[i * 4] = table5[red];
            colors[i * 4 + 1] = table6[green];
            colors[i * 4 + 2] = table5[blue];
            colors[i * 4 + 3] = 255;
        };
        setColor(0, tables[0]);
        setColor(1, tables[1]);
        setColor(2, tables[isFourColors ? 2 : 4]);
        if (isFourColors) {
            setColor(3, tables[3]);
        } else {
            colorWords[3] = 0;
        }
        for (let i = 0; i < 16; i++) {
            pixelWords[i] = colorWords[(input[p + 4 + (i >> 2)] >> ((i & 3) * 2)) & 3];
        }
    }

    // Decodes a block of one channel into one of the channels of the pixels.
    function decodeChannel(input, p, isSigned, channel) {
        const { fround } = Math;
        // This makes -128 the same as -127, so that the range is symmetric.
        const read = (value) => isSigned ? fround(Math.max(value << 24 >> 24, -127) / 127) : fround(value / 255);
        const toByte = (value) => Math.floor(fround(isSigned ? fround(fround(value + 1) / 2) * 255 : value * 255) + 0.5);
        const first = read(input[p]), second = read(input[p + 1]);
        const isFull = isSigned ? input[p] << 24 > input[p + 1] << 24 : input[p] > input[p + 1];
        const steps = isFull ? 7 : 5;
        channelColors[0] = toByte(first);
        channelColors[1] = toByte(second);
        for (let i = 1; i < steps; i++) {
            channelColors[i + 1] = toByte(fround(fround(fround((steps - i) * first) + fround(i * second)) / steps));
        }
        if (!isFull) {
            channelColors[6] = 0;
            channelColors[7] = 255;
        }
        bits = input;
        bitStart = p;
        bitPosition = 16;
        for (let i = channel; i < 64; i += 4) {
            pixels[i] = channelColors[readBits(3)];
        }
    }

    function getSubset(subsetCount, partition, pixel) {
        return subsetCount === 1 ? 0 : subsetCount === 2 ? (PARTITIONS_2[partition] >> pixel) & 1 : (PARTITIONS_3[partition] >> (pixel * 2)) & 3;
    }

    function isAnchor(subsetCount, partition, pixel) {
        return pixel === 0 || (subsetCount === 2 && pixel === ANCHORS_2[partition])
            || (subsetCount === 3 && (pixel === ANCHORS_3_SECOND[partition] || pixel === ANCHORS_3_THIRD[partition]));
    }

    function interpolate(first, second, weight) {
        return ((64 - weight) * first + weight * second + 32) >> 6;
    }

    function decodeBc7(input, p) {
        bits = input;
        bitStart = p;
        bitPosition = 0;
        let mode = 0;
        while (mode < 8 && readBits(1) === 0) {
            mode++;
        }
        if (mode === 8) {
            pixels.fill(0);
            return;
        }
        const [ subsetCount, partitionBits, rotationBits, selectionBits, colorBits, alphaBits, hasEndpointBits, hasSubsetBits, indexBits, secondIndexBits ] = BC7_MODES[mode];
        const partition = readBits(partitionBits), rotation = readBits(rotationBits), selection = readBits(selectionBits);
        const endpointCount = subsetCount * 2;
        for (let channel = 0; channel < 4; channel++) {
            for (let e = 0; e < endpointCount; e++) {
                endpoints[e * 4 + channel] = readBits(channel < 3 ? colorBits : alphaBits);
            }
        }
        const extra = hasEndpointBits || hasSubsetBits;
        for (let e = 0; e < endpointCount; e++) {
            extraBits[e] = hasEndpointBits || (hasSubsetBits && e % 2 === 0) ? readBits(1) : extraBits[e - 1];
        }
        for (let i = 0; i < endpointCount * 4; i++) {
            const isAlpha = i % 4 === 3;
            if (isAlpha && alphaBits === 0) {
                endpoints[i] = 255;
                continue;
            }
            const precision = (isAlpha ? alphaBits : colorBits) + extra;
            const value = (extra ? (endpoints[i] << 1) | extraBits[i >> 2] : endpoints[i]) << (8 - precision);
            endpoints[i] = value | (value >> precision);
        }

        for (let i = 0; i < 16; i++) {
            indexes[i] = readBits(indexBits - (isAnchor(subsetCount, partition, i) ? 1 : 0));
        }
        const weights = WEIGHTS[indexBits], secondWeights = WEIGHTS[secondIndexBits];
        for (let i = 0; i < 16; i++) {
            let colorWeight = weights[indexes[i]], alphaWeight = colorWeight;
            if (secondIndexBits > 0) {
                const weight = secondWeights[readBits(secondIndexBits - (i === 0 ? 1 : 0))];
                if (selection === 0) {
                    alphaWeight = weight;
                } else {
                    colorWeight = weight;
                }
            }
            const e = getSubset(subsetCount, partition, i) * 8, o = i * 4;
            for (let channel = 0; channel < 4; channel++) {
                pixels[o + channel] = interpolate(endpoints[e + channel], endpoints[e + 4 + channel], channel < 3 ? colorWeight : alphaWeight);
            }
            if (rotation > 0) {
                const alpha = pixels[o + 3];
                pixels[o + 3] = pixels[o + rotation - 1];
                pixels[o + rotation - 1] = alpha;
            }
        }
    }

    // Returns the modes by the value of their mode bits. The layout is a list of fields, with the
    // position of the bits in them, and their number.
    function getBc6hModes() {
        if (!bc6hModes) {
            bc6hModes = [];
            BC6H_MODES.forEach(([ code, subsetCount, isTransformed, precision, deltaBits, text ]) => {
                const layout = [];
                text.split(" ").forEach((item) => {
                    const [ , name, high, low ] = item.match(/^([a-z]+)(\d+):?(\d*)$/);
                    const field = name === "d" ? BC6H_PARTITION_FIELD : "wxyz".indexOf(name[1]) * 3 + "rgb".indexOf(name[0]);
                    const first = Number(high), last = low === "" ? first : Number(low);
                    if (first >= last) {
                        layout.push([ field, last, first - last + 1 ]);
                    } else {
                        for (let bit = last; bit >= first; bit--) {
                            layout.push([ field, bit, 1 ]);
                        }
                    }
                });
                bc6hModes[code] = { subsetCount, isTransformed, precision, deltaBits, layout };
            });
        }
        return bc6hModes;
    }

    // Converts a half-precision floating point value to sRGB.
    function halfToSrgb(value) {
        if (!halfTable) {
            // Negative values are black.
            halfTable = new Uint8Array(0x10000);
            for (let i = 0; i < 0x7C00; i++) {
                const exponent = i >> 10, mantissa = (i & 0x3FF) / 1024;
                halfTable[i] = linearToSrgbByte(exponent === 0 ? mantissa * Math.pow(2, -14) : (1 + mantissa) * Math.pow(2, exponent - 15));
            }
            halfTable[0x7C00] = 255;
        }
        return halfTable[value];
    }

    function unquantize(value, precision, isSigned) {
        if (!isSigned) {
            return precision >= 15 || value === 0 ? value : value === (1 << precision) - 1 ? 0xFFFF : ((value << 16) + 0x8000) >> precision;
        }
        const size = Math.abs(value);
        if (precision >= 16 || size === 0) {
            return value;
        }
        const result = size >= (1 << (precision - 1)) - 1 ? 0x7FFF : ((size << 15) + 0x4000) >> (precision - 1);
        return value < 0 ? -result : result;
    }

    function decodeBc6h(input, p, isSigned) {
        bits = input;
        bitStart = p;
        bitPosition = 0;
        let code = readBits(2);
        if (code >= 2) {
            code |= readBits(3) << 2;
        }
        const mode = getBc6hModes()[code];
        if (!mode) {
            pixelWords.fill(0xFF000000);
            return;
        }
        const { subsetCount, isTransformed, precision, deltaBits, layout } = mode;
        fields.fill(0);
        for (let i = 0; i < layout.length; i++) {
            const item = layout[i];
            fields[item[0]] |= readBits(item[2]) << item[1];
        }

        const signExtend = (value, count) => value << (32 - count) >> (32 - count);
        for (let i = 0; i < subsetCount * 6; i++) {
            let value = fields[i];
            if (isTransformed && i >= 3) {
                // The difference from the first endpoint
                value = (fields[i % 3] + signExtend(value, deltaBits[i % 3])) & ((1 << precision) - 1);
            }
            endpoints[i] = unquantize(isSigned ? signExtend(value, precision) : value, precision, isSigned);
        }

        const partition = fields[BC6H_PARTITION_FIELD], indexBits = subsetCount === 2 ? 3 : 4, weights = WEIGHTS[indexBits];
        for (let i = 0; i < 16; i++) {
            const weight = weights[readBits(indexBits - (isAnchor(subsetCount, partition, i) ? 1 : 0))];
            const e = getSubset(subsetCount, partition, i) * 6;
            for (let channel = 0; channel < 3; channel++) {
                const value = interpolate(endpoints[e + channel], endpoints[e + 3 + channel], weight);
                pixels[i * 4 + channel] = value <= 0 ? 0 : halfToSrgb(isSigned ? (value * 31) >> 5 : (value * 31) >> 6);
            }
            pixels[i * 4 + 3] = 255;
        }
    }

    function decodeBlock(format, input, p) {
        switch (format) {
            case "BC1":
                decodeColors(input, p, false);
                break;
            case "BC2":
                decodeColors(input, p + 8, true);
                for (let i = 0; i < 16; i++) {
                    pixels[i * 4 + 3] = ((input[p + (i >> 1)] >> ((i & 1) * 4)) & 0xF) * 17;
                }
                break;
            case "BC3":
                decodeColors(input, p + 8, true);
                decodeChannel(input, p, false, 3);
                break;
            case "BC4": case "BC4S":
                decodeChannel(input, p, format === "BC4S", 0);
                for (let i = 0; i < 16; i++) {
                    pixelWords[i] = 0xFF000000 | (pixels[i * 4] * 0x10101);
                }
                break;
            case "BC5": case "BC5S":
                pixelWords.fill(0xFF000000);
                decodeChannel(input, p, format === "BC5S", 0);
                decodeChannel(input, p + 8, format === "BC5S", 1);
                break;
            case "BC6H": case "BC6HS":
                decodeBc6h(input, p, format === "BC6HS");
                break;
            case "BC7":
                decodeBc7(input, p);
                break;
        }
    }

    return function(format, input, image) {
        const { width, height } = image;
        const output = new Uint32Array(image.data.buffer, image.data.byteOffset, width * height);
        const blockSize = TEXTURE_BLOCK_SIZES[format];
        let p = 0;
        for (let blockY = 0; blockY < height; blockY += 4) {
            for (let blockX = 0; blockX < width; blockX += 4, p += blockSize) {
                if (p + blockSize > input.length) {
                    return;
                }
                decodeBlock(format, input, p);
                const right = Math.min(4, width - blockX), bottom = Math.min(4, height - blockY);
                for (let y = 0; y < bottom; y++) {
                    const row = (blockY + y) * width + blockX;
                    for (let x = 0; x < right; x++) {
                        output[row + x] = pixelWords[y * 4 + x];
                    }
                }
            }
        }
    };
})();
