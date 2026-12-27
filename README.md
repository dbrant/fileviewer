# File Viewer

A universal file viewer that runs in the browser. It displays files of all kinds, including formats that browsers don't support natively, and shows a complete breakdown of each file's internal structure and metadata.

- Open any number of files at once, each in its own tab. Drag and drop them, paste them, or use the File menu.
- Each file has a **Content** view, a **Structure** view, and a **Hex** view. The text in the hex view can be decoded as Windows-1252, ASCII, Macintosh, DOS, or EBCDIC.
- If a file has several images, such as the pages of a TIFF or the frames of an animation, a bar below the image switches between them, and plays them if they're timed.
- Files are recognized by their contents, even if their extension is wrong.
- Images can be exported as PNG or JPEG. Drawings, such as those of AutoCAD (DXF), CorelDRAW, and Windows Metafiles, can also be exported as SVG.
- Images and other files embedded within a file (such as the thumbnail in a photo) are parsed recursively.
- Files can be of any size, such as videos of many gigabytes. Only the parts that are needed are loaded into memory.
- Everything is processed locally. Nothing is uploaded.

The goal is to be able to open files from any format ever made, and to assist digital preservation by ensuring that obsolete formats continue to be supported, in an open-source way.

Available live at https://rivendell.dmitrybrant.com/fileviewer

## Running it

There is nothing to build or install, and there are no dependencies. But the files have to come from a web server, because browsers don't allow background workers on pages that are opened directly from disk (`file://`). Any server will do. If you have Python, run this in the project's directory:

```
python -m http.server 8000 --bind 127.0.0.1
```

Then open http://127.0.0.1:8000/ in a browser. The option `--bind` makes the site available only to your own computer.

## Current support

The list of formats is under Help > Supported Formats. For some of them, only the structure is shown and not the content: AMR, AVI, BPG, MPEG-1 and MPEG-2 videos and transport streams (which most browsers can't play), PDF, RAR, 7-Zip, TAR, ELF and Mach-O programs, Windows shortcuts, and most kinds of OLE and ZIP files. If such a file has a preview image inside, that is shown instead. The same is true for the raw images of digital cameras: what you see is the largest picture that the camera itself stored in the file.

Disk images are only recognized, such as those of virtual machines, CDs, floppy disks, and partitions. A button opens them in our sister app, [Disk Image Workbench](https://github.com/dbrant/diskviewer), which shows the files inside. These formats have the property `isDiskImage` in the list, and no parser.

Images are decoded by the browser if it supports the format, and by our own code otherwise. These features aren't supported yet:

- JPEG: arithmetic coding, and hierarchical images.
- TIFF: Zstandard, WebP, and other rare types of compression.
- PSD: layer effects and adjustment layers, which matter only if the file was saved without a merged image.
- PDF: encrypted files. Only the encryption settings and the parts that aren't encrypted are shown.
- WMF: areas that are filled up to a border, and some rare ways of combining colors.
- CDR (CorelDRAW 1 to X5, and the compressed and CMX files of Corel's clipart): the paragraph text of CorelDRAW 4, and all text of version 8 and later. Effects like lenses, PowerClips and extrusions are drawn as their plain shapes, PostScript fills and the vector patterns of version 6 and later as gray, and fonts are replaced with similar ones of the browser. Text in paragraph frames is wrapped at estimated widths. The files of CorelDRAW X6 and later show only their structure and preview image. Placed EPS files show the preview image that is stored with them. Pantone colors (used by CorelDRAW 1 to 5, and some CMX files) are mostly shown in shades of gray: their RGB values are in libcdr, under the Mozilla Public License 2.0, and could be added as a separate file that keeps that license (see `cdrPantoneToRgb` in `js/formats/cdrRenderer.js`).
- DXF: solids, regions, and surfaces (their shapes are in the format of the ACIS modeler), objects of AutoCAD extensions, point clouds, shapes from SHX files, and text within types of lines. Attached PDF files aren't shown, and other attached files (images, other drawings, and OLE objects) only as an empty frame or by name. Text in AutoCAD's own SHX fonts uses similar fonts of the browser, so its width can be different. Parts that can't be shown are listed in a warning.
- DICOM: images that are compressed as MPEG video.
- Audio and video: only what the browser itself can play. A note says so if it can't show the picture of a video, or can't play the sound of an MKV file. Subtitles in MKV files aren't shown during playback.
- MPEG: in videos and transport streams (TS and M2TS files) larger than 64 MB, only the first part is examined in detail. Compressed texts in American (ATSC) program guides aren't shown, and scrambled streams are only listed.
- EXE, DLL, and other programs for Windows, DOS, and OS/2: the content is the icons, pictures, and fonts inside, if there are any. The code isn't disassembled. Digital signatures are described, but not verified. The resources of OS/2 programs, and the contents of .NET resource files, aren't shown.
- ELF and Mach-O (programs and libraries for Linux, macOS, and other systems): the code isn't disassembled, and debug information isn't shown. Signatures are described, but not verified. Names of C++, Rust, and Swift symbols are shown in their encoded form.
- LNK (Windows shortcuts): the contents of some rare items, such as those of portable devices, are shown only as the texts that are found inside. Shortcuts within jump lists aren't supported.
- 7-Zip: files aren't unpacked. The list of files can't be shown if it's encrypted too. In archives that are split into volumes, the list is at the end of the last one, so it can't be shown for the first one alone.
- GIF, PNG, WebP, AVIF, and JPEG XL: animations can be paused and viewed frame by frame only if the browser has the `ImageDecoder` interface. Otherwise they just play.
- HEIF: only the main image is shown, if the browser supports the format at all.
- JPEG XL: the image is shown only if the browser supports the format. Otherwise, only the structure is shown, and the thumbnail if there is one. ICC profiles aren't shown.
- IFF: animations (ANIM) show only the frames that are complete images. Sounds (8SVX) aren't played, and AIFF sounds only if the browser supports them.
- FITS: tables are described, but their rows aren't shown.
- CINE: JPEG compression, and packed samples of 12 bits.
- BPG: images aren't decoded. If the Exif metadata has a thumbnail, that is shown instead.
- LFP (Lytro): raw pictures are shown as the sensor sees them, through an array of tiny lenses. Turning them into a photo takes calibration data for the specific camera.
- CUT (Dr. Halo): images are shown in shades of gray, since their colors are in a separate file.
- AU: sounds that are compressed with G.721, G.722, or G.723 aren't played.
- CAF: only uncompressed and Apple Lossless audio is played.
- AC-3 and OptimFROG: played only if the browser supports the format, which most don't.
- Monkey's Audio, Windows Media, and RealMedia: only the structure and the cover art are shown, since browsers can't play them.
- MIDI: played with a few simple waveforms, which don't sound much like the actual instruments.
- FLV: videos are played if they are in H.264. The older formats (Sorenson H.263, VP6, and screen video) aren't supported, but their sound is played.
- DAV: only videos in H.264 are played.
- R3D: frames are only shown for the first cameras (RED One), since later ones encrypt them.
- SQLite and other databases: the first 1000 rows of each table are shown.
- EXR: images that are compressed with DWAA or DWAB.
- PXF (embroidery): the stitches. The picture of the design is shown instead.
- INDD (InDesign): only the metadata and the previews of the pages that are in it are shown, because the format isn't public.
- DjVu: layers that are compressed as a fax, JPEG, or JPEG 2000, which are rare.
- TTF, OTF, WOFF: variations of fonts, and glyphs in color.
- PS, EPS: fonts that aren't in the file are replaced by similar ones, and some kinds of color gradients.
- SWF: programs inside movies, sounds, videos, and filters.
- OBJ: colors and textures aren't shown, because they are in other files.
- glTF, GLB: animations, reflections, and models with Draco or meshopt compression.
- FBX: animations, and textures that are in other files. Models with skeletons are shown in their original pose.
- DirectX models (X), LightWave models (LWO): textures, which are in other files, and animations.
- Blender: modifiers, curves, and most kinds of materials.
- Maya scenes: only polygon meshes that are stored in the file, and surfaces of the text form. Materials aren't shown.
- OpenVDB: clouds, smoke, and fire are shown with simple lighting, and reduced to at most 32 million cells. For points, velocities, and other kinds of values, only the surface around the active voxels is shown.
- Clip Studio Paint: pixels of the layers. The file's own picture of the whole drawing is shown.
- SketchUp: models of versions other than 5 to 8, and models with texts or dimensions. Only their pictures are shown.
- ZBrush: the 3D model. Only its thumbnail is shown.
- EMF: drawings that are only in the newer form (EMF+).
- Outlook files (PST): messages that have only an RTF text show no text.
- Berkeley DB: only tables that are B-trees.
- SQL Server databases (MDF), Armory wallets, and registration memories of Yamaha keyboards (RGT): only their structure is shown.
- DWG: rendering. Only the preview of a drawing is shown, together with its properties and the types of its objects (R13 to 2000).

## How it's organized

- `js/fileformats.js` contains the list of formats, and detects the format of a file.
- `js/fileWorker.js` is the background worker that detects, parses, and decodes a file. Every open file has its own.
- `js/datareader.js` contains `DataReader` and `DataStream`, for reading binary data from a file or from memory.
- `js/formatting.js` contains functions that turn values into text, such as dates, durations, and flags.
- `js/codecs/` contains decoders that are used by several formats: Deflate, Brotli, LZMA, PackBits, CCITT fax, JPEG, JPEG-LS, and JPEG 2000, as well as color conversion and color filter interpolation. The larger decoders for a single format, such as DirectX textures and ART, are also here.
- `js/formats/` contains the modules that parse each format. They are loaded only when needed. Of these, `metadata.js` describes the kinds of metadata that many formats have in common (XMP, ICC profiles, and IPTC), and parses embedded images. `tiff.js` does the same for Exif, and `xml.js` parses XML.
- `js/viewers/` contains the viewers that display content of a certain type, such as images or text.
- `js/app/` contains the application itself: menus, tabs, and settings. `fileWorkerClient.js` is what it uses to communicate with the workers.

Everything that depends on the size or complexity of a file happens in its worker, so that the page stays responsive. This includes the format modules and codecs, so these can't use the `document`, or anything else that exists only in a page. The page gets the results: the structure, the content, and the pixels of each page of an image when it's shown. Closing a file stops its worker.

These are classic scripts rather than ES modules. This means that top-level names are shared between all scripts, so start the names in a format module with the name of the format.

## Adding a format

1. Create a module in `js/formats/` with a function that parses the format:

    ```js
    function parseXyz(reader) {
        const results = new ResultNode("XYZ structure");
        try {
            const stream = new DataStream(reader, 4);
            const width = stream.readUShortLe();
            const height = stream.readUShortLe();
            results.add("Width", width);
            results.add("Height", height);

            const image = new ImageData(width, height);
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
        scripts: [ "formats/fileXyz.js" ],
        detect: function(reader) { return reader.matches(0, "XYZ1"); },
        parse: function(reader) { return parseXyz(reader); }
    }),
    ```

The parse function returns a tree of `ResultNode` objects, which are key-value pairs that describe the structure of the file. They are displayed as plain text. To show a link or an image, use a `ResultLink` or `ResultImage` as the value.

The reader loads parts of the file as they are used, and keeps only the most recent ones in memory. To keep this working for large files:

- Skip over data that isn't needed, instead of reading it. `blobAt(offset, length)` refers to part of the file without loading it.
- Call `bytesAt(offset, length)` only for as much as needed. Loading a whole image to decode it is fine.
- If the structure can be found only by going through the whole file, stop after `READER_SCAN_LIMIT` bytes, and tell the user that the result is incomplete or an estimate.

It can also call these methods of the reader:

- `setContent(content)` provides something to display. The types are:
    - `{ type: "bitmap", imageData }` for decoded pixels.
    - `{ type: "image", blob }` for an image that the browser can decode, including SVG. A format that is converted to vector graphics can use this.
    - `{ type: "bitmap", pageCount, getPage }` or `{ type: "image", pageCount, getPage }` for several pages or frames, where `getPage(index)` returns the pixels or the blob of a page. The function can take its time, or return a promise. Pages can also have names and durations. See `js/viewers/imageViewer.js` for all of the options.
    - `{ type: "text", text }` for plain text.
    - `{ type: "table", pageCount, getPage, names }` for the tables of a database, where `getPage(index)` returns `{ columns, rows }`. See `js/viewers/tableViewer.js`.
    - `{ type: "model", parts, up }` for 3D models, where each part has at least the `positions` of its vertices. See `js/viewers/modelViewer.js`.
    - `{ type: "audio", blob }` and `{ type: "video", blob }` for media that the browser can play.
- `setFallbackContent(callback)` provides a function that returns the content, to call only if the browser can't display the file by itself.
- `setEmbeddedPreview(blob)` provides an image that was found inside the file, to display if there's nothing better.
- `setFormatDetails(details)` changes the name and description of the format, if finding out what the file really is takes more than looking at its first few bytes.
- `addWarning(message)` tells the user about a problem.

If the browser can display the format by itself, set the format's `native` property instead of calling `setContent`.

## Adding a viewer

To display a new type of content, such as rich text, add a class to `js/viewers/`, include it in `index.html`, and list it in `ContentViewers` in `js/app/document.js`, where the methods it needs are documented.

----

Copyright &copy; 2016-2026 Dmitry Brant

https://dmitrybrant.com

Licensed under the [MIT License](LICENSE), except for `js/codecs/brotliDictionary.js`, which is from [Brotli](https://github.com/google/brotli), by the Brotli Authors, and also under the MIT License.
