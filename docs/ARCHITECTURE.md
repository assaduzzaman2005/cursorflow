# CursorFlow Architecture

## 1. Runtime Overview

```
┌──────────────────────────── Electron main (Node) ───────────────────────────┐
│  app lifecycle · WGC feature switch · custom cflow:// protocol               │
│  desktopCapturer listing · setDisplayMediaRequestHandler (video + loopback)  │
│  CursorTelemetry.exe supervisor (clock alignment, JSONL tee)                 │
│  .cflow filesystem I/O · FFmpeg export supervisor (encoder cache, progress)  │
└───────────────▲──────────────────────────────────────────────┬──────────────┘
                │ contextBridge (preload.cjs)                 │ WebCodecs fast path: IVF + chunk writes
                │                                             │ Fallback: MessagePort (RGBA frames + ack, §6)
┌───────────────┴──────────────────────────────────────────────▼──────────────┐
│                         Renderer (React 18 + TypeScript)                    │
│  Zustand store (project, history, selection, playback, recorder)             │
│  Capture controller ── MediaRecorder(screen/webcam) + WebAudio PCM WAV        │
│  Demo generator ── synthetic 6 s 1080p60 canvas → screen.webm + WAV + JSONL  │
│  Simulation (deterministic 240 Hz table)                                     │
│    spring.ts · cursorSmooth.ts · autoZoom.ts · camera.ts                     │
│  WebGL2 renderer (compositor.frag + sprite/ripple/pip/HUD passes)            │
│  UI: TopBar · RecorderBar · CanvasViewport · InspectorPanel · Timeline · Modal│
└──────────────────────────────────────────────────────────────────────────────┘
                                │ spawn stdio / stdin
┌───────────────────────────────▼──────────────────────────────────────────────┐
│ native/CursorTelemetry.exe (C# / Win32, built by inbox csc.exe)               │
│ bin/ffmpeg.exe + bin/ffprobe.exe (portable, auto-downloaded)                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

## 2. Process & IPC Protocol

### 2.1 Preload API (`window.cursorflow`)

| Channel | Direction | Purpose |
|---|---|---|
| `app:info` | invoke | versions, binary paths, cached encoder, GPU info |
| `capture:listSources` / `capture:configure` | invoke | `desktopCapturer.getSources({types:['screen','window']})` with thumbnails; chosen source id, loopback flag, target fps |
| `telemetry:start` | invoke | spawn `CursorTelemetry.exe`; args `--bounds l,t,w,h` or `--hwnd N --bounds …` |
| `telemetry:markMediaStart` | invoke | main computes `offset = Date.now() - telemetryStartedAt`; buffered lines are shifted and emitted |
| `telemetry:stop` | invoke | graceful kill, flush JSONL, returns `{eventCount, path}` |
| `telemetry:event` | main→renderer event | batched parsed events for live click/shape feedback |
| `recorder:toggle` | main→renderer event | global `Ctrl+Shift+R` |
| `project:create` | invoke | create `.cflow` directory, skeleton `project.json` |
| `project:load` / `project:saveAs` / `project:save` | invoke | read/write bundle; validates schema version; missing assets are reported without failing the open |
| `project:openDialog` | invoke | folder/dialog open |
| `project:writeAsset` / `project:importFile` | invoke | write `Uint8Array` asset into bundle (atomic temp+rename) / copy chosen file into bundle |
| `project:readAsset` | invoke | read bytes for audio-peak extraction |
| `demo:dir` / `export:dir` | invoke | sample project and default export directories under the data root |
| `dialog:saveFile` | invoke | native save dialog for Export / Save As |
| `encoder:probe` | invoke | real 1-second `testsrc` QSV probe with `libx264` fallback, cached in `config.json` |
| `export:start` / `export:end` / `export:cancel` | invoke | start the FFmpeg raw-frame fallback job and transfer the MessagePort; finalize/await exit code; kill the child tree and abort any WebCodecs job |
| `export:port` (port) | renderer↔main | fallback only: RGBA `ArrayBuffer` frame + per-frame ack backpressure (one frame in flight; structured clone on Electron 37, see §6) |
| `export:progress` | main→renderer | `{frames, total, fps, elapsed, eta, outputPath, stage}` |
| `export:prepareSource` | invoke | demux `screen.webm` (VP8/VP9) to a temp IVF once via FFmpeg `-c:v copy` and return its `cflow://` URL |
| `export:releaseTemp` | invoke | delete a temp `cursorflow-*` file created by export |
| `export:wcBegin` | invoke | open temp video-only MP4 + write handle for a WebCodecs job (QSV fault hook lives here) |
| `export:wcWrite` | invoke | positional chunk write (`{position, data}`) from `mp4-muxer` `StreamTarget` |
| `export:wcProgress` | event (renderer→main) | live progress counters for the WebCodecs path |
| `export:wcFinish` | invoke | flush muxer, run FFmpeg `-c:v copy` audio remux to final output, delete temp files |
| `export:wcAbort` | invoke | kill remux child, delete partial output + temp files |
| `shell:reveal` / `shell:open` | invoke | reveal export in folder / open finished file |

`ipcMain.handle` channels validate arguments; no remote content or Node integration is exposed to the renderer (`contextIsolation: true`, `nodeIntegration: false`). Production builds inject a strict `Content-Security-Policy` meta tag via the `productionCsp()` Vite plugin (`script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, media/connect limited to `self`, `cflow:`, `blob:` and `data:`). A React `ErrorBoundary` wraps the editor and logs caught renderer errors; its "Try again" action remounts the tree while preserving Zustand state.

### 2.1.1 Test & CI isolation hooks

- `CURSORFLOW_USER_DATA_DIR` redirects Electron `userData`/`sessionData` before the single-instance lock; `CURSORFLOW_DATA_DIR` redirects the `Projects/` and `Exports/` roots. Both are unset in normal use.
- `CURSORFLOW_QSV_FAULT=1` makes `export:wcBegin` fail with `QSV_FAULT` and invalidates the cached QSV probe, exercising the automatic single `libx264` retry (`npm run test:faults`).
- The renderer crash probe only activates when `sessionStorage['cursorflow.test.crashOnce'] === '1'` is set by the fault test, which then dispatches `cursorflow:test-crash`; it is inert in normal use.

### 2.2 Telemetry start handshake (target < 5 ms drift)

1. Main spawns `CursorTelemetry.exe` and records `telemetryStartedAt = Date.now()`; helper stamps lines from `Stopwatch.GetTimestamp()` (monotonic, ms).
2. Renderer starts `MediaRecorder` and immediately invokes `telemetry:markMediaStart`.
3. Main computes `Δ = Date.now() − telemetryStartedAt`; events recorded before media start are clamped to `t = 0` (`t' = max(0, t − Δ)`) and live events are shifted the same way, giving media-relative time. Coordinates are clamped to `[0,1]`. The helper's stdout is tee'd to `telemetry.jsonl` and streamed to the renderer in 45 ms batches.
4. MediaRecorder starts on the first encoded frame; practical alignment error is limited to the IPC round trip (~1–3 ms).

## 3. `.cflow` Project Bundle

```
MyDemo.cflow/
├── project.json          # schemaVersion 1: clips, zooms, style, physics, audio, webcam, keystrokes, assets
├── screen.webm           # raw cursorless screen capture (VP9/VP8)
├── telemetry.jsonl       # normalized cursor/click/key events in source seconds (capture converts helper ms → s)
├── webcam.webm           # optional raw webcam track (source time)
├── mic.wav               # optional 48 kHz mono PCM16
└── system.wav            # optional 48 kHz mono PCM16 (loopback)
```

`project.json` top-level fields: `schemaVersion`, `id`, `name`, `createdAt`, `source` (`{width,height,fps,duration}`), `assets`, `clips[]`, `zooms[]`, `cursor`, `camera`, `style.background`, `style.frame`, `motionBlur`, `audio`, `webcam`, `keystrokeHud`, `updatedAt`. Loading validates required fields and migrates/fills defaults; missing assets are reported without crashing.

Timeline model: clips are contiguous from `t = 0`; each clip `{id, asset, sourceIn, sourceOut, speed}` has timeline duration `(sourceOut − sourceIn) / speed`. Clip `i` starts at the sum of preceding durations. `sourceTime(t) = clip.sourceIn + (t − clipStart) · clip.speed`. Zoom segments remain in absolute timeline seconds; operations clamp them to `[0, totalDuration]`.

## 4. Deterministic Simulation & Frame-Sync Clock

- Fixed simulation step: `DT = 1/240 s`. `buildSimulation(project)` integrates once into typed arrays:
  - cursor position (spring smoothing), visibility alpha (idle fade), press scale (spring), velocity tilt;
  - camera `(cx, cy, scale)` springs, clamped center, deadzone/keyframe focus, active zoom weight;
  - for every tick: clip lookup, active key combo, click list.
- At render time `t`, `sampleSimulation(sim, t)` linearly interpolates tick `floor(t/DT)` and `floor(t/DT)+1`. Preview and export consume the same sampler, so a frame at time `t` is bit-identical regardless of playback frame rate. Motion-blur camera delta uses the requested output FPS: `Δcam = cam(t) − cam(t − 1/fps)`.
- Capture timestamps (video, telemetry, WAV) are relative to media start; audio is 48 kHz PCM; export runs at exact CFR with frame index `i → t = i / fps`.

## 5. WebGL2 Compositor

1. **Background** (`compositor.frag`): 4-color procedural mesh / solid / cover image / checkerboard, aspect-aware blobs, ordered dithering.
2. **Shadow**: analytical rounded-box SDF, two Gaussian-like layers behind the screen rect.
3. **Screen**: inner rect computed to preserve source aspect inside padded output; camera UV = `cam.xy + ((s − 0.5)/scale)`; 12-tap temporal accumulation between `cam(t − 1/fps)` and `cam(t)` scaled by `motionBlur`; rounded-mask antialiasing + 1 px inner glass border.
4. **Vector cursor**: original SVG rasterized at 192 px → cached WebGL textures per pack/shape; sprite positioned at camera-transformed coordinates, clipped to the rounded screen by SDF; rotation tilt around hotspot; press scale.
5. **Click ripples**: additive-style translucent ring quad (ease-out expansion, fade).
6. **Webcam PiP**: dedicated shader with rounded/circle SDF, cover-fit texture, border + drop shadow, corner anchor, smooth `0.65×` shrink driven by camera zoom amount.
7. **Keystroke HUD**: Canvas2D-composited keycaps cached per combo → WebGL sprite with fade/slide.

GPU memory is bounded: one fullscreen quad VAO, one unit-quad VAO, one video texture, optional background/PiP/audio-symbol textures, cached cursor textures, fixed HUD cache; no per-frame GPU object allocation. In export, a `VideoFrame` (WebCodecs fast path) or an `HTMLVideoElement` (fallback) is uploaded directly as the screen texture; no GPU object is allocated per frame. On the raw-frame fallback, pixels are read back with `gl.readPixels` (bottom-up) and uploaded unchanged; FFmpeg filter chains begin with `vflip`.

## 6. Export Pipeline

### 6.1 MP4 fast path (WebCodecs — default for `auto` / `h264_qsv`)

1. Renderer creates an offscreen canvas at target `W×H` and initializes `CursorFlowRenderer`, then calls `export:prepareSource`. Main runs `ffmpeg -map 0:v:0 -c:v copy -an -f ivf` once to demux `screen.webm` into a temp IVF (`cursorflow-src-<id>.ivf`, served over `cflow://`).
2. `src/engine/webcodecsPure.ts` parses IVF headers and VP8/VP9 keyframe flags; `src/engine/webcodecsSource.ts` (`SequentialVideoSource`) feeds bounded chunks to a WebCodecs `VideoDecoder` in decode order and returns the frame visible at each mapped `sourceTime`, handling frame hold and keyframe restarts. `src/engine/webcodecsPure.ts` picks the H.264 codec string (level from frame size/fps, e.g. `avc1.64002a` for 1080p60), bitrate from quality preset and a 2 s keyframe cadence.
3. `export:wcBegin` opens the temp video-only MP4 + write handle. For each frame: sample the simulation at `t = i/fps`, draw the WebGL2 compositor onto the export canvas (same shaders/preview), wrap the canvas in `new VideoFrame(canvas, { timestamp })` — **no `gl.readPixels`, no MessagePort frame transport** — and submit to `VideoEncoder` (`avc.format: 'avc'`, hardware preferred with software fallback, `latencyMode: 'quality'`). The encoder output is muxed by `mp4-muxer@5` (`StreamTarget`, chunked 8 MiB) and written positionally through `export:wcWrite`.
4. `export:wcFinish` flushes `VideoEncoder`, finalizes the temp MP4, then runs an FFmpeg `-c:v copy` remux that applies the audio graph and `+faststart`:
   ```
   ffmpeg -y -nostdin -hide_banner -loglevel error -i <temp-video>.mp4 \
     [-i system.wav] [-i mic.wav] -filter_complex "<audio graph>" \
     -map 0:v:0 -map "[aout]" -c:v copy -c:a aac -b:a 192k -ar 48000 \
     -movflags +faststart -t 6.0 out.mp4
   ```
   Temp video + IVF are deleted afterwards.
5. Cancellation (`export:cancel`) aborts the WebCodecs job, kills any remux child tree, and deletes temp + partial output files. If the WebCodecs source/encoder is unavailable (non-VP8/VP9 recording, missing API, unsupported codec config, decoder init failure), `runWebCodecsMp4Export` returns `null` and the pipeline falls back to §6.2. A mid-export encoder failure or injected `CURSORFLOW_QSV_FAULT=1` fault marks QSV unusable and triggers the single `libx264` retry (which runs on the fallback path).

### 6.2 FFmpeg raw-frame fallback (WebM, GIF, explicit `libx264`, QSV retry)

1. Renderer opens `screen.webm` (+ optional `webcam.webm`) in hidden `<video>` elements and awaits cursor atlas preparation.
2. IPC `export:start` spawns FFmpeg with `-nostdin`, raw RGBA `pipe:0`, audio inputs, filter graph, selected encoder.
3. For each frame: seek source video to mapped `sourceTime`, render identical simulation state + camera delta, `readPixels` into `Uint8Array`, send the RGBA `ArrayBuffer` over the preload-bridged MessagePort; main writes to stdin and acks on drain (backpressure = 1 frame in flight). Note: Electron 37 drops renderer→main MessagePort messages that carry a transfer list (`event.data === null`), so frames are sent as structured clones instead of zero-copy transfers (same ack protocol, ~8 MB copy per 1080p frame).
4. MP4/WebM stream directly; GIF writes a temporary raw RGBA precache (scaled to GIF width), then runs two passes (`palettegen`, `paletteuse`) and deletes the temp files.
5. Main logs once per second and emits live telemetry to the modal. On failure/exit≠0 with QSV, main marks QSV unusable, clears cache, and the renderer automatically retries once with `libx264`. On completion the config cache is updated with the winning encoder.
6. Cancellation is symmetric on both paths. While the FFmpeg loop runs, an `AbortSignal` listener calls `exportCancel()` immediately (so a pending backpressure ack rejects instead of stalling); `export:cancel` marks the job cancelled, kills the FFmpeg child and its process tree on Windows, destroys streams, and unlinks the temp raw/palette files and any partial output. The WebCodecs path cancels the encoder, closes and deletes the temp video MP4, and removes any partial output. `npm run test:faults` asserts no orphan `ffmpeg.exe`/`CursorTelemetry.exe` processes, no temp files and no output remain after cancelling both paths at ~30 %.

Encoder command skeleton (fallback MP4/QSV):

```
ffmpeg -y -nostdin -hide_banner -loglevel error \
  -f rawvideo -pix_fmt rgba -s 1920x1080 -r 60 -i pipe:0 \
  [-i system.wav] [-i mic.wav] \
  -filter_complex "[0:v]vflip,format=nv12[v];<audio graph>" \
  -map "[v]" -map "[aout]" -c:v h264_qsv -global_quality 20 -preset veryfast \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -movflags +faststart -t 6.0 out.mp4
```

`libx264` uses `format=yuv420p -c:v libx264 -crf 18 -preset veryfast`. WebM uses `libvpx-vp9 -b:v 0 -crf 30 -deadline good -cpu-used 4 -row-mt 1` with `libopus` audio (`-b:a 160k -ar 48000`) because WebM does not permit AAC. GIF pass 2 uses `paletteuse=dither=sierra2_4a:diff_mode=rectangle`.

## 7. Windows 11 Constraints & Setup

- Zero admin rights, zero Rust/Cargo, zero Visual Studio Build Tools. Dependencies are Node.js + inbox `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` + portable FFmpeg.
- `scripts/ensure_ffmpeg.mjs` checks `bin/ffmpeg.exe`/`bin/ffprobe.exe`, can copy an existing local installation or auto-download a portable Gyan.dev release with `ffmpeg-static`-style extraction (zip), printing live progress.
- `scripts/compile_telemetry.mjs` compiles `native/CursorTelemetry.cs` with `/platform:x64 /optimize+` into `native/CursorTelemetry.exe`.
- `run_cursorflow.bat` runs setup, builds if needed, and launches Electron. `scripts/setup_windows.bat` performs the one-time check/compile/download.
- Linux dev mirrors the same Node/Electron scripts; FFmpeg comes from the distribution or portable build; telemetry helper is replaced by a renderer-side fallback unless a platform helper is present (documented limitation; capture path is OS-agnostic through Electron).

## 8. Verification Plan

| Gate | Command | Pass condition |
|---|---|---|
| Sprint 1 | `npm run build`; `bin/ffmpeg.exe -version`; `native/CursorTelemetry.exe --self-test` | Zero TS/Vite errors, binaries executable |
| Sprint 2 | `scripts/sprint2_gate.mjs` (Electron `--capture-test`) + Vitest demo bundle test | Real 2 s WGC capture yields webm; ffprobe video frames > 0; telemetry JSONL valid with coords ∈ [0,1]; demo `.cflow` loads |
| Sprint 3 | `npm test`; `npm run build` | Spring convergence/determinism, auto-zoom clustering/clamping, store split/trim/undo-redo tests pass |
| Sprint 4 | `npm run smoke` → `test_export.mp4`; `bin/ffprobe.exe` | H.264, 1920×1080, 60 fps, ~6.0 s, non-zero size; progress logs present; QSV probe cached |
| Formats | `npm run smoke:formats` | 1280×720@30 MP4/libx264, WebM/VP9+Opus and GIF 2-pass encode; ffprobe verified |
| UI E2E | `npm run test:e2e` | Playwright drives production Electron: canvas pixel changes for inspector/timeline controls, zero overflow at 1280×720 and 1920×1080, UI MP4 export, screenshots, zero pageerror/console.error |
| Fault injection | `npm run test:faults` | Forced QSV failure → automatic `libx264` retry (ffprobe valid); cancel mid-export on both paths leaves no orphan processes/temp files/partial output; corrupt/edge-case projects and ErrorBoundary recovery pass |
| Packaging | `npm run dist:win` (or `dist:linux`) | NSIS + portable `.exe` (or AppImage + deb) built with bundled `extraResources` binaries and original icon |

## 9. Packaging & Releases

- `electron-builder.yml` packages `dist/` (renderer), `dist-electron/` (`main.cjs` + `preload.cjs`) and `package.json` into `app.asar`. Both `files` and the explicit `!node_modules/**/*` exclusion keep production dependencies out of the asar because esbuild bundles the main/preload code and Vite bundles the renderer — the shipped `app.asar` is about 1.2 MB instead of ~31 MB and contains only `dist/`, `dist-electron/` and `package.json`.
- `extraResources` copies `bin/ffmpeg(.exe)`, `bin/ffprobe(.exe)` and (Windows) `native/CursorTelemetry.exe` to `resources/bin` and `resources/native`. `findBinary()` in `electron/main.ts` checks `<appPath>/<rel>`, then `process.resourcesPath/<rel>`, then `<__dirname>/../<rel>`, so the same code resolves binaries in development and in installed/portable builds.
- Windows targets: NSIS installer (`CursorFlow-Setup-${version}.exe`) and single-file portable (`CursorFlow-Portable-${version}.exe`), x64. Linux targets: AppImage and deb, x64.
- `build/icon.svg` is the original vector icon; `build/icon.png` (512 px) and `build/icon.ico` (16–256 px) are generated with `npm run build:icon` using the installed Electron runtime as an offscreen SVG rasterizer. The generated files are committed so CI does not need a display server.
- `.github/workflows/ci.yml` runs `npm ci`, the hygiene audit, Vitest and the production build on `windows-latest` and `ubuntu-latest`. `.github/workflows/release.yml` runs on `v*.*.*` tags, builds the Windows installers on `windows-latest` and AppImage + deb on `ubuntu-latest`, attaches the artifacts to a GitHub Release with generated release notes, and uploads a `SHA256SUMS.txt` checksum file. Builds are unsigned. `scripts/smoke_packaged.mjs` (`npm run smoke:packaged`) launches the built `release/win-unpacked` (or `linux-unpacked`) executable in an isolated data root, asserts the asar contains no `node_modules`, checks bundled binary resolution, renders the Sample Demo, exports an MP4 through the UI and validates it with the bundled ffprobe.
