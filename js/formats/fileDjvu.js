/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 DjVu documents, mostly scanned books. A page has a photo in the background, a mask with the shapes of its text, and
 colors for the mask, each in its own resolution.
 */

const DJVU_CHUNK_NAMES = {
    "INFO": "Page information", "DIRM": "List of files", "NAVM": "Bookmarks", "Sjbz": "Mask (shapes)", "Smmr": "Mask (fax compression)", "Djbz": "Shared shapes", "BG44": "Background (wavelets)",
    "BGjp": "Background (JPEG)", "BG2k": "Background (JPEG 2000)", "FG44": "Foreground (wavelets)", "FGjp": "Foreground (JPEG)", "FG2k": "Foreground (JPEG 2000)", "FGbz": "Foreground (palette)", "TXTa": "Text", "TXTz": "Text (compressed)",
    "ANTa": "Annotations", "ANTz": "Annotations (compressed)", "INCL": "Included file", "PM44": "Photo (color)", "BM44": "Photo (gray)", "TH44": "Thumbnail", "CIDa": "Creator"
};
const DJVU_FORM_NAMES = { "DJVM": "Document with several pages", "DJVU": "Page", "DJVI": "Shared data", "THUM": "Thumbnails", "PM44": "Color photo", "BM44": "Gray photo" };
const DJVU_FILE_TYPES = [ "Shared data", "Page", "Thumbnails", "Shared annotations" ];
const DJVU_ROTATIONS = { 5: 90, 2: 180, 6: 270 };
const DJVU_MAX_LISTED_PAGES = 1000, DJVU_MAX_TEXT = 1 << 20;

function parseDjvu(reader) {
    const results = new ResultNode("DjVu structure");
    try {
        new DjvuDocument(reader).parse(results);
    } catch (e) {
        reader.addWarning("Error while reading DjVu: " + e);
    }
    return results;
}

class DjvuDocument {

    constructor(reader) {
        this.reader = reader;
        this.pages = [];
        // Files that pages refer to, by their name, and the names by position
        this.shared = new Map();
        this.names = new Map();
        this.titles = new Map();
    }

    parse(results) {
        const { reader } = this, form = this.readChunks(4, reader.length())[0];
        if (form.type === "DJVM") {
            results.add("Type", DJVU_FORM_NAMES.DJVM);
            const chunks = this.readChunks(form.start + 4, form.end), directory = chunks.find((chunk) => chunk.id === "DIRM"), bookmarks = chunks.find((chunk) => chunk.id === "NAVM");
            if (directory) {
                this.addDirectory(results, directory);
            }
            if (bookmarks) {
                this.addBookmarks(results, bookmarks);
            }
            const files = chunks.filter((chunk) => chunk.id === "FORM"), node = results.add("Files", files.length);
            files.forEach((file, i) => {
                const name = this.names.get(file.position);
                if (file.type === "DJVI" && name) {
                    this.shared.set(name, file);
                }
                if (file.type === "DJVU") {
                    this.pages.push(file);
                }
                if (i < DJVU_MAX_LISTED_PAGES) {
                    const isPage = file.type === "DJVU", child = node.add(isPage ? "Page " + this.pages.length : DJVU_FORM_NAMES[file.type] || file.type, (this.titles.get(file.position) || name || "") + " (" + (file.end - file.start) + " bytes)");
                    // The text would make the tree too large for whole books.
                    this.addChunks(child, file, files.length <= 100);
                } else if (i === DJVU_MAX_LISTED_PAGES) {
                    node.add("…", (files.length - i) + " more");
                }
            });
        } else {
            results.add("Type", DJVU_FORM_NAMES[form.type] || form.type);
            this.pages.push(form);
            this.addChunks(results, form, true);
        }

        const { pages } = this;
        if (pages.length === 1) {
            try {
                reader.setContent({ type: "bitmap", imageData: this.renderPage(pages[0]) });
            } catch (e) {
                reader.addWarning("The page can't be shown: " + e.message);
            }
        } else if (pages.length > 1) {
            reader.setContent({ type: "bitmap", pageCount: pages.length, getPage: (i) => this.renderPage(pages[i]) });
        } else {
            reader.addWarning("The document has no pages. They might be in separate files.");
        }
    }

    readChunks(position, end) {
        const { reader } = this, chunks = [];
        while (position + 8 <= end && chunks.length < 100000) {
            const id = reader.getAsciiStringAt(position, 4), size = reader.uintBeAt(position + 4), start = position + 8;
            if (!/^[A-Za-z0-9 ]{4}$/.test(id)) {
                break;
            }
            if (start + size > end) {
                this.reader.addWarning("The file is truncated.");
            }
            chunks.push({ id, type: id === "FORM" ? reader.getAsciiStringAt(start, 4) : "", position, start, end: Math.min(end, start + size) });
            position = start + size + (size & 1);
        }
        return chunks;
    }

    getBytes({ id, start, end }) {
        const bytes = this.reader.bytesAt(start, end - start);
        return id.endsWith("z") && id !== "Sjbz" && id !== "Djbz" && id !== "FGbz" ? djvuUnpack(bytes) : bytes;
    }

    addDirectory(results, { start, end }) {
        const { reader } = this, version = reader.byteAt(start), isBundled = (version & 0x80) !== 0, count = reader.ushortBeAt(start + 1), offsets = start + 3, table = offsets + (isBundled ? count * 4 : 0);
        results.add("Version", version & 0x7F);
        results.add("Pages are", isBundled ? "in this file" : "in separate files");
        const data = new DataReader(djvuUnpack(reader.bytesAt(table, end - table)));
        const readText = (position) => {
            const next = data.indexOf([ 0 ], position);
            return data.getStringAt(position, next - position, "utf-8");
        };
        let position = count * 4;
        const byteLength = (text) => new TextEncoder().encode(text).length + 1, list = isBundled ? null : results.add("Files", count);
        for (let i = 0; i < count; i++) {
            const flags = data.byteAt(count * 3 + i), id = readText(position);
            position += byteLength(id);
            let name = "", title = "";
            if (flags & 0x80) {
                name = readText(position);
                position += byteLength(name);
            }
            if (flags & 0x40) {
                title = readText(position);
                position += byteLength(title);
            }
            if (isBundled) {
                this.names.set(reader.uintBeAt(offsets + i * 4), id);
                this.titles.set(reader.uintBeAt(offsets + i * 4), title || name || id);
            } else if (i < DJVU_MAX_LISTED_PAGES) {
                list.add(title || name || id, describeEnum(flags & 0x3F, DJVU_FILE_TYPES));
            }
        }
    }

    addBookmarks(results, chunk) {
        const data = new DataReader(djvuUnpack(this.reader.bytesAt(chunk.start, chunk.end - chunk.start))), count = data.ushortBeAt(0), node = results.add("Bookmarks", count);
        let position = 2;
        const readText = () => {
            const length = data.uintBeAt(position - 1) & 0xFFFFFF, text = data.getStringAt(position + 3, length, "utf-8");
            position += 3 + length;
            return text;
        };
        const addItems = (parent, itemCount, depth) => {
            for (let i = 0; i < itemCount && position < data.length(); i++) {
                const childCount = data.byteAt(position++), title = readText(), target = readText(), child = parent.add(title, target);
                if (depth < 32) {
                    addItems(child, childCount, depth + 1);
                }
            }
        };
        addItems(node, count, 0);
    }

    addChunks(node, form, hasText) {
        const { reader } = this, chunks = form.id === "FORM" ? this.readChunks(form.start + 4, form.end) : [];
        chunks.forEach((chunk) => {
            const { id, start, end } = chunk, child = node.add(id + (DJVU_CHUNK_NAMES[id] ? " (" + DJVU_CHUNK_NAMES[id] + ")" : ""), (end - start) + " bytes");
            try {
                if (id === "INFO") {
                    const rotation = DJVU_ROTATIONS[reader.byteAt(start + 9) & 7];
                    child.add("Size", reader.ushortBeAt(start) + " × " + reader.ushortBeAt(start + 2));
                    child.add("Version", reader.byteAt(start + 5) + "." + reader.byteAt(start + 4));
                    child.add("Resolution", reader.ushortLeAt(start + 6) + " dpi");
                    child.add("Gamma", formatNumber(reader.byteAt(start + 8) / 10));
                    child.add("Rotation", rotation ? rotation + "°" : "None");
                } else if (id === "INCL") {
                    child.value = reader.getStringAt(start, end - start, "utf-8");
                } else if (id === "CIDa") {
                    child.value = decodeText(reader.bytesAt(start, end - start)).replace(/\0+$/, "").trim();
                } else if ((id === "TXTa" || id === "TXTz") && hasText) {
                    child.add("Text", this.getText(chunk));
                } else if ((id === "ANTa" || id === "ANTz") && hasText) {
                    child.add("Text", decodeString(this.getBytes(chunk), "utf-8").substring(0, DJVU_MAX_TEXT));
                } else if (/^(BG44|FG44|TH44|PM44|BM44)$/.test(id)) {
                    if (reader.byteAt(start) === 0) {
                        child.add("Size", reader.ushortBeAt(start + 4) + " × " + reader.ushortBeAt(start + 6));
                    }
                    child.add("Number", reader.byteAt(start) + 1);
                    child.add("Slices", reader.byteAt(start + 1));
                } else if (id === "FGbz") {
                    child.add("Colors", reader.ushortBeAt(start + 1));
                }
            } catch (e) {
                reader.addWarning("The " + id + " chunk is damaged: " + e.message);
            }
        });
    }

    getText(chunk) {
        const bytes = this.getBytes(chunk), length = bytes[0] << 16 | bytes[1] << 8 | bytes[2];
        // Control characters separate columns and paragraphs.
        return decodeString(bytes.subarray(3, 3 + length), "utf-8").replace(/[\x0B\x1D\x1F]/g, "\n").substring(0, DJVU_MAX_TEXT).trim();
    }

    renderPage(page) {
        const { reader } = this, chunks = this.readChunks(page.start + 4, page.end), info = chunks.find((chunk) => chunk.id === "INFO");
        // The chunks of included files belong to the page as well.
        chunks.filter((chunk) => chunk.id === "INCL").forEach(({ start, end }) => {
            const file = this.shared.get(reader.getStringAt(start, end - start, "utf-8").trim());
            if (file) {
                chunks.push(...this.readChunks(file.start + 4, file.end));
            }
        });
        const find = (id) => chunks.find((chunk) => chunk.id === id), hasNoSupport = chunks.find((chunk) => /^(Smmr|BGjp|FGjp|BG2k|FG2k)$/.test(chunk.id));
        if (hasNoSupport) {
            reader.addWarning("The " + hasNoSupport.id + " chunk has a type of compression that isn't supported.");
        }
        const background = this.decodeWavelets(chunks.filter((chunk) => /^(BG44|PM44|BM44)$/.test(chunk.id))), foreground = this.decodeWavelets(chunks.filter((chunk) => chunk.id === "FG44"));
        let width = info ? reader.ushortBeAt(info.start) : background ? background.width : 0, height = info ? reader.ushortBeAt(info.start + 2) : background ? background.height : 0;
        if (width === 0 || height === 0 || width * height > 1 << 28) {
            throw new Error("The size of the page is invalid.");
        }
        const imageData = new ImageData(width, height);
        if (background) {
            this.drawBackground(imageData, background);
        } else {
            imageData.data.fill(255);
        }

        const mask = find("Sjbz");
        if (mask) {
            const dictionary = find("Djbz"), read = (chunk, parent) => new DjvuShapes(reader.bytesAt(chunk.start, chunk.end - chunk.start), parent);
            const shapes = read(mask, dictionary ? read(dictionary, null) : null), palette = find("FGbz");
            this.drawShapes(imageData, shapes, foreground, palette ? this.readPalette(palette) : null);
        }
        return this.rotate(imageData, info ? DJVU_ROTATIONS[reader.byteAt(info.start + 9) & 7] : 0);
    }

    decodeWavelets(chunks) {
        if (chunks.length === 0) {
            return null;
        }
        const photo = new DjvuWavelets();
        for (const { start, end } of chunks) {
            try {
                photo.addChunk(this.reader.bytesAt(start, end - start));
            } catch (e) {
                if (!photo.planes) {
                    throw e;
                }
                this.reader.addWarning("A photo is incomplete: " + e.message);
                break;
            }
        }
        return { width: photo.width, height: photo.height, colors: photo.render() };
    }

    // The photo is smaller than the page by a whole factor. Its rows go from bottom to top.
    drawBackground({ width, height, data }, photo) {
        const { colors } = photo, factor = Math.max(1, Math.round(width / photo.width)), photoWidth = photo.width;
        if (factor === 1) {
            for (let y = 0, to = 0; y < height; y++) {
                let from = Math.max(0, Math.min(height, photo.height) - 1 - y) * photoWidth * 3;
                for (let x = 0; x < width; x++, to += 4) {
                    data[to] = colors[from];
                    data[to + 1] = colors[from + 1];
                    data[to + 2] = colors[from + 2];
                    data[to + 3] = 255;
                    from += x < photoWidth - 1 ? 3 : 0;
                }
            }
            return;
        }
        // Interpolate between the centers of the pixels.
        const columns = new Int32Array(width), weights = new Float32Array(width);
        for (let x = 0; x < width; x++) {
            const place = Math.max(0, Math.min(photoWidth - 1, (x + 0.5) / factor - 0.5));
            columns[x] = Math.min(Math.max(0, photoWidth - 2), Math.floor(place));
            weights[x] = photoWidth > 1 ? place - columns[x] : 0;
        }
        const next = photoWidth > 1 ? 3 : 0;
        for (let y = 0, to = 0; y < height; y++) {
            const place = Math.max(0, Math.min(photo.height - 1, (height - 1 - y + 0.5) / factor - 0.5)), row = Math.floor(place), weight = place - row, first = row * photoWidth * 3, second = Math.min(photo.height - 1, row + 1) * photoWidth * 3;
            for (let x = 0; x < width; x++, to += 4) {
                const a = first + columns[x] * 3, b = second + columns[x] * 3, across = weights[x];
                for (let i = 0; i < 3; i++) {
                    const upper = colors[a + i] + (colors[a + i + next] - colors[a + i]) * across, lower = colors[b + i] + (colors[b + i + next] - colors[b + i]) * across;
                    data[to + i] = upper + (lower - upper) * weight;
                }
                data[to + 3] = 255;
            }
        }
    }

    drawShapes({ width, height, data }, { items }, foreground, palette) {
        const factor = foreground ? Math.max(1, Math.round(width / foreground.width)) : 1;
        items.forEach(({ shape, left, bottom }, index) => {
            const color = palette ? palette.colors[palette.indexes[index] || 0] : null, top = height - bottom - shape.height;
            for (let row = 0; row < shape.height; row++) {
                const y = top + row;
                if (y < 0 || y >= height) {
                    continue;
                }
                const line = foreground ? Math.min(foreground.height - 1, Math.floor((height - 1 - y) / factor)) * foreground.width : 0;
                for (let column = 0, p = (row + 2) * shape.stride + 2; column < shape.width; column++, p++) {
                    const x = left + column;
                    if (shape.pixels[p] === 0 || x < 0 || x >= width) {
                        continue;
                    }
                    const to = (y * width + x) * 4;
                    if (color) {
                        data[to] = color[0];
                        data[to + 1] = color[1];
                        data[to + 2] = color[2];
                    } else if (foreground) {
                        const from = (line + Math.min(foreground.width - 1, Math.floor(x / factor))) * 3;
                        data[to] = foreground.colors[from];
                        data[to + 1] = foreground.colors[from + 1];
                        data[to + 2] = foreground.colors[from + 2];
                    } else {
                        data[to] = data[to + 1] = data[to + 2] = 0;
                    }
                }
            }
        });
    }

    // Colors, and the number of the color for each shape that's drawn
    readPalette({ start, end }) {
        const { reader } = this, count = reader.ushortBeAt(start + 1), table = start + 3 + count * 3;
        const colors = Array.from({ length: count }, (_, i) => [ 2, 1, 0 ].map((k) => reader.byteAt(start + 3 + i * 3 + k))), indexes = [];
        if (reader.byteAt(start) & 0x80) {
            const length = reader.uintBeAt(table - 1) & 0xFFFFFF, data = djvuUnpack(reader.bytesAt(table + 3, end - table - 3));
            for (let i = 0; i < length && i * 2 + 1 < data.length; i++) {
                indexes.push(data[i * 2] << 8 | data[i * 2 + 1]);
            }
        }
        return { colors: colors.length > 0 ? colors : [ [ 0, 0, 0 ] ], indexes: indexes.map((index) => Math.min(index, colors.length - 1)) };
    }

    rotate(image, angle) {
        if (!angle) {
            return image;
        }
        const { width, height } = image, isTurned = angle !== 180, result = new ImageData(isTurned ? height : width, isTurned ? width : height), from = new Uint32Array(image.data.buffer), to = new Uint32Array(result.data.buffer);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const column = angle === 180 ? width - 1 - x : angle === 90 ? height - 1 - y : y, row = angle === 180 ? height - 1 - y : angle === 90 ? x : width - 1 - x;
                to[row * result.width + column] = from[y * width + x];
            }
        }
        return result;
    }
}
