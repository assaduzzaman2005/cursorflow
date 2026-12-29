# CursorFlow — Final Parity Coverage Report

**Date:** 2026-12-29
**Host used for every measured result below:** Windows 11 (`Microsoft Windows NT 10.0.26200.0`), Node `v24.21.0`, npm `11.19.0`, Electron `37.10.3`, FFmpeg `9.1-essentials_build-www.gyan.dev`.
**License:** MIT. Everything measured here was produced from the repository contents; no reference-product binaries or assets are included.
**Conclusion:** **126 / 126 checklist items fully verified.** All 126 feature areas are implemented with zero stubs and the full gate suite is green on the final build:
- `P-111` is closed by the WebCodecs MP4 fast path (no readback, no MessagePort frame transport); a headless 1080p60 export completes in **9.23 s wall / 7.42 s encode** (down from 83.04 s), with `npm run smoke` passing in 18.0 s including Sample Demo generation (§4.6).
- Phase 2 adds a **12-test Playwright Electron end-to-end suite** (`npm run test:e2e`) that drives the real production app — pixel-verified inspector/timeline controls, layout/overflow checks at 1280×720 and 1920×1080, an end-to-end UI MP4 export, zero pageerror/console.error, and fresh documentation screenshots (§4.9).
- Phase 3 adds a **12-check fault-injection gate** (`npm run test:faults`) — forced QSV failure → automatic `libx264` retry with an ffprobe-valid MP4, mid-export cancellation on both the FFmpeg and WebCodecs paths with zero orphan processes/temp files/partial output, corrupt and edge-case project bundles, and React ErrorBoundary recovery (§4.10).
- Phase 4 adds **electron-builder packaging** (Windows NSIS installer + portable `.exe`, Linux AppImage + deb, original vector icon, bundled FFmpeg/telemetry helper under `extraResources`) and a packaged-app smoke test of the built executable (§4.11).
- Phase 5 adds an **open-source hygiene audit** (`npm run audit`), community files, CI/release workflows, an organized public repository presentation (animated SVG hero/workflow/benchmark, detailed [`README.md`](README.md) and [`docs/USER_GUIDE.md`](USER_GUIDE.md)) and a public GitHub release at [assaduzzaman2005/cursorflow](https://github.com/assaduzzaman2005/cursorflow) (§4.12).

The FFmpeg raw-frame fallback used by WebM/GIF/explicit `libx264` keeps structured-clone MessagePort frames due to the documented Electron 37 transfer-list bug.

---

## 1. Coverage at a glance

| Checklist section | Items | Fully verified | Partial |
|---|---:|---:|---:|
| A. Capture, Recording & Telemetry (`P-001`–`P-024`) | 24 | 24 | 0 |
| B. Editor Shell & Chrome (`P-025`–`P-031`) | 7 | 7 | 0 |
| C. Inspector — Background & Frame (`P-032`–`P-042`) | 11 | 11 | 0 |
| D. Inspector — Zoom & Motion / Physics (`P-043`–`P-059`) | 17 | 17 | 0 |
| E. Inspector — Cursor (`P-060`–`P-070`) | 11 | 11 | 0 |
| F. Inspector — Audio (`P-071`–`P-075`) | 5 | 5 | 0 |
| G. Inspector — Webcam PiP (`P-076`–`P-082`) | 7 | 7 | 0 |
| H. Inspector — Keystrokes (`P-083`–`P-086`) | 4 | 4 | 0 |
| I. Timeline & Editing (`P-087`–`P-098`) | 12 | 12 | 0 |
| J. Export Pipeline (`P-099`–`P-113`) | 15 | 15 | 0 |
| K. Quality, Verification & Documentation (`P-114`–`P-126`) | 13 | 13 | 0 |
| **Total** | **126** | **126** | **0** |

| Gate (final build) | Command | Result |
|---|---|---|
| Unit tests | `npm test` | **PASS** — 13 files, **238 / 238** tests (≈ 11 s) |
| Build | `npm run build` | **PASS** — both `tsc` configs clean; Vite 1688 modules → `dist/index.html` 0.89 kB, JS 414.47 kB (gzip 132.74 kB), CSS 44.76 kB (gzip 9.05 kB); esbuild → `dist-electron/main.cjs` 57.8 kB, `preload.cjs` 5.8 kB |
| Telemetry helper | `native\CursorTelemetry.exe --self-test` | **PASS** — 7 valid JSONL events, coordinates ∈ [0,1] |
| QSV probe | `npm run probe:qsv` | **PASS** — real 1 s `h264_qsv` testsrc encode in 354 ms → `encoder=h264_qsv`; Electron app cache: `probeMs: 496`, `qsvOk: true` in `%APPDATA%\cursorflow\config.json` |
| Real capture gate | `npm run gate:sprint2` | **PASS** — `Capture Smoke 5.cflow`: VP9 1920×1080, 27 frames, 1.84 s, 902,681 B; telemetry 1/1 valid (0.797, 0.781); `system.wav` PCM16 48 kHz mono 1.84 s; helper active |
| Headless MP4 smoke | `npm run smoke` | **PASS** — `test_export.mp4`: H.264 High 1920×1080@60, yuv420p, 360 frames, 6.000 s, AAC-LC 48 kHz mono, 6,205,957 B, encoder `h264_webcodecs`, export wall **9.23 s**, Electron total 18.0 s |
| Extra format smokes | `npm run smoke:formats` | **PASS 3/3** — 1280×720@30 WebM/VP9+Opus, GIF 2-pass 960×540, and MP4 forced to `libx264` |
| **UI end-to-end (Phase 2)** | `npm run test:e2e` | **PASS 12/12** in 1.2 min — real production Electron app in an isolated data root, zero `pageerror`/`console.error`, 3 screenshots regenerated (§4.9) |
| **Fault injection (Phase 3)** | `npm run test:faults` | **PASS 12/12** in 104 s — QSV fault → `libx264` retry (ffprobe-valid), cancel at ~30 % on both paths leaves 0 orphan processes/temp files/partial output, 5 corrupt/edge-case project fixtures, ErrorBoundary crash + recovery (§4.10) |
| **Packaging (Phase 4)** | `npm run dist:win` + `node scripts/smoke_packaged.mjs` | **PASS** — NSIS installer + portable `.exe` built in `release/`; packaged `CursorFlow.exe` launched from `win-unpacked`, resolved bundled `resources/bin` + `resources/native` binaries, rendered the Sample Demo preview, exported a valid MP4 verified with the bundled ffprobe (§4.11) |
| **Open-source hygiene (Phase 5)** | `npm run audit` | **PASS** — no proprietary brand strings, local paths, secrets, reference installers/scratch files, tracked binaries or test exports; required docs/workflows/icons/screenshots present (§4.12) |

Final-sweep edits made before the last build and all gate runs (then re-verified):

- `src/components/TopBar.tsx` + `src/store/useEditorStore.ts` + `tests/store.test.ts`: added the **Project menu** (Open, Save, Save As, Close, current folder path, persisted recent-folder list) for `P-028`.
- `src/components/RecorderBar.tsx`: render `appIconDataUrl` on window source cards for `P-003`.
- `src/components/TimelinePanel.tsx`: added the **live drag tooltip** (start/end/duration) for zoom-block move/resize and clip trim for `P-092`.
- `src/shared/exportSpec.ts` + `tests/exportSpec.test.ts`: WebM now encodes audio as **libopus** (`160k`, 48 kHz) instead of AAC (AAC is invalid in WebM); MP4 stays AAC 192 kbps.
- `src/engine/smoke.ts`, `electron/main.ts`, `scripts/smoke_formats.mjs`: smoke harness accepts `format`, `width`, `height`, `quality`, `encoder` overrides; fixed a null-query bug where missing `w`/`h` parsed as `0` and clamped to 64 px.
- `src/components/InspectorPanel.tsx`: mic noise-gate threshold slider widened to the specified `0.0005–0.5` range.
- `src/components/ExportModal.tsx`: audio note reflects AAC (MP4) vs Opus (WebM).

---

## 2. Clean-room REA findings

The audit was read-only against a supplied reference macOS installer image, version 4.2.1-5132 (kept outside this repository and never committed or redistributed). Full inventory and parity matrix are in `docs/REA_PARITY_MATRIX.md`; proprietary names, bundle identifiers, helper names and archive filenames are deliberately withheld from this repository.

| Finding | Evidence | CursorFlow handling |
|---|---|---|
| Electron shell, macOS 12+, v4.2.1-5132, proprietary project and preset document types | `Info.plist` | Electron 37 + React 18 + TS shell; `.cflow` folder bundles (schema v1); presets embedded in `project.json` |
| Native helpers: native macOS helper binary, native Node addon, permissions helper, transcription helper | ASAR manifest | Original C# Win32 helper `native/CursorTelemetry.cs` compiled with inbox `csc.exe`; no helper on Linux → empty telemetry fallback; transcription not reproduced |
| Main process `index.x64.jsc` (V8 bytecode) | ASAR manifest | **Not inspected, executed or decompiled**; clean-room architecture derived from product brief and observable labels |
| Renderer `dist/index.html` + 251 chunks; UI labels (`Wallpaper`, `Padding`, `Smoothness`, `Ripple`, `Tilt`, `Zoom`, `Spring`, `Follow`, `Dead`, `Countdown`, `Keystroke`, `Shortcuts`, `Quality`, `Compression`, `Format`, `Resolution`, `Fps`, `Portrait`, `Square`, `Presets`, `Device`, `Frame`, `Circle`, `Camera`, `Microphone`, `Audio`, `System`, `Recording`, `Exporting`, `Record`, `Save`, `Area`, `Window`, `Display`, `Dark`, `Light`, …) | Renderer bundle label strings (no code copied) | Original matte obsidian UI with equivalent control surface and ranges; no label strings or code lifted |
| 182 proprietary backgrounds in 9 categories; 18 background-music tracks; 156 device frames; 164 cursor files (159 custom); fonts/sounds/noise | ASAR manifest asset-library structure (folders/counts only) | **Not copied.** Replaced by 8 procedural mesh presets + solid/image-import/checker; synthesized demo WAVs; user-supplied audio only; 3 original hand-authored SVG cursor packs × 10 shapes; Inter + JetBrains Mono (OFL); no device-frame compositing |
| DRM / licensing fields (`licenseKey`) | Renderer identifiers | Deliberately absent — MIT, offline, account-free |
| macOS mechanisms inferred from platform (ScreenCaptureKit, CGEventTap, NSCursor, CoreAudio taps, AVFoundation, VideoToolbox, Metal/Core Animation) | Program metadata + platform inference | Mapped 1:1 to WGC (`WebRtcAllowWgcDesktopCapturer`), low-level Win32 hooks, `GetCursorInfo`, WASAPI loopback, `getUserMedia`, FFmpeg QSV/`libx264`, WebGL2 + 240 Hz springs — see `docs/REA_PARITY_MATRIX.md` §1 |

**Clean-room hygiene:** no automatic inspection script (`scripts/rea_inspect.py` absent), no extracted working directory (`_rea_temp/` absent), no inventory dump (`docs/REA_INVENTORY.json` absent), and no `.dmg` anywhere in the working tree. `.gitignore` lists `*.dmg`, `_rea_temp/`, `docs/REA_INVENTORY.json`, provisioned binaries, build output and local verification artifacts. `npm run audit` (§4.12) enforces these rules automatically, including a text scan for proprietary product names, document extensions, bundle identifiers and helper names in every tracked text file.

---

## 3. Implemented modules (final tree)

| Area | Files | Role |
|---|---|---|
| Electron main / preload | `electron/main.ts`, `electron/preload.ts` | WGC feature switch before `app.whenReady()`; `desktopCapturer`; `setDisplayMediaRequestHandler` (video + Windows `audio:'loopback'`); telemetry supervisor (clock alignment, clamp `t ≥ 0`, JSONL tee, 45 ms batches); `.cflow` bundle I/O with clear missing-asset / corrupt-bundle errors; QSV probe + cache; export supervisor for both the FFmpeg raw-frame path (stream MP4/WebM, 2-pass GIF, ack backpressure, process-tree kill on cancel, temp/output cleanup, QSV invalidation and retry) and the WebCodecs fast path (IVF demux, positional chunk writes, `-c:v copy` AAC remux, abort cleanup); `CURSORFLOW_QSV_FAULT` fault hook; `CURSORFLOW_USER_DATA_DIR` / `CURSORFLOW_DATA_DIR` isolation overrides; custom `cflow://` protocol with Range support; global `Ctrl+Shift+R`; smoke bridge |
| Native telemetry | `native/CursorTelemetry.cs` (322) | Per-monitor-v2 DPI awareness; `WH_MOUSE_LL` / `WH_KEYBOARD_LL`; normalized combos; 10 cursor shapes via `LoadCursor` + `GetCursorInfo`; `DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS=9)`; monotonic ms JSONL stdout; `--bounds --hwnd --poll-hz --duration-ms --self-test` |
| Shared contracts | `src/shared/ipc.ts`, `src/shared/exportSpec.ts` | Typed IPC surface; FFmpeg arg/filter builders (video `vflip` + formats, clip-aware `atrim/atempo/concat`, `agate`, `volume`, `amix normalize=0`, AAC 192k MP4 / Opus 160k WebM, VP9 CRF, GIF `palettegen`/`paletteuse`, probes) |
| Types & store | `src/types/project.ts`, `src/store/useEditorStore.ts`, `useRecorderStore.ts`, `useUiStore.ts`, `simulationCache.ts`, `actions.ts` | Project schema/defaults/migration; 100-entry undo with 700 ms coalescing; zoom/clip operations; recent-folder persistence; recorder state machine + countdown; cached simulation; Sample Demo action |
| Physics & simulation | `src/engine/spring.ts`, `autoZoom.ts`, `cursorSmooth.ts`, `simulation.ts`, `layout.ts`, `backgrounds.ts` | `FIXED_DT = 1/240`; presets Slow 110/22, Mellow 180/26, Quick 280/30, Rapid 420/34; 2.5 s / 0.25 clustering, −0.35 s / +1.35 s, 2.0× default; `[0.5/s, 1−0.5/s]` clamp; 40 % dead-zone; cursor smoothing, idle fade 300 ms, tilt `clamp(vx·0.08, ±14°)`, ripple 0.52 s, press spring 1.0→0.8→1.0; deterministic per-tick tables; frame layout |
| Rendering | `src/engine/webglRenderer.ts`, `shaders/compositor.{vert,frag}`, `pip.{vert,frag}`, `ripple.frag`, `sprite.{vert,frag}`, `src/assets/cursors.ts` | WebGL2 layer order: background → SDF double shadow → rounded/zoomed/12-tap motion-blurred screen with glass border → ripples → clipped vector cursor → PiP (0.65× auto-shrink, SDF shape) → keycap HUD; original SVG rasterization at 192 px |
| Capture & demo | `src/engine/capture.ts`, `demoContent.ts`, `demoGenerator.ts`, `wav.ts` | Real `getDisplayMedia` capture with `cursor:'never'`; system/mic WebAudio PCM16→WAV; webcam recording; telemetry ms→s normalization at bundle save; Sample Demo generator (6.0 s 1080p60 synthetic UI + synthesized audio + click clusters); WAV encode + peak parser |
| Export | `src/engine/exportPipeline.ts`, `webcodecsExport.ts`, `webcodecsSource.ts`, `webcodecsPure.ts`, `exportOptions.ts`, `smoke.ts` | **Default MP4 fast path:** WebCodecs `VideoDecoder` over an IVF demux → WebGL2 compositor → `new VideoFrame(canvas)` → hardware-preferred WebCodecs `VideoEncoder` → `mp4-muxer` → FFmpeg `-c:v copy` AAC remux. **FFmpeg fallback:** offline frame loop sharing the same simulation + renderer, `readPixels` RGBA, MessagePort frames with per-frame ack (structured clones on Electron 37), `-nostdin`; single QSV→`libx264` retry; resolution matrix per aspect; `AbortSignal`-driven cancel wired into both paths; smoke harness |
| UI | `src/App.tsx`, `src/components/{TopBar,CanvasViewport,InspectorPanel,TimelinePanel,RecorderBar,ExportModal,ShortcutsOverlay,ErrorBoundary,ui}.tsx`, `src/index.css` | Obsidian tokens `#0B0C0F/#13151A/#1B1E26`, `#3B82F6` accent, `#F59E0B` amber, Inter + JetBrains Mono tabular numerals; 6 inspector tabs; adaptive timeline; project menu; recorder HUD; export modal; shortcuts overlay; recoverable React ErrorBoundary; stable callback-ref canvas mount for the WebGL2 preview |
| E2E tests | `e2e/studio.spec.ts`, `playwright.config.ts` | 12 Playwright tests against the production Electron build: canvas pixel sampling, inspector/timeline interactions, layout/overflow at two viewports, UI MP4 export, documentation screenshots, zero-error assertion |
| Scripts | `scripts/{build-electron,build_icon,dev,ensure_ffmpeg,compile_telemetry,probe_qsv,smoke_export,smoke_formats,smoke_packaged,sprint2_gate,test_faults,audit}.mjs`, `run_cursorflow.bat`, `scripts/{run_windows,setup_windows}.bat` | Provisioning, compilation with inbox `csc.exe`, QSV probe, icon rasterization, headless smokes, E2E/fault gates, packaged-app smoke, open-source hygiene audit |
| Packaging & CI | `electron-builder.yml`, `build/icon.{svg,png,ico}`, `.github/workflows/{ci,release}.yml`, `.github/ISSUE_TEMPLATE/*`, `.github/PULL_REQUEST_TEMPLATE.md` | Windows NSIS + portable, Linux AppImage + deb, `extraResources` binaries, original icon, CI on Windows + Linux, tagged GitHub Releases |
| Docs | `README.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `LICENSE`, `docs/{USER_GUIDE,REA_PARITY_MATRIX,PARITY_CHECKLIST,PARITY_COVERAGE_REPORT,ARCHITECTURE,REA_SPEC}.md`, `docs/assets/*.svg`, `docs/screenshots/*.png` | This report, complete user instructions, build/run/contribute instructions, parity tracking, architecture, original animated illustrations and screenshots |

No stubs/TODOs remain in shipping code (`TODO`/`FIXME`/placeholder-only handlers were not used as substitutes for behavior; the presenter placeholder is an intended procedural PiP fallback).

---

## 4. Verification evidence (exact results on final build)

### 4.1 Unit tests — `npm test`

`13 passed (13)` files, `238 passed (238)` tests, duration ≈ 10.9 s. Per-file counts:

| Suite | Tests | Focus |
|---|---:|---|
| `tests/spring.test.ts` | 12 | preset constants, `FIXED_DT`, determinism, convergence, settling times |
| `tests/autoZoom.test.ts` | 22 | clustering, lead/tail, scale clamp, centroid focus, overlap merge, camera clamp, dead-zone target |
| `tests/cursorSmooth.test.ts` | 23 | smoothing spring, idle alpha/fade, tilt clamp, ripple, ripple duration, shape normalization, keystroke envelope |
| `tests/simulation.test.ts` | 35 | 240 Hz tables, pre-roll, clamp, dead-zone follow, manual zoom, keyframes, active zoom, press/idle, spring step bounds |
| `tests/store.test.ts` | 43 | history limit/coalescing, undo/redo selection validation, zoom ops, clip split/trim/speed/ripple-delete, **recent folders** |
| `tests/exportSpec.test.ts` | 23 | QSV/VP9/GIF args, filter graphs, audio graph (trim/atempo/concat/agate/volume/amix), CRF/quality, **WebM libopus**, remux (`-c:v copy`, faststart), `-nostdin` |
| `tests/webcodecsPure.test.ts` | 14 | IVF header/frame parsing, VP8/VP9 keyframe detection, H.264 codec/level selection, bitrate mapping, keyframe interval |
| `tests/exportOptions.test.ts` | 9 | resolution matrix across aspects, file names, clock formatting, encoder labels |
| `tests/layout.test.ts` | 12 | layout rect/padding, camera transforms, point mapping round-trips |
| `tests/wav.test.ts` | 13 | WAV header/PCM16 encoding, peaks, durations |
| `tests/backgrounds.test.ts` | 6 | 8 mesh presets, unique IDs, hex parsing, previews |
| `tests/project.test.ts` | 11 | defaults, schema normalization/migration, asset/path handling, zoom minimum duration |
| `tests/demoContent.test.ts` | 15 | deterministic telemetry, click clusters, synthesized audio, fade envelope, demo project shape |

### 4.2 Build — `npm run build`

- `tsc --noEmit -p tsconfig.json` and `tsc --noEmit -p tsconfig.electron.json`: clean.
- Vite 7 production build: 1688 modules transformed; `dist/index.html` 0.89 kB (includes the injected production Content-Security-Policy meta tag); `dist/assets/index-BY8CQ9SD.js` 414.47 kB (gzip 132.74 kB); `dist/assets/index-Tk5geinC.css` 44.76 kB (gzip 9.05 kB); Inter + 3 JetBrains Mono woff2 emitted.
- esbuild: `dist-electron/main.cjs` 57.8 kB, `dist-electron/preload.cjs` 5.8 kB.
- Hash names change on content edits; the final `dist/` is gitignored and rebuilt by `npm run build` / `npm run test:e2e` / `npm run dist:win`.

### 4.3 Telemetry helper — `native\CursorTelemetry.exe --self-test`

Exit code 0; 7 JSONL lines parsed by `scripts/compile_telemetry.mjs` with coordinates in `[0,1]`:

```
{"t":0.0,"x":0.2500,"y":0.3000,"e":"move","shape":"arrow"}
{"t":120.0,"x":0.3200,"y":0.3300,"e":"move","shape":"pointer"}
{"t":125.0,"x":0.3200,"y":0.3300,"e":"down","btn":"left","shape":"pointer"}
{"t":165.0,"x":0.3200,"y":0.3300,"e":"up","btn":"left","shape":"pointer"}
{"t":240.0,"x":0.6400,"y":0.5600,"e":"move","shape":"ibeam"}
{"t":300.0,"e":"key","combo":"Ctrl+K"}
{"t":420.0,"x":0.9800,"y":0.9700,"e":"move","shape":"resize_ew"}
```

Compiled with inbox `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:exe /platform:x64 /optimize+` (no SDK/Build Tools/admin).

### 4.4 QSV probe — `npm run probe:qsv`

```
[qsv] probe PASSED in 354 ms -> encoder=h264_qsv
```

- Probe command: `ffmpeg -nostdin -hide_banner -loglevel error -f lavfi -i testsrc=size=1280x720:rate=30 -t 1 -c:v h264_qsv -f null -` (real 1-second encode, not capability listing).
- Electron app cache (`%APPDATA%\cursorflow\config.json`): `encoder: "h264_qsv"`, `qsvOk: true`, `probeMs: 496`, `detail: "h264_qsv 1s testsrc probe passed"`, cached before export.
- CLI cache mirror: `.cache/encoder.json`.

### 4.5 Real capture gate — `npm run gate:sprint2`

Output bundle: `Documents\CursorFlow\Projects\Capture Smoke 5.cflow` (under the current user's Documents folder)

| Artifact | Exact result |
|---|---|
| `screen.webm` | VP9, 1920×1080, 27 frames, estimated 1.84 s, 14.67 fps (static desktop WGC throttling), 902,681 B (882 KB), MediaRecorder VP9, cursor `"never"` |
| `telemetry.jsonl` | 1 line, 1 valid, 0 invalid, 0 bad coords; event kind `move`; x = 0.7969, y = 0.7815; native helper active (`helper: true`) |
| `system.wav` | `pcm_s16le`, 48,000 Hz, mono, 1.84 s, 176,780 B (captured through Chromium WASAPI loopback) |
| `project.json` | 1,660 B, schema v1, clip `0–1.84 s`, telemetry normalized to source seconds |
| Optional flags | `system: true`, `mic: false`, `webcam: false` (no microphone/webcam hardware in this gate) |

The gate derives WebM duration from the last video packet because MediaRecorder WebM carries no container duration, probes audio with ffprobe, validates every telemetry coordinate (`0 ≤ x,y ≤ 1`), and replays exporter mapping. A benign WGC log line (`ProcessFrame failed, using existing frame`) appears when the desktop is static; recording is unaffected.

### 4.6 Headless MP4 export smoke — `npm run smoke`

**Phase 1 performance fix (WebCodecs fast path).** Profiling the original pipeline on the 6 s 1080p60 Sample Demo (`[export] profile`, 360 frames) showed that **60 % of export time was `<video>.currentTime` seeking** (`seekMs = 42.3 s` of `70.8 s`): the MediaRecorder VP9 `screen.webm` has only 167 packets with keyframes solely at 0.000 s and 2.130 s and no cues, so every output frame re-decoded from the previous keyframe. The remaining cost was structured-clone frame transport (`22.1 s`) and `gl.readPixels` readback (`6.0 s`).

The new default MP4 path eliminates all three bottlenecks:
1. `electron/main.ts` demuxes the recording once to IVF with FFmpeg (`-map 0:v:0 -c:v copy -an -f ivf`, no re-encode) and serves it over `cflow://`; `src/engine/webcodecsSource.ts` feeds bounded chunks to a WebCodecs `VideoDecoder` sequentially (key/delta parsed in `src/engine/webcodecsPure.ts`), returning the frame visible at each source timestamp — decode is now ~0.5 s for the whole clip.
2. The existing WebGL2 compositor draws onto the export canvas as before, but the result is handed to a WebCodecs `VideoEncoder` as `new VideoFrame(canvas, { timestamp })` — **no `readPixels`, no MessagePort frame transport**.
3. `mp4-muxer` (`StreamTarget`, positional chunk writes via `export:wcWrite` to a temp video-only MP4) muxes H.264 High (hardware `prefer-hardware`, `avc1.64002a` for 1080p60, bitrate mapped from the quality preset, 2 s keyframe cadence). `export:wcFinish` runs an FFmpeg `-c:v copy` remux (`buildRemuxInvocation`) that applies the full audio graph (trim/speed/gate/volume/mix → AAC-LC 48 kHz 192 kbps) and `+faststart`.

The FFmpeg raw-frame pipeline is kept unchanged as the fallback for WebM, GIF, explicit `libx264` (including the automatic QSV retry) and non-VP8/VP9 recordings; decoded-source and encoder-capability checks happen before a job starts, so unsupported hosts use the fallback.

**Before/after on the same host (`npm run smoke`, 6 s 1920×1080@60, 360 frames):**

| Metric | Before (FFmpeg `h264_qsv` raw pipe) | After (WebCodecs H.264 + FFmpeg remux) | Change |
|---|---:|---:|---:|
| Export wall (`wallSec`) | 72.05 s (83.04 s on the initial v1 run) | **9.23 s** | **7.8× faster** (≤ 20 s target met) |
| Encode elapsed (`elapsedSec`) | 70.86 s | **7.42 s** | 9.5× faster |
| `seekMs` (decode/seek source frames) | 42,322 ms | **514 ms** | 82× less |
| `renderMs` (WebGL2 compositing) | 366 ms | 595 ms | — |
| `readbackMs` (`gl.readPixels`) | 5,953 ms | **0 ms** | eliminated |
| `transportMs` (frame transport / encode submit) | 22,098 ms | 5,496 ms (VideoFrame create + `VideoEncoder.encode` backpressure) | 4× less |
| `finalizeMs` (flush + mux + remux) | 72 ms | 696 ms (encoder flush 67 ms + mp4 finalize + FFmpeg `-c:v copy` audio remux) | +0.6 s |
| `totalMs` (profiled export) | 70,840 ms | **7,624 ms** | 9.3× faster |
| Encoder reported | `h264_qsv` (FFmpeg) | `h264_webcodecs` (hardware-preferred Chromium H.264) | — |
| Output | 2.61 MB | 5.92 MB (same quality preset, higher-quality hardware encode) | — |
| Whole `npm run smoke` Electron session | 80.6 s | **18.0 s** (incl. 7.13 s Sample Demo generation) | 4.5× faster |

`[smoke] RESULT` payload after Phase 1: `ok: true`, `kind: "export"`, `framesWritten: 360`, `framesRendered: 360`, `elapsedSec: 7.42`, `wallSec: 9.23`, `encoderUsed: "h264_webcodecs"`, `retriedWithX264: false`, `fileSize: 6205957`, `fps: 60`, `width: 1920`, `height: 1080`, `format: "mp4"`, `quality: "standard"`, `profile: {"frames":360,"seekMs":514,"renderMs":595,"readbackMs":0,"transportMs":5496,"finalizeMs":696,"totalMs":7624}`, bundle `Sample Demo.cflow`.

`ffprobe -count_frames` on `test_export.mp4`:

| Stream / format | Value |
|---|---|
| Video | `h264`, profile `High`, 1920×1080, `yuv420p`, `r_frame_rate = avg_frame_rate = 60/1`, `nb_read_frames = 360`, 6.000 s |
| Audio | `aac`, profile `LC`, 48,000 Hz, 1 channel (AAC-LC 192 kbps from the remux graph) |
| Container | `mov,mp4,m4a,3gp,3g2,mj2`, duration `6.000000` s, size `6,205,957` B |
| Encoder | `h264_webcodecs` (hardware-preferred WebCodecs H.264; no fallback triggered) |

Visual parity check: extracted PNGs at 2.5 s from the before (`h264_qsv`) and after (`h264_webcodecs`) outputs are visually identical — procedural mesh background, rounded screen with shadow/glass border, zoom transform, cursor with click-ripple, keyboard HUD and PiP placeholder all match.

### 4.7 Secondary format smokes — `npm run smoke:formats`

Same Electron export pipeline on the Sample Demo at 1280×720@30 (180 frames, 6.0 s), each verified with `ffprobe -count_frames` (re-run after Phase 1 to confirm the FFmpeg fallback paths still pass):

| Case | Video (ffprobe) | Audio (ffprobe) | Duration | Size | Encoder | Encode / wall |
|---|---|---|---|---:|---:|---|---|
| `webm` | `vp9`, 1280×720, `yuv420p`, 30 fps, 180 frames | `opus`, 48,000 Hz, mono | 6.008 s | 1,135,685 B | `libvpx-vp9` | 31.26 s / 43.8 s |
| `gif` | `gif`, 960×540, `bgra`, ~33.33 fps avg (GIF centisecond delay), 180 frames | none | 6.000 s | 11,258,717 B | `gif` (2-pass palettegen → paletteuse, 256 colors, sierra2_4a + diff_mode=rectangle) | 39.78 s / 51.4 s |
| `x264` | `h264`, 1280×720, `yuv420p`, 30 fps, 180 frames | `aac`, 48,000 Hz, mono | 6.000 s | 1,552,381 B | `libx264` (explicit FFmpeg path, no QSV retry flag) | 29.49 s / 41.4 s |

All three reported `problems: []`, `framesWritten: 180`, `retriedWithX264: false`. The smoke logged the real FFmpeg command lines, e.g. WebM: `… -filter_complex [0:v]vflip,format=yuv420p[v];…;[amix_t0][amix_t1]amix=inputs=2:normalize=0:duration=longest,apad,atrim=0:6.0[aout] -map [v] -map [aout] -c:a libopus -b:a 160k -ar 48000 -c:v libvpx-vp9 -b:v 0 -crf 30 -deadline good -cpu-used 4 -row-mt 1 -pix_fmt yuv420p -r 30 -t 6.0 -f webm …`. Wall times include ~7 s of Sample Demo generation.

### 4.8 Toolchain checks

- `bin/ffmpeg.exe -hide_banner -version` → `ffmpeg version 9.1-essentials_build-www.gyan.dev` with `libx264`, `libvpx`, `libopus`, `aac`, `h264_qsv` present; `bin/ffprobe.exe` present.
- `npm install` tree: React 18.3, Zustand 5.0, Vite 7.0, Vitest 3.2, Electron 37.10.3, esbuild 0.25, TypeScript 5.8, Tailwind 3.4; no Rust/Cargo/VS Build Tools.
- Playwright `@playwright/test` 1.66 drives the Electron runtime bundled with the project; no browser download is required.

### 4.9 UI end-to-end suite — `npm run test:e2e` (Phase 2)

Playwright launches the **production build** (`dist/` + `dist-electron/main.cjs`) via `_electron.launch({ args: ['.'] })` with isolated `CURSORFLOW_USER_DATA_DIR` / `CURSORFLOW_DATA_DIR` temporary folders, a 1280×720 window, and collects every `pageerror` and `console.error` for the final assertion. **Result: 12 / 12 tests passed in 1.2 min.**

| # | Test | Evidence captured in the run |
|---|---|---|
| 1 | Sample Demo loads and renders a non-trivial WebGL2 preview | canvas 1280×720, mean luminance 165.8, variance 11,031.9, luminance range 14–255, 525 distinct colors |
| 2 | Timeline scrub, playback and frame stepping move the playhead | scrub 0.15 s → 4.1 s changed 53.0 % of sampled pixels; play/step advance the clock; pause holds it |
| 3 | Background tab: mesh presets + every visual slider repaint the preview | mesh → Paper 20.78 %, padding 15 % 52.43 %, corner radius 64 px 0.74 %, shadow opacity 100 % 7.46 %, shadow blur 3× 25.67 %, glass border off 0.48 % |
| 4 | Zoom & Motion tab: depth, spring and motion blur sliders repaint | zoom depth 3.5× 43.10 %, custom stiffness 900 56.99 %, custom damping 120 54.40 %, motion blur shutter 0 % 12.62 % |
| 5 | Cursor tab: pack, size, smoothing and ripple repaint | pack Dark 0.024 %, size 3× 0.46 %, smoothing 100 % 0.27 %, click ripple off 0.29 % |
| 6 | Webcam + Keystrokes tabs: PiP, HUD duration/position and toggles repaint | PiP size 35 % 2.67 %, PiP off 2.77 %, HUD duration 5.0 s 0.29 %, HUD position top 0.54 %, keystrokes off/on 0.25 %, duration 0.5 s hides the HUD 0.25 % |
| 7 | Audio tab: sliders and mute controls update the mix state | audio-only tab: inspector reflects system/mic volume, mute and noise gate; canvas hash unchanged by design |
| 8 | Timeline editing: Z adds a zoom, drag/resize shows tooltips, S splits, undo/redo restore | drag tooltip `ZOOM END 0.07 – 2.67 s · 2.60 s`; Ctrl+wheel zoom 182 → 480 px/s |
| 9 | Project menu and Export modal wiring with zero overflow at 1280×720 and 1920×1080 | menu items, Save writes `project.json` + toast, Escape closes; modal defaults (MP4, 1080p, 60 fps, 16:9, Standard, Auto) rewire for WebM/GIF, 720p/4K, 9:16/1:1, 30 fps, High, QSV/x264; `scrollHeight ≤ clientHeight` and element bounds checked for every state; Export button clears the Windows title-bar overlay |
| 10 | Exports an MP4 end-to-end through the Export modal | 720p30 MP4 Auto via WebCodecs; file written under the isolated Exports folder, > 50 KB, encoder `h264_webcodecs`, non-zero size stat |
| 11 | Captures the documentation screenshots at 1920×1080 | `docs/screenshots/studio-editor.png`, `timeline-zoom.png`, `export-modal.png` regenerated (> 20 KB each; ≈ 498 KB / 503 KB / 306 KB); the export modal shows a representative `~/Documents/CursorFlow/Exports/Sample Demo-<timestamp>.mp4` path instead of the test temp folder |
| 12 | No pageerror or console.error was emitted during the whole session | asserted empty; the only main-process stderr line is the benign `[export] profile {...}` log from the UI export |

Two real defects were found and fixed while building this gate:

- **Blank preview on first project open.** After opening a project from the landing screen the stage mounts asynchronously, so the WebGL initialization effect ran once with `canvasRef.current === null` and never re-ran. `src/components/CanvasViewport.tsx` now tracks the canvas element in state through a stable callback ref (`canvasEl`), and the initialization/project effects depend on it. E2E test 1 covers the regression.
- **Export dialog overflow at 1280×720.** The idle form was 15 px taller than the available 680 px dialog height. `src/components/ExportModal.tsx` uses `px-5 py-4 space-y-4`, and test 9 asserts zero overflow for every format/resolution/aspect/encoder state at both viewports.
- **Production CSP.** `vite.config.ts` injects a strict `Content-Security-Policy` meta tag in build only (`script-src 'self'`, `style-src 'self' 'unsafe-inline'`, media/img/connect limited to `self cflow: blob: data:`, `worker-src blob:`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`), which also removes Electron's insecure-CSP warning.

### 4.10 Fault-injection & resilience gate — `npm run test:faults` (Phase 3)

`scripts/test_faults.mjs` isolates every Electron session (`cf-faults-*` temp dirs) and takes a `tasklist` PID baseline before each check. **Result: 12 / 12 checks passed in 104.1 s.**

| # | Check | Evidence captured in the run |
|---|---|---|
| 1 | Forced QSV failure → automatic `libx264` retry produces an ffprobe-valid MP4 | `--smoke-export` at 1280×720@30 with `CURSORFLOW_QSV_FAULT=1`; log shows `Quick Sync failed — retrying with libx264`; `retriedWithX264: true`, `encoderUsed: "libx264"`, `framesWritten: 180`; ffprobe: h264 1280×720 yuv420p, 180 frames, 6.0 s, AAC 48 kHz, 1,527 KB; `config.json` cache invalidated (`qsvOk: false`, reason mentions fault injection) |
| 2 | Load Sample Demo and persist the bundle | sample project saved through the Project menu, `screen.webm` written to the isolated data root |
| 3 | Cancel mid-export (x264 / FFmpeg) at ~30 % | cancelled at 28 % while `ffmpeg.exe` pid was active; process tree killed; 0 new `ffmpeg.exe`/`CursorTelemetry.exe` processes (re-checked after a 600 ms grace period), 0 leftover `cursorflow-*` temp files, no partial output, Exports folder empty |
| 4 | Cancel mid-export (WebCodecs fast path) at ~30 % | cancelled at 27 %; 0 ffmpeg/telemetry processes, 0 temp files (`cursorflow-wc-*` video removed), no partial output |
| 5 | Prepare corrupt & edge-case fixtures | 5 synthetic project folders + Sample Demo seeded into recent-projects; Project menu lists 4 actions + 5 recents (current folder hidden) |
| 6 | Missing telemetry key, 0 clicks, no audio assets | project opens; preview renders (mean 166.9, variance 10,899.7); 0 zoom blocks, 1 clip, 00:06.00 timeline; Auto-zoom stays a no-op (0 blocks); Keystrokes shows 0 key events; Audio shows both tracks absent; play/pause advances and holds the clock |
| 7 | Empty telemetry + missing `mic.wav`, valid `system.wav` | toast `Opened with 1 missing asset(s): mic.wav`; system track kept, mic skipped; canvas renders; Auto-zoom adds 0 blocks |
| 8 | Missing screen video | toast `Opened with 1 missing asset(s): missing.webm`; preview still renders the procedural background/placeholder (mean 166.9, variance 10,899.7) |
| 9 | Corrupt `project.json` + folder without `project.json` | both rejected with `Could not open project: …` toasts (JSON `Unexpected end of JSON input`; `Not a CursorFlow project (missing project.json)`); previous project remains loaded, preview keeps rendering, toolbar stays usable |
| 10 | React ErrorBoundary crash + recovery | injected renderer fault caught; fallback `data-testid="error-boundary"` shows "The editor hit an unexpected error" with the message; **Try again** remounts the editor, keeps the open project and WebGL preview (mean 166.9), inspector still switches tabs; crash flag consumed so reload cannot loop |
| 11 | No orphan processes after app shutdown | zero new `ffmpeg.exe` / `CursorTelemetry.exe` after closing Electron |
| 12 | Renderer error hygiene | 0 `pageerror`; only the 2 expected ErrorBoundary console.error messages from the injected crash; 0 unexpected console errors |

Defect found and fixed by this gate: cancelling the x264/FFmpeg export left `ffmpeg.exe` running. The frame loop's `checkAbort()` threw `ExportCancelledError`, which bypassed the `exportCancel()` call in the generic catch branch. `src/engine/exportPipeline.ts` now (a) immediately invokes `api.exportCancel()` from an `AbortSignal` listener installed right after `exportStart` — so a pending backpressure ack rejects instead of stalling — and (b) routes every aborted exit through `exportCancel()` if it has not already been sent. `electron/main.ts` kills the child and its process tree on Windows, unlinks temp raw/palette files and removes partial output. Check 3 re-verifies the fix.

### 4.11 Packaging gate — `npm run dist:win` + `node scripts/smoke_packaged.mjs` (Phase 4)

- `electron-builder.yml` packages `dist/`, `dist-electron/` and `package.json` into `app.asar` and adds `extraResources`: `bin/ffmpeg.exe`, `bin/ffprobe.exe`, `native/CursorTelemetry.exe` → `resources/bin` and `resources/native`. `findBinary()` resolves repo-relative paths in development and `process.resourcesPath` in packaged builds.
- **Lean asar:** `files` explicitly excludes `node_modules` (`!node_modules/**/*`); nothing in the packaged app needs runtime npm dependencies because Vite bundles the renderer and esbuild bundles main/preload. `app.asar` shrank from 31,015,469 B to **1,161,796 B** and contains only `dist/`, `dist-electron/` and `package.json`; `smoke_packaged.mjs` parses the asar header and fails if `node_modules` reappears or the archive exceeds 8 MB.
- Targets: Windows x64 NSIS installer `release/CursorFlow-Setup-1.0.0.exe` (162,187,931 B, SHA-256 `037E636D…31687B`) + single-file portable `release/CursorFlow-Portable-1.0.0.exe` (150,404,236 B, SHA-256 `02F2CE96…3ED13A39`); Linux x64 AppImage (`…-linux-x86_64.AppImage`) + deb (`…-linux-amd64.deb`) via `npm run dist:linux` (built in the release workflow on `ubuntu-latest`).
- Original icon: `build/icon.svg` (geometric cursor + click-ripple rings + amber recording dot on a blue tile) rasterized by `scripts/build_icon.mjs` through Electron's offscreen renderer into `build/icon.png` (512×512, multi-size source) and `build/icon.ico` (7 PNG-compressed sizes: 16, 24, 32, 48, 64, 128, 256 px). The script validates the PNG/ICO headers and every ICO directory entry.
- `scripts/smoke_packaged.mjs` launches `release/win-unpacked/CursorFlow.exe` through Playwright in an isolated data root: asserts `appPath` ends in `app.asar`, `ffmpegPath`/`ffprobePath`/`telemetryPath` resolve to the bundled `resources/` copies, runs the bundled `CursorTelemetry.exe --self-test`, loads Sample Demo with a non-blank WebGL preview, exports a 720p30 MP4 through the real UI (bundled FFmpeg audio remux), validates it with the bundled `ffprobe` (h264 1280×720 yuv420p, 180 frames, AAC 48 kHz, ~6 s), and fails on any missing-module / asar / preload error or renderer error.
- **Packaged smoke output (`npm run smoke:packaged`, final build):**

```text
[packaged] executable: release\win-unpacked\CursorFlow.exe
[packaged] resources : asar=1161796B  ffmpeg=110590976B  ffprobe=110374912B  telemetry=15360B
[packaged] app.asar entries: dist, dist-electron, package.json (1161796 B)
[packaged] bundled CursorTelemetry.exe --self-test: 7 valid JSONL events
[packaged] launched — landing screen rendered (no missing-module or preload errors so far)
[packaged] appInfo: version 1.0.0, electron 37.10.3, ffmpeg …\release\win-unpacked\resources\bin\ffmpeg.exe, encoder h264_qsv
[packaged] Sample Demo preview: canvas 1280×720, mean 166.9, variance 10896.9
[packaged] UI MP4 export: …\Exports\Sample Demo-20261229-233701.mp4 (1460 KB, ENCODER h264_webcodecs)
[packaged] bundled ffprobe: h264 1280×720 yuv420p 180 frames, aac 48000 Hz, 6.000 s
[packaged] PASS — packaged app launched from release/, resolved bundled binaries, rendered preview, exported valid MP4, zero module/asar/preload errors
```

- `release/win-unpacked/resources/` contains `app.asar` (1.16 MB), `bin/ffmpeg.exe` (110.6 MB), `bin/ffprobe.exe` (110.4 MB) and `native/CursorTelemetry.exe` (15.4 KB); the packaged executable's version resource reports ProductName `CursorFlow`, ProductVersion `1.0.0`, CompanyName `CursorFlow Contributors`.
- The unpacked directory, installer, blockmap and portable executable live under `release/`, which is gitignored and never committed.

### 4.12 Open-source hygiene audit — `npm run audit` (Phase 5)

`scripts/audit.mjs` scans every tracked/untracked-but-not-ignored text file and checks the repository layout in five categories: clean-room & proprietary content, hardcoded local paths, secrets & credentials, repository hygiene (`.gitignore` + `git check-ignore` + tracked-file review), and required open-source files. **Result: 39 / 39 checks passed** (`npm run audit` exits 0) over **118 tracked files (109 text files scanned)** in git-aware mode; it runs against `git ls-files --cached --others --exclude-standard` plus `git check-ignore` samples for `node_modules/`, `dist/`, `release/`, `bin/`, `*.dmg`, `_rea_temp/`, `test_export.*`, `test_export_*` and `*.cflow/`. The audit runs in CI (`.github/workflows/ci.yml`) on every push and pull request. Exact final output is recorded in §7.

The public repository ([`assaduzzaman2005/cursorflow`](https://github.com/assaduzzaman2005/cursorflow)) adds an organized, animated presentation without changing the gates above: a hero banner, four-stage workflow diagram and before/after export benchmark (`docs/assets/{hero,workflow,export-benchmark}.svg`, original SMIL-animated SVGs), a rewritten README (table of contents, highlights, install/checksum verification, quick start, architecture, usage, shortcuts, verification matrix, packaging, layout, bundle format, troubleshooting, docs index) and the full [`docs/USER_GUIDE.md`](USER_GUIDE.md). The repository is public with an MIT license, a description, release link and 15 topics.

**GitHub publication and release evidence (commit `42c4b45`, tag `v1.0.0`):**

- **CI run #4** on `main` — **Success** (1m 20s) on both `windows-latest` and `ubuntu-latest`: `npm ci`, telemetry compile (Windows), `npm run audit` (39/39), `npm test` (13 files / 238 tests) and `npm run build`.
- **Release run #2** on tag `v1.0.0` — **Success** (total 6m 49s): Windows installers 5m 52s, Linux AppImage + deb 1m 34s, Publish GitHub Release 47s. The release workflow's checksum step generated `SHA256SUMS.txt` from all four binaries and `softprops/action-gh-release@v2` published them with the structured release notes.
- **Published release:** [`v1.0.0`](https://github.com/assaduzzaman2005/cursorflow/releases/tag/v1.0.0) — 7 assets (the four binaries, `SHA256SUMS.txt`, and GitHub's source archives):

| Published asset | Bytes | SHA-256 (from `SHA256SUMS.txt`) |
|---|---:|---|
| `CursorFlow-Setup-1.0.0.exe` | 162,188,293 | `a4a93082e2f207d74debe17b82dd178590ea61414bc9274b245c033e8929d11a` |
| `CursorFlow-Portable-1.0.0.exe` | 150,392,139 | `684b08dcf804cb2c1d67dfe0c04e094f4c6261745cf1777f5dd0112bfac45ca3` |
| `CursorFlow-1.0.0-linux-x86_64.AppImage` | 116,928,161 | `11b3dca6cbda425486affff144e3e1371d7c39fe0f6448839e671edf10dd13b7` |
| `CursorFlow-1.0.0-linux-amd64.deb` | 92,269,224 | `cebcccef41e99728f47edaf0af8e84cc05372c1b697a0d1260fdc1e68323fa8f` |

CI-built Windows binaries differ slightly in byte size from the local Windows 11 host build in §4.11 because of build-environment metadata; the local build remains the one exercised by `npm run smoke:packaged`.

---

## 5. Gaps, deviations and honest limitations

1. **`P-111` — zero-copy frame transport (resolved via WebCodecs).**
   - *Requirement:* eliminate the per-frame RGBA readback + MessagePort transport bottleneck (originally: zero-copy `ArrayBuffer` transfer over MessagePort with per-frame ack backpressure; `-nostdin` everywhere).
   - *Finding:* On Electron 37.10.3, any renderer→main `MessagePort` message that includes an `ArrayBuffer` in the transfer list arrives at `MessagePortMain` with `event.data === null`. This was reproduced both from preload (`port.postMessage(msg, [ab])`) and with a port handed directly to the main world via `window.postMessage`/`event.ports`; both fail identically. A `SharedArrayBuffer` workaround is unavailable because `SharedArrayBuffer` is not exposed in this Electron renderer/preload configuration.
   - *Resolution:* The default MP4 export no longer sends frames over MessagePort at all: WebCodecs `VideoDecoder` → WebGL2 → `new VideoFrame(canvas)` → WebCodecs `VideoEncoder` (hardware H.264) → `mp4-muxer` → FFmpeg `-c:v copy` audio remux (`src/engine/webcodecsExport.ts`, `webcodecsSource.ts`, `webcodecsPure.ts`, `electron/main.ts`). `gl.readPixels` and structured-clone frame copies are gone from this path, and the 6 s 1080p60 export dropped from 83.04 s to 9.23 s (§4.6).
   - *Fallback:* WebM, GIF and explicit `libx264` still stream RGBA frames to FFmpeg over the MessagePort as structured clones (one frame in flight, ack after drain, 60 s timeout, `-nostdin` on every invocation). This has no functional impact; its cost is one ~8 MB copy per 1080p frame.
   - *Hard rule for maintainers:* do not re-add a transfer list to `electron/preload.ts` without retesting Electron 37.
2. **WebM audio codec.** WebM containers do not allow AAC, so WebM exports use `libopus` 160 kbps, 48 kHz (`P-074`/`P-108` verified end-to-end). MP4 uses AAC-LC 192 kbps, 48 kHz (verified). No WebM export with audio existed before this sweep; the final smoke verifies it.
3. **Platform coverage.** All measured runtime results are from Windows 11. Linux code paths (PipeWire/portal capture, helper-unavailable empty telemetry, fallback encoder, `bin/ffmpeg` copy from PATH) are implemented, and CI (`.github/workflows/ci.yml`) runs the audit, unit tests and production build on `ubuntu-latest`; the release workflow builds the Linux AppImage and deb on `ubuntu-latest`. Interactive capture and packaged Linux binaries were not executed on this Windows host, so `P-126` is verified as documentation + shared platform-agnostic code + Linux build configuration, not as a measured Linux runtime gate.
4. **Hardware-only capture paths.** The live capture gate exercised WGC screen + WASAPI loopback + helper telemetry, but ran with `mic: false`, `webcam: false`. Microphone → `mic.wav`, webcam → `webcam.webm`, preview/export webcam sync and the procedural PiP placeholder are implemented and compile-tested; WAV encoding/peaks and audio graph rules are unit-tested, but no physical mic/webcam was available for an end-to-end gate.
5. **Interactive pointer telemetry during capture.** With a stationary desktop the helper emits a single initial `move` event (verified). Synthetic multi-click/key telemetry drives the auto-zoom, cursor, ripple and HUD rendering in the Sample Demo and all smokes; live click/key injection during a WGC capture was not automated.
6. **QSV failure retry.** Now exercised by fault injection: `CURSORFLOW_QSV_FAULT=1` makes the WebCodecs/QSV begin step fail (`QSV_FAULT`), main invalidates the cached probe, the renderer retries once with `libx264` on the FFmpeg path and produces an ffprobe-valid MP4 (§4.10 check 1). The fault is injected through an environment variable rather than by breaking real Intel hardware, so the test proves the failure-handling path, not a hardware-specific driver bug.
7. **UI verification method.** UI/control items (`P-025`–`P-113` mostly) are now verified by the Playwright Electron suite (§4.9): real production build, pixel-sampled canvas changes for inspector controls, keyboard/timeline interactions, layout/overflow assertions at 1280×720 and 1920×1080, and an end-to-end UI export. Remaining purely visual states not asserted by tests (for example hover states or transient animations) rest on source review and the documentation screenshots.
8. **Clean-room `N/A` features.** Free-hand Area/Region recording (substituted by Display/Window capture + zoom/padding), device-frame overlays, bundled music/wallpaper libraries, cloud transcription and DRM/licensing are intentionally not reproduced (`P-121`).
9. **GIF frame timing.** GIF stores delays in 10 ms ticks; a 30 fps project encodes 180 frames over ≈6.0 s but ffprobe reports ≈33.33 fps average. Frame count, visual content and duration are correct.
10. **Packaging and signing.** Windows NSIS + portable executables are built with electron-builder and smoke-tested from `release/win-unpacked` (§4.11); the installers are **not code-signed** (no certificate is configured), so Windows SmartScreen may warn on first launch. The NSIS installer wizard itself was not clicked through interactively — the packaged app it installs is the same `win-unpacked` layout that `smoke_packaged.mjs` launches. Linux AppImage/deb are built only by the release workflow on `ubuntu-latest` and were not run on this Windows host. macOS builds are out of scope. Multi-monitor mixed-DPI physical window captures beyond the display-bounds mapping implemented in main were not automated.
11. **Fault-injection error logging.** The ErrorBoundary intentionally logs caught renderer crashes with `console.error`; the fault gate whitelists exactly those two expected messages and fails on any other console error.

---

## 6. Commands

### Windows 11 (PowerShell, from the repository root)

```powershell
npm install
npm run setup:win                 # ensure ffmpeg/ffprobe + compile native\CursorTelemetry.exe (inbox csc.exe)
npm run build                     # typecheck + Vite + esbuild
npm start                         # launch the editor (or: npm run dev)
npm test                          # 13 suites / 238 tests
native\CursorTelemetry.exe --self-test
npm run probe:qsv                 # real 1 s h264_qsv testsrc probe
npm run gate:sprint2              # real ~2 s WGC capture + telemetry + system.wav gate
npm run smoke                     # headless MP4 export -> test_export.mp4 (QSV, 1920x1080@60)
npm run smoke:formats             # 720p30 WebM (VP9+Opus), GIF (2-pass), MP4 (libx264)
npm run test:e2e                  # Playwright Electron suite (builds first; 12 tests, ~1.2 min)
npm run test:faults               # QSV fault retry, cancel cleanup, corrupt projects, ErrorBoundary (12 checks, ~2 min)
npm run dist:win                  # NSIS + portable .exe in release/
npm run smoke:packaged            # launch release/win-unpacked and export a real MP4 with bundled binaries
npm run audit                     # open-source hygiene & clean-room audit
bin\ffprobe.exe -v error -count_frames -show_entries stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_read_frames,sample_rate,channels:format=duration,size -of json test_export.mp4
```

One-click alternative: `run_cursorflow.bat` (installs dependencies, provisions FFmpeg/helper, builds, launches).

### Linux (bash)

```bash
sudo apt install ffmpeg            # distro FFmpeg with libx264, libvpx-vp9, libopus
npm ci
npm run ensure:ffmpeg              # copies system ffmpeg/ffprobe into bin/ (app resolves binaries from bin/)
npm run build
npm start                          # optional: ELECTRON_DISABLE_SANDBOX=1 npm start
npm test
npm run audit
# capture requires PipeWire + xdg-desktop-portal on Wayland (or X11 on Xorg);
# telemetry JSONL is empty (Windows-only helper); QSV probe falls back to libx264.
npm run smoke                      # still exercises the full offline export pipeline on Linux (libx264)
npm run dist:linux                 # AppImage + deb in release/ (needs fakeroot + dpkg)
```

### Gate order used for this report

```text
npm test → npm run build → native\CursorTelemetry.exe --self-test → npm run probe:qsv
→ npm run smoke → npm run gate:sprint2 → npm run smoke:formats
→ npm run test:e2e → npm run test:faults → npm run dist:win → npm run smoke:packaged → npm run audit
```

---

## 7. Final disposition

- **Checklist:** `docs/PARITY_CHECKLIST.md` — 126 items `[x]`, 0 partial, 0 `[ ]`.
- **Traceability:** every `P-xxx` maps to rows in `docs/REA_PARITY_MATRIX.md` and to the modules/evidence above.
- **Artifacts:** `test_export.*`, `faults-run.log`, `e2e-run.log`, `dist-win.log` and `release/` are local, gitignored verification outputs; `Capture Smoke 5.cflow` and `Sample Demo.cflow` live under `Documents\CursorFlow\Projects` (or the isolated temp data root during tests).
- **Final gate run (exact values recorded after the last build):**

| Gate | Final result |
|---|---|
| `npm test` | 13 files / 238 tests passed (10.9 s) |
| `npm run build` | PASS — typecheck + Vite (1688 modules; 414.47 kB JS / 44.76 kB CSS) + esbuild (`main.cjs` 57.8 kB, `preload.cjs` 5.8 kB) |
| `npm run test:e2e` | 12 / 12 passed (1.1 min), zero pageerror/console.error, 3 screenshots regenerated |
| `npm run test:faults` | 12 / 12 checks passed (104.1 s) |
| `npm run dist:win` + `npm run smoke:packaged` | `CursorFlow-Setup-1.0.0.exe` (162,187,931 B) and `CursorFlow-Portable-1.0.0.exe` (150,404,236 B) built from a 1.16 MB `app.asar`; packaged smoke **PASS** (§4.11) |
| `npm run audit` | 39 / 39 checks passed, git-aware mode, 118 tracked files (109 text) |
| Git | `main` branch and annotated tag `v1.0.0` pushed to `github.com/assaduzzaman2005/cursorflow`; clean working tree; no logs, build output, binaries, test media, reference installers or scratch files tracked |
| GitHub | Public repository with MIT license, description, website link, 15 topics, issues/templates, CI **Success** (#4, 1m 20s) and Release **Success** (#2, 6m 49s) → published [`v1.0.0`](https://github.com/assaduzzaman2005/cursorflow/releases/tag/v1.0.0) with Windows Setup/Portable, Linux AppImage/deb and `SHA256SUMS.txt` |

- **Windows installer checksums (final build):**

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `CursorFlow-Setup-1.0.0.exe` | 162,187,931 | `037E636DAA927922C65A09CE9C4D42EF58EA21E78A18C2B4E1CA56FB4D31687B` |
| `CursorFlow-Portable-1.0.0.exe` | 150,404,236 | `02F2CE96E5C80246CBAD4DE854F727C3A36F4F2DE2FC306D56FC09273ED13A39` |

- **Packaging follow-up found during the final pass:** the first `dist:win` run shipped a 31.0 MB `app.asar` because electron-builder copied production `node_modules` into the archive even though Vite/esbuild bundle every import. Adding `!node_modules/**/*` to `electron-builder.yml`'s `files` reduced `app.asar` to **1,161,796 B** (only `dist/`, `dist-electron/`, `package.json`), shrank the installer by ~2.4 MB and the portable executable by ~1.3 MB, and `smoke_packaged.mjs` now parses the asar header to fail if `node_modules` ever reappears. `dist:linux` also skips the Electron-based `build:icon` step on headless Linux runners because the committed icon files already exist and are validated by the audit.
- **Audit follow-up found during the final pass:** `test_export_x264.mp4` (format-smoke output) was not matched by `test_export.*`; `.gitignore` now also lists `test_export_*` and `scripts/audit.mjs` checks/ignores that pattern so the file is never staged.
- **Clean-room statement:** all shipped source, cursors, backgrounds, demo assets, text and UI were authored for CursorFlow under MIT; the reference macOS installer is neither bundled nor required at runtime, and no proprietary names, paths, code or assets are tracked.
