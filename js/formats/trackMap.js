/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

// Recorded routes of GPS devices. A track is a list of segments, which are lists of points: { latitude, longitude, elevation, time }.
// The elevation (in meters) and the time (in ms) can be missing.

const TRACK_MAP_SIZE = 1000, TRACK_MAP_MARGIN = 40;
const TRACK_EARTH_RADIUS = 6371000;
const TRACK_MAX_POINTS = 100000;

// Returns the distance between two points in meters.
function trackDistance(a, b) {
    const radians = Math.PI / 180, dLatitude = (b.latitude - a.latitude) * radians, dLongitude = (b.longitude - a.longitude) * radians;
    const h = Math.sin(dLatitude / 2) ** 2 + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(dLongitude / 2) ** 2;
    return 2 * TRACK_EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function trackFormatDistance(meters) {
    return meters >= 1000 ? (meters / 1000).toFixed(2) + " km" : Math.round(meters) + " m";
}

function trackFormatPosition({ latitude, longitude }) {
    return latitude.toFixed(6) + ", " + longitude.toFixed(6);
}

function trackAddSummary(node, segments) {
    const points = segments.flat(), elevations = points.map(({ elevation }) => elevation).filter((value) => value !== undefined), times = points.map(({ time }) => time).filter((value) => value !== undefined);
    if (points.length === 0) {
        return;
    }
    const bound = (values, compare) => values.reduce((a, b) => compare(a, b));
    let distance = 0;
    segments.forEach((segment) => segment.forEach((point, i) => { distance += i > 0 ? trackDistance(segment[i - 1], point) : 0; }));
    node.add("Points", points.length);
    node.add("Length", trackFormatDistance(distance));
    node.add("Start", trackFormatPosition(points[0]));
    node.add("End", trackFormatPosition(points[points.length - 1]));
    if (elevations.length > 0) {
        node.add("Elevation", Math.round(bound(elevations, Math.min)) + " to " + Math.round(bound(elevations, Math.max)) + " m");
    }
    if (times.length > 1) {
        const start = bound(times, Math.min), end = bound(times, Math.max);
        node.add("Start time", formatDate(start));
        node.add("Duration", formatDuration((end - start) / 1000));
    }
}

// Draws a map of the segments, and shows it as the content of the file.
function trackSetContent(reader, segments, places = []) {
    const lines = segments.filter((segment) => segment.length > 0), points = lines.flat().concat(places);
    if (points.length === 0) {
        return;
    }
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    points.forEach(({ latitude, longitude }) => {
        west = Math.min(west, longitude);
        east = Math.max(east, longitude);
        south = Math.min(south, latitude);
        north = Math.max(north, latitude);
    });
    // Degrees of longitude are shorter away from the equator.
    const factor = Math.max(0.01, Math.cos((south + north) / 2 * Math.PI / 180)), extent = Math.max((east - west) * factor, north - south, 1e-5), scale = TRACK_MAP_SIZE / extent;
    const width = (east - west) * factor * scale + TRACK_MAP_MARGIN * 2, height = (north - south) * scale + TRACK_MAP_MARGIN * 2 + 30;
    const project = ({ latitude, longitude }) => [ (longitude - west) * factor * scale + TRACK_MAP_MARGIN, (north - latitude) * scale + TRACK_MAP_MARGIN ].map((value) => value.toFixed(1));
    const step = Math.ceil(points.length / TRACK_MAX_POINTS), fullWidth = Math.max(width, 240), parts = [];
    parts.push("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + fullWidth.toFixed(0) + "\" height=\"" + height.toFixed(0) + "\"><rect width=\"100%\" height=\"100%\" fill=\"#f4f1ea\"/>");
    lines.forEach((segment) => {
        const path = segment.filter((point, i) => i % step === 0 || i === segment.length - 1).map((point) => project(point).join(",")).join(" ");
        parts.push("<polyline points=\"" + path + "\" fill=\"none\" stroke=\"#d9480f\" stroke-width=\"4\" stroke-linejoin=\"round\" stroke-linecap=\"round\"/>");
    });
    const addMark = (point, color, size) => {
        const [ x, y ] = project(point);
        parts.push("<circle cx=\"" + x + "\" cy=\"" + y + "\" r=\"" + size + "\" fill=\"" + color + "\" stroke=\"#fff\" stroke-width=\"2\"/>");
        return [ x, y ];
    };
    if (lines.length > 0) {
        const last = lines[lines.length - 1];
        addMark(lines[0][0], "#2b8a3e", 9);
        addMark(last[last.length - 1], "#c92a2a", 7);
    }
    places.slice(0, 1000).forEach((place) => {
        const [ x, y ] = addMark(place, "#1971c2", 6);
        if (place.name) {
            const isRight = Number(x) > width * 0.7;
            parts.push("<text x=\"" + (Number(x) + (isRight ? -12 : 12)) + "\" y=\"" + (Number(y) + 6) + "\" font-family=\"sans-serif\" font-size=\"18\"" + (isRight ? " text-anchor=\"end\"" : "") + ">" + trackEscape(place.name) + "</text>");
        }
    });
    // The scale: a round distance with a length of at most 200 pixels
    const metersPerPixel = TRACK_EARTH_RADIUS * Math.PI / 180 / scale, limit = metersPerPixel * 200, power = 10 ** Math.floor(Math.log10(limit)), round = [ 5, 2, 1 ].find((n) => n * power <= limit) * power, length = round / metersPerPixel;
    const x = TRACK_MAP_MARGIN, y = height - 20;
    parts.push("<path d=\"M" + x + " " + (y - 6) + "v6h" + length.toFixed(1) + "v-6\" fill=\"none\" stroke=\"#333\" stroke-width=\"2\"/><text x=\"" + (x + length + 8).toFixed(1) + "\" y=\"" + y.toFixed(1) + "\" font-family=\"sans-serif\" font-size=\"18\">"
        + (round >= 1000 ? round / 1000 + " km" : Number(round.toPrecision(3)) + " m") + "</text></svg>");
    reader.setContent({ type: "image", blob: new Blob([ parts.join("") ], { type: "image/svg+xml" }) });
}

function trackEscape(text) {
    return text.replace(/[\0-\x1F]/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
