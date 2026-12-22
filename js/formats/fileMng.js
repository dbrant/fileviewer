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

const MNG_CHUNK_NAMES = {
    "MHDR": "Animation header", "MEND": "End of animation", "LOOP": "Start of loop", "ENDL": "End of loop", "DEFI": "Define object", "BASI": "Basis image",
    "CLON": "Clone object", "PAST": "Paste images", "DISC": "Discard objects", "BACK": "Background", "FRAM": "Framing", "MOVE": "Move objects",
    "CLIP": "Clip objects", "SHOW": "Show objects", "TERM": "Action at the end", "SAVE": "Save state", "SEEK": "Segment", "eXPI": "Export image",
    "fPRI": "Priority", "nEED": "Required features", "pHYg": "Pixel dimensions of the frame", "MAGN": "Magnify objects", "evNT": "Events",
    "JHDR": "JNG header", "JDAT": "JPEG image data", "JDAA": "JPEG alpha data", "JSEP": "Separator between 8-bit and 12-bit images",
    "DHDR": "Changes to an image", "PROM": "Promote image", "IPNG": "Changes are PNG", "PPLT": "Partial palette", "IJNG": "Changes are JNG",
    "DROP": "Drop chunks", "DBYK": "Drop chunks by keyword", "ORDR": "Order of chunks"
};

const MNG_PROFILE_FLAGS = {
    0x1: "Valid", 0x2: "Simple features", 0x4: "Complex features", 0x8: "Transparency", 0x10: "JNG", 0x20: "Delta-PNG", 0x40: "Valid transparency details",
    0x80: "Transparent background", 0x100: "Semitransparency", 0x200: "Stored objects"
};

const MNG_COLOR_TYPES = Object.assign({ 8: "Grayscale JPEG", 10: "Color JPEG", 12: "Grayscale JPEG with alpha", 14: "Color JPEG with alpha" }, PNG_COLOR_TYPES);

const MNG_IMAGE_TYPES = { "IHDR": "PNG image", "JHDR": "JNG image", "BASI": "Basis image", "DHDR": "Changes to an image" };

const MNG_YES_NO = [ "No", "Yes" ];
const MNG_CHANGE_NAMES = [ "No", "Until the next one", "From now on" ];
const MNG_TIMEOUT_NAMES = [ "No", "Deterministic, once", "Deterministic, from now on", "Decoder's choice, once", "Decoder's choice, from now on",
    "User's choice, once", "User's choice, from now on", "External signal, once", "External signal, from now on" ];
const MNG_LOOP_NAMES = [ "Deterministic", "Decoder's choice", "User's choice", "External signal", "Deterministic, cacheable", "Decoder's choice, cacheable",
    "User's choice, cacheable", "External signal, cacheable" ];
const MNG_FRAMING_NAMES = [ "Unchanged", "Each layer is a frame", "Each subframe is a frame", "Each layer is a frame, with a new background",
    "Each subframe is a frame, with a new background" ];
const MNG_SHOW_NAMES = [ "Make visible and show", "Hide", "Show if visible", "Make visible", "Toggle and show if visible", "Toggle", "Step to the next object and show it",
    "Step to the next object" ];
const MNG_END_NAMES = [ "Keep showing the last frame", "Show nothing", "Show the first frame", "Repeat" ];
const MNG_DELTA_NAMES = [ "Replace the image", "Add to the pixels", "Add to the alpha values", "Add to the colors", "Replace the pixels", "Replace the alpha values",
    "Replace the colors", "No change to the pixels" ];
const MNG_MAGNIFY_NAMES = [ "None", "Replicate", "Interpolate", "Closest pixel", "Interpolate colors, closest alpha", "Closest color, interpolate alpha" ];
const MNG_EVENT_NAMES = [ "None", "Mouse enter", "Mouse move", "Mouse exit", "Mouse down", "Mouse up" ];

// The sizes of the area that an event is limited to, by its type
const MNG_EVENT_MASK_SIZES = [ 0, 16, 2, 3, 18, 19 ];

function parseMng(reader) {
    const isJng = reader.matches(1, "JNG");
    const results = new ResultNode(isJng ? "JNG structure" : "MNG structure");
    try {
        const chunks = mngReadChunks(reader);
        let player = null;
        try {
            player = new MngPlayer(reader, chunks);
            if (!isJng) {
                const { frames, ticksPerSecond } = player;
                results.add("Width", player.width);
                results.add("Height", player.height);
                results.add("Frames", frames.length);
                if (player.isTimed) {
                    results.add("Duration", formatDuration(frames.reduce((sum, frame) => sum + frame.ticks, 0) / ticksPerSecond));
                    results.add("Repetitions", player.loopCount || "Infinite");
                }
            }
            const content = { type: "bitmap", pageLabel: "Frame", pageCount: player.frames.length, getPage: (i) => player.getFrame(i) };
            if (player.isTimed) {
                Object.assign(content, { getDuration: (i) => player.getDuration(i), autoPlay: !player.isInteractive, loopCount: player.loopCount || undefined });
            }
            if (player.frames.some((frame) => frame.name)) {
                content.getPageName = (i) => player.frames[i].name;
            }
            reader.setContent(content);
        } catch (e) {
            reader.addWarning("Error while reading MNG: " + e);
        }
        new MngDescriber(reader, chunks).describe(results);
    } catch (e) {
        reader.addWarning("Error while reading MNG: " + e);
    }
    return results;
}

// Lists the chunks of a file. The ones that make up an image are grouped together.
class MngDescriber {

    constructor(reader, chunks) {
        this.reader = reader;
        this.chunks = chunks;
        // Checking all of a large file, or showing all of its JPEG images, would take too long.
        this.checkSize = READER_SCAN_LIMIT;
        this.jpegSize = 1 << 24;
    }

    describe(results) {
        const { reader, chunks } = this;
        const list = results.add("Chunks", chunks.length);
        for (let i = 0, count = 0; i < chunks.length; count++) {
            if (count >= 5000) {
                list.add("…", "and " + (chunks.length - i) + " more");
                break;
            }
            i = MNG_IMAGE_TYPES[chunks[i].type] && chunks[0].type !== "JHDR" ? this.addImage(list, i) : this.addChunk(list, i, {});
        }
        if (chunks.length > 0 && chunks[0].type === "JHDR") {
            this.addJpegImages(results, chunks);
        }
        if (chunks.end < reader.length()) {
            results.add("Data after the end", (reader.length() - chunks.end) + " bytes");
        }
    }

    // Adds a group of chunks, and returns the index of the next one.
    addImage(list, start) {
        const { reader, chunks } = this, { type, offset } = chunks[start];
        let end = start;
        while (end < chunks.length && chunks[end].type !== "MEND" && (end === start || chunks[end - 1].type !== "IEND")) {
            end++;
        }
        const image = chunks.slice(start, end), last = image[image.length - 1];
        const node = list.add(MNG_IMAGE_TYPES[type]);
        const usesPalette = image.some((chunk) => chunk.type === "PLTE" && chunk.length === 0);
        if (type === "IHDR" && last.type === "IEND" && image[0].length === 13 && reader.byteAt(offset + 11) === 0 && !usesPalette) {
            // It's a complete PNG file, except for the signature.
            const signature = new Uint8Array([ 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A ]);
            node.value = new ResultImage(new Blob([ signature, reader.blobAt(offset - 8, last.offset + last.length + 4 - (offset - 8)) ], { type: "image/png" }));
        }
        const state = {};
        for (let i = start; i < end;) {
            i = this.addChunk(node, i, state);
        }
        if (type === "JHDR") {
            this.addJpegImages(node, image);
        }
        return end;
    }

    // Shows the JPEG images that the chunks contain, along with their structure.
    addJpegImages(node, chunks) {
        const { reader } = this;
        const add = (name, parts) => {
            const size = parts.reduce((sum, chunk) => sum + chunk.length, 0);
            this.jpegSize -= size;
            if (size === 0 || this.jpegSize < 0) {
                return;
            }
            if (parts.length === 1) {
                addEmbeddedImage(node, name, reader, parts[0].offset, size);
                return;
            }
            const data = new Uint8Array(size);
            parts.reduce((position, chunk) => {
                data.set(reader.bytesAt(chunk.offset, chunk.length), position);
                return position + chunk.length;
            }, 0);
            const image = new DataReader(data);
            image.addWarning = reader.addWarning.bind(reader);
            addEmbeddedImage(node, name, image, 0, size);
        };
        const separator = chunks.findIndex((chunk) => chunk.type === "JSEP");
        const isType = (type) => (chunk) => chunk.type === type;
        add("JPEG image", (separator < 0 ? chunks : chunks.slice(0, separator)).filter(isType("JDAT")));
        if (separator >= 0) {
            add("JPEG image with 12 bits per sample", chunks.slice(separator).filter(isType("JDAT")));
        }
        add("JPEG alpha channel", chunks.filter(isType("JDAA")));
    }

    // Adds a chunk, or several in a row if they contain image data, and returns the index of the next.
    addChunk(node, index, state) {
        const { reader, chunks } = this, { type, offset, length } = chunks[index], name = MNG_CHUNK_NAMES[type] || PNG_CHUNK_NAMES[type];
        const label = type + (name ? " (" + name + ")" : "");
        this.checkChunk(chunks[index]);
        if ([ "IDAT", "JDAT", "JDAA" ].includes(type)) {
            let end = index + 1, size = length;
            for (; end < chunks.length && chunks[end].type === type; end++) {
                this.checkChunk(chunks[end]);
                size += chunks[end].length;
            }
            node.add(label, size + " bytes" + (end - index > 1 ? " in " + (end - index) + " chunks" : ""));
            return end;
        }
        const child = node.add(label, length + " bytes");
        try {
            if (length > 0) {
                if (MNG_CHUNK_NAMES[type]) {
                    this.describeChunk(child, chunks[index]);
                } else {
                    pngAddChunk(child, type, reader, offset, length, state);
                }
            }
        } catch (e) {
            reader.addWarning("Error while reading MNG chunk " + type + ": " + e);
        }
        return index + 1;
    }

    checkChunk({ type, offset, length, isTruncated }) {
        const { reader } = this;
        this.checkSize -= length;
        if (!isTruncated && this.checkSize >= 0 && crc32(reader.bytesAt(offset - 4, length + 4)) !== reader.uintBeAt(offset + length)) {
            reader.addWarning("The checksum of the " + type + " chunk is incorrect, so the file is probably damaged.");
        }
    }

    describeChunk(node, chunk) {
        const { reader } = this, { type, offset, length } = chunk;
        let position = offset;
        const end = offset + length;
        // Each of these reads the next field. Fields at the end of a chunk can be missing.
        const byte = () => reader.byteAt(position++);
        const ushort = () => reader.ushortBeAt((position += 2) - 2);
        const uint = () => reader.uintBeAt((position += 4) - 4);
        const int = () => reader.intBeAt((position += 4) - 4);
        const has = (size) => position + size <= end;
        const add = (name, size, read, describe) => {
            if (has(size)) {
                const value = read();
                node.add(name, describe ? describe(value) : value);
            }
        };
        const addEnum = (name, names) => add(name, 1, byte, (value) => describeEnum(value, names));
        const addPosition = (name) => add(name, 8, () => int() + ", " + int());
        const addClip = (name) => add(name, 16, () => [ int(), int(), int(), int() ], ([ left, right, top, bottom ]) => "Left " + left + ", right " + right + ", top " + top + ", bottom " + bottom);
        const addRange = () => add("Objects", 4, () => ushort() + " to " + ushort());
        const infinite = (value) => value >= MNG_INFINITE ? "Infinite" : value;
        const text = (start, size) => reader.getStringAt(start, size === undefined ? end - start : size);
        const splitText = (start) => decodeString(reader.bytesAt(start, end - start).map((b) => b || 10)).split("\n").filter((item) => item !== "");

        switch (type) {
            case "MHDR":
                add("Width", 4, uint);
                add("Height", 4, uint);
                add("Ticks per second", 4, uint);
                add("Layers", 4, uint, (value) => value || "Unspecified");
                add("Frames", 4, uint, (value) => value || "Unspecified");
                add("Play time", 4, uint, (value) => value ? value + " ticks" : "Unspecified");
                add("Simplicity profile", 4, uint, (value) => describeFlags(value, MNG_PROFILE_FLAGS));
                break;
            case "LOOP":
                add("Nesting level", 1, byte);
                add("Iterations", 4, uint, infinite);
                addEnum("Termination", MNG_LOOP_NAMES);
                add("Minimum iterations", 4, uint);
                add("Maximum iterations", 4, uint, infinite);
                while (has(4)) {
                    add("Signal number", 4, uint);
                }
                break;
            case "ENDL":
                add("Nesting level", 1, byte);
                break;
            case "DEFI":
                add("Object", 2, ushort);
                addEnum("Hidden", MNG_YES_NO);
                addEnum("Can be changed", MNG_YES_NO);
                addPosition("Position");
                addClip("Clipping");
                break;
            case "BASI":
                add("Width", 4, uint);
                add("Height", 4, uint);
                add("Bits per sample", 1, byte);
                addEnum("Color type", PNG_COLOR_TYPES);
                addEnum("Compression method", [ "Deflate" ]);
                addEnum("Filter method", { 0: "Adaptive", 64: "Adaptive, with differences between colors" });
                addEnum("Interlacing", [ "None", "Adam7" ]);
                add("Color", 6, () => ushort() + ", " + ushort() + ", " + ushort());
                add("Alpha", 2, ushort);
                addEnum("Viewable", MNG_YES_NO);
                break;
            case "CLON":
                add("Source object", 2, ushort);
                add("New object", 2, ushort);
                addEnum("Type", [ "Full", "Partial, with the same image", "Rename" ]);
                addEnum("Hidden", MNG_YES_NO);
                addEnum("Can be changed", [ "Same as the source", "No" ]);
                addEnum("Position type", [ "Absolute", "Relative" ]);
                addPosition("Position");
                break;
            case "PAST": {
                add("Destination object", 2, ushort);
                addEnum("Target type", [ "Absolute", "Relative to the previous target of the object", "Relative to the previous target" ]);
                addPosition("Target");
                const parent = node;
                const origins = [ "Object", "Target" ];
                addLimited(parent, Math.floor((end - position) / 30), () => {
                    node = parent.add("Source object", ushort());
                    addEnum("Composition", [ "Over", "Replace", "Under" ]);
                    addEnum("Orientation", { 0: "Unchanged", 2: "Rotated by 180 degrees", 4: "Flipped horizontally", 6: "Flipped vertically", 8: "Tiled" });
                    addEnum("Origin of the position", origins);
                    addPosition("Position");
                    addEnum("Origin of the clipping", origins);
                    addClip("Clipping");
                });
                break;
            }
            case "DISC":
                node.add("Objects", Array.from({ length: Math.min(length >> 1, 1000) }, ushort).join(", "));
                break;
            case "BACK":
                add("Color", 6, () => ushort() + ", " + ushort() + ", " + ushort());
                addEnum("Mandatory", [ "No", "Color", "Image", "Color and image" ]);
                add("Image object", 2, ushort);
                addEnum("Tiled", MNG_YES_NO);
                break;
            case "FRAM": {
                const framing = mngReadFraming(reader, chunk);
                node.add("Mode", describeEnum(framing.mode, MNG_FRAMING_NAMES));
                if (framing.name) {
                    node.add("Name", framing.name);
                }
                if (framing.delayChange) {
                    node.add("Change delay", describeEnum(framing.delayChange, MNG_CHANGE_NAMES));
                    node.add("Delay", infinite(framing.delay) + (framing.delay < MNG_INFINITE ? " ticks" : ""));
                }
                if (framing.timeoutChange) {
                    node.add("Change timeout", describeEnum(framing.timeoutChange, MNG_TIMEOUT_NAMES));
                    node.add("Timeout", infinite(framing.timeout) + (framing.timeout < MNG_INFINITE ? " ticks" : ""));
                }
                if (framing.clipChange) {
                    const [ left, right, top, bottom ] = framing.clip;
                    node.add("Change clipping", describeEnum(framing.clipChange, MNG_CHANGE_NAMES));
                    node.add(framing.isClipRelative ? "Relative clipping" : "Clipping", "Left " + left + ", right " + right + ", top " + top + ", bottom " + bottom);
                }
                if (framing.syncChange) {
                    node.add("Change synchronization", describeEnum(framing.syncChange, MNG_CHANGE_NAMES));
                    node.add("Synchronization numbers", framing.syncIds.slice(0, 100).join(", ") || "None");
                }
                break;
            }
            case "MOVE": case "CLIP":
                addRange();
                addEnum("Type", [ "Absolute", "Relative" ]);
                if (type === "MOVE") {
                    addPosition("Position");
                } else {
                    addClip("Clipping");
                }
                break;
            case "SHOW":
                if (length < 4) {
                    add("Object", 2, ushort);
                } else {
                    addRange();
                }
                addEnum("Mode", MNG_SHOW_NAMES);
                break;
            case "TERM":
                addEnum("Action", MNG_END_NAMES);
                addEnum("Action after the repetitions", MNG_END_NAMES);
                add("Delay", 4, uint, (value) => value + " ticks");
                add("Repetitions", 4, uint, infinite);
                break;
            case "SAVE":
                this.describeSave(node, chunk);
                break;
            case "SEEK":
                node.add("Name", text(offset));
                break;
            case "eXPI":
                add("Object", 2, ushort);
                node.add("Name", text(position));
                break;
            case "fPRI":
                addEnum("Type", [ "Absolute", "Relative" ]);
                add("Priority", 1, byte);
                break;
            case "nEED":
                node.add("Keywords", splitText(offset).join(", "));
                break;
            case "pHYg":
                pngAddChunk(node, "pHYs", reader, offset, length, {});
                break;
            case "MAGN": {
                if (length < 2) {
                    break;
                }
                const magnification = mngReadMagnification(reader, chunk), { left, right, top, bottom } = magnification;
                node.add("Objects", magnification.first + " to " + magnification.last);
                node.add("Horizontal method", describeEnum(magnification.methodX, MNG_MAGNIFY_NAMES));
                node.add("Vertical method", describeEnum(magnification.methodY, MNG_MAGNIFY_NAMES));
                node.add("Horizontal factor", magnification.middleX);
                node.add("Vertical factor", magnification.middleY);
                node.add("Factors at the edges", "Left " + left + ", right " + right + ", top " + top + ", bottom " + bottom);
                break;
            }
            case "evNT":
                this.describeEvents(node, chunk);
                break;
            case "JHDR":
                add("Width", 4, uint);
                add("Height", 4, uint);
                addEnum("Color type", MNG_COLOR_TYPES);
                addEnum("Bits per sample", { 8: "8 bits", 12: "12 bits", 20: "Two images with 8 and 12 bits" });
                addEnum("Compression method", { 8: "JPEG" });
                addEnum("Interlacing", { 0: "Sequential", 8: "Progressive" });
                add("Bits per alpha sample", 1, byte);
                addEnum("Compression of alpha", { 0: "Deflate", 8: "JPEG" });
                addEnum("Filter method of alpha", [ "Adaptive" ]);
                addEnum("Interlacing of alpha", [ "None", "Adam7" ]);
                break;
            case "DHDR":
                add("Object", 2, ushort);
                addEnum("Image type", [ "Unspecified", "PNG", "JNG" ]);
                addEnum("Change", MNG_DELTA_NAMES);
                add("Size", 8, () => uint() + " × " + uint());
                addPosition("Position");
                break;
            case "PROM":
                addEnum("New color type", MNG_COLOR_TYPES);
                add("New bits per sample", 1, byte);
                addEnum("Fill method", [ "Repeat bits", "Zeros" ]);
                break;
            case "PPLT": {
                const kind = byte(), size = [ 3, 3, 1, 1, 4, 4 ][kind] || 4;
                node.add("Type", describeEnum(kind, [ "Replace colors", "Add to colors", "Replace alpha", "Add to alpha", "Replace colors and alpha", "Add to colors and alpha" ]));
                while (has(2)) {
                    const first = byte(), last = byte();
                    node.add("Entries", first + " to " + last);
                    position += Math.max(0, last - first + 1) * size;
                }
                break;
            }
            case "DROP":
                node.add("Chunks", text(offset).match(/.{1,4}/g).join(", "));
                break;
            case "DBYK":
                node.add("Chunk", text(offset, 4));
                position += 4;
                addEnum("Condition", [ "Only the ones with the keywords", "All but the ones with the keywords" ]);
                node.add("Keywords", splitText(position).join(", "));
                break;
            case "ORDR":
                addLimited(node, Math.floor(length / 5), (i) => {
                    node.add(text(offset + i * 5, 4), describeEnum(reader.byteAt(offset + i * 5 + 4), [ "Anywhere", "After IDAT", "Before IDAT", "Before IDAT, but not before PLTE", "Before IDAT, but not after PLTE" ]));
                });
                break;
        }
    }

    // An index of the segments that follow
    describeSave(node, { offset, length }) {
        const { reader } = this, end = offset + length, offsetSize = reader.byteAt(offset);
        node.add("Size of offsets", offsetSize + " bytes");
        const readOffset = (position) => offsetSize === 8 ? reader.ulongBeAt(position) : reader.uintBeAt(position);
        for (let position = offset + 1, count = 0; position < end && count < 1000; count++) {
            const type = reader.byteAt(position++), details = [];
            if (type <= 1) {
                details.push("offset " + readOffset(position));
                position += offsetSize;
            }
            if (type === 0) {
                details.push("time " + readOffset(position), "layer " + reader.uintBeAt(position + offsetSize), "frame " + reader.uintBeAt(position + offsetSize + 4));
                position += offsetSize + 8;
            }
            const name = reader.getStringAt(position, end - position);
            position += name.length + 1;
            node.add([ "Segment", "Segment", "Subframe", "Exported image" ][type] || "Unknown", [ name ].concat(details).filter((item) => item !== "").join(", "));
        }
    }

    // Segments to jump to when the user does something
    describeEvents(node, { offset, length }) {
        const { reader } = this, end = offset + length;
        for (let position = offset, count = 0; position + 2 <= end && count < 1000; count++) {
            const event = reader.byteAt(position), maskType = reader.byteAt(position + 1), start = position + 2;
            const child = node.add(describeEnum(event, MNG_EVENT_NAMES));
            const maskSize = MNG_EVENT_MASK_SIZES[maskType] || 0, hasBox = maskSize >= 16;
            if (hasBox) {
                child.add("Area", [ "Left ", "right ", "top ", "bottom " ].map((name, i) => name + reader.intBeAt(start + i * 4)).join(", "));
            }
            if (maskSize % 16 > 0) {
                child.add("Object", reader.ushortBeAt(start + (hasBox ? 16 : 0)));
            }
            if (maskSize % 16 === 3) {
                child.add("Palette index", reader.byteAt(start + (hasBox ? 18 : 2)));
            }
            const name = reader.getStringAt(start + maskSize, end - start - maskSize);
            child.add("Segment", name);
            position = start + maskSize + name.length + 1;
        }
    }
}
