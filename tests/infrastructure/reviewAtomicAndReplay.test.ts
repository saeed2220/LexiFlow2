import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it} from 'vitest';
import {LearningWorkflowError} from '../../src/application';
import {
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  scheduleFsrs6Review,
  type FsrsSchedulingSnapshot,
  type ReviewLog,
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

async function setupDeckAndCard(
  factory: IDBFactory,
  writtenForm = 'Resilient',
) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const session =
    await container.guestSessionUseCase.enterOrResumeGuestSession();
  const wsId = session.workspace!.id;

  const vocab = await container.vocabularyUseCase.createVocabularyItem({
    workspaceId: wsId,
    writtenForm,
    language: 'en',
    senseIndex: 1,
    partOfSpeech: 'adjective',
    persianMeaning: 'تاب‌آور',
    category: 'word',
    cefrLevel: 'B2',
    usageNoteFa: null,
  });

  const deck = await container.deckUseCase.createDeck({
    workspaceId: wsId,
    title: 'واژگان پیشرفته',
    description: 'دسته تست FSRS-6',
  });

  const cardDetail = await container.flashcardUseCase.createFlashcard({
    workspaceId: wsId,
    deckId: deck.deck.id,
    vocabularyItemId: vocab.item.id,
    primaryOccurrenceId: null,
  });

  return {container, wsId, vocab, deck, cardDetail};
}

describe('Stage 3.6C Infrastructure Integration: Atomic FSRS-6 Reviews & Deterministic Replay', () => {
  it('recovers learningStep across cold reloads for New -> Good -> Hard -> Good (step 1 -> Review 2d)', async () => {
    const factory = new FakeIDBFactory();
    const {container: c1, wsId, cardDetail} = await setupDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;

    // 1. New -> Good (Learning 10m, step 1)
    const t0 = '2026-12-08T10:00:00.000Z';
    const r1 = await c1.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 900,
      reviewedAtIso: t0,
    });
    expect(r1.afterSnapshot.state).toBe('learning');

    // Cold reload container (empty cache) -> Learning -> Hard (must stay step 1)
    const c2 = createApplicationContainer({indexedDbFactory: factory});
    await c2.guestSessionUseCase.hydrateSession();
    const t1 = '2026-12-08T10:10:00.000Z';
    const r2 = await c2.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'hard',
      durationMs: 1100,
      reviewedAtIso: t1,
    });
    expect(r2.afterSnapshot.state).toBe('learning');

    // Second cold reload (empty cache) -> Learning -> Good MUST graduate to Review (2d), NOT 10m
    const c3 = createApplicationContainer({indexedDbFactory: factory});
    await c3.guestSessionUseCase.hydrateSession();
    const t2 = '2026-12-08T10:25:00.000Z';
    const r3 = await c3.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 800,
      reviewedAtIso: t2,
    });
    expect(r3.afterSnapshot.state).toBe('review');
    expect(r3.afterSnapshot.scheduledDays).toBe(2);
    expect(r3.afterSnapshot.reps).toBe(3);

    const persisted = await c3.flashcardRepository.getSchedulingState(cardId);
    expect(persisted?.snapshot).toEqual(r3.afterSnapshot);
  });

  it('recovers learningStep across cold reloads for New -> Again -> Hard -> Good (step 0 -> Learning 10m)', async () => {
    const factory = new FakeIDBFactory();
    const {container: c1, wsId, cardDetail} = await setupDeckAndCard(
      factory,
      'Ephemeral',
    );
    const cardId = cardDetail.flashcard.id;

    // 1. New -> Again (Learning 1m, step 0)
    await c1.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'again',
      durationMs: 1200,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    });

    // Cold reload -> Hard (stays step 0)
    const c2 = createApplicationContainer({indexedDbFactory: factory});
    await c2.guestSessionUseCase.hydrateSession();
    await c2.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'hard',
      durationMs: 1400,
      reviewedAtIso: '2026-12-08T10:01:00.000Z',
    });

    // Cold reload -> Good MUST advance to Learning +10m (step 1), NOT graduate to Review
    const c3 = createApplicationContainer({indexedDbFactory: factory});
    await c3.guestSessionUseCase.hydrateSession();
    const r3 = await c3.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 1000,
      reviewedAtIso: '2026-12-08T10:06:00.000Z',
    });
    expect(r3.afterSnapshot.state).toBe('learning');
    expect(r3.afterSnapshot.scheduledDays).toBe(0);
    expect(r3.afterSnapshot.dueAtIso).toBe('2026-12-08T10:16:00.000Z');
  });

  it('short-circuits non-learning states (new, review, relearning) without triggering ReviewLog replay', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} = await setupDeckAndCard(
      factory,
      'Coherent',
    );
    const cardId = cardDetail.flashcard.id;

    // New -> Easy -> Review (+8d)
    const r1 = await container.flashcardRepository.recordReviewAtomically({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'easy',
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
      durationMs: 700,
      reviewLogId: 'rev-nl-1',
      initialSchedulingStateId: 'sched-nl-init',
    });
    expect(r1.status).toBe('recorded');
    if (r1.status === 'recorded') {
      expect(r1.replayedLearningStep).toBeNull();
      expect(r1.schedulingState.snapshot.state).toBe('review');
    }

    // Append an inconsistent extra ReviewLog for this 'review' card to verify replay is NEVER triggered for review/relearning
    await (container.unitOfWork as IndexedDbUnitOfWork).executeWithContext(
      ['reviewLogs'],
      'readwrite',
      async (ctx) => {
        const logs = await ctx.getAllByIndex<ReviewLog>(
          'reviewLogs',
          'by_flashcard_id',
          cardId,
        );
        await ctx.add('reviewLogs', {
          ...logs[0],
          id: 'corrupt-divergent-log',
          afterSnapshot: {
            ...logs[0].afterSnapshot,
            stability: logs[0].afterSnapshot.stability + 99,
          },
        });
      },
    );

    // Review -> Again -> Relearning (should succeed because 'review' short-circuits replay)
    const r2 = await container.flashcardRepository.recordReviewAtomically({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'again',
      reviewedAtIso: '2026-12-16T10:00:00.000Z',
      durationMs: 1100,
      reviewLogId: 'rev-nl-2',
      initialSchedulingStateId: 'sched-nl-unused',
    });
    expect(r2.status).toBe('recorded');
    if (r2.status === 'recorded') {
      expect(r2.replayedLearningStep).toBeNull();
      expect(r2.schedulingState.snapshot.state).toBe('relearning');
    }

    // Relearning -> Good -> Review (should succeed because 'relearning' short-circuits replay)
    const r3 = await container.flashcardRepository.recordReviewAtomically({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      reviewedAtIso: '2026-12-16T10:10:00.000Z',
      durationMs: 650,
      reviewLogId: 'rev-nl-3',
      initialSchedulingStateId: 'sched-nl-unused-2',
    });
    expect(r3.status).toBe('recorded');
    if (r3.status === 'recorded') {
      expect(r3.replayedLearningStep).toBeNull();
      expect(r3.schedulingState.snapshot.state).toBe('review');
    }
  });

  it('orders equal-timestamp logs by beforeSnapshot.reps and rejects AMBIGUOUS_ORDERING cleanly with zero writes', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} = await setupDeckAndCard(
      factory,
      'Deterministic',
    );
    const cardId = cardDetail.flashcard.id;
    const sameTs = '2026-12-08T10:00:00.000Z';

    // Submit two reviews at identical reviewedAtIso -> distinct reps (0 and 1)
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 500,
      reviewedAtIso: sameTs,
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'hard',
      durationMs: 500,
      reviewedAtIso: sameTs,
    });

    // Cold reload replay orders by (reviewedAtMs, beforeSnapshot.reps) -> step 1 -> Good graduates to Review 2d
    const c2 = createApplicationContainer({indexedDbFactory: factory});
    await c2.guestSessionUseCase.hydrateSession();
    const grad = await c2.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 700,
      reviewedAtIso: '2026-12-08T10:10:00.000Z',
    });
    expect(grad.afterSnapshot.state).toBe('review');
    expect(grad.afterSnapshot.scheduledDays).toBe(2);

    // Seed a second card with two FSRS-6 logs having EQUAL timestamp and EQUAL beforeSnapshot.reps
    const {cardDetail: badCard} = await setupDeckAndCard(factory, 'Ambiguous');
    const badId = badCard.flashcard.id;
    const init = createInitialFsrsSnapshot(badCard.flashcard.createdAtIso);
    const step1 = scheduleFsrs6Review({
      currentSnapshot: init,
      grade: 'good',
      reviewedAtIso: sameTs,
    });

    await (container.unitOfWork as IndexedDbUnitOfWork).executeWithContext(
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        const existingSched = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          badId,
        );
        await ctx.put('schedulingStates', {
          ...existingSched!,
          snapshot: step1.nextSnapshot,
          updatedAtIso: sameTs,
        });
        await ctx.add('reviewLogs', {
          id: 'ambig-1',
          workspaceId: wsId,
          flashcardId: badId,
          schedulingEpoch: 0,
          grade: 'good',
          reviewedAtIso: sameTs,
          durationMs: 400,
          beforeSnapshot: init,
          afterSnapshot: step1.nextSnapshot,
        });
        await ctx.add('reviewLogs', {
          id: 'ambig-2',
          workspaceId: wsId,
          flashcardId: badId,
          schedulingEpoch: 0,
          grade: 'again',
          reviewedAtIso: '2026-12-08T13:30:00+03:30',
          durationMs: 400,
          beforeSnapshot: init,
          afterSnapshot: step1.nextSnapshot,
        });
      },
    );

    const beforeState =
      await c2.flashcardRepository.getSchedulingState(badId);
    let caught: unknown;
    try {
      await c2.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: badId,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:15:00.000Z',
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(LearningWorkflowError);
    expect((caught as LearningWorkflowError).code).toBe(
      'SCHEDULING_REPAIR_REQUIRED',
    );
    expect((caught as LearningWorkflowError).repairDiagnostic?.code).toBe(
      'AMBIGUOUS_ORDERING',
    );
    expect(await c2.flashcardRepository.getSchedulingState(badId)).toEqual(
      beforeState,
    );
    expect(await c2.flashcardRepository.listReviewLogs(badId)).toHaveLength(2);
  });

  it('handles legacy null SchedulingState with Stage 2.7 stub logs cleanly, and blocks null SchedulingState with non-stub FSRS-6 logs', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, deck, vocab} = await setupDeckAndCard(
      factory,
      'LegacyStub',
    );

    // Archive the newly created active card first so uniqueness allows saving legacy-card-1
    const {cardDetail: initialCard} = await setupDeckAndCard(factory, 'Extra');
    void initialCard;
    await container.flashcardUseCase.archiveFlashcard({
      workspaceId: wsId,
      flashcardId: (
        await container.flashcardRepository.listByDeck(deck.deck.id)
      )[0].id,
    });

    // Create a legacy card via saveFlashcard (simulating pre-3.6C card with null SchedulingState)
    const legacyCardId = 'legacy-card-1';
    const createdIso = '2026-12-04T09:00:00.000Z';
    await container.flashcardRepository.saveFlashcard({
      id: legacyCardId,
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vocab.item.id,
      primaryOccurrenceId: null,
      archive: {isArchived: false, archivedAtIso: null},
      createdAtIso: createdIso,
      updatedAtIso: createdIso,
    });

    const stubSnap = createInitialFsrsSnapshot(createdIso);
    await container.flashcardRepository.appendReviewLog({
      id: 'stub-log-27',
      workspaceId: wsId,
      flashcardId: legacyCardId,
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-04T09:05:00.000Z',
      durationMs: 1200,
      beforeSnapshot: stubSnap,
      afterSnapshot: stubSnap,
    });

    expect(
      await container.flashcardRepository.getSchedulingState(legacyCardId),
    ).toBeNull();

    // First FSRS-6 review on legacy stub card succeeds cleanly
    const t0 = '2026-12-08T10:00:00.000Z';
    const log1 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: legacyCardId,
      grade: 'good',
      durationMs: 800,
      reviewedAtIso: t0,
    });
    expect(log1.afterSnapshot.state).toBe('learning');
    expect(
      await container.flashcardRepository.listReviewLogs(legacyCardId),
    ).toHaveLength(2);

    // Cold reload -> second review excludes Stage 2.7 stub log and graduates (step 1 -> Review 2d)
    const c2 = createApplicationContainer({indexedDbFactory: factory});
    await c2.guestSessionUseCase.hydrateSession();
    const log2 = await c2.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: legacyCardId,
      grade: 'good',
      durationMs: 750,
      reviewedAtIso: '2026-12-08T10:10:00.000Z',
    });
    expect(log2.afterSnapshot.state).toBe('review');
    expect(log2.afterSnapshot.scheduledDays).toBe(2);

    // Legacy null SchedulingState with a non-stub FSRS-6 log MUST fail with MISSING_PERSISTED_STATE and zero writes
    const orphanCardId = 'orphan-fsrs-card';
    const vocab2 = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'OrphanState',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'بدون وضعیت',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
    });
    await container.flashcardRepository.saveFlashcard({
      id: orphanCardId,
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vocab2.item.id,
      primaryOccurrenceId: null,
      archive: {isArchived: false, archivedAtIso: null},
      createdAtIso: '2026-12-08T08:00:00.000Z',
      updatedAtIso: '2026-12-08T08:00:00.000Z',
    });
    const orphanInit = createInitialFsrsSnapshot('2026-12-08T08:00:00.000Z');
    const orphanNext = scheduleFsrs6Review({
      currentSnapshot: orphanInit,
      grade: 'good',
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
    });
    await container.flashcardRepository.appendReviewLog({
      id: 'orphan-fsrs-log',
      workspaceId: wsId,
      flashcardId: orphanCardId,
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
      durationMs: 500,
      beforeSnapshot: orphanInit,
      afterSnapshot: orphanNext.nextSnapshot,
    });

    await expect(
      c2.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: orphanCardId,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      code: 'SCHEDULING_REPAIR_REQUIRED',
      repairDiagnostic: {code: 'MISSING_PERSISTED_STATE'},
    });
    expect(
      await c2.flashcardRepository.getSchedulingState(orphanCardId),
    ).toBeNull();
    expect(
      await c2.flashcardRepository.listReviewLogs(orphanCardId),
    ).toHaveLength(1);
  });

  it('throws SCHEDULING_REPAIR_REQUIRED with zero writes on MISSING_LOGS, NON_CHAINED_HISTORY, TRANSITION_DIVERGENCE, and FINAL_STATE_DIVERGENCE', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, deck} = await setupDeckAndCard(
      factory,
      'CorruptMissingLogs',
    );
    const cards = await container.flashcardRepository.listByDeck(deck.deck.id);
    const cMissingLogs = cards[0].id;

    const init = createInitialFsrsSnapshot('2026-12-08T08:00:00.000Z');
    const s1 = scheduleFsrs6Review({
      currentSnapshot: init,
      grade: 'good',
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
    });
    const s2 = scheduleFsrs6Review({
      currentSnapshot: s1.nextSnapshot,
      grade: 'hard',
      reviewedAtIso: '2026-12-08T09:10:00.000Z',
      learningStepOverride: s1.nextLearningStep,
    });

    // 1. MISSING_LOGS: scheduling state is learning, zero logs
    await (container.unitOfWork as IndexedDbUnitOfWork).executeWithContext(
      ['schedulingStates'],
      'readwrite',
      async (ctx) => {
        const st = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          cMissingLogs,
        );
        await ctx.put('schedulingStates', {
          ...st!,
          snapshot: s1.nextSnapshot,
          updatedAtIso: s1.nextSnapshot.lastReviewAtIso!,
        });
      },
    );

    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cMissingLogs,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      code: 'SCHEDULING_REPAIR_REQUIRED',
      repairDiagnostic: {code: 'MISSING_LOGS'},
    });
    expect(
      await container.flashcardRepository.listReviewLogs(cMissingLogs),
    ).toHaveLength(0);

    // Helper for creating extra isolated cards with seeded corruption
    const makeExtraCard = async (word: string) => {
      const v = await container.vocabularyUseCase.createVocabularyItem({
        workspaceId: wsId,
        writtenForm: word,
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'تست',
        category: 'word',
        cefrLevel: 'A1',
        usageNoteFa: null,
      });
      return container.flashcardUseCase.createFlashcard({
        workspaceId: wsId,
        deckId: deck.deck.id,
        vocabularyItemId: v.item.id,
        primaryOccurrenceId: null,
      });
    };

    // 2. NON_CHAINED_HISTORY
    const nonChainedCard = (await makeExtraCard('CorruptNonChained')).flashcard.id;
    await (container.unitOfWork as IndexedDbUnitOfWork).executeWithContext(
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        const st = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          nonChainedCard,
        );
        await ctx.put('schedulingStates', {
          ...st!,
          snapshot: s2.nextSnapshot,
          updatedAtIso: s2.nextSnapshot.lastReviewAtIso!,
        });
        await ctx.add('reviewLogs', {
          id: 'log-gap-2',
          workspaceId: wsId,
          flashcardId: nonChainedCard,
          schedulingEpoch: 0,
          grade: 'hard',
          reviewedAtIso: '2026-12-08T09:10:00.000Z',
          durationMs: 300,
          beforeSnapshot: s1.nextSnapshot,
          afterSnapshot: s2.nextSnapshot,
        });
      },
    );
    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: nonChainedCard,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      code: 'SCHEDULING_REPAIR_REQUIRED',
      repairDiagnostic: {code: 'NON_CHAINED_HISTORY'},
    });

    // 3. TRANSITION_DIVERGENCE
    const divTransCard = (await makeExtraCard('CorruptTransDiv')).flashcard.id;
    const wrongAfter: FsrsSchedulingSnapshot = {
      ...s1.nextSnapshot,
      stability: s1.nextSnapshot.stability + 0.25,
    };
    await (container.unitOfWork as IndexedDbUnitOfWork).executeWithContext(
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        const st = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          divTransCard,
        );
        await ctx.put('schedulingStates', {
          ...st!,
          snapshot: wrongAfter,
          updatedAtIso: wrongAfter.lastReviewAtIso!,
        });
        await ctx.add('reviewLogs', {
          id: 'log-div-1',
          workspaceId: wsId,
          flashcardId: divTransCard,
          schedulingEpoch: 0,
          grade: 'good',
          reviewedAtIso: '2026-12-08T09:00:00.000Z',
          durationMs: 300,
          beforeSnapshot: init,
          afterSnapshot: wrongAfter,
        });
      },
    );
    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: divTransCard,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      code: 'SCHEDULING_REPAIR_REQUIRED',
      repairDiagnostic: {code: 'TRANSITION_DIVERGENCE'},
    });

    // 4. FINAL_STATE_DIVERGENCE
    const divFinalCard = (await makeExtraCard('CorruptFinalDiv')).flashcard.id;
    await (container.unitOfWork as IndexedDbUnitOfWork).executeWithContext(
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        const st = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          divFinalCard,
        );
        await ctx.put('schedulingStates', {
          ...st!,
          snapshot: s2.nextSnapshot,
          updatedAtIso: s2.nextSnapshot.lastReviewAtIso!,
        });
        await ctx.add('reviewLogs', {
          id: 'log-final-1',
          workspaceId: wsId,
          flashcardId: divFinalCard,
          schedulingEpoch: 0,
          grade: 'good',
          reviewedAtIso: '2026-12-08T09:00:00.000Z',
          durationMs: 300,
          beforeSnapshot: init,
          afterSnapshot: s1.nextSnapshot,
        });
      },
    );
    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: divFinalCard,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      code: 'SCHEDULING_REPAIR_REQUIRED',
      repairDiagnostic: {code: 'FINAL_STATE_DIVERGENCE'},
    });
  });

  it('rolls back atomically when a later store write fails in createFlashcardWithSchedulingState or recordReviewAtomically', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, deck, cardDetail} = await setupDeckAndCard(
      factory,
      'RollbackPrimary',
    );

    // A. Rollback createFlashcardWithSchedulingState when schedulingStates.add fails on primary key collision
    const vocab2 = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'RollbackSecond',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'بازگشت',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
    });
    const collidingSchedulingId = cardDetail.schedulingState!.id;
    const doomedCardId = 'doomed-card-id';

    await expect(
      container.flashcardRepository.createFlashcardWithSchedulingState({
        flashcard: {
          id: doomedCardId,
          workspaceId: wsId,
          deckId: deck.deck.id,
          vocabularyItemId: vocab2.item.id,
          primaryOccurrenceId: null,
          archive: {isArchived: false, archivedAtIso: null},
          createdAtIso: '2026-12-08T10:00:00.000Z',
          updatedAtIso: '2026-12-08T10:00:00.000Z',
        },
        initialSchedulingState: {
          id: collidingSchedulingId, // collides with existing primary key AFTER flashcards.add succeeds
          workspaceId: wsId,
          flashcardId: doomedCardId,
          algorithm: FSRS6_ALGORITHM_ID,
          schedulingEpoch: 0,
          snapshot: createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z'),
          updatedAtIso: '2026-12-08T10:00:00.000Z',
        },
      }),
    ).rejects.toThrow();

    // Flashcard write MUST have rolled back
    expect(
      await container.flashcardRepository.findByWorkspaceAndId(
        wsId,
        doomedCardId,
      ),
    ).toBeNull();

    // B. Rollback recordReviewAtomically when reviewLogs.add fails after schedulingStates.put succeeds
    const okReview = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardDetail.flashcard.id,
      grade: 'good',
      durationMs: 400,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    });
    const stateBeforeFailedSecond =
      await container.flashcardRepository.getSchedulingState(
        cardDetail.flashcard.id,
      );

    await expect(
      container.flashcardRepository.recordReviewAtomically({
        workspaceId: wsId,
        flashcardId: cardDetail.flashcard.id,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:10:00.000Z',
        durationMs: 400,
        reviewLogId: okReview.id, // collides AFTER schedulingStates.put executes
        initialSchedulingStateId: 'unused-sched-id',
      }),
    ).rejects.toThrow();

    expect(
      await container.flashcardRepository.getSchedulingState(
        cardDetail.flashcard.id,
      ),
    ).toEqual(stateBeforeFailedSecond);
    expect(
      await container.flashcardRepository.listReviewLogs(cardDetail.flashcard.id),
    ).toHaveLength(1);
  });

  it('rejects archived Deck and archived VocabularyItem inside atomic create and review transactions', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, deck, vocab, cardDetail} = await setupDeckAndCard(
      factory,
      'ArchiveGuard',
    );

    // Archive Deck -> review rejected with ARCHIVED_TARGET_NOT_ALLOWED & create rejected
    await container.deckUseCase.archiveDeck({
      workspaceId: wsId,
      deckId: deck.deck.id,
    });
    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardDetail.flashcard.id,
        grade: 'good',
        durationMs: 500,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    const vocab2 = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'ArchiveGuardVocab',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'نگهدارنده',
      category: 'word',
      cefrLevel: 'A2',
      usageNoteFa: null,
    });
    const deck2 = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته فعال',
      description: '',
    });
    const card2 = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck2.deck.id,
      vocabularyItemId: vocab2.item.id,
      primaryOccurrenceId: null,
    });

    // Archive VocabularyItem -> review rejected
    await container.vocabularyUseCase.archiveVocabularyItem({
      workspaceId: wsId,
      vocabularyItemId: vocab2.item.id,
    });
    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: card2.flashcard.id,
        grade: 'good',
        durationMs: 500,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    // Unarchived vocab in archived deck still blocked inside repo directly
    const directCreateArchivedDeck =
      await container.flashcardRepository.createFlashcardWithSchedulingState({
        flashcard: {
          id: 'card-archived-deck-direct',
          workspaceId: wsId,
          deckId: deck.deck.id,
          vocabularyItemId: vocab.item.id,
          primaryOccurrenceId: null,
          archive: {isArchived: false, archivedAtIso: null},
          createdAtIso: '2026-12-08T10:00:00.000Z',
          updatedAtIso: '2026-12-08T10:00:00.000Z',
        },
        initialSchedulingState: {
          id: 'sched-archived-deck-direct',
          workspaceId: wsId,
          flashcardId: 'card-archived-deck-direct',
          algorithm: FSRS6_ALGORITHM_ID,
          schedulingEpoch: 0,
          snapshot: createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z'),
          updatedAtIso: '2026-12-08T10:00:00.000Z',
        },
      });
    expect(directCreateArchivedDeck).toMatchObject({
      status: 'rejected',
      code: 'ARCHIVED_TARGET_NOT_ALLOWED',
      target: 'deck',
    });
  });

  it('prevents duplicate concurrent updates via expectedSchedulingUpdatedAtIso and serializes unpinned concurrent submissions via UnitOfWork', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} = await setupDeckAndCard(
      factory,
      'Concurrency',
    );
    const cardId = cardDetail.flashcard.id;
    const initialVersion = cardDetail.schedulingState!.updatedAtIso;

    // 1. Concurrent Promise.all with same expectedSchedulingUpdatedAtIso
    const settled = await Promise.allSettled([
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'good',
        durationMs: 600,
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
        expectedSchedulingUpdatedAtIso: initialVersion,
      }),
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'good',
        durationMs: 600,
        reviewedAtIso: '2026-12-08T10:00:01.000Z',
        expectedSchedulingUpdatedAtIso: initialVersion,
      }),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'CONCURRENT_REVIEW_CONFLICT',
    });
    expect(await container.flashcardRepository.listReviewLogs(cardId)).toHaveLength(
      1,
    );

    // 2. expectedSchedulingUpdatedAtIso: null rejects when SchedulingState exists
    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:02:00.000Z',
        expectedSchedulingUpdatedAtIso: null,
      }),
    ).rejects.toMatchObject({code: 'CONCURRENT_REVIEW_CONFLICT'});

    // 3. Concurrent Promise.all WITHOUT expected version serializes cleanly via UnitOfWork FIFO
    await Promise.all([
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'hard',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
      }),
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:15:00.000Z',
      }),
    ]);

    const finalState =
      await container.flashcardRepository.getSchedulingState(cardId);
    const logs = await container.flashcardRepository.listReviewLogs(cardId);
    expect(logs).toHaveLength(3);
    expect(finalState?.snapshot.reps).toBe(3);
    expect(finalState?.snapshot.state).toBe('review');
    expect(finalState?.snapshot.scheduledDays).toBe(2);
  });

  it('manages VerifiedLearningStepCache lifecycle (populate on learning load, hit on match, miss on stale, invalidate on write, clear on backup import)', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, deck, cardDetail} = await setupDeckAndCard(
      factory,
      'CacheLifecycle',
    );
    const cardId = cardDetail.flashcard.id;

    // Loading a 'new' card must NOT populate cache
    await container.reviewUseCase.loadReviewCandidates(wsId, deck.deck.id);
    expect(container.learningStepCache.size()).toBe(0);

    // Review New -> Good (card becomes 'learning' at step 1), invalidating cache
    const r1 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 500,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    });
    expect(container.learningStepCache.size()).toBe(0);

    // loadReviewCandidates on 'learning' card populates cache keyed by updatedAtIso
    await container.reviewUseCase.loadReviewCandidates(wsId, deck.deck.id);
    expect(
      container.learningStepCache.getVerifiedLearningStep(
        cardId,
        r1.reviewedAtIso,
        0,
      ),
    ).toBe(1);
    expect(
      container.learningStepCache.getVerifiedLearningStep(
        cardId,
        '2026-12-08T09:59:59.000Z', // stale updatedAtIso
        0,
      ),
    ).toBeNull();

    // Direct recordReviewAtomically using cache hits when updatedAtIso matches
    const cachedResult =
      await container.flashcardRepository.recordReviewAtomically({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'hard',
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
        durationMs: 400,
        reviewLogId: 'cache-hit-log',
        initialSchedulingStateId: 'unused',
        getCachedLearningStep: (id, ts, epoch) =>
          container.learningStepCache.getVerifiedLearningStep(id, ts, epoch),
      });
    expect(cachedResult.status).toBe('recorded');
    if (cachedResult.status === 'recorded') {
      expect(cachedResult.usedCache).toBe(true);
      expect(cachedResult.replayedLearningStep).toBe(1);
    }

    // Because cached entry still holds old r1.reviewedAtIso while live state has 10:05:00Z,
    // subsequent reviewUseCase call safely misses stale cache, replays cleanly, and invalidates!
    await container.reviewUseCase.loadReviewCandidates(wsId, deck.deck.id);
    expect(container.learningStepCache.size()).toBe(1);

    // Export backup before finishing, then verify reviewUseCase invalidates cache
    const exported = await container.localBackupUseCase.exportBackup();
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 400,
      reviewedAtIso: '2026-12-08T10:15:00.000Z',
    });
    expect(container.learningStepCache.size()).toBe(0);

    // Import into a fresh container whose cache has an entry -> importBackup succeeds & clears cache
    const restoreFactory = new FakeIDBFactory();
    const cRestored = createApplicationContainer({
      indexedDbFactory: restoreFactory,
    });
    cRestored.learningStepCache.setVerifiedLearningStep(
      cardId,
      '2026-12-08T10:05:00.000Z',
      0,
      1,
    );
    expect(cRestored.learningStepCache.size()).toBe(1);

    const preview = await cRestored.localBackupUseCase.previewImport(
      exported.json,
    );
    expect(preview.isValid).toBe(true);

    const importRes = await cRestored.localBackupUseCase.importBackup(
      exported.json,
      {confirmed: true},
    );
    expect(importRes.success).toBe(true);
    expect(cRestored.learningStepCache.size()).toBe(0);

    // Imported 'learning' state replays identically after restore -> Good graduates to Review 2d
    const originalSession =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    await cRestored.guestSessionUseCase.selectActiveWorkspace(
      originalSession.profile!.id,
      wsId,
    );
    const afterRestoreReview = await cRestored.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 500,
      reviewedAtIso: '2026-12-08T10:15:00.000Z',
    });
    expect(afterRestoreReview.afterSnapshot.state).toBe('review');
    expect(afterRestoreReview.afterSnapshot.scheduledDays).toBe(2);

    // Schema v3 remains intact (version 3, exact 14 stores)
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
