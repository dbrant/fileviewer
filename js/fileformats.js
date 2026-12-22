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
 scripts        Files in js/formats that are loaded before calling parse.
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

// Formats are tested in this order.
var FileFormatList = [

    new FileFormat({
        name: "JPEG",
        description: "Lossy format widely used for storing photos and images in digital cameras and the web.",
        extensions: [ "jpg", "jpeg", "jpe", "jfif" ],
        wikiTitle: "JPEG",
        scripts: [ "tiff.js", "filePsd.js", "fileJpg.js" ],
        native: "image",
        detect: function(reader) {
            return reader.matches(0, [ 0xFF, 0xD8, 0xFF ]);
        },
        parse: function(reader) { return parseJpgStructure(reader); }
    }),

    new FileFormat({
        name: "PNG",
        description: "Lossless format widely used for storing graphics on the web.",
        extensions: [ "png" ],
        wikiTitle: "Portable Network Graphics",
        scripts: [ "filePng.js" ],
        native: "image",
        detect: function(reader) {
            return reader.matches(0, [ 0x89, 0x50, 0x4E, 0x47 ]);
        },
        parse: function(reader) { return parsePngStructure(reader); }
    }),

    new FileFormat({
        name: "GIF",
        description: "Lossless format widely used for storing graphics on the web.",
        extensions: [ "gif" ],
        wikiTitle: "GIF",
        scripts: [ "fileGif.js" ],
        native: "image",
        detect: function(reader) {
            return reader.matches(0, "GIF8") && reader.matches(5, "a");
        },
        parse: function(reader) { return parseGif(reader); }
    }),

    new FileFormat({
        name: "TIFF",
        description: "Lossless format used by digital cameras for storing raw images.",
        extensions: [ "tif", "tiff" ],
        wikiTitle: "Tagged Image File Format",
        scripts: [ "tiff.js", "filePsd.js", "fileJpg.js", "fileTiff.js" ],
        native: "image",
        detect: function(reader) {
            return reader.matches(0, [ 0x49, 0x49, 0x2A, 0 ])
                || reader.matches(0, [ 0x4D, 0x4D, 0, 0x2A ])
                || reader.matches(0, [ 0x49, 0x49, 0x52, 0x4F ])
                || reader.matches(0, [ 0x49, 0x49, 0x55, 0 ]);
        },
        parse: function(reader) { return parseTiff(reader); }
    }),

    new FileFormat({
        name: "PNM",
        description: "Portable bitmap, graymap, or pixmap.",
        extensions: [ "ppm", "pgm", "pbm", "pnm" ],
        wikiTitle: "Netpbm",
        scripts: [ "filePnm.js" ],
        detect: function(reader) {
            return reader.length() > 2 && reader.matches(0, "P")
                && reader.byteAt(1) >= 0x31 && reader.byteAt(1) <= 0x36
                && [ 0xA, 0xD, 0x20 ].indexOf(reader.byteAt(2)) >= 0;
        },
        parse: function(reader) { return parsePnm(reader); }
    }),

    new FileFormat({
        name: "MP4",
        description: "MP4/M4V/M4A/3GP/MOV audio/video.",
        extensions: [ "mp4", "mov", "m4v", "m4a", "3gp" ],
        wikiTitle: "MP4 file format",
        scripts: [ "tiff.js", "filePsd.js", "fileJpg.js", "filePng.js", "fileMov.js" ],
        native: "video",
        mimeType: "video/mp4",
        detect: function(reader) {
            if (!reader.matches(4, "ftyp") || reader.length() < 12) {
                return false;
            }
            switch (reader.getAsciiStringAt(8, 4)) {
                case "avif":
                case "avis":
                    return { name: "AVIF", description: "AV1 image.", extensions: [ "avif" ], wikiTitle: "AVIF", native: "image", mimeType: "image/avif" };
                case "heic":
                case "heix":
                case "mif1":
                    return { name: "HEIF", description: "High Efficiency image.", extensions: [ "heic", "heif" ],
                        wikiTitle: "High Efficiency Image File Format", native: "image", mimeType: "image/heic" };
                case "M4A ":
                case "M4B ":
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
        scripts: [ "bpgdec8.js", "fileBpg.js" ],
        detect: function(reader) {
            return reader.matches(0, [ 0x42, 0x50, 0x47, 0xFB ]);
        },
        parse: function(reader) { return parseBpg(reader); }
    }),

    new FileFormat({
        name: "TGA",
        description: "Truevision TARGA graphics file.",
        extensions: [ "tga", "icb", "vda", "vst" ],
        useExtension: true,
        wikiTitle: "Truevision TGA",
        scripts: [ "fileTga.js" ],
        parse: function(reader) { return parseTga(reader); }
    }),

    new FileFormat({
        name: "PCX",
        description: "ZSoft Paintbrush graphics.",
        extensions: [ "pcx" ],
        wikiTitle: "PCX",
        scripts: [ "filePcx.js" ],
        detect: function(reader) {
            return reader.length() > 3
                && reader.byteAt(0) == 0xA && reader.byteAt(1) <= 5 && reader.byteAt(2) == 1
                && [ 1, 2, 4, 8 ].indexOf(reader.byteAt(3)) >= 0;
        },
        parse: function(reader) { return parsePcx(reader); }
    }),

    new FileFormat({
        name: "SGI",
        description: "Silicon Graphics image.",
        extensions: [ "sgi", "rgb", "rgba", "bw" ],
        wikiTitle: "Silicon Graphics Image",
        scripts: [ "fileSgi.js" ],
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
        extensions: [ "ras", "sun" ],
        wikiTitle: "Sun Raster",
        scripts: [ "fileRas.js" ],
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
        scripts: [ "fileBmp.js" ],
        native: "image",
        detect: function(reader) {
            return reader.matches(0, "BM") && reader.matches(6, [ 0 ]) && reader.matches(8, [ 0 ]);
        },
        parse: function(reader) { return parseBmp(reader); }
    }),

    new FileFormat({
        name: "RIFF",
        description: "General RIFF container format.",
        extensions: [ "riff" ],
        wikiTitle: "Resource Interchange File Format",
        scripts: [ "fileRiff.js" ],
        detect: function(reader) {
            if (!reader.matches(0, "RIFF")) {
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
                    return { name: "WebP", description: "WebP image format.", extensions: [ "webp" ], wikiTitle: "WebP", native: "image" };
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
        scripts: [ "tiff.js", "filePsd.js", "fileJpg.js", "fileRaf.js" ],
        detect: function(reader) {
            return reader.matches(0, "FUJI") && reader.matches(12, "RAW 0201");
        },
        parse: function(reader) { return parseRaf(reader); }
    }),

    new FileFormat({
        name: "XPM",
        description: "X PixMap icon.",
        extensions: [ "xpm" ],
        wikiTitle: "X PixMap",
        scripts: [ "fileXpm.js" ],
        detect: function(reader) {
            return reader.matches(0, "/* XPM");
        },
        parse: function(reader) { return parseXpm(reader); }
    }),

    new FileFormat({
        name: "DICOM",
        description: "DICOM (Digital Imaging and Communications in Medicine) image.",
        extensions: [ "dcm", "dicom" ],
        wikiTitle: "DICOM",
        scripts: [ "fileDicom.js" ],
        detect: function(reader) {
            return reader.matches(0x80, [ 0x44, 0x49, 0x43, 0x4D, 0x2, 0x0 ]);
        },
        parse: function(reader) { return parseDicom(reader); }
    }),

    new FileFormat({
        name: "MP3",
        description: "MPEG-1 or MPEG-2 Audio Layer III.",
        extensions: [ "mp3" ],
        useExtension: true,
        wikiTitle: "MP3",
        scripts: [ "tiff.js", "fileJpg.js", "filePng.js", "filePsd.js", "fileMp3.js" ],
        native: "audio",
        mimeType: "audio/mpeg",
        detect: function(reader) {
            return reader.length() > 3 && reader.matches(0, "ID3") && reader.byteAt(3) > 1 && reader.byteAt(3) < 8;
        },
        parse: function(reader) { return parseMp3(reader); }
    }),

    new FileFormat({
        name: "ZIP",
        description: "ZIP compressed file container.",
        extensions: [ "zip" ],
        wikiTitle: "ZIP (file format)",
        scripts: [ "fileZip.js" ],
        detect: function(reader) {
            return reader.matches(0, [ 0x50, 0x4B, 0x3, 0x4 ]);
        },
        parse: function(reader) { return parseZip(reader); }
    }),

    new FileFormat({
        name: "PSD",
        description: "Adobe Photoshop image.",
        extensions: [ "psd" ],
        wikiTitle: "Adobe Photoshop",
        scripts: [ "tiff.js", "fileJpg.js", "filePsd.js" ],
        detect: function(reader) {
            return reader.matches(0, "8BPS") && reader.matches(5, [ 1 ]);
        },
        parse: function(reader) { return parsePsd(reader); }
    }),

    new FileFormat({
        name: "OGG",
        description: "Ogg container format.",
        extensions: [ "ogg", "oga", "ogv", "opus" ],
        wikiTitle: "Ogg",
        scripts: [ "fileOgg.js" ],
        native: "audio",
        mimeType: "audio/ogg",
        detect: function(reader) {
            if (!reader.matches(0, "OggS")) {
                return false;
            }
            if (reader.matches(0x1D, "vorbis")) {
                return { description: "Ogg Vorbis audio.", extensions: [ "ogg", "oga" ], wikiTitle: "Vorbis" };
            }
            if (reader.matches(0x1D, "theora")) {
                return { description: "Ogg Theora video.", extensions: [ "ogv" ], wikiTitle: "Theora", native: "video", mimeType: "video/ogg" };
            }
            return true;
        },
        parse: function(reader) { return parseOgg(reader); }
    }),

    new FileFormat({
        name: "OLE",
        description: "Microsoft OLE container format.",
        extensions: [ "doc", "xls", "ppt" ],
        wikiTitle: "Object Linking and Embedding",
        scripts: [ "fileOle.js" ],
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
        scripts: [ "fileRar.js" ],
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
        scripts: [ "fileAmr.js" ],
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
        scripts: [ "fileText.js" ],
        detect: looksLikeText,
        parse: function(reader) { return parseText(reader); }
    })

];

var UnknownFileFormat = new FileFormat({
    name: "Unknown",
    description: "Unknown file type"
});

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
