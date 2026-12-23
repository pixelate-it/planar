# Planar

A lightweight WebGL engine for interactive pixel canvases.

Planar renders ordered layers from borrowed RGBA8 arrays. It uses WebGL 2,
GLSL ES 3.00 and native pointer events. The ESM package has no runtime
dependencies. Import just Camera for DOM-free coordinate transforms.

## Try it

1. Run `nix develop` or install Node 26 and pnpm 11.
2. Run `pnpm install --frozen-lockfile`.
3. Run `pnpm playground` and open <http://127.0.0.1:4179/>.
4. Drag, pinch or scroll, then click to paint.

Build with `pnpm build` for JavaScript and declarations in dist. Run
`pnpm typecheck` and `pnpm test` to check the library. When working directly
from this checkout, import from `./dist/index.js` after building. Package
consumers use the name `@pixelate-it/planar`.

## Example

Give the canvas an explicit CSS size. Its backing resolution follows DPR.

```js
import { Renderer, Input } from "./dist/index.js";

const canvas = document.querySelector("canvas");
const view = new Renderer(canvas, { background: 0x152332 });
const pixels = view.surface(256, 256);
pixels.data.fill(255);
view.layers.push({ surface: pixels, x: -128, y: -128 });
view.camera.set(0, 0, 2.5);
const controls = new Input(canvas, view.camera, {
    tap(event, p) {
        const world = view.camera.screenToWorld(p.x, p.y);
        const x = Math.floor(world.x + 128);
        const y = Math.floor(world.y + 128);
        if (x < 0 || y < 0 || x >= 256 || y >= 256) return;
        pixels.data.set([35, 122, 224, 255], 4 * (y * 256 + x));
        pixels.update(x, y, 1, 1);
    },
});
const observer = new ResizeObserver(() =>
    view.resize(canvas.clientWidth, canvas.clientHeight),
);
observer.observe(canvas);

function unmount() {
    observer.disconnect();
    controls.destroy();
    view.destroy();
}
```

## API

- `new Renderer(canvas, options?)` owns the WebGL 2 context and throws if
  unavailable. Options accept an RGB background, camera limits and
  `animate(deltaMs)`. Return true from animate to continue. Changes request
  a single frame. For an external scheduler supply `schedule()` and call
  `render(rafTimestamp)` from your own frame callback. The host must coalesce
  requests. `resize(cssWidth, cssHeight, dpr?)` updates camera and backing store.
- `renderer.surface(width, height, data?)` borrows a tightly packed Uint8Array
  or Uint8ClampedArray, or allocates transparent pixels. Use straight alpha
  and top-to-bottom rows. After writes call `surface.update(x,y,w,h)` for a
  half-open rectangle or `surface.update()` for all pixels. Pending rectangles
  are merged and clipped. Call `surface.destroy()` to free textures and remove
  its layers. Keep the CPU data alive for context restoration.
- `renderer.image(source)` borrows a decoded HTMLImageElement or HTMLCanvasElement
  and uploads directly without reading pixels back into JavaScript. Use same-origin
  or CORS-enabled images. Keep the source available at its original dimensions
  for context recovery. After drawing into a canvas call update as above.
  Call `surface.replace(next)` for a new image of the same dimensions.
- `renderer.layers` draws back to front. Layer fields are optional. A surface
  uses its native dimensions by default. Override x, y, width and height in
  world coordinates, opacity in [0,1] and visible. Set linear to true for
  bilinear sampling of labels or icons. Filtering clamps at tile boundaries. A layer without a surface
  draws a solid RGB color, a grid with world-unit pitch or an inside outline
  in device pixels. Call `renderer.invalidate()` after modifying layers.
  `renderer.destroy()` removes listeners and disposes all surfaces and programs.
- `new Camera({minZoom, maxZoom, bounds, change})` accepts optional center
  limits {left, top, right, bottom}. Use `resize(w,h)` for standalone cameras.
  Read x, y and zoom. Call `set(x,y,zoom?)`, `pan(dx,dy)` in CSS pixels,
  `zoomAt(screenX,screenY,absoluteZoom)`, or `moveTo(x,y,zoom?,ms?)`.
  Standalone animation requires `step(deltaMs)` until false. The renderer
  advances its own camera. Both `screenToWorld(x,y,out?)` and
  `worldToScreen(x,y,out?)` support a reusable output point.
- `new Input(canvas,camera,options?)` handles pointer drag, pinch, wheel
  and tap. Set options.pan, wheel or pinch to false independently. Set
  threshold in CSS pixels. Callbacks down, move, up and tap receive a pointer
  event and a borrowed CSS point. Copy coordinates before retaining them.
  Return true from down or call `capture(pointerId)` to reserve a gesture
  for a tool. The third up argument flags cancellation. Optional
  `zoom(x,y,factor)` replaces wheel handling. Call `destroy()` on unmount.

## Rendering choices

A scissored fullscreen triangle draws each visible tile or shape without a
vertex buffer. A separate program handles procedural grids and outlines.
Nearest texel fetch avoids filtering across tile edges. Oversized surfaces
split at MAX_TEXTURE_SIZE. Tiles allocate on first use and stay resident
until disposal or context loss. Subrectangles use UNPACK_ROW_LENGTH and
byte offsets into the original array. Texture size support does not guarantee
enough GPU memory for every tile.

R8UI would use one byte per indexed pixel plus a palette and an extra shader
lookup. This is attractive when input is already indexed and limited to 256
entries. Converting arbitrary RGBA strokes and translucent images would add
CPU work and palette management. The current API keeps RGBA8 as its only
format. No indexed-rendering speedup has been measured.

## License

Mozilla Public License 2.0. See [LICENSE](LICENSE).

## Formatting

Run `pnpm format` to apply Prettier or `pnpm format:check` for the same
read-only check used in CI.

## Shader sources

Edit the GLSL ES 3.00 files in `src/shaders/`. The fullscreen vertex shader
is shared by the image and shape programs. Each fragment shader starts with
the contents of `common.glsl`, including the version directive.

Vite can import the source checkout directly using its built-in `?raw` support.
For other consumers, `pnpm build` runs TypeScript and embeds the shader sources
in `dist/shader.js`. The built ESM works in browsers without a GLSL loader or
additional shader requests. Run the build again after changing GLSL when using
the standalone playground.
