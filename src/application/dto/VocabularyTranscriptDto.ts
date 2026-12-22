import {z} from 'zod';
import {
  CEFR_LEVELS,
  VOCABULARY_CATEGORIES,
  type LexicalForm,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type VocabularyCaptureEntityStatus,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import type {
  MediaSourceLifecycleState,
  TranscriptLifecycleState,
} from './MediaLifecycleDto';

export const createVocabularyWithOccurrenceInputSchema = z
  .object({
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
    transcriptId: z.string().trim().min(1),
    transcriptSegmentId: z.string().trim().min(1),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().positive(),
    selectedText: z.string().trim().min(1).max(500),
    contextSnippetEn: z.string().trim().min(1).max(2000),
    contextTranslationFa: z.string().trim().max(1000).nullable().optional(),
    onExistingSense: z.enum(['reject', 'reuse-active']).default('reject'),
  })
  .strict()
  .refine((data) => data.endOffset > data.startOffset, {
    message: 'endOffset must be strictly greater than startOffset.',
    path: ['endOffset'],
  });

export const addOccurrenceToVocabularyInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    vocabularyItemId: z.string().trim().min(1),
    transcriptId: z.string().trim().min(1),
    transcriptSegmentId: z.string().trim().min(1),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().positive(),
    selectedText: z.string().trim().min(1).max(500),
    contextSnippetEn: z.string().trim().min(1).max(2000),
    contextTranslationFa: z.string().trim().max(1000).nullable().optional(),
  })
  .strict()
  .refine((data) => data.endOffset > data.startOffset, {
    message: 'endOffset must be strictly greater than startOffset.',
    path: ['endOffset'],
  });

export const listWorkspaceOccurrencesInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .strict();

export const transcriptOccurrencesScopeInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    transcriptId: z.string().trim().min(1),
  })
  .strict();

export const segmentOccurrencesScopeInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    transcriptSegmentId: z.string().trim().min(1),
  })
  .strict();

export const occurrenceByIdScopeInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    occurrenceId: z.string().trim().min(1),
  })
  .strict();

export type CreateVocabularyWithOccurrenceInputDto = z.input<
  typeof createVocabularyWithOccurrenceInputSchema
>;
export type AddOccurrenceToVocabularyInputDto = z.input<
  typeof addOccurrenceToVocabularyInputSchema
>;
export type ListWorkspaceOccurrencesInputDto = z.input<
  typeof listWorkspaceOccurrencesInputSchema
>;
export type TranscriptOccurrencesScopeInputDto = z.input<
  typeof transcriptOccurrencesScopeInputSchema
>;
export type SegmentOccurrencesScopeInputDto = z.input<
  typeof segmentOccurrencesScopeInputSchema
>;
export type OccurrenceByIdScopeInputDto = z.input<
  typeof occurrenceByIdScopeInputSchema
>;

export interface TranscriptSegmentNavigationRefDto {
  readonly mediaSourceId: string;
  readonly transcriptId: string;
  readonly transcriptSegmentId: string;
  readonly segmentIndex: number;
  readonly startMs: number | null;
  readonly endMs: number | null;
}

export interface VocabularyOccurrenceDetailDto {
  readonly occurrence: VocabularyOccurrence;
  readonly vocabularyItem: VocabularyItem;
  readonly lexicalForm: LexicalForm;
  readonly mediaSource: MediaSource | null;
  readonly transcript: Transcript | null;
  readonly segment: TranscriptSegment | null;
  readonly mediaSourceState: MediaSourceLifecycleState | null;
  readonly transcriptState: TranscriptLifecycleState | null;
  readonly isHistoricalTranscriptVersion: boolean;
  readonly isArchivedContext: boolean;
  readonly isLegacyUnlinked: boolean;
  readonly selectedText: string | null;
  readonly navigationRef: TranscriptSegmentNavigationRefDto | null;
}

export interface CreateVocabularyWithOccurrenceResultDto {
  readonly status: VocabularyCaptureEntityStatus;
  readonly lexicalFormStatus: VocabularyCaptureEntityStatus;
  readonly vocabularyItemStatus: VocabularyCaptureEntityStatus;
  readonly occurrenceStatus: VocabularyCaptureEntityStatus;
  readonly vocabularyItem: VocabularyItem;
  readonly lexicalForm: LexicalForm;
  readonly occurrence: VocabularyOccurrence;
  readonly detail: VocabularyOccurrenceDetailDto;
}

export interface AddOccurrenceToVocabularyResultDto {
  readonly status: VocabularyCaptureEntityStatus;
  readonly occurrence: VocabularyOccurrence;
  readonly detail: VocabularyOccurrenceDetailDto;
}

export interface WorkspaceOccurrencesPageDto {
  readonly items: readonly VocabularyOccurrenceDetailDto[];
  readonly totalCount: number;
}

export interface TranscriptVocabularySummaryItemDto {
  readonly vocabularyItem: VocabularyItem;
  readonly lexicalForm: LexicalForm;
  readonly occurrenceCount: number;
  readonly segmentIds: readonly string[];
  readonly occurrences: readonly VocabularyOccurrenceDetailDto[];
}

export interface SegmentVocabularyOccurrencesDto {
  readonly segment: TranscriptSegment;
  readonly occurrences: readonly VocabularyOccurrenceDetailDto[];
}

export interface TranscriptVocabularySummaryDto {
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: MediaSourceLifecycleState;
  readonly transcript: Transcript;
  readonly transcriptState: TranscriptLifecycleState;
  readonly isHistoricalTranscriptVersion: boolean;
  readonly isArchivedContext: boolean;
  readonly canCaptureVocabulary: boolean;
  readonly totalOccurrenceCount: number;
  readonly uniqueVocabularyCount: number;
  readonly segments: readonly SegmentVocabularyOccurrencesDto[];
  readonly vocabularyItems: readonly TranscriptVocabularySummaryItemDto[];
}
