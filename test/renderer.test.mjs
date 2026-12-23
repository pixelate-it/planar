import { test } from "node:test";
import assert from "node:assert/strict";
import { Renderer } from "../dist/index.js";

test("tile offsets, partial upload, loss, reallocation and deletion", () => {
    const calls = [];
    const gl = new Proxy(
        {
            getParameter: () => 4,
            drawingBufferWidth: 8,
            drawingBufferHeight: 4,
            createProgram: () => ({}),
            createShader: () => ({}),
            createTexture: () => ({}),
            getProgramParameter: () => true,
        },
        {
            get: (obj, key) =>
                obj[key] ?? ((...args) => calls.push([key, ...args])),
        },
    );

    const canvas = Object.assign(new EventTarget(), {
        width: 8,
        height: 4,
        getContext: () => gl,
    });

    let scheduled = 0;
    const renderer = new Renderer(canvas, {
        schedule: () => scheduled++,
        animate: () => true,
    });

    renderer.camera.set(4, 2);

    const s = renderer.surface(8, 4);
    renderer.layers.push({ surface: s });

    const uploads = () => calls.filter(([name]) => name === "texSubImage2D");
    scheduled = 0;
    renderer.render(0);
    assert.equal(scheduled, 1);

    assert.deepEqual(
        uploads().map((a) => a.at(-1)),
        [0, 16],
    );
    const params = () => calls.filter(([n]) => n === "texParameteri");
    const initial = params().length;
    renderer.render();
    assert.equal(params().length, initial);

    renderer.layers[0].linear = true;
    renderer.render();
    assert.equal(params().length, initial + 4);

    s.update(3, 2, 2, 1);
    renderer.render();
    assert.deepEqual(
        uploads()
            .slice(2)
            .map((a) => [...a.slice(3, 7), a.at(-1)]),
        [
            [3, 2, 1, 1, 76],
            [0, 2, 1, 1, 80],
        ],
    );

    canvas.dispatchEvent(new Event("webglcontextlost"));
    s.update(0, 0, 1, 1);
    renderer.render();
    assert.equal(uploads().length, 4);

    canvas.dispatchEvent(new Event("webglcontextrestored"));
    renderer.render();
    assert.equal(uploads().length, 6);

    const first = { width: 4, height: 4 };
    const next = { naturalWidth: 4, naturalHeight: 4 };
    const image = renderer.image(first);

    renderer.layers.push({ surface: image });
    renderer.render();
    assert.equal(uploads().at(-1).at(-1), first);

    const allocated = () => calls.filter(([n]) => n === "createTexture").length;
    const before = allocated();

    image.replace(next);
    renderer.render();

    assert.equal(uploads().at(-1).at(-1), next);
    assert.equal(allocated(), before);
    assert.throws(() => image.replace({ width: 10, height: 10 }));

    renderer.destroy();
    renderer.destroy();
    assert.equal(calls.filter(([n]) => n === "deleteTexture").length, 3);
    assert.equal(calls.filter(([n]) => n === "deleteProgram").length, 2);
    assert.throws(() => s.update());
});
