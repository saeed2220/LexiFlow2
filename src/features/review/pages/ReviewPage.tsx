import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {
  getLearningErrorMessageFa,
  type DeckSummaryDto,
  type DueReviewQueueDto,
  type RepairRequiredReviewItemDto,
} from '../../../application';
import type {
  Fsrs6ReplayDiagnostic,
  ReviewGrade,
  Workspace,
} from '../../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  LtrText,
  MaterialIcon,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';
import {WorkspaceSessionGate} from '../../learning/WorkspaceSessionGate';
import {
  CATEGORY_LABELS_FA,
  REVIEW_GRADE_OPTIONS,
} from '../../learning/learningViewHelpers';
import {RepairQueueNotice} from '../components/RepairQueueNotice';
import {
  REVIEW_GRADE_SHORTCUTS,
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
  type CandidatePreviewLoadOutcome,
} from '../reviewSessionHelpers';

interface RecordedSessionEvent {
  readonly flashcardId: string;
  readonly grade: ReviewGrade;
}

interface PreviewEntryState {
  readonly key: string;
  readonly outcome: CandidatePreviewLoadOutcome;
}

interface SubmissionErrorState {
  readonly kind: 'conflict' | 'repair-required' | 'error';
  readonly messageFa: string;
  readonly diagnostic: Fsrs6ReplayDiagnostic | null;
}

function ReviewWorkspace({workspace}: {readonly workspace: Workspace}) {
  const {container} = useAppContainer();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedDeckId = searchParams.get('deckId') ?? '';

  const [decks, setDecks] = useState<readonly DeckSummaryDto[]>([]);
  const [queue, setQueue] = useState<DueReviewQueueDto | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [loadErrorFa, setLoadErrorFa] = useState<string | null>(null);

  const [skippedCardIds, setSkippedCardIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [dismissedRepairWarning, setDismissedRepairWarning] = useState(false);
  const [isRepairInspectOpen, setIsRepairInspectOpen] = useState(false);

  const [isRevealed, setIsRevealed] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [submissionError, setSubmissionError] =
    useState<SubmissionErrorState | null>(null);
  const [previewEntry, setPreviewEntry] = useState<PreviewEntryState | null>(
    null,
  );
  const [recordedEvents, setRecordedEvents] = useState<
    readonly RecordedSessionEvent[]
  >([]);
  const [activeRepairFlashcardId, setActiveRepairFlashcardId] = useState<
    string | null
  >(null);
  const [repairActionErrorFa, setRepairActionErrorFa] = useState<string | null>(
    null,
  );
  const [repairActionSuccessFa, setRepairActionSuccessFa] = useState<
    string | null
  >(null);

  const isSubmittingRef = useRef(false);
  const cardShownAtMsRef = useRef<number | null>(null);
  const activeLoadRequestIdRef = useRef(0);

  const loadSession = useCallback(
    async (
      deckId: string,
      options?: {
        readonly preserveRecordedEvents?: boolean;
        readonly preserveInspectState?: boolean;
      },
    ) => {
      const requestId = activeLoadRequestIdRef.current + 1;
      activeLoadRequestIdRef.current = requestId;

      setIsLoading(true);
      setLoadErrorFa(null);
      setSubmissionError(null);
      setPreviewEntry(null);
      setIsRevealed(false);

      try {
        const result = await loadDueReviewSessionData(
          container,
          workspace.id,
          deckId,
        );
        if (activeLoadRequestIdRef.current !== requestId) {
          return;
        }
        setDecks(result.decks);
        setQueue(result.queue);
        setSkippedCardIds(new Set());
        setDismissedRepairWarning(false);
        if (!options?.preserveInspectState) {
          setIsRepairInspectOpen(false);
          setRepairActionErrorFa(null);
          setRepairActionSuccessFa(null);
        } else if (result.queue.repairRequiredCount === 0) {
          setIsRepairInspectOpen(false);
        }
        if (!options?.preserveRecordedEvents) {
          setRecordedEvents([]);
        }
        cardShownAtMsRef.current = Date.now();
      } catch (error) {
        if (activeLoadRequestIdRef.current !== requestId) {
          return;
        }
        setLoadErrorFa(getLearningErrorMessageFa(error));
      } finally {
        if (activeLoadRequestIdRef.current === requestId) {
          setIsLoading(false);
        }
      }
    },
    [container, workspace.id],
  );

  useEffect(() => {
    const requestId = activeLoadRequestIdRef.current + 1;
    activeLoadRequestIdRef.current = requestId;

    let cancelled = false;
    void loadDueReviewSessionData(container, workspace.id, selectedDeckId)
      .then((result) => {
        if (cancelled || activeLoadRequestIdRef.current !== requestId) {
          return;
        }
        setDecks(result.decks);
        setQueue(result.queue);
        setSkippedCardIds(new Set());
        setDismissedRepairWarning(false);
        setIsRepairInspectOpen(false);
        setRecordedEvents([]);
        setLoadErrorFa(null);
        setSubmissionError(null);
        setPreviewEntry(null);
        setIsRevealed(false);
        cardShownAtMsRef.current = Date.now();
        setIsLoading(false);
      })
      .catch((error) => {
        if (cancelled || activeLoadRequestIdRef.current !== requestId) {
          return;
        }
        setLoadErrorFa(getLearningErrorMessageFa(error));
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [container, selectedDeckId, workspace.id]);

  const visibleCandidates = useMemo(
    () => getVisibleDueCandidates(queue, skippedCardIds),
    [queue, skippedCardIds],
  );

  const visibleRepairItems = useMemo(
    () => getVisibleRepairItems(queue, skippedCardIds),
    [queue, skippedCardIds],
  );

  const currentCandidate = visibleCandidates[0] ?? null;

  const activePreviewKey =
    isRevealed && currentCandidate !== null && queue !== null
      ? `${queue.asOfIso}:${currentCandidate.flashcard.id}:${currentCandidate.expectedSchedulingUpdatedAtIso ?? 'new'}:${currentCandidate.expectedSchedulingEpoch ?? 'no-epoch'}`
      : null;

  const activePreviewOutcome =
    activePreviewKey !== null && previewEntry?.key === activePreviewKey
      ? previewEntry.outcome
      : null;

  const isPreviewLoading =
    activePreviewKey !== null && activePreviewOutcome === null;

  useEffect(() => {
    if (
      activePreviewKey === null ||
      activePreviewOutcome !== null ||
      currentCandidate === null ||
      queue === null
    ) {
      return;
    }

    let cancelled = false;
    const expectedKey = activePreviewKey;

    void loadCandidateGradePreview(container, {
      workspaceId: workspace.id,
      flashcardId: currentCandidate.flashcard.id,
      asOfIso: queue.asOfIso,
      expectedSchedulingUpdatedAtIso:
        currentCandidate.expectedSchedulingUpdatedAtIso,
      expectedSchedulingEpoch: currentCandidate.expectedSchedulingEpoch,
    }).then((outcome) => {
      if (cancelled) {
        return;
      }
      setPreviewEntry({
        key: expectedKey,
        outcome,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    activePreviewKey,
    activePreviewOutcome,
    container,
    currentCandidate,
    queue,
    workspace.id,
  ]);

  const handleDeckChange = useCallback(
    (nextDeckId: string) => {
      if (isRecording || isSubmittingRef.current) {
        return;
      }
      setIsLoading(true);
      setSubmissionError(null);
      setPreviewEntry(null);
      setIsRevealed(false);
      if (nextDeckId.trim().length > 0) {
        setSearchParams({deckId: nextDeckId});
      } else {
        setSearchParams({});
      }
    },
    [isRecording, setSearchParams],
  );

  const handleRevealCard = useCallback(() => {
    setIsRevealed(true);
    setSubmissionError(null);
  }, []);

  const handleSkipCurrentCard = useCallback(() => {
    if (currentCandidate === null || isRecording || isSubmittingRef.current) {
      return;
    }
    const flashcardId = currentCandidate.flashcard.id;
    setSkippedCardIds((prev) => {
      const next = new Set(prev);
      next.add(flashcardId);
      return next;
    });
    setIsRevealed(false);
    setSubmissionError(null);
    setPreviewEntry(null);
    cardShownAtMsRef.current = Date.now();
  }, [currentCandidate, isRecording]);

  const handleRetryPreview = useCallback(() => {
    setPreviewEntry(null);
  }, []);

  const handleAutoRecoverRepairItem = useCallback(
    async (item: RepairRequiredReviewItemDto) => {
      if (activeRepairFlashcardId !== null || isRecording) {
        return;
      }
      setActiveRepairFlashcardId(item.flashcardId);
      setRepairActionErrorFa(null);
      setRepairActionSuccessFa(null);

      try {
        const recovered =
          await container.reviewUseCase.recoverFlashcardScheduling({
            workspaceId: workspace.id,
            flashcardId: item.flashcardId,
          });
        setRepairActionSuccessFa(
          `کارت «${item.persianMeaning}» از روی سوابق دوره ${toPersianDigits(recovered.targetEpoch)} با موفقیت بازیابی شد.`,
        );
        await loadSession(selectedDeckId, {
          preserveRecordedEvents: true,
          preserveInspectState: true,
        });
      } catch (error) {
        setRepairActionErrorFa(getLearningErrorMessageFa(error));
      } finally {
        setActiveRepairFlashcardId(null);
      }
    },
    [
      activeRepairFlashcardId,
      container.reviewUseCase,
      isRecording,
      loadSession,
      selectedDeckId,
      workspace.id,
    ],
  );

  const handleResetCorruptRepairItem = useCallback(
    async (item: RepairRequiredReviewItemDto) => {
      if (activeRepairFlashcardId !== null || isRecording) {
        return;
      }
      setActiveRepairFlashcardId(item.flashcardId);
      setRepairActionErrorFa(null);
      setRepairActionSuccessFa(null);

      try {
        const resetResult =
          await container.reviewUseCase.resetFlashcardScheduling({
            workspaceId: workspace.id,
            flashcardId: item.flashcardId,
            reason: 'corruption-repair-reset',
            confirmed: true,
            allowCorruptHistoryReset: true,
            diagnosticCode: item.diagnostic.code,
            expectedSchedulingUpdatedAtIso: item.schedulingUpdatedAtIso,
            expectedSchedulingEpoch: item.schedulingEpoch ?? null,
          });
        setRepairActionSuccessFa(
          `زمان‌بندی کارت «${item.persianMeaning}» با حفظ تاریخچه به دوره ${toPersianDigits(resetResult.newEpoch)} بازنشانی شد.`,
        );
        await loadSession(selectedDeckId, {
          preserveRecordedEvents: true,
          preserveInspectState: true,
        });
      } catch (error) {
        setRepairActionErrorFa(getLearningErrorMessageFa(error));
      } finally {
        setActiveRepairFlashcardId(null);
      }
    },
    [
      activeRepairFlashcardId,
      container.reviewUseCase,
      isRecording,
      loadSession,
      selectedDeckId,
      workspace.id,
    ],
  );

  const handleRecordGrade = useCallback(
    async (grade: ReviewGrade) => {
      if (
        currentCandidate === null ||
        !isRevealed ||
        activePreviewOutcome?.status !== 'ready' ||
        submissionError !== null ||
        isRecording ||
        isSubmittingRef.current
      ) {
        return;
      }

      setIsRecording(true);
      setSubmissionError(null);

      const elapsedMs =
        cardShownAtMsRef.current !== null
          ? Math.max(0, Date.now() - cardShownAtMsRef.current)
          : 0;

      try {
        const outcome = await submitDueReviewWithLock(
          container,
          isSubmittingRef,
          {
            workspaceId: workspace.id,
            flashcardId: currentCandidate.flashcard.id,
            grade,
            durationMs: elapsedMs,
            expectedSchedulingUpdatedAtIso:
              currentCandidate.expectedSchedulingUpdatedAtIso,
            expectedSchedulingEpoch: currentCandidate.expectedSchedulingEpoch,
          },
        );

        if (outcome.status === 'locked-ignored') {
          return;
        }

        if (outcome.status === 'recorded') {
          const reviewedId = currentCandidate.flashcard.id;
          setRecordedEvents((prev) => [
            ...prev,
            {flashcardId: reviewedId, grade},
          ]);
          setQueue((prevQueue) =>
            prevQueue !== null
              ? removeReviewedCardFromQueue(
                  prevQueue,
                  reviewedId,
                  outcome.reviewLog.afterSnapshot.dueAtIso,
                )
              : null,
          );
          setIsRevealed(false);
          setPreviewEntry(null);
          setSubmissionError(null);
          cardShownAtMsRef.current = Date.now();
          return;
        }

        if (outcome.status === 'concurrent-conflict') {
          setSubmissionError({
            kind: 'conflict',
            messageFa: outcome.messageFa,
            diagnostic: null,
          });
          return;
        }

        if (outcome.status === 'repair-required') {
          setSubmissionError({
            kind: 'repair-required',
            messageFa: outcome.messageFa,
            diagnostic: outcome.diagnostic,
          });
          return;
        }

        setSubmissionError({
          kind: 'error',
          messageFa: outcome.messageFa,
          diagnostic: null,
        });
      } finally {
        setIsRecording(false);
      }
    },
    [
      activePreviewOutcome,
      container,
      currentCandidate,
      isRecording,
      isRevealed,
      submissionError,
      workspace.id,
    ],
  );

  const isBlockedByPreviewOrSubmission =
    submissionError !== null ||
    activePreviewOutcome?.status === 'repair-required' ||
    activePreviewOutcome?.status === 'conflict';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const grade = resolveReviewKeyboardShortcut(
        {
          key: event.key,
          repeat: event.repeat,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          target:
            event.target !== null && typeof event.target === 'object'
              ? {
                  tagName:
                    'tagName' in event.target &&
                    typeof event.target.tagName === 'string'
                      ? event.target.tagName
                      : undefined,
                  isContentEditable:
                    'isContentEditable' in event.target &&
                    typeof event.target.isContentEditable === 'boolean'
                      ? event.target.isContentEditable
                      : undefined,
                }
              : null,
        },
        {
          isRevealed,
          previewReady: activePreviewOutcome?.status === 'ready',
          isSubmitting: isRecording || isSubmittingRef.current,
          hasOpenModal: isRepairInspectOpen,
          isBlockedForRepairOrConflict: isBlockedByPreviewOrSubmission,
        },
      );

      if (grade === null) {
        return;
      }

      event.preventDefault();
      void handleRecordGrade(grade);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    activePreviewOutcome,
    handleRecordGrade,
    isBlockedByPreviewOrSubmission,
    isRecording,
    isRepairInspectOpen,
    isRevealed,
  ]);

  const gradeSummary = useMemo(() => {
    const counts: Record<ReviewGrade, number> = {
      again: 0,
      hard: 0,
      good: 0,
      easy: 0,
    };
    for (const item of recordedEvents) {
      counts[item.grade] += 1;
    }
    return counts;
  }, [recordedEvents]);

  const totalSessionCards = recordedEvents.length + visibleCandidates.length;
  const currentCardPosition = recordedEvents.length + 1;
  const progressPercentage =
    totalSessionCards === 0
      ? 0
      : visibleCandidates.length === 0
        ? 100
        : Math.round(
            ((recordedEvents.length + (isRevealed ? 0.5 : 0)) /
              totalSessionCards) *
              100,
          );

  const effectiveState =
    currentCandidate !== null
      ? getEffectiveCandidateState(currentCandidate)
      : null;

  return (
    <div className="flex flex-col gap-5">
      <Card tone="ivory" className="p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-deep-brown">
              مرور و تمرین کارت‌ها
            </h1>
            <p className="text-xs text-ink-secondary">
              صف مرور هوشمند مبتنی بر الگوریتم <LtrText mono>FSRS-6</LtrText> —
              انتخاب کارت‌های سررسیدشده و محاسبه پویای بازه مرور بعدی.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <select
              aria-label="انتخاب دسته برای مرور"
              value={selectedDeckId}
              disabled={isLoading || isRecording}
              onChange={(e) => handleDeckChange(e.target.value)}
              className="min-h-[44px] rounded-xl bg-ivory border border-warm-border px-3 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
            >
              <option value="">همه دسته‌های فعال</option>
              {decks.map((summary) => (
                <option key={summary.deck.id} value={summary.deck.id}>
                  {summary.deck.title} (
                  {toPersianDigits(summary.activeFlashcardCount)} کارت)
                </option>
              ))}
            </select>

            <Button
              variant="secondary"
              size="md"
              disabled={isLoading || isRecording}
              onClick={() =>
                void loadSession(selectedDeckId, {preserveRecordedEvents: true})
              }
            >
              <MaterialIcon name="refresh" className="text-[18px]" />
              <span>بارگذاری مجدد صف</span>
            </Button>
          </div>
        </div>
      </Card>

      {loadErrorFa && (
        <StateNotice
          tone="error"
          title="خطا در آماده‌سازی صف مرور"
          message={loadErrorFa}
        />
      )}

      {!dismissedRepairWarning && visibleRepairItems.length > 0 && (
        <RepairQueueNotice
          items={visibleRepairItems}
          isInspectOpen={isRepairInspectOpen}
          isRefreshing={isLoading || isRecording}
          onOpenInspect={() => {
            setRepairActionErrorFa(null);
            setIsRepairInspectOpen(true);
          }}
          onCloseInspect={() => setIsRepairInspectOpen(false)}
          onDismissForSession={() => {
            setDismissedRepairWarning(true);
            setIsRepairInspectOpen(false);
          }}
          onRefreshQueue={() =>
            void loadSession(selectedDeckId, {preserveRecordedEvents: true})
          }
          activeRepairFlashcardId={activeRepairFlashcardId}
          repairActionErrorFa={repairActionErrorFa}
          repairActionSuccessFa={repairActionSuccessFa}
          onAutoRecoverItem={(item) => void handleAutoRecoverRepairItem(item)}
          onResetCorruptItem={(item) => void handleResetCorruptRepairItem(item)}
        />
      )}

      {isLoading ? (
        <Card tone="ivory" className="p-6">
          <StateNotice
            tone="info"
            title="در حال آماده‌سازی صف مرور"
            message="در حال بررسی سررسید کارت‌ها و وضعیت زمان‌بندی فضای کار..."
          />
        </Card>
      ) : visibleCandidates.length === 0 ? (
        <Card tone="ivory" className="p-6 space-y-5">
          {recordedEvents.length > 0 && (
            <div className="space-y-4 pb-4 border-b border-warm-border">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-success-surface text-success-ink flex items-center justify-center shrink-0">
                  <MaterialIcon
                    name="task_alt"
                    filled
                    className="text-[24px]"
                  />
                </div>
                <div className="space-y-1">
                  <h2 className="text-lg font-bold text-deep-brown">
                    کارت‌های سررسیدشده فعلی به پایان رسیدند
                  </h2>
                  <p className="text-xs sm:text-sm text-ink-variant leading-relaxed">
                    در این نشست {toPersianDigits(recordedEvents.length)} مرور
                    به‌صورت اتمیک با زمان‌بندی{' '}
                    <LtrText mono>FSRS-6</LtrText> ثبت شد.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                {REVIEW_GRADE_OPTIONS.map((opt) => (
                  <div
                    key={opt.grade}
                    className="rounded-xl bg-surface-low border border-warm-border p-3"
                  >
                    <p className="text-ink-secondary">{opt.labelFa}</p>
                    <p className="text-base font-bold text-deep-brown mt-1">
                      {toPersianDigits(gradeSummary[opt.grade])}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(queue?.upcomingCount ?? 0) > 0 && queue?.nextDueAtIso ? (
            <StateNotice
              tone="info"
              title="در حال حاضر کارت سررسیدشده‌ای برای مرور نیست"
              message={`${toPersianDigits(queue.upcomingCount)} کارت در نوبت‌های آینده قرار دارند و مطالعه زودتر از موعد فعال نیست. نزدیک‌ترین زمان سررسید بعدی: ${formatLocalDateTimeFa(queue.nextDueAtIso)}.`}
            />
          ) : (
            <StateNotice
              tone="info"
              title="کارت سررسیدشده‌ای در این صف وجود ندارد"
              message={
                recordedEvents.length > 0
                  ? 'همه کارت‌های سررسیدشده این مجموعه مرور شدند و کارت دیگری در انتظار موعد نیست.'
                  : 'در مجموعه انتخاب‌شده کارت سررسیدشده‌ای یافت نشد. می‌توانید از بخش فلش‌کارت‌ها کارت جدید بسازید یا دسته دیگری انتخاب کنید.'
              }
            />
          )}

          {skippedCardIds.size > 0 && (
            <p className="text-xs text-ink-secondary leading-relaxed">
              {toPersianDigits(skippedCardIds.size)} کارت در این نشست به‌صورت
              موقت رد شده است. با بارگذاری مجدد صف دوباره بررسی خواهند شد.
            </p>
          )}

          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="primary"
              size="md"
              disabled={isLoading}
              onClick={() => void loadSession(selectedDeckId)}
            >
              <MaterialIcon name="refresh" className="text-[18px]" />
              <span>بررسی و بارگذاری مجدد صف</span>
            </Button>
            <Link
              to={APP_ROUTES.FLASHCARDS}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-sm font-semibold transition-colors"
            >
              <MaterialIcon name="style" className="text-[18px]" />
              <span>رفتن به فلش‌کارت‌ها</span>
            </Link>
            <Link
              to={APP_ROUTES.DECKS}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-sm font-semibold transition-colors"
            >
              <span>مدیریت دسته‌ها</span>
            </Link>
          </div>
        </Card>
      ) : (
        currentCandidate &&
        effectiveState !== null && (
          <div className="space-y-4">
            {/* Session Progress */}
            <Card tone="cream" className="p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-variant tabular-nums">
                <span>
                  کارت {toPersianDigits(currentCardPosition)} از{' '}
                  {toPersianDigits(totalSessionCards)}
                  <span aria-hidden="true"> · </span>
                  باقیمانده در صف: {toPersianDigits(visibleCandidates.length)}
                </span>
                <span>
                  ثبت‌شده در این نشست: {toPersianDigits(recordedEvents.length)}
                  {(queue?.upcomingCount ?? 0) > 0 && (
                    <>
                      <span aria-hidden="true"> · </span>
                      در صف آینده: {toPersianDigits(queue?.upcomingCount ?? 0)}
                    </>
                  )}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-surface-high overflow-hidden">
                <div
                  className="h-full bg-primary-brown transition-all"
                  style={{width: `${progressPercentage}%`}}
                />
              </div>
            </Card>

            {/* Study Card */}
            <Card tone="ivory" className="p-5 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
                <span>
                  دسته: {currentCandidate.deck.title}
                  <span aria-hidden="true"> · </span>
                  <span>
                    {CATEGORY_LABELS_FA[currentCandidate.vocabularyItem.category]}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <LtrText>
                    {currentCandidate.vocabularyItem.partOfSpeech}
                  </LtrText>
                </span>
                <span className="tabular-nums">
                  <span>وضعیت: {getFsrsStateLabelFa(effectiveState)}</span>
                  <span aria-hidden="true"> · </span>
                  <LtrText>{currentCandidate.vocabularyItem.cefrLevel}</LtrText>
                  <span aria-hidden="true"> · </span>
                  <span>
                    سوابق مرور:{' '}
                    {toPersianDigits(currentCandidate.reviewLogCount)}
                  </span>
                </span>
              </div>

              {/* Front Side */}
              <div className="py-4 text-center space-y-3 border-y border-warm-border">
                <LtrText
                  as="p"
                  className="text-3xl sm:text-4xl font-bold text-deep-brown tracking-tight"
                >
                  {currentCandidate.lexicalForm.writtenForm}
                </LtrText>

                {currentCandidate.lexicalForm.ipa && (
                  <div>
                    <LtrText mono className="text-sm text-ink-secondary">
                      {currentCandidate.lexicalForm.ipa}
                    </LtrText>
                  </div>
                )}

                {currentCandidate.primaryOccurrence && (
                  <div className="max-w-xl mx-auto rounded-xl bg-surface-low border border-warm-border p-3 text-start">
                    <LtrText as="p" className="text-sm text-deep-brown">
                      {currentCandidate.primaryOccurrence.contextSnippetEn}
                    </LtrText>
                  </div>
                )}
              </div>

              {!isRevealed ? (
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={handleRevealCard}
                  >
                    <MaterialIcon name="visibility" className="text-[20px]" />
                    <span>نمایش پاسخ</span>
                  </Button>

                  <Button
                    variant="ghost"
                    size="md"
                    disabled={isRecording}
                    onClick={handleSkipCurrentCard}
                  >
                    <span>رد شدن موقت در این نشست</span>
                    <MaterialIcon name="arrow_back" className="text-[18px]" />
                  </Button>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Revealed Answer */}
                  <div className="rounded-2xl bg-surface-low border border-warm-border p-4 sm:p-5 space-y-3">
                    <div className="space-y-1">
                      <p className="text-xs text-ink-secondary">
                        معنی فارسی (معنای{' '}
                        {toPersianDigits(
                          currentCandidate.vocabularyItem.senseIndex,
                        )}
                        )
                      </p>
                      <p className="text-xl font-bold text-deep-brown">
                        {currentCandidate.vocabularyItem.persianMeaning}
                      </p>
                    </div>

                    {currentCandidate.vocabularyItem.usageNoteFa && (
                      <p className="text-xs sm:text-sm text-ink-variant leading-relaxed">
                        {currentCandidate.vocabularyItem.usageNoteFa}
                      </p>
                    )}

                    {currentCandidate.primaryOccurrence?.contextTranslationFa && (
                      <p className="text-xs sm:text-sm text-ink-primary pt-2 border-t border-warm-border">
                        {currentCandidate.primaryOccurrence.contextTranslationFa}
                      </p>
                    )}

                    <p className="text-[11px] text-ink-secondary pt-1 tabular-nums">
                      وضعیت زمان‌بندی: {getFsrsStateLabelFa(effectiveState)}
                      <span aria-hidden="true"> · </span>
                      تکرارها:{' '}
                      {toPersianDigits(
                        currentCandidate.schedulingState?.snapshot.reps ?? 0,
                      )}
                      {currentCandidate.schedulingState !== null && (
                        <>
                          <span aria-hidden="true"> · </span>
                          لغزش‌ها:{' '}
                          {toPersianDigits(
                            currentCandidate.schedulingState.snapshot.lapses,
                          )}
                        </>
                      )}
                    </p>
                  </div>

                  {/* Preview Clock-Skew Notice (non-blocking) */}
                  {activePreviewOutcome?.status === 'ready' &&
                    activePreviewOutcome.result.clockSkewDetected && (
                      <div role="status">
                        <StateNotice
                          tone="warning"
                          title="اختلاف ساعت دستگاه شناسایی شد"
                          message="زمان ساعت سیستم عقب‌تر از آخرین مرور ثبت‌شده بود؛ پیش‌نمایش بازه‌ها بر پایه آخرین زمان معتبر محاسبه شده است."
                        />
                      </div>
                    )}

                  {/* Preview Repair / Conflict / Error Notices */}
                  {activePreviewOutcome?.status === 'repair-required' && (
                    <div className="space-y-3">
                      <StateNotice
                        tone="error"
                        title="نیاز به بررسی سابقه زمان‌بندی این کارت"
                        message={
                          activePreviewOutcome.diagnostic !== null
                            ? `${activePreviewOutcome.messageFa} (${formatReplayDiagnosticFa(activePreviewOutcome.diagnostic)})`
                            : activePreviewOutcome.messageFa
                        }
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={handleSkipCurrentCard}
                        >
                          <span>رد کردن موقت این کارت</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void loadSession(selectedDeckId, {
                              preserveRecordedEvents: true,
                            })
                          }
                        >
                          <MaterialIcon name="refresh" className="text-[16px]" />
                          <span>بارگذاری مجدد صف</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {activePreviewOutcome?.status === 'conflict' && (
                    <div className="space-y-3">
                      <StateNotice
                        tone="warning"
                        title="تغییر هم‌زمان وضعیت کارت"
                        message={activePreviewOutcome.messageFa}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void loadSession(selectedDeckId, {
                            preserveRecordedEvents: true,
                          })
                        }
                      >
                        <MaterialIcon name="refresh" className="text-[16px]" />
                        <span>بارگذاری مجدد صف</span>
                      </Button>
                    </div>
                  )}

                  {activePreviewOutcome?.status === 'error' && (
                    <div className="space-y-3">
                      <StateNotice
                        tone="error"
                        title="خطا در محاسبه پیش‌نمایش زمان‌بندی"
                        message={activePreviewOutcome.messageFa}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={handleRetryPreview}
                        >
                          <span>تلاش مجدد پیش‌نمایش</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            void loadSession(selectedDeckId, {
                              preserveRecordedEvents: true,
                            })
                          }
                        >
                          <span>بارگذاری مجدد صف</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Submission Conflict / Repair / Generic Error */}
                  {submissionError !== null && (
                    <div className="space-y-3">
                      <StateNotice
                        tone={
                          submissionError.kind === 'conflict'
                            ? 'warning'
                            : 'error'
                        }
                        title={
                          submissionError.kind === 'conflict'
                            ? 'تداخل هم‌زمان در ثبت مرور'
                            : submissionError.kind === 'repair-required'
                              ? 'توقف زمان‌بندی — نیازمند بررسی سابقه'
                              : 'خطا در ثبت نتیجه مرور'
                        }
                        message={
                          submissionError.diagnostic !== null
                            ? `${submissionError.messageFa} (${formatReplayDiagnosticFa(submissionError.diagnostic)})`
                            : submissionError.messageFa
                        }
                      />
                      <div className="flex flex-wrap gap-2">
                        {submissionError.kind === 'repair-required' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={handleSkipCurrentCard}
                          >
                            <span>رد کردن موقت این کارت</span>
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            void loadSession(selectedDeckId, {
                              preserveRecordedEvents: true,
                            })
                          }
                        >
                          <MaterialIcon name="refresh" className="text-[16px]" />
                          <span>بارگذاری مجدد صف</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Review Grade Buttons */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-ink-variant">
                        نمره یادآوری را انتخاب کنید تا کارت بعدی نمایش داده شود:
                      </p>
                      {activePreviewOutcome?.status === 'ready' && (
                        <p className="text-[11px] text-ink-secondary">
                          میانبر صفحه‌کلید: کلیدهای {toPersianDigits('1')} تا{' '}
                          {toPersianDigits('4')}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {REVIEW_GRADE_SHORTCUTS.map((opt) => {
                        const intervalText =
                          activePreviewOutcome?.status === 'ready'
                            ? formatFsrsIntervalFa(
                                activePreviewOutcome.result.previews[opt.grade]
                                  .interval,
                              )
                            : isPreviewLoading
                              ? 'در حال محاسبه...'
                              : 'غیرفعال';
                        const isGradeDisabled =
                          isRecording ||
                          isPreviewLoading ||
                          activePreviewOutcome?.status !== 'ready' ||
                          submissionError !== null;

                        return (
                          <Button
                            key={opt.grade}
                            variant={
                              opt.grade === 'good' ? 'primary' : 'secondary'
                            }
                            size="md"
                            disabled={isGradeDisabled}
                            aria-label={`${opt.labelFa} — بازه بعدی: ${intervalText} — کلید ${opt.keyLabelFa}`}
                            onClick={() => void handleRecordGrade(opt.grade)}
                            className="flex-col items-center gap-1 py-3 min-h-[68px]"
                          >
                            <span className="text-sm font-bold">
                              {opt.labelFa}
                            </span>
                            <span className="text-xs font-medium opacity-90 tabular-nums">
                              {intervalText}
                            </span>
                            <span className="text-[10px] font-normal opacity-75 tabular-nums">
                              کلید {opt.keyLabelFa}
                            </span>
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>
        )
      )}
    </div>
  );
}

export function ReviewPage() {
  return (
    <WorkspaceSessionGate>
      {(workspace) => <ReviewWorkspace workspace={workspace} />}
    </WorkspaceSessionGate>
  );
}
