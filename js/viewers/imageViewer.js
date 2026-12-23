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

// If the first page can't be displayed, how many of the next ones to try
const MAX_PAGE_ATTEMPTS = 10;

// Used for frames that don't have a duration, in milliseconds
const DEFAULT_FRAME_DURATION = 100;

// If a page takes longer than this to load, the user is told about it. In milliseconds.
const PAGE_LOADING_DELAY = 300;

// Formats whose animations can be split into frames by the browser
const BROWSER_ANIMATION_TYPES = [ "image/gif", "image/png", "image/webp", "image/avif", "image/jxl" ];

/*
 Displays an image that can be zoomed and panned. Accepts these types of content:

 { type: "bitmap", imageData: ImageData }
 { type: "image", blob: Blob }
     For formats that the browser can decode.
 { type: "bitmap" or "image", pageCount, getPage, pageLabel, getPageName, getDuration, autoPlay, loopCount, firstPage }
     For files with several images. All but the first two are optional.
     getPage(index)      Returns the ImageData or Blob of a page, or a promise. It's called each
                         time the page is shown.
     pageLabel           What to call a page, such as "Frame". The default is "Page".
     getPageName(index)  Returns a name or description to show for a page, if it has any. It's
                         called after getPage.
     getDuration(index)  Returns for how long to show a page, in milliseconds, which makes it
                         possible to play the pages. It's called after getPage.
     autoPlay            True to start playing right away.
     loopCount           How often to play the pages. The default is to repeat forever.
     firstPage           Index of the page to show first, if it's not 0.
 */
class ImageViewer {

    constructor() {
        this.canZoom = true;
        this.onStatusChange = () => {};
        this.scale = 1;
        this.fitting = true;
        // The SVG file that is shown, if the current page is one
        this.vectorBlob = null;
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
        this.element.addEventListener("keydown", (event) => {
            // If the image doesn't fit, these keys scroll.
            const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
            if (step && this.fitting && this.pageCount > 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                this.goToPage(this.pageIndex + step);
            }
        });
        this.initPanning();

        this.resizeObserver = new ResizeObserver(() => {
            if (this.fitting && this.image) {
                this.zoomToFit();
            }
        });
    }

    get isVector() {
        return this.vectorBlob !== null;
    }

    // Rejects if the image can't be displayed.
    async load(content) {
        this.content = content.getPage ? content : { pageCount: 1, getPage: () => content.imageData || content.blob };
        const firstPage = this.content.firstPage || 0;
        for (let i = firstPage; !this.image; i++) {
            try {
                this.pageIndex = i;
                await this.loadPage(i);
            } catch (e) {
                if (i + 1 >= Math.min(this.content.pageCount, firstPage + MAX_PAGE_ATTEMPTS)) {
                    throw e;
                }
            }
        }
        if (content.blob && BROWSER_ANIMATION_TYPES.includes(content.blob.type)) {
            try {
                await this.loadAnimation(content.blob);
            } catch (e) {
                // The browser plays the animation by itself, but without controls.
                console.log("Could not split the animation into frames: " + e);
            }
        }
        this.pageCount = this.content.pageCount;
        this.resizeObserver.observe(this.element);
        if (this.pageCount > 1) {
            this.pageBar = new PageBar(this);
            this.toolbar = this.pageBar.element;
            if (this.content.autoPlay) {
                this.play();
            }
        }
    }

    // Replaces an animated image with its individual frames.
    async loadAnimation(blob) {
        if (typeof ImageDecoder === "undefined" || !await ImageDecoder.isTypeSupported(blob.type)) {
            return;
        }
        const decoder = this.decoder = new ImageDecoder({ data: blob.stream(), type: blob.type });
        await decoder.tracks.ready;
        if (!decoder.tracks.selectedTrack.animated) {
            decoder.close();
            return;
        }
        // The number of frames isn't final until all of the data has been read.
        await decoder.completed;
        const { frameCount, repetitionCount } = decoder.tracks.selectedTrack;
        if (frameCount < 2) {
            decoder.close();
            return;
        }
        const durations = [];
        const animation = {
            pageCount: frameCount,
            pageLabel: "Frame",
            getPage: async (index) => {
                const { image } = await decoder.decode({ frameIndex: index });
                durations[index] = image.duration / 1000;
                return image;
            },
            getDuration: (index) => durations[index],
            autoPlay: true,
            loopCount: repetitionCount + 1
        };
        this.display(await animation.getPage(0));
        this.content = animation;
    }

    // Loads and displays a page. Rejects if that's not possible.
    async loadPage(index) {
        let page = await this.content.getPage(index), vectorBlob = null;
        if (page instanceof Blob) {
            vectorBlob = page.type === "image/svg+xml" ? page : null;
            page = await this.loadImage(page);
        }
        if (!this.isDestroyed) {
            this.vectorBlob = vectorBlob;
            this.pageName = this.content.getPageName ? this.content.getPageName(index) : "";
            this.display(page);
        }
    }

    loadImage(blob) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.draggable = false;
            image.alt = "";
            image.onload = () => resolve(image);
            image.onerror = () => {
                URL.revokeObjectURL(image.src);
                reject(new Error("The browser can't display this image."));
            };
            image.src = URL.createObjectURL(blob);
        });
    }

    // Accepts an image element, an ImageData, or a VideoFrame.
    display(page) {
        const oldImage = this.image, oldWidth = this.width, oldHeight = this.height;
        if (page instanceof HTMLImageElement) {
            this.image = page;
            // Vector images don't necessarily have dimensions of their own.
            this.width = page.naturalWidth || 512;
            this.height = page.naturalHeight || 512;
        } else {
            this.width = page.displayWidth || page.width;
            this.height = page.displayHeight || page.height;
            if (!(oldImage instanceof HTMLCanvasElement)) {
                this.image = document.createElement("canvas");
            }
            const context = this.image.getContext("2d");
            if (this.image.width !== this.width || this.image.height !== this.height) {
                this.image.width = this.width;
                this.image.height = this.height;
            } else {
                context.clearRect(0, 0, this.width, this.height);
            }
            if (page instanceof ImageData) {
                context.putImageData(page, 0, 0);
            } else {
                context.drawImage(page, 0, 0);
                page.close();
            }
        }
        if (this.image === oldImage && this.width === oldWidth && this.height === oldHeight) {
            return;
        }
        // Set the size before adding the image, so that the scroll position stays the same.
        this.image.classList.add("image-viewer-image");
        if (this.fitting) {
            this.zoomToFit();
        } else {
            this.applyScale(this.scale);
        }
        if (this.image !== oldImage) {
            this.element.replaceChildren(this.image);
            if (oldImage) {
                URL.revokeObjectURL(oldImage.src);
            }
        }
    }

    // Shows a page because the user asked for it.
    goToPage(index) {
        this.pause();
        return this.showPage(index);
    }

    async showPage(index) {
        this.pageIndex = Math.max(0, Math.min(index, this.pageCount - 1));
        this.pageBar.update();
        // If a page is still loading, the loop below continues with the one that's needed now.
        if (this.isLoadingPage) {
            return;
        }
        this.isLoadingPage = true;
        const timer = setTimeout(() => {
            this.isSlow = true;
            this.pageBar.update();
        }, PAGE_LOADING_DELAY);
        let shown;
        do {
            shown = this.pageIndex;
            let error = "";
            try {
                await this.loadPage(shown);
            } catch (e) {
                error = "Can't be displayed: " + (e.message || e);
                if (!this.isDestroyed) {
                    this.display(new ImageData(this.width, this.height));
                }
            }
            this.pageError = error;
        } while (shown !== this.pageIndex && !this.isDestroyed);
        clearTimeout(timer);
        this.isSlow = false;
        this.isLoadingPage = false;
        this.pageBar.update();
    }

    get canPlay() {
        return this.pageCount > 1 && !!this.content.getDuration;
    }

    play() {
        this.isPlaying = true;
        this.playCount = 0;
        this.shownAt = performance.now();
        if (this.content.loopCount && this.pageIndex === this.pageCount - 1) {
            this.showPage(0);
        }
        this.pageBar.update();
        this.scheduleNextPage();
    }

    pause() {
        this.isPlaying = false;
        clearTimeout(this.playTimer);
        if (this.pageBar) {
            this.pageBar.update();
        }
    }

    togglePlaying() {
        if (this.isPlaying) {
            this.pause();
        } else {
            this.play();
        }
    }

    scheduleNextPage() {
        const duration = this.content.getDuration(this.pageIndex) || DEFAULT_FRAME_DURATION;
        const dueAt = this.shownAt + duration;
        this.playTimer = setTimeout(async () => {
            const isVisible = !this.element.closest(".inactive");
            if (isVisible) {
                if (this.pageIndex === this.pageCount - 1 && ++this.playCount >= (this.content.loopCount || Infinity)) {
                    this.pause();
                    return;
                }
                await this.showPage((this.pageIndex + 1) % this.pageCount);
            }
            if (this.isPlaying) {
                // Make up for small delays, but don't rush after longer ones.
                this.shownAt = Math.max(dueAt, performance.now() - duration);
                this.scheduleNextPage();
            }
        }, dueAt - performance.now());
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

    // Returns the image as a Blob. Formats without transparency get a white background. SVG is
    // possible only for vector images.
    async toBlob(mimeType) {
        if (mimeType === "image/svg+xml") {
            return this.vectorBlob;
        }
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
        this.isDestroyed = true;
        this.pause();
        this.resizeObserver.disconnect();
        if (this.decoder && this.decoder.state !== "closed") {
            this.decoder.close();
        }
        if (this.image) {
            URL.revokeObjectURL(this.image.src);
        }
    }
}

const PAGE_BAR_ICONS = {
    play: "M4 2v12l10-6z",
    pause: "M3 2h4v12h-4zM9 2h4v12h-4z",
    first: "M2 3h2v10h-2zM13 3v10l-8-5z",
    previous: "M11 3v10l-8-5z",
    next: "M5 3v10l8-5z",
    last: "M12 3h2v10h-2zM3 3v10l8-5z"
};

// The controls for switching between the pages of an image, shown below it.
class PageBar {

    constructor(viewer) {
        this.viewer = viewer;
        this.label = viewer.content.pageLabel || "Page";
        const { pageCount } = viewer, label = this.label.toLowerCase();

        this.element = document.createElement("div");
        this.element.className = "page-bar";
        this.element.setAttribute("role", "group");
        this.element.setAttribute("aria-label", this.label + "s");

        if (viewer.canPlay) {
            this.playButton = this.addButton("play", "Play", () => viewer.togglePlaying());
        }
        this.backButtons = [
            this.addButton("first", "First " + label, () => viewer.goToPage(0)),
            this.addButton("previous", "Previous " + label, () => viewer.goToPage(viewer.pageIndex - 1))
        ];

        this.input = document.createElement("input");
        this.input.type = "text";
        this.input.inputMode = "numeric";
        this.input.style.width = (String(pageCount).length + 2) + "ch";
        this.input.setAttribute("aria-label", this.label + " number, of " + pageCount);
        this.input.addEventListener("focus", () => this.input.select());
        this.input.addEventListener("change", () => {
            const number = parseInt(this.input.value, 10);
            if (number) {
                viewer.goToPage(number - 1);
            } else {
                this.update();
            }
        });
        this.input.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                this.input.value = viewer.pageIndex + 1;
                this.input.select();
            }
            // Digits and other keys would otherwise be taken as shortcuts.
            if ((event.key.length === 1 || event.key === "Home" || event.key === "End") && !event.altKey && !event.ctrlKey && !event.metaKey) {
                event.stopPropagation();
            }
        });
        const position = document.createElement("label");
        position.append(this.label + " ", this.input, " of " + pageCount);
        this.element.append(position);

        this.forwardButtons = [
            this.addButton("next", "Next " + label, () => viewer.goToPage(viewer.pageIndex + 1)),
            this.addButton("last", "Last " + label, () => viewer.goToPage(pageCount - 1))
        ];

        this.slider = document.createElement("input");
        this.slider.type = "range";
        this.slider.min = 1;
        this.slider.max = pageCount;
        this.slider.setAttribute("aria-label", this.label);
        this.slider.addEventListener("input", () => viewer.goToPage(this.slider.value - 1));

        this.description = document.createElement("span");
        this.description.className = "page-bar-description";
        this.description.setAttribute("aria-live", "polite");
        this.element.append(this.slider, this.description);
        this.update();
    }

    addButton(icon, title, run) {
        const button = document.createElement("button");
        button.type = "button";
        this.setIcon(button, icon, title);
        button.addEventListener("click", run);
        this.element.append(button);
        return button;
    }

    setIcon(button, icon, title) {
        const namespace = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(namespace, "svg"), path = document.createElementNS(namespace, "path");
        svg.setAttribute("viewBox", "0 0 16 16");
        svg.setAttribute("aria-hidden", "true");
        path.setAttribute("d", PAGE_BAR_ICONS[icon]);
        svg.append(path);
        button.replaceChildren(svg);
        button.title = title;
        button.setAttribute("aria-label", title);
    }

    update() {
        const { viewer } = this, { pageIndex, pageCount, isPlaying } = viewer;
        this.backButtons.forEach((button) => { button.disabled = pageIndex === 0; });
        this.forwardButtons.forEach((button) => { button.disabled = pageIndex === pageCount - 1; });
        this.input.value = pageIndex + 1;
        this.slider.value = pageIndex + 1;
        this.slider.setAttribute("aria-valuetext", this.label + " " + (pageIndex + 1) + " of " + pageCount);
        this.description.textContent = this.description.title = viewer.isSlow ? "Loading…" : viewer.pageError || viewer.pageName || "";
        if (this.playButton && this.isPlaying !== !!isPlaying) {
            this.isPlaying = !!isPlaying;
            this.setIcon(this.playButton, isPlaying ? "pause" : "play", isPlaying ? "Pause" : "Play");
        }
    }
}
