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
    const reader = new DataReader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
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
