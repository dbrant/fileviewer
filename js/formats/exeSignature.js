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

// Digital signatures of Windows executables (Authenticode). These are in the PKCS #7 format, which is made of
// ASN.1 values. This describes them, but doesn't check whether they are valid.

const EXE_OIDS = {
    "1.2.840.113549.1.1.1": "RSA", "1.2.840.113549.1.1.4": "MD5 with RSA", "1.2.840.113549.1.1.5": "SHA-1 with RSA", "1.2.840.113549.1.1.10": "RSA-PSS", "1.2.840.113549.1.1.11": "SHA-256 with RSA", "1.2.840.113549.1.1.12": "SHA-384 with RSA",
    "1.2.840.113549.1.1.13": "SHA-512 with RSA", "1.2.840.113549.2.5": "MD5", "1.3.14.3.2.26": "SHA-1", "1.3.14.3.2.29": "SHA-1 with RSA", "2.16.840.1.101.3.4.2.1": "SHA-256", "2.16.840.1.101.3.4.2.2": "SHA-384", "2.16.840.1.101.3.4.2.3": "SHA-512",
    "1.2.840.10045.2.1": "Elliptic curve", "1.2.840.10045.4.3.2": "SHA-256 with ECDSA", "1.2.840.10045.4.3.3": "SHA-384 with ECDSA", "1.2.840.10045.4.3.4": "SHA-512 with ECDSA", "1.2.840.10040.4.1": "DSA", "1.2.840.10040.4.3": "SHA-1 with DSA"
};
const EXE_NAME_PARTS = {
    "2.5.4.3": "CN", "2.5.4.5": "Serial number", "2.5.4.6": "C", "2.5.4.7": "L", "2.5.4.8": "S", "2.5.4.9": "Street", "2.5.4.10": "O", "2.5.4.11": "OU", "2.5.4.15": "Category", "2.5.4.17": "Postal code", "1.2.840.113549.1.9.1": "E-mail"
};
const EXE_MAX_ASN_DEPTH = 40;

class ExeAsnValue {

    constructor(bytes, tag, start, dataStart, end) {
        Object.assign(this, { bytes, tag, start, dataStart, end });
        this.children = [];
    }

    // Returns the value that is found by following the given positions.
    get(...path) {
        return path.reduce((value, index) => {
            if (!value.children[index]) {
                throw new Error("A part of it is missing.");
            }
            return value.children[index];
        }, this);
    }
}

// Reads a value along with the ones inside it.
function exeReadAsn(bytes, start, limit, depth) {
    let position = start + 2;
    const tag = bytes[start], isConstructed = (tag & 0x20) !== 0;
    let length = bytes[start + 1];
    if (length > 0x84 || (tag & 0x1F) === 0x1F || depth > EXE_MAX_ASN_DEPTH) {
        throw new Error("This kind of ASN.1 value isn't supported.");
    }
    const isIndefinite = length === 0x80;
    if (length > 0x80) {
        const count = length - 0x80;
        length = 0;
        for (let i = 0; i < count; i++) {
            length = length * 256 + bytes[position++];
        }
    }
    if (!(isIndefinite || position + length <= limit)) {
        throw new RangeError("Unexpected end of data.");
    }
    const value = new ExeAsnValue(bytes, tag, start, position, isIndefinite ? limit : position + length);
    if (isConstructed) {
        while (position < value.end) {
            if (isIndefinite && bytes[position] === 0 && bytes[position + 1] === 0) {
                value.end = position + 2;
                break;
            }
            const child = exeReadAsn(bytes, position, value.end, depth + 1);
            value.children.push(child);
            position = child.end;
        }
    }
    return value;
}

function exeAsnData(value) {
    return value.bytes.subarray(value.dataStart, value.end);
}

function exeAsnOid(value) {
    const parts = [];
    let number = 0;
    for (const byte of exeAsnData(value)) {
        number = number * 128 + (byte & 0x7F);
        if (byte < 0x80) {
            parts.push(number);
            number = 0;
        }
    }
    if (parts.length === 0) {
        return "Unknown";
    }
    const first = Math.min(2, Math.floor(parts[0] / 40));
    return [ first, parts[0] - first * 40, ...parts.slice(1) ].join(".");
}

function exeAsnText(value) {
    // UTF-16 text is big-endian here.
    return decodeString(exeAsnData(value), { 0x1E: "utf-16be", 0x80: "utf-16be", 0x0C: "utf-8" }[value.tag] || "windows-1252");
}

function exeAsnTime(value) {
    const text = exeAsnText(value), match = /^\d{12}(\d\d)?/.exec(value.tag === 0x17 ? (parseInt(text.substring(0, 2), 10) < 50 ? "20" : "19") + text : text);
    if (!match) {
        return text;
    }
    const digits = match[0];
    return digits.substring(0, 4) + "-" + digits.substring(4, 6) + "-" + digits.substring(6, 8) + " " + digits.substring(8, 10) + ":" + digits.substring(10, 12) + ":" + (digits.substring(12, 14) || "00") + " UTC";
}

function exeAsnHex(value) {
    return Array.from(exeAsnData(value), (byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join("");
}

// Returns the name of a person or company, with all of its parts.
function exeAsnName(value) {
    const parts = value.children.flatMap((set) => set.children).map((part) => ({ type: exeAsnOid(part.get(0)), text: exeAsnText(part.get(1)) }));
    const common = [ "2.5.4.3", "2.5.4.10", "2.5.4.11" ].map((type) => parts.find((part) => part.type === type)).find((part) => part);
    return { short: common ? common.text : "Unknown", full: parts.map(({ type, text }) => (EXE_NAME_PARTS[type] || type) + "=" + text).join(", ") };
}

function exeReadCertificate(value) {
    // The version is optional.
    const fields = value.get(0), first = fields.get(0).tag === 0xA0 ? 1 : 0, key = fields.get(first + 5);
    return { serial: exeAsnHex(fields.get(first)), issuer: exeAsnName(fields.get(first + 2)), from: exeAsnTime(fields.get(first + 3, 0)), to: exeAsnTime(fields.get(first + 3, 1)), subject: exeAsnName(fields.get(first + 4)),
        algorithm: exeAsnOid(value.get(1, 0)), keyType: exeAsnOid(key.get(0, 0)), keyValue: key.get(1) };
}

function exeAddCertificate(node, certificate) {
    const child = node.add(certificate.subject.short);
    child.add("Issued to", certificate.subject.full);
    child.add("Issued by", certificate.issuer.full);
    child.add("Serial number", certificate.serial);
    child.add("Valid from", certificate.from);
    child.add("Valid until", certificate.to);
    child.add("Signature algorithm", EXE_OIDS[certificate.algorithm] || certificate.algorithm);
    let size = "";
    if (certificate.keyType === "1.2.840.113549.1.1.1") {
        // The key consists of a modulus, which can have a zero in front, and an exponent.
        const bytes = certificate.keyValue.bytes, modulus = exeAsnData(exeReadAsn(bytes, certificate.keyValue.dataStart + 1, certificate.keyValue.end, 0).get(0));
        size = ", " + (modulus.length - (modulus[0] === 0 ? 1 : 0)) * 8 + " bits";
    }
    child.add("Key", (EXE_OIDS[certificate.keyType] || certificate.keyType) + size);
}

// Finds the first value with a certain type inside another one.
function exeFindAsn(value, tag) {
    if (value.tag === tag) {
        return value;
    }
    for (const child of value.children) {
        const result = exeFindAsn(child, tag);
        if (result) {
            return result;
        }
    }
    return null;
}

// Adds a signature, and returns the name of the signer. A signature can have more of them inside.
function exeAddSignature(parent, bytes, depth) {
    const root = exeReadAsn(bytes, 0, bytes.length, 0);
    if (root.children.length < 2 || exeAsnOid(root.children[0]) !== "1.2.840.113549.1.7.2") {
        throw new Error("The signature isn't in the PKCS #7 format.");
    }
    const signed = root.get(1, 0), content = signed.get(2), rest = signed.children.slice(3);
    const certificates = rest.filter(({ tag }) => tag === 0xA0).flatMap(({ children }) => children).filter(({ tag }) => tag === 0x30).map(exeReadCertificate);
    const signers = signed.get(signed.children.length - 1).children;
    const node = parent.add("Signature");
    let result = "";
    // The hash of the program is in a structure that comes with the type of the content.
    const digest = content.children[1] ? exeFindAsn(content.children[1], 0x04) : null;
    for (const signer of signers) {
        // The certificate is given by its issuer and serial number, or by an identifier. It can be missing.
        const hasIssuer = signer.get(1).tag === 0x30, serial = hasIssuer ? exeAsnHex(signer.get(1, 1)) : "", algorithm = exeAsnOid(signer.get(2, 0));
        const certificate = certificates.find((item) => item.serial === serial);
        const name = certificate ? certificate.subject.short : hasIssuer ? "Unknown (with a certificate issued by " + exeAsnName(signer.get(1, 0)).short + ")" : "Unknown";
        result = result || name;
        const algorithmName = EXE_OIDS[algorithm] || algorithm;
        node.value = name + ", " + algorithmName;
        node.add("Signed by", certificate ? certificate.subject.full : name);
        node.add("Hash algorithm", algorithmName);
        for (const attribute of signer.children.filter(({ tag }) => tag === 0xA0 || tag === 0xA1).flatMap(({ children }) => children)) {
            exeAddSignerAttribute(node, attribute, depth);
        }
    }
    if (digest && exeAsnOid(content.get(0)) === "1.3.6.1.4.1.311.2.1.4") {
        node.add("Hash of the program", exeAsnHex(digest));
    }
    const list = node.add("Certificates", certificates.length);
    certificates.forEach((certificate) => exeAddCertificate(list, certificate));
    return result;
}

function exeAddSignerAttribute(node, attribute, depth) {
    const type = exeAsnOid(attribute.get(0)), value = attribute.children[1] && attribute.children[1].children[0];
    if (!value) {
        return;
    }
    if (type === "1.2.840.113549.1.9.5") {
        node.add("Time according to the signer", exeAsnTime(value));
    } else if (type === "1.3.6.1.4.1.311.2.1.12") {
        // The name and website of the program
        for (const child of value.children) {
            const inner = child.children[0];
            if (inner && child.tag === 0xA0) {
                node.add("Name of the program", exeAsnText(inner));
            } else if (inner && inner.tag === 0x80) {
                node.add("Website", decodeString(exeAsnData(inner)));
            }
        }
    } else if (type === "1.2.840.113549.1.9.6") {
        // The older kind of time stamp, which is the signature of another signer
        const time = value.children.filter(({ tag }) => tag === 0xA0).flatMap(({ children }) => children).find((item) => exeAsnOid(item.get(0)) === "1.2.840.113549.1.9.5");
        const stamp = node.add("Time stamp", time ? exeAsnTime(time.get(1, 0)) : "Unknown");
        stamp.add("Issued by", exeAsnName(value.get(1, 0)).full);
    } else if (type === "1.3.6.1.4.1.311.3.3.1") {
        // The newer kind, which is a signature of its own. Its content has the time.
        const content = value.get(1, 0, 2), data = content.children[1] && exeFindAsn(content.children[1], 0x04);
        const info = data && exeReadAsn(data.bytes, data.dataStart, data.end, 0), time = info && info.children.find(({ tag }) => tag === 0x18);
        const stamp = node.add("Time stamp", time ? exeAsnTime(time) : "Unknown");
        exeAddSignature(stamp, value.bytes.subarray(value.start, value.end), depth + 1);
    } else if (type === "1.3.6.1.4.1.311.2.4.1" && depth < 4) {
        attribute.children[1].children.forEach((child) => exeAddSignature(node, child.bytes.subarray(child.start, child.end), depth + 1));
    }
}
