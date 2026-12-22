import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {LearningWorkflowError} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  scheduleFsrs6Review,
  type FsrsSchedulingSnapshot,
  type SchedulingState,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbUnitOfWork,
  LEXIFLOW_DB_NAME,
  SCHEMA_VERSION,
  V3_OBJECT_STORES,
} from '../../src/infrastructure/database';

async function createSeededWorkspace(factory: IDBFactory) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const session =
    await container.guestSessionUseCase.enterOrResumeGuestSession();
  const wsId = session.workspace!.id;
  return {container, wsId};
}

async function createVocabAndCard(params: {
  container: ReturnType<typeof createApplicationContainer>;
  wsId: string;
  deckId: string;
  word: string;
  meaning?: string;
}) {
  const vocab = await params.container.vocabularyUseCase.createVocabularyItem({
    workspaceId: params.wsId,
    writtenForm: params.word,
    language: 'en',
    senseIndex: 1,
    partOfSpeech: 'noun',
    persianMeaning: params.meaning ?? `معنی ${params.word}`,
    category: 'word',
    cefrLevel: 'B2',
    usageNoteFa: null,
  });
  const detail = await params.container.flashcardUseCase.createFlashcard({
    workspaceId: params.wsId,
    deckId: params.deckId,
    vocabularyItemId: vocab.item.id,
    primaryOccurrenceId: null,
  });
  return {vocab, detail};
}

describe('Stage 3.6D.3 Due-Aware Review Queue & Lazy Grade Preview', () => {
  it('enforces due eligibility, active parents/cards, workspace isolation, deck filtering, and upcoming metadata without hydrating future cards', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);

    const deckA = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته الف',
      description: '',
    });
    const deckB = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته ب',
      description: '',
    });
    const archivedDeck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته بایگانی',
      description: '',
    });

    // 1. Legacy null-state New card with only a Stage 2.7 stub log (must be due)
    const legacyVocab = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'LegacyNew',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'جدید قدیمی',
      category: 'word',
      cefrLevel: 'A2',
      usageNoteFa: null,
    });
    const legacyCardId = 'card-legacy-new';
    const legacyCreated = '2026-12-01T08:00:00.000Z';
    const legacyStubSnap = createInitialFsrsSnapshot(legacyCreated);
    await container.flashcardRepository.saveFlashcard({
      id: legacyCardId,
      workspaceId: wsId,
      deckId: deckA.deck.id,
      vocabularyItemId: legacyVocab.item.id,
      primaryOccurrenceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: legacyCreated,
      updatedAtIso: legacyCreated,
    });
    await container.flashcardRepository.appendReviewLog({
      id: 'stub-27-1',
      workspaceId: wsId,
      flashcardId: legacyCardId,
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-01T08:05:00.000Z',
      durationMs: 1000,
      beforeSnapshot: legacyStubSnap,
      afterSnapshot: legacyStubSnap,
    });

    // 2. Due Review card (Easy on Dec 1 -> due Dec 9)
    const dueReview = await createVocabAndCard({
      container,
      wsId,
      deckId: deckA.deck.id,
      word: 'DueReview',
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: dueReview.detail.flashcard.id,
      grade: 'easy',
      durationMs: 500,
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
    });

    // 3. Future Review card (Easy on Dec 8 -> due Dec 16) in Deck A
    const futureReviewA = await createVocabAndCard({
      container,
      wsId,
      deckId: deckA.deck.id,
      word: 'FutureReviewA',
    });
    const futureLogA = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: futureReviewA.detail.flashcard.id,
      grade: 'easy',
      durationMs: 500,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    });

    // 4. Future Review card in Deck B with EARLIER future due date (Easy on Dec 6 -> due Dec 14)
    const futureReviewB = await createVocabAndCard({
      container,
      wsId,
      deckId: deckB.deck.id,
      word: 'FutureReviewB',
    });
    const futureLogB = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: futureReviewB.detail.flashcard.id,
      grade: 'easy',
      durationMs: 500,
      reviewedAtIso: '2026-12-06T10:00:00.000Z',
    });

    // 5. Due Learning card (New -> Good at 10:00 -> due 10:10) in Deck A
    const dueLearning = await createVocabAndCard({
      container,
      wsId,
      deckId: deckA.deck.id,
      word: 'DueLearning',
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: dueLearning.detail.flashcard.id,
      grade: 'good',
      durationMs: 600,
      reviewedAtIso: '2026-12-10T10:00:00.000Z',
    });

    // 6. Due Relearning card (Easy on Dec 1 -> Again on Dec 9 10:00 -> due Dec 9 10:10)
    const dueRelearning = await createVocabAndCard({
      container,
      wsId,
      deckId: deckA.deck.id,
      word: 'DueRelearning',
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: dueRelearning.detail.flashcard.id,
      grade: 'easy',
      durationMs: 500,
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: dueRelearning.detail.flashcard.id,
      grade: 'again',
      durationMs: 700,
      reviewedAtIso: '2026-12-09T10:00:00.000Z',
    });

    // 7. Archived Flashcard, archived VocabularyItem card, archived Deck card
    const archivedCard = await createVocabAndCard({
      container,
      wsId,
      deckId: deckA.deck.id,
      word: 'ArchivedCard',
    });
    await container.flashcardUseCase.archiveFlashcard({
      workspaceId: wsId,
      flashcardId: archivedCard.detail.flashcard.id,
    });

    const archivedVocabCard = await createVocabAndCard({
      container,
      wsId,
      deckId: deckA.deck.id,
      word: 'ArchivedVocab',
    });
    await container.vocabularyUseCase.archiveVocabularyItem({
      workspaceId: wsId,
      vocabularyItemId: archivedVocabCard.vocab.item.id,
    });

    await createVocabAndCard({
      container,
      wsId,
      deckId: archivedDeck.deck.id,
      word: 'InArchivedDeck',
    });
    await container.deckUseCase.archiveDeck({
      workspaceId: wsId,
      deckId: archivedDeck.deck.id,
    });

    // 8. Seed a foreign workspace card directly to verify exclusion
    const unitOfWork = container.unitOfWork as IndexedDbUnitOfWork;
    await unitOfWork.executeWithContext(
      [
        'workspaces',
        'decks',
        'lexicalForms',
        'vocabularyItems',
        'flashcards',
      ],
      'readwrite',
      async (ctx) => {
        await ctx.put('workspaces', {
          id: 'ws-other',
          ownerUserId: null,
          ownershipMode: 'guest-local',
          name: 'فضای کار دیگر',
          createdAtIso: '2026-12-01T00:00:00.000Z',
          updatedAtIso: '2026-12-01T00:00:00.000Z',
        });
        await ctx.put('decks', {
          id: 'deck-other',
          workspaceId: 'ws-other',
          title: 'دسته بیگانه',
          description: '',
          mediaSourceId: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-01T00:00:00.000Z',
          updatedAtIso: '2026-12-01T00:00:00.000Z',
        });
        await ctx.put('lexicalForms', {
          id: 'lf-other',
          writtenForm: 'ForeignWord',
          normalizedForm: 'foreignword',
          language: 'en',
          ipa: null,
          createdAtIso: '2026-12-01T00:00:00.000Z',
        });
        await ctx.put('vocabularyItems', {
          id: 'voc-other',
          workspaceId: 'ws-other',
          lexicalFormId: 'lf-other',
          senseIndex: 1,
          partOfSpeech: 'noun',
          persianMeaning: 'بیگانه',
          category: 'word',
          cefrLevel: 'A1',
          usageNoteFa: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-01T00:00:00.000Z',
          updatedAtIso: '2026-12-01T00:00:00.000Z',
        });
        await ctx.put('flashcards', {
          id: 'card-other',
          workspaceId: 'ws-other',
          deckId: 'deck-other',
          vocabularyItemId: 'voc-other',
          primaryOccurrenceId: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-01T00:00:00.000Z',
          updatedAtIso: '2026-12-01T00:00:00.000Z',
        });
      },
    );

    // Cold reload container to clear VerifiedLearningStepCache
    const reloaded = createApplicationContainer({indexedDbFactory: factory});
    await reloaded.guestSessionUseCase.hydrateSession();

    const listLogsByWsSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'listReviewLogsByWorkspace',
    );
    const listLogsByIdsSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'listReviewLogsByFlashcardIds',
    );
    const listLfByIdsSpy = vi.spyOn(
      reloaded.vocabularyRepository,
      'listLexicalFormsByIds',
    );
    const listOccByWsSpy = vi.spyOn(
      reloaded.vocabularyRepository,
      'listOccurrencesByWorkspace',
    );

    const asOfIso = '2026-12-10T10:15:00.000Z';

    // A. Deck A filtered queue: excludes future cards (A & B), archived items, foreign cards, and Deck B future card
    const queueDeckA = await reloaded.reviewUseCase.loadDueReviewQueue(
      wsId,
      deckA.deck.id,
      {asOfIso},
    );

    expect(queueDeckA.asOfIso).toBe(asOfIso);
    expect(queueDeckA.repairRequiredCount).toBe(0);
    expect(queueDeckA.upcomingCount).toBe(1);
    expect(queueDeckA.nextDueAtIso).toBe(futureLogA.afterSnapshot.dueAtIso);
    expect(queueDeckA.dueCandidates.map((c) => c.flashcard.id)).toEqual([
      dueRelearning.detail.flashcard.id, // Tier 0, due Dec 9 10:10
      dueLearning.detail.flashcard.id, // Tier 0, due Dec 10 10:10
      dueReview.detail.flashcard.id, // Tier 1, due Dec 9 10:00
      legacyCardId, // Tier 2 (legacy null-state New), expectedVersion null
    ]);

    const byIdA = new Map(
      queueDeckA.dueCandidates.map((c) => [c.flashcard.id, c]),
    );
    expect(byIdA.get(legacyCardId)?.expectedSchedulingUpdatedAtIso).toBeNull();
    expect(byIdA.get(legacyCardId)?.reviewLogCount).toBe(1);
    expect(
      byIdA.get(dueLearning.detail.flashcard.id)?.expectedSchedulingUpdatedAtIso,
    ).toBe('2026-12-10T10:00:00.000Z');
    expect(listLogsByWsSpy).toHaveBeenCalledTimes(0);
    expect(listOccByWsSpy).toHaveBeenCalledTimes(0);

    // Future card LexicalForm was NOT hydrated!
    const fetchedLfIds = listLfByIdsSpy.mock.calls[0][0];
    expect(fetchedLfIds).not.toContain(futureReviewA.vocab.lexicalForm.id);
    expect(fetchedLfIds).not.toContain(futureReviewB.vocab.lexicalForm.id);
    // Replay logs loaded ONLY for dueLearning + legacyCardId (NOT future cards)
    expect([...listLogsByIdsSpy.mock.calls[0][1]].sort()).toEqual(
      [dueLearning.detail.flashcard.id, legacyCardId].sort(),
    );

    // B. Workspace-wide queue sees upcomingCount = 2 and earliest future dueAt from Deck B (Dec 14)
    const queueAll = await reloaded.reviewUseCase.loadDueReviewQueue(
      wsId,
      undefined,
      {asOfIso},
    );
    expect(queueAll.upcomingCount).toBe(2);
    expect(queueAll.nextDueAtIso).toBe(futureLogB.afterSnapshot.dueAtIso);
    expect(
      queueAll.dueCandidates.some(
        (c) =>
          c.flashcard.id === futureReviewA.detail.flashcard.id ||
          c.flashcard.id === futureReviewB.detail.flashcard.id ||
          c.flashcard.id === 'card-other',
      ),
    ).toBe(false);

    // C. Archived deck returns empty queue with 0 upcoming/repairs
    const archivedQueue = await reloaded.reviewUseCase.loadDueReviewQueue(
      wsId,
      archivedDeck.deck.id,
      {asOfIso},
    );
    expect(archivedQueue).toEqual({
      asOfIso,
      dueCandidates: [],
      upcomingCount: 0,
      nextDueAtIso: null,
      repairRequiredCount: 0,
      repairRequiredItems: [],
    });
  });

  it('produces identical deterministic ordering across shuffled repository results and handles within-session requeue', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته ترتیب',
      description: '',
    });

    // Create two New cards with explicit deterministic createdAt & IDs
    const createFixedCard = async (params: {
      id: string;
      word: string;
      createdAtIso: string;
      snapshot?: FsrsSchedulingSnapshot;
    }) => {
      const v = await container.vocabularyUseCase.createVocabularyItem({
        workspaceId: wsId,
        writtenForm: params.word,
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: params.word,
        category: 'word',
        cefrLevel: 'A1',
        usageNoteFa: null,
      });
      await container.flashcardRepository.saveFlashcard({
        id: params.id,
        workspaceId: wsId,
        deckId: deck.deck.id,
        vocabularyItemId: v.item.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: params.createdAtIso,
        updatedAtIso: params.createdAtIso,
      });
      if (params.snapshot !== undefined) {
        await container.flashcardRepository.saveSchedulingState({
          id: `sched-${params.id}`,
          workspaceId: wsId,
          flashcardId: params.id,
          algorithm: FSRS6_ALGORITHM_ID,
          schedulingEpoch: 0,
          snapshot: params.snapshot,
          updatedAtIso: params.snapshot.lastReviewAtIso ?? params.createdAtIso,
        });
      }
    };

    await createFixedCard({
      id: 'card-new-z',
      word: 'NewZ',
      createdAtIso: '2026-12-01T10:00:00.000Z',
      snapshot: createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z'),
    });
    await createFixedCard({
      id: 'card-new-a',
      word: 'NewA',
      createdAtIso: '2026-12-01T10:00:00.000Z',
      snapshot: createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z'),
    });
    await createFixedCard({
      id: 'card-new-earlier-created',
      word: 'NewEarlyCreated',
      createdAtIso: '2026-12-01T09:00:00.000Z',
      snapshot: createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z'),
    });

    const revInit1 = createInitialFsrsSnapshot('2026-12-01T08:00:00.000Z');
    const revSnap1 = scheduleFsrs6Review({
      currentSnapshot: revInit1,
      grade: 'easy',
      reviewedAtIso: '2026-12-01T08:00:00.000Z',
    }).nextSnapshot; // due Dec 9
    await createFixedCard({
      id: 'card-rev-due-9',
      word: 'RevDue9',
      createdAtIso: '2026-12-01T08:00:00.000Z',
      snapshot: revSnap1,
    });

    const revInit2 = createInitialFsrsSnapshot('2026-12-01T08:00:00.000Z');
    const revSnap2 = scheduleFsrs6Review({
      currentSnapshot: revInit2,
      grade: 'easy',
      reviewedAtIso: '2026-12-02T08:00:00.000Z',
    }).nextSnapshot; // due Dec 10
    await createFixedCard({
      id: 'card-rev-due-10',
      word: 'RevDue10',
      createdAtIso: '2026-12-01T07:00:00.000Z',
      snapshot: revSnap2,
    });

    // Learning card reviewed via real recordReviewResult
    const learningDetail = await createVocabAndCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'LearnCard',
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: learningDetail.detail.flashcard.id,
      grade: 'again',
      durationMs: 400,
      reviewedAtIso: '2026-12-10T10:00:00.000Z', // due 10:01:00Z
    });

    // Shuffle listActiveByDeck return order repeatedly and verify identical queue order
    const originalListActiveByDeck =
      container.flashcardRepository.listActiveByDeck.bind(
        container.flashcardRepository,
      );
    const spy = vi.spyOn(container.flashcardRepository, 'listActiveByDeck');

    const asOfDue = '2026-12-10T10:05:00.000Z';
    const expectedOrder = [
      learningDetail.detail.flashcard.id, // Tier 0 Learning
      'card-rev-due-9', // Tier 1 Review, due Dec 9
      'card-rev-due-10', // Tier 1 Review, due Dec 10
      'card-new-earlier-created', // Tier 2 New, same dueAt, earlier createdAt
      'card-new-a', // Tier 2 New, id 'a' < 'z'
      'card-new-z',
    ];

    spy.mockImplementationOnce(async (w, d) => {
      const cards = await originalListActiveByDeck(w, d);
      return [...cards].reverse();
    });
    const q1 = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: asOfDue},
    );
    expect(q1.dueCandidates.map((c) => c.flashcard.id)).toEqual(expectedOrder);

    spy.mockImplementationOnce(async (w, d) => {
      const cards = await originalListActiveByDeck(w, d);
      return [cards[3], cards[0], cards[5], cards[1], cards[4], cards[2]];
    });
    const q2 = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: asOfDue},
    );
    expect(q2.dueCandidates.map((c) => c.flashcard.id)).toEqual(expectedOrder);
    spy.mockRestore();

    // Within-session requeue: review the Learning card Hard at 10:05 -> due at 10:10:30 (6m -> Wait: let's check exact nextDueAtIso)
    const firstCandidate = q2.dueCandidates[0];
    const submittedLog = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: firstCandidate.flashcard.id,
      grade: 'hard',
      durationMs: 500,
      reviewedAtIso: '2026-12-10T10:05:00.000Z',
      expectedSchedulingUpdatedAtIso:
        firstCandidate.expectedSchedulingUpdatedAtIso,
    });

    // 1 second later: Learning card must NOT reappear immediately
    const qImmediate = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: '2026-12-10T10:05:01.000Z'},
    );
    expect(
      qImmediate.dueCandidates.some(
        (c) => c.flashcard.id === firstCandidate.flashcard.id,
      ),
    ).toBe(false);
    expect(qImmediate.upcomingCount).toBe(1);
    expect(qImmediate.nextDueAtIso).toBe(submittedLog.afterSnapshot.dueAtIso);

    // At new dueAtIso: Learning card reappears in tier 0
    const qLater = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: submittedLog.afterSnapshot.dueAtIso},
    );
    expect(qLater.dueCandidates[0].flashcard.id).toBe(
      firstCandidate.flashcard.id,
    );
    expect(qLater.upcomingCount).toBe(0);
  });

  it('isolates repair-required cards (MISSING_PERSISTED_STATE, AMBIGUOUS_ORDERING, invalid replay, invalid snapshot) without blocking valid due cards or mutating DB', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته ایزوله‌سازی خطا',
      description: '',
    });

    const validCard = await createVocabAndCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'HealthyCard',
    });

    // 1. Null SchedulingState + genuine FSRS log -> MISSING_PERSISTED_STATE
    const vMissingState = await container.vocabularyUseCase.createVocabularyItem(
      {
        workspaceId: wsId,
        writtenForm: 'MissingStateCard',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'بدون وضعیت',
        category: 'word',
        cefrLevel: 'B1',
        usageNoteFa: null,
      },
    );
    const idMissingState = 'repair-1-missing-state';
    await container.flashcardRepository.saveFlashcard({
      id: idMissingState,
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vMissingState.item.id,
      primaryOccurrenceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-08T08:00:00.000Z',
      updatedAtIso: '2026-12-08T08:00:00.000Z',
    });
    const initA = createInitialFsrsSnapshot('2026-12-08T08:00:00.000Z');
    const stepA = scheduleFsrs6Review({
      currentSnapshot: initA,
      grade: 'good',
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
    }).nextSnapshot;
    await container.flashcardRepository.appendReviewLog({
      id: 'log-missing-state',
      workspaceId: wsId,
      flashcardId: idMissingState,
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
      durationMs: 300,
      beforeSnapshot: initA,
      afterSnapshot: stepA,
    });

    // 2. Learning card with MISSING_LOGS
    const cMissingLogs = await createVocabAndCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'MissingLogsCard',
    });
    const idMissingLogs = cMissingLogs.detail.flashcard.id;
    const unitOfWork = container.unitOfWork as IndexedDbUnitOfWork;
    await unitOfWork.executeWithContext(
      ['schedulingStates'],
      'readwrite',
      async (ctx) => {
        const st = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          idMissingLogs,
        );
        await ctx.put('schedulingStates', {
          ...st!,
          snapshot: stepA,
          updatedAtIso: stepA.lastReviewAtIso!,
        });
      },
    );

    // 3. Learning card with AMBIGUOUS_ORDERING
    const cAmbiguous = await createVocabAndCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'AmbiguousCard',
    });
    const idAmbiguous = cAmbiguous.detail.flashcard.id;
    const sameTs = '2026-12-08T09:00:00.000Z';
    await unitOfWork.executeWithContext(
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        const st = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          idAmbiguous,
        );
        await ctx.put('schedulingStates', {
          ...st!,
          snapshot: stepA,
          updatedAtIso: sameTs,
        });
        await ctx.add('reviewLogs', {
          id: 'amb-1',
          workspaceId: wsId,
          flashcardId: idAmbiguous,
          schedulingEpoch: 0,
          grade: 'good',
          reviewedAtIso: sameTs,
          durationMs: 300,
          beforeSnapshot: initA,
          afterSnapshot: stepA,
        });
        await ctx.add('reviewLogs', {
          id: 'amb-2',
          workspaceId: wsId,
          flashcardId: idAmbiguous,
          schedulingEpoch: 0,
          grade: 'again',
          reviewedAtIso: '2026-12-08T12:30:00+03:30',
          durationMs: 300,
          beforeSnapshot: initA,
          afterSnapshot: stepA,
        });
      },
    );

    // 4. Card with invalid snapshot (inject via spy or raw IndexedDB corrupt snapshot fields that pass storage guard OR mock repo)
    // Inject a broken SchedulingState via listSchedulingStatesByWorkspace spy simulating malformed domain snapshot
    const cInvalidSnap = await createVocabAndCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'InvalidSnapCard',
    });
    const origListStates =
      container.flashcardRepository.listSchedulingStatesByWorkspace.bind(
        container.flashcardRepository,
      );
    vi.spyOn(
      container.flashcardRepository,
      'listSchedulingStatesByWorkspace',
    ).mockImplementationOnce(async (w) => {
      const states = await origListStates(w);
      return states.map((s) =>
        s.flashcardId === cInvalidSnap.detail.flashcard.id
          ? {
              ...s,
              snapshot: {
                ...s.snapshot,
                state: 'review',
                scheduledDays: 0, // violates FSRS-6 review invariant (must be >= 1)
                reps: 1,
                stability: 3,
                difficulty: 5,
                lastReviewAtIso: '2026-12-08T08:00:00.000Z',
              },
            }
          : s,
      );
    });

    const saveSchedSpy = vi.spyOn(
      container.flashcardRepository,
      'saveSchedulingState',
    );
    const appendLogSpy = vi.spyOn(
      container.flashcardRepository,
      'appendReviewLog',
    );
    const recordAtomicSpy = vi.spyOn(
      container.flashcardRepository,
      'recordReviewAtomically',
    );

    const queue = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: new Date(Date.now() + 86_400_000).toISOString()},
    );

    // Valid due card MUST still be returned cleanly
    expect(queue.dueCandidates.map((c) => c.flashcard.id)).toEqual([
      validCard.detail.flashcard.id,
    ]);
    expect(queue.repairRequiredCount).toBe(4);

    const diagById = new Map(
      queue.repairRequiredItems.map((item) => [
        item.flashcardId,
        item.diagnostic.code,
      ]),
    );
    expect(diagById.get(idMissingState)).toBe('MISSING_PERSISTED_STATE');
    expect(diagById.get(idMissingLogs)).toBe('MISSING_LOGS');
    expect(diagById.get(idAmbiguous)).toBe('AMBIGUOUS_ORDERING');
    expect(diagById.get(cInvalidSnap.detail.flashcard.id)).toBe(
      'FINAL_STATE_DIVERGENCE',
    );

    // Zero writes / auto-repairs
    expect(saveSchedSpy).toHaveBeenCalledTimes(0);
    expect(appendLogSpy).toHaveBeenCalledTimes(0);
    expect(recordAtomicSpy).toHaveBeenCalledTimes(0);
    expect(
      await container.flashcardRepository.getSchedulingState(idMissingState),
    ).toBeNull();
  });

  it('computes lazy four-grade previews cleanly without writes or cache mutation and handles clock skew explicitly', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته پیش‌نمایش',
      description: '',
    });

    const card = await createVocabAndCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'PreviewWord',
    });
    const cardId = card.detail.flashcard.id;

    // Advance card: New -> Good (10m step 1) -> Hard (stays step 1!)
    const t0 = '2026-12-08T10:00:00.000Z';
    const t1 = '2026-12-08T10:10:00.000Z';
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 400,
      reviewedAtIso: t0,
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'hard',
      durationMs: 400,
      reviewedAtIso: t1,
    });

    // Cold reload container -> cache is empty!
    const reloaded = createApplicationContainer({indexedDbFactory: factory});
    await reloaded.guestSessionUseCase.hydrateSession();

    const saveSchedSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'saveSchedulingState',
    );
    const appendLogSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'appendReviewLog',
    );
    const recordAtomicSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'recordReviewAtomically',
    );
    const saveFlashcardSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'saveFlashcard',
    );
    const setCacheSpy = vi.spyOn(
      reloaded.learningStepCache,
      'setVerifiedLearningStep',
    );

    const beforeState =
      await reloaded.flashcardRepository.getSchedulingState(cardId);
    const beforeLogs = await reloaded.flashcardRepository.listReviewLogs(cardId);

    // 1. Lazy preview on uncached Learning step 1 card (must replay step 1 -> Good = 2d, NOT populate cache!)
    const t2 = '2026-12-08T10:20:00.000Z';
    const preview = await reloaded.reviewUseCase.previewReviewGrades({
      workspaceId: wsId,
      flashcardId: cardId,
      asOfIso: t2,
      expectedSchedulingUpdatedAtIso: beforeState!.updatedAtIso,
    });

    expect(preview.clockSkewDetected).toBe(false);
    expect(preview.clockSkewMs).toBe(0);
    expect(preview.requestedAsOfIso).toBe(t2);
    expect(preview.effectiveAsOfIso).toBe(t2);
    expect(preview.currentState).toBe('learning');
    expect(preview.verifiedLearningStep).toBe(1);
    expect(Object.keys(preview.previews).sort()).toEqual([
      'again',
      'easy',
      'good',
      'hard',
    ]);
    expect(preview.previews.good.nextSnapshot.state).toBe('review');
    expect(preview.previews.good.scheduledDays).toBe(2);

    // Strictly non-mutating: ZERO writes, ZERO cache changes!
    expect(saveSchedSpy).toHaveBeenCalledTimes(0);
    expect(appendLogSpy).toHaveBeenCalledTimes(0);
    expect(recordAtomicSpy).toHaveBeenCalledTimes(0);
    expect(saveFlashcardSpy).toHaveBeenCalledTimes(0);
    expect(setCacheSpy).toHaveBeenCalledTimes(0);
    expect(reloaded.learningStepCache.size()).toBe(0);
    expect(
      await reloaded.flashcardRepository.getSchedulingState(cardId),
    ).toEqual(beforeState);
    expect(await reloaded.flashcardRepository.listReviewLogs(cardId)).toEqual(
      beforeLogs,
    );

    // 2. Clock skew: requestedAsOfIso earlier than lastReviewAtIso (t1 = 10:10:00Z)
    const skewedTime = '2026-12-08T10:08:00.000Z'; // 120,000 ms early
    const skewedPreview = await reloaded.reviewUseCase.previewReviewGrades({
      workspaceId: wsId,
      flashcardId: cardId,
      asOfIso: skewedTime,
    });
    expect(skewedPreview.clockSkewDetected).toBe(true);
    expect(skewedPreview.clockSkewMs).toBe(120_000);
    expect(skewedPreview.requestedAsOfIso).toBe(skewedTime);
    expect(skewedPreview.effectiveAsOfIso).toBe(t1);
    expect(skewedPreview.previews.good.nextSnapshot.state).toBe('review');
    expect(skewedPreview.previews.good.scheduledDays).toBe(2);

    // Verify actual review submission with skewed time is NOT silently altered and still rejects cleanly
    await expect(
      reloaded.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: skewedTime,
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    // 3. Stale optimistic concurrency check in preview rejects cleanly
    await expect(
      reloaded.reviewUseCase.previewReviewGrades({
        workspaceId: wsId,
        flashcardId: cardId,
        asOfIso: t2,
        expectedSchedulingUpdatedAtIso: t0,
      }),
    ).rejects.toMatchObject({code: 'CONCURRENT_REVIEW_CONFLICT'});

    // 4. Learning card with corrupted logs rejects preview with SCHEDULING_REPAIR_REQUIRED
    await (reloaded.unitOfWork as IndexedDbUnitOfWork).executeWithContext(
      ['reviewLogs'],
      'readwrite',
      async (ctx) => {
        await ctx.add('reviewLogs', {
          id: 'corrupt-prev-log',
          workspaceId: wsId,
          flashcardId: cardId,
          schedulingEpoch: 0,
          grade: 'good',
          reviewedAtIso: t1,
          durationMs: 100,
          beforeSnapshot: beforeState!.snapshot,
          afterSnapshot: beforeState!.snapshot,
        });
      },
    );

    let previewError: unknown;
    try {
      await reloaded.reviewUseCase.previewReviewGrades({
        workspaceId: wsId,
        flashcardId: cardId,
        asOfIso: t2,
      });
    } catch (err) {
      previewError = err;
    }
    expect(previewError).toBeInstanceOf(LearningWorkflowError);
    expect((previewError as LearningWorkflowError).code).toBe(
      'SCHEDULING_REPAIR_REQUIRED',
    );

    // Confirm Schema v3 / 14 stores remain intact
    const verifyClient = new IndexedDbClient({indexedDbFactory: factory});
    const db = await verifyClient.open();
    expect(db.name).toBe(LEXIFLOW_DB_NAME);
    expect(db.version).toBe(SCHEMA_VERSION);
    expect(Array.from(db.objectStoreNames).sort()).toEqual(
      V3_OBJECT_STORES.map((s) => s.name).sort(),
    );
    verifyClient.close();
  });
});
