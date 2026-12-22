import type {
  CefrLevel,
  Deck,
  FsrsCardState,
  ReviewGrade,
  VocabularyCategory,
} from '../../domain';

export interface LoadWorkspaceOverviewInputDto {
  readonly workspaceId: string;
  readonly asOfIso?: string;
  readonly dailyGoalTarget?: number;
}

export interface DailyReviewActivityDto {
  readonly dateKey: string;
  readonly shortDateLabelFa: string;
  readonly reviewCount: number;
  readonly passedCount: number;
  readonly againCount: number;
}

export interface DeckAnalyticsSummaryDto {
  readonly deck: Deck;
  readonly activeFlashcardCount: number;
  readonly dueCount: number;
  readonly upcomingCount: number;
  readonly reviewCountTotal: number;
}

export interface WorkspaceOverviewDto {
  readonly workspaceId: string;
  readonly asOfIso: string;
  readonly vocabulary: {
    readonly activeCount: number;
    readonly archivedCount: number;
    readonly uniqueActiveLexicalFormCount: number;
    readonly cefrDistribution: Readonly<Record<CefrLevel, number>>;
    readonly categoryDistribution: Readonly<Record<VocabularyCategory, number>>;
  };
  readonly decks: {
    readonly activeCount: number;
    readonly archivedCount: number;
    readonly summaries: readonly DeckAnalyticsSummaryDto[];
  };
  readonly flashcards: {
    readonly activeCount: number;
    readonly archivedCount: number;
    readonly studyEligibleCount: number;
    readonly dueCount: number;
    readonly overdueReviewCount: number;
    readonly dueByTier: {
      readonly newCount: number;
      readonly learningCount: number;
      readonly reviewCount: number;
    };
    readonly upcomingCount: number;
    readonly nextDueAtIso: string | null;
    readonly repairRequiredCount: number;
    readonly stateDistribution: Readonly<Record<FsrsCardState, number>>;
  };
  readonly reviews: {
    readonly totalReviews: number;
    readonly todayReviews: number;
    readonly dailyGoalTarget: number;
    readonly dailyGoalProgressPct: number;
    readonly currentStreakDays: number;
    readonly retentionRatePct: number | null;
    readonly gradeDistribution: Readonly<Record<ReviewGrade, number>>;
    readonly last14Days: readonly DailyReviewActivityDto[];
  };
  readonly media: {
    readonly activeMediaCount: number;
    readonly archivedMediaCount: number;
    readonly activeTranscriptCount: number;
    readonly totalTranscriptCount: number;
  };
}
