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

// A parser for XML, since browsers don't provide theirs to workers.

const XML_ENTITIES = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" };

const XML_NAME = "[^\\s<>/=\"'&;]+";

class XmlElement {

    constructor(name) {
        this.name = name;
        // Array of { name, value }
        this.attributes = [];
        // Only the elements
        this.children = [];
        // The elements and strings inside this element, in order
        this.content = [];
    }

    // The text in this element and all of the elements inside it
    get text() {
        return this.content.map((item) => typeof item === "string" ? item : item.text).join("");
    }

    // Returns null if there is no such attribute.
    getAttribute(name) {
        const attribute = this.attributes.find((item) => item.name === name);
        return attribute ? attribute.value : null;
    }

    // Returns the first of this element and the ones inside it for which the function returns true,
    // or null.
    find(isMatch) {
        if (isMatch(this)) {
            return this;
        }
        for (const child of this.children) {
            const result = child.find(isMatch);
            if (result) {
                return result;
            }
        }
        return null;
    }
}

// Returns the root element. Throws an error if the elements aren't nested properly, but doesn't
// check everything that the standard forbids. Entities that the document defines aren't supported.
function parseXml(text) {
    const tagPattern = new RegExp("<(/?)(" + XML_NAME + ")((?:\\s+" + XML_NAME + "\\s*=\\s*(?:\"[^\"]*\"|'[^']*'))*)\\s*(/?)>", "y");
    const attributePattern = new RegExp("(" + XML_NAME + ")\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", "g");
    const decode = (value) => value.replace(/&([^\s;&]*);/g, (match, name) => {
        if (name[0] === "#") {
            const code = name[1] === "x" ? parseInt(name.substring(2), 16) : parseInt(name.substring(1), 10);
            return code <= 0x10FFFF ? String.fromCodePoint(code) : "\uFFFD";
        }
        return Object.hasOwn(XML_ENTITIES, name) ? XML_ENTITIES[name] : match;
    });

    text = text.replace(/\r\n?/g, "\n");
    // Contains the root element
    const root = new XmlElement("");
    const open = [ root ];
    let position = 0;
    const skipTo = (end, from) => {
        const found = text.indexOf(end, from);
        if (found < 0) {
            throw new Error("The XML is incomplete.");
        }
        position = found + end.length;
        return found;
    };
    while (position < text.length) {
        const start = position, current = open[open.length - 1];
        if (text[start] !== "<") {
            const end = text.indexOf("<", start);
            position = end < 0 ? text.length : end;
            current.content.push(decode(text.substring(start, position)));
        } else if (text.startsWith("<!--", start)) {
            skipTo("-->", start + 4);
        } else if (text.startsWith("<![CDATA[", start)) {
            current.content.push(text.substring(start + 9, skipTo("]]>", start + 9)));
        } else if (text[start + 1] === "?") {
            skipTo("?>", start + 2);
        } else if (text[start + 1] === "!") {
            // A document type, which can have declarations inside
            const inner = text.indexOf("[", start);
            skipTo(">", inner >= 0 && inner < text.indexOf(">", start) ? skipTo("]", inner) : start);
        } else {
            tagPattern.lastIndex = start;
            const tag = tagPattern.exec(text);
            if (!tag) {
                throw new Error("The XML has an invalid tag.");
            }
            position = tagPattern.lastIndex;
            const [ , isEnd, name, attributes, isEmpty ] = tag;
            if (isEnd) {
                if (current.name !== name || open.length === 1) {
                    throw new Error("The XML has mismatched tags.");
                }
                open.pop();
                continue;
            }
            const element = new XmlElement(name);
            for (const [ , key, value1, value2 ] of attributes.matchAll(attributePattern)) {
                element.attributes.push({ name: key, value: decode((value1 === undefined ? value2 : value1).replace(/[\t\n]/g, " ")) });
            }
            current.children.push(element);
            current.content.push(element);
            if (!isEmpty) {
                open.push(element);
            }
        }
    }
    if (open.length > 1 || root.children.length !== 1) {
        throw new Error("The XML is incomplete.");
    }
    return root.children[0];
}
