/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const VOC_BLOCK_NAMES = [ "End", "Sound", "Continued sound", "Silence", "Marker", "Text", "Start of repetition", "End of repetition", "Extended settings", "Sound (new format)" ];

const VOC_CODECS = {
    0: "8-bit PCM", 1: "4-bit Creative ADPCM", 2: "2.6-bit Creative ADPCM", 3: "2-bit Creative ADPCM", 4: "16-bit PCM", 6: "A-law", 7: "μ-law", 0x200: "4-bit Creative ADPCM of 16-bit sound"
};

/*
 Tables for each type of ADPCM. A code selects the difference to the previous sample, and how to change the step, which
 is the position in the table where the next code starts. The reference is the first byte.
 */
const VOC_ADPCM = {
    1: { shifts: [ 4, 0 ], mask: 15, scale: [ 1, 2, 4, 8 ].map((step, i) => [ 0, 1, 2, 3, 4, 5, 6, 7 ].map((n) => i === 0 ? n : (step >> 1) * (2 * n + 1))), adjust: [ [ 0, 0, 0, 0, 0, 16, 16, 16 ], [ -16, 0, 0, 0, 0, 16, 16, 16 ], [ -16, 0, 0, 0, 0, 16, 16, 16 ], [ -16, 0, 0, 0, 0, 0, 0, 0 ] ] },
    2: { shifts: [ 5, 2, 0 ], mask: 7, scale: [ [ 0, 1, 2, 3 ], [ 1, 3, 5, 7 ], [ 2, 6, 10, 14 ], [ 4, 12, 20, 28 ], [ 5, 15, 25, 35 ] ], adjust: [ [ 0, 0, 0, 8 ], [ -8, 0, 0, 8 ], [ -8, 0, 0, 8 ], [ -8, 0, 0, 8 ], [ -8, 0, 0, 0 ] ] },
    3: { shifts: [ 6, 4, 2, 0 ], mask: 3, scale: [ [ 0, 1 ], [ 1, 3 ], [ 2, 6 ], [ 4, 12 ], [ 8, 24 ], [ 16, 48 ] ], adjust: [ [ 0, 4 ], [ -4, 4 ], [ -4, 4 ], [ -4, 4 ], [ -4, 4 ], [ -4, 0 ] ] }
};

const VOC_MAX_BLOCKS = 100000;

function parseVoc(reader) {
    const results = new ResultNode("VOC structure");
    try {
        const start = reader.ushortLeAt(20), version = reader.ushortLeAt(22), checksum = reader.ushortLeAt(24);
        results.add("Version", (version >> 8) + "." + String(version & 0xFF).padStart(2, "0"));
        results.add("Checksum", toHex(checksum, 4) + (checksum === ((~version + 0x1234) & 0xFFFF) ? " (correct)" : " (invalid)"));
        const sound = new VocSound(reader, results);
        sound.readBlocks(start);
        if (sound.rate > 0) {
            results.add("Duration", formatDuration(sound.sampleCount / sound.channels / sound.rate));
        }
        if (sound.parts.length > 0) {
            reader.setContent({ type: "audio", blob: encodeWav(sound.parts, sound.channels, sound.rate) });
        }
    } catch (e) {
        reader.addWarning("Error while reading VOC: " + e);
    }
    return results;
}

class VocSound {

    constructor(reader, results) {
        this.reader = reader;
        this.results = results;
        // The decoded sound, as a list of Int16Array. All of it has the format of the first block.
        this.parts = [];
        this.sampleCount = 0;
        this.rate = 0;
        this.channels = 0;
        // Settings for the next block, if it's of the old type
        this.extended = null;
        this.current = null;
        this.adpcm = null;
    }

    readBlocks(position) {
        const { reader, results } = this, blocks = results.add("Blocks");
        let count = 0;
        while (position < reader.length() && count < VOC_MAX_BLOCKS) {
            const type = reader.byteAt(position);
            count++;
            if (type === 0) {
                blocks.add(VOC_BLOCK_NAMES[0], "");
                const extra = reader.length() - position - 1;
                if (extra > 0) {
                    results.add("Data after the end", extra + " bytes");
                }
                blocks.value = count;
                return;
            }
            if (position + 4 > reader.length()) {
                break;
            }
            const size = reader.ushortLeAt(position + 1) | reader.byteAt(position + 3) << 16, start = position + 4;
            const node = count <= 1000 ? blocks.add(VOC_BLOCK_NAMES[type] || "Unknown (" + type + ")", size + " bytes") : new ResultNode();
            this.readBlock(node, type, start, Math.min(size, reader.length() - start));
            position = start + size;
        }
        blocks.value = count;
        // Many files lack the end marker.
        if (position > reader.length()) {
            reader.addWarning("The last block is truncated.");
        }
    }

    readBlock(node, type, start, size) {
        const { reader } = this;
        switch (type) {
            case 1: {
                const divisor = reader.byteAt(start), codec = reader.byteAt(start + 1);
                this.current = Object.assign({ rate: Math.round(1000000 / (256 - divisor)), channels: 1, codec, bits: 8 }, this.extended);
                this.extended = null;
                this.addSound(node, start + 2, size - 2, true);
                break;
            }
            case 2:
                if (this.current) {
                    this.addSound(node, start, size, false);
                }
                break;
            case 3: {
                const length = reader.ushortLeAt(start) + 1, rate = Math.round(1000000 / (256 - reader.byteAt(start + 2)));
                node.add("Duration", formatDuration(length / rate));
                this.addSamples(new Int16Array(length), rate, 1);
                break;
            }
            case 4:
                node.add("Number", reader.ushortLeAt(start));
                break;
            case 5:
                node.add("Text", reader.getStringAt(start, size));
                break;
            case 6: {
                const times = reader.ushortLeAt(start);
                node.add("Repetitions", times === 0xFFFF ? "Endless" : times);
                break;
            }
            case 8: {
                const channels = reader.byteAt(start + 3) + 1, rate = Math.round(256000000 / (65536 - reader.ushortLeAt(start)) / channels);
                this.extended = { rate, channels, codec: reader.byteAt(start + 2) };
                this.describeSound(node, this.extended);
                break;
            }
            case 9:
                this.current = { rate: reader.uintLeAt(start), bits: reader.byteAt(start + 4), channels: reader.byteAt(start + 5), codec: reader.ushortLeAt(start + 6) };
                node.add("Bits per sample", this.current.bits);
                this.addSound(node, start + 12, size - 12, true);
                break;
        }
    }

    describeSound(node, { rate, channels, codec }) {
        node.add("Sample rate", rate + " Hz");
        node.add("Channels", channels);
        node.add("Encoding", describeEnum(codec, VOC_CODECS));
    }

    addSound(node, start, size, isNew) {
        const { rate, channels, codec, bits } = this.current;
        if (isNew) {
            this.describeSound(node, this.current);
        }
        const bytes = this.reader.bytesAt(start, size);
        let samples;
        if (codec === 0 || codec === 4) {
            // The new kind of block gives the number of bits instead.
            const isWide = codec === 4 || bits === 16;
            samples = decodePcm(bytes, isWide ? "int" : "uint", isWide ? 16 : 8, true);
        } else if (codec === 6 || codec === 7) {
            samples = decodePcm(bytes, codec === 6 ? "alaw" : "mulaw", 8);
        } else if (VOC_ADPCM[codec] && channels === 1) {
            samples = this.decodeAdpcm(bytes, VOC_ADPCM[codec], isNew);
        } else {
            this.reader.addWarning("Sounds with this encoding can't be played: " + describeEnum(codec, VOC_CODECS));
            return;
        }
        if (rate > 0 && channels > 0) {
            this.addSamples(samples, rate, channels);
        }
    }

    // Appends part of the sound, converted to the format of the first part.
    addSamples(samples, rate, channels) {
        if (this.rate === 0) {
            this.rate = rate;
            this.channels = channels;
        } else if (rate !== this.rate || channels !== this.channels) {
            const frames = Math.floor(samples.length / channels), converted = new Int16Array(Math.min(PCM_MAX_SAMPLES, Math.round(frames * this.rate / rate) * this.channels));
            for (let i = 0; i < converted.length; i++) {
                const frame = Math.min(frames - 1, Math.floor(Math.floor(i / this.channels) * rate / this.rate));
                converted[i] = samples[frame * channels + Math.min(i % this.channels, channels - 1)];
            }
            samples = converted;
        }
        if (this.sampleCount + samples.length > PCM_MAX_SAMPLES) {
            throw new Error("This sound is too long.");
        }
        this.sampleCount += samples.length;
        this.parts.push(samples);
    }

    decodeAdpcm(bytes, { shifts, mask, scale, adjust }, isNew) {
        // The step changes in units of a whole row of the table.
        const signBit = (mask + 1) >> 1, unit = (mask + 1);
        let position = 0;
        if (isNew || !this.adpcm) {
            this.adpcm = { value: bytes[0], step: 0 };
            position = 1;
        }
        const state = this.adpcm, result = new Int16Array(Math.max(0, bytes.length - position) * shifts.length + position);
        let end = 0;
        if (position === 1) {
            result[end++] = (state.value - 128) << 8;
        }
        for (; position < bytes.length; position++) {
            for (const shift of shifts) {
                // In the type with 2.6 bits, the last code has only two, and the sign is the higher one.
                const isShort = shifts.length === 3 && shift === 0;
                const code = isShort ? (bytes[position] & 3) << 1 : bytes[position] >> shift & mask;
                const row = Math.min(state.step, scale.length - 1), magnitude = code & (signBit - 1);
                const difference = scale[row][magnitude];
                state.value = Math.max(0, Math.min(255, state.value + (code & signBit ? -difference : difference)));
                state.step = Math.max(0, Math.min(scale.length - 1, row + adjust[row][magnitude] / unit));
                result[end++] = (state.value - 128) << 8;
            }
        }
        return result;
    }
}
