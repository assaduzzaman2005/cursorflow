## Summary

Describe what changed and why. Link related issues (`Fixes #123`).

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / internal cleanup
- [ ] Documentation
- [ ] Build, packaging or CI

## Screenshots / recordings (UI changes)

Attach before/after screenshots or a short clip. Use only original content you are allowed to share.

## How has this been tested?

- [ ] `npm test`
- [ ] `npm run build`
- [ ] `npm run test:e2e` (UI, inspector, timeline, CSP or preload changes)
- [ ] `npm run test:faults` (export, cancellation, project loading or error handling changes)
- [ ] `npm run audit`
- [ ] Packaged app smoke-tested (`npm run dist:win` / `dist:linux`) — if packaging/build files changed

Include relevant logs or notes:

```text
(command output summary)
```

## Checklist

- [ ] My code follows the project's coding guidelines in `CONTRIBUTING.md`.
- [ ] I added or updated tests for the behavior I changed.
- [ ] I updated docs (`README.md`, `docs/`, in-app copy) where user-facing behavior changed.
- [ ] All new assets are original or permissively licensed under the MIT License.
- [ ] No proprietary code, brand strings, reference assets, local machine paths, secrets, generated binaries or test exports are included.
- [ ] The Electron 37 MessagePort transfer-list workaround was not bypassed without re-testing `test:e2e` and `test:faults`.
- [ ] I agree my contributions are licensed under the MIT License.
