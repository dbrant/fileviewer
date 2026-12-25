/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Data files of SPSS. The format isn't published, but it's described in the documentation of PSPP:
 https://www.gnu.org/software/pspp/pspp-dev/html_node/System-File-Format.html
 */

const SAV_FORMATS = { 1: "A", 2: "AHEX", 3: "COMMA", 4: "DOLLAR", 5: "F", 6: "IB", 7: "PIBHEX", 8: "P", 9: "PIB", 10: "PK", 11: "RB", 12: "RBHEX", 15: "Z", 16: "N", 17: "E", 20: "DATE", 21: "TIME", 22: "DATETIME", 23: "ADATE", 24: "JDATE",
    25: "DTIME", 26: "WKDAY", 27: "MONTH", 28: "MOYR", 29: "QYR", 30: "WKYR", 31: "PCT", 32: "DOT", 33: "CCA", 34: "CCB", 35: "CCC", 36: "CCD", 37: "CCE", 38: "EDATE", 39: "SDATE", 40: "MTIME", 41: "YMDHMS" };
const SAV_DATE_FORMATS = [ 20, 23, 24, 28, 29, 30, 38, 39 ], SAV_TIME_FORMATS = [ 21, 25, 40 ], SAV_DATE_TIME_FORMATS = [ 22, 41 ];
const SAV_COMPRESSION = [ "None", "Byte codes", "ZLIB" ];
const SAV_EXTENSION_NAMES = { 3: "Integer format", 4: "Floating-point format", 5: "Variable sets", 7: "Multiple response sets", 11: "Display of the variables", 13: "Long names", 14: "Very long texts", 16: "Number of cases", 17: "Attributes of the file",
    18: "Attributes of the variables", 19: "Multiple response sets", 20: "Character encoding", 21: "Value labels of long texts", 22: "Missing values of long texts", 24: "Views" };
const SAV_ENCODINGS = { 2: "windows-1252", 3: "windows-1252", 4: "windows-1252", 65001: "utf-8", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 874: "windows-874", 10000: "macintosh", 28591: "windows-1252", 28592: "iso-8859-2", 28605: "iso-8859-15" };

const SAV_MAX_ROWS = 1000;
const SAV_MAX_EXPANDED_SIZE = 1 << 26;
const SAV_MAX_TEXT = 1 << 22;
// Texts that are longer than 255 bytes are split into several variables.
const SAV_SEGMENT_SIZE = 252, SAV_SEGMENT_CONTENT = 255;

// Seconds from the start of the Gregorian calendar in 1582, which dates are relative to, until 1970
const SAV_EPOCH = 12219379200;

function parseSav(reader) {
    const results = new ResultNode("SAV structure");
    try {
        const sav = new SavFile(reader);
        sav.readDictionary(results);
        const rows = sav.readRows(SAV_MAX_ROWS), { variables } = sav;
        if (variables.length > 0) {
            reader.setContent({
                type: "table", pageCount: 2, names: [ "Data", "Variables" ], label: "View",
                getPage: (i) => i === 0 ? {
                    columns: variables.map(({ name }) => name), rows,
                    note: rows.length === SAV_MAX_ROWS && sav.caseCount !== SAV_MAX_ROWS ? "These are the first " + SAV_MAX_ROWS + " rows" + (sav.caseCount > 0 ? " of " + sav.caseCount : "") + "." : ""
                } : {
                    columns: [ "Name", "Label", "Format", "Values" ],
                    rows: variables.map((variable) => [ variable.name, variable.label, sav.describeFormat(variable), Array.from(variable.labels, ([ value, label ]) => value + " = " + label).join("\n") || null ])
                }
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading SAV: " + e);
    }
    return results;
}

class SavFile {

    constructor(reader) {
        this.reader = reader;
        this.little = reader.uintLeAt(64) === 2 || reader.uintLeAt(64) === 3;
        this.compression = this.uint(72);
        this.caseCount = reader.viewAt(80, 4).getInt32(0, this.little);
        this.bias = this.double(84);
        this.encoding = "windows-1252";
        // Everything with 8 bytes, including the rest of longer texts. Refers to the variables.
        this.elements = [];
        this.variables = [];
        this.longTexts = new Map();
        this.dataStart = 0;
    }

    uint(position) {
        return this.reader.uintAt(position, this.little);
    }

    double(position) {
        return this.reader.viewAt(position, 8).getFloat64(0, this.little);
    }

    text(position, length) {
        return this.reader.getStringAt(position, Math.min(length, SAV_MAX_TEXT), this.encoding).trimEnd();
    }

    readDictionary(results) {
        const { reader, variables } = this, header = results.add("Header"), extensions = new ResultNode("Extensions"), documents = [];
        // The encoding is needed for all texts, but comes after most of them, so first go through everything once.
        this.dataStart = this.readRecords((type, start, subtype, size) => {
            if (type === 7 && subtype === 3 && size >= 32) {
                const code = this.uint(start + 28);
                this.encoding = SAV_ENCODINGS[code] || (code >= 1250 && code <= 1258 ? "windows-" + code : this.encoding);
            } else if (type === 7 && subtype === 20) {
                const name = reader.getAsciiStringAt(start, size).trim();
                try {
                    new TextDecoder(name);
                    this.encoding = name;
                } catch (e) {
                    // It's one that browsers don't support.
                }
            }
        });
        header.add("Program", reader.getStringAt(4, 60).trim());
        header.add("Created", (reader.getStringAt(92, 9) + " " + reader.getStringAt(101, 8)).trim());
        if (this.text(109, 64)) {
            header.add("Title", this.text(109, 64));
        }
        header.add("Cases", this.caseCount >= 0 ? this.caseCount : "Unknown");
        header.add("Compression", describeEnum(this.compression, SAV_COMPRESSION));
        header.add("Text encoding", this.encoding);

        let labels = [];
        this.readRecords((type, start, subtype, size) => {
            if (type === 2) {
                this.addVariable(start);
            } else if (type === 3) {
                labels = [];
                for (let i = 0, p = start + 4; i < this.uint(start); i++) {
                    const length = reader.byteAt(p + 8);
                    labels.push([ p, this.text(p + 9, length) ]);
                    p += 8 + Math.ceil((length + 1) / 8) * 8;
                }
            } else if (type === 4) {
                for (let i = 0; i < this.uint(start); i++) {
                    const variable = this.elements[this.uint(start + 4 + i * 4) - 1];
                    if (variable) {
                        labels.forEach(([ position, label ]) => variable.labels.set(variable.width > 0 ? this.text(position, 8) : this.double(position), label));
                    }
                }
            } else if (type === 6) {
                addLimited(new ResultNode(), this.uint(start), (i) => { documents.push(this.text(start + 4 + i * 80, 80)); });
            } else if (type === 7) {
                extensions.add(SAV_EXTENSION_NAMES[subtype] || "Unknown (" + subtype + ")", size + " bytes");
                if (subtype === 13) {
                    this.text(start, size).split("\t").forEach((pair) => {
                        const [ short, long ] = pair.split("="), variable = variables.find(({ shortName }) => shortName === short.toUpperCase());
                        if (variable && long) {
                            variable.name = long;
                        }
                    });
                } else if (subtype === 14) {
                    // Each entry ends with a null character and a tab.
                    decodeText(reader.bytesAt(start, size)).split(/\0\t?/).forEach((pair) => {
                        const [ short, length ] = pair.split("=");
                        this.longTexts.set(short.toUpperCase(), Number(length));
                    });
                }
            }
        });
        this.joinLongTexts();
        const node = results.add("Variables", this.variables.length);
        this.variables.forEach((variable) => {
            const child = node.add(variable.name, this.describeFormat(variable));
            if (variable.label) {
                child.add("Label", variable.label);
            }
            if (variable.missingCount !== 0) {
                child.add("Missing values", variable.missingCount < 0 ? "A range" + (variable.missingCount < -2 ? " and a value" : "") : variable.missingCount);
            }
            if (variable.labels.size > 0) {
                const values = child.add("Values");
                variable.labels.forEach((label, value) => values.add(value, label));
            }
        });
        if (extensions.nodes.length > 0) {
            results.addResult(extensions);
        }
        if (documents.length > 0) {
            results.add("Notes", documents.join("\n").trim());
        }
    }

    // Goes through the records in front of the data, and calls the function with (type, start, subtype, size) for each. The last
    // two are only for extensions. Returns the position of the data.
    readRecords(callback) {
        const { reader } = this;
        let position = 176;
        for (;;) {
            const type = this.uint(position), start = position + 4;
            if (type === 999) {
                return start + 4;
            }
            if (type === 7) {
                const size = this.uint(start + 4) * this.uint(start + 8);
                if (start + 12 + size > reader.length()) {
                    throw new Error("The file is truncated.");
                }
                callback(type, start + 12, this.uint(start), size);
                position = start + 12 + size;
                continue;
            }
            callback(type, start);
            if (type === 2) {
                const hasLabel = this.uint(start + 4) === 1, missing = Math.abs(reader.viewAt(start + 8, 4).getInt32(0, this.little));
                position = start + 28 + (hasLabel ? 4 + Math.ceil(this.uint(start + 28) / 4) * 4 : 0) + missing * 8;
            } else if (type === 3) {
                position = start + 4;
                for (let i = this.uint(start); i > 0; i--) {
                    position += 8 + Math.ceil((reader.byteAt(position + 8) + 1) / 8) * 8;
                }
            } else if (type === 4) {
                position = start + 4 + this.uint(start) * 4;
            } else if (type === 6) {
                position = start + 4 + this.uint(start) * 80;
            } else {
                throw new Error("There is an unknown record at offset " + position + ".");
            }
        }
    }

    addVariable(start) {
        const width = this.reader.viewAt(start, 4).getInt32(0, this.little), print = this.uint(start + 12);
        if (width < 0) {
            // This is the rest of the previous one.
            this.elements.push(null);
            return;
        }
        if (width > 255) {
            throw new Error("There is an invalid variable.");
        }
        const name = this.text(start + 20, 8), hasLabel = this.uint(start + 4) === 1;
        const variable = { shortName: name.toUpperCase(), name, width, element: this.elements.length, formatType: print >> 16 & 0xFF, formatWidth: print >> 8 & 0xFF, decimals: print & 0xFF, labels: new Map(),
            label: hasLabel ? this.text(start + 32, this.uint(start + 28)) : "", missingCount: this.reader.viewAt(start + 8, 4).getInt32(0, this.little), parts: [] };
        variable.parts.push({ element: variable.element, width });
        this.elements.push(variable);
        this.variables.push(variable);
    }

    joinLongTexts() {
        const result = [];
        for (let i = 0; i < this.variables.length; i++) {
            const variable = this.variables[i], width = this.longTexts.get(variable.shortName);
            if (width > 255 && width < 65536) {
                const count = Math.ceil(width / SAV_SEGMENT_SIZE);
                variable.parts = this.variables.slice(i, i + count).map(({ element, width: partWidth }) => ({ element, width: Math.min(partWidth, SAV_SEGMENT_CONTENT) }));
                variable.width = width;
                variable.formatWidth = width;
                i += count - 1;
            }
            result.push(variable);
        }
        this.variables = result;
    }

    describeFormat({ formatType, formatWidth, decimals }) {
        return (SAV_FORMATS[formatType] || "?") + formatWidth + (decimals > 0 ? "." + decimals : "");
    }

    readRows(limit) {
        const size = this.elements.length * 8, rows = [];
        if (size === 0) {
            return rows;
        }
        const wanted = Math.min(limit * size, SAV_MAX_EXPANDED_SIZE), data = this.getData(wanted), reader = new DataReader(data), count = Math.floor(data.length / size);
        const view = new DataView(data.buffer, data.byteOffset, data.length);
        for (let i = 0; i < count; i++) {
            rows.push(this.variables.map((variable) => this.formatValue(variable, reader, view, i * size)));
        }
        if (this.caseCount >= 0 && count < Math.min(limit, this.caseCount) && data.length < wanted) {
            this.reader.addWarning("The data is truncated.");
        }
        return rows;
    }

    formatValue({ width, parts, formatType, labels }, reader, view, start) {
        if (width > 0) {
            const bytes = new Uint8Array(width);
            parts.reduce((position, part) => {
                const length = Math.min(part.width, width - position);
                if (length > 0) {
                    bytes.set(reader.bytesAt(start + part.element * 8, length), position);
                }
                return position + part.width;
            }, 0);
            const text = decodeString(bytes, this.encoding).trimEnd();
            return labels.has(text) ? text + " (" + labels.get(text) + ")" : text || null;
        }
        const value = view.getFloat64(start + parts[0].element * 8, this.little);
        if (value === -Number.MAX_VALUE) {
            return null;
        }
        const time = (value - SAV_EPOCH) * 1000;
        if (SAV_DATE_FORMATS.includes(formatType)) {
            return formatDate(time).substring(0, 10);
        }
        if (SAV_DATE_TIME_FORMATS.includes(formatType)) {
            return formatDate(time).replace(" UTC", "");
        }
        if (SAV_TIME_FORMATS.includes(formatType)) {
            return formatDuration(value).replace(/ \(.*/, "");
        }
        return labels.has(value) ? value + " (" + labels.get(value) + ")" : value;
    }

    // Returns the start of the data without compression.
    getData(size) {
        const { reader, dataStart } = this;
        if (this.compression === 0) {
            return reader.bytesAt(dataStart, size).slice();
        }
        if (this.compression === 1) {
            return this.expand(reader.bytesAt(dataStart, Math.min(reader.length() - dataStart, size * 2)), size);
        }
        // The data is in blocks, which are listed at the end.
        const long = (position) => Number(reader.viewAt(position, 8).getBigInt64(0, this.little)), trailer = long(dataStart + 8), count = this.uint(trailer + 20), blocks = [];
        let total = 0;
        for (let i = 0; i < count && total < size * 2; i++) {
            const entry = trailer + 24 + i * 24, block = inflate(reader.bytesAt(long(entry + 8), this.uint(entry + 20)), { size: Math.min(this.uint(entry + 16), 1 << 24) }).data;
            blocks.push(block);
            total += block.length;
        }
        const input = new Uint8Array(total);
        blocks.reduce((position, block) => {
            input.set(block, position);
            return position + block.length;
        }, 0);
        return this.expand(input, size);
    }

    // Each group of 8 codes is followed by the values that they don't include.
    expand(input, size) {
        const output = new Uint8Array(size), view = new DataView(output.buffer);
        let position = 0, end = 0;
        while (position + 8 <= input.length) {
            const codes = input.subarray(position, position + 8);
            position += 8;
            for (const code of codes) {
                if (code === 0) {
                    continue;
                }
                if (code === 252 || end >= size) {
                    return output.subarray(0, end);
                }
                if (code === 253) {
                    if (position + 8 > input.length) {
                        return output.subarray(0, end);
                    }
                    output.set(input.subarray(position, position + 8), end);
                    position += 8;
                } else if (code === 254) {
                    output.fill(32, end, end + 8);
                } else {
                    view.setFloat64(end, code === 255 ? -Number.MAX_VALUE : code - this.bias, this.little);
                }
                end += 8;
            }
        }
        return output.subarray(0, end);
    }
}
