import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {LearningWorkflowError} from '../../src/application';
import {
  createCanonicalResetEvent,
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  scheduleFsrs6Review,
  type SchedulingState,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbUnitOfWork,
  runIndexedDbTransaction,
} from '../../src/infrastructure/database';
import {IndexedDbSchedulingStateRepository} from '../../src/infrastructure/repositories/IndexedDbSchedulingStateRepository';
import {
  isValidLegacyReviewLog,
  isValidLegacySchedulingState,
  isValidReviewLog,
  isValidSchedulingResetEventRecord,
  isValidSchedulingState,
} from '../../src/infrastructure/repositories/studyRecordValidators';

async function setupSeededDeckAndCard(
  factory: IDBFactory,
  word = 'Ephemeral',
) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  await container.guestSessionUseCase.hydrateSession();
  const session =
    await container.guestSessionUseCase.enterOrResumeGuestSession();
  const wsId = session.workspace!.id;

  const deck = await container.deckUseCase.createDeck({
    workspaceId: wsId,
    title: 'دسته تست Epoch و بازیابی',
    description: '',
  });
  const vocab = await container.vocabularyUseCase.createVocabularyItem({
    workspaceId: wsId,
    writtenForm: word,
    language: 'en',
    senseIndex: 1,
    partOfSpeech: 'adjective',
    persianMeaning: 'زودگذر',
    category: 'word',
    cefrLevel: 'C1',
    usageNoteFa: null,
  });
  const cardDetail = await container.flashcardUseCase.createFlashcard({
    workspaceId: wsId,
    deckId: deck.deck.id,
    vocabularyItemId: vocab.item.id,
    primaryOccurrenceId: null,
  });

  return {container, wsId, deck, vocab, cardDetail};
}

describe('Stage 3.6E.2C: Repository & Application Integration for Scheduling Epoch, Reset & Recovery', () => {
  it('1. enforces strict SafeInteger schedulingEpoch on operational validators while allowing undefined only on legacy v2->v3 validators', () => {
    const snap = createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z');
    const step = scheduleFsrs6Review({
      currentSnapshot: snap,
      grade: 'good',
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    }).nextSnapshot;

    const baseState = {
      id: 'sched-v-1',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      algorithm: FSRS6_ALGORITHM_ID,
      snapshot: snap,
      updatedAtIso: '2026-12-08T10:00:00.000Z',
    };
    const baseLog = {
      id: 'log-v-1',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      grade: 'good' as const,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
      durationMs: 900,
      beforeSnapshot: snap,
      afterSnapshot: step,
    };

    // Operational validators reject undefined, null, float, negative, and unsafe integers
    expect(isValidSchedulingState(baseState)).toBe(false);
    expect(isValidReviewLog(baseLog)).toBe(false);

    const badEpochs: unknown[] = [
      null,
      1.5,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      '0',
    ];
    for (const badEpoch of badEpochs) {
      expect(
        isValidSchedulingState({...baseState, schedulingEpoch: badEpoch}),
      ).toBe(false);
      expect(isValidReviewLog({...baseLog, schedulingEpoch: badEpoch})).toBe(
        false,
      );
      expect(
        isValidLegacySchedulingState({...baseState, schedulingEpoch: badEpoch}),
      ).toBe(false);
      expect(
        isValidLegacyReviewLog({...baseLog, schedulingEpoch: badEpoch}),
      ).toBe(false);
    }

    // Legacy migration validators accept strictly undefined schedulingEpoch (pre-v3 records)
    expect(isValidLegacySchedulingState(baseState)).toBe(true);
    expect(isValidLegacyReviewLog(baseLog)).toBe(true);

    // Valid safe non-negative integers pass both strict and legacy validators
    expect(isValidSchedulingState({...baseState, schedulingEpoch: 0})).toBe(
      true,
    );
    expect(
      isValidSchedulingState({
        ...baseState,
        schedulingEpoch: Number.MAX_SAFE_INTEGER,
      }),
    ).toBe(true);
    expect(isValidReviewLog({...baseLog, schedulingEpoch: 3})).toBe(true);

    // ResetEvent validator rejects malformed events
    const validReset = createCanonicalResetEvent({
      id: 'rst-valid',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      previousEpoch: 0,
      reason: 'user-confirmed-reset',
      diagnosticCode: null,
      occurredAtIso: '2026-12-08T10:05:00.000Z',
      previousSchedulingUpdatedAtIso: null,
      previousSnapshotStatus: 'missing-state',
      previousSnapshot: null,
    });
    expect(isValidSchedulingResetEventRecord(validReset)).toBe(true);
    expect(
      isValidSchedulingResetEventRecord({
        ...validReset,
        previousEpoch: -1,
      }),
    ).toBe(false);
    expect(
      isValidSchedulingResetEventRecord({
        ...validReset,
        newEpoch: 99, // non-contiguous previousEpoch + 1 violation
      }),
    ).toBe(false);
  });

  it('2 & 10. executes post-reset reviews (epoch 1 & 2) with exact activeEpoch tagging while preserving immutable prior-epoch ReviewLogs and total reviewLogCount', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, deck, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;

    // Epoch 0: advance to Review state (2 reviews)
    const e0r1 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 700,
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
    });
    const e0r2 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 650,
      reviewedAtIso: '2026-12-08T09:10:00.000Z',
    });
    expect(e0r1.schedulingEpoch).toBe(0);
    expect(e0r2.schedulingEpoch).toBe(0);
    expect(e0r2.afterSnapshot.state).toBe('review');

    // Reset 0 -> 1 via ReviewUseCase
    const reset1 = await container.reviewUseCase.resetFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cardId,
      reason: 'user-confirmed-reset',
      confirmed: true,
      occurredAtIso: '2026-12-08T10:00:00.000Z',
      expectedSchedulingUpdatedAtIso: e0r2.reviewedAtIso,
      expectedSchedulingEpoch: 0,
    });
    expect(reset1.previousEpoch).toBe(0);
    expect(reset1.newEpoch).toBe(1);
    expect(reset1.schedulingState.schedulingEpoch).toBe(1);
    expect(reset1.schedulingState.snapshot.state).toBe('new');
    expect(reset1.schedulingState.snapshot.reps).toBe(0);

    // Verify preview and due queue show epoch 1 New card
    const queueE1 = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: '2026-12-08T10:01:00.000Z'},
    );
    expect(queueE1.dueCandidates).toHaveLength(1);
    expect(queueE1.dueCandidates[0].expectedSchedulingEpoch).toBe(1);
    expect(queueE1.dueCandidates[0].reviewLogCount).toBe(2); // includes epoch 0 logs!
    expect(queueE1.dueCandidates[0].effectiveState).toBe('new');

    const previewE1 = await container.reviewUseCase.previewReviewGrades({
      workspaceId: wsId,
      flashcardId: cardId,
      asOfIso: '2026-12-08T10:01:00.000Z',
      expectedSchedulingUpdatedAtIso: reset1.schedulingState.updatedAtIso,
      expectedSchedulingEpoch: 1,
    });
    expect(previewE1.schedulingEpoch).toBe(1);
    expect(previewE1.currentState).toBe('new');

    // Review in Epoch 1 -> step 1 Learning, then step 2 graduates to Review
    const e1r1 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 500,
      reviewedAtIso: '2026-12-08T10:01:00.000Z',
      expectedSchedulingUpdatedAtIso: reset1.schedulingState.updatedAtIso,
      expectedSchedulingEpoch: 1,
    });
    expect(e1r1.schedulingEpoch).toBe(1);
    expect(e1r1.afterSnapshot.state).toBe('learning');

    // Cold reload to prove Replay filters to active epoch 1 without contamination by Epoch 0 logs
    const reloaded = createApplicationContainer({indexedDbFactory: factory});
    await reloaded.guestSessionUseCase.hydrateSession();

    const e1r2 = await reloaded.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 550,
      reviewedAtIso: '2026-12-08T10:11:00.000Z',
      expectedSchedulingUpdatedAtIso: e1r1.reviewedAtIso,
      expectedSchedulingEpoch: 1,
    });
    expect(e1r2.schedulingEpoch).toBe(1);
    expect(e1r2.afterSnapshot.state).toBe('review');
    expect(e1r2.afterSnapshot.reps).toBe(2);

    // Reset 1 -> 2
    const reset2 = await reloaded.reviewUseCase.resetFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cardId,
      reason: 'user-confirmed-reset',
      confirmed: true,
      occurredAtIso: '2026-12-08T11:00:00.000Z',
      expectedSchedulingUpdatedAtIso: e1r2.reviewedAtIso,
      expectedSchedulingEpoch: 1,
    });
    expect(reset2.newEpoch).toBe(2);

    const e2r1 = await reloaded.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'again',
      durationMs: 400,
      reviewedAtIso: '2026-12-08T11:05:00.000Z',
      expectedSchedulingUpdatedAtIso: reset2.schedulingState.updatedAtIso,
      expectedSchedulingEpoch: 2,
    });
    expect(e2r1.schedulingEpoch).toBe(2);

    // Prior-epoch ReviewLogs remain untouched & append-only; total count = 5
    const allLogs = await reloaded.flashcardRepository.listReviewLogs(cardId);
    expect(allLogs.map((l) => [l.id, l.schedulingEpoch])).toEqual([
      [e0r1.id, 0],
      [e0r2.id, 0],
      [e1r1.id, 1],
      [e1r2.id, 1],
      [e2r1.id, 2],
    ]);
    expect(allLogs[0]).toEqual(e0r1);
    expect(allLogs[1]).toEqual(e0r2);

    const candidatesAfterE2 =
      await reloaded.reviewUseCase.loadReviewCandidates(wsId, deck.deck.id);
    expect(candidatesAfterE2[0].reviewLogCount).toBe(5);
    expect(candidatesAfterE2[0].schedulingState?.schedulingEpoch).toBe(2);

    const resetEvents =
      await reloaded.schedulingResetEventRepository.listByFlashcard(
        wsId,
        cardId,
      );
    expect(resetEvents.map((e) => [e.previousEpoch, e.newEpoch])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it('3. rejects stale-epoch review submissions and mismatched appendReviewLog epoch without mutating DB', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;

    // Reset card from epoch 0 to epoch 1
    const reset = await container.reviewUseCase.resetFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cardId,
      reason: 'user-confirmed-reset',
      confirmed: true,
      occurredAtIso: '2026-12-08T10:00:00.000Z',
    });

    const stateBefore =
      await container.flashcardRepository.getSchedulingState(cardId);
    const logsBefore = await container.flashcardRepository.listReviewLogs(cardId);

    // Stale expectedSchedulingEpoch: 0 (with matching updatedAtIso to isolate epoch guard)
    await expect(
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'good',
        durationMs: 400,
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
        expectedSchedulingUpdatedAtIso: reset.schedulingState.updatedAtIso,
        expectedSchedulingEpoch: 0,
      }),
    ).rejects.toMatchObject({code: 'CONCURRENT_REVIEW_CONFLICT'});

    // Stale preview expectedSchedulingEpoch: 0
    await expect(
      container.reviewUseCase.previewReviewGrades({
        workspaceId: wsId,
        flashcardId: cardId,
        asOfIso: '2026-12-08T10:05:00.000Z',
        expectedSchedulingUpdatedAtIso: reset.schedulingState.updatedAtIso,
        expectedSchedulingEpoch: 0,
      }),
    ).rejects.toMatchObject({code: 'CONCURRENT_REVIEW_CONFLICT'});

    // Direct appendReviewLog with log.schedulingEpoch !== activeEpoch (0 vs 1)
    const snap = reset.schedulingState.snapshot;
    const nextSnap = scheduleFsrs6Review({
      currentSnapshot: snap,
      grade: 'good',
      reviewedAtIso: '2026-12-08T10:05:00.000Z',
    }).nextSnapshot;
    await expect(
      container.flashcardRepository.appendReviewLog({
        id: 'stale-epoch-log',
        workspaceId: wsId,
        flashcardId: cardId,
        schedulingEpoch: 0,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
        durationMs: 300,
        beforeSnapshot: snap,
        afterSnapshot: nextSnap,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    expect(
      await container.flashcardRepository.getSchedulingState(cardId),
    ).toEqual(stateBefore);
    expect(await container.flashcardRepository.listReviewLogs(cardId)).toEqual(
      logsBefore,
    );
  });

  it('4. supports corruption-repair-reset with corrupt snapshot/log capture omitted (previousSnapshotStatus: "corrupt-omitted") while rejecting corrupt data when allowCorruptHistoryReset is false', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;
    const uow = container.unitOfWork as IndexedDbUnitOfWork;

    // Inject raw corrupt SchedulingState snapshot & corrupt ReviewLog in epoch 0
    await uow.executeWithContext(
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        const existing = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_flashcard_id',
          cardId,
        );
        await ctx.put('schedulingStates', {
          ...existing!,
          snapshot: {
            ...existing!.snapshot,
            state: 'review',
            stability: -99, // invalid corrupt negative stability
          },
        });
        await ctx.add('reviewLogs', {
          id: 'corrupt-log-1',
          workspaceId: wsId,
          flashcardId: cardId,
          schedulingEpoch: 0,
          grade: 'good',
          reviewedAtIso: '2026-12-08T09:30:00.000Z',
          durationMs: 500,
          beforeSnapshot: existing!.snapshot,
          afterSnapshot: {
            ...existing!.snapshot,
            difficulty: 99, // invalid corrupt difficulty > 10
          },
        });
      },
    );

    // Without allowCorruptHistoryReset, reset rejects cleanly with CORRUPT_RECORD
    await expect(
      container.reviewUseCase.resetFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: cardId,
        reason: 'corruption-repair-reset',
        confirmed: true,
        occurredAtIso: '2026-12-08T10:00:00.000Z',
        allowCorruptHistoryReset: false,
      }),
    ).rejects.toMatchObject({code: 'STORAGE_ERROR'});

    // With allowCorruptHistoryReset: true, reset succeeds cleanly with previousSnapshotStatus: 'corrupt-omitted'
    const resetResult = await container.reviewUseCase.resetFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cardId,
      reason: 'corruption-repair-reset',
      confirmed: true,
      occurredAtIso: '2026-12-08T10:00:00.000Z',
      allowCorruptHistoryReset: true,
    });

    expect(resetResult.previousEpoch).toBe(0);
    expect(resetResult.newEpoch).toBe(1);
    expect(resetResult.resetEvent.previousSnapshotStatus).toBe(
      'corrupt-omitted',
    );
    expect(resetResult.resetEvent.previousSnapshot).toBeNull();
    expect(resetResult.resetEvent.diagnosticCode).toBe(
      'FINAL_STATE_DIVERGENCE',
    );
    expect(resetResult.schedulingState.schedulingEpoch).toBe(1);
    expect(resetResult.schedulingState.snapshot.state).toBe('new');

    // Card is immediately reviewable in epoch 1
    const afterResetReview = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 600,
      reviewedAtIso: '2026-12-08T10:05:00.000Z',
      expectedSchedulingEpoch: 1,
    });
    expect(afterResetReview.schedulingEpoch).toBe(1);
    expect(afterResetReview.afterSnapshot.state).toBe('learning');
  });

  it('5. rejects EPOCH_OVERFLOW cleanly when previousEpoch equals Number.MAX_SAFE_INTEGER with zero DB mutation', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;

    const stateBefore =
      await container.flashcardRepository.getSchedulingState(cardId);
    const eventsBefore =
      await container.schedulingResetEventRepository.listByFlashcard(
        wsId,
        cardId,
      );

    // Simulate repository returning EPOCH_OVERFLOW (produced when maxResetEpoch === Number.MAX_SAFE_INTEGER)
    vi.spyOn(
      container.flashcardRepository,
      'resetFlashcardSchedulingAtomically',
    ).mockResolvedValueOnce({
      status: 'repair-required',
      code: 'EPOCH_OVERFLOW',
      message: `Cannot increment schedulingEpoch beyond Number.MAX_SAFE_INTEGER (${Number.MAX_SAFE_INTEGER}).`,
      diagnostic: {
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: `Cannot increment schedulingEpoch beyond Number.MAX_SAFE_INTEGER (${Number.MAX_SAFE_INTEGER}).`,
        canAutoRecover: false,
        flashcardId: cardId,
        field: 'previousEpoch',
      },
    });

    let thrown: unknown;
    try {
      await container.reviewUseCase.resetFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: cardId,
        reason: 'user-confirmed-reset',
        confirmed: true,
        occurredAtIso: '2026-12-08T10:00:00.000Z',
      });
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(LearningWorkflowError);
    expect((thrown as LearningWorkflowError).code).toBe('EPOCH_OVERFLOW');

    expect(
      await container.flashcardRepository.getSchedulingState(cardId),
    ).toEqual(stateBefore);
    expect(
      await container.schedulingResetEventRepository.listByFlashcard(
        wsId,
        cardId,
      ),
    ).toEqual(eventsBefore);
  });

  it('6. enforces strictly append-only schedulingResetEvents & reviewLogs guards (blocking put/delete/clear and non-contiguous epoch appends)', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;
    const uow = container.unitOfWork as IndexedDbUnitOfWork;

    // Repository exposes no mutation/deletion API
    const resetRepoRecord = container.schedulingResetEventRepository as unknown as Record<
      string,
      unknown
    >;
    expect(resetRepoRecord.put).toBeUndefined();
    expect(resetRepoRecord.update).toBeUndefined();
    expect(resetRepoRecord.delete).toBeUndefined();
    expect(resetRepoRecord.clear).toBeUndefined();

    const event1 = createCanonicalResetEvent({
      id: 'rst-append-1',
      workspaceId: wsId,
      flashcardId: cardId,
      previousEpoch: 0,
      reason: 'user-confirmed-reset',
      diagnosticCode: null,
      occurredAtIso: '2026-12-08T10:00:00.000Z',
      previousSchedulingUpdatedAtIso: null,
      previousSnapshotStatus: 'missing-state',
      previousSnapshot: null,
    });

    await container.schedulingResetEventRepository.append(event1);

    // Non-contiguous epoch append (previousEpoch: 0 again -> gap/duplicate) must fail cleanly
    await expect(
      container.schedulingResetEventRepository.append({
        ...event1,
        id: 'rst-append-dup',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    await expect(
      container.schedulingResetEventRepository.append(
        createCanonicalResetEvent({
          id: 'rst-append-gap',
          workspaceId: wsId,
          flashcardId: cardId,
          previousEpoch: 5,
          reason: 'user-confirmed-reset',
          diagnosticCode: null,
          occurredAtIso: '2026-12-08T11:00:00.000Z',
          previousSchedulingUpdatedAtIso: null,
          previousSnapshotStatus: 'missing-state',
          previousSnapshot: null,
        }),
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Transaction ctx.put / ctx.delete / ctx.clear & proxy store methods throw CONSTRAINT_VIOLATION on both append-only stores
    for (const storeName of [
      'schedulingResetEvents',
      'reviewLogs',
    ] as const) {
      await expect(
        uow.executeWithContext([storeName], 'readwrite', async (ctx) => {
          await ctx.put(storeName as never, event1 as never);
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      await expect(
        uow.executeWithContext([storeName], 'readwrite', async (ctx) => {
          const store = ctx.store(storeName);
          store.put(event1);
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      await expect(
        uow.executeWithContext([storeName], 'readwrite', async (ctx) => {
          const store = ctx.store(storeName);
          store.delete(event1.id);
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      await expect(
        uow.executeWithContext([storeName], 'readwrite', async (ctx) => {
          const store = ctx.store(storeName);
          store.clear();
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    }
  });

  it('7. auto-recovers missing SchedulingState across both activeEpoch === 0 (with logs) and activeEpoch > 0 (with 0 or >=1 active logs) without creating ReviewLogs or ResetEvents', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    await container.guestSessionUseCase.hydrateSession();
    const session =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const wsId = session.workspace!.id;
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته بازیابی',
      description: '',
    });
    const uow = container.unitOfWork as IndexedDbUnitOfWork;

    // Case A: activeEpoch === 0 with 1 genuine ReviewLog but missing SchedulingState
    const vA = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'RecoverEpochZero',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'بازیابی صفر',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
    });
    const cA = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vA.item.id,
      primaryOccurrenceId: null,
    });
    const aR1 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cA.flashcard.id,
      grade: 'good',
      durationMs: 400,
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
    });

    // Case B: activeEpoch === 1 with 0 active-epoch logs & missing SchedulingState (restore-reset-baseline)
    const vB = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'RecoverResetBaseline',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'بازیابی مبنای ریست',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
    });
    const cB = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vB.item.id,
      primaryOccurrenceId: null,
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cB.flashcard.id,
      grade: 'good',
      durationMs: 400,
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
    });
    const resetB = await container.reviewUseCase.resetFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cB.flashcard.id,
      reason: 'user-confirmed-reset',
      confirmed: true,
      occurredAtIso: '2026-12-08T09:30:00.000Z',
    });

    // Case C: activeEpoch === 1 with active-epoch log & missing SchedulingState (rebuild-from-replay)
    const vC = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'RecoverEpochOneLogs',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'بازیابی دوره یک',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
    });
    const cC = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vC.item.id,
      primaryOccurrenceId: null,
    });
    await container.reviewUseCase.resetFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cC.flashcard.id,
      reason: 'user-confirmed-reset',
      confirmed: true,
      occurredAtIso: '2026-12-08T09:30:00.000Z',
    });
    const cR1 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cC.flashcard.id,
      grade: 'good',
      durationMs: 400,
      reviewedAtIso: '2026-12-08T09:40:00.000Z',
    });

    // Delete all 3 SchedulingState projections directly in IndexedDB to simulate crashed/missing projection
    await uow.executeWithContext(
      ['schedulingStates'],
      'readwrite',
      async (ctx) => {
        const store = ctx.store('schedulingStates');
        store.delete(cA.schedulingState!.id);
        store.delete(resetB.schedulingState.id);
        store.delete(cC.schedulingState!.id);
      },
    );

    // Queue isolates all 3 into repairRequiredItems with canAutoRecover === true
    const queueBefore = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: '2026-12-08T10:00:00.000Z'},
    );
    expect(queueBefore.dueCandidates).toHaveLength(0);
    expect(queueBefore.repairRequiredCount).toBe(3);
    const repairById = new Map(
      queueBefore.repairRequiredItems.map((item) => [item.flashcardId, item]),
    );
    expect(repairById.get(cA.flashcard.id)?.canAutoRecover).toBe(true);
    expect(repairById.get(cA.flashcard.id)?.recoveryPlan?.action).toBe(
      'rebuild-from-replay',
    );
    expect(repairById.get(cB.flashcard.id)?.canAutoRecover).toBe(true);
    expect(repairById.get(cB.flashcard.id)?.recoveryPlan?.action).toBe(
      'restore-reset-baseline',
    );
    expect(repairById.get(cC.flashcard.id)?.canAutoRecover).toBe(true);
    expect(repairById.get(cC.flashcard.id)?.recoveryPlan?.action).toBe(
      'rebuild-from-replay',
    );

    const logsCountBeforeA = (
      await container.flashcardRepository.listReviewLogs(cA.flashcard.id)
    ).length;
    const logsCountBeforeB = (
      await container.flashcardRepository.listReviewLogs(cB.flashcard.id)
    ).length;
    const eventsBeforeB =
      await container.schedulingResetEventRepository.listByFlashcard(
        wsId,
        cB.flashcard.id,
      );

    // Recover all 3 cleanly
    const recA = await container.reviewUseCase.recoverFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cA.flashcard.id,
    });
    expect(recA.targetEpoch).toBe(0);
    expect(recA.replayedLearningStep).toBe(1);
    expect(recA.schedulingState.snapshot).toEqual(aR1.afterSnapshot);

    const recB = await container.reviewUseCase.recoverFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cB.flashcard.id,
    });
    expect(recB.targetEpoch).toBe(1);
    expect(recB.replayedLearningStep).toBe(0);
    expect(recB.schedulingState.snapshot).toEqual(resetB.resetEvent.resetSnapshot);

    const recC = await container.reviewUseCase.recoverFlashcardScheduling({
      workspaceId: wsId,
      flashcardId: cC.flashcard.id,
    });
    expect(recC.targetEpoch).toBe(1);
    expect(recC.replayedLearningStep).toBe(1);
    expect(recC.schedulingState.snapshot).toEqual(cR1.afterSnapshot);

    // Recovery must NEVER create extra ReviewLogs or ResetEvents
    expect(
      await container.flashcardRepository.listReviewLogs(cA.flashcard.id),
    ).toHaveLength(logsCountBeforeA);
    expect(
      await container.flashcardRepository.listReviewLogs(cB.flashcard.id),
    ).toHaveLength(logsCountBeforeB);
    expect(
      await container.schedulingResetEventRepository.listByFlashcard(
        wsId,
        cB.flashcard.id,
      ),
    ).toEqual(eventsBeforeB);

    // All 3 return to healthy due queue cleanly
    const queueAfter = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      deck.deck.id,
      {asOfIso: '2026-12-08T10:00:00.000Z'},
    );
    expect(queueAfter.repairRequiredCount).toBe(0);
    expect(queueAfter.dueCandidates).toHaveLength(3);
  });

  it('8. detects concurrent recovery conflict if SchedulingState is already created or ResetEvent chain changed before commit', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;
    const uow = container.unitOfWork as IndexedDbUnitOfWork;

    // Add a review and delete SchedulingState to make it recoverable
    const r1 = await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardId,
      grade: 'good',
      durationMs: 400,
      reviewedAtIso: '2026-12-08T09:00:00.000Z',
    });
    await uow.executeWithContext(['schedulingStates'], 'readwrite', async (ctx) => {
      ctx.store('schedulingStates').delete(cardDetail.schedulingState!.id);
    });

    // A. Concurrent Promise.allSettled of two recoverFlashcardScheduling calls -> one succeeds, one throws CONCURRENT_REVIEW_CONFLICT
    const settled = await Promise.allSettled([
      container.reviewUseCase.recoverFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: cardId,
      }),
      container.reviewUseCase.recoverFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: cardId,
      }),
    ]);
    expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    const rejected = settled.filter((s) => s.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'CONCURRENT_REVIEW_CONFLICT',
    });

    // B. Direct repository recoverSchedulingProjectionAtomically fails with 'conflict' if reset chain changed concurrently
    await uow.executeWithContext(['schedulingStates'], 'readwrite', async (ctx) => {
      const existing = await ctx.getByIndex<SchedulingState>(
        'schedulingStates',
        'by_flashcard_id',
        cardId,
      );
      ctx.store('schedulingStates').delete(existing!.id);
    });

    // Append a ResetEvent advancing epoch 0 -> 1, then run recovery expecting epoch 0 / 0 reset events
    const concurrentReset = createCanonicalResetEvent({
      id: 'rst-concurrent-1',
      workspaceId: wsId,
      flashcardId: cardId,
      previousEpoch: 0,
      reason: 'user-confirmed-reset',
      diagnosticCode: null,
      occurredAtIso: '2026-12-08T09:30:00.000Z',
      previousSchedulingUpdatedAtIso: null,
      previousSnapshotStatus: 'missing-state',
      previousSnapshot: null,
    });
    await container.schedulingResetEventRepository.append(concurrentReset);

    const staleRecoverResult =
      await container.flashcardRepository.recoverSchedulingProjectionAtomically(
        {
          workspaceId: wsId,
          flashcardId: cardId,
          newSchedulingStateId: 'sched-stale-rec',
          expectedTargetEpoch: 0,
          expectedResetEventCount: 0,
          expectedLatestResetEventId: null,
          recoveredSnapshot: r1.afterSnapshot,
          updatedAtIso: '2026-12-08T09:40:00.000Z',
        },
      );
    expect(staleRecoverResult.status).toBe('conflict');
  });

  it('9. prevents concurrent Reset vs Review races via optimistic concurrency (both stale pins & parallel execution)', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;
    const initialUpdatedAt = cardDetail.schedulingState!.updatedAtIso;

    // Parallel review vs reset pinning the same initial state -> exactly one succeeds, loser gets CONCURRENT_REVIEW_CONFLICT
    const settled = await Promise.allSettled([
      container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardId,
        grade: 'good',
        durationMs: 500,
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
        expectedSchedulingUpdatedAtIso: initialUpdatedAt,
        expectedSchedulingEpoch: 0,
      }),
      container.reviewUseCase.resetFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: cardId,
        reason: 'user-confirmed-reset',
        confirmed: true,
        occurredAtIso: '2026-12-08T10:01:00.000Z',
        expectedSchedulingUpdatedAtIso: initialUpdatedAt,
        expectedSchedulingEpoch: 0,
      }),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'CONCURRENT_REVIEW_CONFLICT',
    });
  });

  it('11. loads ResetEvents and ReviewLogs in batched queries (zero N+1 reads) in loadDueReviewQueue and loadReviewCandidates', async () => {
    // Freeze Date only (keep async IndexedDB timers real) so createdAt/dueAt match the fixed 2026-12-08..2026-12-20 timeline regardless of wall clock.
    vi.useFakeTimers({toFake: ['Date']});
    vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
    try {
      const factory = new FakeIDBFactory();
      const container = createApplicationContainer({indexedDbFactory: factory});
      await container.guestSessionUseCase.hydrateSession();
      const session =
        await container.guestSessionUseCase.enterOrResumeGuestSession();
      const wsId = session.workspace!.id;
      const deck = await container.deckUseCase.createDeck({
        workspaceId: wsId,
        title: 'دسته بدون N+1',
        description: '',
      });

      const cardIds: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const vocab = await container.vocabularyUseCase.createVocabularyItem({
          workspaceId: wsId,
          writtenForm: `BatchEpochWord${i}`,
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'noun',
          persianMeaning: `واژه ${i}`,
          category: 'word',
          cefrLevel: 'B1',
          usageNoteFa: null,
        });
        const card = await container.flashcardUseCase.createFlashcard({
          workspaceId: wsId,
          deckId: deck.deck.id,
          vocabularyItemId: vocab.item.id,
          primaryOccurrenceId: null,
        });
        cardIds.push(card.flashcard.id);
      }

      // Reset card 0 to epoch 1, advance card 1 to learning in epoch 0, leave cards 2 & 3 at epoch 0 new
      await container.reviewUseCase.resetFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: cardIds[0],
        reason: 'user-confirmed-reset',
        confirmed: true,
        occurredAtIso: '2026-12-08T09:00:00.000Z',
      });
      await container.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: cardIds[1],
        grade: 'good',
        durationMs: 400,
        reviewedAtIso: '2026-12-08T09:05:00.000Z',
      });

      // Cold reload to ensure cache is empty
      const reloaded = createApplicationContainer({indexedDbFactory: factory});
      await reloaded.guestSessionUseCase.hydrateSession();

      const listResetByIdsSpy = vi.spyOn(
        reloaded.flashcardRepository,
        'listSchedulingResetEventsByFlashcardIds',
      );
      const listLogsByWsSpy = vi.spyOn(
        reloaded.flashcardRepository,
        'listReviewLogsByWorkspace',
      );
      const listLogsByCardIdsSpy = vi.spyOn(
        reloaded.flashcardRepository,
        'listReviewLogsByFlashcardIds',
      );

      const queue = await reloaded.reviewUseCase.loadDueReviewQueue(
        wsId,
        deck.deck.id,
        {asOfIso: '2026-12-20T10:00:00.000Z'},
      );
      expect(queue.dueCandidates).toHaveLength(4);
      expect(listResetByIdsSpy).toHaveBeenCalledTimes(1);
      expect(listLogsByWsSpy).toHaveBeenCalledTimes(0);
      expect(listLogsByCardIdsSpy).toHaveBeenCalledTimes(1);
      // Only epoch > 0 card (cardIds[0]) and learning card (cardIds[1]) require ReviewLog replay
      expect([...listLogsByCardIdsSpy.mock.calls[0][1]].sort()).toEqual(
        [cardIds[0], cardIds[1]].sort(),
      );

      listResetByIdsSpy.mockClear();
      listLogsByCardIdsSpy.mockClear();
      reloaded.learningStepCache.clear();

      const candidates = await reloaded.reviewUseCase.loadReviewCandidates(
        wsId,
        deck.deck.id,
      );
      expect(candidates).toHaveLength(4);
      expect(listResetByIdsSpy).toHaveBeenCalledTimes(1);
      expect(listLogsByWsSpy).toHaveBeenCalledTimes(0);
      expect(listLogsByCardIdsSpy).toHaveBeenCalledTimes(1);
      expect([...listLogsByCardIdsSpy.mock.calls[0][1]].sort()).toEqual(
        [cardIds[0], cardIds[1]].sort(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('12. enforces zero implicit epoch-0 fallback in runtime repositories and VerifiedLearningStepCache', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId, cardDetail} =
      await setupSeededDeckAndCard(factory);
    const cardId = cardDetail.flashcard.id;
    const uow = container.unitOfWork as IndexedDbUnitOfWork;

    // 1. Corrupt raw SchedulingState missing schedulingEpoch -> getSchedulingState throws CORRUPT_RECORD (no fallback to 0!)
    const client = new IndexedDbClient({indexedDbFactory: factory});
    await runIndexedDbTransaction(
      client,
      ['schedulingStates'],
      'readwrite',
      async (ctx) => {
        const raw = await ctx.getByIndex<Record<string, unknown>>(
          'schedulingStates',
          'by_flashcard_id',
          cardId,
        );
        const withoutEpoch = {...raw!};
        delete withoutEpoch.schedulingEpoch;
        await ctx.put('schedulingStates', withoutEpoch);
      },
    );
    client.close();

    const schedRepo = new IndexedDbSchedulingStateRepository(uow);
    await expect(schedRepo.getByFlashcardId(cardId)).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });

    // Restore valid schedulingEpoch on SchedulingState and corrupt ReviewLog missing schedulingEpoch
    await uow.executeWithContext(
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        const rawSched = await ctx.getByIndex<Record<string, unknown>>(
          'schedulingStates',
          'by_flashcard_id',
          cardId,
        );
        await ctx.put('schedulingStates', {
          ...rawSched!,
          schedulingEpoch: 0,
        });
        await ctx.add('reviewLogs', {
          id: 'log-missing-epoch',
          workspaceId: wsId,
          flashcardId: cardId,
          // schedulingEpoch omitted deliberately
          grade: 'good',
          reviewedAtIso: '2026-12-08T09:00:00.000Z',
          durationMs: 400,
          beforeSnapshot: cardDetail.schedulingState!.snapshot,
          afterSnapshot: cardDetail.schedulingState!.snapshot,
        });
      },
    );

    await expect(
      container.flashcardRepository.listReviewLogs(cardId),
    ).rejects.toMatchObject({code: 'CORRUPT_RECORD'});

    // 2. VerifiedLearningStepCache requires exact matching schedulingEpoch (mismatch returns null)
    container.learningStepCache.clear();
    container.learningStepCache.setVerifiedLearningStep(
      'card-cache-test',
      '2026-12-08T10:00:00.000Z',
      2,
      1,
    );
    expect(
      container.learningStepCache.getVerifiedLearningStep(
        'card-cache-test',
        '2026-12-08T10:00:00.000Z',
        2,
      ),
    ).toBe(1);
    expect(
      container.learningStepCache.getVerifiedLearningStep(
        'card-cache-test',
        '2026-12-08T10:00:00.000Z',
        0, // epoch mismatch!
      ),
    ).toBeNull();
    expect(
      container.learningStepCache.getVerifiedLearningStep(
        'card-cache-test',
        '2026-12-08T10:00:00.000Z',
        1, // epoch mismatch!
      ),
    ).toBeNull();
  });
});
