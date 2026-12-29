#version 300 es
precision highp float;

in vec2 vPx;
out vec4 fragColor;

uniform vec2 uViewport;
uniform vec4 uRect;        // x, y, w, h (top-left px)
uniform float uPad;
uniform float uRadiusPx;
uniform float uBorderPx;
uniform sampler2D uTex;
uniform float uTexAspect;
uniform float uMirror;

float sdRoundBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 center = uRect.xy + uRect.zw * 0.5;
  vec2 halfSize = uRect.zw * 0.5;
  float r = min(uRadiusPx, min(halfSize.x, halfSize.y));
  float d = sdRoundBox(vPx - center, halfSize, r);

  // Shadow extends outside the rounded mask using the padded quad.
  float sigma = max(4.0, uPad * 0.42);
  float shadowAlpha = exp(-pow(max(d, 0.0) / sigma, 2.0)) * 0.46;

  float mask = smoothstep(1.0, -1.0, d);
  vec2 uv = (vPx - uRect.xy) / uRect.zw;
  float rectAspect = uRect.z / max(1.0, uRect.w);
  float ratio = rectAspect / max(0.01, uTexAspect);
  vec2 tuv = uv;
  if (ratio < 1.0) tuv.x = (uv.x - 0.5) * ratio + 0.5;
  else tuv.y = (uv.y - 0.5) / ratio + 0.5;
  if (uMirror > 0.5) tuv.x = 1.0 - tuv.x;
  vec3 col = texture(uTex, clamp(tuv, 0.0, 1.0)).rgb;

  // Subtle glass border at the inside edge.
  float bw = max(1.0, uBorderPx);
  float edge = smoothstep(-bw - 1.0, -bw + 0.5, d);
  col = mix(col, vec3(1.0), edge * 0.22);

  // Straight-alpha output: shadow pixels are black, interior is opaque PiP.
  vec3 rgb = mix(vec3(0.0), col, mask);
  float a = mix(shadowAlpha, 1.0, mask);
  fragColor = vec4(rgb, a);
}
