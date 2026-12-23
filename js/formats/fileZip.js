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

const ZIP_METHODS = {
    0: "Stored", 1: "Shrunk", 2: "Reduced, factor 1", 3: "Reduced, factor 2", 4: "Reduced, factor 3", 5: "Reduced, factor 4", 6: "Imploded", 8: "Deflate",
    9: "Deflate64", 10: "PKWARE DCL implode", 12: "bzip2", 14: "LZMA", 16: "IBM z/OS CMPSC", 18: "IBM Terse", 19: "IBM LZ77", 20: "Zstandard (old)",
    93: "Zstandard", 94: "MP3", 95: "XZ", 96: "JPEG", 97: "WavPack", 98: "PPMd", 99: "AES encryption"
};

const ZIP_SYSTEMS = {
    0: "MS-DOS", 1: "Amiga", 2: "OpenVMS", 3: "Unix", 4: "VM/CMS", 5: "Atari ST", 6: "OS/2", 7: "Macintosh", 8: "Z-System", 9: "CP/M", 10: "Windows NTFS",
    11: "MVS", 12: "VSE", 13: "Acorn RISC OS", 14: "VFAT", 15: "Alternate MVS", 16: "BeOS", 17: "Tandem", 18: "OS/400", 19: "macOS"
};

// The upper half of code page 437, which is used for names that aren't in UTF-8
const ZIP_CP437 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\xA0";

// Many formats are really ZIP files. They can be recognized by the names of the files inside.
const ZIP_FILE_TYPES = [
    { type: "Microsoft Word document", extension: "DOCX", files: [ "word/document.xml" ] },
    { type: "Microsoft PowerPoint presentation", extension: "PPTX", files: [ "ppt/presentation.xml" ] },
    { type: "Microsoft Excel spreadsheet", extension: "XLSX", files: [ "xl/workbook.xml" ] },
    { type: "Microsoft Excel binary spreadsheet", extension: "XLSB", files: [ "xl/workbook.bin" ] },
    { type: "Microsoft Visio drawing", extension: "VSDX", files: [ "visio/document.xml" ] },
    { type: "Microsoft XPS document", extension: "XPS", files: [ "FixedDocSeq.fdseq" ] },
    { type: "Microsoft XPS document", extension: "XPS", files: [ "FixedDocumentSequence.fdseq" ] },
    { type: "Windows application package", extension: "APPX", files: [ "AppxManifest.xml" ] },
    { type: "NuGet package", extension: "NUPKG", files: [ /^[^/]+\.nuspec$/ ] },
    { type: "Android application package", extension: "APK", files: [ "AndroidManifest.xml", "resources.arsc" ] },
    { type: "Android application package", extension: "APK", files: [ "AndroidManifest.xml", "classes.dex" ] },
    { type: "Android application bundle", extension: "AAB", files: [ "base/manifest/AndroidManifest.xml" ] },
    { type: "Android library", extension: "AAR", files: [ "AndroidManifest.xml", "classes.jar" ] },
    { type: "iOS application", extension: "IPA", files: [ /^Payload\/[^/]+\.app\// ] },
    { type: "Exported Samsung S-Note file", extension: "SNB", files: [ "snote/snote.xml" ] },
    { type: "CorelDRAW drawing", extension: "CDR", files: [ "content/riffData.cdr" ], show: zipShowCdr },
    { type: "CorelDRAW drawing", extension: "CDR", files: [ "content/root.dat" ], show: zipShowCdr },
    { type: "Serif DrawPlus document", extension: "DPP", files: [ "Root.xml", "summary.xml", "preview.png" ] },
    { type: "Serif PagePlus document", extension: "PPP", files: [ "Root.xml", "summary.xml", "preview.jpg" ] },
    { type: "Google Earth location data", extension: "KMZ", files: [ /^[^/]+\.kml$/ ] },
    { type: "Sketch document", extension: "SKETCH", files: [ "document.json", "meta.json" ] },
    { type: "3D Manufacturing Format model", extension: "3MF", files: [ "3D/3dmodel.model" ] },
    { type: "Java web application", extension: "WAR", files: [ "WEB-INF/web.xml" ] },
    { type: "Java archive", extension: "JAR", files: [ "META-INF/MANIFEST.MF" ] },
    { type: "OpenDocument text", extension: "ODT", mimeType: "opendocument.text" },
    { type: "OpenDocument spreadsheet", extension: "ODS", mimeType: "opendocument.spreadsheet" },
    { type: "OpenDocument presentation", extension: "ODP", mimeType: "opendocument.presentation" },
    { type: "OpenDocument drawing", extension: "ODG", mimeType: "opendocument.graphics" },
    { type: "OpenDocument formula", extension: "ODF", mimeType: "opendocument.formula" },
    { type: "Electronic publication (e-book)", extension: "EPUB", mimeType: "application/epub" },
    { type: "OpenRaster image", extension: "ORA", mimeType: "image/openraster" },
    { type: "Krita image", extension: "KRA", mimeType: "application/x-krita" }
];

// Where some formats keep a picture of the document
const ZIP_PREVIEW_NAMES = /^(docProps\/thumbnail\.(jpe?g|png)|Thumbnails\/thumbnail\.png|preview\.(png|jpe?g)|previews\/(preview|page1|thumbnail)\.(png|bmp|jpe?g)|QuickLook\/Thumbnail\.(png|jpe?g)|mergedimage\.png|Metadata\/thumbnail\.png|metadata\/thumbnails\/page1\.(bmp|png))$/i;

const ZIP_MAX_PREVIEW_SIZE = 1 << 26;
const ZIP_MAX_DRAWING_SIZE = 1 << 28;

function parseZip(reader) {
    const results = new ResultNode("ZIP structure");
    try {
        const zip = new ZipArchive(reader);
        zip.read();
        const { files } = zip;
        const mimeEntry = files.find((file) => file.name === "mimetype" && file.size < 256);
        const mimeType = mimeEntry ? decodeString(zip.extract(mimeEntry) || new Uint8Array(0)).trim() : "";
        const names = files.map((file) => file.name);
        const hasFile = (pattern) => names.some((name) => typeof pattern === "string" ? name === pattern : pattern.test(name));
        const type = ZIP_FILE_TYPES.find((item) => item.files ? item.files.every(hasFile) : mimeType.includes(item.mimeType));
        results.add("File type", type ? type.type : "Standard ZIP file");
        results.add("File extension", type ? type.extension : "ZIP");
        if (type) {
            reader.setFormatDetails({ name: type.extension, description: type.type + "." });
        }
        if (mimeType) {
            results.add("MIME type", mimeType);
        }
        if (zip.comment) {
            results.add("Comment", zip.comment);
        }
        zip.notes.forEach(([ name, value ]) => results.add(name, value));

        const total = files.reduce((sum, file) => sum + file.size, 0);
        const node = results.add("Files", files.length + ", " + total + " bytes when unpacked");
        addLimited(node, files.length, (i) => zipDescribeFile(node, files[i]), 10000);

        if (type && type.show) {
            type.show(zip, results);
        }

        const preview = files.find((file) => ZIP_PREVIEW_NAMES.test(file.name) && file.size < ZIP_MAX_PREVIEW_SIZE);
        const data = preview ? zip.extract(preview) : null;
        if (data) {
            const image = new DataReader(data);
            const blob = addEmbeddedImage(results, "Preview image", image, 0, data.length);
            if (blob) {
                reader.setEmbeddedPreview(blob);
            }
        }
    } catch (e) {
        reader.addWarning("Error while reading ZIP: " + e);
    }
    return results;
}

// Up to version X5, the drawing is a single file, like those of older versions.
function zipShowCdr(zip, results) {
    const { reader } = zip;
    const file = zip.files.find(({ name }) => name === "content/riffData.cdr");
    if (!file) {
        reader.addWarning("Drawings of CorelDRAW X6 and later can't be shown.");
        return;
    }
    const data = file.size <= ZIP_MAX_DRAWING_SIZE ? zip.extract(file) : null;
    if (!data) {
        reader.addWarning("The drawing couldn't be unpacked.");
        return;
    }
    loadFormatScripts("CDR");
    cdrReadZipped(reader, results.add("Drawing"), data);
}

function zipDescribeFile(parent, file) {
    const isDirectory = file.name.endsWith("/");
    const node = parent.add(file.name, isDirectory ? "Directory" : file.size + " bytes");
    if (!isDirectory) {
        node.add("Compressed size", file.compressedSize + " bytes");
        node.add("Compression", describeEnum(file.method, ZIP_METHODS));
        node.add("CRC-32", toHex(file.crc, 8));
    }
    node.add("Modified", file.modified);
    if (file.system !== undefined) {
        node.add("Created on", describeEnum(file.system, ZIP_SYSTEMS));
    }
    node.add("Version needed", formatNumber(file.versionNeeded / 10, 1));
    if (file.flags & 1) {
        node.add("Encrypted", "Yes");
    }
    if (file.mode) {
        node.add("Permissions", (file.mode & 0xFFF).toString(8).padStart(4, "0"));
    }
    if (file.comment) {
        node.add("Comment", file.comment);
    }
    node.add("Offset", file.offset);
}

function zipDecodeText(bytes, isUtf8) {
    return isUtf8 ? new TextDecoder("utf-8").decode(bytes) : Array.from(bytes, (b) => b < 0x80 ? String.fromCharCode(b) : ZIP_CP437[b - 0x80]).join("");
}

class ZipArchive {

    constructor(reader) {
        this.reader = reader;
        this.files = [];
        this.comment = "";
        this.notes = [];
        // Amount of data in front of the archive, such as the program of a self-extracting file
        this.baseOffset = 0;
    }

    read() {
        const end = this.findEnd();
        if (end >= 0) {
            try {
                this.readDirectory(end);
            } catch (e) {
                this.reader.addWarning("The ZIP directory is damaged: " + e);
            }
        } else {
            this.reader.addWarning("The file has no directory, so it's probably truncated.");
        }
        if (this.files.length === 0) {
            this.readLocalHeaders();
        }
    }

    // The end record is followed only by a comment, so search for it from the end of the file.
    findEnd() {
        const { reader } = this;
        const last = reader.length() - 22;
        for (let position = last; position >= Math.max(0, last - 0xFFFF); position--) {
            if (reader.byteAt(position) === 0x50 && reader.matches(position, [ 0x50, 0x4B, 5, 6 ])
                && position + 22 + reader.ushortLeAt(position + 20) <= reader.length()) {
                return position;
            }
        }
        return -1;
    }

    readDirectory(end) {
        const { reader } = this;
        let count = reader.ushortLeAt(end + 10), size = reader.uintLeAt(end + 12), offset = reader.uintLeAt(end + 16);
        let directoryEnd = end;
        this.comment = zipDecodeText(reader.bytesAt(end + 22, reader.ushortLeAt(end + 20)), false);
        if (reader.ushortLeAt(end + 4) > 0) {
            this.notes.push([ "Volume", "This is the last of " + (reader.ushortLeAt(end + 4) + 1) + " volumes" ]);
        }
        // Large archives have another record with 64-bit values.
        if (end >= 20 && reader.matches(end - 20, [ 0x50, 0x4B, 6, 7 ])) {
            let record = reader.ulongLeAt(end - 12);
            if (!reader.matches(record, [ 0x50, 0x4B, 6, 6 ])) {
                record = end - 20 - 56;
            }
            if (reader.matches(record, [ 0x50, 0x4B, 6, 6 ])) {
                count = reader.ulongLeAt(record + 32);
                size = reader.ulongLeAt(record + 40);
                offset = reader.ulongLeAt(record + 48);
                directoryEnd = record;
                this.notes.push([ "Extension", "ZIP64" ]);
            }
        }
        const isEntryAt = (p) => reader.matches(p, [ 0x50, 0x4B, 1, 2 ]);
        if (count > 0 && isEntryAt(directoryEnd - size)) {
            this.baseOffset = directoryEnd - size - offset;
            if (this.baseOffset > 0) {
                this.notes.push([ "Data before the archive", this.baseOffset + " bytes" ]);
            }
        }
        let position = this.baseOffset + offset;
        while (isEntryAt(position)) {
            position = this.readDirectoryEntry(position);
        }
        // The count wraps around in archives with too many files.
        if (this.files.length % 65536 !== count % 65536) {
            reader.addWarning("The ZIP directory is incomplete.");
        }
    }

    readDirectoryEntry(position) {
        const { reader } = this;
        const nameLength = reader.ushortLeAt(position + 28), extraLength = reader.ushortLeAt(position + 30), commentLength = reader.ushortLeAt(position + 32);
        const file = this.readCommonFields(position + 6);
        file.system = reader.byteAt(position + 5);
        file.offset = reader.uintLeAt(position + 42);
        const isUnix = file.system === 3 || file.system === 19;
        file.mode = isUnix ? reader.ushortLeAt(position + 40) : 0;
        const nameStart = position + 46, extraStart = nameStart + nameLength, commentStart = extraStart + extraLength;
        this.readNames(file, nameStart, nameLength, extraLength);
        file.comment = zipDecodeText(reader.bytesAt(commentStart, commentLength), (file.flags & 0x800) !== 0);
        this.files.push(file);
        return commentStart + commentLength;
    }

    // Reads the part that is the same in both kinds of headers.
    readCommonFields(position) {
        const { reader } = this;
        return {
            versionNeeded: reader.byteAt(position),
            flags: reader.ushortLeAt(position + 2),
            method: reader.ushortLeAt(position + 4),
            modified: formatDosDate(reader.ushortLeAt(position + 8), reader.ushortLeAt(position + 6)),
            crc: reader.uintLeAt(position + 10),
            compressedSize: reader.uintLeAt(position + 14),
            size: reader.uintLeAt(position + 18)
        };
    }

    readNames(file, nameStart, nameLength, extraLength) {
        const { reader } = this;
        file.name = zipDecodeText(reader.bytesAt(nameStart, nameLength), (file.flags & 0x800) !== 0);
        const end = nameStart + nameLength + extraLength;
        for (let position = nameStart + nameLength; position + 4 <= end;) {
            const id = reader.ushortLeAt(position), size = reader.ushortLeAt(position + 2);
            let p = position + 4;
            position = p + size;
            if (position > end) {
                break;
            }
            if (id === 1) {
                // Has only those values that didn't fit into the header.
                for (const field of [ "size", "compressedSize", "offset" ]) {
                    if (file[field] === 0xFFFFFFFF && p + 8 <= position) {
                        file[field] = reader.ulongLeAt(p);
                        p += 8;
                    }
                }
            } else if (id === 0x5455 && size >= 5 && reader.byteAt(p) & 1) {
                file.modified = formatDate(reader.intLeAt(p + 1) * 1000);
            } else if (id === 0x7075 && size > 5) {
                file.name = zipDecodeText(reader.bytesAt(p + 5, size - 5), true);
            } else if (id === 0x9901 && size >= 7) {
                // With AES encryption, this has the actual compression method.
                file.method = reader.ushortLeAt(p + 5);
            }
        }
    }

    // Reads the headers in front of each file, for archives without a directory.
    readLocalHeaders() {
        const { reader } = this;
        const length = reader.length();
        let searchLimit = READER_SCAN_LIMIT;
        const findNext = (from) => {
            const end = Math.min(length, from + searchLimit);
            let p = reader.indexOf("PK", from, end);
            while (p >= 0 && !reader.matches(p + 2, [ 3, 4 ]) && !reader.matches(p + 2, [ 1, 2 ])) {
                p = reader.indexOf("PK", p + 1, end);
            }
            searchLimit -= (p < 0 ? end : p) - from;
            return p < 0 ? length : p;
        };
        let position = findNext(0);
        while (reader.matches(position, [ 0x50, 0x4B, 3, 4 ]) && position + 30 <= length) {
            const nameLength = reader.ushortLeAt(position + 26), extraLength = reader.ushortLeAt(position + 28);
            const file = this.readCommonFields(position + 4);
            file.offset = position;
            this.readNames(file, position + 30, nameLength, extraLength);
            const start = position + 30 + nameLength + extraLength;
            if (file.flags & 8 && file.compressedSize === 0) {
                // The sizes are in a record after the data.
                position = findNext(start);
                const end = position - (reader.matches(position - 16, [ 0x50, 0x4B, 7, 8 ]) ? 16 : 12);
                if (position < length && end >= start) {
                    file.crc = reader.uintLeAt(position - 12);
                    file.compressedSize = reader.uintLeAt(position - 8);
                    file.size = reader.uintLeAt(position - 4);
                }
            } else {
                position = start + file.compressedSize;
            }
            this.files.push(file);
        }
    }

    // Returns the unpacked contents of a file, or null if that's not possible.
    extract(file) {
        const { reader } = this;
        const position = this.baseOffset + file.offset;
        if (file.flags & 1 || !reader.matches(position, [ 0x50, 0x4B, 3, 4 ])) {
            return null;
        }
        const start = position + 30 + reader.ushortLeAt(position + 26) + reader.ushortLeAt(position + 28);
        const data = reader.bytesAt(start, file.compressedSize);
        if (file.method === 0) {
            return data;
        }
        return file.method === 8 ? inflate(data, { raw: true, size: file.size }).data : null;
    }
}
