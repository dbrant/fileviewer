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

/*
 AutoCAD's Drawing Exchange Format. A file is a sequence of groups, which consist of a number (the
 group code) and a value. The code determines the type of the value, and what it means. In text
 files, each of these is on a line of its own. There is also a binary variant.

 A group with the code 0 starts a new record, such as an entity (something that is drawn), or an
 entry of a table. The drawing is converted to SVG by dxfRenderer.js.
 */

const DXF_BINARY_SIGNATURE = "AutoCAD Binary DXF\r\n\x1A\0";

const DXF_VERSIONS = {
    "MC0.0": "1.1", "AC1.2": "1.2", "AC1.40": "1.4", "AC1.50": "2.0", "AC2.10": "2.10", "AC2.21": "2.21", "AC2.22": "2.22", AC1001: "2.22", AC1002: "2.5", AC1003: "2.6",
    AC1004: "R9", AC1006: "R10", AC1009: "R11/R12", AC1012: "R13", AC1014: "R14", AC1015: "2000", AC1018: "2004", AC1021: "2007", AC1024: "2010", AC1027: "2013", AC1032: "2018"
};

const DXF_UNITS = [
    "None", "Inches", "Feet", "Miles", "Millimeters", "Centimeters", "Meters", "Kilometers", "Microinches", "Mils", "Yards", "Angstroms", "Nanometers", "Microns", "Decimeters",
    "Decameters", "Hectometers", "Gigameters", "Astronomical units", "Light years", "Parsecs", "US survey feet", "US survey inches", "US survey yards", "US survey miles"
];

const DXF_TABLE_NAMES = {
    VPORT: "Views on the screen", LTYPE: "Line types", LAYER: "Layers", STYLE: "Text styles", VIEW: "Saved views", UCS: "Coordinate systems", APPID: "Applications",
    DIMSTYLE: "Dimension styles", BLOCK_RECORD: "Block records"
};

// What the group codes mean in most kinds of records
const DXF_CODE_NAMES = {
    1: "Text", 2: "Name", 3: "Additional text", 5: "Handle", 6: "Line type", 7: "Text style", 8: "Layer", 39: "Thickness", 48: "Line type scale", 60: "Hidden", 62: "Color",
    67: "In paper space", 70: "Flags", 100: "Class", 105: "Handle", 210: "Extrusion direction", 330: "Owner", 370: "Line weight", 420: "True color", 430: "Color name", 440: "Transparency"
};
const DXF_TEXT_CODES = {
    10: "Position", 11: "Alignment point", 40: "Height", 41: "Width factor", 50: "Rotation", 51: "Slant", 71: "Mirroring", 72: "Horizontal alignment", 73: "Vertical alignment"
};
const DXF_DIMENSION_CODES = {
    2: "Block", 3: "Dimension style", 10: "Definition point", 11: "Middle of text", 13: "First point", 14: "Second point", 42: "Measurement", 50: "Rotation", 70: "Type"
};
// The ones that have a different meaning, or one of their own, in certain records
const DXF_RECORD_CODE_NAMES = {
    LINE: { 10: "Start", 11: "End" },
    POINT: { 10: "Position" },
    CIRCLE: { 10: "Center", 40: "Radius" },
    ARC: { 10: "Center", 40: "Radius", 50: "Start angle", 51: "End angle" },
    ELLIPSE: { 10: "Center", 11: "Major axis", 40: "Axis ratio", 41: "Start parameter", 42: "End parameter" },
    TEXT: DXF_TEXT_CODES,
    ATTRIB: Object.assign({ 2: "Tag" }, DXF_TEXT_CODES, { 73: "Field length", 74: "Vertical alignment" }),
    ATTDEF: Object.assign({ 2: "Tag", 3: "Prompt" }, DXF_TEXT_CODES, { 73: "Field length", 74: "Vertical alignment" }),
    MTEXT: { 10: "Position", 11: "Direction", 40: "Height", 41: "Column width", 44: "Line spacing", 50: "Rotation", 71: "Attachment point", 72: "Drawing direction" },
    INSERT: { 2: "Block", 10: "Position", 41: "X scale", 42: "Y scale", 43: "Z scale", 44: "Column spacing", 45: "Row spacing", 50: "Rotation", 66: "Has attributes", 70: "Columns", 71: "Rows" },
    LWPOLYLINE: { 10: "Vertex", 38: "Elevation", 40: "Start width", 41: "End width", 42: "Bulge", 43: "Width", 90: "Number of vertices" },
    POLYLINE: { 10: "Elevation", 40: "Start width", 41: "End width", 66: "Has vertices", 71: "M count", 72: "N count", 73: "M density", 74: "N density", 75: "Smoothing" },
    VERTEX: { 10: "Position", 40: "Start width", 41: "End width", 42: "Bulge" },
    SPLINE: { 10: "Control point", 11: "Fit point", 12: "Start tangent", 13: "End tangent", 40: "Knot", 41: "Weight", 71: "Degree", 72: "Number of knots", 73: "Number of control points", 74: "Number of fit points" },
    HATCH: { 2: "Pattern", 10: "Elevation", 41: "Pattern scale", 52: "Pattern angle", 70: "Solid", 75: "Style", 91: "Number of boundaries", 450: "Gradient", 470: "Gradient name" },
    DIMENSION: DXF_DIMENSION_CODES,
    ARC_DIMENSION: DXF_DIMENSION_CODES,
    LARGE_RADIAL_DIMENSION: DXF_DIMENSION_CODES,
    LEADER: { 3: "Dimension style", 10: "Vertex", 71: "Has arrowhead", 72: "Curved" },
    VIEWPORT: { 10: "Center", 12: "Center of view", 16: "View direction", 17: "View target", 40: "Width", 41: "Height", 45: "View height", 51: "Twist angle", 68: "Status", 69: "Number" },
    IMAGE: { 10: "Position", 11: "Horizontal pixel", 12: "Vertical pixel", 13: "Size in pixels", 340: "Image definition" },
    SOLID: { 10: "First corner", 11: "Second corner", 12: "Third corner", 13: "Fourth corner" },
    TRACE: { 10: "First corner", 11: "Second corner", 12: "Third corner", 13: "Fourth corner" },
    "3DFACE": { 10: "First corner", 11: "Second corner", 12: "Third corner", 13: "Fourth corner", 70: "Invisible edges" }
};

const DXF_ENTITY_NAMES = {
    LINE: "Line", "3DLINE": "Line", POINT: "Point", CIRCLE: "Circle", ARC: "Arc", ELLIPSE: "Ellipse", TEXT: "Text", MTEXT: "Paragraph text", INSERT: "Block reference", ATTRIB: "Attribute",
    ATTDEF: "Attribute definition", LWPOLYLINE: "Polyline", POLYLINE: "Polyline", SPLINE: "Spline", HATCH: "Hatch", DIMENSION: "Dimension", LEADER: "Leader", MULTILEADER: "Multileader",
    VIEWPORT: "Viewport", IMAGE: "Image", SOLID: "Filled shape", TRACE: "Trace", "3DFACE": "3D face", "3DSOLID": "3D solid", WIPEOUT: "Wipeout", XLINE: "Construction line", RAY: "Ray",
    MLINE: "Multiline", TOLERANCE: "Tolerance", ACAD_TABLE: "Table", MESH: "Mesh", REGION: "Region", OLE2FRAME: "OLE object", SHAPE: "Shape", BODY: "3D body", HELIX: "Helix"
};

const DXF_MAX_RECORDS_SHOWN = 500;
const DXF_MAX_GROUPS_SHOWN = 100;
// The limit for the size of what is read, which takes several times as much memory
const DXF_MAX_SIZE = 1 << 28;

// The types of values
const DXF_STRING = 0, DXF_NUMBER = 1, DXF_BINARY = 2;
// The sizes of numbers in binary files. Negative ones are integers.
const DXF_CODE_SIZES = (() => {
    const sizes = new Int8Array(1072);
    [
        [ 10, 59, 8 ], [ 60, 79, -2 ], [ 90, 99, -4 ], [ 110, 149, 8 ], [ 160, 169, -8 ], [ 170, 179, -2 ], [ 210, 239, 8 ], [ 270, 289, -2 ], [ 290, 299, -1 ], [ 370, 389, -2 ], [ 400, 409, -2 ],
        [ 420, 429, -4 ], [ 440, 459, -4 ], [ 460, 469, 8 ], [ 1010, 1059, 8 ], [ 1060, 1070, -2 ], [ 1071, 1071, -4 ]
    ].forEach(([ first, last, size ]) => sizes.fill(size, first, last + 1));
    return sizes;
})();

function dxfGetValueType(code) {
    return code >= 310 && code <= 319 || code === 1004 ? DXF_BINARY : DXF_CODE_SIZES[code] ? DXF_NUMBER : DXF_STRING;
}

function parseDxf(reader) {
    const results = new ResultNode("DXF structure");
    try {
        const drawing = dxfRead(reader);
        dxfDescribe(results, reader, drawing);
        const renderer = new DxfRenderer(drawing);
        const views = renderer.getViews();
        renderer.warnings.forEach((warning) => reader.addWarning(warning));
        if (views.length === 0) {
            const count = drawing.entities.length;
            reader.addWarning(count === 0 ? "This drawing is empty." : "Nothing in this drawing is visible.");
        } else {
            const blobs = new Map();
            const getPage = (i) => {
                if (!blobs.has(i)) {
                    blobs.set(i, views[i].getSvg());
                }
                return blobs.get(i);
            };
            if (views.length === 1) {
                reader.setContent({ type: "image", blob: getPage(0) });
            } else {
                reader.setContent({ type: "image", pageCount: views.length, getPage, pageLabel: "View", getPageName: (i) => views[i].name, firstPage: Math.max(0, views.findIndex((view) => view.isFirst)) });
            }
        }
    } catch (e) {
        reader.addWarning("Error while reading DXF: " + e);
    }
    return results;
}

// A record, with its groups in a flat list of codes and values. Some kinds of entities are followed
// by others that belong to them.
class DxfRecord {

    constructor(type) {
        this.type = type;
        this.groups = [];
        this.children = null;
        // The handle of the dictionary with additional objects for this one
        this.dictionary = "";
    }

    // Returns the first value with a group code.
    get(code, fallback) {
        const { groups } = this;
        for (let i = 0; i < groups.length; i += 2) {
            if (groups[i] === code) {
                return groups[i + 1];
            }
        }
        return fallback;
    }

    getAll(code) {
        const { groups } = this, result = [];
        for (let i = 0; i < groups.length; i += 2) {
            if (groups[i] === code) {
                result.push(groups[i + 1]);
            }
        }
        return result;
    }

    // Returns the point whose first coordinate has this code. The codes of the others are 10 and 20 higher.
    getPoint(code, fallback) {
        const x = this.get(code);
        return x === undefined ? fallback : [ x, this.get(code + 10, 0), this.get(code + 20, 0) ];
    }

    getPoints(code) {
        const { groups } = this, result = [];
        for (let i = 0; i < groups.length; i += 2) {
            if (groups[i] === code) {
                result.push([ groups[i + 1], 0, 0 ]);
            } else if (result.length > 0 && groups[i] === code + 10) {
                result[result.length - 1][1] = groups[i + 1];
            } else if (result.length > 0 && groups[i] === code + 20) {
                result[result.length - 1][2] = groups[i + 1];
            }
        }
        return result;
    }

    // The groups that an application added to a record
    getExtendedData(application) {
        const { groups } = this, result = [];
        for (let i = 0, isFound = false; i < groups.length; i += 2) {
            if (groups[i] === 1001) {
                isFound = String(groups[i + 1]).toUpperCase() === application;
            } else if (isFound && groups[i] >= 1000) {
                result.push([ groups[i], groups[i + 1] ]);
            }
        }
        return result;
    }
}

function dxfNormalizeHandle(handle) {
    return String(handle).trim().replace(/^0+(?=.)/, "").toUpperCase();
}

// Names aren't case-sensitive.
function dxfNormalizeName(name) {
    return String(name === undefined ? "" : name).trim().toUpperCase();
}

// Everything that a file contains, sorted by kind
class DxfDrawing {

    constructor() {
        this.sections = [];
        // Header variables, by name
        this.variables = new Map();
        // Lists of records, by the name of the table
        this.tables = new Map();
        // { name, record, entities }, by normalized name
        this.blocks = new Map();
        this.entities = [];
        this.objects = [];
        this.classes = [];
        this.thumbnail = null;
    }

    getSection(name) {
        const section = this.sections.find((candidate) => candidate.name === name);
        return section ? section.records : [];
    }

    // Returns the first value of a header variable.
    getVariable(name, fallback) {
        const record = this.variables.get(name);
        return record && record.groups.length > 1 ? record.groups[1] : fallback;
    }

    getTable(name) {
        return this.tables.get(name) || [];
    }

    // Sorts out the records, after they have all been read.
    organize() {
        this.getSection("HEADER").forEach((record) => this.variables.set(record.type.toUpperCase(), record));
        let table = null;
        for (const record of this.getSection("TABLES")) {
            if (record.type === "TABLE") {
                table = [];
                this.tables.set(dxfNormalizeName(record.get(2)), table);
            } else if (table && record.type !== "ENDTAB") {
                table.push(record);
            }
        }
        let block = null;
        for (const record of dxfAttachChildren(this.getSection("BLOCKS"))) {
            if (record.type === "BLOCK") {
                block = { name: String(record.get(2, "")).trim(), record, entities: [] };
                this.blocks.set(dxfNormalizeName(block.name), block);
            } else if (record.type === "ENDBLK") {
                block = null;
            } else if (block) {
                block.entities.push(record);
            }
        }
        this.entities = dxfAttachChildren(this.sections.filter((section) => section.name === "ENTITIES").flatMap((section) => section.records));
        this.objects = this.getSection("OBJECTS");
        this.classes = this.getSection("CLASSES");
        const thumbnail = this.getSection("THUMBNAILIMAGE")[0];
        if (thumbnail) {
            this.thumbnail = dxfJoinBytes(thumbnail.getAll(310));
        }
    }
}

// The vertices of a polyline and the attributes of a block reference are records of their own, up
// to one that marks the end.
function dxfAttachChildren(records) {
    const result = [];
    let parent = null;
    for (const record of records) {
        if (record.type === "SEQEND") {
            parent = null;
        } else if (parent && record.type === (parent.type === "POLYLINE" ? "VERTEX" : "ATTRIB")) {
            parent.children.push(record);
        } else {
            parent = record.type === "POLYLINE" || record.type === "INSERT" ? record : null;
            if (parent) {
                parent.children = [];
            }
            result.push(record);
        }
    }
    return result;
}

function dxfJoinBytes(parts) {
    const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let position = 0;
    parts.forEach((part) => {
        result.set(part, position);
        position += part.length;
    });
    return result;
}

function dxfParseHex(text) {
    const result = new Uint8Array(text.length >> 1);
    for (let i = 0; i < result.length; i++) {
        result[i] = parseInt(text.substr(i * 2, 2), 16);
    }
    return result;
}

// Returns a DxfDrawing, which is incomplete if the file is damaged.
function dxfRead(reader) {
    if (reader.length() > DXF_MAX_SIZE) {
        reader.addWarning("This file is very large. Only the first part of it is shown.");
    }
    if (reader.matches(0, DXF_BINARY_SIGNATURE)) {
        return dxfCollect(reader, (onGroup, drawing) => dxfReadBinaryGroups(reader, onGroup, drawing), true);
    }
    // Newer versions use UTF-8. Older ones use the code page that they were written with, although
    // not all programs keep to that.
    try {
        return dxfCollect(reader, (onGroup, drawing) => dxfReadTextGroups(reader, new TextDecoder("utf-8", { fatal: true }), onGroup, drawing), false);
    } catch (e) {
        if (e.name !== "TypeError") {
            throw e;
        }
        return dxfCollect(reader, (onGroup, drawing) => dxfReadTextGroups(reader, dxfGetDecoder(reader), onGroup, drawing), false);
    }
}

// Finds the code page near the start of the file.
function dxfGetDecoder(reader) {
    const start = decodeString(reader.bytesAt(0, 1 << 16));
    const match = /\$DWGCODEPAGE\s+3\s+(\S+)/i.exec(start);
    const number = match ? /(\d+)$/.exec(match[1]) : null;
    const name = !match ? "" : /^dos850$/i.test(match[1]) ? "ibm850" : /932/.test(match[1]) ? "shift_jis" : /936/.test(match[1]) ? "gbk" : /949|1361/.test(match[1]) ? "euc-kr" : /950/.test(match[1]) ? "big5"
        : number ? "windows-" + number[1] : "";
    try {
        return new TextDecoder(name || "windows-1252");
    } catch (e) {
        return new TextDecoder("windows-1252");
    }
}

// Collects the groups into records. Reading stops when the function that gets a group returns false.
function dxfCollect(reader, readGroups, isBinary) {
    const drawing = new DxfDrawing();
    drawing.isBinary = isBinary;
    let section = null, record = null, isStart = false, isEnded = false, isInBraces = false;
    drawing.warnings = new Set();
    const addRecord = (type) => {
        record = new DxfRecord(type);
        section.records.push(record);
    };
    readGroups((code, value) => {
        if (code === 0) {
            const type = value.trim().toUpperCase();
            isInBraces = false;
            if (type === "EOF") {
                isEnded = true;
                return false;
            }
            if (type === "SECTION") {
                section = { name: "", records: [] };
                drawing.sections.push(section);
                record = null;
                isStart = true;
            } else if (type === "ENDSEC") {
                section = record = null;
            } else if (section) {
                addRecord(type);
            }
        } else if (isStart && code === 2) {
            section.name = value.trim().toUpperCase();
            isStart = false;
        } else if (!section && code === 2) {
            // The start of the section is missing.
            section = { name: value.trim().toUpperCase(), records: [] };
            drawing.sections.push(section);
        } else if (!section || code === 999) {
            // A comment, or something that doesn't belong here
        } else if (code === 9 && section.name === "HEADER") {
            addRecord(value.trim());
        } else if (code === 102 && value.startsWith("{ACAD_")) {
            // Lists of objects that refer to this one. These look like properties of the record itself.
            isInBraces = true;
        } else if (isInBraces) {
            if (code === 360 && record) {
                record.dictionary = value;
            }
            isInBraces = !(code === 102 && value.startsWith("}"));
        } else {
            if (!record) {
                addRecord("");
            }
            record.groups.push(code, value);
        }
        return true;
    }, drawing);
    drawing.organize();
    if (!isEnded && reader.length() <= DXF_MAX_SIZE && drawing.warnings.size === 0) {
        drawing.warnings.add("The end of the file is missing.");
    }
    drawing.warnings.forEach((warning) => reader.addWarning(warning));
    return drawing;
}

// Calls a function with the code and value of each group of a text file.
function dxfReadTextGroups(reader, decoder, onGroup, drawing) {
    const end = Math.min(reader.length(), DXF_MAX_SIZE), blockSize = 1 << 20;
    const separator = reader.indexOf("\n", 0, 4096) >= 0 ? "\n" : "\r";
    let rest = "", code = -1, line = 0;
    for (let position = 0; position < end; position += blockSize) {
        const isLast = position + blockSize >= end;
        const text = rest + decoder.decode(reader.bytesAt(position, Math.min(blockSize, end - position)), { stream: !isLast || end < reader.length() });
        let start = 0;
        while (start < text.length) {
            let next = text.indexOf(separator, start);
            if (next < 0) {
                if (!isLast) {
                    break;
                }
                next = text.length;
            }
            const value = text.substring(start, separator === "\n" && next > start && text.charCodeAt(next - 1) === 13 ? next - 1 : next);
            start = next + 1;
            line++;
            if (code < 0) {
                code = /^\s*-?\d+\s*$/.test(value) ? Math.abs(parseInt(value, 10)) : -1;
                if (code < 0 && value.trim() !== "" && value.charCodeAt(0) !== 0x1A) {
                    drawing.warnings.add("This file is damaged. Line " + line + " should be a number, and what comes after it isn't shown.");
                    return;
                }
                continue;
            }
            const type = dxfGetValueType(code);
            const groupCode = code;
            code = -1;
            if (onGroup(groupCode, type === DXF_NUMBER ? parseFloat(value) || 0 : type === DXF_BINARY ? dxfParseHex(value.trim()) : value) === false) {
                return;
            }
        }
        rest = text.substring(start);
    }
}

function dxfReadBinaryGroups(reader, onGroup, drawing) {
    // Group codes were one byte before R13. After this comes a "0" group either way.
    let position = DXF_BINARY_SIGNATURE.length;
    const isWide = reader.byteAt(position + 1) === 0;
    let decoder = new TextDecoder("windows-1252"), isCodePageKnown = false;
    const end = Math.min(reader.length(), DXF_MAX_SIZE);
    while (position < end) {
        let code, value;
        if (isWide) {
            code = reader.ushortLeAt(position);
            position += 2;
        } else {
            code = reader.byteAt(position++);
            if (code === 255) {
                code = reader.ushortLeAt(position);
                position += 2;
            }
        }
        if (dxfGetValueType(code) === DXF_BINARY) {
            const size = reader.byteAt(position);
            value = reader.bytesAt(position + 1, size).slice();
            position += 1 + size;
        } else {
            const size = DXF_CODE_SIZES[code] || 0;
            switch (size) {
                case 0: {
                    const next = reader.indexOf([ 0 ], position);
                    if (next < 0) {
                        throw new Error("Unexpected end of data.");
                    }
                    value = decoder.decode(reader.bytesAt(position, next - position));
                    position = next + 1;
                    break;
                }
                case 8: value = reader.doubleLeAt(position); break;
                case -1: value = reader.byteAt(position); break;
                case -2: value = reader.shortLeAt(position); break;
                case -4: value = reader.intLeAt(position); break;
                case -8: value = reader.longLeAt(position); break;
            }
            position += Math.abs(size);
            if (size === 8 && !isFinite(value)) {
                value = 0;
            }
        }
        if (onGroup(code, value) === false) {
            return;
        }
        if (!isCodePageKnown && code === 0 && drawing.sections.length > 1) {
            isCodePageKnown = true;
            const version = drawing.getSection("HEADER").find((record) => record.type === "$ACADVER");
            if (version && String(version.get(1)) >= "AC1021") {
                decoder = new TextDecoder("utf-8");
            }
        }
    }
}

// Replaces the codes for characters that the file's encoding doesn't have.
function dxfDecodeText(text) {
    return String(text).replace(/\\U\+([0-9A-F]{4})/gi, (match, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\M\+([1-5])([0-9A-F]{4})/gi, (match, page, hex) => decodeString(dxfParseHex(hex), [ "shift_jis", "big5", "euc-kr", "euc-kr", "gbk" ][page - 1]));
}

function dxfDescribe(results, reader, drawing) {
    const version = String(drawing.getVariable("$ACADVER", "")).trim();
    results.add("Encoding", drawing.isBinary ? "Binary" : "Text");
    results.add("Version", !version ? "Not specified" : (DXF_VERSIONS[version] ? "AutoCAD " + DXF_VERSIONS[version] : "Unknown") + " (" + version + ")");
    const codePage = drawing.getVariable("$DWGCODEPAGE");
    if (codePage) {
        results.add("Code page", codePage);
    }
    const units = drawing.getVariable("$INSUNITS");
    if (units !== undefined) {
        results.add("Units", describeEnum(units, DXF_UNITS));
    }
    [ [ "$TDCREATE", "Created" ], [ "$TDUPDATE", "Last saved" ] ].forEach(([ name, label ]) => {
        // Days since the start of the Julian calendar, in local time
        const days = drawing.getVariable(name);
        if (days > 2400000 && days < 2600000) {
            results.add(label, formatDate(Math.round((days - 2440587.5) * 86400) * 1000).replace(" UTC", ""));
        }
    });
    const editor = drawing.getVariable("$LASTSAVEDBY");
    if (editor) {
        results.add("Last saved by", dxfDecodeText(editor));
    }
    if (drawing.thumbnail && drawing.thumbnail.length > 40) {
        const blob = dxfGetThumbnail(drawing.thumbnail);
        results.add("Preview image", new ResultImage(blob));
        reader.setEmbeddedPreview(blob);
    }

    if (drawing.variables.size > 0) {
        const node = results.add("Header variables", drawing.variables.size);
        drawing.variables.forEach((record, name) => node.add(name, dxfDescribeGroups(record).map(({ value }) => value).join(", ")));
    }
    if (drawing.classes.length > 0) {
        const node = results.add("Classes", drawing.classes.length);
        addLimited(node, drawing.classes.length, (i) => node.add(drawing.classes[i].get(1, ""), drawing.classes[i].get(3, "")), DXF_MAX_RECORDS_SHOWN);
    }
    const tables = new ResultNode("Tables");
    drawing.tables.forEach((records, name) => {
        const node = tables.add(DXF_TABLE_NAMES[name] || name, records.length);
        addLimited(node, records.length, (i) => {
            const record = records[i];
            const summary = name === "LAYER" ? dxfDescribeLayer(record) : name === "LTYPE" ? dxfDecodeText(record.get(3, "")).trim() : name === "STYLE" ? record.get(3, "") : "";
            dxfAddGroups(node.add(dxfDecodeText(record.get(2, "")) || "(no name)", summary), record);
        }, DXF_MAX_RECORDS_SHOWN);
    });
    if (tables.nodes.length > 0) {
        tables.value = tables.nodes.length;
        results.addResult(tables);
    }
    if (drawing.blocks.size > 0) {
        const node = results.add("Blocks", drawing.blocks.size), blocks = Array.from(drawing.blocks.values());
        addLimited(node, blocks.length, (i) => {
            const { name, record, entities } = blocks[i];
            const item = node.add(dxfDecodeText(name) || "(no name)", entities.length + (entities.length === 1 ? " entity" : " entities"));
            const path = record.get(1);
            if (path) {
                item.add("External file", dxfDecodeText(path));
            }
            const description = record.get(4);
            if (description) {
                item.add("Description", dxfDecodeText(description));
            }
            const base = record.getPoint(10);
            if (base) {
                item.add("Base point", dxfFormatPoint(base));
            }
            dxfAddCounts(item, entities);
        }, DXF_MAX_RECORDS_SHOWN);
    }
    const node = results.add("Entities", drawing.entities.length);
    dxfAddCounts(node.add("Number of each kind"), drawing.entities);
    addLimited(node, drawing.entities.length, (i) => dxfAddEntity(node, (i + 1) + ": ", drawing.entities[i]), DXF_MAX_RECORDS_SHOWN);
    if (drawing.objects.length > 0) {
        dxfAddCounts(results.add("Objects", drawing.objects.length), drawing.objects);
    }
    const others = drawing.sections.filter(({ name }) => ![ "HEADER", "CLASSES", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS", "THUMBNAILIMAGE" ].includes(name));
    others.forEach(({ name, records }) => results.add("Section " + name, records.length + " records"));
}

// The preview is a Windows bitmap without its file header.
function dxfGetThumbnail(bytes) {
    const view = new DataView(bytes.buffer), headerSize = view.getUint32(0, true), bits = view.getUint16(14, true);
    const colors = bits <= 8 ? view.getUint32(32, true) || 1 << bits : 0;
    const header = new DataView(new ArrayBuffer(14));
    header.setUint16(0, 0x424D);
    header.setUint32(2, 14 + bytes.length, true);
    header.setUint32(10, 14 + headerSize + colors * 4, true);
    return new Blob([ header.buffer, bytes ], { type: "image/bmp" });
}

function dxfAddCounts(node, records) {
    const counts = new Map();
    records.forEach(({ type }) => counts.set(type, (counts.get(type) || 0) + 1));
    Array.from(counts).sort((a, b) => b[1] - a[1]).forEach(([ type, count ]) => node.add(dxfGetEntityName(type), count));
}

function dxfGetEntityName(type) {
    return DXF_ENTITY_NAMES[type] ? DXF_ENTITY_NAMES[type] + " (" + type + ")" : type;
}

function dxfAddEntity(parent, prefix, record) {
    const text = record.get(1), block = [ "INSERT", "ACAD_TABLE" ].includes(record.type) ? record.get(2) : undefined;
    const summary = dxfDecodeText(block !== undefined ? block : typeof text === "string" && /TEXT$|^ATT|^TOLERANCE$/.test(record.type) ? text : "");
    const node = parent.add(prefix + dxfGetEntityName(record.type), summary.length > 100 ? summary.substring(0, 100) + "…" : summary);
    dxfAddGroups(node, record);
    if (record.children && record.children.length > 0) {
        const children = node.add(record.type === "POLYLINE" ? "Vertices" : "Attributes", record.children.length);
        addLimited(children, record.children.length, (i) => {
            const child = record.children[i];
            dxfAddGroups(children.add(record.type === "POLYLINE" ? i + 1 : dxfDecodeText(child.get(2, "")), record.type === "POLYLINE" ? dxfFormatPoint(child.getPoint(10, [ 0, 0, 0 ])) : dxfDecodeText(child.get(1, ""))), child);
        }, DXF_MAX_GROUPS_SHOWN);
    }
}

function dxfAddGroups(node, record) {
    const names = DXF_RECORD_CODE_NAMES[record.type] || {}, groups = dxfDescribeGroups(record);
    addLimited(node, groups.length, (i) => {
        const { code, value } = groups[i], name = names[code] || DXF_CODE_NAMES[code];
        node.add(name ? name + " (" + code + ")" : "Group " + code, value);
    }, DXF_MAX_GROUPS_SHOWN);
}

// Returns the groups as text, with the coordinates of a point combined.
function dxfDescribeGroups({ groups }) {
    const result = [];
    for (let i = 0; i < groups.length; i += 2) {
        const code = groups[i], value = groups[i + 1];
        let text;
        if (value instanceof Uint8Array) {
            text = formatHexBytes(value);
        } else if (typeof value === "number") {
            const isPoint = (code >= 10 && code <= 18 || code >= 110 && code <= 112 || code === 210 || code >= 1010 && code <= 1013) && groups[i + 2] === code + 10;
            if (isPoint) {
                const hasZ = groups[i + 4] === code + 20;
                text = dxfFormatPoint(hasZ ? [ value, groups[i + 3], groups[i + 5] ] : [ value, groups[i + 3] ]);
                i += hasZ ? 4 : 2;
            } else {
                text = code === 62 ? dxfDescribeColor(value) : code === 420 ? "#" + (value & 0xFFFFFF).toString(16).padStart(6, "0").toUpperCase() : formatNumber(value, 6);
            }
        } else {
            text = dxfDecodeText(value).trim();
        }
        result.push({ code, value: text });
    }
    return result;
}

function dxfFormatPoint(point) {
    return "(" + point.map((value) => formatNumber(value, 6)).join(", ") + ")";
}

function dxfDescribeColor(value) {
    const names = { 0: "By block", 1: "Red", 2: "Yellow", 3: "Green", 4: "Cyan", 5: "Blue", 6: "Magenta", 7: "White or black", 256: "By layer" };
    const index = Math.abs(value);
    return names[index] ? names[index] + " (" + index + ")" : String(index);
}

function dxfDescribeLayer(record) {
    const color = record.get(62, 7), flags = record.get(70, 0);
    return [ dxfDescribeColor(color), record.get(6, ""), color < 0 ? "off" : "", flags & 1 ? "frozen" : "", flags & 4 ? "locked" : "" ].filter((text) => text).join(", ");
}
