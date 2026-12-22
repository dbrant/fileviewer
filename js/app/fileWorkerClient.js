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

// Detects, parses, and decodes a file in a background worker (js/fileWorker.js), so that the page
// stays responsive. All functions that return a promise reject if the client is closed.
class FileWorkerClient {

    constructor() {
        // What went wrong so far while processing the file
        this.warnings = [];
        this.calls = new Map();
        this.lastId = 0;
        this.worker = new Worker("js/fileWorker.js");
        this.worker.onmessage = ({ data: { id, result, error, warnings } }) => {
            const { resolve, reject } = this.calls.get(id);
            this.calls.delete(id);
            this.warnings = warnings;
            if (error === undefined) {
                resolve(result);
            } else {
                reject(new Error(error));
            }
        };
        this.worker.onerror = (event) => this.close(event.message || "The worker could not be started.");
    }

    call(name, ...args) {
        return new Promise((resolve, reject) => {
            if (this.closedReason) {
                reject(new Error(this.closedReason));
                return;
            }
            const id = ++this.lastId;
            this.calls.set(id, { resolve, reject });
            this.worker.postMessage({ id, name, args });
        });
    }

    // Returns the format of the file, with the properties of FileFormat that aren't functions.
    // Rejects if the file can't be read.
    open(file) {
        return this.call("open", file);
    }

    /*
     Returns an object with these properties. All but the first can be null.

     format              Like the result of open(), but with any details found in the meantime.
     structure           ResultNode that describes the file. It and its links and images are
                         plain objects without methods.
     content             What to display, for one of the viewers.
     getFallbackContent  Function that returns a promise of what to display if the browser
                         doesn't support the format.
     embeddedPreview     Blob of an image that was found inside the file.
     */
    async parse() {
        const result = await this.call("parse");
        result.content = this.unpackContent(result.content);
        result.getFallbackContent = result.hasFallbackContent ? async () => this.unpackContent(await this.call("getFallbackContent")) : null;
        return result;
    }

    unpackImage(image) {
        return image && image.pixels ? new ImageData(image.pixels, image.width, image.height) : image;
    }

    // Adds the functions that content with several pages has.
    unpackContent(content) {
        if (!content) {
            return null;
        }
        if (content.imageData) {
            content.imageData = this.unpackImage(content.imageData);
        }
        if (content.pageCount) {
            const names = new Map(), durations = new Map();
            content.getPage = async (index) => {
                const { image, error, name, duration } = await this.call("getPage", index);
                names.set(index, name);
                durations.set(index, duration);
                if (error) {
                    throw new Error(error);
                }
                return this.unpackImage(image);
            };
            content.getPageName = (index) => names.get(index);
            content.getDuration = content.hasDurations ? (index) => durations.get(index) : null;
        }
        return content;
    }

    // Stops any work that is still going on.
    close(reason) {
        if (this.closedReason) {
            return;
        }
        this.closedReason = reason || "The file was closed.";
        this.worker.terminate();
        this.calls.forEach(({ reject }) => reject(new Error(this.closedReason)));
        this.calls.clear();
    }
}
