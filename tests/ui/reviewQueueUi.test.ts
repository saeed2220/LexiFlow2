import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';
import type {RepairRequiredReviewItemDto} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  FSRS6_ALGORITHM_ID,
  type FsrsSchedulingSnapshot,
  type Workspace,
} from '../../src/domain';
import {
  FSRS_STATE_LABELS_FA,
  RepairQueueNotice,
  ReviewPage,
  formatFsrsIntervalFa,
  formatLocalDateTimeFa,
  formatReplayDiagnosticFa,
  getEffectiveCandidateState,
  getFsrsStateLabelFa,
  getVisibleDueCandidates,
  getVisibleRepairItems,
  loadCandidateGradePreview,
  loadDueReviewSessionData,
  removeReviewedCardFromQueue,
  resolveReviewKeyboardShortcut,
  submitDueReviewWithLock,
} from '../../src/features/review';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../src/shared';

async function createSeededWorkspace(factory: IDBFactory) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const session =
    await container.guestSessionUseCase.enterOrResumeGuestSession();
  const wsId = session.workspace!.id;
  return {container, wsId};
}

async function seedCard(params: {
  container: ReturnType<typeof createApplicationContainer>;
  wsId: string;
  deckId: string;
  word: string;
  meaning: string;
}) {
  const vocab = await params.container.vocabularyUseCase.createVocabularyItem({
    workspaceId: params.wsId,
    writtenForm: params.word,
    language: 'en',
    senseIndex: 1,
    partOfSpeech: 'noun',
    persianMeaning: params.meaning,
    category: 'word',
    cefrLevel: 'B2',
    usageNoteFa: null,
  });
  return params.container.flashcardUseCase.createFlashcard({
    workspaceId: params.wsId,
    deckId: params.deckId,
    vocabularyItemId: vocab.item.id,
    primaryOccurrenceId: null,
  });
}

function renderReviewPageWithWorkspace(workspace: Workspace): string {
  const container = createApplicationContainer({indexedDbFactory: null});
  const value: PresentationSessionContextValue = {
    container,
    session: {
      mode: 'guest',
      profile: {
        id: 'p-review-ui',
        displayName: 'مهمان',
        email: null,
        mode: 'guest',
        activeWorkspaceId: workspace.id,
        dailyGoalTarget: 20,
        createdAtIso: '2026-12-08T08:00:00.000Z',
      },
      workspace,
      isPresentationDemo: false,
    },
    sessionStatus: 'ready',
    sessionErrorCode: null,
    sessionErrorMessageFa: null,
    hydrateSession: async () => undefined,
    enterGuestPreview: async () => undefined,
    resetSessionPreview: async () => undefined,
    selectActiveWorkspace: async () => undefined,
  };

  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(
        AppContainerContext.Provider,
        {value},
        createElement(ReviewPage),
      ),
    ),
  );
}

describe('Stage 3.6D.4 Review UI Integration, FSRS Feedback & Concurrency Safety', () => {
  it('loads due-only queue via loadDueReviewQueue, excludes future cards, and never calls legacy loadReviewCandidates', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);

    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته سررسید',
      description: '',
    });

    const dueCard = await seedCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'Candid',
      meaning: 'رک و صریح',
    });
    const futureCard = await seedCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'Sonder',
      meaning: 'درک عمق زندگی دیگران',
    });

    const futureDueAtIso = '2099-01-15T10:30:00.000Z';
    const futureSnapshot: FsrsSchedulingSnapshot = {
      state: 'review',
      dueAtIso: futureDueAtIso,
      stability: 12,
      difficulty: 4.5,
      elapsedDays: 3,
      scheduledDays: 30,
      reps: 2,
      lapses: 0,
      lastReviewAtIso: '2026-12-01T10:00:00.000Z',
    };
    await container.flashcardRepository.saveSchedulingState({
      id: futureCard.schedulingState!.id,
      workspaceId: wsId,
      flashcardId: futureCard.flashcard.id,
      algorithm: FSRS6_ALGORITHM_ID,
      schedulingEpoch: 0,
      snapshot: futureSnapshot,
      updatedAtIso: '2026-12-01T10:00:00.000Z',
    });

    const legacySpy = vi.spyOn(
      container.reviewUseCase,
      'loadReviewCandidates',
    );
    const dueQueueSpy = vi.spyOn(
      container.reviewUseCase,
      'loadDueReviewQueue',
    );

    const sessionData = await loadDueReviewSessionData(
      container,
      wsId,
      deck.deck.id,
    );

    expect(dueQueueSpy).toHaveBeenCalledTimes(1);
    expect(legacySpy).not.toHaveBeenCalled();
    expect(sessionData.decks).toHaveLength(1);
    expect(sessionData.queue.dueCandidates.map((c) => c.flashcard.id)).toEqual([
      dueCard.flashcard.id,
    ]);
    expect(sessionData.queue.upcomingCount).toBe(1);
    expect(sessionData.queue.nextDueAtIso).toBe(futureDueAtIso);
    expect(formatLocalDateTimeFa(futureDueAtIso).length).toBeGreaterThan(3);

    // Ensure ReviewPage and review feature modules do not reference legacy loadReviewCandidates or raw state strings
    const reviewSources = import.meta.glob('/src/features/review/**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;

    for (const [filePath, source] of Object.entries(reviewSources)) {
      expect(source, `${filePath} must not call loadReviewCandidates`).not.toContain(
        'loadReviewCandidates',
      );
    }
    const pageSource = reviewSources['/src/features/review/pages/ReviewPage.tsx'];
    expect(pageSource).toBeDefined();
    expect(pageSource).not.toContain('schedulingState.snapshot.state}');
  });

  it('formats all FSRS-6 Persian state labels and dynamic preview intervals cleanly without hardcoded values', async () => {
    expect(FSRS_STATE_LABELS_FA).toEqual({
      new: 'جدید',
      learning: 'در حال یادگیری',
      review: 'مرور',
      relearning: 'یادگیری مجدد',
    });
    expect(getFsrsStateLabelFa('new')).toBe('جدید');
    expect(getFsrsStateLabelFa('learning')).toBe('در حال یادگیری');
    expect(getFsrsStateLabelFa('review')).toBe('مرور');
    expect(getFsrsStateLabelFa('relearning')).toBe('یادگیری مجدد');

    expect(
      formatFsrsIntervalFa({
        unit: 'minutes',
        value: 0,
        totalMinutes: 0,
        totalDays: 0,
      }),
    ).toBe('کمتر از ۱ دقیقه');
    expect(
      formatFsrsIntervalFa({
        unit: 'minutes',
        value: 1,
        totalMinutes: 1,
        totalDays: 0,
      }),
    ).toBe('۱ دقیقه');
    expect(
      formatFsrsIntervalFa({
        unit: 'minutes',
        value: 10,
        totalMinutes: 10,
        totalDays: 0,
      }),
    ).toBe('۱۰ دقیقه');
    expect(
      formatFsrsIntervalFa({
        unit: 'minutes',
        value: 90,
        totalMinutes: 90,
        totalDays: 0,
      }),
    ).toBe('۱ ساعت و ۳۰ دقیقه');
    expect(
      formatFsrsIntervalFa({
        unit: 'days',
        value: 4,
        totalMinutes: 5760,
        totalDays: 4,
      }),
    ).toBe('۴ روز');
    expect(
      formatFsrsIntervalFa({
        unit: 'days',
        value: 45,
        totalMinutes: 64800,
        totalDays: 45,
      }),
    ).toBe('۱٫۵ ماه');
    expect(
      formatFsrsIntervalFa({
        unit: 'days',
        value: 365,
        totalMinutes: 525600,
        totalDays: 365,
      }),
    ).toBe('۱ سال');

    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'پیش‌نمایش',
      description: '',
    });
    const card = await seedCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'Lucid',
      meaning: 'شفاف و روشن',
    });

    // Also seed a legacy card without any persisted SchedulingState (expectedSchedulingUpdatedAtIso === null)
    const legacyVocab = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'LegacyNullState',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'بدون وضعیت اولیه',
      category: 'word',
      cefrLevel: 'A2',
      usageNoteFa: null,
    });
    const legacyCardId = 'legacy-null-state-card';
    await container.flashcardRepository.saveFlashcard({
      id: legacyCardId,
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: legacyVocab.item.id,
      primaryOccurrenceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-01T08:00:00.000Z',
      updatedAtIso: '2026-12-01T08:00:00.000Z',
    });

    const queue = await container.reviewUseCase.loadDueReviewQueue(wsId);
    expect(queue.dueCandidates).toHaveLength(2);
    const persistedNew = queue.dueCandidates.find(
      (c) => c.flashcard.id === card.flashcard.id,
    )!;
    const legacyNew = queue.dueCandidates.find(
      (c) => c.flashcard.id === legacyCardId,
    )!;
    expect(getEffectiveCandidateState(persistedNew)).toBe('new');
    expect(persistedNew.expectedSchedulingUpdatedAtIso).toBe(
      card.schedulingState!.updatedAtIso,
    );
    expect(getEffectiveCandidateState(legacyNew)).toBe('new');
    expect(legacyNew.expectedSchedulingUpdatedAtIso).toBeNull();

    const active = persistedNew;

    const previewOutcome = await loadCandidateGradePreview(container, {
      workspaceId: wsId,
      flashcardId: card.flashcard.id,
      asOfIso: queue.asOfIso,
      expectedSchedulingUpdatedAtIso: active.expectedSchedulingUpdatedAtIso,
    });

    expect(previewOutcome.status).toBe('ready');
    if (previewOutcome.status === 'ready') {
      expect(previewOutcome.result.clockSkewDetected).toBe(false);
      expect(
        formatFsrsIntervalFa(previewOutcome.result.previews.again.interval),
      ).not.toBe('');
      expect(
        formatFsrsIntervalFa(previewOutcome.result.previews.easy.interval),
      ).not.toBe(
        formatFsrsIntervalFa(previewOutcome.result.previews.again.interval),
      );
    }

    // Clock-skew detection flows cleanly to ready outcome without blocking
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: card.flashcard.id,
      grade: 'good',
      durationMs: 900,
      reviewedAtIso: '2026-12-08T12:00:00.000Z',
      expectedSchedulingUpdatedAtIso: active.expectedSchedulingUpdatedAtIso,
    });
    const updatedSched = await container.flashcardRepository.getSchedulingState(
      card.flashcard.id,
    );
    const skewOutcome = await loadCandidateGradePreview(container, {
      workspaceId: wsId,
      flashcardId: card.flashcard.id,
      asOfIso: '2026-12-08T11:55:00.000Z',
      expectedSchedulingUpdatedAtIso: updatedSched?.updatedAtIso ?? null,
    });
    expect(skewOutcome.status).toBe('ready');
    if (skewOutcome.status === 'ready') {
      expect(skewOutcome.result.clockSkewDetected).toBe(true);
    }
  });

  it('prevents duplicate concurrent submissions with synchronous lockRef, handles conflicts, repair errors, and session-only skip without DB writes', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'هم‌زمانی',
      description: '',
    });
    const cardA = await seedCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'Alacrity',
      meaning: 'شتاب و اشتیاق',
    });
    const cardB = await seedCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'Tenet',
      meaning: 'اصل و باور',
    });

    let queue = await container.reviewUseCase.loadDueReviewQueue(wsId);
    expect(queue.dueCandidates).toHaveLength(2);
    const first = queue.dueCandidates[0]!;

    // 1. Synchronous lock blocks double submission (double click / rapid shortcut + click)
    const lockRef = {current: false};
    const recordSpy = vi.spyOn(container.reviewUseCase, 'recordReviewResult');

    const [firstAttempt, secondAttempt] = await Promise.all([
      submitDueReviewWithLock(container, lockRef, {
        workspaceId: wsId,
        flashcardId: first.flashcard.id,
        grade: 'good',
        durationMs: 1200,
        expectedSchedulingUpdatedAtIso: first.expectedSchedulingUpdatedAtIso,
      }),
      submitDueReviewWithLock(container, lockRef, {
        workspaceId: wsId,
        flashcardId: first.flashcard.id,
        grade: 'easy',
        durationMs: 1205,
        expectedSchedulingUpdatedAtIso: first.expectedSchedulingUpdatedAtIso,
      }),
    ]);

    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(firstAttempt.status).toBe('recorded');
    expect(secondAttempt.status).toBe('locked-ignored');
    expect(lockRef.current).toBe(false);

    // Queue removes reviewed card without re-queueing immediately and updates upcoming summary
    queue = removeReviewedCardFromQueue(
      queue,
      first.flashcard.id,
      '2099-02-01T09:00:00.000Z',
    );
    expect(queue.dueCandidates.map((c) => c.flashcard.id)).toEqual([
      cardB.flashcard.id,
    ]);
    expect(queue.upcomingCount).toBe(1);
    expect(queue.nextDueAtIso).toBe('2099-02-01T09:00:00.000Z');

    // 2. Concurrent conflict from external update rejects stale submission without advancing
    const second = queue.dueCandidates[0]!;
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: second.flashcard.id,
      grade: 'hard',
      durationMs: 700,
      expectedSchedulingUpdatedAtIso: second.expectedSchedulingUpdatedAtIso,
    });

    const conflictOutcome = await submitDueReviewWithLock(container, lockRef, {
      workspaceId: wsId,
      flashcardId: second.flashcard.id,
      grade: 'good',
      durationMs: 800,
      expectedSchedulingUpdatedAtIso: second.expectedSchedulingUpdatedAtIso,
    });
    expect(conflictOutcome.status).toBe('concurrent-conflict');
    expect(lockRef.current).toBe(false);

    // Refreshing queue picks up latest persisted scheduling state
    const reloadedQueue = await container.reviewUseCase.loadDueReviewQueue(
      wsId,
      undefined,
      {asOfIso: '2099-01-01T00:00:00.000Z'},
    );
    const refreshedSecond = reloadedQueue.dueCandidates.find(
      (c) => c.flashcard.id === second.flashcard.id,
    );
    expect(refreshedSecond?.expectedSchedulingUpdatedAtIso).not.toBeNull();

    // 3. Corrupted scheduling history produces repair-required (on preview and submit) with zero DB writes
    const brokenVocab = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Fractured',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'شکسته و ناسازگار',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
    });
    const brokenCard = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: brokenVocab.item.id,
      primaryOccurrenceId: null,
    });
    const brokenLearningSnapshot: FsrsSchedulingSnapshot = {
      state: 'learning',
      dueAtIso: '2026-12-01T09:00:00.000Z',
      stability: 2,
      difficulty: 5,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 1,
      lapses: 0,
      lastReviewAtIso: '2026-12-01T08:59:00.000Z',
    };
    await container.flashcardRepository.saveSchedulingState({
      id: brokenCard.schedulingState!.id,
      workspaceId: wsId,
      flashcardId: brokenCard.flashcard.id,
      algorithm: FSRS6_ALGORITHM_ID,
      schedulingEpoch: 0,
      snapshot: brokenLearningSnapshot,
      updatedAtIso: '2026-12-01T08:59:00.000Z',
    });

    const saveSchedSpy = vi.spyOn(
      container.flashcardRepository,
      'saveSchedulingState',
    );
    const appendLogSpy = vi.spyOn(
      container.flashcardRepository,
      'appendReviewLog',
    );

    const previewRepair = await loadCandidateGradePreview(container, {
      workspaceId: wsId,
      flashcardId: brokenCard.flashcard.id,
      asOfIso: '2026-12-08T10:00:00.000Z',
      expectedSchedulingUpdatedAtIso: '2026-12-01T08:59:00.000Z',
    });
    expect(previewRepair.status).toBe('repair-required');
    if (previewRepair.status === 'repair-required') {
      expect(previewRepair.diagnostic).not.toBeNull();
      expect(formatReplayDiagnosticFa(previewRepair.diagnostic!)).toContain(
        'سابقه مرور',
      );
    }

    const submitRepair = await submitDueReviewWithLock(container, lockRef, {
      workspaceId: wsId,
      flashcardId: brokenCard.flashcard.id,
      grade: 'good',
      durationMs: 500,
      expectedSchedulingUpdatedAtIso: '2026-12-01T08:59:00.000Z',
    });
    expect(submitRepair.status).toBe('repair-required');
    expect(lockRef.current).toBe(false);
    expect(saveSchedSpy).not.toHaveBeenCalled();
    expect(appendLogSpy).not.toHaveBeenCalled();

    // Queue isolates brokenCard into repairRequiredItems while visible skip filters locally without DB writes
    const queueWithRepair =
      await container.reviewUseCase.loadDueReviewQueue(wsId);
    expect(queueWithRepair.repairRequiredCount).toBe(1);
    expect(queueWithRepair.repairRequiredItems[0]?.flashcardId).toBe(
      brokenCard.flashcard.id,
    );

    const skipped = new Set<string>([brokenCard.flashcard.id]);
    expect(getVisibleRepairItems(queueWithRepair, skipped)).toHaveLength(0);
    expect(
      getVisibleDueCandidates(queueWithRepair, new Set([cardA.flashcard.id]))
        .length,
    ).toBe(queueWithRepair.dueCandidates.length);
  });

  it('releases lockRef and preserves queue when an unexpected generic submission error occurs', async () => {
    const factory = new FakeIDBFactory();
    const {container, wsId} = await createSeededWorkspace(factory);
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'خطای عمومی',
      description: '',
    });
    const card = await seedCard({
      container,
      wsId,
      deckId: deck.deck.id,
      word: 'Pragmatic',
      meaning: 'عمل‌گرا',
    });

    vi.spyOn(container.reviewUseCase, 'recordReviewResult').mockRejectedValueOnce(
      new Error('Simulated transient failure'),
    );

    const lockRef = {current: false};
    const outcome = await submitDueReviewWithLock(container, lockRef, {
      workspaceId: wsId,
      flashcardId: card.flashcard.id,
      grade: 'good',
      durationMs: 400,
      expectedSchedulingUpdatedAtIso: null,
    });

    expect(outcome.status).toBe('error');
    expect(lockRef.current).toBe(false);
  });

  it('guards keyboard shortcuts against unrevealed cards, pending previews, active submissions, open modals, repeat events, and editable targets', () => {
    const readyContext = {
      isRevealed: true,
      previewReady: true,
      isSubmitting: false,
      hasOpenModal: false,
      isBlockedForRepairOrConflict: false,
    };

    expect(
      resolveReviewKeyboardShortcut({key: '1', target: null}, readyContext),
    ).toBe('again');
    expect(
      resolveReviewKeyboardShortcut({key: '۲', target: null}, readyContext),
    ).toBe('hard');
    expect(
      resolveReviewKeyboardShortcut({key: '3', target: null}, readyContext),
    ).toBe('good');
    expect(
      resolveReviewKeyboardShortcut({key: '۴', target: null}, readyContext),
    ).toBe('easy');

    // Blocked states
    expect(
      resolveReviewKeyboardShortcut(
        {key: '1', target: null},
        {...readyContext, isRevealed: false},
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '2', target: null},
        {...readyContext, previewReady: false},
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', target: null},
        {...readyContext, isSubmitting: true},
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '4', target: null},
        {...readyContext, hasOpenModal: true},
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', target: null},
        {...readyContext, isBlockedForRepairOrConflict: true},
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', repeat: true, target: null},
        readyContext,
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', ctrlKey: true, target: null},
        readyContext,
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', target: {tagName: 'INPUT'}},
        readyContext,
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', target: {tagName: 'TEXTAREA'}},
        readyContext,
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', target: {tagName: 'SELECT'}},
        readyContext,
      ),
    ).toBeNull();
    expect(
      resolveReviewKeyboardShortcut(
        {key: '3', target: {tagName: 'DIV', isContentEditable: true}},
        readyContext,
      ),
    ).toBeNull();
  });

  it('renders RepairQueueNotice banner and inspection modal in Persian RTL and keeps ReviewPage shell compatible', () => {
    const repairItem: RepairRequiredReviewItemDto = {
      flashcardId: 'card-broken-99',
      deckId: 'deck-1',
      deckTitle: 'واژگان پیشرفته',
      vocabularyItemId: 'voc-99',
      persianMeaning: 'پایداری',
      persistedState: 'learning',
      schedulingUpdatedAtIso: '2026-12-01T08:00:00.000Z',
      diagnostic: {
        code: 'MISSING_LOGS',
        message: 'Learning state requires replayable review logs.',
        canAutoRecover: false,
        flashcardId: 'card-broken-99',
        stepIndex: 0,
        field: 'reviewLogs',
      },
    };

    const emptyNoticeHtml = renderToStaticMarkup(
      createElement(RepairQueueNotice, {
        items: [],
        isInspectOpen: false,
        isRefreshing: false,
        onOpenInspect: () => undefined,
        onCloseInspect: () => undefined,
        onDismissForSession: () => undefined,
        onRefreshQueue: () => undefined,
      }),
    );
    expect(emptyNoticeHtml).toBe('');

    const bannerHtml = renderToStaticMarkup(
      createElement(RepairQueueNotice, {
        items: [repairItem],
        isInspectOpen: false,
        isRefreshing: false,
        onOpenInspect: () => undefined,
        onCloseInspect: () => undefined,
        onDismissForSession: () => undefined,
        onRefreshQueue: () => undefined,
      }),
    );
    expect(bannerHtml).toContain('role="alert"');
    expect(bannerHtml).toContain('نیازمند بررسی سابقه زمان‌بندی');
    expect(bannerHtml).toContain('بررسی جزئیات');
    expect(bannerHtml).toContain('نادیده گرفتن در این نشست');
    expect(bannerHtml).not.toContain('role="dialog"');

    const modalHtml = renderToStaticMarkup(
      createElement(RepairQueueNotice, {
        items: [repairItem],
        isInspectOpen: true,
        isRefreshing: false,
        onOpenInspect: () => undefined,
        onCloseInspect: () => undefined,
        onDismissForSession: () => undefined,
        onRefreshQueue: () => undefined,
      }),
    );
    expect(modalHtml).toContain('role="dialog"');
    expect(modalHtml).toContain('پایداری');
    expect(modalHtml).toContain('در حال یادگیری');
    expect(modalHtml).toContain('card-broken-99');
    expect(modalHtml).toContain('MISSING_LOGS');

    const sampleWorkspace: Workspace = {
      id: 'ws-review-ui',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای مرور',
      createdAtIso: '2026-12-08T08:00:00.000Z',
      updatedAtIso: '2026-12-08T08:00:00.000Z',
    };
    const reviewHtml = renderReviewPageWithWorkspace(sampleWorkspace);
    expect(reviewHtml).toContain('مرور و تمرین کارت‌ها');
    expect(reviewHtml).toContain('FSRS-6');
    expect(reviewHtml).not.toContain('در فاز ۴ فعال می‌شود');
  });
});
