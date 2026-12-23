import test from "node:test";
import assert from "node:assert/strict";
import { Surface } from "../dist/surface.js";

test("borrow bytes, merge neighboring rows, keep distant writes separate", () => {
    const bytes = new Uint8Array(1024 * 1024 * 4);
    let freed = 0;
    const s = new Surface(
        1024,
        1024,
        bytes,
        () => {},
        () => freed++,
    );
    assert.equal(s.data, bytes);

    for (let i = 0; i < 64; i++) s.update(-1, i, 65, 1);
    s.update(1023, 1023, 1, 1);
    assert.deepEqual(s.regions.slice(0, s.count), [
        { left: 0, top: 0, right: 64, bottom: 64 },
        { left: 1023, top: 1023, right: 1024, bottom: 1024 },
    ]);
    s.destroy();
    s.destroy();
    assert.equal(freed, 1);
    assert.throws(() => s.update());
});

test("bounded dirty storage covers every scattered write", () => {
    const s = new Surface(
        512,
        512,
        new Uint8Array(512 ** 2 * 4),
        () => {},
        () => {},
    );

    const edits = Array.from({ length: 512 }, (_, i) => [i, (i * 151) % 512]);

    for (const [x, y] of edits) s.update(x, y, 1, 1);
    assert.ok(s.count <= 24);

    for (const [x, y] of edits)
        assert.ok(
            s.regions
                .slice(0, s.count)
                .some(
                    (r) =>
                        x >= r.left &&
                        x < r.right &&
                        y >= r.top &&
                        y < r.bottom,
                ),
        );
});

test("ignore empty edits and cap fragmented uploads at one surface", () => {
    const size = 1024;
    const bytes = new Uint8Array(size * size * 4);
    const surface = new Surface(
        size,
        size,
        bytes,
        () => {},
        () => {},
    );

    surface.update(0.5, 0.5, 0, 3);
    assert.equal(surface.count, 0);

    let seed = 21317;

    function coordinate() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

        return Math.floor((size * seed) / 2 ** 32);
    }

    for (let i = 0; i < 4096; i++) {
        surface.update(coordinate(), coordinate(), 1, 1);
    }

    surface.prepareUpload();

    const area = surface.regions
        .slice(0, surface.count)
        .reduce((sum, r) => sum + (r.right - r.left) * (r.bottom - r.top), 0);

    assert.ok(area <= size * size);
    assert.ok(surface.count >= 1);
});
