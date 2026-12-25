/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Data of Garmin and other sports devices: https://developer.garmin.com/fit/protocol/

// Names of the messages, and of their fields: [ name, unit or type, scale, offset ]
const FIT_MESSAGES = {
    0: { name: "File", fields: { 0: [ "Type", "file" ], 1: [ "Manufacturer", "manufacturer" ], 2: [ "Product" ], 3: [ "Serial number" ], 4: [ "Created", "time" ], 5: [ "Number" ], 8: [ "Product name" ] } },
    2: { name: "Device settings", fields: { 1: [ "UTC offset", "s" ] } },
    3: { name: "User", fields: { 0: [ "Name" ], 1: [ "Gender", [ "Female", "Male" ] ], 2: [ "Age" ], 3: [ "Height", "m", 100 ], 4: [ "Weight", "kg", 10 ] } },
    12: { name: "Sport", fields: { 0: [ "Sport", "sport" ], 1: [ "Kind" ], 3: [ "Name" ] } },
    18: { name: "Session", fields: {} }, 19: { name: "Lap", fields: {} },
    20: { name: "Record", fields: { 0: [ "Latitude", "position" ], 1: [ "Longitude", "position" ], 2: [ "Altitude", "m", 5, 500 ], 3: [ "Heart rate", "per minute" ], 4: [ "Cadence", "per minute" ], 5: [ "Distance", "m", 100 ], 6: [ "Speed", "m/s", 1000 ], 7: [ "Power", "W" ], 13: [ "Temperature", "°C" ],
        73: [ "Speed", "m/s", 1000 ], 78: [ "Altitude", "m", 5, 500 ] } },
    21: { name: "Event", fields: { 0: [ "Event" ], 1: [ "Type" ], 3: [ "Data" ] } },
    23: { name: "Device", fields: { 0: [ "Index" ], 1: [ "Type" ], 2: [ "Manufacturer", "manufacturer" ], 3: [ "Serial number" ], 4: [ "Product" ], 5: [ "Software version", "", 100 ], 10: [ "Battery voltage", "V", 256 ], 27: [ "Product name" ] } },
    34: { name: "Activity", fields: { 0: [ "Duration", "duration", 1000 ], 1: [ "Sessions" ], 2: [ "Type" ], 5: [ "Local time", "time" ] } },
    49: { name: "Program", fields: { 0: [ "Software version" ], 1: [ "Hardware version" ] } }, 78: { name: "Heartbeats", fields: {} }, 101: { name: "Length", fields: {} },
    206: { name: "Description of a field", fields: { 3: [ "Name" ], 8: [ "Unit" ] } }, 207: { name: "Developer data", fields: {} }
};
FIT_MESSAGES[18].fields = { 2: [ "Started", "time" ], 3: [ "Start latitude", "position" ], 4: [ "Start longitude", "position" ], 5: [ "Sport", "sport" ], 7: [ "Elapsed time", "duration", 1000 ], 8: [ "Active time", "duration", 1000 ], 9: [ "Distance", "m", 100 ], 11: [ "Calories" ],
    14: [ "Average speed", "m/s", 1000 ], 15: [ "Maximum speed", "m/s", 1000 ], 16: [ "Average heart rate", "per minute" ], 17: [ "Maximum heart rate", "per minute" ], 18: [ "Average cadence", "per minute" ], 19: [ "Maximum cadence", "per minute" ], 20: [ "Average power", "W" ], 21: [ "Maximum power", "W" ], 22: [ "Ascent", "m" ], 23: [ "Descent", "m" ], 26: [ "Laps" ] };
FIT_MESSAGES[19].fields = { 2: [ "Started", "time" ], 7: [ "Elapsed time", "duration", 1000 ], 8: [ "Active time", "duration", 1000 ], 9: [ "Distance", "m", 100 ], 11: [ "Calories" ], 13: [ "Average speed", "m/s", 1000 ], 14: [ "Maximum speed", "m/s", 1000 ], 15: [ "Average heart rate", "per minute" ],
    16: [ "Maximum heart rate", "per minute" ], 17: [ "Average cadence", "per minute" ], 18: [ "Maximum cadence", "per minute" ], 19: [ "Average power", "W" ], 20: [ "Maximum power", "W" ], 21: [ "Ascent", "m" ], 22: [ "Descent", "m" ] };
const FIT_FILE_TYPES = { 1: "Device", 2: "Settings", 3: "Sport settings", 4: "Activity", 5: "Workout", 6: "Course", 7: "Schedules", 9: "Weight", 10: "Totals", 11: "Goals", 14: "Blood pressure", 15: "Monitoring", 20: "Activity summary", 28: "Daily monitoring", 32: "Monitoring", 34: "Segment" };
const FIT_MANUFACTURERS = { 1: "Garmin", 13: "Dynastream", 15: "Dynastream", 23: "Suunto", 32: "Wahoo Fitness", 63: "Specialized", 69: "Stages Cycling", 89: "Tacx", 123: "Polar", 255: "Development", 260: "Zwift", 265: "Strava", 294: "Coros" };
const FIT_SPORTS = { 0: "Generic", 1: "Running", 2: "Cycling", 3: "Transition", 4: "Fitness equipment", 5: "Swimming", 10: "Training", 11: "Walking", 12: "Cross-country skiing", 13: "Alpine skiing", 14: "Snowboarding", 15: "Rowing", 16: "Mountaineering", 17: "Hiking", 18: "Multisport", 19: "Paddling" };
const FIT_RECORD = 20, FIT_TIME_FIELD = 253;

// Seconds from 1970 until 1989-12-31, which times are relative to
const FIT_EPOCH = 631065600;

const FIT_MAX_SHOWN = 100, FIT_MAX_ROWS = 1000;

// Sizes and functions for reading the types, and the values that mean that there is none
const FIT_TYPES = {
    0: [ 1, (r, p) => r.byteAt(p), 0xFF ], 1: [ 1, (r, p) => r.sbyteAt(p), 0x7F ], 2: [ 1, (r, p) => r.byteAt(p), 0xFF ], 3: [ 2, (r, p, l) => r.viewAt(p, 2).getInt16(0, l), 0x7FFF ], 4: [ 2, (r, p, l) => r.ushortAt(p, l), 0xFFFF ],
    5: [ 4, (r, p, l) => r.viewAt(p, 4).getInt32(0, l), 0x7FFFFFFF ], 6: [ 4, (r, p, l) => r.uintAt(p, l), 0xFFFFFFFF ], 8: [ 4, (r, p, l) => r.viewAt(p, 4).getFloat32(0, l), NaN ], 9: [ 8, (r, p, l) => r.viewAt(p, 8).getFloat64(0, l), NaN ],
    10: [ 1, (r, p) => r.byteAt(p), 0 ], 11: [ 2, (r, p, l) => r.ushortAt(p, l), 0 ], 12: [ 4, (r, p, l) => r.uintAt(p, l), 0 ], 13: [ 1, (r, p) => r.byteAt(p), 0xFF ], 14: [ 8, (r, p, l) => Number(r.viewAt(p, 8).getBigInt64(0, l)), NaN ],
    15: [ 8, (r, p, l) => Number(r.viewAt(p, 8).getBigUint64(0, l)), NaN ], 16: [ 8, (r, p, l) => Number(r.viewAt(p, 8).getBigUint64(0, l)), 0 ]
};

function parseFit(reader) {
    const results = new ResultNode("FIT structure");
    try {
        const header = results.add("Header"), headerSize = reader.byteAt(0), dataSize = reader.uintLeAt(4), profile = reader.ushortLeAt(2);
        header.add("Protocol version", (reader.byteAt(1) >> 4) + "." + (reader.byteAt(1) & 15));
        header.add("Profile version", Math.floor(profile / 100) + "." + String(profile % 100).padStart(2, "0"));
        header.add("Data size", dataSize + " bytes");
        const messages = fitReadMessages(reader, headerSize, Math.min(reader.length(), headerSize + dataSize)), groups = new Map();
        messages.forEach((message) => groups.set(message.number, (groups.get(message.number) || []).concat([ message ])));
        if (headerSize + dataSize > reader.length()) {
            reader.addWarning("The file is truncated.");
        }

        const segment = [];
        (groups.get(FIT_RECORD) || []).forEach(({ values }) => {
            const latitude = values.get(0), longitude = values.get(1), altitude = values.get(78) !== undefined ? values.get(78) : values.get(2), time = values.get(FIT_TIME_FIELD);
            if (typeof latitude === "number" && typeof longitude === "number") {
                const degrees = 180 / 2 ** 31;
                segment.push({ latitude: latitude * degrees, longitude: longitude * degrees, elevation: typeof altitude === "number" ? altitude / 5 - 500 : undefined, time: typeof time === "number" ? (time + FIT_EPOCH) * 1000 : undefined });
            }
        });
        if (segment.length > 0) {
            trackAddSummary(results.add("Track"), [ segment ]);
        }
        const node = results.add("Messages", messages.length), pages = [];
        groups.forEach((list, number) => {
            const { name, fields } = FIT_MESSAGES[number] || { name: "Unknown (" + number + ")", fields: {} }, group = node.add(name, list.length);
            const getName = (field) => fields[field] ? fields[field][0] : field === FIT_TIME_FIELD ? "Time" : field === 254 ? "Index" : "Field " + field;
            addLimited(group, list.length, (i) => {
                const child = list.length > 1 ? group.add(name + " " + (i + 1)) : group;
                list[i].values.forEach((value, field) => child.add(getName(field), fitFormat(value, field, fields)));
            }, FIT_MAX_SHOWN);
            if (FIT_MESSAGES[number]) {
                const used = Array.from(new Set(list.flatMap(({ values }) => Array.from(values.keys())))).sort((a, b) => (b === FIT_TIME_FIELD) - (a === FIT_TIME_FIELD) || a - b);
                pages.push({ name: name + " (" + list.length + ")", get: () => ({ columns: used.map(getName), rows: list.slice(0, FIT_MAX_ROWS).map(({ values }) => used.map((field) => values.has(field) ? fitFormat(values.get(field), field, fields) : null)),
                    note: list.length > FIT_MAX_ROWS ? "These are the first " + FIT_MAX_ROWS + " rows of " + list.length + "." : "" }) });
            }
        });
        if (segment.length > 0) {
            trackSetContent(reader, [ segment ]);
        } else if (pages.length > 0) {
            reader.setContent({ type: "table", pageCount: pages.length, names: pages.map(({ name }) => name), getPage: (i) => pages[i].get() });
        }
    } catch (e) {
        reader.addWarning("Error while reading FIT: " + e);
    }
    return results;
}

// Definitions tell which fields the following messages of one of 16 local types have.
function fitReadMessages(reader, position, end) {
    const definitions = [], messages = [];
    let lastTime = 0;
    while (position < end) {
        const header = reader.byteAt(position++), hasShortTime = (header & 0x80) !== 0, type = hasShortTime ? header >> 5 & 3 : header & 15;
        if (!hasShortTime && (header & 0x40)) {
            const little = reader.byteAt(position + 1) === 0, number = reader.ushortAt(position + 2, little), fields = [];
            let count = reader.byteAt(position + 4), size = 0;
            position += 5;
            for (; count > 0; count--, position += 3) {
                fields.push({ field: reader.byteAt(position), size: reader.byteAt(position + 1), type: reader.byteAt(position + 2) & 0x1F });
                size += fields[fields.length - 1].size;
            }
            if (header & 0x20) {
                // Fields that developers of apps have added
                for (count = reader.byteAt(position++); count > 0; count--, position += 3) {
                    size += reader.byteAt(position + 1);
                }
            }
            definitions[type] = { number, little, fields, size };
            continue;
        }
        const definition = definitions[type];
        if (!definition || position + definition.size > end) {
            reader.addWarning("There is invalid data at offset " + (position - 1) + ".");
            break;
        }
        const values = new Map();
        let p = position;
        for (const { field, size, type: fieldType } of definition.fields) {
            const value = fitReadValue(reader, p, size, fieldType, definition.little);
            if (value !== undefined) {
                values.set(field, value);
            }
            p += size;
        }
        if (typeof values.get(FIT_TIME_FIELD) === "number") {
            lastTime = values.get(FIT_TIME_FIELD);
        } else if (hasShortTime) {
            const offset = header & 0x1F;
            lastTime += offset - (lastTime & 0x1F) + (offset < (lastTime & 0x1F) ? 32 : 0);
            values.set(FIT_TIME_FIELD, lastTime);
        }
        messages.push({ number: definition.number, values });
        position += definition.size;
    }
    return messages;
}

function fitReadValue(reader, position, size, type, little) {
    if (type === 7) {
        return reader.getStringAt(position, size, "utf-8") || undefined;
    }
    const [ unit, read, invalid ] = FIT_TYPES[type] || FIT_TYPES[13], values = [];
    for (let i = 0; i + unit <= size; i += unit) {
        values.push(read(reader, position + i, little));
    }
    const isValid = (value) => value !== invalid && !Number.isNaN(value);
    return values.some(isValid) ? values.length === 1 ? values[0] : values.map((value) => isValid(value) ? value : "-").join(", ") : undefined;
}

function fitFormat(value, field, fields) {
    if (typeof value !== "number") {
        return value;
    }
    const [ , unit, scale, offset ] = fields[field] || [], isTime = field === FIT_TIME_FIELD || unit === "time", scaled = scale ? value / scale - (offset || 0) : value;
    if (isTime) {
        return formatDate((value + FIT_EPOCH) * 1000);
    }
    if (Array.isArray(unit)) {
        return describeEnum(value, unit);
    }
    switch (unit) {
        case "position":
            return (value * 180 / 2 ** 31).toFixed(6);
        case "duration":
            return formatDuration(scaled);
        case "file":
            return describeEnum(value, FIT_FILE_TYPES);
        case "manufacturer":
            return describeEnum(value, FIT_MANUFACTURERS);
        case "sport":
            return describeEnum(value, FIT_SPORTS);
    }
    return Number(scaled.toFixed(3)) + (unit ? " " + unit : "");
}
