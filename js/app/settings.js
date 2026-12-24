/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Preferences that persist between visits. Each one is exposed to the style sheet as a
// data attribute of the root element.
const Settings = {

    // The theme's attribute and storage key are also used by the inline script in index.html.
    defaults: { theme: "auto", smoothing: "off", wordwrap: "on", statusbar: "on" },

    values: {},

    init() {
        for (const name in this.defaults) {
            let value = null;
            try {
                value = localStorage.getItem(name);
            } catch (e) {
                // storage is blocked by the browser's privacy settings
            }
            this.apply(name, value || this.defaults[name]);
        }
    },

    get(name) {
        return this.values[name];
    },

    set(name, value) {
        this.apply(name, value);
        try {
            localStorage.setItem(name, value);
        } catch (e) {
            // the setting still applies until the page is closed
        }
    },

    toggle(name) {
        this.set(name, this.get(name) === "on" ? "off" : "on");
    },

    apply(name, value) {
        this.values[name] = value;
        document.documentElement.setAttribute("data-" + name, value);
    }
};
