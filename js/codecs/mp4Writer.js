/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Puts compressed video and sound from another container into an MP4 file, so that browsers can play it. The
 data itself isn't changed or loaded. Each track has these properties:

 type           "video" or "audio"
 timescale      Units of time per second
 samples        Array of { parts, size, time, offset, duration, isKey }, in the order of decoding. The parts are
                Blobs or arrays of bytes. The time is when to decode it, and the offset is how much later to show it.
                The duration is optional.
 codec          "avc1", "hvc1", or "mp4a"
 config         For video, the contents of the avcC or hvcC box. For AAC, the AudioSpecificConfig.
 width, height  Only for video
 channels, sampleRate, objectType    Only for sound. The type is 0x40 for AAC, and 0x6B for MP3.
 */
function writeMp4(tracks) {
    const encoder = new TextEncoder();
    const u8 = (...values) => new Uint8Array(values);
    const u16 = (...values) => u8(...values.flatMap((value) => [ value >> 8 & 0xFF, value & 0xFF ]));
    const u32 = (...values) => u8(...values.flatMap((value) => [ value >>> 24, value >>> 16 & 0xFF, value >>> 8 & 0xFF, value & 0xFF ]));
    // For long lists, which can't be passed as arguments
    const list = (values) => {
        const view = new DataView(new ArrayBuffer(values.length * 4));
        values.forEach((value, i) => view.setUint32(i * 4, value));
        return new Uint8Array(view.buffer);
    };
    const join = (parts) => {
        const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
        parts.reduce((position, part) => {
            result.set(part, position);
            return position + part.length;
        }, 0);
        return result;
    };
    const box = (type, ...parts) => join([ u32(8 + parts.reduce((sum, part) => sum + part.length, 0)), encoder.encode(type) ].concat(parts));
    const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

    tracks = tracks.filter(({ samples }) => samples.length > 0);
    const start = Math.min(...tracks.map(({ samples, timescale }) => samples[0].time / timescale));

    const describeSound = ({ channels, sampleRate, objectType, config }) => {
        const descriptor = (tag, ...parts) => {
            const content = join(parts);
            return join([ u8(tag, 0x80, 0x80, 0x80, content.length), content ]);
        };
        const decoder = descriptor(4, u8(objectType, 0x15, 0, 0, 0), u32(0, 0), ...(config ? [ descriptor(5, config) ] : []));
        return box("mp4a", u8(0, 0, 0, 0, 0, 0), u16(1), u32(0, 0), u16(channels, 16, 0, 0), u32(sampleRate * 65536 >>> 0), box("esds", u32(0), descriptor(3, u8(0, 1, 0), decoder, descriptor(6, u8(2)))));
    };
    const describePicture = ({ codec, width, height, config }) => box(codec, u8(0, 0, 0, 0, 0, 0), u16(1), new Uint8Array(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xFFFF),
        box(codec === "avc1" ? "avcC" : "hvcC", config));

    // The data of all tracks is interleaved in chunks of about a second.
    const chunks = [];
    tracks.forEach((track, index) => {
        let chunk = null;
        track.samples.forEach((sample) => {
            const time = sample.time / track.timescale;
            if (!chunk || time >= chunk.time + 1 || chunk.samples.length >= 1000) {
                chunk = { index, time, samples: [], size: 0, position: 0 };
                chunks.push(chunk);
            }
            chunk.samples.push(sample);
            chunk.size += sample.size;
        });
    });
    chunks.sort((a, b) => a.time - b.time || a.index - b.index);

    // Values of consecutive samples are stored along with how often they repeat.
    const countRuns = (values) => {
        const runs = [];
        values.forEach((value) => {
            if (runs.length > 0 && runs[runs.length - 1] === value) {
                runs[runs.length - 2]++;
            } else {
                runs.push(1, value);
            }
        });
        return runs;
    };
    const describe = (dataStart) => {
        let duration = 0;
        const boxes = tracks.map((track, index) => {
            const { samples, timescale, type } = track, isVideo = type === "video";
            const usual = samples.length > 1 ? Math.max(1, Math.round((samples[samples.length - 1].time - samples[0].time) / (samples.length - 1))) : timescale;
            const durations = samples.map((sample, i) => i + 1 < samples.length ? Math.max(0, samples[i + 1].time - sample.time) : sample.duration || usual);
            const total = durations.reduce((sum, value) => sum + value, 0), delay = samples[0].time / timescale - start;
            duration = Math.max(duration, delay + total / timescale);
            const own = chunks.filter((chunk) => chunk.index === index), keys = samples.flatMap((sample, i) => sample.isKey === false ? [] : [ i + 1 ]);
            const chunkSizes = [];
            own.forEach((chunk, i) => {
                if (i === 0 || own[i - 1].samples.length !== chunk.samples.length) {
                    chunkSizes.push(i + 1, chunk.samples.length, 1);
                }
            });
            const tables = [
                box("stsd", u32(0, 1), isVideo ? describePicture(track) : describeSound(track)),
                (() => {
                    const runs = countRuns(durations);
                    return box("stts", u32(0, runs.length / 2), list(runs));
                })()
            ];
            if (samples.some(({ offset }) => offset)) {
                const runs = countRuns(samples.map(({ offset }) => offset || 0));
                tables.push(box("ctts", u32(0x01000000, runs.length / 2), list(runs)));
            }
            if (keys.length < samples.length) {
                tables.push(box("stss", u32(0, keys.length), list(keys)));
            }
            tables.push(box("stsc", u32(0, chunkSizes.length / 3), list(chunkSizes)), box("stsz", u32(0, 0, samples.length), list(samples.map(({ size }) => size))),
                box("stco", u32(0, own.length), list(own.map(({ position }) => dataStart + position))));
            const edits = delay > 0.001 ? [ box("edts", box("elst", u32(0, 2, Math.round(delay * 1000), 0xFFFFFFFF, 0x10000, Math.round(total / timescale * 1000), 0, 0x10000))) ] : [];
            return box("trak",
                box("tkhd", u32(3, 0, 0, index + 1, 0, Math.round((delay + total / timescale) * 1000), 0, 0), u16(0, 0, isVideo ? 0 : 0x100, 0), matrix, u32((track.width || 0) * 65536 >>> 0, (track.height || 0) * 65536 >>> 0)),
                ...edits,
                box("mdia",
                    box("mdhd", u32(0, 0, 0, timescale, total), u16(0x55C4, 0)),
                    box("hdlr", u32(0, 0), encoder.encode(isVideo ? "vide" : "soun"), u32(0, 0, 0), u8(0)),
                    box("minf",
                        isVideo ? box("vmhd", u32(1, 0, 0)) : box("smhd", u32(0, 0)),
                        box("dinf", box("dref", u32(0, 1), box("url ", u32(1)))),
                        box("stbl", ...tables))));
        });
        return box("moov", box("mvhd", u32(0, 0, 0, 1000, Math.round(duration * 1000), 0x10000), u16(0x100, 0), u32(0, 0), matrix, u32(0, 0, 0, 0, 0, 0, tracks.length + 1)), ...boxes);
    };

    const header = box("ftyp", encoder.encode("isom"), u32(0x200), encoder.encode("isomiso2mp41"));
    const dataSize = chunks.reduce((position, chunk) => {
        chunk.position = position;
        return position + chunk.size;
    }, 0);
    if (dataSize > 0xFF000000) {
        throw new Error("This video is too large to play.");
    }
    // The size of the index doesn't depend on the offsets in it.
    const dataStart = header.length + describe(0).length + 8;
    return new Blob([ header, describe(dataStart), u32(dataSize + 8), encoder.encode("mdat") ].concat(chunks.flatMap(({ samples }) => samples.flatMap(({ parts }) => parts))), { type: "video/mp4" });
}

// Returns the avcC box for H.264 with NAL units that are preceded by a size of 4 bytes.
function createAvcConfig(sequences, pictures) {
    const units = (list) => list.flatMap((unit) => [ new Uint8Array([ unit.length >> 8, unit.length & 0xFF ]), unit ]);
    const parts = [ new Uint8Array([ 1, sequences[0][1], sequences[0][2], sequences[0][3], 0xFF, 0xE0 | sequences.length ]) ].concat(units(sequences), new Uint8Array([ pictures.length ]), units(pictures));
    const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    parts.reduce((position, part) => {
        result.set(part, position);
        return position + part.length;
    }, 0);
    return result;
}
