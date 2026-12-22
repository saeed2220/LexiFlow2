import type {FsrsSchedulingSnapshot} from '../value-objects/FsrsCardState';

/**
 * Mutable current scheduling projection for a single Flashcard.
 * Separate from VocabularyItem and append-only ReviewLog.
 */
export interface SchedulingState {
  readonly id: string;
  readonly workspaceId: string;
  readonly flashcardId: string;
  readonly algorithm: 'fsrs-6';
  readonly schedulingEpoch: number;
  readonly snapshot: FsrsSchedulingSnapshot;
  readonly updatedAtIso: string;
}
