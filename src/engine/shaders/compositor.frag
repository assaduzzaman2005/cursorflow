#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform vec4 uSrcRect;       // x, y, w, h in output pixels (top-left origin)
uniform float uRadiusPx;
uniform float uShadowOpacity;
uniform float uShadowScale;
uniform float uBorder;       // 0 or 1

uniform int uBgMode;         // 0 mesh, 1 solid, 2 image, 3 transparent checkerboard
uniform vec3 uBgColors[4];
uniform vec4 uBlobA;         // x, y, spread, amount (top-left normalized space)
uniform vec4 uBlobB;
uniform vec3 uSolidColor;
uniform sampler2D uBgImage;
uniform float uBgImageAspect;

uniform sampler2D uSrc;
uniform float uSrcAspect;
uniform vec3 uCam;           // cx, cy, scale (top-left normalized video space)
uniform vec3 uCamDelta;      // cx, cy, scale delta over exposure (already scaled by shutter)
uniform float uMotionBlurTaps; // 12.0

const int TAPS = 12;

float sdRoundBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec3 background(vec2 pUv, vec2 pPx) {
  if (uBgMode == 1) {
    return uSolidColor;
  }
  if (uBgMode == 2) {
    float outAspect = uResolution.x / max(1.0, uResolution.y);
    vec2 uv = pUv - 0.5;
    float ratio = outAspect / max(0.01, uBgImageAspect);
    if (ratio < 1.0) uv.x = uv.x * ratio; else uv.y = uv.y / ratio;
    return texture(uBgImage, clamp(uv + 0.5, 0.0, 1.0)).rgb;
  }
  if (uBgMode == 3) {
    float cellSize = max(12.0, 26.0 * (uResolution.y / 1080.0));
    vec2 cell = floor(pPx / cellSize);
    float chk = mod(cell.x + cell.y, 2.0);
    return mix(vec3(0.078, 0.086, 0.102), vec3(0.118, 0.129, 0.153), chk);
  }
  // Procedural four-stop mesh gradient.
  float aspect = uResolution.x / max(1.0, uResolution.y);
  float t = smoothstep(0.0, 1.0, clamp(pUv.x * 0.38 + pUv.y * 0.62, 0.0, 1.0));
  vec3 col = mix(uBgColors[0], uBgColors[1], t);
  vec2 dA = (pUv - uBlobA.xy) * vec2(aspect, 1.0);
  float wA = exp(-dot(dA, dA) / max(0.0001, uBlobA.z * uBlobA.z)) * uBlobA.w;
  col = mix(col, uBgColors[2], clamp(wA, 0.0, 1.0));
  vec2 dB = (pUv - uBlobB.xy) * vec2(aspect, 1.0);
  float wB = exp(-dot(dB, dB) / max(0.0001, uBlobB.z * uBlobB.z)) * uBlobB.w;
  col = mix(col, uBgColors[3], clamp(wB, 0.0, 1.0));
  // Soft top-left studio sheen and subtle diagonal falloff.
  float sheen = smoothstep(0.95, 0.05, length((pUv - vec2(0.15, 0.05)) * vec2(aspect, 1.0)));
  col += vec3(0.035) * sheen;
  col *= 1.0 - 0.10 * smoothstep(0.35, 1.0, length((pUv - 0.5) * vec2(aspect, 1.0)));
  // Ordered-ish dithering to prevent banding in 8-bit H.264.
  float n = fract(sin(dot(pPx, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  col += n * (1.6 / 255.0);
  return clamp(col, 0.0, 1.0);
}

vec3 sampleScreen(vec2 s) {
  vec3 accum = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float k = float(i) / float(TAPS - 1);
    vec3 c = uCam - uCamDelta * k;
    float sc = max(1.0, c.z);
    vec2 uv = vec2(c.x, c.y) + (s - 0.5) / sc;
    uv = clamp(uv, vec2(0.0), vec2(1.0));
    // Slight emphasis on the current frame keeps text crisp.
    float w = 1.0 - 0.35 * k;
    accum += texture(uSrc, uv).rgb * w;
    wsum += w;
  }
  return accum / max(0.0001, wsum);
}

void main() {
  // Work in top-left pixel coordinates for all SDF math.
  vec2 pPx = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
  vec2 pUv = pPx / uResolution;

  vec3 col = background(pUv, pPx);

  vec2 rectCenter = uSrcRect.xy + uSrcRect.zw * 0.5;
  vec2 halfSize = uSrcRect.zw * 0.5;
  float radius = min(uRadiusPx, min(halfSize.x, halfSize.y));
  float d = sdRoundBox(pPx - rectCenter, halfSize, radius);

  // Two-layer analytical soft drop shadow.
  float S = max(0.25, uShadowScale);
  float dBroad = sdRoundBox(pPx - vec2(0.0, 18.0 * S) - rectCenter, halfSize, radius);
  float dTight = sdRoundBox(pPx - vec2(0.0, 5.0 * S) - rectCenter, halfSize, radius);
  float shBroad = exp(-pow(max(dBroad, 0.0) / (27.0 * S), 2.0)) * 0.44 * uShadowOpacity;
  float shTight = exp(-pow(max(dTight, 0.0) / (7.5 * S), 2.0)) * 0.34 * uShadowOpacity;
  float shadowAlpha = clamp(shBroad + shTight, 0.0, 0.82);
  col *= (1.0 - shadowAlpha);

  // Rounded, zoomed, motion-blurred screen layer.
  float screenMask = smoothstep(1.0, -1.0, d);
  if (screenMask > 0.001) {
    vec2 s = (pPx - uSrcRect.xy) / uSrcRect.zw;
    vec3 srcCol = sampleScreen(s);
    if (uBorder > 0.5) {
      float bw = max(1.2, 1.35 * S);
      float glass = smoothstep(-bw - 1.0, -bw + 0.5, d);
      srcCol = mix(srcCol, vec3(1.0), glass * 0.12);
    }
    col = mix(col, srcCol, screenMask);
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
