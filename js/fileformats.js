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

// A key-value pair in the tree that describes a file's structure. Keys and values are
// displayed as plain text; use ResultLink or ResultImage as the value for anything richer.
var ResultNode = function(key, value) {
    this.key = key !== undefined ? key.toString() : "";
    if (value instanceof ResultLink || value instanceof ResultImage) {
        this.value = value;
    } else {
        this.value = value !== undefined ? value.toString() : "";
    }
    this.nodes = [];

    this.add = function(key, value) {
        var node = new ResultNode(key, value);
        this.nodes.push(node);
        return node;
    };

    this.addResult = function(node) {
        this.nodes.push(node);
        return node;
    };
};

var ResultLink = function(text, url) {
    this.text = text;
    this.url = url;

    this.toString = function() {
        return this.text;
    };
};

var ResultImage = function(blob) {
    this.blob = blob;

    this.toString = function() {
        return "(image, " + this.blob.size + " bytes)";
    };
};

/*
 Describes a file format. Properties:

 name           Short name, shown in the file's tab.
 description    One-line description.
 extensions     File name extensions, most common first.
 useExtension   True if the format has no reliable signature. Files that nothing else
                recognizes are then identified by their extension.
 wikiTitle      Title of the Wikipedia article about the format.
 scripts        Files in the js directory that are loaded before calling parse.
 detect         function(reader): returns true if the file has this format, or an object
                with properties that override the ones here, for this file only.
 parse          function(reader): returns a ResultNode with the structure of the file, and
                may call reader.setContent() with something to display.
 native         "image", "audio", or "video" if browsers might display the file directly.
                Used if parse doesn't set any content.
 mimeType       Type to give the browser for native display.
 */
var FileFormat = function(properties) {
    this.name = "";
    this.description = "";
    this.extensions = [];
    this.useExtension = false;
    this.wikiTitle = "";
    this.scripts = [];
    this.detect = function() { return false; };
    this.parse = null;
    this.native = null;
    this.mimeType = "";
    Object.assign(this, properties);
};

// Scripts for formats that can have Exif, XMP, ICC, or Photoshop metadata, or embedded images
const METADATA_SCRIPTS = [ "codecs/compression.js", "codecs/color.js", "codecs/jpeg.js", "formats/tiffTags.js", "formats/tiff.js", "formats/metadata.js",
    "formats/filePsd.js", "formats/fileJpg.js", "formats/filePng.js" ];

// Formats are tested in this order.
var FileFormatList = [

    new FileFormat({
        name: "DICOM",
        description: "DICOM (Digital Imaging and Communications in Medicine) image.",
        extensions: [ "dcm", "dicom" ],
        wikiTitle: "DICOM",
        scripts: [ "codecs/compression.js", "codecs/jpeg.js", "codecs/jpegls.js", "codecs/jpeg2000.js", "formats/dicomTags.js", "formats/fileDicom.js" ],
        // Old files have no signature.
        useExtension: true,
        detect: function(reader) {
            // The first 128 bytes can be anything, even the start of a TIFF file.
            return reader.matches(0x80, "DICM") || (reader.length() > 256 && looksLikeOldDicom(reader));
        },
        parse: function(reader) { return parseDicom(reader); }
    }),

    new FileFormat({
        name: "JPEG",
        description: "Lossy format widely used for storing photos and images in digital cameras and the web.",
        extensions: [ "jpg", "jpeg", "jpe", "jfif", "mpo" ],
        wikiTitle: "JPEG",
        scripts: METADATA_SCRIPTS,
        native: "image",
        detect: function(reader) {
            return reader.matches(0, [ 0xFF, 0xD8, 0xFF ]);
        },
        parse: function(reader) { return parseJpg(reader); }
    }),

    new FileFormat({
        name: "PNG",
        description: "Lossless format widely used for storing graphics on the web.",
        extensions: [ "png", "apng" ],
        wikiTitle: "Portable Network Graphics",
        scripts: METADATA_SCRIPTS,
        native: "image",
        mimeType: "image/png",
        detect: function(reader) {
            return reader.matches(0, [ 0x89, 0x50, 0x4E, 0x47 ]);
        },
        parse: function(reader) { return parsePng(reader); }
    }),

    new FileFormat({
        name: "GIF",
        description: "Lossless format widely used for storing graphics on the web.",
        extensions: [ "gif" ],
        wikiTitle: "GIF",
        scripts: METADATA_SCRIPTS.concat("formats/fileGif.js"),
        native: "image",
        mimeType: "image/gif",
        detect: function(reader) {
            return reader.matches(0, "GIF8") && reader.matches(5, "a");
        },
        parse: function(reader) { return parseGif(reader); }
    }),

    new FileFormat({
        name: "TIFF",
        description: "Flexible format for scanned documents, photography, and publishing.",
        extensions: [ "tif", "tiff" ],
        wikiTitle: "Tagged Image File Format",
        scripts: METADATA_SCRIPTS.concat("codecs/ccitt.js", "codecs/jpeg2000.js", "formats/fileTiff.js"),
        native: "image",
        detect: function(reader) {
            // The raw images of some cameras differ only in the number after the byte order.
            const rawFormats = [
                { name: "CR2", description: "Canon raw image.", extensions: [ "cr2" ], isMatch: () => reader.matches(8, "CR") && reader.matches(0, "II*\0") },
                { name: "ORF", description: "Olympus raw image.", extensions: [ "orf" ], isMatch: () => reader.matches(0, "IIRO") || reader.matches(0, "IIRS") || reader.matches(0, "MMOR") },
                { name: "RW2", description: "Panasonic raw image.", extensions: [ "rw2", "raw", "rwl" ], isMatch: () => reader.matches(0, "IIU\0") }
            ];
            const raw = rawFormats.find((format) => format.isMatch());
            if (raw) {
                return { name: raw.name, description: raw.description, extensions: raw.extensions, wikiTitle: "Raw image format", native: null };
            }
            return reader.matches(0, "II*\0") || reader.matches(0, "MM\0*")
                // BigTIFF
                || reader.matches(0, "II+\0") || reader.matches(0, "MM\0+");
        },
        parse: function(reader) { return parseTiff(reader); }
    }),

    new FileFormat({
        name: "PNM",
        description: "Portable bitmap, graymap, or pixmap.",
        extensions: [ "ppm", "pgm", "pbm", "pnm", "pam", "pfm" ],
        wikiTitle: "Netpbm",
        scripts: [ "codecs/compression.js", "formats/tiff.js", "formats/filePnm.js" ],
        detect: function(reader) {
            return /^P[1-7Ff]\s+(#|\d|[A-Z]+ )/.test(reader.getAsciiStringAt(0, Math.min(64, reader.length())));
        },
        parse: function(reader) { return parsePnm(reader); }
    }),

    new FileFormat({
        name: "MP4",
        description: "MP4/M4V/M4A/3GP/MOV audio/video.",
        extensions: [ "mp4", "mov", "m4v", "m4a", "3gp" ],
        wikiTitle: "MP4 file format",
        scripts: METADATA_SCRIPTS.concat("formats/fileMov.js"),
        native: "video",
        mimeType: "video/mp4",
        detect: function(reader) {
            if (!reader.matches(4, "ftyp") || reader.length() < 12) {
                // Older QuickTime files don't declare their type.
                const isMov = [ "moov", "mdat", "wide", "free", "skip", "pnot" ].some((type) => reader.matches(4, type)) && reader.length() > 16
                    && (reader.uintBeAt(0) <= 1 || (reader.uintBeAt(0) >= 8 && reader.uintBeAt(0) <= reader.length()));
                return isMov && { name: "MOV", description: "QuickTime audio/video.", extensions: [ "mov", "qt" ], wikiTitle: "QuickTime File Format" };
            }
            switch (reader.getAsciiStringAt(8, 4)) {
                case "avif":
                case "avis":
                    return { name: "AVIF", description: "AV1 image.", extensions: [ "avif" ], wikiTitle: "AVIF", native: "image", mimeType: "image/avif" };
                case "heic":
                case "heix":
                case "hevc":
                case "hevx":
                case "heim":
                case "heis":
                case "mif1":
                case "msf1":
                    // Some AVIF files have the generic type, and list the actual one after it.
                    if (reader.getAsciiStringAt(16, Math.min(Math.max(0, reader.uintBeAt(0) - 16), 64, reader.length() - 16)).includes("avif")) {
                        return { name: "AVIF", description: "AV1 image.", extensions: [ "avif" ], wikiTitle: "AVIF", native: "image", mimeType: "image/avif" };
                    }
                    return { name: "HEIF", description: "High Efficiency image.", extensions: [ "heic", "heif" ],
                        wikiTitle: "High Efficiency Image File Format", native: "image", mimeType: "image/heic" };
                case "M4A ":
                case "M4B ":
                case "M4P ":
                    return { name: "M4A", description: "MPEG-4 audio.", extensions: [ "m4a" ], native: "audio", mimeType: "audio/mp4" };
                case "qt  ":
                    return { name: "MOV", description: "QuickTime audio/video.", extensions: [ "mov" ], wikiTitle: "QuickTime File Format" };
            }
            return true;
        },
        parse: function(reader) { return parseMov(reader); }
    }),

    new FileFormat({
        name: "BPG",
        description: "Better Portable Graphics format.",
        extensions: [ "bpg" ],
        wikiTitle: "Better Portable Graphics",
        scripts: METADATA_SCRIPTS.concat("formats/bpgdec8.js", "formats/fileBpg.js"),
        detect: function(reader) {
            return reader.matches(0, [ 0x42, 0x50, 0x47, 0xFB ]);
        },
        parse: function(reader) { return parseBpg(reader); }
    }),

    new FileFormat({
        name: "FLI",
        description: "Autodesk Animator animation.",
        extensions: [ "fli", "flc" ],
        wikiTitle: "FLIC (file format)",
        scripts: [ "formats/fileFli.js" ],
        detect: function(reader) {
            return reader.length() > 128 && (reader.matches(4, [ 0x11, 0xAF ]) || reader.matches(4, [ 0x12, 0xAF ]) || reader.matches(4, [ 0x44, 0xAF ]))
                && [ 0, 8, 15, 16, 24 ].includes(reader.ushortLeAt(12));
        },
        parse: function(reader) { return parseFli(reader); }
    }),

    new FileFormat({
        name: "ICO",
        description: "Windows icon or cursor.",
        extensions: [ "ico", "cur" ],
        wikiTitle: "ICO (file format)",
        scripts: METADATA_SCRIPTS.concat("formats/fileIco.js"),
        detect: function(reader) {
            // The signature is weak, so check that the first image is where it should be.
            if (reader.length() < 22 || !(reader.matches(0, [ 0, 0, 1, 0 ]) || reader.matches(0, [ 0, 0, 2, 0 ]))) {
                return false;
            }
            const count = reader.ushortLeAt(4), offset = reader.uintLeAt(18);
            return count > 0 && offset >= 6 + count * 16 && (reader.matches(offset, [ 40, 0, 0, 0 ]) || reader.matches(offset, [ 0x89, 0x50, 0x4E, 0x47 ]));
        },
        parse: function(reader) { return parseIco(reader); }
    }),

    new FileFormat({
        name: "TGA",
        description: "Truevision TARGA graphics file.",
        extensions: [ "tga", "icb", "vda", "vst" ],
        useExtension: true,
        wikiTitle: "Truevision TGA",
        scripts: METADATA_SCRIPTS.concat("formats/fileTga.js"),
        detect: function(reader) {
            // Only newer versions of the format have a signature, which is at the end.
            return reader.length() > 44 && reader.matches(reader.length() - 18, "TRUEVISION-XFILE.");
        },
        parse: function(reader) { return parseTga(reader); }
    }),

    new FileFormat({
        name: "PCX",
        description: "ZSoft Paintbrush graphics.",
        extensions: [ "pcx" ],
        wikiTitle: "PCX",
        scripts: [ "formats/filePcx.js" ],
        detect: function(reader) {
            if (reader.matches(0, [ 0xB1, 0x68, 0xDE, 0x3A ])) {
                return { name: "DCX", description: "ZSoft Paintbrush graphics with several pages.", extensions: [ "dcx" ], parse: (reader) => parseDcx(reader) };
            }
            return reader.length() > 3
                && reader.byteAt(0) == 0xA && reader.byteAt(1) <= 5 && reader.byteAt(2) <= 1
                && [ 1, 2, 4, 8 ].indexOf(reader.byteAt(3)) >= 0;
        },
        parse: function(reader) { return parsePcx(reader); }
    }),

    new FileFormat({
        name: "SGI",
        description: "Silicon Graphics image.",
        extensions: [ "sgi", "rgb", "rgba", "bw" ],
        wikiTitle: "Silicon Graphics Image",
        scripts: [ "formats/tiff.js", "formats/fileSgi.js" ],
        detect: function(reader) {
            return reader.length() > 5 && reader.matches(0, [ 0x1, 0xDA ])
                && reader.byteAt(2) <= 1
                && (reader.byteAt(3) == 1 || reader.byteAt(3) == 2)
                && reader.byteAt(4) == 0 && reader.byteAt(5) >= 1 && reader.byteAt(5) <= 3;
        },
        parse: function(reader) { return parseSgi(reader); }
    }),

    new FileFormat({
        name: "RAS",
        description: "Sun Raster image.",
        extensions: [ "ras", "sun", "im1", "im8", "im24", "im32" ],
        wikiTitle: "Sun Raster",
        scripts: [ "formats/fileRas.js" ],
        detect: function(reader) {
            return reader.matches(0, [ 0x59, 0xA6, 0x6A, 0x95 ]);
        },
        parse: function(reader) { return parseRas(reader); }
    }),

    new FileFormat({
        name: "BMP",
        description: "Windows or OS/2 bitmap.",
        extensions: [ "bmp", "dib" ],
        wikiTitle: "BMP file format",
        scripts: METADATA_SCRIPTS.concat("formats/fileBmp.js"),
        native: "image",
        detect: function(reader) {
            // The reserved fields aren't always zero, so check the size of the header.
            return reader.matches(0, "BM") && reader.length() >= 26 && [ 12, 16, 40, 52, 56, 64, 108, 124 ].includes(reader.uintLeAt(14));
        },
        parse: function(reader) { return parseBmp(reader); }
    }),

    new FileFormat({
        name: "RIFF",
        description: "General RIFF container format.",
        extensions: [ "riff" ],
        wikiTitle: "Resource Interchange File Format",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileRiff.js"),
        detect: function(reader) {
            if (![ "RIFF", "RIFX", "RF64", "BW64" ].some((type) => reader.matches(0, type))) {
                return false;
            }
            var riffType = reader.length() >= 12 ? reader.getAsciiStringAt(8, 4) : "";
            switch (riffType) {
                case "AVI ":
                    return { name: "AVI", description: "Audio Video Interleave format.", extensions: [ "avi" ], wikiTitle: "Audio Video Interleave" };
                case "WAVE":
                case "RMP3":
                    return { name: "WAV", description: "Windows wave audio.", extensions: [ "wav" ], wikiTitle: "WAV", native: "audio", mimeType: "audio/wav" };
                case "ACON":
                    return { name: "ANI", description: "Windows animated cursor.", extensions: [ "ani" ], wikiTitle: "ANI (file format)" };
                case "RMID":
                    return { name: "RMI", description: "MIDI music in a RIFF container.", extensions: [ "rmi" ], wikiTitle: "MIDI" };
                case "CDXA":
                    return { name: "CDXA", description: "CD-ROM XA data.", extensions: [ "cdxa" ] };
                case "WEBP":
                    return { name: "WebP", description: "WebP image format.", extensions: [ "webp" ], wikiTitle: "WebP", native: "image", mimeType: "image/webp" };
                case "NUND":
                    return { name: "CPR", description: "Cubase project file.", extensions: [ "cpr" ], wikiTitle: "Steinberg Cubase" };
            }
            if (/^cdr/i.test(riffType)) {
                return { name: "CDR", description: "CorelDRAW image.", extensions: [ "cdr" ], wikiTitle: "CorelDRAW" };
            }
            return true;
        },
        parse: function(reader) { return parseRiff(reader); }
    }),

    new FileFormat({
        name: "RAF",
        description: "Fujifilm raw image.",
        extensions: [ "raf" ],
        wikiTitle: "Raw image format",
        scripts: METADATA_SCRIPTS.concat("formats/fileRaf.js"),
        detect: function(reader) {
            return reader.matches(0, "FUJIFILMCCD-RAW ");
        },
        parse: function(reader) { return parseRaf(reader); }
    }),

    new FileFormat({
        name: "XPM",
        description: "X PixMap icon.",
        extensions: [ "xpm" ],
        wikiTitle: "X PixMap",
        scripts: [ "formats/fileXpm.js" ],
        detect: function(reader) {
            return /^\s*\/\*\s*XPM\s*\*\//.test(reader.getAsciiStringAt(0, Math.min(64, reader.length()))) || reader.matches(0, "! XPM2");
        },
        parse: function(reader) { return parseXpm(reader); }
    }),

    new FileFormat({
        name: "MP3",
        description: "MPEG-1 or MPEG-2 Audio Layer III.",
        extensions: [ "mp3", "mp2", "mp1", "mpga" ],
        useExtension: true,
        wikiTitle: "MP3",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js"),
        native: "audio",
        mimeType: "audio/mpeg",
        detect: function(reader) {
            return reader.length() > 3 && reader.matches(0, "ID3") && reader.byteAt(3) > 1 && reader.byteAt(3) < 5;
        },
        parse: function(reader) { return parseMp3(reader); }
    }),

    new FileFormat({
        name: "ZIP",
        description: "ZIP compressed file container.",
        extensions: [ "zip" ],
        wikiTitle: "ZIP (file format)",
        scripts: METADATA_SCRIPTS.concat("formats/fileZip.js"),
        detect: function(reader) {
            // The other two are for an empty archive, and for one that is split into volumes.
            return reader.matches(0, "PK\x03\x04") || reader.matches(0, "PK\x05\x06") || reader.matches(0, "PK\x07\x08PK\x03\x04");
        },
        parse: function(reader) { return parseZip(reader); }
    }),

    new FileFormat({
        name: "PSD",
        description: "Adobe Photoshop image.",
        extensions: [ "psd", "psb", "pdd" ],
        wikiTitle: "Adobe Photoshop",
        scripts: METADATA_SCRIPTS.concat("formats/psdCompositor.js"),
        detect: function(reader) {
            return reader.matches(0, "8BPS\0\x01") || reader.matches(0, "8BPS\0\x02");
        },
        parse: function(reader) { return parsePsd(reader); }
    }),

    new FileFormat({
        name: "OGG",
        description: "Ogg container format.",
        extensions: [ "ogg", "oga", "ogv", "opus" ],
        wikiTitle: "Ogg",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileOgg.js"),
        native: "audio",
        mimeType: "audio/ogg",
        detect: function(reader) {
            if (!reader.matches(0, "OggS")) {
                return false;
            }
            // This is the start of the first packet, if it's alone on its page.
            if (reader.matches(0x1C, "OpusHead")) {
                return { description: "Ogg Opus audio.", extensions: [ "opus", "ogg" ], wikiTitle: "Opus (audio format)" };
            }
            if (reader.matches(0x1D, "vorbis")) {
                return { description: "Ogg Vorbis audio.", extensions: [ "ogg", "oga" ], wikiTitle: "Vorbis" };
            }
            // The skeleton stream is mostly used in videos.
            if (reader.matches(0x1D, "theora") || reader.matches(0x1C, "fishead")) {
                return { description: "Ogg Theora video.", extensions: [ "ogv" ], wikiTitle: "Theora", native: "video", mimeType: "video/ogg" };
            }
            return true;
        },
        parse: function(reader) { return parseOgg(reader); }
    }),

    new FileFormat({
        name: "OLE",
        description: "Microsoft OLE container format.",
        extensions: [ "doc", "xls", "ppt", "msi", "msg" ],
        wikiTitle: "Object Linking and Embedding",
        scripts: METADATA_SCRIPTS.concat("formats/fileOle.js"),
        detect: function(reader) {
            return reader.matches(0, [ 0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1 ]);
        },
        parse: function(reader) { return parseOle(reader); }
    }),

    new FileFormat({
        name: "RAR",
        description: "Roshal Archive container.",
        extensions: [ "rar" ],
        wikiTitle: "RAR (file format)",
        scripts: [ "codecs/compression.js", "formats/tiff.js", "formats/fileRar.js" ],
        detect: function(reader) {
            return reader.matches(0, [ 0x52, 0x61, 0x72, 0x21, 0x1A, 0x7 ]);
        },
        parse: function(reader) { return parseRar(reader); }
    }),

    new FileFormat({
        name: "AMR",
        description: "Adaptive Multi-Rate audio codec.",
        extensions: [ "amr" ],
        wikiTitle: "Adaptive Multi-Rate audio codec",
        scripts: [ "formats/fileAmr.js" ],
        detect: function(reader) {
            return reader.matches(0, "#!AMR");
        },
        parse: function(reader) { return parseAmr(reader); }
    }),

    new FileFormat({
        name: "SVG",
        description: "Scalable Vector Graphics.",
        extensions: [ "svg" ],
        wikiTitle: "SVG",
        native: "image",
        mimeType: "image/svg+xml",
        detect: function(reader) {
            // The root element can be preceded by an XML declaration, comments, and a DOCTYPE.
            var comments = "(<!--((?!-->)[^])*-->\\s*)*";
            var svgStart = new RegExp("^(\\xEF\\xBB\\xBF)?\\s*(<\\?xml[^>]*>\\s*)?" + comments
                + "(<!DOCTYPE\\s+svg[^>\\[]*(\\[[^\\]]*\\]\\s*)?>\\s*)?" + comments + "<svg[\\s>]", "i");
            return svgStart.test(reader.getAsciiStringAt(0, Math.min(reader.length(), 4096)));
        }
    }),

    // Matches anything that resembles text, so it needs to come last.
    new FileFormat({
        name: "Text",
        description: "Plain text.",
        extensions: [ "txt" ],
        wikiTitle: "Text file",
        scripts: [ "formats/fileText.js" ],
        detect: looksLikeText,
        parse: function(reader) { return parseText(reader); }
    })

];

var UnknownFileFormat = new FileFormat({
    name: "Unknown",
    description: "Unknown file type"
});

// A file without a header starts with an element of group 2 or 8. The element's number is small, and
// it's followed by either its type or its length. The first two elements are in the same group.
function looksLikeOldDicom(reader) {
    return [ true, false ].some((little) => {
        const group = reader.ushortAt(0, little), element = reader.ushortAt(2, little);
        if ((group !== 2 && group !== 8) || element > 0xFF) {
            return false;
        }
        if (/^(UL|UI|CS|LO|SH|DA|TM|OB)$/.test(reader.getAsciiStringAt(4, 2))) {
            return true;
        }
        const length = reader.uintAt(4, little);
        return length < 128 && (element !== 0 || length === 4) && reader.ushortAt(8 + length, little) === group;
    });
}

function looksLikeText(reader) {
    if (reader.matches(0, [ 0xFF, 0xFE ]) || reader.matches(0, [ 0xFE, 0xFF ])) {
        // UTF-16, which always has an even number of bytes
        return reader.length() % 2 == 0;
    }
    var sampleLength = Math.min(reader.length(), 8192);
    if (sampleLength == 0) {
        return false;
    }
    for (var i = 0; i < sampleLength; i++) {
        var b = reader.byteAt(i);
        // Backspace through carriage return, DOS end-of-file, and escape can occur in text.
        if (b < 0x20 && !(b >= 0x8 && b <= 0xD) && b != 0x1A && b != 0x1B) {
            return false;
        }
    }
    return true;
}

function getFileExtension(fileName) {
    var dot = fileName.lastIndexOf(".");
    return dot >= 0 ? fileName.substring(dot + 1).toLowerCase() : "";
}

// Returns the format of a file, going by its contents if possible. The result can have
// properties that are specific to this file, so don't compare it to the ones in the list.
function detectFileFormat(reader, fileName) {
    for (var i = 0; i < FileFormatList.length; i++) {
        var result = FileFormatList[i].detect(reader);
        if (result) {
            return Object.assign(Object.create(FileFormatList[i]), result === true ? {} : result);
        }
    }
    var extension = getFileExtension(fileName);
    for (i = 0; i < FileFormatList.length; i++) {
        if (FileFormatList[i].useExtension && FileFormatList[i].extensions.indexOf(extension) >= 0) {
            return FileFormatList[i];
        }
    }
    return UnknownFileFormat;
}
