import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { program } from "../dist/shader.js";

function shader(name) {
    return readFile(new URL("../src/shaders/" + name, import.meta.url), "utf8");
}

test("plain ESM passes the original GLSL sources to WebGL without fetching files", async () => {
    const vertex = await shader("fullscreen.vert.glsl");
    const common = await shader("common.glsl");
    const compiled = [];

    const gl = {
        createProgram: () => ({}),
        createShader: () => ({}),
        shaderSource: (_, source) => compiled.push(source),
        compileShader() {},
        attachShader() {},
        deleteShader() {},
        linkProgram() {},
        getProgramParameter: () => true,
        getUniformLocation: () => null,
    };

    program(gl, true);
    program(gl, false);

    assert.deepEqual(compiled, [
        vertex,
        common + "\n" + (await shader("image.frag.glsl")),
        vertex,
        common + "\n" + (await shader("shape.frag.glsl")),
    ]);

    for (const source of compiled) {
        assert.match(source, /^#version 300 es\s/);
        assert.equal(source.match(/#version/g).length, 1);
    }
});
