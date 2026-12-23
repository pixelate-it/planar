import { Camera, type CameraOptions } from "./camera.js";
import { Surface, type Pixels } from "./surface.js";
import { program } from "./shader.js";

export interface Layer {
    surface?: Surface;
    /** Top left in world coordinates. */
    x?: number;
    y?: number;
    /** Size in world units. Defaults to surface dimensions or 1. */
    width?: number;
    height?: number;
    opacity?: number;
    /** RGB for untextured shapes. */
    color?: number;
    /** Grid pitch in world units, one device pixel per line. */
    grid?: number;
    /** Inside outline in physical pixels, zero for a solid rectangle. */
    outline?: number;
    visible?: boolean;
}

export interface RendererOptions extends Omit<CameraOptions, "change"> {
    background?: number;
    /** Override RAF scheduling when embedding in an existing frame loop. */
    schedule?: () => void;
    /** Called before drawing. Return true to request another frame. */
    animate?: (deltaMs: number) => boolean | void;
}

interface Tile {
    x: number;
    y: number;
    w: number;
    h: number;
    texture: WebGLTexture | null;
}
const red = (c: number) => ((c >>> 16) & 255) / 255;
const green = (c: number) => ((c >>> 8) & 255) / 255;
const blue = (c: number) => (c & 255) / 255;

export class Renderer {
    readonly camera: Camera;
    /** Back to front. Call invalidate after editing this list or its entries. */
    readonly layers: Layer[] = [];
    private readonly gl: WebGL2RenderingContext;
    private readonly tiles = new Map<Surface, Tile[]>();
    private image!: ReturnType<typeof program>;
    private solid!: ReturnType<typeof program>;
    private pending: number | null = null;
    private lost = false;
    private disposed = false;
    private time = 0;
    private drawing = false;

    constructor(
        private readonly canvas: HTMLCanvasElement,
        private readonly options: RendererOptions = {},
    ) {
        const gl = canvas.getContext("webgl2", {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
        });
        if (!gl) throw Error("Planar requires WebGL 2");
        this.gl = gl;
        this.camera = new Camera({ ...options, change: this.invalidate });
        this.setup();
        canvas.addEventListener("webglcontextlost", this.onLoss);
        canvas.addEventListener("webglcontextrestored", this.onRestore);
        this.resize(
            canvas.clientWidth || canvas.width,
            canvas.clientHeight || canvas.height,
        );
    }

    private setup() {
        const gl = this.gl;
        this.image = program(gl, true);
        try {
            this.solid = program(gl, false);
        } catch (error) {
            gl.deleteProgram(this.image.p);
            throw error;
        }
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        const c = this.options.background ?? 0;
        gl.clearColor(red(c), green(c), blue(c), 1);
    }

    /** CSS size and device pixel ratio. Set the canvas layout in CSS. */
    resize(
        width: number,
        height: number,
        dpr = globalThis.devicePixelRatio || 1,
    ) {
        if (!(dpr > 0 && Number.isFinite(dpr)))
            throw new RangeError("Invalid pixel ratio");
        this.camera.resize(width, height);
        const w = Math.max(1, Math.round(width * dpr)),
            h = Math.max(1, Math.round(height * dpr));
        if (this.canvas.width !== w) this.canvas.width = w;
        if (this.canvas.height !== h) this.canvas.height = h;
        this.invalidate();
    }

    /** Create a GPU-backed view of RGBA bytes, with lazy allocation per tile. */
    surface(
        width: number,
        height: number,
        data: Pixels = new Uint8Array(width * height * 4),
    ): Surface {
        if (this.disposed) throw Error("Renderer disposed");
        const s = new Surface(
            width,
            height,
            data,
            this.invalidate,
            this.release,
        );
        const max = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 4096;
        const tiles: Tile[] = [];
        for (let y = 0; y < height; y += max)
            for (let x = 0; x < width; x += max) {
                tiles.push({
                    x,
                    y,
                    w: Math.min(max, width - x),
                    h: Math.min(max, height - y),
                    texture: null,
                });
            }
        this.tiles.set(s, tiles);
        return s;
    }

    private release = (s: Surface) => {
        for (const tile of this.tiles.get(s)!)
            if (tile.texture) this.gl.deleteTexture(tile.texture);
        this.tiles.delete(s);
        for (let i = this.layers.length - 1; i >= 0; i--)
            if (this.layers[i].surface === s) this.layers.splice(i, 1);
        this.invalidate();
    };

    private upload(
        s: Surface,
        t: Tile,
        x: number,
        y: number,
        right: number,
        bottom: number,
    ) {
        const gl = this.gl;
        gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            x - t.x,
            y - t.y,
            right - x,
            bottom - y,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            s.data,
            (s.width * y + x) * 4,
        );
    }

    private flush(s: Surface, tiles: Tile[]) {
        const gl = this.gl;
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, s.width);
        for (const t of tiles) {
            if (!t.texture) continue;
            gl.bindTexture(gl.TEXTURE_2D, t.texture);
            for (let i = 0; i < s.count; i++) {
                const r = s.regions[i];
                const x = Math.max(t.x, r.left),
                    y = Math.max(t.y, r.top),
                    right = Math.min(t.x + t.w, r.right),
                    bottom = Math.min(t.y + t.h, r.bottom);
                if (x < right && y < bottom)
                    this.upload(s, t, x, y, right, bottom);
            }
        }
        s.count = 0;
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }

    private bind(s: Surface, t: Tile) {
        const gl = this.gl;
        if (t.texture) {
            gl.bindTexture(gl.TEXTURE_2D, t.texture);
            return;
        }
        t.texture = gl.createTexture();
        if (!t.texture) throw Error("Cannot allocate WebGL texture");
        gl.bindTexture(gl.TEXTURE_2D, t.texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, t.w, t.h);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, s.width);
        this.upload(s, t, t.x, t.y, t.x + t.w, t.y + t.h);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }

    /** Queue one frame. Safe to call repeatedly. */
    invalidate = () => {
        if (this.disposed || this.drawing || this.lost || this.pending !== null)
            return;
        if (this.options.schedule) this.options.schedule();
        else this.pending = requestAnimationFrame(this.render);
    };

    /** Draw immediately or pass to the host frame scheduler. */
    render = (now = performance.now()) => {
        if (this.lost || this.disposed) return;
        if (this.pending !== null) cancelAnimationFrame(this.pending);
        this.pending = null;
        const dt = this.time ? Math.max(0, now - this.time) : 1000 / 60;
        this.drawing = true;
        const moving = this.camera.step(dt);
        const again = this.options.animate?.(dt);
        this.drawing = false;
        this.time = moving || again ? now : 0;
        const gl = this.gl;
        const w = gl.drawingBufferWidth,
            h = gl.drawingBufferHeight;
        gl.viewport(0, 0, w, h);
        gl.disable(gl.SCISSOR_TEST);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.SCISSOR_TEST);
        gl.enable(gl.BLEND);
        const c = this.camera,
            zx = (c.zoom * w) / c.width,
            zy = (c.zoom * h) / c.height;
        for (const layer of this.layers) {
            const a = layer.opacity ?? 1;
            if (layer.visible === false || a <= 0) continue;
            const s = layer.surface;
            const tiles = s ? this.tiles.get(s) : undefined;
            if (s && !tiles) throw Error("Surface does not belong to renderer");
            const width = layer.width ?? s?.width ?? 1,
                height = layer.height ?? s?.height ?? 1;
            if (width <= 0 || height <= 0) continue;
            const x0 = ((layer.x ?? 0) - c.x) * zx + w / 2,
                y0 = ((layer.y ?? 0) - c.y) * zy + h / 2;
            const scaleX = s ? (zx * width) / s.width : zx,
                scaleY = s ? (zy * height) / s.height : zy;
            const p = s ? this.image : this.solid;
            gl.useProgram(p.p);
            const rgb = layer.color ?? 0xffffff;
            gl.uniform4f(p.tint, red(rgb), green(rgb), blue(rgb), a);
            gl.uniform2f(p.units, 1 / scaleX, 1 / scaleY);
            if (!s) gl.uniform2f(p.shape, layer.grid ?? 0, layer.outline ?? 0);
            if (s && s.count) this.flush(s, tiles!);
            for (let i = 0; i < (tiles?.length ?? 1); i++) {
                const t = tiles?.[i];
                const x = x0 + (t?.x ?? 0) * scaleX,
                    y = y0 + (t?.y ?? 0) * scaleY;
                const tw = t?.w ?? width,
                    th = t?.h ?? height;
                // Pixel centers sample half-open world rectangles.
                const left = Math.max(0, Math.ceil(x - 0.5)),
                    top = Math.max(0, Math.ceil(y - 0.5));
                const right = Math.min(w, Math.ceil(x + tw * scaleX - 0.5)),
                    bottom = Math.min(h, Math.ceil(y + th * scaleY - 0.5));
                if (right <= left || bottom <= top) continue;
                if (t) this.bind(s!, t);
                gl.scissor(left, h - bottom, right - left, bottom - top);
                gl.uniform4f(p.rect, x, y - h, tw, th);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
        }
        if (moving || again) this.invalidate();
    };

    private cancel() {
        if (this.pending !== null) cancelAnimationFrame(this.pending);
        this.pending = null;
        this.time = 0;
    }
    private onLoss = (event: Event) => {
        event.preventDefault();
        this.lost = true;
        this.cancel();
        for (const list of this.tiles.values())
            for (const t of list) t.texture = null;
    };
    private onRestore = () => {
        this.setup();
        this.lost = false;
        this.invalidate();
    };
    /** Cancel scheduled work and release resources without removing the canvas. */
    destroy() {
        if (this.disposed) return;
        this.disposed = true;
        this.cancel();
        this.canvas.removeEventListener("webglcontextlost", this.onLoss);
        this.canvas.removeEventListener("webglcontextrestored", this.onRestore);
        for (const s of this.tiles.keys()) s.destroy();
        this.layers.length = 0;
        if (!this.lost) {
            this.gl.useProgram(null);
            this.gl.deleteProgram(this.image.p);
            this.gl.deleteProgram(this.solid.p);
        }
    }
}
