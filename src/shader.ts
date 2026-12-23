const vertex = `#version 300 es

void main() {
    float x = gl_VertexID == 1 ? 3.0 : -1.0;
    float y = gl_VertexID == 2 ? 3.0 : -1.0;

    gl_Position = vec4(x, y, 0.0, 1.0);
}`;

const header = `#version 300 es
precision highp float;

uniform vec4 rect;
uniform vec4 tint;
uniform vec2 units;

out vec4 color;

vec2 localPosition() {
    vec2 device = vec2(gl_FragCoord.x, -gl_FragCoord.y);

    return (device - rect.xy) * units;
}
`;

const imageFragment =
    header +
    `
uniform highp sampler2D image;

void main() {
    ivec2 last = textureSize(image, 0) - 1;
    ivec2 pixel = ivec2(floor(localPosition()));

    color = texelFetch(image, clamp(pixel, ivec2(0), last), 0);
    color.a *= tint.a;
}`;

const shapeFragment =
    header +
    `
uniform vec2 shape;

void main() {
    vec2 p = localPosition();
    float pitch = shape.x;
    float stroke = shape.y;

    if (pitch > 0.0) {
        vec2 offset = mod(p, pitch);

        if (all(greaterThanEqual(offset, units))) discard;
    } else if (stroke > 0.0) {
        vec2 edge = min(p, rect.zw - p);

        if (all(greaterThanEqual(edge, units * stroke))) discard;
    }

    color = tint;
}`;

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
