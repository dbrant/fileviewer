/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 PostScript programs. The structure comes from the comments of the document structuring conventions:
 https://www.adobe.com/jp/print/postscript/pdfs/5001.DSC_Spec.pdf
 The pages are drawn by running the program.
 */

const PS_DOS_SIGNATURE = [ 0xC5, 0xD0, 0xD3, 0xC6 ];
const PS_COMMENT_NAMES = {
    Title: "Title", Creator: "Created by", CreationDate: "Created", For: "Made for", Author: "Author", Copyright: "Copyright", Version: "Version", Routing: "Routing", BoundingBox: "Bounding box", HiResBoundingBox: "Exact bounding box",
    CropBox: "Crop box", Orientation: "Orientation", Pages: "Pages", PageOrder: "Page order", LanguageLevel: "Language level", Extensions: "Extensions", DocumentData: "Data", DocumentMedia: "Paper", DocumentPaperSizes: "Paper",
    DocumentFonts: "Fonts", DocumentNeededFonts: "Needed fonts", DocumentSuppliedFonts: "Included fonts", DocumentNeededResources: "Needed resources", DocumentSuppliedResources: "Included resources", DocumentProcSets: "Procedure sets",
    DocumentProcessColors: "Printing colors", DocumentCustomColors: "Custom colors", CMYKCustomColor: "Custom CMYK colors", RGBCustomColor: "Custom RGB colors", Requirements: "Requirements", TargetDevice: "Printer", ProofMode: "Proof mode",
    AI8_CreatorVersion: "Version of Illustrator"
};
const PS_PAPER_SIZES = { letter: [ 612, 792 ], legal: [ 612, 1008 ], ledger: [ 1224, 792 ], "11x17": [ 792, 1224 ], a3: [ 842, 1191 ], a4: [ 595, 842 ], a5: [ 420, 595 ], b5: [ 499, 709 ], note: null, lettersmall: [ 612, 792 ], a4small: [ 595, 842 ] };
const PS_MAX_VALUE = 1000, PS_MAX_ITEMS = 500;

function parsePs(reader) {
    const results = new ResultNode("PostScript structure");
    try {
        let program = reader;
        const header = reader.matches(0, PS_DOS_SIGNATURE) ? readPsDosHeader(results, reader) : null;
        if (header) {
            program = reader.subReader(header.start, header.size);
        }
        const bytes = reader.byteAt(0) === 0x80 ? readPsFontSegments(results, reader) : program.bytesAt(0, program.length()), document = readPsComments(bytes);
        addPsDocument(results, reader, bytes, document);
        drawPs(results, reader, bytes, document);
    } catch (e) {
        reader.addWarning("Error while reading PostScript: " + e);
    }
    return results;
}

// Encapsulated files for DOS and Windows start with the positions of the program and a preview.
function readPsDosHeader(results, reader) {
    const node = results.add("Header", "For DOS and Windows"), [ start, size, wmfStart, wmfSize, tiffStart, tiffSize ] = [ 0, 1, 2, 3, 4, 5 ].map((i) => reader.uintLeAt(4 + i * 4));
    node.add("Program", size + " bytes at offset " + start);
    [ [ "Preview (WMF)", wmfStart, wmfSize ], [ "Preview (TIFF)", tiffStart, tiffSize ] ].forEach(([ name, position, length ]) => {
        if (length > 0 && position < reader.length()) {
            const blob = addInnerPicture(results, name, reader, reader.bytesAt(position, length));
            if (blob) {
                reader.setEmbeddedPreview(blob);
            }
        }
    });
    if (start + size > reader.length()) {
        reader.addWarning("The file is truncated.");
    }
    return { start, size };
}

// Fonts for Windows are divided into parts, which are text or encrypted.
function readPsFontSegments(results, reader) {
    const parts = [], node = results.add("Parts", "");
    let position = 0;
    while (position + 6 <= reader.length() && reader.byteAt(position) === 0x80 && [ 1, 2 ].includes(reader.byteAt(position + 1))) {
        const length = reader.uintLeAt(position + 2);
        node.add(reader.byteAt(position + 1) === 1 ? "Text" : "Binary data", length + " bytes");
        parts.push(reader.bytesAt(position + 6, length));
        position += 6 + length;
    }
    node.value = String(parts.length);
    return psJoin(parts);
}

/*
 Returns the information in comments:
 version     The first line
 comments    Map of names to values, for the ones of the whole document
 pages       List of { label, fonts }
 resources   List of { type, name, size }
 previews, photoshop, xmp, profiles: Lists of { start, end } and more
 */
function readPsComments(bytes) {
    const result = { version: "", comments: new Map(), pages: [], resources: [], previews: [], photoshop: [], xmp: [], imageData: "", isEncapsulated: false };
    const size = bytes.length, open = [];
    let position = 0, documentDepth = 0, isHeader = true, isTrailer = false, last = null;
    const findLineEnd = (start) => {
        let end = start;
        while (end < size && bytes[end] !== 10 && bytes[end] !== 13) {
            end++;
        }
        return end;
    };
    while (position < size) {
        const start = position, end = findLineEnd(start);
        position = bytes[end] === 13 && bytes[end + 1] === 10 ? end + 2 : end + 1;
        if (bytes[start] !== 0x25) {
            // The header ends at the first line that isn't a comment.
            isHeader = isHeader && (end === start || start === 0);
            if (!result.version && end - start < 300) {
                const match = /%!.*$/.exec(psDecode(bytes.subarray(start, end)));
                result.version = match ? match[0] : "";
            }
            continue;
        }
        const next = bytes[start + 1];
        if (!result.version && next === 0x21) {
            result.version = psDecode(bytes.subarray(start, Math.min(end, start + 200)));
            continue;
        }
        // Comments with one percent sign are only of interest if they come from Adobe's software.
        if (next !== 0x25 && !(next === 0x42 || next === 0x62 || next === 0x49 || next === 0x45 || next === 0x65)) {
            continue;
        }
        const line = decodeText(bytes.slice(start, Math.min(end, start + PS_MAX_VALUE))), match = /^%%?([A-Za-z][\w]*|\+)[ :]*(.*)$/.exec(line);
        if (!match) {
            continue;
        }
        const [ , name, value ] = match;
        if (next !== 0x25) {
            if (name === "BeginPhotoshop") {
                result.photoshop.push({ start: position, count: parseInt(value, 10) });
            } else if (name === "begin_xml_packet" || name === "BeginXMLPacket") {
                result.xmp.push({ start: position, count: parseInt(value, 10) });
                position += parseInt(value, 10) || 0;
            } else if (name === "ImageData") {
                result.imageData = value;
            }
            continue;
        }
        if (name === "BeginDocument") {
            documentDepth++;
        } else if (name === "EndDocument") {
            documentDepth = Math.max(0, documentDepth - 1);
        } else if (name === "BeginBinary" || name === "BeginData") {
            const [ count, , unit ] = value.split(/\s+/);
            if (name === "BeginBinary" || unit !== "Lines") {
                position += parseInt(count, 10) || 0;
            }
        } else if (name === "BeginPreview") {
            const [ width, height, depth ] = value.split(/\s+/).map(Number);
            result.previews.push({ start: position, width, height, depth });
        } else if (/^Begin(Resource|Font|ProcSet|File|Feature)$/.test(name)) {
            open.push({ type: name.substring(5), name: value, start });
        } else if (/^End(Resource|Font|ProcSet|File|Feature)$/.test(name)) {
            const item = open.pop();
            if (item && result.resources.length < 100000) {
                result.resources.push({ type: item.type, name: item.name, size: position - item.start });
            }
        } else if (documentDepth === 0) {
            if (name === "Page") {
                const [ , label ] = /^(\(.*\)|\S+)/.exec(value) || [];
                result.pages.push(label ? label.replace(/^\((.*)\)$/, "$1") : "");
                isHeader = false;
            } else if (name === "EndComments") {
                isHeader = false;
            } else if (name === "Trailer") {
                isTrailer = true;
            } else if (name === "+") {
                if (last && isHeader && result.comments.get(last).length < PS_MAX_VALUE * 10) {
                    result.comments.set(last, result.comments.get(last) + ", " + value);
                }
            } else if (isHeader || isTrailer) {
                last = name;
                if (isTrailer || !/^\(atend\)/i.test(value)) {
                    result.comments.set(name, value.trim());
                }
            }
        }
    }
    result.isEncapsulated = / EPSF/.test(result.version);
    return result;
}

// Removes the parentheses of a string.
function cleanPsText(value) {
    return /^\(.*\)$/.test(value) ? value.slice(1, -1).replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8))).replace(/\\(.)/g, "$1") : value;
}

function readPsHexLines(bytes, start, count) {
    const result = [];
    let high = -1;
    // The lines start with percent signs.
    for (let i = start; i < bytes.length && result.length < count; i++) {
        const digit = psDigit(bytes[i]);
        if (digit < 16) {
            if (high < 0) {
                high = digit;
            } else {
                result.push(high << 4 | digit);
                high = -1;
            }
        } else if (![ 0x25, 32, 10, 13, 9 ].includes(bytes[i])) {
            break;
        }
    }
    return Uint8Array.from(result);
}

function addPsDocument(results, reader, bytes, document) {
    const { version, comments, pages, resources, previews, photoshop, xmp, imageData, isEncapsulated } = document;
    if (/^%!(PS-Adobe)?-?FontType1|^%!PS-AdobeFont|^%!FontType/.test(version)) {
        document.isFont = true;
        reader.setFormatDetails({ name: "Type 1 font", description: "PostScript font.", extensions: [ "pfb", "pfa" ], wikiTitle: "PostScript fonts", archiveTitle: "PostScript" });
    } else if (isEncapsulated) {
        reader.setFormatDetails({ name: "EPS", description: "Encapsulated PostScript drawing.", extensions: [ "eps", "epsf", "epsi" ], wikiTitle: "Encapsulated PostScript", archiveTitle: "Encapsulated PostScript" });
    }
    results.add("Version", version.replace(/^%!/, "") || "Not given");
    const properties = results.add("Properties", "");
    comments.forEach((value, name) => {
        if (value && !/^(Begin|End|EOF|ADO)/.test(name)) {
            properties.add(PS_COMMENT_NAMES[name] || name, cleanPsText(value));
        }
    });
    properties.value = String(properties.nodes.length);
    if (imageData) {
        const [ width, height, depth, channels ] = imageData.split(/\s+/);
        results.add("Photoshop image", width + " x " + height + ", " + channels + " channel" + (channels === "1" ? "" : "s") + " with " + depth + " bit" + (depth === "1" ? "" : "s"));
    }
    if (pages.length > 0) {
        const node = results.add("Pages", String(pages.length));
        addLimited(node, pages.length, (i) => node.add("Page " + (i + 1), pages[i] || "Without a label"), PS_MAX_ITEMS);
    }
    if (resources.length > 0) {
        const node = results.add("Resources", String(resources.length)), names = { ProcSet: "Procedures", Resource: "Resource", Font: "Font", File: "File", Feature: "Printer setting" };
        addLimited(node, resources.length, (i) => node.add(names[resources[i].type], cleanPsText(resources[i].name) + ", " + resources[i].size + " bytes"), PS_MAX_ITEMS);
    }
    previews.slice(0, 1).forEach(({ start, width, height, depth }) => {
        if (width > 0 && height > 0 && width * height < 1 << 26 && [ 1, 2, 4, 8 ].includes(depth)) {
            const rowSize = Math.ceil(width * depth / 8), data = readPsHexLines(bytes, start, rowSize * height), image = new ImageData(width, height), max = (1 << depth) - 1;
            for (let y = 0, o = 0; y < height; y++) {
                for (let x = 0; x < width; x++, o += 4) {
                    const bit = x * depth, value = data[y * rowSize + (bit >> 3)] >> 8 - depth - (bit & 7) & max, gray = 255 - value * 255 / max;
                    image.data[o] = image.data[o + 1] = image.data[o + 2] = gray;
                    image.data[o + 3] = 255;
                }
            }
            addDecodedImage(results, "Preview", image);
            reader.setEmbeddedPreview(encodeBmp(image));
        }
    });
    photoshop.slice(0, 1).forEach(({ start, count }) => {
        const inner = new DataReader(readPsHexLines(bytes, start, count)), node = results.add("Photoshop resources", inner.length() + " bytes");
        addPsdImageResources(node, inner, 0, inner.length());
        inner.warnings.forEach((warning) => reader.addWarning(warning));
    });
    xmp.slice(0, 1).forEach(({ start, count }) => {
        if (count > 0) {
            addXmp(results, bytes.slice(start, start + count));
        }
    });
}

// Returns the area of the pages as [ left, bottom, right, top ].
function getPsBox({ comments, isEncapsulated }) {
    const parse = (name) => {
        const list = (comments.get(name) || "").split(/\s+/).map(Number);
        return list.length >= 4 && list.every(Number.isFinite) && list[2] > list[0] && list[3] > list[1] ? list.slice(0, 4) : null;
    };
    const box = parse("BoundingBox") || parse("HiResBoundingBox");
    if (box && isEncapsulated) {
        return box;
    }
    const media = /(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)/.exec(comments.get("DocumentMedia") || "");
    if (media && media[1] > 0 && media[2] > 0) {
        return [ 0, 0, Number(media[1]), Number(media[2]) ];
    }
    if (!box) {
        return [ 0, 0, 612, 792 ];
    }
    // The paper is as large as the drawing if that doesn't fit on a normal page.
    return box[2] <= 612 && box[3] <= 792 ? [ 0, 0, 612, 792 ] : box[2] <= 596 && box[3] <= 842.5 ? [ 0, 0, 595, 842 ] : [ Math.min(0, box[0]), Math.min(0, box[1]), box[2], box[3] ];
}

function drawPs(results, reader, bytes, document) {
    const { pages, isEncapsulated, isFont } = document, graphics = new PsGraphics(getPsBox(document), isEncapsulated), interpreter = new PostScript(graphics);
    Object.entries(PS_PAPER_SIZES).forEach(([ name, size ]) => interpreter.systemDict.set(name, new PsOperator(name, () => {
        if (size && !graphics.isFixedSize) {
            graphics.box = [ 0, 0, ...size ];
        }
    })));
    // A few bytes in front can be commands for a printer.
    let start = 0;
    while (start < Math.min(1024, bytes.length) && !(bytes[start] === 0x25 && bytes[start + 1] === 0x21)) {
        start++;
    }
    // The end can be marked by control characters.
    let end = bytes.length;
    while (end > start && [ 0, 4, 9, 10, 13, 26, 32 ].includes(bytes[end - 1])) {
        end--;
    }
    const error = interpreter.runProgram(new PsFile(bytes.subarray(0, end), start < 1024 ? start : 0));
    if (isFont) {
        drawPsFont(results, interpreter);
    }
    const isEmpty = graphics.elements.length === 0 && graphics.pages.every(({ elements }) => elements.length === 0);
    graphics.finish();
    if (error) {
        reader.addWarning("The PostScript program stopped with an error: " + error + (isEmpty ? "" : ". The pages can be incomplete."));
    }
    graphics.warnings.forEach((warning) => reader.addWarning(warning));
    if (isEmpty && error) {
        if (!reader.embeddedPreview) {
            reader.setContent({ type: "text", text: decodeText(bytes.subarray(0, 1 << 20)) });
        }
        return;
    }
    const count = graphics.pages.length;
    if (count === 1) {
        reader.setContent({ type: "image", blob: graphics.getSvg(0) });
    } else {
        reader.setContent({ type: "image", pageCount: count, getPage: (i) => graphics.getSvg(i), getPageName: (i) => pages.length === count && pages[i] !== String(i + 1) ? pages[i] : "" });
    }
}

// Shows a sample of a font, and all of its glyphs.
function drawPsFont(results, interpreter) {
    const { graphics, fonts } = interpreter, [ entry ] = fonts.map, font = entry && entry[1];
    if (!font || !(font.get("CharStrings") instanceof PsDict)) {
        return;
    }
    const node = results.add("Font", String(entry[0])), info = font.get("FontInfo");
    if (info instanceof PsDict) {
        info.map.forEach((value, key) => node.add(String(key), psToText(value)));
    }
    const names = Array.from(font.get("CharStrings").map.keys()), run = (text) => interpreter.runProgram(new PsFile(Uint8Array.from(text, (character) => character.charCodeAt(0))));
    node.add("Glyphs", String(names.length));
    const select = (size) => "/" + entry[0] + " findfont " + size + " scalefont setfont ";
    graphics.initialize();
    run([ 60, 48, 36, 24, 18, 12 ].map((size, i) => select(size) + "36 " + [ 700, 630, 575, 535, 505, 485 ][i] + " moveto (The quick brown fox jumps over the lazy dog 0123456789) show ").join(""));
    const perPage = 16 * 11;
    names.forEach((name, i) => {
        // The first page has room for some glyphs below the sample.
        const index = i + 16 * 6, column = index % 16, row = Math.floor(index % perPage / 16);
        if (i > 0 && index % perPage === 0) {
            graphics.showPage();
        }
        graphics.state.matrix = PS_IDENTITY;
        graphics.state.font = graphics.makeFont(font, [ 24, 0, 0, 24, 0, 0 ]);
        graphics.newPath();
        graphics.moveTo([ 30 + column * 35, 730 - row * 66 ]);
        try {
            graphics.showText(null, "show", undefined, name);
        } catch (e) {
            graphics.warnings.add("Some glyphs are damaged.");
        }
    });
}
