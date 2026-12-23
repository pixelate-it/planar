export type Pixels = Uint8Array | Uint8ClampedArray;
interface Region {
    left: number;
    top: number;
    right: number;
    bottom: number;
}
const LIMIT = 24;

/** A borrowed, tightly packed RGBA8 buffer, top row first, straight alpha. */
export class Surface {
    /** @internal */ readonly regions: Region[] = [];
    /** @internal */ count = 0;
    /** @internal */ live = true;

    /** @internal Construct with renderer.surface(). */
    constructor(
        readonly width: number,
        readonly height: number,
        readonly data: Pixels,
        private readonly notify: () => void,
        private readonly release: (surface: Surface) => void,
    ) {
        if (
            !Number.isSafeInteger(width) ||
            !Number.isSafeInteger(height) ||
            width < 1 ||
            height < 1 ||
            data.byteLength !== width * height * 4
        )
            throw new RangeError("Invalid RGBA8 dimensions");
    }

    /** Mark changed pixels. The default region is the entire surface. */
    update(x = 0, y = 0, width = this.width, height = this.height) {
        if (!this.live) throw Error("Disposed surface");
        let left = Math.max(0, Math.floor(x)),
            top = Math.max(0, Math.floor(y));
        let right = Math.min(this.width, Math.ceil(x + width)),
            bottom = Math.min(this.height, Math.ceil(y + height));
        if (!(left < right && top < bottom)) return;
        const list = this.regions;
        let best = Infinity,
            index = 0;
        for (let i = this.count - 1; i >= 0; i--) {
            const r = list[i];
            if (
                left >= r.left &&
                top >= r.top &&
                right <= r.right &&
                bottom <= r.bottom
            )
                return;
            const l = Math.min(left, r.left),
                t = Math.min(top, r.top),
                b = Math.max(bottom, r.bottom),
                e = Math.max(right, r.right);
            const extra =
                (e - l) * (b - t) -
                (r.right - r.left) * (r.bottom - r.top) -
                (right - left) * (bottom - top);
            if (extra <= 16) {
                left = l;
                top = t;
                right = e;
                bottom = b;
                list[i] = list[--this.count];
                list[this.count] = r;
            } else if (extra < best) {
                best = extra;
                index = i;
            }
        }
        if (this.count === LIMIT) {
            const r = list[index];
            left = Math.min(left, r.left);
            top = Math.min(top, r.top);
            right = Math.max(right, r.right);
            bottom = Math.max(bottom, r.bottom);
        } else index = this.count++;
        const r = (list[index] ??= { left, top, right, bottom });
        r.left = left;
        r.top = top;
        r.right = right;
        r.bottom = bottom;
        this.notify();
    }

    /** Release all associated GPU tiles. The caller retains the CPU buffer. */
    destroy() {
        if (!this.live) return;
        this.live = false;
        this.release(this);
    }
}
