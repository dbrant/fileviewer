/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Enhanced metafiles of Windows: https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-emf

// Each record is a call of the Windows function with this name.
const EMF_RECORD_NAMES = {
    1: "Header", 2: "PolyBezier", 3: "Polygon", 4: "Polyline", 5: "PolyBezierTo", 6: "PolylineTo", 7: "PolyPolyline", 8: "PolyPolygon", 9: "SetWindowExtEx", 10: "SetWindowOrgEx", 11: "SetViewportExtEx", 12: "SetViewportOrgEx", 13: "SetBrushOrgEx", 14: "End",
    15: "SetPixelV", 16: "SetMapperFlags", 17: "SetMapMode", 18: "SetBkMode", 19: "SetPolyFillMode", 20: "SetROP2", 21: "SetStretchBltMode", 22: "SetTextAlign", 23: "SetColorAdjustment", 24: "SetTextColor", 25: "SetBkColor", 26: "OffsetClipRgn", 27: "MoveToEx",
    28: "SetMetaRgn", 29: "ExcludeClipRect", 30: "IntersectClipRect", 31: "ScaleViewportExtEx", 32: "ScaleWindowExtEx", 33: "SaveDC", 34: "RestoreDC", 35: "SetWorldTransform", 36: "ModifyWorldTransform", 37: "SelectObject", 38: "CreatePen", 39: "CreateBrushIndirect",
    40: "DeleteObject", 41: "AngleArc", 42: "Ellipse", 43: "Rectangle", 44: "RoundRect", 45: "Arc", 46: "Chord", 47: "Pie", 48: "SelectPalette", 49: "CreatePalette", 50: "SetPaletteEntries", 51: "ResizePalette", 52: "RealizePalette", 53: "ExtFloodFill",
    54: "LineTo", 55: "ArcTo", 56: "PolyDraw", 57: "SetArcDirection", 58: "SetMiterLimit", 59: "BeginPath", 60: "EndPath", 61: "CloseFigure", 62: "FillPath", 63: "StrokeAndFillPath", 64: "StrokePath", 65: "FlattenPath", 66: "WidenPath", 67: "SelectClipPath", 68: "AbortPath",
    70: "Comment", 71: "FillRgn", 72: "FrameRgn", 73: "InvertRgn", 74: "PaintRgn", 75: "ExtSelectClipRgn", 76: "BitBlt", 77: "StretchBlt", 78: "MaskBlt", 79: "PlgBlt", 80: "SetDIBitsToDevice", 81: "StretchDIBits", 82: "ExtCreateFontIndirectW", 83: "ExtTextOutA", 84: "ExtTextOutW",
    85: "PolyBezier16", 86: "Polygon16", 87: "Polyline16", 88: "PolyBezierTo16", 89: "PolylineTo16", 90: "PolyPolyline16", 91: "PolyPolygon16", 92: "PolyDraw16", 93: "CreateMonoBrush", 94: "CreateDIBPatternBrushPt", 95: "ExtCreatePen", 96: "PolyTextOutA", 97: "PolyTextOutW",
    98: "SetICMMode", 99: "CreateColorSpace", 100: "SetColorSpace", 101: "DeleteColorSpace", 102: "GLSRecord", 103: "GLSBoundedRecord", 104: "PixelFormat", 105: "DrawEscape", 106: "ExtEscape", 108: "SmallTextOut", 109: "ForceUFIMapping", 110: "NamedEscape", 111: "ColorCorrectPalette",
    112: "SetICMProfileA", 113: "SetICMProfileW", 114: "AlphaBlend", 115: "SetLayout", 116: "TransparentBlt", 118: "GradientFill", 119: "SetLinkedUFIs", 120: "SetTextJustification", 121: "ColorMatchToTargetW", 122: "CreateColorSpaceW"
};

// The records of the older format with the same meaning, which WmfPlayer can carry out
const EMF_WMF_TYPES = { 9: 0x020C, 10: 0x020B, 11: 0x020E, 12: 0x020D, 15: 0x041F, 17: 0x0103, 18: 0x0102, 19: 0x0106, 20: 0x0104, 22: 0x012E, 24: 0x0209, 25: 0x0201, 26: 0x0220, 29: 0x0415, 30: 0x0416, 31: 0x0412, 32: 0x0410, 33: 0x001E, 34: 0x0127, 42: 0x0418, 43: 0x041B, 44: 0x061C,
    45: 0x0817, 46: 0x0830, 47: 0x081A, 53: 0x0548, 76: 0x0B41, 77: 0x0B41, 78: 0x0B41, 80: 0x0D33, 81: 0x0F43, 83: 0x0A32, 84: 0x0A32, 108: 0x0A32 };

const EMF_COMMENT_PLUS = 0x2B464D45;
const EMF_PLUS_HEADER = 0x4001;
const EMF_MAX_POINTS = 1 << 22;

function parseEmf(reader) {
    const results = new ResultNode("EMF structure");
    try {
        const header = emfReadHeader(reader), node = results.add("Header");
        const { bounds, frame, device, millimeters, description } = header, describeBox = ({ left, top, right, bottom }) => "(" + left + ", " + top + ") to (" + right + ", " + bottom + ")";
        node.add("Bounds", describeBox(bounds) + " pixels");
        node.add("Size", formatNumber((frame.right - frame.left) / 100, 1) + " × " + formatNumber((frame.bottom - frame.top) / 100, 1) + " mm");
        node.add("Version", toHex(reader.uintLeAt(44), 8));
        node.add("File size", reader.uintLeAt(48) + " bytes");
        node.add("Records", reader.uintLeAt(52));
        node.add("Objects", reader.ushortLeAt(56));
        node.add("Device", device.x + " × " + device.y + " pixels, " + millimeters.x + " × " + millimeters.y + " mm");
        if (description) {
            node.add("Description", description.split("\0").filter(Boolean).join(", "));
        }

        const player = new EmfPlayer(reader, header), list = new ResultNode("Records"), summary = new WmfSummary(reader), plus = { count: 0, isDual: true };
        const count = emfReadRecords(reader, (record) => {
            if (record.plusData) {
                plus.count++;
                if (record.plusData.length() >= 4 && record.plusData.ushortLeAt(0) === EMF_PLUS_HEADER) {
                    plus.isDual = (record.plusData.ushortLeAt(2) & 1) !== 0;
                }
            }
            if (summary.count < WMF_MAX_RECORDS_SHOWN) {
                list.add((summary.count + 1) + ": " + record.name, emfDescribe(record));
            }
            summary.addRecord(record);
            player.play(record);
        });
        if (count > WMF_MAX_RECORDS_SHOWN) {
            list.add("…", "and " + (count - WMF_MAX_RECORDS_SHOWN) + " more");
        }
        list.value = count;
        if (plus.count > 0) {
            results.add("EMF+ records", plus.isDual ? "Yes, in addition to normal ones" : "Yes, instead of normal ones");
            if (!plus.isDual) {
                reader.addWarning("This picture uses the EMF+ format, which isn't supported, so parts of it can be missing.");
            }
        }
        summary.addTo(results);
        results.addResult(list);
        player.warnings.forEach((warning) => reader.addWarning(warning));
        const svg = player.getSvg();
        if (svg) {
            reader.setContent({ type: "image", blob: svg });
        }
    } catch (e) {
        reader.addWarning("Error while reading EMF: " + e);
    }
    return results;
}

function emfReadHeader(reader) {
    const box = (offset) => ({ left: reader.intLeAt(offset), top: reader.intLeAt(offset + 4), right: reader.intLeAt(offset + 8), bottom: reader.intLeAt(offset + 12) });
    const point = (offset) => ({ x: reader.intLeAt(offset), y: reader.intLeAt(offset + 4) }), length = reader.uintLeAt(60), start = reader.uintLeAt(64);
    return { bounds: box(8), frame: box(24), device: point(72), millimeters: point(80), description: length > 0 && length < 10000 ? decodeString(reader.bytesAt(start, length * 2).map((b, i, all) => i % 2 === 0 && b === 0 && all[i + 1] === 0 ? 10 : b), "utf-16le").replace(/\n+/g, "\0") : "" };
}

// Calls a function for each record, and returns their number.
function emfReadRecords(reader, onRecord) {
    let count = 0;
    for (let position = 0; position + 8 <= reader.length();) {
        const type = reader.uintLeAt(position), size = reader.uintLeAt(position + 4);
        if (size < 8 || size % 4 !== 0) {
            reader.addWarning("The record at offset " + position + " has an invalid size.");
            return count;
        }
        if (position + size > reader.length()) {
            break;
        }
        count++;
        let record;
        try {
            record = emfReadParameters(reader.subReader(position, size), type);
        } catch (e) {
            reader.addWarning("The record at offset " + position + " is damaged.");
            record = { isDamaged: true };
        }
        onRecord(Object.assign(record, { type: EMF_WMF_TYPES[type] || 0, emfType: type, name: EMF_RECORD_NAMES[type] || "Unknown (" + type + ")" }));
        if (type === 14) {
            return count;
        }
        position += size;
    }
    reader.addWarning("This file is truncated.");
    return count;
}

// Offsets in records are relative to their start.
function emfReadParameters(data, type) {
    const int = (offset) => data.intLeAt(offset), uint = (offset) => data.uintLeAt(offset), point = (offset) => ({ x: int(offset), y: int(offset + 4) });
    const box = (offset) => ({ left: int(offset), top: int(offset + 4), right: int(offset + 8), bottom: int(offset + 12) }), area = (offset) => ({ x: int(offset), y: int(offset + 4), width: int(offset + 8), height: int(offset + 12) });
    const points = (offset, count, isShort) => {
        const view = data.viewAt(offset, count * (isShort ? 4 : 8));
        if (count > EMF_MAX_POINTS || view.byteLength < count * (isShort ? 4 : 8)) {
            throw new RangeError("Unexpected end of data.");
        }
        return Array.from({ length: count }, (_, i) => isShort ? { x: view.getInt16(i * 4, true), y: view.getInt16(i * 4 + 2, true) } : { x: view.getInt32(i * 8, true), y: view.getInt32(i * 8 + 4, true) });
    };
    const transform = (offset) => [ 0, 4, 8, 12, 16, 20 ].map((i) => data.floatLeAt(offset + i));
    // The header and the pixels of a bitmap are stored separately.
    const bitmap = (offset, usage) => {
        const headerSize = uint(offset + 4), pixelSize = uint(offset + 12);
        if (headerSize === 0) {
            return null;
        }
        const bytes = new Uint8Array(Math.min(headerSize, data.length()) + Math.min(pixelSize, data.length())), header = data.bytesAt(uint(offset), headerSize);
        bytes.set(header);
        bytes.set(data.bytesAt(uint(offset + 8), pixelSize), header.length);
        const result = wmfReadDib(new DataReader(bytes), usage);
        result.source = new DataReader(bytes);
        return result;
    };
    const rectangles = (offset) => Array.from({ length: Math.min(uint(offset + 8), data.length() >> 4) }, (_, i) => box(offset + 32 + i * 16));

    switch (type) {
        case 2: case 3: case 4: case 5: case 6: case 85: case 86: case 87: case 88: case 89:
            return { polygons: [ points(28, uint(24), type >= 85) ] };
        case 7: case 8: case 90: case 91: {
            const count = uint(24);
            let offset = 32 + count * 4;
            if (offset > data.length()) {
                throw new RangeError("Unexpected end of data.");
            }
            return { polygons: Array.from({ length: count }, (_, i) => {
                const polygon = points(offset, uint(32 + i * 4), type >= 90);
                offset += polygon.length * (type >= 90 ? 4 : 8);
                return polygon;
            }) };
        }
        case 56: case 92: {
            const polygon = points(28, uint(24), type === 92);
            return { polygons: [ polygon ], pointTypes: Array.from(data.bytesAt(28 + polygon.length * (type === 92 ? 4 : 8), polygon.length)) };
        }
        case 9: case 10: case 11: case 12: case 13: case 26: case 27: case 54:
            return { point: point(8) };
        case 15:
            return { point: point(8), color: uint(16) & 0xFFFFFF };
        case 16: case 17: case 18: case 19: case 20: case 21: case 22: case 33: case 34: case 37: case 40: case 48: case 57: case 58: case 67: case 98: case 115:
            return { value: data.length() >= 12 ? int(8) : 0 };
        case 24: case 25:
            return { color: uint(8) & 0xFFFFFF };
        case 29: case 30: case 42: case 43:
            return { box: box(8) };
        case 31: case 32:
            return { scale: { x: int(8) / int(12), y: int(16) / int(20) } };
        case 35:
            return { transform: transform(8) };
        case 36:
            return { transform: transform(8), value: uint(32) };
        case 38:
            return { index: uint(8), pen: { style: uint(12), width: Math.abs(int(16)), color: uint(24) & 0xFFFFFF } };
        case 39:
            return { index: uint(8), brush: { style: uint(12), color: uint(16) & 0xFFFFFF, hatch: uint(20) } };
        case 41:
            return { point: point(8), radius: uint(16), startAngle: data.floatLeAt(20), sweepAngle: data.floatLeAt(24) };
        case 44:
            return { box: box(8), corner: point(24) };
        case 45: case 46: case 47: case 55:
            return { box: box(8), start: point(24), end: point(32) };
        case 49:
            return { index: uint(8), colors: Array.from({ length: Math.min(data.ushortLeAt(14), (data.length() - 16) >> 2) }, (_, i) => uint(16 + i * 4) & 0xFFFFFF) };
        case 53:
            return { point: point(8), color: uint(16) };
        case 70: {
            const size = uint(8);
            return size >= 4 && uint(12) === EMF_COMMENT_PLUS ? { plusData: data.subReader(16, size - 4) } : { comment: data.subReader(12, size) };
        }
        case 71:
            return { regionBrush: uint(28), rectangles: rectangles(32) };
        case 72:
            return { regionBrush: uint(28), size: point(32), rectangles: rectangles(40) };
        case 73: case 74:
            return { rectangles: rectangles(28) };
        case 75:
            return { value: uint(12), rectangles: uint(8) >= 32 ? rectangles(16) : null };
        case 76: case 78: {
            const target = area(24);
            return { area: target, operation: uint(40), source: { x: int(44), y: int(48), width: target.width, height: target.height }, bitmap: bitmap(84, uint(80)) };
        }
        case 77: case 114: case 116:
            return { area: area(24), operation: uint(40), source: { x: int(44), y: int(48), width: int(100), height: int(104) }, bitmap: bitmap(84, uint(80)) };
        case 79:
            return { corners: points(24, 3), operation: 0xCC0020, source: area(48), bitmap: bitmap(100, uint(96)) };
        case 80: {
            const image = bitmap(48, uint(64)), source = area(32);
            return { area: { x: int(24), y: int(28), width: source.width, height: source.height }, operation: 0xCC0020, source: { ...source, y: image ? image.height - source.y - source.height : 0 }, bitmap: image };
        }
        case 81: {
            const image = bitmap(48, uint(64)), source = area(32);
            // The position in the bitmap is relative to its bottom.
            return { area: { x: int(24), y: int(28), width: int(72), height: int(76) }, operation: uint(68), source: { ...source, y: image ? image.height - source.y - source.height : 0 }, bitmap: image };
        }
        case 82:
            return { index: uint(8), font: { height: int(12), width: int(16), angle: int(20) / 10, weight: int(28), isItalic: data.byteAt(32) !== 0, isUnderlined: data.byteAt(33) !== 0, isStruckOut: data.byteAt(34) !== 0, charset: data.byteAt(35), family: data.byteAt(39) >> 4,
                name: data.getStringAt(40, 64, "utf-16le") } };
        case 83: case 84: {
            const length = uint(44), options = uint(52), distances = uint(72), step = options & 0x2000 ? 8 : 4, start = uint(48);
            return { point: point(36), options, box: options & 6 ? box(56) : null, text: type === 83 ? data.bytesAt(start, length) : emfReadText(data, start, length),
                distances: distances > 0 && length > 0 && distances + length * step <= data.length() ? Array.from({ length }, (_, i) => int(distances + i * step)) : null };
        }
        case 108: {
            const length = uint(16), options = uint(20), hasBox = !(options & 0x100), start = hasBox ? 52 : 36;
            return { point: point(8), options, box: hasBox && options & 6 ? box(36) : null, text: options & 0x200 ? Array.from(data.bytesAt(start, length), (c) => String.fromCharCode(c)).join("") : emfReadText(data, start, length), distances: null };
        }
        case 93: case 94: {
            const image = bitmap(16, uint(12));
            image.isMonochrome = type === 93 && image.bits === 1 && !image.indices;
            return { index: uint(8), brush: { style: 5, bitmap: image } };
        }
        case 95: {
            // The style of the brush can make the pen invisible.
            const style = uint(28), isInvisible = uint(36) === 1;
            return { index: uint(8), pen: { style: isInvisible ? 5 : style, width: style & 0x10000 ? uint(32) : 1, color: uint(40) & 0xFFFFFF } };
        }
        case 118: {
            const count = uint(24), shapes = uint(28), mode = uint(32);
            const vertices = Array.from({ length: Math.min(count, data.length() >> 4) }, (_, i) => {
                const start = 36 + i * 16, color = [ 8, 10, 12 ].map((offset) => data.byteAt(start + offset + 1));
                return { ...point(start), color: color[0] | color[1] << 8 | color[2] << 16 };
            });
            const size = mode === 2 ? 3 : 2;
            return { mode, gradients: Array.from({ length: Math.min(shapes, data.length() >> 3) }, (_, i) => Array.from({ length: size }, (unused, k) => vertices[uint(36 + count * 16 + (i * size + k) * 4)])).filter((shape) => shape.every(Boolean)) };
        }
        case 120:
            return { extra: int(8), count: int(12) };
    }
    return {};
}

function emfReadText(data, start, length) {
    const view = data.viewAt(start, length * 2);
    let text = "";
    for (let i = 0; i + 2 <= view.byteLength; i += 2) {
        text += String.fromCharCode(view.getUint16(i, true));
    }
    return text;
}

function emfDescribe(record) {
    const { emfType, text, point, transform, value } = record;
    if (typeof text === "string") {
        return (record.options & 0x10 ? text.length + " glyphs" : "\"" + text + "\"") + " at (" + point.x + ", " + point.y + ")";
    }
    if (record.plusData) {
        return "EMF+, " + record.plusData.length() + " bytes";
    }
    if (record.comment) {
        return record.comment.length() + " bytes";
    }
    if (transform) {
        return transform.map((number) => Number(number.toFixed(4))).join(", ");
    }
    if (record.gradients) {
        return record.gradients.length + (record.mode === 2 ? " triangles" : " rectangles");
    }
    if ([ 33, 14, 28, 52, 59, 60, 61, 62, 63, 64, 65, 66, 68 ].includes(emfType)) {
        return "";
    }
    if ((emfType === 37 || emfType === 40) && value < 0) {
        return "standard object " + (value & 0x7FFFFFFF);
    }
    return wmfDescribe(record);
}
