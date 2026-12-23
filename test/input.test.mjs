import { test } from "node:test";
import assert from "node:assert/strict";
import { Input, Camera } from "../dist/index.js";

test("tap, drag, pinch, cancellation, lock and dispose", () => {
    const canvas = Object.assign(new EventTarget(), {
        style: { touchAction: "auto" },
        getBoundingClientRect: () => ({
            left: 0,
            top: 0,
            width: 100,
            height: 100,
        }),
        hasPointerCapture: () => false,
    });

    const camera = new Camera();
    camera.resize(100, 100);

    let taps = 0;
    let cancels = 0;
    const input = new Input(canvas, camera, {
        tap: () => taps++,
        up: (_, p, c) => c && cancels++,
    });

    const send = (type, x, id = 1) =>
        canvas.dispatchEvent(
            Object.assign(new Event(type), {
                clientX: x,
                clientY: 50,
                pointerId: id,
                buttons: 1,
            }),
        );

    send("pointerdown", 10);
    send("pointerup", 11);

    send("pointerdown", 10);
    send("pointermove", 30);
    send("pointerup", 30);
    assert.equal(camera.x, -20);

    send("pointerdown", 20);
    send("pointerdown", 40, 2);
    send("pointermove", 60, 2);
    assert.equal(camera.zoom, 2);
    send("pointercancel", 20);
    send("pointerup", 60, 2);
    assert.equal(taps, 1);
    assert.equal(cancels, 1);
    input.options.pan = false;

    const x = camera.x;

    send("pointerdown", 10);
    send("pointermove", 40);
    send("pointerup", 40);
    assert.equal(camera.x, x);

    input.destroy();

    send("pointerdown", 10);
    send("pointerup", 10);
    assert.equal(taps, 1);
    assert.equal(canvas.style.touchAction, "auto");
});
