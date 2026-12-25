/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 An interpreter for PostScript: https://www.adobe.com/jp/print/postscript/pdfs/PLRM.pdf
 Numbers, booleans and null are represented by the ones of JavaScript, and other objects by the classes below. What is drawn is
 collected by PsGraphics as SVG.
 */

const PS_MAX_STEPS = 60000000, PS_MAX_TIME = 20000, PS_MAX_STACK = 100000, PS_MAX_SIZE = 1 << 24;

const PS_MARK = { type: "marktype" }, PS_END = {}, PS_EXIT = {}, PS_QUIT = {}, PS_STOP = {};

class PsError extends Error {
    constructor(name, detail) {
        super(name + (detail ? " in " + detail : ""));
        this.psName = name;
    }
}

// Thrown when a program takes too long
class PsLimitError extends Error {}

class PsName {
    constructor(name, isExecutable) {
        this.name = name;
        this.isExecutable = isExecutable;
    }
}

// Names with the same text are the same object, separately for the executable ones.
const psNames = [ new Map(), new Map() ];

function psName(name, isExecutable = false) {
    const map = psNames[isExecutable ? 1 : 0];
    let result = map.get(name);
    if (!result) {
        result = new PsName(name, isExecutable);
        map.set(name, result);
    }
    return result;
}

class PsOperator {
    constructor(name, run) {
        this.name = name;
        this.run = run;
    }
}

// Parts of arrays and strings share their values with the whole.
class PsArray {
    constructor(items, isExecutable = false, offset = 0, length = items.length) {
        this.items = items;
        this.isExecutable = isExecutable;
        this.offset = offset;
        this.length = length;
    }

    get(i) {
        return this.items[this.offset + i];
    }

    toList() {
        return this.items.slice(this.offset, this.offset + this.length);
    }
}

class PsString {
    constructor(bytes, isExecutable = false, offset = 0, length = bytes.length) {
        this.bytes = bytes;
        this.isExecutable = isExecutable;
        this.offset = offset;
        this.length = length;
    }

    getBytes() {
        return this.bytes.subarray(this.offset, this.offset + this.length);
    }

    toString() {
        return psDecode(this.getBytes());
    }
}

function psDecode(bytes) {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x4000) {
        text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000));
    }
    return text;
}

function psString(text) {
    return new PsString(Uint8Array.from(text, (character) => character.charCodeAt(0)));
}

// Keys are strings for names and strings, and other values are used directly.
class PsDict {
    constructor(entries) {
        this.map = new Map(entries);
        this.capacity = 0;
        this.isExecutable = false;
        this.isGlobal = false;
        // The number of the last "save" for which there is a copy
        this.saveId = 0;
    }

    get(key) {
        return this.map.get(key);
    }

    set(key, value) {
        this.map.set(key, value);
    }

    has(key) {
        return this.map.has(key);
    }
}

function psKey(object) {
    return object instanceof PsName ? object.name : object instanceof PsString ? object.toString() : object;
}

// A source of bytes. The read function returns the next byte, or -1 at the end.
class PsFile {
    constructor(bytes, position = 0) {
        this.bytes = bytes;
        this.position = position;
        this.isExecutable = false;
    }

    read() {
        return this.position < this.bytes.length ? this.bytes[this.position++] : -1;
    }

    peek() {
        return this.position < this.bytes.length ? this.bytes[this.position] : -1;
    }

    readBytes(count) {
        const start = this.position, end = Math.min(this.bytes.length, start + count);
        this.position = end;
        return this.bytes.subarray(start, end);
    }

    close() {
        this.position = this.bytes.length;
    }

    getAvailable() {
        return this.bytes.length - this.position;
    }
}

// The bytes of another file, which are decoded when the first one is needed
class PsFilter extends PsFile {
    constructor(decode) {
        super(new Uint8Array(0));
        this.decode = decode;
    }

    // Returns the data of a JPEG image that hasn't been read yet, if it has the given size. Otherwise returns null.
    takeJpeg(width, height, count) {
        if (!this.decode || !this.jpegSource) {
            return null;
        }
        const jpeg = psReadJpeg(this.jpegSource);
        this.jpegSource = null;
        this.decode = () => psDecodeJpeg(jpeg);
        for (let i = 2; i + 9 < jpeg.length && jpeg[i] === 0xFF; i += 2 + (jpeg[i + 2] << 8 | jpeg[i + 3])) {
            const marker = jpeg[i + 1];
            if (marker >= 0xC0 && marker <= 0xC2) {
                return (jpeg[i + 5] << 8 | jpeg[i + 6]) === height && (jpeg[i + 7] << 8 | jpeg[i + 8]) === width && jpeg[i + 9] === count ? jpeg : null;
            }
        }
        return null;
    }

    load() {
        const { decode } = this;
        if (decode) {
            this.decode = null;
            this.bytes = decode();
        }
    }

    read() {
        this.load();
        return super.read();
    }

    peek() {
        this.load();
        return super.peek();
    }

    readBytes(count) {
        this.load();
        return super.readBytes(count);
    }

    close() {
        this.load();
        super.close();
    }

    getAvailable() {
        this.load();
        return super.getAvailable();
    }
}

// The encrypted part of a font. It must be read byte by byte, because only the program in it knows where it ends.
class PsDecryptedFile extends PsFile {
    constructor(source) {
        super(new Uint8Array(0));
        this.source = source;
        while ([ 9, 10, 13, 32 ].includes(source.peek())) {
            source.read();
        }
        const start = source.bytes ? source.bytes.subarray(source.position, source.position + 4) : [];
        this.isText = start.length === 4 && Array.from(start).every((byte) => psDigit(byte) < 16);
        this.key = 55665;
        this.next = -2;
        this.isClosed = false;
        for (let i = 0; i < 4; i++) {
            this.read();
        }
    }

    readSource() {
        if (!this.isText) {
            return this.source.read();
        }
        let value = 0;
        for (let digits = 0; digits < 2;) {
            const byte = this.source.read(), digit = psDigit(byte);
            if (byte < 0) {
                return -1;
            }
            if (digit < 16) {
                value = value * 16 + digit;
                digits++;
            }
        }
        return value;
    }

    peek() {
        if (this.next === -2) {
            const cipher = this.isClosed ? -1 : this.readSource();
            this.next = cipher < 0 ? -1 : cipher ^ this.key >> 8;
            this.key = (cipher + this.key) * 52845 + 22719 & 0xFFFF;
        }
        return this.next;
    }

    read() {
        const byte = this.peek();
        if (byte >= 0) {
            this.next = -2;
        }
        return byte;
    }

    readBytes(count) {
        const result = [];
        while (result.length < count && this.peek() >= 0) {
            result.push(this.read());
        }
        return Uint8Array.from(result);
    }

    close() {
        this.isClosed = true;
        this.next = -1;
    }

    getAvailable() {
        return -1;
    }
}

function psDigit(byte) {
    return byte >= 0x30 && byte <= 0x39 ? byte - 0x30 : byte >= 0x41 && byte <= 0x5A ? byte - 0x37 : byte >= 0x61 && byte <= 0x7A ? byte - 0x57 : 99;
}

// 1 for white space, 2 for delimiters
const PS_CHARACTERS = (function() {
    const table = new Uint8Array(256);
    [ 0, 9, 10, 12, 13, 32 ].forEach((byte) => table[byte] = 1);
    Array.from("()<>[]{}/%").forEach((character) => table[character.charCodeAt(0)] = 2);
    return table;
})();

class PostScript {
    // The graphics receive everything that is drawn.
    constructor(graphics) {
        this.graphics = graphics;
        graphics.interpreter = this;
        this.stack = [];
        this.size = 0;
        // The size of the stack before the operator that is running
        this.startSize = 0;
        this.steps = 0;
        this.startTime = Date.now();
        this.files = [];
        this.isGlobal = false;
        // Each "save" has a list of the dictionaries and arrays that were changed since then, with their previous contents.
        this.saves = [];
        this.lastSaveId = 0;
        this.isPacking = false;
        this.random = 1;
        this.systemDict = new PsDict();
        this.globalDict = new PsDict();
        this.globalDict.isGlobal = true;
        this.userDict = new PsDict();
        this.errorDict = new PsDict();
        this.lastError = new PsDict([ [ "newerror", false ], [ "errorname", null ], [ "command", null ], [ "ostack", null ], [ "errorinfo", null ] ]);
        this.fonts = new PsDict();
        this.resources = new Map();
        this.dictionaries = [ this.systemDict, this.globalDict, this.userDict ];
        for (const operators of [ PS_OPERATORS, PS_GRAPHICS_OPERATORS ]) {
            for (const [ name, run ] of Object.entries(operators)) {
                this.systemDict.set(name, new PsOperator(name, run));
            }
        }
        Object.entries({
            systemdict: this.systemDict, globaldict: this.globalDict, userdict: this.userDict, errordict: this.errorDict, "$error": this.lastError, FontDirectory: this.fonts, GlobalFontDirectory: this.fonts, SharedFontDirectory: this.fonts,
            statusdict: new PsDict([ [ "product", psString("Viewer") ], [ "revision", 1 ], [ "jobname", psString("") ] ]), "true": true, "false": false, "null": null, languagelevel: 3, version: psString("3010"), product: psString("Viewer"), revision: 1, serialnumber: 0,
            StandardEncoding: new PsArray(STANDARD_ENCODING.map((name) => psName(name))), ISOLatin1Encoding: new PsArray(PS_LATIN_ENCODING.map((name) => psName(name)))
        }).forEach(([ key, value ]) => this.systemDict.set(key, value));
        this.resources.set("ProcSet", new Map([ [ "FontSetInit", new PsDict([ [ "StartData", new PsOperator("StartData", (ps) => {
            const size = ps.popCount(), name = ps.popKey();
            ps.graphics.defineCffFont(name, ps.files[ps.files.length - 1].readBytes(size).slice());
        }) ] ]) ] ]));
        for (const name of [ "handleerror", "undefined", "typecheck", "rangecheck", "stackunderflow", "undefinedresult", "invalidfont" ]) {
            this.errorDict.set(name, new PsOperator(name, () => {}));
        }
    }

    // Stack

    push(value) {
        if (this.size >= PS_MAX_STACK) {
            throw new PsError("stackoverflow");
        }
        this.stack[this.size++] = value;
    }

    // The value stays in the list, so that it can be restored after an error.
    pop() {
        if (this.size === 0) {
            throw new PsError("stackunderflow");
        }
        return this.stack[--this.size];
    }

    peek(index = 0) {
        if (index < 0 || index >= this.size) {
            throw new PsError("stackunderflow");
        }
        return this.stack[this.size - 1 - index];
    }

    popNumber() {
        const value = this.pop();
        if (typeof value !== "number") {
            throw new PsError("typecheck");
        }
        return value;
    }

    popCount(max = PS_MAX_SIZE) {
        const value = this.popNumber();
        if (!(value >= 0 && value <= max)) {
            throw new PsError("rangecheck");
        }
        return Math.trunc(value);
    }

    // Returns numbers in the order in which they were pushed.
    popNumbers(count) {
        const result = new Array(count);
        for (let i = count - 1; i >= 0; i--) {
            result[i] = this.popNumber();
        }
        return result;
    }

    popType(Type) {
        const value = this.pop();
        if (!(value instanceof Type)) {
            throw new PsError("typecheck");
        }
        return value;
    }

    popKey() {
        return psKey(this.pop());
    }

    // Returns the numbers of an array.
    popList(length) {
        const list = this.popType(PsArray).toList();
        if (list.some((value) => typeof value !== "number") || (length !== undefined && list.length !== length)) {
            throw new PsError(length !== undefined && list.length !== length ? "rangecheck" : "typecheck");
        }
        return list;
    }

    // Memory

    save() {
        this.saves.push({ id: ++this.lastSaveId, changes: [], depth: this.graphics.states.length });
        this.graphics.save(true);
    }

    // Must be called before a dictionary, or the list of an array, is changed.
    keepForRestore(target) {
        const current = this.saves[this.saves.length - 1];
        if (current && !target.isGlobal && (target.saveId || 0) !== current.id) {
            current.changes.push({ target, saveId: target.saveId, content: target instanceof PsDict ? new Map(target.map) : target.slice() });
            target.saveId = current.id;
        }
    }

    restore(id) {
        const index = this.saves.findIndex((save) => save.id === id);
        if (index < 0) {
            throw new PsError("invalidrestore");
        }
        const { depth } = this.saves[index];
        while (this.saves.length > index) {
            for (const { target, saveId, content } of this.saves.pop().changes.reverse()) {
                if (target instanceof PsDict) {
                    target.map = content;
                } else {
                    content.forEach((value, i) => target[i] = value);
                }
                target.saveId = saveId;
            }
        }
        this.graphics.restoreAll(depth);
    }

    setItem(array, index, value) {
        this.keepForRestore(array.items);
        array.items[array.offset + index] = value;
    }

    // Names

    lookup(key) {
        const { dictionaries } = this;
        for (let i = dictionaries.length - 1; i >= 0; i--) {
            const value = dictionaries[i].map.get(key);
            if (value !== undefined) {
                return value;
            }
        }
        return undefined;
    }

    // Running

    checkLimits() {
        if (this.steps > PS_MAX_STEPS || Date.now() - this.startTime > PS_MAX_TIME) {
            throw new PsLimitError("The program takes too long.");
        }
    }

    // Runs an object like one that is found in a file or procedure.
    execute(object) {
        if (object instanceof PsName && object.isExecutable) {
            this.startSize = this.size;
            const value = this.lookup(object.name);
            if (value === undefined) {
                this.handleError(new PsError("undefined", object.name), this.size, object);
                return;
            }
            this.run(value);
        } else if (object instanceof PsOperator) {
            this.run(object);
        } else {
            this.push(object);
        }
    }

    // Runs an object that was looked up, or given to an operator. Procedures are run too.
    run(object) {
        if (object instanceof PsOperator) {
            if ((++this.steps & 0xFFF) === 0) {
                this.checkLimits();
            }
            const startSize = this.startSize = this.size;
            this.operator = object;
            try {
                object.run(this);
            } catch (e) {
                this.handleError(e, startSize, object);
            }
        } else if (object !== null && typeof object === "object" && object.isExecutable) {
            if (object instanceof PsArray) {
                const { items, offset } = object;
                for (let i = offset, end = offset + object.length; i < end; i++) {
                    const item = items[i];
                    if (typeof item === "object" && item !== null && !(item instanceof PsArray)) {
                        this.execute(item);
                    } else {
                        this.push(item);
                    }
                }
            } else if (object instanceof PsName) {
                this.execute(object);
            } else if (object instanceof PsFile) {
                this.runFile(object);
            } else if (object instanceof PsString) {
                this.runFile(new PsFile(object.getBytes()));
            } else {
                this.push(object);
            }
        } else {
            this.push(object);
        }
    }

    // Programs can define their own procedures for errors. The operands are still on the stack then.
    handleError(e, startSize, object) {
        const handler = e instanceof PsError && !e.isHandled && this.errorDict.get(e.psName);
        if (!(handler instanceof PsArray)) {
            if (e instanceof PsError) {
                e.isHandled = true;
            }
            throw e;
        }
        this.size = startSize;
        this.push(object);
        this.run(handler);
    }

    // Runs a procedure repeatedly until it exits, or the function returns false.
    loop(procedure, prepare) {
        try {
            while (prepare()) {
                if ((++this.steps & 0xFFF) === 0) {
                    this.checkLimits();
                }
                this.run(procedure);
            }
        } catch (e) {
            if (e !== PS_EXIT) {
                throw e;
            }
        }
    }

    runFile(file) {
        this.files.push(file);
        try {
            for (let token = this.readToken(file); token !== PS_END; token = this.readToken(file)) {
                this.execute(token);
            }
        } finally {
            this.files.pop();
        }
    }

    // Runs the main program. Returns the message of an error, or an empty string.
    runProgram(file) {
        try {
            this.runFile(file);
        } catch (e) {
            if (e === PS_QUIT) {
                return "";
            }
            const name = this.operator ? this.operator.name : "";
            return e === PS_EXIT ? "invalidexit" : e === PS_STOP ? this.describeLastError() : e instanceof PsError || e instanceof PsLimitError ? e.message + (e.psName && e.psName !== "undefined" ? " in " + name : "") : "typecheck in " + name + " (" + e.message + ")";
        }
        return "";
    }

    describeLastError() {
        const name = this.lastError.get("errorname"), command = this.lastError.get("command");
        return (name ? psKey(name) : "stopped") + (command ? " in " + psToText(command) : "");
    }

    // Returns true if the procedure was stopped by an error, which is then described in $error.
    runStopped(object) {
        const fileCount = this.files.length;
        try {
            this.run(object);
            return false;
        } catch (e) {
            if (e === PS_EXIT || e === PS_QUIT || e instanceof PsLimitError) {
                throw e;
            }
            this.files.length = fileCount;
            if (e !== PS_STOP) {
                const name = e instanceof PsError ? e.psName : e instanceof RangeError ? "limitcheck" : "typecheck";
                this.size = Math.max(this.size, this.startSize);
                this.lastError.set("newerror", true);
                this.lastError.set("errorname", psName(name));
                this.lastError.set("command", name === "undefined" ? psString(e.message.replace("undefined in ", "")) : this.operator);
            }
            return true;
        }
    }

    // Reading

    readToken(file) {
        let byte = file.read();
        for (;;) {
            while (byte >= 0 && PS_CHARACTERS[byte] === 1) {
                byte = file.read();
            }
            if (byte !== 0x25) {
                break;
            }
            while (byte >= 0 && byte !== 10 && byte !== 13) {
                byte = file.read();
            }
        }
        switch (byte) {
            case -1:
                return PS_END;
            case 0x28:
                return this.readText(file);
            case 0x2F: {
                const isImmediate = file.peek() === 0x2F;
                if (isImmediate) {
                    file.read();
                }
                const name = this.readName(file, "");
                if (!isImmediate) {
                    return psName(name);
                }
                const value = this.lookup(name);
                if (value === undefined) {
                    throw new PsError("undefined", name);
                }
                return value;
            }
            case 0x3C:
                if (file.peek() === 0x3C) {
                    file.read();
                    return psName("<<", true);
                }
                if (file.peek() === 0x7E) {
                    file.read();
                    return new PsString(psDecodeAscii85(file));
                }
                return new PsString(psDecodeHex(file));
            case 0x3E:
                if (file.peek() === 0x3E) {
                    file.read();
                }
                return psName(">>", true);
            case 0x5B:
                return psName("[", true);
            case 0x5D:
                return psName("]", true);
            case 0x7B: {
                const items = [];
                for (;;) {
                    const token = this.readToken(file);
                    if (token === PS_END) {
                        throw new PsError("syntaxerror");
                    }
                    if (token instanceof PsName && token.isExecutable && token.name === "}") {
                        return new PsArray(items, true);
                    }
                    items.push(token);
                }
            }
            case 0x7D:
                return psName("}", true);
            case 0x29:
                throw new PsError("syntaxerror");
        }
        const text = this.readName(file, String.fromCharCode(byte)), first = text.charCodeAt(0);
        // Only one white space character belongs to the token, because data could follow.
        const next = file.peek();
        if (next >= 0 && PS_CHARACTERS[next] === 1) {
            file.read();
            if (next === 13 && file.peek() === 10) {
                file.read();
            }
        }
        if (first <= 0x39 && first >= 0x2B) {
            if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) {
                return Number(text);
            }
            const match = /^(\d+)#([0-9A-Za-z]+)$/.exec(text), value = match && match[1] <= 36 ? parseInt(match[2], match[1]) : NaN;
            if (Number.isFinite(value)) {
                return value > 0x7FFFFFFF ? value | 0 : value;
            }
        }
        return psName(text, true);
    }

    readName(file, text) {
        for (let next = file.peek(); next >= 0 && PS_CHARACTERS[next] === 0; next = file.peek()) {
            text += String.fromCharCode(file.read());
        }
        return text;
    }

    readText(file) {
        const bytes = [];
        for (let depth = 1; ;) {
            let byte = file.read();
            if (byte < 0) {
                throw new PsError("syntaxerror");
            }
            if (byte === 0x28) {
                depth++;
            } else if (byte === 0x29 && --depth === 0) {
                return new PsString(Uint8Array.from(bytes));
            } else if (byte === 13) {
                if (file.peek() === 10) {
                    file.read();
                }
                byte = 10;
            } else if (byte === 0x5C) {
                byte = file.read();
                if (byte >= 0x30 && byte <= 0x37) {
                    byte -= 0x30;
                    for (let i = 0; i < 2 && file.peek() >= 0x30 && file.peek() <= 0x37; i++) {
                        byte = byte * 8 + file.read() - 0x30;
                    }
                } else if (byte === 13 || byte === 10) {
                    if (byte === 13 && file.peek() === 10) {
                        file.read();
                    }
                    continue;
                } else {
                    byte = { 0x6E: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12 }[byte] || byte;
                }
            }
            bytes.push(byte & 0xFF);
        }
    }
}

// Filters. Each reads its data from a file, which is then at the position after the data.

function psDecodeHex(file) {
    const result = [];
    let high = -1;
    for (let byte = file.read(); byte >= 0 && byte !== 0x3E; byte = file.read()) {
        const digit = psDigit(byte);
        if (digit < 16) {
            if (high < 0) {
                high = digit;
            } else {
                result.push(high << 4 | digit);
                high = -1;
            }
        }
    }
    if (high >= 0) {
        result.push(high << 4);
    }
    return Uint8Array.from(result);
}

function psDecodeAscii85(file) {
    const result = [];
    let value = 0, count = 0;
    for (let byte = file.read(); byte >= 0; byte = file.read()) {
        if (byte === 0x7E) {
            if (file.peek() === 0x3E) {
                file.read();
            }
            break;
        }
        if (byte === 0x7A && count === 0) {
            result.push(0, 0, 0, 0);
        } else if (byte >= 0x21 && byte <= 0x75) {
            value = value * 85 + byte - 0x21;
            if (++count === 5) {
                result.push(value / 0x1000000 & 0xFF, value >> 16 & 0xFF, value >> 8 & 0xFF, value & 0xFF);
                value = count = 0;
            }
        }
    }
    if (count > 1) {
        for (let i = count; i < 5; i++) {
            value = value * 85 + 84;
        }
        [ value / 0x1000000 & 0xFF, value >> 16 & 0xFF, value >> 8 & 0xFF ].slice(0, count - 1).forEach((byte) => result.push(byte));
    }
    return Uint8Array.from(result);
}

function psDecodeRunLength(file) {
    const result = [];
    for (let length = file.read(); length >= 0 && length !== 128; length = file.read()) {
        if (length < 128) {
            for (const byte of file.readBytes(length + 1)) {
                result.push(byte);
            }
        } else {
            const byte = file.read();
            for (let i = 257 - length; i > 0; i--) {
                result.push(byte);
            }
        }
        if (result.length > PS_MAX_SIZE * 8) {
            throw new PsError("limitcheck");
        }
    }
    return Uint8Array.from(result);
}

function psDecodeLzw(file, early) {
    const result = [], table = [];
    let bits = 0, bitCount = 0, codeLength = 9, previous = null;
    for (let i = 0; i < 256; i++) {
        table.push([ i ]);
    }
    table.push(null, null);
    while (result.length < PS_MAX_SIZE * 8) {
        while (bitCount < codeLength) {
            const byte = file.read();
            if (byte < 0) {
                return Uint8Array.from(result);
            }
            bits = (bits & 0xFFFF) << 8 | byte;
            bitCount += 8;
        }
        const code = bits >> bitCount - codeLength & (1 << codeLength) - 1;
        bitCount -= codeLength;
        if (code === 257) {
            break;
        }
        if (code === 256) {
            table.length = 258;
            codeLength = 9;
            previous = null;
            continue;
        }
        const entry = table[code] || (previous ? previous.concat(previous[0]) : null);
        if (!entry) {
            break;
        }
        for (const byte of entry) {
            result.push(byte);
        }
        if (previous && table.length < 4096) {
            table.push(previous.concat(entry[0]));
        }
        previous = entry;
        codeLength = table.length + early >= 2048 ? 12 : table.length + early >= 1024 ? 11 : table.length + early >= 512 ? 10 : 9;
    }
    return Uint8Array.from(result);
}

// Reads up to a string that marks the end, or a number of bytes if the string is empty.
function psReadPart(file, count, end) {
    if (end.length === 0) {
        return count > 0 ? file.readBytes(count) : file.readBytes(Infinity);
    }
    const result = [];
    for (let byte = file.read(), left = count; byte >= 0; byte = file.read()) {
        result.push(byte);
        const start = result.length - end.length;
        if (byte === end[end.length - 1] && start >= 0 && end.every((value, i) => result[start + i] === value) && left-- <= 0) {
            result.length = start;
            break;
        }
    }
    return Uint8Array.from(result);
}

// Returns the bytes of a JPEG image, up to its end marker.
function psReadJpeg(file) {
    const data = file.readBytes(Infinity);
    let position = 2;
    while (position + 1 < data.length) {
        if (data[position] !== 0xFF) {
            position++;
        } else if (data[position + 1] === 0xD9) {
            position += 2;
            break;
        } else {
            const marker = data[position + 1];
            position += marker === 0 || marker === 0xFF || (marker >= 0xD0 && marker <= 0xD8) || marker === 1 ? (marker === 0xFF ? 1 : 2) : 2 + (data[position + 2] << 8 | data[position + 3]);
        }
    }
    file.position = file.position - data.length + Math.min(position, data.length);
    return data.subarray(0, position);
}

function psDecodeJpeg(bytes) {
    const { samples } = jpegDecode(bytes, true);
    return samples instanceof Uint8Array ? samples : Uint8Array.from(samples);
}

// Undoes the predictor of the LZW and Flate filters.
function psUndoPredictor(bytes, parameters) {
    const getNumber = (key, value) => parameters && typeof parameters.get(key) === "number" ? parameters.get(key) : value;
    const predictor = getNumber("Predictor", 1), colors = getNumber("Colors", 1), bits = getNumber("BitsPerComponent", 8), columns = getNumber("Columns", 1);
    const step = Math.max(1, colors * bits >> 3), rowSize = Math.ceil(colors * bits * columns / 8);
    if (predictor === 2 && bits === 8) {
        for (let start = 0; start < bytes.length; start += rowSize) {
            for (let i = start + step; i < Math.min(bytes.length, start + rowSize); i++) {
                bytes[i] += bytes[i - step];
            }
        }
    } else if (predictor >= 10) {
        const rows = Math.ceil(bytes.length / (rowSize + 1)), result = new Uint8Array(rows * rowSize);
        for (let r = 0; r < rows; r++) {
            const type = bytes[r * (rowSize + 1)], start = r * rowSize;
            for (let i = 0; i < rowSize; i++) {
                const left = i >= step ? result[start + i - step] : 0, up = r > 0 ? result[start + i - rowSize] : 0, corner = r > 0 && i >= step ? result[start + i - rowSize - step] : 0;
                const estimate = left + up - corner, a = Math.abs(estimate - left), b = Math.abs(estimate - up), c = Math.abs(estimate - corner);
                const guess = [ 0, left, up, left + up >> 1, a <= b && a <= c ? left : b <= c ? up : corner ][type] || 0;
                result[start + i] = (bytes[r * (rowSize + 1) + 1 + i] || 0) + guess;
            }
        }
        return result;
    }
    return bytes;
}

function psCreateFilter(name, source, parameters, count, end) {
    const getNumber = (key, value) => parameters && typeof parameters.get(key) === "number" ? parameters.get(key) : value;
    switch (name) {
        case "ASCIIHexDecode": return new PsFilter(() => psDecodeHex(source));
        case "ASCII85Decode": return new PsFilter(() => psDecodeAscii85(source));
        case "RunLengthDecode": return new PsFilter(() => psDecodeRunLength(source));
        case "SubFileDecode": return new PsFilter(() => psReadPart(source, count, end));
        case "FlateDecode": return new PsFilter(() => {
            const input = source.readBytes(Infinity), { data, inputSize } = inflate(input, { maxSize: PS_MAX_SIZE * 8 });
            source.position += (inputSize || input.length) - input.length;
            return psUndoPredictor(data, parameters);
        });
        case "LZWDecode": return new PsFilter(() => psUndoPredictor(psDecodeLzw(source, getNumber("EarlyChange", 1)), parameters));
        case "DCTDecode": {
            const filter = new PsFilter(() => psDecodeJpeg(psReadJpeg(source)));
            filter.jpegSource = source;
            return filter;
        }
        case "CCITTFaxDecode": return new PsFilter(() => {
            throw new PsError("undefinedfilename", "CCITTFaxDecode " + getNumber("K", 0));
        });
        case "ReusableStreamDecode": return source;
        default:
            throw new PsError("undefined", name);
    }
}

// Descriptions of objects

function psType(value) {
    if (typeof value === "number") {
        return Number.isInteger(value) ? "integertype" : "realtype";
    }
    return typeof value === "boolean" ? "booleantype" : value === null ? "nulltype" : value instanceof PsName ? "nametype" : value instanceof PsString ? "stringtype" : value instanceof PsArray ? "arraytype" : value instanceof PsDict ? "dicttype"
        : value instanceof PsOperator ? "operatortype" : value instanceof PsFile ? "filetype" : value && value.type || "marktype";
}

function psToText(value) {
    return typeof value === "number" ? String(Number.isInteger(value) ? value : Number(value.toPrecision(7))) : typeof value === "boolean" ? String(value) : value instanceof PsName || value instanceof PsOperator ? value.name : value instanceof PsString ? value.toString() : "--nostringval--";
}

function psIsEqual(a, b) {
    if (a instanceof PsName || a instanceof PsString) {
        return (b instanceof PsName || b instanceof PsString) && psKey(a) === psKey(b);
    }
    if (a instanceof PsArray) {
        return b instanceof PsArray && a.items === b.items && a.offset === b.offset && a.length === b.length;
    }
    return a === b;
}

// Copies a string to another one, and returns the used part.
function psFill(target, bytes) {
    if (bytes.length > target.length) {
        throw new PsError("rangecheck");
    }
    target.bytes.set(bytes, target.offset);
    return new PsString(target.bytes, target.isExecutable, target.offset, bytes.length);
}

// Returns a copy of an object as an executable or literal one. They still share their values.
function psWithAttribute(value, isExecutable) {
    if (value instanceof PsName) {
        return psName(value.name, isExecutable);
    }
    if (value instanceof PsArray) {
        return new PsArray(value.items, isExecutable, value.offset, value.length);
    }
    if (value instanceof PsString) {
        return new PsString(value.bytes, isExecutable, value.offset, value.length);
    }
    if (value instanceof PsFile) {
        value.isExecutable = isExecutable;
    }
    return value;
}

// Replaces names by the operators that they mean.
function psBind(ps, procedure, seen = new Set()) {
    if (seen.has(procedure.items)) {
        return;
    }
    seen.add(procedure.items);
    for (let i = procedure.offset; i < procedure.offset + procedure.length; i++) {
        const item = procedure.items[i];
        if (item instanceof PsName && item.isExecutable) {
            const value = ps.lookup(item.name);
            if (value instanceof PsOperator) {
                procedure.items[i] = value;
            }
        } else if (item instanceof PsArray && item.isExecutable) {
            psBind(ps, item, seen);
        }
    }
}

function psNumberOperator(count, fn) {
    return (ps) => {
        const result = count === 1 ? fn(ps.popNumber()) : fn(...ps.popNumbers(count));
        if (!Number.isFinite(result)) {
            throw new PsError("undefinedresult");
        }
        ps.push(result);
    };
}

function psCompareOperator(fn) {
    return (ps) => {
        const b = ps.pop(), a = ps.pop();
        if (typeof a === "number" && typeof b === "number") {
            ps.push(fn(a, b));
        } else if (a instanceof PsString && b instanceof PsString) {
            ps.push(fn(a.toString(), b.toString()));
        } else {
            throw new PsError("typecheck");
        }
    };
}

function psLogicOperator(logical, numeric) {
    return (ps) => {
        const b = ps.pop(), a = ps.pop();
        if (typeof a !== typeof b || (typeof a !== "boolean" && typeof a !== "number")) {
            throw new PsError("typecheck");
        }
        ps.push(typeof a === "boolean" ? logical(a, b) : numeric(a, b));
    };
}

// Removes values without using them.
function psIgnore(count) {
    return (ps) => {
        if (ps.size < count) {
            throw new PsError("stackunderflow");
        }
        ps.size -= count;
    };
}

function psConstant(...values) {
    return (ps) => values.forEach((value) => ps.push(value));
}

const PS_DEGREES = Math.PI / 180;

const PS_OPERATORS = {
    // Stack
    pop: (ps) => { ps.pop(); },
    exch: (ps) => {
        const b = ps.pop(), a = ps.pop();
        ps.push(b);
        ps.push(a);
    },
    dup: (ps) => ps.push(ps.peek()),
    copy: (ps) => {
        const target = ps.pop();
        if (typeof target === "number") {
            if (!(target >= 0 && target <= ps.size)) {
                throw new PsError("rangecheck");
            }
            for (let i = ps.size - target, end = ps.size; i < end; i++) {
                ps.push(ps.stack[i]);
            }
            return;
        }
        const source = ps.pop();
        if (source instanceof PsDict && target instanceof PsDict) {
            ps.keepForRestore(target);
            source.map.forEach((value, key) => target.set(key, value));
            ps.push(target);
        } else if (source instanceof PsString && target instanceof PsString) {
            ps.push(psFill(target, source.getBytes()));
        } else if (source instanceof PsArray && target instanceof PsArray) {
            if (source.length > target.length) {
                throw new PsError("rangecheck");
            }
            source.toList().forEach((value, i) => ps.setItem(target, i, value));
            ps.push(new PsArray(target.items, target.isExecutable, target.offset, source.length));
        } else if (source && target && source.copyFrom && target.copyFrom) {
            target.copyFrom(source);
            ps.push(target);
        } else {
            throw new PsError("typecheck");
        }
    },
    index: (ps) => {
        const i = ps.popNumber();
        ps.push(ps.peek(i));
    },
    roll: (ps) => {
        const shift = ps.popNumber(), count = ps.popCount();
        if (count > ps.size) {
            throw new PsError("rangecheck");
        }
        if (count > 0) {
            const { stack } = ps, start = ps.size - count, values = stack.slice(start, ps.size), offset = (shift % count + count) % count;
            for (let i = 0; i < count; i++) {
                stack[start + (i + offset) % count] = values[i];
            }
        }
    },
    clear: (ps) => { ps.size = 0; },
    count: (ps) => ps.push(ps.size),
    mark: psConstant(PS_MARK),
    "[": psConstant(PS_MARK),
    "<<": psConstant(PS_MARK),
    cleartomark: (ps) => {
        while (ps.pop() !== PS_MARK) {
            // Only the mark ends it.
        }
    },
    counttomark: (ps) => {
        let count = 0;
        while (ps.peek(count) !== PS_MARK) {
            count++;
        }
        ps.push(count);
    },
    "]": (ps) => {
        const start = ps.stack.lastIndexOf(PS_MARK, ps.size - 1);
        if (start < 0 || ps.size === 0) {
            throw new PsError("unmatchedmark");
        }
        const items = ps.stack.slice(start + 1, ps.size);
        ps.size = start;
        ps.push(new PsArray(items));
    },
    ">>": (ps) => {
        const start = ps.stack.lastIndexOf(PS_MARK, ps.size - 1), result = new PsDict();
        if (start < 0 || ps.size === 0 || (ps.size - start) % 2 === 0) {
            throw new PsError(start < 0 ? "unmatchedmark" : "rangecheck");
        }
        for (let i = start + 1; i < ps.size; i += 2) {
            result.set(psKey(ps.stack[i]), ps.stack[i + 1]);
        }
        ps.size = start;
        ps.push(result);
    },

    // Numbers
    add: psNumberOperator(2, (a, b) => a + b),
    sub: psNumberOperator(2, (a, b) => a - b),
    mul: psNumberOperator(2, (a, b) => a * b),
    div: psNumberOperator(2, (a, b) => a / b),
    idiv: psNumberOperator(2, (a, b) => Math.trunc(a / b)),
    mod: psNumberOperator(2, (a, b) => a % b),
    neg: psNumberOperator(1, (a) => a === 0 ? 0 : -a),
    abs: psNumberOperator(1, Math.abs),
    ceiling: psNumberOperator(1, Math.ceil),
    floor: psNumberOperator(1, Math.floor),
    round: psNumberOperator(1, (a) => Math.floor(a + 0.5)),
    truncate: psNumberOperator(1, Math.trunc),
    sqrt: psNumberOperator(1, Math.sqrt),
    sin: psNumberOperator(1, (a) => a % 180 === 0 ? 0 : Math.sin(a * PS_DEGREES)),
    cos: psNumberOperator(1, (a) => (a % 180 + 180) % 180 === 90 ? 0 : Math.cos(a * PS_DEGREES)),
    atan: psNumberOperator(2, (a, b) => a === 0 && b === 0 ? NaN : (Math.atan2(a, b) / PS_DEGREES + 360) % 360),
    exp: psNumberOperator(2, (a, b) => a ** b),
    ln: psNumberOperator(1, Math.log),
    log: psNumberOperator(1, Math.log10),
    rand: (ps) => {
        ps.random = ps.random * 16807 % 0x7FFFFFFF;
        ps.push(ps.random);
    },
    srand: (ps) => { ps.random = Math.abs(ps.popNumber()) % 0x7FFFFFFF || 1; },
    rrand: (ps) => ps.push(ps.random),
    max: psNumberOperator(2, Math.max),
    min: psNumberOperator(2, Math.min),

    // Comparisons
    eq: (ps) => {
        const b = ps.pop(), a = ps.pop();
        ps.push(psIsEqual(a, b));
    },
    ne: (ps) => {
        const b = ps.pop(), a = ps.pop();
        ps.push(!psIsEqual(a, b));
    },
    gt: psCompareOperator((a, b) => a > b),
    ge: psCompareOperator((a, b) => a >= b),
    lt: psCompareOperator((a, b) => a < b),
    le: psCompareOperator((a, b) => a <= b),
    and: psLogicOperator((a, b) => a && b, (a, b) => a & b),
    or: psLogicOperator((a, b) => a || b, (a, b) => a | b),
    xor: psLogicOperator((a, b) => a !== b, (a, b) => a ^ b),
    not: (ps) => {
        const a = ps.pop();
        ps.push(typeof a === "boolean" ? !a : ~a);
    },
    bitshift: psNumberOperator(2, (a, shift) => shift >= 0 ? a << shift : a >>> -shift),

    // Control
    exec: (ps) => ps.run(ps.pop()),
    "if": (ps) => {
        const procedure = ps.pop(), condition = ps.pop();
        if (typeof condition !== "boolean") {
            throw new PsError("typecheck");
        }
        if (condition) {
            ps.run(procedure);
        }
    },
    ifelse: (ps) => {
        const second = ps.pop(), first = ps.pop(), condition = ps.pop();
        if (typeof condition !== "boolean") {
            throw new PsError("typecheck");
        }
        ps.run(condition ? first : second);
    },
    "for": (ps) => {
        const procedure = ps.pop(), [ start, step, end ] = ps.popNumbers(3);
        let i = 0;
        ps.loop(procedure, () => {
            const value = start + step * i++;
            if (step >= 0 ? value > end : value < end) {
                return false;
            }
            ps.push(value);
            return true;
        });
    },
    repeat: (ps) => {
        const procedure = ps.pop();
        let count = ps.popCount(Infinity);
        ps.loop(procedure, () => count-- > 0);
    },
    loop: (ps) => ps.loop(ps.pop(), () => true),
    exit: () => { throw PS_EXIT; },
    stop: () => { throw PS_STOP; },
    stopped: (ps) => ps.push(ps.runStopped(ps.pop())),
    quit: () => { throw PS_QUIT; },
    countexecstack: (ps) => ps.push(ps.files.length),
    execstack: (ps) => {
        const target = ps.popType(PsArray);
        ps.push(new PsArray(target.items, false, target.offset, 0));
    },
    forall: (ps) => {
        const procedure = ps.pop(), source = ps.pop();
        let i = 0;
        if (source instanceof PsDict) {
            const entries = Array.from(source.map);
            ps.loop(procedure, () => {
                if (i >= entries.length) {
                    return false;
                }
                const [ key, value ] = entries[i++];
                ps.push(typeof key === "string" ? psName(key) : key);
                ps.push(value);
                return true;
            });
        } else if (source instanceof PsArray || source instanceof PsString) {
            ps.loop(procedure, () => {
                if (i >= source.length) {
                    return false;
                }
                ps.push(source instanceof PsArray ? source.get(i++) : source.bytes[source.offset + i++]);
                return true;
            });
        } else {
            throw new PsError("typecheck");
        }
    },

    // Arrays, strings and dictionaries
    array: (ps) => {
        const result = new PsArray(new Array(ps.popCount()).fill(null));
        result.items.isGlobal = ps.isGlobal;
        ps.push(result);
    },
    string: (ps) => ps.push(new PsString(new Uint8Array(ps.popCount()))),
    dict: (ps) => {
        const result = new PsDict();
        result.capacity = ps.popCount();
        result.isGlobal = ps.isGlobal;
        ps.push(result);
    },
    packedarray: (ps) => {
        const count = ps.popCount(ps.size);
        ps.size -= count;
        ps.push(new PsArray(ps.stack.slice(ps.size, ps.size + count)));
    },
    length: (ps) => {
        const value = ps.pop();
        if (value instanceof PsName) {
            ps.push(value.name.length);
        } else if (value instanceof PsDict) {
            ps.push(value.map.size);
        } else if (value instanceof PsArray || value instanceof PsString) {
            ps.push(value.length);
        } else {
            throw new PsError("typecheck");
        }
    },
    maxlength: (ps) => {
        const value = ps.popType(PsDict);
        ps.push(Math.max(value.capacity, value.map.size));
    },
    get: (ps) => {
        const key = ps.pop(), source = ps.pop();
        if (source instanceof PsDict) {
            const value = source.get(psKey(key));
            if (value === undefined) {
                throw new PsError("undefined", psToText(key));
            }
            ps.push(value);
        } else if ((source instanceof PsArray || source instanceof PsString) && typeof key === "number") {
            if (!(key >= 0 && key < source.length)) {
                throw new PsError("rangecheck");
            }
            ps.push(source instanceof PsArray ? source.get(Math.trunc(key)) : source.bytes[source.offset + Math.trunc(key)]);
        } else {
            throw new PsError("typecheck");
        }
    },
    put: (ps) => {
        const value = ps.pop(), key = ps.pop(), target = ps.pop();
        if (target instanceof PsDict) {
            ps.keepForRestore(target);
            target.set(psKey(key), value);
        } else if ((target instanceof PsArray || target instanceof PsString) && typeof key === "number") {
            if (!(key >= 0 && key < target.length)) {
                throw new PsError("rangecheck");
            }
            if (target instanceof PsArray) {
                ps.setItem(target, Math.trunc(key), value);
            } else {
                target.bytes[target.offset + Math.trunc(key)] = value;
            }
        } else {
            throw new PsError("typecheck");
        }
    },
    getinterval: (ps) => {
        const count = ps.popCount(), start = ps.popCount(), source = ps.pop();
        if (!(source instanceof PsArray || source instanceof PsString)) {
            throw new PsError("typecheck");
        }
        if (start + count > source.length) {
            throw new PsError("rangecheck");
        }
        ps.push(new source.constructor(source instanceof PsArray ? source.items : source.bytes, source.isExecutable, source.offset + start, count));
    },
    putinterval: (ps) => {
        const source = ps.pop(), start = ps.popCount(), target = ps.pop();
        if (source.constructor !== target.constructor || !(source instanceof PsArray || source instanceof PsString)) {
            throw new PsError("typecheck");
        }
        if (start + source.length > target.length) {
            throw new PsError("rangecheck");
        }
        if (source instanceof PsArray) {
            source.toList().forEach((value, i) => ps.setItem(target, start + i, value));
        } else {
            target.bytes.set(source.getBytes().slice(), target.offset + start);
        }
    },
    aload: (ps) => {
        const source = ps.popType(PsArray);
        source.toList().forEach((value) => ps.push(value));
        ps.push(source);
    },
    astore: (ps) => {
        const target = ps.popType(PsArray);
        if (target.length > ps.size) {
            throw new PsError("stackunderflow");
        }
        for (let i = target.length - 1; i >= 0; i--) {
            ps.setItem(target, i, ps.pop());
        }
        ps.push(target);
    },
    search: (ps) => {
        const pattern = ps.popType(PsString), source = ps.popType(PsString), position = source.toString().indexOf(pattern.toString());
        if (position < 0) {
            ps.push(source);
            ps.push(false);
            return;
        }
        const cut = (start, length) => new PsString(source.bytes, source.isExecutable, source.offset + start, length), end = position + pattern.length;
        ps.push(cut(end, source.length - end));
        ps.push(cut(position, pattern.length));
        ps.push(cut(0, position));
        ps.push(true);
    },
    anchorsearch: (ps) => {
        const pattern = ps.popType(PsString), source = ps.popType(PsString), isFound = source.toString().startsWith(pattern.toString());
        if (isFound) {
            ps.push(new PsString(source.bytes, source.isExecutable, source.offset + pattern.length, source.length - pattern.length));
            ps.push(new PsString(source.bytes, source.isExecutable, source.offset, pattern.length));
        } else {
            ps.push(source);
        }
        ps.push(isFound);
    },
    def: (ps) => {
        const value = ps.pop(), key = ps.popKey(), target = ps.dictionaries[ps.dictionaries.length - 1];
        ps.keepForRestore(target);
        target.set(key, value);
    },
    load: (ps) => {
        const key = ps.popKey(), value = ps.lookup(key);
        if (value === undefined) {
            throw new PsError("undefined", String(key));
        }
        ps.push(value);
    },
    store: (ps) => {
        const value = ps.pop(), key = ps.popKey(), { dictionaries } = ps;
        const target = dictionaries.slice().reverse().find((dictionary) => dictionary.has(key)) || dictionaries[dictionaries.length - 1];
        ps.keepForRestore(target);
        target.set(key, value);
    },
    begin: (ps) => { ps.dictionaries.push(ps.popType(PsDict)); },
    end: (ps) => {
        if (ps.dictionaries.length <= 3) {
            throw new PsError("dictstackunderflow");
        }
        ps.dictionaries.pop();
    },
    known: (ps) => {
        const key = ps.popKey();
        ps.push(ps.popType(PsDict).has(key));
    },
    where: (ps) => {
        const key = ps.popKey(), found = ps.dictionaries.slice().reverse().find((dictionary) => dictionary.has(key));
        if (found) {
            ps.push(found);
        }
        ps.push(!!found);
    },
    undef: (ps) => {
        const key = ps.popKey(), target = ps.popType(PsDict);
        ps.keepForRestore(target);
        target.map.delete(key);
    },
    currentdict: (ps) => ps.push(ps.dictionaries[ps.dictionaries.length - 1]),
    countdictstack: (ps) => ps.push(ps.dictionaries.length),
    dictstack: (ps) => {
        const target = ps.popType(PsArray);
        ps.dictionaries.forEach((dictionary, i) => target.items[target.offset + i] = dictionary);
        ps.push(new PsArray(target.items, false, target.offset, ps.dictionaries.length));
    },
    cleardictstack: (ps) => { ps.dictionaries.length = 3; },

    // Attributes and conversions
    type: (ps) => ps.push(psName(psType(ps.pop()), true)),
    cvlit: (ps) => ps.push(psWithAttribute(ps.pop(), false)),
    cvx: (ps) => ps.push(psWithAttribute(ps.pop(), true)),
    xcheck: (ps) => {
        const value = ps.pop();
        ps.push(value instanceof PsOperator || !!(value && value.isExecutable));
    },
    executeonly: (ps) => ps.push(ps.pop()),
    noaccess: (ps) => ps.push(ps.pop()),
    readonly: (ps) => ps.push(ps.pop()),
    rcheck: (ps) => {
        ps.pop();
        ps.push(true);
    },
    wcheck: (ps) => {
        ps.pop();
        ps.push(true);
    },
    cvi: (ps) => {
        const value = ps.pop(), number = typeof value === "number" ? value : Number(psKey(value));
        if (!Number.isFinite(number)) {
            throw new PsError("typecheck");
        }
        ps.push(Math.trunc(number));
    },
    cvr: (ps) => {
        const value = ps.pop(), number = typeof value === "number" ? value : Number(psKey(value));
        if (!Number.isFinite(number)) {
            throw new PsError("typecheck");
        }
        ps.push(number);
    },
    cvn: (ps) => {
        const value = ps.popType(PsString);
        ps.push(psName(value.toString(), value.isExecutable));
    },
    cvs: (ps) => {
        const target = ps.popType(PsString), text = psString(psToText(ps.pop()));
        ps.push(psFill(target, text.bytes));
    },
    cvrs: (ps) => {
        const target = ps.popType(PsString), base = ps.popNumber(), value = ps.popNumber();
        ps.push(psFill(target, psString(base === 10 ? psToText(value) : (Math.trunc(value) >>> 0).toString(Math.min(36, Math.max(2, base))).toUpperCase()).bytes));
    },
    bind: (ps) => {
        const procedure = ps.peek();
        if (procedure instanceof PsArray) {
            psBind(ps, procedure);
        }
    },

    // Files
    currentfile: (ps) => ps.push(ps.files[ps.files.length - 1] || new PsFile(new Uint8Array(0))),
    file: (ps) => {
        ps.pop();
        ps.pop();
        throw new PsError("undefinedfilename");
    },
    filter: (ps) => {
        const name = ps.popKey();
        let parameters = null, count = 0, end = [], source;
        if (name === "SubFileDecode") {
            const first = ps.pop();
            if (first instanceof PsDict) {
                parameters = first;
                count = parameters.get("EODCount") || 0;
                end = parameters.get("EODString") ? Array.from(parameters.get("EODString").getBytes()) : [];
            } else {
                end = first instanceof PsString ? Array.from(first.getBytes()) : [];
                count = ps.popNumber();
            }
            source = ps.pop();
            if (source instanceof PsDict) {
                source = ps.pop();
            }
        } else {
            source = ps.pop();
            if (source instanceof PsDict) {
                parameters = source;
                source = ps.pop();
            }
        }
        if (source instanceof PsString) {
            source = new PsFile(source.getBytes());
        } else if (source instanceof PsArray) {
            const procedure = source;
            source = new PsFilter(() => {
                const parts = [];
                for (let size = 0; size < PS_MAX_SIZE;) {
                    ps.run(procedure);
                    const part = ps.popType(PsString).getBytes().slice();
                    if (part.length === 0) {
                        break;
                    }
                    parts.push(part);
                    size += part.length;
                }
                return psJoin(parts);
            });
        }
        if (!(source instanceof PsFile)) {
            throw new PsError("typecheck");
        }
        ps.push(psCreateFilter(name, source, parameters, count, end));
    },
    eexec: (ps) => {
        const source = ps.pop(), file = new PsDecryptedFile(source instanceof PsString ? new PsFile(source.getBytes()) : source);
        ps.dictionaries.push(ps.systemDict);
        const depth = ps.dictionaries.length;
        try {
            ps.runFile(file);
        } finally {
            if (ps.dictionaries.length === depth) {
                ps.dictionaries.pop();
            }
        }
    },
    read: (ps) => {
        const byte = ps.popType(PsFile).read();
        if (byte >= 0) {
            ps.push(byte);
        }
        ps.push(byte >= 0);
    },
    readstring: (ps) => {
        const target = ps.popType(PsString), bytes = ps.popType(PsFile).readBytes(target.length);
        ps.push(psFill(target, bytes));
        ps.push(bytes.length === target.length);
    },
    readhexstring: (ps) => {
        const target = ps.popType(PsString), file = ps.popType(PsFile);
        let count = 0, high = -1;
        while (count < target.length) {
            const byte = file.read(), digit = psDigit(byte);
            if (byte < 0) {
                break;
            }
            if (digit < 16) {
                if (high < 0) {
                    high = digit;
                } else {
                    target.bytes[target.offset + count++] = high << 4 | digit;
                    high = -1;
                }
            }
        }
        ps.push(new PsString(target.bytes, false, target.offset, count));
        ps.push(count === target.length);
    },
    readline: (ps) => {
        const target = ps.popType(PsString), file = ps.popType(PsFile);
        let count = 0, byte = file.read();
        while (byte >= 0 && byte !== 10 && byte !== 13) {
            if (count >= target.length) {
                throw new PsError("rangecheck");
            }
            target.bytes[target.offset + count++] = byte;
            byte = file.read();
        }
        if (byte === 13 && file.peek() === 10) {
            file.read();
        }
        ps.push(new PsString(target.bytes, false, target.offset, count));
        ps.push(byte >= 0);
    },
    token: (ps) => {
        const source = ps.pop(), file = source instanceof PsString ? new PsFile(source.getBytes()) : source, token = ps.readToken(file);
        if (token === PS_END) {
            ps.push(false);
            return;
        }
        if (source instanceof PsString) {
            ps.push(new PsString(source.bytes, source.isExecutable, source.offset + file.position, source.length - file.position));
        }
        ps.push(token);
        ps.push(true);
    },
    bytesavailable: (ps) => ps.push(ps.popType(PsFile).getAvailable()),
    closefile: (ps) => ps.popType(PsFile).close(),
    status: (ps) => {
        const value = ps.pop();
        ps.push(value instanceof PsFile ? value.peek() >= 0 : false);
    },
    flushfile: (ps) => { ps.popType(PsFile).readBytes(Infinity); },
    resetfile: psIgnore(1),
    fileposition: (ps) => ps.push(ps.popType(PsFile).position),
    setfileposition: (ps) => {
        const position = ps.popCount(Infinity);
        ps.popType(PsFile).position = position;
    },
    run: () => { throw new PsError("undefinedfilename"); },
    print: psIgnore(1),
    "=": psIgnore(1),
    "==": psIgnore(1),
    "=string": psConstant(new PsString(new Uint8Array(128))),
    stack: () => {},
    pstack: () => {},
    flush: () => {},
    writestring: psIgnore(2),
    write: psIgnore(2),
    writehexstring: psIgnore(2),
    deletefile: psIgnore(1),
    echo: psIgnore(1),

    // Resources
    findresource: (ps) => psRunCategory(ps, "FindResource"),
    resourcestatus: (ps) => psRunCategory(ps, "ResourceStatus"),
    defineresource: (ps) => psRunCategory(ps, "DefineResource"),
    undefineresource: (ps) => psRunCategory(ps, "UndefineResource"),
    resourceforall: (ps) => psRunCategory(ps, "ResourceForAll"),

    // The state of the interpreter
    save: (ps) => {
        ps.save();
        ps.push({ type: "savetype", id: ps.lastSaveId });
    },
    restore: (ps) => {
        const saved = ps.pop();
        if (!saved || saved.type !== "savetype") {
            throw new PsError("typecheck");
        }
        ps.restore(saved.id);
    },
    vmstatus: psConstant(1, 100000, 100000000),
    vmreclaim: psIgnore(1),
    setglobal: (ps) => { ps.isGlobal = ps.pop(); },
    currentglobal: (ps) => ps.push(ps.isGlobal),
    gcheck: (ps) => {
        ps.pop();
        ps.push(false);
    },
    setpacking: (ps) => { ps.isPacking = ps.pop(); },
    currentpacking: (ps) => ps.push(ps.isPacking),
    startjob: (ps) => {
        ps.size -= 2;
        ps.push(false);
    },
    exitserver: psIgnore(1),
    serverdict: (ps) => ps.push(new PsDict([ [ "exitserver", new PsOperator("exitserver", psIgnore(1)) ] ])),

    usertime: (ps) => ps.push(Date.now() - ps.startTime),
    realtime: (ps) => ps.push(Date.now() - ps.startTime),
    setvmthreshold: psIgnore(1),
    setobjectformat: psIgnore(1),
    currentobjectformat: psConstant(0),
    setuserparams: psIgnore(1),
    setsystemparams: psIgnore(1),
    currentuserparams: (ps) => ps.push(new PsDict([ [ "MaxFormItem", 100000 ], [ "MaxPatternItem", 100000 ], [ "MaxUPathItem", 0 ] ])),
    currentsystemparams: (ps) => ps.push(new PsDict([ [ "BuildTime", 0 ], [ "MaxFontCache", 100000 ], [ "CurFontCache", 0 ], [ "MaxPatternCache", 100000 ], [ "CurPatternCache", 0 ], [ "MaxFormCache", 100000 ], [ "CurFormCache", 0 ], [ "MaxUPathCache", 0 ], [ "RealFormat", psString("IEEE") ] ])),
    internaldict: (ps) => {
        ps.pop();
        ps.internalDict = ps.internalDict || new PsDict();
        ps.push(ps.internalDict);
    }
};

// What can be done with the resources of a category. The operands are on the stack, without the name of the category.
const PS_RESOURCE_OPERATIONS = {
    FindResource: (ps, category) => {
        const key = ps.popKey(), value = category === "Font" ? ps.graphics.findFont(key) : psFindResource(ps, category, key);
        if (value === undefined) {
            throw new PsError("undefinedresource", String(key));
        }
        ps.push(value);
    },
    ResourceStatus: (ps, category) => {
        const key = ps.popKey(), isKnown = category === "Font" ? ps.fonts.has(key) : psFindResource(ps, category, key) !== undefined;
        if (isKnown) {
            ps.push(1);
            ps.push(-1);
        }
        ps.push(isKnown);
    },
    DefineResource: (ps, category) => {
        const value = ps.pop(), key = ps.popKey();
        if (category === "Font") {
            ps.graphics.defineFont(key, value);
        } else {
            if (category === "Category") {
                value.set("Category", psName(key));
            }
            if (!ps.resources.has(category)) {
                ps.resources.set(category, new Map());
            }
            ps.resources.get(category).set(key, value);
        }
        ps.push(value);
    },
    UndefineResource: (ps, category) => {
        const key = ps.popKey(), resources = ps.resources.get(category);
        if (category === "Font") {
            ps.fonts.map.delete(key);
        } else if (resources) {
            resources.delete(key);
        }
    },
    ResourceForAll: (ps) => { ps.size = Math.max(0, ps.size - 3); }
};
const PS_CATEGORY_OPERATORS = Object.entries(PS_RESOURCE_OPERATIONS).map(([ name, run ]) => [ name, new PsOperator(name, (ps) => run(ps, psKey(ps.lookup("Category")))) ]);

// Programs can define categories with procedures of their own.
function psRunCategory(ps, operation) {
    const category = ps.popKey(), known = ps.resources.get("Category"), definition = known && known.get(category), procedure = definition && definition.get(operation);
    if (!(procedure instanceof PsArray)) {
        PS_RESOURCE_OPERATIONS[operation](ps, category);
        return;
    }
    ps.dictionaries.push(definition);
    try {
        ps.run(procedure);
    } finally {
        const index = ps.dictionaries.lastIndexOf(definition);
        if (index > 2) {
            ps.dictionaries.splice(index, 1);
        }
    }
}

function psFindResource(ps, category, key) {
    const found = ps.resources.get(category), value = found && found.get(key);
    if (value !== undefined) {
        return value;
    }
    if (category === "Encoding") {
        return ps.systemDict.get(key);
    }
    if (category === "Category") {
        const isKnown = /^(Generic|Category|Font|CIDFont|CMap|Encoding|Form|Pattern|ProcSet|ColorSpace|ColorRendering|Halftone|Filter|IdiomSet|InkParams|TrapParams|OutputDevice|ControlLanguage|Localization|PDL|HWOptions|ColorSpaceFamily|EmulatorType|IODevice|\w+Type)$/.test(key);
        return isKnown ? new PsDict([ [ "Category", psName(key) ], ...PS_CATEGORY_OPERATORS ]) : undefined;
    }
    if (category === "Filter") {
        return /^(ASCIIHex|ASCII85|RunLength|SubFile|Flate|LZW|DCT)Decode$/.test(key) ? psName(key) : undefined;
    }
    if (category === "ColorSpaceFamily") {
        return /^(Device(Gray|RGB|CMYK|N)|CIEBased(A|ABC|DEF|DEFG)|Indexed|Separation|Pattern)$/.test(key) ? psName(key) : undefined;
    }
    if (category === "ColorSpace") {
        return /^Device(Gray|RGB|CMYK)$/.test(key) ? new PsArray([ psName(key) ]) : undefined;
    }
    if ([ "FontType", "ImageType", "PatternType", "ShadingType", "FunctionType", "FormType", "FMapType" ].includes(category)) {
        return typeof key === "number" && key < 5 ? key : undefined;
    }
    return undefined;
}

function psJoin(parts) {
    const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let position = 0;
    for (const part of parts) {
        result.set(part, position);
        position += part.length;
    }
    return result;
}
