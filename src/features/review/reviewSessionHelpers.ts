import {
  getLearningErrorMessageFa,
  LearningWorkflowError,
  type DeckSummaryDto,
  type DueReviewCandidateDto,
  type DueReviewQueueDto,
  type PreviewReviewGradesResultDto,
  type RepairRequiredReviewItemDto,
} from '../../application';
import type {ApplicationContainer} from '../../application/services/ApplicationContainer';
import type {
  Fsrs6IntervalMetadata,
  Fsrs6ReplayDiagnostic,
  Fsrs6ReplayDiagnosticCode,
  FsrsCardState,
  ReviewGrade,
  ReviewLog,
} from '../../domain';
import {toPersianDigits} from '../../shared';

export const FSRS_STATE_LABELS_FA: Readonly<Record<FsrsCardState, string>> = {
  new: 'جدید',
  learning: 'در حال یادگیری',
  review: 'مرور',
  relearning: 'یادگیری مجدد',
};

export const REVIEW_GRADE_SHORTCUTS: ReadonlyArray<{
  readonly grade: ReviewGrade;
  readonly key: '1' | '2' | '3' | '4';
  readonly keyLabelFa: string;
  readonly labelFa: string;
}> = [
  {grade: 'again', key: '1', keyLabelFa: '۱', labelFa: 'دوباره'},
  {grade: 'hard', key: '2', keyLabelFa: '۲', labelFa: 'سخت'},
  {grade: 'good', key: '3', keyLabelFa: '۳', labelFa: 'خوب'},
  {grade: 'easy', key: '4', keyLabelFa: '۴', labelFa: 'آسان'},
];

export const KEY_TO_REVIEW_GRADE: Readonly<Record<string, ReviewGrade>> = {
  '1': 'again',
  '۱': 'again',
  '2': 'hard',
  '۲': 'hard',
  '3': 'good',
  '۳': 'good',
  '4': 'easy',
  '۴': 'easy',
};

export function getEffectiveCandidateState(
  candidate: DueReviewCandidateDto,
): FsrsCardState {
  return candidate.schedulingState?.snapshot.state ?? candidate.effectiveState;
}

export function getFsrsStateLabelFa(state: FsrsCardState): string {
  return FSRS_STATE_LABELS_FA[state];
}

/**
 * Formats an FSRS-6 preview interval duration cleanly in Persian without ever
 * misrepresenting a duration as a calendar date.
 */
export function formatFsrsIntervalFa(interval: Fsrs6IntervalMetadata): string {
  if (interval.unit === 'minutes') {
    if (interval.totalMinutes <= 0) {
      return 'کمتر از ۱ دقیقه';
    }
    if (interval.totalMinutes < 60) {
      return `${toPersianDigits(interval.totalMinutes)} دقیقه`;
    }
    const totalHours = Math.floor(interval.totalMinutes / 60);
    const remainingMinutes = interval.totalMinutes % 60;
    if (remainingMinutes === 0 || totalHours >= 4) {
      return `${toPersianDigits(totalHours)} ساعت`;
    }
    return `${toPersianDigits(totalHours)} ساعت و ${toPersianDigits(remainingMinutes)} دقیقه`;
  }

  const days = Math.max(0, Math.round(interval.totalDays));
  if (days < 30) {
    return `${toPersianDigits(days)} روز`;
  }
  if (days < 365) {
    const months = Number((days / 30).toFixed(1));
    const formatted = Number.isInteger(months)
      ? String(months)
      : String(months).replace('.', '٫');
    return `${toPersianDigits(formatted)} ماه`;
  }
  const years = Number((days / 365).toFixed(1));
  const formatted = Number.isInteger(years)
    ? String(years)
    : String(years).replace('.', '٫');
  return `${toPersianDigits(formatted)} سال`;
}

export function formatLocalDateTimeFa(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return toPersianDigits(iso);
  }
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ms));
  } catch {
    return toPersianDigits(new Date(ms).toISOString());
  }
}

const DIAGNOSTIC_TITLE_FA: Readonly<Record<Fsrs6ReplayDiagnosticCode, string>> = {
  EPOCH_CONSISTENCY_VIOLATION: 'دوره زمان‌بندی کارت با سابقه بازنشانی هم‌خوانی ندارد',
  RESET_BASELINE_DIVERGENCE: 'وضعیت فعلی کارت با نقطه مبنای بازنشانی هم‌خوانی ندارد',
  MISSING_PERSISTED_STATE: 'وضعیت زمان‌بندی کارت ذخیره نشده است',
  MISSING_LOGS: 'سابقه مرور برای ادامه مرحله یادگیری ناقص است',
  AMBIGUOUS_ORDERING: 'ترتیب زمانی سوابق مرور مبهم است',
  NON_CHAINED_HISTORY: 'زنجیره سوابق مرور با یکدیگر هم‌خوانی ندارد',
  TRANSITION_DIVERGENCE: 'یکی از انتقال‌های ثبت‌شده با محاسبه زمان‌بندی ناسازگار است',
  FINAL_STATE_DIVERGENCE: 'وضعیت فعلی کارت با سابقه مرور هم‌خوانی ندارد',
};

export function formatReplayDiagnosticFa(
  diagnostic: Fsrs6ReplayDiagnostic,
): string {
  const summary = DIAGNOSTIC_TITLE_FA[diagnostic.code];
  const details: string[] = [];
  if (diagnostic.stepIndex !== undefined) {
    details.push(`گام ${toPersianDigits(diagnostic.stepIndex + 1)}`);
  }
  if (diagnostic.field !== undefined && diagnostic.field.trim().length > 0) {
    details.push(`فیلد: ${diagnostic.field}`);
  }
  return details.length > 0
    ? `${summary} (${details.join(' · ')})`
    : summary;
}

export type CandidatePreviewLoadOutcome =
  | {
      readonly status: 'ready';
      readonly result: PreviewReviewGradesResultDto;
    }
  | {
      readonly status: 'repair-required';
      readonly messageFa: string;
      readonly diagnostic: Fsrs6ReplayDiagnostic | null;
    }
  | {
      readonly status: 'conflict';
      readonly messageFa: string;
    }
  | {
      readonly status: 'error';
      readonly messageFa: string;
    };

export type ReviewSubmitOutcome =
  | {readonly status: 'locked-ignored'}
  | {readonly status: 'recorded'; readonly reviewLog: ReviewLog}
  | {readonly status: 'concurrent-conflict'; readonly messageFa: string}
  | {
      readonly status: 'repair-required';
      readonly messageFa: string;
      readonly diagnostic: Fsrs6ReplayDiagnostic | null;
    }
  | {readonly status: 'error'; readonly messageFa: string};

export async function loadDueReviewSessionData(
  container: Pick<ApplicationContainer, 'deckUseCase' | 'reviewUseCase'>,
  workspaceId: string,
  deckId?: string,
): Promise<{
  readonly decks: readonly DeckSummaryDto[];
  readonly queue: DueReviewQueueDto;
}> {
  const trimmedDeckId = deckId?.trim();
  const [deckList, queue] = await Promise.all([
    container.deckUseCase.listWorkspaceDecks(workspaceId),
    container.reviewUseCase.loadDueReviewQueue(
      workspaceId,
      trimmedDeckId && trimmedDeckId.length > 0 ? trimmedDeckId : undefined,
    ),
  ]);

  return {
    decks: deckList.filter((d) => !d.deck.archive.isArchived),
    queue,
  };
}

export async function loadCandidateGradePreview(
  container: Pick<ApplicationContainer, 'reviewUseCase'>,
  input: {
    readonly workspaceId: string;
    readonly flashcardId: string;
    readonly asOfIso: string;
    readonly expectedSchedulingUpdatedAtIso: string | null;
    readonly expectedSchedulingEpoch?: number | null;
  },
): Promise<CandidatePreviewLoadOutcome> {
  try {
    const result = await container.reviewUseCase.previewReviewGrades({
      workspaceId: input.workspaceId,
      flashcardId: input.flashcardId,
      asOfIso: input.asOfIso,
      expectedSchedulingUpdatedAtIso: input.expectedSchedulingUpdatedAtIso,
      expectedSchedulingEpoch: input.expectedSchedulingEpoch,
    });
    return {
      status: 'ready',
      result,
    };
  } catch (error) {
    if (error instanceof LearningWorkflowError) {
      if (error.code === 'SCHEDULING_REPAIR_REQUIRED') {
        return {
          status: 'repair-required',
          messageFa: error.messageFa,
          diagnostic: error.repairDiagnostic,
        };
      }
      if (error.code === 'CONCURRENT_REVIEW_CONFLICT') {
        return {
          status: 'conflict',
          messageFa: error.messageFa,
        };
      }
      return {
        status: 'error',
        messageFa: error.messageFa,
      };
    }
    return {
      status: 'error',
      messageFa: getLearningErrorMessageFa(error),
    };
  }
}

export async function submitDueReviewWithLock(
  container: Pick<ApplicationContainer, 'reviewUseCase'>,
  lockRef: {current: boolean},
  input: {
    readonly workspaceId: string;
    readonly flashcardId: string;
    readonly grade: ReviewGrade;
    readonly durationMs: number | null;
    readonly expectedSchedulingUpdatedAtIso: string | null;
    readonly expectedSchedulingEpoch?: number | null;
  },
): Promise<ReviewSubmitOutcome> {
  if (lockRef.current) {
    return {status: 'locked-ignored'};
  }
  lockRef.current = true;
  try {
    const reviewLog = await container.reviewUseCase.recordReviewResult({
      workspaceId: input.workspaceId,
      flashcardId: input.flashcardId,
      grade: input.grade,
      durationMs: input.durationMs,
      expectedSchedulingUpdatedAtIso: input.expectedSchedulingUpdatedAtIso,
      expectedSchedulingEpoch: input.expectedSchedulingEpoch,
    });
    return {
      status: 'recorded',
      reviewLog,
    };
  } catch (error) {
    if (error instanceof LearningWorkflowError) {
      if (error.code === 'CONCURRENT_REVIEW_CONFLICT') {
        return {
          status: 'concurrent-conflict',
          messageFa: error.messageFa,
        };
      }
      if (error.code === 'SCHEDULING_REPAIR_REQUIRED') {
        return {
          status: 'repair-required',
          messageFa: error.messageFa,
          diagnostic: error.repairDiagnostic,
        };
      }
      return {
        status: 'error',
        messageFa: error.messageFa,
      };
    }
    return {
      status: 'error',
      messageFa: getLearningErrorMessageFa(error),
    };
  } finally {
    lockRef.current = false;
  }
}

export function getVisibleDueCandidates(
  queue: DueReviewQueueDto | null,
  skippedFlashcardIds: ReadonlySet<string>,
): readonly DueReviewCandidateDto[] {
  if (queue === null) {
    return [];
  }
  if (skippedFlashcardIds.size === 0) {
    return queue.dueCandidates;
  }
  return queue.dueCandidates.filter(
    (candidate) => !skippedFlashcardIds.has(candidate.flashcard.id),
  );
}

export function getVisibleRepairItems(
  queue: DueReviewQueueDto | null,
  skippedFlashcardIds: ReadonlySet<string>,
): readonly RepairRequiredReviewItemDto[] {
  if (queue === null) {
    return [];
  }
  if (skippedFlashcardIds.size === 0) {
    return queue.repairRequiredItems;
  }
  return queue.repairRequiredItems.filter(
    (item) => !skippedFlashcardIds.has(item.flashcardId),
  );
}

export function removeReviewedCardFromQueue(
  queue: DueReviewQueueDto,
  reviewedFlashcardId: string,
  scheduledDueAtIso?: string | null,
): DueReviewQueueDto {
  const remainingDueCandidates = queue.dueCandidates.filter(
    (candidate) => candidate.flashcard.id !== reviewedFlashcardId,
  );
  const removedFromDue =
    remainingDueCandidates.length < queue.dueCandidates.length;

  let upcomingCount = queue.upcomingCount;
  let nextDueAtIso = queue.nextDueAtIso;

  if (removedFromDue && scheduledDueAtIso) {
    const scheduledMs = Date.parse(scheduledDueAtIso);
    const asOfMs = Date.parse(queue.asOfIso);
    if (
      Number.isFinite(scheduledMs) &&
      Number.isFinite(asOfMs) &&
      scheduledMs > asOfMs
    ) {
      upcomingCount += 1;
      const existingNextMs =
        nextDueAtIso !== null ? Date.parse(nextDueAtIso) : Number.NaN;
      if (!Number.isFinite(existingNextMs) || scheduledMs < existingNextMs) {
        nextDueAtIso = scheduledDueAtIso;
      }
    }
  }

  return {
    ...queue,
    dueCandidates: remainingDueCandidates,
    upcomingCount,
    nextDueAtIso,
  };
}

export interface ReviewKeyboardEventLike {
  readonly key: string;
  readonly repeat?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly target: {
    readonly tagName?: string;
    readonly isContentEditable?: boolean;
  } | null;
}

export interface ReviewKeyboardGuardContext {
  readonly isRevealed: boolean;
  readonly previewReady: boolean;
  readonly isSubmitting: boolean;
  readonly hasOpenModal: boolean;
  readonly isBlockedForRepairOrConflict: boolean;
}

export function isEditableEventTarget(
  target: ReviewKeyboardEventLike['target'],
): boolean {
  if (target === null) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tagName = target.tagName?.toUpperCase();
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    tagName === 'SELECT' ||
    tagName === 'OPTION'
  );
}

export function resolveReviewKeyboardShortcut(
  event: ReviewKeyboardEventLike,
  context: ReviewKeyboardGuardContext,
): ReviewGrade | null {
  if (
    !context.isRevealed ||
    !context.previewReady ||
    context.isSubmitting ||
    context.hasOpenModal ||
    context.isBlockedForRepairOrConflict
  ) {
    return null;
  }
  if (
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isEditableEventTarget(event.target)
  ) {
    return null;
  }
  return KEY_TO_REVIEW_GRADE[event.key] ?? null;
}
