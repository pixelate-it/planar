import { Camera, type CameraOptions } from "./camera.js";
import {
    Surface,
    dimensions,
    type Pixels,
    type ImageSource,
} from "./surface.js";
import { program } from "./shader.js";

type Texture = Surface<Pixels | ImageSource>;

export interface Layer {
    surface?: Texture;
    /** Bilinear sampling for labels and icons. Pixel art uses nearest by default. */
    linear?: boolean;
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
    linear?: boolean;
}

const red = (c: number) => ((c >>> 16) & 255) / 255;
const green = (c: number) => ((c >>> 8) & 255) / 255;
const blue = (c: number) => (c & 255) / 255;

export class Renderer {
    readonly camera: Camera;
    /** Back to front. Call invalidate after editing this list or its entries. */
    readonly layers: Layer[] = [];

    private readonly gl: WebGL2RenderingContext;
    private readonly tiles = new Map<Texture, Tile[]>();

    private imageProgram!: ReturnType<typeof program>;
    private solid!: ReturnType<typeof program>;

    private pending: number | null = null;
    private lost = false;
    private disposed = false;
    private time: number | null = null;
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

        this.imageProgram = program(gl, true);

        try {
            this.solid = program(gl, false);
        } catch (error) {
            gl.deleteProgram(this.imageProgram.p);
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

        const w = Math.max(1, Math.round(width * dpr));
        const h = Math.max(1, Math.round(height * dpr));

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
        return this.allocate(width, height, data);
    }

    /** Upload a loaded browser image directly, avoiding a CPU readback. */
    image(source: ImageSource): Surface<ImageSource> {
        const [width, height] = dimensions(source);

        return this.allocate(width, height, source);
    }

    private allocate<T extends Pixels | ImageSource>(
        width: number,
        height: number,
        data: T,
    ) {
        if (this.disposed) throw Error("Renderer disposed");

        const surface = new Surface(
            width,
            height,
            data,
            this.invalidate,
            this.release,
        );

        const max = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 4096;
        const tiles: Tile[] = [];

        for (let y = 0; y < height; y += max) {
            for (let x = 0; x < width; x += max) {
                tiles.push({
                    x,
                    y,
                    w: Math.min(max, width - x),
                    h: Math.min(max, height - y),
                    texture: null,
                });
            }
        }

        this.tiles.set(surface, tiles);

        return surface;
    }

    private release = (surface: Texture) => {
        for (const tile of this.tiles.get(surface)!) {
            if (tile.texture) this.gl.deleteTexture(tile.texture);
        }

        this.tiles.delete(surface);

        for (let i = this.layers.length - 1; i >= 0; i--) {
            if (this.layers[i].surface === surface) this.layers.splice(i, 1);
        }

        this.invalidate();
    };

    private upload(
        surface: Texture,
        tile: Tile,
        x: number,
        y: number,
        right: number,
        bottom: number,
    ) {
        const gl = this.gl;

        const source = surface.data;

        if (!ArrayBuffer.isView(source)) {
            gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
            gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);

            try {
                gl.texSubImage2D(
                    gl.TEXTURE_2D,
                    0,
                    x - tile.x,
                    y - tile.y,
                    right - x,
                    bottom - y,
                    gl.RGBA,
                    gl.UNSIGNED_BYTE,
                    source,
                );
            } finally {
                gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
                gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
            }

            return;
        }

        gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            x - tile.x,
            y - tile.y,
            right - x,
            bottom - y,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            source,
            (surface.width * y + x) * 4,
        );
    }

    private flush(surface: Texture, tiles: Tile[]) {
        const gl = this.gl;

        surface.prepareUpload();
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, surface.width);

        for (const tile of tiles) {
            if (!tile.texture) continue;

            gl.bindTexture(gl.TEXTURE_2D, tile.texture);

            for (let i = 0; i < surface.count; i++) {
                const region = surface.regions[i];
                const x = Math.max(tile.x, region.left);
                const y = Math.max(tile.y, region.top);
                const right = Math.min(tile.x + tile.w, region.right);
                const bottom = Math.min(tile.y + tile.h, region.bottom);

                if (x < right && y < bottom)
                    this.upload(surface, tile, x, y, right, bottom);
            }
        }
        surface.count = 0;
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }

    private bind(surface: Texture, tile: Tile, linear: boolean) {
        const gl = this.gl;

        if (tile.texture) {
            gl.bindTexture(gl.TEXTURE_2D, tile.texture);

            if (tile.linear !== linear) this.filter(tile, linear);

            return;
        }
        tile.texture = gl.createTexture();

        if (!tile.texture) throw Error("Cannot allocate WebGL texture");

        gl.bindTexture(gl.TEXTURE_2D, tile.texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, tile.w, tile.h);
        this.filter(tile, linear);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, surface.width);
        this.upload(
            surface,
            tile,
            tile.x,
            tile.y,
            tile.x + tile.w,
            tile.y + tile.h,
        );
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }

    private filter(tile: Tile, linear: boolean) {
        const gl = this.gl;
        const mode = linear ? gl.LINEAR : gl.NEAREST;

        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mode);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mode);
        tile.linear = linear;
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

        const dt =
            this.time !== null ? Math.max(0, now - this.time) : 1000 / 60;

        this.drawing = true;

        try {
            const moving = this.camera.step(dt);
            const again = this.options.animate?.(dt);

            this.time = moving || again ? now : null;
        } finally {
            this.drawing = false;
        }

        const gl = this.gl;
        const width = gl.drawingBufferWidth;
        const height = gl.drawingBufferHeight;

        gl.viewport(0, 0, width, height);
        gl.disable(gl.SCISSOR_TEST);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.enable(gl.SCISSOR_TEST);
        gl.enable(gl.BLEND);

        const scaleX = (this.camera.zoom * width) / this.camera.width;
        const scaleY = (this.camera.zoom * height) / this.camera.height;

        for (const layer of this.layers) {
            if (layer.visible === false || layer.opacity === 0) continue;

            this.drawLayer(layer, width, height, scaleX, scaleY);
        }

        if (this.time !== null) this.invalidate();
    };

    private drawLayer(
        layer: Layer,
        screenWidth: number,
        screenHeight: number,
        zoomX: number,
        zoomY: number,
    ) {
        const surface = layer.surface;
        const tiles = surface && this.tiles.get(surface);

        if (surface && !tiles) {
            throw Error("Surface does not belong to renderer");
        }

        const width = layer.width ?? surface?.width ?? 1;
        const height = layer.height ?? surface?.height ?? 1;

        if (width <= 0 || height <= 0) return;

        const originX =
            ((layer.x ?? 0) - this.camera.x) * zoomX + screenWidth / 2;
        const originY =
            ((layer.y ?? 0) - this.camera.y) * zoomY + screenHeight / 2;

        const scaleX = surface ? (zoomX * width) / surface.width : zoomX;
        const scaleY = surface ? (zoomY * height) / surface.height : zoomY;

        const gl = this.gl;
        const shader = surface ? this.imageProgram : this.solid;
        const rgb = layer.color ?? 0xffffff;

        gl.useProgram(shader.p);
        gl.uniform4f(
            shader.tint,
            red(rgb),
            green(rgb),
            blue(rgb),
            layer.opacity ?? 1,
        );
        gl.uniform2f(shader.units, 1 / scaleX, 1 / scaleY);

        if (!surface) {
            gl.uniform2f(shader.shape, layer.grid ?? 0, layer.outline ?? 0);
        } else if (surface.count) {
            this.flush(surface, tiles!);
        }

        for (let i = 0; i < (tiles?.length ?? 1); i++) {
            const tile = tiles?.[i];
            const x = originX + (tile?.x ?? 0) * scaleX;
            const y = originY + (tile?.y ?? 0) * scaleY;

            const tileWidth = tile?.w ?? width;
            const tileHeight = tile?.h ?? height;

            // Pixel centers sample half-open world rectangles.
            const left = Math.max(0, Math.ceil(x - 0.5));
            const top = Math.max(0, Math.ceil(y - 0.5));
            const right = Math.min(
                screenWidth,
                Math.ceil(x + tileWidth * scaleX - 0.5),
            );
            const bottom = Math.min(
                screenHeight,
                Math.ceil(y + tileHeight * scaleY - 0.5),
            );

            if (right <= left || bottom <= top) continue;

            if (tile) this.bind(surface!, tile, !!layer.linear);

            gl.scissor(left, screenHeight - bottom, right - left, bottom - top);
            gl.uniform4f(
                shader.rect,
                x,
                y - screenHeight,
                tileWidth,
                tileHeight,
            );
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
    }

    private cancel() {
        if (this.pending !== null) cancelAnimationFrame(this.pending);

        this.pending = null;
        this.time = null;
    }

    private onLoss = (event: Event) => {
        event.preventDefault();
        this.lost = true;
        this.cancel();

        for (const list of this.tiles.values()) {
            for (const tile of list) {
                tile.texture = null;
            }
        }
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

        for (const surface of this.tiles.keys()) {
            surface.destroy();
        }

        this.layers.length = 0;

        if (!this.lost) {
            this.gl.useProgram(null);
            this.gl.deleteProgram(this.imageProgram.p);
            this.gl.deleteProgram(this.solid.p);
        }
    }
}
