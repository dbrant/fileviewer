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
 Draws the layers of a Photoshop document on top of each other. This follows the compositing
 model of the W3C and PDF specifications, which gives the same results as Photoshop.

 Layer effects, adjustment and fill layers, vector masks, and "Blend If" ranges aren't supported.
 */

const PSD_BLEND_FUNCTIONS = (function() {
    const colorBurn = (b, s) => b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    const colorDodge = (b, s) => b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    const hardLight = (b, s) => s <= 0.5 ? b * 2 * s : 1 - (1 - b) * (2 - 2 * s);
    // The arguments are the values of the backdrop and the source, from 0 to 1.
    return {
        "norm": (b, s) => s,
        "dark": Math.min,
        "mul ": (b, s) => b * s,
        "idiv": colorBurn,
        "lbrn": (b, s) => Math.max(0, b + s - 1),
        "lite": Math.max,
        "scrn": (b, s) => b + s - b * s,
        "div ": colorDodge,
        "lddg": (b, s) => Math.min(1, b + s),
        "over": (b, s) => hardLight(s, b),
        // This isn't the same as the formula in the W3C specification.
        "sLit": (b, s) => s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (Math.sqrt(b) - b),
        "hLit": hardLight,
        "vLit": (b, s) => s <= 0.5 ? colorBurn(b, 2 * s) : colorDodge(b, 2 * s - 1),
        "lLit": (b, s) => Math.min(1, Math.max(0, b + 2 * s - 1)),
        "pLit": (b, s) => s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1),
        "hMix": (b, s) => b + s >= 1 - 1e-9 ? 1 : 0,
        "diff": (b, s) => Math.abs(b - s),
        "smud": (b, s) => b + s - 2 * b * s,
        "fsub": (b, s) => Math.max(0, b - s),
        "fdiv": (b, s) => s <= 0 ? (b > 0 ? 1 : 0) : Math.min(1, b / s)
    };
})();

// Blend modes that depend on all channels at once
const PSD_BLEND_COLOR_FUNCTIONS = (function() {
    const luminosity = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    const saturation = (c) => Math.max(...c) - Math.min(...c);
    const sum = (c) => c.reduce((total, value) => total + value, 0);
    const setLuminosity = (color, target) => {
        const difference = target - luminosity(color);
        let c = color.map((value) => value + difference);
        const low = Math.min(...c), high = Math.max(...c);
        if (low < 0 && target !== low) {
            c = c.map((value) => target + (value - target) * target / (target - low));
        }
        if (high > 1 && target !== high) {
            c = c.map((value) => target + (value - target) * (1 - target) / (high - target));
        }
        return c;
    };
    const setSaturation = (c, target) => {
        const low = Math.min(...c), range = Math.max(...c) - low;
        return c.map((value) => range === 0 ? 0 : (value - low) * target / range);
    };
    // Grayscale has neither hue nor saturation.
    const forColor = (blend) => (b, s) => b.length === 1 ? b : blend(b, s);
    return {
        "hue ": forColor((b, s) => setLuminosity(setSaturation(s, saturation(b)), luminosity(b))),
        "sat ": forColor((b, s) => setLuminosity(setSaturation(b, saturation(s)), luminosity(b))),
        "colr": forColor((b, s) => setLuminosity(s, luminosity(b))),
        "lum ": (b, s) => b.length === 1 ? s : setLuminosity(b, luminosity(s)),
        "dkCl": (b, s) => sum(s) < sum(b) ? s : b,
        "lgCl": (b, s) => sum(s) > sum(b) ? s : b
    };
})();

class PsdCompositor {

    constructor(psd) {
        this.psd = psd;
        this.width = psd.width;
        this.height = psd.height;
        this.channels = psd.displayChannels;
    }

    render() {
        const canvas = this.createCanvas();
        this.drawLayers(canvas, this.psd.root);
        return canvas;
    }

    // A canvas has a plane for each color channel, and one for its alpha.
    createCanvas() {
        const count = this.width * this.height;
        return { colors: Array.from({ length: this.channels }, () => new Uint8ClampedArray(count)), alpha: new Uint8ClampedArray(count) };
    }

    drawLayers(canvas, layers) {
        for (let i = 0; i < layers.length;) {
            const base = layers[i++];
            const clipped = [];
            while (i < layers.length && layers[i].isClipped) {
                clipped.push(layers[i++]);
            }
            // Hiding a layer also hides the ones that are clipped to it.
            if (!base.isHidden) {
                const visible = clipped.filter((layer) => !layer.isHidden);
                if (visible.length > 0) {
                    this.drawClippingGroup(canvas, base, visible);
                } else {
                    this.drawLayer(canvas, base, false);
                }
            }
        }
    }

    // If keepAlpha is true, the transparency of the canvas stays as it is.
    drawLayer(canvas, layer, keepAlpha) {
        if (!layer.isGroup) {
            this.checkFeatures(layer);
            if (layer.width > 0 && layer.height > 0) {
                const { colors, alpha } = this.readPixels(layer);
                this.composite(canvas, colors, alpha, layer, layer.blendMode, Math.round(layer.opacity * layer.fillOpacity / 255), this.readMasks(layer), keepAlpha);
            }
            return;
        }
        const masks = this.readMasks(layer);
        if (layer.blendMode === "pass" && !keepAlpha) {
            if (layer.opacity === 255 && masks.length === 0) {
                this.drawLayers(canvas, layer.children);
                return;
            }
            // Draw on a copy, and then mix it with the original.
            const copy = { colors: canvas.colors.map((plane) => plane.slice()), alpha: canvas.alpha.slice() };
            this.drawLayers(copy, layer.children);
            this.mix(canvas, copy, layer.opacity, masks);
            return;
        }
        const group = this.createCanvas();
        this.drawLayers(group, layer.children);
        this.composite(canvas, group.colors, group.alpha, this.fullBounds(), layer.blendMode, layer.opacity, masks, keepAlpha);
    }

    // The base layer is drawn on its own together with the layers clipped to it. The result then
    // gets the blend mode and opacity of the base layer.
    drawClippingGroup(canvas, base, clipped) {
        const group = this.createCanvas();
        if (base.isGroup) {
            const inner = this.createCanvas();
            this.drawLayers(inner, base.children);
            this.composite(group, inner.colors, inner.alpha, this.fullBounds(), "norm", 255, this.readMasks(base), false);
        } else {
            this.checkFeatures(base);
            const { colors, alpha } = this.readPixels(base);
            this.composite(group, colors, alpha, base, "norm", base.fillOpacity, this.readMasks(base), false);
        }
        clipped.forEach((layer) => this.drawLayer(group, layer, true));
        this.composite(canvas, group.colors, group.alpha, this.fullBounds(), base.blendMode, base.opacity, [], false);
    }

    fullBounds() {
        return { left: 0, top: 0, width: this.width, height: this.height };
    }

    readPixels(layer) {
        const { psd } = this;
        const planes = Array.from({ length: psd.colorChannels }, (_, i) => psd.readLayerChannel(layer, i));
        return { colors: psd.toDisplayColors(planes), alpha: layer.findChannel(-1) ? psd.readLayerChannel(layer, -1) : null };
    }

    readMasks(layer) {
        return layer.masks.filter((mask) => !mask.isDisabled && layer.findChannel(mask.id))
            .map((mask) => Object.assign({ plane: this.psd.readLayerChannel(layer, mask.id) }, mask));
    }

    checkFeatures(layer) {
        const has = (...keys) => keys.some((key) => layer.blocks.has(key));
        const warn = (feature) => this.psd.reader.addWarning("The layers use features that aren't supported: " + feature + ".");
        if (has("lrFX", "lfx2", "lmfx")) {
            warn("layer effects");
        }
        if (layer.width === 0 && has("SoCo", "GdFl", "PtFl", "brit", "levl", "curv", "expA", "vibA", "hue ", "hue2", "blnc", "blwh", "phfl", "mixr", "clrL",
            "nvrt", "post", "thrs", "grdm", "selc")) {
            warn("adjustment and fill layers");
        }
        if (has("vmsk", "vsms") && !layer.findChannel(-2)) {
            warn("vector masks");
        }
        if (layer.hasBlendRanges) {
            warn("\"Blend If\" ranges");
        }
    }

    getMaskCoverage(masks, x, y) {
        let coverage = 255;
        for (const mask of masks) {
            const isInside = y >= mask.top && y < mask.bottom && x >= mask.left && x < mask.right;
            const value = isInside ? mask.plane[(y - mask.top) * mask.width + x - mask.left] : mask.defaultColor;
            coverage = Math.round(coverage * value / 255);
        }
        return coverage;
    }

    composite(canvas, colors, alpha, bounds, mode, opacity, masks, keepAlpha) {
        const { width, height, channels } = this;
        if (mode === "pass") {
            mode = "norm";
        }
        const isDissolved = mode === "diss";
        const blendChannel = PSD_BLEND_FUNCTIONS[mode], blendColor = PSD_BLEND_COLOR_FUNCTIONS[mode];
        const isNormal = isDissolved || (!blendChannel && !blendColor) || mode === "norm";
        const backdrop = new Array(channels), source = new Array(channels);
        const startX = Math.max(bounds.left, 0), endX = Math.min(bounds.left + bounds.width, width);

        for (let y = Math.max(bounds.top, 0); y < Math.min(bounds.top + bounds.height, height); y++) {
            let from = (y - bounds.top) * bounds.width + startX - bounds.left, to = y * width + startX;
            for (let x = startX; x < endX; x++, from++, to++) {
                let coverage = alpha ? alpha[from] : 255;
                if (masks.length > 0) {
                    coverage = Math.round(coverage * this.getMaskCoverage(masks, x, y) / 255);
                }
                if (opacity < 255) {
                    coverage = Math.round(coverage * opacity / 255);
                }
                if (isDissolved) {
                    coverage = coverage > this.getDissolveThreshold(x, y) ? 255 : 0;
                }
                const below = canvas.alpha[to];
                if (coverage === 0 || (below === 0 && keepAlpha)) {
                    continue;
                }
                if (below === 0 || (isNormal && coverage === 255)) {
                    for (let c = 0; c < channels; c++) {
                        canvas.colors[c][to] = colors[c][from];
                    }
                    if (!keepAlpha) {
                        canvas.alpha[to] = coverage;
                    }
                    continue;
                }

                for (let c = 0; c < channels; c++) {
                    backdrop[c] = canvas.colors[c][to] / 255;
                    source[c] = colors[c][from] / 255;
                }
                const blended = isNormal ? source : blendColor ? blendColor(backdrop, source) : null;
                const sourceAlpha = coverage / 255, backAlpha = below / 255;
                const resultAlpha = sourceAlpha + backAlpha - sourceAlpha * backAlpha;
                for (let c = 0; c < channels; c++) {
                    const mixed = blended ? blended[c] : blendChannel(backdrop[c], source[c]);
                    const color = sourceAlpha * ((1 - backAlpha) * source[c] + backAlpha * mixed);
                    canvas.colors[c][to] = 255 * (keepAlpha ? color + (1 - sourceAlpha) * backdrop[c]
                        : (color + (1 - sourceAlpha) * backAlpha * backdrop[c]) / resultAlpha);
                }
                if (!keepAlpha) {
                    canvas.alpha[to] = resultAlpha * 255;
                }
            }
        }
    }

    // The random pattern that Photoshop uses is unknown.
    getDissolveThreshold(x, y) {
        let hash = Math.imul(x, 0x9E3779B1) ^ Math.imul(y, 0x85EBCA77);
        hash = Math.imul(hash ^ (hash >>> 15), 0x2C1B3C6D);
        return ((hash ^ (hash >>> 12)) >>> 0) % 255;
    }

    // Mixes the canvas with the result of drawing something on it.
    mix(canvas, result, opacity, masks) {
        for (let y = 0, i = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++, i++) {
                const weight = this.getMaskCoverage(masks, x, y) * opacity / 65025;
                const before = canvas.alpha[i] / 255, after = result.alpha[i] / 255;
                const alpha = before + (after - before) * weight;
                if (weight > 0 && alpha > 0) {
                    canvas.colors.forEach((plane, c) => {
                        plane[i] = (plane[i] * before * (1 - weight) + result.colors[c][i] * after * weight) / alpha;
                    });
                }
                canvas.alpha[i] = alpha * 255;
            }
        }
    }
}
