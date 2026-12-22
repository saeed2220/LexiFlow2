# LexiFlow2 — Windows Desktop Packaging Guide

This document describes how LexiFlow2 is packaged as a native Windows desktop application (`LexiFlow2-Setup.exe`) using Electron and `electron-builder` without altering the web PWA build, React/Vite architecture, IndexedDB Schema v3, or FSRS-6 logic.

## 1. Architecture Overview

- **Web PWA Build (`dist/`):** Built unchanged with `npm run build` (`vite build` + `VitePWA`). Still deployable as a standalone web PWA.
- **Desktop Main Process (`dist-electron/main.cjs`):** Bundled from `electron/main.ts` and `electron/security.ts` via `scripts/build-electron.mjs` (`esbuild`, CommonJS target).
- **Custom Origin (`app://lexiflow2/`):**
  - Registered as a privileged, standard, secure scheme before `app.whenReady()`.
  - Serves static assets strictly from `dist/` with path-traversal, Windows drive-letter, and symlink-escape protection plus proper MIME headers (`X-Content-Type-Options: nosniff`).
  - Falls back to `dist/index.html` only for extensionless SPA routes so React Router's `BrowserRouter`, query parameters, and reloads work unchanged without modifying `vite.config.ts` or running a local HTTP port.
  - Service Worker registration in `src/main.tsx` is automatically restricted to `http:` and `https:` origins so the desktop app always loads updated bundled assets immediately after an upgrade while keeping the web PWA Service Worker unchanged.
- **Zero External Browser Dependency:** The packaged app ships Chromium inside Electron and renders the local production `dist/` bundle directly.

## 2. Security Configuration

The `BrowserWindow` runs with strict isolation and no preload bridge:

- `contextIsolation: true`
- `nodeIntegration: false`
- `nodeIntegrationInWorker: false`
- `nodeIntegrationInSubFrames: false`
- `sandbox: true`
- `webSecurity: true`
- `allowRunningInsecureContent: false`
- `webviewTag: false`
- No preload script and zero Node.js APIs exposed to the renderer (LexiFlow2 uses pure browser APIs: IndexedDB, Blob downloads, and `<input type="file">`).
- All runtime permissions (camera, microphone, geolocation, etc.) are denied by default.
- Popups and external navigations outside `app://lexiflow2` are blocked; only validated `http:` / `https:` links open externally via `shell.openExternal`.
- Single-instance lock prevents concurrent desktop instances from competing on local IndexedDB locks.

## 3. Data Persistence & Updates

- **Database:** `lexiflow2-local-db`, IndexedDB Schema v3 (14 Object Stores) — unchanged.
- **Storage Location on Windows:** `%APPDATA%\LexiFlow2\IndexedDB\` (bound to the stable `app://lexiflow2` origin and `appId: com.lexiflow2.desktop`).
- **Upgrades & Reinstalls:**
  - `userData` is completely separate from the application installation folder.
  - `nsis.deleteAppDataOnUninstall` is explicitly set to `false` so upgrades and reinstalls preserve user data.
  - HTML responses use `Cache-Control: no-store`, unhashed public files use `no-cache`, and only Vite content-hashed files under `dist/assets/` are marked `immutable`, so newly installed versions immediately load updated bundles.
- **Backup & Restore:** Existing Backup V1/V2/V3 export (`<a download>`) and import (`<input type="file">`) continue to work natively inside Electron via Chromium dialogs without exposing filesystem APIs to the renderer.

## 4. Application Icon Format

Windows EXE and NSIS installers require a multi-resolution `.ico` file:

- **Windows Icon:** `electron/resources/icon.ico`
  - Required formats/sizes included: `16×16`, `32×32`, `48×48`, `64×64`, `128×128` (ICO frames) and `256×256` (PNG-compressed ICO frame).
  - Generated from `public/pwa-512x512.png` with transparent/clean edges using ImageMagick:
    ```bash
    convert public/pwa-512x512.png -background none -define icon:auto-resize=256,128,64,48,32,16 electron/resources/icon.ico
    ```
- **Fallback / Cross-Platform Icon:** `electron/resources/icon.png` (`512×512` PNG).

Note: `electron/resources/` is kept outside `.gitignore`'s `build/` entry so desktop icon assets are always version-controlled.

## 5. Available Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start Vite web dev server (unchanged) |
| `npm run build` | Build production web PWA into `dist/` (unchanged) |
| `npm run electron:typecheck` | Strict TypeScript check for `electron/**/*.ts` |
| `npm run electron:build` | Bundle `electron/main.ts` to `dist-electron/main.cjs` |
| `npm run electron:dev` | Build production `dist/` + `dist-electron/main.cjs` and launch Electron |
| `npm run desktop:build` | Build both Vite production `dist/` and Electron main bundle |
| `npm run desktop:pack` | Build unpacked desktop directory under `release/` (testing) |
| `npm run desktop:dist:win` | Build Windows NSIS installer `release/LexiFlow2-Setup.exe` |

## 6. How to Generate `LexiFlow2-Setup.exe`

### Option A — GitHub Actions Windows Runner (Recommended)

A ready-to-use workflow is included at `.github/workflows/build-windows.yml` (`windows-latest`).

1. Push the repository (including `.github/workflows/build-windows.yml` and `electron/`) to GitHub.
2. Open **Actions → Build Windows Desktop Installer → Run workflow** (or push a version tag like `v1.0.0`).
3. The workflow installs dependencies strictly from the lockfile, runs TypeScript, Electron typecheck, ESLint, all Vitest tests, builds and verifies `dist/` and `dist-electron/main.cjs`, runs `electron-builder --win nsis --publish never`, verifies the `.exe` exists, is non-empty, and starts with a valid Windows PE (`MZ`) header, and computes its SHA-256 checksum.
4. Download the **LexiFlow2-Windows-Installer** artifact containing:
   - `LexiFlow2-Setup.exe`
   - `LexiFlow2-Setup.exe.sha256`

### Option B — Locally on Windows (Windows 10/11 x64)

Prerequisites: **Node.js 22+**, **npm** (or **Bun** matching `bun.lock`).

```powershell
# 1. Install dependencies (including Electron binary)
bun install --frozen-lockfile
# or: npm install

# 2. Verify types, lint, and tests
npm run lint
npm run electron:typecheck
npm run lint:eslint
npm test

# 3. Build production Vite bundle, Electron main bundle, and NSIS installer
npm run desktop:dist:win
```

Output installer path:
```text
release\LexiFlow2-Setup.exe
```

## 7. Notes & Optional Production Enhancements

- **Code Signing:** Builds are currently unsigned (`CSC_IDENTITY_AUTO_DISCOVERY=false` in CI). For public distribution without Windows SmartScreen warnings, configure an OV/EV code-signing certificate (`WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` secrets in GitHub Actions).
- **Offline Fonts:** `Vazirmatn` (400–800), `Inter` (400–700, latin + latin-ext), and `JetBrains Mono` (400–600, latin + latin-ext) are bundled locally via `@fontsource` and imported in `src/styles/fonts.ts` (precached by the PWA Workbox service worker and shipped inside `dist/assets/` for offline desktop use). Only `Material Symbols Outlined` still loads from Google Fonts and can be bundled locally in a future update for full offline icon fidelity.
- **PWA Output Preserved:** Desktop packaging reads `dist/` as-is and outputs installers exclusively to `release/`.
