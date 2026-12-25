/*
 Copyright (c) 2026 Dmitry Brant.
 https://dmitrybrant.com

 Licensed under the MIT License. See the LICENSE file for the full text.
 */

/*
 Displays 3D models. Accepts this type of content:

 { type: "model", parts, up, note }
     parts   List of objects with these properties, of which only the first one is required:
         positions   Float32Array with three coordinates for each vertex.
         indices     Uint32Array with the vertices to use. Without it, all of them are used in order.
         normals     Float32Array with three coordinates for each vertex. Without it, the faces look flat.
         colors      Uint8Array with red, green, blue and alpha for each vertex.
         texturePositions   Float32Array with two coordinates for each vertex, from 0 to 1, starting at the top left.
         texture     Blob of an image.
         alphaMode   What the alpha channel of the texture means: "blend" (default), "mask" (pixels are visible or not), or "opaque".
         color       List of red, green, blue and optionally alpha from 0 to 1, for the whole part.
         mode        "triangles" (default), "lines", "points", or "volume".
       Volumes (clouds, smoke, and fire) are made by makeVolumePart(). Their positions are only the corners, and they also have these:
         cells       Uint8Array with the square root of the density, the light, and the heat of each cell.
         size        Number of cells along each axis.
         matrix      Turns coordinates from 0 to 1 into those of the scene.
         extinction  How much light a cell with the highest density absorbs, on a logarithmic scale.
         hasHeat     Whether there is a fire.
     up      The axis that points up: "y" (default) or "z".
     note    Optional text to show in the status bar.
 */

const MODEL_VERTEX_SHADER = `#version 300 es
in vec3 position;
in vec3 normal;
in vec4 color;
in vec2 texturePosition;
uniform mat4 view;
uniform mat4 projection;
uniform float pointSize;
out vec3 viewPosition;
out vec3 viewNormal;
out vec4 vertexColor;
out vec2 uv;
void main() {
    vec4 place = view * vec4(position, 1.0);
    viewPosition = place.xyz;
    viewNormal = mat3(view) * normal;
    vertexColor = color;
    uv = texturePosition;
    gl_Position = projection * place;
    gl_PointSize = pointSize;
}`;

const MODEL_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 viewPosition;
in vec3 viewNormal;
in vec4 vertexColor;
in vec2 uv;
uniform vec4 baseColor;
uniform bool isLit;
uniform bool hasNormals;
uniform bool hasTexture;
uniform int alphaMode;
uniform sampler2D image;
out vec4 result;
void main() {
    vec4 color = baseColor * vertexColor;
    if (hasTexture) {
        color *= texture(image, uv);
    }
    if (alphaMode == 2) {
        color.a = 1.0;
    }
    if (color.a < (alphaMode == 1 ? 0.5 : 0.02)) {
        discard;
    }
    if (isLit) {
        vec3 flatNormal = cross(dFdx(viewPosition), dFdy(viewPosition));
        vec3 n = hasNormals && dot(viewNormal, viewNormal) > 0.0 ? viewNormal : flatNormal;
        n = normalize(n);
        // Both sides of a surface are visible.
        n = dot(n, normalize(viewPosition)) > 0.0 ? -n : n;
        float light = 0.38 + 0.58 * max(0.0, dot(n, normalize(vec3(-0.35, 0.55, 0.75)))) + 0.15 * max(0.0, dot(n, normalize(vec3(0.7, -0.2, 0.4))));
        color.rgb *= light;
    }
    result = vec4(color.rgb * color.a, color.a);
}`;

// Covers everything with one triangle.
const VOLUME_VERTEX_SHADER = `#version 300 es
out vec2 place;
void main() {
    place = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(place, 0.0, 1.0);
}`;

// Follows the line of sight through the volume. The background is part of the picture, because fire can't be seen in front
// of a bright one.
const VOLUME_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 place;
uniform mat4 toVolume;
uniform vec3 size;
uniform float extinction;
uniform bool hasHeat;
uniform sampler3D cells;
out vec4 result;
const int MAX_STEPS = 700;
void main() {
    vec3 background = mix(vec3(0.045, 0.06, 0.085), vec3(0.012, 0.016, 0.025), place.y * 0.5 + 0.5);
    background = hasHeat ? background * 0.4 : background;
    vec4 near = toVolume * vec4(place, -1.0, 1.0), far = toVolume * vec4(place, 1.0, 1.0);
    vec3 start = near.xyz / near.w, line = far.xyz / far.w - start;
    vec3 a = -start / line, b = (1.0 - start) / line, first = min(a, b), last = max(a, b);
    float from = max(0.0, max(first.x, max(first.y, first.z))), to = min(1.0, min(last.x, min(last.y, last.z)));
    vec3 light = vec3(0.0);
    float visible = 1.0;
    if (from < to) {
        // Measured in cells
        float distance = length(line * size) * (to - from), count = min(ceil(distance), float(MAX_STEPS)), stepSize = distance / count;
        vec3 position = start + line * from, move = line * (to - from) / count;
        // Starting at different depths hides the steps.
        position += move * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 sun = hasHeat ? vec3(0.28, 0.27, 0.26) : vec3(1.5, 1.42, 1.3), ambient = hasHeat ? vec3(0.02, 0.024, 0.03) : vec3(0.1, 0.13, 0.18);
        for (int i = 0; i < int(count); i++) {
            vec3 cell = textureLod(cells, position, 0.0).rgb;
            float amount = 1.0 - exp(-cell.r * cell.r * extinction * stepSize);
            light += visible * amount * (sun * cell.g + ambient);
            if (hasHeat) {
                light += visible * cell.b * cell.b * stepSize * extinction * vec3(3.4, 1.3 * cell.b, 0.35 * cell.b * cell.b);
            }
            visible *= 1.0 - amount;
            if (visible < 0.004) {
                break;
            }
            position += move;
        }
    }
    light += visible * background;
    // Bright parts turn white instead of being cut off.
    result = vec4(pow(1.0 - exp(-1.4 * light), vec3(1.0 / 2.2)), 1.0);
}`;

const MODEL_FIELD_OF_VIEW = 30 * Math.PI / 180, MODEL_COLOR = [ 0.72, 0.75, 0.8, 1 ], MODEL_MOVE_TIME = 200;

// Draws for all viewers, because browsers allow only a few contexts for WebGL at the same time.
const ModelRenderer = {

    // Throws an error if the browser doesn't support WebGL.
    prepare() {
        if (this.gl && !this.gl.isContextLost()) {
            return this.gl;
        }
        const canvas = document.createElement("canvas"), gl = canvas.getContext("webgl2", { alpha: true, antialias: true, preserveDrawingBuffer: true });
        if (!gl) {
            throw new Error("Showing 3D models needs WebGL, which this browser doesn't offer.");
        }
        this.canvas = canvas;
        this.gl = gl;
        Object.assign(this, this.createProgram(MODEL_VERTEX_SHADER, MODEL_FRAGMENT_SHADER, [ "position", "normal", "color", "texturePosition" ], [ "view", "projection", "pointSize", "baseColor", "isLit", "hasNormals", "hasTexture", "alphaMode", "image" ]));
        this.volume = null;
        // Changes when everything needs to be sent to the graphics processor again.
        this.generation = (this.generation || 0) + 1;
        return gl;
    },

    createProgram(vertexShader, fragmentShader, attributes, uniforms) {
        const { gl } = this, program = gl.createProgram();
        [ [ gl.VERTEX_SHADER, vertexShader ], [ gl.FRAGMENT_SHADER, fragmentShader ] ].forEach(([ type, source ]) => {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
        });
        attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error("Could not prepare WebGL. " + (gl.getProgramInfoLog(program) || ""));
        }
        return { program, uniforms: Object.fromEntries(uniforms.map((name) => [ name, gl.getUniformLocation(program, name) ])) };
    },

    createVolume({ cells, size, matrix, extinction, hasHeat }) {
        const { gl } = this, texture = gl.createTexture();
        if (Math.max(...size) > gl.getParameter(gl.MAX_3D_TEXTURE_SIZE)) {
            throw new Error("This volume is too large for the graphics processor.");
        }
        this.volume = this.volume || this.createProgram(VOLUME_VERTEX_SHADER, VOLUME_FRAGMENT_SHADER, [], [ "toVolume", "size", "extinction", "hasHeat", "cells" ]);
        gl.bindTexture(gl.TEXTURE_3D, texture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, ...size, 0, gl.RGB, gl.UNSIGNED_BYTE, cells);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        [ gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER ].forEach((name) => gl.texParameteri(gl.TEXTURE_3D, name, gl.LINEAR));
        [ gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R ].forEach((name) => gl.texParameteri(gl.TEXTURE_3D, name, gl.CLAMP_TO_EDGE));
        return { isVolume: true, vertexArray: gl.createVertexArray(), buffers: [], texture, size, matrix: new DOMMatrix(matrix), extinction, hasHeat };
    },

    drawVolume({ vertexArray, texture, size, matrix, extinction, hasHeat }, view, projection) {
        const { gl, volume: { program, uniforms } } = this;
        gl.useProgram(program);
        gl.uniformMatrix4fv(uniforms.toVolume, false, DOMMatrix.fromFloat32Array(projection).multiply(DOMMatrix.fromFloat32Array(view)).multiply(matrix).inverse().toFloat32Array());
        gl.uniform3fv(uniforms.size, size);
        gl.uniform1f(uniforms.extinction, extinction);
        gl.uniform1i(uniforms.hasHeat, hasHeat ? 1 : 0);
        gl.uniform1i(uniforms.cells, 0);
        gl.disable(gl.DEPTH_TEST);
        gl.bindTexture(gl.TEXTURE_3D, texture);
        gl.bindVertexArray(vertexArray);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    createPart(part, bitmap) {
        if (part.mode === "volume") {
            return this.createVolume(part);
        }
        const { gl } = this, { positions, indices, normals, colors, texturePositions, mode } = part, vertexArray = gl.createVertexArray(), buffers = [];
        gl.bindVertexArray(vertexArray);
        const addAttribute = (index, data, size, type, isNormalized) => {
            if (!data) {
                gl.disableVertexAttribArray(index);
                return;
            }
            const buffer = gl.createBuffer();
            buffers.push(buffer);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(index);
            gl.vertexAttribPointer(index, size, type, isNormalized, 0, 0);
        };
        addAttribute(0, positions, 3, gl.FLOAT, false);
        addAttribute(1, normals, 3, gl.FLOAT, false);
        addAttribute(2, colors, 4, gl.UNSIGNED_BYTE, true);
        addAttribute(3, texturePositions, 2, gl.FLOAT, false);
        if (indices) {
            const buffer = gl.createBuffer();
            buffers.push(buffer);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        }
        gl.bindVertexArray(null);
        let texture = null;
        if (bitmap && texturePositions) {
            texture = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        }
        const color = part.color ? part.color.concat(1).slice(0, 4) : colors || texture ? [ 1, 1, 1, 1 ] : MODEL_COLOR;
        return { vertexArray, buffers, texture, color, mode: { lines: gl.LINES, points: gl.POINTS, triangles: gl.TRIANGLES }[mode || "triangles"], hasIndices: !!indices, hasNormals: !!normals, count: indices ? indices.length : positions.length / 3, isTransparent: color[3] < 1, alphaMode: { mask: 1, opaque: 2 }[part.alphaMode] || 0 };
    },

    deletePart({ vertexArray, buffers, texture }) {
        const { gl } = this;
        buffers.forEach((buffer) => gl.deleteBuffer(buffer));
        gl.deleteVertexArray(vertexArray);
        if (texture) {
            gl.deleteTexture(texture);
        }
    },

    draw(parts, width, height, view, projection, pointSize) {
        const { gl, canvas, uniforms } = this;
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.depthMask(true);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.program);
        gl.uniformMatrix4fv(uniforms.view, false, view);
        gl.uniformMatrix4fv(uniforms.projection, false, projection);
        gl.uniform1f(uniforms.pointSize, pointSize);
        gl.uniform1i(uniforms.image, 0);
        gl.vertexAttrib4f(2, 1, 1, 1, 1);
        gl.vertexAttrib3f(1, 0, 0, 0);
        for (const isTransparent of [ false, true ]) {
            gl.depthMask(!isTransparent);
            for (const part of parts) {
                if (part.isVolume || part.isTransparent !== isTransparent) {
                    continue;
                }
                gl.uniform4fv(uniforms.baseColor, part.color);
                gl.uniform1i(uniforms.isLit, part.mode === gl.TRIANGLES || part.hasNormals ? 1 : 0);
                gl.uniform1i(uniforms.hasNormals, part.hasNormals ? 1 : 0);
                gl.uniform1i(uniforms.hasTexture, part.texture ? 1 : 0);
                gl.uniform1i(uniforms.alphaMode, part.alphaMode);
                gl.bindTexture(gl.TEXTURE_2D, part.texture);
                gl.bindVertexArray(part.vertexArray);
                if (part.hasIndices) {
                    gl.drawElements(part.mode, part.count, gl.UNSIGNED_INT, 0);
                } else {
                    gl.drawArrays(part.mode, 0, part.count);
                }
            }
        }
        parts.filter(({ isVolume }) => isVolume).forEach((part) => this.drawVolume(part, view, projection));
        gl.bindVertexArray(null);
    }
};

class ModelViewer {

    constructor() {
        this.canZoom = true;
        this.isVector = false;
        this.pageCount = 1;
        this.onStatusChange = () => {};
        this.element = document.createElement("div");
        this.element.className = "model-viewer";
        this.element.tabIndex = 0;
        this.canvas = document.createElement("canvas");
        this.canvas.setAttribute("role", "img");
        this.canvas.setAttribute("aria-label", "3D model");
        this.element.append(this.canvas);
        this.parts = [];
        this.generation = 0;
    }

    async load(content) {
        ModelRenderer.prepare();
        this.content = content;
        const parts = content.parts.filter(({ positions }) => positions.length > 0);
        this.measure(parts);
        this.hasVolume = parts.some(({ mode }) => mode === "volume");
        this.sources = await Promise.all(parts.map(async (part) => {
            let bitmap = null;
            if (part.texture && part.texturePositions) {
                try {
                    bitmap = await createImageBitmap(part.texture, { premultiplyAlpha: "none" });
                } catch (e) {
                    console.log("Could not decode a texture: " + e);
                }
            }
            return { part, bitmap };
        }));
        this.resetView();
        this.initControls();
        this.resizeObserver = new ResizeObserver(() => this.requestDraw());
        this.resizeObserver.observe(this.element);
        this.draw();
    }

    // Finds the size of the model, and counts its parts.
    measure(parts) {
        const low = [ Infinity, Infinity, Infinity ], high = [ -Infinity, -Infinity, -Infinity ], counts = { vertices: 0, triangles: 0, lines: 0, points: 0, cells: 0 };
        parts.forEach(({ positions, indices, mode, cells }) => {
            for (let i = 0; i < positions.length; i++) {
                const value = positions[i], axis = i % 3;
                if (value < low[axis] && value > -Infinity) {
                    low[axis] = value;
                }
                if (value > high[axis] && value < Infinity) {
                    high[axis] = value;
                }
            }
            if (mode === "volume") {
                counts.cells += cells.length / 3;
                return;
            }
            const count = indices ? indices.length : positions.length / 3;
            counts.vertices += positions.length / 3;
            counts[mode || "triangles"] += mode === "points" ? count : mode === "lines" ? count / 2 : Math.floor(count / 3);
        });
        if (!(high[0] >= low[0] && high[1] >= low[1] && high[2] >= low[2])) {
            throw new Error("The model is empty.");
        }
        this.center = low.map((value, i) => (value + high[i]) / 2);
        this.radius = Math.hypot(...low.map((value, i) => high[i] - value)) / 2 || 1;
        this.counts = counts;
    }

    resetView() {
        this.yaw = -0.6;
        this.pitch = 0.4;
        this.zoom = 1;
        this.panX = 0;
        this.panY = 0;
    }

    initControls() {
        const { element } = this;
        let last = null;
        element.addEventListener("contextmenu", (event) => event.preventDefault());
        element.addEventListener("pointerdown", (event) => {
            last = { x: event.clientX, y: event.clientY, isPanning: event.button > 0 || event.shiftKey };
            element.setPointerCapture(event.pointerId);
            element.classList.add("dragging");
        });
        element.addEventListener("pointermove", (event) => {
            if (!last) {
                return;
            }
            const dx = event.clientX - last.x, dy = event.clientY - last.y;
            last.x = event.clientX;
            last.y = event.clientY;
            if (last.isPanning) {
                const unit = 2 / (Math.min(element.clientWidth, element.clientHeight) || 1) / this.zoom;
                this.panX += dx * unit;
                this.panY -= dy * unit;
            } else {
                this.rotate(dx * 0.01, dy * 0.01);
            }
            this.requestDraw(true);
        });
        const stop = () => {
            last = null;
            element.classList.remove("dragging");
        };
        element.addEventListener("pointerup", stop);
        element.addEventListener("pointercancel", stop);
        element.addEventListener("dblclick", () => this.zoomToFit());
        element.addEventListener("wheel", (event) => {
            event.preventDefault();
            this.zoomBy(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0015)));
        }, { passive: false });
        element.addEventListener("keydown", (event) => {
            const step = { ArrowLeft: [ -0.15, 0 ], ArrowRight: [ 0.15, 0 ], ArrowUp: [ 0, -0.15 ], ArrowDown: [ 0, 0.15 ] }[event.key];
            if (step && !event.ctrlKey && !event.altKey && !event.metaKey) {
                event.preventDefault();
                this.rotate(...step);
                this.requestDraw(true);
            }
        });
    }

    rotate(yaw, pitch) {
        this.yaw += yaw;
        this.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitch + pitch));
    }

    // While a volume is moving, it's drawn with less detail, because it takes much more work than a surface.
    requestDraw(isMoving) {
        if (isMoving && this.hasVolume) {
            this.isMoving = true;
            clearTimeout(this.moveTimer);
            this.moveTimer = setTimeout(() => {
                this.isMoving = false;
                this.requestDraw();
            }, MODEL_MOVE_TIME);
        }
        if (!this.drawRequest) {
            this.drawRequest = requestAnimationFrame(() => {
                this.drawRequest = 0;
                this.draw();
            });
        }
    }

    // Draws to the shared canvas.
    render(width, height, pixelRatio) {
        ModelRenderer.prepare();
        if (this.generation !== ModelRenderer.generation) {
            this.generation = ModelRenderer.generation;
            this.parts = this.sources.map(({ part, bitmap }) => ModelRenderer.createPart(part, bitmap));
        }
        const { center, radius, yaw, pitch, zoom, panX, panY } = this;
        // The camera stays outside of the model, and the lens changes instead.
        const aspect = width / height, distance = 1 / Math.sin(MODEL_FIELD_OF_VIEW / 2), scale = zoom / Math.tan(MODEL_FIELD_OF_VIEW / 2) * (aspect < 1 ? aspect : 1), near = distance - 1.05, far = distance + 1.05;
        const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), size = 1 / radius;
        // Rows of the rotation, for a model whose Y axis points up
        let rows = [ [ cy, 0, sy ], [ sp * sy, cp, -sp * cy ], [ -cp * sy, sp, cp * cy ] ];
        if (this.content.up === "z") {
            rows = rows.map(([ x, y, z ]) => [ x, -z, y ]);
        }
        const move = rows.map((row) => -size * (row[0] * center[0] + row[1] * center[1] + row[2] * center[2]));
        const view = [ 0, 1, 2 ].flatMap((column) => [ rows[0][column] * size, rows[1][column] * size, rows[2][column] * size, 0 ]).concat(move[0] + panX, move[1] + panY, move[2] - distance, 1);
        const projection = [ scale / aspect, 0, 0, 0, 0, scale, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0 ];
        ModelRenderer.draw(this.parts, width, height, new Float32Array(view), new Float32Array(projection), Math.max(1, 1.5 * pixelRatio * Math.min(4, Math.sqrt(zoom))));
    }

    draw() {
        const { canvas, element } = this, pixelRatio = window.devicePixelRatio || 1, width = Math.round(element.clientWidth * pixelRatio), height = Math.round(element.clientHeight * pixelRatio);
        if (this.isDestroyed || width === 0 || height === 0) {
            return;
        }
        // Volumes are soft, so more than one pixel per unit wouldn't be visible.
        const scale = this.hasVolume ? (this.isMoving ? 0.5 : 1) / Math.max(1, pixelRatio) : 1;
        this.render(Math.ceil(width * scale), Math.ceil(height * scale), pixelRatio);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        const context = canvas.getContext("2d");
        context.clearRect(0, 0, width, height);
        context.drawImage(ModelRenderer.canvas, 0, 0, width, height);
    }

    zoomBy(factor) {
        this.zoom = Math.max(0.1, Math.min(200, this.zoom * factor));
        this.requestDraw(true);
        this.onStatusChange();
    }

    zoomIn() {
        this.zoomBy(1.25);
    }

    zoomOut() {
        this.zoomBy(0.8);
    }

    zoomToActualSize() {
        this.zoomBy(1 / this.zoom);
    }

    zoomToFit() {
        this.resetView();
        this.requestDraw();
        this.onStatusChange();
    }

    // Returns a picture of the current view.
    async toBlob(mimeType) {
        const width = Math.max(1, this.canvas.width), height = Math.max(1, this.canvas.height), canvas = document.createElement("canvas"), context = canvas.getContext("2d");
        this.render(width, height, window.devicePixelRatio || 1);
        canvas.width = width;
        canvas.height = height;
        if (mimeType === "image/jpeg") {
            context.fillStyle = "#fff";
            context.fillRect(0, 0, width, height);
        }
        context.drawImage(ModelRenderer.canvas, 0, 0);
        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("The picture is too large.")), mimeType, 0.92);
        });
    }

    getStatus() {
        const { vertices, triangles, lines, points, cells } = this.counts, format = (count, name) => Math.round(count).toLocaleString() + " " + name;
        return [
            this.content.note, cells > 0 ? format(cells, "cells") : points > 0 && triangles === 0 ? format(points, "points") : format(vertices, "vertices"), triangles > 0 ? format(triangles, "triangles") : lines > 0 ? format(lines, "lines") : "", Math.round(this.zoom * 100) + "%"
        ].filter(Boolean);
    }

    destroy() {
        this.isDestroyed = true;
        cancelAnimationFrame(this.drawRequest);
        clearTimeout(this.moveTimer);
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
        }
        if (this.generation && this.generation === ModelRenderer.generation) {
            this.parts.forEach((part) => ModelRenderer.deletePart(part));
        }
        (this.sources || []).forEach(({ bitmap }) => bitmap && bitmap.close());
    }
}
