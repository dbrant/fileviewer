/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Plays audio and video using the browser's own controls. Accepts these types of content:
 { type: "audio", blob: Blob, cover: Blob }    where the cover image is optional
 { type: "video", blob: Blob, soundTypes: [] }    where the types of the sound tracks are optional
 */
class MediaViewer {

    constructor() {
        this.element = document.createElement("div");
        this.element.className = "media-viewer";
        this.urls = [];
    }

    createUrl(blob) {
        const url = URL.createObjectURL(blob);
        this.urls.push(url);
        return url;
    }

    // Rejects if the browser can't play the file.
    async load(content) {
        this.player = document.createElement(content.type);
        this.player.controls = true;
        this.player.preload = "metadata";
        await new Promise((resolve, reject) => {
            this.player.onloadedmetadata = resolve;
            this.player.onerror = () => reject(new Error("The browser cannot play this file."));
            this.player.src = this.createUrl(content.blob);
        });
        if (content.type === "audio" && content.cover) {
            const cover = new Image();
            cover.alt = "Cover art";
            cover.onerror = () => cover.remove();
            cover.src = this.createUrl(content.cover);
            this.element.append(cover);
        }
        // Browsers play whatever part of a video they support, without an error for the rest.
        if (content.type === "video" && this.player.videoWidth === 0) {
            this.addNote("There is only audio. Either this video has no picture, or this browser does not support its format. See the structure for details.");
        }
        const soundTypes = content.soundTypes || [];
        if (soundTypes.length > 0 && soundTypes.every((type) => !this.player.canPlayType(type))) {
            this.addNote("There is no audio, because this browser does not support its format. See the structure for details.");
        }
        this.element.append(this.player);
    }

    addNote(text) {
        const note = document.createElement("p");
        note.className = "notice";
        note.textContent = text;
        this.element.append(note);
    }

    getStatus() {
        const status = [];
        if (this.player.videoWidth) {
            status.push(this.player.videoWidth + " × " + this.player.videoHeight);
        }
        if (Number.isFinite(this.player.duration)) {
            const seconds = Math.round(this.player.duration);
            status.push(Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0"));
        }
        return status;
    }

    destroy() {
        // Playback continues in elements that have been removed from the page.
        if (this.player) {
            this.player.onerror = null;
            this.player.removeAttribute("src");
            this.player.load();
        }
        this.urls.forEach((url) => URL.revokeObjectURL(url));
    }
}
