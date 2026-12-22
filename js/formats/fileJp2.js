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

const JP2_BOX_NAMES = {
    "jP  ": "Signature", "ftyp": "File type", "jp2h": "Header", "ihdr": "Image header", "bpcc": "Bits per component", "colr": "Color space", "pclr": "Palette",
    "cmap": "Component mapping", "cdef": "Channel definitions", "res ": "Resolution", "resc": "Capture resolution", "resd": "Display resolution",
    "jp2c": "Image data", "jp2i": "Intellectual property", "xml ": "XML", "uuid": "Extension", "uinf": "Extension info", "ulst": "Extension list", "url ": "URL",
    "rreq": "Reader requirements", "jpch": "Codestream header", "jplh": "Compositing layer header", "asoc": "Association", "lbl ": "Label",
    "nlst": "Number list", "bfil": "Binary filter", "drep": "Desired reproduction", "ftbl": "Fragment table", "flst": "Fragment list", "cref": "Cross-reference",
    "mdat": "Media data", "comp": "Composition", "copt": "Composition options", "inst": "Instruction set", "free": "Free space", "cgrp": "Color group",
    "opct": "Opacity", "creg": "Codestream registration", "roid": "Region of interest"
};
const JP2_CONTAINERS = [ "jp2h", "res ", "uinf", "jpch", "jplh", "asoc", "ftbl", "comp", "cgrp" ];
const JP2_COLOR_SPACES = {
    0: "Bilevel", 1: "YCbCr (ITU-R BT.709)", 3: "YCbCr (ITU-R BT.601)", 4: "YCbCr (ITU-R BT.601)", 9: "PhotoYCC", 11: "CMY", 12: "CMYK", 13: "YCCK", 14: "CIE L*a*b*",
    15: "Bilevel", 16: "sRGB", 17: "Grayscale", 18: "sYCC", 19: "CIE JAB", 20: "e-sRGB", 21: "ROMM RGB", 22: "YPbPr (1125/60)", 23: "YPbPr (1250/50)", 24: "e-sYCC"
};
const JP2_SPACE_CMYK = 12, JP2_SPACE_GRAY = 17;
const JP2_YCC_SPACES = [ 1, 3, 4, 18, 22, 23, 24 ];
const JP2_COLOR_SPACES_WITH_3_CHANNELS = JP2_YCC_SPACES.concat(16);

const JP2_MARKER_NAMES = {
    0x4F: "SOC", 0x50: "CAP", 0x51: "SIZ", 0x52: "COD", 0x53: "COC", 0x55: "TLM", 0x57: "PLM", 0x58: "PLT", 0x5C: "QCD", 0x5D: "QCC", 0x5E: "RGN", 0x5F: "POC",
    0x60: "PPM", 0x61: "PPT", 0x63: "CRG", 0x64: "COM", 0x90: "SOT", 0x93: "SOD", 0xD9: "EOC"
};
const JP2_MARKER_DESCRIPTIONS = {
    0x4F: "Start of codestream", 0x50: "Extended capabilities", 0x51: "Image and tile size", 0x52: "Coding style", 0x53: "Coding style of a component",
    0x55: "Tile-part lengths", 0x57: "Packet lengths", 0x58: "Packet lengths of a tile-part", 0x5C: "Quantization", 0x5D: "Quantization of a component",
    0x5E: "Region of interest", 0x5F: "Progression order change", 0x60: "Packed packet headers", 0x61: "Packed packet headers of a tile-part",
    0x63: "Component registration", 0x64: "Comment", 0x90: "Start of tile-part", 0x93: "Start of data", 0xD9: "End of codestream"
};
const JP2_PROGRESSION_ORDERS = [
    "Layer, resolution, component, position", "Resolution, layer, component, position", "Resolution, position, component, layer",
    "Position, component, resolution, layer", "Component, position, resolution, layer"
];
const JP2_PROFILES = { 0: "No restrictions", 1: "Profile 0", 2: "Profile 1", 3: "Digital cinema 2K", 4: "Digital cinema 4K" };

const JP2_MAX_DEPTH = 16;

function parseJp2(reader) {
    const results = new ResultNode("JPEG 2000 structure");
    const parser = new Jp2Parser(reader);
    try {
        if (reader.matches(0, [ 0xFF, 0x4F ])) {
            parser.codestreams.push({ position: 0, length: reader.length() });
            parser.addCodestream(results, 0, reader.length());
        } else {
            parser.addBoxes(results, 0, reader.length(), 0);
        }
    } catch (e) {
        reader.addWarning("Error while reading JPEG 2000: " + e);
    }
    const { codestreams, header } = parser;
    if (codestreams.length > 0) {
        reader.setContent({
            type: "bitmap",
            pageCount: codestreams.length,
            pageLabel: "Image",
            getPage: (i) => {
                const image = jpeg2000Decode(reader.bytesAt(codestreams[i].position, codestreams[i].length));
                if (image.truncated) {
                    reader.addWarning("Some of the image data is missing.");
                }
                return new Jp2Renderer(image, header).render();
            }
        });
    } else {
        reader.addWarning("The file has no image data.");
    }
    return results;
}

// Describes the structure, and collects what's needed for displaying the image.
class Jp2Parser {

    constructor(reader) {
        this.reader = reader;
        this.codestreams = [];
        this.header = { colorSpace: -1, palette: null, componentMap: [], channels: [] };
    }

    addBoxes(node, position, end, depth) {
        const { reader } = this;
        while (position + 8 <= end) {
            let size = reader.uintBeAt(position), headerSize = 8;
            const type = reader.getAsciiStringAt(position + 4, 4);
            if (size === 1) {
                size = reader.ulongBeAt(position + 8);
                headerSize = 16;
            } else if (size === 0) {
                size = end - position;
            }
            if (size < headerSize || !/^[\x20-\x7E]{4}$/.test(type)) {
                reader.addWarning("Invalid box at offset " + position + ".");
                return;
            }
            if (position + size > end) {
                reader.addWarning("The " + type.trim() + " box is truncated.");
            }
            const start = position + headerSize, boxEnd = Math.min(position + size, end);
            const child = node.add(type.trim() + (JP2_BOX_NAMES[type] ? " (" + JP2_BOX_NAMES[type] + ")" : ""), (size - headerSize) + " bytes");
            try {
                if (JP2_CONTAINERS.includes(type)) {
                    if (depth < JP2_MAX_DEPTH) {
                        this.addBoxes(child, start, boxEnd, depth + 1);
                    }
                } else {
                    this.addBox(child, type, start, boxEnd);
                }
            } catch (e) {
                reader.addWarning("Error while reading the " + type.trim() + " box: " + e);
            }
            position += size;
        }
    }

    addBox(node, type, start, end) {
        const { reader, header } = this;
        const size = end - start;
        const byte = (offset) => reader.byteAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset);
        const describeDepth = (value) => ((value & 0x7F) + 1) + (value & 0x80 ? ", signed" : "");
        switch (type) {
            case "ftyp": {
                const brands = [];
                for (let p = start + 8; p + 4 <= end; p += 4) {
                    brands.push(reader.getAsciiStringAt(p, 4).trim());
                }
                node.add("Brand", reader.getAsciiStringAt(start, 4));
                node.add("Version", reader.uintBeAt(start + 4));
                node.add("Compatible brands", brands.join(", "));
                break;
            }
            case "ihdr":
                node.add("Size", reader.uintBeAt(start + 4) + " × " + reader.uintBeAt(start));
                node.add("Components", ushort(8));
                node.add("Bits per component", byte(10) === 0xFF ? "Varies" : describeDepth(byte(10)));
                node.add("Compression", describeEnum(byte(11), { 7: "JPEG 2000" }));
                node.add("Color space is unknown", byte(12) ? "Yes" : "No");
                node.add("Intellectual property", byte(13) ? "Yes" : "No");
                break;
            case "bpcc":
                node.value = Array.from(reader.bytesAt(start, size), describeDepth).join("; ");
                break;
            case "colr": {
                const method = byte(0);
                node.add("Method", describeEnum(method, { 1: "Enumerated", 2: "Restricted ICC profile", 3: "ICC profile", 4: "Vendor-specific" }));
                if (method === 1) {
                    const space = reader.uintBeAt(start + 3);
                    node.add("Color space", describeEnum(space, JP2_COLOR_SPACES));
                    if (header.colorSpace < 0) {
                        header.colorSpace = space;
                    }
                } else if (method === 2 || method === 3) {
                    addIccProfile(node, reader.bytesAt(start + 3, size - 3));
                }
                break;
            }
            case "pclr":
                this.readPalette(node, start, end);
                break;
            case "cmap":
                header.componentMap = [];
                addLimited(node, size >> 2, (i) => {
                    const p = start + i * 4;
                    const item = { component: reader.ushortBeAt(p), usesPalette: reader.byteAt(p + 2) === 1, column: reader.byteAt(p + 3) };
                    header.componentMap.push(item);
                    node.add("Channel " + (i + 1), "Component " + (item.component + 1) + (item.usesPalette ? ", through column " + (item.column + 1) + " of the palette" : ""));
                });
                break;
            case "cdef":
                header.channels = [];
                addLimited(node, Math.min(ushort(0), Math.floor((size - 2) / 6)), (i) => {
                    const p = 2 + i * 6;
                    const item = { channel: ushort(p), type: ushort(p + 2), color: ushort(p + 4) };
                    header.channels.push(item);
                    node.add("Channel " + (item.channel + 1), describeEnum(item.type, { 0: "Color", 1: "Opacity", 2: "Premultiplied opacity", 65535: "Not specified" })
                        + (item.color === 0 ? ", for the whole image" : item.color === 65535 ? "" : ", for color " + item.color));
                });
                break;
            case "resc":
            case "resd": {
                const getResolution = (p, exponent) => ushort(p) / ushort(p + 2) * Math.pow(10, reader.sbyteAt(start + exponent)) * 0.0254;
                node.value = formatNumber(getResolution(4, 9), 2) + " × " + formatNumber(getResolution(0, 8), 2) + " dpi";
                break;
            }
            case "jp2c":
                this.codestreams.push({ position: start, length: size });
                this.addCodestream(node, start, end);
                break;
            case "xml ": {
                const bytes = reader.bytesAt(start, Math.min(size, 0x100000));
                if (decodeText(bytes).includes("adobe:ns:meta")) {
                    addXmp(node, bytes);
                } else {
                    node.add("Text", decodeText(bytes).slice(0, 10000));
                }
                break;
            }
            case "lbl ":
                node.value = reader.getStringAt(start, Math.min(size, 10000), "utf-8");
                break;
            case "url ":
                node.value = reader.getStringAt(start + 4, Math.min(size - 4, 10000), "utf-8").replace(/\0+$/, "");
                break;
            case "uuid":
                this.addExtension(node, start, end);
                break;
        }
    }

    addExtension(node, start, end) {
        const { reader } = this;
        const id = Array.from(reader.bytesAt(start, 16), (b) => b.toString(16).padStart(2, "0")).join("");
        const position = start + 16;
        node.add("Identifier", id);
        switch (id) {
            case "be7acfcb97a942e89c71999491e3afac":
                addXmp(node, reader.bytesAt(position, end - position));
                break;
            case "b14bf8bd083d4b43a5ae8cd7d5a6ce03":
                addTiffStructure(node.add("Geographic information"), reader, position);
                break;
            case "4a706754696666457869662d3e4a5032":
                addTiffStructure(node.add("Exif"), reader, position, { isExif: true });
                break;
            case "33c7a4d2b81d4723a0baf1a3e097ad38":
                addIptc(node.add("IPTC"), reader.bytesAt(position, end - position));
                break;
        }
    }

    readPalette(node, start, end) {
        const { reader } = this;
        const count = reader.ushortBeAt(start), columnCount = reader.byteAt(start + 2);
        const columns = Array.from({ length: columnCount }, (_, i) => {
            const depth = reader.byteAt(start + 3 + i);
            return { precision: Math.min((depth & 0x7F) + 1, 32), isSigned: (depth & 0x80) !== 0, values: new Array(count).fill(0) };
        });
        node.add("Colors", count);
        node.add("Channels", columnCount);
        node.add("Bits per channel", columns.map((column) => column.precision).join(", "));
        let position = start + 3 + columnCount;
        for (let i = 0; i < count; i++) {
            for (const column of columns) {
                let value = 0;
                for (let k = 0; k < Math.ceil(column.precision / 8); k++) {
                    value = value * 256 + (position < end ? reader.byteAt(position++) : 0);
                }
                column.values[i] = column.isSigned && value >= 2 ** (column.precision - 1) ? value - 2 ** column.precision : value;
            }
        }
        if (count > 0 && columnCount > 0) {
            this.header.palette = columns;
        }
    }

    // Describes the segments that the compressed data starts with, and the parts that follow.
    addCodestream(node, start, end) {
        const { reader } = this;
        let position = start, tileParts = 0, tileNode = null;
        let parent = node;
        while (position + 2 <= end) {
            const marker = reader.byteAt(position + 1);
            if (reader.byteAt(position) !== 0xFF || marker < 0x30) {
                reader.addWarning("Invalid marker in the image data at offset " + position + ".");
                break;
            }
            const label = (JP2_MARKER_NAMES[marker] || toHex(0xFF00 + marker)) + (JP2_MARKER_DESCRIPTIONS[marker] ? " (" + JP2_MARKER_DESCRIPTIONS[marker] + ")" : "");
            if (marker === 0x4F || marker === 0xD9) {
                node.add(label);
                position += 2;
                if (marker === 0xD9) {
                    break;
                }
                continue;
            }
            if (marker === 0x93) {
                // The rest of this tile-part is compressed data.
                parent.add(label);
                position = tileNode.end;
                parent = node;
                continue;
            }
            const size = reader.ushortBeAt(position + 2);
            if (marker === 0x90) {
                const length = reader.uintBeAt(position + 6);
                tileNode = { end: length > 0 ? position + length : end };
                if (tileNode.end <= position + 2 + size) {
                    reader.addWarning("A tile-part has an invalid size.");
                    break;
                }
                if (++tileParts > 1000) {
                    node.add("…", "and more tile-parts");
                    break;
                }
                parent = node.add(label, "Tile " + (reader.ushortBeAt(position + 4) + 1) + ", part " + (reader.byteAt(position + 10) + 1));
                parent.add("Offset", position);
                parent.add("Size", length > 0 ? length + " bytes" : "Until the end");
                parent.add("Number of parts", reader.byteAt(position + 11) || "Not specified");
            } else {
                this.addSegment(parent.add(label, size + " bytes"), marker, position + 4, size - 2);
            }
            position += 2 + size;
        }
        if (tileNode && tileNode.end > end) {
            reader.addWarning("The image data is truncated.");
        }
    }

    addSegment(node, marker, start, size) {
        const { reader } = this;
        const byte = (offset) => reader.byteAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset), uint = (offset) => reader.uintBeAt(start + offset);
        switch (marker) {
            case 0x51: {
                node.add("Capabilities", describeEnum(ushort(0), JP2_PROFILES));
                const count = ushort(34);
                node.add("Image size", (uint(2) - uint(10)) + " × " + (uint(6) - uint(14)));
                node.add("Image position", uint(10) + ", " + uint(14));
                node.add("Tile size", uint(18) + " × " + uint(22));
                node.add("Tile position", uint(26) + ", " + uint(30));
                const components = node.add("Components", count);
                addLimited(components, Math.min(count, Math.floor((size - 36) / 3)), (i) => {
                    const depth = byte(36 + i * 3);
                    components.add("Component " + (i + 1), ((depth & 0x7F) + 1) + " bits, " + (depth & 0x80 ? "signed" : "unsigned")
                        + ", subsampling " + byte(37 + i * 3) + " × " + byte(38 + i * 3));
                });
                break;
            }
            case 0x52: {
                node.add("Style", describeFlags(byte(0), { 1: "custom precincts", 2: "start-of-packet markers", 4: "end-of-packet-header markers" }));
                node.add("Progression order", describeEnum(byte(1), JP2_PROGRESSION_ORDERS));
                node.add("Quality layers", ushort(2));
                node.add("Component transform", byte(4) ? "Yes" : "No");
                node.add("Decomposition levels", byte(5));
                node.add("Code-block size", (4 << byte(6)) + " × " + (4 << byte(7)));
                node.add("Code-block style", describeFlags(byte(8), {
                    1: "arithmetic coding bypass", 2: "reset of probabilities", 4: "termination on each pass", 8: "vertically causal context", 16: "predictable termination",
                    32: "segmentation symbols", 64: "high throughput"
                }));
                node.add("Wavelet", describeEnum(byte(9), [ "9/7, lossy", "5/3, lossless" ]));
                break;
            }
            case 0x5C:
                node.add("Style", describeEnum(byte(0) & 0x1F, [ "None", "Derived", "Expounded" ]));
                node.add("Guard bits", byte(0) >> 5);
                break;
            case 0x64:
                node.add("Text", ushort(0) === 1 ? reader.getStringAt(start + 2, size - 2, "windows-1252") : formatHexBytes(reader.bytesAt(start + 2, size - 2), 64));
                break;
        }
    }
}

// Turns decoded components into pixels, according to what the boxes in the file say about them.
class Jp2Renderer {

    constructor(image, header) {
        this.image = image;
        this.header = header;
        this.pixelCount = image.width * image.height;
        this.channels = this.createChannels();
        this.assignChannels();
    }

    // Each channel is either a component of the image, or a column of the palette that is
    // indexed by a component.
    createChannels() {
        const { image, header } = this;
        const ofComponent = (component) => ({ component, precision: image.componentPrecisions[component], isSigned: image.componentSigned[component] });
        if (!header.palette || header.componentMap.length === 0) {
            return Array.from({ length: image.components }, (_, i) => ofComponent(i));
        }
        return header.componentMap.map(({ component, usesPalette, column }) => {
            if (component >= image.components) {
                throw new Error("The component mapping refers to a missing component.");
            }
            const palette = usesPalette ? header.palette[column] : null;
            return palette ? { component, palette: palette.values, precision: palette.precision, isSigned: palette.isSigned } : ofComponent(component);
        });
    }

    // Finds out which channels have the colors and the opacity.
    assignChannels() {
        const { header } = this;
        const count = this.channels.length;
        let { colorSpace } = header;
        let colorCount = colorSpace === JP2_SPACE_GRAY ? 1 : colorSpace === JP2_SPACE_CMYK ? 4
            : JP2_COLOR_SPACES_WITH_3_CHANNELS.includes(colorSpace) || count >= 3 ? 3 : 1;
        if (count < colorCount) {
            colorCount = count >= 3 ? 3 : 1;
            colorSpace = -1;
        }
        this.isYcc = colorCount === 3 && JP2_YCC_SPACES.includes(colorSpace);
        this.colors = Array.from({ length: colorCount }, (_, i) => i);
        this.opacity = count > colorCount ? colorCount : -1;
        this.isPremultiplied = false;

        const definitions = header.channels.filter((item) => item.channel < count);
        const assigned = this.colors.map((i) => definitions.find((item) => item.type === 0 && item.color === i + 1));
        if (assigned.every(Boolean)) {
            const opacity = definitions.find((item) => (item.type === 1 || item.type === 2) && item.color === 0);
            this.colors = assigned.map((item) => item.channel);
            this.opacity = opacity ? opacity.channel : -1;
            this.isPremultiplied = !!opacity && opacity.type === 2;
        }
    }

    // Returns all values of a channel, as 8 bits each.
    getChannel(index) {
        const { component, palette, precision, isSigned } = this.channels[index];
        const { samples, components, componentPrecisions, componentSigned } = this.image;
        const result = new Uint8Array(this.pixelCount);
        const maximum = 2 ** precision - 1, offset = isSigned ? 2 ** (precision - 1) : 0;
        const convert = (value) => Math.floor((Math.max(0, Math.min(maximum, value + offset)) * 255 + (maximum >> 1)) / maximum);
        if (palette) {
            const table = palette.map(convert);
            const indexOffset = componentSigned[component] ? 2 ** (componentPrecisions[component] - 1) : 0;
            for (let i = 0, p = component; i < result.length; i++, p += components) {
                result[i] = table[Math.max(0, Math.min(table.length - 1, samples[p] + indexOffset))];
            }
        } else if (precision === 8 && !isSigned) {
            for (let i = 0, p = component; i < result.length; i++, p += components) {
                const value = samples[p];
                result[i] = value < 0 ? 0 : value > 255 ? 255 : value;
            }
        } else {
            for (let i = 0, p = component; i < result.length; i++, p += components) {
                result[i] = convert(samples[p]);
            }
        }
        return result;
    }

    render() {
        const { width, height } = this.image;
        const result = new ImageData(width, height), pixels = result.data;
        const colors = this.colors.map((index) => this.getChannel(index));
        const opacity = this.opacity >= 0 ? this.getChannel(this.opacity) : null;
        const [ first, second, third, fourth ] = [ 0, 1, 2, 3 ].map((i) => colors[i] || colors[0]);
        for (let i = 0, p = 0; i < this.pixelCount; i++, p += 4) {
            let red = first[i], green = second[i], blue = third[i];
            if (this.isYcc) {
                const luma = red, cb = green - 128, cr = blue - 128;
                red = luma + Math.round(1.402 * cr);
                green = luma - Math.round(0.344136 * cb + 0.714136 * cr);
                blue = luma + Math.round(1.772 * cb);
            } else if (colors.length === 4) {
                const white = 255 - fourth[i];
                red = Math.floor((255 - red) * white / 255);
                green = Math.floor((255 - green) * white / 255);
                blue = Math.floor((255 - blue) * white / 255);
            }
            const alpha = opacity ? opacity[i] : 255;
            if (this.isPremultiplied && alpha > 0 && alpha < 255) {
                red = Math.floor(red * 255 / alpha);
                green = Math.floor(green * 255 / alpha);
                blue = Math.floor(blue * 255 / alpha);
            }
            pixels[p] = red;
            pixels[p + 1] = green;
            pixels[p + 2] = blue;
            pixels[p + 3] = alpha;
        }
        return result;
    }
}
