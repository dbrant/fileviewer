/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Displays the tables of a database. Accepts this type of content:

 { type: "table", pageCount, getPage, names, label, firstPage }
     pageCount        How many tables there are.
     getPage(index)   Returns the table { columns, rows, note }, or a promise. Each row is an array of values, which can
                      be strings, numbers, Blobs of images, or null. The note is optional.
     names            Name of each table.
     label            What to call a table, such as "Folder". The default is "Table".
     firstPage        Index of the table to show first, if it's not 0.
 */
class TableViewer {

    constructor() {
        this.onStatusChange = () => {};
        this.pageCount = 1;
        this.status = [];
        this.urls = [];

        this.element = document.createElement("div");
        this.element.className = "table-viewer";
        this.element.tabIndex = 0;
    }

    async load(content) {
        this.content = content;
        this.pageCount = content.pageCount;
        this.label = content.label || "Table";
        if (this.pageCount > 1) {
            this.addToolbar();
        }
        const first = content.firstPage || 0;
        await this.showPage(first);
        if (this.select) {
            this.select.value = first;
        }
    }

    addToolbar() {
        const bar = document.createElement("div"), label = document.createElement("label");
        bar.className = "page-bar";
        this.select = document.createElement("select");
        this.content.names.forEach((name, i) => this.select.add(new Option(name, i)));
        this.select.addEventListener("change", async () => {
            const index = Number(this.select.value);
            try {
                await this.showPage(index);
            } catch (e) {
                if (Number(this.select.value) === index) {
                    this.showNotice("This " + this.label.toLowerCase() + " can't be displayed: " + (e.message || e));
                }
            }
        });
        label.append(this.label + " ", this.select);
        bar.append(label);
        this.toolbar = bar;
    }

    async showPage(index) {
        this.requested = index;
        const table = await this.content.getPage(index);
        // Another one could have been chosen in the meantime.
        if (this.requested !== index || this.isDestroyed) {
            return;
        }
        const element = document.createElement("table"), header = element.createTHead().insertRow(), body = element.createTBody();
        this.revokeUrls();
        table.columns.forEach((name) => {
            const cell = document.createElement("th");
            cell.scope = "col";
            cell.textContent = name;
            header.append(cell);
        });
        table.rows.forEach((values) => {
            const row = body.insertRow();
            values.forEach((value) => this.fillCell(row.insertCell(), value));
        });
        this.showNotice(table.note || (table.rows.length === 0 ? "This " + this.label.toLowerCase() + " is empty." : ""));
        this.element.append(element);
        this.element.scrollTo(0, 0);
        this.tableElement = element;
        this.status = [ table.rows.length + (table.rows.length === 1 ? " row" : " rows"), table.columns.length + (table.columns.length === 1 ? " column" : " columns") ];
        this.onStatusChange();
    }

    fillCell(cell, value) {
        if (value === null || value === undefined) {
            cell.className = "empty";
        } else if (value instanceof Blob) {
            const image = document.createElement("img"), url = URL.createObjectURL(value);
            this.urls.push(url);
            image.src = url;
            image.alt = "Image, " + value.size + " bytes";
            image.loading = "lazy";
            cell.append(image);
        } else {
            cell.textContent = value;
            if (typeof value === "number") {
                cell.className = "number";
            }
        }
    }

    // Replaces everything else.
    showNotice(text) {
        this.element.replaceChildren();
        if (text) {
            const note = document.createElement("p");
            note.className = "notice";
            note.textContent = text;
            this.element.append(note);
        }
    }

    selectAll() {
        window.getSelection().selectAllChildren(this.tableElement);
    }

    getStatus() {
        return this.status;
    }

    revokeUrls() {
        this.urls.forEach((url) => URL.revokeObjectURL(url));
        this.urls = [];
    }

    destroy() {
        this.isDestroyed = true;
        this.revokeUrls();
    }
}
