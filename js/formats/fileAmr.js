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

// Size of each kind of frame, without its header, and the corresponding bit rate in kbps. The last
// one is for silence.
const AMR_FRAME_SIZES = [ 12, 13, 15, 17, 19, 20, 26, 31, 5 ];
const AMR_BIT_RATES = [ 4.75, 5.15, 5.9, 6.7, 7.4, 7.95, 10.2, 12.2 ];
const AMR_WB_FRAME_SIZES = [ 17, 23, 32, 36, 40, 46, 50, 58, 60, 5 ];
const AMR_WB_BIT_RATES = [ 6.6, 8.85, 12.65, 14.25, 15.85, 18.25, 19.85, 23.05, 23.85 ];
const AMR_FRAME_DURATION = 0.02;

function parseAmr(reader) {
    const results = new ResultNode("AMR structure");
    try {
        const signature = [ "#!AMR\n", "#!AMR-WB\n", "#!AMR_MC1.0\n", "#!AMR-WB_MC1.0\n" ].find((text) => reader.matches(0, text));
        if (!signature) {
            throw new Error("This is not a valid AMR file.");
        }
        const isWide = signature.includes("WB");
        let position = signature.length, channels = 1;
        if (signature.includes("MC")) {
            channels = reader.uintBeAt(position) & 0xF;
            position += 4;
        }
        results.add("Type", isWide ? "Wideband (AMR-WB)" : "Narrowband (AMR-NB)");
        results.add("Sample rate", (isWide ? 16000 : 8000) + " Hz");
        results.add("Channels", channels);

        const sizes = isWide ? AMR_WB_FRAME_SIZES : AMR_FRAME_SIZES, rates = isWide ? AMR_WB_BIT_RATES : AMR_BIT_RATES;
        const counts = new Map();
        let frames = 0;
        while (position < reader.length()) {
            const type = (reader.byteAt(position) >> 3) & 0xF;
            position += 1 + (sizes[type] || 0);
            if (position > reader.length()) {
                reader.addWarning("The file is truncated.");
                break;
            }
            counts.set(type, (counts.get(type) || 0) + 1);
            frames++;
        }
        const node = results.add("Frames", frames);
        Array.from(counts.keys()).sort((a, b) => a - b).forEach((type) => {
            node.add(rates[type] ? rates[type] + " kbps" : type < sizes.length ? "Silence" : type >= 14 ? "Lost or empty" : "Reserved", counts.get(type));
        });
        results.add("Duration", formatDuration(frames / Math.max(1, channels) * AMR_FRAME_DURATION));
    } catch (e) {
        reader.addWarning("Error while reading AMR: " + e);
    }
    return results;
}
