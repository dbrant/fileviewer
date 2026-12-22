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

// How many files to load at the same time. Each one uses a processor and memory of its own.
const MAX_LOADING_FILES = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));

// Manages the open files and their tabs.
class Workspace {

    // Calls onChange when the active document or its status changes, and onError with a
    // message when a file can't be opened.
    constructor(tabStrip, container, onChange, onError) {
        this.tabStrip = tabStrip;
        this.container = container;
        this.onChange = onChange;
        this.onError = onError;
        this.documents = [];
        this.active = null;
        this.loadingCount = 0;

        tabStrip.addEventListener("keydown", (event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                this.activateNext(event.key === "ArrowRight" ? 1 : -1);
                this.active.tab.button.focus();
            } else if (event.key === "Delete" && this.active) {
                this.close(this.active);
                if (this.active) {
                    this.active.tab.button.focus();
                }
            }
        });
        tabStrip.addEventListener("wheel", (event) => {
            if (event.deltaX === 0) {
                tabStrip.scrollLeft += event.deltaY;
            }
        }, { passive: true });
    }

    openFiles(files) {
        const opened = Array.from(files).map((file) => {
            const doc = new FileDocument(file, () => {
                this.updateTab(doc);
                if (doc === this.active) {
                    this.onChange();
                }
            });
            this.documents.push(doc);
            this.createTab(doc);
            this.container.append(doc.element);
            doc.element.classList.add("inactive");
            return doc;
        });
        if (opened.length === 0) {
            return;
        }
        this.activate(opened[0]);
        this.loadNext();
    }

    // Starts loading files that are still waiting, unless there are enough already. The one that
    // the user is looking at goes first.
    loadNext() {
        while (this.loadingCount < MAX_LOADING_FILES) {
            const waiting = this.documents.filter((doc) => !doc.loadStarted);
            if (waiting.length === 0) {
                return;
            }
            const doc = waiting.includes(this.active) ? this.active : waiting[0];
            doc.loadStarted = true;
            this.loadingCount++;
            doc.load().catch((e) => {
                if (!doc.closed) {
                    console.error(e);
                    this.close(doc);
                    this.onError("Could not open “" + doc.file.name + "”. It may be a folder, or a file that can't be read.");
                }
            }).finally(() => {
                this.loadingCount--;
                this.loadNext();
            });
        }
    }

    createTab(doc) {
        const element = document.createElement("div");
        element.className = "file-tab";
        element.setAttribute("role", "presentation");

        const button = document.createElement("button");
        button.type = "button";
        button.className = "file-tab-button";
        button.title = doc.file.name;
        button.setAttribute("role", "tab");
        button.addEventListener("click", () => this.activate(doc));
        const badge = document.createElement("span");
        badge.className = "file-tab-format";
        const name = document.createElement("span");
        name.className = "file-tab-name";
        name.textContent = doc.file.name;
        button.append(badge, name);

        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.className = "file-tab-close";
        closeButton.textContent = "×";
        closeButton.title = "Close";
        closeButton.tabIndex = -1;
        closeButton.setAttribute("aria-label", "Close " + doc.file.name);
        closeButton.addEventListener("click", () => this.close(doc));

        // Prevents the middle button from starting autoscroll.
        element.addEventListener("mousedown", (event) => {
            if (event.button === 1) {
                event.preventDefault();
            }
        });
        element.addEventListener("auxclick", (event) => {
            if (event.button === 1) {
                this.close(doc);
            }
        });

        element.append(button, closeButton);
        this.tabStrip.append(element);
        doc.tab = { element, button, badge };
        this.updateTab(doc);
    }

    updateTab(doc) {
        doc.tab.badge.textContent = doc.format ? (doc.isUnknown ? "?" : doc.format.name) : "…";
    }

    activate(doc) {
        this.active = doc;
        this.documents.forEach((other) => {
            const active = other === doc;
            other.element.classList.toggle("inactive", !active);
            other.tab.element.classList.toggle("active", active);
            other.tab.button.setAttribute("aria-selected", String(active));
            other.tab.button.tabIndex = active ? 0 : -1;
        });
        if (doc) {
            doc.tab.element.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
        this.onChange();
    }

    activateNext(step) {
        const count = this.documents.length;
        if (count > 0) {
            this.activate(this.documents[(this.documents.indexOf(this.active) + step + count) % count]);
        }
    }

    close(doc) {
        const index = this.documents.indexOf(doc);
        if (index < 0) {
            return;
        }
        this.documents.splice(index, 1);
        doc.destroy();
        doc.tab.element.remove();
        if (doc === this.active) {
            this.activate(this.documents[Math.min(index, this.documents.length - 1)] || null);
        }
    }

    closeAll() {
        this.documents.slice().forEach((doc) => this.close(doc));
    }
}
