/*
 Copyright (c) 2026 Dmitry Brant.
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

// Sets up the menus, keyboard shortcuts, and everything else around the open files.
(function() {
    const byId = (id) => document.getElementById(id);
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    const fileInput = byId("fileInput");
    const toast = byId("toast");
    let toastTimer;

    Settings.init();
    const workspace = new Workspace(byId("fileTabs"), byId("documents"), updateWindow, showToast);

    const activeDocument = () => workspace.active;
    const hasDocument = () => workspace.active !== null;
    const activeImage = () => workspace.active && workspace.active.activeImage;
    const hasImage = () => !!activeImage();
    const hasVectorImage = () => hasImage() && activeImage().isVector;
    const hasPages = () => hasImage() && activeImage().pageCount > 1;
    const showPage = (step) => activeImage().goToPage(activeImage().pageIndex + step);
    const canPlay = () => hasImage() && activeImage().canPlay;

    // Most shortcuts avoid Ctrl, since browsers reserve or already use those combinations.
    // The key is compared to event.code if it's more than one character long.
    const commands = {
        open: { label: "Open…", keys: { mod: true, key: "o" }, run: () => fileInput.click() },
        exportPng: { label: "Export as PNG…", enabled: hasImage, run: () => exportImage("image/png", "png") },
        exportJpeg: { label: "Export as JPEG…", enabled: hasImage, run: () => exportImage("image/jpeg", "jpg") },
        exportSvg: { label: "Export as SVG…", enabled: hasVectorImage, run: () => exportImage("image/svg+xml", "svg") },
        close: { label: "Close", keys: { alt: true, key: "KeyW", name: "W" }, enabled: hasDocument, run: () => workspace.close(activeDocument()) },
        closeAll: { label: "Close All", enabled: hasDocument, run: () => workspace.closeAll() },

        copy: { label: "Copy", shortcut: isMac ? "⌘C" : "Ctrl+C", enabled: () => hasSelection() || hasImage(), run: copy },
        copyStructure: { label: "Copy Structure as Text", enabled: () => hasView("structure"), run: copyStructure },
        selectAll: {
            label: "Select All",
            enabled: () => hasDocument() && !!activeDocument().activeViewer && !!activeDocument().activeViewer.selectAll,
            run: () => activeDocument().activeViewer.selectAll()
        },

        viewContent: viewCommand("content", "Content", "1"),
        viewStructure: viewCommand("structure", "Structure", "2"),
        viewHex: viewCommand("hex", "Hex", "3"),

        zoomIn: { label: "Zoom In", keys: { key: "+" }, enabled: hasImage, run: () => activeImage().zoomIn() },
        zoomOut: { label: "Zoom Out", keys: { key: "-" }, enabled: hasImage, run: () => activeImage().zoomOut() },
        zoomActual: { label: "Actual Size", keys: { key: "1" }, enabled: hasImage, run: () => activeImage().zoomToActualSize() },
        zoomFit: { label: "Fit to Window", keys: { key: "0" }, enabled: hasImage, run: () => activeImage().zoomToFit() },

        // These keys also scroll, so leave them alone when there's nothing else to do.
        nextPage: { label: "Next Page", keys: { key: "PageDown", name: "Page Down" }, isOptional: true, enabled: hasPages, run: () => showPage(1) },
        previousPage: { label: "Previous Page", keys: { key: "PageUp", name: "Page Up" }, isOptional: true, enabled: hasPages, run: () => showPage(-1) },
        firstPage: { label: "First Page", keys: { key: "Home" }, isOptional: true, enabled: hasPages, run: () => showPage(-Infinity) },
        lastPage: { label: "Last Page", keys: { key: "End" }, isOptional: true, enabled: hasPages, run: () => showPage(Infinity) },
        play: { label: "Play", keys: { key: "Space", name: "Space" }, isOptional: true, enabled: canPlay, checked: () => canPlay() && !!activeImage().isPlaying, run: () => activeImage().togglePlaying() },
        smoothing: settingCommand("smoothing", "Smooth Enlarged Images"),
        wordWrap: settingCommand("wordwrap", "Word Wrap"),
        statusBar: settingCommand("statusbar", "Status Bar"),
        themeAuto: themeCommand("auto", "System Theme"),
        themeLight: themeCommand("light", "Light Theme"),
        themeDark: themeCommand("dark", "Dark Theme"),
        fullScreen: {
            label: "Full Screen",
            enabled: () => document.fullscreenEnabled,
            checked: () => !!document.fullscreenElement,
            run: () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
        },

        nextFile: { label: "Next File", keys: { alt: true, key: "PageDown", name: "Page Down" }, enabled: hasDocument, run: () => workspace.activateNext(1) },
        previousFile: { label: "Previous File", keys: { alt: true, key: "PageUp", name: "Page Up" }, enabled: hasDocument, run: () => workspace.activateNext(-1) },

        shortcuts: { label: "Keyboard Shortcuts", run: () => byId("shortcutsDialog").showModal() },
        formats: { label: "Supported Formats", run: () => byId("formatsDialog").showModal() },
        about: { label: "About File Viewer", run: () => byId("aboutDialog").showModal() }
    };

    for (const id in commands) {
        if (commands[id].keys) {
            commands[id].shortcut = describeKeys(commands[id].keys);
        }
    }

    const c = commands;
    const menuBar = new MenuBar(byId("menuBar"), [
        { label: "File", items: () => [ c.open, MENU_SEPARATOR, c.exportPng, c.exportJpeg, c.exportSvg, MENU_SEPARATOR, c.close, c.closeAll ] },
        { label: "Edit", items: () => [ c.copy, c.copyStructure, MENU_SEPARATOR, c.selectAll ] },
        { label: "View", items: () => [
            c.viewContent, c.viewStructure, c.viewHex, MENU_SEPARATOR,
            c.zoomIn, c.zoomOut, c.zoomActual, c.zoomFit, MENU_SEPARATOR,
            c.nextPage, c.previousPage, c.firstPage, c.lastPage, c.play, MENU_SEPARATOR,
            c.smoothing, c.wordWrap, c.statusBar, MENU_SEPARATOR,
            c.themeAuto, c.themeLight, c.themeDark, MENU_SEPARATOR,
            c.fullScreen
        ] },
        { label: "Window", items: () => [ c.nextFile, c.previousFile ].concat(
            hasDocument() ? [ MENU_SEPARATOR ] : [],
            workspace.documents.map((doc) => ({
                label: doc.file.name,
                radio: true,
                checked: () => doc === workspace.active,
                run: () => workspace.activate(doc)
            }))
        ) },
        { label: "Help", items: () => [ c.shortcuts, c.formats, MENU_SEPARATOR, c.about ] }
    ]);

    function viewCommand(view, label, digit) {
        return {
            label,
            keys: { alt: true, key: "Digit" + digit, name: digit },
            radio: true,
            enabled: () => hasView(view),
            checked: () => hasDocument() && activeDocument().activeView === view,
            run: () => activeDocument().showView(view)
        };
    }

    function settingCommand(name, label) {
        return {
            label,
            checked: () => Settings.get(name) === "on",
            run: () => Settings.toggle(name)
        };
    }

    function themeCommand(theme, label) {
        return {
            label,
            radio: true,
            checked: () => Settings.get("theme") === theme,
            run: () => Settings.set("theme", theme)
        };
    }

    function describeKeys(keys) {
        const name = keys.name || keys.key.toUpperCase();
        if (isMac) {
            return (keys.alt ? "⌥" : "") + (keys.mod ? "⌘" : "") + name;
        }
        return (keys.mod ? "Ctrl+" : "") + (keys.alt ? "Alt+" : "") + name;
    }

    function matchesKeys(event, keys) {
        const mod = isMac ? event.metaKey : event.ctrlKey;
        const otherMod = isMac ? event.ctrlKey : event.metaKey;
        // With Alt, some keyboard layouts produce a different character.
        let key = keys.key.length > 1 ? event.code : event.key.toLowerCase();
        if (key === "=") {
            key = "+"; // the same key, without Shift
        }
        return key === keys.key && mod === !!keys.mod && event.altKey === !!keys.alt && !otherMod;
    }

    function hasView(name) {
        return hasDocument() && activeDocument().hasView(name);
    }

    function hasSelection() {
        const selection = window.getSelection();
        return !!selection && !selection.isCollapsed;
    }

    function updateWindow() {
        const doc = activeDocument();
        document.title = doc ? doc.file.name + " - File Viewer" : "File Viewer";
        byId("welcome").hidden = !!doc;
        byId("fileTabs").hidden = !doc;
        const status = doc ? doc.getStatus() : { description: "Ready", details: [] };
        byId("statusDescription").textContent = status.description;
        byId("statusDetails").replaceChildren(...status.details.map((detail) => {
            const item = document.createElement("span");
            item.textContent = detail;
            return item;
        }));
    }

    function showToast(message) {
        toast.textContent = message;
        toast.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
    }

    async function exportImage(mimeType, extension) {
        const name = activeDocument().file.name;
        try {
            const image = activeImage();
            const suffix = image.pageCount > 1 ? "-" + (image.pageIndex + 1) : "";
            const blob = await image.toBlob(mimeType);
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = name.replace(/\.[^.]*$/, "") + suffix + "." + extension;
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        } catch (e) {
            showToast("Could not export this image. " + e.message);
        }
    }

    async function copy() {
        try {
            if (hasSelection()) {
                await navigator.clipboard.writeText(window.getSelection().toString());
            } else {
                await navigator.clipboard.write([ new ClipboardItem({ "image/png": activeImage().toBlob("image/png") }) ]);
                showToast("Image copied to the clipboard.");
            }
        } catch (e) {
            showToast("Could not copy. " + e.message);
        }
    }

    async function copyStructure() {
        try {
            await navigator.clipboard.writeText(activeDocument().viewers.structure.toText());
            showToast("Structure copied to the clipboard.");
        } catch (e) {
            showToast("Could not copy. " + e.message);
        }
    }

    document.addEventListener("keydown", (event) => {
        if (event.defaultPrevented || document.querySelector("dialog[open]")) {
            return;
        }
        if (event.key === "F10" && !event.shiftKey) {
            event.preventDefault();
            menuBar.focus();
            return;
        }
        // The space bar also activates buttons.
        if (event.key === " " && event.target.closest("button, input, a, summary")) {
            return;
        }
        for (const id in commands) {
            const command = commands[id];
            if (command.keys && matchesKeys(event, command.keys)) {
                if (command.isOptional && !command.enabled()) {
                    return;
                }
                event.preventDefault();
                if (!command.enabled || command.enabled()) {
                    menuBar.close();
                    command.run();
                }
                return;
            }
        }
    });

    // The browser handles Ctrl+C for text. Without a selection, copy the image.
    document.addEventListener("copy", (event) => {
        if (!hasSelection() && hasImage()) {
            event.preventDefault();
            copy();
        }
    });

    document.addEventListener("paste", (event) => {
        if (event.clipboardData.files.length > 0) {
            event.preventDefault();
            workspace.openFiles(event.clipboardData.files);
        }
    });

    fileInput.addEventListener("change", () => {
        workspace.openFiles(fileInput.files);
        // Allows the same file to be chosen again.
        fileInput.value = "";
    });

    const isFileDrag = (event) => event.dataTransfer && event.dataTransfer.types.includes("Files");
    document.addEventListener("dragover", (event) => {
        if (isFileDrag(event)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            document.body.classList.add("dragging");
        }
    });
    document.addEventListener("dragleave", (event) => {
        // There is no related target when leaving the window.
        if (!event.relatedTarget) {
            document.body.classList.remove("dragging");
        }
    });
    document.addEventListener("drop", (event) => {
        document.body.classList.remove("dragging");
        if (isFileDrag(event)) {
            event.preventDefault();
            workspace.openFiles(event.dataTransfer.files);
        }
    });

    byId("openButton").addEventListener("click", commands.open.run);
    toast.addEventListener("click", () => { toast.hidden = true; });

    byId("shortcutsList").append(...Object.values(commands).filter((command) => command.shortcut)
        .concat({ label: "Go to Menu Bar", shortcut: "F10" }, { label: "Open Pasted Files", shortcut: isMac ? "⌘V" : "Ctrl+V" })
        .map((command) => {
            const row = document.createElement("div");
            const keys = document.createElement("kbd");
            keys.textContent = command.shortcut;
            row.append(command.label.replace("…", ""), keys);
            return row;
        }));

    byId("formatsList").append(...FileFormatList.map((format) => {
        const row = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = format.name;
        row.append(name, format.description);
        return row;
    }));

    updateWindow();
    if (location.protocol === "file:") {
        showToast("Files can't be opened, because this page didn't come from a web server. See the readme file.");
    }
})();
