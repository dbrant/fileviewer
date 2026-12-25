/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Calendars (iCalendar, RFC 5545) and address books (vCard, RFC 6350). Both consist of nested components with properties.

const CALENDAR_NAMES = { VEVENT: "Events", VTODO: "Tasks", VJOURNAL: "Journal entries", VFREEBUSY: "Busy times", VTIMEZONE: "Time zones", VALARM: "Alarm", VCARD: "Contacts" };
const CALENDAR_COLUMNS = {
    VEVENT: [ [ "DTSTART", "Start" ], [ "DTEND", "End" ], [ "SUMMARY", "Summary" ], [ "LOCATION", "Location" ], [ "DESCRIPTION", "Description" ], [ "ORGANIZER", "Organizer" ], [ "RRULE", "Repeats" ], [ "STATUS", "Status" ] ],
    VTODO: [ [ "DUE", "Due" ], [ "SUMMARY", "Summary" ], [ "DESCRIPTION", "Description" ], [ "STATUS", "Status" ], [ "PRIORITY", "Priority" ], [ "COMPLETED", "Completed" ] ],
    VJOURNAL: [ [ "DTSTART", "Date" ], [ "SUMMARY", "Summary" ], [ "DESCRIPTION", "Description" ] ],
    VCARD: [ [ "FN", "Name" ], [ "ORG", "Organization" ], [ "TITLE", "Title" ], [ "TEL", "Telephone" ], [ "EMAIL", "Mail" ], [ "ADR", "Address" ], [ "URL", "Web page" ], [ "BDAY", "Birthday" ], [ "NOTE", "Note" ], [ "PHOTO", "Picture" ] ]
};
const CALENDAR_MAX_SIZE = 1 << 27;
const CALENDAR_MAX_ROWS = 1000;
const CALENDAR_MAX_SHOWN = 1000;

function parseCalendar(reader) {
    const results = new ResultNode("Structure");
    try {
        const source = decodeText(reader.bytesAt(0, Math.min(reader.length(), CALENDAR_MAX_SIZE))).replace(/^\uFEFF/, "");
        const roots = calendarParse(source), isCard = roots.some(({ name }) => name === "VCARD"), groups = new Map();
        const collect = (component) => {
            if (component.name !== "VCALENDAR") {
                groups.set(component.name, (groups.get(component.name) || []).concat([ component ]));
                return;
            }
            component.properties.forEach(({ name, value }) => results.add(name, calendarUnescape(value)));
            component.children.forEach((child) => {
                if (!groups.has(child.name)) {
                    groups.set(child.name, []);
                }
                groups.get(child.name).push(child);
            });
        };
        roots.forEach(collect);
        if (isCard) {
            reader.setFormatDetails({ name: "VCF", description: "Address book (vCard).", extensions: [ "vcf" ], wikiTitle: "VCard" });
            results.key = "vCard structure";
        } else {
            results.key = "iCalendar structure";
        }

        const addComponent = (parent, component) => {
            const { name, properties, children } = component, title = properties.find((property) => property.name === "SUMMARY" || property.name === "FN" || property.name === "TZID");
            const node = parent.add(title ? calendarFormat(title) : name);
            properties.filter((property) => property !== title).forEach((property) => {
                const value = calendarFormat(property);
                node.add(property.name, value instanceof Blob ? new ResultImage(value) : value);
            });
            children.forEach((child) => addComponent(node, child));
        };
        const pages = [];
        groups.forEach((components, name) => {
            const title = CALENDAR_NAMES[name] || name, list = results.add(title, components.length), columns = CALENDAR_COLUMNS[name];
            addLimited(list, components.length, (i) => addComponent(list, components[i]), CALENDAR_MAX_SHOWN);
            if (columns) {
                const used = columns.filter(([ key ]) => components.some(({ properties }) => properties.some((property) => property.name === key)));
                pages.push({ title, count: components.length, get: () => ({
                    columns: used.map(([ , label ]) => label),
                    rows: components.slice(0, CALENDAR_MAX_ROWS).map(({ properties }) => used.map(([ key ]) => {
                        const values = properties.filter((property) => property.name === key).map(calendarFormat);
                        return values.length === 0 ? null : values[0] instanceof Blob ? values[0] : values.join("\n");
                    })),
                    note: components.length > CALENDAR_MAX_ROWS ? "These are the first " + CALENDAR_MAX_ROWS + " rows of " + components.length + "." : ""
                }) });
            }
        });
        if (pages.length > 0) {
            reader.setContent({ type: "table", pageCount: pages.length, names: pages.map(({ title, count }) => title + " (" + count + ")"), getPage: (i) => pages[i].get() });
        }
    } catch (e) {
        reader.addWarning("Error while reading " + (reader.formatDetails ? "vCard" : "iCalendar") + ": " + e);
    }
    return results;
}

function calendarParse(source) {
    const roots = [], stack = [];
    // Long lines are folded: the rest starts with a space. In old versions of vCard, they end with "=" instead.
    const lines = source.replace(/=\r?\n(?=[^\r\n]*=)/g, "").replace(/(\r?\n|\r)[ \t]/g, "").split(/\r?\n|\r/);
    for (const line of lines) {
        const match = /^(?:[\w-]+\.)?([\w-]+)((?:;(?:[^":;]|"[^"]*")*)*):(.*)$/.exec(line);
        if (!match) {
            continue;
        }
        const name = match[1].toUpperCase(), value = match[3];
        if (name === "BEGIN") {
            const component = { name: value.trim().toUpperCase(), properties: [], children: [] };
            (stack.length > 0 ? stack[stack.length - 1].children : roots).push(component);
            stack.push(component);
        } else if (name === "END") {
            stack.pop();
        } else if (stack.length > 0) {
            stack[stack.length - 1].properties.push({ name, parameters: match[2].substring(1), value });
        }
    }
    return roots;
}

function calendarUnescape(value) {
    return value.replace(/\\([nN])|\\(.)/g, (match, isBreak, c) => isBreak ? "\n" : c);
}

function calendarFormat({ name, parameters, value }) {
    if (/ENCODING=(B|BASE64)\b/i.test(parameters) || /^data:image\/[\w+.-]+;base64,/.test(value)) {
        try {
            const bytes = Uint8Array.from(atob(value.replace(/^data:[^,]*,/, "").replace(/\s/g, "")), (c) => c.charCodeAt(0));
            const type = bytes[0] === 0xFF && bytes[1] === 0xD8 ? "image/jpeg" : bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : bytes[0] === 0x47 && bytes[1] === 0x49 ? "image/gif" : "";
            return type ? new Blob([ bytes ], { type }) : "(" + bytes.length + " bytes)";
        } catch (e) {
            return "(damaged)";
        }
    }
    if (/QUOTED-PRINTABLE/i.test(parameters)) {
        value = decodeText(Uint8Array.from(value.replace(/=([0-9A-Fa-f]{2})/g, (match, hex) => String.fromCharCode(parseInt(hex, 16))), (c) => c.charCodeAt(0)));
    }
    const time = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(value);
    if (time) {
        const zone = /TZID=("?)([^";]+)\1/.exec(parameters);
        return time[1] + "-" + time[2] + "-" + time[3] + (time[4] ? " " + time[4] + ":" + time[5] + ":" + time[6] + (time[7] ? " UTC" : zone ? " (" + zone[2] + ")" : "") : "");
    }
    return calendarUnescape(name === "ADR" || name === "ORG" || name === "N" ? value.split(/(?<!\\);/).filter(Boolean).join(", ") : value).trim();
}
