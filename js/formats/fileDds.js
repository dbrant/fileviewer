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

const DDS_HEADER_FLAGS = {
    0x1: "Capabilities", 0x2: "Height", 0x4: "Width", 0x8: "Pitch", 0x1000: "Pixel format", 0x20000: "Mipmap count", 0x80000: "Linear size", 0x800000: "Depth"
};

const DDS_PIXEL_FLAGS = {
    0x1: "Alpha", 0x2: "Alpha only", 0x4: "FourCC", 0x20: "8-bit palette", 0x40: "RGB", 0x200: "YUV", 0x20000: "Luminance", 0x40000: "Bump map with luminance",
    0x80000: "Bump map", 0x80000000: "Normal map"
};

const DDS_CAPS = { 0x2: "Alpha", 0x8: "Complex", 0x1000: "Texture", 0x400000: "Mipmaps" };

const DDS_FACE_NAMES = [ "+X face", "-X face", "+Y face", "-Y face", "+Z face", "-Z face" ];

const DDS_CAPS2 = {
    0x200: "Cube map", 0x400: "+X face", 0x800: "-X face", 0x1000: "+Y face", 0x2000: "-Y face", 0x4000: "+Z face", 0x8000: "-Z face", 0x200000: "Volume"
};

// Values of DXGI_FORMAT
const DDS_FORMAT_NAMES = [
    "UNKNOWN", "R32G32B32A32_TYPELESS", "R32G32B32A32_FLOAT", "R32G32B32A32_UINT", "R32G32B32A32_SINT", "R32G32B32_TYPELESS", "R32G32B32_FLOAT", "R32G32B32_UINT",
    "R32G32B32_SINT", "R16G16B16A16_TYPELESS", "R16G16B16A16_FLOAT", "R16G16B16A16_UNORM", "R16G16B16A16_UINT", "R16G16B16A16_SNORM", "R16G16B16A16_SINT",
    "R32G32_TYPELESS", "R32G32_FLOAT", "R32G32_UINT", "R32G32_SINT", "R32G8X24_TYPELESS", "D32_FLOAT_S8X24_UINT", "R32_FLOAT_X8X24_TYPELESS", "X32_TYPELESS_G8X24_UINT",
    "R10G10B10A2_TYPELESS", "R10G10B10A2_UNORM", "R10G10B10A2_UINT", "R11G11B10_FLOAT", "R8G8B8A8_TYPELESS", "R8G8B8A8_UNORM", "R8G8B8A8_UNORM_SRGB", "R8G8B8A8_UINT",
    "R8G8B8A8_SNORM", "R8G8B8A8_SINT", "R16G16_TYPELESS", "R16G16_FLOAT", "R16G16_UNORM", "R16G16_UINT", "R16G16_SNORM", "R16G16_SINT", "R32_TYPELESS", "D32_FLOAT",
    "R32_FLOAT", "R32_UINT", "R32_SINT", "R24G8_TYPELESS", "D24_UNORM_S8_UINT", "R24_UNORM_X8_TYPELESS", "X24_TYPELESS_G8_UINT", "R8G8_TYPELESS", "R8G8_UNORM", "R8G8_UINT",
    "R8G8_SNORM", "R8G8_SINT", "R16_TYPELESS", "R16_FLOAT", "D16_UNORM", "R16_UNORM", "R16_UINT", "R16_SNORM", "R16_SINT", "R8_TYPELESS", "R8_UNORM", "R8_UINT", "R8_SNORM",
    "R8_SINT", "A8_UNORM", "R1_UNORM", "R9G9B9E5_SHAREDEXP", "R8G8_B8G8_UNORM", "G8R8_G8B8_UNORM", "BC1_TYPELESS", "BC1_UNORM", "BC1_UNORM_SRGB", "BC2_TYPELESS", "BC2_UNORM",
    "BC2_UNORM_SRGB", "BC3_TYPELESS", "BC3_UNORM", "BC3_UNORM_SRGB", "BC4_TYPELESS", "BC4_UNORM", "BC4_SNORM", "BC5_TYPELESS", "BC5_UNORM", "BC5_SNORM", "B5G6R5_UNORM",
    "B5G5R5A1_UNORM", "B8G8R8A8_UNORM", "B8G8R8X8_UNORM", "R10G10B10_XR_BIAS_A2_UNORM", "B8G8R8A8_TYPELESS", "B8G8R8A8_UNORM_SRGB", "B8G8R8X8_TYPELESS",
    "B8G8R8X8_UNORM_SRGB", "BC6H_TYPELESS", "BC6H_UF16", "BC6H_SF16", "BC7_TYPELESS", "BC7_UNORM", "BC7_UNORM_SRGB", "AYUV", "Y410", "Y416", "NV12", "P010", "P016",
    "420_OPAQUE", "YUY2", "Y210", "Y216", "NV11", "AI44", "IA44", "P8", "A8P8", "B4G4R4A4_UNORM"
];

// The equivalents of codes that were used before the additional header was introduced. The
// numbers are values of D3DFORMAT.
const DDS_LEGACY_FORMATS = {
    "DXT1": "BC1_UNORM", "DXT2": "BC2_UNORM", "DXT3": "BC2_UNORM", "DXT4": "BC3_UNORM", "DXT5": "BC3_UNORM", "ATI1": "BC4_UNORM", "BC4U": "BC4_UNORM", "BC4S": "BC4_SNORM",
    "ATI2": "BC5_UNORM", "BC5U": "BC5_UNORM", "BC5S": "BC5_SNORM", "RGBG": "R8G8_B8G8_UNORM", "GRGB": "G8R8_G8B8_UNORM", "YUY2": "YUY2", "UYVY": "UYVY",
    36: "R16G16B16A16_UNORM", 110: "R16G16B16A16_SNORM", 111: "R16_FLOAT", 112: "R16G16_FLOAT", 113: "R16G16B16A16_FLOAT", 114: "R32_FLOAT", 115: "R32G32_FLOAT",
    116: "R32G32B32A32_FLOAT"
};

// Formats in which two pixels share four bytes: the positions of the two values of the channel
// with full resolution, and of the other two channels
const DDS_PACKED_FORMATS = {
    "R8G8_B8G8_UNORM": [ 1, 3, 0, 2 ], "G8R8_G8B8_UNORM": [ 0, 2, 1, 3 ], "YUY2": [ 0, 2, 1, 3 ], "UYVY": [ 1, 3, 0, 2 ]
};

const DDS_DIMENSION_NAMES = [ "Unknown", "Buffer", "1D texture", "2D texture", "3D texture" ];

const DDS_ALPHA_MODES = [ "Unknown", "Straight", "Premultiplied", "Opaque", "Custom" ];

const DDS_MAX_PIXELS = 1 << 28;

function parseDds(reader) {
    const results = new ResultNode("DDS structure");
    try {
        const texture = new DdsTexture(reader);
        texture.describe(results);
        if (!(texture.width > 0 && texture.height > 0 && texture.width * texture.height <= DDS_MAX_PIXELS)) {
            throw new Error("Invalid dimensions: " + texture.width + " × " + texture.height);
        }
        reader.setContent({
            type: "bitmap",
            pageLabel: texture.isVolume ? "Slice" : texture.isCube ? "Face" : "Image",
            pageCount: texture.imageCount,
            getPage: (i) => texture.getImage(i),
            getPageName: (i) => texture.getImageName(i)
        });
    } catch (e) {
        reader.addWarning("Error while reading DDS: " + e);
    }
    return results;
}

class DdsTexture {

    constructor(reader) {
        this.reader = reader;
        this.height = reader.uintLeAt(12);
        this.width = reader.uintLeAt(16);
        this.flags = reader.uintLeAt(8);
        this.pixelFlags = reader.uintLeAt(80);
        this.caps2 = reader.uintLeAt(112);
        this.dataOffset = 128;
        this.arraySize = 1;
        this.faces = [];

        // The code is usually text, but some formats have a number instead.
        const text = reader.getAsciiStringAt(84, 4);
        this.code = /^[ -~]{4}$/.test(text) ? text : reader.uintLeAt(84);
        this.hasCode = (this.pixelFlags & 0x4) !== 0;
        this.hasExtension = this.hasCode && this.code === "DX10";
        if (this.hasExtension) {
            this.dataOffset += 20;
            const format = reader.uintLeAt(128);
            this.formatName = DDS_FORMAT_NAMES[format] || (format === 191 ? "A4B4G4R4_UNORM" : "DXGI format " + format);
            this.isVolume = reader.uintLeAt(132) === 4;
            this.isCube = !this.isVolume && (reader.uintLeAt(136) & 0x4) !== 0;
            this.faces = this.isCube ? DDS_FACE_NAMES : [];
            this.arraySize = this.isVolume ? 1 : Math.max(1, reader.uintLeAt(140));
            this.alphaMode = reader.uintLeAt(144) & 7;
        } else {
            this.isVolume = (this.caps2 & 0x200000) !== 0 && (this.flags & 0x800000) !== 0;
            this.isCube = !this.isVolume && (this.caps2 & 0x200) !== 0;
            // Not all of the faces have to be present.
            this.faces = this.isCube ? DDS_FACE_NAMES.filter((_, i) => (this.caps2 & (0x400 << i)) !== 0) : [];
            this.formatName = this.hasCode ? DDS_LEGACY_FORMATS[this.code] || "Unknown (" + this.code + ")" : "Bit masks";
            this.alphaMode = this.hasCode && [ "DXT2", "DXT4" ].includes(this.code) ? 2 : 0;
        }
        this.format = this.hasExtension || this.hasCode ? this.parseFormat(this.formatName) : this.parseMasks();

        // A larger number of mipmaps than it takes to get to a single pixel is meaningless.
        const maxLevels = 32 - Math.clz32(Math.max(this.width, this.height));
        this.levelCount = Math.max(1, Math.min(reader.uintLeAt(28), maxLevels));
        this.depth = this.isVolume ? Math.max(1, reader.uintLeAt(24)) : 1;
        this.declaredCount = this.isVolume ? this.depth : this.arraySize * Math.max(1, this.faces.length);
        this.imageCount = 1;
        if (this.format) {
            // In a volume, all of the slices of a level are together. Otherwise, each image is
            // followed by its smaller levels.
            this.imageStride = 0;
            for (let level = 0; level < (this.isVolume ? 1 : this.levelCount); level++) {
                this.imageStride += this.getLevelSize(level);
            }
            const available = Math.ceil((reader.length() - this.dataOffset) / this.imageStride);
            this.imageCount = Math.max(1, Math.min(this.declaredCount, available));
            const lastImageEnd = this.dataOffset + (this.declaredCount - 1) * this.imageStride + this.getLevelSize(0);
            if (lastImageEnd > reader.length()) {
                reader.addWarning("The file is truncated.");
            }
        }
    }

    /*
     Returns how to read the pixels, or null if it's not supported:

     { block }                      Name of the format for textureDecode
     { packed }                     Positions of the channels, for pairs of pixels
     { bits, isSharedExponent }     R9G9B9E5
     { bits, channels }             All others. Each channel has { name, shift, bits, type }, where
                                    the type is "unsigned", "signed", or "float".
     */
    parseFormat(name) {
        const block = name.match(/^(BC\d)H?_(\w+)/);
        if (block) {
            const isSigned = block[2] === "SNORM" || block[2] === "SF16";
            return { block: block[1] + (block[1] === "BC6" ? "H" : "") + (isSigned ? "S" : "") };
        }
        if (DDS_PACKED_FORMATS[name]) {
            return { packed: DDS_PACKED_FORMATS[name] };
        }
        if (name === "R9G9B9E5_SHAREDEXP") {
            return { bits: 32, isSharedExponent: true };
        }
        const match = name.match(/^((?:[RGBAXD]\d+)+)_(FLOAT|UNORM|SNORM|UINT|SINT|TYPELESS)(_SRGB)?$/);
        if (!match) {
            return null;
        }
        // The channels are in order from the lowest bits up.
        let bits = 0;
        const channels = match[1].match(/\D\d+/g).map((text) => {
            const channel = { name: text[0], shift: bits, bits: Number(text.substring(1)) };
            channel.type = match[2] === "FLOAT" || (match[2] === "TYPELESS" && channel.bits === 32) ? "float" : /^S/.test(match[2]) ? "signed" : "unsigned";
            bits += channel.bits;
            return channel;
        });
        if (bits % 8 !== 0 || channels.some((channel) => channel.bits > 16 && channel.bits !== 32)) {
            return null;
        }
        return { bits, channels: channels.filter((channel) => channel.name !== "X") };
    }

    parseMasks() {
        const { reader, pixelFlags } = this;
        const bits = reader.uintLeAt(88), masks = [ 0, 1, 2, 3 ].map((i) => reader.uintLeAt(92 + i * 4));
        const isSigned = (pixelFlags & 0x80000) !== 0, isGray = (pixelFlags & 0x20000) !== 0, hasColor = isGray || isSigned || (pixelFlags & 0x40) !== 0;
        const hasAlpha = isSigned || (pixelFlags & 0x3) !== 0;
        if (![ 8, 16, 24, 32 ].includes(bits) || !(hasColor || hasAlpha)) {
            return null;
        }
        // Many programs swap the masks of red and blue in this format, in which red is actually in
        // the lowest bits.
        if (bits === 32 && masks[0] === 0x3FF00000 && masks[2] === 0x3FF) {
            [ masks[0], masks[2] ] = [ masks[2], masks[0] ];
        }
        const channels = [];
        masks.forEach((mask, i) => {
            const shift = 31 - Math.clz32(mask & -mask), end = 32 - Math.clz32(mask);
            if (mask !== 0 && end <= bits && (i === 3 ? hasAlpha : hasColor && (i === 0 || !isGray))) {
                channels.push({ name: isGray && i === 0 ? "L" : "RGBA"[i], shift, bits: end - shift, type: isSigned ? "signed" : "unsigned" });
            }
        });
        return { bits, channels };
    }

    getRowSize(width) {
        const { block, packed, bits } = this.format;
        return block ? Math.ceil(width / 4) * TEXTURE_BLOCK_SIZES[block] : packed ? Math.ceil(width / 2) * 4 : width * bits / 8;
    }

    getLevelDimensions(level) {
        return [ this.width, this.height ].map((size) => Math.max(1, Math.floor(size / Math.pow(2, level))));
    }

    // Size of one image or slice
    getLevelSize(level) {
        const [ width, height ] = this.getLevelDimensions(level);
        return this.getRowSize(width) * (this.format.block ? Math.ceil(height / 4) : height);
    }

    getImageName(index) {
        const { faces } = this;
        if (faces.length === 0) {
            return this.arraySize > 1 ? "Array item " + (index + 1) : "";
        }
        return (this.arraySize > 1 ? "Array item " + (Math.floor(index / faces.length) + 1) + ", " : "") + faces[index % faces.length];
    }

    describe(results) {
        const { reader, format } = this;
        const kind = this.isVolume ? "Volume" : this.isCube ? "Cube map" : "Texture";
        results.add("Type", (this.arraySize > 1 ? "Array of " + this.arraySize + " " : "") + (this.arraySize > 1 ? kind.toLowerCase() + "s" : kind));
        results.add("Width", this.width);
        results.add("Height", this.height);
        if (this.isVolume) {
            results.add("Depth", this.depth);
        }
        results.add("Format", this.formatName + (format && format.channels && !this.hasExtension && !this.hasCode
            ? " (" + format.channels.map((channel) => channel.name + channel.bits).join(" ") + (format.channels.some((channel) => channel.type === "signed") ? ", signed" : "") + ")" : ""));

        const header = results.add("Header", reader.uintLeAt(4) + " bytes");
        header.add("Flags", describeFlags(this.flags, DDS_HEADER_FLAGS));
        header.add("Height", this.height);
        header.add("Width", this.width);
        header.add((this.flags & 0x80000) !== 0 ? "Size of the first level" : "Bytes per row", reader.uintLeAt(20));
        header.add("Depth", reader.uintLeAt(24));
        header.add("Mipmap levels", reader.uintLeAt(28));
        const reserved = reader.bytesAt(32, 44);
        if (reserved.some((b) => b !== 0)) {
            // Some programs put their name here.
            const words = Array.from(reserved, (b) => b >= 0x20 && b < 0x7F ? String.fromCharCode(b) : " ").join("").match(/[A-Za-z][\w-]{3,}/g);
            header.add("Reserved", formatHexBytes(reserved, 44) + (words ? " (" + words.join(" ") + ")" : ""));
        }
        const pixels = header.add("Pixel format", reader.uintLeAt(76) + " bytes");
        pixels.add("Flags", describeFlags(this.pixelFlags, DDS_PIXEL_FLAGS));
        pixels.add("FourCC", this.code || "None");
        pixels.add("Bits per pixel", reader.uintLeAt(88));
        [ "Red", "Green", "Blue", "Alpha" ].forEach((name, i) => pixels.add(name + " mask", toHex(reader.uintLeAt(92 + i * 4), 8)));
        header.add("Capabilities", describeFlags(reader.uintLeAt(108), DDS_CAPS));
        header.add("Capabilities 2", describeFlags(this.caps2, DDS_CAPS2));
        [ [ "Capabilities 3", 116 ], [ "Capabilities 4", 120 ], [ "Reserved", 124 ] ].forEach(([ name, offset ]) => {
            if (reader.uintLeAt(offset) !== 0) {
                header.add(name, toHex(reader.uintLeAt(offset)));
            }
        });

        if (this.hasExtension) {
            const extension = results.add("Additional header", "20 bytes");
            extension.add("Format", this.formatName + " (" + reader.uintLeAt(128) + ")");
            extension.add("Dimensions", describeEnum(reader.uintLeAt(132), DDS_DIMENSION_NAMES));
            extension.add("Flags", describeFlags(reader.uintLeAt(136), { 0x4: "Cube map" }));
            extension.add("Array size", reader.uintLeAt(140));
            extension.add("Alpha mode", describeEnum(this.alphaMode, DDS_ALPHA_MODES));
        }
        if (format) {
            this.describeImages(results);
        }
    }

    describeImages(results) {
        const addLevel = (node, level, offset, sliceCount) => {
            const size = this.getLevelSize(level) * sliceCount, end = offset + size;
            node.add("Level " + level, this.getLevelDimensions(level).concat(this.isVolume ? sliceCount : []).join(" × ") + ", " + size + " bytes at offset " + offset
                + (end > this.reader.length() ? " (incomplete)" : ""));
            return end;
        };
        const addLevels = (node, offset) => {
            for (let level = 0; level < this.levelCount; level++) {
                offset = addLevel(node, level, offset, Math.max(1, Math.floor(this.depth / Math.pow(2, level))));
            }
            return offset;
        };
        let end = this.dataOffset + this.imageStride * this.declaredCount;
        if (this.declaredCount === 1 || this.isVolume) {
            end = addLevels(results.add("Mipmap levels", this.levelCount), this.dataOffset);
        } else {
            const images = results.add("Images", this.declaredCount);
            addLimited(images, this.declaredCount, (i) => {
                addLevels(images.add(this.getImageName(i), this.imageStride + " bytes"), this.dataOffset + i * this.imageStride);
            }, 200);
        }
        if (end < this.reader.length()) {
            results.add("Data after the images", (this.reader.length() - end) + " bytes");
        }
    }

    getImage(index) {
        const { format, width, height } = this;
        if (!format) {
            throw new Error("Unsupported pixel format: " + this.formatName);
        }
        const input = this.reader.bytesAt(this.dataOffset + index * this.imageStride, this.getLevelSize(0));
        if (input.length === 0) {
            throw new Error("The data of this image is missing.");
        }
        const image = new ImageData(width, height);
        if (format.block) {
            textureDecode(format.block, input, image);
        } else {
            const rowSize = this.getRowSize(width), rowCount = Math.min(height, Math.floor(input.length / rowSize));
            image.data.fill(255, 0, rowCount * width * 4);
            if (format.packed) {
                this.decodePacked(input, image.data, rowSize, rowCount);
            } else if (format.isSharedExponent) {
                this.decodeSharedExponent(input, image.data, rowCount);
            } else {
                this.decodeChannels(input, image.data, rowCount);
            }
        }
        this.fixAlpha(image.data);
        return image;
    }

    fixAlpha(output) {
        if (this.alphaMode === 3) {
            for (let i = 3; i < output.length; i += 4) {
                output[i] = 255;
            }
        } else if (this.alphaMode === 2) {
            for (let i = 0; i < output.length; i += 4) {
                const alpha = output[i + 3];
                if (alpha < 255) {
                    for (let c = 0; c < 3; c++) {
                        output[i + c] = alpha === 0 ? 0 : Math.floor(output[i + c] * 255 / alpha);
                    }
                }
            }
        }
    }

    decodePacked(input, output, rowSize, rowCount) {
        const { width, format } = this;
        const [ first, second, position1, position2 ] = format.packed;
        const isYuv = this.formatName === "YUY2" || this.formatName === "UYVY";
        for (let y = 0, o = 0; y < rowCount; y++) {
            for (let x = 0; x < width; x++, o += 4) {
                const p = y * rowSize + (x >> 1) * 4;
                const main = input[p + (x & 1 ? second : first)], other1 = input[p + position1], other2 = input[p + position2];
                if (isYuv) {
                    // ITU-R BT.601, with luma from 16 to 235
                    const luma = 298 * (main - 16) + 128, u = other1 - 128, v = other2 - 128;
                    output[o] = (luma + 409 * v) >> 8;
                    output[o + 1] = (luma - 100 * u - 208 * v) >> 8;
                    output[o + 2] = (luma + 516 * u) >> 8;
                } else {
                    output[o] = other1;
                    output[o + 1] = main;
                    output[o + 2] = other2;
                }
            }
        }
    }

    decodeSharedExponent(input, output, rowCount) {
        for (let p = 0; p < rowCount * this.width * 4; p += 4) {
            const value = input[p] | (input[p + 1] << 8) | (input[p + 2] << 16) | (input[p + 3] << 24);
            const scale = Math.pow(2, (value >>> 27) - 24);
            for (let c = 0; c < 3; c++) {
                output[p + c] = linearToSrgbByte(((value >> (c * 9)) & 0x1FF) * scale);
            }
        }
    }

    decodeChannels(input, output, rowCount) {
        const { bits, channels } = this.format;
        const pixelCount = rowCount * this.width, pixelSize = bits / 8;
        const isGray = !channels.some((channel) => channel.name === "G" || channel.name === "B");
        [ "R", "G", "B", "A" ].forEach((name, target) => {
            const channel = channels.find((item) => item.name === name || (isGray && target < 3 && /[RDL]/.test(item.name)));
            if (!channel) {
                // Missing colors are black, but missing alpha is opaque.
                for (let i = target; target < 3 && i < pixelCount * 4; i += 4) {
                    output[i] = 0;
                }
                return;
            }
            const convert = ddsGetConverter(channel, target === 3);
            const shift = channel.shift & 7, mask = channel.bits === 32 ? -1 : (1 << channel.bits) - 1;
            const size = Math.ceil((shift + channel.bits) / 8);
            for (let i = 0, p = channel.shift >> 3; i < pixelCount; i++, p += pixelSize) {
                let value = input[p];
                for (let k = 1; k < size; k++) {
                    value |= input[p + k] << (k * 8);
                }
                output[i * 4 + target] = convert((value >>> shift) & mask);
            }
        });
    }
}

// Returns a function that converts the bits of a channel to a value from 0 to 255.
function ddsGetConverter({ bits, type }, isAlpha) {
    const max = Math.pow(2, bits) - 1;
    const toByte = (value) => value > 0 ? Math.floor(Math.min(value, 1) * 255 + 0.5) : 0;
    let convert;
    if (type === "unsigned") {
        convert = (value) => toByte((value >>> 0) / max);
    } else if (type === "signed") {
        // The lowest value is the same as the next one, so that the range is symmetric. It's
        // mapped from the range -1 to 1.
        const limit = Math.max(1, (max - 1) / 2);
        convert = (value) => toByte((Math.max((value << (32 - bits)) >> (32 - bits), -limit) / limit + 1) / 2);
    } else {
        convert = (value) => {
            const number = ddsReadFloat(value, bits);
            return isAlpha ? toByte(number) : linearToSrgbByte(number);
        };
    }
    if (bits > 16) {
        return convert;
    }
    const table = new Uint8Array(max + 1).map((_, i) => convert(i));
    return (value) => table[value];
}

const ddsFloatView = new DataView(new ArrayBuffer(4));

// Floating point numbers with less than 16 bits have no sign, and also have an exponent of 5 bits.
function ddsReadFloat(value, bits) {
    if (bits === 32) {
        ddsFloatView.setInt32(0, value);
        return ddsFloatView.getFloat32(0);
    }
    const mantissaBits = bits === 16 ? 10 : bits - 5;
    const sign = bits === 16 && value & 0x8000 ? -1 : 1, exponent = (value >> mantissaBits) & 31;
    const mantissa = (value & ((1 << mantissaBits) - 1)) / (1 << mantissaBits);
    if (exponent === 31) {
        return mantissa === 0 ? sign * Infinity : NaN;
    }
    return sign * (exponent === 0 ? mantissa * Math.pow(2, -14) : (1 + mantissa) * Math.pow(2, exponent - 15));
}
