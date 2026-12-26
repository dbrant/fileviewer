/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const DISK_IMAGE_WORKBENCH_URL = "https://rivendell.dmitrybrant.com/diskviewer/";
const DISK_IMAGE_WORKBENCH_TIMEOUT = 15000;

/*
 Offers to open a disk image in Disk Image Workbench, our app for browsing the files inside. Accepts this type of content:
 { type: "diskImage", file: File, description: string }
 */
class DiskImageViewer {

    constructor() {
        this.element = document.createElement("div");
        this.element.className = "disk-image-viewer";
    }

    async load({ file, description }) {
        const add = (name, text, className = "") => {
            const element = document.createElement(name);
            element.textContent = text;
            element.className = className;
            this.element.append(element);
            return element;
        };
        add("h2", "This is a disk image");
        add("p", description);
        add("p", "Our sister app, Disk Image Workbench, can browse, extract, and change the files inside it.");
        this.button = add("button", "Open in Disk Image Workbench", "primary-button");
        this.button.type = "button";
        this.button.addEventListener("click", () => this.openWorkbench(file));
        this.note = add("p", "", "disk-image-note");
        this.note.setAttribute("role", "status");
        this.showNote("It opens in a new tab, and the file isn't uploaded anywhere.");
    }

    showNote(text) {
        this.note.textContent = text;
    }

    // The other app sends a message when it's ready, and gets the file as the answer. This doesn't copy the file.
    openWorkbench(file) {
        this.stopWaiting();
        const { origin } = new URL(DISK_IMAGE_WORKBENCH_URL), target = window.open(DISK_IMAGE_WORKBENCH_URL, "_blank");
        if (!target) {
            this.showNote("The browser blocked the new tab. Allow pop-ups for this page, and try again.");
            return;
        }
        this.onMessage = (event) => {
            if (event.source === target && event.origin === origin && event.data && event.data.type === "disk-image-workbench-ready") {
                target.postMessage({ type: "open-disk-images", files: [ file ] }, origin);
                this.stopWaiting();
                this.showNote("The file was opened in Disk Image Workbench.");
            }
        };
        window.addEventListener("message", this.onMessage);
        this.timer = setTimeout(() => {
            this.stopWaiting();
            this.showNote("Disk Image Workbench didn't ask for the file. If it's open, drop the file into its window instead.");
        }, DISK_IMAGE_WORKBENCH_TIMEOUT);
        this.showNote("Opening…");
    }

    stopWaiting() {
        clearTimeout(this.timer);
        window.removeEventListener("message", this.onMessage);
    }

    getStatus() {
        return [];
    }

    destroy() {
        this.stopWaiting();
    }
}
