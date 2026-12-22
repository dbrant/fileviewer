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
 Plays audio and video using the browser's own controls. Accepts these types of content:
 { type: "audio", blob: Blob, cover: Blob }    where the cover image is optional
 { type: "video", blob: Blob }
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
            this.player.onerror = () => reject(new Error("The browser can't play this file."));
            this.player.src = this.createUrl(content.blob);
        });
        if (content.type === "audio" && content.cover) {
            const cover = new Image();
            cover.alt = "Cover art";
            cover.onerror = () => cover.remove();
            cover.src = this.createUrl(content.cover);
            this.element.append(cover);
        }
        this.element.append(this.player);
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
