# LexiFlow2 — Project Overview

## Product Identity
**LexiFlow2** is a privacy-first, local-first English vocabulary learning Progressive Web Application (PWA).

- **Primary Interface Language:** Persian (`fa`)
- **Default Interface Direction:** Right-to-Left (`dir="rtl"`)
- **Embedded Learning Content:** English (`en`, strictly isolated `dir="ltr"` with `unicode-bidi: isolate`)
- **Target Platforms:** Desktop browsers, mobile browsers, and installable PWA (`standalone` display mode)

## Technology Foundation
- **UI Framework:** React 19 + TypeScript (`strict: true`)
- **Build Tool:** Vite 8 + `@tailwindcss/vite` (Tailwind CSS v4)
- **Routing:** `react-router-dom`
- **Validation:** `zod`
- **PWA Integration:** `vite-plugin-pwa` (Workbox precache + Web App Manifest + custom Warm Paper & Ink icons)
- **Quality & Testing:** ESLint (`eslint.config.js`) + Vitest (`vitest.config.ts`, `tests/`)

## Current Scope (Phase 1.2 Foundation Corrections)
The repository delivers the corrected Phase 1 architectural foundation (contracts and memory-only presentation placeholders; no Phase 2+ persistence or cloud integration):
1. Pure Domain model separating `LexicalForm`, `VocabularyItem`, `VocabularyOccurrence`, `Deck`, `Flashcard` (single `ArchiveMetadata` state), `SchedulingState`, and append-only `ReviewLog`, alongside `UserProfile`, `Workspace`, `MediaSource`, `Transcript`, `TranscriptSegment`, `AIJob`, and `AIConsentRecord`.
2. Strict unidirectional dependency flow (`app -> features -> shared`, `app -> infrastructure`, `infrastructure -> application -> domain`) with zero upward imports from `shared/` or `features/`.
3. Centralized Warm Paper & Ink design tokens (`src/styles/tokens.css` mapped to Tailwind `@theme` in `src/index.css`) and RTL/LTR bidirectional isolation (including aligned LTR-in-RTL `Input` geometry).
4. Responsive **Authentication & Guest Entry** UI (`/auth`, `/`) with Zod validation and explicit presentation-only notices, plus shell routes for upcoming modules.
5. PWA build hygiene: excludes raw `public/assets/aistudio/` references from `dist/`, precaches local `.jpg` assets once without duplicate icon entries, disables dev service worker registration, and documents future auth/OAuth cache exclusions.
6. Working ESLint + TypeScript (`~5.9.3`) validation and Vitest unit tests for Domain invariants, Zod Auth DTOs, and Guest Migration cleanup contracts.

## Known Current Limitations
- Authentication and Guest Entry run strictly in memory; real Supabase Auth and IndexedDB persistence are not connected.
- No AI extraction, FSRS-6 scheduling calculation, local media transcript parsing, or cloud synchronization is active.
- Web fonts (`Vazirmatn`, `Inter`, `JetBrains Mono`, `Material Symbols Outlined`) load from Google Fonts CDNs when online and fall back to system fonts when uncached offline.
- Automated headless browser visual verification (`360px`–`1440px`) is not runnable in this container environment due to missing Chromium/Playwright binaries.
