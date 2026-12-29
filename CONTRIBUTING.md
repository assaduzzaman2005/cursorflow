# Contributing to CursorFlow

Thanks for helping make CursorFlow better! It is an MIT-licensed, local-first Electron app, and contributions of all sizes are welcome — bug reports, docs fixes, tests, platform fixes and focused features.

## Ground rules

- **Clean-room and original assets only.** Do not paste code, binaries, images, cursors, audio, fonts or other assets from another screen-recording product into this repository. Every cursor pack, mesh background, demo generator routine, sound and icon must be original or permissively licensed (with attribution).
- **Local-first by design.** No telemetry upload, accounts, cloud calls or hidden network activity in the app.
- **Keep it cross-platform.** Windows 11 is the primary target; Linux must keep building and exporting. Guard Windows-only helpers (for example `CursorTelemetry.exe` and WASAPI loopback) behind runtime platform checks.
- **Be respectful.** Participation is covered by our [Code of Conduct](CODE_OF_CONDUCT.md).

## Development setup

Prerequisites: Node.js 20.19+ or 22.12+, npm, and Git. Building the Windows telemetry helper uses the .NET Framework `csc.exe` that ships with Windows 11 — no Visual Studio Build Tools or admin rights are needed.

```powershell
# Windows 11
npm ci
npm run setup:win     # fetch portable FFmpeg into bin/, compile native/CursorTelemetry.exe
npm run dev           # Vite + Electron with hot reload
```

```bash
# Linux (Debian/Ubuntu example)
sudo apt install ffmpeg
npm ci
npm run ensure:ffmpeg   # copy system ffmpeg/ffprobe into bin/
npm run build
npm start
```

FFmpeg (`bin/`) and the compiled telemetry helper are provisioned locally and are not committed. Icons in `build/icon.png` and `build/icon.ico` are generated from `build/icon.svg` with `npm run build:icon` (requires a desktop session for Electron's rasterizer); commit the regenerated files when you change the artwork.

## Project map

| Path | What lives there |
|---|---|
| `electron/main.ts`, `electron/preload.ts` | Window lifecycle, capture/telemetry/export IPC, `.cflow` I/O, CSP-aware protocol handler, FFmpeg/WebCodecs supervisors |
| `src/engine/` | Deterministic 240 Hz simulation, cursor smoothing, auto-zoom, WebGL2 renderer + shaders, WebCodecs MP4 path, FFmpeg export pipeline, demo generator |
| `src/components/` | Top bar, viewport, inspector tabs, timeline, recorder, export modal, error boundary |
| `src/store/` | Zustand stores (project/history, recorder, UI) and simulation cache |
| `src/shared/` | Typed IPC contracts and FFmpeg command builders |
| `scripts/` | Build, provisioning, smokes, fault-injection gate and open-source audit |
| `tests/` | Vitest unit suites (deterministic logic, schemas, export argument builders, WAV, layout) |
| `e2e/` | Playwright Electron end-to-end suite against the real production build |

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the process model and export pipeline details.

## Verification before opening a PR

Run the checks that match your change:

| Change | Required checks |
|---|---|
| Any code change | `npm test` and `npm run build` |
| Renderer UI, inspector, timeline, CSP or preload | `npm run test:e2e` |
| Export pipeline, cancel/cleanup, project loading, error handling | `npm run test:faults` |
| Docs, workflows, packaging, assets | `npm run audit` |
| Always | `npm run audit` (fast, catches accidental secrets/paths/large artifacts) |

Tips:

- `npm run test:e2e` builds the app and boots real Electron windows in isolated temporary data directories. It takes ~1–2 minutes and captures the documentation screenshots under `docs/screenshots/`.
- `npm run test:faults` takes ~2 minutes and exercises a forced QSV failure → `libx264` retry, mid-export cancellation on both the FFmpeg and WebCodecs paths (including orphan-process and temp-file checks), corrupt/edge-case project bundles and the React error boundary.
- Never leave a build, test log, `test_export.*` file or `.cflow` bundle staged. `.gitignore` already covers them.

## Coding guidelines

- **TypeScript everywhere.** Both `tsconfig.json` (renderer) and `tsconfig.electron.json` (main/preload) must pass `npm run typecheck`.
- **Match the surrounding style.** Functional React components, Zustand selectors, Tailwind utility classes, no new UI libraries without discussion.
- **Do not break Electron 37 MessagePort transport.** On Electron 37, a renderer→main `MessagePort` message whose transfer list contains the `ArrayBuffer` arrives with `event.data === null`. The FFmpeg fallback path therefore posts frames as structured clones with one in-flight frame and per-frame acks. Do not re-add a transfer list in `electron/preload.ts` without reproducing the E2E and fault gates on Electron 37.
- **CSP.** Production builds inject a strict Content-Security-Policy via `vite.config.ts`. Avoid inline scripts, remote URLs and `eval`; use `cflow://`, `blob:` and data URLs as the existing code does.
- **Export cancellation must be symmetric.** Any new async stage on an export path must observe `AbortSignal` and notify main so child processes, temporary files and partial outputs are cleaned up. `scripts/test_faults.mjs` enforces this.
- **Data-testid stability.** `e2e/studio.spec.ts` and `scripts/test_faults.mjs` rely on the existing `data-testid` attributes and accessible names. Rename them only with the tests.
- **Platform binaries.** Resolve bundled tools through `findBinary()` in `electron/main.ts` (`<app>/bin`, `<resources>/bin`, then `<app>/../bin`). The packaged app ships them under `resources/bin` and `resources/native` via `electron-builder.yml`.

## Adding tests

- Pure logic (springs, auto-zoom, export args, schema normalization, WAV helpers) belongs in `tests/*.test.ts`.
- User-visible workflows belong in `e2e/studio.spec.ts`, using the sample project and pixel sampling helpers already defined there.
- Failure paths belong in `scripts/test_faults.mjs`. Use `CURSORFLOW_USER_DATA_DIR` and `CURSORFLOW_DATA_DIR` to isolate Electron state; never write into the developer's real Documents folder during tests.

## Commit and pull-request process

1. Fork the repository and create a topic branch (`fix/timeline-trim`, `feat/export-preset`, …).
2. Keep commits focused and describe the behavior change in the imperative mood.
3. Fill in the pull-request template: summary, linked issue, screenshots/GIFs for visual changes, and the verification commands you ran.
4. Make sure CI is green on both Windows and Linux.
5. By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

## Reporting bugs and security issues

- Use the issue templates for reproducible bugs and feature requests; include OS, app version, encoder (`auto` / `x264`), FFmpeg version and relevant logs with personal paths removed.
- Report vulnerabilities privately as described in [`SECURITY.md`](SECURITY.md), not in a public issue.
- Do not attach proprietary installers, extracted assets or reference-product material to issues or pull requests.
