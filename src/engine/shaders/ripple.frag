#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform float uRadius;  // normalized ring radius relative to quad half-size
uniform float uOpacity;
uniform vec3 uColor;
uniform float uFill;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float d = length(p);
  float edge0 = max(0.0, uRadius - 0.055);
  float edge1 = max(0.0, uRadius - 0.012);
  float ring = smoothstep(edge0, edge1, d) * (1.0 - smoothstep(uRadius + 0.012, uRadius + 0.06, d));
  float fill = (1.0 - smoothstep(0.0, max(0.001, uRadius), d)) * 0.16 * uFill;
  float a = clamp(ring + fill, 0.0, 1.0) * uOpacity;
  if (a <= 0.002) discard;
  fragColor = vec4(uColor, a);
}
