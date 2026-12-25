/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Bitcoin wallets of Armory, version 1.35, as described in the source code of the program (armoryengine/PyBtcWallet.py)

const ARMORY_NETWORKS = { 0xD9B4BEF9: "Main", 0x0709110B: "Test (testnet)", 0xDAB5BFFA: "Regression test" };
const ARMORY_FLAGS = { 1: "encrypted", 2: "only for watching" };
const ARMORY_HEADER_SIZE = 2048;

function parseArmory(reader) {
    const results = new ResultNode("Armory wallet structure");
    try {
        const version = reader.uintLeAt(8), time = (position) => reader.uintLeAt(position) ? formatDate(reader.uintLeAt(position) * 1000) : "None";
        const header = results.add("Header"), flags = reader.uintLeAt(16);
        header.add("Version", Math.floor(version / 10000000) + "." + formatNumber(Math.floor(version / 100000) % 100));
        header.add("Network", describeEnum(reader.uintLeAt(12), ARMORY_NETWORKS));
        header.add("Flags", describeFlags(flags, ARMORY_FLAGS));
        header.add("Wallet ID", formatHexBytes(reader.bytesAt(24, 6)));
        header.add("Created", time(30));
        header.add("Name", decodeText(reader.bytesAt(38, 32)).replace(/\0.*$/s, ""));
        header.add("Description", decodeText(reader.bytesAt(70, 256)).replace(/\0.*$/s, ""));
        const highest = reader.intLeAt(326);
        header.add("Highest used address", highest >= 0 ? highest : "None");
        if (flags & 1) {
            const node = results.add("Key derivation");
            node.add("Memory", reader.ulongLeAt(334) + " bytes");
            node.add("Iterations", reader.uintLeAt(342));
            node.add("Salt", formatHexBytes(reader.bytesAt(346, 32)));
        }
        results.add("Keys and comments", (reader.length() - ARMORY_HEADER_SIZE) + " bytes");
    } catch (e) {
        reader.addWarning("Error while reading Armory wallet: " + e);
    }
    return results;
}
