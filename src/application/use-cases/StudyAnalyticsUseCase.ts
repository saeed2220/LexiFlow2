import {
  CEFR_LEVELS,
  FSRS_CARD_STATES,
  isCardDue,
  isFlashcardActive,
  isTranscriptActive,
  normalizeFsrs6Timestamp,
  REVIEW_GRADES,
  VOCABULARY_CATEGORIES,
  type CefrLevel,
  type Deck,
  type FsrsCardState,
  type IAuthRepository,
  type IDeckRepository,
  type IFlashcardRepository,
  type IMediaSourceRepository,
  type ITranscriptRepository,
  type IVocabularyRepository,
  type ReviewGrade,
  type SchedulingState,
  type VocabularyCategory,
  type VocabularyItem,
} from '../../domain';
import type {
  DailyReviewActivityDto,
  DeckAnalyticsSummaryDto,
  LoadWorkspaceOverviewInputDto,
  WorkspaceOverviewDto,
} from '../dto/AnalyticsDto';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';
import type {ReviewUseCase} from './ReviewUseCase';

const DEFAULT_DAILY_GOAL_TARGET = 20;
const ACTIVITY_WINDOW_DAYS = 14;

export interface StudyAnalyticsUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly vocabularyRepository: IVocabularyRepository;
  readonly deckRepository: IDeckRepository;
  readonly flashcardRepository: IFlashcardRepository;
  readonly mediaSourceRepository: IMediaSourceRepository;
  readonly transcriptRepository: ITranscriptRepository;
  readonly reviewUseCase: ReviewUseCase;
}

function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addLocalDays(date: Date, deltaDays: number): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + deltaDays,
    12,
    0,
    0,
    0,
  );
}

function formatShortDateFa(date: Date): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      month: 'numeric',
      day: 'numeric',
    }).format(date);
  } catch {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
}

function createZeroCefrDistribution(): Record<CefrLevel, number> {
  const counts = {} as Record<CefrLevel, number>;
  for (const level of CEFR_LEVELS) {
    counts[level] = 0;
  }
  return counts;
}

function createZeroCategoryDistribution(): Record<VocabularyCategory, number> {
  const counts = {} as Record<VocabularyCategory, number>;
  for (const category of VOCABULARY_CATEGORIES) {
    counts[category] = 0;
  }
  return counts;
}

function createZeroStateDistribution(): Record<FsrsCardState, number> {
  const counts = {} as Record<FsrsCardState, number>;
  for (const state of FSRS_CARD_STATES) {
    counts[state] = 0;
  }
  return counts;
}

function createZeroGradeDistribution(): Record<ReviewGrade, number> {
  const counts = {} as Record<ReviewGrade, number>;
  for (const grade of REVIEW_GRADES) {
    counts[grade] = 0;
  }
  return counts;
}

/**
 * Application read-model use case providing consistent workspace totals across
 * Dashboard and Analytics views without duplicating FSRS or repository logic in UI.
 */
export class StudyAnalyticsUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly vocabularyRepository: IVocabularyRepository;
  private readonly deckRepository: IDeckRepository;
  private readonly flashcardRepository: IFlashcardRepository;
  private readonly mediaSourceRepository: IMediaSourceRepository;
  private readonly transcriptRepository: ITranscriptRepository;
  private readonly reviewUseCase: ReviewUseCase;

  public constructor(deps: StudyAnalyticsUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.vocabularyRepository = deps.vocabularyRepository;
    this.deckRepository = deps.deckRepository;
    this.flashcardRepository = deps.flashcardRepository;
    this.mediaSourceRepository = deps.mediaSourceRepository;
    this.transcriptRepository = deps.transcriptRepository;
    this.reviewUseCase = deps.reviewUseCase;
  }

  public async loadWorkspaceOverview(
    input: LoadWorkspaceOverviewInputDto,
  ): Promise<WorkspaceOverviewDto> {
    try {
      const workspaceId = input.workspaceId.trim();
      if (workspaceId.length === 0) {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          'workspaceId must be non-empty.',
          'شناسه فضای کار معتبر نیست.',
        );
      }

      const asOfIso =
        input.asOfIso !== undefined
          ? normalizeFsrs6Timestamp(input.asOfIso, 'asOfIso')
          : new Date().toISOString();

      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);

      const session = await this.authRepository.getCurrentSession();
      const resolvedDailyGoalTarget =
        typeof input.dailyGoalTarget === 'number' &&
        Number.isInteger(input.dailyGoalTarget) &&
        input.dailyGoalTarget >= 1 &&
        input.dailyGoalTarget <= 500
          ? input.dailyGoalTarget
          : (session.profile?.dailyGoalTarget ?? DEFAULT_DAILY_GOAL_TARGET);

      const [
        decks,
        vocabItems,
        flashcards,
        schedulingStates,
        reviewLogs,
        mediaSources,
        dueQueue,
      ] = await Promise.all([
        this.deckRepository.listByWorkspace(workspaceId),
        this.vocabularyRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listSchedulingStatesByWorkspace(workspaceId),
        this.flashcardRepository.listReviewLogsByWorkspace(workspaceId),
        this.mediaSourceRepository.listByWorkspace(workspaceId),
        this.reviewUseCase.loadDueReviewQueue(workspaceId, undefined, {asOfIso}),
      ]);

      const transcriptsPerMedia = await Promise.all(
        mediaSources.map((source) =>
          this.transcriptRepository.listByMediaSource(workspaceId, source.id),
        ),
      );
      const allTranscripts = transcriptsPerMedia.flat();

      // Vocabulary distributions
      const cefrDistribution = createZeroCefrDistribution();
      const categoryDistribution = createZeroCategoryDistribution();
      const activeLexicalFormIds = new Set<string>();
      let activeVocabCount = 0;

      const vocabMap = new Map<string, VocabularyItem>();
      for (const item of vocabItems) {
        vocabMap.set(item.id, item);
        if (!item.archive.isArchived) {
          activeVocabCount += 1;
          activeLexicalFormIds.add(item.lexicalFormId);
          cefrDistribution[item.cefrLevel] += 1;
          categoryDistribution[item.category] += 1;
        }
      }

      // Deck maps
      const deckMap = new Map<string, Deck>();
      const activeDecks: Deck[] = [];
      for (const deck of decks) {
        deckMap.set(deck.id, deck);
        if (!deck.archive.isArchived) {
          activeDecks.push(deck);
        }
      }

      // Scheduling map & card states
      const schedulingByFlashcardId = new Map<string, SchedulingState>();
      for (const state of schedulingStates) {
        schedulingByFlashcardId.set(state.flashcardId, state);
      }

      const stateDistribution = createZeroStateDistribution();
      let activeFlashcardCount = 0;
      let archivedFlashcardCount = 0;
      let studyEligibleCount = 0;

      const flashcardToDeckId = new Map<string, string>();
      const activeCardsByDeckId = new Map<string, number>();
      const upcomingCardsByDeckId = new Map<string, number>();

      for (const card of flashcards) {
        flashcardToDeckId.set(card.id, card.deckId);
        if (!isFlashcardActive(card)) {
          archivedFlashcardCount += 1;
          continue;
        }
        activeFlashcardCount += 1;

        const deck = deckMap.get(card.deckId);
        const vocab = vocabMap.get(card.vocabularyItemId);
        if (
          deck === undefined ||
          vocab === undefined ||
          deck.archive.isArchived ||
          vocab.archive.isArchived
        ) {
          continue;
        }

        studyEligibleCount += 1;
        activeCardsByDeckId.set(
          card.deckId,
          (activeCardsByDeckId.get(card.deckId) ?? 0) + 1,
        );

        const scheduling = schedulingByFlashcardId.get(card.id) ?? null;
        const effectiveState: FsrsCardState = scheduling?.snapshot.state ?? 'new';
        stateDistribution[effectiveState] += 1;

        if (scheduling !== null) {
          try {
            if (!isCardDue(scheduling.snapshot, asOfIso)) {
              upcomingCardsByDeckId.set(
                card.deckId,
                (upcomingCardsByDeckId.get(card.deckId) ?? 0) + 1,
              );
            }
          } catch {
            // Malformed snapshot is already surfaced via dueQueue.repairRequiredCount
          }
        }
      }

      // Align due breakdown directly with ReviewUseCase.loadDueReviewQueue
      const asOfMs = Date.parse(asOfIso);
      const dueByDeckId = new Map<string, number>();
      let overdueReviewCount = 0;
      let dueNewCount = 0;
      let dueLearningCount = 0;
      let dueReviewTierCount = 0;

      for (const candidate of dueQueue.dueCandidates) {
        dueByDeckId.set(
          candidate.deck.id,
          (dueByDeckId.get(candidate.deck.id) ?? 0) + 1,
        );
        if (candidate.queueTier === 'new') {
          dueNewCount += 1;
        } else if (candidate.queueTier === 'learning-relearning') {
          dueLearningCount += 1;
        } else {
          dueReviewTierCount += 1;
        }

        if (
          candidate.schedulingState !== null &&
          candidate.effectiveState !== 'new' &&
          Date.parse(candidate.dueAtIso) < asOfMs
        ) {
          overdueReviewCount += 1;
        }
      }

      // Review logs & streak / retention / 14-day trend
      const gradeDistribution = createZeroGradeDistribution();
      const reviewCountByDeckId = new Map<string, number>();
      const dailyBuckets = new Map<
        string,
        {total: number; passed: number; again: number}
      >();

      for (const log of reviewLogs) {
        gradeDistribution[log.grade] += 1;
        const deckId = flashcardToDeckId.get(log.flashcardId);
        if (deckId !== undefined) {
          reviewCountByDeckId.set(
            deckId,
            (reviewCountByDeckId.get(deckId) ?? 0) + 1,
          );
        }

        const logDate = new Date(log.reviewedAtIso);
        if (Number.isNaN(logDate.getTime())) {
          continue;
        }
        const dayKey = toLocalDateKey(logDate);
        const existing = dailyBuckets.get(dayKey) ?? {
          total: 0,
          passed: 0,
          again: 0,
        };
        existing.total += 1;
        if (log.grade === 'again') {
          existing.again += 1;
        } else {
          existing.passed += 1;
        }
        dailyBuckets.set(dayKey, existing);
      }

      const asOfDate = new Date(asOfMs);
      const todayKey = toLocalDateKey(asOfDate);
      const todayReviews = dailyBuckets.get(todayKey)?.total ?? 0;

      // Streak: consecutive days ending today, or ending yesterday if no review yet today
      let currentStreakDays = 0;
      let streakCursor =
        todayReviews > 0 ? asOfDate : addLocalDays(asOfDate, -1);
      while (true) {
        const key = toLocalDateKey(streakCursor);
        const count = dailyBuckets.get(key)?.total ?? 0;
        if (count <= 0) {
          break;
        }
        currentStreakDays += 1;
        streakCursor = addLocalDays(streakCursor, -1);
      }

      const last14Days: DailyReviewActivityDto[] = [];
      for (let offset = -(ACTIVITY_WINDOW_DAYS - 1); offset <= 0; offset += 1) {
        const dayDate = addLocalDays(asOfDate, offset);
        const dateKey = toLocalDateKey(dayDate);
        const bucket = dailyBuckets.get(dateKey);
        last14Days.push({
          dateKey,
          shortDateLabelFa: formatShortDateFa(dayDate),
          reviewCount: bucket?.total ?? 0,
          passedCount: bucket?.passed ?? 0,
          againCount: bucket?.again ?? 0,
        });
      }

      const totalReviews = reviewLogs.length;
      const passedReviews =
        gradeDistribution.hard +
        gradeDistribution.good +
        gradeDistribution.easy;
      const retentionRatePct =
        totalReviews > 0 ? Math.round((passedReviews / totalReviews) * 100) : null;

      const dailyGoalProgressPct = Math.min(
        100,
        Math.round((todayReviews / resolvedDailyGoalTarget) * 100),
      );

      // Deck summaries
      const deckSummaries: DeckAnalyticsSummaryDto[] = activeDecks.map((deck) => ({
        deck,
        activeFlashcardCount: activeCardsByDeckId.get(deck.id) ?? 0,
        dueCount: dueByDeckId.get(deck.id) ?? 0,
        upcomingCount: upcomingCardsByDeckId.get(deck.id) ?? 0,
        reviewCountTotal: reviewCountByDeckId.get(deck.id) ?? 0,
      }));

      // Media & Transcript stats
      const activeMediaCount = mediaSources.filter(
        (source) => !source.archive.isArchived,
      ).length;
      const archivedMediaCount = mediaSources.length - activeMediaCount;
      const activeTranscriptCount = allTranscripts.filter((t) =>
        isTranscriptActive(t),
      ).length;
      const totalTranscriptCount = allTranscripts.filter(
        (t) => !t.archive.isArchived,
      ).length;

      return {
        workspaceId,
        asOfIso,
        vocabulary: {
          activeCount: activeVocabCount,
          archivedCount: vocabItems.length - activeVocabCount,
          uniqueActiveLexicalFormCount: activeLexicalFormIds.size,
          cefrDistribution,
          categoryDistribution,
        },
        decks: {
          activeCount: activeDecks.length,
          archivedCount: decks.length - activeDecks.length,
          summaries: deckSummaries,
        },
        flashcards: {
          activeCount: activeFlashcardCount,
          archivedCount: archivedFlashcardCount,
          studyEligibleCount,
          dueCount: dueQueue.dueCandidates.length,
          overdueReviewCount,
          dueByTier: {
            newCount: dueNewCount,
            learningCount: dueLearningCount,
            reviewCount: dueReviewTierCount,
          },
          upcomingCount: dueQueue.upcomingCount,
          nextDueAtIso: dueQueue.nextDueAtIso,
          repairRequiredCount: dueQueue.repairRequiredCount,
          stateDistribution,
        },
        reviews: {
          totalReviews,
          todayReviews,
          dailyGoalTarget: resolvedDailyGoalTarget,
          dailyGoalProgressPct,
          currentStreakDays,
          retentionRatePct,
          gradeDistribution,
          last14Days,
        },
        media: {
          activeMediaCount,
          archivedMediaCount,
          activeTranscriptCount,
          totalTranscriptCount,
        },
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }
}
