/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Databases of Microsoft SQL Server. Only the kinds of pages are shown, since the tables aren't documented.

const MDF_PAGE_SIZE = 8192;
const MDF_PAGE_TYPES = { 0: "Unused", 1: "Data", 2: "Index", 3: "Large objects", 4: "Large objects (tree)", 7: "Sorting", 8: "Global allocation map", 9: "Shared allocation map", 10: "Index allocation map", 11: "Free space", 13: "Boot", 15: "File header",
    16: "Differential changed map", 17: "Bulk changed map", 18: "Being repaired", 19: "Being reorganized", 20: "Preallocated" };
const MDF_VERSIONS = [ [ 515, "7.0" ], [ 539, "2000" ], [ 612, "2005" ], [ 661, "2008 or 2008 R2" ], [ 706, "2012" ], [ 782, "2014" ], [ 852, "2016" ], [ 869, "2017" ], [ 904, "2019" ], [ 957, "2022" ] ];
const MDF_BOOT_PAGE = 9;

function parseMdf(reader) {
    const results = new ResultNode("MDF structure");
    try {
        const pageCount = Math.floor(reader.length() / MDF_PAGE_SIZE), counts = new Map(), boot = MDF_BOOT_PAGE * MDF_PAGE_SIZE;
        if (reader.length() >= boot + MDF_PAGE_SIZE && reader.byteAt(boot + 1) === 13) {
            // The record starts after the header of the page and its own 4 bytes.
            const version = reader.ushortLeAt(boot + 100), name = MDF_VERSIONS.find(([ number ]) => version <= number);
            // The rest of the name is filled with spaces that have only one byte.
            results.add("Name", reader.getStringAt(boot + 148, 256, "utf-16le").replace(/[ \u2020].*$/, ""));
            results.add("Version", version + (name ? " (SQL Server " + name[1] + ")" : ""));
            results.add("Created with version", reader.ushortLeAt(boot + 102));
            results.add("Created", mdfFormatDate(reader.uintLeAt(boot + 144), reader.uintLeAt(boot + 140)));
        }
        results.add("Pages", pageCount);
        for (let page = 0; page < Math.min(pageCount, READER_SCAN_LIMIT / 1024); page++) {
            const type = reader.byteAt(page * MDF_PAGE_SIZE + 1);
            counts.set(type, (counts.get(type) || 0) + 1);
        }
        const node = results.add("Types of pages");
        Array.from(counts).sort(([ a ], [ b ]) => a - b).forEach(([ type, count ]) => node.add(MDF_PAGE_TYPES[type] || "Unknown (" + type + ")", count));
    } catch (e) {
        reader.addWarning("Error while reading MDF: " + e);
    }
    return results;
}

// Days since 1900, and units of 1/300 of a second
function mdfFormatDate(days, time) {
    return formatDate(Date.UTC(1900, 0, 1) + days * 86400000 + Math.round(time / 0.3)).replace(" UTC", "");
}
