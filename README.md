# File Viewer

A universal file viewer that runs in the browser. It displays files of all kinds, including formats that browsers don't support natively, and shows a complete breakdown of each file's internal structure and metadata.

- Open any number of files at once, each in its own tab. Drag and drop them, paste them, or use the File menu.
- Each file has a **Content** view, a **Structure** view, and a **Hex** view.
- Files are recognized by their contents, even if their extension is wrong.
- Images and other files embedded within a file (such as the thumbnail in a photo) are parsed recursively.
- Everything is processed locally. Nothing is uploaded.

The goal is to be able to open files from any format ever made, and to assist digital preservation by ensuring that obsolete formats continue to be supported, in an open-source way.

Available at http://dbrant.github.io/fileviewer/

## Running it

There is nothing to build or install, and there are no dependencies. Open `index.html` in a browser, or put the files on any web server.

## Current support

The list of formats is under Help > Supported Formats. For some of them, only the structure is shown and not the content: AMR, AVI, OLE, RAR, TIFF (in most browsers), and ZIP. For PSD, RAF, and some TIFF files, the content is the preview image that is embedded in the file.

## How it's organized

- `js/fileformats.js` contains the list of formats, and detects the format of a file.
- `js/datareader.js` contains `DataReader` and `DataStream`, for reading binary data.
- `js/formats/` contains the modules that parse each format. They are loaded only when needed.
- `js/viewers/` contains the viewers that display content of a certain type, such as images or text.
- `js/app/` contains the application itself: menus, tabs, and settings.

These are classic scripts rather than ES modules, because browsers don't load modules from local files. This means that top-level names are shared between all scripts, so start the names in a format module with the name of the format.

## Adding a format

1. Create a module in `js/formats/` with a function that parses the format:

    ```js
    function parseXyz(reader) {
        var results = new ResultNode("XYZ structure");
        try {
            var stream = new DataStream(reader, 4);
            var width = stream.readUShortLe();
            var height = stream.readUShortLe();
            results.add("Width", width);
            results.add("Height", height);

            var image = reader.createImageData(width, height);
            // ...decode the pixels into image.data...
            reader.setContent({ type: "bitmap", imageData: image });
        } catch (e) {
            reader.addWarning("Error while reading XYZ: " + e);
        }
        return results;
    }
    ```

2. Add it to `FileFormatList` in `js/fileformats.js`. The properties are documented there.

    ```js
    new FileFormat({
        name: "XYZ",
        description: "XYZ Paint image.",
        extensions: [ "xyz" ],
        wikiTitle: "XYZ (file format)",
        scripts: [ "fileXyz.js" ],
        detect: function(reader) { return reader.matches(0, "XYZ1"); },
        parse: function(reader) { return parseXyz(reader); }
    }),
    ```

The parse function returns a tree of `ResultNode` objects, which are key-value pairs that describe the structure of the file. They are displayed as plain text. To show a link or an image, use a `ResultLink` or `ResultImage` as the value.

It can also call these methods of the reader:

- `setContent(content)` provides something to display. The types are:
    - `{ type: "bitmap", imageData }` for decoded pixels.
    - `{ type: "image", blob }` for an image that the browser can decode, including SVG. A format that is converted to vector graphics can use this.
    - `{ type: "text", text }` for plain text.
    - `{ type: "audio", blob }` and `{ type: "video", blob }` for media that the browser can play.
- `setEmbeddedPreview(blob)` provides an image that was found inside the file, to display if there's nothing better.
- `addWarning(message)` tells the user about a problem.

If the browser can display the format by itself, set the format's `native` property instead of calling `setContent`.

## Adding a viewer

To display a new type of content, such as rich text, add a class to `js/viewers/`, include it in `index.html`, and list it in `ContentViewers` in `js/app/document.js`, where the methods it needs are documented.

----

Copyright &copy; 2016 Dmitry Brant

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
