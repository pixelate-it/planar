import test from "node:test";
import assert from "node:assert/strict";
import { Camera } from "../dist/camera.js";

test("fractional zoom, offset origin, and round trip", () => {
    const camera = new Camera({ minZoom: 0.5, maxZoom: 8 });
    camera.resize(751, 459);
    camera.set(-132.25, 8, 2.7);

    const p = camera.screenToWorld(31, 83);
    camera.zoomAt(31, 83, 400);
    assert.equal(camera.zoom, 8);

    const out = camera.worldToScreen(p.x, p.y);

    assert.ok(Math.hypot(out.x - 31, out.y - 83) < 1e-9);
    camera.pan(12, -5);
    assert.equal(camera.worldToScreen(p.x, p.y, out), out);
    assert.ok(Math.hypot(out.x - 43, out.y - 78) < 1e-9);
});
test("bounded motion and interruption", () => {
    const c = new Camera({
        bounds: { left: -20, top: -10, right: 10, bottom: 10 },
    });
    c.moveTo(-100, 5, 4, 50);
    assert.ok(c.step(10));
    assert.equal(c.step(40), false);
    assert.deepEqual([c.x, c.y, c.zoom], [-20, 5, 4]);
    c.moveTo(5, 5);
    c.pan(-4, 0);
    assert.equal(c.step(10), false);
    assert.equal(c.x, -19);
    assert.throws(() => c.set(NaN, 0), RangeError);
});
