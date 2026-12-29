# Security Policy

CursorFlow is a local-first desktop application. It does not run a server, require an account, or upload recordings. Security reports are still very welcome — especially issues involving the Electron process boundary, project bundles, bundled tools or the export pipeline.

## Supported versions

| Version | Supported |
|---|---|
| 1.0.x | ✅ Security fixes |
| < 1.0 | ❌ |

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report vulnerabilities privately through GitHub's **Security → Report a vulnerability** (Security Advisories) for this repository. If advisories are not enabled yet, contact the repository owner directly through GitHub and include "CursorFlow security" in the subject.

Please include:

- A short description of the issue and its impact
- Steps to reproduce (proof-of-concept files help — keep them minimal)
- Affected version/commit, operating system and architecture
- Any suggested mitigation or fix

Never include real secrets, personal recordings or third-party proprietary material in a report.

## What to expect

- **Acknowledgement:** best effort within 3 business days
- **Triage:** an initial assessment and severity within 7 business days
- **Fix & disclosure:** coordinated disclosure once a fix is available; reporters are credited unless they prefer otherwise

This is a volunteer-maintained project, so these timelines are goals rather than contractual SLAs.

## Scope

In scope:

- Electron main/preload IPC and `contextBridge` exposure (`electron/main.ts`, `electron/preload.ts`)
- The custom `cflow://` protocol handler and range handling
- `.cflow` bundle loading, project JSON parsing/normalization and asset import
- Production Content-Security-Policy and renderer isolation settings
- Export job handling: output paths, temporary files, subprocess spawning and cleanup
- The Win32 telemetry helper (`native/CursorTelemetry.cs`)
- Supply-chain concerns in build/release workflows (for example a compromised dependency or release artifact)

Out of scope:

- Unsigned installers triggering Windows SmartScreen or antivirus heuristics (code signing certificates are not currently provisioned; verify SHA-256 hashes from the GitHub Release)
- Vulnerabilities that require an attacker to already control the local machine or the user's OS account
- Browser/FFmpeg/Electron vulnerabilities without a CursorFlow-specific exploit path (please also report those upstream)
- Social engineering, physical access or denial of service from intentionally opening a huge hand-crafted project

## Hardening notes for researchers

- The renderer runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false` (needed for the preload MessagePort bridge) and a strict production CSP injected at build time.
- External navigation and new windows are blocked (`setWindowOpenHandler` denies all).
- Project folders are read on demand; media is served through the `cflow://` protocol with path confinement to the opened bundle. If you find a traversal or unexpected file-read vector, that is in scope.
- FFmpeg and ffprobe are bundled or provisioned locally; the app never invokes a shell (`shell: true` is not used for child processes).
- Automated hygiene checks (`npm run audit`) help prevent secrets, local paths and proprietary material from entering the repository. They are not a substitute for secure coding review.
