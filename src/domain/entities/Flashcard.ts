import type {ArchiveMetadata} from '../value-objects/FsrsCardState';

/**
 * Connects one semantic VocabularyItem to one Deck.
 * Supports enforcing one active Flashcard per (vocabularyItemId, deckId)
 * while preserving archived cards and append-only review history.
 * Archive state is represented exclusively via `archive: ArchiveMetadata`.
 */
export interface Flashcard {
  readonly id: string;
  readonly workspaceId: string;
  readonly deckId: string;
  readonly vocabularyItemId: string;
  readonly primaryOccurrenceId: string | null;
  readonly archive: ArchiveMetadata;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export function isFlashcardActive(flashcard: Flashcard): boolean {
  return !flashcard.archive.isArchived;
}
