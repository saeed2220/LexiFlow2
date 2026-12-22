import type {
  CreateFlashcardWithSchedulingStateInput,
  CreateFlashcardWithSchedulingStateResult,
  Deck,
  Flashcard,
  IDeckRepository,
  IFlashcardRepository,
  ISchedulingResetEventRepository,
  IVocabularyRepository,
  LexicalForm,
  RecordReviewAtomicallyInput,
  RecordReviewAtomicallyResult,
  RecoverSchedulingProjectionAtomicallyInput,
  RecoverSchedulingProjectionAtomicallyResult,
  ResetFlashcardSchedulingAtomicallyInput,
  ResetFlashcardSchedulingAtomicallyResult,
  ReviewLog,
  SchedulingResetEvent,
  SchedulingState,
  VocabularyItem,
  VocabularyOccurrence,
} from '../../domain';

/**
 * Empty foundation placeholder repositories.
 * Local IndexedDB persistence and Supabase sync are deferred to later stages.
 */
export class PlaceholderVocabularyRepository implements IVocabularyRepository {
  public async listByWorkspace(
    _workspaceId: string,
  ): Promise<readonly VocabularyItem[]> {
    return [];
  }

  public async listActiveByWorkspace(
    _workspaceId: string,
  ): Promise<readonly VocabularyItem[]> {
    return [];
  }

  public async findById(_id: string): Promise<VocabularyItem | null> {
    return null;
  }

  public async findByWorkspaceAndLexicalSense(
    _workspaceId: string,
    _lexicalFormId: string,
    _senseIndex: number,
  ): Promise<VocabularyItem | null> {
    return null;
  }

  public async findLexicalFormById(_id: string): Promise<LexicalForm | null> {
    return null;
  }

  public async listLexicalFormsByIds(
    _ids: readonly string[],
  ): Promise<readonly LexicalForm[]> {
    return [];
  }

  public async findLexicalFormByNormalized(
    _normalizedForm: string,
  ): Promise<LexicalForm | null> {
    return null;
  }

  public async saveLexicalForm(lexicalForm: LexicalForm): Promise<LexicalForm> {
    return lexicalForm;
  }

  public async saveVocabularyItem(item: VocabularyItem): Promise<VocabularyItem> {
    return item;
  }

  public async archiveVocabularyItem(
    _workspaceId: string,
    _vocabularyItemId: string,
    _archivedAtIso: string,
  ): Promise<VocabularyItem | null> {
    return null;
  }

  public async listOccurrencesByVocabularyItem(
    _vocabularyItemId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return [];
  }

  public async findOccurrenceById(
    _id: string,
  ): Promise<VocabularyOccurrence | null> {
    return null;
  }

  public async listOccurrencesByWorkspace(
    _workspaceId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return [];
  }

  public async listOccurrencesByTranscript(
    _workspaceId: string,
    _transcriptId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return [];
  }

  public async listOccurrencesBySegment(
    _workspaceId: string,
    _transcriptSegmentId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return [];
  }

  public async saveOccurrence(
    occurrence: VocabularyOccurrence,
  ): Promise<VocabularyOccurrence> {
    return occurrence;
  }
}

export class PlaceholderDeckRepository implements IDeckRepository {
  public async listByWorkspace(_workspaceId: string): Promise<readonly Deck[]> {
    return [];
  }

  public async listActiveByWorkspace(
    _workspaceId: string,
  ): Promise<readonly Deck[]> {
    return [];
  }

  public async findById(_id: string): Promise<Deck | null> {
    return null;
  }

  public async findByWorkspaceAndId(
    _workspaceId: string,
    _deckId: string,
  ): Promise<Deck | null> {
    return null;
  }

  public async saveDeck(deck: Deck): Promise<Deck> {
    return deck;
  }

  public async archiveDeck(
    _workspaceId: string,
    _deckId: string,
    _archivedAtIso: string,
  ): Promise<Deck | null> {
    return null;
  }
}

export class PlaceholderSchedulingResetEventRepository
  implements ISchedulingResetEventRepository
{
  public async listByFlashcard(
    _workspaceId: string,
    _flashcardId: string,
  ): Promise<readonly SchedulingResetEvent[]> {
    return [];
  }

  public async listByFlashcardIds(
    _workspaceId: string,
    _flashcardIds: readonly string[],
  ): Promise<readonly SchedulingResetEvent[]> {
    return [];
  }

  public async listByWorkspace(
    _workspaceId: string,
  ): Promise<readonly SchedulingResetEvent[]> {
    return [];
  }

  public async append(
    event: SchedulingResetEvent,
  ): Promise<SchedulingResetEvent> {
    return event;
  }
}

export class PlaceholderFlashcardRepository implements IFlashcardRepository {
  public async listByWorkspace(
    _workspaceId: string,
  ): Promise<readonly Flashcard[]> {
    return [];
  }

  public async listByDeck(_deckId: string): Promise<readonly Flashcard[]> {
    return [];
  }

  public async listActiveByDeck(
    _workspaceId: string,
    _deckId: string,
  ): Promise<readonly Flashcard[]> {
    return [];
  }

  public async findByWorkspaceAndId(
    _workspaceId: string,
    _flashcardId: string,
  ): Promise<Flashcard | null> {
    return null;
  }

  public async findActiveByVocabularyAndDeck(
    _vocabularyItemId: string,
    _deckId: string,
  ): Promise<Flashcard | null> {
    return null;
  }

  public async saveFlashcard(flashcard: Flashcard): Promise<Flashcard> {
    return flashcard;
  }

  public async createFlashcardWithSchedulingState(
    input: CreateFlashcardWithSchedulingStateInput,
  ): Promise<CreateFlashcardWithSchedulingStateResult> {
    return {
      status: 'created',
      flashcard: input.flashcard,
      schedulingState: input.initialSchedulingState,
    };
  }

  public async archiveFlashcard(
    _workspaceId: string,
    _flashcardId: string,
    _archivedAtIso: string,
  ): Promise<Flashcard | null> {
    return null;
  }

  public async getSchedulingState(
    _flashcardId: string,
  ): Promise<SchedulingState | null> {
    return null;
  }

  public async listSchedulingStatesByWorkspace(
    _workspaceId: string,
  ): Promise<readonly SchedulingState[]> {
    return [];
  }

  public async saveSchedulingState(
    state: SchedulingState,
  ): Promise<SchedulingState> {
    return state;
  }

  public async listReviewLogs(
    _flashcardId: string,
  ): Promise<readonly ReviewLog[]> {
    return [];
  }

  public async listReviewLogsByFlashcardIds(
    _workspaceId: string,
    _flashcardIds: readonly string[],
  ): Promise<readonly ReviewLog[]> {
    return [];
  }

  public async countReviewLogsByFlashcardIds(
    _workspaceId: string,
    _flashcardIds: readonly string[],
  ): Promise<Readonly<Record<string, number>>> {
    return {};
  }

  public async listReviewLogsByWorkspace(
    _workspaceId: string,
  ): Promise<readonly ReviewLog[]> {
    return [];
  }

  public async appendReviewLog(_log: ReviewLog): Promise<void> {
    // No-op in placeholder; IndexedDB append-only persistence deferred to Stage 2.2+.
  }

  public async listSchedulingResetEventsByFlashcardIds(
    _workspaceId: string,
    _flashcardIds: readonly string[],
  ): Promise<readonly SchedulingResetEvent[]> {
    return [];
  }

  public async recordReviewAtomically(
    _input: RecordReviewAtomicallyInput,
  ): Promise<RecordReviewAtomicallyResult> {
    return {
      status: 'rejected',
      code: 'NOT_FOUND',
      target: 'flashcard',
      message: 'PlaceholderFlashcardRepository has no persisted flashcards.',
    };
  }

  public async recoverSchedulingProjectionAtomically(
    _input: RecoverSchedulingProjectionAtomicallyInput,
  ): Promise<RecoverSchedulingProjectionAtomicallyResult> {
    return {
      status: 'rejected',
      code: 'NOT_FOUND',
      target: 'flashcard',
      message: 'PlaceholderFlashcardRepository has no persisted flashcards.',
    };
  }

  public async resetFlashcardSchedulingAtomically(
    _input: ResetFlashcardSchedulingAtomicallyInput,
  ): Promise<ResetFlashcardSchedulingAtomicallyResult> {
    return {
      status: 'rejected',
      code: 'NOT_FOUND',
      target: 'flashcard',
      message: 'PlaceholderFlashcardRepository has no persisted flashcards.',
    };
  }
}
