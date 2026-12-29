<div align="center">
  <img src="docs/assets/hero.svg" alt="CursorFlow — open-source, local-first screen recorder and demo video editor" width="100%" />
</div>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-3B82F6.svg" /></a>
  <a href="https://github.com/assaduzzaman2005/cursorflow/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/assaduzzaman2005/cursorflow/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="https://github.com/assaduzzaman2005/cursorflow/actions/workflows/release.yml"><img alt="Release workflow" src="https://github.com/assaduzzaman2005/cursorflow/actions/workflows/release.yml/badge.svg" /></a>
  <a href="https://github.com/assaduzzaman2005/cursorflow/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/assaduzzaman2005/cursorflow?display_name=tag&sort=semver" /></a>
  <img alt="Platform: Windows 11 | Linux" src="https://img.shields.io/badge/platform-Windows%2011%20%7C%20Linux-0078D6" />
  <img alt="Electron 37" src="https://img.shields.io/badge/Electron-37-47848F?logo=electron&logoColor=white" />
  <img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-34D399.svg" />
</p>

<h3 align="center">Record once. Publish something polished.</h3>

<p align="center">
  <strong>Open-source, local-first screen recorder and studio-grade demo editor for Windows 11 and Linux.</strong><br/>
  Capture a display or window cursor-free, then shape it with click-triggered auto-zoom,<br/>
  spring-physics camera motion, an original vector cursor, WebGL2 compositing, a multi-track<br/>
  timeline and fast H.264 export — entirely on your machine.
</p>

<p align="center">
  <a href="#download-and-install"><strong>Download</strong></a> ·
  <a href="#quick-start-from-source"><strong>Quick start</strong></a> ·
  <a href="docs/USER_GUIDE.md"><strong>User guide</strong></a> ·
  <a href="#how-it-works"><strong>How it works</strong></a> ·
  <a href="#verification"><strong>Verification</strong></a> ·
  <a href="#build-and-package"><strong>Build</strong></a> ·
  <a href="CONTRIBUTING.md"><strong>Contributing</strong></a>
</p>

> **Clean-room notice.** CursorFlow is an original MIT-licensed implementation informed by a read-only study of a reference macOS screen-recording product. No reference code, binaries, wallpapers, cursors, audio, fonts or device art were copied or reused. Every cursor, mesh background, demo clip, sound, icon and illustration is original. See [`docs/REA_PARITY_MATRIX.md`](docs/REA_PARITY_MATRIX.md) for the evidence boundary and documented substitutions.

---

## Table of contents

| Get started | Learn | Build & ship | Community |
|---|---|---|---|
| [Highlights](#highlights) | [How it works](#how-it-works) | [Verification](#verification) | [Documentation](#documentation) |
| [Screenshots](#screenshots) | [Using CursorFlow](#using-cursorflow) | [Build and package](#build-and-package) | [Community and contributing](#community-and-contributing) |
| [Download and install](#download-and-install) | [Troubleshooting and FAQ](#troubleshooting-and-faq) | [Project layout](#project-layout) | [License and credits](#license-and-credits) |
| [Quick start from source](#quick-start-from-source) | [Known limitations](#known-limitations-and-documented-deviations) | [The .cflow bundle](#the-cflow-project-bundle) | |

---

## Highlights

| Area | What CursorFlow does |
|---|---|
| **Cursor-free capture** | Electron 37 with Windows Graphics Capture (`WebRtcAllowWgcDesktopCapturer`) or Linux PipeWire/XDG portal through `desktopCapturer` + `getDisplayMedia({ cursor: "never" })`. Records 30/60 fps WebM (VP9 → VP8 fallback), optional microphone → `mic.wav`, Windows loopback system audio → `system.wav`, optional webcam → `webcam.webm`, countdown Off/3 s/5 s and a recorder toggle (`Ctrl+Shift+R`). |
| **Win32 telemetry helper** | `native/CursorTelemetry.exe` compiles with the inbox .NET Framework `csc.exe` — no Visual Studio Build Tools or admin rights. DPI-aware low-level mouse/keyboard hooks, cursor-shape matching, DWM window bounds and normalised JSONL over stdout. Linux falls back to empty telemetry so projects remain fully editable. |
| **Deterministic motion engine** | 240 Hz fixed-step spring tables (`Slow 110/22`, `Mellow 180/26` default, `Quick 280/30`, `Rapid 420/34`), click clustering (`2.5 s`, `0.25` centroid), `-0.35 s / +1.35 s` lead/tail, `2.0×` default zoom (`1.25–3.5×`), camera follow dead-zone, cursor smoothing, idle fade, velocity tilt, click ripple and press springs. Preview and export sample the exact same table. |
| **WebGL2 compositor** | Procedural mesh (8 original presets), solid, image or checker background → double-layer SDF shadow → rounded screen with 12-tap velocity motion blur and glass border → click ripples → original vector cursor (3 packs × 10 shapes) → webcam PiP with SDF shape and automatic shrink → Canvas2D keycap HUD. |
| **Editor UI** | Obsidian matte interface, zoomable timeline with scrub, split, trim, speed `0.5×/1×/1.5×/2×`, ripple delete, draggable/resizable amber zoom blocks with a live time tooltip, click diamonds, audio waveforms, 100-step undo/redo with 700 ms coalescing, project menu with recent folders, and a shortcuts cheat-sheet (`?` / `F1`). |
| **Fast export** | MP4 (H.264) defaults to a **WebCodecs fast path**: sequential `VideoDecoder` over the recording, WebGL2 canvas fed directly into a hardware-preferred `VideoEncoder`, `mp4-muxer`, and an FFmpeg `-c:v copy` audio remux. A 6 s 1080p60 project exports in **~9 seconds** with zero GPU readback and no raw-frame IPC. If hardware encoding fails, CursorFlow invalidates the cached QSV probe and retries once automatically with `libx264`. WebM (VP9 + Opus) and two-pass GIF use the FFmpeg pipeline. |
| **Resilient by design** | Cancelling kills the encoder child, deletes partial output and removes temp files. Corrupt or incomplete project folders show clear errors without replacing the open project. A React error boundary catches renderer crashes with a recoverable fallback UI. |
| **Sample Demo** | A deterministic 6.0 s 1080p60 synthetic recording with click clusters, synthesised audio and automatic zooms — instant exploration and the fixture for every automated gate. |
| **MIT & local-first** | No accounts, no telemetry uploads, no cloud, no ads. Everything ships in one Electron app with a sandboxed renderer and a strict Content-Security-Policy. |

## Screenshots

![CursorFlow editor with the Sample Demo project loaded](docs/screenshots/studio-editor.png)

| Timeline editing with live zoom tooltip | Export dialog |
|---|---|
| ![Timeline zoom editing](docs/screenshots/timeline-zoom.png) | ![Export modal](docs/screenshots/export-modal.png) |

## Download and install

Prebuilt artifacts are attached to [GitHub Releases](https://github.com/assaduzzaman2005/cursorflow/releases) whenever a `v*.*.*` tag is pushed (see [`.github/workflows/release.yml`](.github/workflows/release.yml)). Each release includes a `SHA256SUMS.txt` file.

| Platform | Artifact | Install |
|---|---|---|
| Windows 11 (x64) | `CursorFlow-Setup-<version>.exe` | NSIS installer — choose the install folder; creates Start Menu and desktop shortcuts. |
| Windows 11 (x64) | `CursorFlow-Portable-<version>.exe` | Single-file portable executable — no installation required. |
| Linux (x64) | `CursorFlow-<version>-linux-x86_64.AppImage` | `chmod +x` and run. |
| Linux (x64) | `CursorFlow-<version>-linux-amd64.deb` | `sudo apt install ./CursorFlow-<version>-linux-amd64.deb` |

Packaged builds bundle `ffmpeg`/`ffprobe` and, on Windows, `CursorTelemetry.exe` under the app's `resources/` folder — no first-run download is needed.

**Verify a download:**

```powershell
# Windows PowerShell
Get-FileHash .\CursorFlow-Setup-1.0.0.exe -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

```bash
# Linux
sha256sum -c SHA256SUMS.txt
```

> **Unsigned builds.** Release artifacts are not code-signed (no signing certificate is provisioned in CI). Windows SmartScreen may warn — use **More info → Run anyway**, or [build from source](#quick-start-from-source). Linux AppImages may need `libfuse2`; if FUSE is unavailable run with `--appimage-extract-and-run` or install the `.deb`.

**Requirements**

| | Minimum | Notes |
|---|---|---|
| OS | Windows 11 x64, or Linux x64 | No macOS target. |
| Node.js (from source) | 20.19+ or 22.12+ | Developed on Node 24. |
| Build tools | None | Windows telemetry helper uses the inbox .NET Framework `csc.exe`. |
| Disk | ~500 MB for `node_modules`, Electron and FFmpeg | Packaged builds are self-contained. |

## Quick start from source

### Windows 11

```powershell
git clone https://github.com/assaduzzaman2005/cursorflow.git
cd cursorflow
npm install
npm run setup:win        # fetch portable bin\ffmpeg.exe + bin\ffprobe.exe, compile native\CursorTelemetry.exe
npm run build            # typecheck + Vite renderer + esbuild main/preload
npm start                # launch Electron
```

`run_cursorflow.bat` is a one-click launcher that installs dependencies, provisions binaries, builds and launches. `npm run setup:win` downloads a portable Gyan.dev FFmpeg zip into `bin/`; if the download is blocked it copies an existing `ffmpeg`/`ffprobe` from `PATH`, or set `CURSORFLOW_FFMPEG_URL` to an alternative zip URL.

### Linux

```bash
# Debian/Ubuntu example — install an FFmpeg built with libx264, libvpx-vp9 and libopus
sudo apt install ffmpeg
git clone https://github.com/assaduzzaman2005/cursorflow.git
cd cursorflow
npm install
npm run ensure:ffmpeg   # copies system ffmpeg + ffprobe into bin/
npm run build
npm start               # if Chromium sandboxing is restricted: ELECTRON_DISABLE_SANDBOX=1 npm start
```

Linux notes:

- Screen capture uses Chromium's PipeWire/XDG desktop portal on Wayland (install `xdg-desktop-portal` + `pipewire`) or X11 capture on Xorg. Use **Display** or **Window** sources in the Recorder.
- `CursorTelemetry.exe` is Windows-only. On Linux the recorder still works; telemetry is empty, the cursor is hidden during capture, and you can add manual zooms (`Z` / double-click the zoom lane) or open/import projects.
- System-audio loopback is Windows-only and the toggle is disabled on Linux; microphone capture, webcam capture and audio import/export work.
- Intel Quick Sync is unavailable by default; the encoder probe falls back to `libx264` automatically. WebM (`libvpx-vp9` + `libopus`) and GIF use the same FFmpeg.

### Your first 60 seconds

1. Run `npm start` and click **Load Sample Project** on the landing screen.
2. Press `Space` to preview, click an amber zoom block in the timeline and drag its edges, or click **Auto-zoom** to rebuild zoom blocks from click telemetry.
3. Press `Ctrl+E`, keep **MP4 · 1080p · 60 fps · Auto** and click **Export** — the result lands in `Documents/CursorFlow/Exports/`.

Dev loop: `npm run dev` (Vite dev server + Electron with hot reload) and `npm run test:watch`.

## How it works

<div align="center">
  <img src="docs/assets/workflow.svg" alt="Animated CursorFlow workflow: Capture → Auto-zoom → Shape → Export" width="100%" />
</div>

1. **Capture** — `desktopCapturer` lists displays and windows; `getDisplayMedia` records without the OS cursor. The telemetry helper streams pointer, click, key and cursor-shape events aligned to the recording clock.
2. **Auto-zoom** — clicks within 2.5 s and 0.25 of their centroid merge into zoom blocks with lead-in/lead-out padding. A 240 Hz spring simulation integrates camera position, velocity and zoom, sampled identically by preview and export.
3. **Shape** — the same WebGL2 compositor renders background, framing, shadow, motion blur, ripples, vector cursor, webcam PiP and keystroke HUD in both the live preview and every export path.
4. **Export** — MP4 uses WebCodecs when possible (no readback, no raw frames over IPC); other formats and explicit x264 use the FFmpeg raw-frame pipeline with per-frame backpressure. Cancellation and cleanup are symmetric on both paths.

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
- **Preload** (`electron/preload.ts`) exposes a narrow typed `window.cursorflow` API through `contextBridge`; the renderer runs with `contextIsolation: true`, `nodeIntegration: false` and a strict production Content-Security-Policy.
- **Renderer** (`src/`) holds the Zustand project/history store, deterministic simulation, WebGL2 compositor, editor UI and both export drivers. Preview and export share the same simulation table and renderer.
- **Bundled tools** — `bin/ffmpeg`/`ffprobe` and `native/CursorTelemetry.exe`; `findBinary()` resolves them from the repo in development and from `resources/` in packaged builds.

Full details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### Export pipeline at a glance

| Path | Used for | How it works |
|---|---|---|
| **WebCodecs fast path** (`auto` / QSV MP4) | Default MP4 export | Demux the recording once to IVF with FFmpeg (`-c:v copy`) → sequential WebCodecs `VideoDecoder` → WebGL2 compositing → `new VideoFrame(canvas)` → hardware-preferred `VideoEncoder` → `mp4-muxer` positional writes to a temp MP4 → FFmpeg `-c:v copy` remux with AAC audio and `+faststart` |
| **FFmpeg raw-frame fallback** | Explicit `libx264`, QSV retry, WebM, GIF | Render each frame with the same simulator/compositor → `readPixels` → structured-clone RGBA frame over `MessagePort` with per-frame backpressure ack → FFmpeg (`libx264 -crf 18`, VP9 + Opus, or two-pass GIF palette) |

<div align="center">
  <img src="docs/assets/export-benchmark.svg" alt="Animated benchmark: export wall time dropped from 83.04 s to 9.23 s — 9.0× faster" width="100%" />
</div>

**Measured speed-up** for the 6 s 1920×1080@60 Sample Demo (360 frames) on the Windows 11 test host:

| Metric | Before (FFmpeg QSV raw pipe) | After (WebCodecs + remux) |
|---|---:|---:|
| Export wall time | 72.05 s (83.04 s initial) | **9.23 s** |
| Profiled export total | 70,840 ms | **7,624 ms** |
| Source seek/decode | 42,322 ms | **514 ms** |
| GPU readback (`readPixels`) | 5,953 ms | **0 ms** |
| Frame transport | 22,098 ms | **5,496 ms** |

The full before/after profile, ffprobe results and format smoke timings are recorded in [`docs/PARITY_COVERAGE_REPORT.md`](docs/PARITY_COVERAGE_REPORT.md).

## Using CursorFlow

The complete step-by-step manual is [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) — recording, editor tour, every inspector control, export options, project bundles and troubleshooting. Quick reference:

- **Record** — click **Record** (or `Ctrl+Shift+R`), choose Display or Window, set name, 30/60 fps, countdown, system audio, microphone and webcam PiP, then **Start recording**. Stop to save a `.cflow` project and open it in the editor.
- **Edit** — **Auto-zoom** turns click telemetry into amber zoom blocks; drag blocks to move, drag edges to resize, select a block then click the preview to set its target. `S` splits the selected clip, `Z` adds a 2 s zoom at the playhead, `Delete` removes the selection, speed buttons set `0.5×/1×/1.5×/2×`, `Ctrl+Z` / `Ctrl+Shift+Z` undo and redo.
- **Style** — six inspector tabs: **Background** (8 mesh presets, solid, image, checker, framing, shadow, aspect), **Zoom & Motion** (spring preset, zoom depth, motion blur, per-zoom spring), **Cursor** (3 original packs, size, smoothing, tilt, ripple, press scale, idle hide), **Audio** (system/mic mute, volume, noise gate), **Webcam** (show, corner, shape, size, auto-shrink, mirror), **Keystrokes** (HUD position and duration).
- **Export** — `Ctrl+E` opens the Export dialog: MP4, WebM or GIF; 720p → 4K; 30/60 fps; 16:9, 9:16, 1:1 or 4:3; Standard/High/Small file; encoder Auto/QSV/x264. Output defaults to `Documents/CursorFlow/Exports/<Project>-<timestamp>.<ext>`.

### Keyboard shortcuts

| Playback | | Editing | |
|---|---|---|---|
| `Space` | Play / pause | `S` | Split selected clip at playhead |
| `←` / `→` | Step one frame | `Z` | Add 2 s zoom block at playhead |
| `Home` / `End` | Jump to start / end | `Delete` | Remove zoom block / ripple-delete clip |
| `Ctrl+Shift+R` | Open recorder, start or stop | `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / redo |
| **Timeline** | | `Ctrl+S` | Save project |
| `Ctrl+Wheel` | Zoom around pointer | **General** | |
| `Wheel` | Scroll horizontally | `Ctrl+E` | Open Export dialog |
| Double-click zoom lane | Add zoom block | `?` / `F1` | Toggle shortcuts panel |
| Click block → click preview | Lock zoom target | `Esc` | Close dialog / cancel countdown |

## Verification

Every gate runs locally and in CI; exact numbers and logs are recorded in [`docs/PARITY_COVERAGE_REPORT.md`](docs/PARITY_COVERAGE_REPORT.md).

| Command | What it verifies |
|---|---|
| `npm test` | 13 Vitest suites / 238 tests — springs, auto-zoom, cursor smoothing, simulation, store history/editing, export specs, WebCodecs helpers, WAV, layout, backgrounds, project schema and demo content. |
| `npm run build` | `tsc` typecheck for renderer and Electron configs, Vite production bundle with strict CSP, esbuild `dist-electron/main.cjs` + `preload.cjs`. |
| `npm run test:e2e` | Playwright drives the real production Electron app (12 tests): Sample Demo load and WebGL pixel variance; every inspector tab and slider repaints the canvas; timeline scrub, auto-zoom, drag/resize tooltips, split, undo/redo; Project menu and Export modal layout at 1280×720 and 1920×1080 with zero overflow; UI MP4 export; captures the three screenshots above; asserts zero `pageerror`/`console.error`. |
| `npm run test:faults` | Failure-mode gate (12 checks): forced QSV failure triggers one automatic `libx264` retry with a valid MP4 and invalidates the encoder cache; cancelling at ~30 % on both the FFmpeg and WebCodecs paths leaves zero orphan `ffmpeg.exe`/`CursorTelemetry.exe` processes, zero temp files and no partial output; missing/empty telemetry, zero clicks, missing audio/screen media, corrupt `project.json` and missing bundles are handled gracefully; the React error boundary renders a fallback and recovers via **Try again**. |
| `npm run smoke` | Headless Sample Demo export at 1920×1080@60 → ffprobe-verified H.264/AAC MP4. |
| `npm run smoke:formats` | WebM (VP9 + Opus), GIF (two-pass palette) and MP4 forced to `libx264` at 1280×720@30, all ffprobe-verified. |
| `npm run probe:qsv` | Real one-second `h264_qsv` testsrc encode with automatic `libx264` fallback probe. |
| `npm run gate:sprint2` | Real ~2 s WGC screen capture with telemetry, loopback audio and `.cflow` bundle validation (requires an interactive Windows desktop session). |
| `native\CursorTelemetry.exe --self-test` | Helper emits valid normalised JSONL events (`move`, `down`, `up`, `key`, shapes, coordinates in `[0,1]`). |
| `npm run audit` | Open-source hygiene audit (39 checks): no proprietary brand strings, local paths, secrets, reference installers, scratch folders, tracked binaries or test exports; required community files, workflows, icons and screenshots are present. |
| `npm run dist:win` / `npm run dist:linux` | Builds installers into `release/` (NSIS + portable `.exe` on Windows; AppImage + `.deb` on Linux). |
| `npm run smoke:packaged` | Launches `release/win-unpacked/CursorFlow.exe` (or `linux-unpacked/cursorflow`) in an isolated data root, checks that FFmpeg/ffprobe and `CursorTelemetry.exe` resolve from bundled `resources/`, verifies `app.asar` contents, runs the helper self-test, renders the Sample Demo preview, exports an MP4 through the UI, validates it with the bundled ffprobe and fails on any missing-module/asar/preload error. |

**Latest gate results** (v1.0.0, Windows 11 test host):

| Gate | Result |
|---|---|
| `npm test` | 13 files / 238 tests passed (10.9 s) |
| `npm run build` | PASS — 1688 modules; 414.47 kB JS, 44.76 kB CSS; `main.cjs` 57.8 kB, `preload.cjs` 5.8 kB |
| `npm run test:e2e` | 12 / 12 passed (1.1 min), zero `pageerror`/`console.error` |
| `npm run test:faults` | 12 / 12 checks passed (104.1 s) |
| `npm run dist:win` + `npm run smoke:packaged` | Setup 162,187,931 B + Portable 150,404,236 B; 1.16 MB `app.asar`; packaged smoke **PASS** (H.264/AAC 1280×720, 180 frames, 6.000 s) |
| `npm run audit` | 39 / 39 checks passed over 114 tracked files |

Optional environment overrides for smokes and capture: `CURSORFLOW_SMOKE_OUT`, `CURSORFLOW_SMOKE_FPS`, `CURSORFLOW_SMOKE_FORMAT` (`mp4|webm|gif`), `CURSORFLOW_SMOKE_WIDTH`, `CURSORFLOW_SMOKE_HEIGHT`, `CURSORFLOW_SMOKE_QUALITY`, `CURSORFLOW_SMOKE_ENCODER` (`auto|h264_qsv|libx264`), `CURSORFLOW_SMOKE_TIMEOUT_MS`, `CURSORFLOW_CAPTURE_MS`, `CURSORFLOW_CAPTURE_MODE`, `CURSORFLOW_CAPTURE_TIMEOUT_MS`, `CURSORFLOW_REQUIRE_MIC`, `CURSORFLOW_REQUIRE_WEBCAM`, `CURSORFLOW_USER_DATA_DIR`, `CURSORFLOW_DATA_DIR`.

## Build and package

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

Packaging is configured in [`electron-builder.yml`](electron-builder.yml): app code is bundled into `dist/` and `dist-electron/` (esbuild externalises only Electron), `node_modules` is explicitly excluded from `app.asar` so it ships only `dist/`, `dist-electron/` and `package.json` (~1.2 MB), and `extraResources` places FFmpeg/ffprobe and the Windows telemetry helper under `resources/`. The original app icon lives in `build/icon.svg`; committed `build/icon.png` (512 px) and `build/icon.ico` (16–256 px) are generated from it with `npm run build:icon` (uses the installed Electron runtime as the SVG rasteriser).

**Continuous integration and releases**

- [`ci.yml`](.github/workflows/ci.yml) runs `npm run audit`, `npm test` and `npm run build` on `windows-latest` and `ubuntu-latest` for every push and pull request to `main` (plus the telemetry helper compile on Windows).
- [`release.yml`](.github/workflows/release.yml) runs on `v*.*.*` tags: Windows builds the NSIS installer and portable executable, Linux builds the AppImage and `.deb`, and the publish job generates `SHA256SUMS.txt` and attaches all artifacts to the GitHub Release.

```bash
# Cut a release from a clean main branch
git tag -a v1.0.0 -m "CursorFlow v1.0.0"
git push origin v1.0.0
```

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
├─ docs/                user guide, architecture, parity matrix/checklist/report, specification,
│  ├─ assets/           animated SVG banner, workflow and benchmark used in this README
│  └─ screenshots/      real app captures regenerated by the E2E suite
├─ .github/             CI + release workflows, issue templates, PR template
├─ electron-builder.yml NSIS/portable Windows + AppImage/deb Linux packaging
├─ bin/                 portable ffmpeg/ffprobe (gitignored, provisioned locally)
└─ run_cursorflow.bat   Windows one-click launcher
```

## The `.cflow` project bundle

A project is a folder ending in `.cflow`:

```text
MyDemo.cflow/
├─ project.json     schema v1: source, assets, clips, zooms, cursor, camera, style, audio, webcam, keystrokeHud, telemetry
├─ screen.webm      cursorless screen capture
├─ telemetry.jsonl  normalised pointer/key events in source seconds
├─ webcam.webm      optional
├─ mic.wav          optional 48 kHz mono PCM16
├─ system.wav       optional 48 kHz mono PCM16 (Windows loopback)
└─ assets/          optional imported background image (cover-fit)
```

Projects are stored under `Documents/CursorFlow/Projects/`; exports default to `Documents/CursorFlow/Exports/`. See [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md#9-project-bundles-and-data-locations) for the telemetry format and backup tips.

## Troubleshooting and FAQ

| Symptom | Fix |
|---|---|
| Export fails with FFmpeg missing / `ENOENT` | From source, run `npm run setup:win` (Windows) or `npm run ensure:ffmpeg` (Linux). Packaged builds bundle both binaries under `resources/` — reinstall if missing. |
| Hardware H.264 export failed | CursorFlow automatically retries once with `libx264` and updates the encoder cache. Choose **Encoder → x264** to skip hardware probing; click the encoder chip in the top bar to re-probe. |
| Windows SmartScreen warning | Builds are unsigned. Verify SHA-256 against `SHA256SUMS.txt`, then **More info → Run anyway**. |
| Linux: empty capture list / black video | Install `xdg-desktop-portal` + `pipewire` (Wayland) or check `DISPLAY` (Xorg); press **Refresh** in the Recorder. Try capturing the Display instead of a window. |
| Linux: no cursor or auto-zooms | `CursorTelemetry.exe` is Windows-only. Add zooms with `Z` or the zoom lane; the capture itself is still cursor-free. |
| `npm start` fails on Linux with a sandbox error | Run `ELECTRON_DISABLE_SANDBOX=1 npm start` or configure unprivileged user namespaces. |
| AppImage does not start | `chmod +x` the file; install `libfuse2` or run with `--appimage-extract-and-run`; the `.deb` is an alternative. |
| Exported file has no audio | At least one of System/Mic must exist, be unmuted and have volume above zero. The Export dialog warns when audio will be omitted; GIF never has audio. |

More answers — capture devices, timeline editing, project bundles, env overrides — are in the [User Guide](docs/USER_GUIDE.md#10-troubleshooting-and-faq).

## Known limitations and documented deviations

- **Electron 37 MessagePort transfer bug (fallback paths only).** The default MP4 export uses the WebCodecs fast path and never sends raw frames over `MessagePort`. WebM, GIF and explicit `libx264` exports still stream RGBA frames through the FFmpeg fallback. On Electron 37, `MessagePort` messages that include an `ArrayBuffer` transfer list arrive with `event.data === null`, so frames are posted as structured clones (one frame in flight with per-frame ack backpressure, 60 s ack timeout). Do not re-add a transfer list to `electron/preload.ts` without re-testing Electron 37.
- **Unsigned binaries.** Neither Windows nor Linux release artifacts are code-signed.
- **No macOS build.** The app targets Windows 11 and Linux; the reference macOS product is not redistributed and macOS-only helpers are not reproduced.
- **Not reproduced** (clean-room `N/A`): free-hand Area/Region recording (use Display/Window + zoom/padding), device-frame overlays, bundled music/wallpaper/cursor libraries (replaced by procedural/original assets) and cloud transcription.
- **Linux runtime verification.** Linux support is implemented through the platform-agnostic Electron path, CI tests on `ubuntu-latest`, and the release workflow builds the AppImage + `.deb` there; interactive Linux capture was not executed on the Windows 11 test host.
- **Hardware-only capture paths.** Microphone → `mic.wav`, webcam → `webcam.webm` and physical-device sync are implemented and unit-tested, but the automated gates ran without physical microphone/webcam hardware.
- **GIF timing.** GIF stores frame delays in 10 ms units, so a 30 fps timeline reports ~33.3 fps average in ffprobe while containing the same 180 frames over ~6 s.

## Documentation

| Document | Contents |
|---|---|
| [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) | Complete instructions: install, guided tour, recording, timeline editing, inspector reference, shortcuts, export, project bundles, troubleshooting, FAQ. |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Process model, IPC and security, simulation, WebGL2 compositor, export pipeline, packaging and testing architecture. |
| [`docs/PARITY_COVERAGE_REPORT.md`](docs/PARITY_COVERAGE_REPORT.md) | Production-readiness report: gate evidence, before/after export profiler, test inventories, packaging and audit results, honest limitations. |
| [`docs/PARITY_CHECKLIST.md`](docs/PARITY_CHECKLIST.md) | Tracked parity items with verification status. |
| [`docs/REA_PARITY_MATRIX.md`](docs/REA_PARITY_MATRIX.md) | Clean-room functional/UX/physics parity matrix and evidence boundary. |
| [`docs/REA_SPEC.md`](docs/REA_SPEC.md) | Clean-room behavioural specification and collected evidence notes. |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Development setup, coding guidelines, verification matrix and pull-request process. |
| [`SECURITY.md`](SECURITY.md) | Private vulnerability reporting and supported versions. |
| [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) | Community expectations (Contributor Covenant). |
| [`LICENSE`](LICENSE) | MIT license. |

## Community and contributing

Contributions are welcome — bug reports, docs fixes, tests, platform fixes and focused features. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), follow the [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), and report security issues privately as described in [`SECURITY.md`](SECURITY.md). Use the issue templates for reproducible bugs and feature requests; never attach proprietary installers, extracted assets or reference-product material.

If CursorFlow saves you time, consider starring the repository and sharing the release with someone who records demos.

## License and credits

MIT — see [`LICENSE`](LICENSE). All shipped source, cursors, backgrounds, demo assets, text, animated SVG illustrations and UI were authored for CursorFlow under MIT. Bundled **Inter** and **JetBrains Mono** fonts are licensed under the SIL Open Font License 1.1. The reference macOS installer is neither bundled nor required at runtime; no proprietary names, paths, code or assets are tracked.
