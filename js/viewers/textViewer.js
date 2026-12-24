/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Displays plain text. Accepts this type of content:
 { type: "text", text: string, note: string }    where the note is optional
 */
class TextViewer {

    constructor() {
        this.element = document.createElement("div");
        this.element.className = "text-viewer";
        this.element.tabIndex = 0;
    }

    async load(content) {
        if (content.note) {
            const note = document.createElement("p");
            note.className = "notice";
            note.textContent = content.note;
            this.element.append(note);
        }
        this.textElement = document.createElement("pre");
        this.textElement.textContent = content.text;
        this.element.append(this.textElement);
    }

    selectAll() {
        window.getSelection().selectAllChildren(this.textElement);
    }

    getStatus() {
        return [];
    }

    destroy() {
    }
}
