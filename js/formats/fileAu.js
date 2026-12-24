/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const AU_ENCODINGS = {
    1: "8-bit μ-law", 2: "8-bit PCM", 3: "16-bit PCM", 4: "24-bit PCM", 5: "32-bit PCM", 6: "32-bit floating point", 7: "64-bit floating point", 8: "Fragmented samples",
    9: "Nested", 10: "DSP program", 11: "8-bit fixed point", 12: "16-bit fixed point", 13: "24-bit fixed point", 14: "32-bit fixed point", 16: "Display data",
    18: "16-bit PCM with emphasis", 19: "Compressed 16-bit PCM", 20: "Compressed 16-bit PCM with emphasis", 21: "Music Kit DSP commands", 22: "Music Kit DSP samples",
    23: "G.721 (32 kbps ADPCM)", 24: "G.722 (64 kbps ADPCM)", 25: "G.723 (24 kbps ADPCM)", 26: "G.723 (40 kbps ADPCM)", 27: "8-bit A-law"
};

// Those that can be played, as { encoding, bits }
const AU_PLAYABLE = {
    1: [ "mulaw", 8 ], 2: [ "int", 8 ], 3: [ "int", 16 ], 4: [ "int", 24 ], 5: [ "int", 32 ], 6: [ "float", 32 ], 7: [ "float", 64 ], 11: [ "int", 8 ], 12: [ "int", 16 ],
    13: [ "int", 24 ], 14: [ "int", 32 ], 18: [ "int", 16 ], 27: [ "alaw", 8 ]
};

const AU_BITS = { 23: 4, 24: 8, 25: 3, 26: 5 };

function parseAu(reader) {
    const results = new ResultNode("AU structure");
    try {
        // Some old files from DEC systems have the opposite byte order.
        const little = reader.matches(0, "dns."), uint = (offset) => reader.uintAt(offset, little);
        const start = uint(4), declaredSize = uint(8), encoding = uint(12), rate = uint(16), channels = uint(20);
        results.add("Byte order", little ? "Little-endian" : "Big-endian");
        results.add("Encoding", describeEnum(encoding, AU_ENCODINGS));
        results.add("Sample rate", rate + " Hz");
        results.add("Channels", channels);
        if (start > 24) {
            const text = reader.getStringAt(24, start - 24, "utf-8");
            if (text.trim()) {
                results.add("Annotation", text.trim());
            }
        }
        const available = Math.max(0, reader.length() - start), size = declaredSize === 0xFFFFFFFF ? available : Math.min(declaredSize, available);
        const data = results.add("Sound data", size + " bytes at offset " + start);
        if (declaredSize === 0xFFFFFFFF) {
            data.add("Declared size", "Unknown");
        } else if (declaredSize > available) {
            reader.addWarning("The sound is truncated. There should be " + declaredSize + " bytes, but there are only " + available + ".");
        } else if (declaredSize < available) {
            results.add("Data after the sound", (available - declaredSize) + " bytes");
        }
        const playable = AU_PLAYABLE[encoding], bits = playable ? playable[1] : AU_BITS[encoding];
        if (bits && channels > 0 && rate > 0) {
            results.add("Duration", formatDuration(size * 8 / bits / channels / rate));
        }
        if (playable && channels > 0 && rate > 0) {
            const samples = decodePcm(reader.bytesAt(start, Math.min(size, PCM_MAX_SAMPLES * bits / 8)), playable[0], bits, little);
            reader.setContent({ type: "audio", blob: encodeWav([ samples ], channels, rate) });
        } else if (AU_ENCODINGS[encoding]) {
            reader.addWarning("Sounds with this encoding can't be played.");
        }
    } catch (e) {
        reader.addWarning("Error while reading AU: " + e);
    }
    return results;
}
