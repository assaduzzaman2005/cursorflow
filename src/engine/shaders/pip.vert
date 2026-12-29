#version 300 es
precision highp float;

layout(location = 0) in vec2 aPos; // unit quad 0..1

uniform vec2 uViewport;
uniform vec4 uRect;   // inner PiP rect in top-left pixels: x, y, w, h
uniform float uPad;   // shadow padding around the rect in pixels

out vec2 vPx;

void main() {
  vec2 px = uRect.xy - uPad + aPos * (uRect.zw + 2.0 * uPad);
  vec2 clip = vec2(px.x / uViewport.x * 2.0 - 1.0, 1.0 - px.y / uViewport.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  vPx = px;
}
