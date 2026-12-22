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

const IFF_TYPE_NAMES = {
    "ILBM": "Interleaved bitmap", "PBM ": "Bitmap of Deluxe Paint for DOS", "ACBM": "Amiga contiguous bitmap", "DEEP": "True color image", "TVPP": "TVPaint project",
    "RGBN": "12-bit image", "RGB8": "24-bit image", "YUVN": "YUV image", "ANIM": "Animation", "ANBM": "Animated bitmap", "8SVX": "8-bit sound", "16SV": "16-bit sound",
    "AIFF": "Audio", "AIFC": "Compressed audio", "MAUD": "MacroSystem audio", "SAMP": "Sampled sound", "SMUS": "Simple musical score", "CMUS": "Common musical score",
    "FTXT": "Formatted text", "WORD": "ProWrite document", "WTXT": "Wordworth document", "DR2D": "2D drawing", "TDDD": "Imagine 3D object", "LWOB": "LightWave 3D object",
    "LWO2": "LightWave 3D object", "LWSC": "LightWave scene", "FANT": "Fantavision movie", "FAXX": "Fax", "PREF": "Preferences", "CTLG": "Message catalog",
    "DTYP": "Data type description", "XDIR": "MIDI directory", "XMID": "Extended MIDI"
};

const IFF_CHUNK_NAMES = {
    "FORM": "Form", "LIST": "List", "CAT ": "Concatenation", "PROP": "Shared properties",
    "NAME": "Name", "AUTH": "Author", "ANNO": "Annotation", "(c) ": "Copyright", "TEXT": "Text", "CHRS": "Characters", "FVER": "Format version", "VERS": "Version",
    "BMHD": "Bitmap header", "CMAP": "Palette", "CMYK": "CMYK palette", "CNAM": "Color names", "CAMG": "Amiga display mode", "BODY": "Data", "ABIT": "Image data", "GRAB": "Hotspot", "DEST": "Destination planes",
    "SPRT": "Sprite priority", "CRNG": "Color cycling", "CCRT": "Color cycling", "DRNG": "Color cycling", "DPI ": "Resolution", "CLUT": "Lookup table", "TINY": "Thumbnail",
    "DPPS": "Deluxe Paint page", "DPPV": "Deluxe Paint perspective", "DPAN": "Deluxe Paint animation", "DYCP": "Dynamic color palette", "CTBL": "Row palettes", "SHAM": "Row palettes", "BEAM": "Row palettes",
    "RAST": "Row palettes", "PCHG": "Palette changes", "XBMI": "Extended bitmap information", "EPSF": "Encapsulated PostScript", "ALHD": "Alpha channel header", "ALFA": "Alpha channel",
    "OVTN": "OpalPaint thumbnail", "OPCP": "OpalPaint palette", "OPCF": "OpalPaint settings", "PLTP": "Plane order", "JUNK": "Padding", "EXIF": "Exif", "IPTC": "IPTC", "XMP0": "XMP metadata", "ICCP": "ICC profile", "ICCN": "ICC profile name",
    "ANHD": "Animation frame header", "DLTA": "Changes from an earlier frame",
    "DGBL": "Global information", "DPEL": "Pixel components", "DLOC": "Location", "DBOD": "Image data", "DCHG": "Frame change", "TVDC": "Decompression table", "MPIC": "Thumbnail", "XS24": "Thumbnail", "MIXR": "Mixer",
    "VHDR": "Sound header", "ATAK": "Attack", "RLSE": "Release", "CHAN": "Channels", "PAN ": "Panning",
    "COMM": "Audio format", "SSND": "Sound data", "MARK": "Markers", "INST": "Instrument", "COMT": "Comments", "APPL": "Application data", "MIDI": "MIDI data", "AESD": "AES channel status", "ID3 ": "ID3 tag",
    "SHDR": "Score header", "INS1": "Instrument", "TRAK": "Track", "FONS": "Font"
};

// Chunks that consist of text
const IFF_TEXT_CHUNKS = [ "NAME", "AUTH", "ANNO", "(c) ", "TEXT", "CHRS", "CNAM", "ICCN", "VERS" ];

const IFF_IMAGE_TYPES = [ "ILBM", "PBM ", "ACBM", "DEEP", "TVPP", "RGBN", "RGB8" ];
const IFF_AUDIO_TYPES = [ "AIFF", "AIFC" ];
const IFF_CONTAINERS = [ "FORM", "LIST", "CAT ", "PROP" ];

const IFF_MAX_DEPTH = 10;
const IFF_MAX_CHUNKS = 100000;
const IFF_MAX_THUMBNAIL_SIZE = 1024;

const ILBM_MASKING_NAMES = [ "None", "Mask plane", "Transparent color", "Lasso" ];
const ILBM_COMPRESSION_NAMES = [ "None", "Run-length encoded", "Vertical run-length encoded", "None (whole pixels)", "Repeated colors" ];
const ILBM_MODE_FLAGS = {
    0x2: "genlock", 0x4: "interlaced", 0x8: "double scan", 0x20: "super high resolution", 0x40: "playfield 2 has priority", 0x80: "extra half-brite", 0x100: "genlock audio",
    0x400: "dual playfield", 0x800: "hold and modify", 0x1000: "extended mode", 0x2000: "hidden", 0x4000: "sprites", 0x8000: "high resolution"
};
const ILBM_MONITORS = {
    0: "Default", 1: "NTSC", 2: "PAL", 3: "Multiscan", 4: "A2024", 5: "Productivity", 6: "Euro 72 Hz", 7: "Euro 36 Hz", 8: "Super 72 Hz", 9: "Double NTSC", 10: "Double PAL"
};
const ILBM_PICTURE_TYPES = [ "Palette", "Grayscale", "RGB", "RGB with alpha", "CMYK", "CMYK with alpha", "Black and white" ];
const ILBM_LOOKUP_TABLES = [ "Brightness", "Red", "Green", "Blue" ];
const PCHG_FLAGS = { 1: "12-bit colors", 2: "32-bit colors", 4: "uses alpha" };
const ANIM_OPERATIONS = {
    0: "Complete image", 1: "XOR", 2: "Long delta", 3: "Short delta", 4: "Short or long delta", 5: "Byte vertical delta", 6: "Stereo byte delta", 7: "Short or long vertical delta",
    8: "Short or long vertical delta", 74: "Eric Graham's compression"
};

const DEEP_COMPRESSION_NAMES = [ "None", "Run-length encoded", "Huffman", "Dynamic Huffman", "JPEG", "TVPaint delta" ];
const DEEP_ELEMENT_NAMES = [
    "Unknown", "Red", "Green", "Blue", "Alpha", "Yellow", "Cyan", "Magenta", "Black", "Mask", "Z-buffer", "Opacity", "Linear key", "Binary key"
];

const AIFF_COMPRESSION_NAMES = {
    "NONE": "Uncompressed", "twos": "Uncompressed, big-endian", "sowt": "Uncompressed, little-endian", "raw ": "Uncompressed, unsigned", "in24": "24-bit integers", "in32": "32-bit integers",
    "fl32": "32-bit floating point", "FL32": "32-bit floating point", "fl64": "64-bit floating point", "FL64": "64-bit floating point", "alaw": "A-law", "ALAW": "A-law",
    "ulaw": "µ-law", "ULAW": "µ-law", "ACE2": "ACE 2:1", "ACE8": "ACE 8:3", "MAC3": "MACE 3:1", "MAC6": "MACE 6:1", "ima4": "IMA ADPCM", "G722": "G.722", "G721": "G.721", "G723": "G.723", "GSM ": "GSM", "QDMC": "QDesign Music", "QDM2": "QDesign Music 2"
};

const SMUS_INSTRUMENT_TYPES = [ "Name only", "MIDI" ];

function parseIff(reader) {
    const results = new ResultNode("IFF structure");
    try {
        const parser = new IffParser(reader);
        parser.addChunks(results, 0, reader.length(), { type: "", chunks: new Map(), properties: {} }, 0);
        parser.setContent();
    } catch (e) {
        reader.addWarning("Error while reading IFF: " + e);
    }
    return results;
}

function iffIsChunkId(id) {
    return /^[\x20-\x7E\xA9]{4}$/.test(id) && id.trim() !== "";
}

class IffParser {

    constructor(reader) {
        this.reader = reader;
        this.images = [];
        this.chunkCount = 0;
        this.type = "";
    }

    /*
     Describes the chunks in a range. The form has its type, a map of its chunks, and the chunks that
     are shared by all forms of a certain type in the same list. If the form's size is given, it
     might be wrong, in which case the range extends beyond that.
     */
    addChunks(node, position, end, form, depth, formEnd) {
        const { reader } = this;
        for (let count = 0; position + 8 <= end; count++) {
            const id = reader.getAsciiStringAt(position, 4), size = reader.uintBeAt(position + 4);
            const isLeftover = formEnd !== undefined && position >= formEnd;
            // The sizes in some files don't include all chunks, but other files have unrelated data at the end.
            if (!iffIsChunkId(id) || (isLeftover && position + 8 + size > end)) {
                if (isLeftover || (depth === 0 && position > 0)) {
                    break;
                }
                reader.addWarning("Invalid chunk at offset " + position + ".");
                return;
            }
            if (++this.chunkCount > IFF_MAX_CHUNKS) {
                node.add("…", "and more");
                return;
            }
            const chunk = { start: position + 8, size: Math.min(size, end - position - 8) };
            if (chunk.size < size) {
                reader.addWarning("The " + id.trim() + " chunk is truncated.");
            }
            this.addChunk(node, id, chunk, size, form, depth, count);
            position = chunk.start + size;
            // Chunks are padded to an even size, but not all programs do that.
            if (size % 2 === 1 && position < end && reader.byteAt(position) === 0) {
                position++;
            }
        }
        if (end - position > 1) {
            node.add("Data after the last chunk", (end - position) + " bytes");
        }
    }

    addChunk(parent, id, chunk, size, form, depth, index) {
        const { reader } = this;
        const name = IFF_CHUNK_NAMES[id];
        const label = id.trim() + (name ? " (" + name + ")" : "");
        if (IFF_CONTAINERS.includes(id)) {
            this.addContainer(parent.add(label, size + " bytes"), id, chunk, form, depth);
            return;
        }
        form.chunks.set(id, chunk);
        if (IFF_IMAGE_TYPES.includes(form.type) && (id === "DBOD" || id === "BODY" || id === "ABIT")) {
            // Later chunks can also belong to this image, unless there are several images in the form.
            this.images.push({ type: form.type, chunks: id === "DBOD" ? new Map(form.chunks) : form.chunks });
        }
        if (index >= 1000) {
            if (index === 1000) {
                parent.add("…", "and more");
            }
            return;
        }
        const node = parent.add(label, size + " bytes");
        try {
            if (IFF_TEXT_CHUNKS.includes(id)) {
                node.value = decodeText(reader.bytesAt(chunk.start, Math.min(chunk.size, 0x10000))).replace(/\0+$/, "").trim();
            } else if (IFF_AUDIO_TYPES.includes(form.type)) {
                this.addAiffChunk(node, id, chunk, form);
            } else if (form.type === "DEEP" || form.type === "TVPP") {
                this.addDeepChunk(node, id, chunk);
            } else if (form.type === "SMUS" || form.type === "8SVX" || form.type === "16SV") {
                this.addMusicChunk(node, id, chunk, form);
            } else {
                this.addBitmapChunk(node, id, chunk, form);
            }
        } catch (e) {
            reader.addWarning("Error while reading the " + id.trim() + " chunk: " + e);
        }
    }

    addContainer(node, id, { start, size }, parentForm, depth) {
        const { reader } = this;
        if (size < 4) {
            return;
        }
        const type = reader.getAsciiStringAt(start, 4);
        node.add("Type", type + (IFF_TYPE_NAMES[type] ? " (" + IFF_TYPE_NAMES[type] + ")" : ""));
        if (depth === 0) {
            this.type = this.type || type;
        }
        if (depth >= IFF_MAX_DEPTH) {
            return;
        }
        const form = { type: id === "FORM" || id === "PROP" ? type : "", properties: { ...parentForm.properties }, chunks: new Map(id === "FORM" ? parentForm.properties[type] : []) };
        let end = start + size, formEnd;
        if (depth === 0 && end < reader.length() && !IFF_CONTAINERS.some((container) => reader.matches(end, container))) {
            formEnd = end;
            end = reader.length();
        }
        this.addChunks(node, start + 4, end, form, depth + 1, formEnd);
        if (id === "PROP") {
            parentForm.properties[type] = form.chunks;
        }
    }

    // Chunks of images with planes or bytes for each pixel, and any that aren't specific to a type
    addBitmapChunk(node, id, { start, size }, form) {
        const { reader } = this;
        const byte = (offset) => reader.byteAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset);
        const short = (offset) => reader.shortBeAt(start + offset), uint = (offset) => reader.uintBeAt(start + offset);
        const describeRate = (rate) => rate === 0 ? "0" : formatNumber(rate * 60 / 16384, 2) + " steps per second";
        switch (id) {
            case "BMHD":
                node.add("Width", ushort(0));
                node.add("Height", ushort(2));
                node.add("Position", short(4) + ", " + short(6));
                node.add("Bits per pixel", byte(8));
                node.add("Masking", describeEnum(byte(9), ILBM_MASKING_NAMES));
                node.add("Compression", describeEnum(byte(10), ILBM_COMPRESSION_NAMES));
                if (byte(9) === 2 || byte(9) === 3) {
                    node.add("Transparent color", ushort(12));
                }
                node.add("Pixel aspect ratio", byte(14) + ":" + byte(15));
                node.add("Page size", short(16) + " × " + short(18));
                break;
            case "CMAP": {
                node.add("Colors", Math.floor(size / 3));
                const cmap = reader.bytesAt(start, Math.min(size, 768));
                if (cmap !== ilbmScalePalette(cmap)) {
                    node.add("Bits per component", 4);
                }
                break;
            }
            case "CAMG":
                node.add("Flags", describeFlags(uint(0) & 0xFFFF, ILBM_MODE_FLAGS));
                node.add("Monitor", describeEnum(uint(0) >>> 16, ILBM_MONITORS));
                break;
            case "GRAB":
                node.value = short(0) + ", " + short(2);
                break;
            case "DEST":
                node.add("Planes", byte(0));
                node.add("Selected planes", toHex(ushort(2)));
                node.add("Values of other planes", toHex(ushort(4)));
                node.add("Written planes", toHex(ushort(6)));
                break;
            case "SPRT":
                node.value = ushort(0);
                break;
            case "CRNG":
                node.value = "Colors " + byte(6) + " to " + byte(7) + ", " + describeRate(short(2)) + (ushort(4) & 1 ? ", active" : ", inactive") + (ushort(4) & 2 ? ", reversed" : "");
                break;
            case "CCRT":
                node.value = "Colors " + byte(2) + " to " + byte(3) + ", " + formatNumber(uint(4) + uint(8) / 1000000, 3) + " seconds per step, "
                    + ({ 0: "inactive", 1: "forward" }[short(0)] || "backward");
                break;
            case "DRNG": {
                node.add("Cells", byte(0) + " to " + byte(1));
                node.add("Rate", describeRate(short(2)));
                node.add("Active", ushort(4) & 1 ? "Yes" : "No");
                const colorCount = byte(6), registerCount = byte(7);
                for (let i = 0; i < colorCount; i++) {
                    const color = [ 1, 2, 3 ].map((offset) => byte(8 + i * 4 + offset).toString(16).toUpperCase().padStart(2, "0"));
                    node.add("Cell " + byte(8 + i * 4), "#" + color.join(""));
                }
                for (let i = 0; i < registerCount; i++) {
                    node.add("Cell " + byte(8 + colorCount * 4 + i * 2), "Color " + byte(9 + colorCount * 4 + i * 2));
                }
                break;
            }
            case "DPI ":
                node.value = ushort(0) + " × " + ushort(2) + " dpi";
                break;
            case "CLUT":
                node.add("Component", describeEnum(uint(0), ILBM_LOOKUP_TABLES));
                break;
            case "XBMI":
                node.add("Type", describeEnum(ushort(0), ILBM_PICTURE_TYPES));
                node.add("Resolution", ushort(2) + " × " + ushort(4) + " dpi");
                break;
            case "PCHG":
                node.add("Compression", describeEnum(ushort(0), [ "None", "Huffman" ]));
                node.add("Flags", describeFlags(ushort(2), PCHG_FLAGS));
                node.add("First row", short(4));
                node.add("Rows", ushort(6));
                node.add("Changed rows", ushort(8));
                node.add("Registers", ushort(10) + " to " + ushort(12));
                node.add("Maximum changes per row", ushort(14));
                node.add("Total changes", uint(16));
                break;
            case "EPSF":
                node.add("Bounding box", [ 0, 2, 4, 6 ].map(short).join(", "));
                break;
            case "ANHD":
                node.add("Operation", describeEnum(byte(0), ANIM_OPERATIONS));
                node.add("Size", ushort(2) + " × " + ushort(4));
                node.add("Position", short(6) + ", " + short(8));
                node.add("Time since the first frame", formatNumber(uint(10) / 60, 3) + " seconds");
                node.add("Time since the previous frame", formatNumber(uint(14) / 60, 3) + " seconds");
                node.add("Interleave", byte(18));
                node.add("Flags", toHex(uint(20)));
                break;
            case "DPAN":
                node.add("Version", ushort(0));
                node.add("Frames", ushort(2));
                if (size >= 8) {
                    node.add("Frame rate", byte(4) + " fps");
                }
                break;
            case "TINY": {
                const width = ushort(0), height = ushort(2);
                node.add("Width", width);
                node.add("Height", height);
                if (width > 0 && height > 0 && width <= IFF_MAX_THUMBNAIL_SIZE && height <= IFF_MAX_THUMBNAIL_SIZE && form.chunks.has("BMHD")) {
                    addDecodedImage(node, "Image", iffDecodeImage(reader, form, { width, height, body: { start: start + 4, size: size - 4 } }));
                }
                break;
            }
            case "EXIF":
                addTiffStructure(node, reader.subReader(start, size), reader.matches(start, "Exif\0\0") ? 6 : 0, { isExif: true });
                break;
            case "XMP0":
                addXmp(node, reader.bytesAt(start, size));
                break;
            case "IPTC":
                addIptc(node, reader.bytesAt(start, size));
                break;
            case "ICCP":
                addIccProfile(node, reader.bytesAt(start, size));
                break;
            case "FONS":
                node.add("ID", byte(0));
                node.add("Name", reader.getStringAt(start + 4, size - 4));
                break;
        }
    }

    addDeepChunk(node, id, { start, size }) {
        const { reader } = this;
        const ushort = (offset) => reader.ushortBeAt(start + offset);
        switch (id) {
            case "DGBL":
                node.add("Width", ushort(0));
                node.add("Height", ushort(2));
                node.add("Compression", describeEnum(ushort(4), DEEP_COMPRESSION_NAMES));
                node.add("Pixel aspect ratio", reader.byteAt(start + 6) + ":" + reader.byteAt(start + 7));
                break;
            case "DLOC":
                node.add("Width", ushort(0));
                node.add("Height", ushort(2));
                node.add("Position", reader.shortBeAt(start + 4) + ", " + reader.shortBeAt(start + 6));
                break;
            case "DPEL":
                addLimited(node, Math.min(reader.uintBeAt(start), Math.floor((size - 4) / 4)), (i) => {
                    node.add(DEEP_ELEMENT_NAMES[ushort(4 + i * 4)] || "Unknown (" + ushort(4 + i * 4) + ")", ushort(6 + i * 4) + " bits");
                }, 16);
                break;
            case "DCHG": {
                const duration = reader.intBeAt(start);
                node.value = duration === -1 ? "Not an animation" : duration + " ms";
                break;
            }
            case "TVDC":
                node.value = Array.from({ length: Math.min(16, size >> 1) }, (_, i) => reader.shortBeAt(start + i * 2)).join(" ");
                break;
            // These two are not compressed, regardless of the main image.
            case "MPIC":
                this.addDeepThumbnail(node, start + 8, size - 8, ushort(0), ushort(2), ushort(4));
                break;
            case "XS24":
                this.addDeepThumbnail(node, start + 6, size - 6, ushort(0), ushort(2), 3);
                break;
        }
    }

    addDeepThumbnail(node, start, size, width, height, pixelSize) {
        node.add("Width", width);
        node.add("Height", height);
        if (width === 0 || height === 0 || (pixelSize !== 3 && pixelSize !== 4) || width * height * pixelSize > size) {
            return;
        }
        const input = this.reader.bytesAt(start, size), image = new ImageData(width, height);
        for (let i = 0, p = 0; p < image.data.length; i += pixelSize, p += 4) {
            image.data[p] = input[i];
            image.data[p + 1] = input[i + 1];
            image.data[p + 2] = input[i + 2];
            image.data[p + 3] = 255;
        }
        addDecodedImage(node, "Image", image);
    }

    // Chunks of sampled sounds and musical scores
    addMusicChunk(node, id, { start, size }, form) {
        const { reader } = this;
        const byte = (offset) => reader.byteAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset), uint = (offset) => reader.uintBeAt(start + offset);
        switch (id) {
            case "VHDR": {
                const sampleRate = ushort(12);
                node.add("Samples played once", uint(0));
                node.add("Samples repeated", uint(4));
                node.add("Samples per cycle", uint(8));
                node.add("Sample rate", sampleRate + " Hz");
                node.add("Octaves", byte(14));
                node.add("Compression", describeEnum(byte(15), [ "None", "Fibonacci delta" ]));
                node.add("Volume", formatNumber(uint(16) / 655.36, 1) + "%");
                if (sampleRate > 0) {
                    node.add("Duration", formatDuration((uint(0) + uint(4)) / sampleRate));
                }
                break;
            }
            case "CHAN":
                node.value = describeEnum(uint(0), { 2: "Left", 4: "Right", 6: "Stereo" });
                break;
            case "PAN ":
                node.value = formatNumber(uint(0) / 655.36, 1) + "%";
                break;
            case "ATAK":
            case "RLSE":
                addLimited(node, Math.floor(size / 6), (i) => node.add("Point " + (i + 1), ushort(i * 6) + " ms, volume " + formatNumber(uint(i * 6 + 2) / 655.36, 1) + "%"));
                break;
            case "SHDR":
                node.add("Tempo", formatNumber(ushort(0) / 128, 2) + " quarter notes per minute");
                node.add("Volume", byte(2) + " of 127");
                node.add("Tracks", byte(3));
                break;
            case "INS1":
                node.add("Register", byte(0));
                node.add("Type", describeEnum(byte(1), SMUS_INSTRUMENT_TYPES));
                if (byte(1) === 1) {
                    node.add("MIDI channel", byte(2));
                    node.add("MIDI preset", byte(3));
                }
                node.add("Name", reader.getStringAt(start + 4, size - 4));
                break;
            case "TRAK":
                node.add("Events", size >> 1);
                break;
            default:
                this.addBitmapChunk(node, id, { start, size }, form);
        }
    }

    // Reads a string that starts with its length. Its total size is even.
    readPascalString(position, end) {
        const length = this.reader.byteAt(position);
        return { text: this.reader.getStringAt(position + 1, Math.min(length, end - position - 1), "macintosh"), next: position + 1 + length + (length + 1) % 2 };
    }

    addAiffChunk(node, id, { start, size }, form) {
        const { reader } = this;
        const end = start + size;
        const byte = (offset) => reader.byteAt(start + offset), ushort = (offset) => reader.ushortBeAt(start + offset), uint = (offset) => reader.uintBeAt(start + offset);
        const describeDate = (seconds) => seconds === 0 ? "None" : formatDate(Date.UTC(1904, 0, 1) + seconds * 1000);
        switch (id) {
            case "COMM": {
                // The rate is an 80-bit floating point number.
                const exponent = ushort(8), mantissa = uint(10) * 0x100000000 + uint(14);
                const sampleRate = mantissa * Math.pow(2, (exponent & 0x7FFF) - 16383 - 63);
                node.add("Channels", ushort(0));
                node.add("Samples", uint(2) + " per channel");
                node.add("Bits per sample", ushort(6));
                node.add("Sample rate", formatNumber(sampleRate, 3) + " Hz");
                if (sampleRate > 0 && isFinite(sampleRate)) {
                    node.add("Duration", formatDuration(uint(2) / sampleRate));
                }
                if (form.type === "AIFC" && size >= 22) {
                    const type = reader.getAsciiStringAt(start + 18, 4);
                    node.add("Compression", type + (AIFF_COMPRESSION_NAMES[type] ? " (" + AIFF_COMPRESSION_NAMES[type] + ")" : ""));
                    const { text } = this.readPascalString(start + 22, end);
                    if (text) {
                        node.add("Compression name", text);
                    }
                }
                break;
            }
            case "SSND":
                node.add("Offset", uint(0));
                node.add("Block size", uint(4));
                break;
            case "FVER":
                node.value = describeDate(uint(0));
                break;
            case "MARK": {
                let position = start + 2;
                addLimited(node, ushort(0), () => {
                    if (position + 7 > end) {
                        return false;
                    }
                    const { text, next } = this.readPascalString(position + 6, end);
                    node.add("Marker " + reader.ushortBeAt(position), "at sample " + reader.uintBeAt(position + 2) + (text ? ": " + text : ""));
                    position = next;
                });
                break;
            }
            case "COMT": {
                let position = start + 2;
                addLimited(node, ushort(0), (i) => {
                    if (position + 8 > end) {
                        return false;
                    }
                    const length = reader.ushortBeAt(position + 6), marker = reader.ushortBeAt(position + 4);
                    const comment = node.add("Comment " + (i + 1), decodeText(reader.bytesAt(position + 8, Math.min(length, end - position - 8))));
                    comment.add("Date", describeDate(reader.uintBeAt(position)));
                    if (marker > 0) {
                        comment.add("Marker", marker);
                    }
                    position += 8 + length + length % 2;
                });
                break;
            }
            case "INST":
                node.add("Base note", byte(0));
                node.add("Detune", reader.sbyteAt(start + 1) + " cents");
                node.add("Notes", byte(2) + " to " + byte(3));
                node.add("Velocities", byte(4) + " to " + byte(5));
                node.add("Gain", reader.shortBeAt(start + 6) + " dB");
                [ [ "Sustain loop", 8 ], [ "Release loop", 14 ] ].forEach(([ name, offset ]) => {
                    const mode = ushort(offset);
                    node.add(name, mode === 0 ? "None" : ([ "", "Forward", "Forward and backward" ][mode] || "Unknown") + ", from marker " + ushort(offset + 2) + " to " + ushort(offset + 4));
                });
                break;
            case "CHAN":
                node.add("Layout tag", (uint(0) >>> 16) + " (" + (uint(0) & 0xFFFF) + " channels)");
                break;
            case "APPL":
                node.add("Signature", reader.getStringAt(start, 4, "macintosh"));
                break;
            case "AESD":
                node.value = formatHexBytes(reader.bytesAt(start, size));
                break;
            case "ID3 ": {
                const { preview } = addId3(node, reader, start);
                if (preview) {
                    reader.setEmbeddedPreview(preview);
                }
                break;
            }
            default:
                this.addBitmapChunk(node, id, { start, size }, form);
        }
    }

    setContent() {
        const { reader, images } = this;
        if (images.length === 0) {
            if (IFF_IMAGE_TYPES.includes(this.type)) {
                reader.addWarning("The file has no image data.");
            }
            return;
        }
        if (this.type === "ANIM") {
            reader.addWarning("Animations aren't supported yet, so only the frames that are complete images are shown.");
        }
        const content = { type: "bitmap", pageCount: images.length, getPage: (i) => iffDecodeImage(reader, images[i]) };
        // The DCHG chunk before the data of each frame has its duration in milliseconds.
        const durations = images.map(({ chunks }) => chunks.has("DCHG") ? reader.intBeAt(chunks.get("DCHG").start) : -1);
        if (images.length > 1 && durations.every((duration) => duration > 0)) {
            Object.assign(content, { pageLabel: "Frame", getDuration: (i) => durations[i], autoPlay: true });
        }
        reader.setContent(content);
    }
}
