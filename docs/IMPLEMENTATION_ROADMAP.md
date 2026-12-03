# LexiFlow2 — Implementation Roadmap

## Phase 1 (1.0 – 1.2): Project Foundation & Final Corrections (Current)
- [x] Vite + React + TypeScript (`strict: true`, `~5.9.3`) + Tailwind CSS v4 setup
- [x] Warm Paper & Ink design tokens (`tokens.css` + `@theme`), fonts, and RTL/LTR isolation (including aligned LTR-in-RTL `Input` icon/padding geometry)
- [x] Clean 4-layer architecture (`Domain`, `Application`, `Infrastructure`, `Presentation`) with unidirectional dependencies and memory-only placeholder adapters
- [x] Separated Domain entities (`LexicalForm`, `VocabularyItem`, `VocabularyOccurrence`, `Deck`, `Flashcard` with single `ArchiveMetadata` state, `SchedulingState`, immutable `ReviewLog`, `Workspace`, `MediaSource`, `Transcript`, `TranscriptSegment`, `AIJob`, `AIConsentRecord`)
- [x] Guest-to-account migration contracts & cleanup safety evaluator (`IGuestMigrationService`, `MigrationTypes`, `MigrationDto`, `GuestMigrationContractUseCase`, placeholder adapter)
- [x] Responsive `BlankLayout` and `DashboardShellLayout` shells composed in `src/app/`
- [x] Responsive Authentication & Guest Entry UI (`/auth`, `/`) with Zod validation and UI-only preview notices (plus shell placeholders for upcoming modules)
- [x] PWA manifest, clean precache (`dist/assets/aistudio/` excluded, local JPGs included, duplicate icons removed, dev SW disabled)
- [x] Compatible ESLint + TypeScript configuration (`eslint .`) and Vitest unit tests for domain invariants, Auth DTOs, and guest migration cleanup contracts

## Phase 2: Local Persistence & Guest Mode (Planned — Not Implemented)
- [ ] IndexedDB storage adapter (`IStorageService`, `IVocabularyRepository`, `IDeckRepository`, `IFlashcardRepository`)
- [ ] Persistent guest workspace and local deck/card CRUD
- [ ] Local JSON backup export/import

## Phase 3: Privacy & AI Consent + Media Import Center (Planned — Not Implemented)
- [ ] Privacy & AI Consent screen and explicit user opt-in state
- [ ] Local `.txt` / `.srt` / `.vtt` transcript parser and local audio/video playback
- [ ] Online subtitle retrieval & text-based AI extraction queue via server-side gateway

## Phase 4: Vocabulary Library, Decks & FSRS-6 Review (Planned — Not Implemented)
- [ ] Vocabulary Library filtering, search, and Vocabulary Details view
- [ ] Pure-domain FSRS-6 spaced repetition scheduler
- [ ] Interactive Flashcards, Review session, and Review Session Summary

## Phase 5: Supabase Auth, Sync & Analytics (Planned — Not Implemented)
- [ ] Supabase PostgreSQL schema migrations and Row-Level Security (RLS)
- [ ] Real Supabase Auth and idempotent, resumable, verified Guest-to-Account migration
- [ ] Analytics derived from recorded `ReviewLog` history
