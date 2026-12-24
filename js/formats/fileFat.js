/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Disk images with a FAT file system, such as those of floppy disks

const FAT_MEDIA_TYPES = { 0xF0: "3.5-inch floppy disk", 0xF8: "Hard disk", 0xF9: "3.5-inch (720 KB) or 5.25-inch (1.2 MB) floppy disk", 0xFA: "RAM disk", 0xFC: "5.25-inch floppy disk (180 KB)", 0xFD: "5.25-inch floppy disk (360 KB)",
    0xFE: "5.25-inch floppy disk (160 KB)", 0xFF: "5.25-inch floppy disk (320 KB)" };
const FAT_ATTRIBUTES = { 1: "read-only", 2: "hidden", 4: "system", 8: "volume label", 0x10: "folder", 0x20: "archive" };
const FAT_LONG_NAME = 0x0F, FAT_FOLDER = 0x10, FAT_LABEL = 8;
const FAT_ENTRY_SIZE = 32;

const FAT_MAX_FILES = 10000;
const FAT_MAX_IMAGES = 200;
const FAT_MAX_DEPTH = 32;

function parseFat(reader) {
    const results = new ResultNode("FAT disk image structure");
    try {
        const disk = new FatDisk(reader);
        disk.describe(results);
        const files = results.add("Files");
        disk.addFolder(files, disk.isFat32 ? disk.getChain(disk.rootCluster).map((cluster) => disk.getClusterRange(cluster)) : [ { start: disk.rootStart, size: disk.rootSize } ], 0);
        files.value = disk.fileCount;
        if (disk.label) {
            results.add("Volume label", disk.label);
        }
        results.add("Total size of the files", disk.totalSize + " bytes");
        results.add("Deleted files and folders", disk.deletedCount);
        if (disk.isDamaged) {
            reader.addWarning("Some of the files or folders are damaged or truncated.");
        }
        const { images } = disk;
        if (images.length > 0) {
            reader.setContent({ type: "image", pageCount: images.length, getPage: (i) => images[i].blob, pageLabel: "Picture", getPageName: (i) => images[i].name });
        }
    } catch (e) {
        reader.addWarning("Error while reading FAT disk image: " + e);
    }
    return results;
}

class FatDisk {

    constructor(reader) {
        this.reader = reader;
        this.sectorSize = reader.ushortLeAt(11);
        this.clusterSize = reader.byteAt(13) * this.sectorSize;
        const reservedCount = reader.ushortLeAt(14);
        this.tableCount = reader.byteAt(16);
        const rootEntries = reader.ushortLeAt(17);
        this.sectorCount = reader.ushortLeAt(19) || reader.uintLeAt(32);
        const tableSectors = reader.ushortLeAt(22) || reader.uintLeAt(36);
        this.tableStart = reservedCount * this.sectorSize;
        this.tableSize = tableSectors * this.sectorSize;
        this.rootStart = this.tableStart + this.tableCount * this.tableSize;
        this.rootSize = rootEntries * FAT_ENTRY_SIZE;
        this.dataStart = this.rootStart + Math.ceil(this.rootSize / this.sectorSize) * this.sectorSize;
        this.clusterCount = Math.max(0, Math.floor((this.sectorCount * this.sectorSize - this.dataStart) / this.clusterSize));
        this.isFat32 = reader.ushortLeAt(22) === 0;
        this.bits = this.isFat32 ? 32 : this.clusterCount < 4085 ? 12 : 16;
        this.rootCluster = this.isFat32 ? reader.uintLeAt(44) : 0;
        this.label = "";
        this.fileCount = 0;
        this.totalSize = 0;
        this.deletedCount = 0;
        this.images = [];
        this.isDamaged = false;
        this.visited = new Set();
    }

    describe(node) {
        const { reader } = this, extended = this.isFat32 ? 64 : 36;
        node.add("File system", "FAT" + this.bits);
        node.add("Formatted by", reader.getStringAt(3, 8).trim());
        node.add("Type of disk", describeEnum(reader.byteAt(21), FAT_MEDIA_TYPES));
        node.add("Sector size", this.sectorSize + " bytes");
        node.add("Cluster size", this.clusterSize + " bytes");
        node.add("Size", this.sectorCount * this.sectorSize + " bytes (" + this.sectorCount + " sectors)");
        node.add("Sectors per track", reader.ushortLeAt(24));
        node.add("Heads", reader.ushortLeAt(26));
        node.add("File allocation tables", this.tableCount + ", " + this.tableSize + " bytes each");
        if (reader.byteAt(extended + 2) === 0x29) {
            node.add("Serial number", toHex(reader.uintLeAt(extended + 3), 8));
        }
        if (this.sectorCount * this.sectorSize > reader.length()) {
            reader.addWarning("The disk image is truncated.");
        }
        let free = 0;
        const limit = Math.min(this.clusterCount, 1 << 22);
        try {
            for (let i = 2; i < limit + 2; i++) {
                free += this.getNext(i) === 0 ? 1 : 0;
            }
            node.add("Free space", free * this.clusterSize + " bytes");
        } catch (e) {
            this.isDamaged = true;
        }
    }

    // Returns the entry of a cluster in the allocation table.
    getNext(cluster) {
        const { reader, tableStart } = this;
        if (this.bits === 32) {
            return reader.uintLeAt(tableStart + cluster * 4) & 0xFFFFFFF;
        }
        if (this.bits === 16) {
            return reader.ushortLeAt(tableStart + cluster * 2);
        }
        const value = reader.ushortLeAt(tableStart + cluster + (cluster >> 1));
        return cluster & 1 ? value >> 4 : value & 0xFFF;
    }

    getClusterRange(cluster) {
        return { start: this.dataStart + (cluster - 2) * this.clusterSize, size: this.clusterSize };
    }

    // Returns the clusters of a file or folder, of which the given one is the first.
    getChain(cluster, maxCount) {
        const chain = [], limit = maxCount || 65536;
        while (cluster >= 2 && cluster < this.clusterCount + 2 && chain.length < limit) {
            chain.push(cluster);
            cluster = this.getNext(cluster);
        }
        return chain;
    }

    addFolder(node, ranges, depth) {
        const { reader } = this;
        let longName = "";
        for (const { start, size } of ranges) {
            for (let p = start; p < start + size; p += FAT_ENTRY_SIZE) {
                if (p + FAT_ENTRY_SIZE > reader.length()) {
                    this.isDamaged = true;
                    return;
                }
                const first = reader.byteAt(p), attributes = reader.byteAt(p + 11);
                if (first === 0) {
                    return;
                }
                if (first === 0xE5) {
                    this.deletedCount += attributes === FAT_LONG_NAME ? 0 : 1;
                    longName = "";
                } else if (attributes === FAT_LONG_NAME) {
                    // Parts of a long name are in front of the entry, starting from the last one.
                    const part = reader.getStringAt(p + 1, 10, "utf-16le") + reader.getStringAt(p + 14, 12, "utf-16le") + reader.getStringAt(p + 28, 4, "utf-16le");
                    longName = first & 0x40 ? part : part + longName;
                } else {
                    this.addEntry(node, p, attributes, longName.split(/[\0\uFFFF]/)[0], depth);
                    longName = "";
                }
            }
        }
    }

    addEntry(node, p, attributes, longName, depth) {
        const { reader } = this, base = reader.getStringAt(p, 8, "cp437").replace(/ +$/, ""), extension = reader.getStringAt(p + 8, 3, "cp437").trim();
        if (attributes & FAT_LABEL) {
            this.label = this.label || base.padEnd(8) + extension;
            return;
        }
        if (base === "." || base === "..") {
            return;
        }
        const shortName = base + (extension ? "." + extension : ""), name = longName || shortName, isFolder = (attributes & FAT_FOLDER) !== 0, size = reader.uintLeAt(p + 28);
        const cluster = reader.ushortLeAt(p + 26) + (this.isFat32 ? reader.ushortLeAt(p + 20) * 65536 : 0);
        this.fileCount += isFolder ? 0 : 1;
        this.totalSize += size;
        if (this.fileCount > FAT_MAX_FILES) {
            return;
        }
        const child = node.add(name, isFolder ? "Folder" : size + " bytes");
        if (longName && longName !== shortName) {
            child.add("Short name", shortName);
        }
        child.add("Modified", formatDosDate(reader.ushortLeAt(p + 24), reader.ushortLeAt(p + 22)));
        if (reader.ushortLeAt(p + 16)) {
            child.add("Created", formatDosDate(reader.ushortLeAt(p + 16), reader.ushortLeAt(p + 14)));
        }
        child.add("Attributes", describeFlags(attributes, FAT_ATTRIBUTES));
        if (isFolder) {
            // Folders of damaged disks can contain each other.
            if (depth < FAT_MAX_DEPTH && !this.visited.has(cluster)) {
                this.visited.add(cluster);
                this.addFolder(child, this.getChain(cluster).map((item) => this.getClusterRange(item)), depth + 1);
            }
        } else if (size > 0) {
            this.addFile(child, name, cluster, size);
        }
    }

    addFile(node, name, cluster, size) {
        const { reader } = this, count = Math.ceil(size / this.clusterSize), chain = this.getChain(cluster, count);
        if (chain.length < count) {
            this.isDamaged = true;
            return;
        }
        const parts = [];
        chain.forEach((item) => {
            const { start } = this.getClusterRange(item), last = parts[parts.length - 1];
            if (last && last.start + last.size === start) {
                last.size += this.clusterSize;
            } else {
                parts.push({ start, size: this.clusterSize });
            }
        });
        node.add("Position", "at offset " + parts[0].start + (parts.length > 1 ? ", in " + parts.length + " parts" : ""));
        if (this.images.length < FAT_MAX_IMAGES && /\.(jpe?g|gif|bmp|png)$/i.test(name) && size < READER_SCAN_LIMIT) {
            let rest = size;
            const type = "image/" + name.split(".").pop().toLowerCase().replace("jpg", "jpeg");
            const blob = new Blob(parts.map((part) => {
                const length = Math.min(rest, part.size);
                rest -= length;
                return reader.blobAt(part.start, length);
            }), { type });
            this.images.push({ name, blob });
        }
    }
}
