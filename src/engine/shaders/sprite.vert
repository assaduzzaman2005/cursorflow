#version 300 es
precision highp float;

layout(location = 0) in vec2 aPos; // unit quad 0..1, top-left origin

uniform vec2 uViewport;
uniform vec2 uAnchorPos;  // output pixels, top-left origin of the anchor
uniform vec2 uSize;       // pixels
uniform vec2 uHotspot;    // 0..1 inside the sprite
uniform float uRotation;  // radians, clockwise on screen

out vec2 vUv;

void main() {
  vec2 local = (aPos - uHotspot) * uSize;
  float c = cos(uRotation);
  float s = sin(uRotation);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 px = uAnchorPos + rotated;
  vec2 clip = vec2(px.x / uViewport.x * 2.0 - 1.0, 1.0 - px.y / uViewport.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  vUv = aPos;
}
