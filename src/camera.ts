export interface Point {
    x: number;
    y: number;
}

export interface Bounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface CameraOptions {
    minZoom?: number;
    maxZoom?: number;
    /** Limits the world coordinate at the center of the screen. */
    bounds?: Bounds;
    change?: () => void;
}

const clamp = (x: number, min: number, max: number) =>
    Math.min(max, Math.max(min, x));

/** CSS pixels on screen, arbitrary (including negative) units in the world. */
export class Camera {
    private cx = 0;
    private cy = 0;
    private scale = 1;
    private w = 1;
    private h = 1;
    private target?: { x: number; y: number; zoom: number; ms: number };

    constructor(private readonly options: CameraOptions = {}) {
        if (!(
            this.minimum > 0 &&
            this.minimum <= this.maximum &&
            Number.isFinite(this.maximum)
        ))
            throw new RangeError("Invalid zoom limits");

        this.set(0, 0);
    }

    get x() {
        return this.cx;
    }

    get y() {
        return this.cy;
    }

    get zoom() {
        return this.scale;
    }

    get width() {
        return this.w;
    }

    get height() {
        return this.h;
    }

    private get minimum() {
        return this.options.minZoom ?? 1 / 256;
    }

    private get maximum() {
        return this.options.maxZoom ?? 1024;
    }

    resize(width: number, height: number) {
        if (!(width > 0 && height > 0 && Number.isFinite(width + height)))
            throw new RangeError("Invalid viewport");

        if (width === this.w && height === this.h) return;

        this.w = width;
        this.h = height;
        this.options.change?.();
    }

    /** Set the center and scale, cancelling a pending animation. */
    set(x: number, y: number, zoom = this.scale) {
        if (!Number.isFinite(x + y + zoom))
            throw new RangeError("Non-finite camera");

        this.target = undefined;

        const b = this.options.bounds;

        if (b) {
            x = clamp(x, b.left, b.right);
            y = clamp(y, b.top, b.bottom);
        }
        zoom = clamp(zoom, this.minimum, this.maximum);

        if (this.cx === x && this.cy === y && this.scale === zoom) return;

        this.cx = x;
        this.cy = y;
        this.scale = zoom;
        this.options.change?.();
    }

    screenToWorld(x: number, y: number, out: Point = { x: 0, y: 0 }): Point {
        out.x = this.cx + (x - this.w / 2) / this.scale;
        out.y = this.cy + (y - this.h / 2) / this.scale;

        return out;
    }

    worldToScreen(x: number, y: number, out: Point = { x: 0, y: 0 }): Point {
        out.x = (x - this.cx) * this.scale + this.w / 2;
        out.y = (y - this.cy) * this.scale + this.h / 2;

        return out;
    }

    /** Drag the scene by a displacement in CSS pixels. */
    pan(dx: number, dy: number) {
        this.set(this.cx - dx / this.scale, this.cy - dy / this.scale);
    }

    /** Keep the world point under (x,y) fixed, including at the scale limits. */
    zoomAt(x: number, y: number, zoom: number) {
        const next = clamp(zoom, this.minimum, this.maximum);
        const delta = 1 / this.scale - 1 / next;

        this.set(
            this.cx + (x - this.w / 2) * delta,
            this.cy + (y - this.h / 2) * delta,
            next,
        );
    }

    moveTo(x: number, y: number, zoom = this.scale, ms = 200) {
        if (!Number.isFinite(x + y + zoom + ms))
            throw new RangeError("Non-finite animation");

        if (ms <= 0) return this.set(x, y, zoom);

        this.target = {
            x,
            y,
            zoom: clamp(zoom, this.minimum, this.maximum),
            ms,
        };
        this.options.change?.();
    }

    /** Advance an animated move, returning whether more frames are needed. */
    step(deltaMs: number): boolean {
        const t = this.target;

        if (!t) return false;

        const k = Math.min(1, Math.max(0, deltaMs) / t.ms);

        if (k === 1) {
            this.set(t.x, t.y, t.zoom);

            return false;
        }

        const ease = 1 - (1 - k) ** 3;

        this.set(
            this.cx + (t.x - this.cx) * ease,
            this.cy + (t.y - this.cy) * ease,
            this.scale + (t.zoom - this.scale) * ease,
        );
        t.ms *= 1 - k;
        this.target = t;

        return true;
    }
}
