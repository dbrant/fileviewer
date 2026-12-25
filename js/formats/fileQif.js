/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Quicken Interchange Format: lines that start with a letter for the kind of value. A line with "^" ends a record.

const QIF_TRANSACTION = { D: "Date", T: "Amount", U: "Amount", M: "Memo", C: "Cleared", N: "Number", P: "Payee", A: "Address", L: "Category", F: "Reimbursable", S: "Split category", E: "Split memo", $: "Split amount", "%": "Split percentage" };
const QIF_INVESTMENT = { D: "Date", N: "Action", Y: "Security", I: "Price", Q: "Quantity", T: "Amount", U: "Amount", C: "Cleared", P: "Text", M: "Memo", O: "Commission", L: "Account", $: "Amount transferred" };
const QIF_LISTS = {
    Cat: { N: "Name", D: "Description", T: "For taxes", I: "Income", E: "Expense", B: "Budget", R: "Tax schedule" },
    Class: { N: "Name", D: "Description" },
    Tag: { N: "Name", D: "Description" },
    Memorized: Object.assign({ K: "Kind" }, QIF_TRANSACTION),
    Security: { N: "Name", S: "Symbol", T: "Type", G: "Goal" },
    Account: { N: "Name", T: "Type", D: "Description", L: "Credit limit", X: "Tax", "/": "Date of balance", $: "Balance" },
    Invst: QIF_INVESTMENT
};
const QIF_TYPES = { Bank: "Bank account", Cash: "Cash", CCard: "Credit card", Invst: "Investments", "Oth A": "Other assets", "Oth L": "Other liabilities", Invoice: "Invoices", Cat: "Categories", Class: "Classes", Tag: "Tags", Memorized: "Memorized transactions",
    Security: "Securities", Account: "Accounts", Prices: "Prices" };
const QIF_MAX_ROWS = 1000;

function parseQif(reader) {
    const results = new ResultNode("QIF structure");
    try {
        const lists = [];
        let list = null, record = null;
        for (const line of decodeText(reader.bytesAt(0, READER_SCAN_LIMIT)).split(/\r\n?|\n/)) {
            if (line.startsWith("!")) {
                const match = /^!(?:Type:(.*)|(Account)\s*$)/i.exec(line.trim());
                if (match) {
                    list = { type: match[1] || match[2], records: [] };
                    lists.push(list);
                    record = null;
                } else {
                    results.add("Setting", line.substring(1));
                }
            } else if (list && line.startsWith("^")) {
                record = null;
            } else if (list && line.length > 0) {
                if (!record) {
                    record = {};
                    list.records.push(record);
                }
                const key = line[0], value = line.substring(1).trim();
                record[key] = record[key] !== undefined ? record[key] + "\n" + value : value;
            }
        }
        const filled = lists.filter(({ records }) => records.length > 0);
        filled.forEach(({ type, records }) => results.add(QIF_TYPES[type] || type, records.length + (records.length === 1 ? " record" : " records")));
        if (filled.length > 0) {
            reader.setContent({
                type: "table", pageCount: filled.length, names: filled.map(({ type, records }) => (QIF_TYPES[type] || type) + " (" + records.length + ")"),
                getPage: (i) => {
                    const { type, records } = filled[i], names = QIF_LISTS[type] || QIF_TRANSACTION, rows = records.slice(0, QIF_MAX_ROWS), keys = new Set();
                    records.forEach((item) => Object.keys(item).forEach((key) => keys.add(key)));
                    // Newer programs write the amount twice.
                    if (keys.has("T") && names.U) {
                        keys.delete("U");
                    }
                    const order = Object.keys(names), columns = Array.from(keys).sort((a, b) => (order.indexOf(a) + 1 || 100) - (order.indexOf(b) + 1 || 100));
                    return { columns: columns.map((key) => names[key] || key), rows: rows.map((item) => columns.map((key) => item[key] === undefined ? null : item[key] || "Yes")),
                        note: records.length > rows.length ? "These are the first " + rows.length + " rows of " + records.length + "." : "" };
                }
            });
        }
    } catch (e) {
        reader.addWarning("Error while reading QIF: " + e);
    }
    return results;
}
