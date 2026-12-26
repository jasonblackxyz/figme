# FIGMII

Monospace ASCII-grid design editor built with React 19, TypeScript, Zustand, and Vite.

## Quick Start

Requires Node.js `>=20.19.0` or `>=22.12.0` (see `.nvmrc`).

```bash
npm ci
npm run dev
```

## Verification Commands

```bash
npm run lint           # ESLint (including primitive boundary rules)
npm run typecheck      # tsc -b --noEmit
npm test               # Vitest unit & component suite
npm run test:coverage  # Vitest with v8 coverage thresholds on src/primitives/
npm run build          # tsc -b && vite build
```

## Recovery & Persistence

- Documents auto-save per tab to both `localStorage` and IndexedDB, and restore the newest valid snapshot on reload.
- If a render error occurs, `AppErrorBoundary` provides clickable **Undo Last Action**, **Download Document JSON Backup**, and **Reset Canvas & Clear Tab Save** recovery controls.

## Architecture & Integration

See [CLAUDE.md](CLAUDE.md) for architecture details and `window.FIGMII` documentation. Note that standalone `FIGMII`'s `readme-design-package-v1` export targets `readme-app`'s retired buffer renderer (`_archive/figmii/`); active `readme-app` uses its own embedded `figmii/` tool (`designs/<id>/design.json`).
