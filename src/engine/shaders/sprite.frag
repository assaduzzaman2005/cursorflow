#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform float uOpacity;
uniform float uClipEnable;
uniform vec2 uViewport;
uniform vec4 uClipRect;   // x, y, w, h pixels (top-left origin)
uniform float uClipRadius;

float sdRoundBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec4 c = texture(uTex, clamp(vUv, 0.0, 1.0));
  if (uClipEnable > 0.5) {
    vec2 p = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
    float d = sdRoundBox(p - (uClipRect.xy + uClipRect.zw * 0.5), uClipRect.zw * 0.5, uClipRadius);
    c.a *= smoothstep(1.0, -1.0, d);
  }
  c.a *= uOpacity;
  if (c.a <= 0.002) discard;
  fragColor = vec4(c.rgb, c.a);
}
