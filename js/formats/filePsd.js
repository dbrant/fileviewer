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

const PSD_COLOR_MODES = { 0: "Bitmap", 1: "Grayscale", 2: "Indexed", 3: "RGB", 4: "CMYK", 7: "Multichannel", 8: "Duotone", 9: "Lab" };
const PSD_COMPRESSION_NAMES = [ "None", "PackBits", "ZIP", "ZIP with prediction" ];

const PSD_BLEND_MODE_NAMES = {
    "pass": "Pass through", "norm": "Normal", "diss": "Dissolve", "dark": "Darken", "mul ": "Multiply", "idiv": "Color burn", "lbrn": "Linear burn",
    "dkCl": "Darker color", "lite": "Lighten", "scrn": "Screen", "div ": "Color dodge", "lddg": "Linear dodge", "lgCl": "Lighter color", "over": "Overlay",
    "sLit": "Soft light", "hLit": "Hard light", "vLit": "Vivid light", "lLit": "Linear light", "pLit": "Pin light", "hMix": "Hard mix", "diff": "Difference",
    "smud": "Exclusion", "fsub": "Subtract", "fdiv": "Divide", "hue ": "Hue", "sat ": "Saturation", "colr": "Color", "lum ": "Luminosity"
};

const PSD_RESOURCE_NAMES = {
    1000: "Image dimensions", 1001: "Macintosh print manager info", 1002: "Macintosh page format", 1003: "Indexed color table", 1005: "Resolution",
    1006: "Alpha channel names", 1007: "Display info", 1008: "Caption", 1009: "Border", 1010: "Background color", 1011: "Print flags",
    1012: "Grayscale halftoning info", 1013: "Color halftoning info", 1014: "Duotone halftoning info", 1015: "Grayscale transfer function",
    1016: "Color transfer functions", 1017: "Duotone transfer functions", 1018: "Duotone image info", 1019: "Black and white values for dot range",
    1021: "EPS options", 1022: "Quick mask info", 1024: "Layer state", 1025: "Working path", 1026: "Layer groups", 1028: "IPTC", 1029: "Image mode for raw files",
    1030: "JPEG quality", 1032: "Grid and guides", 1033: "Thumbnail (Photoshop 4)", 1034: "Copyright flag", 1035: "URL", 1036: "Thumbnail", 1037: "Global angle",
    1038: "Color samplers (old)", 1039: "ICC profile", 1040: "Watermark", 1041: "ICC untagged profile flag", 1042: "Effects visible", 1043: "Spot halftone",
    1044: "Seed for document-specific IDs", 1045: "Unicode alpha channel names", 1046: "Indexed color table count", 1047: "Transparent color index",
    1049: "Global altitude", 1050: "Slices", 1051: "Workflow URL", 1052: "Jump to XPEP", 1053: "Alpha channel identifiers", 1054: "URL list",
    1057: "Version info", 1058: "Exif data 1", 1059: "Exif data 3", 1060: "XMP metadata", 1061: "Caption digest", 1062: "Print scale",
    1064: "Pixel aspect ratio", 1065: "Layer comps", 1066: "Alternate duotone colors", 1067: "Alternate spot colors", 1069: "Layer selection IDs",
    1070: "HDR toning info", 1071: "Print info", 1072: "Layer groups enabled", 1073: "Color samplers", 1074: "Measurement scale", 1075: "Timeline info",
    1076: "Sheet disclosure", 1077: "Display info", 1078: "Onion skins", 1080: "Count info", 1082: "Print information", 1083: "Print style",
    1084: "Macintosh NSPrintInfo", 1085: "Windows DEVMODE", 1086: "Autosave file path", 1087: "Autosave format", 1088: "Path selection state",
    2999: "Name of clipping path", 3000: "Origin path info", 7000: "ImageReady variables", 7001: "ImageReady data sets", 8000: "Lightroom workflow",
    10000: "Print flags info"
};

// Tagged blocks whose length has 64 bits in large (PSB) documents
const PSD_LONG_BLOCKS = [ "LMsk", "Lr16", "Lr32", "Layr", "Mt16", "Mt32", "Mtrn", "Alph", "FMsk", "lnk2", "FEid", "FXid", "PxSD" ];

const PSD_SECTION_GROUP_END = 3;
const PSD_MAX_GROUP_DEPTH = 100;
const PSD_MAX_PIXELS = 1 << 28;

function parsePsd(reader) {
    const results = new ResultNode("PSD structure");
    try {
        const psd = new PsdDocument(reader, results);
        psd.readStructure();
        const imageData = psdRender(psd);
        if (imageData) {
            reader.setContent({ type: "bitmap", imageData });
        }
    } catch (e) {
        reader.addWarning("Error while reading PSD: " + e);
    }
    return results;
}

// Describes the image resources that are found in Photoshop documents, and also embedded in
// JPEG and TIFF files. Returns the values of those that affect the decoding of a document.
function addPsdImageResources(node, reader, position, length) {
    const result = {};
    const end = Math.min(position + length, reader.length());
    while (position + 12 <= end) {
        const signature = reader.getAsciiStringAt(position, 4), id = reader.ushortBeAt(position + 4);
        if (![ "8BIM", "MeSa", "PHUT", "AgHg", "DCSR" ].includes(signature)) {
            reader.addWarning("Invalid Photoshop image resource at offset " + position + ".");
            break;
        }
        // The name and the data are each padded to an even length. The name includes the byte
        // with its length.
        const nameLength = reader.byteAt(position + 6);
        const name = decodeText(reader.bytesAt(position + 7, nameLength));
        position += 6 + nameLength + 1 + (nameLength + 1) % 2;
        const size = reader.uintBeAt(position), start = position + 4;
        const label = PSD_RESOURCE_NAMES[id] || (id >= 2000 && id < 2998 ? "Path" : id >= 4000 && id < 5000 ? "Plug-in data" : "Resource");
        const child = node.add(label + " [" + id + "]", size + " bytes" + (name ? ", \"" + name + "\"" : ""));
        if (start + size > end) {
            reader.addWarning("A Photoshop image resource is truncated.");
            break;
        }
        try {
            psdAddResource(child, reader, id, start, size, result);
        } catch (e) {
            reader.addWarning("Error while reading Photoshop image resource " + id + ": " + e);
        }
        position = start + size + size % 2;
    }
    return result;
}

function psdAddResource(node, reader, id, start, size, result) {
    const readUnicode = (offset) => reader.getStringAt(offset + 4, reader.uintBeAt(offset) * 2, "utf-16be");
    const readPascalStrings = () => {
        const names = [];
        for (let p = start; p < start + size; p += 1 + reader.byteAt(p)) {
            names.push(decodeText(reader.bytesAt(p + 1, reader.byteAt(p))));
        }
        return names.join("; ");
    };
    switch (id) {
        case 1005: {
            const units = { 1: "pixels per inch", 2: "pixels per cm" };
            node.add("Horizontal", formatNumber(reader.uintBeAt(start) / 65536) + " " + (units[1]));
            node.add("Vertical", formatNumber(reader.uintBeAt(start + 8) / 65536) + " " + (units[1]));
            node.add("Displayed in", units[reader.ushortBeAt(start + 4)] || "Unknown");
            break;
        }
        case 1006:
            node.value = readPascalStrings();
            break;
        case 1008: case 2999:
            node.value = decodeText(reader.bytesAt(start + 1, reader.byteAt(start)));
            break;
        case 1028:
            addIptc(node, reader.bytesAt(start, size));
            break;
        case 1030: {
            // Quality is stored with an offset, so that zero is medium.
            const formats = { 0: "Standard", 1: "Optimized", 0x101: "Progressive" };
            node.add("Quality", reader.shortBeAt(start) + 4);
            node.add("Format", describeEnum(reader.ushortBeAt(start + 2), formats));
            break;
        }
        case 1033: case 1036: {
            const format = reader.uintBeAt(start), width = reader.uintBeAt(start + 4), height = reader.uintBeAt(start + 8);
            node.add("Size", width + " × " + height);
            if (format === 1) {
                const compressedSize = Math.min(reader.uintBeAt(start + 20), size - 28);
                if (id === 1033) {
                    // Red and blue are swapped in this version, so it can't be displayed as is.
                    const image = jpegDecodeToImageData(reader.bytesAt(start + 28, compressedSize));
                    for (let p = 0; p < image.data.length; p += 4) {
                        [ image.data[p], image.data[p + 2] ] = [ image.data[p + 2], image.data[p] ];
                    }
                    addDecodedImage(node, "Thumbnail", image);
                } else {
                    result.thumbnail = addEmbeddedImage(node, "Thumbnail", reader, start + 28, compressedSize);
                }
            }
            break;
        }
        case 1034: case 1072:
            node.value = reader.byteAt(start) ? "Yes" : "No";
            break;
        case 1035:
            node.value = decodeText(reader.bytesAt(start, size));
            break;
        case 1037: case 1049:
            node.value = reader.intBeAt(start) + "°";
            break;
        case 1039:
            addIccProfile(node, reader.bytesAt(start, size));
            break;
        case 1045: {
            const names = [];
            for (let p = start; p + 4 <= start + size; p += 4 + reader.uintBeAt(p) * 2) {
                names.push(readUnicode(p));
            }
            node.value = names.join("; ");
            break;
        }
        case 1046: case 1047:
            node.value = reader.ushortBeAt(start);
            if (id === 1047) {
                result.transparentIndex = reader.ushortBeAt(start);
            }
            break;
        case 1044:
            node.value = reader.uintBeAt(start);
            break;
        case 1050: {
            if (reader.uintBeAt(start) === 6) {
                node.add("Name", readUnicode(start + 20));
                node.add("Slices", reader.uintBeAt(start + 20 + 4 + reader.uintBeAt(start + 20) * 2));
            }
            break;
        }
        case 1057: {
            result.hasRealMergedData = reader.byteAt(start + 4) !== 0;
            const writer = readUnicode(start + 5);
            node.add("Has a real merged image", result.hasRealMergedData ? "Yes" : "No");
            node.add("Written by", writer);
            node.add("Read by", readUnicode(start + 9 + reader.uintBeAt(start + 5) * 2));
            break;
        }
        case 1058:
            addTiffStructure(node, reader, start, { isExif: true });
            break;
        case 1060:
            addXmp(node, reader.bytesAt(start, size));
            break;
        case 1061:
            node.value = formatHexBytes(reader.bytesAt(start, size));
            break;
        case 1064:
            node.value = formatNumber(reader.doubleBeAt(start + 4));
            break;
    }
}

class PsdLayer {

    constructor() {
        this.name = "";
        this.channels = [];
        this.masks = [];
        this.fillOpacity = 255;
        this.section = 0;
        this.hasBlendRanges = false;
        this.blocks = new Set();
        this.children = [];
    }

    get isHidden() {
        return (this.flags & 2) !== 0;
    }

    get isGroup() {
        return this.section === 1 || this.section === 2;
    }

    findChannel(id) {
        return this.channels.find((channel) => channel.id === id);
    }

    // Stores a rectangle along with its size, which is zero if the rectangle is invalid.
    static setBounds(target, reader, position) {
        target.top = reader.intBeAt(position);
        target.left = reader.intBeAt(position + 4);
        target.bottom = reader.intBeAt(position + 8);
        target.right = reader.intBeAt(position + 12);
        target.width = Math.max(0, target.right - target.left);
        target.height = Math.max(0, target.bottom - target.top);
        if (target.width * target.height > PSD_MAX_PIXELS) {
            target.width = target.height = 0;
        }
        return target;
    }
}

/*
 A Photoshop document. The image is stored as the separate channels of each layer, followed by
 the merged image, which is the result of drawing all layers. All pixels are converted to 8 bits
 per channel.
 */
class PsdDocument {

    constructor(reader, results) {
        this.reader = reader;
        this.results = results;
        this.layers = [];
        this.resources = {};
        this.mergedOffset = -1;
        this.hasMergedAlpha = false;
    }

    // The number of channels that make up the color, as stored in the file
    get colorChannels() {
        return { 3: 3, 4: 4, 7: 1, 9: 3 }[this.colorMode] || 1;
    }

    // The number of channels after conversion for display
    get displayChannels() {
        return [ 2, 3, 4, 9 ].includes(this.colorMode) ? 3 : 1;
    }

    readLength(position) {
        return this.isLarge ? this.reader.ulongBeAt(position) : this.reader.uintBeAt(position);
    }

    readStructure() {
        const { reader, results } = this;
        const version = reader.ushortBeAt(4);
        if (version !== 1 && version !== 2) {
            throw new Error("Unsupported Photoshop file version: " + version);
        }
        this.isLarge = version === 2;
        this.channelCount = reader.ushortBeAt(12);
        this.height = reader.uintBeAt(14);
        this.width = reader.uintBeAt(18);
        this.depth = reader.ushortBeAt(22);
        this.colorMode = reader.ushortBeAt(24);
        results.add("Version", describeEnum(version, { 1: "PSD", 2: "PSB (large document)" }));
        results.add("Width", this.width);
        results.add("Height", this.height);
        results.add("Channels", this.channelCount);
        results.add("Bits per channel", this.depth);
        results.add("Color mode", describeEnum(this.colorMode, PSD_COLOR_MODES));
        if (this.width < 1 || this.height < 1 || this.width * this.height > PSD_MAX_PIXELS) {
            throw new Error("This image has invalid dimensions, or is too large.");
        }
        if (![ 1, 8, 16, 32 ].includes(this.depth)) {
            throw new Error("Unsupported number of bits per channel: " + this.depth);
        }
        if (this.channelCount < this.colorChannels) {
            throw new Error("This image has too few channels.");
        }

        let position = 26;
        const colorLength = reader.uintBeAt(position);
        this.palette = reader.bytesAt(position + 4, colorLength);
        results.add("Color mode data", colorLength + " bytes");
        position += 4 + colorLength;

        const resourceLength = reader.uintBeAt(position);
        this.resources = addPsdImageResources(results.add("Image resources"), reader, position + 4, resourceLength);
        if (this.resources.thumbnail) {
            reader.setEmbeddedPreview(this.resources.thumbnail);
        }
        position += 4 + resourceLength;

        const lengthSize = this.isLarge ? 8 : 4;
        const layerLength = this.readLength(position);
        position += lengthSize;
        const layerNode = results.add("Layers", layerLength + " bytes");
        if (layerLength > 0) {
            try {
                this.readLayersAndMasks(layerNode, position, Math.min(position + layerLength, reader.length()));
            } catch (e) {
                reader.addWarning("Error while reading PSD layers: " + e);
                this.layers = [];
            }
        }
        position += layerLength;
        if (position + 2 <= reader.length()) {
            this.mergedOffset = position;
            results.add("Merged image", describeEnum(reader.ushortBeAt(position), PSD_COMPRESSION_NAMES) + ", " + (reader.length() - position - 2) + " bytes");
        } else {
            reader.addWarning("The file is truncated before the merged image.");
        }
    }

    readLayersAndMasks(node, start, end) {
        const { reader } = this;
        const lengthSize = this.isLarge ? 8 : 4;
        const infoLength = this.readLength(start);
        let position = start + lengthSize;
        if (infoLength > 0) {
            this.readLayers(position);
        }
        position += infoLength;
        if (position + 4 <= end) {
            // Global mask settings, which don't affect the image
            position += 4 + reader.uintBeAt(position);
        }
        const others = [];
        this.forEachBlock(position, end, (key, offset, length) => {
            // With 16 and 32 bits, the layers are here instead.
            if ([ "Lr16", "Lr32", "Layr" ].includes(key) && this.layers.length === 0 && length > 0) {
                this.readLayers(offset);
            } else {
                others.push([ key, length ]);
            }
        });
        this.root = this.buildTree();
        this.describeLayers(node, this.root);
        if (others.length > 0) {
            const blocks = node.add("Additional information");
            others.forEach(([ key, length ]) => blocks.add(key, length + " bytes"));
        }
    }

    forEachBlock(position, end, callback) {
        const { reader } = this;
        while (position + 12 <= end) {
            // Padding isn't always included in the length of a block, so look for the start of
            // the next one.
            let skip = 0;
            while (skip < 4 && !reader.matches(position + skip, "8BIM") && !reader.matches(position + skip, "8B64")) {
                skip++;
            }
            if (skip === 4) {
                break;
            }
            position += skip;
            const key = reader.getAsciiStringAt(position + 4, 4);
            const isLong = this.isLarge && PSD_LONG_BLOCKS.includes(key);
            const offset = position + (isLong ? 16 : 12);
            const length = Math.min(isLong ? reader.ulongBeAt(position + 8) : reader.uintBeAt(position + 8), Math.max(0, end - offset));
            callback(key, offset, length);
            position = offset + length;
        }
    }

    readLayers(position) {
        const { reader } = this;
        const count = reader.shortBeAt(position);
        position += 2;
        // A negative number means that the first extra channel of the merged image is its alpha.
        this.hasMergedAlpha = count < 0;
        const layers = [];
        for (let i = 0; i < Math.abs(count); i++) {
            const layer = new PsdLayer();
            position = this.readLayer(layer, position);
            layers.push(layer);
        }
        // The pixels of all channels follow, starting with the kind of compression.
        for (const layer of layers) {
            for (const channel of layer.channels) {
                channel.offset = position;
                position += channel.length;
            }
        }
        if (position > reader.length()) {
            reader.addWarning("The file is truncated within the layers.");
        }
        this.layers = layers;
    }

    // Returns the position after the layer's record.
    readLayer(layer, position) {
        const { reader } = this;
        PsdLayer.setBounds(layer, reader, position);
        const channelCount = reader.ushortBeAt(position + 16);
        position += 18;
        for (let i = 0; i < channelCount; i++) {
            layer.channels.push({ id: reader.shortBeAt(position), length: this.readLength(position + 2) });
            position += this.isLarge ? 10 : 6;
        }
        layer.blendMode = reader.getAsciiStringAt(position + 4, 4);
        layer.opacity = reader.byteAt(position + 8);
        layer.isClipped = reader.byteAt(position + 9) !== 0;
        layer.flags = reader.byteAt(position + 10);
        const end = position + 16 + reader.uintBeAt(position + 12);
        position += 16;

        const maskLength = reader.uintBeAt(position);
        position += 4;
        if (maskLength >= 18) {
            const addMask = (id, offset, color, flags) => layer.masks.push(PsdLayer.setBounds({ id, defaultColor: reader.byteAt(color),
                isDisabled: (reader.byteAt(flags) & 2) !== 0 }, reader, offset));
            addMask(-2, position, position + 16, position + 17);
            // The mask made by the user is stored separately if there's also a vector mask.
            if (maskLength >= 36 && layer.findChannel(-3)) {
                addMask(-3, position + 20, position + 19, position + 18);
            }
        }
        position += maskLength;

        const rangesLength = reader.uintBeAt(position);
        position += 4;
        for (let p = position; p + 4 <= position + rangesLength; p += 4) {
            layer.hasBlendRanges = layer.hasBlendRanges || reader.uintBeAt(p) !== 0xFFFF;
        }
        position += rangesLength;

        const nameLength = reader.byteAt(position);
        layer.name = decodeString(reader.bytesAt(position + 1, nameLength));
        position += Math.ceil((1 + nameLength) / 4) * 4;
        this.forEachBlock(position, end, (key, offset, length) => {
            layer.blocks.add(key);
            if (key === "luni" && length >= 4) {
                layer.name = reader.getStringAt(offset + 4, Math.min(reader.uintBeAt(offset) * 2, length - 4), "utf-16be") || layer.name;
            } else if ((key === "lsct" || key === "lsdk") && length >= 4) {
                layer.section = reader.uintBeAt(offset);
                if (length >= 12 && reader.matches(offset + 4, "8BIM")) {
                    layer.blendMode = reader.getAsciiStringAt(offset + 8, 4);
                }
            } else if (key === "iOpa" && length >= 1) {
                layer.fillOpacity = reader.byteAt(offset);
            }
        });
        return end;
    }

    // Groups are stored as a flat list, from bottom to top: a marker for the end of the group,
    // then its layers, and then the group itself.
    buildTree() {
        const stack = [ [] ];
        let ignored = 0;
        for (const layer of this.layers) {
            if (layer.section === PSD_SECTION_GROUP_END) {
                if (stack.length <= PSD_MAX_GROUP_DEPTH) {
                    stack.push([]);
                } else {
                    ignored++;
                }
                continue;
            }
            if (layer.isGroup) {
                if (ignored > 0) {
                    ignored--;
                } else if (stack.length > 1) {
                    layer.children = stack.pop();
                }
            }
            stack[stack.length - 1].push(layer);
        }
        while (stack.length > 1) {
            const orphans = stack.pop();
            stack[stack.length - 1].push(...orphans);
        }
        return stack[0];
    }

    // Lists the layers from top to bottom, like Photoshop.
    describeLayers(node, layers) {
        for (const layer of layers.slice().reverse()) {
            const child = node.add(layer.isGroup ? "Group" : "Layer", layer.name);
            child.add("Blend mode", PSD_BLEND_MODE_NAMES[layer.blendMode] || layer.blendMode);
            child.add("Opacity", Math.round(layer.opacity / 2.55) + "%");
            if (layer.fillOpacity !== 255) {
                child.add("Fill opacity", Math.round(layer.fillOpacity / 2.55) + "%");
            }
            child.add("Visible", layer.isHidden ? "No" : "Yes");
            if (layer.isClipped) {
                child.add("Clipped to the layer below", "Yes");
            }
            if (layer.width > 0 && layer.height > 0) {
                child.add("Position", layer.left + ", " + layer.top);
                child.add("Size", layer.width + " × " + layer.height);
            }
            layer.masks.forEach((mask) => child.add("Mask", mask.width + " × " + mask.height + " at " + mask.left + ", " + mask.top
                + (mask.isDisabled ? " (disabled)" : "")));
            if (!layer.isGroup) {
                const names = { "-1": "Alpha", "-2": "Mask", "-3": "User mask" };
                const channels = child.add("Channels", layer.channels.length);
                layer.channels.forEach((channel) => channels.add(names[channel.id] || "Channel " + channel.id, channel.length + " bytes"));
            }
            if (layer.blocks.size > 0) {
                child.add("Additional information", Array.from(layer.blocks).join(", "));
            }
            this.describeLayers(child, layer.children);
        }
    }

    // Returns one channel of a layer. Missing parts are zero.
    readLayerChannel(layer, id) {
        const channel = layer.findChannel(id);
        const { width, height } = layer.masks.find((mask) => mask.id === id) || layer;
        const { reader } = this;
        if (!channel || channel.length < 2 || width === 0 || height === 0 || channel.offset + 2 > reader.length()) {
            return new Uint8Array(width * height);
        }
        const compression = reader.ushortBeAt(channel.offset);
        const planes = this.readPlanes(channel.offset + 2, channel.offset + channel.length, compression, 1, 1, width, height);
        return this.convertDepth(planes[0], width, height, id < 0);
    }

    // Returns the first few channels of the merged image.
    readMergedChannels(count) {
        const compression = this.reader.ushortBeAt(this.mergedOffset);
        return this.readPlanes(this.mergedOffset + 2, this.reader.length(), compression, count, this.channelCount, this.width, this.height)
            .map((plane, i) => this.convertDepth(plane, this.width, this.height, i >= this.colorChannels));
    }

    readPlanes(start, end, compression, count, totalCount, width, height) {
        const { reader } = this;
        const rowBytes = Math.ceil(width * this.depth / 8), size = rowBytes * height;
        const planes = [];
        let isTruncated = false;
        if (compression === 0) {
            for (let i = 0; i < count; i++) {
                const plane = new Uint8Array(size), data = reader.bytesAt(start + i * size, size);
                plane.set(data);
                isTruncated = isTruncated || data.length < size;
                planes.push(plane);
            }
        } else if (compression === 1) {
            // The compressed lengths of all rows come first.
            const entrySize = this.isLarge ? 4 : 2;
            const input = reader.bytesAt(0);
            let position = start + totalCount * height * entrySize, entry = start;
            for (let i = 0; i < count; i++) {
                const plane = new Uint8Array(size);
                for (let y = 0; y < height && entry + entrySize <= input.length; y++, entry += entrySize) {
                    const length = this.isLarge ? reader.uintBeAt(entry) : reader.ushortBeAt(entry);
                    if (unpackBits(input, position, position + length, plane, y * rowBytes, rowBytes) < rowBytes) {
                        isTruncated = true;
                    }
                    position += length;
                }
                planes.push(plane);
            }
        } else if (compression === 2 || compression === 3) {
            const { data, complete } = inflate(reader.bytesAt(start, end - start), { size: size * count });
            isTruncated = !complete;
            for (let i = 0; i < count; i++) {
                const plane = data.subarray(i * size, (i + 1) * size);
                if (compression === 3) {
                    this.undoPrediction(plane, height, rowBytes);
                }
                planes.push(plane);
            }
        } else {
            throw new Error("Unsupported Photoshop compression: " + compression);
        }
        if (isTruncated) {
            reader.addWarning("Part of the image data is missing or damaged.");
        }
        return planes;
    }

    undoPrediction(plane, height, rowBytes) {
        const row = new Uint8Array(rowBytes);
        for (let start = 0; start < height * rowBytes; start += rowBytes) {
            if (this.depth === 16) {
                for (let i = start + 2; i < start + rowBytes; i += 2) {
                    const value = ((plane[i - 2] << 8) | plane[i - 1]) + ((plane[i] << 8) | plane[i + 1]);
                    plane[i] = value >> 8;
                    plane[i + 1] = value;
                }
                continue;
            }
            for (let i = start + 1; i < start + rowBytes; i++) {
                plane[i] += plane[i - 1];
            }
            if (this.depth === 32) {
                // The bytes of each row are grouped by their significance.
                const count = rowBytes / 4;
                row.set(plane.subarray(start, start + rowBytes));
                for (let i = 0; i < rowBytes; i++) {
                    plane[start + i] = row[(i & 3) * count + (i >> 2)];
                }
            }
        }
    }

    convertDepth(data, width, height, isLinear) {
        if (this.depth === 8) {
            return data;
        }
        const count = width * height, result = new Uint8Array(count);
        if (this.depth === 16) {
            for (let i = 0; i < count; i++) {
                result[i] = data[i * 2];
            }
        } else if (this.depth === 32) {
            // Floating point values in linear light. Transparency and masks have no gamma.
            const view = new DataView(data.buffer, data.byteOffset);
            for (let i = 0; i < count; i++) {
                const value = view.getFloat32(i * 4);
                result[i] = isLinear ? Math.max(0, Math.min(255, Math.round(value * 255))) : linearToSrgbByte(value);
            }
        } else {
            // A 1 is black.
            const rowBytes = Math.ceil(width / 8);
            for (let i = 0; i < count; i++) {
                const x = i % width, y = (i - x) / width;
                result[i] = data[y * rowBytes + (x >> 3)] & (0x80 >> (x & 7)) ? 0 : 255;
            }
        }
        return result;
    }

    // Converts channels as stored in the file to either gray, or red, green, and blue.
    toDisplayColors(planes) {
        if (this.displayChannels === 1) {
            return [ planes[0] ];
        }
        if (this.colorMode === 3) {
            return planes.slice(0, 3);
        }
        const count = planes[0].length;
        const result = [ 0, 1, 2 ].map(() => new Uint8Array(count));
        if (this.colorMode === 2) {
            result.forEach((plane, c) => {
                for (let i = 0; i < count; i++) {
                    plane[i] = this.palette[c * 256 + planes[0][i]];
                }
            });
        } else if (this.colorMode === 4) {
            // The values are inverted, so that 255 means no ink. Color profiles are ignored.
            result.forEach((plane, c) => {
                for (let i = 0; i < count; i++) {
                    plane[i] = Math.round(planes[c][i] * planes[3][i] / 255);
                }
            });
        } else {
            const convert = cacheColorConversion((l, a, b) => labToRgb(l * 100 / 255, a - 128, b - 128));
            for (let i = 0; i < count; i++) {
                const color = convert(planes[0][i], planes[1][i], planes[2][i]);
                result[0][i] = color >> 16;
                result[1][i] = color >> 8;
                result[2][i] = color;
            }
        }
        return result;
    }
}

/*
 The merged image is the best one to show, since it includes everything that isn't supported here,
 such as text and layer effects. But it can also be a placeholder: Photoshop leaves it blank if the
 "Maximize Compatibility" option is off, and PhotoDeluxe writes a message there instead. Older files
 don't say whether this is the case, but both kinds of placeholder are purely black and white.
 */
function psdRender(psd) {
    const { reader, results } = psd;
    const hasLayers = psd.layers.some((layer) => layer.width > 0 && layer.height > 0);
    let merged = null;
    if (psd.mergedOffset >= 0 && !(hasLayers && psd.resources.hasRealMergedData === false)) {
        try {
            merged = psd.readMergedChannels(psd.colorChannels + (psd.hasMergedAlpha && psd.channelCount > psd.colorChannels ? 1 : 0));
        } catch (e) {
            reader.addWarning("Error while reading the merged image: " + e);
        }
        if (merged && hasLayers && psd.resources.hasRealMergedData === undefined && psdIsPlaceholder(psd, merged)) {
            merged = null;
        }
    }
    if (!merged) {
        if (!hasLayers) {
            return null;
        }
        results.add("Displayed image", "Composed from the layers, since the file has no merged image");
        const canvas = new PsdCompositor(psd).render();
        return psdToImageData(psd, canvas.colors, canvas.alpha);
    }

    const colors = psd.toDisplayColors(merged);
    let alpha = null;
    if (merged.length > psd.colorChannels) {
        // Transparent documents are merged with a white background, so take it away again.
        alpha = merged[psd.colorChannels];
        for (const plane of colors) {
            for (let i = 0; i < plane.length; i++) {
                const a = alpha[i];
                plane[i] = a === 0 ? 0 : Math.max(0, Math.min(255, Math.round((plane[i] - 255 + a) * 255 / a)));
            }
        }
    } else if (psd.colorMode === 2 && psd.resources.transparentIndex !== undefined) {
        alpha = merged[0].map((index) => index === psd.resources.transparentIndex ? 0 : 255);
    }
    if (psd.colorMode === 7 || psd.colorMode === 8) {
        reader.addWarning("Only the first channel of this " + PSD_COLOR_MODES[psd.colorMode].toLowerCase() + " image is displayed, as grayscale.");
    }
    return psdToImageData(psd, colors, alpha);
}

function psdIsPlaceholder(psd, planes) {
    if ((psd.colorMode !== 1 && psd.colorMode !== 3) || psd.depth !== 8) {
        return false;
    }
    const first = planes[0];
    return first.every((value, i) => (value === 0 || value === 255) && (psd.colorMode === 1 || (planes[1][i] === value && planes[2][i] === value)));
}

function psdToImageData(psd, colors, alpha) {
    const image = new ImageData(psd.width, psd.height);
    const pixels = image.data;
    const red = colors[0], green = colors[1] || red, blue = colors[2] || red;
    for (let i = 0, p = 0; p < pixels.length; i++, p += 4) {
        pixels[p] = red[i];
        pixels[p + 1] = green[i];
        pixels[p + 2] = blue[i];
        pixels[p + 3] = alpha ? alpha[i] : 255;
    }
    return image;
}
