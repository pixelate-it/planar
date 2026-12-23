const vertex = `#version 300 es
void main(){
    gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;

// Separate programs keep grid math off the opaque image path.
const fragment = `#version 300 es
precision highp float;
uniform vec4 rect;
uniform vec4 tint;
uniform vec2 units;
uniform highp sampler2D image;
uniform vec2 shape;
out vec4 color;
void main(){
    vec2 p = (vec2(gl_FragCoord.x,-gl_FragCoord.y)-rect.xy)*units;
#ifdef IMAGE
    ivec2 size=textureSize(image,0);
    color=texelFetch(image,clamp(ivec2(floor(p)),ivec2(0),size-1),0);
    color.a*=tint.a;
#else
    vec2 edge=min(p,rect.zw-p);
    if(shape.x>0.){
        vec2 d=fract(p/shape.x)*shape.x;
        if(all(greaterThanEqual(d,units))) discard;
    }else if(shape.y>0. && all(greaterThanEqual(edge,units*shape.y))) discard;
    color=tint;
#endif
}`;

export function program(gl: WebGL2RenderingContext, textured: boolean) {
    const p = gl.createProgram();
    if (!p) throw Error("Cannot allocate WebGL program");
    try {
        for (const [type, source] of [
            [gl.VERTEX_SHADER, vertex],
            [
                gl.FRAGMENT_SHADER,
                textured
                    ? fragment.replace(
                          "precision highp float;",
                          "#define IMAGE\nprecision highp float;",
                      )
                    : fragment,
            ],
        ] as const) {
            const shader = gl.createShader(type);
            if (!shader) throw Error("Cannot allocate shader");
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(p, shader);
            gl.deleteShader(shader);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            const logs = gl
                .getAttachedShaders(p)
                ?.map((s) => gl.getShaderInfoLog(s));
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
