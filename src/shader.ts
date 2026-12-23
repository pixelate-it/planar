import vertex from "./shaders/fullscreen.vert.glsl?raw";
import common from "./shaders/common.glsl?raw";
import image from "./shaders/image.frag.glsl?raw";
import shape from "./shaders/shape.frag.glsl?raw";

// The common header owns the version directive. Keep it first in both programs.
const imageFragment = common + "\n" + image;
const shapeFragment = common + "\n" + shape;

function attach(
    gl: WebGL2RenderingContext,
    program: WebGLProgram,
    type: number,
    source: string,
) {
    const shader = gl.createShader(type);

    if (!shader) throw Error("Cannot allocate shader");

    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);

    // WebGL keeps the attached shader alive until program deletion.
    gl.deleteShader(shader);
}

export function program(gl: WebGL2RenderingContext, textured: boolean) {
    const p = gl.createProgram();

    if (!p) throw Error("Cannot allocate WebGL program");

    try {
        const fragment = textured ? imageFragment : shapeFragment;

        attach(gl, p, gl.VERTEX_SHADER, vertex);
        attach(gl, p, gl.FRAGMENT_SHADER, fragment);
        gl.linkProgram(p);

        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            const logs = gl
                .getAttachedShaders(p)
                ?.map((shader) => gl.getShaderInfoLog(shader));

            throw Error([gl.getProgramInfoLog(p), ...(logs ?? [])].join("\n"));
        }

        return {
            p,
            rect: gl.getUniformLocation(p, "rect"),
            units: gl.getUniformLocation(p, "units"),
            tint: gl.getUniformLocation(p, "tint"),
            shape: gl.getUniformLocation(p, "shape"),
        };
    } catch (error) {
        gl.deleteProgram(p);
        throw error;
    }
}
