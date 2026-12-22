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

// Types of metadata that can be embedded in many different formats: XMP, ICC profiles, IPTC,
// and images. Each function adds to a node of the structure tree.

// Adds a picture along with its own structure. Returns the picture as a Blob, or null if it's
// not in a format that is supported here.
function addEmbeddedImage(node, name, reader, offset, length) {
    const image = reader.subReader(offset, length);
    let type = null, parse = null;
    if (image.matches(0, [ 0xFF, 0xD8, 0xFF ])) {
        type = "image/jpeg";
        parse = parseJpg;
    } else if (image.matches(0, [ 0x89, 0x50, 0x4E, 0x47 ])) {
        type = "image/png";
        parse = parsePng;
    } else if (image.matches(0, "GIF8")) {
        type = "image/gif";
    } else if (image.matches(0, "BM")) {
        type = "image/bmp";
    } else if (image.matches(0, "RIFF") && image.matches(8, "WEBP")) {
        type = "image/webp";
    } else {
        node.add(name, image.length() + " bytes, in an unknown format");
        return null;
    }
    const blob = image.blobAt(0, image.length(), type);
    const child = node.add(name, new ResultImage(blob));
    // Embedded images can themselves have embedded images, so guard against endless nesting.
    image.depth = (reader.depth || 0) + 1;
    if (parse && image.depth < 6) {
        child.addResult(parse(image));
    }
    return blob;
}

/*
 Collects the JPEG images that a camera raw file contains, and finds the one that is best for
 displaying the picture.
 */
class PreviewFinder {

    constructor(reader) {
        this.reader = reader;
        this.candidates = [];
        // How the picture is oriented, as a value of the TIFF tag, or 0 if the file doesn't say
        this.orientation = 0;
    }

    // Adds an image to the tree and to the candidates, if it's a JPEG image. Some cameras get the
    // first byte wrong, which is accepted if canRepair is true. Returns whether it was added.
    addImage(node, name, position, length, canRepair) {
        const { reader } = this;
        if (!(position > 0 && position + 4 <= reader.length()) || !reader.matches(position + 1, [ 0xD8, 0xFF ])) {
            return false;
        }
        let image = reader.subReader(position, length > 0 ? Math.min(length, reader.length() - position) : reader.length() - position);
        if (image.byteAt(0) !== 0xFF) {
            if (!canRepair) {
                return false;
            }
            const bytes = image.bytesAt(0, image.length()).slice();
            bytes[0] = 0xFF;
            image = new DataReader(bytes);
        }
        image.depth = reader.depth;
        addEmbeddedImage(node, name, image, 0, image.length());
        this.addCandidate(image);
        return true;
    }

    addCandidate(image) {
        const header = this.readJpegHeader(image);
        if (header) {
            this.candidates.push(Object.assign(header, { image }));
        }
    }

    // Returns the size and orientation of a JPEG image, or null if it's not of a kind that
    // browsers can display. Some raw files use lossless JPEG for the data from the sensor.
    readJpegHeader(image) {
        const length = image.length();
        const result = { orientation: 0, exifStart: 0, exifEnd: 0 };
        let position = 2;
        while (position + 4 <= length) {
            const marker = image.byteAt(position + 1);
            // Decoders skip any unexpected data between segments.
            if (image.byteAt(position) !== 0xFF || marker === 0xFF || marker === 0) {
                position++;
                continue;
            }
            const size = image.ushortBeAt(position + 2), end = position + 2 + size;
            if (marker === 0xDA || marker === 0xD9 || size < 2 || end > length) {
                return null;
            }
            if (marker === 0xE1 && !result.exifEnd && image.matches(position + 4, "Exif\0\0")) {
                result.exifStart = position;
                result.exifEnd = end;
                try {
                    const tiff = new TiffStructure(image, { origin: position + 10 });
                    const directory = tiff.readDirectory(tiff.firstDirectory);
                    result.orientation = directory ? tiff.getNumber(directory, 274, 0) : 0;
                } catch (e) {
                    // The orientation remains unknown.
                }
            } else if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
                result.height = image.ushortBeAt(position + 5);
                result.width = image.ushortBeAt(position + 7);
                const isDisplayable = marker <= 0xC2 && image.byteAt(position + 4) === 8 && [ 1, 3 ].includes(image.byteAt(position + 9));
                return isDisplayable && result.width > 0 && result.height > 0 ? result : null;
            }
            position = end;
        }
        return null;
    }

    // Returns the largest image as a Blob, or null if there is none. It's made to have the
    // orientation that the raw file gives, which takes precedence over the image's own.
    getBlob() {
        const best = this.candidates.reduce((a, b) => !a || b.width * b.height > a.width * a.height ? b : a, null);
        if (!best) {
            return null;
        }
        const { image, exifStart, exifEnd } = best;
        const orientation = this.orientation >= 1 && this.orientation <= 8 ? this.orientation : best.orientation;
        if (orientation === best.orientation || (orientation <= 1 && best.orientation <= 1)) {
            return image.blobAt(0, image.length(), "image/jpeg");
        }
        const exif = new Uint8Array([
            0xFF, 0xD8, 0xFF, 0xE1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
            0x4D, 0x4D, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0
        ]);
        const parts = exifEnd ? [ exif, image.blobAt(2, exifStart - 2), image.blobAt(exifEnd, image.length() - exifEnd) ] : [ exif, image.blobAt(2, image.length() - 2) ];
        return new Blob(parts, { type: "image/jpeg" });
    }
}

// Adds a picture that was decoded into pixels. It's encoded as a BMP for display, since that's
// the only format that can be written without waiting.
function addDecodedImage(node, name, imageData) {
    const { width, height, data } = imageData;
    const headerSize = 14 + 108;
    const view = new DataView(new ArrayBuffer(headerSize + width * height * 4));
    view.setUint16(0, 0x424D);
    view.setUint32(2, view.byteLength, true);
    view.setUint32(10, headerSize, true);
    view.setUint32(14, 108, true);
    view.setInt32(18, width, true);
    view.setInt32(22, -height, true);
    view.setUint16(26, 1, true);
    view.setUint16(28, 32, true);
    view.setUint32(30, 3, true);
    view.setUint32(34, width * height * 4, true);
    [ 0xFF, 0xFF00, 0xFF0000, 0xFF000000 ].forEach((mask, i) => view.setUint32(54 + i * 4, mask, true));
    view.setUint32(70, 0x73524742, true);
    new Uint8Array(view.buffer, headerSize).set(data);
    return node.add(name, new ResultImage(new Blob([ view.buffer ], { type: "image/bmp" })));
}


function addXmp(node, bytes) {
    const text = decodeString(bytes, bytes[0] === 0xFE && bytes[1] === 0xFF ? "utf-16be" : bytes[0] === 0xFF && bytes[1] === 0xFE ? "utf-16le" : "utf-8");
    const xmp = node.add("XMP metadata", bytes.length + " bytes");
    const start = text.indexOf("<"), end = text.lastIndexOf(">");
    const xml = new DOMParser().parseFromString(text.substring(start, end + 1), "application/xml");
    const rdf = xml.getElementsByTagNameNS("http://www.w3.org/1999/02/22-rdf-syntax-ns#", "RDF")[0];
    if (!rdf || xml.getElementsByTagName("parsererror").length > 0) {
        xmp.add("Text", text);
        return;
    }

    const isRdf = (item) => item.prefix === "rdf" || item.prefix === "xmlns" || item.prefix === "xml" || item.name === "xmlns";
    const addAttributes = (parent, element) => {
        for (const attribute of element.attributes) {
            if (!isRdf(attribute)) {
                parent.add(attribute.name, attribute.value);
            }
        }
    };
    const addProperty = (parent, element) => {
        // The layers of RDF elements around lists and structures are of no interest.
        let children = Array.from(element.children);
        while (children.length === 1 && /^rdf:(Seq|Bag|Alt|Description)$/.test(children[0].nodeName)) {
            element = children[0];
            children = Array.from(element.children);
        }
        const resource = element.getAttribute("rdf:resource");
        const isSimple = children.length === 0;
        const child = parent.add(parent.lastName || element.nodeName, isSimple ? (element.textContent.trim() || resource || "") : "");
        return { child, element, children };
    };
    const addAll = (parent, element, depth) => {
        addAttributes(parent, element);
        for (const property of element.children) {
            const name = property.nodeName === "rdf:li" ? "Item" : property.nodeName;
            const { child, element: inner, children } = addProperty(parent, property);
            child.key = name;
            if (depth < 16) {
                if (children.length === 0) {
                    addAttributes(child, inner);
                } else if (children.every((item) => item.nodeName === "rdf:li" && item.children.length === 0 && item.textContent.trim() !== "")) {
                    child.value = children.map((item) => item.textContent.trim()).join("; ");
                } else {
                    addAll(child, inner, depth + 1);
                }
            }
        }
    };
    for (const description of rdf.children) {
        addAll(xmp, description, 0);
    }
}


const ICC_CLASS_NAMES = {
    "scnr": "Input device", "mntr": "Display device", "prtr": "Output device", "link": "Device link", "spac": "Color space", "abst": "Abstract", "nmcl": "Named color"
};

const ICC_INTENT_NAMES = [ "Perceptual", "Relative colorimetric", "Saturation", "Absolute colorimetric" ];

function addIccProfile(node, bytes) {
    const profile = node.add("ICC profile", bytes.length + " bytes");
    if (bytes.length < 132) {
        return;
    }
    const reader = new DataReader(bytes);
    const text = (offset) => reader.getAsciiStringAt(offset, 4).trim();
    const date = [ 0, 2, 4, 6, 8, 10 ].map((i) => String(reader.ushortBeAt(24 + i)).padStart(2, "0"));
    profile.add("Version", reader.byteAt(8) + "." + (reader.byteAt(9) >> 4) + "." + (reader.byteAt(9) & 0xF));
    profile.add("Class", describeEnum(text(12), ICC_CLASS_NAMES));
    profile.add("Color space", text(16));
    profile.add("Connection space", text(20));
    profile.add("Created", date.slice(0, 3).join("-") + " " + date.slice(3).join(":"));
    profile.add("Rendering intent", describeEnum(reader.uintBeAt(64), ICC_INTENT_NAMES));

    const describe = (offset, size) => {
        const type = text(offset);
        if (type === "desc") {
            return reader.getStringAt(offset + 12, reader.uintBeAt(offset + 8));
        } else if (type === "text") {
            return reader.getStringAt(offset + 8, size - 8);
        } else if (type === "mluc" && reader.uintBeAt(offset + 8) > 0) {
            return reader.getStringAt(offset + reader.uintBeAt(offset + 24), reader.uintBeAt(offset + 20), "utf-16be");
        } else if (type === "XYZ") {
            return [ 8, 12, 16 ].map((i) => formatNumber(reader.intBeAt(offset + i) / 65536)).join(", ");
        }
        return type + ", " + size + " bytes";
    };
    const names = { "desc": "Description", "cprt": "Copyright", "dmnd": "Device manufacturer", "dmdd": "Device model", "wtpt": "White point", "bkpt": "Black point",
        "rXYZ": "Red primary", "gXYZ": "Green primary", "bXYZ": "Blue primary", "rTRC": "Red curve", "gTRC": "Green curve", "bTRC": "Blue curve" };
    const count = reader.uintBeAt(128);
    addLimited(profile, count, (i) => {
        const entry = 132 + i * 12;
        if (entry + 12 > reader.length()) {
            return false;
        }
        const signature = text(entry), offset = reader.uintBeAt(entry + 4), size = reader.uintBeAt(entry + 8);
        profile.add(names[signature] || signature, offset + size <= reader.length() && size >= 20 ? describe(offset, size) : size + " bytes");
    }, 100);
}


const IPTC_NAMES = {
    0: "Record version", 3: "Object type", 5: "Object name", 7: "Edit status", 10: "Urgency", 12: "Subject", 15: "Category", 20: "Supplemental category",
    22: "Fixture identifier", 25: "Keyword", 26: "Location code", 27: "Location name", 30: "Release date", 35: "Release time", 37: "Expiration date",
    40: "Special instructions", 55: "Date created", 60: "Time created", 62: "Digital creation date", 63: "Digital creation time", 65: "Originating program",
    70: "Program version", 80: "Byline", 85: "Byline title", 90: "City", 92: "Sublocation", 95: "Province or state", 100: "Country code", 101: "Country",
    103: "Original transmission reference", 105: "Headline", 110: "Credit", 115: "Source", 116: "Copyright notice", 118: "Contact", 120: "Caption",
    122: "Caption writer", 130: "Image type", 131: "Image orientation", 135: "Language identifier"
};

function addIptc(node, bytes) {
    let encoding = "windows-1252";
    for (let p = 0; p + 5 <= bytes.length && bytes[p] === 0x1C;) {
        const record = bytes[p + 1], dataset = bytes[p + 2];
        let length = (bytes[p + 3] << 8) | bytes[p + 4];
        p += 5;
        if (length & 0x8000) {
            // The lower bits are the number of bytes that the actual length takes up.
            let extended = 0;
            for (let i = 0; i < (length & 0x7FFF) && i < 4; i++) {
                extended = extended * 256 + bytes[p + i];
            }
            p += length & 0x7FFF;
            length = extended;
        }
        const value = bytes.subarray(p, p + length);
        p += length;
        if (record === 1 && dataset === 90) {
            // The escape sequence for UTF-8
            encoding = value[0] === 0x1B && value[1] === 0x25 && value[2] === 0x47 ? "utf-8" : encoding;
        }
        const name = record === 2 && IPTC_NAMES[dataset] || "Record " + record + ", dataset " + dataset;
        const isText = value.every((b) => b >= 0x20 || b === 9 || b === 10 || b === 13);
        node.add(name, isText ? decodeString(value, encoding) : formatHexBytes(value));
    }
}
