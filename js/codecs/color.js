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

// Conversions between color spaces.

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
