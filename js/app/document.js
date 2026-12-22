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
 The viewer class for each type of content that a format module can produce. A viewer has:

 element            Element to place in the document.
 load(content)      Returns a promise that rejects if the content can't be displayed.
 getStatus()        Returns a list of strings to show in the status bar.
 destroy()          Releases resources.
 onStatusChange     Optional. The document sets this, and the viewer calls it.
 selectAll()        Optional.
 canZoom            Optional. True if it has the zoom methods of ImageViewer, and toBlob().
 toolbar            Optional. Element to show below the viewer.
 */
const ContentViewers = {
    bitmap: ImageViewer,
    image: ImageViewer,
    text: TextViewer,
    audio: MediaViewer,
    video: MediaViewer
};

const DOCUMENT_VIEWS = [
    { name: "content", label: "Content" },
    { name: "structure", label: "Structure" },
    { name: "hex", label: "Hex" }
];

const loadedScripts = new Map();

// Loads a script once, no matter how many files need it.
function loadScript(url) {
    if (!loadedScripts.has(url)) {
        loadedScripts.set(url, new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = url;
            // Makes scripts run in the order in which they are added, since some use others right away.
            script.async = false;
            script.onload = resolve;
            script.onerror = () => {
                loadedScripts.delete(url);
                reject(new Error("Could not load " + url));
            };
            document.head.append(script);
        }));
    }
    return loadedScripts.get(url);
}

// An open file, with its content, structure, and raw bytes shown in separate views.
class FileDocument {

    // The callback is invoked when anything changes that is shown outside of the document.
    constructor(file, onChange) {
        this.file = file;
        this.onChange = onChange;
        this.format = null;
        this.loading = true;
        this.closed = false;
        this.viewers = {};
        this.activeView = null;

        this.element = document.createElement("div");
        this.element.className = "document";

        const bar = document.createElement("div");
        bar.className = "view-tabs";
        bar.setAttribute("role", "tablist");
        bar.setAttribute("aria-label", "Views of this file");
        this.viewButtons = {};
        DOCUMENT_VIEWS.forEach(({ name, label }) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.disabled = true;
            button.setAttribute("role", "tab");
            button.setAttribute("aria-selected", "false");
            button.addEventListener("click", () => this.showView(name));
            this.viewButtons[name] = button;
            bar.append(button);
        });
        bar.addEventListener("keydown", (event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                const available = DOCUMENT_VIEWS.map((view) => view.name).filter((name) => this.hasView(name));
                const step = event.key === "ArrowRight" ? 1 : -1;
                const next = available[(available.indexOf(this.activeView) + step + available.length) % available.length];
                if (next) {
                    this.showView(next);
                    this.viewButtons[next].focus();
                }
            }
        });

        this.body = document.createElement("div");
        this.body.className = "document-body";
        this.placeholder = document.createElement("p");
        this.placeholder.className = "document-placeholder";
        this.placeholder.textContent = "Opening…";
        this.body.append(this.placeholder);
        this.element.append(bar, this.body);
    }

    // Rejects if the file can't be read. Problems with its contents are shown as warnings.
    async load() {
        const reader = await openFileReader(this.file);
        this.format = detectFileFormat(reader, this.file.name);
        this.onChange();

        let structure = null;
        try {
            await Promise.all(this.format.scripts.map((script) => loadScript("js/" + script)));
            // Parsing can block the page for a while, so let it update first.
            await new Promise((resolve) => setTimeout(resolve));
            if (this.format.parse) {
                structure = this.format.parse(reader);
                if (reader.formatDetails) {
                    this.format = Object.assign(Object.create(this.format), reader.formatDetails);
                    this.onChange();
                }
            }
        } catch (e) {
            reader.addWarning(e);
        }

        const contentViewer = this.closed ? null : await this.createContentViewer(reader);
        if (this.closed) {
            if (contentViewer) {
                contentViewer.destroy();
            }
            return;
        }

        if (contentViewer) {
            this.addView("content", contentViewer);
        } else {
            this.viewButtons.content.title = "This file can't be displayed. See its structure instead.";
        }
        const structureViewer = new StructureViewer(this.file, this.format, structure, reader.warnings);
        this.addView("structure", structureViewer);
        this.addView("hex", new HexViewer(reader));

        this.loading = false;
        this.placeholder.remove();
        if (contentViewer) {
            this.showView("content");
        } else {
            this.showView(this.format === UnknownFileFormat && this.file.size > 0 ? "hex" : "structure");
        }
    }

    // Tries everything that could be displayed for the file, in order of preference.
    async createContentViewer(reader) {
        const candidates = [];
        if (reader.content) {
            candidates.push(reader.content);
        }
        if (this.format.native) {
            candidates.push({
                type: this.format.native,
                blob: this.file.slice(0, this.file.size, this.format.mimeType),
                cover: reader.embeddedPreview
            });
        }
        if (reader.fallbackContent) {
            candidates.push(reader.fallbackContent);
        }
        if (reader.embeddedPreview) {
            candidates.push({ type: "image", blob: reader.embeddedPreview, isEmbeddedPreview: true });
        }

        for (const candidate of candidates) {
            let content = candidate, viewer = null;
            try {
                if (typeof candidate === "function") {
                    content = candidate();
                }
                viewer = new ContentViewers[content.type]();
                await viewer.load(content);
            } catch (e) {
                console.log("Could not display " + this.file.name + ": " + e);
                if (candidate === reader.content || typeof candidate === "function") {
                    reader.addWarning("The content can't be displayed: " + (e.message || e));
                }
                if (viewer) {
                    viewer.destroy();
                }
                continue;
            }
            this.isEmbeddedPreview = !!content.isEmbeddedPreview;
            return viewer;
        }
        if (candidates.length > 0) {
            reader.addWarning("This browser can't display this file. Either it doesn't support the format, or the file is damaged.");
        }
        return null;
    }

    addView(name, viewer) {
        viewer.element.classList.add("document-view", "inactive");
        viewer.element.setAttribute("role", "tabpanel");
        viewer.element.setAttribute("aria-label", DOCUMENT_VIEWS.find((view) => view.name === name).label);
        viewer.onStatusChange = () => this.onChange();
        this.viewers[name] = viewer;
        this.viewButtons[name].disabled = false;
        this.body.append(viewer.element);
        if (viewer.toolbar) {
            this.element.append(viewer.toolbar);
        }
    }

    hasView(name) {
        return name in this.viewers;
    }

    showView(name) {
        if (!this.hasView(name)) {
            return;
        }
        this.activeView = name;
        DOCUMENT_VIEWS.forEach((view) => {
            const active = view.name === name;
            this.viewButtons[view.name].setAttribute("aria-selected", String(active));
            this.viewButtons[view.name].tabIndex = active ? 0 : -1;
            if (this.hasView(view.name)) {
                this.viewers[view.name].element.classList.toggle("inactive", !active);
                if (this.viewers[view.name].toolbar) {
                    this.viewers[view.name].toolbar.hidden = !active;
                }
            }
        });
        this.onChange();
    }

    get activeViewer() {
        return this.viewers[this.activeView] || null;
    }

    // The image viewer, if that's what is currently showing.
    get activeImage() {
        return this.activeViewer && this.activeViewer.canZoom ? this.activeViewer : null;
    }

    getStatus() {
        if (this.loading) {
            return { description: "Opening…", details: [] };
        }
        let description = this.format.description;
        if (this.isEmbeddedPreview && this.activeView === "content") {
            description += " Showing the preview image that is embedded in the file.";
        }
        return { description, details: this.activeViewer.getStatus().concat(formatFileSize(this.file.size)) };
    }

    destroy() {
        this.closed = true;
        this.onChange = () => {};
        Object.values(this.viewers).forEach((viewer) => viewer.destroy());
        this.element.remove();
    }
}

function formatFileSize(size) {
    const units = [ "bytes", "KB", "MB", "GB" ];
    let unit = 0;
    while (size >= 1024 && unit < units.length - 1) {
        size /= 1024;
        unit++;
    }
    return (unit === 0 ? size : size.toFixed(1)) + " " + units[unit];
}
