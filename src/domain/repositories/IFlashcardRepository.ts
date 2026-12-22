import type {Flashcard} from '../entities/Flashcard';
import type {ReviewLog} from '../entities/ReviewLog';
import type {
  SchedulingResetEvent,
  SchedulingResetReason,
} from '../entities/SchedulingResetEvent';
import type {SchedulingState} from '../entities/SchedulingState';
import type {
  Fsrs6ReplayDiagnostic,
  Fsrs6ReplayDiagnosticCode,
} from '../services/Fsrs6Scheduler';
import type {
  FsrsSchedulingSnapshot,
  ReviewGrade,
} from '../value-objects/FsrsCardState';

export interface CreateFlashcardWithSchedulingStateInput {
  readonly flashcard: Flashcard;
  readonly initialSchedulingState: SchedulingState;
}

export type CreateFlashcardWithSchedulingStateResult =
  | {
      readonly status: 'created';
      readonly flashcard: Flashcard;
      readonly schedulingState: SchedulingState;
    }
  | {
      readonly status: 'rejected';
      readonly code:
        | 'NOT_FOUND'
        | 'CROSS_WORKSPACE_REFERENCE'
        | 'ARCHIVED_TARGET_NOT_ALLOWED'
        | 'DUPLICATE_ACTIVE_FLASHCARD'
        | 'INVALID_INPUT';
      readonly target:
        | 'deck'
        | 'vocabularyItem'
        | 'primaryOccurrence'
        | 'flashcard';
      readonly message: string;
    };

export type VerifiedLearningStepLookup = (
  flashcardId: string,
  liveSchedulingStateUpdatedAtIso: string,
  liveSchedulingEpoch: number,
) => number | null;

export interface RecordReviewAtomicallyInput {
  readonly workspaceId: string;
  readonly flashcardId: string;
  readonly grade: ReviewGrade;
  readonly reviewedAtIso: string;
  readonly durationMs: number | null;
  readonly reviewLogId: string;
  readonly initialSchedulingStateId: string;
  readonly expectedSchedulingUpdatedAtIso?: string | null;
  readonly expectedSchedulingEpoch?: number | null;
  readonly getCachedLearningStep?: VerifiedLearningStepLookup;
}

export type RecordReviewAtomicallyResult =
  | {
      readonly status: 'recorded';
      readonly flashcard: Flashcard;
      readonly schedulingState: SchedulingState;
      readonly reviewLog: ReviewLog;
      readonly replayedLearningStep: number | null;
      readonly usedCache: boolean;
    }
  | {
      readonly status: 'repair-required';
      readonly diagnostic: Fsrs6ReplayDiagnostic;
    }
  | {
      readonly status: 'conflict';
      readonly expectedUpdatedAtIso: string | null;
      readonly actualUpdatedAtIso: string | null;
      readonly expectedSchedulingEpoch?: number | null;
      readonly actualSchedulingEpoch?: number | null;
      readonly message: string;
    }
  | {
      readonly status: 'rejected';
      readonly code:
        | 'NOT_FOUND'
        | 'CROSS_WORKSPACE_REFERENCE'
        | 'ARCHIVED_TARGET_NOT_ALLOWED'
        | 'INVALID_INPUT';
      readonly target: 'flashcard' | 'deck' | 'vocabularyItem' | 'timestamp';
      readonly message: string;
    };

export interface RecoverSchedulingProjectionAtomicallyInput {
  readonly workspaceId: string;
  readonly flashcardId: string;
  readonly newSchedulingStateId: string;
  readonly expectedTargetEpoch: number;
  readonly expectedResetEventCount: number;
  readonly expectedLatestResetEventId: string | null;
  readonly recoveredSnapshot: FsrsSchedulingSnapshot;
  readonly updatedAtIso: string;
}

export type RecoverSchedulingProjectionAtomicallyResult =
  | {
      readonly status: 'recovered';
      readonly flashcard: Flashcard;
      readonly schedulingState: SchedulingState;
      readonly targetEpoch: number;
      readonly replayedLearningStep: number;
    }
  | {
      readonly status: 'conflict';
      readonly message: string;
    }
  | {
      readonly status: 'repair-required';
      readonly diagnostic: Fsrs6ReplayDiagnostic;
    }
  | {
      readonly status: 'rejected';
      readonly code:
        | 'NOT_FOUND'
        | 'ARCHIVED_TARGET_NOT_ALLOWED'
        | 'INVALID_INPUT';
      readonly target: 'flashcard' | 'deck' | 'vocabularyItem' | 'timestamp';
      readonly message: string;
    };

export interface ResetFlashcardSchedulingAtomicallyInput {
  readonly workspaceId: string;
  readonly flashcardId: string;
  readonly resetEventId: string;
  readonly initialSchedulingStateId: string;
  readonly reason: SchedulingResetReason;
  readonly occurredAtIso: string;
  readonly diagnosticCode?: Fsrs6ReplayDiagnosticCode | null;
  readonly allowCorruptHistoryReset?: boolean;
  readonly expectedSchedulingUpdatedAtIso?: string | null;
  readonly expectedSchedulingEpoch?: number | null;
}

export type ResetFlashcardSchedulingAtomicallyResult =
  | {
      readonly status: 'reset';
      readonly flashcard: Flashcard;
      readonly schedulingState: SchedulingState;
      readonly resetEvent: SchedulingResetEvent;
      readonly previousEpoch: number;
      readonly newEpoch: number;
    }
  | {
      readonly status: 'conflict';
      readonly expectedUpdatedAtIso: string | null;
      readonly actualUpdatedAtIso: string | null;
      readonly expectedSchedulingEpoch: number | null;
      readonly actualSchedulingEpoch: number | null;
      readonly message: string;
    }
  | {
      readonly status: 'repair-required';
      readonly code:
        | 'EPOCH_CONSISTENCY_VIOLATION'
        | 'EPOCH_OVERFLOW'
        | 'MISSING_PERSISTED_STATE';
      readonly diagnostic: Fsrs6ReplayDiagnostic;
      readonly message: string;
    }
  | {
      readonly status: 'rejected';
      readonly code:
        | 'NOT_FOUND'
        | 'ARCHIVED_TARGET_NOT_ALLOWED'
        | 'INVALID_INPUT';
      readonly target: 'flashcard' | 'deck' | 'vocabularyItem' | 'timestamp';
      readonly message: string;
    };

/**
 * Contract managing Flashcards, SchedulingState projections, append-only ReviewLogs,
 * and append-only SchedulingResetEvents.
 * Enforces one active Flashcard per (vocabularyItemId, deckId) while preserving review history.
 * ReviewLog and SchedulingResetEvent are strictly append-only (no update or delete operations).
 */
export interface IFlashcardRepository {
  listByWorkspace(workspaceId: string): Promise<readonly Flashcard[]>;
  listByDeck(deckId: string): Promise<readonly Flashcard[]>;
  listActiveByDeck(
    workspaceId: string,
    deckId: string,
  ): Promise<readonly Flashcard[]>;
  findByWorkspaceAndId(
    workspaceId: string,
    flashcardId: string,
  ): Promise<Flashcard | null>;
  findActiveByVocabularyAndDeck(
    vocabularyItemId: string,
    deckId: string,
  ): Promise<Flashcard | null>;
  saveFlashcard(flashcard: Flashcard): Promise<Flashcard>;
  createFlashcardWithSchedulingState(
    input: CreateFlashcardWithSchedulingStateInput,
  ): Promise<CreateFlashcardWithSchedulingStateResult>;
  archiveFlashcard(
    workspaceId: string,
    flashcardId: string,
    archivedAtIso: string,
  ): Promise<Flashcard | null>;
  getSchedulingState(flashcardId: string): Promise<SchedulingState | null>;
  listSchedulingStatesByWorkspace(
    workspaceId: string,
  ): Promise<readonly SchedulingState[]>;
  saveSchedulingState(state: SchedulingState): Promise<SchedulingState>;
  listReviewLogs(flashcardId: string): Promise<readonly ReviewLog[]>;
  listReviewLogsByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
  ): Promise<readonly ReviewLog[]>;
  countReviewLogsByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
  ): Promise<Readonly<Record<string, number>>>;
  listReviewLogsByWorkspace(workspaceId: string): Promise<readonly ReviewLog[]>;
  appendReviewLog(log: ReviewLog): Promise<void>;
  listSchedulingResetEventsByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
  ): Promise<readonly SchedulingResetEvent[]>;
  recordReviewAtomically(
    input: RecordReviewAtomicallyInput,
  ): Promise<RecordReviewAtomicallyResult>;
  recoverSchedulingProjectionAtomically(
    input: RecoverSchedulingProjectionAtomicallyInput,
  ): Promise<RecoverSchedulingProjectionAtomicallyResult>;
  resetFlashcardSchedulingAtomically(
    input: ResetFlashcardSchedulingAtomicallyInput,
  ): Promise<ResetFlashcardSchedulingAtomicallyResult>;
}
