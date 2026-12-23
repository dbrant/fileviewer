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

const STRUCTURE_PAGE_SIZE = 500; // child nodes to render at once
const STRUCTURE_AUTO_EXPAND_LIMIT = 2000; // trees with more nodes than this start out collapsed

/*
 Displays general information about a file, followed by the tree of ResultNodes that
 describes its internal structure. Child nodes are rendered when first expanded.
 */
class StructureViewer {

    // The structure comes from a worker, so its nodes and values have no methods.
    constructor(file, format, structure, warnings) {
        this.structure = structure;
        this.fileInfo = this.getFileInfo(file, format);
        this.urls = [];

        this.element = document.createElement("div");
        this.element.className = "structure-viewer";
        this.element.tabIndex = 0;

        this.warningList = document.createElement("ul");
        this.warningList.className = "notice";
        this.warningList.hidden = true;
        this.element.append(this.warningList);
        warnings.forEach((warning) => this.addWarning(warning));

        this.element.append(this.createFileInfo());
        if (structure && structure.nodes.length > 0) {
            this.element.append(this.createTree(structure));
        }
    }

    getFileInfo(file, format) {
        const info = [
            [ "File name", file.name ],
            [ "File size", file.size.toLocaleString() + " bytes" ]
        ];
        if (file.lastModified) {
            info.push([ "Modified", new Date(file.lastModified).toLocaleString() ]);
        }
        info.push([ "Format", format.name === UnknownFileFormat.name ? format.description : format.name + " — " + format.description ]);
        if (format.wikiTitle) {
            info.push([ "On Wikipedia", new ResultLink(format.wikiTitle, wikipediaUrl(format.wikiTitle)) ]);
        }
        const archiveTitle = format.archiveTitle || (format.extensions[0] || getFileExtension(file.name)).toUpperCase();
        if (archiveTitle) {
            info.push([ "On Just Solve the File Format Problem",
                new ResultLink(archiveTitle, "http://fileformats.archiveteam.org/wiki/" + encodeURIComponent(archiveTitle.replace(/ /g, "_"))) ]);
        }
        return info;
    }

    addWarning(message) {
        const item = document.createElement("li");
        item.textContent = message;
        this.warningList.append(item);
        this.warningList.hidden = false;
    }

    createFileInfo() {
        const list = document.createElement("dl");
        list.className = "file-info";
        this.fileInfo.forEach(([ key, value ]) => {
            const term = document.createElement("dt");
            term.textContent = key;
            const description = document.createElement("dd");
            description.append(this.createValue(value));
            list.append(term, description);
        });
        return list;
    }

    createTree(structure) {
        const section = document.createElement("section");
        const header = document.createElement("header");
        const title = document.createElement("h2");
        title.textContent = structure.key;
        header.append(title);
        if (structure.nodes.some((node) => node.nodes.length > 0)) {
            [ [ "Expand all", true ], [ "Collapse all", false ] ].forEach(([ label, open ]) => {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = label;
                button.addEventListener("click", () => this.setAllExpanded(open));
                header.append(button);
            });
        }
        this.tree = this.createList(structure.nodes, this.countNodes(structure) <= STRUCTURE_AUTO_EXPAND_LIMIT);
        this.tree.classList.add("structure-tree");
        section.append(header, this.tree);
        return section;
    }

    countNodes(node) {
        return node.nodes.reduce((sum, child) => sum + this.countNodes(child), 1);
    }

    createList(nodes, expand) {
        const list = document.createElement("ul");
        let rendered = 0;
        const renderMore = () => {
            const end = Math.min(nodes.length, rendered + STRUCTURE_PAGE_SIZE);
            for (; rendered < end; rendered++) {
                list.append(this.createItem(nodes[rendered], expand));
            }
            if (rendered < nodes.length) {
                const item = document.createElement("li");
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = "Show more (" + (nodes.length - rendered).toLocaleString() + " remaining)";
                button.addEventListener("click", () => {
                    item.remove();
                    renderMore();
                });
                item.append(button);
                list.append(item);
            }
        };
        renderMore();
        return list;
    }

    createItem(node, expand) {
        const item = document.createElement("li");
        if (node.nodes.length === 0) {
            item.append(...this.createLabel(node));
            return item;
        }
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.append(...this.createLabel(node));
        details.append(summary);
        details.renderChildren = (expandChildren) => {
            if (!details.rendered) {
                details.rendered = true;
                details.append(this.createList(node.nodes, expandChildren));
            }
        };
        details.addEventListener("toggle", () => {
            if (details.open) {
                details.renderChildren(false);
            }
        });
        if (expand) {
            details.renderChildren(true);
            details.open = true;
        }
        item.append(details);
        return item;
    }

    createLabel(node) {
        const key = document.createElement("span");
        key.className = "structure-key";
        key.textContent = this.cleanText(node.key);
        if (node.value === "") {
            return [ key ];
        }
        const value = document.createElement("span");
        value.className = "structure-value";
        value.append(this.createValue(node.value));
        return [ key, ": ", value ];
    }

    createValue(value) {
        if (value.url) {
            const link = document.createElement("a");
            link.href = value.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = this.cleanText(value.text);
            return link;
        }
        if (value.blob) {
            const image = new Image();
            image.alt = "Embedded image";
            image.src = URL.createObjectURL(value.blob);
            this.urls.push(image.src);
            return image;
        }
        return this.getText(value);
    }

    getText(value) {
        if (value.blob) {
            return "(image, " + value.blob.size + " bytes)";
        }
        return this.cleanText(String(value.text === undefined ? value : value.text));
    }

    // Values often come from fixed-size fields that are padded with nulls.
    cleanText(text) {
        return text.replace(/\0+$/, "").replace(/[\0-\x08\x0E-\x1F\x7F]/g, "\uFFFD");
    }

    setAllExpanded(open) {
        // Expanding an item can add more items to the end of the queue.
        const queue = Array.from(this.tree.querySelectorAll("details"));
        for (let i = 0; i < queue.length; i++) {
            if (open && !queue[i].rendered) {
                queue[i].renderChildren(false);
                queue.push(...queue[i].querySelectorAll("details"));
            }
            queue[i].open = open;
        }
    }

    selectAll() {
        window.getSelection().selectAllChildren(this.element);
    }

    toText() {
        const lines = this.fileInfo.map(([ key, value ]) => key + ": " + this.getText(value));
        const addNode = (node, indent) => {
            const value = this.getText(node.value);
            lines.push("  ".repeat(indent) + this.cleanText(node.key) + (value ? ": " + value : ""));
            node.nodes.forEach((child) => addNode(child, indent + 1));
        };
        if (this.structure && this.structure.nodes.length > 0) {
            lines.push("");
            addNode(this.structure, 0);
        }
        return lines.join("\n") + "\n";
    }

    getStatus() {
        return [];
    }

    destroy() {
        this.urls.forEach((url) => URL.revokeObjectURL(url));
    }
}
