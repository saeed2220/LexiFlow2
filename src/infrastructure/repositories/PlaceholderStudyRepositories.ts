import type {
  Deck,
  Flashcard,
  IDeckRepository,
  IFlashcardRepository,
  IVocabularyRepository,
  LexicalForm,
  ReviewLog,
  SchedulingState,
  VocabularyItem,
  VocabularyOccurrence,
} from '../../domain';

/**
 * Empty foundation placeholder repositories.
 * Local IndexedDB (Dexie/IDB) and Supabase sync are deferred to later phases.
 */
export class PlaceholderVocabularyRepository implements IVocabularyRepository {
  public async listByWorkspace(
    _workspaceId: string,
  ): Promise<readonly VocabularyItem[]> {
    return [];
  }

  public async findById(_id: string): Promise<VocabularyItem | null> {
    return null;
  }

  public async findLexicalFormByNormalized(
    _normalizedForm: string,
  ): Promise<LexicalForm | null> {
    return null;
  }

  public async listOccurrencesByVocabularyItem(
    _vocabularyItemId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return [];
  }
}

export class PlaceholderDeckRepository implements IDeckRepository {
  public async listByWorkspace(_workspaceId: string): Promise<readonly Deck[]> {
    return [];
  }

  public async findById(_id: string): Promise<Deck | null> {
    return null;
  }
}

export class PlaceholderFlashcardRepository implements IFlashcardRepository {
  public async listByDeck(_deckId: string): Promise<readonly Flashcard[]> {
    return [];
  }

  public async findActiveByVocabularyAndDeck(
    _vocabularyItemId: string,
    _deckId: string,
  ): Promise<Flashcard | null> {
    return null;
  }

  public async getSchedulingState(
    _flashcardId: string,
  ): Promise<SchedulingState | null> {
    return null;
  }

  public async listReviewLogs(
    _flashcardId: string,
  ): Promise<readonly ReviewLog[]> {
    return [];
  }

  public async appendReviewLog(_log: ReviewLog): Promise<void> {
    // No-op in Phase 1.1 foundation; real persistence deferred to Phase 2/4.
  }
}
