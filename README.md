# CursorFlow

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/assaduzzaman2005/cursorflow/actions/workflows/ci.yml/badge.svg)](https://github.com/assaduzzaman2005/cursorflow/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20%7C%20Linux-0078D6)
![Electron](https://img.shields.io/badge/Electron-37-47848F?logo=electron&logoColor=white)
![Version](https://img.shields.io/badge/version-1.0.0-brightgreen)

**Open-source, local-first screen recorder and studio-grade demo editor for Windows 11 and Linux.**
Record a display or window cursor-free, then shape the result with click-triggered auto-zoom, spring-physics camera motion, an original vector cursor, WebGL2 compositing, a multi-track timeline and fast H.264 export — entirely on your machine. MIT licensed; no accounts, no telemetry upload, no cloud.

> **Clean-room notice.** CursorFlow is an original implementation informed by a read-only, clean-room study of a reference macOS screen-recording product. No reference code, binaries, wallpapers, cursors, audio, fonts or device art were copied or reused. Every cursor, mesh background, demo clip, sound and icon is original and MIT-licensed. See [`docs/REA_PARITY_MATRIX.md`](docs/REA_PARITY_MATRIX.md) for the evidence boundary and documented substitutions.

## Screenshots

![CursorFlow editor with the Sample Demo project loaded](docs/screenshots/studio-editor.png)

| Timeline editing with live zoom tooltip | Export dialog |
|---|---|
| ![Timeline zoom editing](docs/screenshots/timeline-zoom.png) | ![Export modal](docs/screenshots/export-modal.png) |

## Highlights

- **Cursor-free capture** — Electron 37 with Windows Graphics Capture (`WebRtcAllowWgcDesktopCapturer`) or Linux PipeWire/XDG portal through `desktopCapturer` + `getDisplayMedia({ cursor: "never" })`; 30/60 fps WebM (VP9 → VP8 fallback), optional microphone → `mic.wav`, Windows loopback system audio → `system.wav`, optional webcam → `webcam.webm`, countdown Off/3 s/5 s and a global `Ctrl+Shift+R` recorder toggle.
- **Win32 telemetry helper** — `native/CursorTelemetry.exe` is compiled with the inbox .NET Framework `csc.exe` (no Visual Studio Build Tools or admin rights): DPI-aware low-level mouse/keyboard hooks, cursor-shape matching, DWM window bounds and normalized JSONL over stdout. Linux falls back to empty telemetry so projects remain fully editable.
- **Deterministic motion engine** — 240 Hz fixed-step spring tables (`Slow 110/22`, `Mellow 180/26` default, `Quick 280/30`, `Rapid 420/34`), click clustering (`2.5 s`, `0.25` centroid), `-0.35 s / +1.35 s` lead/tail, `2.0×` default zoom (`1.25–3.5×`), `[0.5/s, 1−0.5/s]` camera clamp, 40 % follow dead-zone, cursor smoothing/idle fade/tilt/ripple/press springs. Preview and export sample the exact same table.
- **WebGL2 compositor** — procedural mesh (8 presets), solid, image or checker background → double-layer SDF shadow → rounded screen with 12-tap velocity motion blur and glass border → click ripples → original vector cursor (3 packs × 10 shapes) → webcam PiP with SDF shape and 0.65× auto-shrink → Canvas2D keycap HUD.
- **Editor UI** — obsidian matte interface, zoomable timeline with scrub, split, trim, speed 0.5/1/1.5/2×, ripple delete, draggable/resizable amber zoom blocks with a live time tooltip, click diamonds, audio waveforms, undo/redo (100 snapshots, 700 ms coalescing), project menu with recent folders and a shortcuts cheat-sheet (`?` / `F1`).
- **Fast export** — MP4 (H.264) defaults to a WebCodecs fast path: sequential `VideoDecoder` over the recording, WebGL2 canvas directly into a hardware-preferred `VideoEncoder`, `mp4-muxer`, and an FFmpeg `-c:v copy` audio remux. A 6 s 1080p60 project exports in roughly 9 seconds with no GPU readback or raw-frame IPC. If hardware encoding fails, CursorFlow invalidates the cached QSV probe and retries once automatically with FFmpeg `libx264`. WebM (VP9 + Opus) and two-pass GIF use the FFmpeg pipeline.
- **Resilient by design** — cancelling an export kills the encoder child, deletes partial output and removes temp files; corrupt or incomplete project folders produce clear errors without replacing the open project; a React error boundary catches renderer crashes with a recoverable fallback UI.
- **Sample Demo** — a deterministic 6.0 s 1080p60 synthetic recording with click clusters, synthesized audio and automatic zooms for instant exploration and headless verification.

## Download & install

Prebuilt artifacts are attached to [GitHub Releases](https://github.com/assaduzzaman2005/cursorflow/releases) when a `v*.*.*` tag is pushed (see [`.github/workflows/release.yml`](.github/workflows/release.yml)):

| Platform | Artifact | Notes |
|---|---|---|
| Windows 11 (x64) | `CursorFlow-Setup-<version>.exe` | NSIS installer; choose install folder, creates Start Menu and desktop shortcuts |
| Windows 11 (x64) | `CursorFlow-Portable-<version>.exe` | Single-file portable executable; no installation required |
| Linux (x64) | `CursorFlow-<version>-linux-<arch>.AppImage` | Mark executable (`chmod +x`) and run |
| Linux (x64) | `CursorFlow-<version>-linux-<arch>.deb` | `sudo apt install ./CursorFlow-<version>-linux-<arch>.deb` |

Packaged builds bundle `ffmpeg`/`ffprobe` and, on Windows, `CursorTelemetry.exe` under the app's `resources/` directory — no first-run download is needed.

> **Unsigned builds.** Release artifacts are not code-signed (no signing certificate is provisioned in CI). Windows SmartScreen may show a warning — use **More info → Run anyway**, or build from source. Verify downloads against the SHA-256 digests published with the release.

## Quick start from source

Prerequisites: **Node.js 20.19+ or 22.12+** (developed on Node 24), npm, and on Windows 11 the built-in .NET Framework `csc.exe` for the telemetry helper. No Rust, Cargo, Visual Studio Build Tools or administrator rights are required.

### Windows 11

```powershell
npm install
npm run setup:win        # fetch portable bin\ffmpeg.exe + bin\ffprobe.exe, compile native\CursorTelemetry.exe
npm run build            # typecheck + Vite renderer + esbuild main/preload
npm start                # launch Electron
```

A one-click launcher is also available: `run_cursorflow.bat` (installs dependencies, provisions binaries, builds and launches). `npm run setup:win` downloads a portable Gyan.dev FFmpeg zip into `bin/`; if the download is blocked it copies an existing `ffmpeg`/`ffprobe` from `PATH`, or you can point `CURSORFLOW_FFMPEG_URL` at an alternative zip.

### Linux

```bash
# Debian/Ubuntu example — install an FFmpeg built with libx264, libvpx-vp9 and libopus
sudo apt install ffmpeg
npm install
npm run ensure:ffmpeg   # copies system ffmpeg + ffprobe into bin/
npm run build
npm start                # if Chromium sandboxing is restricted: ELECTRON_DISABLE_SANDBOX=1 npm start
```

Linux notes:

- Screen capture uses Chromium's PipeWire/XDG desktop portal on Wayland (install `xdg-desktop-portal` + `pipewire`) or X11 capture on Xorg. Use **Display** or **Window** sources in the Recorder.
- `CursorTelemetry.exe` is Windows-only. On Linux the recorder still works; telemetry is empty, the cursor is hidden during capture, and you can add manual zooms (`Z` / double-click the zoom lane) or open/import projects.
- System-audio loopback is Windows-only and the toggle is disabled on Linux; microphone capture, webcam capture and audio import/export work.
- Intel Quick Sync is unavailable by default; the encoder probe falls back to `libx264` automatically. WebM (`libvpx-vp9` + `libopus`) and GIF use the same FFmpeg.

Dev loop: `npm run dev` (Vite dev server + Electron), `npm run test:watch`.

## Architecture

```mermaid
flowchart LR
  subgraph Capture["Capture (cursor-free)"]
    DISP["desktopCapturer + getDisplayMedia<br/>cursor: never"] --> BUNDLE
    MIC["Microphone / loopback → WAV"] --> BUNDLE
    TEL["CursorTelemetry.exe<br/>Win32 hooks (Windows)"] --> BUNDLE
  end

  subgraph Renderer["Renderer · React 18 + TypeScript"]
    STORE["Zustand store<br/>project · history · playback"] --> SIM
    SIM["240 Hz spring simulation<br/>camera · cursor · auto-zoom"] --> GL["WebGL2 compositor<br/>background · shadow · blur · PiP · HUD"]
    UI["TopBar · Inspector · Timeline · Export modal"] --> STORE
    UI --> EXPORT
  end

  subgraph Main["Electron main · Node"]
    BUNDLE[".cflow bundle I/O<br/>project.json + assets"]
    PROTO["cflow:// protocol + CSP<br/>sandboxed preload bridge"]
    EXPORT["Export supervisor<br/>jobs · progress · cancel · cleanup"]
  end

  subgraph Engines["Export engines"]
    WC["WebCodecs fast path<br/>VideoDecoder → WebGL2 → VideoEncoder → mp4-muxer<br/>+ FFmpeg AAC remux"]
    FF["FFmpeg fallback<br/>libx264 / VP9+Opus / two-pass GIF<br/>raw RGBA over MessagePort"]
  end

  BUNDLE --> STORE
  PROTO --> GL
  SIM --> WC
  GL --> WC
  SIM --> FF
  GL --> FF
  EXPORT --> WC
  EXPORT --> FF
  WC --> OUT["MP4 · H.264 + AAC"]
  FF --> OUTF["MP4 · WebM · GIF"]
```

- **Main process** (`electron/main.ts`) owns windows, capture source selection, `.cflow` filesystem I/O, the `cflow://` protocol, telemetry supervision (clock alignment, JSONL tee), encoder probing/caching and export jobs (subprocess lifecycle, progress, cancellation, temp cleanup).
- **Preload** (`electron/preload.ts`) exposes a narrow typed `window.cursorflow` API through `contextBridge`; the renderer has `contextIsolation: true`, `nodeIntegration: false` and a strict production Content-Security-Policy.
- **Renderer** (`src/`) holds the Zustand project/history store, deterministic simulation, WebGL2 compositor, editor UI and both export drivers. Preview and export share the same simulation table and renderer.
- **Bundled tools** — `bin/ffmpeg`/`ffprobe` and `native/CursorTelemetry.exe`; `findBinary()` resolves them from the repo in development and from `resources/` in packaged builds.

Full details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### Export pipeline at a glance

| Path | Used for | How it works |
|---|---|---|
| WebCodecs fast path (`auto` / QSV MP4) | Default MP4 export | Demux recording once to IVF with FFmpeg (`-c:v copy`) → sequential WebCodecs `VideoDecoder` → WebGL2 compositing → `new VideoFrame(canvas)` → hardware-preferred `VideoEncoder` → `mp4-muxer` positional writes to a temp MP4 → FFmpeg `-c:v copy` remux with AAC audio and `+faststart` |
| FFmpeg raw-frame fallback | Explicit `libx264`, QSV retry, WebM, GIF | Render each frame with the same simulator/compositor → `readPixels` → structured-clone RGBA frame over `MessagePort` with per-frame backpressure ack → FFmpeg (`libx264 -crf 18`, VP9 + Opus, or two-pass GIF palette) |

**Measured speed-up** for the 6 s 1920×1080@60 Sample Demo (360 frames) on the Windows 11 test host:

| Metric | Before (FFmpeg QSV raw pipe) | After (WebCodecs + remux) |
|---|---:|---:|
| Export wall time | 72.05 s (83.04 s initial) | **9.23 s** |
| Profiled export total | 70,840 ms | **7,624 ms** |
| Source seek/decode | 42,322 ms | **514 ms** |
| GPU readback (`readPixels`) | 5,953 ms | **0 ms** |
| Frame transport | 22,098 ms | **5,496 ms** |

The full before/after profile, ffprobe results and format smoke timings are recorded in [`docs/PARITY_COVERAGE_REPORT.md`](docs/PARITY_COVERAGE_REPORT.md).

## Verification

| Command | What it verifies |
|---|---|
| `npm test` | 13 Vitest suites / 238 tests — springs, auto-zoom, cursor smoothing, simulation, store history/editing, export specs, WebCodecs helpers, WAV, layout, backgrounds, project schema and demo content. |
| `npm run build` | `tsc` typecheck for renderer and Electron configs, Vite production bundle with strict CSP, esbuild `dist-electron/main.cjs` + `preload.cjs`. |
| `npm run test:e2e` | Playwright drives the real production Electron app: Sample Demo load and WebGL pixel variance; every inspector tab/slider repaints the canvas; timeline scrub, auto-zoom, drag/resize tooltips, split, undo/redo; Project menu and Export modal layout at 1280×720 and 1920×1080 with zero overflow; UI MP4 export; captures the three screenshots above; asserts zero `pageerror`/`console.error`. |
| `npm run test:faults` | Failure-mode gate: forced QSV failure triggers one automatic `libx264` retry and a valid MP4 (ffprobe + cache invalidation); cancelling at ~30 % on both the FFmpeg and WebCodecs paths leaves zero orphan `ffmpeg.exe`/`CursorTelemetry.exe` processes, zero temp files and no partial output; missing/empty telemetry, zero clicks, missing audio/screen media, corrupt `project.json` and missing bundles are handled gracefully; the React error boundary renders a fallback and recovers via **Try again**. |
| `npm run smoke` | Headless Sample Demo export at 1920×1080@60 → ffprobe-verified H.264/AAC MP4. |
| `npm run smoke:formats` | WebM (VP9 + Opus), GIF (two-pass palette) and MP4 forced to `libx264` at 1280×720@30, all ffprobe-verified. |
| `npm run probe:qsv` | Real one-second `h264_qsv` testsrc encode with automatic `libx264` fallback probe. |
| `npm run gate:sprint2` | Real ~2 s WGC screen capture with telemetry, loopback audio and `.cflow` bundle validation (requires an interactive Windows desktop session). |
| `native\CursorTelemetry.exe --self-test` | Helper emits valid normalized JSONL events (`move`, `down`, `up`, `key`, shapes, coordinates in `[0,1]`). |
| `npm run audit` | Open-source hygiene audit: no proprietary brand strings, local paths, secrets, reference installers, scratch folders, tracked binaries or test exports; required community files, workflows, icons and screenshots are present. |
| `npm run dist:win` / `npm run dist:linux` | Builds installers into `release/` (NSIS + portable `.exe` on Windows; AppImage + `.deb` on Linux). |
| `npm run smoke:packaged` | Launches `release/win-unpacked/CursorFlow.exe` (or `linux-unpacked/cursorflow`) in an isolated data root, checks that FFmpeg/ffprobe and `CursorTelemetry.exe` resolve from the bundled `resources/`, runs the helper self-test, renders the Sample Demo preview, exports an MP4 through the UI, validates it with the bundled ffprobe and fails on any missing-module/asar/preload error. |

Optional environment overrides for smokes and capture: `CURSORFLOW_SMOKE_OUT`, `CURSORFLOW_SMOKE_FPS`, `CURSORFLOW_SMOKE_FORMAT` (`mp4|webm|gif`), `CURSORFLOW_SMOKE_WIDTH`, `CURSORFLOW_SMOKE_HEIGHT`, `CURSORFLOW_SMOKE_QUALITY`, `CURSORFLOW_SMOKE_ENCODER` (`auto|h264_qsv|libx264`), `CURSORFLOW_SMOKE_TIMEOUT_MS`, `CURSORFLOW_CAPTURE_MS`, `CURSORFLOW_CAPTURE_MODE`, `CURSORFLOW_CAPTURE_TIMEOUT_MS`, `CURSORFLOW_REQUIRE_MIC`, `CURSORFLOW_REQUIRE_WEBCAM`, `CURSORFLOW_USER_DATA_DIR`, `CURSORFLOW_DATA_DIR`.

## Building installers

```powershell
# Windows: builds typecheck + renderer + main, then NSIS + portable x64 executables
npm run dist:win      # release\CursorFlow-Setup-1.0.0.exe, release\CursorFlow-Portable-1.0.0.exe
```

```bash
# Linux: AppImage + deb (needs system ffmpeg copied into bin/ first)
sudo apt install ffmpeg fakeroot dpkg
npm run ensure:ffmpeg
npm run dist:linux    # release/CursorFlow-1.0.0-linux-<arch>.AppImage and .deb
```

Packaging is configured in [`electron-builder.yml`](electron-builder.yml): app code is bundled into `dist/` and `dist-electron/` (esbuild externalizes only Electron), `node_modules` is explicitly excluded from `app.asar` so it ships only `dist/`, `dist-electron/` and `package.json` (~1.2 MB), and `extraResources` places FFmpeg/ffprobe and the Windows telemetry helper under `resources/`. The original app icon lives in `build/icon.svg`; committed `build/icon.png` (512 px) and `build/icon.ico` (16–256 px) are generated from it with `npm run build:icon` (uses the installed Electron runtime as the SVG rasterizer).

The [`release` workflow](.github/workflows/release.yml) builds both platforms on `v*.*.*` tags, attaches the artifacts plus a `SHA256SUMS.txt` checksum file to a GitHub Release. Linux packages are built on `ubuntu-latest`; there is no macOS target.

## `.cflow` project bundle

A project is a folder ending in `.cflow`:

```text
MyDemo.cflow/
├─ project.json     schema v1: source, assets, clips, zooms, cursor, camera, style, audio, webcam, keystrokeHud, telemetry
├─ screen.webm      cursorless screen capture
├─ telemetry.jsonl  normalized pointer/key events in source seconds
├─ webcam.webm      optional
├─ mic.wav          optional 48 kHz mono PCM16
├─ system.wav       optional 48 kHz mono PCM16 (Windows loopback)
└─ assets/          optional imported background image (cover-fit)
```

Projects are stored under `Documents/CursorFlow/Projects/`; exports default to `Documents/CursorFlow/Exports/`.

## Project layout

```text
cursorflow/
├─ electron/            main.ts (windows, capture, IPC, telemetry, export supervisor), preload.ts
├─ native/              CursorTelemetry.cs (compiled .exe is provisioned locally)
├─ src/
│  ├─ assets/           original SVG cursor packs (cursors.ts), bundled Inter + JetBrains Mono woff2
│  ├─ components/       TopBar, CanvasViewport, InspectorPanel, TimelinePanel, RecorderBar, ExportModal, ErrorBoundary, …
│  ├─ engine/           spring, autoZoom, cursorSmooth, simulation, layout, backgrounds, wav, capture,
│  │                    webglRenderer, webcodecsExport/Source/Pure, exportPipeline, demoContent, smoke, shaders/
│  ├─ shared/           ipc.ts, exportSpec.ts (FFmpeg command builders, probes, GIF passes)
│  ├─ store/            useEditorStore, useRecorderStore, useUiStore, simulationCache, actions
│  └─ types/            project.ts (schema, defaults, clip/time helpers, normalizeProject)
├─ e2e/                 Playwright Electron end-to-end suite
├─ tests/               Vitest unit suites (13 files)
├─ scripts/             build-electron, build_icon, dev, ensure_ffmpeg, compile_telemetry, probe_qsv,
│                       smoke_export, smoke_formats, smoke_packaged, sprint2_gate, test_faults, audit
├─ build/               icon.svg + generated icon.png / icon.ico
├─ docs/                architecture, parity matrix/checklist/report, specification, screenshots
├─ .github/             CI + release workflows, issue templates, PR template
├─ electron-builder.yml NSIS/portable Windows + AppImage/deb Linux packaging
├─ bin/                 portable ffmpeg/ffprobe (gitignored, provisioned locally)
└─ run_cursorflow.bat   Windows one-click launcher
```

## Known limitations & documented deviations

- **Electron 37 MessagePort transfer bug (fallback paths only).** The default MP4 export uses the WebCodecs fast path and never sends raw frames over `MessagePort`. WebM, GIF and explicit `libx264` exports still stream RGBA frames through the FFmpeg fallback. On Electron 37, `MessagePort` messages that include an `ArrayBuffer` transfer list arrive with `event.data === null`, so frames are posted as structured clones (one frame in flight with per-frame ack backpressure, 60 s ack timeout). Do not re-add a transfer list to `electron/preload.ts` without re-testing Electron 37.
- **Unsigned binaries.** Neither Windows nor Linux release artifacts are code-signed.
- **No macOS build.** The app targets Windows 11 and Linux; the reference macOS product is not redistributed and macOS-only helpers are not reproduced.
- **Not reproduced** (clean-room `N/A`): free-hand Area/Region recording (use Display/Window + zoom/padding), device-frame overlays, bundled music/wallpaper/cursor libraries (replaced by procedural/original assets) and cloud transcription.
- **Linux runtime verification.** Linux support is implemented through the platform-agnostic Electron path, CI builds/tests on `ubuntu-latest`, and the release workflow builds AppImage + deb there; interactive capture and the packaged Linux binaries were not executed on the Windows 11 test host.
- **Hardware-only capture paths.** Microphone → `mic.wav`, webcam → `webcam.webm` and physical-device sync are implemented and unit-tested, but the automated gates ran without physical microphone/webcam hardware.
- **GIF timing.** GIF stores frame delays in 10 ms units, so a 30 fps timeline reports ~33.3 fps average in ffprobe while containing the same 180 frames over ~6 s.

## Community & contributing

Contributions are welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md) for setup, coding guidelines and the verification matrix, and [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) for community expectations. Report security issues privately as described in [`SECURITY.md`](SECURITY.md).

Documentation:

- [`docs/PARITY_COVERAGE_REPORT.md`](docs/PARITY_COVERAGE_REPORT.md) — production-readiness report: gate results, benchmarks, architecture notes and honest limitations.
- [`docs/PARITY_CHECKLIST.md`](docs/PARITY_CHECKLIST.md) — tracked parity items with verification status.
- [`docs/REA_PARITY_MATRIX.md`](docs/REA_PARITY_MATRIX.md) — clean-room functional/UX/physics parity matrix and evidence boundary.
- [`docs/REA_SPEC.md`](docs/REA_SPEC.md) — clean-room behavioral specification.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — process model, IPC, simulation, compositor and export pipeline.

## License

MIT — see [`LICENSE`](LICENSE).
