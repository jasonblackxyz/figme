# Backlog

Ideas and deferred work items for Figmii.

## Completed

- **Auto-save / State Persistence** — Implemented per-tab auto-save (`src/features/file-io/autoSave.ts` + `persistenceDb.ts`) writing timestamped snapshots to `localStorage` and IndexedDB, flushing on `beforeunload`/`pagehide`/`visibilitychange`, auto-restoring the newest valid snapshot on startup, and protecting active tabs via Web Locks.

## Open

- **Cross-repo alignment with `readme-app` `format: 1`**: Standalone `FIGMII` currently exports `readme-design-package-v1` (which targeted `readme-app`'s retired buffer renderer in `_archive/figmii/`). Decide whether to deprecate the `readme-design-package-v1` target or implement a compiler targeting `readme-app`'s active `src/design/format` schema.
- **Playwright E2E suite**: Add browser smoke specs under `e2e/` (matching `playwright.config.ts`) and wire into `.github/workflows/ci.yml`.
- **Image-to-ASCII renderer**: Implement `renderImageToAscii` in `src/primitives/image-pipeline/renderer.ts` (currently an experimental stub).
