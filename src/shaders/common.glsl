#version 300 es
precision highp float;

uniform vec4 rect;
uniform vec4 tint;
uniform vec2 units;

out vec4 color;

vec2 localPosition() {
    vec2 device = vec2(gl_FragCoord.x, -gl_FragCoord.y);

    return (device - rect.xy) * units;
}
