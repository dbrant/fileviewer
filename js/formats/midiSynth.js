/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Turns the notes of a MIDI file into sound, using a few simple waveforms in place of real instruments. This is meant
 to give an impression of the music, rather than to sound like a real synthesizer.
 */

const MIDI_SYNTH_RATE = 22050;
const MIDI_SYNTH_MAX_SECONDS = 20 * 60;
const MIDI_SYNTH_TABLE_SIZE = 2048;
// How long a sound without sustain can last, in seconds
const MIDI_SYNTH_MAX_DECAY = 6;

/*
 For each family of 8 instruments in General MIDI: the strengths of the harmonics, the time until a note reaches its
 full level, how fast it decays (as the time to fall by half, or 0 if it doesn't), and how long it takes to end.
 */
const MIDI_SYNTH_FAMILIES = [
    { harmonics: [ 1, 0.5, 0.3, 0.2, 0.1, 0.06 ], attack: 0.004, halfLife: 0.7, release: 0.15 },         // Piano
    { harmonics: [ 1, 0, 0.4, 0, 0, 0.15 ], attack: 0.002, halfLife: 0.4, release: 0.3 },               // Chromatic percussion
    { harmonics: [ 1, 0.8, 0.5, 0.5, 0, 0.3, 0, 0.3 ], attack: 0.01, halfLife: 0, release: 0.05 },       // Organ
    { harmonics: [ 1, 0.6, 0.5, 0.3, 0.2, 0.15, 0.1 ], attack: 0.003, halfLife: 0.5, release: 0.1 },    // Guitar
    { harmonics: [ 1, 0.6, 0.25, 0.1 ], attack: 0.005, halfLife: 0.8, release: 0.08 },                  // Bass
    { harmonics: [ 1, 0.6, 0.45, 0.3, 0.25, 0.2, 0.1 ], attack: 0.08, halfLife: 0, release: 0.2 },      // Strings
    { harmonics: [ 1, 0.5, 0.4, 0.25, 0.2, 0.1 ], attack: 0.1, halfLife: 0, release: 0.25 },            // Ensemble
    { harmonics: [ 1, 0.8, 0.7, 0.5, 0.35, 0.25, 0.15 ], attack: 0.03, halfLife: 0, release: 0.08 },    // Brass
    { harmonics: [ 1, 0.2, 0.6, 0.15, 0.4, 0.1, 0.2 ], attack: 0.03, halfLife: 0, release: 0.08 },      // Reed
    { harmonics: [ 1, 0.25, 0.1 ], attack: 0.04, halfLife: 0, release: 0.1 },                           // Pipe
    { harmonics: [ 1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14, 0.12 ], attack: 0.01, halfLife: 0, release: 0.1 }, // Synthesizer lead
    { harmonics: [ 1, 0.4, 0.3, 0.1 ], attack: 0.2, halfLife: 0, release: 0.5 },                        // Synthesizer pad
    { harmonics: [ 1, 0.3, 0.4, 0.2, 0.2 ], attack: 0.1, halfLife: 2, release: 0.4 },                   // Synthesizer effects
    { harmonics: [ 1, 0.7, 0.5, 0.4, 0.2, 0.2 ], attack: 0.003, halfLife: 0.4, release: 0.15 },         // Ethnic
    { harmonics: [ 1, 0, 0.5, 0, 0.2 ], attack: 0.002, halfLife: 0.15, release: 0.1 },                  // Percussive
    { harmonics: [ 1, 0.5, 0.4 ], attack: 0.05, halfLife: 0.5, release: 0.2 }                           // Sound effects
];

// Percussion, by note: { pitch (Hz), how much of it is noise, halfLife }
const MIDI_SYNTH_DRUMS = {
    35: [ 55, 0.05, 0.08 ], 36: [ 60, 0.08, 0.07 ], 37: [ 800, 0.5, 0.015 ], 38: [ 180, 0.75, 0.06 ], 39: [ 900, 0.95, 0.05 ], 40: [ 200, 0.8, 0.06 ], 41: [ 80, 0.1, 0.12 ], 42: [ 8000, 1, 0.02 ], 43: [ 95, 0.1, 0.12 ],
    44: [ 8000, 1, 0.025 ], 45: [ 110, 0.1, 0.12 ], 46: [ 8000, 1, 0.15 ], 47: [ 130, 0.1, 0.12 ], 48: [ 155, 0.1, 0.12 ], 49: [ 6000, 1, 0.45 ], 50: [ 180, 0.1, 0.12 ], 51: [ 5000, 0.85, 0.35 ], 52: [ 5000, 1, 0.4 ],
    53: [ 2500, 0.4, 0.3 ], 54: [ 7000, 0.9, 0.06 ], 55: [ 6500, 1, 0.25 ], 56: [ 560, 0.05, 0.07 ], 57: [ 6000, 1, 0.45 ], 59: [ 5000, 0.85, 0.35 ], 60: [ 400, 0.05, 0.06 ], 61: [ 300, 0.05, 0.08 ], 62: [ 350, 0.1, 0.04 ],
    63: [ 330, 0.05, 0.1 ], 64: [ 220, 0.05, 0.1 ], 65: [ 450, 0.05, 0.1 ], 66: [ 330, 0.05, 0.1 ], 67: [ 900, 0.02, 0.08 ], 68: [ 700, 0.02, 0.08 ], 69: [ 7000, 1, 0.03 ], 70: [ 7500, 1, 0.03 ], 75: [ 2400, 0.02, 0.03 ],
    76: [ 1100, 0.02, 0.04 ], 77: [ 800, 0.02, 0.05 ], 80: [ 4500, 0.02, 0.05 ], 81: [ 4500, 0.02, 0.4 ]
};

/*
 Each note is { start, end (in seconds), key, velocity, volume, pan, program, isDrum }, where the velocity and volume
 are from 0 to 1, and the pan from -1 to 1. Returns a WAV file as a Blob.
 */
function midiSynthesize(notes, duration) {
    const length = Math.ceil((Math.min(duration, MIDI_SYNTH_MAX_SECONDS) + 1) * MIDI_SYNTH_RATE);
    const left = new Float32Array(length), right = new Float32Array(length);
    const tables = MIDI_SYNTH_FAMILIES.map(({ harmonics }) => midiCreateTables(harmonics));
    let random = 1;
    for (const { start, end, key, velocity, volume, pan, program, isDrum } of notes) {
        const first = Math.floor(start * MIDI_SYNTH_RATE), level = velocity * velocity * volume * 0.2;
        if (first >= length || level <= 0) {
            continue;
        }
        const leftLevel = level * Math.min(1, 1 - pan), rightLevel = level * Math.min(1, 1 + pan);
        if (isDrum) {
            const [ pitch, noise, halfLife ] = MIDI_SYNTH_DRUMS[key] || [ 1000, 0.5, 0.05 ], decay = Math.pow(0.5, 1 / halfLife / MIDI_SYNTH_RATE);
            const last = Math.min(length, first + Math.ceil(halfLife * 9 * MIDI_SYNTH_RATE)), step = 2 * Math.PI * pitch / MIDI_SYNTH_RATE;
            let envelope = 2, phase = 0, previous = 0;
            for (let i = first; i < last; i++) {
                random = Math.imul(random, 1103515245) + 12345 | 0;
                const white = random / 0x80000000;
                // The difference between random values leaves out the lower frequencies.
                const value = envelope * (noise * (pitch > 2000 ? (white - previous) * 0.7 : white) + (1 - noise) * Math.sin(phase));
                previous = white;
                // The pitch of a drum falls while it sounds.
                phase += pitch < 300 ? step * (0.6 + envelope * 0.4) : step;
                envelope *= decay;
                left[i] += value * leftLevel;
                right[i] += value * rightLevel;
            }
            continue;
        }
        const family = program >> 3, { attack, halfLife, release } = MIDI_SYNTH_FAMILIES[family];
        const frequency = 440 * Math.pow(2, (key - 69) / 12), step = frequency / MIDI_SYNTH_RATE * MIDI_SYNTH_TABLE_SIZE;
        const table = midiChooseTable(tables[family], frequency);
        // Higher notes of struck and plucked instruments are shorter.
        const decay = halfLife > 0 ? Math.pow(0.5, 1 / (halfLife * Math.pow(2, (60 - key) / 24)) / MIDI_SYNTH_RATE) : 1;
        const soundEnd = halfLife > 0 ? Math.min(end, start + MIDI_SYNTH_MAX_DECAY) : end;
        const releaseStart = Math.max(first + 1, Math.floor(soundEnd * MIDI_SYNTH_RATE)), releaseSize = release * MIDI_SYNTH_RATE;
        const last = Math.min(length, Math.floor(releaseStart + releaseSize)), attackSize = attack * MIDI_SYNTH_RATE;
        let phase = 0, envelope = 1;
        for (let i = first; i < last; i++) {
            const age = i - first;
            let value = table[phase & (MIDI_SYNTH_TABLE_SIZE - 1)] * envelope;
            if (age < attackSize) {
                value *= age / attackSize;
            }
            if (i >= releaseStart) {
                value *= 1 - (i - releaseStart) / releaseSize;
            }
            phase += step;
            envelope *= decay;
            left[i] += value * leftLevel;
            right[i] += value * rightLevel;
        }
    }

    let peak = 0;
    for (let i = 0; i < length; i++) {
        peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    }
    const samples = new Int16Array(length * 2), scale = peak > 0 ? 30000 / peak : 0;
    for (let i = 0; i < length; i++) {
        samples[i * 2] = left[i] * scale;
        samples[i * 2 + 1] = right[i] * scale;
    }
    return encodeWav([ samples ], 2, MIDI_SYNTH_RATE);
}

// Returns one period of a sound with one harmonic, with the first two, and so on.
function midiCreateTables(harmonics) {
    const total = harmonics.reduce((sum, strength) => sum + strength, 0), current = new Float32Array(MIDI_SYNTH_TABLE_SIZE);
    return harmonics.map((strength, n) => {
        for (let i = 0; i < MIDI_SYNTH_TABLE_SIZE; i++) {
            current[i] += Math.sin(2 * Math.PI * (n + 1) * i / MIDI_SYNTH_TABLE_SIZE) * strength / total;
        }
        return current.slice();
    });
}

// Harmonics above half of the sample rate would turn into wrong notes.
function midiChooseTable(tables, frequency) {
    return tables[Math.max(1, Math.min(tables.length, Math.floor(MIDI_SYNTH_RATE / 2 / frequency))) - 1];
}
