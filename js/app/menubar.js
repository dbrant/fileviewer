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

const MENU_SEPARATOR = null;

/*
 A desktop-style menu bar, with keyboard navigation.

 Takes a list of { label, items }, where items is a function that returns the current list of
 commands, called each time the menu is opened. A command has these properties:

 label       Text to display.
 run         function() that performs the command.
 enabled     function() that returns whether the command is available. Optional.
 shortcut    Text describing the keyboard shortcut. Optional.
 checked     function() that returns whether to show a check mark. Optional.
 radio       True if the check mark indicates one choice out of several.
 */
class MenuBar {

    constructor(element, menus) {
        this.element = element;
        this.menus = menus;
        this.openIndex = -1;
        this.popup = null;

        element.setAttribute("role", "menubar");
        this.buttons = menus.map((menu, index) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "menu-button";
            button.textContent = menu.label;
            button.tabIndex = index === 0 ? 0 : -1;
            button.setAttribute("role", "menuitem");
            button.setAttribute("aria-haspopup", "menu");
            button.setAttribute("aria-expanded", "false");
            button.addEventListener("click", () => {
                if (this.openIndex === index) {
                    this.close();
                } else {
                    this.open(index);
                }
            });
            button.addEventListener("pointerenter", () => {
                if (this.openIndex >= 0 && this.openIndex !== index) {
                    this.open(index);
                }
            });
            element.append(button);
            return button;
        });

        // Keeps the selection in the document intact, so that it can be copied.
        element.addEventListener("mousedown", (event) => event.preventDefault());
        element.addEventListener("keydown", (event) => this.onKeyDown(event));
        document.addEventListener("pointerdown", (event) => {
            if (this.openIndex >= 0 && !element.contains(event.target)) {
                this.close(false);
            }
        });
        window.addEventListener("blur", () => this.close(false));
    }

    // Moves the keyboard focus to the menu bar.
    focus() {
        this.rememberFocus();
        this.focusButton(0);
    }

    rememberFocus() {
        if (!this.element.contains(document.activeElement)) {
            this.previousFocus = document.activeElement;
        }
    }

    restoreFocus() {
        if (this.previousFocus && this.previousFocus.isConnected) {
            this.previousFocus.focus();
        } else if (this.element.contains(document.activeElement)) {
            document.activeElement.blur();
        }
    }

    focusButton(index) {
        this.buttons.forEach((button, i) => { button.tabIndex = i === index ? 0 : -1; });
        this.buttons[index].focus();
    }

    open(index, focusLast) {
        this.rememberFocus();
        this.removePopup();
        this.openIndex = index;

        const popup = document.createElement("div");
        popup.className = "menu-popup";
        popup.setAttribute("role", "menu");
        popup.setAttribute("aria-label", this.menus[index].label);
        this.menus[index].items().forEach((command) => popup.append(this.createItem(command)));
        this.popup = popup;

        const button = this.buttons[index];
        button.setAttribute("aria-expanded", "true");
        this.focusButton(index);
        this.element.append(popup);
        popup.style.left = Math.max(0, Math.min(button.offsetLeft, window.innerWidth - popup.offsetWidth)) + "px";

        const items = this.getItems();
        if (items.length > 0) {
            items[focusLast ? items.length - 1 : 0].focus();
        }
    }

    createItem(command) {
        if (command === MENU_SEPARATOR) {
            const separator = document.createElement("div");
            separator.className = "menu-separator";
            separator.setAttribute("role", "separator");
            return separator;
        }
        const item = document.createElement("button");
        item.type = "button";
        item.className = "menu-item";
        item.tabIndex = -1;
        item.setAttribute("role", !command.checked ? "menuitem" : command.radio ? "menuitemradio" : "menuitemcheckbox");
        if (command.checked) {
            item.setAttribute("aria-checked", String(!!command.checked()));
        }
        const label = document.createElement("span");
        label.className = "menu-label";
        label.textContent = command.label;
        item.append(label);
        if (command.shortcut) {
            const shortcut = document.createElement("kbd");
            shortcut.textContent = command.shortcut;
            item.append(shortcut);
        }
        const enabled = !command.enabled || command.enabled();
        item.setAttribute("aria-disabled", String(!enabled));
        item.addEventListener("pointerenter", () => item.focus());
        item.addEventListener("click", () => {
            if (enabled) {
                this.close();
                command.run();
            }
        });
        return item;
    }

    getItems() {
        return this.popup ? Array.from(this.popup.querySelectorAll(".menu-item")) : [];
    }

    removePopup() {
        if (this.popup) {
            this.popup.remove();
            this.popup = null;
            this.buttons[this.openIndex].setAttribute("aria-expanded", "false");
        }
        this.openIndex = -1;
    }

    close(restoreFocus = true) {
        if (this.openIndex >= 0) {
            this.removePopup();
            if (restoreFocus) {
                this.restoreFocus();
            }
        }
    }

    onKeyDown(event) {
        if (event.ctrlKey || event.altKey || event.metaKey) {
            return;
        }
        const isOpen = this.openIndex >= 0;
        const items = this.getItems();
        const itemIndex = items.indexOf(document.activeElement);
        const buttonIndex = isOpen ? this.openIndex : this.buttons.indexOf(document.activeElement);
        const wrap = (index, count) => (index + count) % count;

        switch (event.key) {
            case "ArrowLeft":
            case "ArrowRight": {
                const next = wrap(buttonIndex + (event.key === "ArrowRight" ? 1 : -1), this.buttons.length);
                if (isOpen) {
                    this.open(next);
                } else {
                    this.focusButton(next);
                }
                break;
            }
            case "ArrowDown":
            case "ArrowUp":
                if (!isOpen) {
                    this.open(buttonIndex, event.key === "ArrowUp");
                } else if (items.length > 0) {
                    items[event.key === "ArrowDown" ? wrap(itemIndex + 1, items.length) : wrap(Math.max(itemIndex, 0) - 1, items.length)].focus();
                }
                break;
            case "Home":
            case "End":
                if (isOpen && items.length > 0) {
                    items[event.key === "Home" ? 0 : items.length - 1].focus();
                }
                break;
            case "Escape":
                if (isOpen) {
                    this.close();
                } else {
                    this.restoreFocus();
                }
                break;
            case "Tab":
                this.close();
                return;
            default: {
                if (event.key.length !== 1 || event.key === " ") {
                    return;
                }
                // Jump to the next entry that starts with the typed letter.
                const entries = isOpen ? items : this.buttons;
                const current = entries.indexOf(document.activeElement);
                const match = entries.concat(entries).slice(current + 1)
                    .find((entry) => entry.textContent.toLowerCase().startsWith(event.key.toLowerCase()));
                if (match) {
                    match.focus();
                }
            }
        }
        event.preventDefault();
        event.stopPropagation();
    }
}
