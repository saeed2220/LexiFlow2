import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it} from 'vitest';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbUnitOfWork,
  LEXIFLOW_DB_NAME,
} from '../../src/infrastructure/database';

function localMiddayIso(daysAgo: number, baseDate: Date): string {
  return new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() - daysAgo,
    12,
    0,
    0,
    0,
  ).toISOString();
}

describe('Stage 3.7 StudyAnalyticsUseCase & Preferences Persistence', () => {
  it('computes workspace totals, streak, retention, CEFR/category distributions, and deck metrics consistently with ReviewUseCase and persisted stores', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    const session =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const wsId = session.workspace!.id;

    // 1. Update daily goal target and verify persistence across container reboot
    await container.guestSessionUseCase.updateWorkspacePreferences(
      {
        workspaceId: wsId,
        uiLocale: 'fa',
        dailyGoalTarget: 35,
      },
      session.profile!.id,
    );

    const rebootedContainer = createApplicationContainer({
      indexedDbFactory: factory,
    });
    const hydrated =
      await rebootedContainer.guestSessionUseCase.hydrateSession();
    expect(hydrated.status).toBe('ready');
    expect(hydrated.session.profile?.dailyGoalTarget).toBe(35);

    // 2. Seed decks (1 active, 1 archived)
    const activeDeck = await rebootedContainer.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'واژگان روزمره',
      description: 'دسته فعال تست',
    });
    const archivedDeck = await rebootedContainer.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته بایگانی‌شده',
      description: '',
    });
    await rebootedContainer.deckUseCase.archiveDeck({
      workspaceId: wsId,
      deckId: archivedDeck.deck.id,
    });

    // 3. Seed vocabulary items (including multi-sense on same lexicalForm + 1 archived)
    const v1 = await rebootedContainer.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Set',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'تنظیم کردن',
      category: 'word',
      cefrLevel: 'A2',
      usageNoteFa: null,
    });
    const v2 = await rebootedContainer.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'set',
      language: 'en',
      senseIndex: 2,
      partOfSpeech: 'noun',
      persianMeaning: 'مجموعه',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
    });
    const v3 = await rebootedContainer.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Break the ice',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'idiom',
      persianMeaning: 'یخ جمع را آب کردن',
      category: 'idiom',
      cefrLevel: 'B2',
      usageNoteFa: null,
    });
    const vArchived =
      await rebootedContainer.vocabularyUseCase.createVocabularyItem({
        workspaceId: wsId,
        writtenForm: 'Obsolete',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'adjective',
        persianMeaning: 'منسوخ',
        category: 'word',
        cefrLevel: 'C1',
        usageNoteFa: null,
      });
    await rebootedContainer.vocabularyUseCase.archiveVocabularyItem({
      workspaceId: wsId,
      vocabularyItemId: vArchived.item.id,
    });

    // 4. Create 3 active flashcards in activeDeck
    const c1 = await rebootedContainer.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: activeDeck.deck.id,
      vocabularyItemId: v1.item.id,
      primaryOccurrenceId: null,
    });
    const c2 = await rebootedContainer.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: activeDeck.deck.id,
      vocabularyItemId: v2.item.id,
      primaryOccurrenceId: null,
    });
    await rebootedContainer.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: activeDeck.deck.id,
      vocabularyItemId: v3.item.id,
      primaryOccurrenceId: null,
    });

    // 5. Import a transcript so media stats are also populated
    await rebootedContainer.transcriptImportUseCase.importTranscript({
      workspaceId: wsId,
      target: {
        mode: 'create-new',
        kind: 'pasted-transcript',
        title: 'Daily Conversation Episode',
      },
      transcriptInput: {
        kind: 'text',
        text: '1\n00:00:01,000 --> 00:00:03,000\nLet us set the goal.',
        format: 'srt',
        language: 'en',
      },
      origin: 'pasted-text',
      isActiveVersion: true,
    });

    // 6. Record reviews across 3 consecutive local days ending on `asOfDate`
    const anchorDate = new Date(2026, 11, 14, 14, 0, 0, 0); // 2026-12-14 local 14:00
    const day2AgoIso = localMiddayIso(2, anchorDate);
    const yesterdayIso = localMiddayIso(1, anchorDate);
    const todayIso = localMiddayIso(0, anchorDate);
    const asOfIso = anchorDate.toISOString();

    await rebootedContainer.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: c1.flashcard.id,
      grade: 'good',
      durationMs: 1200,
      reviewedAtIso: day2AgoIso,
      expectedSchedulingUpdatedAtIso: c1.schedulingState!.updatedAtIso,
      expectedSchedulingEpoch: 0,
    });
    const c1AfterDay2 =
      await rebootedContainer.flashcardRepository.getSchedulingState(
        c1.flashcard.id,
      );

    await rebootedContainer.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: c1.flashcard.id,
      grade: 'again',
      durationMs: 1800,
      reviewedAtIso: yesterdayIso,
      expectedSchedulingUpdatedAtIso: c1AfterDay2!.updatedAtIso,
      expectedSchedulingEpoch: 0,
    });

    await rebootedContainer.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: c2.flashcard.id,
      grade: 'easy',
      durationMs: 900,
      reviewedAtIso: todayIso,
      expectedSchedulingUpdatedAtIso: c2.schedulingState!.updatedAtIso,
      expectedSchedulingEpoch: 0,
    });

    const [overview, dueQueue] = await Promise.all([
      rebootedContainer.studyAnalyticsUseCase.loadWorkspaceOverview({
        workspaceId: wsId,
        asOfIso,
      }),
      rebootedContainer.reviewUseCase.loadDueReviewQueue(wsId, undefined, {
        asOfIso,
      }),
    ]);

    // Vocabulary checks
    expect(overview.vocabulary.activeCount).toBe(3);
    expect(overview.vocabulary.archivedCount).toBe(1);
    expect(overview.vocabulary.uniqueActiveLexicalFormCount).toBe(2); // "set" + "break the ice"
    expect(overview.vocabulary.cefrDistribution.A2).toBe(1);
    expect(overview.vocabulary.cefrDistribution.B1).toBe(1);
    expect(overview.vocabulary.cefrDistribution.B2).toBe(1);
    expect(overview.vocabulary.categoryDistribution.word).toBe(2);
    expect(overview.vocabulary.categoryDistribution.idiom).toBe(1);

    // Decks & Flashcards parity with ReviewUseCase
    expect(overview.decks.activeCount).toBe(1);
    expect(overview.decks.archivedCount).toBe(1);
    expect(overview.flashcards.activeCount).toBe(3);
    expect(overview.flashcards.dueCount).toBe(dueQueue.dueCandidates.length);
    expect(overview.flashcards.upcomingCount).toBe(dueQueue.upcomingCount);
    expect(overview.flashcards.repairRequiredCount).toBe(
      dueQueue.repairRequiredCount,
    );

    // Reviews, streak, retention, daily goal
    expect(overview.reviews.totalReviews).toBe(3);
    expect(overview.reviews.todayReviews).toBe(1);
    expect(overview.reviews.dailyGoalTarget).toBe(35);
    expect(overview.reviews.dailyGoalProgressPct).toBe(Math.round((1 / 35) * 100));
    expect(overview.reviews.currentStreakDays).toBe(3);
    expect(overview.reviews.gradeDistribution).toEqual({
      again: 1,
      hard: 0,
      good: 1,
      easy: 1,
    });
    expect(overview.reviews.retentionRatePct).toBe(67);
    expect(overview.reviews.last14Days).toHaveLength(14);
    expect(overview.reviews.last14Days[13].reviewCount).toBe(1);
    expect(overview.reviews.last14Days[12].reviewCount).toBe(1);
    expect(overview.reviews.last14Days[11].reviewCount).toBe(1);

    // Media & Deck summaries
    expect(overview.media.activeMediaCount).toBe(1);
    expect(overview.media.activeTranscriptCount).toBe(1);
    expect(overview.media.totalTranscriptCount).toBe(1);
    expect(overview.decks.summaries).toHaveLength(1);
    expect(overview.decks.summaries[0].reviewCountTotal).toBe(3);
    expect(overview.decks.summaries[0].dueCount).toBe(
      dueQueue.dueCandidates.length,
    );
  });

  it('keeps repairRequiredCount synchronized between ReviewUseCase and StudyAnalyticsUseCase when a card enters repair state', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    const session =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const wsId = session.workspace!.id;

    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'تست سلامت صف',
      description: '',
    });
    const vocab = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Resilient',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'تاب‌آور',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
    });
    const created = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vocab.item.id,
      primaryOccurrenceId: null,
    });

    // Inject corrupt scheduling state (learning state with missing logs) directly in IDB
    const dbClient = new IndexedDbClient({
      indexedDbFactory: factory,
      dbName: LEXIFLOW_DB_NAME,
    });
    const uow = new IndexedDbUnitOfWork(dbClient);
    await uow.executeWithContext(['schedulingStates'], 'readwrite', async (ctx) => {
      const baseState = created.schedulingState!;
      await ctx.put('schedulingStates', {
        ...baseState,
        snapshot: {
          ...baseState.snapshot,
          state: 'learning',
          reps: 1,
          lastReviewAtIso: '2026-12-01T10:00:00.000Z',
          dueAtIso: '2026-12-01T10:01:00.000Z',
        },
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      });
    });

    const asOfIso = '2026-12-14T10:00:00.000Z';
    const [queue, overview] = await Promise.all([
      container.reviewUseCase.loadDueReviewQueue(wsId, undefined, {asOfIso}),
      container.studyAnalyticsUseCase.loadWorkspaceOverview({
        workspaceId: wsId,
        asOfIso,
      }),
    ]);

    expect(queue.repairRequiredCount).toBe(1);
    expect(overview.flashcards.repairRequiredCount).toBe(1);
    expect(overview.flashcards.dueCount).toBe(0);
  });
});
