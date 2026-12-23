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

// Each record is a call of the Windows function with this name. The upper byte of the type is
// normally the number of parameters, in words.
const WMF_RECORD_NAMES = {
    0x0000: "End", 0x001E: "SaveDC", 0x0035: "RealizePalette", 0x0037: "SetPaletteEntries", 0x00F7: "CreatePalette", 0x0102: "SetBkMode", 0x0103: "SetMapMode",
    0x0104: "SetROP2", 0x0105: "SetRelAbs", 0x0106: "SetPolyFillMode", 0x0107: "SetStretchBltMode", 0x0108: "SetTextCharacterExtra", 0x0127: "RestoreDC",
    0x012A: "InvertRgn", 0x012B: "PaintRgn", 0x012C: "SelectClipRgn", 0x012D: "SelectObject", 0x012E: "SetTextAlign", 0x0139: "ResizePalette",
    0x0142: "CreateDIBPatternBrush", 0x0149: "SetLayout", 0x01F0: "DeleteObject", 0x01F9: "CreatePatternBrush", 0x0201: "SetBkColor", 0x0209: "SetTextColor",
    0x020A: "SetTextJustification", 0x020B: "SetWindowOrg", 0x020C: "SetWindowExt", 0x020D: "SetViewportOrg", 0x020E: "SetViewportExt", 0x020F: "OffsetWindowOrg",
    0x0211: "OffsetViewportOrg", 0x0213: "LineTo", 0x0214: "MoveTo", 0x0220: "OffsetClipRgn", 0x0228: "FillRgn", 0x0231: "SetMapperFlags", 0x0234: "SelectPalette",
    0x02FA: "CreatePenIndirect", 0x02FB: "CreateFontIndirect", 0x02FC: "CreateBrushIndirect", 0x0324: "Polygon", 0x0325: "Polyline", 0x0410: "ScaleWindowExt",
    0x0412: "ScaleViewportExt", 0x0415: "ExcludeClipRect", 0x0416: "IntersectClipRect", 0x0418: "Ellipse", 0x0419: "FloodFill", 0x041B: "Rectangle", 0x041F: "SetPixel",
    0x0429: "FrameRgn", 0x0436: "AnimatePalette", 0x0521: "TextOut", 0x0538: "PolyPolygon", 0x0548: "ExtFloodFill", 0x061C: "RoundRect", 0x061D: "PatBlt",
    0x0626: "Escape", 0x06FF: "CreateRegion", 0x0817: "Arc", 0x081A: "Pie", 0x0830: "Chord", 0x0922: "BitBlt", 0x0940: "DIBBitBlt", 0x0A32: "ExtTextOut",
    0x0B23: "StretchBlt", 0x0B41: "DIBStretchBlt", 0x0D33: "SetDIBitsToDevice", 0x0F43: "StretchDIBits"
};

const WMF_MAP_MODES = [ "None", "Pixels", "0.1 mm", "0.01 mm", "0.01 inches", "0.001 inches", "1/1440 inches", "Arbitrary, same in both directions", "Arbitrary" ];
const WMF_PEN_STYLES = [ "Solid", "Dashes", "Dots", "Dashes and dots", "Dashes and double dots", "Invisible", "Solid, inside the frame" ];
const WMF_BRUSH_STYLES = { 0: "Solid", 1: "Invisible", 2: "Hatched", 3: "Pattern", 5: "Pattern", 6: "Pattern" };
const WMF_HATCH_STYLES = [ "horizontal", "vertical", "diagonal, downward", "diagonal, upward", "cross", "diagonal cross" ];
const WMF_MIX_MODES = {
    1: "Black", 2: "Not merge", 3: "Mask not pen", 4: "Not copy", 5: "Mask pen not", 6: "Invert", 7: "XOR", 8: "Not mask", 9: "AND", 10: "Not XOR", 11: "Nothing",
    12: "Merge not pen", 13: "Copy", 14: "Merge pen not", 15: "OR", 16: "White"
};
const WMF_RASTER_OPERATIONS = {
    0x00: "black", 0x11: "not (source or destination)", 0x22: "destination and not source", 0x33: "inverted copy", 0x44: "source and not destination", 0x55: "invert", 0x5A: "pattern XOR",
    0x66: "XOR", 0x88: "AND", 0xAA: "nothing", 0xBB: "OR inverted", 0xC0: "masked by pattern", 0xCC: "copy", 0xEE: "OR", 0xF0: "pattern", 0xFB: "pattern paint", 0xFF: "white"
};
const WMF_ESCAPES = {
    1: "NEWFRAME", 2: "ABORTDOC", 3: "NEXTBAND", 4: "SETCOLORTABLE", 6: "FLUSHOUTPUT", 7: "DRAFTMODE", 10: "STARTDOC", 11: "ENDDOC", 15: "MFCOMMENT", 19: "PASSTHROUGH",
    21: "SETLINECAP", 22: "SETLINEJOIN", 23: "SETMITERLIMIT", 37: "POSTSCRIPT_DATA", 38: "POSTSCRIPT_IGNORE", 4110: "CLIP_TO_PATH", 4115: "PASSTHROUGH_PS"
};

const WMF_PLACEABLE_SIGNATURE = 0x9AC6CDD7;
const WMF_MAX_RECORDS_SHOWN = 1000;
const WMF_MAX_BITMAPS_SHOWN = 50;

function parseWmf(reader) {
    const results = new ResultNode("WMF structure");
    try {
        // Many files have another header at the start, which tells how large the picture is meant to be.
        const start = reader.uintLeAt(0) === WMF_PLACEABLE_SIGNATURE ? 22 : 0;
        const placeable = start > 0 ? wmfReadPlaceableHeader(results, reader) : null;

        const header = results.add("Header");
        header.add("Type", describeEnum(reader.ushortLeAt(start), { 1: "In memory", 2: "On disk" }));
        header.add("Version", "Windows " + reader.byteAt(start + 5) + "." + reader.byteAt(start + 4));
        header.add("Size", reader.uintLeAt(start + 6) * 2 + " bytes");
        header.add("Maximum number of objects", reader.ushortLeAt(start + 10));
        header.add("Largest record", reader.uintLeAt(start + 12) * 2 + " bytes");

        const player = new WmfPlayer(reader, placeable);
        const list = new ResultNode("Records");
        const summary = new WmfSummary(reader);
        const count = wmfReadRecords(reader, start + 18, (record) => {
            if (summary.count < WMF_MAX_RECORDS_SHOWN) {
                list.add((summary.count + 1) + ": " + record.name, wmfDescribe(record));
            }
            summary.addRecord(record);
            player.play(record);
        });
        if (count > WMF_MAX_RECORDS_SHOWN) {
            list.add("…", "and " + (count - WMF_MAX_RECORDS_SHOWN) + " more");
        }
        list.value = count;
        summary.addTo(results);
        results.addResult(list);

        player.warnings.forEach((warning) => reader.addWarning(warning));
        const svg = player.getSvg();
        if (svg) {
            reader.setContent({ type: "image", blob: svg });
        }
    } catch (e) {
        reader.addWarning("Error while reading WMF: " + e);
    }
    return results;
}

function wmfReadPlaceableHeader(results, reader) {
    const [ left, top, right, bottom ] = [ 6, 8, 10, 12 ].map((offset) => reader.shortLeAt(offset));
    const unitsPerInch = reader.ushortLeAt(14);
    let checksum = 0;
    for (let i = 0; i < 20; i += 2) {
        checksum ^= reader.ushortLeAt(i);
    }
    const node = results.add("Placeable header");
    node.add("Bounds", "(" + left + ", " + top + ") to (" + right + ", " + bottom + ")");
    node.add("Units per inch", unitsPerInch);
    if (unitsPerInch > 0) {
        const [ width, height ] = [ right - left, bottom - top ].map((size) => Math.abs(size) / unitsPerInch);
        node.add("Size", formatNumber(width, 2) + " × " + formatNumber(height, 2) + " in (" + formatNumber(width * 25.4, 0) + " × " + formatNumber(height * 25.4, 0) + " mm)");
    }
    const expected = reader.ushortLeAt(20);
    node.add("Checksum", toHex(expected, 4) + (checksum === expected ? " (correct)" : " (should be " + toHex(checksum, 4) + ")"));
    return { left, top, right, bottom, unitsPerInch: unitsPerInch || 96 };
}

// Calls a function for each record, and returns their number.
function wmfReadRecords(reader, position, onRecord) {
    let count = 0;
    while (position + 6 <= reader.length()) {
        const size = reader.uintLeAt(position) * 2, type = reader.ushortLeAt(position + 4);
        if (type === 0) {
            count++;
            onRecord({ type, name: WMF_RECORD_NAMES[type] });
            const remaining = reader.length() - position - 6;
            if (remaining > 0) {
                reader.addWarning("There are " + remaining + " bytes after the end of the picture.");
            }
            return count;
        }
        if (size < 6) {
            reader.addWarning("The record at offset " + position + " has an invalid size.");
            return count;
        }
        if (position + size > reader.length()) {
            break;
        }
        count++;
        let record;
        try {
            record = wmfReadParameters(reader.subReader(position + 6, size - 6), type);
        } catch (e) {
            reader.addWarning("The record at offset " + position + " is damaged.");
            record = { isDamaged: true };
        }
        onRecord(Object.assign(record, { type, name: WMF_RECORD_NAMES[type] || "Unknown (" + toHex(type, 4) + ")" }));
        position += size;
    }
    reader.addWarning("This file is truncated.");
    return count;
}

// Reads the parameters, which are generally in reverse order. Without any that are known, the
// result is empty.
function wmfReadParameters(data, type) {
    const word = (index) => data.shortLeAt(index * 2), unsigned = (index) => data.ushortLeAt(index * 2), color = (index) => data.uintLeAt(index * 2);
    // Coordinates have y before x.
    const point = (index) => ({ x: word(index + 1), y: word(index) });
    const box = (index) => ({ left: word(index + 3), top: word(index + 2), right: word(index + 1), bottom: word(index) });
    const area = (index) => ({ x: word(index + 3), y: word(index + 2), width: word(index + 1), height: word(index) });
    const points = (index, count) => {
        const view = data.viewAt(index * 2, count * 4);
        if (view.byteLength < count * 4) {
            throw new RangeError("Unexpected end of data.");
        }
        return Array.from({ length: count }, (_, i) => ({ x: view.getInt16(i * 4, true), y: view.getInt16(i * 4 + 2, true) }));
    };

    switch (type) {
        case 0x0102: case 0x0103: case 0x0104: case 0x0106: case 0x0107: case 0x0108: case 0x0127:
            return { value: word(0) };
        case 0x012A: case 0x012B: case 0x012C: case 0x012D: case 0x012E: case 0x01F0: case 0x0234: case 0x0139:
            return { value: unsigned(0) };
        case 0x0201: case 0x0209:
            return { color: color(0) };
        case 0x020A:
            return { count: word(0), extra: word(1) };
        case 0x020B: case 0x020C: case 0x020D: case 0x020E: case 0x020F: case 0x0211: case 0x0213: case 0x0214: case 0x0220:
            return { point: point(0) };
        case 0x0410: case 0x0412:
            return { scale: { x: word(3) / word(2), y: word(1) / word(0) } };
        case 0x0415: case 0x0416: case 0x0418: case 0x041B:
            return { box: box(0) };
        case 0x061C:
            return { box: box(2), corner: point(0) };
        case 0x0817: case 0x081A: case 0x0830:
            return { box: box(4), start: point(2), end: point(0) };
        case 0x041F: case 0x0419:
            return { color: color(0), point: point(2) };
        case 0x0548:
            return { color: color(1), point: point(3) };
        case 0x0228:
            return { region: unsigned(0), regionBrush: unsigned(1) };
        case 0x0429:
            return { region: unsigned(0), regionBrush: unsigned(1), size: point(2) };
        case 0x0324: case 0x0325:
            return { polygons: [ points(1, unsigned(0)) ] };
        case 0x0538: {
            const count = unsigned(0);
            let index = 1 + count;
            return { polygons: Array.from({ length: count }, (_, i) => {
                const polygon = points(index, unsigned(1 + i));
                index += polygon.length * 2;
                return polygon;
            }) };
        }
        case 0x0521: {
            const length = unsigned(0), next = 1 + Math.ceil(length / 2);
            return { text: data.bytesAt(2, length), point: point(next) };
        }
        case 0x0A32: {
            const length = unsigned(2), options = unsigned(3), hasBox = (options & 6) !== 0;
            const start = hasBox ? 16 : 8, distances = start + Math.ceil(length / 2) * 2;
            const hasDistances = distances + length * 2 <= data.length();
            return {
                point: point(0),
                options,
                box: hasBox ? { left: word(4), top: word(5), right: word(6), bottom: word(7) } : null,
                text: data.bytesAt(start, length),
                distances: hasDistances && length > 0 ? Array.from({ length }, (_, i) => data.shortLeAt(distances + i * 2)) : null
            };
        }
        case 0x02FA:
            return { pen: { style: unsigned(0), width: Math.abs(word(1)), color: color(3) } };
        case 0x02FC:
            return { brush: { style: unsigned(0), color: color(1), hatch: unsigned(3) } };
        case 0x02FB:
            return { font: {
                height: word(0), width: word(1), angle: word(2) / 10, weight: word(4), isItalic: data.byteAt(10) !== 0, isUnderlined: data.byteAt(11) !== 0,
                isStruckOut: data.byteAt(12) !== 0, charset: data.byteAt(13), family: data.byteAt(17) >> 4, name: data.getStringAt(18, 32)
            } };
        case 0x0037: case 0x00F7: case 0x0436:
            return { first: unsigned(0), colors: Array.from({ length: Math.min(unsigned(1), (data.length() - 4) >> 2) }, (_, i) => data.uintLeAt(4 + i * 4) & 0xFFFFFF) };
        case 0x06FF:
            return { rectangles: wmfReadRegion(data) };
        case 0x061D:
            return { operation: color(0), area: area(2) };
        case 0x0142: {
            const bitmap = wmfReadDib(data.subReader(4), unsigned(1));
            // Black and white ones can be meant for the current colors.
            bitmap.isMonochrome = unsigned(0) === 3 && bitmap.bits === 1 && data.uintLeAt(4) === 40 && !bitmap.indices;
            return { brush: { style: 5, bitmap } };
        }
        case 0x01F9:
            return { brush: { style: 3, bitmap: wmfReadDeviceBitmap(data, 32) } };
        // For the following ones, the bitmap is optional. Without it, there's an additional parameter.
        case 0x0922: case 0x0940: {
            const hasBitmap = data.length() > 18;
            const target = area(hasBitmap ? 4 : 5);
            return { operation: color(0), area: target, source: { x: word(3), y: word(2), width: target.width, height: target.height },
                bitmap: !hasBitmap ? null : type === 0x0940 ? wmfReadDib(data.subReader(16), 0) : wmfReadDeviceBitmap(data.subReader(16), 10) };
        }
        case 0x0B23: case 0x0B41: {
            const hasBitmap = data.length() > 22;
            return { operation: color(0), area: area(hasBitmap ? 6 : 7), source: area(2),
                bitmap: !hasBitmap ? null : type === 0x0B41 ? wmfReadDib(data.subReader(20), 0) : wmfReadDeviceBitmap(data.subReader(20), 10) };
        }
        case 0x0F43: {
            const bitmap = data.length() > 22 ? wmfReadDib(data.subReader(22), unsigned(2)) : null;
            const source = area(3);
            if (bitmap) {
                // The position in the bitmap is relative to its bottom, even if it's stored from top to bottom.
                source.y = bitmap.height - source.y - source.height;
            }
            return { operation: color(0), area: area(7), source, bitmap };
        }
        case 0x0D33: {
            const bitmap = wmfReadDib(data.subReader(18), unsigned(0)), target = area(5);
            const source = { x: word(4), y: bitmap.height - word(3) - target.height, width: target.width, height: target.height };
            return { operation: 0xCC0020, area: target, source, bitmap };
        }
        case 0x0626:
            return { escape: unsigned(0), data: data.subReader(4, unsigned(1)) };
    }
    return {};
}

// Returns the rectangles that a region consists of. They are in rows.
function wmfReadRegion(data) {
    const rectangles = [];
    let position = 22;
    for (let i = data.ushortLeAt(10); i > 0 && position + 6 <= data.length(); i--) {
        const count = data.ushortLeAt(position), top = data.shortLeAt(position + 2), bottom = data.shortLeAt(position + 4);
        position += 6;
        for (let k = 0; k + 1 < count; k += 2) {
            rectangles.push({ left: data.shortLeAt(position + k * 2), top, right: data.shortLeAt(position + k * 2 + 2), bottom });
        }
        position += count * 2 + 2;
    }
    return rectangles;
}

/*
 Turns a bitmap without a file header into a BMP file. Returns { width, height, bits, bytes,
 mimeType, indices, paletteStart, paletteEntrySize }. The last three are set if the palette consists
 of indices into the current palette of the player, rather than colors.
 */
function wmfReadDib(data, colorUsage) {
    const headerSize = data.uintLeAt(0), isOld = headerSize === 12;
    if (!isOld && (headerSize < 40 || headerSize > 1024)) {
        throw new Error("Invalid header of a bitmap.");
    }
    const width = isOld ? data.ushortLeAt(4) : data.intLeAt(4), height = isOld ? data.shortLeAt(6) : data.intLeAt(8);
    const bits = data.ushortLeAt(isOld ? 10 : 14), compression = isOld ? 0 : data.uintLeAt(16);
    const result = { width, height: Math.abs(height), bits, mimeType: "image/bmp" };
    if (compression === 4 || compression === 5) {
        result.bytes = data.bytesAt(headerSize, data.length());
        result.mimeType = compression === 4 ? "image/jpeg" : "image/png";
        return result;
    }
    const colorCount = (isOld ? 0 : data.uintLeAt(32)) || (bits <= 8 ? 1 << bits : 0);
    const isIndexed = colorUsage === 1 && bits <= 8;
    const entrySize = isIndexed ? 2 : isOld ? 3 : 4;
    const paletteStart = headerSize + (compression === 3 && headerSize === 40 ? 12 : 0);
    const pixels = Math.min(data.length(), paletteStart + Math.min(colorCount, 0x10000) * entrySize);
    // Room for real colors, in case that there are only indices
    const newPaletteSize = isIndexed ? colorCount * (isOld ? 3 : 4) : pixels - paletteStart;
    const start = 14 + paletteStart + newPaletteSize;
    const bytes = new Uint8Array(start + data.length() - pixels), view = new DataView(bytes.buffer);
    view.setUint16(0, 0x424D);
    view.setUint32(2, bytes.length, true);
    view.setUint32(10, start, true);
    bytes.set(data.bytesAt(0, paletteStart), 14);
    bytes.set(data.bytesAt(pixels), start);
    if (isIndexed) {
        result.indices = Array.from({ length: (pixels - paletteStart) >> 1 }, (_, i) => data.ushortLeAt(paletteStart + i * 2));
        result.paletteStart = 14 + paletteStart;
        result.paletteEntrySize = isOld ? 3 : 4;
    } else {
        bytes.set(data.bytesAt(paletteStart, pixels - paletteStart), 14 + paletteStart);
    }
    result.bytes = bytes;
    return result;
}

// Does the same for a bitmap in the format of a device, which consists of rows from top to bottom.
function wmfReadDeviceBitmap(data, start) {
    const width = data.ushortLeAt(2), height = data.ushortLeAt(4), rowSize = data.ushortLeAt(6), planes = data.byteAt(8), bits = data.byteAt(9);
    const result = { width, height, bits: bits * planes, mimeType: "image/bmp" };
    if (planes !== 1 || ![ 1, 16, 24, 32 ].includes(bits) || rowSize * height > data.length() - start || rowSize * 8 < width * bits) {
        return result;
    }
    const newRowSize = Math.ceil(width * bits / 32) * 4, paletteSize = bits === 1 ? 8 : 0;
    const bytes = new Uint8Array(54 + paletteSize + newRowSize * height), view = new DataView(bytes.buffer);
    view.setUint16(0, 0x424D);
    [ [ 2, bytes.length ], [ 10, 54 + paletteSize ], [ 14, 40 ], [ 18, width ], [ 22, -height ] ].forEach(([ offset, value ]) => view.setInt32(offset, value, true));
    view.setUint16(26, 1, true);
    view.setUint16(28, bits, true);
    for (let y = 0; y < height; y++) {
        bytes.set(data.bytesAt(start + y * rowSize, Math.min(rowSize, newRowSize)), 54 + paletteSize + y * newRowSize);
    }
    result.bytes = bytes;
    if (bits === 1) {
        // It's drawn with the current colors for text and its background.
        bytes.fill(255, 58, 61);
        result.isMonochrome = true;
    }
    return result;
}

function wmfFormatColor(color) {
    const name = "#" + [ color & 0xFF, (color >> 8) & 0xFF, (color >> 16) & 0xFF ].map((value) => value.toString(16).toUpperCase().padStart(2, "0")).join("");
    return color >>> 24 === 1 ? "palette entry " + (color & 0xFFFF) : name;
}

// Describes the parameters of a record.
function wmfDescribe(record) {
    if (record.isDamaged) {
        return "Damaged";
    }
    const { value, point, box, area, polygons, pen, brush, font, bitmap } = record;
    const at = ({ x, y }) => "(" + x + ", " + y + ")";
    switch (record.type) {
        case 0x0102: return describeEnum(value, { 1: "Transparent", 2: "Opaque" });
        case 0x0103: return describeEnum(value, WMF_MAP_MODES);
        case 0x0104: return describeEnum(value, WMF_MIX_MODES);
        case 0x0106: return describeEnum(value, { 1: "Alternate", 2: "Winding" });
        case 0x0626:
            return (WMF_ESCAPES[record.escape] || record.escape) + ", " + record.data.length() + " bytes";
        case 0x0521: case 0x0A32:
            return "\"" + decodeString(record.text) + "\" at " + at(point);
    }
    if (polygons) {
        const count = polygons.reduce((sum, polygon) => sum + polygon.length, 0);
        return (polygons.length > 1 ? polygons.length + " polygons, " : "") + count + " points";
    }
    if (pen) {
        return describeEnum(pen.style & 0xF, WMF_PEN_STYLES) + ", width " + pen.width + ", " + wmfFormatColor(pen.color);
    }
    if (brush) {
        const details = brush.bitmap ? brush.bitmap.width + " × " + brush.bitmap.height : brush.style === 1 ? "" : wmfFormatColor(brush.color);
        return [ describeEnum(brush.style, WMF_BRUSH_STYLES), brush.style === 2 ? WMF_HATCH_STYLES[brush.hatch] : "", details ].filter((part) => part).join(", ");
    }
    if (font) {
        const styles = [ font.weight >= 600 ? "bold" : "", font.isItalic ? "italic" : "", font.isUnderlined ? "underlined" : "", font.isStruckOut ? "struck out" : "", font.angle ? font.angle + "°" : "" ];
        return [ font.name || "(default)", "height " + font.height ].concat(styles.filter((style) => style)).join(", ");
    }
    const parts = [];
    if (area) {
        parts.push(at(area) + ", " + area.width + " × " + area.height);
    } else if (box) {
        parts.push("(" + box.left + ", " + box.top + ") to (" + box.right + ", " + box.bottom + ")");
    } else if (point) {
        parts.push(at(point));
    }
    if (record.color !== undefined) {
        parts.push(wmfFormatColor(record.color));
    }
    if (bitmap) {
        parts.push("bitmap of " + bitmap.width + " × " + bitmap.height);
    }
    if (record.operation !== undefined) {
        parts.push(WMF_RASTER_OPERATIONS[(record.operation >> 16) & 0xFF] || "operation " + toHex(record.operation, 8));
    }
    if (record.colors) {
        parts.push(record.colors.length + " colors");
    }
    if (record.rectangles) {
        parts.push(record.rectangles.length + " rectangles");
    }
    if (record.region !== undefined) {
        parts.push("region " + record.region + ", brush " + record.regionBrush);
    }
    return parts.length > 0 ? parts.join(", ") : value === undefined ? "" : String(value);
}

// Collects what is of interest in the whole file.
class WmfSummary {

    constructor(reader) {
        this.reader = reader;
        this.count = 0;
        this.types = new Map();
        this.fonts = new Set();
        this.bitmaps = [];
        this.comments = [];
        this.enhancedSize = 0;
    }

    addRecord(record) {
        this.count++;
        this.types.set(record.name, (this.types.get(record.name) || 0) + 1);
        if (record.font && record.font.name) {
            this.fonts.add(record.font.name);
        }
        const bitmap = record.bitmap || (record.brush && record.brush.bitmap);
        if (bitmap) {
            this.bitmaps.push(bitmap);
        }
        if (record.escape === 15 && record.data) {
            this.addComment(record.data);
        }
    }

    addComment(data) {
        // Programs can include the same picture in the newer format, split into several parts.
        if (data.matches(0, "WMFC") && data.length() >= 34 && data.uintLeAt(4) === 1) {
            this.enhancedSize += data.uintLeAt(22);
            return;
        }
        const text = data.getStringAt(0, Math.min(data.length(), 200));
        this.comments.push(/^[\t\r\n\x20-\x7E]{3,}$/.test(text) ? text.trim() : formatHexBytes(data.bytesAt(0, 33)));
    }

    addTo(results) {
        if (this.fonts.size > 0) {
            results.add("Fonts", Array.from(this.fonts).join(", "));
        }
        if (this.enhancedSize > 0) {
            results.add("Embedded enhanced metafile", this.enhancedSize + " bytes");
        }
        if (this.comments.length > 0) {
            const node = results.add("Comments", this.comments.length);
            addLimited(node, this.comments.length, (i) => {
                node.add(String(i + 1), this.comments[i]);
            }, 100);
        }
        if (this.bitmaps.length > 0) {
            const node = results.add("Bitmaps", this.bitmaps.length);
            addLimited(node, this.bitmaps.length, (i) => {
                const { width, height, bits, bytes, mimeType, indices } = this.bitmaps[i];
                const child = node.add("Bitmap " + (i + 1), width + " × " + height + ", " + bits + " bits per pixel");
                if (bytes && !indices) {
                    child.add("Image", new ResultImage(new Blob([ bytes ], { type: mimeType })));
                }
            }, WMF_MAX_BITMAPS_SHOWN);
        }
        const types = results.add("Types of records", this.types.size);
        Array.from(this.types).sort((a, b) => b[1] - a[1]).slice(0, 200).forEach(([ name, count ]) => types.add(name, count));
    }
}
