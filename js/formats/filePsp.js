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

const PSP_BLOCK_NAMES = [
    "Image attributes", "Creator", "Palette", "Layers", "Layer", "Channel", "Selection", "Alpha channels", "Alpha channel", "Preview image", "Extended data", "Picture tube",
    "Adjustment", "Vector shapes", "Shape", "Paint style", "Previews", "Preview attributes", "JPEG preview image", "Line style", "Tables", "Table", "Paper", "Pattern",
    "Gradient", "Layer group", "Mask", "Brush", "Art media", "Art media map", "Art media tile", "Art media texture", "Color profile", "Raster extension"
];

const PSP_IMAGE = 0;
const PSP_CREATOR = 1;
const PSP_COLOR = 2;
const PSP_LAYER_BANK = 3;
const PSP_LAYER = 4;
const PSP_CHANNEL = 5;
const PSP_SELECTION = 6;
const PSP_ALPHA_BANK = 7;
const PSP_ALPHA_CHANNEL = 8;
const PSP_THUMBNAIL = 9;
const PSP_EXTENDED_DATA = 10;
const PSP_TUBE = 11;
const PSP_ADJUSTMENT = 12;
const PSP_VECTOR = 13;
const PSP_SHAPE = 14;
const PSP_COMPOSITE_BANK = 16;
const PSP_COMPOSITE_ATTRIBUTES = 17;
const PSP_JPEG = 18;
const PSP_COLOR_PROFILE = 32;

// Blocks that consist of other blocks, except for the ones that are handled separately
const PSP_CONTAINERS = [ PSP_LAYER_BANK, PSP_SELECTION, PSP_ALPHA_BANK, PSP_VECTOR, 20, 21, 25, 26 ];

const PSP_COMPRESSION_NAMES = [ "None", "Run-length encoded", "Deflate", "JPEG" ];

const PSP_BITMAP_TYPES = [
    "Image", "Transparency", "User mask", "Selection", "Alpha channel", "Thumbnail", "Thumbnail transparency", "Adjustment layer", "Composite image",
    "Composite image transparency", "Paper", "Pattern", "Pattern transparency"
];
const PSP_CHANNEL_TYPES = [ "single", "red", "green", "blue" ];

// The types of bitmaps that contain the colors of an image, and those with its transparency
const PSP_COLOR_BITMAPS = [ 0, 5, 8 ];
const PSP_ALPHA_BITMAPS = [ 1, 6, 9 ];
const PSP_USER_MASK = 2;

const PSP_OLD_LAYER_TYPES = [ "Raster", "Floating selection" ];
const PSP_LAYER_TYPES = [ "Undefined", "Raster", "Floating selection", "Vector", "Adjustment", "Group", "Mask", "Art media" ];

const PSP_BLEND_MODES = {
    0: "Normal", 1: "Darken", 2: "Lighten", 3: "Hue", 4: "Saturation", 5: "Color", 6: "Luminosity", 7: "Multiply", 8: "Screen", 9: "Dissolve", 10: "Overlay",
    11: "Hard light", 12: "Soft light", 13: "Difference", 14: "Dodge", 15: "Burn", 16: "Exclusion", 17: "Hue (true)", 18: "Saturation (true)", 19: "Color (true)",
    20: "Lightness (true)", 255: "Adjust"
};

const PSP_CONTENTS_FLAGS = {
    1: "raster layers", 2: "vector layers", 4: "adjustment layers", 8: "layer groups", 0x10: "mask layers", 0x20: "art media layers", 0x800000: "merged cache",
    0x1000000: "thumbnail", 0x2000000: "thumbnail transparency", 0x4000000: "composite image", 0x8000000: "composite image transparency", 0x10000000: "flat image",
    0x20000000: "selection", 0x40000000: "floating selection", 0x80000000: "alpha channels"
};

const PSP_CREATOR_FIELDS = [ "Title", "Created", "Modified", "Artist", "Copyright", "Description", "Application", "Application version" ];
const PSP_SHAPE_TYPES = [ "Unknown", "Text", "Polyline", "Ellipse", "Polygon", "Group", "Rectangle" ];
const PSP_ADJUSTMENT_TYPES = [ "None", "Levels", "Curves", "Brightness and contrast", "Color balance", "Hue, saturation, and lightness", "Channel mixer", "Invert", "Threshold", "Posterize" ];
const PSP_TUBE_PLACEMENT = [ "Random", "Constant" ];
const PSP_TUBE_SELECTION = [ "Random", "Incremental", "Angular", "Pressure", "Velocity" ];

const PSP_MAX_PIXELS = 1 << 27;
const PSP_MAX_BLOCKS = 10000;
const PSP_MAX_DEPTH = 10;

function parsePsp(reader) {
    const results = new ResultNode("PSP structure");
    try {
        const file = new PspFile(reader);
        file.describe(results);
        file.setContent();
    } catch (e) {
        reader.addWarning("Error while reading PSP: " + e);
    }
    return results;
}

class PspFile {

    constructor(reader) {
        this.reader = reader;
        this.version = reader.ushortLeAt(32);
        // Older versions have the size of a block's first part in its header. In later ones, each
        // part starts with its own size.
        this.isOld = this.version < 4;
        this.palette = null;
        this.transparentIndex = -1;
        this.layers = [];
        this.composites = [];
        this.blockCount = 0;
    }

    describe(results) {
        const { reader } = this;
        results.add("Version", this.version + "." + reader.ushortLeAt(34));
        if (this.version < 3) {
            throw new Error("Unsupported version: " + this.version);
        }
        const end = this.addBlocks(results, 36, reader.length(), 0);
        if (end < reader.length()) {
            results.add("Data after the last block", (reader.length() - end) + " bytes");
        }
    }

    readBlock(position, end) {
        const { reader } = this;
        const headerSize = this.isOld ? 14 : 10;
        if (position + headerSize > end || !reader.matches(position, "~BK\0")) {
            return null;
        }
        const start = position + headerSize;
        const size = reader.uintLeAt(start - 4);
        const block = { type: reader.ushortLeAt(position + 4), size, start, end: Math.min(start + size, end) };
        if (start + size > end) {
            reader.addWarning("The file is truncated or damaged.");
        }
        const infoSize = this.isOld ? reader.uintLeAt(position + 6) : block.end - start >= 4 ? reader.uintLeAt(start) : 0;
        // Where the fields of the first part are, and where the rest starts
        block.info = this.isOld ? start : start + 4;
        block.next = Math.min(start + infoSize, block.end);
        return block;
    }

    // Returns the blocks within a range. There can be other data between them, of which each part
    // starts with its size.
    readBlocks(position, end) {
        const { reader } = this;
        const blocks = [];
        while (position + 4 <= end && this.blockCount < PSP_MAX_BLOCKS) {
            const block = this.readBlock(position, end);
            if (block) {
                this.blockCount++;
                blocks.push(block);
                position = block.end;
            } else {
                const size = this.isOld ? 0 : reader.uintLeAt(position);
                if (size < 4 || position + size > end) {
                    break;
                }
                position += size;
            }
        }
        return blocks;
    }

    // Returns the position after the last block.
    addBlocks(node, position, end, depth) {
        const blocks = this.readBlocks(position, end);
        blocks.forEach((block) => this.addBlock(node, block, depth));
        return blocks.length > 0 ? blocks[blocks.length - 1].end : position;
    }

    addBlock(parent, block, depth) {
        const { reader } = this;
        const { type, info, next, end } = block;
        const node = parent.add(PSP_BLOCK_NAMES[type] || "Unknown block " + type, block.size + " bytes");
        try {
            switch (type) {
                case PSP_IMAGE: this.addAttributes(node, info, next); break;
                case PSP_CREATOR: this.addFields(node, block, (id, start, size) => this.addCreatorField(node, id, start, size)); break;
                case PSP_EXTENDED_DATA: this.addFields(node, block, (id, start, size) => this.addExtendedField(node, id, start, size)); break;
                case PSP_COLOR: this.palette = this.addPalette(node, block); break;
                case PSP_LAYER: this.addLayer(node, block, depth); break;
                case PSP_ALPHA_CHANNEL: this.addAlphaChannel(node, block, depth); break;
                case PSP_CHANNEL: this.addChannel(node, block); break;
                case PSP_THUMBNAIL: this.addOldThumbnail(node, block); break;
                case PSP_COMPOSITE_BANK: this.addComposites(node, block); break;
                case PSP_TUBE: this.addTube(node, block); break;
                case PSP_SHAPE: this.addShape(node, info, next); break;
                case PSP_ADJUSTMENT: node.add("Type", describeEnum(reader.ushortLeAt(info), PSP_ADJUSTMENT_TYPES)); break;
                case PSP_COLOR_PROFILE: this.addColorProfile(node, block); break;
                default:
                    if (type === PSP_SELECTION) {
                        this.addRectangle(node, info + 16, info);
                    }
                    if (PSP_CONTAINERS.includes(type) && depth < PSP_MAX_DEPTH) {
                        // Only the layers don't have any fields before them.
                        this.addBlocks(node, type === PSP_LAYER_BANK ? block.start : next, end, depth + 1);
                    }
            }
        } catch (e) {
            if (type === PSP_IMAGE) {
                throw e;
            }
            reader.addWarning("Error while reading the block \"" + node.key + "\": " + e);
        }
    }

    addAttributes(node, info, next) {
        const { reader } = this;
        const image = this.image = {
            width: reader.intLeAt(info), height: reader.intLeAt(info + 4), compression: reader.ushortLeAt(info + 17), bits: reader.ushortLeAt(info + 19),
            isGrayscale: reader.byteAt(info + 27) !== 0
        };
        node.add("Width", image.width);
        node.add("Height", image.height);
        const metric = reader.byteAt(info + 16);
        node.add("Resolution", formatNumber(reader.doubleLeAt(info + 8), 2) + ([ "", " pixels per inch", " pixels per cm" ][metric] || " (unknown unit)"));
        node.add("Compression", describeEnum(image.compression, PSP_COMPRESSION_NAMES));
        node.add("Bits per pixel", image.bits);
        node.add("Planes", reader.ushortLeAt(info + 21));
        node.add("Colors", reader.uintLeAt(info + 23));
        node.add("Grayscale", image.isGrayscale ? "Yes" : "No");
        node.add("Size of all layers", reader.uintLeAt(info + 28) + " bytes");
        node.add("Active layer", reader.intLeAt(info + 32));
        node.add("Layers", reader.ushortLeAt(info + 36));
        if (!this.isOld && info + 42 <= next) {
            node.add("Contents", describeFlags(reader.uintLeAt(info + 38), PSP_CONTENTS_FLAGS));
        }
    }

    addFields(node, block, addField) {
        const { reader } = this;
        let count = 0;
        for (let position = block.start; position + 10 <= block.end && reader.matches(position, "~FL\0") && count < PSP_MAX_BLOCKS; count++) {
            const size = reader.uintLeAt(position + 6);
            addField(reader.ushortLeAt(position + 4), position + 10, Math.min(size, block.end - position - 10));
            position += 10 + size;
        }
    }

    addCreatorField(node, id, start, size) {
        const { reader } = this;
        const name = PSP_CREATOR_FIELDS[id] || "Unknown field " + id;
        let value = size + " bytes";
        if ([ 0, 3, 4, 5 ].includes(id)) {
            value = reader.getStringAt(start, size);
        } else if (id === 1 || id === 2) {
            value = reader.uintLeAt(start) === 0 ? "None" : formatDate(reader.uintLeAt(start) * 1000);
        } else if (id === 6) {
            value = describeEnum(reader.uintLeAt(start), { 0: "Unknown", 1: "Paint Shop Pro" });
        } else if (id === 7) {
            value = [ 3, 2, 1, 0 ].map((i) => reader.byteAt(start + i)).join(".");
        }
        node.add(name, value);
    }

    addExtendedField(node, id, start, size) {
        const { reader } = this;
        if (id === 0 && size >= 2) {
            this.transparentIndex = reader.ushortLeAt(start);
            node.add("Transparent color", this.transparentIndex);
        } else if (id === 1 && size >= 14) {
            node.add("Grid", "Color " + this.describeColor(start) + ", spacing " + reader.uintLeAt(start + 4) + " × " + reader.uintLeAt(start + 8));
        } else if (reader.matches(start, "Exif\0\0")) {
            addTiffStructure(node.add("Exif", size + " bytes"), reader.subReader(start, size), 6, { isExif: true });
        } else {
            node.add(id === 2 ? "Guide" : "Unknown field " + id, size + " bytes");
        }
    }

    describeColor(position) {
        return "#" + Array.from(this.reader.bytesAt(position, 3), (value) => value.toString(16).toUpperCase().padStart(2, "0")).join("");
    }

    addPalette(node, block) {
        const { reader } = this;
        // The count is a part of its own in later versions.
        const count = this.isOld ? reader.uintLeAt(block.info) : reader.uintLeAt(block.next);
        const start = this.isOld ? block.next : block.next + 4;
        node.add("Colors", count);
        if (count > 256) {
            throw new Error("Invalid number of colors.");
        }
        const palette = new Uint8Array(1024);
        palette.set(reader.bytesAt(start, Math.min(count * 4, block.end - start)));
        return palette;
    }

    readRectangle(position) {
        const [ left, top, right, bottom ] = [ 0, 4, 8, 12 ].map((offset) => this.reader.intLeAt(position + offset));
        return { left, top, width: right - left, height: bottom - top };
    }

    // The first rectangle, which is the part that is actually stored, is relative to the second one.
    addRectangle(node, position, origin) {
        const rectangle = this.readRectangle(position), { left, top } = this.readRectangle(origin);
        rectangle.left += left;
        rectangle.top += top;
        node.add("Position", rectangle.left + ", " + rectangle.top);
        node.add("Size", rectangle.width + " × " + rectangle.height);
        return rectangle;
    }

    addLayer(node, block, depth) {
        const { reader, isOld } = this;
        const nameSize = isOld ? 256 : reader.ushortLeAt(block.info);
        const nameStart = isOld ? block.info : block.info + 2;
        const start = nameStart + nameSize;
        const name = reader.getStringAt(nameStart, nameSize);
        const type = reader.byteAt(start), flags = reader.byteAt(start + 35);
        node.value = name || node.value;
        node.add("Type", describeEnum(type, isOld ? PSP_OLD_LAYER_TYPES : PSP_LAYER_TYPES));
        const layer = this.addRectangle(node, start + 17, start + 1);
        layer.name = name;
        layer.isRaster = isOld || type === 1 || type === 2;
        layer.opacity = reader.byteAt(start + 33);
        layer.blendMode = reader.byteAt(start + 34);
        layer.isVisible = isOld ? flags !== 0 : (flags & 1) !== 0;
        node.add("Opacity", formatNumber(layer.opacity / 2.55, 0) + "%");
        node.add("Blend mode", describeEnum(layer.blendMode, PSP_BLEND_MODES));
        node.add("Visible", layer.isVisible ? "Yes" : "No");
        node.add("Transparency protected", reader.byteAt(start + 36) & 1 ? "Yes" : "No");
        if (reader.byteAt(start + 37) > 0) {
            node.add("Link group", reader.byteAt(start + 37));
        }
        const mask = this.readRectangle(start + 54);
        if (mask.width > 0 && mask.height > 0) {
            const maskNode = node.add("User mask");
            this.addRectangle(maskNode, start + 54, start + 38);
            maskNode.add("Linked to layer", reader.byteAt(start + 70) ? "Yes" : "No");
            maskNode.add("Disabled", reader.byteAt(start + 71) ? "Yes" : "No");
            maskNode.add("Inverted when blending", reader.byteAt(start + 72) ? "Yes" : "No");
            layer.hasMask = reader.byteAt(start + 71) === 0;
        }
        const rangeCount = Math.min(5, reader.ushortLeAt(start + 73));
        for (let i = 0; i < rangeCount; i++) {
            const [ source, destination ] = [ 0, 4 ].map((offset) => Array.from(reader.bytesAt(start + 75 + i * 8 + offset, 4)));
            // Leave out the ranges that cover everything.
            if ([ source, destination ].some((range) => range[0] > 0 || range[1] > 0 || range[2] < 255 || range[3] < 255)) {
                node.add("Blend range " + (i + 1), source.join(" ") + " to " + destination.join(" "));
            }
        }

        const blocks = this.readBlocks(block.next, block.end);
        layer.channels = blocks.filter((child) => child.type === PSP_CHANNEL).map((child) => this.readChannel(child));
        this.layers.push(layer);
        if (depth < PSP_MAX_DEPTH) {
            blocks.forEach((child) => this.addBlock(node, child, depth + 1));
        }
    }

    addAlphaChannel(node, block, depth) {
        const { reader, isOld } = this;
        const nameSize = isOld ? 256 : reader.ushortLeAt(block.info);
        const nameStart = isOld ? block.info : block.info + 2;
        node.value = reader.getStringAt(nameStart, nameSize) || node.value;
        this.addRectangle(node, nameStart + nameSize + 16, nameStart + nameSize);
        this.addBlocks(node, block.next, block.end, depth + 1);
    }

    readChannel(block) {
        const { reader } = this;
        const { info, next } = block;
        const size = reader.uintLeAt(info);
        return { size, uncompressedSize: reader.uintLeAt(info + 4), bitmapType: reader.ushortLeAt(info + 8), type: reader.ushortLeAt(info + 10),
            start: next, end: Math.min(next + size, block.end) };
    }

    addChannel(node, block) {
        const channel = this.readChannel(block);
        const isColor = PSP_COLOR_BITMAPS.includes(channel.bitmapType);
        node.value = (PSP_BITMAP_TYPES[channel.bitmapType] || "Unknown type " + channel.bitmapType)
            + (isColor && channel.type > 0 ? ", " + (PSP_CHANNEL_TYPES[channel.type] || "channel " + channel.type) : "")
            + ", " + channel.size + " bytes, " + channel.uncompressedSize + " bytes uncompressed";
    }

    // Reads the bitmap that is described by the other blocks in the same one.
    readBitmap(bitmap, block) {
        const blocks = this.readBlocks(block.next, block.end);
        bitmap.channels = blocks.filter((child) => child.type === PSP_CHANNEL).map((child) => this.readChannel(child));
        bitmap.palette = this.palette;
        return blocks;
    }

    addBitmapAttributes(node, bitmap, colors) {
        node.add("Width", bitmap.width);
        node.add("Height", bitmap.height);
        node.add("Bits per pixel", bitmap.bits);
        node.add("Compression", describeEnum(bitmap.compression, PSP_COMPRESSION_NAMES));
        node.add("Colors", colors);
    }

    addOldThumbnail(node, block) {
        const { reader } = this;
        const { info } = block;
        const bitmap = { width: reader.intLeAt(info), height: reader.intLeAt(info + 4), bits: reader.ushortLeAt(info + 8), compression: reader.ushortLeAt(info + 10) };
        this.addBitmapAttributes(node, bitmap, reader.uintLeAt(info + 14));
        const colorBlock = this.readBitmap(bitmap, block).find((child) => child.type === PSP_COLOR);
        if (colorBlock) {
            bitmap.palette = this.addPalette(node.add("Palette"), colorBlock);
        }
        addDecodedImage(node, "Image", this.decodeBitmap(bitmap));
    }

    // First come the attributes of each image, followed by the images themselves.
    addComposites(node, block) {
        const { reader } = this;
        const blocks = this.readBlocks(block.next, block.end);
        const attributes = blocks.filter((child) => child.type === PSP_COMPOSITE_ATTRIBUTES);
        const images = blocks.filter((child) => child.type === PSP_THUMBNAIL || child.type === PSP_JPEG);
        attributes.forEach(({ info }, i) => {
            const bitmap = { width: reader.intLeAt(info), height: reader.intLeAt(info + 4), bits: reader.ushortLeAt(info + 8), compression: reader.ushortLeAt(info + 10) };
            const isThumbnail = reader.ushortLeAt(info + 18) === 1;
            const child = node.add(isThumbnail ? "Thumbnail" : "Composite image", images[i] ? images[i].size + " bytes" : "Missing");
            this.addBitmapAttributes(child, bitmap, reader.uintLeAt(info + 14));
            if (!images[i]) {
                return;
            }
            if (images[i].type === PSP_JPEG) {
                const { next, end } = images[i];
                bitmap.blob = addEmbeddedImage(child, "Image", reader, next, Math.min(reader.uintLeAt(images[i].info), end - next));
                if (isThumbnail && bitmap.blob) {
                    reader.setEmbeddedPreview(bitmap.blob);
                }
            } else {
                this.readBitmap(bitmap, images[i]).forEach((item) => this.addBlock(child, item, PSP_MAX_DEPTH));
                if (isThumbnail) {
                    addDecodedImage(child, "Image", this.decodeBitmap(bitmap));
                }
            }
            if (!isThumbnail) {
                this.composites.push(bitmap);
            }
        });
    }

    addTube(node, { info }) {
        const { reader } = this;
        node.add("Version", reader.ushortLeAt(info));
        if (this.isOld) {
            node.add("Name", reader.getStringAt(info + 2, 513));
        }
        const start = info + 2 + (this.isOld ? 513 : 0);
        [ "Step size", "Columns", "Rows", "Cells" ].forEach((name, i) => node.add(name, reader.intLeAt(start + i * 4)));
        node.add("Placement", describeEnum(reader.intLeAt(start + 16), PSP_TUBE_PLACEMENT));
        node.add("Selection", describeEnum(reader.intLeAt(start + 20), PSP_TUBE_SELECTION));
    }

    addShape(node, info) {
        const { reader } = this;
        const start = info + 2 + reader.ushortLeAt(info);
        node.value = reader.getStringAt(info + 2, reader.ushortLeAt(info)) || node.value;
        node.add("Type", describeEnum(reader.ushortLeAt(start), PSP_SHAPE_TYPES));
        node.add("Flags", describeFlags(reader.uintLeAt(start + 2), { 1: "antialiased", 2: "selected", 4: "visible" }));
        node.add("ID", reader.uintLeAt(start + 6));
    }

    addColorProfile(node, { start, end }) {
        // The profile has its own signature.
        const signature = this.reader.indexOf("acsp", start, Math.min(end, start + 1024));
        if (signature - 36 >= start) {
            addIccProfile(node, this.reader.bytesAt(signature - 36, end - signature + 36));
        }
    }

    setContent() {
        const { reader, image, layers } = this;
        if (!image) {
            throw new Error("The file has no image attributes.");
        }
        pspCheckSize(image.width, image.height);
        const visible = layers.filter((layer) => layer.isVisible && layer.opacity > 0);
        const canCombine = visible.every((layer) => layer.isRaster && !layer.hasMask && !([ 3, 4, 5, 6 ].includes(layer.blendMode) || layer.blendMode > 16));
        const composite = this.composites.find((item) => !item.blob) || this.composites.find((item) => item.blob);
        if (composite && (!canCombine || layers.length === 0)) {
            reader.setContent(composite.blob ? { type: "image", blob: composite.blob } : { type: "bitmap", pageCount: 1, getPage: () => this.decodeBitmap(composite) });
            return;
        }
        if (layers.length === 0) {
            throw new Error("The file has no layers.");
        }
        if (!canCombine) {
            reader.addWarning("Some features of the layers are not supported, so the image might look different than intended.");
        }
        reader.setContent({ type: "bitmap", pageCount: 1, getPage: () => this.combineLayers(visible.filter((layer) => layer.isRaster)) });
    }

    decodeBitmap(bitmap) {
        const { width, height } = bitmap;
        const image = new ImageData(...pspCheckSize(width, height));
        const pixels = this.decodePixels(bitmap, width, height);
        if (!pixels) {
            throw new Error("Some of the image's channels are missing.");
        }
        image.data.set(pixels);
        return image;
    }

    combineLayers(layers) {
        const { image } = this;
        const canvas = new ImageData(...pspCheckSize(image.width, image.height));
        for (const layer of layers) {
            if (layer.width <= 0 || layer.height <= 0) {
                continue;
            }
            pspCheckSize(layer.width, layer.height);
            const pixels = this.decodePixels({ ...image, channels: layer.channels, palette: this.palette }, layer.width, layer.height);
            if (pixels) {
                pspBlendLayer(canvas, layer, pixels);
            } else if (layer.channels.length > 0) {
                this.reader.addWarning("Some of the channels of layer \"" + layer.name + "\" are missing.");
            }
        }
        return canvas;
    }

    // Returns RGBA pixels, or null if there is no color.
    decodePixels({ bits, isGrayscale, compression, channels, palette }, width, height) {
        if (![ 1, 4, 8, 16, 24, 48 ].includes(bits)) {
            throw new Error("Unsupported number of bits per pixel: " + bits);
        }
        if (compression > 2) {
            throw new Error("Unsupported type of compression: " + describeEnum(compression, PSP_COMPRESSION_NAMES));
        }
        // Only the upper half of 16-bit samples is used.
        const sampleSize = bits === 16 || bits === 48 ? 2 : 1, high = sampleSize - 1;
        const isRgb = bits >= 24;
        // Only the rows with less than 8 bits per pixel are padded to a multiple of 4 bytes.
        const rowSize = bits < 8 ? Math.ceil(width * bits / 32) * 4 : width * sampleSize;
        const find = (types, type) => channels.find((channel) => types.includes(channel.bitmapType) && channel.type === type);
        const colorChannels = (isRgb ? [ 1, 2, 3 ] : [ 0 ]).map((type) => find(PSP_COLOR_BITMAPS, type));
        if (colorChannels.includes(undefined)) {
            return null;
        }
        const alphaChannel = channels.find((channel) => PSP_ALPHA_BITMAPS.includes(channel.bitmapType));
        const planes = colorChannels.map((channel) => this.decodeChannel(channel, compression, rowSize * height));
        const count = width * height, pixels = new Uint8Array(count * 4);

        if (isRgb || bits === 16 || (bits === 8 && (isGrayscale || !palette))) {
            const [ red, green, blue ] = isRgb ? planes : [ planes[0], planes[0], planes[0] ];
            for (let i = 0, p = 0, s = high; i < count; i++, p += 4, s += sampleSize) {
                pixels[p] = red[s];
                pixels[p + 1] = green[s];
                pixels[p + 2] = blue[s];
                pixels[p + 3] = 255;
            }
        } else {
            const colors = palette || new Uint8Array(1024).map((_, i) => i >> 2);
            const mask = (1 << bits) - 1;
            for (let y = 0, p = 0; y < height; y++) {
                for (let x = 0; x < width; x++, p += 4) {
                    const bit = x * bits;
                    const index = (planes[0][y * rowSize + (bit >> 3)] >> (8 - bits - (bit & 7))) & mask;
                    pixels[p] = colors[index * 4];
                    pixels[p + 1] = colors[index * 4 + 1];
                    pixels[p + 2] = colors[index * 4 + 2];
                    pixels[p + 3] = index === this.transparentIndex ? 0 : 255;
                }
            }
        }
        if (alphaChannel) {
            // This always has one sample for each pixel.
            const alpha = this.decodeChannel(alphaChannel, compression, count * sampleSize);
            for (let i = 0, p = 3, s = high; i < count; i++, p += 4, s += sampleSize) {
                pixels[p] = Math.min(pixels[p], alpha[s]);
            }
        }
        return pixels;
    }

    decodeChannel({ start, end }, compression, size) {
        const data = this.reader.bytesAt(start, end - start);
        let output = new Uint8Array(size), complete = false;
        if (compression === 0) {
            output.set(data.subarray(0, size));
            complete = data.length >= size;
        } else if (compression === 1) {
            complete = pspUnpackRuns(data, output);
        } else {
            ({ data: output, complete } = inflate(data, { size }));
        }
        if (!complete) {
            this.reader.addWarning("Some of the image data is missing or damaged.");
        }
        return output;
    }
}

function pspCheckSize(width, height) {
    if (!(width > 0 && height > 0 && width * height <= PSP_MAX_PIXELS)) {
        throw new Error("Invalid or unsupported dimensions: " + width + " × " + height);
    }
    return [ width, height ];
}

// Returns whether all of the output was filled.
function pspUnpackRuns(data, output) {
    let position = 0, end = 0;
    while (end < output.length && position < data.length) {
        const code = data[position++];
        if (code > 128) {
            output.fill(data[position++], end, end + code - 128);
            end += code - 128;
        } else {
            output.set(data.subarray(position, position + Math.min(code, output.length - end)), end);
            position += code;
            end += code;
        }
    }
    return end >= output.length && position <= data.length;
}

// Draws a layer onto the ones below it.
function pspBlendLayer(canvas, layer, source) {
    const { width, height, data } = canvas;
    const blend = PSP_BLEND_FUNCTIONS[layer.blendMode];
    const divide = (value) => Math.trunc(value / 255);
    const left = Math.max(0, -layer.left), right = Math.min(layer.width, width - layer.left);
    for (let y = Math.max(0, -layer.top); y < Math.min(layer.height, height - layer.top); y++) {
        let s = (y * layer.width + left) * 4, d = ((layer.top + y) * width + layer.left + left) * 4;
        for (let x = left; x < right; x++, s += 4, d += 4) {
            const alpha = divide(source[s + 3] * layer.opacity);
            if (alpha === 0) {
                continue;
            }
            const below = data[d + 3];
            if (below === 0 || (alpha === 255 && !blend)) {
                data[d] = source[s];
                data[d + 1] = source[s + 1];
                data[d + 2] = source[s + 2];
                data[d + 3] = alpha;
                continue;
            }
            const total = alpha + divide(below * (255 - alpha));
            for (let i = 0; i < 3; i++) {
                const top = source[s + i], bottom = data[d + i];
                // Where the layers below are transparent, there is less to blend with.
                const color = blend ? divide((255 - below) * top + below * blend(bottom, top) + 127) : top;
                data[d + i] = Math.min(255, Math.trunc((color * alpha * 255 + bottom * below * (255 - alpha) + Math.trunc(total * 255 / 2)) / (total * 255)));
            }
            data[d + 3] = total;
        }
    }
}

// How the modes combine a component of the layers below with that of the layer. For the ones that
// are missing here, the layer is drawn normally.
const PSP_BLEND_FUNCTIONS = (function() {
    const hardLight = (b, s) => s <= 127 ? Math.trunc(b * 2 * s / 255) : 255 - Math.trunc((255 - b) * 2 * (255 - s) / 255);
    const softLight = (bottom, top) => {
        const b = bottom / 255, s = top / 255;
        const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
        return Math.round(Math.max(0, Math.min(1, s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (d - b))) * 255);
    };
    return {
        1: (b, s) => Math.min(b, s),
        2: (b, s) => Math.max(b, s),
        7: (b, s) => Math.trunc((b * s + 127) / 255),
        8: (b, s) => 255 - Math.trunc(((255 - b) * (255 - s) + 127) / 255),
        10: (b, s) => hardLight(s, b),
        11: hardLight,
        12: softLight,
        13: (b, s) => Math.abs(b - s),
        14: (b, s) => b === 0 ? 0 : s === 255 ? 255 : Math.min(255, Math.trunc(b * 255 / (255 - s))),
        15: (b, s) => b === 255 ? 255 : s === 0 ? 0 : 255 - Math.min(255, Math.trunc((255 - b) * 255 / s)),
        16: (b, s) => b + s - Math.trunc(2 * b * s / 255)
    };
})();
