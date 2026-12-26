/*
 Copyright (c) 2016+ Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// A key-value pair in the tree that describes a file's structure. Keys and values are
// displayed as plain text; use ResultLink or ResultImage as the value for anything richer.
// These objects are copied from the worker to the page, where they no longer have any methods.
class ResultNode {

    constructor(key, value) {
        this.key = key !== undefined ? key.toString() : "";
        if (value instanceof ResultLink || value instanceof ResultImage) {
            this.value = value;
        } else {
            this.value = value !== undefined ? value.toString() : "";
        }
        this.nodes = [];
    }

    add(key, value) {
        return this.addResult(new ResultNode(key, value));
    }

    addResult(node) {
        this.nodes.push(node);
        return node;
    }
}

class ResultLink {

    constructor(text, url) {
        this.text = text;
        this.url = url;
    }

    toString() {
        return this.text;
    }
}

class ResultImage {

    constructor(blob) {
        this.blob = blob;
    }

    toString() {
        return "(image, " + this.blob.size + " bytes)";
    }
}

function wikipediaUrl(title) {
    return "https://en.wikipedia.org/wiki/" + encodeURIComponent(title.replace(/ /g, "_"));
}

function wikiLinkifyString(str) {
    const title = str.replace(/\0/g, "").trim();
    return new ResultLink(title, title.length > 0 ? wikipediaUrl(title) : "");
}

/*
 Describes a file format. Properties:

 name           Short name, shown in the file's tab.
 description    One-line description.
 extensions     File name extensions, most common first.
 useExtension   True if the format has no reliable signature. Files that nothing else
                recognizes are then identified by their extension.
 wikiTitle      Title of the Wikipedia article about the format.
 archiveTitle   Title of the page on Just Solve the File Format Problem, if it isn't the first extension.
 scripts        Files in the js directory that the worker loads before calling parse.
 detect         function(reader): returns true if the file has this format, or an object
                with properties that override the ones here, for this file only.
 parse          function(reader): returns a ResultNode with the structure of the file, and
                may call reader.setContent() with something to display.
 native         "image", "audio", or "video" if browsers might display the file directly.
                Used if parse doesn't set any content.
 mimeType       Type to give the browser for native display.
 isDiskImage    True if the user should be sent to Disk Image Workbench, which shows the files inside.
 soundTypes     For video, the MIME type of each sound track, if it's known. If the browser doesn't
                support any of them, the user is told why there is no sound.
 */
var FileFormat = function(properties) {
    this.name = "";
    this.description = "";
    this.extensions = [];
    this.useExtension = false;
    this.wikiTitle = "";
    this.archiveTitle = "";
    this.scripts = [];
    this.detect = function() { return false; };
    this.parse = null;
    this.native = null;
    this.mimeType = "";
    this.isDiskImage = false;
    this.soundTypes = [];
    Object.assign(this, properties);
};

// Scripts for formats that can have Exif, XMP, ICC, or Photoshop metadata, or embedded images
const METADATA_SCRIPTS = [ "codecs/compression.js", "codecs/color.js", "codecs/jpeg.js", "formats/tiffTags.js", "formats/makerNoteTags.js", "formats/tiff.js", "formats/xml.js", "formats/metadata.js",
    "formats/filePsd.js", "formats/fileJpg.js", "formats/filePng.js", "formats/fileBmp.js" ];

const LARGEST_FLOPPY_SIZE = 2880 * 1024;

// Binary files can start with the same word as text.
function isStlText(reader) {
    return /^\s*solid\b/i.test(reader.getStringAt(0, 100, "latin1")) && /\bfacet\s+normal\b/i.test(reader.getStringAt(0, 2000, "latin1"));
}

// Formats are tested in this order.
var FileFormatList = [

    new FileFormat({
        name: "GZIP",
        description: "Compressed file.",
        extensions: [ "gz", "tgz", "svgz", "emz", "wmz" ],
        wikiTitle: "Gzip",
        archiveTitle: "GZ",
        scripts: [ "codecs/compression.js", "formats/tiff.js", "formats/innerFile.js", "formats/fileGzip.js" ],
        detect: function(reader) {
            return reader.length() >= 18 && reader.matches(0, [ 0x1F, 0x8B, 8 ]) && (reader.byteAt(3) & 0xE0) === 0;
        },
        parse: function(reader) { return parseGzip(reader); }
    }),

    new FileFormat({
        name: "Z",
        description: "File compressed with the Unix command \"compress\".",
        extensions: [ "z" ],
        wikiTitle: "Compress (software)",
        archiveTitle: "Compress (Unix)",
        scripts: [ "formats/innerFile.js", "formats/fileCompress.js" ],
        detect: function(reader) {
            return reader.length() > 4 && reader.matches(0, [ 0x1F, 0x9D ]) && (reader.byteAt(2) & 0x60) === 0 && (reader.byteAt(2) & 0x1F) >= 9 && (reader.byteAt(2) & 0x1F) <= 16;
        },
        parse: function(reader) { return parseCompress(reader); }
    }),

    new FileFormat({
        name: "SZDD",
        description: "File compressed with Microsoft's COMPRESS.EXE.",
        extensions: [ "ex_", "dl_", "hl_" ],
        wikiTitle: "SZDD",
        archiveTitle: "MS-DOS installation compression",
        scripts: [ "formats/innerFile.js", "formats/fileSzdd.js" ],
        detect: function(reader) {
            return reader.length() > 14 && (reader.matches(0, [ 0x53, 0x5A, 0x44, 0x44, 0x88, 0xF0, 0x27, 0x33 ]) || reader.matches(0, [ 0x53, 0x5A, 0x20, 0x88, 0xF0, 0x27, 0x33, 0xD1 ])
                || reader.matches(0, [ 0x4B, 0x57, 0x41, 0x4A, 0x88, 0xF0, 0x27, 0xD1 ]));
        },
        parse: function(reader) { return parseSzdd(reader); }
    }),

    new FileFormat({
        name: "ACE",
        description: "WinAce archive.",
        extensions: [ "ace" ],
        wikiTitle: "ACE (compressed file format)",
        archiveTitle: "ACE",
        scripts: [ "codecs/compression.js", "formats/fileAce.js" ],
        detect: function(reader) {
            return reader.length() > 32 && reader.matches(7, "**ACE**");
        },
        parse: function(reader) { return parseAce(reader); }
    }),

    new FileFormat({
        name: "StuffIt",
        description: "Macintosh archive.",
        extensions: [ "sit" ],
        wikiTitle: "StuffIt",
        archiveTitle: "StuffIt",
        scripts: [ "formats/fileSit.js" ],
        detect: function(reader) {
            return reader.length() > 100 && (reader.matches(0, "StuffIt (c)1997-") || (reader.matches(0, "SIT!") && reader.matches(10, "rLau")));
        },
        parse: function(reader) { return parseSit(reader); }
    }),

    // Disk images are left to Disk Image Workbench, so they are only recognized here. It supports some more formats, but these
    // have no reliable signature.
    new FileFormat({
        name: "VHD",
        description: "Virtual hard disk of Virtual PC and Hyper-V.",
        extensions: [ "vhd" ],
        wikiTitle: "VHD (file format)",
        archiveTitle: "VHD (Virtual Hard Disk)",
        isDiskImage: true,
        detect: function(reader) {
            // The ones with a fixed size have this only at the end.
            return reader.matches(0, "conectix") || (reader.length() > 1024 && reader.matches(reader.length() - 512, "conectix"));
        }
    }),

    new FileFormat({
        name: "VHDX",
        description: "Virtual hard disk of Hyper-V.",
        extensions: [ "vhdx" ],
        wikiTitle: "VHDX",
        archiveTitle: "Disk Image Formats",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(0, "vhdxfile"); }
    }),

    new FileFormat({
        name: "VMDK",
        description: "Virtual disk of VMware.",
        extensions: [ "vmdk" ],
        wikiTitle: "VMDK",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(0, "KDMV") || reader.matches(0, "COWD"); }
    }),

    new FileFormat({
        name: "VDI",
        description: "Virtual disk of VirtualBox.",
        extensions: [ "vdi" ],
        wikiTitle: "VirtualBox",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(64, [ 0x7F, 0x10, 0xDA, 0xBE ]); }
    }),

    new FileFormat({
        name: "QCOW2",
        description: "Virtual disk of QEMU.",
        extensions: [ "qcow2", "qcow" ],
        wikiTitle: "Qcow",
        archiveTitle: "Qcow",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(0, "QFI\xFB"); }
    }),

    new FileFormat({
        name: "EWF",
        description: "Forensic disk image of EnCase or SMART.",
        extensions: [ "e01", "s01" ],
        wikiTitle: "EnCase",
        archiveTitle: "Disk Image Formats",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(0, "EVF\x09\r\n\xFF\0"); }
    }),

    new FileFormat({
        name: "Sparse",
        description: "Partition of an Android device, for fastboot.",
        extensions: [ "simg", "img" ],
        wikiTitle: "Fastboot",
        archiveTitle: "Disk Image Formats",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(0, [ 0x3A, 0xFF, 0x26, 0xED, 1, 0 ]); }
    }),

    new FileFormat({
        name: "IMD",
        description: "Floppy disk image of ImageDisk.",
        extensions: [ "imd" ],
        wikiTitle: "Disk image",
        isDiskImage: true,
        detect: function(reader) { return /^IMD \d+\.\d+/.test(reader.getStringAt(0, 16, "latin1")); }
    }),

    new FileFormat({
        name: "DMK",
        description: "Floppy disk image of TRS-80 emulators.",
        extensions: [ "dmk", "dsk" ],
        wikiTitle: "TRS-80",
        isDiskImage: true,
        detect: function(reader) { return looksLikeDmk(reader); }
    }),

    new FileFormat({
        name: "ISO",
        description: "Image of a CD or DVD.",
        extensions: [ "iso" ],
        wikiTitle: "ISO 9660",
        archiveTitle: "ISO image",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(32769, "CD001") || (reader.matches(32769, "BEA01") && reader.matches(34817, "NSR0")); }
    }),

    new FileFormat({
        name: "NTFS",
        description: "Disk image with an NTFS file system.",
        extensions: [ "img", "dd" ],
        wikiTitle: "NTFS",
        archiveTitle: "NTFS",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(3, "NTFS    ") && reader.matches(510, [ 0x55, 0xAA ]); }
    }),

    new FileFormat({
        name: "exFAT",
        description: "Disk image with an exFAT file system.",
        extensions: [ "img", "dd" ],
        wikiTitle: "ExFAT",
        archiveTitle: "ExFAT",
        isDiskImage: true,
        detect: function(reader) { return reader.matches(3, "EXFAT   ") && reader.matches(510, [ 0x55, 0xAA ]); }
    }),

    new FileFormat({
        name: "FAT",
        description: "Disk image with a FAT file system.",
        extensions: [ "img", "ima", "flp", "vfd" ],
        wikiTitle: "File Allocation Table",
        archiveTitle: "FAT",
        isDiskImage: true,
        detect: function(reader) {
            if (reader.length() < 65536 || !(reader.byteAt(0) === 0xE9 || (reader.byteAt(0) === 0xEB && reader.byteAt(2) === 0x90))) {
                return false;
            }
            // The table starts with a copy of the byte for the type of the disk.
            const sectorSize = reader.ushortLeAt(11), clusterSize = reader.byteAt(13), tableStart = reader.ushortLeAt(14) * sectorSize, media = reader.byteAt(21);
            return [ 512, 1024, 2048, 4096 ].includes(sectorSize) && clusterSize > 0 && (clusterSize & (clusterSize - 1)) === 0 && [ 1, 2 ].includes(reader.byteAt(16)) && media >= 0xF0
                && tableStart > 0 && tableStart + 3 < reader.length() && reader.byteAt(tableStart) === media && reader.byteAt(tableStart + 1) === 0xFF;
        }
    }),

    new FileFormat({
        name: "GPT",
        description: "Image of a disk with a GUID Partition Table.",
        extensions: [ "img", "dd" ],
        wikiTitle: "GUID Partition Table",
        archiveTitle: "GUID Partition Table",
        isDiskImage: true,
        detect: function(reader) {
            return [ 512, 4096 ].some((sectorSize) => reader.matches(sectorSize, "EFI PART") && reader.ulongLeAt(sectorSize + 24) === 1);
        }
    }),

    new FileFormat({
        name: "MBR",
        description: "Image of a disk with partitions.",
        extensions: [ "img", "dd" ],
        wikiTitle: "Master boot record",
        archiveTitle: "Master Boot Record",
        isDiskImage: true,
        detect: function(reader) { return looksLikePartitionedDisk(reader); }
    }),

    new FileFormat({
        name: "APM",
        description: "Image of an Apple disk with partitions.",
        extensions: [ "img", "dmg", "iso" ],
        wikiTitle: "Apple Partition Map",
        archiveTitle: "Apple Partition Map",
        isDiskImage: true,
        detect: function(reader) {
            return [ 512, 2048 ].some((blockSize) => reader.matches(blockSize, "PM\0\0") && reader.uintBeAt(blockSize + 4) > 0 && reader.uintBeAt(blockSize + 4) <= 256);
        }
    }),

    new FileFormat({
        name: "HFS",
        description: "Disk image with a file system of Mac OS.",
        extensions: [ "img", "dsk", "dmg" ],
        wikiTitle: "Hierarchical File System (Apple)",
        archiveTitle: "HFS",
        isDiskImage: true,
        detect: function(reader) {
            // HFS+ has a version after its signature, and HFS has the size of its blocks later.
            return reader.matches(1024, "H+\0\x04") || reader.matches(1024, "HX\0\x05")
                || (reader.matches(1024, "BD") && reader.ushortBeAt(1042) > 0 && reader.uintBeAt(1044) > 0 && reader.uintBeAt(1044) % 512 === 0);
        }
    }),

    new FileFormat({
        name: "ext",
        description: "Disk image with a file system of Linux (ext2, ext3, or ext4).",
        extensions: [ "img", "dd" ],
        wikiTitle: "Ext2",
        archiveTitle: "Ext2",
        isDiskImage: true,
        detect: function(reader) {
            // The numbers of files and blocks, the size of blocks, and how many blocks and files are in each group
            return reader.matches(1080, [ 0x53, 0xEF ]) && reader.uintLeAt(1048) <= 6 && [ 1024, 1028, 1056, 1064 ].every((offset) => reader.uintLeAt(offset) > 0);
        }
    }),

    new FileFormat({
        name: "UFS",
        description: "Disk image with a file system of BSD.",
        extensions: [ "img", "dd" ],
        wikiTitle: "Unix File System",
        archiveTitle: "Disk Image Formats",
        isDiskImage: true,
        detect: function(reader) {
            return [ [ 0x10000, 0x19540119 ], [ 0x2000, 0x011954 ] ].some(([ start, magic ]) => reader.length() > start + 1376 && (reader.uintLeAt(start + 1372) === magic || reader.uintBeAt(start + 1372) === magic));
        }
    }),

    new FileFormat({
        name: "QIC",
        description: "QIC-40 or QIC-80 backup archive.",
        extensions: [ "bin", "qic" ],
        wikiTitle: "Quarter-inch cartridge",
        archiveTitle: "QIC",
        scripts: [ "formats/fileQic.js" ],
        detect: function(reader) {
            return reader.length() >= 256 && (reader.matches(0, [ 0x55, 0xAA, 0x55, 0xAA ]) || (reader.matches(0, "VTBL") && reader.ushortLeAt(4) <= reader.ushortLeAt(6)));
        },
        parse: function(reader) { return parseQic(reader); }
    }),

    new FileFormat({
        name: "SQLite",
        description: "SQLite database.",
        extensions: [ "sqlite", "sqlite3", "db", "db3" ],
        wikiTitle: "SQLite",
        archiveTitle: "SQLite",
        scripts: [ "formats/fileSqlite.js" ],
        detect: function(reader) {
            return reader.length() >= 512 && reader.matches(0, "SQLite format 3\0");
        },
        parse: function(reader) { return parseSqlite(reader); }
    }),

    new FileFormat({
        name: "ADT",
        description: "Table of an Advantage database.",
        extensions: [ "adt" ],
        wikiTitle: "Advantage Database Server",
        scripts: [ "formats/fileAdt.js" ],
        detect: function(reader) {
            return reader.length() >= 400 && reader.matches(0, "Advantage Table\0");
        },
        parse: function(reader) { return parseAdt(reader); }
    }),

    new FileFormat({
        name: "SAV",
        description: "SPSS data.",
        extensions: [ "sav", "zsav" ],
        wikiTitle: "SPSS",
        archiveTitle: "SPSS",
        scripts: [ "codecs/compression.js", "formats/tiff.js", "formats/fileSav.js" ],
        detect: function(reader) {
            return reader.length() >= 184 && (reader.matches(0, "$FL2") || reader.matches(0, "$FL3"));
        },
        parse: function(reader) { return parseSav(reader); }
    }),

    new FileFormat({
        name: "MDB",
        description: "Microsoft Access database.",
        extensions: [ "mdb", "accdb" ],
        wikiTitle: "Microsoft Access",
        archiveTitle: "MDB",
        scripts: [ "formats/fileMdb.js" ],
        detect: function(reader) {
            const isMdb = reader.length() >= 6144 && (reader.matches(4, "Standard Jet DB\0") || reader.matches(4, "Standard ACE DB\0"));
            return isMdb && (reader.byteAt(20) < 2 || { name: "ACCDB" });
        },
        parse: function(reader) { return parseMdb(reader); }
    }),

    new FileFormat({
        name: "BDB",
        description: "Berkeley DB database.",
        extensions: [ "db", "dat" ],
        wikiTitle: "Berkeley DB",
        archiveTitle: "Berkeley DB",
        scripts: [ "formats/tiff.js", "formats/fileBerkeleyDb.js" ],
        detect: function(reader) {
            const magics = [ 0x053162, 0x061561, 0x042253 ];
            return reader.length() >= 512 && (magics.includes(reader.uintLeAt(12)) || magics.includes(reader.uintBeAt(12)));
        },
        parse: function(reader) { return parseBerkeleyDb(reader); }
    }),

    new FileFormat({
        name: "MDF",
        description: "Microsoft SQL Server database.",
        extensions: [ "mdf", "ndf" ],
        wikiTitle: "Microsoft SQL Server",
        scripts: [ "formats/fileMdf.js" ],
        detect: function(reader) {
            // The first page is a file header, and is followed by pages for free space and allocation.
            return reader.length() >= 81920 && reader.length() % 8192 === 0 && reader.matches(0, [ 1, 15 ]) && reader.matches(8192, [ 1, 11 ]) && reader.matches(16384, [ 1, 8 ]);
        },
        parse: function(reader) { return parseMdf(reader); }
    }),

    new FileFormat({
        name: "Armory",
        description: "Armory Bitcoin wallet.",
        extensions: [ "wallet" ],
        wikiTitle: "Cryptocurrency wallet",
        scripts: [ "formats/tiff.js", "formats/fileArmory.js" ],
        detect: function(reader) {
            return reader.length() >= 2048 && reader.matches(0, [ 0xBA, 0x57, 0x41, 0x4C, 0x4C, 0x45, 0x54, 0x00 ]);
        },
        parse: function(reader) { return parseArmory(reader); }
    }),

    new FileFormat({
        name: "PST",
        description: "Microsoft Outlook mailbox.",
        extensions: [ "pst", "ost" ],
        wikiTitle: "Personal Storage Table",
        archiveTitle: "PST",
        scripts: [ "formats/html.js", "formats/filePst.js" ],
        detect: function(reader) {
            return reader.length() >= 564 && reader.matches(0, "!BDN") && (reader.matches(8, "SM") || reader.matches(8, "SO"));
        },
        parse: function(reader) { return parsePst(reader); }
    }),

    new FileFormat({
        name: "FIT",
        description: "Sports device workout data.",
        extensions: [ "fit" ],
        wikiTitle: "FIT (file format)",
        scripts: [ "formats/trackMap.js", "formats/fileFit.js" ],
        detect: function(reader) {
            return reader.length() >= 14 && (reader.byteAt(0) === 12 || reader.byteAt(0) === 14) && reader.matches(8, ".FIT");
        },
        parse: function(reader) { return parseFit(reader); }
    }),

    new FileFormat({
        name: "PDB",
        description: "Palm OS database.",
        extensions: [ "pdb", "prc", "mobi", "azw" ],
        wikiTitle: "Mobipocket",
        archiveTitle: "PDB (Palm)",
        scripts: [ ...METADATA_SCRIPTS, "formats/html.js", "formats/filePalm.js" ],
        detect: function(reader) {
            // There's no signature, except for the types of common e-books. The records start right after their list.
            const count = reader.length() >= 86 ? reader.ushortBeAt(76) : 0;
            if (count === 0 || !/^(BOOKMOBI|TEXtREAd|PNRdPPrs|TEXtTlDc|ToGoToGo|DataPlkr|BVokBDIC)$/.test(reader.getAsciiStringAt(60, 8))) {
                return false;
            }
            const start = reader.uintBeAt(78) - 78 - count * 8;
            return start >= 0 && start < 65536;
        },
        parse: function(reader) { return parsePalm(reader); }
    }),

    new FileFormat({
        name: "RBXL",
        description: "Roblox place or model.",
        extensions: [ "rbxl", "rbxm" ],
        wikiTitle: "Roblox Studio",
        scripts: [ "codecs/compression.js", "formats/tiff.js", "codecs/zstd.js", "formats/fileRbx.js" ],
        detect: function(reader) {
            return reader.matches(0, "<roblox!\x89\xFF\r\n\x1A\n");
        },
        parse: function(reader) { return parseRbx(reader); }
    }),

    new FileFormat({
        name: "RGT",
        description: "Yamaha keyboard registration data.",
        extensions: [ "rgt" ],
        wikiTitle: "Yamaha Corporation",
        scripts: [ "formats/tiff.js", "formats/fileRgt.js" ],
        detect: function(reader) {
            return reader.matches(0, "SpfF") && reader.matches(8, "RGST");
        },
        parse: function(reader) { return parseRgt(reader); }
    }),

    new FileFormat({
        name: "Thumbcache",
        description: "Windows Explorer thumbnail cache.",
        extensions: [ "db" ],
        wikiTitle: "Windows thumbnail cache",
        archiveTitle: "Windows thumbnail cache",
        scripts: METADATA_SCRIPTS.concat("formats/fileThumbcache.js"),
        detect: function(reader) {
            return reader.matches(0, "CMMM") && reader.uintLeAt(4) < 0x100;
        },
        parse: function(reader) { return parseThumbcache(reader); }
    }),

    new FileFormat({
        name: "STL",
        description: "Stereolithography 3D model.",
        extensions: [ "stl" ],
        wikiTitle: "STL (file format)",
        archiveTitle: "STL",
        scripts: [ "formats/tiff.js", "codecs/models.js", "formats/fileStl.js" ],
        detect: function(reader) {
            // Binary files have no signature, but their size depends on the number of triangles.
            const count = reader.length() > 84 ? reader.uintLeAt(80) : 0;
            return isStlText(reader) || (count > 0 && count < 0x5000000 && reader.length() === 84 + count * 50);
        },
        parse: function(reader) { return parseStl(reader); }
    }),

    new FileFormat({
        name: "PLY",
        description: "Polygon File Format 3D model.",
        extensions: [ "ply" ],
        wikiTitle: "PLY (file format)",
        archiveTitle: "PLY",
        scripts: [ "formats/tiff.js", "codecs/models.js", "formats/filePly.js" ],
        detect: function(reader) { return /^ply\s+(comment|format|obj_info)\b/.test(reader.getStringAt(0, 20, "latin1")); },
        parse: function(reader) { return parsePly(reader); }
    }),

    new FileFormat({
        name: "OBJ",
        description: "Wavefront 3D model.",
        extensions: [ "obj" ],
        wikiTitle: "Wavefront .obj file",
        archiveTitle: "Wavefront OBJ",
        scripts: [ "formats/tiff.js", "codecs/models.js", "formats/fileObj.js" ],
        detect: function(reader) {
            // There can be long comments at the start.
            const text = reader.getStringAt(0, 8192, "latin1");
            return /^v[ \t]+-?[\d.][\d.eE+-]*[ \t]+-?[\d.][\d.eE+-]*[ \t]+-?[\d.]/m.test(text) && /^\s*(#[^\r\n]*[\r\n\s]+|(mtllib|usemtl|o|g|s)[ \t][^\r\n]*[\r\n\s]+)*v[ \t]/.test(text);
        },
        parse: function(reader) { return parseObj(reader); }
    }),

    new FileFormat({
        name: "glTF",
        description: "GL Transmission Format 3D model.",
        extensions: [ "glb", "gltf" ],
        wikiTitle: "glTF",
        archiveTitle: "GlTF",
        scripts: [ "codecs/color.js", "formats/tiff.js", "codecs/models.js", "formats/fileGltf.js" ],
        detect: function(reader) {
            if (reader.matches(0, "glTF")) {
                return reader.uintLeAt(4) > 0 && reader.uintLeAt(4) < 10;
            }
            const text = reader.matches(0, "{") ? reader.getStringAt(0, 65536, "latin1") : "";
            return /"asset"\s*:\s*\{[^}]*"version"/.test(text) && /"(accessors|meshes|nodes|scenes|buffers)"\s*:/.test(text);
        },
        parse: function(reader) { return parseGltf(reader); }
    }),

    new FileFormat({
        name: "FBX",
        description: "Filmbox 3D model.",
        extensions: [ "fbx" ],
        wikiTitle: "FBX",
        archiveTitle: "FBX",
        scripts: METADATA_SCRIPTS.concat("codecs/models.js", "formats/innerFile.js", "formats/fileFbx.js"),
        detect: function(reader) {
            return reader.matches(0, "Kaydara FBX Binary  ") || (reader.matches(0, ";") && /^; FBX \d+\.\d+\.\d+ project file/.test(reader.getStringAt(0, 100, "latin1"))) || /^(;[^\r\n]*\s+)+FBXHeaderExtension:/.test(reader.matches(0, ";") ? reader.getStringAt(0, 1000, "latin1") : "");
        },
        parse: function(reader) { return parseFbx(reader); }
    }),

    new FileFormat({
        name: "X",
        description: "DirectX 3D model.",
        extensions: [ "x" ],
        wikiTitle: "DirectX",
        archiveTitle: "X (DirectX)",
        scripts: METADATA_SCRIPTS.concat("codecs/models.js", "formats/fileX.js"),
        detect: function(reader) { return /^xof \d{4}(txt |bin |tzip|bzip)00(32|64)/.test(reader.getStringAt(0, 16, "latin1")); },
        parse: function(reader) { return parseX(reader); }
    }),

    new FileFormat({
        name: "LWO",
        description: "LightWave 3D model.",
        extensions: [ "lwo", "lw" ],
        wikiTitle: "LightWave 3D",
        scripts: METADATA_SCRIPTS.concat("codecs/models.js", "formats/fileLwo.js"),
        detect: function(reader) { return reader.matches(0, "FORM") && /^LW(OB|LO|O2|O3)$/.test(reader.getStringAt(8, 4, "latin1")); },
        parse: function(reader) { return parseLwo(reader); }
    }),

    new FileFormat({
        name: "Maya",
        description: "Autodesk Maya 3D scene.",
        extensions: [ "ma", "mb" ],
        wikiTitle: "Autodesk Maya",
        archiveTitle: "Maya scene",
        scripts: METADATA_SCRIPTS.concat("codecs/models.js", "formats/fileMaya.js"),
        detect: function(reader) {
            return /^\/\/Maya ASCII/.test(reader.getStringAt(0, 20, "latin1")) || (reader.matches(0, "FOR4") && reader.matches(8, "Maya")) || (reader.matches(0, "FOR8") && reader.matches(16, "Maya"));
        },
        parse: function(reader) { return parseMaya(reader); }
    }),

    new FileFormat({
        name: "VDB",
        description: "OpenVDB volume.",
        extensions: [ "vdb" ],
        wikiTitle: "OpenVDB",
        scripts: METADATA_SCRIPTS.concat("codecs/halfFloat.js", "codecs/models.js", "codecs/volumes.js", "formats/fileVdb.js"),
        detect: function(reader) { return reader.matches(0, " BDV\0\0\0\0"); },
        parse: function(reader) { return parseVdb(reader); }
    }),

    new FileFormat({
        name: "CLIP",
        description: "Clip Studio Paint drawing.",
        extensions: [ "clip" ],
        wikiTitle: "Clip Studio Paint",
        scripts: [ "formats/innerFile.js", "formats/fileSqlite.js", "formats/fileClip.js" ],
        detect: function(reader) { return reader.matches(0, "CSFCHUNK"); },
        parse: function(reader) { return parseClip(reader); }
    }),

    new FileFormat({
        name: "SKP",
        description: "SketchUp 3D model.",
        extensions: [ "skp" ],
        wikiTitle: "SketchUp",
        archiveTitle: "SKP",
        scripts: METADATA_SCRIPTS.concat("formats/innerFile.js", "codecs/models.js", "formats/fileSkp.js"),
        detect: function(reader) { return reader.matches(0, "\xFF\xFE\xFF\x0ES\0k\0e\0t\0c\0h\0U\0p\0 \0M\0o\0d\0e\0l\0"); },
        parse: function(reader) { return parseSkp(reader); }
    }),

    new FileFormat({
        name: "ZTL",
        description: "ZBrush tool.",
        extensions: [ "ztl" ],
        wikiTitle: "ZBrush",
        scripts: [ "formats/fileZtl.js" ],
        detect: function(reader) { return reader.matches(0, "ZBrush File") && reader.matches(48, "ZBM"); },
        parse: function(reader) { return parseZtl(reader); }
    }),

    new FileFormat({
        name: "DWG",
        description: "AutoCAD drawing.",
        extensions: [ "dwg" ],
        wikiTitle: ".dwg",
        archiveTitle: "DWG",
        scripts: METADATA_SCRIPTS.concat("formats/innerFile.js", "formats/fileDwg.js"),
        detect: function(reader) { return /^(AC1(00[1-9]|01[0-58]|02[147]|032)|(MC0\.0|AC1\.2|AC1\.40|AC1\.50|AC2\.10))\0*$/.test(reader.getStringAt(0, 6, "latin1")) && reader.length() > 100 && reader.byteAt(6) === 0; },
        parse: function(reader) { return parseDwg(reader); }
    }),

    // Starts with the name of a file, which could look like the signature of any other format. So this
    // needs to come first.
    new FileFormat({
        name: "TAR",
        description: "Unix tar archive.",
        extensions: [ "tar", "ova" ],
        useExtension: true,
        wikiTitle: "Tar (computing)",
        scripts: [ "codecs/compression.js", "formats/tiff.js", "formats/fileTar.js" ],
        detect: function(reader) { return looksLikeTar(reader, 0); },
        parse: function(reader) { return parseTar(reader); }
    }),

    new FileFormat({
        name: "DICOM",
        description: "Digital Imaging and Communications in Medicine.",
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
        description: "Joint Photographic Experts Group.",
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
        description: "Portable Network Graphics.",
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
        description: "Graphics Interchange Format.",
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
        description: "Tagged Image File Format.",
        extensions: [ "tif", "tiff", "dng", "nef", "nrw", "arw", "sr2", "srf", "pef", "srw", "kdc", "dcr", "mos", "3fr", "erf", "mef", "iiq" ],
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
                case "crx ":
                    return { name: "CR3", description: "Canon raw image.", extensions: [ "cr3" ], wikiTitle: "Raw image format", native: null };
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
        name: "MKV",
        description: "Matroska or WebM audio/video.",
        extensions: [ "mkv", "mka", "mks", "mk3d", "webm" ],
        wikiTitle: "Matroska",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileFlac.js", "formats/fileOgg.js", "formats/fileMov.js", "formats/fileRiff.js", "formats/matroskaTags.js", "formats/fileMkv.js"),
        native: "video",
        mimeType: "video/x-matroska",
        detect: function(reader) {
            if (!reader.matches(0, [ 0x1A, 0x45, 0xDF, 0xA3 ])) {
                return false;
            }
            const isWebm = reader.indexOf([ 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6D ], 4, 128) > 0;
            return !isWebm || { name: "WebM", description: "WebM audio/video.", extensions: [ "webm" ], wikiTitle: "WebM", mimeType: "video/webm" };
        },
        parse: function(reader) { return parseMkv(reader); }
    }),

    new FileFormat({
        name: "BPG",
        description: "Better Portable Graphics format.",
        extensions: [ "bpg" ],
        wikiTitle: "Better Portable Graphics",
        scripts: METADATA_SCRIPTS.concat("formats/videoStreams.js", "formats/fileBpg.js"),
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
        name: "JXL",
        description: "JPEG XL image.",
        extensions: [ "jxl" ],
        wikiTitle: "JPEG XL",
        scripts: METADATA_SCRIPTS.concat("codecs/brotliDictionary.js", "codecs/brotli.js", "formats/fileJxl.js"),
        native: "image",
        mimeType: "image/jxl",
        detect: function(reader) {
            // A container, or only the image data
            return reader.matches(0, [ 0, 0, 0, 12, 0x4A, 0x58, 0x4C, 0x20, 13, 10, 0x87, 10 ]) || (reader.length() > 4 && reader.matches(0, [ 0xFF, 0x0A ]));
        },
        parse: function(reader) { return parseJxl(reader); }
    }),

    new FileFormat({
        name: "JPEG 2000",
        description: "Successor to JPEG.",
        extensions: [ "jp2", "j2k", "j2c", "jpc", "jpf", "jpx" ],
        wikiTitle: "JPEG 2000",
        scripts: METADATA_SCRIPTS.concat("codecs/jpeg2000.js", "formats/fileJp2.js"),
        native: "image",
        mimeType: "image/jp2",
        detect: function(reader) {
            return reader.matches(0, [ 0, 0, 0, 12, 0x6A, 0x50, 0x20, 0x20, 0x0D, 0x0A, 0x87, 0x0A ]) || reader.matches(0, [ 0xFF, 0x4F, 0xFF, 0x51 ]);
        },
        parse: function(reader) { return parseJp2(reader); }
    }),

    new FileFormat({
        name: "IFF",
        description: "Interchange File Format, used mostly on the Amiga.",
        extensions: [ "iff", "ilbm", "lbm", "acbm", "deep", "rgb8", "rgbn", "ham", "ham6", "ham8" ],
        wikiTitle: "Interchange File Format",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/iffDecoders.js", "formats/fileIff.js"),
        detect: function(reader) {
            if (reader.length() < 12) {
                return false;
            }
            if (reader.matches(0, "LIST") || reader.matches(0, "CAT ")) {
                // Text files can also start with these words.
                return reader.uintBeAt(4) <= reader.length() && /^[A-Z0-9 ]{4}$/.test(reader.getAsciiStringAt(8, 4));
            }
            if (reader.matches(0, "FCY!") && reader.matches(8, "ILBM")) {
                return { name: "FCY", description: "Collection of Amiga images.", extensions: [ "fcy" ], wikiTitle: "ILBM" };
            }
            if (!reader.matches(0, "FORM")) {
                return false;
            }
            switch (reader.getAsciiStringAt(8, 4)) {
                case "ILBM":
                case "PBM ":
                case "ACBM":
                    return { name: "ILBM", description: "Amiga or Deluxe Paint image.", wikiTitle: "ILBM" };
                case "DEEP":
                case "TVPP":
                    return { name: "DEEP", description: "TVPaint image." };
                case "RGBN":
                case "RGB8":
                    return { name: "RGB8", description: "Turbo Silver or Imagine image." };
                case "8SVX":
                    return { name: "8SVX", description: "Amiga audio.", wikiTitle: "8SVX" };
                case "AIFF":
                case "AIFC":
                    return { name: "AIFF", description: "Audio Interchange File Format.", extensions: [ "aiff", "aif", "aifc" ], wikiTitle: "Audio Interchange File Format",
                        native: "audio", mimeType: "audio/aiff" };
            }
            return /^[A-Z0-9 ]{4}$/.test(reader.getAsciiStringAt(8, 4));
        },
        parse: function(reader) { return parseIff(reader); }
    }),

    new FileFormat({
        name: "MacPaint",
        description: "Monochrome image from early Macintosh.",
        extensions: [ "mac", "pntg" ],
        wikiTitle: "MacPaint",
        scripts: METADATA_SCRIPTS.concat("formats/fileMacPaint.js"),
        detect: function(reader) {
            return (reader.matches(0x41, "PNTG") && reader.byteAt(0) === 0)
                // Without a MacBinary header, a file starts with its version and the usual patterns.
                || ((reader.matches(0, [ 0, 0, 0, 2 ]) || reader.matches(0, [ 0, 0, 0, 3 ]))
                    && reader.matches(4, [ 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xDD, 0xFF, 0x77, 0xFF, 0xDD, 0xFF, 0x77, 0xFF ]));
        },
        parse: function(reader) { return parseMacPaint(reader); }
    }),

    new FileFormat({
        name: "FITS",
        description: "Flexible Image Transport System.",
        extensions: [ "fits", "fit", "fts", "fz" ],
        wikiTitle: "FITS",
        scripts: METADATA_SCRIPTS.concat("formats/fitsCompression.js", "formats/fileFits.js"),
        detect: function(reader) {
            return reader.matches(0, "SIMPLE  =");
        },
        parse: function(reader) { return parseFits(reader); }
    }),

    new FileFormat({
        name: "SER",
        description: "Lucam Recorder video.",
        extensions: [ "ser" ],
        scripts: [ "codecs/demosaic.js", "formats/fileSer.js" ],
        detect: function(reader) {
            return reader.matches(0, "LUCAM-RECORDER");
        },
        parse: function(reader) { return parseSer(reader); }
    }),

    new FileFormat({
        name: "CINE",
        description: "Video from Phantom high-speed cameras.",
        extensions: [ "cine", "cin" ],
        scripts: METADATA_SCRIPTS.concat("codecs/demosaic.js", "formats/fileCine.js"),
        detect: function(reader) {
            return reader.length() >= 44 && reader.matches(0, [ 0x43, 0x49, 44, 0 ]) && reader.ushortLeAt(4) <= 2 && reader.ushortLeAt(6) <= 1 && reader.uintLeAt(24) >= 44;
        },
        parse: function(reader) { return parseCine(reader); }
    }),

    new FileFormat({
        name: "DDS",
        description: "DirectX texture.",
        extensions: [ "dds" ],
        wikiTitle: "DirectDraw Surface",
        scripts: [ "codecs/color.js", "codecs/textures.js", "formats/fileDds.js" ],
        detect: function(reader) {
            return reader.matches(0, [ 0x44, 0x44, 0x53, 0x20, 124, 0, 0, 0 ]);
        },
        parse: function(reader) { return parseDds(reader); }
    }),

    new FileFormat({
        name: "CRN",
        description: "Texture of the Crunch library.",
        extensions: [ "crn" ],
        archiveTitle: "Crunch",
        scripts: [ "codecs/color.js", "codecs/textures.js", "formats/fileCrn.js" ],
        detect: function(reader) {
            // The size of the header depends on the number of levels.
            return reader.matches(0, "Hx") && reader.byteAt(16) > 0 && reader.byteAt(16) <= 16 && reader.ushortBeAt(2) === 70 + reader.byteAt(16) * 4;
        },
        parse: function(reader) { return parseCrn(reader); }
    }),

    new FileFormat({
        name: "FLIF",
        description: "Free Lossless Image Format.",
        extensions: [ "flif" ],
        wikiTitle: "Free Lossless Image Format",
        scripts: METADATA_SCRIPTS.concat("codecs/flif.js", "formats/fileFlif.js"),
        detect: function(reader) {
            // The type tells about interlacing, animation and the number of channels.
            return reader.length() > 8 && reader.matches(0, "FLIF") && "134ACDQSTacdqst".indexOf(String.fromCharCode(reader.byteAt(4))) >= 0 && reader.byteAt(5) >= 0x30 && reader.byteAt(5) <= 0x32;
        },
        parse: function(reader) { return parseFlif(reader); }
    }),

    new FileFormat({
        name: "MNG",
        description: "Animated PNG and JPEG images.",
        extensions: [ "mng" ],
        wikiTitle: "Multiple-image Network Graphics",
        scripts: METADATA_SCRIPTS.concat("formats/mngDecoder.js", "formats/fileMng.js"),
        detect: function(reader) {
            if (reader.matches(0, [ 0x8B, 0x4A, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A ])) {
                return { name: "JNG", description: "JPEG image with transparency.", extensions: [ "jng" ], wikiTitle: "JPEG Network Graphics" };
            }
            return reader.matches(0, [ 0x8A, 0x4D, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A ]);
        },
        parse: function(reader) { return parseMng(reader); }
    }),

    new FileFormat({
        name: "ART",
        description: "Johnson-Grace image, used by AOL.",
        extensions: [ "art" ],
        wikiTitle: "ART image file format",
        scripts: [ "codecs/art.js", "formats/metadata.js", "formats/fileArt.js" ],
        detect: function(reader) {
            return reader.matches(0, "JG") && reader.length() > 16 && reader.byteAt(2) <= 4 && reader.byteAt(3) >= 0xC;
        },
        parse: function(reader) { return parseArt(reader); }
    }),

    new FileFormat({
        name: "PSP",
        description: "Paint Shop Pro image.",
        extensions: [ "psp", "pspimage", "tub", "psptube", "pspbrush", "pspframe" ],
        wikiTitle: "PaintShop Pro",
        scripts: METADATA_SCRIPTS.concat("formats/filePsp.js"),
        detect: function(reader) {
            return reader.matches(0, "Paint Shop Pro Image File");
        },
        parse: function(reader) { return parsePsp(reader); }
    }),

    new FileFormat({
        name: "LFP",
        description: "Lytro light field picture.",
        extensions: [ "lfp", "lfr" ],
        wikiTitle: "Lytro",
        scripts: METADATA_SCRIPTS.concat("codecs/demosaic.js", "formats/fileLfp.js"),
        detect: function(reader) {
            return reader.matches(0, [ 0x89, 0x4C, 0x46, 0x50, 0x0D, 0x0A, 0x1A, 0x0A ]);
        },
        parse: function(reader) { return parseLfp(reader); }
    }),

    new FileFormat({
        name: "WMF",
        description: "Windows Metafile.",
        extensions: [ "wmf" ],
        wikiTitle: "Windows Metafile",
        scripts: [ "formats/fileWmf.js", "formats/wmfPlayer.js" ],
        detect: function(reader) {
            // There can be another header in front of it.
            const start = reader.matches(0, [ 0xD7, 0xCD, 0xC6, 0x9A ]) ? 22 : 0;
            return reader.length() >= start + 24 && [ 1, 2 ].includes(reader.ushortLeAt(start)) && reader.ushortLeAt(start + 2) === 9 && [ 0x100, 0x300 ].includes(reader.ushortLeAt(start + 4));
        },
        parse: function(reader) { return parseWmf(reader); }
    }),

    new FileFormat({
        name: "EMF",
        description: "Windows Enhanced Metafile.",
        extensions: [ "emf" ],
        wikiTitle: "Windows Metafile",
        archiveTitle: "Enhanced Metafile",
        scripts: [ "formats/metadata.js", "formats/wmfPlayer.js", "formats/fileWmf.js", "formats/emfPlayer.js", "formats/fileEmf.js" ],
        detect: function(reader) {
            return reader.length() >= 88 && reader.uintLeAt(0) === 1 && reader.matches(40, " EMF");
        },
        parse: function(reader) { return parseEmf(reader); }
    }),

    new FileFormat({
        name: "EXR",
        description: "OpenEXR image.",
        extensions: [ "exr" ],
        wikiTitle: "OpenEXR",
        archiveTitle: "OpenEXR",
        scripts: [ "codecs/compression.js", "codecs/halfFloat.js", "formats/tiff.js", "formats/metadata.js", "formats/fileExr.js" ],
        detect: function(reader) {
            return reader.length() >= 16 && reader.matches(0, [ 0x76, 0x2F, 0x31, 0x01 ]);
        },
        parse: function(reader) { return parseExr(reader); }
    }),

    new FileFormat({
        name: "PXF",
        description: "Pulse Microsystems embroidery design.",
        extensions: [ "pxf" ],
        scripts: METADATA_SCRIPTS.concat("formats/filePxf.js"),
        detect: function(reader) {
            return reader.matches(0, "PMLPXF");
        },
        parse: function(reader) { return parsePxf(reader); }
    }),

    new FileFormat({
        name: "CAM",
        description: "Casio CAM photo.",
        extensions: [ "cam" ],
        archiveTitle: "Casio CAM",
        scripts: METADATA_SCRIPTS.concat("formats/fileCasio.js"),
        detect: function(reader) {
            // The number of parts, and the position of the first one's fields
            return reader.matches(0, [ 0x07, 0x20, 0x4D, 0x4D, 0x00 ]) && reader.byteAt(5) > 0 && reader.byteAt(5) < 32;
        },
        parse: function(reader) { return parseCasio(reader); }
    }),

    new FileFormat({
        name: "411",
        description: "Sony Mavica thumbnail image.",
        extensions: [ "411" ],
        useExtension: true,
        wikiTitle: "Mavica",
        scripts: [ "formats/fileMavica.js" ],
        parse: function(reader) { return parseMavica(reader); }
    }),

    new FileFormat({
        name: "ICC",
        description: "Color profile.",
        extensions: [ "icc", "icm" ],
        wikiTitle: "ICC profile",
        archiveTitle: "ICC profile",
        scripts: METADATA_SCRIPTS,
        detect: function(reader) {
            return reader.matches(36, "acsp") && reader.uintBeAt(0) >= 132 && reader.uintBeAt(128) < 1000;
        },
        parse: function(reader) {
            const results = new ResultNode("ICC structure");
            addIccProfile(results, reader.bytesAt(0));
            return results.nodes[0];
        }
    }),

    new FileFormat({
        name: "SWF",
        description: "Flash animation.",
        extensions: [ "swf" ],
        wikiTitle: "SWF",
        archiveTitle: "SWF",
        scripts: METADATA_SCRIPTS.concat("codecs/lzma.js", "formats/swfShapes.js", "formats/swfPlayer.js", "formats/fileSwf.js"),
        detect: function(reader) {
            const version = reader.byteAt(3);
            if (!(version >= 1 && version <= 60) || reader.uintLeAt(4) < 16) {
                return false;
            }
            // The number of bits of the frame size, or the headers of the compressed data
            return (reader.matches(0, "FWS") && (reader.byteAt(8) & 7) + (reader.byteAt(8) >> 3) > 0 && reader.uintLeAt(4) < 0x20000000) || (reader.matches(0, "CWS") && (reader.byteAt(8) & 15) === 8 && reader.ushortBeAt(8) % 31 === 0)
                || (reader.matches(0, "ZWS") && version >= 13);
        },
        parse: function(reader) { return parseSwf(reader); }
    }),

    new FileFormat({
        name: "CUT",
        description: "Dr. Halo image.",
        extensions: [ "cut" ],
        useExtension: true,
        wikiTitle: "Dr. Halo",
        scripts: [ "formats/fileCut.js" ],
        parse: function(reader) { return parseCut(reader); }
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
        name: "QOI",
        description: "Quite OK Image format.",
        extensions: [ "qoi" ],
        wikiTitle: "QOI (image format)",
        scripts: [ "formats/fileQoi.js" ],
        detect: function(reader) {
            return reader.matches(0, "qoif") && reader.length() >= 14;
        },
        parse: function(reader) { return parseQoi(reader); }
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
        name: "EXE",
        description: "Windows, DOS, or OS/2 executable.",
        extensions: [ "exe", "dll", "ocx", "sys", "scr", "cpl", "drv", "fon", "efi", "mui", "ax", "acm", "vxd", "386", "vbx", "icl" ],
        wikiTitle: "Portable Executable",
        scripts: METADATA_SCRIPTS.concat("formats/fileIco.js", "formats/exeResources.js", "formats/exeNet.js", "formats/exeSignature.js", "formats/fileExe.js"),
        detect: looksLikeExe,
        parse: function(reader) { return parseExe(reader); }
    }),

    new FileFormat({
        name: "ELF",
        description: "Program or library for Linux and other systems.",
        extensions: [ "elf", "so", "o", "ko", "axf", "prx" ],
        wikiTitle: "Executable and Linkable Format",
        scripts: METADATA_SCRIPTS.concat("formats/exeSignature.js", "formats/fileExe.js", "formats/fileElf.js"),
        detect: function(reader) {
            return reader.length() >= 52 && reader.matches(0, "\x7FELF") && [ 1, 2 ].includes(reader.byteAt(4)) && [ 1, 2 ].includes(reader.byteAt(5));
        },
        parse: function(reader) { return parseElf(reader); }
    }),

    new FileFormat({
        name: "Mach-O",
        description: "Program or library for macOS or iOS.",
        extensions: [ "dylib", "bundle", "macho" ],
        wikiTitle: "Mach-O",
        archiveTitle: "Mach-O",
        scripts: METADATA_SCRIPTS.concat("formats/exeSignature.js", "formats/fileExe.js", "formats/fileMachO.js"),
        detect: function(reader) {
            if (reader.length() < 28) {
                return false;
            }
            const magic = reader.uintBeAt(0);
            // Java classes start in the same way as universal files, but with a version number that is at least 45.
            if (magic === 0xCAFEBABE || magic === 0xCAFEBABF) {
                const count = reader.uintBeAt(4);
                return count > 0 && count < 40 && [ 1, 6, 7, 11, 12, 13, 14, 15, 16, 18 ].includes(reader.uintBeAt(8) & 0xFFFFFF);
            }
            return magic === 0xFEEDFACE || magic === 0xFEEDFACF || magic === 0xCEFAEDFE || magic === 0xCFFAEDFE;
        },
        parse: function(reader) { return parseMachO(reader); }
    }),

    new FileFormat({
        name: "BMP",
        description: "Windows or OS/2 bitmap.",
        extensions: [ "bmp", "dib" ],
        wikiTitle: "BMP file format",
        scripts: METADATA_SCRIPTS.concat("codecs/ccitt.js"),
        native: "image",
        detect: function(reader) {
            const isArray = reader.matches(0, "BA"), start = isArray ? 14 : 0;
            if (!looksLikeBmp(reader, start)) {
                return false;
            }
            const type = reader.getAsciiStringAt(start, 2);
            if (type === "CI" || type === "IC") {
                return { name: "OS/2 icon", description: "OS/2 icon.", extensions: [ "ico" ], archiveTitle: "OS/2 Icon", native: null };
            } else if (type === "CP" || type === "PT") {
                return { name: "OS/2 pointer", description: "OS/2 mouse pointer.", extensions: [ "ptr" ], archiveTitle: "OS/2 Pointer", native: null };
            }
            return isArray ? { description: "Array of OS/2 bitmaps.", archiveTitle: "OS/2 Bitmap Array", native: null } : true;
        },
        parse: function(reader) { return parseBmp(reader); }
    }),

    new FileFormat({
        name: "CDR",
        description: "CorelDRAW drawing.",
        extensions: [ "cdr", "cdt", "cdx", "pat", "cpx", "cmx" ],
        wikiTitle: "CorelDRAW",
        scripts: [ "codecs/compression.js", "codecs/color.js", "formats/cdrRenderer.js", "formats/fileCdr.js", "formats/fileCmx.js" ],
        detect: function(reader) {
            if (reader.matches(0, "CDRCOMP1") || reader.matches(0, "CDRCOMP2")) {
                return reader.length() > 16;
            }
            if (reader.matches(0, "RIFF") && reader.length() >= 16) {
                const type = reader.getAsciiStringAt(8, 4);
                if (type === "CMX1") {
                    return { name: "CMX", description: "Corel Presentation Exchange (CMX) drawing.", extensions: [ "cmx" ], wikiTitle: "Corel Presentation Exchange" };
                }
                return /^cdr[0-9A-Z ]$/i.test(type) || /^CD(ST|T[0-9A-Z])$/.test(type);
            }
            // CorelDRAW 1 and 2: "WL", the version, then offsets within the file
            return reader.matches(0, "WL") && reader.byteAt(2) >= 0x61 && reader.byteAt(3) === 0 && reader.length() > 0x40
                && reader.uintLeAt(4) < reader.length() && reader.uintLeAt(8) < reader.length();
        },
        parse: function(reader) { return parseCdr(reader); }
    }),

    new FileFormat({
        name: "DXF",
        description: "AutoCAD Drawing Exchange Format.",
        extensions: [ "dxf" ],
        wikiTitle: "AutoCAD DXF",
        scripts: [ "formats/dxfText.js", "formats/dxfRenderer.js", "formats/fileDxf.js" ],
        detect: function(reader) {
            if (reader.matches(0, "AutoCAD Binary DXF\r\n\x1A\0")) {
                return true;
            }
            // Text files start with a section, which can be preceded by comments.
            var start = reader.getAsciiStringAt(0, Math.min(reader.length(), 4096));
            return /^(\xEF\xBB\xBF)?\s*(999[ \t]*(\r\n?|\n)[^\r\n]*(\r\n?|\n)\s*)*0[ \t]*(\r\n?|\n)[ \t]*SECTION\s/i.test(start);
        },
        parse: function(reader) { return parseDxf(reader); }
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
            return true;
        },
        parse: function(reader) { return parseRiff(reader); }
    }),

    new FileFormat({
        name: "MPEG-TS",
        description: "MPEG transport stream.",
        extensions: [ "ts", "m2ts", "mts", "m2t", "tp", "trp", "tod" ],
        wikiTitle: "MPEG transport stream",
        archiveTitle: "MPEG Transport Stream",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/videoStreams.js", "formats/fileMpeg.js", "formats/fileMpegTs.js"),
        native: "video",
        mimeType: "video/mp2t",
        detect: function(reader) { return findTransportPackets(reader, 0) !== null; },
        parse: function(reader) { return parseMpegTs(reader); }
    }),

    new FileFormat({
        name: "MPEG",
        description: "MPEG-1 or MPEG-2 video.",
        extensions: [ "mpg", "mpeg", "mpe", "vob", "m1v", "m2v", "m2p", "mpv" ],
        useExtension: true,
        wikiTitle: "MPEG program stream",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/videoStreams.js", "formats/fileMpeg.js"),
        native: "video",
        mimeType: "video/mpeg",
        detect: function(reader) {
            // There can be any number of zeros in front of a start code (0, 0, 1, and the type).
            var length = reader.length(), position = 0;
            while (position < Math.min(length, 4096) && reader.byteAt(position) === 0) {
                position++;
            }
            if (position < 2 || position + 12 > length || reader.byteAt(position) !== 1) {
                return false;
            }
            var type = reader.byteAt(position + 1), next = reader.byteAt(position + 2);
            if (type === 0xBA) {
                return (next & 0xF1) === 0x21 || (next & 0xC4) === 0x44;
            }
            if (type === 0xB3) {
                // Check the size, aspect ratio, frame rate, and a bit that is always set.
                var size = reader.uintBeAt(position + 2), code = size & 0xFF;
                return size >>> 20 > 0 && (size >>> 8 & 0xFFF) > 0 && code >> 4 > 0 && (code & 15) > 0 && (reader.byteAt(position + 8) & 0x20) !== 0;
            }
            // Packets of audio or video can also come without a pack around them.
            return type >= 0xBB && reader.matches(position + 4 + reader.ushortBeAt(position + 2), [ 0, 0, 1 ]);
        },
        parse: function(reader) { return parseMpeg(reader); }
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
        name: "CRW",
        description: "Canon raw image.",
        extensions: [ "crw" ],
        wikiTitle: "Raw image format",
        scripts: METADATA_SCRIPTS.concat("formats/fileRaw.js"),
        detect: function(reader) {
            return reader.matches(6, "HEAPCCDR") && (reader.matches(0, "II") || reader.matches(0, "MM"));
        },
        parse: function(reader) { return parseCrw(reader); }
    }),

    new FileFormat({
        name: "MRW",
        description: "Minolta raw image.",
        extensions: [ "mrw" ],
        wikiTitle: "Raw image format",
        scripts: METADATA_SCRIPTS.concat("formats/fileRaw.js"),
        detect: function(reader) {
            return reader.matches(0, "\0MRM");
        },
        parse: function(reader) { return parseMrw(reader); }
    }),

    new FileFormat({
        name: "X3F",
        description: "Sigma raw image.",
        extensions: [ "x3f" ],
        wikiTitle: "Raw image format",
        scripts: METADATA_SCRIPTS.concat("formats/fileRaw.js"),
        detect: function(reader) {
            return reader.matches(0, "FOVb");
        },
        parse: function(reader) { return parseX3f(reader); }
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
        name: "AU",
        description: "Sun or NeXT audio.",
        extensions: [ "au", "snd" ],
        wikiTitle: "Au file format",
        scripts: [ "codecs/pcm.js", "formats/fileAu.js" ],
        detect: function(reader) {
            return reader.length() >= 24 && (reader.matches(0, ".snd") || reader.matches(0, "dns."));
        },
        parse: function(reader) { return parseAu(reader); }
    }),

    new FileFormat({
        name: "VOC",
        description: "Creative Voice audio, used by Sound Blaster cards.",
        extensions: [ "voc" ],
        wikiTitle: "Creative Voice file",
        archiveTitle: "Creative Voice File",
        scripts: [ "codecs/pcm.js", "formats/fileVoc.js" ],
        detect: function(reader) {
            return reader.length() >= 26 && reader.matches(0, "Creative Voice File\x1A");
        },
        parse: function(reader) { return parseVoc(reader); }
    }),

    new FileFormat({
        name: "QOA",
        description: "Quite OK Audio format.",
        extensions: [ "qoa" ],
        scripts: [ "codecs/pcm.js", "formats/fileQoa.js" ],
        detect: function(reader) {
            return reader.length() >= 16 && reader.matches(0, "qoaf");
        },
        parse: function(reader) { return parseQoa(reader); }
    }),

    new FileFormat({
        name: "CAF",
        description: "Apple Core Audio.",
        extensions: [ "caf" ],
        wikiTitle: "Core Audio Format",
        scripts: [ "codecs/pcm.js", "codecs/alac.js", "formats/fileCaf.js" ],
        detect: function(reader) {
            return reader.matches(0, "caff\0\x01");
        },
        parse: function(reader) { return parseCaf(reader); }
    }),

    new FileFormat({
        name: "MIDI",
        description: "Notes and other events for musical instruments.",
        extensions: [ "mid", "midi", "kar" ],
        wikiTitle: "MIDI",
        archiveTitle: "MIDI",
        scripts: [ "codecs/pcm.js", "formats/tiff.js", "formats/midiSynth.js", "formats/fileMidi.js" ],
        detect: function(reader) {
            return reader.length() >= 14 && reader.matches(0, "MThd") && reader.uintBeAt(4) >= 6;
        },
        parse: function(reader) { return parseMidi(reader); }
    }),

    new FileFormat({
        name: "RealMedia",
        description: "RealAudio or RealVideo.",
        extensions: [ "rm", "rmvb", "ra", "rv" ],
        wikiTitle: "RealMedia",
        archiveTitle: "RealMedia",
        scripts: [ "formats/fileRm.js" ],
        detect: function(reader) {
            return reader.length() >= 18 && (reader.matches(0, ".RMF\0\0\0") || reader.matches(0, ".ra\xFD\0"));
        },
        parse: function(reader) { return parseRm(reader); }
    }),

    new FileFormat({
        name: "ASF",
        description: "Windows Media audio or video.",
        extensions: [ "asf", "wmv", "wma" ],
        wikiTitle: "Advanced Systems Format",
        archiveTitle: "ASF",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileRiff.js", "formats/fileAsf.js"),
        detect: function(reader) {
            return reader.matches(0, [ 0x30, 0x26, 0xB2, 0x75, 0x8E, 0x66, 0xCF, 0x11, 0xA6, 0xD9, 0x00, 0xAA, 0x00, 0x62, 0xCE, 0x6C ]);
        },
        parse: function(reader) { return parseAsf(reader); }
    }),

    new FileFormat({
        name: "FLV",
        description: "Flash video.",
        extensions: [ "flv" ],
        wikiTitle: "Flash Video",
        scripts: METADATA_SCRIPTS.concat("codecs/pcm.js", "codecs/mp4Writer.js", "formats/fileMp3.js", "formats/videoStreams.js", "formats/fileMpeg.js", "formats/fileFlv.js"),
        detect: function(reader) {
            return reader.length() >= 13 && reader.matches(0, "FLV\x01") && reader.uintBeAt(5) >= 9 && reader.uintBeAt(5) < 256;
        },
        parse: function(reader) { return parseFlv(reader); }
    }),

    new FileFormat({
        name: "DAV",
        description: "Dahua security camera recording.",
        extensions: [ "dav" ],
        wikiTitle: "Dahua Technology",
        scripts: METADATA_SCRIPTS.concat("codecs/mp4Writer.js", "formats/fileMp3.js", "formats/videoStreams.js", "formats/fileMpeg.js", "formats/fileDav.js"),
        detect: function(reader) {
            return reader.length() >= 32 && reader.matches(0, "DHAV") && reader.byteAt(4) >= 0xF0;
        },
        parse: function(reader) { return parseDav(reader); }
    }),

    new FileFormat({
        name: "R3D",
        description: "RED camera raw video.",
        extensions: [ "r3d" ],
        wikiTitle: "Redcode",
        scripts: [ "codecs/jpeg2000.js", "codecs/demosaic.js", "formats/fileR3d.js" ],
        detect: function(reader) {
            return reader.length() > 324 && (reader.matches(4, "RED1") || reader.matches(4, "RED2"));
        },
        parse: function(reader) { return parseR3d(reader); }
    }),

    // This comes before MP3, because it can start with the same kind of tag.
    new FileFormat({
        name: "FLAC",
        description: "Free Lossless Audio Codec.",
        extensions: [ "flac", "fla" ],
        wikiTitle: "FLAC",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileOgg.js", "formats/fileFlac.js"),
        native: "audio",
        mimeType: "audio/flac",
        detect: function(reader) {
            if (reader.matches(0, "ID3") && reader.length() > 14) {
                // The size of the tag has 7 bits per byte.
                const size = reader.bytesAt(6, 4).reduce((sum, b) => sum * 128 + (b & 0x7F), 0);
                return reader.matches(10 + size, "fLaC") || (reader.byteAt(5) & 0x10) !== 0 && reader.matches(20 + size, "fLaC");
            }
            return reader.matches(0, "fLaC");
        },
        parse: function(reader) { return parseFlac(reader); }
    }),

    new FileFormat({
        name: "AAC",
        description: "Advanced Audio Coding.",
        extensions: [ "aac", "adts" ],
        wikiTitle: "Advanced Audio Coding",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/videoStreams.js", "formats/fileMpeg.js", "formats/fileAac.js"),
        native: "audio",
        mimeType: "audio/aac",
        detect: function(reader) {
            let position = 0;
            if (reader.matches(0, "ID3") && reader.length() > 14) {
                position = 10 + reader.bytesAt(6, 4).reduce((sum, b) => sum * 128 + (b & 0x7F), 0);
            }
            // The signature is weak, so check that several frames follow each other.
            for (let i = 0; i < 4; i++) {
                if (position === reader.length() && i > 1) {
                    return true;
                }
                if (position + 7 > reader.length() || reader.byteAt(position) !== 0xFF || (reader.byteAt(position + 1) & 0xF6) !== 0xF0) {
                    return false;
                }
                const length = reader.uintBeAt(position + 2) >>> 5 & 0x1FFF;
                if (length < 8) {
                    return false;
                }
                position += length;
            }
            return true;
        },
        parse: function(reader) { return parseAac(reader); }
    }),

    new FileFormat({
        name: "AC-3",
        description: "Dolby Digital audio.",
        extensions: [ "ac3", "eac3", "ec3" ],
        wikiTitle: "Dolby Digital",
        archiveTitle: "AC-3",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/videoStreams.js", "formats/fileMpeg.js", "formats/fileAac.js"),
        native: "audio",
        mimeType: "audio/ac3",
        detect: function(reader) {
            return reader.length() >= 16 && reader.matches(0, [ 0x0B, 0x77 ]) && reader.byteAt(5) >> 3 <= 16;
        },
        parse: function(reader) { return parseAc3(reader); }
    }),

    new FileFormat({
        name: "APE",
        description: "Monkey's Audio.",
        extensions: [ "ape", "apl" ],
        wikiTitle: "Monkey's Audio",
        archiveTitle: "Monkey's Audio",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileApe.js"),
        detect: function(reader) {
            return reader.length() >= 32 && reader.matches(0, "MAC ") && reader.ushortLeAt(4) >= 3000 && reader.ushortLeAt(4) < 10000;
        },
        parse: function(reader) { return parseApe(reader); }
    }),

    new FileFormat({
        name: "OFR",
        description: "OptimFROG audio.",
        extensions: [ "ofr", "ofs" ],
        wikiTitle: "OptimFROG",
        archiveTitle: "OptimFROG",
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileOfr.js"),
        detect: function(reader) {
            return reader.length() >= 20 && reader.matches(0, "OFR ") && [ 12, 15 ].includes(reader.uintLeAt(4));
        },
        parse: function(reader) { return parseOfr(reader); }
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
        name: "3MF",
        description: "3D Manufacturing Format.",
        extensions: [ "3mf" ],
        wikiTitle: "3D Manufacturing Format",
        archiveTitle: "3MF",
        scripts: METADATA_SCRIPTS.concat("codecs/zstd.js", "formats/fileZip.js", "codecs/models.js", "codecs/xmlTags.js", "formats/file3mf.js"),
        detect: function(reader) {
            // The directory of the archive is at the end.
            return reader.matches(0, "PK\x03\x04") && reader.indexOf("3D/3dmodel.model", Math.max(0, reader.length() - 65536)) >= 0;
        },
        parse: function(reader) { return parseZip(reader); }
    }),

    new FileFormat({
        name: "Blend",
        description: "Blender 3D scene.",
        extensions: [ "blend", "blend1" ],
        wikiTitle: "Blender (software)",
        archiveTitle: "BLEND",
        scripts: METADATA_SCRIPTS.concat("formats/innerFile.js", "codecs/zstd.js", "codecs/models.js", "formats/fileBlend.js"),
        detect: function(reader) {
            // Newer versions compress files with Zstandard, which leaves the start readable.
            return /^BLENDER([_-][vV]\d{3}|\d\d-\d\d[vV]\d{4})/.test(reader.getStringAt(0, 17, "latin1")) || (reader.matches(0, [ 0x28, 0xB5, 0x2F, 0xFD ]) && reader.indexOf("BLENDER", 5, 64) > 0);
        },
        parse: function(reader) { return parseBlend(reader); }
    }),

    new FileFormat({
        name: "ZST",
        description: "Zstandard compressed file.",
        extensions: [ "zst", "zstd" ],
        wikiTitle: "Zstd",
        archiveTitle: "Zstandard",
        scripts: METADATA_SCRIPTS.concat("formats/innerFile.js", "codecs/zstd.js", "formats/fileZst.js"),
        detect: function(reader) { return reader.matches(0, [ 0x28, 0xB5, 0x2F, 0xFD ]); },
        parse: function(reader) { return parseZst(reader); }
    }),

    new FileFormat({
        name: "IMZ",
        description: "Compressed floppy disk image of WinImage.",
        extensions: [ "imz" ],
        wikiTitle: "WinImage",
        archiveTitle: "Disk Image Formats",
        scripts: METADATA_SCRIPTS.concat("codecs/zstd.js", "formats/fileZip.js"),
        isDiskImage: true,
        detect: function(reader) { return looksLikeImz(reader); },
        parse: function(reader) { return parseZip(reader); }
    }),

    new FileFormat({
        name: "ZIP",
        description: "ZIP compressed file container.",
        extensions: [ "zip" ],
        wikiTitle: "ZIP (file format)",
        scripts: METADATA_SCRIPTS.concat("codecs/zstd.js", "formats/fileZip.js"),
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
        scripts: METADATA_SCRIPTS.concat("formats/fileMp3.js", "formats/fileFlac.js", "formats/fileOgg.js"),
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
        name: "LNK",
        description: "Windows shortcut.",
        extensions: [ "lnk" ],
        wikiTitle: "Shortcut (computing)",
        archiveTitle: "Windows Shortcut",
        scripts: METADATA_SCRIPTS.concat("codecs/ccitt.js", "formats/oleImages.js", "formats/fileOle.js", "formats/exeSignature.js", "formats/fileExe.js", "formats/lnkNames.js", "formats/fileLnk.js"),
        detect: function(reader) {
            // The size of the header, and the ID of its class
            return reader.length() >= 76 && reader.matches(0, [ 0x4C, 0, 0, 0, 1, 0x14, 2, 0, 0, 0, 0, 0, 0xC0, 0, 0, 0, 0, 0, 0, 0x46 ]);
        },
        parse: function(reader) { return parseLnk(reader); }
    }),

    new FileFormat({
        name: "OLE",
        description: "Microsoft OLE container format.",
        extensions: [ "doc", "xls", "ppt", "msi", "msg", "fpx", "awd", "ppp" ],
        wikiTitle: "Object Linking and Embedding",
        scripts: METADATA_SCRIPTS.concat("codecs/ccitt.js", "formats/oleImages.js", "formats/fileOle.js"),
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
        name: "7Z",
        description: "7-Zip archive.",
        extensions: [ "7z", "cb7" ],
        wikiTitle: "7z",
        scripts: [ "codecs/compression.js", "codecs/lzma.js", "formats/file7z.js" ],
        detect: function(reader) {
            return reader.matches(0, "7z\xBC\xAF\x27\x1C");
        },
        parse: function(reader) { return parseSevenZip(reader); }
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
        name: "MHTML",
        description: "Saved web page, or mail message.",
        extensions: [ "mht", "mhtml" ],
        wikiTitle: "MHTML",
        archiveTitle: "MIME",
        scripts: [ "formats/innerFile.js", ...METADATA_SCRIPTS, "formats/html.js", "formats/fileMime.js" ],
        detect: function(reader) {
            // The file starts with headers, one of which gives the type of the contents or the version of MIME.
            const start = reader.getAsciiStringAt(0, Math.min(reader.length(), 65536)), head = start.split(/\r?\n\r?\n/)[0];
            return /^([A-Za-z][A-Za-z0-9-]*:[^\r\n]*(\r?\n[ \t][^\r\n]*)*(\r?\n|$)){2,}/.test(head) && /^(MIME-Version:[ \t]*1\.0|Received:[ \t]*(from|by)[ \t]|Message-ID:[ \t]*<)/im.test(head) && /^(From|Content-Type|Date|Received):/im.test(head);
        },
        parse: function(reader) { return parseMime(reader); }
    }),

    new FileFormat({
        name: "ICS",
        description: "Calendar (iCalendar).",
        extensions: [ "ics", "vcs" ],
        wikiTitle: "ICalendar",
        archiveTitle: "ICalendar",
        scripts: [ "formats/tiff.js", "formats/fileCalendar.js" ],
        detect: function(reader) {
            return /^(\xEF\xBB\xBF)?\s*BEGIN:(VCALENDAR|VCARD)\s/i.test(reader.getAsciiStringAt(0, Math.min(reader.length(), 256)));
        },
        parse: function(reader) { return parseCalendar(reader); }
    }),

    new FileFormat({
        name: "QIF",
        description: "Quicken data.",
        extensions: [ "qif" ],
        wikiTitle: "Quicken Interchange Format",
        scripts: [ "formats/tiff.js", "formats/fileQif.js" ],
        detect: function(reader) {
            return /^!(Type:[A-Z]|Account\s|Option:)/i.test(reader.getAsciiStringAt(0, Math.min(reader.length(), 16)));
        },
        parse: function(reader) { return parseQif(reader); }
    }),

    new FileFormat({
        name: "GPX",
        description: "Recorded route of a GPS device.",
        extensions: [ "gpx" ],
        wikiTitle: "GPS Exchange Format",
        archiveTitle: "GPX",
        scripts: [ "formats/tiff.js", "formats/xml.js", "formats/trackMap.js", "formats/fileGpx.js" ],
        detect: function(reader) {
            return /^(\xEF\xBB\xBF)?\s*(<\?xml[^>]*>\s*)?(<!--((?!-->)[^])*-->\s*)*<(\w+:)?(gpx|TrainingCenterDatabase)[\s>]/.test(reader.getAsciiStringAt(0, Math.min(reader.length(), 4096)));
        },
        parse: function(reader) { return parseGpx(reader); }
    }),

    new FileFormat({
        name: "Android thumbnails",
        description: "Thumbnail cache of the gallery of Android.",
        extensions: [ "thumbdata", "0", "1" ],
        scripts: METADATA_SCRIPTS.concat("formats/fileAndroidThumbs.js"),
        detect: function(reader) {
            return reader.matches(0, [ 0x10, 0x85, 0x24, 0xBD ]) || looksLikeAndroidThumbnails(reader);
        },
        parse: function(reader) { return parseAndroidThumbnails(reader); }
    }),

    new FileFormat({
        name: "AMF",
        description: "Additive Manufacturing File.",
        extensions: [ "amf" ],
        wikiTitle: "Additive manufacturing file format",
        archiveTitle: "AMF",
        scripts: METADATA_SCRIPTS.concat("codecs/models.js", "codecs/xmlTags.js", "formats/fileAmf.js"),
        detect: function(reader) {
            return /^(\xEF\xBB\xBF)?\s*(<\?xml[^>]*>\s*)?(<!--((?!-->)[^])*-->\s*)*<amf[\s>]/i.test(reader.getStringAt(0, 2048, "latin1"));
        },
        parse: function(reader) { return parseAmf(reader); }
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

    new FileFormat({
        name: "Sixel",
        description: "Graphics for DEC terminals and printers.",
        extensions: [ "six", "sixel" ],
        wikiTitle: "Sixel",
        scripts: [ "formats/fileSixel.js" ],
        detect: function(reader) {
            // There can be commands in front of it that change settings of the terminal.
            return /^(\x1B\[[?\d;]*[a-zA-Z]|\s)*(\x1BP|\x90)[\d;]*q/.test(reader.getAsciiStringAt(0, Math.min(64, reader.length())));
        },
        parse: function(reader) { return parseSixel(reader); }
    }),

    new FileFormat({
        name: "PIC",
        description: "Image from PCPaint, Pictor, or Autodesk Animator.",
        extensions: [ "pic", "clp", "cel", "msk" ],
        wikiTitle: "PCPaint",
        archiveTitle: "Pictor PC Paint",
        scripts: [ "codecs/color.js", "formats/filePic.js" ],
        detect: function(reader) {
            if (reader.length() < 64) {
                return false;
            }
            if (reader.matches(0, [ 0x34, 0x12 ])) {
                // Check the number of bits and planes, and the marker after it.
                const info = reader.byteAt(10);
                return [ 1, 2, 4, 8 ].includes(info & 0xF) && info >> 4 < 4 && reader.byteAt(11) === 0xFF && reader.ushortLeAt(13) <= 4;
            }
            if (reader.matches(0, [ 0x19, 0x91 ])) {
                return reader.byteAt(10) === 8 && reader.byteAt(11) === 0 && reader.length() >= 800
                    && { description: "Autodesk Animator image.", wikiTitle: "Autodesk Animator", archiveTitle: "Autodesk Animator PIC/CEL" };
            }
            return reader.matches(4, [ 0x00, 0x95 ]) && [ 1, 8 ].includes(reader.byteAt(18)) && reader.uintLeAt(0) <= reader.length()
                && { description: "Autodesk Animator Pro image.", wikiTitle: "Autodesk Animator", archiveTitle: "Autodesk Animator PIC/CEL" };
        },
        parse: function(reader) { return parsePic(reader); }
    }),

    new FileFormat({
        name: "RSB",
        description: "Red Storm texture.",
        extensions: [ "rsb" ],
        wikiTitle: "Red Storm Entertainment",
        scripts: [ "formats/fileRsb.js" ],
        detect: function(reader) {
            // There is no signature, but the size has to match the dimensions.
            if (reader.length() < 32 || reader.uintLeAt(0) !== 0 || reader.uintLeAt(12) > 1) {
                return false;
            }
            const width = reader.uintLeAt(4), height = reader.uintLeAt(8), pixels = width * height;
            const start = reader.uintLeAt(12) === 1 ? 1040 + pixels : 16;
            if (width === 0 || height === 0 || width > 16384 || height > 16384 || start + 16 > reader.length()) {
                return false;
            }
            const depths = [ 0, 4, 8, 12 ].map((offset) => reader.uintLeAt(start + offset)), bits = depths.reduce((sum, depth) => sum + depth, 0);
            return depths.every((depth) => depth <= 8) && [ 16, 24, 32 ].includes(bits) && start + 16 + pixels * bits / 8 <= reader.length();
        },
        parse: function(reader) { return parseRsb(reader); }
    }),

    new FileFormat({
        name: "BSAVE",
        description: "Memory or image saved by a BASIC program.",
        extensions: [ "bsv", "bas" ],
        wikiTitle: "BSAVE (bitmap format)",
        archiveTitle: "BSAVE",
        scripts: [ "codecs/color.js", "formats/fileBsv.js" ],
        detect: function(reader) {
            // After the header and the data, there can be a byte that marks the end, and padding.
            const size = reader.length() >= 8 && reader.byteAt(0) === 0xFD ? reader.ushortLeAt(5) : 0;
            return size > 0 && reader.length() >= 7 + size && reader.length() <= 7 + size + 128;
        },
        parse: function(reader) { return parseBsv(reader); }
    }),

    new FileFormat({
        name: "RTF",
        description: "Rich Text Format document.",
        extensions: [ "rtf" ],
        wikiTitle: "Rich Text Format",
        archiveTitle: "RTF",
        scripts: [ "formats/innerFile.js", ...METADATA_SCRIPTS, "formats/fileRtf.js" ],
        detect: function(reader) {
            return reader.matches(0, "{\\rtf") || reader.matches(0, "{\\urtf");
        },
        parse: function(reader) { return parseRtf(reader); }
    }),

    new FileFormat({
        name: "Write",
        description: "Microsoft Write document.",
        extensions: [ "wri" ],
        wikiTitle: "Microsoft Write",
        archiveTitle: "WRI",
        scripts: [ "formats/innerFile.js", ...METADATA_SCRIPTS, "formats/fileWri.js" ],
        detect: function(reader) {
            return reader.length() >= 256 && (reader.matches(0, [ 0x31, 0xBE ]) || reader.matches(0, [ 0x32, 0xBE ])) && reader.matches(4, [ 0x00, 0xAB ]);
        },
        parse: function(reader) { return parseWri(reader); }
    }),

    new FileFormat({
        name: "DOC",
        description: "Microsoft Word for Windows document.",
        extensions: [ "doc", "dot" ],
        wikiTitle: "Doc (computing)",
        archiveTitle: "DOC",
        scripts: [ "formats/fileWord2.js" ],
        detect: function(reader) {
            // Later versions are inside OLE files.
            return reader.length() >= 384 && (reader.matches(0, [ 0xDB, 0xA5 ]) || reader.matches(0, [ 0x9B, 0xA5 ])) && reader.ushortLeAt(2) >= 33 && reader.ushortLeAt(2) <= 100
                && reader.uintLeAt(24) >= 256 && reader.uintLeAt(24) <= reader.uintLeAt(28) && reader.uintLeAt(28) <= reader.length();
        },
        parse: function(reader) { return parseWord2(reader); }
    }),

    new FileFormat({
        name: "Ami Pro",
        description: "Ami Pro document.",
        extensions: [ "sam" ],
        wikiTitle: "Lotus Word Pro",
        archiveTitle: "Ami Pro",
        scripts: [ "formats/innerFile.js", ...METADATA_SCRIPTS, "formats/fileSam.js" ],
        detect: function(reader) {
            return /^\[ver\]\r?\n\t\d+\r?\n\[sty\]/.test(reader.getAsciiStringAt(0, Math.min(reader.length(), 64)));
        },
        parse: function(reader) { return parseSam(reader); }
    }),

    new FileFormat({
        name: "INDD",
        description: "Adobe InDesign document.",
        extensions: [ "indd", "indt", "indb", "indl" ],
        wikiTitle: "Adobe InDesign",
        archiveTitle: "InDesign INDD",
        scripts: METADATA_SCRIPTS.concat("formats/fileIndd.js"),
        detect: function(reader) {
            return reader.matches(0, [ 0x06, 0x06, 0xED, 0xF5, 0xD8, 0x1D, 0x46, 0xE5, 0xBD, 0x31, 0xEF, 0xE7, 0xFE, 0x74, 0xB7, 0x1D ]);
        },
        parse: function(reader) { return parseIndd(reader); }
    }),

    new FileFormat({
        name: "DjVu",
        description: "Scanned document or photo.",
        extensions: [ "djvu", "djv", "iw4", "iw44" ],
        wikiTitle: "DjVu",
        archiveTitle: "DjVu",
        scripts: METADATA_SCRIPTS.concat("codecs/djvu.js", "formats/fileDjvu.js"),
        detect: function(reader) {
            return reader.matches(0, "AT&TFORM");
        },
        parse: function(reader) { return parseDjvu(reader); }
    }),

    new FileFormat({
        name: "TTF",
        description: "TrueType font.",
        extensions: [ "ttf", "tte" ],
        wikiTitle: "TrueType",
        archiveTitle: "TrueType",
        scripts: [ "codecs/compression.js", "codecs/brotliDictionary.js", "codecs/brotli.js", "codecs/glyphs.js", "formats/fileTtf.js" ],
        detect: function(reader) {
            if (reader.matches(0, "wOFF") || reader.matches(0, "wOF2")) {
                return reader.length() > 48 && reader.ushortBeAt(12) > 0;
            }
            if (reader.matches(0, "ttcf")) {
                return reader.byteAt(4) === 0 && reader.byteAt(5) <= 2 && reader.uintBeAt(8) > 0 && reader.uintBeAt(8) < 10000;
            }
            // The number of tables, and a value that is calculated from it
            const count = reader.ushortBeAt(4), range = reader.ushortBeAt(6);
            return (reader.matches(0, [ 0, 1, 0, 0 ]) || reader.matches(0, "OTTO") || reader.matches(0, "true")) && count > 0 && count < 100 && reader.length() > 12 + count * 16 && range % 16 === 0 && range <= count * 16
                && /^[ -~]{4}$/.test(reader.getAsciiStringAt(12, 4));
        },
        parse: function(reader) { return parseTtf(reader); }
    }),

    new FileFormat({
        name: "PS",
        description: "PostScript document.",
        extensions: [ "ps", "prn" ],
        wikiTitle: "PostScript",
        archiveTitle: "PostScript",
        scripts: METADATA_SCRIPTS.concat("codecs/glyphs.js", "codecs/postscript.js", "codecs/postscriptGraphics.js", "formats/innerFile.js", "formats/filePs.js"),
        detect: function(reader) {
            // Encapsulated files for DOS, and fonts for Windows
            if (reader.matches(0, [ 0xC5, 0xD0, 0xD3, 0xC6 ])) {
                return reader.uintLeAt(4) >= 28 && reader.uintLeAt(4) < reader.length();
            }
            if (reader.matches(0, [ 0x80, 1 ])) {
                return reader.matches(6, "%!");
            }
            // There can be commands for a printer in front of it.
            const start = reader.matches(0, "%!") ? 0 : reader.matches(0, [ 4 ]) || reader.matches(0, "\x1B%-12345X") ? reader.indexOf("%!PS", 0, 1024) : -1;
            return start >= 0 && !/^%!(ENC|MOS|VMF)/.test(reader.getAsciiStringAt(start, 6));
        },
        parse: function(reader) { return parsePs(reader); }
    }),

    new FileFormat({
        name: "PDF",
        description: "Portable Document Format.",
        extensions: [ "pdf" ],
        wikiTitle: "PDF",
        scripts: METADATA_SCRIPTS.concat("formats/filePdf.js"),
        detect: function(reader) {
            // There can be something in front of it, such as commands for a printer.
            const position = reader.indexOf("%PDF-", 0, 1024);
            return position >= 0 && /^\d/.test(reader.getStringAt(position + 5, 1));
        },
        parse: function(reader) { return parsePdf(reader); }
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

// The first two letters could also be the start of a text.
// Finds the packets of a transport stream, which start with the same byte (0x47) at regular intervals. There can be
// something in front of each packet (a time stamp) or after it (error correction data). The first packet can be
// incomplete, and starts at most one packet after the given limit. Returns the position of the first header, the
// interval, and the number of bytes in front of each header, or null if there are no such packets.
function findTransportPackets(reader, limit) {
    const isHeader = (position) => reader.byteAt(position) === 0x47 && (reader.byteAt(position + 3) & 0x30) !== 0;
    const length = reader.length(), sizes = [ 188, 192, 204, 208 ];
    for (let start = reader.indexOf([ 0x47 ], 0, limit + 208); start >= 0; start = reader.indexOf([ 0x47 ], start + 1, limit + 208)) {
        for (const size of sizes) {
            const count = Math.min(8, Math.floor((length - start - 188) / size) + 1), prefix = size === 192 ? 4 : 0;
            // The usual positions need less evidence.
            if (count < (start === prefix ? 3 : 8)) {
                continue;
            }
            let i = 0;
            while (i < count && isHeader(start + i * size)) {
                i++;
            }
            if (i === count) {
                return { start, size, prefix: Math.min(start, prefix) };
            }
        }
    }
    return null;
}

// Checks for the header of a bitmap, or an OS/2 icon or pointer.
function looksLikeBmp(reader, position) {
    if (position + 26 > reader.length() || ![ "BM", "CI", "IC", "CP", "PT" ].includes(reader.getAsciiStringAt(position, 2))) {
        return false;
    }
    // The reserved fields aren't always zero, so check the second header.
    const size = reader.uintLeAt(position + 14);
    return [ 12, 16, 40, 52, 56, 64, 108, 124 ].includes(size)
        || (size > 16 && size < 124 && position + 30 <= reader.length() && reader.ushortLeAt(position + 26) === 1 && [ 1, 2, 4, 8, 16, 24, 32, 64 ].includes(reader.ushortLeAt(position + 28)));
}

function looksLikeExe(reader) {
    if (reader.length() < 28 || !(reader.matches(0, "MZ") || reader.matches(0, "ZM"))) {
        return false;
    }
    const next = reader.length() >= 64 ? reader.uintLeAt(0x3C) : 0;
    if ([ "PE\0\0", "NE", "LE", "LX" ].some((signature) => next > 0 && reader.matches(next, signature))) {
        return true;
    }
    // For DOS, check that the sizes in the header make sense.
    const lastPage = reader.ushortLeAt(2), pages = reader.ushortLeAt(4), headerSize = reader.ushortLeAt(8) * 16;
    return lastPage <= 512 && pages > 0 && headerSize >= 28 && headerSize <= pages * 512 && headerSize <= reader.length();
}

// Checks for the header of a file in a TAR archive. Only newer variants have a signature, but all of
// them have a checksum, for which the checksum itself is counted as spaces.
function looksLikeTar(reader, offset) {
    const bytes = reader.bytesAt(offset, 512);
    const match = bytes.length === 512 && /^[ \0]*([0-7]+)([ \0]|$)/.exec(String.fromCharCode(...bytes.subarray(148, 156)));
    if (!match) {
        return false;
    }
    let sum = 8 * 0x20, signedSum = sum;
    for (let i = 0; i < 512; i++) {
        if (i < 148 || i >= 156) {
            sum += bytes[i];
            // Some old programs count bytes as signed.
            signedSum += bytes[i] < 0x80 ? bytes[i] : bytes[i] - 256;
        }
    }
    const expected = parseInt(match[1], 8);
    return expected === sum || expected === signedSum;
}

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

// Checks whether all four partitions make sense, since the signature at the end occurs in every boot sector.
function looksLikePartitionedDisk(reader) {
    const partitions = [ 446, 462, 478, 494 ];
    return reader.matches(510, [ 0x55, 0xAA ]) && partitions.every((offset) => (reader.byteAt(offset) & 0x7F) === 0)
        && partitions.some((offset) => {
            const start = reader.uintLeAt(offset + 8);
            return reader.byteAt(offset + 4) !== 0 && start > 0 && start * 512 < reader.length() && reader.uintLeAt(offset + 12) > 0;
        });
}

// The header has to describe exactly the size of the file.
function looksLikeDmk(reader) {
    const flags = reader.byteAt(4), trackCount = reader.byteAt(1) * (flags & 0x10 ? 1 : 2), trackSize = reader.ushortLeAt(2);
    return [ 0, 0xFF ].includes(reader.byteAt(0)) && (flags & ~0xD0) === 0 && trackCount > 0 && trackSize > 128 && trackSize <= 0x4000
        && reader.length() === 16 + trackCount * trackSize && reader.bytesAt(5, 11).every((value) => value === 0);
}

// This is a ZIP file with nothing but the image of a floppy disk.
function looksLikeImz(reader) {
    if (!reader.matches(0, "PK\x03\x04")) {
        return false;
    }
    // The list of files is at the end, and can be followed by a comment.
    const end = reader.indexOf("PK\x05\x06", Math.max(0, reader.length() - 1024), reader.length());
    if (end < 0 || reader.ushortLeAt(end + 10) !== 1) {
        return false;
    }
    const entry = reader.uintLeAt(end + 16);
    return reader.uintLeAt(entry + 24) <= LARGEST_FLOPPY_SIZE && /\.(ima|img|vfd|flp)$/i.test(reader.getStringAt(entry + 46, reader.ushortLeAt(entry + 28)));
}

// Android stores an image in each block of 10000 bytes, after a few fields. The first blocks can be empty.
function looksLikeAndroidThumbnails(reader) {
    if (reader.length() < 256 || (reader.byteAt(0) !== 0 && reader.byteAt(0) !== 1)) {
        return false;
    }
    var position = 0;
    while (position + 10000 < reader.length() && position < 1e8 && reader.uintBeAt(position) === 0) {
        position += 10000;
    }
    return isAndroidThumbnailAt(reader, position);
}

function isAndroidThumbnailAt(reader, position) {
    return reader.byteAt(position) === 1 && reader.uintBeAt(position + 9) < 10000 && reader.matches(position + 13, [ 0xFF, 0xD8, 0xFF ]);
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
        var result = false;
        try {
            result = FileFormatList[i].detect(reader);
        } catch (e) {
            // The file ends before something that would have been checked.
        }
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
