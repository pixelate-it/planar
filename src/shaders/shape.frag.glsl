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
}
