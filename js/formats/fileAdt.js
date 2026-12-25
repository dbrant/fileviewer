/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Tables of the Advantage Database Server. The format isn't documented, but it's simple.

const ADT_HEADER_SIZE = 400, ADT_FIELD_SIZE = 200;
const ADT_TYPES = { 1: "Logical", 2: "Numeric", 3: "Date", 4: "Character", 5: "Memo", 6: "Binary", 7: "Image", 8: "Varchar", 9: "Compact date", 10: "Double", 11: "Integer", 12: "Short integer", 13: "Time", 14: "Time stamp", 15: "Automatic number",
    16: "Raw", 17: "Currency (double)", 18: "Money", 19: "Long integer", 20: "Character (ignores case)", 21: "Row version", 22: "Time of modification" };
const ADT_DELETED = 5;
const ADT_MAX_ROWS = 1000;

// The day number of 1970-01-01, as counted by astronomers
const ADT_EPOCH_DAY = 2440588;

function parseAdt(reader) {
    const results = new ResultNode("ADT structure");
    try {
        const count = reader.uintLeAt(24), dataStart = reader.uintLeAt(32), recordSize = reader.uintLeAt(36), fields = [];
        results.add("Records", count);
        results.add("Record size", recordSize + " bytes");
        for (let p = ADT_HEADER_SIZE; p + ADT_FIELD_SIZE <= Math.min(dataStart, reader.length()); p += ADT_FIELD_SIZE) {
            fields.push({ name: reader.getStringAt(p, 128), type: reader.ushortLeAt(p + 129), offset: reader.ushortLeAt(p + 131), size: reader.ushortLeAt(p + 135) });
        }
        const node = results.add("Fields", fields.length);
        fields.forEach(({ name, type, size }) => node.add(name, describeEnum(type, ADT_TYPES) + ", " + size + (size === 1 ? " byte" : " bytes")));
        if (fields.some(({ type }) => type >= 5 && type <= 7)) {
            results.add("Memos", "In a separate file, with the extension ADM");
        }
        const rows = [];
        let deleted = 0;
        for (let i = 0; i < count && rows.length < ADT_MAX_ROWS; i++) {
            const start = dataStart + i * recordSize;
            if (recordSize === 0 || start + recordSize > reader.length()) {
                reader.addWarning("The file is truncated.");
                break;
            }
            if (reader.byteAt(start) === ADT_DELETED) {
                deleted++;
                continue;
            }
            rows.push(fields.map((field) => adtReadValue(reader, start + field.offset, field)));
        }
        if (deleted > 0) {
            results.add("Deleted records", (rows.length === ADT_MAX_ROWS ? "At least " : "") + deleted);
        }
        if (fields.length > 0) {
            const note = rows.length === ADT_MAX_ROWS && count > ADT_MAX_ROWS ? "These are the first " + ADT_MAX_ROWS + " rows of " + count + "." : "";
            reader.setContent({ type: "table", pageCount: 1, names: [ "Table" ], getPage: () => ({ columns: fields.map(({ name }) => name), rows, note }) });
        }
    } catch (e) {
        reader.addWarning("Error while reading ADT: " + e);
    }
    return results;
}

function adtReadValue(reader, position, { type, size }) {
    const formatDay = (day) => day === 0 ? null : formatDate((day - ADT_EPOCH_DAY) * 86400000).substring(0, 10);
    const formatTime = (time) => new Date(time).toISOString().substring(11, 19);
    switch (type) {
        case 1: {
            const value = reader.getAsciiStringAt(position, 1);
            return /[TtYy1]/.test(value) ? "Yes" : /[FfNn0]/.test(value) ? "No" : null;
        }
        case 2:
        case 4:
        case 8:
        case 20:
            return reader.getStringAt(position, size).trimEnd() || null;
        case 3:
            return formatDay(reader.uintLeAt(position));
        case 10:
        case 17: {
            const value = reader.doubleLeAt(position);
            // This is a special value for empty fields.
            return Math.abs(value) > 0 && Math.abs(value) < 1e-300 ? null : value;
        }
        case 11:
        case 15: {
            const value = reader.intLeAt(position);
            return value === -0x80000000 ? null : value;
        }
        case 12: {
            const value = reader.shortLeAt(position);
            return value === -0x8000 ? null : value;
        }
        case 13: {
            const time = reader.uintLeAt(position);
            return time >= 86400000 ? null : formatTime(time);
        }
        case 14:
        case 22: {
            const day = reader.uintLeAt(position), time = reader.uintLeAt(position + 4);
            return day === 0 || time >= 86400000 ? null : formatDay(day) + " " + formatTime(time);
        }
        case 18:
            return reader.longLeAt(position) / 10000;
        case 19:
            return reader.longLeAt(position);
        case 5:
        case 6:
        case 7: {
            const length = reader.uintLeAt(position + 4);
            return length > 0 ? "(" + length + " bytes, in another file)" : null;
        }
    }
    return formatHexBytes(reader.bytesAt(position, size), 32);
}
