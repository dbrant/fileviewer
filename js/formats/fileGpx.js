/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Recorded routes as XML: GPX, and the Training Center XML of Garmin

const GPX_MAX_SIZE = 1 << 28;

function parseGpx(reader) {
    let results = new ResultNode("GPX structure");
    try {
        const root = parseXml(decodeText(reader.bytesAt(0, Math.min(reader.length(), GPX_MAX_SIZE))).replace(/^\uFEFF/, "")).find(({ name }) => /^(\w+:)?(gpx|TrainingCenterDatabase)$/.test(name));
        if (root.name.endsWith("gpx")) {
            gpxRead(reader, results, root);
        } else {
            results = new ResultNode("TCX structure");
            reader.setFormatDetails({ name: "TCX", description: "Training data with a recorded route (Training Center XML).", extensions: [ "tcx" ], wikiTitle: "Training Center XML", archiveTitle: "TCX" });
            tcxRead(reader, results, root);
        }
    } catch (e) {
        reader.addWarning("Error while reading the track: " + e);
    }
    return results;
}

// The functions below ignore the prefixes of names.
function gpxGetChildren(element, name) {
    return element ? element.children.filter((child) => child.name === name || child.name.endsWith(":" + name)) : [];
}

function gpxGetText(element, ...names) {
    const child = names.reduce((parent, name) => gpxGetChildren(parent, name)[0], element);
    return child ? child.text.trim() : "";
}

function gpxGetNumber(element, ...names) {
    const text = gpxGetText(element, ...names), value = parseFloat(text);
    return Number.isFinite(value) ? value : undefined;
}

function gpxGetTime(element, name) {
    const time = Date.parse(gpxGetText(element, name));
    return Number.isNaN(time) ? undefined : time;
}

function gpxRead(reader, results, root) {
    const readPoint = (element) => ({ latitude: Number(element.getAttribute("lat")), longitude: Number(element.getAttribute("lon")), elevation: gpxGetNumber(element, "ele"), time: gpxGetTime(element, "time"), name: gpxGetText(element, "name") });
    const isValid = ({ latitude, longitude }) => Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180, segments = [], metadata = gpxGetChildren(root, "metadata")[0] || root;
    results.add("Version", root.getAttribute("version") || "");
    results.add("Program", root.getAttribute("creator") || "");
    [ [ "name", "Name" ], [ "desc", "Description" ], [ "time", "Time" ], [ "keywords", "Keywords" ] ].forEach(([ name, title ]) => {
        if (gpxGetText(metadata, name)) {
            results.add(title, gpxGetText(metadata, name));
        }
    });
    const add = (title, elements, getSegments) => elements.forEach((element) => {
        const node = results.add(title, gpxGetText(element, "name")), parts = getSegments(element).map((points) => points.map(readPoint).filter(isValid));
        [ [ "type", "Type" ], [ "desc", "Description" ] ].forEach(([ name, label ]) => {
            if (gpxGetText(element, name)) {
                node.add(label, gpxGetText(element, name));
            }
        });
        node.add("Segments", parts.length);
        trackAddSummary(node, parts);
        segments.push(...parts);
    });
    add("Track", gpxGetChildren(root, "trk"), (element) => gpxGetChildren(element, "trkseg").map((segment) => gpxGetChildren(segment, "trkpt")));
    add("Route", gpxGetChildren(root, "rte"), (element) => [ gpxGetChildren(element, "rtept") ]);
    const places = gpxGetChildren(root, "wpt").map(readPoint).filter(isValid);
    if (places.length > 0) {
        const node = results.add("Places", places.length);
        addLimited(node, places.length, (i) => { node.add(places[i].name || "(no name)", trackFormatPosition(places[i])); });
    }
    trackSetContent(reader, segments, places);
}

function tcxRead(reader, results, root) {
    const segments = [], activities = gpxGetChildren(root, "Activities").concat(gpxGetChildren(root, "Courses")).flatMap(({ children }) => children);
    activities.forEach((activity) => {
        const node = results.add(activity.name, activity.getAttribute("Sport") || gpxGetText(activity, "Name")), laps = gpxGetChildren(activity, "Lap"), own = [];
        [ [ "Id", "ID" ], [ "Notes", "Notes" ] ].forEach(([ name, title ]) => {
            if (gpxGetText(activity, name)) {
                node.add(title, gpxGetText(activity, name));
            }
        });
        if (gpxGetText(activity, "Creator", "Name")) {
            node.add("Device", gpxGetText(activity, "Creator", "Name"));
        }
        // Courses have tracks without laps.
        laps.concat([ activity ]).forEach((lap) => {
            gpxGetChildren(lap, "Track").forEach((track) => {
                own.push(gpxGetChildren(track, "Trackpoint").map((point) => ({ latitude: gpxGetNumber(point, "Position", "LatitudeDegrees"), longitude: gpxGetNumber(point, "Position", "LongitudeDegrees"),
                    elevation: gpxGetNumber(point, "AltitudeMeters"), time: gpxGetTime(point, "Time") })).filter(({ latitude, longitude }) => latitude !== undefined && longitude !== undefined));
            });
        });
        const list = laps.length > 0 ? node.add("Laps", laps.length) : null;
        laps.forEach((lap, i) => {
            const child = list.add("Lap " + (i + 1), lap.getAttribute("StartTime") || ""), seconds = gpxGetNumber(lap, "TotalTimeSeconds"), meters = gpxGetNumber(lap, "DistanceMeters"), speed = gpxGetNumber(lap, "MaximumSpeed");
            if (seconds !== undefined) { child.add("Duration", formatDuration(seconds)); }
            if (meters !== undefined) { child.add("Distance", trackFormatDistance(meters)); }
            if (speed !== undefined) { child.add("Maximum speed", (speed * 3.6).toFixed(1) + " km/h"); }
            [ [ "Calories", "Calories" ], [ "Cadence", "Cadence" ], [ "Intensity", "Intensity" ], [ "TriggerMethod", "Started by" ] ].forEach(([ name, title ]) => {
                if (gpxGetText(lap, name)) {
                    child.add(title, gpxGetText(lap, name));
                }
            });
            [ [ "AverageHeartRateBpm", "Average heart rate" ], [ "MaximumHeartRateBpm", "Maximum heart rate" ] ].forEach(([ name, title ]) => {
                if (gpxGetText(lap, name, "Value")) {
                    child.add(title, gpxGetText(lap, name, "Value") + " per minute");
                }
            });
        });
        trackAddSummary(node.add("Track"), own);
        segments.push(...own);
    });
    trackSetContent(reader, segments);
}
