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
 Detects, parses, and decodes one file in the background. Each open file has its own worker, which
 the page uses by means of FileWorkerClient in js/app/fileWorkerClient.js.
 */

// bpgdec8.js adds its decoder to the window.
self.window = self;

importScripts("datareader.js", "formatting.js", "fileformats.js");

let workerReader, workerFormat;

// The content that was sent last. Its functions stay here.
let workerContent;

// Returns the properties of a format that aren't functions.
function describeFormat(format) {
    const { name, description, extensions, wikiTitle, archiveTitle, native, mimeType, soundTypes } = format;
    return { name, description, extensions, wikiTitle, archiveTitle, native, mimeType, soundTypes };
}

// Prepares an image for being sent. Its pixels are moved instead of copied, unless they will be
// needed again.
function packImage(image, keepPixels, transfer) {
    if (!(image instanceof ImageData)) {
        return image;
    }
    const pixels = keepPixels ? image.data.slice() : image.data;
    transfer.push(pixels.buffer);
    return { width: image.width, height: image.height, pixels };
}

function packContent(content, transfer) {
    workerContent = content;
    if (!content) {
        return null;
    }
    const result = {};
    for (const key in content) {
        if (typeof content[key] !== "function") {
            result[key] = key === "imageData" ? packImage(content[key], false, transfer) : content[key];
        }
    }
    result.hasDurations = !!content.getDuration;
    return result;
}

const loadedScripts = new Set();

function runScripts(names) {
    importScripts(...names);
    names.forEach((name) => loadedScripts.add(name));
}

// Loads the scripts of another format, for files that contain one. This waits for them, so it can
// be used while parsing.
function loadFormatScripts(formatName) {
    const { scripts } = FileFormatList.find((format) => format.name === formatName);
    runScripts(scripts.filter((name) => !loadedScripts.has(name)));
}

// Loads scripts at the same time, but runs them in order.
async function loadScripts(names) {
    if (names.length > 0) {
        // On its own, importScripts() requests each script only after it has received the previous one.
        // This puts them in the browser's cache. It doesn't matter if that fails.
        await Promise.allSettled(names.map(async (name) => (await fetch(name)).arrayBuffer()));
        runScripts(names);
    }
}

// The functions that the page can call. The results are sent to it, except for anything that is
// added to the transfer list, which is moved.
const workerFunctions = {

    // Throws an error if the file can't be read.
    open(file) {
        workerReader = new DataReader(new FileData(file));
        workerReader.bytesAt(0, 1);
        workerFormat = detectFileFormat(workerReader, file.name);
        return describeFormat(workerFormat);
    },

    async parse(transfer) {
        const reader = workerReader;
        let structure = null;
        try {
            await loadScripts(workerFormat.scripts);
            if (workerFormat.parse) {
                structure = workerFormat.parse(reader);
            }
        } catch (e) {
            reader.addWarning(e);
        }
        return {
            format: describeFormat(Object.assign(Object.create(workerFormat), reader.formatDetails)),
            structure,
            content: packContent(reader.content, transfer),
            hasFallbackContent: !!reader.fallbackContent,
            embeddedPreview: reader.embeddedPreview
        };
    },

    getFallbackContent(transfer) {
        return packContent(workerReader.fallbackContent(), transfer);
    },

    async getPage(index, transfer) {
        const content = workerContent;
        let image = null, error = "";
        try {
            image = packImage(await content.getPage(index), content.pageCount > 1, transfer);
        } catch (e) {
            error = e.message || String(e);
        }
        return {
            image,
            error,
            name: content.getPageName ? content.getPageName(index) : "",
            duration: content.getDuration ? content.getDuration(index) : 0
        };
    }
};

self.onmessage = async ({ data: { id, name, args } }) => {
    const transfer = [];
    try {
        const result = await workerFunctions[name](...args, transfer);
        self.postMessage({ id, result, warnings: workerReader.warnings }, transfer);
    } catch (e) {
        self.postMessage({ id, error: e.message || String(e), warnings: workerReader ? workerReader.warnings : [] });
    }
};
