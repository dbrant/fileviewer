/*
 Copyright (c) 2016 Dmitry Brant.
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

// Names of the raw formats of camera makers. They have no signature that sets them apart from
// other TIFF files.
const TIFF_RAW_FORMATS = [
    { make: /^nikon/i, name: "NEF", description: "Nikon raw image." },
    { make: /^sony/i, name: "ARW", description: "Sony raw image." },
    { make: /^(pentax|ricoh)/i, name: "PEF", description: "Pentax raw image." },
    { make: /^samsung/i, name: "SRW", description: "Samsung raw image." },
    { make: /kodak/i, name: "KDC", description: "Kodak raw image." },
    { make: /^leaf/i, name: "MOS", description: "Leaf raw image." },
    { make: /^hasselblad/i, name: "3FR", description: "Hasselblad raw image." },
    { make: /^epson/i, name: "ERF", description: "Epson raw image." },
    { make: /^mamiya/i, name: "MEF", description: "Mamiya raw image." },
    { make: /^phase one/i, name: "IIQ", description: "Phase One raw image." },
    { make: /^canon/i, name: "CR2", description: "Canon raw image." },
    { make: /^olympus/i, name: "ORF", description: "Olympus raw image." },
    { make: /^(panasonic|leica)/i, name: "RW2", description: "Panasonic raw image." }
];

function parseTiff(reader) {
    const results = new ResultNode("TIFF structure");
    try {
        const { tiff, directories, preview } = addTiffStructure(results, reader, 0);
        const isRaw = tiffIsCameraRaw(tiff, directories);
        if (isRaw && tiff.magic === 42) {
            const make = tiff.getText(directories[0].entries.get(271));
            const format = directories[0].entries.has(50706) ? { name: "DNG", description: "Digital Negative raw image." }
                : TIFF_RAW_FORMATS.find((item) => item.make.test(make)) || { name: "RAW", description: "Camera raw image." };
            reader.setFormatDetails({ name: format.name, description: format.description, wikiTitle: "Raw image format", native: null });
        }
        if (preview) {
            reader.setEmbeddedPreview(preview);
        }
        const pages = isRaw && preview ? [] : tiffFindPages(tiff, directories, !!preview);
        if (pages.length > 0) {
            reader.setContent({
                type: "bitmap",
                pageCount: pages.length,
                getPage: (i) => new TiffImage(tiff, pages[i]).decode(),
                getPageName: (i) => tiff.getText(pages[i].entries.get(285))
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading TIFF: " + e);
    }
    return results;
}

// Tells whether a file is from a camera, with data from its sensor instead of an actual image.
function tiffIsCameraRaw(tiff, directories) {
    if (directories.length === 0) {
        return false;
    }
    const first = directories[0];
    // The variants for raw images have different numbers after the byte order.
    if ((tiff.magic !== 42 && tiff.magic !== 43) || tiff.reader.matches(8, "CR")
        // Tags of Leaf, Kodak, and DNG files
        || [ 34310, 65024, 50706, 50740 ].some((tag) => first.entries.has(tag))) {
        return true;
    }
    // Some of Sony's files present the data as an image with an unusual number of bits.
    const bits = tiff.getNumbers(first.entries.get(258), 10);
    if (first.entries.has(271) && bits.length > 0 && bits.every((b) => b >= 10 && b <= 14)) {
        return true;
    }
    const hasSensorData = (list) => list.some((directory) => tiff.isSensorData(directory) || hasSensorData(directory.children || []));
    return hasSensorData(directories);
}

// Finds the images that are worth displaying. Reduced-size versions of other images are left
// out, unless there is nothing else.
function tiffFindPages(tiff, directories, hasPreview) {
    const all = [];
    const addAll = (list) => list.forEach((directory) => {
        all.push(directory);
        addAll(directory.children || []);
    });
    addAll(directories);

    const images = all.filter((directory) => {
        const photometric = tiff.getNumber(directory, 262, 1);
        return tiff.getNumber(directory, 256, 0) > 0 && tiff.getNumber(directory, 257, 0) > 0
            && (directory.entries.has(273) || directory.entries.has(324) || directory.entries.has(513))
            // Camera raw images need much more processing before they can be displayed.
            && photometric < 32803;
    });
    const fullSize = images.filter((directory) => (tiff.getNumber(directory, 254, 0) & 5) === 0 && tiff.getNumber(directory, 255, 1) !== 2);
    if (fullSize.length > 0) {
        return fullSize;
    }
    return hasPreview ? [] : images;
}

/*
 Decodes one image of a TIFF file.

 The image is divided into chunks (strips or tiles) that are compressed separately. They are
 decompressed into planes, which hold the packed samples of either all channels, or one each.
 Each row of samples is then unpacked, and converted to RGB.
 */
class TiffImage {

    constructor(tiff, directory) {
        this.tiff = tiff;
        this.directory = directory;
        this.littleEndian = tiff.littleEndian;
    }

    has(tag) {
        return this.directory.entries.has(tag);
    }

    getNumber(tag, defaultValue) {
        return this.tiff.getNumber(this.directory, tag, defaultValue);
    }

    getNumbers(tag) {
        return this.tiff.getNumbers(this.directory.entries.get(tag));
    }

    decode() {
        this.readLayout();
        this.decodeChunks();
        return tiffReorient(this.toImageData(), this.getNumber(274, 1));
    }

    readLayout() {
        this.width = this.getNumber(256, 0);
        this.height = this.getNumber(257, 0);
        if (this.width < 1 || this.height < 1 || this.width * this.height > 0x1FFFFFFF) {
            throw new Error("The TIFF image has invalid dimensions.");
        }
        this.samplesPerPixel = this.getNumber(277, 1);
        if (this.samplesPerPixel < 1 || this.samplesPerPixel > 64) {
            throw new Error("Invalid number of samples per pixel in TIFF image: " + this.samplesPerPixel);
        }
        const bits = this.getNumbers(258);
        this.bits = Array.from({ length: this.samplesPerPixel }, (_, i) => bits.length === 0 ? 1 : bits[Math.min(i, bits.length - 1)]);

        this.compression = this.getNumber(259, 1);
        this.isJpeg = this.compression === 6 || this.compression === 7;
        this.isJpeg2000 = [ 34712, 33003, 33005 ].includes(this.compression);
        this.isFax = [ 2, 3, 4, 32771 ].includes(this.compression);
        this.photometric = this.getNumber(262, this.isFax ? 0 : this.has(320) ? 3 : this.samplesPerPixel >= 3 ? 2 : 1);
        this.isPlanar = this.samplesPerPixel > 1 && this.getNumber(284, 1) === 2;
        this.predictor = this.getNumber(317, 1);
        this.lsbFirst = this.getNumber(266, 1) === 2;
        this.sampleFormat = this.getNumber(339, 1);
        if (this.sampleFormat === 4) {
            this.sampleFormat = 1;
        }
        const isValidDepth = (b) => this.sampleFormat === 3 ? [ 16, 24, 32, 64 ].includes(b) : b >= 1 && b <= 32;
        if (this.sampleFormat > 3 || !this.bits.every(isValidDepth)) {
            throw new Error("Unsupported TIFF sample format: " + this.bits.join(", ") + " bits, format " + this.sampleFormat);
        }

        // Uncompressed YCbCr is stored in units of several Y samples, followed by Cb and Cr.
        this.subH = this.subV = 1;
        if (this.photometric === 6 && !this.isJpeg && !this.isJpeg2000 && !this.isPlanar) {
            const subsampling = this.getNumbers(530);
            this.subH = subsampling[0] || 2;
            this.subV = subsampling[1] || 2;
            if (![ 1, 2, 4 ].includes(this.subH) || ![ 1, 2, 4 ].includes(this.subV)
                || (this.subH * this.subV > 1 && (this.samplesPerPixel !== 3 || this.bits[0] !== 8))) {
                throw new Error("Unsupported YCbCr subsampling in TIFF image.");
            }
        }

        this.isTiled = this.has(322) && this.has(323);
        this.chunkWidth = this.isTiled ? this.getNumber(322, 0) : this.width;
        this.chunkHeight = this.isTiled ? this.getNumber(323, 0) : Math.min(this.getNumber(278, this.height) || this.height, this.height);
        if (this.chunkWidth < 1 || this.chunkHeight < 1 || this.chunkWidth * this.chunkHeight > 0x1FFFFFFF) {
            throw new Error("The TIFF image has invalid dimensions.");
        }
        this.chunksAcross = Math.ceil(this.width / this.chunkWidth);
        this.chunksDown = Math.ceil(this.height / this.chunkHeight);
        const firstOf = (tags) => this.getNumbers(tags.find((tag) => this.has(tag)));
        this.chunkOffsets = firstOf(this.isTiled ? [ 324, 273 ] : [ 273, 324 ]);
        this.chunkSizes = firstOf(this.isTiled ? [ 325, 279 ] : [ 279, 325 ]);

        // The planes, and where each sample is within them
        const planeCount = this.isPlanar ? this.samplesPerPixel : 1;
        this.planeBits = new Array(planeCount).fill(0);
        this.sampleOffsets = this.bits.map((b, i) => {
            const plane = this.isPlanar ? i : 0;
            this.planeBits[plane] += b;
            return this.planeBits[plane] - b;
        });
        this.planeRowBytes = this.planeBits.map((b) => Math.ceil(this.width * b / 8));
        if (this.isJpeg || this.isJpeg2000) {
            // These codecs produce samples that are already unpacked.
            this.samples = new Int32Array(this.width * this.height * this.samplesPerPixel);
        } else {
            this.planes = this.planeRowBytes.map((rowBytes) => new Uint8Array(rowBytes * this.height));
        }
    }

    // Returns the size of a chunk. If the file doesn't say, the chunk extends to the start of
    // the next one, or the end of the file.
    getChunkSize(index) {
        const start = this.chunkOffsets[index];
        const available = this.tiff.reader.length() - this.tiff.origin - start;
        if (this.chunkSizes[index] > 0) {
            return Math.min(this.chunkSizes[index], available);
        }
        return this.chunkOffsets.reduce((size, offset) => offset > start ? Math.min(size, offset - start) : size, available);
    }

    decodeChunks() {
        if (this.compression === 6 && this.decodeOldJpeg()) {
            return;
        }
        const chunksPerPlane = this.chunksAcross * this.chunksDown;
        const count = Math.min(this.chunkOffsets.length, chunksPerPlane * this.planeBits.length);
        let decoded = 0, firstError = null;
        for (let i = 0; i < count; i++) {
            const offset = this.chunkOffsets[i], size = this.getChunkSize(i);
            // Sparse files leave out empty chunks.
            if (offset <= 0 || size <= 0) {
                continue;
            }
            const plane = Math.floor(i / chunksPerPlane), chunk = i % chunksPerPlane;
            const x = (chunk % this.chunksAcross) * this.chunkWidth, y = Math.floor(chunk / this.chunksAcross) * this.chunkHeight;
            try {
                this.decodeChunk(this.tiff.reader.bytesAt(this.tiff.origin + offset, size), plane, x, y);
                decoded++;
            } catch (e) {
                firstError = firstError || e;
            }
        }
        if (decoded === 0) {
            throw firstError || new Error("The TIFF image has no data.");
        }
        if (firstError) {
            this.tiff.reader.addWarning("Part of the TIFF image is damaged: " + firstError);
        }
    }

    decodeChunk(input, plane, x, y) {
        // Tiles are always stored whole, even if they extend past the edge of the image. The
        // last strip has only as many rows as are left.
        const width = this.chunkWidth;
        const rows = this.isTiled ? this.chunkHeight : Math.min(this.chunkHeight, this.height - y);
        if (this.isJpeg) {
            const tables = this.compression === 7 ? this.tiff.getBytes(this.directory.entries.get(347)) : null;
            this.placeSamples(jpegDecode(jpegAddTables(tables, input), false), plane, x, y);
            return;
        }
        if (this.isJpeg2000) {
            this.placeSamples(jpeg2000Decode(input), plane, x, y);
            return;
        }

        const rowBytes = Math.ceil(width * this.planeBits[plane] / 8);
        if (this.isFax) {
            this.placeRows(this.decodeFax(input, width, rows, rowBytes), plane, x, y, rows, rowBytes);
            return;
        }

        const { subH, subV } = this;
        const hasUnits = subH * subV > 1;
        const unitsAcross = Math.ceil(width / subH), unitsDown = Math.ceil(rows / subV);
        const size = hasUnits ? unitsAcross * unitsDown * (subH * subV + 2) : rowBytes * rows;
        let data = this.decompress(this.lsbFirst ? input.map(tiffReverseBits) : input, size);
        const samples = this.isPlanar ? 1 : this.samplesPerPixel;
        if (this.predictor === 2) {
            tiffUndoHorizontalPredictor(data, hasUnits ? 1 : rows, hasUnits ? size : rowBytes, samples, this.bits[plane], this.littleEndian);
        } else if (this.predictor === 3) {
            tiffUndoFloatPredictor(data, rows, rowBytes, samples, this.bits[plane], width, this.littleEndian);
        }
        if (hasUnits) {
            data = this.expandUnits(data, width, rows, unitsAcross);
        }
        this.placeRows(data, plane, x, y, rows, rowBytes);
    }

    // Returns an array of the given size, with zeros in place of missing data.
    decompress(input, size) {
        const output = new Uint8Array(size);
        switch (this.compression) {
            case 1:
                output.set(input.subarray(0, size));
                return output;
            case 5:
                tiffDecompressLzw(input, output);
                return output;
            case 8:
            case 32946:
                return inflate(input, { size }).data;
            case 32773:
                unpackBits(input, 0, input.length, output, 0, size);
                return output;
        }
        throw new Error("Unsupported TIFF compression: " + describeEnum(this.compression, TIFF_COMPRESSION_NAMES));
    }

    decodeFax(input, width, rows, rowBytes) {
        if (this.samplesPerPixel !== 1 || this.bits[0] !== 1) {
            throw new Error("Unsupported format of fax-compressed TIFF image.");
        }
        const pixels = ccittDecode(input, width, rows, {
            scheme: { 2: "MH", 3: "G3", 4: "G4", 32771: "MH" }[this.compression],
            alignment: this.compression === 32771 ? 16 : 8,
            twoDimensional: (this.getNumber(292, 0) & 1) !== 0,
            lsbFirst: this.lsbFirst
        });
        const result = new Uint8Array(rowBytes * rows);
        for (let y = 0, i = 0; y < rows; y++) {
            for (let x = 0; x < width; x++, i++) {
                if (pixels[i]) {
                    result[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
                }
            }
        }
        return result;
    }

    // Expands units of subsampled YCbCr into three samples for each pixel.
    expandUnits(units, width, rows, unitsAcross) {
        const { subH, subV } = this;
        const result = new Uint8Array(width * rows * 3);
        const lumaCount = subH * subV;
        for (let y = 0; y < rows; y++) {
            for (let x = 0, p = y * width * 3; x < width; x++, p += 3) {
                const unit = (Math.floor(y / subV) * unitsAcross + Math.floor(x / subH)) * (lumaCount + 2);
                result[p] = units[unit + (y % subV) * subH + x % subH];
                result[p + 1] = units[unit + lumaCount];
                result[p + 2] = units[unit + lumaCount + 1];
            }
        }
        return result;
    }

    // Copies decompressed rows into a plane.
    placeRows(data, plane, x, y, rows, rowBytes) {
        const target = this.planes[plane], targetRowBytes = this.planeRowBytes[plane], bits = this.planeBits[plane];
        const columns = Math.min(this.chunkWidth, this.width - x);
        const startBit = x * bits;
        for (let row = 0; row < Math.min(rows, this.height - y); row++) {
            const source = row * rowBytes, targetRow = (y + row) * targetRowBytes;
            if (startBit % 8 === 0) {
                const count = Math.min(rowBytes, Math.ceil(columns * bits / 8));
                target.set(data.subarray(source, source + count), targetRow + startBit / 8);
                continue;
            }
            for (let i = 0; i < columns * bits; i++) {
                const bit = startBit + i;
                if (data[source + (i >> 3)] & (0x80 >> (i & 7))) {
                    target[targetRow + (bit >> 3)] |= 0x80 >> (bit & 7);
                }
            }
        }
    }

    // Copies the samples from a JPEG or JPEG 2000 chunk.
    placeSamples(image, plane, x, y) {
        const count = this.isPlanar ? 1 : this.samplesPerPixel;
        if (image.components !== count) {
            throw new Error("A TIFF chunk has the wrong number of samples.");
        }
        if (this.photometric === 6 && count === 3 && !image.colorConverted) {
            // JPEG takes care of the subsampling, but not of the color conversion.
            jpegConvertYccToRgb(image.samples, image.precision, 3);
            image.colorConverted = true;
        }
        this.colorConverted = this.colorConverted || image.colorConverted;
        const columns = Math.min(image.width, this.chunkWidth, this.width - x);
        const rows = Math.min(image.height, this.chunkHeight, this.height - y);
        const step = this.samplesPerPixel;
        for (let row = 0; row < rows; row++) {
            let source = row * image.width * count, target = ((y + row) * this.width + x) * step + plane;
            for (let column = 0; column < columns; column++, source += count, target += step) {
                for (let i = 0; i < count; i++) {
                    this.samples[target + i] = image.samples[source + i];
                }
            }
        }
    }

    // Decodes the original kind of JPEG compression, which was never well specified. Returns
    // false if the chunks are complete JPEG streams, which is one of the variants.
    decodeOldJpeg() {
        const { reader, origin } = this.tiff;
        const offset = this.getNumber(513, 0), length = this.getNumber(514, 0) || undefined;
        const stream = offset > 0 ? reader.bytesAt(origin + offset, length) : null;
        this.chunkHeight = this.isTiled ? this.chunkHeight : Math.min(this.chunkHeight, this.height);
        if (stream && stream[0] === 0xFF && stream[1] === 0xD8) {
            try {
                // A single stream for the whole image
                const image = jpegDecode(stream, false);
                [ this.chunkWidth, this.chunkHeight ] = [ this.width, this.height ];
                this.placeSamples(image, 0, 0, 0);
                return true;
            } catch (e) {
                console.log("The JPEG stream of the TIFF image isn't complete: " + e);
            }
        }
        const first = this.chunkOffsets[0] > 0 ? reader.bytesAt(origin + this.chunkOffsets[0], 2) : [];
        if (first[0] === 0xFF && first[1] === 0xD8) {
            return false;
        }

        // The tables are in fields of their own, and the chunks have only the coded data.
        const tableOffsets = [ 519, 520, 521 ].map((tag) => this.getNumbers(tag));
        if (tableOffsets.some((list) => list.length === 0)) {
            throw new Error("Unsupported variant of old-style JPEG compression in TIFF image.");
        }
        const word = (n) => [ n >> 8, n & 0xFF ];
        const tables = [ 0xFF, 0xD8 ];
        const count = this.samplesPerPixel;
        const subsampling = this.photometric === 6 ? this.getNumbers(530) : [ 1, 1 ];
        const sampling = ((subsampling[0] || 2) << 4) | (subsampling[1] || 2);
        for (let i = 0; i < count; i++) {
            const quant = reader.bytesAt(origin + tableOffsets[0][Math.min(i, tableOffsets[0].length - 1)], 64);
            tables.push(0xFF, 0xDB, ...word(67), i, ...quant);
            for (let type = 0; type < 2; type++) {
                const list = tableOffsets[type + 1];
                const start = origin + list[Math.min(i, list.length - 1)];
                const size = 16 + reader.bytesAt(start, 16).reduce((sum, n) => sum + n, 0);
                tables.push(0xFF, 0xC4, ...word(size + 3), (type << 4) | i, ...reader.bytesAt(start, size));
            }
        }
        const restartInterval = this.getNumber(515, 0);
        if (restartInterval > 0) {
            tables.push(0xFF, 0xDD, 0, 4, ...word(restartInterval));
        }
        for (let i = 0; i < this.chunkOffsets.length; i++) {
            const y = Math.floor(i / this.chunksAcross) * this.chunkHeight;
            const rows = this.isTiled ? this.chunkHeight : Math.min(this.chunkHeight, this.height - y);
            const header = tables.concat(0xFF, 0xC0, word(8 + count * 3), 8, word(rows), word(this.chunkWidth), count);
            const scan = [ 0xFF, 0xDA, ...word(6 + count * 2), count ];
            for (let k = 0; k < count; k++) {
                header.push(k + 1, k === 0 && count > 1 ? sampling : 0x11, k);
                scan.push(k + 1, (k << 4) | k);
            }
            header.push(...scan, 0, 63, 0);
            const data = reader.bytesAt(origin + this.chunkOffsets[i], this.getChunkSize(i));
            const complete = new Uint8Array(header.length + data.length);
            complete.set(header);
            complete.set(data, header.length);
            this.placeSamples(jpegDecode(complete, false), 0, (i % this.chunksAcross) * this.chunkWidth, y);
        }
        return true;
    }

    // Unpacks a row of one sample into an array of raw values.
    readRow(y, sample, output) {
        const { width } = this;
        if (this.samples) {
            for (let x = 0, i = y * width * this.samplesPerPixel + sample; x < width; x++, i += this.samplesPerPixel) {
                output[x] = this.samples[i];
            }
            return;
        }
        const plane = this.isPlanar ? sample : 0;
        const data = this.planes[plane], bits = this.bits[sample], step = this.planeBits[plane];
        const start = y * this.planeRowBytes[plane];
        const offset = this.sampleOffsets[sample];
        if (bits % 8 !== 0 || step % 8 !== 0 || offset % 8 !== 0) {
            for (let x = 0, position = offset; x < width; x++, position += step) {
                let value = 0;
                for (let i = position; i < position + bits; i++) {
                    value = value * 2 + ((data[start + (i >> 3)] >> (7 - (i & 7))) & 1);
                }
                output[x] = value;
            }
            return;
        }
        const byteStep = step / 8, first = start + offset / 8;
        if (bits === 8) {
            for (let x = 0, p = first; x < width; x++, p += byteStep) {
                output[x] = data[p];
            }
            return;
        }
        const view = new DataView(data.buffer, data.byteOffset);
        const little = this.littleEndian, isFloat = this.sampleFormat === 3;
        for (let x = 0, p = first; x < width; x++, p += byteStep) {
            if (bits === 16) {
                output[x] = isFloat ? tiffHalfToNumber(view.getUint16(p, little)) : view.getUint16(p, little);
            } else if (bits === 24) {
                const value = little ? data[p] | (data[p + 1] << 8) | (data[p + 2] << 16) : (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
                output[x] = isFloat ? tiffFloat24ToNumber(value) : value;
            } else if (bits === 32) {
                output[x] = isFloat ? view.getFloat32(p, little) : view.getUint32(p, little);
            } else {
                output[x] = view.getFloat64(p, little);
            }
        }
    }

    // Reads a row and scales its values to be from 0 to 1.
    readScaledRow(y, sample, output) {
        this.readRow(y, sample, output);
        const { width } = this;
        if (this.sampleFormat === 3) {
            if (this.floatScale && sample !== this.alphaIndex) {
                const { min, scale } = this.floatScale;
                for (let x = 0; x < width; x++) {
                    output[x] = (output[x] - min) * scale;
                }
            }
            return;
        }
        const range = Math.pow(2, this.bits[sample]), max = range - 1;
        const isSigned = this.sampleFormat === 2;
        for (let x = 0; x < width; x++) {
            // Shift signed values so that the lowest one becomes zero.
            output[x] = (isSigned ? (output[x] + range / 2) % range : output[x]) / max;
        }
    }

    // Determines how many samples are for color, and whether another one is for alpha.
    readChannels() {
        const { samplesPerPixel, photometric } = this;
        const extra = this.getNumbers(338);
        const needed = [ 2, 6, 8, 9, 10 ].includes(photometric) ? 3 : 1;
        let colors = Math.max(1, samplesPerPixel - extra.length);
        if (photometric !== 5 && (extra.length === 0 || colors < needed)) {
            colors = Math.min(needed, samplesPerPixel);
        }
        if (colors < needed) {
            throw new Error("The TIFF image has too few samples for its color space.");
        }
        this.colorCount = colors;
        // Like most other software, treat an unspecified fourth sample as alpha.
        const type = extra[0] || 0;
        const hasAlpha = samplesPerPixel > colors && (type === 1 || type === 2 || samplesPerPixel > 3);
        this.alphaIndex = hasAlpha ? colors : -1;
        this.isPremultiplied = hasAlpha && type !== 2 && [ 0, 1, 2, 5 ].includes(photometric) && this.checkPremultiplied();
    }

    // With premultiplied alpha, no color can exceed the alpha. Some software labels its images
    // incorrectly, so check that this is really the case for nearly all pixels.
    checkPremultiplied() {
        const { width, height, colorCount } = this;
        const color = new Float64Array(width), alpha = new Float64Array(width);
        let violations = 0;
        for (let y = 0; y < height; y++) {
            this.readScaledRow(y, this.alphaIndex, alpha);
            for (let i = 0; i < colorCount; i++) {
                this.readScaledRow(y, i, color);
                for (let x = 0; x < width; x++) {
                    violations += color[x] > alpha[x] + 0.02 ? 1 : 0;
                }
            }
            if (violations > width * height * colorCount / 100) {
                return false;
            }
        }
        return true;
    }

    // Floating point values are usually from 0 to 1. If not, fit their actual range to that.
    readFloatScale() {
        const row = new Float64Array(this.width);
        let min = Infinity, max = -Infinity;
        for (let y = 0; y < this.height; y++) {
            for (let i = 0; i < this.colorCount; i++) {
                this.readRow(y, i, row);
                for (let x = 0; x < this.width; x++) {
                    if (isFinite(row[x])) {
                        min = Math.min(min, row[x]);
                        max = Math.max(max, row[x]);
                    }
                }
            }
        }
        if (min < 0 || max > 1) {
            this.floatScale = { min, scale: max > min ? 1 / (max - min) : 1 };
        }
    }

    toImageData() {
        if (this.colorConverted) {
            this.photometric = 2;
        }
        if (this.sampleFormat === 3) {
            // The alpha channel isn't needed for this.
            this.colorCount = Math.min(this.samplesPerPixel, this.photometric === 5 ? 4 : this.photometric === 2 ? 3 : 1);
            this.readFloatScale();
        }
        this.readChannels();

        const { width, height, colorCount, alphaIndex, photometric } = this;
        const image = new ImageData(width, height);
        const pixels = image.data;
        const used = Math.min(colorCount, 4);
        const rows = Array.from({ length: used }, () => new Float64Array(width));
        const alpha = new Float64Array(width).fill(1);
        const isRaw = [ 3, 6, 8, 9, 10 ].includes(photometric);
        const convertRow = this.getRowConverter(rows, pixels);

        for (let y = 0; y < height; y++) {
            for (let i = 0; i < used; i++) {
                if (isRaw) {
                    this.readRow(y, i, rows[i]);
                } else {
                    this.readScaledRow(y, i, rows[i]);
                }
            }
            if (alphaIndex >= 0) {
                this.readScaledRow(y, alphaIndex, alpha);
                if (this.isPremultiplied) {
                    for (const row of rows) {
                        for (let x = 0; x < width; x++) {
                            row[x] = alpha[x] > 0 ? row[x] / alpha[x] : 0;
                        }
                    }
                }
            }
            const start = y * width * 4;
            convertRow(start);
            // Rounding and clamping are done by the array itself.
            for (let x = 0, p = start + 3; x < width; x++, p += 4) {
                pixels[p] = alpha[x] * 255;
            }
        }
        return image;
    }

    // Returns a function that converts the current row to RGB.
    getRowConverter(rows, pixels) {
        const { width, photometric, colorCount } = this;
        const [ a, b, c, d ] = rows;
        const forEachPixel = (convert) => (start) => {
            for (let x = 0, p = start; x < width; x++, p += 4) {
                convert(x, p);
            }
        };
        const setGray = (p, value) => {
            pixels[p] = pixels[p + 1] = pixels[p + 2] = value;
        };
        const setPacked = (p, rgb) => {
            pixels[p] = rgb >> 16;
            pixels[p + 1] = (rgb >> 8) & 0xFF;
            pixels[p + 2] = rgb & 0xFF;
        };
        const depth = this.bits[0], half = Math.pow(2, depth - 1), max = half * 2 - 1;

        switch (photometric) {
            case 0:
            case 4:
                return forEachPixel((x, p) => setGray(p, (1 - a[x]) * 255));
            case 1:
                return forEachPixel((x, p) => setGray(p, a[x] * 255));
            case 2:
                return forEachPixel((x, p) => {
                    pixels[p] = a[x] * 255;
                    pixels[p + 1] = b[x] * 255;
                    pixels[p + 2] = c[x] * 255;
                });
            case 3: {
                const palette = this.readPalette();
                return forEachPixel((x, p) => setPacked(p, palette[a[x]] || 0));
            }
            case 5:
                // Without regard to any color profile
                return forEachPixel((x, p) => {
                    if (colorCount < 3) {
                        setGray(p, (1 - a[x]) * 255);
                        return;
                    }
                    const white = colorCount >= 4 ? (1 - d[x]) * 255 : 255;
                    pixels[p] = (1 - a[x]) * white;
                    pixels[p + 1] = (1 - b[x]) * white;
                    pixels[p + 2] = (1 - c[x]) * white;
                });
            case 6: {
                const [ red, green, blue ] = this.has(529) ? this.getNumbers(529) : [ 0.299, 0.587, 0.114 ];
                const reference = this.has(532) ? this.getNumbers(532) : [ 0, max, half, max, half, max ];
                const [ black, white, cbZero, cbMax, crZero, crMax ] = reference;
                return forEachPixel((x, p) => {
                    const luma = (a[x] - black) * 255 / (white - black);
                    const cb = (b[x] - cbZero) * 127 / (cbMax - cbZero), cr = (c[x] - crZero) * 127 / (crMax - crZero);
                    const r = cr * (2 - 2 * red) + luma, bl = cb * (2 - 2 * blue) + luma;
                    pixels[p] = r;
                    pixels[p + 1] = (luma - blue * bl - red * r) / green;
                    pixels[p + 2] = bl;
                });
            }
            case 8:
            case 9:
            case 10: {
                // In plain L*a*b*, the a* and b* values are signed. Otherwise they have an offset.
                const convert = cacheColorConversion((l, u, v) => labToRgb(l * 100 / 255, u - 128, v - 128));
                const scale = 255 / max;
                const toOffset = photometric === 8 ? (value) => (value + half) % (half * 2) : (value) => value;
                const toByte = (value) => Math.min(255, Math.floor(value / (half / 128)));
                return forEachPixel((x, p) => setPacked(p, convert(Math.round(a[x] * scale),
                    colorCount > 1 ? toByte(toOffset(b[x])) : 128, colorCount > 1 ? toByte(toOffset(c[x])) : 128)));
            }
        }
        throw new Error("Unsupported TIFF color space: " + describeEnum(photometric, TIFF_PHOTOMETRIC_NAMES));
    }

    readPalette() {
        const map = this.getNumbers(320);
        const count = Math.pow(2, Math.min(this.bits[0], 16));
        if (map.length < count * 3) {
            throw new Error("The TIFF image has an invalid palette.");
        }
        // The values ought to have 16 bits, but some software writes 8-bit values.
        const shift = map.every((value) => value < 256) ? 0 : 8;
        return Array.from({ length: count }, (_, i) => ((map[i] >> shift) << 16) | ((map[count + i] >> shift) << 8) | (map[count * 2 + i] >> shift));
    }
}

function tiffReverseBits(b) {
    b = ((b & 0x55) << 1) | ((b >> 1) & 0x55);
    b = ((b & 0x33) << 2) | ((b >> 2) & 0x33);
    return ((b & 0x0F) << 4) | (b >> 4);
}

function tiffHalfToNumber(value) {
    const sign = value & 0x8000 ? -1 : 1, exponent = (value >> 10) & 0x1F, fraction = value & 0x3FF;
    if (exponent === 0) {
        return sign * fraction * Math.pow(2, -24);
    }
    if (exponent === 31) {
        return fraction ? NaN : sign * Infinity;
    }
    return sign * (1 + fraction / 1024) * Math.pow(2, exponent - 15);
}

function tiffFloat24ToNumber(value) {
    const sign = value & 0x800000 ? -1 : 1, exponent = (value >> 16) & 0x7F, fraction = value & 0xFFFF;
    if (exponent === 0) {
        return sign * fraction / 65536 * Math.pow(2, -62);
    }
    if (exponent === 0x7F) {
        return fraction ? NaN : sign * Infinity;
    }
    return sign * (1 + fraction / 65536) * Math.pow(2, exponent - 63);
}

/*
 Decompresses LZW data. Codes are 9 to 12 bits long, starting from the most significant bit,
 and get longer one code earlier than necessary. Files from before TIFF 5.0 start from the
 least significant bit instead, and don't have this quirk.
 */
function tiffDecompressLzw(input, output) {
    const CLEAR = 256, END = 257, MAX_CODES = 4096;
    const isOld = input.length >= 2 && input[0] === 0 && (input[1] & 1) !== 0;
    const early = isOld ? 0 : 1;
    const prefixes = new Uint16Array(MAX_CODES), suffixes = new Uint8Array(MAX_CODES);
    const firsts = new Uint8Array(MAX_CODES), lengths = new Uint16Array(MAX_CODES);
    for (let i = 0; i < 256; i++) {
        suffixes[i] = firsts[i] = i;
        lengths[i] = 1;
    }
    let nextCode = 258, codeLength = 9, previous = -1;
    let outPosition = 0, inPosition = 0, buffer = 0, bitCount = 0;

    while (outPosition < output.length) {
        while (bitCount < codeLength && inPosition < input.length) {
            const byte = input[inPosition++];
            buffer = isOld ? buffer | (byte << bitCount) : ((buffer & 0xFFFF) << 8) | byte;
            bitCount += 8;
        }
        if (bitCount < codeLength) {
            break;
        }
        const mask = (1 << codeLength) - 1;
        const code = isOld ? buffer & mask : (buffer >> (bitCount - codeLength)) & mask;
        if (isOld) {
            buffer >>= codeLength;
        }
        bitCount -= codeLength;

        if (code === END) {
            break;
        }
        if (code === CLEAR) {
            nextCode = 258;
            codeLength = 9;
            previous = -1;
            continue;
        }
        if (previous < 0) {
            if (code > 255) {
                break;
            }
            output[outPosition++] = code;
            previous = code;
            continue;
        }
        if (nextCode < MAX_CODES) {
            // A code that isn't in the table yet can only be the one that is about to be added.
            if (code > nextCode) {
                break;
            }
            prefixes[nextCode] = previous;
            suffixes[nextCode] = firsts[code === nextCode ? previous : code];
            firsts[nextCode] = firsts[previous];
            lengths[nextCode] = lengths[previous] + 1;
            nextCode++;
        }
        const end = outPosition + lengths[code];
        for (let c = code, p = end - 1; p >= outPosition; c = prefixes[c], p--) {
            // Writing past the end of the array has no effect.
            output[p] = suffixes[c];
        }
        outPosition = end;
        previous = code;
        if (nextCode + early >= (1 << codeLength) && codeLength < 12) {
            codeLength++;
        }
    }
}

// Undoes horizontal differencing, in which each sample is stored as the difference from the
// same sample of the pixel to its left.
function tiffUndoHorizontalPredictor(data, rows, rowBytes, samplesPerPixel, bits, littleEndian) {
    if (![ 8, 16, 32, 64 ].includes(bits)) {
        throw new Error("Unsupported bit depth for TIFF predictor: " + bits);
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const size = bits / 8, stride = samplesPerPixel * size;
    for (let row = 0; row < rows; row++) {
        const start = row * rowBytes, end = start + rowBytes - rowBytes % stride;
        for (let p = start + stride; p < end; p += size) {
            if (size === 1) {
                data[p] += data[p - stride];
            } else if (size === 2) {
                view.setUint16(p, view.getUint16(p, littleEndian) + view.getUint16(p - stride, littleEndian), littleEndian);
            } else if (size === 4) {
                view.setUint32(p, view.getUint32(p, littleEndian) + view.getUint32(p - stride, littleEndian), littleEndian);
            } else {
                view.setBigUint64(p, view.getBigUint64(p, littleEndian) + view.getBigUint64(p - stride, littleEndian), littleEndian);
            }
        }
    }
}

// Undoes the floating point predictor, in which the bytes of each row are grouped by their
// significance, starting with the most significant bytes of all samples, and then differenced.
function tiffUndoFloatPredictor(data, rows, rowBytes, samplesPerPixel, bits, width, littleEndian) {
    const size = bits / 8, count = width * samplesPerPixel;
    const row = new Uint8Array(count * size);
    for (let y = 0; y < rows; y++) {
        const start = y * rowBytes;
        for (let i = start + samplesPerPixel; i < start + row.length; i++) {
            data[i] += data[i - samplesPerPixel];
        }
        row.set(data.subarray(start, start + row.length));
        for (let i = 0; i < count; i++) {
            for (let k = 0; k < size; k++) {
                data[start + i * size + k] = row[(littleEndian ? size - 1 - k : k) * count + i];
            }
        }
    }
}

// Applies the orientation, which says where the first row and column of the image belong.
function tiffReorient(image, orientation) {
    if (!(orientation > 1 && orientation <= 8)) {
        return image;
    }
    const { width, height } = image;
    const result = orientation >= 5 ? new ImageData(height, width) : new ImageData(width, height);
    const source = new Uint32Array(image.data.buffer), target = new Uint32Array(result.data.buffer);
    const isMirroredX = [ 2, 3, 7, 8 ].includes(orientation), isMirroredY = [ 3, 4, 6, 7 ].includes(orientation);
    for (let y = 0, i = 0; y < height; y++) {
        const newY = isMirroredY ? height - 1 - y : y;
        for (let x = 0; x < width; x++, i++) {
            const newX = isMirroredX ? width - 1 - x : x;
            target[orientation >= 5 ? newX * height + newY : newY * width + newX] = source[i];
        }
    }
    return result;
}
