# CursorFlow — Clean-Room Behavioral Specification

> **Clean-room notice.** This document records only high-level, non-executable behavioral and UX observations gathered from a supplied reference macOS installer (not included in this repository). No proprietary binaries, source code, bundled JavaScript, wallpapers, cursor bitmaps, audio files, fonts, or licensing/DRM logic were extracted, copied, or reused. Every CursorFlow asset — code, shaders, SVG cursors, procedural backgrounds, synthesized audio, and UI — is original and MIT-licensed.

## 1. Evidence Collected From the Reference Installer

The reference macOS installer image was inspected read-only with 7-Zip 24.09 (outside this repository and not redistributed). The archive uses Apple APFS with LZFSE (`Zero2 LZFSE CRC`) compression. Only archive listings and the top-level `Info.plist` bundle metadata were read; the application bundle was not unpacked, executed, or decompiled.

| Evidence | Observation | Design consequence for CursorFlow |
|---|---|---|
| Archive listing | macOS application bundle (Electron shell) with helper binaries and macOS-only capture/permission code. | Use a cross-platform Electron shell; implement Windows-first capture through Electron/Chromium (WGC) and Linux through XDG Portal/PipeWire, never reusing macOS helpers. |
| `CFBundleIdentifier` | Proprietary reverse-DNS identifier (withheld). | CursorFlow uses its own identity (`dev.cursorflow.app`) and has no affiliation with the reference product. |
| `CFBundleShortVersionString` | `4.2.1-5132` | Reference behavior spec pinned to this version. |
| `CFBundleDocumentTypes` / `UTExportedTypeDeclarations` | Two package-style document types: a project package and a preset package (proprietary extensions withheld). | CursorFlow uses a self-contained `.cflow` directory bundle for projects and embeds reusable style presets in `project.json`. |
| Privacy usage descriptions | Camera, microphone, audio-capture, and Bluetooth strings are present. | CursorFlow records screen, optional webcam, microphone, and system audio as fully separate streams/tracks so every source can be toggled independently. |
| Bundle platform | `LSMinimumSystemVersion 12.0`, `macosx15.5` SDK, Electron/ASAR layout. | Not runnable on Windows; behavioral parity is re-implemented natively for Windows 11 (primary) and Linux (secondary). |
| Localized resources | `en.lproj`, `en_GB.lproj` folders present. A later read-only pass listed the `app.asar` manifest (paths/sizes only) and sampled UI label strings from the renderer bundle; V8 bytecode was not decompiled and no assets were copied (see `docs/REA_PARITY_MATRIX.md` §0). | UI copy and every visual/audio asset in CursorFlow are written/synthesized from scratch. |

**Limitation:** The reference application is a signed macOS Electron app whose application archive was not opened. Therefore preset names/categories below are marked *Observed* only where proven by metadata; otherwise they are *Product-spec decisions* derived from the requested CursorFlow feature brief, not claims about the reference implementation.

## 2. Feature Parity Matrix

Legend: **O** = confirmed metadata observation, **S** = behavioral/product specification (clean-room choice), **N/A** = not available on target OS.

### 2.1 Capture

| Capability | Reference (macOS) | Windows 11 implementation (CursorFlow) | Linux implementation (CursorFlow) |
|---|---|---|---|
| Screen video | ScreenCaptureKit / macOS APIs (inferred) | Electron `desktopCapturer` + `getDisplayMedia` with `WebRtcAllowWgcDesktopCapturer`; 60 fps, VP9 WebM raw capture | XDG Desktop Portal → PipeWire via Chromium `getDisplayMedia`; X11 fallback through same Web API |
| Source modes | Display, window, region (spec) | Display or Window via `desktopCapturer` (S); physical bounds resolved with DWM extended frame bounds for windows | Display/window via portal picker (S) |
| Cursor in raw video | Hidden so cursor is rendered in post | `video.cursor = "never"`; raw capture is cursorless (S) | Same Chromium constraint |
| System audio | Separate audio capture (O privacy keys) | Chromium loopback (`audio: "loopback"` in `setDisplayMediaRequestHandler`) captured through WebAudio into `system.wav` | Monitor source via PipeWire/Chromium loopback; graceful fallback when unavailable |
| Microphone | Separate audio capture (O privacy keys) | `getUserMedia({audio:true})` → WebAudio PCM → `mic.wav` | Same |
| Webcam | Optional camera capture (O privacy keys) | Optional `getUserMedia({video:true})` → `webcam.webm` | Same |
| Capture HUD | Recorder window with hotkey workflow (S) | In-app floating `RecorderBar`, display/window selector, Mic/System/Webcam toggles, `Ctrl+Shift+R` global toggle (S) | Same |
| Sync clock | Single monotonic clock (S) | Electron `Date.now()` handshake anchors media start to the helper's `Stopwatch` clock; telemetry times shifted by measured start offset, target <5 ms drift | Same handshake; helper clock is monotonic |

### 2.2 Telemetry

| Event / Behavior | CursorFlow schema | Notes |
|---|---|---|
| Move | `{"t":1245.5,"x":0.4821,"y":0.3105,"e":"move","shape":"arrow"}` | Throttled ~120 Hz, emitted when position or shape changes. Coordinates normalized to captured rect. |
| Button down/up | `{"t":1260.2,"x":0.4821,"y":0.3105,"e":"down","btn":"left","shape":"pointer"}` | Left, right, middle. Cursor shape captured at press. |
| Keys | `{"t":1400.0,"e":"key","combo":"Ctrl+K"}` | Modifier order `Ctrl+Alt+Shift+Win`; layout-independent printable key mapping. |
| Cursor shapes | `arrow`, `pointer`, `ibeam`, `crosshair`, `resize_ew`, `resize_ns` (+ resize diagonal/move/wait) | `GetCursorInfo` handle matching against standard `IDC_*` resources. |
| DPI | Physical pixels | Helper calls `SetProcessDpiAwarenessContext(-4)`; `DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)` for windows. |
| File format | `telemetry.jsonl` inside `.cflow` | One JSON object per line, UTF-8, invariant decimals. |

### 2.3 Timeline & Editing

| Capability | CursorFlow behavior (S) |
|---|---|
| Ruler / zoom | Horizontal ruler, adaptive tick spacing, `Ctrl + Wheel` zoom, wheel scroll, fit-to-window. |
| Playhead | Click/drag scrubbing; blue playhead head + hairline; frame-step with `←`/`→`; `Home`/`End`. |
| Video track | Contiguous clips referencing `screen.webm`; trim handles; split at playhead (`S`); ripple delete (`Delete`/`Backspace`); per-clip speed `0.5× / 1× / 1.5× / 2×`. |
| Zoom track | Amber zoom blocks; drag body to move; drag edges to resize; labels show depth; click markers from telemetry; `Z` adds a zoom at playhead. |
| Audio tracks | Separate `System` and `Mic` lanes with WAV peak waveform, mute toggle, volume slider; mic noise-gate toggle. |
| History | `Ctrl+Z` undo, `Ctrl+Shift+Z` / `Ctrl+Y` redo; 100-step snapshot history; continuous slider edits coalesced. |

### 2.4 Camera / Zoom Physics

| Preset | Stiffness | Damping | Character |
|---|---:|---:|---|
| Slow | 110 | 22 | Deliberate, soft settle |
| Mellow (default) | 180 | 26 | Balanced studio default |
| Quick | 280 | 30 | Snappy but controlled |
| Rapid | 420 | 34 | Fast, crisp transitions |

- Integrator: semi-implicit Euler at fixed `1/240 s`; preview and offline export evaluate the same precomputed state table.
- Auto-zoom: clicks within `2.5 s` and `0.25` normalized distance of the cluster centroid are grouped; lead-in `-0.35 s`, tail `+1.35 s`; default depth `2.0×`, range `1.25×–3.5×`.
- Viewport clamp: `cx,cy ∈ [0.5/scale, 1 − 0.5/scale]`; never reveals empty margins inside the rounded video frame.
- Deadzone: while zoomed, cursor-follow pans only when the smoothed cursor leaves the inner `40%` safe box around the viewport center.
- Manual target: selecting a zoom block shows a crosshair; clicking the preview locks the target to that normalized screen point (follow-cursor optional).

### 2.5 Cursor Engine

| Feature | Specification |
|---|---|
| Packs | Three original SVG packs — `Classic` (light fill, ink outline), `Dark` (ink fill, light outline), `Minimal` (monochrome). Shapes: arrow, pointer, ibeam, crosshair, resize EW/NS/NWSE/NESW, move, wait. |
| Rasterization | SVG loaded at 192 px, drawn as a full-resolution WebGL sprite with hotspot anchor; size slider `1.0×–3.0×`. |
| Smoothing | Spring-damped trajectory, strength `0–100%` (stiffness `80 + 360·s`, damping `2√k·0.9+`). |
| Idle hide | Fade to 0 over `300 ms` after `3.0 s` without pointer/click/key activity (toggleable). |
| Velocity tilt | `clamp(vx · 0.08, −14°, +14°)` where `vx` is normalized screen-widths per second. |
| Click feedback | Spring press-scale `1.0 → 0.80 → 1.0`; 12-tap-independent expanding translucent ripple ring (`~520 ms`). |

### 2.6 Background / Styling

- Background modes: procedural mesh gradient (8 original presets: Obsidian, Ink, Slate, Paper, Sage, Sand, Cobalt, Ember), solid color, custom image (cover-fit), transparent checkerboard.
- Frame: configurable padding `0–15%` of the short edge, rounded-corner radius `0–64 px` at 1080p reference, analytical SDF double-layer drop shadow, optional 1 px inner glass border, screen aspect preserved inside any output aspect (`16:9`, `9:16`, `1:1`, `4:3`).

### 2.7 Webcam PiP

- Corner anchors: top-left, top-right, bottom-left, bottom-right. Shapes: circle, rounded rectangle. Size `12–35%` of short edge. Mirror toggle.
- Auto-shrink: when a zoom is active, PiP eases to `0.65×` anchored toward its corner; expands back when the zoom releases.

### 2.8 Keystroke HUD

- Detects `key` telemetry events; renders a floating keycap pill (`Ctrl + K`) near the bottom (or top) of the frame for `1.4 s` default, with keycap separators and fade in/out. Toggleable in Inspector.

### 2.9 Export Presets

| Option | Values |
|---|---|
| Container / codec | MP4 (H.264), WebM (VP9), GIF (2-pass palettegen/paletteuse) |
| Resolution | 720p, 1080p, 1440p, 4K (long-edge/standard mapping per aspect) |
| Frame rate | 30, 60 fps CFR |
| Aspect ratio | 16:9, 9:16, 1:1, 4:3 |
| Encoder priority | MP4 `auto`/`h264_qsv`: WebCodecs `VideoEncoder` hardware H.264 first (software WebCodecs fallback) with sequential WebCodecs VP8/VP9 decode of an IVF-demuxed recording, `mp4-muxer` output and FFmpeg `-c:v copy` audio remux; on encoder failure automatic single retry with FFmpeg `libx264` (`-crf 18 -preset veryfast -movflags +faststart`). FFmpeg raw-frame fallback: `h264_qsv` (real 1 s encode probe, cached in config) → `libx264`; WebM/GIF always use FFmpeg. Future: `h264_nvenc` → `h264_amf` → `h264_vaapi` |
| Audio | Trimmed/speed-adjusted system + mic WAV mix, volume/mute/noise gate; MP4 → AAC-LC 192 kbps 48 kHz, WebM → `libopus` 160 kbps 48 kHz (AAC is invalid in WebM) |
| Progress | Live `frames_rendered / total_frames`, FPS, elapsed, ETA, output path; logged every second to console |
| Safety | `-nostdin` on every FFmpeg invocation; default MP4 never sends raw frames over IPC (WebCodecs canvas → encoder); fallback paths stream raw RGBA frames over MessagePort with per-frame ack backpressure (structured clone on Electron 37, which drops transferred port messages — see `PARITY_COVERAGE_REPORT.md` §5); temp IVF/video/precache cleanup on completion and cancel |

## 3. Keyboard Workflow

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+R` | Start / stop recording (global shortcut) |
| `Space` | Play / pause |
| `S` | Split selected/active video clip at playhead |
| `Z` | Add 2 s zoom block at playhead |
| `Delete` / `Backspace` | Ripple-delete selected clip / remove selected zoom |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Undo / redo |
| `←` / `→` | Step one output frame (1/60 s) |
| `Home` / `End` | Jump to start / end |
| `Ctrl+Wheel` | Zoom timeline |

## 4. Parity Gaps (by design)

- macOS-only helpers, Continuity Camera, and Apple-specific codecs are not reproduced.
- Cloud sharing/accounts, updater infrastructure, DRM/licensing, and proprietary template/content libraries are intentionally omitted; CursorFlow is 100% local and offline.
- Linux capture depends on the desktop portal; monitor audio and window capture support varies by compositor and is reported gracefully in the UI.
