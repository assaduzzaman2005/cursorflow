# CursorFlow — Clean-Room REA Parity Matrix (1:1 Functional / UX / Physics / Workflow)

> **Clean-room boundary.** This audit was performed read-only against a supplied reference macOS installer image (kept outside this repository and not redistributed).
> Inspected evidence: archive listing (7-Zip 24.09), `Info.plist` metadata, the ASAR file manifest (paths/sizes only), asset-library structure (folder names + file counts), and **UI label strings** present in the renderer bundle. No code was copied, no V8 bytecode (`index.x64.jsc`) was executed or decompiled, and **no** proprietary wallpapers, cursor bitmaps, audio, device art or fonts were extracted, copied, or reused. Every CursorFlow asset is original and MIT-licensed.
> **Legend:** `O` = directly observed in the reference package (metadata, manifest, label strings); `S` = clean-room behavioral specification derived from the product brief and UX parity reasoning, not a claim about reference internals; `N/A` = macOS-only feature with documented Windows 11 substitute or omission.

## 0. Evidence Inventory

| Evidence | Observation | Source |
|---|---|---|
| Archive | Reference macOS installer image (version 4.2.1-5132, Intel), APFS/LZFSE; application bundle is an Electron shell | `7z l` |
| Identity | Proprietary reverse-DNS bundle identifier (withheld), v`4.2.1-5132`, min macOS 12.0; project-package and preset-package document types (extensions withheld) | `Info.plist` |
| Privacy strings | Camera, microphone, audio-capture and Bluetooth usage descriptions present | `Info.plist` |
| Native helpers in manifest | Native macOS helper binary, native Node addon, permissions helper and transcription helper (macOS-only accelerators; file names withheld) | ASAR manifest |
| Main process | `dist-electron/index.x64.jsc` (V8 bytecode) — **not inspected/decompiled** | ASAR manifest |
| Renderer | `dist/index.html` + 251 JS/CSS/asset chunks (17.1 MB) | ASAR manifest |
| Background library | `assets/backgrounds/` — 182 images in 9 categories: Energy 23, Glassmorphism 10, Iridescent 17, macOS 18, Midnight 18, Radiant 20, Raycast 31, Spring 24, Sunset 21 | ASAR manifest |
| Background audio library | `assets/background-audio/` — 18 tracks: commercial 4, electronic 4, instrumental 4, lo-fi 5 (+index) | ASAR manifest |
| Cursor library | `assets/cursors/` — 164 files, 159 under `sets/custom-*` (~2.6 MB) | ASAR manifest |
| Device frames | `assets/devices/` — 156 images (MacBook Air/Pro, iMac 24", Studio Display, Pro Display XDR …) | ASAR manifest |
| Fonts / sounds / noise | `assets/fonts/` 6, `assets/sounds/` 9, `assets/noise/` 2 | ASAR manifest |
| UI labels | `Wallpaper`, `Background`, `Padding`, `Shadow`, `Inset`, `Cursor`, `Smoothness`, `Ripple`, `Tilt`, `Zoom`, `Spring`, `Slower`, `Faster`, `Follow`, `Following`, `Dead`, `Auto`, `Size`, `Speed`, `Trim`, `Duplicate`, `Delete`, `Undo`, `Redo`, `Record`, `Countdown`, `Area`, `Window`, `Display`, `Camera`, `Microphone`, `Audio`, `System`, `Keystroke`(s), `Shortcuts`, `Quality`, `Compression`, `Format`, `Resolution`, `Fps`, `Original`, `Portrait`, `Square`, `Presets`, `Device`, `Frame`, `Dark`, `Light`, `Circle`, `MusicNoteGlyph`, `Recording`, `Exporting`, `Share`, `Save` | Renderer bundle label strings |
| Internal field names (read-only observation) | `licenseKey`, `recordingAreaCover`, `actionAfterRecording`, `createAutomaticZooms`, `cornerRadius`, `cameraPosition01`, `cameraSizeRatio01`, `cameraPaddingRatio01`, `overlayCameraPosition01`, `systemAudioVolume`, `externalDeviceAudioVolume`, `isCursorHidden`, `isCursorSmoothingDisabled`, `hideCursor`, `disableSmoothMouseMovement`, `zoomLevel`, `zoomId`, `presentZoom`, `exportId`, `deviceFrameKey`, `frameKey`, `backgroundAudioFileName` | Renderer bundle strings (identifiers only — no DRM/licensing logic reproduced) |

**Content-library policy (`N/A` → clean-room substitute):** The reference ships large proprietary content libraries (182 wallpapers, 18 music tracks, 156 device frames, 159 cursor files). Copying them is forbidden by the clean-room rule. CursorFlow replaces each with original, generated or user-supplied equivalents of the same workflow role:
- Wallpapers/categories → **8 original procedural studio mesh presets** (Obsidian, Ink, Slate, Paper, Sage, Sand, Cobalt, Ember) + solid colors + transparent checker + **user image import** (cover-fit) + background image asset per project.
- Music library → local-first capture/import only; demo projects ship **synthesized** system + mic WAV tracks (no third-party music).
- Device frames → not reproduced (no phone/laptop bezel compositing); framing is handled by padding, corner radius, SDF shadow and glass border. Documented gap `[P-121]`.
- Cursor library → **3 original SVG cursor packs** (Classic, Dark, Minimal) with 10 shapes each, authored for this project (32×32 grid, hand-written paths).
- Offline transcription helper (inferred from the native helper manifest) → not in CursorFlow scope; not reproduced `[P-121]`.
- `licenseKey` / DRM → intentionally absent (CursorFlow is MIT, offline, account-free) `[P-121]`.

## 1. Recording Modes, Sources, Countdown, Hotkeys, Webcam & Audio Routing

| Subsystem | Reference behavior (evidence) | CursorFlow Windows 11 implementation | Linux implementation | IDs |
|---|---|---|---|---|
| Shell & capture backend | macOS Electron app using ScreenCaptureKit-class capture (`O` bundle/permissions) | Electron 37 + Chromium WGC: `app.commandLine.appendSwitch('enable-features','WebRtcAllowWgcDesktopCapturer')` before `app.whenReady()`; `desktopCapturer` + `setDisplayMediaRequestHandler` + `getDisplayMedia` (`S`) | Chromium PipeWire/XDG portal via same Web API (`S`) | P-001, P-005 |
| Source selection | Display, Window, Area/Region modes (`O` labels `Area`, `Window`, `Display`) | In-app picker listing **Displays** and **Windows** with thumbnails and app icons (`desktopCapturer.getSources`); display/window bounds resolved in main (`screen.dipToScreenRect` for displays; DWM extended frame bounds for windows via helper) (`S`) | Portal-driven picker; bounds best-effort (`S`) | P-002, P-003, P-004 |
| Region capture | "Area" recording (`O` label `recordingAreaCover`) | Documented substitute: capture a Display or Window source, then crop by zoom/padding in post; no free-hand region recorder `[P-121]` | Same | P-121 |
| Raw cursor | Cursor hidden in raw footage, re-rendered in post (`O` keys `hideCursor`, `isCursorHidden`) | `getDisplayMedia` with `video.cursor = "never"` → cursorless WebM; overlay cursor synthesized from telemetry (`S`) | Same | P-005 |
| Capture format | — | `MediaRecorder` WebM (VP9 → VP8 fallback), 12 Mbps, video track only, 30/60 fps (`S`) | Same | P-009, P-012 |
| Microphone | Separate mic capture (`O` privacy string) | `getUserMedia({audio})` → WebAudio 48 kHz mono PCM16 → `mic.wav` (`S`) | Same | P-006 |
| System audio | Separate system/audio capture (`O` privacy string, `systemAudioVolume`) | Chromium WASAPI loopback (`audio: 'loopback'` in display-media handler) → WebAudio → `system.wav`; if the stream has no audio track the UI reports it gracefully (`S`) | PipeWire monitor when available; graceful fallback | P-007, P-014 |
| Webcam | Optional camera overlay (`O` keys `overlayCameraPosition01`, `overlayCameraSizeRatio01`; privacy string) | `getUserMedia({video: 640×480})` → `webcam.webm`; if disabled, procedural presenter placeholder is used when PiP is enabled without an asset (`S`) | Same | P-008, P-082 |
| Countdown | Countdown before recording (`O` label `Countdown`) | Countdown selector: Off / 3 s / 5 s with large centered overlay + cancel (`S`) | Same | P-009 |
| Hotkeys | App shortcuts (`O` label `Shortcuts`) | Global `Ctrl+Shift+R` toggles recorder (Electron `globalShortcut`, forwarded on `recorder:toggle`); editor shortcuts in §6 (`S`) | Same | P-010, P-030, P-122 |
| Recording HUD | Recorder / menu-bar workflow (`O` labels `Record`, `Recording`) | Floating **RecorderBar** overlay: source picker, name, fps, audio/webcam toggles, countdown; collapses to recording pill with elapsed timer + Stop; project is saved and opened on stop (`S`) | Same | P-010, P-012 |
| Telemetry sync | Single monotonic clock (`S`) | `CursorTelemetry.exe` spawned at start; after `MediaRecorder.start()` the renderer calls `telemetryMarkMediaStart`; main shifts buffered + live events by measured offset, clamps `t ≥ 0`, tees `telemetry.jsonl` (`S`) | Renderer-side fallback when helper is unavailable | P-011, P-013 |
| Cursor telemetry | Global pointer/key observation (`O` labels `Cursor`, `Smoothness`) | `native/CursorTelemetry.cs`: `WH_MOUSE_LL` (move, down/up, wheel), `WH_KEYBOARD_LL` combos, `GetCursorInfo` shape matching, normalized `[0,1]` JSONL stdout with monotonic ms (`S`) | Helper unavailable → empty JSONL; manual cursor-less projects still editable | P-017–P-024 |
| Recording result | Proprietary project package (`O`) | `.cflow` directory bundle: `project.json`, `screen.webm`, `telemetry.jsonl`, optional `webcam.webm`, `mic.wav`, `system.wav`; created under `Documents/CursorFlow/Projects` (`S`) | Same | P-012 |
| Demo generator | — | "Load Sample Project": synthesizes 6.0 s 1920×1080@60 canvas UI recording via MediaRecorder, deterministic cursor/click/key telemetry (3 click clusters), system/mic WAVs, 3 auto-zoom blocks, PiP enabled (`S`) | Same | P-016 |

### macOS API → Windows 11 architectural mapping

| macOS mechanism (inferred from bundle/platform) | Windows 11 mechanism used by CursorFlow |
|---|---|
| ScreenCaptureKit `SCStream` / `SCContentFilter` | Windows Graphics Capture through Chromium (`WebRtcAllowWgcDesktopCapturer`), `desktopCapturer` + `getDisplayMedia`; `cursor:"never"` |
| CGEventTap / NSEvent global monitors | Win32 `SetWindowsHookEx(WH_MOUSE_LL, WH_KEYBOARD_LL)` in `CursorTelemetry.exe` |
| Quartz/AppKit cursor state (`NSCursor`, cursor rects) | `GetCursorInfo` + `LoadCursor` handle matching against `IDC_*` → 10 shapes; `SetProcessDpiAwarenessContext(-4)` |
| `CGWindowListCopyWindowInfo` / window frame | `DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS=9)` (not `GetWindowRect`) |
| CoreAudio / ScreenCaptureKit audio output tap | Chromium WASAPI loopback (`audio:'loopback'`) + WebAudio 48 kHz capture → PCM16 WAV |
| AVFoundation camera | `getUserMedia({video})` + `MediaRecorder` |
| VideoToolbox / AVAssetWriter (H.264/ProRes) | FFmpeg `h264_qsv` (Intel Quick Sync, real 1 s probe) → `libx264` fallback; `libvpx-vp9` for WebM; `gif` palette passes |
| Core Animation / Metal compositor + `CASpringAnimation` | WebGL2 shader compositor (`compositor.frag`, `pip.frag`, `sprite.*`, `ripple.frag`) + deterministic 240 Hz semi-implicit Euler spring integration |
| AppKit windows, menu bar, `NSDocument` packages | Electron `BrowserWindow` (`titleBarStyle:'hidden'` + `titleBarOverlay`), React UI, `.cflow` folder bundles |
| TCC camera/mic/screen permissions | Mic/camera handled by Chromium `getUserMedia`; no OS screen-capture consent dialog on Windows; loopback needs no prompt |
| Continuity Camera, macOS-only helpers (`native-node`, `node-mac-permissions`, whisper) | `N/A` — any UVC webcam; no telemetry helper on Linux; transcription not reproduced |
| Reference preset document type | Presets embedded in `project.json` (spring presets, mesh presets, style defaults) |

## 2. Inspector — Every Tab, Control, Range, Default, Preset

### 2.1 Background & Frame (`Background`, `Wallpaper`, `Padding`, `Shadow`, `Inset`, `Corner`, `Radius` labels `O`)
| Control | Range / options | Default | Render/export effect | IDs |
|---|---|---|---|---|
| Background mode | Mesh / Solid / Image / Transparent | Mesh | `uBgMode` branch in `compositor.frag` | P-032 |
| Mesh presets | 8: Obsidian, Ink, Slate, Paper, Sage, Sand, Cobalt, Ember | Obsidian | 4-stop gradient + two aspect-aware Gaussian blobs + sheen + dither | P-033 |
| Solid color | hex color picker + text field | `#101217` | `uSolidColor` | P-034 |
| Image background | PNG/JPG/WebP import (copied into `assets/`) or clear; cover-fit | none | `uBgImage` texture with aspect-preserving cover UVs | P-035 |
| Padding (screen inset) | 0–15 % of short output edge | 5.5 % | Screen rect in `computeLayout` + shadow/physics scale | P-036 |
| Corner radius | 0–64 px @1080p reference, scaled by `refScale` | 18 px | Rounded SDF mask + shadow + glass border + cursor clip | P-037 |
| Shadow opacity | 0–100 % | 50 % | Two-layer analytical SDF shadow gains | P-038 |
| Shadow blur/scale | 0.25–3.0× | 1.0× | Shadow blur radius multiplier | P-039 |
| Inner border | on/off | on | 1 px inner glass highlight in compositor | P-040 |
| Aspect ratio | 16:9, 9:16, 1:1, 4:3 | 16:9 | Output canvas dimensions & preview framing | P-041 |

### 2.2 Camera / Zoom & Motion (`Zoom`, `Spring`, `Slower`, `Faster`, `Follow`, `Following`, `Dead`, `Auto` labels `O`)
| Control | Range / options | Default | Render/export effect | IDs |
|---|---|---|---|---|
| Default spring preset | Slow 110/22, Mellow 180/26, Quick 280/30, Rapid 420/34 | Mellow | `project.camera.defaultSpring`; used by new/auto zooms and camera release | P-043, P-115 |
| Default zoom depth | 1.25×–3.5× | 2.0× | New zoom scale / auto-zoom scale | P-044 |
| Motion blur shutter | 0–100 % | 60 % | Scales camera delta across 12-tap exposure in compositor | P-045, P-057 |
| Auto-zoom from clicks | button | — | Regenerates zoom blocks from telemetry clicks | P-046, P-055 |
| Add zoom at playhead | `Z` / button | — | 2.0 s manual segment at playhead targeting cursor (or center) | P-047 |
| Selected zoom: depth | 1.25×–3.5× | segment value | `spring` target scale | P-048 |
| Selected zoom: start / end | number fields (s), ≥0.2 s length | — | Segment bounds, clamped to timeline | P-049 |
| Selected zoom: spring preset | Slow / Mellow / Quick / Rapid / Custom | per segment | Stiffness/damping for that segment's camera springs | P-050 |
| Custom stiffness / damping | 20–900 / 2–120 | 180 / 26 | Direct spring params when preset = Custom | P-050 |
| Follow cursor | on/off | on (auto) | Deadzone-follow target vs locked target | P-051 |
| Follow deadzone | 15–80 % of zoomed viewport half-extent | 40 % | Inner safe box where camera does not pan | P-052, P-056 |
| Target X / Y | 0–1 readouts; click preview to set | cursor position | Locked target (sets `followCursor=false`, clears keyframes) | P-053, P-058 |
| Origin label | Auto / Manual | from creation | Badge in inspector | P-054 |
| Duplicate / Delete zoom | buttons | — | Duplicate shifted after segment; delete removes block | P-054, P-118 |
| Auto-zoom algorithm | Cluster clicks within 2.5 s and 0.25 normalized distance of running centroid; lead-in −0.35 s; tail +1.35 s; overlapping segments merged | — | Zoom segment list | P-055 |
| Camera clamp | `cx,cy ∈ [0.5/s, 1−0.5/s]`; scale effective `[1,4]` | — | No empty margins while zoomed | P-056 |
| Spring integration | `FIXED_DT = 1/240 s`, semi-implicit Euler `a = −k(x−t) − c·v`; 0.5 s pre-roll; table sampled by preview & export | — | Cursor smoothing, press scale, camera | P-057, P-115 |

### 2.3 Cursor (`Cursor`, `Smoothness`, `Ripple`, `Tilt`, `Size` labels `O`)
| Control | Range / options | Default | Effect | IDs |
|---|---|---|---|---|
| Cursor pack | Classic, Dark, Minimal (original SVG) | Classic | Texture atlas per pack (`192 px` rasterization, 10 shapes) | P-060, P-061 |
| Cursor size | 1.0×–3.0× | 1.25× | Sprite size = 38 px × size × refScale × pressScale | P-062 |
| Smoothing | 0–100 % | 55 % | Spring `k = 80 + 360·s`, `c = 2√k·0.95`; 0 disables smoothing | P-063 |
| Idle hide | on/off | on | `idleAlpha` fade gate | P-064 |
| Idle delay | 0.5–10 s (default 3.0 s) + fixed 300 ms fade | 3.0 s | Cursor alpha 1 → 0 | P-065, P-066 |
| Velocity tilt | on/off | on | `clamp(vx·0.08, ±14°)` rotation about hotspot | P-067 |
| Click ripple | on/off | on | 520 ms eased ring + translucent fill at click point, under cursor | P-068 |
| Press scale | on/off | on | Press spring 1.0 → 0.80 → 1.0 | P-069 |
| Clip & hotspot | rounded-screen SDF clip; hotspot per shape | — | Cursor disappears cleanly at rounded corners | P-070 |

### 2.4 Audio (`Audio`, `System`, `Microphone`, `Quality` labels `O`)
| Control | Range | Default | Effect | IDs |
|---|---|---|---|---|
| System volume / mute | 0–200 % / mute | 100 %, unmuted | FFmpeg `volume=` per track; excluded when muted or zero | P-071 |
| Mic volume / mute | 0–200 % / mute | 100 %, unmuted | Same | P-072 |
| Mic noise gate + threshold | on/off; 0.0005–0.5 (log slider) | off, 0.02 | `agate=threshold=…:ratio=2:attack=5:release=80` in audio graph | P-073 |
| Timeline audio mapping | trim/speed/concat per clip | — | `atrim`, `atempo` (0.5–2), `concat`, `amix normalize=0`, `apad/atrim`; mp4 → AAC-LC 192 kbps 48 kHz, webm → `libopus` 160 kbps 48 kHz (AAC is not valid in WebM) | P-074 |
| Preview playback | synced HTMLAudio playback of system/mic with volume/mute | — | Editor playback matches export mix balance | P-075 |

### 2.5 Webcam (`Camera`, `Circle` labels `O`)
| Control | Range / options | Default | Effect | IDs |
|---|---|---|---|---|
| Enable PiP | on/off | off (demo: on) | `pip.frag` layer | P-076 |
| Corner | top-left / top-right / bottom-left / bottom-right | bottom-right | Anchored rect with 4 % margin | P-077 |
| Shape | circle / rounded rectangle | circle | SDF radius = half-size or 18 px × refScale | P-078 |
| Size | 12–35 % of short output edge | 22 % (demo 20 %) | PiP dimension | P-079 |
| Auto-shrink | on/off | on | Eased to 0.65× driven by zoom amount | P-080 |
| Mirror | on/off | off (demo on) | Horizontal UV flip | P-081 |
| Source | `webcam.webm` or procedural placeholder | placeholder | Texture upload / cached placeholder | P-082 |

### 2.6 Keystrokes (`Keystrokes` label `O` + key events)
| Control | Range / options | Default | Effect | IDs |
|---|---|---|---|---|
| Enable HUD | on/off | on | Disables keystroke layer when off | P-083 |
| Position | bottom / top | bottom | Vertical anchor inside frame | P-084 |
| Duration | 0.5–5.0 s | 1.4 s | Per-combo lifetime with 140 ms fade-in / 240 ms fade-out + slide | P-085 |
| Rendering | Canvas2D keycaps cached per combo → WebGL sprite | — | `Ctrl + Shift + P` pill etc. | P-086 |

## 3. WebGL2 Compositor Layer Order (both preview & export)

1. **Background** — procedural 4-stop mesh / solid / cover image / checkerboard (P-032–P-035)
2. **SDF double shadow** — broad (σ≈27·S) + tight (σ≈7.5·S) analytical rounded-box falloff (P-038, P-039)
3. **Rounded screen** — camera transform `uv = cam.xy + (s − 0.5)/scale`, 12-tap velocity motion blur between `cam(t − 1/fps)` and `cam(t)` scaled by shutter, zero delta when stationary; 1 px inner glass border (P-041, P-057)
4. **Click ripples** — expanding translucent rings, 0.52 s, under cursor (P-068)
5. **Vector cursor** — original SVG → 192 px texture, hotspot anchoring, tilt, press-scale, rounded-screen SDF clip (P-060–P-070)
6. **Webcam PiP** — rounded/circle SDF with border + shadow, corner anchor, auto-shrink 0.65× (P-076–P-082)
7. **Keystroke HUD** — pill keycaps, fade + 10 px slide-in, top/bottom (P-083–P-086)

## 4. Timeline & Editing Interactions

| Interaction | Behavior (spec `S`, labels `O`) | IDs |
|---|---|---|
| Layout | Ruler row + Video track + Zoom track (+ click markers) + System lane + Mic lane; fixed 112 px lane header column; horizontally scrollable track area | P-087, P-093, P-094, P-097 |
| Ruler | Adaptive major/minor ticks by px/s; click or drag to scrub; playhead head + hairline across tracks | P-087 |
| Zoom | Zoom in/out buttons, fit, `Ctrl+Wheel` around pointer, `Shift+Wheel`/wheel horizontal scroll | P-031, P-097 |
| Video clips | Contiguous from t=0; select (blue outline); split at playhead (`S` + toolbar button); left/right trim handles live-drag; speed 0.5×/1×/1.5×/2×; ripple delete removes clip and everything shifts left | P-088–P-091, P-098 |
| Zoom blocks | Amber blocks; label `Auto · 2.0×` / `Manual · 2.0×`; drag body to move, drag edges to resize; select to edit; keyboard Delete removes selected zoom | P-092, P-030 |
| Click markers | Diamond markers at each left-button click mapped through clips (`timelineTimesForSourceTime`) on the zoom lane footer | P-093 |
| Audio lanes | Waveform peaks from `parseWavPeaks` laid out per clip source mapping; mute button + gain display in lane header; inspector for full control | P-094 |
| Transport | Play/pause (`Space`), frame step (`←`/`→` by 1/60 s), `Home`/`End`, time readout `mm:ss.cc / mm:ss.cc`, playhead auto-scroll while playing | P-095 |
| History | Snapshot undo/redo (`Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y`), 100 entries, continuous edits coalesced within 700 ms per control key; selection validated after undo/redo | P-096 |

## 5. Export — Formats, Resolutions, Quality, Encoders, Telemetry

| Option | Values | Default | IDs |
|---|---|---|---|
| Format | MP4 (H.264), WebM (VP9), GIF (2-pass palettegen/paletteuse, max 960 px wide) | MP4 | P-099, P-108, P-109 |
| Resolution | 720p / 1080p / 1440p / 4K. 16:9 → 1280×720, 1920×1080, 2560×1440, 3840×2160; 9:16 → 720×1280, 1080×1920, 1440×2560, 2160×3840; 1:1 → 720², 1080², 1440², 2160²; 4:3 → 960×720, 1440×1080, 1920×1440, 2880×2160 | 1080p | P-100 |
| FPS | 30 / 60 (CFR, frame i at `t = i/fps`) | project source fps (60) | P-101 |
| Quality / compression | Standard / High / Small (CRF 18/16/23 for libx264; global_quality 20/18/24 for QSV; VP9 crf 30/26/36) | Standard | P-102 |
| Encoder | Auto (cached probe) / Quick Sync `h264_qsv` / `libx264` | Auto | P-103, P-105, P-106 |
| QSV probe | Real 1 s encode: `ffmpeg -nostdin -f lavfi -i testsrc=size=1280x720:rate=30 -t 1 -c:v h264_qsv -f null -`; winner cached in `userData/config.json` | — | P-106 |
| libx264 | `-crf 18 -preset veryfast -pix_fmt yuv420p -movflags +faststart` (CRF varies by quality) | — | P-107 |
| WebM | `libvpx-vp9 -b:v 0 -crf 30 -deadline good -cpu-used 4 -row-mt 1`, video `yuv420p`; audio `libopus -b:a 160k -ar 48000` | — | P-108, P-074 |
| GIF | Raw RGBA precache → pass 1 `palettegen=max_colors=256:stats_mode=diff` → pass 2 `paletteuse=dither=sierra2_4a:diff_mode=rectangle`, temp files deleted | — | P-109 |
| Output path | Default `Documents/CursorFlow/Exports/<name>-<yyyyMMdd-HHmmss>.<ext>` with Save-As picker | — | P-104 |
| Progress | Modal bar + `frames_rendered/total_frames`, FPS, elapsed, ETA, stage, output path; console line once per second | — | P-110 |
| Frame transport | **Default MP4 (WebCodecs, P-111 resolved):** sequential WebCodecs `VideoDecoder` over an IVF-demuxed VP8/VP9 recording → WebGL2 canvas → `new VideoFrame(canvas)` → WebCodecs `VideoEncoder` (hardware H.264) → `mp4-muxer` positional writes → FFmpeg `-c:v copy` audio remux; no `readPixels`, no MessagePort frame transport. **Fallback (WebM/GIF/explicit libx264):** raw RGBA via `gl.readPixels` (bottom-up, `vflip`) over `MessageChannelMain` as structured clones with per-frame ack backpressure (Electron 37 drops transfer-list messages: `event.data === null`). | WebCodecs H.264 + FFmpeg remux; 9.23 s for 6 s 1080p60 (was 83.04 s) | P-111 |
| Safety | `-nostdin` on every FFmpeg spawn; cancelling kills the process tree (`taskkill /T /F` on Windows) and unlinks temp files | — | P-112 |
| QSV failure | Main invalidates cached QSV status and reports `qsvFailed`; renderer retries once with `libx264`; success updates message | — | P-105 |
| Result | Reveal in folder / Open output / Export again; success shows size, elapsed, frames, encoder | — | P-113 |

## 6. Keyboard Workflow (Shortcut Map)

| Shortcut | Action | ID |
|---|---|---|
| `Ctrl+Shift+R` | Global start/stop recording (from anywhere) | P-010 |
| `Space` | Play / pause | P-030 |
| `S` | Split active clip at playhead | P-030, P-088 |
| `Z` | Add manual zoom at playhead | P-030, P-047 |
| `Delete` / `Backspace` | Delete selected zoom, else ripple-delete selected clip | P-030, P-091 |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Undo / redo | P-030, P-096 |
| `←` / `→` | Step one frame (1/60 s) | P-030, P-095 |
| `Home` / `End` | Go to start / end | P-030, P-095 |
| `Ctrl+Wheel` | Timeline zoom around pointer | P-031 |
| `Escape` | Close modal / clear selection / cancel target edit | P-030 |
| `?` or `F1` | Toggle shortcuts cheat-sheet | P-122 |

## 7. Presets Summary

| Preset family | Values | ID |
|---|---|---|
| Spring | Slow (110/22), Mellow (180/26, default), Quick (280/30), Rapid (420/34), Custom (20–900 / 2–120) | P-115, P-050 |
| Mesh backgrounds | Obsidian, Ink, Slate, Paper, Sage, Sand, Cobalt, Ember | P-033 |
| Aspect ratios | 16:9, 9:16, 1:1, 4:3 | P-041 |
| Capture fps | 30, 60 | P-009, P-101 |
| Export resolution | 720p, 1080p, 1440p, 4K | P-100 |
| Export quality | Standard, High, Small | P-102 |
| Cursor packs | Classic, Dark, Minimal | P-060 |
| Cursor shapes | arrow, pointer, ibeam, crosshair, resize_ew, resize_ns, resize_nwse, resize_nesw, move, wait | P-061 |
| Webcam corners | TL, TR, BL, BR | P-077 |

## 8. Verification Gates

| Gate | Command | Pass condition |
|---|---|---|
| Unit tests | `npm test` | All Vitest suites (spring, auto-zoom, cursor, simulation, store, export spec, WAV, layout, demo content) green |
| Build | `npm run build` | Zero TypeScript/Vite/esbuild errors; `dist/index.html` + `dist-electron/main.cjs` + `preload.cjs` emitted |
| Telemetry | `native\CursorTelemetry.exe --self-test` | Valid JSONL events with normalized coordinates in `[0,1]` |
| QSV probe | `npm run probe:qsv` | Real 1 s `h264_qsv` testsrc encode passes; cached in config |
| Sprint 2 capture gate | `npm run gate:sprint2` | Real ~2 s WGC capture + telemetry → `webm` frames > 0 via ffprobe, telemetry coordinates within `[0,1]` |
| Sprint 4 export smoke | `npm run smoke` | Headless export of Sample Demo → `test_export.mp4`; ffprobe reports H.264, 1920×1080, 60 fps, ~6 s; progress logs present |
| Secondary format smokes | `npm run smoke:formats` | 1280×720@30 encodes: WebM (VP9 + Opus, 180 frames), GIF (2-pass, 960×540, no audio), MP4 forced to `libx264` (H.264 + AAC); ffprobe-verified |
| UI end-to-end | `npm run test:e2e` | Playwright on the production Electron build: 12 tests — pixel-sampled inspector/timeline controls, layout/overflow at 1280×720 and 1920×1080, UI MP4 export, screenshots, zero pageerror/console.error |
| Fault injection | `npm run test:faults` | 12 checks — forced QSV failure → automatic `libx264` retry (ffprobe-valid), mid-export cancel on FFmpeg + WebCodecs paths with no orphan processes/temp files/partial output, corrupt/edge-case projects, ErrorBoundary recovery |
| Packaging | `npm run dist:win` + `npm run smoke:packaged` | NSIS + portable `.exe` built with bundled `resources/bin` + `resources/native`; packaged executable launched, renders Sample Demo, exports an MP4 validated by bundled ffprobe |
| Open-source hygiene | `npm run audit` | No proprietary names, local paths, secrets, reference installers/scratch files, tracked binaries or test exports; community files, workflows, icons and screenshots present |

**Final verification status (2026-12-29, Windows 11 host):** all gates above pass on the final build — 13 test files / 238 tests, QSV probe `h264_qsv`, capture gate, MP4 1080p60 smoke via the WebCodecs fast path (9.23 s export wall, encoder `h264_webcodecs`), 3/3 secondary formats, 12/12 Playwright E2E tests, 12/12 fault-injection checks, Windows installers built and smoke-tested, and the open-source audit green. Checklist result: **126 / 126 fully verified, 0 partial (`P-111` closed by the WebCodecs path)**. Exact measurements, REA findings, module inventory and documented limitations are in [`PARITY_COVERAGE_REPORT.md`](PARITY_COVERAGE_REPORT.md); per-item status is in [`PARITY_CHECKLIST.md`](PARITY_CHECKLIST.md).
