# LexiFlow2 — Architecture & Layer Boundaries

## Layered Architecture
LexiFlow2 enforces strict unidirectional dependencies across four layers:

1. **Domain Layer (`src/domain/`)**
   - Pure TypeScript entities separated by responsibility:
     - Identity & workspace: `UserProfile`, `Workspace`
     - Lexical & semantic separation: `LexicalForm`, `VocabularyItem` (decoupled from `Deck` and FSRS scheduling), `VocabularyOccurrence`
     - Source & transcript context: `MediaSource`, `Transcript`, `TranscriptSegment`
     - Deck & study scheduling separation: `Deck`, `Flashcard` (one active card per `(vocabularyItemId, deckId)`, single authoritative `archive: ArchiveMetadata` state via `isFlashcardActive`), `SchedulingState` (`fsrs-6`-compatible snapshot), and immutable append-only `ReviewLog`
     - AI & consent models: `AIJob`, `AIConsentRecord`
   - Value objects & pure domain helpers: `CefrLevel`, `FsrsCardState`, `FsrsSchedulingSnapshot`, `ReviewGrade`, discriminated `ArchiveMetadata` (`ACTIVE_ARCHIVE_METADATA`, `createArchivedMetadata`), `LocaleConfig`, `MigrationCheckpoint`, `MigrationVerificationSummary` (`evaluateGuestCleanupDecision`, `createMigrationVerificationSummary`).
   - Repository and service contracts: `IAuthRepository`, `IVocabularyRepository`, `IDeckRepository`, `IFlashcardRepository`, `IStorageService`, `IAiEnrichmentProvider`, `IGuestMigrationService`.
   - **Rule:** Zero imports from React, Vite, Zod, Supabase, Firebase, IndexedDB, browser APIs, or AI SDKs.

2. **Application Layer (`src/application/`)**
   - Zod DTO validation schemas (`AuthDto.ts`, `MigrationDto.ts`), DI container contract (`ApplicationContainer`), and use cases (`PreviewAuthSessionUseCase`, `GuestMigrationContractUseCase`).
   - Depends only on `src/domain/` and `zod`.

3. **Infrastructure Layer (`src/infrastructure/`)**
   - Implements Domain contracts and provides the DI factory (`createApplicationContainer.ts`).
   - Houses Phase 1 memory-only placeholder adapters (`PlaceholderAuthRepository`, `PlaceholderVocabularyRepository`, `PlaceholderDeckRepository`, `PlaceholderFlashcardRepository`, `PlaceholderLocalStorageService`, `PlaceholderAiProvider`, `PlaceholderGuestMigrationService`).
   - **Rule:** Firebase is intentionally excluded. Real IndexedDB and Supabase adapters remain deferred to Phase 2+.

4. **Presentation Layer (`src/app/`, `src/features/`, `src/shared/`)**
   - `src/app/`: Composition root (`AppProviders`, `ContainerProvider`, `ErrorBoundary`), `AppRouter` (attaches `BlankLayout` and `DashboardShellLayout`), and layout shells.
   - `src/features/`: Feature modules (`auth`, `dashboard`, `media`, `vocabulary`, `decks`, `flashcards`, `review`, `analytics`, `settings`). Features never import `src/app/` or `src/infrastructure/`.
   - `src/shared/`: Reusable UI components (`Button`, `Card`, `Input`, `SegmentedTabs`, `StateNotice`, `LtrText`, `FoundationPlaceholderContent`, `PWAInstallButton`, `OfflineIndicator`), `AppContainerContext`, hooks, constants, and error/not-found pages. `src/shared/` never imports from `src/app/`, `src/features/`, or `src/infrastructure/`.

## Guest-to-Account Migration Architecture (Contract-Only in Phase 1)
`IGuestMigrationService` (`src/domain/services/IGuestMigrationService.ts`), `MigrationTypes.ts`, `MigrationDto.ts`, and `GuestMigrationContractUseCase` (`src/application/use-cases/GuestMigrationContract.ts`) establish contracts and pure domain verification checks for future migration supporting:
- **Idempotency** via stable `idempotencyKey` and client record IDs
- **Resumability** via `MigrationCheckpoint` (`lastCompletedScope`)
- **Deduplication** across `LexicalForm`, `(lexicalFormId, senseIndex)`, active `(vocabularyItemId, deckId)` `Flashcard`, and `ReviewLog` event IDs
- **Explicit Verification & Non-Destructive Cleanup:** `MigrationVerificationSummary` carries explicit `canClearGuestSource` and `cleanupDecisionReason`. Both `evaluateGuestCleanupDecision` and `GuestMigrationContractUseCase.verifyBeforeGuestCleanup` prohibit cleanup unless `verified === true`, `expectedCount > 0`, `verifiedCount === expectedCount`, and `verifiedAtIso` is present. Failed, partial, empty, or inconsistent verification preserves all guest source data.
- **Retryability** for partial batch failures (`evaluateBatchRetry`)

No actual IndexedDB reads, IndexedDB deletions, Supabase writes, or data transfers are executed in Phase 1. `PlaceholderGuestMigrationService` always returns `verified: false` and `canClearGuestSource: false`.
