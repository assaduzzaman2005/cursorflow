# CursorFlow — 1:1 Parity Checklist

> Every feature, control, shortcut and preset from `docs/REA_PARITY_MATRIX.md` has a unique tracking ID. Items are marked `[x]` **only after** they were verified by build, unit test, live capture gate, or headless export smoke test (verification evidence is recorded in the final Parity Coverage Report). macOS-only items are marked `[x]` when the documented Windows 11 substitute/omission is implemented and recorded under `[P-121]`.

## A. Capture, Recording & Telemetry

- [x] `[P-001]` Electron shell with `WebRtcAllowWgcDesktopCapturer` feature switch appended before `app.whenReady()`
- [x] `[P-002]` Display source picker with live thumbnails (`desktopCapturer.getSources`)
- [x] `[P-003]` Window source picker with live thumbnails and app icons
- [x] `[P-004]` Capture configure IPC resolving display physical bounds / window `hwnd`, persisted selection for display-media handler
- [x] `[P-005]` Cursorless raw capture via `getDisplayMedia` with `cursor: "never"` and `setDisplayMediaRequestHandler`
- [x] `[P-006]` Microphone capture → 48 kHz mono PCM16 `mic.wav`
- [x] `[P-007]` System audio loopback (`audio: 'loopback'`) → `system.wav` with graceful no-audio fallback
- [x] `[P-008]` Optional webcam capture → `webcam.webm`
- [x] `[P-009]` Recorder options: frame rate 30/60, countdown Off/3 s/5 s, project name
- [x] `[P-010]` RecorderBar HUD (picker → recording pill with elapsed timer + Stop) and global `Ctrl+Shift+R` toggle
- [x] `[P-011]` Telemetry supervisor: spawn helper, `markMediaStart` clock alignment, JSONL tee, batched live events
- [x] `[P-012]` On stop auto-create `.cflow` bundle (`project.json`, `screen.webm`, audio, `telemetry.jsonl`, optional `webcam.webm`) and open it
- [x] `[P-013]` Telemetry offset shift, clamp `t ≥ 0`, normalize coordinates to `[0,1]`
- [x] `[P-014]` Linux / helper-unavailable graceful fallback (empty telemetry file, recording continues)
- [x] `[P-015]` Sprint 2 real 2 s capture gate: capture WebM frames > 0 via ffprobe and telemetry coords within `[0,1]`
- [x] `[P-016]` Sample Demo generator: 6.0 s 1920×1080@60 synthetic UI canvas recording + synthetic WAVs + telemetry with 3 click clusters + auto-zoom segments
- [x] `[P-017]` `CursorTelemetry.exe`: per-monitor-v2 DPI awareness (`SetProcessDpiAwarenessContext(-4)`)
- [x] `[P-018]` `WH_MOUSE_LL` hook: move, left/right/middle down/up, wheel
- [x] `[P-019]` `WH_KEYBOARD_LL` hook with normalized key combos (`Ctrl+Alt+Shift+Win` order)
- [x] `[P-020]` `GetCursorInfo` + `IDC_*` handle matching for 10 cursor shapes
- [x] `[P-021]` Window bounds via `DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS=9)`
- [x] `[P-022]` Normalized JSONL stdout with monotonic millisecond timestamps
- [x] `[P-023]` Helper CLI: `--bounds`, `--hwnd`, `--poll-hz`, `--duration-ms`, `--self-test`
- [x] `[P-024]` Inbox `csc.exe` compile script (`scripts/compile_telemetry.mjs`) with no VS Build Tools

## B. Editor Shell & Chrome

- [x] `[P-025]` Matte obsidian design system: `#0B0C0F/#13151A/#1B1E26`, 1px borders, blue `#3B82F6` accent, amber `#F59E0B` zoom blocks, Inter + JetBrains Mono tabular numerals, no neon gradients
- [x] `[P-026]` TopBar: brand mark, editable project name, dirty dot, undo/redo, Auto-zoom, Add zoom, shortcuts help, encoder badge, Record, Export (window drag region + Windows control inset)
- [x] `[P-027]` Empty state with Open Project, Load Sample Project, and quick workflow steps
- [x] `[P-028]` Project open dialog, save, save-as, close, recent project directory display, Ctrl+S
- [x] `[P-029]` Toast notifications and busy overlay indicator
- [x] `[P-030]` Global shortcut handler: Space, S, Z, Delete/Backspace, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y, ←/→, Home, End, Escape (ignored while typing in inputs)
- [x] `[P-031]` Timeline zoom controls (in/out/fit), `Ctrl+Wheel` zoom around pointer, Shift+Wheel / wheel horizontal scroll

## C. Inspector — Background & Frame

- [x] `[P-032]` Background mode switch: Mesh / Solid / Image / Transparent checkerboard
- [x] `[P-033]` 8 original mesh presets (Obsidian, Ink, Slate, Paper, Sage, Sand, Cobalt, Ember) with swatches
- [x] `[P-034]` Solid color picker + hex input
- [x] `[P-035]` Background image import (copied into bundle `assets/`, cover-fit) + clear
- [x] `[P-036]` Padding slider 0–15 % of short edge
- [x] `[P-037]` Corner radius slider 0–64 px @1080p reference
- [x] `[P-038]` Shadow opacity slider 0–100 %
- [x] `[P-039]` Shadow blur/scale slider 0.25–3.0×
- [x] `[P-040]` Inner glass border toggle
- [x] `[P-041]` Aspect ratio buttons 16:9 / 9:16 / 1:1 / 4:3
- [x] `[P-042]` Compositor implements analytical double-layer SDF shadow, rounded mask and 1 px inner border

## D. Inspector — Zoom & Motion (Physics)

- [x] `[P-043]` Default spring preset selector (Slow / Mellow / Quick / Rapid)
- [x] `[P-044]` Default zoom depth slider 1.25×–3.5×
- [x] `[P-045]` Motion blur shutter slider 0–100 %
- [x] `[P-046]` "Auto-zoom from clicks" action rebuilding zoom blocks from telemetry
- [x] `[P-047]` "Add zoom at playhead" action (2.0 s manual zoom, target = cursor or center)
- [x] `[P-048]` Selected zoom depth slider 1.25×–3.5×
- [x] `[P-049]` Selected zoom start/end numeric fields (seconds)
- [x] `[P-050]` Selected zoom spring presets Slow/Mellow/Quick/Rapid/Custom + custom stiffness (20–900) and damping (2–120) sliders
- [x] `[P-051]` Selected zoom follow-cursor toggle
- [x] `[P-052]` Selected zoom deadzone slider 15–80 %
- [x] `[P-053]` Selected zoom target X/Y readouts and reset-to-center
- [x] `[P-054]` Selected zoom origin badge (Auto / Manual) and Delete zoom action
- [x] `[P-055]` Auto-zoom clustering: 2.5 s gap + 0.25 normalized centroid distance, lead-in −0.35 s, tail +1.35 s, default 2.0×, overlap merge
- [x] `[P-056]` Camera edge clamp `[0.5/s, 1−0.5/s]` and inner 40 % dead-zone follow
- [x] `[P-057]` Deterministic 240 Hz spring table and 12-tap velocity motion blur (zero when stationary)
- [x] `[P-058]` Canvas click sets selected zoom target (locks to point, disables follow) with target reticle
- [x] `[P-059]` Aspect-fitted live WebGL2 preview canvas with active-zoom badge, target crosshair and safe-box overlay

## E. Inspector — Cursor

- [x] `[P-060]` 3 original SVG cursor packs: Classic, Dark, Minimal (preview cards)
- [x] `[P-061]` 10 cursor shapes (arrow, pointer, ibeam, crosshair, 4 resizes, move, wait)
- [x] `[P-062]` Cursor size slider 1.0×–3.0×
- [x] `[P-063]` Cursor smoothing slider 0–100 %
- [x] `[P-064]` Idle hide toggle
- [x] `[P-065]` Idle delay slider 0.5–10 s (default 3.0 s)
- [x] `[P-066]` 300 ms idle fade-out
- [x] `[P-067]` Velocity tilt toggle; `clamp(vx·0.08, ±14°)`
- [x] `[P-068]` Click ripple toggle (ring + fill, 0.52 s)
- [x] `[P-069]` Press-scale toggle with spring `1.0 → 0.8 → 1.0`
- [x] `[P-070]` Cursor sprite hotspot anchoring, rotation about hotspot, and rounded-screen SDF clipping

## F. Inspector — Audio

- [x] `[P-071]` System audio mute + volume 0–200 %
- [x] `[P-072]` Microphone mute + volume 0–200 %
- [x] `[P-073]` Mic noise gate toggle + threshold control
- [x] `[P-074]` Export audio graph: trim/atempo/concat per clip, agate, volume, amix (normalize=0), AAC-LC 192 kbps 48 kHz for MP4 / `libopus` 160 kbps 48 kHz for WebM (AAC is invalid in WebM)
- [x] `[P-075]` Preview audio playback synced with transport, respecting mute/volume

## G. Inspector — Webcam PiP

- [x] `[P-076]` Webcam PiP enable toggle and dedicated GL layer
- [x] `[P-077]` Corner selector TL / TR / BL / BR
- [x] `[P-078]` Shape selector circle / rounded rectangle with SDF border + shadow
- [x] `[P-079]` Size slider 12–35 % of short edge
- [x] `[P-080]` Auto-shrink toggle (0.65× while zoomed, eased)
- [x] `[P-081]` Mirror toggle
- [x] `[P-082]` Synchronized webcam asset playback in preview/export with original procedural placeholder fallback

## H. Inspector — Keystrokes

- [x] `[P-083]` Keystroke HUD enable toggle
- [x] `[P-084]` Position selector bottom / top
- [x] `[P-085]` Duration slider 0.5–5.0 s (default 1.4 s)
- [x] `[P-086]` Keycap pill rendering with `+` separators, fade-in/out and slide animation

## I. Timeline & Editing

- [x] `[P-087]` Adaptive-tick ruler with click/drag scrub playhead
- [x] `[P-088]` Video track contiguous clips with selection, split button + `S` shortcut
- [x] `[P-089]` Trim handles on clip edges (start/end)
- [x] `[P-090]` Clip speed 0.5× / 1× / 1.5× / 2× applied via toolbar
- [x] `[P-091]` Ripple delete selected clip (toolbar + Delete/Backspace), clips re-flow contiguously
- [x] `[P-092]` Zoom track amber blocks: select, drag body to move, drag edges to resize, live time tooltip
- [x] `[P-093]` Click markers (diamonds) at telemetry click times mapped through clips
- [x] `[P-094]` System + Mic waveform lanes using parsed WAV peaks with mute buttons in lane headers
- [x] `[P-095]` Transport bar: play/pause, step back/forward, Home/End, elapsed/total `mm:ss.cc` readout
- [x] `[P-096]` Undo/redo history (100 snapshots, 700 ms continuous-edit coalescing, selection validation)
- [x] `[P-097]` Fixed lane-header column and scrollable track surface with playhead auto-follow
- [x] `[P-098]` Speed control cluster for selected clip

## J. Export Pipeline

- [x] `[P-099]` Export modal with format selector MP4 / WebM / GIF
- [x] `[P-100]` Resolution selector 720p / 1080p / 1440p / 4K mapped per aspect ratio
- [x] `[P-101]` FPS selector 30 / 60
- [x] `[P-102]` Quality preset selector Standard / High / Small
- [x] `[P-103]` Encoder selector Auto / Quick Sync / libx264 with live probed status
- [x] `[P-104]` Output path field + Save-As dialog, default under `Documents/CursorFlow/Exports`
- [x] `[P-105]` QSV → libx264 automatic single retry on failure with cache invalidation and UI notice
- [x] `[P-106]` Real 1-second QSV probe (`testsrc=size=1280x720:rate=30 -t 1 -c:v h264_qsv -f null -`) cached in `config.json`
- [x] `[P-107]` libx264 encode args `-crf 18 -preset veryfast -pix_fmt yuv420p -movflags +faststart`
- [x] `[P-108]` WebM VP9 encode (`libvpx-vp9`, CRF, deadline good, cpu-used 4, row-mt) with `libopus` audio (160 kbps, 48 kHz) and `yuv420p`
- [x] `[P-109]` GIF two-pass palettegen / paletteuse encode with temp cleanup
- [x] `[P-110]` Live export progress: frames/total, FPS, elapsed, ETA, stage, output path; console log every second
- [x] `[P-111]` Zero-copy frame path — **resolved via WebCodecs**: the default MP4 export now decodes the recording sequentially with WebCodecs `VideoDecoder`, composites in WebGL2, encodes H.264 with WebCodecs `VideoEncoder` straight from a canvas `VideoFrame` (no `readPixels`, no MessagePort frame transport), muxes with `mp4-muxer`, and adds audio via an FFmpeg `-c:v copy` remux. The FFmpeg raw-frame fallback (WebM, GIF, explicit `libx264`) keeps structured-clone MessagePort frames because Electron 37 drops transferred port messages (`event.data === null`); `-nostdin` is used on every FFmpeg invocation
- [x] `[P-112]` Cancel export kills FFmpeg process tree and cleans temporary files
- [x] `[P-113]` Post-export actions: Reveal in folder, Open file, Export again

## K. Quality, Verification & Documentation

- [x] `[P-114]` Portable FFmpeg/ffprobe provisioning script (`ensure_ffmpeg.mjs`) + `-version` check
- [x] `[P-115]` Spring preset constants exact: Slow 110/22, Mellow 180/26, Quick 280/30, Rapid 420/34; `FIXED_DT = 1/240`
- [x] `[P-116]` Vitest unit suites: spring, auto-zoom, cursor smoothing, simulation, store editing/undo, export spec, WAV, layout, demo content
- [x] `[P-117]` `npm run build` passes (typecheck + Vite renderer + esbuild main/preload)
- [x] `[P-118]` Duplicate selected zoom block action
- [x] `[P-119]` Live WebGL2 preview rendering from project + telemetry (rAF playback clock, texture upload, aspect fit)
- [x] `[P-120]` README, architecture/parity docs and final Parity Coverage Report with Windows/Linux commands
- [x] `[P-121]` Clean-room substitutions and macOS-only gaps documented (content libraries → procedural/original assets; Region→crop-in-post; device frames, transcription, DRM omitted)
- [x] `[P-122]` Shortcuts cheat-sheet overlay (`?` / `F1` and TopBar help button)
- [x] `[P-123]` Sprint 2 live gate `npm run gate:sprint2` (real 2 s capture + CursorTelemetry.exe) passes
- [x] `[P-124]` Sprint 4 headless smoke `npm run smoke` produces `test_export.mp4` verified with ffprobe (H.264, 1920×1080, 60 fps, ~6 s)
- [x] `[P-125]` `bin/ffmpeg.exe -version` and `native\CursorTelemetry.exe --self-test` verified
- [x] `[P-126]` Linux run/build notes (portal capture, fallback telemetry, FFmpeg from `bin/` or PATH)

**Progress: 126 / 126 fully verified.**
