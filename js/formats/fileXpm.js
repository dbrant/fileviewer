/*
 Copyright (c) 2016 Dmitry Brant.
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

// Colors of the X Window System that differ from the CSS colors of the same name, or that CSS
// doesn't have
const XPM_X11_COLORS = {
    gray: 0xBEBEBE, green: 0x00FF00, maroon: 0xB03060, purple: 0xA020F0, lightgoldenrod: 0xEEDD82, violetred: 0xD02090, navyblue: 0x000080, lightslateblue: 0x8470FF
};

// Colors that have four shades, named by appending a number from 1 to 4. These are the first.
const XPM_X11_SHADES = {
    snow: 0xFFFAFA, seashell: 0xFFF5EE, antiquewhite: 0xFFEFDB, bisque: 0xFFE4C4, peachpuff: 0xFFDAB9, navajowhite: 0xFFDEAD, lemonchiffon: 0xFFFACD,
    cornsilk: 0xFFF8DC, ivory: 0xFFFFF0, honeydew: 0xF0FFF0, lavenderblush: 0xFFF0F5, mistyrose: 0xFFE4E1, azure: 0xF0FFFF, slateblue: 0x836FFF,
    royalblue: 0x4876FF, blue: 0x0000FF, dodgerblue: 0x1E90FF, steelblue: 0x63B8FF, deepskyblue: 0x00BFFF, skyblue: 0x87CEFF, lightskyblue: 0xB0E2FF,
    slategray: 0xC6E2FF, lightsteelblue: 0xCAE1FF, lightblue: 0xBFEFFF, lightcyan: 0xE0FFFF, paleturquoise: 0xBBFFFF, cadetblue: 0x98F5FF,
    turquoise: 0x00F5FF, cyan: 0x00FFFF, darkslategray: 0x97FFFF, aquamarine: 0x7FFFD4, darkseagreen: 0xC1FFC1, seagreen: 0x54FF9F, palegreen: 0x9AFF9A,
    springgreen: 0x00FF7F, green: 0x00FF00, chartreuse: 0x7FFF00, olivedrab: 0xC0FF3E, darkolivegreen: 0xCAFF70, khaki: 0xFFF68F, lightgoldenrod: 0xFFEC8B,
    lightyellow: 0xFFFFE0, yellow: 0xFFFF00, gold: 0xFFD700, goldenrod: 0xFFC125, darkgoldenrod: 0xFFB90F, rosybrown: 0xFFC1C1, indianred: 0xFF6A6A,
    sienna: 0xFF8247, burlywood: 0xFFD39B, wheat: 0xFFE7BA, tan: 0xFFA54F, chocolate: 0xFF7F24, firebrick: 0xFF3030, brown: 0xFF4040, salmon: 0xFF8C69,
    lightsalmon: 0xFFA07A, orange: 0xFFA500, darkorange: 0xFF7F00, coral: 0xFF7256, tomato: 0xFF6347, orangered: 0xFF4500, red: 0xFF0000, deeppink: 0xFF1493,
    hotpink: 0xFF6EB4, pink: 0xFFB5C5, lightpink: 0xFFAEB9, palevioletred: 0xFF82AB, maroon: 0xFF34B3, violetred: 0xFF3E96, magenta: 0xFF00FF,
    orchid: 0xFF83FA, plum: 0xFFBBFF, mediumorchid: 0xE066FF, darkorchid: 0xBF3EFF, purple: 0x9B30FF, mediumpurple: 0xAB82FF, thistle: 0xFFE1FF
};
const XPM_X11_SHADE_FACTORS = [ 1, 0.932, 0.804, 0.545 ];

const XPM_TRANSPARENT = -1;

function parseXpm(reader) {
    const results = new ResultNode("XPM structure");
    try {
        const text = decodeString(reader.bytesAt(0), "utf-8");
        const version = text.startsWith("! XPM2") ? 2 : 3;
        results.add("Version", version);
        let strings;
        if (version === 2) {
            strings = text.split(/\r?\n/).slice(1).filter((line) => !line.startsWith("!"));
        } else {
            // The file is C source code, with the image as an array of strings.
            strings = [];
            for (const match of text.matchAll(/\/\*[^]*?\*\/|"((?:[^"\\]|\\[^])*)"/g)) {
                if (match[1] !== undefined) {
                    strings.push(match[1].replace(/\\([^])/g, "$1"));
                }
            }
            const name = text.match(/char\s*(?:const\s*)?\*\s*(?:const\s+)?(\w+)\s*\[/);
            if (name) {
                results.add("Name", name[1]);
            }
        }
        if (strings.length === 0) {
            throw new Error("The file has no image.");
        }

        const [ width, height, colorCount, keyLength, hotspotX, hotspotY ] = strings[0].trim().split(/\s+/).map(Number);
        results.add("Width", width);
        results.add("Height", height);
        results.add("Colors", colorCount);
        results.add("Characters per pixel", keyLength);
        if (hotspotX >= 0 && hotspotY >= 0) {
            results.add("Hotspot", hotspotX + ", " + hotspotY);
        }
        if (!(width > 0 && height > 0 && colorCount > 0 && keyLength > 0)) {
            throw new Error("This image has invalid dimensions.");
        }

        const colors = new Map();
        const colorNode = results.add("Color table");
        for (const line of strings.slice(1, 1 + colorCount)) {
            const key = line.substring(0, keyLength), names = xpmParseColor(line.substring(keyLength));
            const name = names.c || names.g || names.g4 || names.m || "";
            const color = xpmGetColor(name);
            if (color === null) {
                reader.addWarning("Unknown color: " + name);
            }
            colors.set(key, color || 0);
            colorNode.add("\"" + key + "\"", name + (names.s ? " (symbolic name: " + names.s + ")" : ""));
        }

        const image = new ImageData(width, height);
        const pixels = image.data;
        const rows = strings.slice(1 + colorCount, 1 + colorCount + height);
        if (rows.length < height || rows.some((row) => row.length < width * keyLength)) {
            reader.addWarning("The image data is truncated.");
        }
        rows.forEach((row, y) => {
            for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
                const color = colors.get(row.substring(x * keyLength, (x + 1) * keyLength));
                if (color !== undefined && color !== XPM_TRANSPARENT) {
                    pixels[p] = color >> 16;
                    pixels[p + 1] = (color >> 8) & 0xFF;
                    pixels[p + 2] = color & 0xFF;
                    pixels[p + 3] = 255;
                }
            }
        });
        reader.setContent({ type: "bitmap", imageData: image });
    } catch (e) {
        reader.addWarning("Error while reading XPM: " + e);
    }
    return results;
}

// Splits a color definition into the colors for each kind of display: "c" for color, "g" and
// "g4" for grayscale, "m" for black and white, and "s" for a symbolic name.
function xpmParseColor(text) {
    const result = {};
    let key = null;
    for (const word of text.trim().split(/\s+/)) {
        if (/^(c|g|g4|m|s)$/.test(word) && (key === null || result[key])) {
            key = word;
            result[key] = "";
        } else if (key !== null) {
            result[key] += (result[key] ? " " : "") + word;
        }
    }
    return result;
}

// Returns a packed RGB value, or null if the color is unknown.
function xpmGetColor(text) {
    const name = text.toLowerCase().replace(/\s/g, "").replace("grey", "gray");
    if (name === "none") {
        return XPM_TRANSPARENT;
    }
    const pack = (values) => values.reduce((color, value) => (color << 8) | Math.round(value), 0);
    if (/^#([0-9a-f]{3}){1,4}$/.test(name)) {
        // Any number of digits per component is relative to the largest possible value.
        const digits = (name.length - 1) / 3;
        return pack([ 0, 1, 2 ].map((i) => parseInt(name.substring(1 + i * digits, 1 + (i + 1) * digits), 16) * 255 / (Math.pow(16, digits) - 1)));
    }
    const gray = name.match(/^gray(\d{1,3})$/);
    if (gray && gray[1] <= 100) {
        return pack([ 1, 1, 1 ].map(() => gray[1] * 255 / 100));
    }
    if (XPM_X11_COLORS[name] !== undefined) {
        return XPM_X11_COLORS[name];
    }
    const shade = name.match(/^([a-z]+)([1-4])$/);
    if (shade && XPM_X11_SHADES[shade[1]] !== undefined) {
        const color = XPM_X11_SHADES[shade[1]], factor = XPM_X11_SHADE_FACTORS[shade[2] - 1];
        return pack([ color >> 16, (color >> 8) & 0xFF, color & 0xFF ].map((value) => value * factor));
    }
    // The rest are the same as in CSS, so let the browser look them up.
    if (/^[a-z]+$/.test(name)) {
        const context = document.createElement("canvas").getContext("2d");
        context.fillStyle = "#123456";
        context.fillStyle = name;
        if (/^#[0-9a-f]{6}$/.test(context.fillStyle) && context.fillStyle !== "#123456") {
            return parseInt(context.fillStyle.substring(1), 16);
        }
    }
    return null;
}
