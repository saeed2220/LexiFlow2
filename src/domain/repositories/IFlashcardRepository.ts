import type {Flashcard} from '../entities/Flashcard';
import type {ReviewLog} from '../entities/ReviewLog';
import type {SchedulingState} from '../entities/SchedulingState';

/**
 * Contract managing Flashcards, SchedulingState projections, and append-only ReviewLogs.
 * Enforces one active Flashcard per (vocabularyItemId, deckId) while preserving review history.
 */
export interface IFlashcardRepository {
  listByDeck(deckId: string): Promise<readonly Flashcard[]>;
  findActiveByVocabularyAndDeck(
    vocabularyItemId: string,
    deckId: string,
  ): Promise<Flashcard | null>;
  getSchedulingState(flashcardId: string): Promise<SchedulingState | null>;
  listReviewLogs(flashcardId: string): Promise<readonly ReviewLog[]>;
  appendReviewLog(log: ReviewLog): Promise<void>;
}
