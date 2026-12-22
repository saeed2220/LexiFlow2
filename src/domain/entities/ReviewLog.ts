import type {
  FsrsSchedulingSnapshot,
  ReviewGrade,
} from '../value-objects/FsrsCardState';

/**
 * Immutable, append-only review event referencing a Flashcard.
 * Preserved across Deck, VocabularyItem, or Flashcard archiving.
 */
export interface ReviewLog {
  readonly id: string;
  readonly workspaceId: string;
  readonly flashcardId: string;
  readonly schedulingEpoch: number;
  readonly grade: ReviewGrade;
  readonly reviewedAtIso: string;
  readonly durationMs: number | null;
  readonly beforeSnapshot: FsrsSchedulingSnapshot;
  readonly afterSnapshot: FsrsSchedulingSnapshot;
}
