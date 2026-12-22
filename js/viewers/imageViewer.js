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

const ZOOM_LEVELS = [ 0.02, 0.05, 0.1, 0.17, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32 ];

/*
 Displays an image that can be zoomed and panned. Accepts these types of content:

 { type: "bitmap", imageData: ImageData }
 { type: "bitmap", pageCount, getPage, pageLabel }
     For files with several images. The function returns the ImageData for an index, and is
     called when the page is first shown. The label is what to call it, such as "Frame".
 { type: "image", blob: Blob }
     For formats that the browser can decode.
 */
class ImageViewer {

    constructor() {
        this.canZoom = true;
        this.onStatusChange = () => {};
        this.scale = 1;
        this.fitting = true;
        this.isVector = false;
        this.pageCount = 1;
        this.pageIndex = 0;

        this.element = document.createElement("div");
        this.element.className = "image-viewer";
        this.element.tabIndex = 0;

        this.element.addEventListener("wheel", (event) => {
            // Browsers also report the pinch gesture as a wheel event with ctrlKey set.
            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
                this.zoomBy(Math.exp(-Math.max(-50, Math.min(50, event.deltaY)) / 200), event.clientX, event.clientY);
            }
        }, { passive: false });
        this.element.addEventListener("dblclick", (event) => {
            if (this.fitting) {
                this.setScale(1, event.clientX, event.clientY);
            } else {
                this.zoomToFit();
            }
        });
        this.initPanning();

        this.resizeObserver = new ResizeObserver(() => {
            if (this.fitting && this.image) {
                this.zoomToFit();
            }
        });
    }

    // Rejects if the image can't be displayed.
    async load(content) {
        if (content.type === "bitmap") {
            this.image = document.createElement("canvas");
            if (content.getPage) {
                this.content = content;
                this.pageCount = content.pageCount;
            }
            this.drawBitmap(content.getPage ? content.getPage(0) : content.imageData);
            if (this.pageCount > 1) {
                this.createToolbar(content.pageLabel || "Page");
            }
        } else {
            const image = new Image();
            image.draggable = false;
            image.alt = "";
            this.url = URL.createObjectURL(content.blob);
            await new Promise((resolve, reject) => {
                image.onload = resolve;
                image.onerror = () => reject(new Error("The browser can't display this image."));
                image.src = this.url;
            });
            this.image = image;
            this.isVector = content.blob.type === "image/svg+xml";
            // Vector images don't necessarily have dimensions of their own.
            this.width = image.naturalWidth || 512;
            this.height = image.naturalHeight || 512;
        }
        this.image.classList.add("image-viewer-image");
        this.element.append(this.image);
        this.resizeObserver.observe(this.element);
        this.zoomToFit();
    }

    drawBitmap(imageData) {
        this.width = this.image.width = imageData.width;
        this.height = this.image.height = imageData.height;
        this.image.getContext("2d").putImageData(imageData, 0, 0);
    }

    createToolbar(label) {
        this.toolbar = document.createElement("div");
        this.toolbar.className = "pager";
        this.pagerText = document.createElement("span");
        this.pagerText.setAttribute("aria-live", "polite");
        this.pagerButtons = [ [ -1, "‹", "Previous" ], [ 1, "›", "Next" ] ].map(([ step, symbol, name ]) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = symbol;
            button.title = name + " " + label.toLowerCase();
            button.setAttribute("aria-label", button.title);
            button.addEventListener("click", () => this.showPage(this.pageIndex + step));
            return button;
        });
        this.toolbar.append(this.pagerButtons[0], this.pagerText, this.pagerButtons[1]);
        this.pageLabel = label;
        this.updateToolbar();
    }

    updateToolbar() {
        this.pagerText.textContent = this.pageLabel + " " + (this.pageIndex + 1) + " of " + this.pageCount + (this.pageError ? " can't be displayed" : "");
        this.pagerText.title = this.pageError || "";
        this.pagerButtons[0].disabled = this.pageIndex === 0;
        this.pagerButtons[1].disabled = this.pageIndex === this.pageCount - 1;
    }

    showPage(index) {
        if (index < 0 || index >= this.pageCount) {
            return;
        }
        this.pageIndex = index;
        this.pageError = null;
        try {
            this.drawBitmap(this.content.getPage(index));
        } catch (e) {
            this.pageError = String(e);
            this.drawBitmap(new ImageData(this.width, this.height));
        }
        if (this.fitting) {
            this.zoomToFit();
        } else {
            this.applyScale(this.scale);
        }
        this.updateToolbar();
    }

    initPanning() {
        let last = null;
        this.element.addEventListener("pointerdown", (event) => {
            // Touch screens already pan by scrolling. Leave the scroll bars alone, too.
            if (event.pointerType === "touch" || event.button > 1
                || event.offsetX >= this.element.clientWidth && event.target === this.element
                || event.offsetY >= this.element.clientHeight && event.target === this.element) {
                return;
            }
            last = { x: event.clientX, y: event.clientY };
            this.element.setPointerCapture(event.pointerId);
            this.element.classList.add("panning");
        });
        this.element.addEventListener("pointermove", (event) => {
            if (last) {
                this.element.scrollLeft -= event.clientX - last.x;
                this.element.scrollTop -= event.clientY - last.y;
                last = { x: event.clientX, y: event.clientY };
            }
        });
        const stop = () => {
            last = null;
            this.element.classList.remove("panning");
        };
        this.element.addEventListener("pointerup", stop);
        this.element.addEventListener("pointercancel", stop);
    }

    // Sets the zoom level, keeping the given point of the window over the same part of the
    // image. By default, that's the center of the view.
    setScale(scale, clientX, clientY) {
        const view = this.element.getBoundingClientRect();
        const before = this.image.getBoundingClientRect();
        if (clientX === undefined) {
            clientX = view.left + view.width / 2;
            clientY = view.top + view.height / 2;
        }
        const imageX = (clientX - before.left) / this.scale;
        const imageY = (clientY - before.top) / this.scale;

        this.fitting = false;
        this.applyScale(Math.max(ZOOM_LEVELS[0], Math.min(ZOOM_LEVELS[ZOOM_LEVELS.length - 1], scale)));

        const after = this.image.getBoundingClientRect();
        this.element.scrollLeft += after.left + imageX * this.scale - clientX;
        this.element.scrollTop += after.top + imageY * this.scale - clientY;
    }

    applyScale(scale) {
        this.scale = scale;
        this.element.classList.toggle("fitting", this.fitting);
        this.image.classList.toggle("enlarged", scale > 1 && !this.isVector);
        this.image.style.width = (this.width * scale) + "px";
        this.image.style.height = (this.height * scale) + "px";
        this.onStatusChange();
    }

    zoomBy(factor, clientX, clientY) {
        this.setScale(this.scale * factor, clientX, clientY);
    }

    zoomIn() {
        this.setScale(ZOOM_LEVELS.find((level) => level > this.scale * 1.001) || this.scale);
    }

    zoomOut() {
        this.setScale(ZOOM_LEVELS.findLast((level) => level < this.scale * 0.999) || this.scale);
    }

    zoomToActualSize() {
        this.setScale(1);
    }

    // Shrinks the image to fit the view. Only vector images are enlarged, too.
    zoomToFit() {
        this.fitting = true;
        this.applyScale(Math.min(this.isVector ? Infinity : 1, this.element.offsetWidth / this.width, this.element.offsetHeight / this.height) || 1);
    }

    // Returns the image as a Blob. Formats without transparency get a white background.
    toBlob(mimeType) {
        const canvas = document.createElement("canvas");
        canvas.width = this.width;
        canvas.height = this.height;
        const context = canvas.getContext("2d");
        if (mimeType === "image/jpeg") {
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(this.image, 0, 0, canvas.width, canvas.height);
        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("The image is too large to convert.")), mimeType, 0.92);
        });
    }

    getStatus() {
        return [ this.width + " × " + this.height, Math.round(this.scale * 100) + "%" ];
    }

    destroy() {
        this.resizeObserver.disconnect();
        URL.revokeObjectURL(this.url);
    }
}
