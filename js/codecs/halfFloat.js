/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Returns the numbers of 16-bit floats with the given bits.
let halfFloatTable = null;

function getHalfFloatTable() {
    if (!halfFloatTable) {
        halfFloatTable = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) {
            const exponent = i >> 10 & 31, mantissa = i & 1023, value = exponent === 0 ? mantissa * 2 ** -24 : exponent === 31 ? mantissa ? NaN : Infinity : (1 + mantissa / 1024) * 2 ** (exponent - 15);
            halfFloatTable[i] = i & 0x8000 ? -value : value;
        }
    }
    return halfFloatTable;
}
