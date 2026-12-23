uniform highp sampler2D image;

void main() {
    vec2 uv = localPosition() / rect.zw;

    color = texture(image, uv);
    color.a *= tint.a;
}
