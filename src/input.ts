import type { Camera, Point } from "./camera.js";

export interface InputOptions {
    pan?: boolean;
    wheel?: boolean;
    pinch?: boolean;
    threshold?: number;
    /** Return true to reserve this gesture for a tool. Coordinates are CSS pixels. */
    down?: (event: PointerEvent, p: Point) => boolean | void;
    move?: (event: PointerEvent, p: Point) => void;
    up?: (event: PointerEvent, p: Point, cancelled: boolean) => void;
    tap?: (event: PointerEvent, p: Point) => void;
    /** Override exponential wheel zoom, e.g. for animated zoom. */
    zoom?: (x: number, y: number, factor: number) => void;
}

interface Contact extends Point {
    startX: number;
    startY: number;
    drag: boolean;
    taken: boolean;
}

/** Pointer capture keeps a drag alive outside the element. Flags are mutable. */
export class Input {
    private readonly active = new Map<number, Contact>();
    private readonly previousTouch: string;
    private readonly abort = new AbortController();
    private readonly point = { x: 0, y: 0 };

    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly camera: Camera,
        readonly options: InputOptions = {},
    ) {
        this.previousTouch = canvas.style.touchAction;
        canvas.style.touchAction = "none";

        const signal = this.abort.signal;

        canvas.addEventListener("pointerdown", this.down, { signal });
        canvas.addEventListener("pointermove", this.move, { signal });
        canvas.addEventListener("pointerup", this.end, { signal });
        canvas.addEventListener("pointercancel", this.end, { signal });
        canvas.addEventListener("lostpointercapture", this.end, { signal });
        canvas.addEventListener("wheel", this.wheel, {
            signal,
            passive: false,
        });
    }

    private position(e: MouseEvent) {
        const r = this.canvas.getBoundingClientRect();

        this.point.x = ((e.clientX - r.left) * this.camera.width) / r.width;
        this.point.y = ((e.clientY - r.top) * this.camera.height) / r.height;

        return this.point;
    }

    private down = (e: PointerEvent) => {
        const p = this.position(e);
        const taken = !!this.options.down?.(e, p);

        this.active.set(e.pointerId, {
            ...p,
            startX: p.x,
            startY: p.y,
            drag: false,
            taken,
        });

        if (this.active.size > 1) {
            for (const contact of this.active.values()) {
                contact.drag = true;
            }
        }

        if (this.canvas.hasPointerCapture(e.pointerId) === false && e.isTrusted)
            this.canvas.setPointerCapture(e.pointerId);
    };

    private crossed(c: Contact, p: Point) {
        return (
            Math.max(Math.abs(p.x - c.startX), Math.abs(p.y - c.startY)) >=
            (this.options.threshold ?? 5)
        );
    }

    private pinch(contact: Contact, point: Point) {
        for (const other of this.active.values()) {
            if (other === contact || other.taken) continue;

            const before = Math.hypot(contact.x - other.x, contact.y - other.y);
            const after = Math.hypot(point.x - other.x, point.y - other.y);

            if (before && after) {
                this.camera.zoomAt(
                    (other.x + contact.x) / 2,
                    (other.y + contact.y) / 2,
                    (this.camera.zoom * after) / before,
                );
            }

            if (this.options.pan !== false) {
                this.camera.pan(
                    (point.x - contact.x) / 2,
                    (point.y - contact.y) / 2,
                );
            }
        }
    }

    private drag(event: PointerEvent, contact: Contact, point: Point) {
        const started = contact.drag;
        contact.drag ||= this.crossed(contact, point);

        if (contact.taken || !contact.drag) return;

        if (this.active.size === 2 && this.options.pinch !== false) {
            this.pinch(contact, point);
            return;
        }

        if (this.active.size !== 1 || this.options.pan === false) return;
        if (event.button === 2 || event.buttons & 2) return;

        this.camera.pan(
            point.x - (started ? contact.x : contact.startX),
            point.y - (started ? contact.y : contact.startY),
        );
    }

    private move = (event: PointerEvent) => {
        const point = this.position(event);
        const contact = this.active.get(event.pointerId);

        if (contact) {
            this.drag(event, contact, point);

            contact.x = point.x;
            contact.y = point.y;
        }

        this.options.move?.(event, point);
    };

    private end = (e: PointerEvent) => {
        const c = this.active.get(e.pointerId);

        if (!c) return;

        this.active.delete(e.pointerId);

        const p = this.position(e);
        const cancelled = e.type !== "pointerup";

        this.options.up?.(e, p, cancelled);

        if (!cancelled && !c.taken && !c.drag && !this.crossed(c, p))
            this.options.tap?.(e, p);
    };

    private wheel = (e: WheelEvent) => {
        if (this.options.wheel === false) return;

        e.preventDefault();

        const p = this.position(e);
        const unit =
            e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.camera.height : 1;

        const factor =
            2 ** -Math.max(-10, Math.min(10, (e.deltaY * unit * 1.1) / 500));

        if (this.options.zoom) this.options.zoom(p.x, p.y, factor);
        else this.camera.zoomAt(p.x, p.y, this.camera.zoom * factor);
    };

    /** Reserve a contact already in progress, such as a long press. */
    capture(id: number) {
        const c = this.active.get(id);

        if (c) c.taken = true;
    }

    destroy() {
        this.abort.abort();

        for (const id of this.active.keys()) {
            if (this.canvas.hasPointerCapture(id)) {
                this.canvas.releasePointerCapture(id);
            }
        }

        this.active.clear();
        this.canvas.style.touchAction = this.previousTouch;
    }
}
