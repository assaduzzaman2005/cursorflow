import compositorVert from './shaders/compositor.vert?raw';
import compositorFrag from './shaders/compositor.frag?raw';
import spriteVert from './shaders/sprite.vert?raw';
import spriteFrag from './shaders/sprite.frag?raw';
import rippleFrag from './shaders/ripple.frag?raw';
import pipVert from './shaders/pip.vert?raw';
import pipFrag from './shaders/pip.frag?raw';
import { CURSOR_HOTSPOTS, cursorDataUrl } from '../assets/cursors';
import { CURSOR_SHAPES, clamp, type CursorFlowProject, type CursorPack, type CursorShape } from '../types/project';
import { MESH_PRESETS, hexToRgb01, meshPreset } from './backgrounds';
import { computeLayout, type CameraTransform, type FrameLayout } from './layout';
import type { FrameState, Simulation } from './simulation';
import { easeOutCubic } from './cursorSmooth';

interface GlProgram {
  program: WebGLProgram;
  locs: Map<string, WebGLUniformLocation | null>;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string, label: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('createShader failed');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'unknown shader error';
    gl.deleteShader(shader);
    throw new Error(`[${label}] shader compile failed: ${log}`);
  }
  return shader;
}

function linkProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string, label: string): GlProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource, `${label}.vert`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource, `${label}.frag`);
  const program = gl.createProgram();
  if (!program) throw new Error('createProgram failed');
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`[${label}] program link failed: ${log}`);
  }
  return { program, locs: new Map() };
}

function loc(gl: WebGL2RenderingContext, p: GlProgram, name: string): WebGLUniformLocation | null {
  if (!p.locs.has(name)) p.locs.set(name, gl.getUniformLocation(p.program, name));
  return p.locs.get(name) ?? null;
}

function makeTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const t = gl.createTexture();
  if (!t) throw new Error('createTexture failed');
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([16, 18, 24, 255]));
  return t;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export interface RenderFrameArgs {
  sim: Simulation;
  frame: FrameState;
  prevCamera: CameraTransform;
  fps: number;
  source: TexImageSource | null;
  sourceWidth: number;
  sourceHeight: number;
  /** Optional editor-only helpers; never used during export. */
  showSafeBox?: boolean;
}

/**
 * CursorFlow WebGL2 compositor.
 * Layer order: procedural background -> analytical SDF shadow -> rounded video with 12-tap
 * velocity motion blur + glass border -> click ripples -> vector cursor -> PiP -> keystroke HUD.
 * All GPU objects are allocated once; per-frame work only updates textures/uniforms.
 */
export class CursorFlowRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  private project: CursorFlowProject | null = null;
  private width = 0;
  private height = 0;
  private fullVao: WebGLVertexArrayObject;
  private quadVao: WebGLVertexArrayObject;
  private compProg: GlProgram;
  private spriteProg: GlProgram;
  private rippleProg: GlProgram;
  private pipProg: GlProgram;

  private srcTex: WebGLTexture;
  private srcW = 0;
  private srcH = 0;
  private bgImageTex: WebGLTexture;
  private bgImageAspect = 16 / 9;
  private hasBgImage = false;
  private webcamTex: WebGLTexture;
  private webcamAspect = 4 / 3;
  private webcamActive = false;
  private placeholderTex: WebGLTexture;
  private cursorTextures = new Map<string, WebGLTexture>();
  private cursorPackPromises = new Map<string, Promise<void>>();
  private hudCache = new Map<string, { tex: WebGLTexture; w: number; h: number }>();

  constructor(canvas: HTMLCanvasElement, opts?: { preserveDrawingBuffer?: boolean }) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false,
      preserveDrawingBuffer: opts?.preserveDrawingBuffer ?? false,
      powerPreference: 'high-performance', desynchronized: false,
    });
    if (!gl) throw new Error('WebGL2 is not available in this environment');
    this.gl = gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);

    this.compProg = linkProgram(gl, compositorVert, compositorFrag, 'compositor');
    this.spriteProg = linkProgram(gl, spriteVert, spriteFrag, 'sprite');
    this.rippleProg = linkProgram(gl, spriteVert, rippleFrag, 'ripple');
    this.pipProg = linkProgram(gl, pipVert, pipFrag, 'pip');

    const fullVao = gl.createVertexArray();
    const fullBuf = gl.createBuffer();
    if (!fullVao || !fullBuf) throw new Error('Failed to create fullscreen VAO');
    gl.bindVertexArray(fullVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, fullBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.fullVao = fullVao;

    const quadVao = gl.createVertexArray();
    const quadBuf = gl.createBuffer();
    if (!quadVao || !quadBuf) throw new Error('Failed to create unit quad VAO');
    gl.bindVertexArray(quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.quadVao = quadVao;
    gl.bindVertexArray(null);

    this.srcTex = makeTexture(gl);
    this.bgImageTex = makeTexture(gl);
    this.webcamTex = makeTexture(gl);
    this.placeholderTex = this.makeTextureFromCanvas(this.buildPlaceholderWebcam());
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  // ───────────────────────── Texture helpers ─────────────────────────
  private makeTextureFromCanvas(canvas: HTMLCanvasElement): WebGLTexture {
    const gl = this.gl;
    const tex = makeTexture(gl);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    return tex;
  }

  private buildPlaceholderWebcam(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 480;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 640, 480);
    g.addColorStop(0, '#172033');
    g.addColorStop(0.55, '#1D3A52');
    g.addColorStop(1, '#0F5F63');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 640, 480);
    // Abstract studio circles.
    ctx.fillStyle = 'rgba(96,165,250,0.16)'; ctx.beginPath(); ctx.arc(110, 90, 150, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(245,158,11,0.12)'; ctx.beginPath(); ctx.arc(575, 400, 190, 0, Math.PI * 2); ctx.fill();
    // Stylized presenter silhouette (original vector-ish shapes).
    ctx.fillStyle = '#D7DEE8';
    ctx.beginPath(); ctx.arc(320, 205, 78, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#B9C4D4';
    ctx.beginPath(); ctx.ellipse(320, 430, 168, 130, 0, Math.PI, Math.PI * 2, false); ctx.fill();
    ctx.fillStyle = 'rgba(11,12,15,0.62)';
    roundRectPath(ctx, 20, 420, 160, 38, 19); ctx.fill();
    ctx.fillStyle = '#E5E7EB';
    ctx.font = '600 17px "Segoe UI", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('DEMO CAM', 100, 440);
    return c;
  }

  private uploadVideoTexture(tex: WebGLTexture, source: TexImageSource, w: number, h: number, prevW: number, prevH: number): boolean {
    const gl = this.gl;
    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (prevW === w && prevH === h) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      return true;
    } catch {
      return false;
    }
  }

  private uploadDomTexture(tex: WebGLTexture, source: TexImageSource): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  setBackgroundImage(image: HTMLImageElement | null): void {
    if (!image || !image.complete || image.naturalWidth <= 0) { this.hasBgImage = false; return; }
    this.uploadDomTexture(this.bgImageTex, image);
    this.bgImageAspect = image.naturalWidth / Math.max(1, image.naturalHeight);
    this.hasBgImage = true;
  }

  /** Pass the current webcam frame, or null to fall back to the procedural placeholder. */
  setWebcamFrame(source: TexImageSource | null, w = 0, h = 0): void {
    if (!source || w <= 0 || h <= 0) { this.webcamActive = false; return; }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.webcamTex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      this.webcamAspect = w / Math.max(1, h);
      this.webcamActive = true;
    } catch { this.webcamActive = false; }
  }

  setProject(project: CursorFlowProject): void {
    this.project = project;
    if (project.assets.webcam) { /* webcam frames are supplied by the viewport/exporter */ }
  }

  /** Loads all cursor shapes for a pack at 192 px (asynchronous SVG rasterization, done once). */
  prepare(pack?: CursorPack): Promise<void> {
    const wanted = pack || this.project?.cursor.pack || 'classic';
    const existing = this.cursorPackPromises.get(wanted);
    if (existing) return existing;
    const promise = (async () => {
      for (const shape of CURSOR_SHAPES) {
        const key = `${wanted}:${shape}`;
        if (this.cursorTextures.has(key)) continue;
        const img = new Image();
        img.decoding = 'async';
        const url = cursorDataUrl(shape, wanted);
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error(`Failed to load cursor SVG ${key}`));
          img.src = url;
        });
        const c = document.createElement('canvas');
        c.width = 192; c.height = 192;
        const ctx = c.getContext('2d')!;
        ctx.clearRect(0, 0, 192, 192);
        ctx.drawImage(img, 0, 0, 192, 192);
        const tex = this.makeTextureFromCanvas(c);
        this.cursorTextures.set(key, tex);
      }
      this.gl.bindTexture(this.gl.TEXTURE_2D, null);
    })();
    this.cursorPackPromises.set(wanted, promise);
    return promise;
  }

  // ───────────────────────── Sizing ─────────────────────────
  resize(width: number, height: number): void {
    const gl = this.gl;
    const maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
    const w = clamp(Math.round(width), 2, maxTex);
    const h = clamp(Math.round(height), 2, maxTex);
    if (w !== this.width || h !== this.height || this.canvas.width !== w || this.canvas.height !== h) {
      this.width = w; this.height = h;
      this.canvas.width = w; this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
  }

  get size(): { width: number; height: number } { return { width: this.width, height: this.height }; }

  // ───────────────────────── Rendering ─────────────────────────
  private drawFullscreenCompositor(project: CursorFlowProject, sim: Simulation, frame: FrameState, prevCamera: CameraTransform, layout: FrameLayout, srcAspect: number): void {
    const gl = this.gl;
    const p = this.compProg;
    gl.useProgram(p.program);
    gl.bindVertexArray(this.fullVao);
    gl.disable(gl.BLEND);

    const refScale = layout.refScale;
    const radiusPx = Math.min(project.style.frame.borderRadius * refScale, Math.min(layout.rect.w, layout.rect.h) * 0.5);
    const bg = project.style.background;
    let bgMode = 0;
    if (bg.mode === 'solid') bgMode = 1;
    else if (bg.mode === 'image' && this.hasBgImage) bgMode = 2;
    else if (bg.mode === 'transparent') bgMode = 3;
    else bgMode = 0;
    if (bg.mode === 'image' && !this.hasBgImage) bgMode = 0;

    const preset = meshPreset(bg.preset);
    const colors = new Float32Array(12);
    preset.colors.forEach((hex, i) => { const [r, g, b] = hexToRgb01(hex); colors[i * 3] = r; colors[i * 3 + 1] = g; colors[i * 3 + 2] = b; });

    gl.uniform2f(loc(gl, p, 'uResolution'), layout.outW, layout.outH);
    gl.uniform4f(loc(gl, p, 'uSrcRect'), layout.rect.x, layout.rect.y, layout.rect.w, layout.rect.h);
    gl.uniform1f(loc(gl, p, 'uRadiusPx'), radiusPx);
    gl.uniform1f(loc(gl, p, 'uShadowOpacity'), project.style.frame.shadowOpacity);
    gl.uniform1f(loc(gl, p, 'uShadowScale'), refScale * Math.max(0.25, project.style.frame.shadowBlur));
    gl.uniform1f(loc(gl, p, 'uBorder'), project.style.frame.border ? 1 : 0);
    gl.uniform1i(loc(gl, p, 'uBgMode'), bgMode);
    gl.uniform3fv(loc(gl, p, 'uBgColors[0]'), colors);
    gl.uniform4f(loc(gl, p, 'uBlobA'), preset.blobA[0], preset.blobA[1], preset.blobA[2], preset.blobA[3]);
    gl.uniform4f(loc(gl, p, 'uBlobB'), preset.blobB[0], preset.blobB[1], preset.blobB[2], preset.blobB[3]);
    const solid = hexToRgb01(bg.solid);
    gl.uniform3f(loc(gl, p, 'uSolidColor'), solid[0], solid[1], solid[2]);
    gl.uniform1f(loc(gl, p, 'uBgImageAspect'), this.bgImageAspect);
    gl.uniform1f(loc(gl, p, 'uSrcAspect'), srcAspect);

    const cam = frame.camera;
    const shutter = clamp(project.camera.motionBlur, 0, 1);
    gl.uniform3f(loc(gl, p, 'uCam'), cam.cx, cam.cy, cam.scale);
    gl.uniform3f(loc(gl, p, 'uCamDelta'), (cam.cx - prevCamera.cx) * shutter, (cam.cy - prevCamera.cy) * shutter, (cam.scale - prevCamera.scale) * shutter);
    gl.uniform1f(loc(gl, p, 'uMotionBlurTaps'), 12);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(loc(gl, p, 'uSrc'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bgImageTex);
    gl.uniform1i(loc(gl, p, 'uBgImage'), 1);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.activeTexture(gl.TEXTURE0);
  }

  private drawSprite(
    tex: WebGLTexture,
    anchorX: number, anchorY: number, widthPx: number, heightPx: number,
    hotspotX: number, hotspotY: number, rotation: number, opacity: number,
    clip?: { rect: FrameLayout['rect']; radius: number },
  ): void {
    const gl = this.gl;
    const p = this.spriteProg;
    gl.useProgram(p.program);
    gl.bindVertexArray(this.quadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc(gl, p, 'uTex'), 0);
    gl.uniform2f(loc(gl, p, 'uViewport'), this.width, this.height);
    gl.uniform2f(loc(gl, p, 'uAnchorPos'), anchorX, anchorY);
    gl.uniform2f(loc(gl, p, 'uSize'), widthPx, heightPx);
    gl.uniform2f(loc(gl, p, 'uHotspot'), hotspotX, hotspotY);
    gl.uniform1f(loc(gl, p, 'uRotation'), rotation);
    gl.uniform1f(loc(gl, p, 'uOpacity'), opacity);
    if (clip) {
      gl.uniform1f(loc(gl, p, 'uClipEnable'), 1);
      gl.uniform4f(loc(gl, p, 'uClipRect'), clip.rect.x, clip.rect.y, clip.rect.w, clip.rect.h);
      gl.uniform1f(loc(gl, p, 'uClipRadius'), clip.radius);
    } else {
      gl.uniform1f(loc(gl, p, 'uClipEnable'), 0);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private drawRipple(centerX: number, centerY: number, halfPx: number, radius: number, opacity: number, fill: number, clip: { rect: FrameLayout['rect']; radius: number }): void {
    const gl = this.gl;
    const p = this.rippleProg;
    gl.useProgram(p.program);
    gl.bindVertexArray(this.quadVao);
    gl.uniform2f(loc(gl, p, 'uViewport'), this.width, this.height);
    gl.uniform2f(loc(gl, p, 'uAnchorPos'), centerX, centerY);
    gl.uniform2f(loc(gl, p, 'uSize'), halfPx * 2, halfPx * 2);
    gl.uniform2f(loc(gl, p, 'uHotspot'), 0.5, 0.5);
    gl.uniform1f(loc(gl, p, 'uRotation'), 0);
    gl.uniform1f(loc(gl, p, 'uRadius'), radius);
    gl.uniform1f(loc(gl, p, 'uOpacity'), opacity);
    gl.uniform3f(loc(gl, p, 'uColor'), 0.62, 0.80, 1.0);
    gl.uniform1f(loc(gl, p, 'uFill'), fill);
    // Ripple shader ignores clip; ripples are near the cursor and clipped by screen via a light opacity guard.
    void clip;
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private drawPip(project: CursorFlowProject, rawFrame: FrameState, layout: FrameLayout): void {
    const gl = this.gl;
    const p = this.pipProg;
    const wc = project.webcam;
    if (!wc.enabled) return;
    const refScale = layout.refScale;
    const zoomAmt = clamp(rawFrame.camera.zoomAmount, 0, 1);
    const shrink = wc.autoShrink ? 1 - 0.35 * zoomAmt : 1;
    const size = clamp(wc.size, 0.12, 0.35) * Math.min(layout.outW, layout.outH) * shrink;
    const aspect = wc.shape === 'circle' ? 1 : 4 / 3;
    const w = aspect >= 1 ? size : size * aspect;
    const h = size / aspect;
    const margin = Math.min(layout.outW, layout.outH) * 0.04;
    let x = margin, y = margin;
    if (wc.corner === 'tr') { x = layout.outW - margin - w; y = margin; }
    else if (wc.corner === 'bl') { x = margin; y = layout.outH - margin - h; }
    else if (wc.corner === 'br') { x = layout.outW - margin - w; y = layout.outH - margin - h; }
    const pad = Math.max(16 * refScale, size * 0.09);
    const radiusPx = wc.shape === 'circle' ? Math.min(w, h) * 0.5 : 18 * refScale * shrink;
    const tex = this.webcamActive ? this.webcamTex : this.placeholderTex;
    const texAspect = this.webcamActive ? this.webcamAspect : 4 / 3;

    gl.useProgram(p.program);
    gl.bindVertexArray(this.quadVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc(gl, p, 'uTex'), 0);
    gl.uniform2f(loc(gl, p, 'uViewport'), layout.outW, layout.outH);
    gl.uniform4f(loc(gl, p, 'uRect'), x, y, w, h);
    gl.uniform1f(loc(gl, p, 'uPad'), pad);
    gl.uniform1f(loc(gl, p, 'uRadiusPx'), radiusPx);
    gl.uniform1f(loc(gl, p, 'uBorderPx'), 1.6 * refScale);
    gl.uniform1f(loc(gl, p, 'uTexAspect'), texAspect);
    gl.uniform1f(loc(gl, p, 'uMirror'), wc.mirrored ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private getHudTexture(combo: string): { tex: WebGLTexture; w: number; h: number } | null {
    const cached = this.hudCache.get(combo);
    if (cached) return cached;
    const gl = this.gl;
    const parts = combo.split(/\s*\+\s*/).filter(Boolean);
    const keys = parts.length ? parts : [combo];
    const DPR = 2;
    const keyH = 34;
    const padX = 12;
    const minKeyW = 32;
    const plusW = 22;
    const gap = 7;
    const pillPad = 7;
    const shadowPad = 10;

    const measure = document.createElement('canvas').getContext('2d')!;
    const font = `600 ${18 * DPR}px "Segoe UI", Inter, sans-serif`;
    measure.font = font;
    const keyWidths = keys.map((k) => Math.max(minKeyW, Math.ceil(measure.measureText(k).width / DPR) + padX * 2));
    const contentW = keyWidths.reduce((a, b) => a + b, 0) + (keys.length - 1) * (plusW + gap);
    const pillW = contentW + pillPad * 2;
    const pillH = keyH + pillPad * 2;
    const canvasW = Math.ceil((pillW + shadowPad * 2) * DPR);
    const canvasH = Math.ceil((pillH + shadowPad * 2) * DPR);
    const c = document.createElement('canvas');
    c.width = canvasW; c.height = canvasH;
    const ctx = c.getContext('2d')!;
    ctx.scale(DPR, DPR);

    // Pill backdrop.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 5;
    roundRectPath(ctx, shadowPad, shadowPad, pillW, pillH, 17);
    ctx.fillStyle = 'rgba(12,14,19,0.84)';
    ctx.fill();
    ctx.restore();
    roundRectPath(ctx, shadowPad, shadowPad, pillW, pillH, 17);
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
    ctx.stroke();

    let cursorX = shadowPad + pillPad;
    const baseY = shadowPad + pillPad;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    keys.forEach((k, i) => {
      const w = keyWidths[i];
      // Keycap.
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
      roundRectPath(ctx, cursorX, baseY + 2, w, keyH - 2, 9);
      const kg = ctx.createLinearGradient(0, baseY, 0, baseY + keyH);
      kg.addColorStop(0, '#2B303B'); kg.addColorStop(1, '#1D212A');
      ctx.fillStyle = kg; ctx.fill();
      ctx.restore();
      roundRectPath(ctx, cursorX + 0.5, baseY + 2.5, w - 1, keyH - 3, 8.5);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(cursorX + 8, baseY + 5.5, w - 16, 1);
      ctx.fillStyle = '#F3F5F8';
      ctx.font = `600 18px "Segoe UI", Inter, sans-serif`;
      ctx.fillText(k, cursorX + w / 2, baseY + 2 + (keyH - 2) / 2 + 0.5);
      cursorX += w;
      if (i < keys.length - 1) {
        ctx.fillStyle = '#8D96A6';
        ctx.font = `500 17px "Segoe UI", Inter, sans-serif`;
        ctx.fillText('+', cursorX + gap + plusW / 2, baseY + 2 + (keyH - 2) / 2);
        cursorX += plusW + gap * 2;
      }
    });

    const tex = this.makeTextureFromCanvas(c);
    gl.bindTexture(gl.TEXTURE_2D, null);
    const entry = { tex, w: canvasW, h: canvasH };
    this.hudCache.set(combo, entry);
    if (this.hudCache.size > 48) {
      const firstKey = this.hudCache.keys().next().value as string | undefined;
      if (firstKey) { const old = this.hudCache.get(firstKey); if (old) gl.deleteTexture(old.tex); this.hudCache.delete(firstKey); }
    }
    return entry;
  }

  /** Renders one complete frame into the canvas. Call resize() beforehand. */
  renderFrame(args: RenderFrameArgs): void {
    const project = this.project;
    if (!project || this.width <= 1 || this.height <= 1) return;
    const gl = this.gl;
    const { frame, prevCamera } = args;
    if (args.source && args.sourceWidth > 0 && args.sourceHeight > 0) {
      gl.activeTexture(gl.TEXTURE0);
      if (this.uploadVideoTexture(this.srcTex, args.source, args.sourceWidth, args.sourceHeight, this.srcW, this.srcH)) {
        this.srcW = args.sourceWidth; this.srcH = args.sourceHeight;
      }
    }
    const srcAspect = (this.srcW > 0 && this.srcH > 0) ? this.srcW / this.srcH : project.source.width / Math.max(1, project.source.height);
    const layout = computeLayout(this.width, this.height, srcAspect, 1, project.style.frame.padding);
    // computeLayout treats srcAspect directly as width/height; pass stored aspect as "width" and 1 as "height".
    gl.viewport(0, 0, this.width, this.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0.03, 0.035, 0.045, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    this.drawFullscreenCompositor(project, args.sim, frame, prevCamera, layout, srcAspect);

    // Overlays: normal straight-alpha blending.
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const refScale = layout.refScale;
    const radiusPx = Math.min(project.style.frame.borderRadius * refScale, Math.min(layout.rect.w, layout.rect.h) * 0.5);
    const clip = { rect: layout.rect, radius: radiusPx };
    const cam: CameraTransform = frame.camera;
    const toOutput = (x: number, y: number) => ({
      x: layout.rect.x + ((x - cam.cx) * cam.scale + 0.5) * layout.rect.w,
      y: layout.rect.y + ((y - cam.cy) * cam.scale + 0.5) * layout.rect.h,
    });

    // Click ripples (under cursor).
    if (project.cursor.clickRipple) {
      const cursorSize = clamp(project.cursor.size, 1, 3);
      const halfPx = 58 * refScale * clamp(cursorSize * 0.85, 1, 1.9);
      for (const r of frame.ripples) {
        const p = toOutput(r.x, r.y);
        // Keep ripples visually inside the rounded screen frame.
        const margin = 4 * refScale;
        if (p.x < layout.rect.x + margin || p.x > layout.rect.x + layout.rect.w - margin || p.y < layout.rect.y + margin || p.y > layout.rect.y + layout.rect.h - margin) continue;
        this.drawRipple(p.x, p.y, halfPx, r.radius, r.alpha, 1 - r.progress, clip);
      }
    }

    // Vector cursor sprite.
    if (frame.cursor.alpha > 0.002) {
      const pack = project.cursor.pack;
      const shape: CursorShape = frame.cursor.shape;
      const tex = this.cursorTextures.get(`${pack}:${shape}`) || this.cursorTextures.get(`${pack}:arrow`);
      if (tex) {
        const p = toOutput(frame.cursor.x, frame.cursor.y);
        const hotspot = CURSOR_HOTSPOTS[shape] || CURSOR_HOTSPOTS.arrow;
        const sizePx = 38 * clamp(project.cursor.size, 1, 3) * refScale * frame.cursor.scale;
        const rot = (frame.cursor.tilt * Math.PI) / 180;
        this.drawSprite(tex, p.x, p.y, sizePx, sizePx, hotspot[0], hotspot[1], rot, frame.cursor.alpha, clip);
      }
    }

    // Webcam PiP.
    this.drawPip(project, frame, layout);

    // Keystroke HUD.
    if (frame.keystroke && project.keystrokeHud.enabled) {
      const hud = this.getHudTexture(frame.keystroke.combo);
      if (hud) {
        const hPx = 68 * refScale;
        const wPx = (hud.w / hud.h) * hPx;
        const edge = Math.max(30 * refScale, Math.min(layout.paddingPx * 0.5, 72 * refScale));
        const cy = project.keystrokeHud.position === 'top' ? edge : layout.outH - edge;
        const slide = (1 - easeOutCubic(clamp(frame.keystroke.age / 0.18, 0, 1))) * 10 * refScale;
        const y = project.keystrokeHud.position === 'top' ? cy - slide : cy + slide;
        this.drawSprite(hud.tex, layout.outW / 2, y, wPx, hPx, 0.5, 0.5, 0, frame.keystroke.alpha, undefined);
      }
    }

    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  /** Raw RGBA readback (bottom-up rows, as WebGL framebuffer order; FFmpeg applies vflip). */
  readPixelsRGBA(): Uint8Array {
    const gl = this.gl;
    const out = new Uint8Array(this.width * this.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  dispose(): void {
    const gl = this.gl;
    this.cursorTextures.forEach((t) => gl.deleteTexture(t));
    this.cursorTextures.clear();
    this.hudCache.forEach((h) => gl.deleteTexture(h.tex));
    this.hudCache.clear();
    [this.srcTex, this.bgImageTex, this.webcamTex, this.placeholderTex].forEach((t) => gl.deleteTexture(t));
    [this.compProg, this.spriteProg, this.rippleProg, this.pipProg].forEach((p) => gl.deleteProgram(p.program));
    gl.deleteVertexArray(this.fullVao);
    gl.deleteVertexArray(this.quadVao);
  }
}

export function rendererPlaceholderPresetCount(): number { return MESH_PRESETS.length; }
