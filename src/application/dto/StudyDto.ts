import {z} from 'zod';
import {
  CEFR_LEVELS,
  REVIEW_GRADES,
  SCHEDULING_RESET_REASONS,
  VOCABULARY_CATEGORIES,
  type Deck,
  type DueReviewQueuePriorityTier,
  type Flashcard,
  type Fsrs6GradePreviewMap,
  type Fsrs6ReplayDiagnostic,
  type Fsrs6ReplayRecoveryPlan,
  type FsrsCardState,
  type LexicalForm,
  type SchedulingResetEvent,
  type SchedulingState,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';

const safeNonNegativeEpochSchema = z
  .number()
  .refine((val) => Number.isSafeInteger(val) && val >= 0, {
    message: 'schedulingEpoch must be a non-negative safe integer.',
  });

export const createDeckInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500),
});

export const updateDeckInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  deckId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500),
});

export const archiveDeckInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  deckId: z.string().trim().min(1),
});

export const createVocabularyInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  writtenForm: z.string().trim().min(1).max(200),
  language: z.literal('en'),
  senseIndex: z.number().int().min(1),
  partOfSpeech: z.string().trim().min(1).max(40),
  persianMeaning: z.string().trim().min(1).max(500),
  category: z.enum(VOCABULARY_CATEGORIES),
  cefrLevel: z.enum(CEFR_LEVELS),
  usageNoteFa: z.string().trim().max(500).nullable(),
  ipa: z.string().trim().max(120).nullable().optional(),
});

export const updateVocabularyInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  vocabularyItemId: z.string().trim().min(1),
  senseIndex: z.number().int().min(1),
  partOfSpeech: z.string().trim().min(1).max(40),
  persianMeaning: z.string().trim().min(1).max(500),
  category: z.enum(VOCABULARY_CATEGORIES),
  cefrLevel: z.enum(CEFR_LEVELS),
  usageNoteFa: z.string().trim().max(500).nullable(),
  ipa: z.string().trim().max(120).nullable().optional(),
});

export const archiveVocabularyInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  vocabularyItemId: z.string().trim().min(1),
});

export const createFlashcardInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  deckId: z.string().trim().min(1),
  vocabularyItemId: z.string().trim().min(1),
  primaryOccurrenceId: z.string().trim().min(1).nullable(),
});

export const updateFlashcardInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  flashcardId: z.string().trim().min(1),
  primaryOccurrenceId: z.string().trim().min(1).nullable(),
});

export const archiveFlashcardInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  flashcardId: z.string().trim().min(1),
});

export const recordReviewInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  flashcardId: z.string().trim().min(1),
  grade: z.enum(REVIEW_GRADES),
  durationMs: z.number().finite().nonnegative().nullable(),
  reviewedAtIso: z.string().trim().min(1).optional(),
  expectedSchedulingUpdatedAtIso: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional(),
  expectedSchedulingEpoch: safeNonNegativeEpochSchema.nullable().optional(),
});

export const workspacePreferencesInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  uiLocale: z.enum(['fa', 'en']),
  dailyGoalTarget: z.number().int().min(1).max(500),
});

export type CreateDeckInputDto = z.infer<typeof createDeckInputSchema>;
export type UpdateDeckInputDto = z.infer<typeof updateDeckInputSchema>;
export type ArchiveDeckInputDto = z.infer<typeof archiveDeckInputSchema>;
export type CreateVocabularyInputDto = z.infer<typeof createVocabularyInputSchema>;
export type UpdateVocabularyInputDto = z.infer<typeof updateVocabularyInputSchema>;
export type ArchiveVocabularyInputDto = z.infer<
  typeof archiveVocabularyInputSchema
>;
export type CreateFlashcardInputDto = z.infer<typeof createFlashcardInputSchema>;
export type UpdateFlashcardInputDto = z.infer<typeof updateFlashcardInputSchema>;
export type ArchiveFlashcardInputDto = z.infer<typeof archiveFlashcardInputSchema>;
export type RecordReviewInputDto = z.infer<typeof recordReviewInputSchema>;
export type WorkspacePreferencesInputDto = z.infer<
  typeof workspacePreferencesInputSchema
>;

export interface VocabularyEntryDto {
  readonly item: VocabularyItem;
  readonly lexicalForm: LexicalForm;
  readonly occurrences: readonly VocabularyOccurrence[];
  readonly flashcardCount: number;
  readonly activeFlashcardCount: number;
  readonly reviewLogCount: number;
}

export interface VocabularyArchiveImpactDto {
  readonly vocabularyItemId: string;
  readonly flashcardCount: number;
  readonly activeFlashcardCount: number;
  readonly occurrenceCount: number;
  readonly reviewLogCount: number;
}

export interface DeckSummaryDto {
  readonly deck: Deck;
  readonly activeFlashcardCount: number;
  readonly archivedFlashcardCount: number;
  readonly totalFlashcardCount: number;
  readonly reviewLogCount: number;
}

export interface FlashcardDetailDto {
  readonly flashcard: Flashcard;
  readonly deck: Deck;
  readonly vocabularyItem: VocabularyItem;
  readonly lexicalForm: LexicalForm;
  readonly primaryOccurrence: VocabularyOccurrence | null;
  readonly availableOccurrences: readonly VocabularyOccurrence[];
  readonly schedulingState: SchedulingState | null;
  readonly reviewLogCount: number;
}

export interface ReviewCandidateDto {
  readonly flashcard: Flashcard;
  readonly deck: Deck;
  readonly vocabularyItem: VocabularyItem;
  readonly lexicalForm: LexicalForm;
  readonly primaryOccurrence: VocabularyOccurrence | null;
  readonly schedulingState: SchedulingState | null;
  readonly reviewLogCount: number;
}

export interface LoadDueReviewQueueOptionsDto {
  readonly asOfIso?: string;
}

export interface DueReviewCandidateDto extends ReviewCandidateDto {
  readonly expectedSchedulingUpdatedAtIso: string | null;
  readonly expectedSchedulingEpoch: number;
  readonly dueAtIso: string;
  readonly queueTier: DueReviewQueuePriorityTier;
  readonly effectiveState: FsrsCardState;
}

export interface RepairRequiredReviewItemDto {
  readonly flashcardId: string;
  readonly deckId: string;
  readonly deckTitle: string;
  readonly vocabularyItemId: string;
  readonly persianMeaning: string;
  readonly persistedState: FsrsCardState | null;
  readonly schedulingUpdatedAtIso: string | null;
  readonly schedulingEpoch?: number | null;
  readonly activeSchedulingEpoch?: number | null;
  readonly canAutoRecover?: boolean;
  readonly recoveryPlan?: Fsrs6ReplayRecoveryPlan | null;
  readonly diagnostic: Fsrs6ReplayDiagnostic;
}

export interface DueReviewQueueDto {
  readonly asOfIso: string;
  readonly dueCandidates: readonly DueReviewCandidateDto[];
  readonly upcomingCount: number;
  readonly nextDueAtIso: string | null;
  readonly repairRequiredCount: number;
  readonly repairRequiredItems: readonly RepairRequiredReviewItemDto[];
}

export const previewReviewGradesInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  flashcardId: z.string().trim().min(1),
  asOfIso: z.string().trim().min(1).optional(),
  expectedSchedulingUpdatedAtIso: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional(),
  expectedSchedulingEpoch: safeNonNegativeEpochSchema.nullable().optional(),
});

export type PreviewReviewGradesInputDto = z.infer<
  typeof previewReviewGradesInputSchema
>;

export interface PreviewReviewGradesResultDto {
  readonly flashcardId: string;
  readonly requestedAsOfIso: string;
  readonly effectiveAsOfIso: string;
  readonly clockSkewDetected: boolean;
  readonly clockSkewMs: number;
  readonly currentState: FsrsCardState;
  readonly schedulingEpoch: number;
  readonly verifiedLearningStep: number | null;
  readonly previews: Fsrs6GradePreviewMap;
}

export const recoverCardSchedulingInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  flashcardId: z.string().trim().min(1),
  recoveredAtIso: z.string().trim().min(1).optional(),
});

export type RecoverCardSchedulingInputDto = z.infer<
  typeof recoverCardSchedulingInputSchema
>;

export interface RecoverCardSchedulingResultDto {
  readonly flashcardId: string;
  readonly schedulingState: SchedulingState;
  readonly targetEpoch: number;
  readonly replayedLearningStep: number;
}

export const resetCardSchedulingInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  flashcardId: z.string().trim().min(1),
  reason: z.enum(SCHEDULING_RESET_REASONS),
  confirmed: z.literal(true),
  occurredAtIso: z.string().trim().min(1).optional(),
  expectedSchedulingUpdatedAtIso: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional(),
  expectedSchedulingEpoch: safeNonNegativeEpochSchema.nullable().optional(),
  allowCorruptHistoryReset: z.boolean().optional(),
  diagnosticCode: z
    .enum([
      'EPOCH_CONSISTENCY_VIOLATION',
      'RESET_BASELINE_DIVERGENCE',
      'MISSING_PERSISTED_STATE',
      'MISSING_LOGS',
      'AMBIGUOUS_ORDERING',
      'NON_CHAINED_HISTORY',
      'TRANSITION_DIVERGENCE',
      'FINAL_STATE_DIVERGENCE',
    ])
    .nullable()
    .optional(),
});

export type ResetCardSchedulingInputDto = z.infer<
  typeof resetCardSchedulingInputSchema
>;

export interface ResetCardSchedulingResultDto {
  readonly flashcardId: string;
  readonly schedulingState: SchedulingState;
  readonly resetEvent: SchedulingResetEvent;
  readonly previousEpoch: number;
  readonly newEpoch: number;
}

