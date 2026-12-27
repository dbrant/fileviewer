/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const HEX_BYTES_PER_ROW = 16;
const HEX_ROW_HEIGHT = 20; // matches the line height in main.css
const HEX_MAX_SCROLL_HEIGHT = 8000000; // browsers limit how tall an element can be
const HEX_PART_SIZE = 1 << 16; // bytes to load at once

// The characters from 0x40 to 0xFE in EBCDIC, code page 37. Everything else is a control character.
const EBCDIC_CHARACTERS = " \xA0âäàáãåçñ¢.<(+|&éêëèíîïìß!$*);¬-/ÂÄÀÁÃÅÇÑ¦,%_>?øÉÊËÈÍÎÏÌ`:#@'=\"Øabcdefghi«»ðýþ±°jklmnopqrªºæ¸Æ¤µ~stuvwxyz¡¿ÐÝÞ®^£¥·©§¶¼½¾[]¯¨´×{ABCDEFGHI\xADôöòóõ}JKLMNOPQR¹ûüùúÿ\\÷STUVWXYZ²ÔÖÒÓÕ0123456789³ÛÜÙÚ";

// Each one decodes an array of bytes to a string with the same number of characters.
const HEX_ENCODINGS = [
    { name: "Windows-1252", decode: (bytes) => new TextDecoder("windows-1252").decode(bytes) },
    { name: "ASCII", decode: (bytes) => Array.from(bytes, (b) => b < 0x80 ? String.fromCharCode(b) : "\0").join("") },
    { name: "Macintosh", decode: (bytes) => new TextDecoder("macintosh").decode(bytes) },
    { name: "DOS (code page 437)", decode: (bytes) => stringDecoders.cp437.decode(bytes) },
    { name: "EBCDIC (code page 37)", decode: (bytes) => Array.from(bytes, (b) => EBCDIC_CHARACTERS[b - 0x40] || "\0").join("") }
];

// Returns the character to display for each of the 256 byte values.
function makeHexCharacters(encoding) {
    // Control and formatting characters are invisible, and private ones depend on the font.
    return encoding.decode(Uint8Array.from({ length: 256 }, (_, i) => i)).replace(/[\p{Cc}\p{Cf}\p{Co}]/gu, ".");
}

/*
 Displays the raw bytes of a file. Only the visible rows are loaded and rendered. The scroll bar
 represents a position in the file proportionally, so that files of any size will work.
 */
class HexViewer {

    constructor(file) {
        this.file = file;
        // The part of the file that was loaded last
        this.part = { start: 0, bytes: new Uint8Array(0) };
        this.rowCount = Math.ceil(file.size / HEX_BYTES_PER_ROW);
        this.topRow = 0;
        this.characters = makeHexCharacters(HEX_ENCODINGS[0]);

        this.element = document.createElement("div");
        this.element.className = "hex-viewer";
        this.element.tabIndex = 0;

        this.spacer = document.createElement("div");
        this.spacer.className = "hex-spacer";
        this.rows = document.createElement("div");
        this.rows.className = "hex-rows";
        this.columns = [ "hex-offset", "hex-bytes", "hex-text" ].map((className) => {
            const column = document.createElement("pre");
            column.className = className;
            this.rows.append(column);
            return column;
        });
        this.spacer.append(this.rows);
        this.element.append(this.spacer);
        this.addToolbar();

        this.element.addEventListener("scroll", () => {
            const range = this.element.scrollHeight - this.element.clientHeight;
            // Skip the events that come from scrollToRow().
            if (range > 0 && Math.abs(this.element.scrollTop - this.expectedScrollTop) > 1) {
                this.expectedScrollTop = this.element.scrollTop;
                this.topRow = Math.round(this.element.scrollTop / range * this.maxTopRow());
                this.render();
            }
        });
        this.element.addEventListener("wheel", (event) => {
            if (event.ctrlKey || event.deltaY === 0) {
                return;
            }
            event.preventDefault();
            const rowsPerUnit = [ 1 / HEX_ROW_HEIGHT, 1, this.visibleRows() ][event.deltaMode];
            this.wheelRows = (this.wheelRows || 0) + event.deltaY * rowsPerUnit;
            const wholeRows = Math.trunc(this.wheelRows);
            this.wheelRows -= wholeRows;
            this.scrollToRow(this.topRow + wholeRows);
        }, { passive: false });
        this.element.addEventListener("keydown", (event) => {
            const targets = {
                ArrowUp: this.topRow - 1,
                ArrowDown: this.topRow + 1,
                PageUp: this.topRow - this.visibleRows() + 1,
                PageDown: this.topRow + this.visibleRows() - 1,
                Home: 0,
                End: this.maxTopRow()
            };
            if (event.key in targets && !event.altKey && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                this.scrollToRow(targets[event.key]);
            }
        });

        this.resizeObserver = new ResizeObserver(() => this.scrollToRow(this.topRow));
        this.resizeObserver.observe(this.element);
    }

    addToolbar() {
        const label = document.createElement("label"), select = document.createElement("select");
        HEX_ENCODINGS.forEach(({ name }, i) => select.add(new Option(name, i)));
        select.addEventListener("change", () => {
            this.characters = makeHexCharacters(HEX_ENCODINGS[select.value]);
            this.render();
        });
        label.append("Text encoding ", select);
        this.toolbar = document.createElement("div");
        this.toolbar.className = "page-bar";
        this.toolbar.append(label);
    }

    visibleRows() {
        return Math.max(1, Math.floor(this.element.clientHeight / HEX_ROW_HEIGHT));
    }

    maxTopRow() {
        return Math.max(0, this.rowCount - this.visibleRows());
    }

    scrollToRow(row) {
        const maxTopRow = this.maxTopRow();
        this.topRow = Math.max(0, Math.min(maxTopRow, row));
        this.spacer.style.height = maxTopRow === 0 ? "100%"
            : Math.min(HEX_MAX_SCROLL_HEIGHT, this.element.clientHeight + maxTopRow * HEX_ROW_HEIGHT) + "px";
        const range = this.element.scrollHeight - this.element.clientHeight;
        this.element.scrollTop = maxTopRow === 0 ? 0 : this.topRow / maxTopRow * range;
        this.expectedScrollTop = this.element.scrollTop;
        this.render();
    }

    // Loads the data around the given position, and then shows it. If the position changes in the
    // meantime, render() asks for the rest.
    async loadPart(position) {
        if (this.isLoading) {
            return;
        }
        this.isLoading = true;
        const start = Math.max(0, position - HEX_PART_SIZE / 2);
        try {
            const bytes = new Uint8Array(await this.file.slice(start, start + HEX_PART_SIZE).arrayBuffer());
            if (bytes.length < Math.min(HEX_PART_SIZE, this.file.size - start)) {
                throw new Error("The file has become shorter.");
            }
            this.part = { start, bytes };
            this.isLoading = false;
            this.render();
        } catch (e) {
            this.isLoading = false;
            this.columns.forEach((column, i) => {
                column.textContent = i === 1 ? "The file cannot be read. It might have been changed, moved, or deleted." : "";
            });
        }
    }

    render() {
        const offsets = [], hex = [], text = [];
        const offsetDigits = Math.max(8, this.file.size.toString(16).length);
        const endRow = Math.min(this.rowCount, this.topRow + this.visibleRows() + 1);
        const firstByte = this.topRow * HEX_BYTES_PER_ROW, endByte = Math.min(this.file.size, endRow * HEX_BYTES_PER_ROW);
        const position = firstByte - this.part.start;
        if (position < 0 || endByte - this.part.start > this.part.bytes.length) {
            this.loadPart(firstByte);
            return;
        }
        const bytes = this.part.bytes.subarray(position, endByte - this.part.start);
        for (let row = this.topRow; row < endRow; row++) {
            const start = row * HEX_BYTES_PER_ROW;
            const rowBytes = Array.from(bytes.subarray(start - firstByte, start - firstByte + HEX_BYTES_PER_ROW));
            const pairs = rowBytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0"));
            offsets.push(start.toString(16).toUpperCase().padStart(offsetDigits, "0"));
            hex.push(pairs.slice(0, 8).join(" ") + (pairs.length > 8 ? "  " + pairs.slice(8).join(" ") : ""));
            text.push(rowBytes.map((b) => this.characters[b]).join(""));
        }
        [ offsets, hex, text ].forEach((lines, i) => {
            this.columns[i].textContent = lines.join("\n");
        });
    }

    getStatus() {
        return [];
    }

    destroy() {
        this.resizeObserver.disconnect();
    }
}
