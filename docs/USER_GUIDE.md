# CursorFlow User Guide

**CursorFlow 1.0.0** is an open-source, local-first screen recorder and demo-video editor for Windows 11 and Linux. You record a display or window **cursor-free**, and CursorFlow rebuilds the pointer, click ripples, smooth auto-zooms, camera springs, keystroke callouts and audio into a polished demo — then exports it locally as MP4, WebM or GIF.

This guide covers installing, recording, editing, exporting, keyboard shortcuts, project files, troubleshooting and verification. For architecture and benchmark details see [`ARCHITECTURE.md`](ARCHITECTURE.md) and [`PARITY_COVERAGE_REPORT.md`](PARITY_COVERAGE_REPORT.md).

---

## Contents

1. [Install and launch](#1-install-and-launch)
2. [Guided tour](#2-guided-tour)
3. [Recording a demo](#3-recording-a-demo)
4. [Opening projects and the Sample Demo](#4-opening-projects-and-the-sample-demo)
5. [Editing on the timeline](#5-editing-on-the-timeline)
6. [Inspector tabs reference](#6-inspector-tabs-reference)
7. [Keyboard shortcuts](#7-keyboard-shortcuts)
8. [Exporting](#8-exporting)
9. [Project bundles and data locations](#9-project-bundles-and-data-locations)
10. [Troubleshooting and FAQ](#10-troubleshooting-and-faq)
11. [Privacy, clean-room and license](#11-privacy-clean-room-and-license)

---

## 1. Install and launch

### Option A — Download a prebuilt release (recommended)

Open the [Releases page](https://github.com/assaduzzaman2005/cursorflow/releases) and download the artifact for your platform. Each release includes a `SHA256SUMS.txt` file.

| Platform | File | Install |
|---|---|---|
| Windows 11 (x64) | `CursorFlow-Setup-<version>.exe` | Run the installer. Choose an install folder, then launch **CursorFlow** from the Start Menu or desktop shortcut. |
| Windows 11 (x64) | `CursorFlow-Portable-<version>.exe` | Single-file portable executable — double-click to run, no installation required. |
| Linux (x64) | `CursorFlow-<version>-linux-x86_64.AppImage` | `chmod +x CursorFlow-*-linux-*.AppImage` then run it. |
| Linux (x64) | `CursorFlow-<version>-linux-amd64.deb` | `sudo apt install ./CursorFlow-*-linux-*.deb`, then launch **CursorFlow** from your app menu or run `cursorflow`. |

Packaged builds already bundle `ffmpeg` and `ffprobe` (and `CursorTelemetry.exe` on Windows) under the app's `resources/` folder — no first-run download is needed.

Verify your download before running it:

```powershell
# Windows PowerShell
Get-FileHash .\CursorFlow-Setup-1.0.0.exe -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

```bash
# Linux
sha256sum -c SHA256SUMS.txt
```

> **Unsigned builds.** Release artifacts are not code-signed. Windows SmartScreen may show a warning — choose **More info → Run anyway**, or build from source. Linux AppImages may need `libfuse2` on some distributions; if FUSE is unavailable, run with `--appimage-extract-and-run` or install the `.deb` package.

### Option B — Run from source

Prerequisites: **Node.js 20.19+ or 22.12+** (developed on Node 24), npm, and on Windows 11 the built-in .NET Framework `csc.exe` (no Visual Studio Build Tools or admin rights needed).

**Windows 11**

```powershell
git clone https://github.com/assaduzzaman2005/cursorflow.git
cd cursorflow
npm install
npm run setup:win     # fetch portable FFmpeg into bin\, compile native\CursorTelemetry.exe
npm run build         # typecheck + Vite renderer + esbuild main/preload
npm start             # launch Electron
```

A one-click launcher, `run_cursorflow.bat`, installs dependencies, provisions binaries, builds and launches. If the FFmpeg download is blocked, `setup:win` falls back to copying an existing `ffmpeg`/`ffprobe` from `PATH`; alternatively set `CURSORFLOW_FFMPEG_URL` to a portable ZIP URL.

**Linux (Debian/Ubuntu example)**

```bash
sudo apt install ffmpeg        # build with libx264, libvpx-vp9 and libopus
git clone https://github.com/assaduzzaman2005/cursorflow.git
cd cursorflow
npm install
npm run ensure:ffmpeg          # copy system ffmpeg + ffprobe into bin/
npm run build
npm start                      # if Chromium sandboxing is restricted: ELECTRON_DISABLE_SANDBOX=1 npm start
```

For development with hot reload use `npm run dev`; for the full verification matrix see [Verification](#verification-commands) below and [`CONTRIBUTING.md`](../CONTRIBUTING.md).

---

## 2. Guided tour

![CursorFlow editor with the Sample Demo project loaded](screenshots/studio-editor.png)

The editor is organized into five regions:

| Region | What it does |
|---|---|
| **Top bar** | **Project** menu (open, save, save as, close, recent folders, current folder), editable project name, **Undo/Redo**, **Auto-zoom** (rebuild zoom blocks from click telemetry), **Add zoom**, encoder status chip (click to re-probe), keyboard shortcuts button, **Save**, **Record** and **Export**. |
| **Preview canvas** | WebGL2 output of the real compositor. Click an empty area while a zoom block is selected to lock that spot as the zoom target. |
| **Inspector** | Six tabs: **Background**, **Zoom & Motion**, **Cursor**, **Audio**, **Webcam**, **Keystrokes** (see [section 6](#6-inspector-tabs-reference)). |
| **Timeline** | Playback transport, **Split**, clip **Speed** (0.5× / 1× / 1.5× / 2×), delete, zoom slider/fit, zoom-block lane, video clip lane, click markers, keystroke markers and audio waveform lanes. |
| **Recorder** | Floating panel opened from **Record** or the global `Ctrl+Shift+R` shortcut. |

The status chip in the top bar shows the probed H.264 encoder (for example `QSV` or `x264`). Click it to re-run the probe; the result is cached between sessions.

---

## 3. Recording a demo

1. Click **Record** in the top bar (or press `Ctrl+Shift+R`). The Recorder panel opens.
2. Choose **Display** or **Window** under *Capture source*, then pick a thumbnail. Use **Refresh** to re-scan sources. Double-clicking a source starts recording immediately.
3. Set the options:
   - **Project name** — the new `.cflow` project folder name (default `Recording`).
   - **Frame rate** — `30 fps` or `60 fps`.
   - **Countdown** — `Off`, `3 s` or `5 s` before capture starts.
   - **System audio** — Windows loopback capture (`system.wav`). Disabled on Linux.
   - **Microphone** — voice-over track (`mic.wav`) with an optional noise gate in the editor.
   - **Webcam picture-in-picture** — presenter camera (`webcam.webm`).
4. Click **Start recording**. During the countdown, switch to the window or app you want to show; press `Esc` to cancel the countdown.
5. While recording, the floating recorder bar shows the timer, telemetry event counter and a **Stop** button. Press `Ctrl+Shift+R` to open the recorder or start/stop capture. On Windows the shortcut is registered globally (it works while CursorFlow is in the background); on Linux/Wayland global shortcuts depend on the desktop portal, so use it while CursorFlow is focused or click **Record**.
6. Click **Stop** (or press `Ctrl+Shift+R`). CursorFlow saves the recording as a `.cflow` project under `Documents/CursorFlow/Projects/` and opens it in the editor.

Capture is **cursor-free**: the native cursor is excluded from the video (`getDisplayMedia({ cursor: "never" })`), and CursorFlow redraws an original vector cursor from telemetry in post.

**Platform notes**

- **Windows 11** uses Windows Graphics Capture. The bundled Win32 helper `native/CursorTelemetry.exe` records mouse movement, clicks, button/key events, cursor shape and (for displays) window bounds into `telemetry.jsonl`. It is compiled with the inbox .NET Framework compiler and needs no admin rights.
- **Linux** uses PipeWire/XDG desktop portal on Wayland (install `xdg-desktop-portal` and `pipewire`) or X11 capture on Xorg. The telemetry helper is Windows-only: Linux recordings have empty telemetry, so the cursor is not redrawn and auto-zoom blocks are not generated automatically — add zooms manually with `Z`, the **Add zoom** button, or by double-clicking the zoom lane. System-audio loopback is Windows-only; microphone, webcam and audio import/export still work.
- **Microphone/webcam hardware** is optional. If a device fails or is busy, the recording still completes with the tracks that were captured.

---

## 4. Opening projects and the Sample Demo

- **Sample Demo** — on the landing screen click **Load Sample Project**. It creates a deterministic 6.0-second 1080p60 synthetic recording with click clusters, telemetry, synthetic system/microphone audio and auto-zoom blocks. It is the fastest way to explore every editor feature and is what the automated tests use.
- **Open Project** — use the landing screen button or **Project → Open project…** and select a `.cflow` folder. Projects are stored as folders, not archive files.
- **Recent folders** — **Project** lists recently opened projects (the currently open folder is hidden from the list).
- **Save / Save as… / Close project** — in the **Project** menu. `Ctrl+S` saves. Unsaved changes show an amber dot next to the project name. Closing asks you to save first.
- **Project name** — edit it directly in the top bar; the next save and future exports use the updated name.

A corrupt or incomplete project never overwrites the project that is currently open: CursorFlow reports the error and leaves your session intact.

---

## 5. Editing on the timeline

![Timeline editing with live zoom tooltip](screenshots/timeline-zoom.png)

### Playback and transport

- `Space` plays/pauses the preview; `←` / `→` step one frame; `Home` / `End` jump to the start/end.
- Click or drag the ruler to scrub. The same transport buttons sit on the left of the timeline.
- `Ctrl+Wheel` zooms the timeline around the pointer; a plain wheel scrolls horizontally. The zoom slider and **Fit** button are on the right.

### Clips (video lane)

- A project is a sequence of video clips. The Sample Demo and fresh recordings have one clip; use **Split** (`S`) to cut the selected clip at the playhead.
- Select a clip to show its **Speed** buttons (`0.5×`, `1×`, `1.5×`, `2×`) and duration.
- Drag the left or right edge of a clip to trim it.
- `Delete` / `Backspace` on a selected clip ripple-deletes it (subsequent clips shift to close the gap) or removes a selected zoom block.

### Zooms (amber zoom lane)

- **Automatic zooms** — click **Auto-zoom** in the top bar or **Auto-zoom from clicks** in the Zoom & Motion tab. Clicks within 2.5 s and 0.25 of their centroid merge into one zoom block; each block leads in 0.35 s before the click and tails 1.35 s after it, using the default zoom depth and spring preset.
- **Manual zooms** — press `Z`, click **Add zoom**, or double-click empty space in the zoom lane to add a 2-second zoom block at the playhead.
- **Move / resize** — drag the body of a zoom block to move it; drag its left or right edge to resize. A live tooltip shows the timing while dragging. The lane hit area extends over the video lane so blocks are easy to grab.
- **Target** — click a zoom block to select it, then click the preview where the camera should focus. This locks a custom target (shown in the inspector as `x` / `y`). **Center** resets it to the screen centre.
- **Per-zoom controls** (Zoom & Motion tab, with a block selected): zoom depth `1.25×–3.5×`, start/end times, spring preset (**Slow**, **Mellow**, **Quick**, **Rapid** or **Custom**), custom stiffness `20–900` / damping `2–120`, **Follow cursor**, follow dead-zone, duplicate and delete.
- **Click markers** — small amber diamonds in the click lane show every recorded click; hovering shows the button, time and normalised position. Keystroke markers (`Ctrl + K`, …) appear in the keys lane when telemetry contains key events.

### Audio lanes

- **System** and **Mic** lanes show waveforms when the project has audio. Use the mute button and volume slider on the right of each lane to balance them. Both are mixed on export (`system.wav` / `mic.wav`); if both are muted, silent or missing, export runs without an audio track.
- The microphone track has an optional **Noise gate** and **Gate threshold** in the Audio tab.

### Undo / redo

- `Ctrl+Z` undoes and `Ctrl+Shift+Z` (or `Ctrl+Y`) redoes. History keeps up to 100 snapshots and coalesces rapid slider drags (700 ms) into one undo step.

---

## 6. Inspector tabs reference

### Background

- **Mode** — **Mesh** (8 original procedural WebGL2 presets: Obsidian, Ink, Slate, Paper, Sage, Sand, Cobalt, Ember), **Solid** (pick colour / hex field), **Image** (import a background image — it is copied into the project's `assets/` folder and cover-fitted), or **Checker** (transparent checkerboard).
- **Frame & Framing** — screen **Padding** (inset), **Corner radius**, **Shadow opacity**, **Shadow blur scale** and inner glass **border**.
- **Aspect ratio** — `16:9`, `9:16`, `1:1` or `4:3`. The preview stage and export framing update immediately; the export dialog default follows the project aspect ratio.

### Zoom & Motion

- **Camera defaults** — default spring preset for new zooms (Slow 110/22, Mellow 180/26, Quick 280/30, Rapid 420/34), default zoom depth (`1.25×–3.5×`, default `2.00×`) and motion-blur shutter (`0–100%`).
- **Automatic zooms** — explains the clustering constants, offers **Auto-zoom from clicks** and **Add zoom at playhead**, and lists every zoom block with its time range, scale and whether it is Auto or Manual. Selecting a block opens its per-zoom editor (depth, start/end, spring, follow cursor, target).

### Cursor

- **Cursor pack** — three original vector packs: **Classic** (light fill, ink outline), **Dark** (ink fill, light outline) and **Minimal** (monochrome with crisp halo). Each pack contains 10 shapes (arrow, pointer, I-beam, crosshair, four resizes, move, wait) drawn from `src/assets/cursors.ts`.
- **Cursor motion** — size (`1.00×–3.00×`), smoothing (`0–100%`), **Velocity tilt**, **Click ripple** and **Press scale**.
- **Idle visibility** — **Hide when idle** and the idle delay in seconds.

### Audio

- **System audio** — mute/unmute and volume.
- **Microphone** — mute/unmute, volume, **Noise gate** and gate threshold.

### Webcam

- **Presenter camera** — **Show webcam PiP**.
- **Placement & shape** — corner anchor (four corners), **Circle** or **Rounded rect**, PiP size, **Auto-shrink while zoomed**, and **Mirror horizontally**.

### Keystrokes

- **Keystroke HUD** — toggle the callout, choose **Bottom of frame** or **Top of frame** and set the display duration.
- **Detected key events** — lists the key combinations found in `telemetry.jsonl` (for example `Ctrl + K`); recordings without keyboard telemetry show a hint instead.

---

## 7. Keyboard shortcuts

Press `?` or `F1` in the app to open the shortcut cheat-sheet; `Esc` closes it. Shortcuts are ignored while typing in a text field, in open dialogs, or while the recorder panel is active.

| Group | Keys | Action |
|---|---|---|
| **Playback** | `Space` | Play / pause preview |
| | `←` / `→` | Step one frame backward / forward |
| | `Home` / `End` | Jump to start / end |
| | `Ctrl+Shift+R` | Open recorder; start or stop recording (global on Windows; on Linux depends on desktop portal support) |
| **Editing** | `S` | Split the selected clip at the playhead |
| | `Z` | Add a 2 s zoom block at the playhead |
| | `Delete` / `Backspace` | Remove the selected zoom block, or ripple-delete the selected clip |
| | `Ctrl+Z` | Undo |
| | `Ctrl+Shift+Z` / `Ctrl+Y` | Redo |
| | `Ctrl+S` | Save project |
| **Timeline & preview** | `Ctrl+Wheel` | Zoom the timeline around the pointer |
| | `Wheel` | Scroll the timeline horizontally |
| | Double-click zoom lane | Add a zoom block at that time |
| | Click zoom block, then click preview | Lock the zoom target to that point |
| **General** | `Ctrl+E` | Open the Export dialog |
| | `F1` or `?` | Toggle the shortcuts panel |
| | `Esc` | Close dialogs / cancel countdown / deselect zoom / close recorder panel |

---

## 8. Exporting

![Export dialog](screenshots/export-modal.png)

Click **Export** in the top bar or press `Ctrl+E`. The dialog remembers nothing between projects except your encoder probe cache; each project starts from sensible defaults.

### Options

| Option | Values | Notes |
|---|---|---|
| **Format** | `MP4` (H.264 · WebCodecs / QSV / x264), `WebM` (VP9 · open web), `GIF` (2-pass palette) | MP4 is the default; GIF renders at up to 960 px wide with no audio. |
| **Resolution** | `720p`, `1080p`, `1440p`, `4K` | The bucket is the short edge: 16:9 1080p → 1920×1080; 9:16 1080p → 1080×1920; 1:1 1080p → 1080×1080; 4:3 1080p → 1440×1080. Dimensions are rounded to even numbers. |
| **Frame rate** | `30 fps`, `60 fps` | Defaults to 60 when the source is ≥ 55 fps, otherwise 30. |
| **Aspect ratio** | `16:9`, `9:16`, `1:1`, `4:3` | Defaults to the project aspect ratio; changing it re-fits the screen in the output. |
| **Quality** | `Standard`, `High`, `Small file` | Maps to encoder quality/CRF per codec. |
| **Encoder** | `Auto`, `QSV`, `x264` | MP4 only. **Auto** prefers hardware H.264 when available, with automatic fallback. `libx264` is always available. |
| **Output file** | Editable path | Defaults to `Documents/CursorFlow/Exports/<Project>-<YYYYMMDD-HHMMSS>.<ext>`; use the folder button to pick a different directory. |

The dialog shows the exact output dimensions, frame count, duration and the audio tracks that will be embedded (or warns that audio will be omitted when both tracks are muted, at zero volume or missing).

### What happens when you click Export

| Export | Pipeline |
|---|---|
| **MP4 with Auto / QSV** | **WebCodecs fast path**: the recording is demuxed once to IVF with FFmpeg (`-c:v copy`), decoded sequentially with `VideoDecoder`, composited directly on the WebGL2 canvas, encoded with `VideoEncoder` (hardware-preferred H.264), muxed with `mp4-muxer`, then remuxed with FFmpeg to attach AAC audio and `+faststart`. No GPU readback and no raw-frame IPC. A 6 s 1080p60 Sample Demo exports in about 9 seconds on the reference Windows 11 machine. |
| **MP4 with QSV failure** | If hardware encoding fails mid-export, CursorFlow invalidates the cached QSV probe, automatically retries once with `libx264`, and tells you in the completion summary. |
| **MP4 with x264** | FFmpeg fallback: each frame is composited in WebGL2, read back, streamed to FFmpeg as structured-clone RGBA with per-frame backpressure, encoded `libx264` (`-crf` per quality, `-preset veryfast`, High profile, `+faststart`), with AAC-LC audio at 192 kb/s, 48 kHz. |
| **WebM** | FFmpeg `libvpx-vp9` (CRF 26/30/36 by quality) + `libopus` audio at 160 kb/s, 48 kHz. |
| **GIF** | FFmpeg two-pass `palettegen` / `paletteuse` from a raw RGBA precache, capped at 960 px wide, no audio. |

While exporting, the dialog shows the current phase, percentage, processed frames, speed, elapsed and ETA, and a live tail of the FFmpeg log. **Cancel** aborts immediately: child FFmpeg processes are terminated, temporary files are removed and partial output is deleted.

When the export completes, the dialog reports **File size**, **Render time**, **Avg speed** (fps), **Encoder** used and the saved path, with buttons to **Export another**, **Show in folder**, **Open file** or **Done**.

### Output format details

- **MP4** — H.264 video (`yuv420p`) + AAC-LC 48 kHz audio, `+faststart` for progressive playback. Compatible with browsers, QuickTime, PowerPoint, Keynote, Slack, YouTube and inline README/video previews.
- **WebM** — VP9 video + Opus audio, ideal for web embedding.
- **GIF** — 256-colour palette with Sierra dithering, up to 960 px wide. GIF stores frame delays in 10 ms units, so a 30 fps timeline reports ~33.3 fps average in ffprobe while holding the same frames over the same duration.

---

## 9. Project bundles and data locations

All app data stays in your user profile:

| What | Where |
|---|---|
| Projects | `Documents/CursorFlow/Projects/<Project>.cflow/` |
| Exports | `Documents/CursorFlow/Exports/` |
| App settings, encoder cache, recent folders | Electron `userData` folder (for example `%APPDATA%\CursorFlow` on Windows, `~/.config/CursorFlow` on Linux) |

A `.cflow` project is a plain folder:

```text
MyDemo.cflow/
├─ project.json     schema v1: source, assets, clips, zooms, cursor, camera, style, audio, webcam, keystrokeHud, telemetry
├─ screen.webm      cursor-free screen capture
├─ telemetry.jsonl  normalised pointer/key events in source seconds
├─ webcam.webm      optional presenter camera
├─ mic.wav          optional 48 kHz mono PCM16 voice-over
├─ system.wav       optional 48 kHz mono PCM16 system audio (Windows loopback)
└─ assets/          optional imported background image
```

`telemetry.jsonl` is newline-delimited JSON. Each line has a time in source seconds, a normalised position in `[0, 1]`, an event type (`move`, `down`, `up`, `key`, `wheel`), and optional cursor shape/button/key metadata. You can inspect or hand-edit `project.json`; CursorFlow normalises missing fields with schema defaults when loading.

To back up or share a project, copy the whole `.cflow` folder. To reset CursorFlow, remove the `Documents/CursorFlow` folder (keeping exports you want to save).

---

## 10. Troubleshooting and FAQ

### Recording and capture

**The display/window list is empty.** Press **Refresh** in the Recorder panel. On Linux Wayland, make sure `xdg-desktop-portal` and `pipewire` are installed and that a portal backend (e.g. `xdg-desktop-portal-gnome` / `-kde`) is running. On X11, check that `DISPLAY` is set.

**Recording starts but the video is black.** Some GPU/driver combinations return black frames for GPU-composited windows under WGC/portal capture. Try capturing the **Display** instead of a single window, update GPU drivers, or launch with software rendering. On Linux try `ELECTRON_DISABLE_SANDBOX=1 npm start` if the sandbox blocks capture.

**Microphone or webcam was not saved.** Another app may hold the device. Recording still completes with the remaining tracks; check the Media permissions / OS privacy settings and try again.

**`Ctrl+Shift+R` does nothing on Linux.** Some Wayland desktops do not allow applications to register global shortcuts without a portal. Use the shortcut while the CursorFlow window is focused, or click **Record** in the top bar (or the landing screen).

**No system audio on Linux.** WASAPI loopback is Windows-only; the **System audio** toggle is disabled on Linux. Use a microphone or import audio.

### Editing

**No cursor or auto-zoom blocks in my recording.** The Win32 telemetry helper is Windows-only. On Linux, add zooms manually and rely on the recording's own visuals; importing a project recorded on Windows keeps its cursor and zoom metadata.

**The playhead does not split my clip.** Select the clip first (click it in the video lane) so it becomes the active clip, move the playhead inside it, then press `S` or **Split**.

**A zoom block snapped to the wrong place.** Drag its body/edges in the timeline, or type exact **Start (s)** / **End (s)** values in Zoom & Motion. Select the block and click the preview to set a precise target.

**Undo went too far or not far enough.** Rapid slider drags are coalesced (700 ms) into a single history entry by design; history holds up to 100 steps.

### Exporting

**The export fails with FFmpeg missing or `ENOENT`.** In development, run `npm run setup:win` (Windows) or `npm run ensure:ffmpeg` (Linux) so `bin/ffmpeg` and `bin/ffprobe` exist. Packaged builds bundle them under `resources/`; if those files are missing, reinstall from the release artifact.

**A hardware H.264 export failed.** CursorFlow retries automatically with `libx264` and updates the encoder cache. If you want to avoid hardware probing, choose **Encoder → x264** in the Export dialog. Click the encoder chip in the top bar to re-probe after driver updates.

**Export seems stuck on a slow project.** 4K and long timelines take longer in both pipelines; the WebCodecs fast path is used for MP4 with **Auto**/**QSV**. The dialog shows live phase, frame counts and ETA. Use **Cancel** to stop; child encoders and temp files are cleaned up.

**Output has no audio.** Check that at least one of the System/Mic tracks exists, is not muted and has volume above zero. The export dialog lists the tracks that will be embedded and warns when audio will be omitted. GIF never includes audio.

**WebM/GIF look soft or large.** WebM uses VP9 CRF 26/30/36 and GIF is capped at 960 px wide by design. Choose **High** quality or MP4 for maximum fidelity.

### Windows SmartScreen and Linux packages

**Windows SmartScreen says "Windows protected your PC".** Builds are unsigned. Click **More info → Run anyway**, and verify the file's SHA-256 against `SHA256SUMS.txt` from the release.

**The AppImage will not start.** Ensure it is executable (`chmod +x`) and that FUSE 2 (`libfuse2` / `libfuse2t64`) is installed, or run it with `--appimage-extract-and-run`. The `.deb` package is a good alternative on Debian/Ubuntu.

**Where are my projects and exports?** `Documents/CursorFlow/Projects/` and `Documents/CursorFlow/Exports/`. Recent project folders are also listed in the **Project** menu.

**Does CursorFlow upload anything?** No. It has no accounts, no telemetry upload, no auto-update and no network calls at runtime. The only network access happens when you explicitly run the setup scripts to download FFmpeg or when you fetch the repository/dependencies yourself.

---

## Verification commands

Run these from the repository root to verify a checkout:

| Command | What it verifies |
|---|---|
| `npm test` | 13 Vitest suites / 238 tests (simulation, springs, auto-zoom, cursor smoothing, store history, export builders, WebCodecs helpers, WAV, layout, backgrounds, schemas, demo content). |
| `npm run build` | TypeScript typecheck (renderer + Electron), Vite production bundle with strict CSP, esbuild `dist-electron/main.cjs` + `preload.cjs`. |
| `npm run test:e2e` | Playwright drives the production Electron app: Sample Demo pixels, every inspector tab/slider, timeline scrub/zoom/split/undo/redo, Project menu, Export modal layout at 1280×720 and 1920×1080, UI MP4 export, zero `pageerror`/`console.error`, regenerates `docs/screenshots/`. |
| `npm run test:faults` | Forced QSV failure → automatic `libx264` retry; cancel mid-export on both FFmpeg and WebCodecs paths with zero orphan processes/temp files; corrupt/edge-case projects; error boundary recovery. |
| `npm run smoke` / `smoke:formats` / `probe:qsv` / `gate:sprint2` | Individual export, format, QSV-probe and real-capture checks (see [`README.md`](../README.md)). |
| `npm run smoke:packaged` | Launches the packaged app from `release/win-unpacked` (or `linux-unpacked`), verifies bundled binaries and asar contents, renders the preview and exports an MP4 via the UI. |
| `npm run dist:win` / `dist:linux` | Builds NSIS + portable `.exe` (Windows) or AppImage + `.deb` (Linux) into `release/`. |
| `npm run audit` | Open-source hygiene audit (39 checks): clean-room strings, local paths, secrets, ignores, required files and docs. |

Optional environment overrides for smokes and capture: `CURSORFLOW_SMOKE_OUT`, `CURSORFLOW_SMOKE_FPS`, `CURSORFLOW_SMOKE_FORMAT` (`mp4|webm|gif`), `CURSORFLOW_SMOKE_WIDTH`, `CURSORFLOW_SMOKE_HEIGHT`, `CURSORFLOW_SMOKE_QUALITY`, `CURSORFLOW_SMOKE_ENCODER` (`auto|h264_qsv|libx264`), `CURSORFLOW_SMOKE_TIMEOUT_MS`, `CURSORFLOW_CAPTURE_MS`, `CURSORFLOW_CAPTURE_MODE`, `CURSORFLOW_CAPTURE_TIMEOUT_MS`, `CURSORFLOW_REQUIRE_MIC`, `CURSORFLOW_REQUIRE_WEBCAM`, `CURSORFLOW_USER_DATA_DIR`, `CURSORFLOW_DATA_DIR`.

---

## 11. Privacy, clean-room and license

- **Local-first.** CursorFlow does not include analytics, crash reporting, accounts, ads or cloud rendering. Screen/microphone/webcam data is written only to your local project folder.
- **Sandboxed renderer.** The UI runs with `contextIsolation: true`, `nodeIntegration: false` and a strict production Content-Security-Policy; it talks to the main process through the narrow typed `window.cursorflow` preload bridge.
- **Original assets.** Every cursor, mesh background, demo clip, synthesized sound, icon and animated illustration is original and MIT-licensed. Inter and JetBrains Mono are bundled under the SIL Open Font License. See [`PARITY_COVERAGE_REPORT.md`](PARITY_COVERAGE_REPORT.md) and [`REA_PARITY_MATRIX.md`](REA_PARITY_MATRIX.md) for the clean-room evidence boundary.
- **License.** MIT — see [`LICENSE`](../LICENSE). Contributions are welcome under the same license; see [`CONTRIBUTING.md`](../CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md). Report security issues privately per [`SECURITY.md`](../SECURITY.md).
