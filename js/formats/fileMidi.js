/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

const MIDI_FORMATS = [ "Single track", "Several tracks at the same time", "Several independent tracks" ];

const MIDI_META_NAMES = {
    0x00: "Sequence number", 0x01: "Text", 0x02: "Copyright", 0x03: "Name", 0x04: "Instrument", 0x05: "Lyrics", 0x06: "Marker", 0x07: "Cue point", 0x08: "Program name", 0x09: "Device name",
    0x20: "Channel prefix", 0x21: "Port", 0x2F: "End of track", 0x51: "Tempo", 0x54: "SMPTE offset", 0x58: "Time signature", 0x59: "Key signature", 0x7F: "Sequencer data"
};

const MIDI_KEYS = [ "C♭", "G♭", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯" ];
const MIDI_MINOR_KEYS = [ "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E", "B", "F♯", "C♯", "G♯", "D♯", "A♯" ];

const MIDI_INSTRUMENTS = ("Acoustic grand piano,Bright acoustic piano,Electric grand piano,Honky-tonk piano,Electric piano 1,Electric piano 2,Harpsichord,Clavinet,Celesta,Glockenspiel,Music box,Vibraphone,Marimba,Xylophone,"
    + "Tubular bells,Dulcimer,Drawbar organ,Percussive organ,Rock organ,Church organ,Reed organ,Accordion,Harmonica,Tango accordion,Nylon guitar,Steel guitar,Jazz guitar,Clean guitar,Muted guitar,Overdriven guitar,"
    + "Distorted guitar,Guitar harmonics,Acoustic bass,Fingered bass,Picked bass,Fretless bass,Slap bass 1,Slap bass 2,Synth bass 1,Synth bass 2,Violin,Viola,Cello,Contrabass,Tremolo strings,Pizzicato strings,Harp,"
    + "Timpani,String ensemble 1,String ensemble 2,Synth strings 1,Synth strings 2,Choir aahs,Voice oohs,Synth voice,Orchestra hit,Trumpet,Trombone,Tuba,Muted trumpet,French horn,Brass section,Synth brass 1,Synth brass 2,"
    + "Soprano sax,Alto sax,Tenor sax,Baritone sax,Oboe,English horn,Bassoon,Clarinet,Piccolo,Flute,Recorder,Pan flute,Blown bottle,Shakuhachi,Whistle,Ocarina,Square lead,Sawtooth lead,Calliope lead,Chiff lead,"
    + "Charang lead,Voice lead,Fifths lead,Bass and lead,New age pad,Warm pad,Polysynth pad,Choir pad,Bowed pad,Metallic pad,Halo pad,Sweep pad,Rain,Soundtrack,Crystal,Atmosphere,Brightness,Goblins,Echoes,Sci-fi,Sitar,"
    + "Banjo,Shamisen,Koto,Kalimba,Bagpipe,Fiddle,Shanai,Tinkle bell,Agogo,Steel drums,Woodblock,Taiko drum,Melodic tom,Synth drum,Reverse cymbal,Guitar fret noise,Breath noise,Seashore,Bird tweet,Telephone ring,"
    + "Helicopter,Applause,Gunshot").split(",");

const MIDI_NOTE_NAMES = [ "C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B" ];

// The percussion channel, counted from 0
const MIDI_DRUM_CHANNEL = 9;
const MIDI_DEFAULT_TEMPO = 500000;
const MIDI_MAX_EVENTS = 2000000;

// The data can also be in a RIFF file, in which case the reader covers only the part with the MIDI data.
function parseMidi(reader) {
    const results = new ResultNode("MIDI structure");
    try {
        const headerSize = reader.uintBeAt(4), format = reader.ushortBeAt(8), trackCount = reader.ushortBeAt(10), division = reader.ushortBeAt(12);
        const isTimeCode = (division & 0x8000) !== 0, framesPerSecond = 256 - (division >> 8), ticks = isTimeCode ? (division & 0xFF) * framesPerSecond : division;
        results.add("Type", describeEnum(format, MIDI_FORMATS));
        results.add("Tracks", trackCount);
        results.add("Time resolution", isTimeCode ? (division & 0xFF) + " ticks per frame, " + framesPerSecond + " frames per second" : division + " ticks per quarter note");
        if (ticks === 0) {
            throw new Error("The time resolution is invalid.");
        }

        const tracks = [];
        let position = 8 + headerSize;
        while (position + 8 <= reader.length() && tracks.length < 1000) {
            const type = reader.getAsciiStringAt(position, 4), size = reader.uintBeAt(position + 4), start = position + 8;
            if (!/^[\x20-\x7E]{4}$/.test(type)) {
                results.add("Data after the last track", (reader.length() - position) + " bytes");
                break;
            }
            const node = results.add(type === "MTrk" ? "Track " + (tracks.length + 1) : "Chunk " + type, size + " bytes");
            if (type === "MTrk") {
                if (start + size > reader.length()) {
                    reader.addWarning("Track " + (tracks.length + 1) + " is truncated.");
                }
                const track = midiReadTrack(reader, start, Math.min(size, reader.length() - start));
                tracks.push(track);
                midiDescribeTrack(node, track);
            }
            position = start + size;
        }

        // Independent tracks are played one after the other.
        const groups = format === 2 ? tracks.map((track) => [ track ]) : [ tracks ];
        const notes = [];
        let duration = 0;
        groups.forEach((group) => {
            const player = new MidiPlayer(group, ticks, isTimeCode);
            player.notes.forEach((note) => notes.push(Object.assign(note, { start: note.start + duration, end: note.end + duration })));
            duration += player.duration;
        });
        results.add("Notes", notes.length);
        results.add("Duration", formatDuration(duration));
        if (duration > MIDI_SYNTH_MAX_SECONDS) {
            reader.addWarning("Only the first " + MIDI_SYNTH_MAX_SECONDS / 60 + " minutes can be played.");
        }
        if (notes.length > 0) {
            reader.setContent({ type: "audio", blob: midiSynthesize(notes, duration) });
        }
    } catch (e) {
        reader.addWarning("Error while reading MIDI: " + e);
    }
    return results;
}

// Returns the events of a track, each as { time (in ticks), status, data }. Meta events have a type instead of a status.
function midiReadTrack(reader, start, size) {
    const events = [], stream = new DataStream(reader, start), end = start + size;
    const readNumber = () => {
        let value = 0, b;
        do {
            b = stream.readByte();
            value = value * 128 + (b & 0x7F);
        } while (b & 0x80 && value < 0x10000000);
        return value;
    };
    let time = 0, status = 0;
    try {
        while (stream.position < end && events.length < MIDI_MAX_EVENTS) {
            time += readNumber();
            const b = reader.byteAt(stream.position);
            if (b & 0x80) {
                stream.skip(1);
            }
            if (b === 0xFF) {
                const type = stream.readByte(), length = readNumber();
                events.push({ time, type, data: reader.bytesAt(stream.position, length).slice(0, 4096) });
                stream.skip(length);
                if (type === 0x2F) {
                    break;
                }
            } else if (b === 0xF0 || b === 0xF7) {
                const length = readNumber();
                events.push({ time, status: b, data: reader.bytesAt(stream.position, length).slice(0, 256), length });
                stream.skip(length);
            } else {
                // Without a new status, the previous one still applies.
                status = b & 0x80 ? b : status;
                if (status < 0x80 || status >= 0xF0) {
                    throw new Error("There is an invalid event at offset " + stream.position + ".");
                }
                const first = stream.readByte(), hasSecond = status < 0xC0 || status >= 0xE0;
                events.push({ time, status, data: [ first, hasSecond ? stream.readByte() : 0 ] });
            }
        }
    } catch (e) {
        reader.addWarning("A track is damaged: " + (e.message || e));
    }
    return events;
}

function midiDescribeTrack(node, events) {
    const channels = new Set(), instruments = new Set();
    let notes = 0, lowest = 127, highest = 0;
    const metas = [], lyrics = [];
    for (const { time, type, status, data, length } of events) {
        if (type !== undefined) {
            if (type === 0x05 || type === 0x01 && data[0] === 0x40 || lyrics.length > 0 && type === 0x01) {
                lyrics.push(decodeText(data));
            }
            metas.push([ time, MIDI_META_NAMES[type] || "Unknown (" + toHex(type, 2) + ")", midiDescribeMeta(type, data) ]);
        } else if (status >= 0xF0) {
            metas.push([ time, "System exclusive", length + " bytes, " + formatHexBytes(data, 16) ]);
        } else {
            const channel = status & 0xF, kind = status >> 4;
            channels.add(channel);
            if (kind === 9 && data[1] > 0) {
                notes++;
                lowest = Math.min(lowest, data[0]);
                highest = Math.max(highest, data[0]);
            } else if (kind === 0xC) {
                instruments.add(channel === MIDI_DRUM_CHANNEL ? "Percussion" : MIDI_INSTRUMENTS[data[0] & 0x7F]);
            }
        }
    }
    const name = metas.find(([ , key ]) => key === "Name");
    if (name && name[2]) {
        node.value = name[2] + " (" + node.value + ")";
    }
    node.add("Events", events.length);
    if (channels.size > 0) {
        node.add("Channels", Array.from(channels).sort((a, b) => a - b).map((channel) => channel + 1).join(", "));
    }
    if (instruments.size > 0) {
        node.add("Instruments", Array.from(instruments).join(", "));
    }
    if (notes > 0) {
        const describe = (key) => MIDI_NOTE_NAMES[key % 12] + (Math.floor(key / 12) - 1);
        node.add("Notes", notes + ", from " + describe(lowest) + " to " + describe(highest));
    }
    if (lyrics.length > 0) {
        // Slashes and backslashes stand for new lines in karaoke files.
        node.add("Lyrics", lyrics.join("").replace(/[\\/]/g, " / ").trim());
    }
    if (metas.length > 0) {
        const child = node.add("Other events", metas.length);
        addLimited(child, metas.length, (i) => {
            child.add("At " + metas[i][0], metas[i][1] + (metas[i][2] ? ": " + metas[i][2] : ""));
        }, 500);
    }
}

function midiDescribeMeta(type, data) {
    if (type >= 1 && type <= 9) {
        return decodeText(data).trim();
    }
    switch (type) {
        case 0x51:
            return data.length >= 3 ? formatNumber(60000000 / (data[0] << 16 | data[1] << 8 | data[2]), 2) + " beats per minute" : "";
        case 0x58:
            return data.length >= 2 ? data[0] + "/" + (1 << data[1]) : "";
        case 0x59: {
            const sharps = data[0] << 24 >> 24;
            return data.length >= 2 && Math.abs(sharps) <= 7 ? (data[1] ? MIDI_MINOR_KEYS : MIDI_KEYS)[sharps + 7] + (data[1] ? " minor" : " major") : "";
        }
        case 0x2F:
            return "";
    }
    return formatHexBytes(data, 16);
}

// Converts the events of several tracks to notes with their times in seconds.
class MidiPlayer {

    constructor(tracks, ticks, isTimeCode) {
        this.notes = [];
        this.duration = 0;
        // A stable sort, so that events of the same time stay in order
        const events = tracks.flat().sort((a, b) => a.time - b.time);
        const channels = Array.from({ length: 16 }, () => ({ program: 0, volume: 100, expression: 127, pan: 64, bend: 0, isSustained: false, active: new Map(), held: [] }));
        let time = 0, lastTick = 0, tempo = isTimeCode ? 1000000 : MIDI_DEFAULT_TEMPO;
        const finish = (note) => { note.end = Math.max(time, note.start + 0.02); };
        for (const { time: tick, type, status, data } of events) {
            time += (tick - lastTick) * tempo / ticks / 1000000;
            lastTick = tick;
            if (type === 0x51 && data.length >= 3 && !isTimeCode) {
                tempo = data[0] << 16 | data[1] << 8 | data[2];
            }
            if (type !== undefined || status >= 0xF0) {
                continue;
            }
            const index = status & 0xF, channel = channels[index], kind = status >> 4, [ first, second ] = data;
            if (kind === 8 || kind === 9) {
                const previous = channel.active.get(first);
                if (previous) {
                    channel.active.delete(first);
                    if (channel.isSustained && kind === 8 || channel.isSustained && second === 0) {
                        channel.held.push(previous);
                    } else {
                        finish(previous);
                    }
                }
                if (kind === 9 && second > 0) {
                    const note = { start: time, end: Infinity, key: first + channel.bend, velocity: second / 127, volume: channel.volume * channel.expression / 16129, pan: (channel.pan - 64) / 64,
                        program: channel.program, isDrum: index === MIDI_DRUM_CHANNEL };
                    channel.active.set(first, note);
                    this.notes.push(note);
                }
            } else if (kind === 0xC) {
                channel.program = first & 0x7F;
            } else if (kind === 0xE) {
                // Bends are applied only to the notes that follow. The usual range is two semitones.
                channel.bend = index === MIDI_DRUM_CHANNEL ? 0 : ((second << 7 | first) - 8192) / 4096;
            } else if (kind === 0xB) {
                if (first === 7) {
                    channel.volume = second;
                } else if (first === 10) {
                    channel.pan = second;
                } else if (first === 11) {
                    channel.expression = second;
                } else if (first === 64) {
                    channel.isSustained = second >= 64;
                    if (!channel.isSustained) {
                        channel.held.forEach(finish);
                        channel.held = [];
                    }
                } else if (first === 120 || first === 123) {
                    channel.active.forEach(finish);
                    channel.active.clear();
                }
            }
        }
        this.duration = time;
        this.notes.forEach((note) => { note.end = Math.min(note.end, Math.max(time, note.start + 0.02)); });
    }
}
