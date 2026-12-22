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
