/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Conversions between color spaces.

// The 16 colors of CGA, EGA, and VGA cards, as red, green, and blue
const EGA_COLORS = new Uint8Array([
    0, 0, 0, 0, 0, 170, 0, 170, 0, 0, 170, 170, 170, 0, 0, 170, 0, 170, 170, 85, 0, 170, 170, 170,
    85, 85, 85, 85, 85, 255, 85, 255, 85, 85, 255, 255, 255, 85, 85, 255, 85, 255, 255, 255, 85, 255, 255, 255
]);

// Returns the 256 colors that a VGA card starts with, as red, green, and blue.
function createVgaPalette() {
    const palette = new Uint8Array(768);
    palette.set(EGA_COLORS);
    const scale = (value) => Math.round(value * 255 / 63);
    [ 0, 5, 8, 11, 14, 17, 20, 24, 28, 32, 36, 40, 45, 50, 56, 63 ].forEach((value, i) => palette.fill(scale(value), 48 + i * 3, 51 + i * 3));
    // Three levels of brightness, each with three levels of saturation, each with 24 hues that start at blue
    const ramps = [ [ 0, 16, 31, 47, 63 ], [ 31, 39, 47, 55, 63 ], [ 45, 49, 54, 58, 63 ], [ 0, 7, 14, 21, 28 ], [ 14, 17, 21, 24, 28 ], [ 20, 22, 24, 26, 28 ],
        [ 0, 4, 8, 12, 16 ], [ 8, 10, 12, 14, 16 ], [ 11, 12, 13, 15, 16 ] ];
    // One component changes at a time, while the other two stay at their limits.
    const steps = [ [ 0, 0, 1 ], [ 2, 1, 0 ], [ 1, 0, 1 ], [ 0, 1, 0 ], [ 2, 0, 1 ], [ 1, 1, 0 ] ];
    ramps.forEach((ramp, i) => {
        const color = [ 0, 0, 4 ];
        for (let hue = 0; hue < 24; hue++) {
            palette.set(color.map((level) => scale(ramp[level])), 96 + (i * 24 + hue) * 3);
            const [ component, , isRising ] = steps[hue >> 2];
            color[component] += isRising ? 1 : -1;
        }
    });
    return palette;
}

// Encodes a value in linear light, nominally from 0 to 1, as an 8-bit sRGB value.
function linearToSrgbByte(v) {
    // This form of the comparison also catches NaN.
    if (!(v > 0)) {
        return 0;
    }
    if (v >= 1) {
        return 255;
    }
    return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
}

// Converts CIE L*a*b* (D50) to sRGB, returned as (red << 16) | (green << 8) | blue.
// L* is from 0 to 100, and a* and b* are nominally from -128 to 127.
function labToRgb(l, a, b) {
    const inverse = (t) => t > 6 / 29 ? t * t * t : 3 * (6 / 29) * (6 / 29) * (t - 4 / 29);
    const fy = (l + 16) / 116;
    const x = 0.96422 * inverse(fy + a / 500);
    const y = inverse(fy);
    const z = 0.82521 * inverse(fy - b / 200);
    // XYZ (D50) to linear sRGB, with Bradford adaptation to D65.
    return (linearToSrgbByte(3.1338561 * x - 1.6168667 * y - 0.4906146 * z) << 16)
        | (linearToSrgbByte(-0.9787684 * x + 1.9161415 * y + 0.0334540 * z) << 8)
        | linearToSrgbByte(0.0719453 * x - 0.2289914 * y + 1.4052427 * z);
}

// Printing inks aren't as pure as the colors of a screen. This mixes the colors that typical inks
// (U.S. Web Coated) have on paper, by themselves and over each other, and then darkens with black.
const CMYK_INK_COLORS = [
    [ 255, 255, 255 ], [ 0, 174, 239 ], [ 236, 0, 140 ], [ 46, 49, 146 ],
    [ 255, 242, 0 ], [ 0, 166, 81 ], [ 237, 28, 36 ], [ 44, 40, 40 ]
];
const CMYK_BLACK_INK = [ 35, 31, 32 ];

// The inks are given as values from 0 to 1. Returns 0xRRGGBB.
function cmykToRgb(c, m, y, k) {
    // Dots of ink spread a little on paper.
    const gain = (t) => {
        t = Math.max(0, Math.min(1, t));
        return t + 0.15 * t * (1 - t);
    };
    [ c, m, y, k ] = [ c, m, y, k ].map(gain);
    const result = [ 0, 0, 0 ];
    for (let corner = 0; corner < 8; corner++) {
        const weight = (corner & 1 ? c : 1 - c) * (corner & 2 ? m : 1 - m) * (corner & 4 ? y : 1 - y);
        for (let i = 0; i < 3; i++) {
            result[i] += weight * CMYK_INK_COLORS[corner][i];
        }
    }
    const [ r, g, b ] = result.map((value, i) => value * (1 - k + k * CMYK_BLACK_INK[i] / 255));
    return (Math.round(Math.max(0, Math.min(255, r))) << 16) | (Math.round(Math.max(0, Math.min(255, g))) << 8) | Math.round(Math.max(0, Math.min(255, b)));
}

// Wraps a color conversion with a cache, which helps with images that have few colors. The
// arguments of the conversion are three integers from 0 to 255.
function cacheColorConversion(convert) {
    const cache = new Map();
    return (a, b, c) => {
        const key = (a << 16) | (b << 8) | c;
        let result = cache.get(key);
        if (result === undefined) {
            result = convert(a, b, c);
            if (cache.size < 0x100000) {
                cache.set(key, result);
            }
        }
        return result;
    };
}
