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
        if (!(width > 0 && height > 0)) return;

        let left = Math.max(0, Math.floor(x));
        let top = Math.max(0, Math.floor(y));
        let right = Math.min(this.width, Math.ceil(x + width));
        let bottom = Math.min(this.height, Math.ceil(y + height));

        if (!(left < right && top < bottom)) return;

        const list = this.regions;
        let leastWaste = Infinity;
        let index = 0;

        // Merge overlapping regions and small gaps first. At capacity,
        // absorb a new write into the rectangle with the least extra area.
        for (let i = this.count - 1; i >= 0; i--) {
            const region = list[i];

            if (
                left >= region.left &&
                top >= region.top &&
                right <= region.right &&
                bottom <= region.bottom
            )
                return;

            const mergedLeft = Math.min(left, region.left);
            const mergedTop = Math.min(top, region.top);
            const mergedBottom = Math.max(bottom, region.bottom);
            const mergedRight = Math.max(right, region.right);

            const extra =
                (mergedRight - mergedLeft) * (mergedBottom - mergedTop) -
                (region.right - region.left) * (region.bottom - region.top) -
                (right - left) * (bottom - top);

            if (extra <= 16) {
                left = mergedLeft;
                top = mergedTop;
                right = mergedRight;
                bottom = mergedBottom;

                list[i] = list[--this.count];
                list[this.count] = region;
            } else if (extra < leastWaste) {
                leastWaste = extra;
                index = i;
            }
        }

        if (this.count === LIMIT) {
            const region = list[index];
            left = Math.min(left, region.left);
            top = Math.min(top, region.top);
            right = Math.max(right, region.right);
            bottom = Math.max(bottom, region.bottom);
        } else {
            index = this.count++;
        }

        const region = (list[index] ??= { left, top, right, bottom });
        region.left = left;
        region.top = top;
        region.right = right;
        region.bottom = bottom;

        this.notify();
    }

    /** @internal Collapse overlapping transfers once a full upload costs fewer bytes. */
    prepareUpload() {
        if (this.count < 2) return;

        let area = 0;

        for (let i = 0; i < this.count; i++) {
            const rect = this.regions[i];

            area += (rect.right - rect.left) * (rect.bottom - rect.top);
        }

        if (area < this.width * this.height) return;

        const full = this.regions[0];

        full.left = full.top = 0;
        full.right = this.width;
        full.bottom = this.height;
        this.count = 1;
    }

    /** Release all associated GPU tiles. The caller retains the CPU buffer. */
    destroy() {
        if (!this.live) return;

        this.live = false;
        this.release(this);
    }
}
