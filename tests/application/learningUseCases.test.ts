import {describe, expect, it, vi} from 'vitest';
import {
  DeckUseCase,
  FlashcardUseCase,
  ReviewUseCase,
  VocabularyUseCase,
  type IIdGenerator,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  replayFsrs6LearningStep,
  scheduleFsrs6Review,
  type AuthSessionState,
  type Deck,
  type Flashcard,
  type IAuthRepository,
  type IDeckRepository,
  type IFlashcardRepository,
  type IVocabularyRepository,
  type LexicalForm,
  type ReviewLog,
  type SchedulingState,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';

function createSequenceIdGenerator(): IIdGenerator {
  let counter = 0;
  return {
    nextId: () => `id-${++counter}`,
  };
}

function createInMemoryHarness() {
  const ws1: Workspace = {
    id: 'ws-1',
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: 'فضای کار اول',
    createdAtIso: '2026-12-04T09:00:00.000Z',
    updatedAtIso: '2026-12-04T09:00:00.000Z',
  };
  const ws2: Workspace = {
    id: 'ws-2',
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: 'فضای کار دوم',
    createdAtIso: '2026-12-04T09:00:00.000Z',
    updatedAtIso: '2026-12-04T09:00:00.000Z',
  };
  const profile: UserProfile = {
    id: 'profile-1',
    displayName: 'کاربر مهمان',
    email: null,
    mode: 'guest',
    activeWorkspaceId: ws1.id,
    dailyGoalTarget: 20,
    createdAtIso: '2026-12-04T09:00:00.000Z',
  };

  let currentSession: AuthSessionState = {
    mode: 'guest',
    profile,
    workspace: ws1,
    isPresentationDemo: false,
  };

  const lexicalForms = new Map<string, LexicalForm>();
  const vocabItems = new Map<string, VocabularyItem>();
  const occurrences = new Map<string, VocabularyOccurrence>();
  const decks = new Map<string, Deck>();
  const flashcards = new Map<string, Flashcard>();
  const schedulingStates = new Map<string, SchedulingState>();
  const reviewLogs: ReviewLog[] = [];

  const authRepository: IAuthRepository = {
    restoreLocalSession: async () => currentSession,
    getCurrentSession: async () => currentSession,
    previewEnterGuestMode: async () => currentSession,
    saveLocalGuestSession: async (nextProfile, nextWorkspace) => {
      currentSession = {
        mode: 'guest',
        profile: nextProfile,
        workspace: nextWorkspace,
        isPresentationDemo: false,
      };
      return currentSession;
    },
    previewSignIn: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: 'preview',
    }),
    previewSignUp: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: 'preview',
    }),
    previewPasswordReset: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'RECOVERY_PREVIEW',
      messageFa: 'preview',
    }),
    clearSession: async () => {
      currentSession = {
        mode: 'unauthenticated',
        profile: null,
        workspace: null,
        isPresentationDemo: false,
      };
    },
  };

  const vocabularyRepository: IVocabularyRepository = {
    listByWorkspace: async (workspaceId) =>
      Array.from(vocabItems.values()).filter(
        (item) => item.workspaceId === workspaceId,
      ),
    listActiveByWorkspace: async (workspaceId) =>
      Array.from(vocabItems.values()).filter(
        (item) =>
          item.workspaceId === workspaceId && !item.archive.isArchived,
      ),
    findById: async (id) => vocabItems.get(id) ?? null,
    findByWorkspaceAndLexicalSense: async (
      workspaceId,
      lexicalFormId,
      senseIndex,
    ) =>
      Array.from(vocabItems.values()).find(
        (item) =>
          item.workspaceId === workspaceId &&
          item.lexicalFormId === lexicalFormId &&
          item.senseIndex === senseIndex,
      ) ?? null,
    findLexicalFormById: vi.fn(
      async (id: string) => lexicalForms.get(id) ?? null,
    ),
    listLexicalFormsByIds: vi.fn(async (ids: readonly string[]) => {
      const results: LexicalForm[] = [];
      for (const id of new Set<string>(ids)) {
        const trimmed = id.trim();
        if (trimmed.length === 0) {
          continue;
        }
        const lf = lexicalForms.get(id);
        if (lf !== undefined) {
          results.push(lf);
        }
      }
      return results;
    }),
    findLexicalFormByNormalized: async (normalized) =>
      Array.from(lexicalForms.values()).find(
        (lf) => lf.normalizedForm === normalized.trim().toLowerCase(),
      ) ?? null,
    saveLexicalForm: async (lf) => {
      lexicalForms.set(lf.id, lf);
      return lf;
    },
    saveVocabularyItem: async (item) => {
      vocabItems.set(item.id, item);
      return item;
    },
    archiveVocabularyItem: async (workspaceId, vocabularyItemId, archivedAtIso) => {
      const existing = vocabItems.get(vocabularyItemId);
      if (!existing || existing.workspaceId !== workspaceId) {
        return null;
      }
      const archived: VocabularyItem = {
        ...existing,
        archive: createArchivedMetadata(archivedAtIso),
        updatedAtIso: archivedAtIso,
      };
      vocabItems.set(archived.id, archived);
      return archived;
    },
    findOccurrenceById: async (id) => occurrences.get(id) ?? null,
    listOccurrencesByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(occurrences.values()).filter(
        (occ) => occ.workspaceId === workspaceId,
      ),
    ),
    listOccurrencesByVocabularyItem: vi.fn(async (vocabularyItemId) =>
      Array.from(occurrences.values()).filter(
        (occ) => occ.vocabularyItemId === vocabularyItemId,
      ),
    ),
    listOccurrencesByTranscript: async (workspaceId, transcriptId) =>
      Array.from(occurrences.values()).filter(
        (occ) =>
          occ.workspaceId === workspaceId && occ.transcriptId === transcriptId,
      ),
    listOccurrencesBySegment: async (workspaceId, transcriptSegmentId) =>
      Array.from(occurrences.values()).filter(
        (occ) =>
          occ.workspaceId === workspaceId &&
          occ.transcriptSegmentId === transcriptSegmentId,
      ),
    saveOccurrence: async (occ) => {
      occurrences.set(occ.id, occ);
      return occ;
    },
  };

  const deckRepository: IDeckRepository = {
    listByWorkspace: async (workspaceId) =>
      Array.from(decks.values()).filter((d) => d.workspaceId === workspaceId),
    listActiveByWorkspace: async (workspaceId) =>
      Array.from(decks.values()).filter(
        (d) => d.workspaceId === workspaceId && !d.archive.isArchived,
      ),
    findById: async (id) => decks.get(id) ?? null,
    findByWorkspaceAndId: async (workspaceId, deckId) => {
      const deck = decks.get(deckId);
      return deck && deck.workspaceId === workspaceId ? deck : null;
    },
    saveDeck: async (deck) => {
      decks.set(deck.id, deck);
      return deck;
    },
    archiveDeck: async (workspaceId, deckId, archivedAtIso) => {
      const existing = decks.get(deckId);
      if (!existing || existing.workspaceId !== workspaceId) {
        return null;
      }
      const archived: Deck = {
        ...existing,
        archive: createArchivedMetadata(archivedAtIso),
        updatedAtIso: archivedAtIso,
      };
      decks.set(archived.id, archived);
      return archived;
    },
  };

  const saveSchedulingStateSpy = vi.fn(async (state: SchedulingState) => {
    schedulingStates.set(state.flashcardId, state);
    return state;
  });

  const flashcardRepository: IFlashcardRepository = {
    listByWorkspace: async (workspaceId) =>
      Array.from(flashcards.values()).filter(
        (c) => c.workspaceId === workspaceId,
      ),
    listByDeck: async (deckId) =>
      Array.from(flashcards.values()).filter((c) => c.deckId === deckId),
    listActiveByDeck: async (workspaceId, deckId) =>
      Array.from(flashcards.values()).filter(
        (c) =>
          c.workspaceId === workspaceId &&
          c.deckId === deckId &&
          !c.archive.isArchived,
      ),
    findByWorkspaceAndId: async (workspaceId, flashcardId) => {
      const card = flashcards.get(flashcardId);
      return card && card.workspaceId === workspaceId ? card : null;
    },
    findActiveByVocabularyAndDeck: async (vocabularyItemId, deckId) =>
      Array.from(flashcards.values()).find(
        (c) =>
          c.vocabularyItemId === vocabularyItemId &&
          c.deckId === deckId &&
          !c.archive.isArchived,
      ) ?? null,
    saveFlashcard: async (card) => {
      flashcards.set(card.id, card);
      return card;
    },
    archiveFlashcard: async (workspaceId, flashcardId, archivedAtIso) => {
      const existing = flashcards.get(flashcardId);
      if (!existing || existing.workspaceId !== workspaceId) {
        return null;
      }
      const archived: Flashcard = {
        ...existing,
        archive: createArchivedMetadata(archivedAtIso),
        updatedAtIso: archivedAtIso,
      };
      flashcards.set(archived.id, archived);
      return archived;
    },
    getSchedulingState: async (flashcardId) =>
      schedulingStates.get(flashcardId) ?? null,
    listSchedulingStatesByWorkspace: async (workspaceId) =>
      Array.from(schedulingStates.values()).filter(
        (s) => s.workspaceId === workspaceId,
      ),
    saveSchedulingState: saveSchedulingStateSpy,
    listReviewLogs: vi.fn(async (flashcardId: string) =>
      reviewLogs.filter((l) => l.flashcardId === flashcardId),
    ),
    listReviewLogsByFlashcardIds: vi.fn(
      async (workspaceId: string, flashcardIds: readonly string[]) => {
        const idSet = new Set<string>(flashcardIds);
        return reviewLogs.filter(
          (l) => l.workspaceId === workspaceId && idSet.has(l.flashcardId),
        );
      },
    ),
    countReviewLogsByFlashcardIds: vi.fn(
      async (workspaceId: string, flashcardIds: readonly string[]) => {
        const result: Record<string, number> = {};
        for (const id of new Set<string>(flashcardIds)) {
          const card = flashcards.get(id);
          if (card?.workspaceId === workspaceId) {
            result[id] = reviewLogs.filter(
              (l) => l.workspaceId === workspaceId && l.flashcardId === id,
            ).length;
          }
        }
        return result;
      },
    ),
    listReviewLogsByWorkspace: vi.fn(async (workspaceId: string) =>
      reviewLogs.filter((l) => l.workspaceId === workspaceId),
    ),
    appendReviewLog: async (log) => {
      reviewLogs.push(Object.freeze(log));
    },
    listSchedulingResetEventsByFlashcardIds: async () => [],
    createFlashcardWithSchedulingState: async (input) => {
      const deck = decks.get(input.flashcard.deckId);
      if (!deck) {
        return {
          status: 'rejected',
          code: 'NOT_FOUND',
          target: 'deck',
          message: 'Deck not found',
        };
      }
      if (deck.workspaceId !== input.flashcard.workspaceId) {
        return {
          status: 'rejected',
          code: 'CROSS_WORKSPACE_REFERENCE',
          target: 'deck',
          message: 'Deck belongs to another workspace',
        };
      }
      if (deck.archive.isArchived) {
        return {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'deck',
          message: 'Deck is archived',
        };
      }
      const vocab = vocabItems.get(input.flashcard.vocabularyItemId);
      if (!vocab) {
        return {
          status: 'rejected',
          code: 'NOT_FOUND',
          target: 'vocabularyItem',
          message: 'Vocabulary not found',
        };
      }
      if (vocab.workspaceId !== input.flashcard.workspaceId) {
        return {
          status: 'rejected',
          code: 'CROSS_WORKSPACE_REFERENCE',
          target: 'vocabularyItem',
          message: 'Vocabulary belongs to another workspace',
        };
      }
      if (vocab.archive.isArchived) {
        return {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'vocabularyItem',
          message: 'Vocabulary is archived',
        };
      }
      const duplicate = Array.from(flashcards.values()).find(
        (c) =>
          c.vocabularyItemId === input.flashcard.vocabularyItemId &&
          c.deckId === input.flashcard.deckId &&
          !c.archive.isArchived,
      );
      if (duplicate) {
        return {
          status: 'rejected',
          code: 'DUPLICATE_ACTIVE_FLASHCARD',
          target: 'flashcard',
          message: 'Duplicate active flashcard',
        };
      }
      flashcards.set(input.flashcard.id, input.flashcard);
      schedulingStates.set(
        input.initialSchedulingState.flashcardId,
        input.initialSchedulingState,
      );
      return {
        status: 'created',
        flashcard: input.flashcard,
        schedulingState: input.initialSchedulingState,
      };
    },
    recordReviewAtomically: async (input) => {
      const card = flashcards.get(input.flashcardId);
      if (!card || card.workspaceId !== input.workspaceId) {
        return {
          status: 'rejected',
          code: 'NOT_FOUND',
          target: 'flashcard',
          message: 'Flashcard not found',
        };
      }
      if (card.archive.isArchived) {
        return {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'flashcard',
          message: 'Flashcard is archived',
        };
      }
      const deck = decks.get(card.deckId);
      if (!deck || deck.archive.isArchived) {
        return {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'deck',
          message: 'Deck is archived',
        };
      }
      const vocab = vocabItems.get(card.vocabularyItemId);
      if (!vocab || vocab.archive.isArchived) {
        return {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'vocabularyItem',
          message: 'VocabularyItem is archived',
        };
      }
      const existing = schedulingStates.get(card.id) ?? null;
      const actualUpdatedAtIso = existing?.updatedAtIso ?? null;
      if (
        input.expectedSchedulingUpdatedAtIso !== undefined &&
        input.expectedSchedulingUpdatedAtIso !== actualUpdatedAtIso
      ) {
        return {
          status: 'conflict',
          expectedUpdatedAtIso: input.expectedSchedulingUpdatedAtIso,
          actualUpdatedAtIso,
          message: 'Concurrent review conflict',
        };
      }
      const cardLogs = reviewLogs.filter((l) => l.flashcardId === card.id);
      let currentSnapshot = createInitialFsrsSnapshot(card.createdAtIso);
      let learningStepOverride: number | undefined;
      let replayedLearningStep: number | null = null;
      let usedCache = false;
      if (existing === null) {
        const replay = replayFsrs6LearningStep({
          flashcardId: card.id,
          persistedSnapshot: null,
          reviewLogs: cardLogs,
        });
        if (!replay.valid) {
          return {status: 'repair-required', diagnostic: replay.diagnostic};
        }
      } else if (existing.snapshot.state === 'learning') {
        currentSnapshot = existing.snapshot;
        const cached =
          input.getCachedLearningStep?.(
            card.id,
            existing.updatedAtIso,
            existing.schedulingEpoch,
          ) ?? null;
        if (cached !== null) {
          learningStepOverride = cached;
          replayedLearningStep = cached;
          usedCache = true;
        } else {
          const replay = replayFsrs6LearningStep({
            flashcardId: card.id,
            persistedSnapshot: existing.snapshot,
            reviewLogs: cardLogs,
          });
          if (!replay.valid) {
            return {status: 'repair-required', diagnostic: replay.diagnostic};
          }
          learningStepOverride = replay.learningStep;
          replayedLearningStep = replay.learningStep;
        }
      } else {
        currentSnapshot = existing.snapshot;
      }

      const scheduled = scheduleFsrs6Review({
        currentSnapshot,
        grade: input.grade,
        reviewedAtIso: input.reviewedAtIso,
        learningStepOverride,
      });
      const canonicalTs = scheduled.nextSnapshot.lastReviewAtIso!;
      const nextState: SchedulingState = {
        id: existing ? existing.id : input.initialSchedulingStateId,
        workspaceId: input.workspaceId,
        flashcardId: card.id,
        algorithm: FSRS6_ALGORITHM_ID,
        schedulingEpoch: existing?.schedulingEpoch ?? 0,
        snapshot: scheduled.nextSnapshot,
        updatedAtIso: canonicalTs,
      };
      const log: ReviewLog = Object.freeze({
        id: input.reviewLogId,
        workspaceId: input.workspaceId,
        flashcardId: card.id,
        schedulingEpoch: nextState.schedulingEpoch,
        grade: input.grade,
        reviewedAtIso: canonicalTs,
        durationMs: input.durationMs,
        beforeSnapshot: currentSnapshot,
        afterSnapshot: scheduled.nextSnapshot,
      });
      await saveSchedulingStateSpy(nextState);
      reviewLogs.push(log);
      return {
        status: 'recorded',
        flashcard: card,
        schedulingState: nextState,
        reviewLog: log,
        replayedLearningStep,
        usedCache,
      };
    },
    recoverSchedulingProjectionAtomically: async () => ({
      status: 'rejected',
      code: 'INVALID_INPUT',
      target: 'flashcard',
      message: 'Not implemented in unit mock',
    }),
    resetFlashcardSchedulingAtomically: async () => ({
      status: 'rejected',
      code: 'INVALID_INPUT',
      target: 'flashcard',
      message: 'Not implemented in unit mock',
    }),
  };

  const idGenerator = createSequenceIdGenerator();

  const vocabularyUseCase = new VocabularyUseCase({
    authRepository,
    vocabularyRepository,
    flashcardRepository,
    idGenerator,
  });
  const deckUseCase = new DeckUseCase({
    authRepository,
    deckRepository,
    flashcardRepository,
    idGenerator,
  });
  const flashcardUseCase = new FlashcardUseCase({
    authRepository,
    flashcardRepository,
    deckRepository,
    vocabularyRepository,
    idGenerator,
  });
  const reviewUseCase = new ReviewUseCase({
    authRepository,
    flashcardRepository,
    deckRepository,
    vocabularyRepository,
    idGenerator,
  });

  return {
    ws1,
    ws2,
    setSession: (next: AuthSessionState) => {
      currentSession = next;
    },
    vocabItems,
    decks,
    flashcards,
    schedulingStates,
    occurrences,
    reviewLogs,
    saveSchedulingStateSpy,
    vocabularyRepository,
    deckRepository,
    flashcardRepository,
    vocabularyUseCase,
    deckUseCase,
    flashcardUseCase,
    reviewUseCase,
  };
}

describe('Stage 2.7 Application Learning Use Cases', () => {
  it('validates, creates, separates multiple senses, edits, inspects archive impact, and non-destructively archives VocabularyItems', async () => {
    const h = createInMemoryHarness();

    // Invalid empty input rejects cleanly
    await expect(
      h.vocabularyUseCase.createVocabularyItem({
        workspaceId: h.ws1.id,
        writtenForm: '   ',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'معنی',
        category: 'word',
        cefrLevel: 'A1',
        usageNoteFa: null,
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    const sense1 = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: '  Run  ',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'دویدن',
      category: 'word',
      cefrLevel: 'A1',
      usageNoteFa: null,
      ipa: '/rʌn/',
    });
    expect(sense1.lexicalForm.writtenForm).toBe('Run');
    expect(sense1.lexicalForm.normalizedForm).toBe('run');

    // Duplicate (workspaceId, lexicalFormId, senseIndex) is rejected
    await expect(
      h.vocabularyUseCase.createVocabularyItem({
        workspaceId: h.ws1.id,
        writtenForm: 'run',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'دو',
        category: 'word',
        cefrLevel: 'A2',
        usageNoteFa: null,
      }),
    ).rejects.toMatchObject({code: 'DUPLICATE_VOCABULARY_SENSE'});

    // Suggests next senseIndex for a new meaning without merging
    const suggestion = await h.vocabularyUseCase.suggestNextSenseIndex(
      h.ws1.id,
      'RUN',
    );
    expect(suggestion.existingSenses).toEqual([1]);
    expect(suggestion.suggestedSenseIndex).toBe(2);

    const sense2 = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: 'run',
      language: 'en',
      senseIndex: 2,
      partOfSpeech: 'verb',
      persianMeaning: 'اداره کردن',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: 'در بافت کاری',
    });
    expect(sense2.item.lexicalFormId).toBe(sense1.lexicalForm.id);
    expect(sense2.item.senseIndex).toBe(2);

    // Edit sense2 meaning and prevent colliding with sense1
    await expect(
      h.vocabularyUseCase.updateVocabularyItem({
        workspaceId: h.ws1.id,
        vocabularyItemId: sense2.item.id,
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'اداره کردن',
        category: 'word',
        cefrLevel: 'B1',
        usageNoteFa: null,
      }),
    ).rejects.toMatchObject({code: 'DUPLICATE_VOCABULARY_SENSE'});

    const updated = await h.vocabularyUseCase.updateVocabularyItem({
      workspaceId: h.ws1.id,
      vocabularyItemId: sense2.item.id,
      senseIndex: 2,
      partOfSpeech: 'verb',
      persianMeaning: 'مدیریت یا اجرا کردن',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: 'کاربرد رسمی',
    });
    expect(updated.item.persianMeaning).toBe('مدیریت یا اجرا کردن');

    // Archive impact & non-destructive archiving
    const deck = await h.deckUseCase.createDeck({
      workspaceId: h.ws1.id,
      title: 'افعال پایه',
      description: 'توضیح',
    });
    await h.flashcardUseCase.createFlashcard({
      workspaceId: h.ws1.id,
      deckId: deck.deck.id,
      vocabularyItemId: sense1.item.id,
      primaryOccurrenceId: null,
    });
    const impact = await h.vocabularyUseCase.inspectArchiveImpact(
      h.ws1.id,
      sense1.item.id,
    );
    expect(impact.activeFlashcardCount).toBe(1);

    const archived = await h.vocabularyUseCase.archiveVocabularyItem({
      workspaceId: h.ws1.id,
      vocabularyItemId: sense1.item.id,
    });
    expect(archived.archive.isArchived).toBe(true);
    expect(
      (await h.flashcardUseCase.listWorkspaceFlashcards(h.ws1.id)).length,
    ).toBe(1);
  });

  it('enforces workspace authorization across Vocabulary, Deck, Flashcard, and Review use cases', async () => {
    const h = createInMemoryHarness();

    await expect(
      h.deckUseCase.listWorkspaceDecks(h.ws2.id),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});
    await expect(
      h.vocabularyUseCase.listWorkspaceVocabulary(h.ws2.id),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});
    await expect(
      h.flashcardUseCase.listWorkspaceFlashcards(h.ws2.id),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});
    await expect(
      h.reviewUseCase.loadReviewCandidates(h.ws2.id),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});

    // Unauthenticated session rejects with SESSION_REQUIRED
    h.setSession({
      mode: 'unauthenticated',
      profile: null,
      workspace: null,
      isPresentationDemo: false,
    });
    await expect(
      h.deckUseCase.createDeck({
        workspaceId: h.ws1.id,
        title: 'تست',
        description: '',
      }),
    ).rejects.toMatchObject({code: 'SESSION_REQUIRED'});
  });

  it('enforces Flashcard uniqueness per (VocabularyItem, Deck), cross-workspace rejection, and ReviewLog append-only recording without FSRS fabrication', async () => {
    const h = createInMemoryHarness();

    // Seed foreign deck/vocab in ws2
    await h.deckRepository.saveDeck({
      id: 'foreign-deck',
      workspaceId: h.ws2.id,
      title: 'دسته بیگانه',
      description: '',
      mediaSourceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:00:00.000Z',
      updatedAtIso: '2026-12-04T09:00:00.000Z',
    });

    const deckA = await h.deckUseCase.createDeck({
      workspaceId: h.ws1.id,
      title: 'دسته الف',
      description: 'شرح الف',
    });
    const deckB = await h.deckUseCase.createDeck({
      workspaceId: h.ws1.id,
      title: 'دسته ب',
      description: 'شرح ب',
    });

    const vocab = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: 'Eloquent',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'فصیح',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
    });

    // Cross-workspace deck rejected
    await expect(
      h.flashcardUseCase.createFlashcard({
        workspaceId: h.ws1.id,
        deckId: 'foreign-deck',
        vocabularyItemId: vocab.item.id,
        primaryOccurrenceId: null,
      }),
    ).rejects.toMatchObject({code: 'CROSS_WORKSPACE_REFERENCE'});

    // Same VocabularyItem allowed in deckA and deckB
    const cardA = await h.flashcardUseCase.createFlashcard({
      workspaceId: h.ws1.id,
      deckId: deckA.deck.id,
      vocabularyItemId: vocab.item.id,
      primaryOccurrenceId: null,
    });
    const cardB = await h.flashcardUseCase.createFlashcard({
      workspaceId: h.ws1.id,
      deckId: deckB.deck.id,
      vocabularyItemId: vocab.item.id,
      primaryOccurrenceId: null,
    });
    expect(cardA.flashcard.id).not.toBe(cardB.flashcard.id);

    // Duplicate active card in deckA rejected
    await expect(
      h.flashcardUseCase.createFlashcard({
        workspaceId: h.ws1.id,
        deckId: deckA.deck.id,
        vocabularyItemId: vocab.item.id,
        primaryOccurrenceId: null,
      }),
    ).rejects.toMatchObject({code: 'DUPLICATE_ACTIVE_FLASHCARD'});

    // Load review candidates & record FSRS-6 review result atomically
    expect(cardA.schedulingState).not.toBeNull();
    expect(cardA.schedulingState?.algorithm).toBe(FSRS6_ALGORITHM_ID);
    expect(cardA.schedulingState?.snapshot.state).toBe('new');

    const candidates = await h.reviewUseCase.loadReviewCandidates(
      h.ws1.id,
      deckA.deck.id,
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].flashcard.id).toBe(cardA.flashcard.id);
    expect(candidates[0].schedulingState?.snapshot.state).toBe('new');

    const log = await h.reviewUseCase.recordReviewResult({
      workspaceId: h.ws1.id,
      flashcardId: cardA.flashcard.id,
      grade: 'good',
      durationMs: 1450,
    });
    expect(log.grade).toBe('good');
    expect(log.beforeSnapshot.state).toBe('new');
    expect(log.beforeSnapshot.reps).toBe(0);
    expect(log.beforeSnapshot.stability).toBe(0);
    expect(log.afterSnapshot.state).toBe('learning');
    expect(log.afterSnapshot.reps).toBe(1);
    expect(log.afterSnapshot.scheduledDays).toBe(0);
    expect(h.saveSchedulingStateSpy).toHaveBeenCalledTimes(1);
    expect(h.reviewLogs).toHaveLength(1);

    // Concurrent version mismatch rejects cleanly with CONCURRENT_REVIEW_CONFLICT
    await expect(
      h.reviewUseCase.recordReviewResult({
        workspaceId: h.ws1.id,
        flashcardId: cardA.flashcard.id,
        grade: 'good',
        durationMs: 500,
        expectedSchedulingUpdatedAtIso: cardA.schedulingState!.updatedAtIso,
      }),
    ).rejects.toMatchObject({code: 'CONCURRENT_REVIEW_CONFLICT'});
    expect(h.reviewLogs).toHaveLength(1);

    // Archiving flashcard and deck preserves append-only ReviewLog history
    await h.flashcardUseCase.archiveFlashcard({
      workspaceId: h.ws1.id,
      flashcardId: cardA.flashcard.id,
    });
    await h.deckUseCase.archiveDeck({
      workspaceId: h.ws1.id,
      deckId: deckA.deck.id,
    });
    expect(h.reviewLogs).toHaveLength(1);

    // Cannot record review for archived flashcard
    await expect(
      h.reviewUseCase.recordReviewResult({
        workspaceId: h.ws1.id,
        flashcardId: cardA.flashcard.id,
        grade: 'easy',
        durationMs: 900,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});
  });

  it('batches LexicalForm/occurrence queries and loads ReviewLogs only for Learning or null-state cards in ReviewUseCase and FlashcardUseCase', async () => {
    const h = createInMemoryHarness();
    const deck = await h.deckUseCase.createDeck({
      workspaceId: h.ws1.id,
      title: 'دسته بهینه‌سازی',
      description: 'تست دسته‌ای',
    });

    const v1 = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: 'Abundant',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'فراوان',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
    });
    const v2 = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: 'Lucid',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'روشن و شفاف',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
    });

    // Seed two cards with NO primaryOccurrenceId first
    const cardNew = await h.flashcardUseCase.createFlashcard({
      workspaceId: h.ws1.id,
      deckId: deck.deck.id,
      vocabularyItemId: v1.item.id,
      primaryOccurrenceId: null,
    });
    const cardLearning = await h.flashcardUseCase.createFlashcard({
      workspaceId: h.ws1.id,
      deckId: deck.deck.id,
      vocabularyItemId: v2.item.id,
      primaryOccurrenceId: null,
    });

    // Advance cardLearning into 'learning' (New -> Good) so it needs replay on cold load
    await h.reviewUseCase.recordReviewResult({
      workspaceId: h.ws1.id,
      flashcardId: cardLearning.flashcard.id,
      grade: 'good',
      durationMs: 700,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    });

    // Clear spy call counts from setup
    vi.clearAllMocks();

    // Cold load: 1 'new' card + 1 uncached 'learning' card, neither has primaryOccurrenceId
    const coldCandidates = await h.reviewUseCase.loadReviewCandidates(
      h.ws1.id,
      deck.deck.id,
    );
    expect(coldCandidates).toHaveLength(2);
    expect(coldCandidates[0].reviewLogCount).toBe(0);
    expect(coldCandidates[1].reviewLogCount).toBe(1);

    // Zero per-card LexicalForm calls, 1 batch lookup
    expect(h.vocabularyRepository.findLexicalFormById).toHaveBeenCalledTimes(0);
    expect(h.vocabularyRepository.listLexicalFormsByIds).toHaveBeenCalledTimes(
      1,
    );
    // Zero occurrence calls since no card references primaryOccurrenceId
    expect(
      h.vocabularyRepository.listOccurrencesByVocabularyItem,
    ).toHaveBeenCalledTimes(0);
    expect(
      h.vocabularyRepository.listOccurrencesByWorkspace,
    ).toHaveBeenCalledTimes(0);
    // Zero workspace-wide ReviewLog scan; targeted logs ONLY for cardLearning
    expect(h.flashcardRepository.listReviewLogsByWorkspace).toHaveBeenCalledTimes(
      0,
    );
    expect(
      h.flashcardRepository.listReviewLogsByFlashcardIds,
    ).toHaveBeenCalledTimes(1);
    expect(
      h.flashcardRepository.listReviewLogsByFlashcardIds,
    ).toHaveBeenCalledWith(h.ws1.id, [cardLearning.flashcard.id]);
    expect(
      h.flashcardRepository.countReviewLogsByFlashcardIds,
    ).toHaveBeenCalledTimes(1);
    expect(
      h.flashcardRepository.countReviewLogsByFlashcardIds,
    ).toHaveBeenCalledWith(h.ws1.id, [cardNew.flashcard.id]);

    // Second load on same container: 'learning' step is now cached -> zero listReviewLogsByFlashcardIds calls!
    vi.clearAllMocks();
    const warmCandidates = await h.reviewUseCase.loadReviewCandidates(
      h.ws1.id,
      deck.deck.id,
    );
    expect(warmCandidates).toHaveLength(2);
    expect(warmCandidates[1].reviewLogCount).toBe(1);
    expect(h.flashcardRepository.listReviewLogsByWorkspace).toHaveBeenCalledTimes(
      0,
    );
    expect(
      h.flashcardRepository.listReviewLogsByFlashcardIds,
    ).toHaveBeenCalledTimes(0);
    expect(
      h.flashcardRepository.countReviewLogsByFlashcardIds,
    ).toHaveBeenCalledTimes(1);
    expect(
      h.flashcardRepository.countReviewLogsByFlashcardIds,
    ).toHaveBeenCalledWith(h.ws1.id, [
      cardNew.flashcard.id,
      cardLearning.flashcard.id,
    ]);

    // Add an occurrence and verify single workspace batch query in both ReviewUseCase and FlashcardUseCase
    await h.vocabularyRepository.saveOccurrence({
      id: 'occ-1',
      workspaceId: h.ws1.id,
      vocabularyItemId: v1.item.id,
      transcriptId: 'tr-1',
      transcriptSegmentId: 'seg-1',
      startOffset: 0,
      endOffset: 8,
      contextSnippetEn: 'Abundant resources',
      contextTranslationFa: 'منابع فراوان',
      createdAtIso: '2026-12-08T09:00:00.000Z',
    });
    await h.flashcardUseCase.updateFlashcard({
      workspaceId: h.ws1.id,
      flashcardId: cardNew.flashcard.id,
      primaryOccurrenceId: 'occ-1',
    });

    vi.clearAllMocks();
    const withOccCandidates = await h.reviewUseCase.loadReviewCandidates(
      h.ws1.id,
      deck.deck.id,
    );
    expect(withOccCandidates[0].primaryOccurrence?.id).toBe('occ-1');
    expect(
      h.vocabularyRepository.listOccurrencesByVocabularyItem,
    ).toHaveBeenCalledTimes(0);
    expect(
      h.vocabularyRepository.listOccurrencesByWorkspace,
    ).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    const flashcardDetails = await h.flashcardUseCase.listWorkspaceFlashcards(
      h.ws1.id,
      {deckId: deck.deck.id},
    );
    expect(flashcardDetails).toHaveLength(2);
    expect(flashcardDetails[0].primaryOccurrence?.id).toBe('occ-1');
    expect(flashcardDetails[0].availableOccurrences).toHaveLength(1);
    expect(h.vocabularyRepository.findLexicalFormById).toHaveBeenCalledTimes(0);
    expect(h.vocabularyRepository.listLexicalFormsByIds).toHaveBeenCalledTimes(
      1,
    );
    expect(
      h.vocabularyRepository.listOccurrencesByVocabularyItem,
    ).toHaveBeenCalledTimes(0);
    expect(
      h.vocabularyRepository.listOccurrencesByWorkspace,
    ).toHaveBeenCalledTimes(1);
  });
});
