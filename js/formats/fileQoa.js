/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 The Quite OK Audio format is specified at https://qoaformat.org/qoa-specification.pdf. Frames have up to 256 slices
 for each channel, and a slice has 20 samples in 64 bits.
 */

const QOA_SLICE_SAMPLES = 20;

// What to multiply each code with, by scale factor
const QOA_DEQUANTIZATION = Array.from({ length: 16 }, (_, i) => {
    const scale = Math.round(Math.pow(i + 1, 2.75));
    return [ 0.75, -0.75, 2.5, -2.5, 4.5, -4.5, 7, -7 ].map((factor) => {
        const value = scale * factor;
        // Halves are rounded away from zero.
        return Math.sign(value) * Math.floor(Math.abs(value) + 0.5);
    });
});

function parseQoa(reader) {
    const results = new ResultNode("QOA structure");
    try {
        const total = reader.uintBeAt(4);
        results.add("Samples per channel", total || "Unknown (streaming file)");
        let channels = 0, rate = 0, frames = 0, position = 8, decoded = 0;
        const parts = [], list = results.add("Frames");
        while (position + 8 <= reader.length() && (total === 0 || decoded < total)) {
            const frameChannels = reader.byteAt(position), frameRate = reader.uintBeAt(position) & 0xFFFFFF;
            const samples = reader.ushortBeAt(position + 4), size = reader.ushortBeAt(position + 6);
            if (size < 8 + frameChannels * 16 || frameChannels === 0 || samples === 0) {
                reader.addWarning("The frame at offset " + position + " is invalid.");
                break;
            }
            if (frames === 0) {
                channels = frameChannels;
                rate = frameRate;
            }
            if (frameChannels !== channels || frameRate !== rate) {
                reader.addWarning("The format of the sound changes at offset " + position + ", which isn't supported.");
                break;
            }
            if (position + size > reader.length()) {
                reader.addWarning("The last frame is truncated.");
            }
            if (frames < 1000) {
                list.add("Frame " + (frames + 1), samples + " samples, " + size + " bytes at offset " + position);
            }
            frames++;
            decoded += samples;
            if (decoded * channels <= PCM_MAX_SAMPLES) {
                parts.push(qoaDecodeFrame(reader.bytesAt(position + 8, size - 8), channels, samples));
            }
            position += size;
        }
        list.value = frames;
        if (frames > 1000) {
            list.add("…", "and " + (frames - 1000) + " more");
        }
        if (total > decoded) {
            reader.addWarning("The file is truncated. There should be " + total + " samples per channel, but there are only " + decoded + ".");
        }
        if (frames > 0) {
            results.add("Channels", channels);
            results.add("Sample rate", rate + " Hz");
            results.add("Duration", formatDuration(decoded / rate));
            results.add("Compression", formatNumber(position / (decoded * channels * 2) * 100, 1) + "% of the original size");
            reader.setContent({ type: "audio", blob: encodeWav(parts, channels, rate) });
        }
    } catch (e) {
        reader.addWarning("Error while reading QOA: " + e);
    }
    return results;
}

// Each sample is predicted from the previous four, with weights that adapt to the sound.
function qoaDecodeFrame(bytes, channels, sampleCount) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length), result = new Int16Array(sampleCount * channels);
    // For each channel, the last four samples, and then their weights
    const states = Array.from({ length: channels }, (_, channel) => Int32Array.from({ length: 8 }, (_, i) => view.getInt16(channel * 16 + i * 2)));
    let position = channels * 16;
    for (let start = 0; start < sampleCount; start += QOA_SLICE_SAMPLES) {
        for (let channel = 0; channel < channels && position + 8 <= bytes.length; channel++, position += 8) {
            const state = states[channel], table = QOA_DEQUANTIZATION[bytes[position] >> 4];
            let [ h0, h1, h2, h3, w0, w1, w2, w3 ] = state;
            const high = view.getUint32(position), low = view.getUint32(position + 4);
            for (let i = 0, end = Math.min(QOA_SLICE_SAMPLES, sampleCount - start); i < end; i++) {
                // The first four bits are the scale factor. One of the codes straddles the two halves.
                const shift = 57 - i * 3;
                const code = shift >= 32 ? high >>> (shift - 32) & 7 : shift >= 30 ? (high << (32 - shift) | low >>> shift) & 7 : low >>> shift & 7;
                const prediction = Math.imul(h0, w0) + Math.imul(h1, w1) + Math.imul(h2, w2) + Math.imul(h3, w3);
                const difference = table[code], sample = Math.max(-32768, Math.min(32767, (prediction >> 13) + difference));
                result[(start + i) * channels + channel] = sample;
                const delta = difference >> 4;
                w0 += h0 < 0 ? -delta : delta;
                w1 += h1 < 0 ? -delta : delta;
                w2 += h2 < 0 ? -delta : delta;
                w3 += h3 < 0 ? -delta : delta;
                h0 = h1;
                h1 = h2;
                h2 = h3;
                h3 = sample;
            }
            state.set([ h0, h1, h2, h3, w0, w1, w2, w3 ]);
        }
    }
    return result;
}
