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

// Helpers for turning values into text, for use in a file's structure.

function toHex(value, digits) {
    return "0x" + value.toString(16).toUpperCase().padStart(digits || 0, "0");
}

// Describes a value from an enumeration, given an object or array of the known values' names.
function describeEnum(value, names) {
    const name = names[value];
    return (name === undefined ? "Unknown" : name) + " (" + value + ")";
}

// Lists the names of the bits that are set. The names are keyed by the value of each bit.
function describeFlags(value, names) {
    const set = Object.keys(names).filter((bit) => (value & bit) != 0).map((bit) => names[bit]);
    return toHex(value) + (set.length > 0 ? " (" + set.join(", ") + ")" : "");
}

// Rounds a number for display, without trailing zeros.
function formatNumber(value, decimals) {
    return String(Number(value.toFixed(decimals === undefined ? 4 : decimals)));
}

function formatDuration(seconds) {
    if (!isFinite(seconds) || seconds < 0) {
        return "Unknown";
    }
    const pad = (n) => String(n).padStart(2, "0");
    const whole = Math.floor(seconds);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor(whole / 60) % 60;
    return (hours > 0 ? hours + ":" + pad(minutes) : minutes) + ":" + pad(whole % 60)
        + " (" + formatNumber(seconds, 3) + " seconds)";
}

// Formats a time in milliseconds since 1970, in UTC.
function formatDate(milliseconds) {
    const date = new Date(milliseconds);
    return isNaN(date.getTime()) ? "Invalid" : date.toISOString().replace("T", " ").replace(/(\.000)?Z$/, " UTC");
}

// Formats a date and time as used by MS-DOS, which has no time zone.
function formatDosDate(date, time) {
    if (date === 0) {
        return "None";
    }
    const pad = (n) => String(n).padStart(2, "0");
    return ((date >> 9) + 1980) + "-" + pad((date >> 5) & 0xF) + "-" + pad(date & 0x1F)
        + " " + pad(time >> 11) + ":" + pad((time >> 5) & 0x3F) + ":" + pad((time & 0x1F) * 2);
}

const WINDOWS_FILE_ATTRIBUTES = {
    1: "read-only", 2: "hidden", 4: "system", 0x10: "folder", 0x20: "archive", 0x40: "device", 0x80: "normal", 0x100: "temporary", 0x200: "sparse", 0x400: "reparse point", 0x800: "compressed", 0x1000: "offline", 0x2000: "not indexed", 0x4000: "encrypted",
    0x8000: "integrity stream", 0x20000: "no scrub data", 0x80000: "pinned", 0x100000: "unpinned", 0x400000: "recall on access"
};

// Formats the permissions of a file on Unix.
function formatFileMode(mode) {
    const letters = Array.from("rwxrwxrwx", (letter, i) => mode & (0x100 >> i) ? letter : "-");
    [ [ 0x800, 2, "s" ], [ 0x400, 5, "s" ], [ 0x200, 8, "t" ] ].forEach(([ bit, index, letter ]) => {
        if (mode & bit) {
            letters[index] = letters[index] === "-" ? letter.toUpperCase() : letter;
        }
    });
    return (mode & 0xFFF).toString(8).padStart(4, "0") + " (" + letters.join("") + ")";
}

function formatHexBytes(bytes, limit) {
    const max = limit || 32;
    const text = Array.from(bytes.subarray ? bytes.subarray(0, max) : bytes.slice(0, max), (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");
    return text + (bytes.length > max ? " …" : "");
}

function formatGuid(reader, offset) {
    const hex = (value, digits) => value.toString(16).toUpperCase().padStart(digits, "0");
    const tail = Array.from(reader.bytesAt(offset + 8, 8), (b) => hex(b, 2)).join("");
    return hex(reader.uintLeAt(offset), 8) + "-" + hex(reader.ushortLeAt(offset + 4), 4) + "-" + hex(reader.ushortLeAt(offset + 6), 4)
        + "-" + tail.substring(0, 4) + "-" + tail.substring(4);
}

// Calls a function for each of a number of items that are described in the tree, but only
// up to a limit, beyond which just the number of remaining items is shown.
function addLimited(node, count, addItem, limit) {
    const max = limit || 1000;
    for (let i = 0; i < Math.min(count, max); i++) {
        if (addItem(i) === false) {
            return;
        }
    }
    if (count > max) {
        node.add("…", "and " + (count - max) + " more");
    }
}
