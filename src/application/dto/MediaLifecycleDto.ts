import {z} from 'zod';
import {
  isMediaSourceActive,
  type MediaSource,
  type Transcript,
  type TranscriptLanguage,
  type TranscriptSegment,
} from '../../domain';

export const MEDIA_SOURCE_TITLE_MAX_LENGTH = 200;

export const workspaceScopeIdSchema = z.string().trim().min(1);

export const mediaSourceScopeInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    mediaSourceId: z.string().trim().min(1),
  })
  .strict();

export const transcriptScopeInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    transcriptId: z.string().trim().min(1),
  })
  .strict();

export const activateTranscriptVersionInputSchema = transcriptScopeInputSchema;
export const inspectTranscriptArchiveImpactInputSchema =
  transcriptScopeInputSchema;
export const archiveTranscriptVersionInputSchema = transcriptScopeInputSchema;

export const inspectMediaSourceArchiveImpactInputSchema =
  mediaSourceScopeInputSchema;
export const archiveMediaSourceInputSchema = mediaSourceScopeInputSchema;
export const restoreMediaSourceInputSchema = mediaSourceScopeInputSchema;

export const updateMediaSourceMetadataInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    mediaSourceId: z.string().trim().min(1),
    title: z.string().trim().min(1).max(MEDIA_SOURCE_TITLE_MAX_LENGTH),
  })
  .strict();

export type MediaSourceScopeInputDto = z.infer<
  typeof mediaSourceScopeInputSchema
>;
export type TranscriptScopeInputDto = z.infer<
  typeof transcriptScopeInputSchema
>;
export type ActivateTranscriptVersionInputDto = z.infer<
  typeof activateTranscriptVersionInputSchema
>;
export type InspectTranscriptArchiveImpactInputDto = z.infer<
  typeof inspectTranscriptArchiveImpactInputSchema
>;
export type ArchiveTranscriptVersionInputDto = z.infer<
  typeof archiveTranscriptVersionInputSchema
>;
export type InspectMediaSourceArchiveImpactInputDto = z.infer<
  typeof inspectMediaSourceArchiveImpactInputSchema
>;
export type ArchiveMediaSourceInputDto = z.infer<
  typeof archiveMediaSourceInputSchema
>;
export type RestoreMediaSourceInputDto = z.infer<
  typeof restoreMediaSourceInputSchema
>;
export type UpdateMediaSourceMetadataInputDto = z.infer<
  typeof updateMediaSourceMetadataInputSchema
>;

export type MediaSourceLifecycleState = 'active' | 'archived';
export type TranscriptLifecycleState = 'active' | 'historical' | 'archived';

export function classifyMediaSourceLifecycleState(
  mediaSource: MediaSource,
): MediaSourceLifecycleState {
  return isMediaSourceActive(mediaSource) ? 'active' : 'archived';
}

export function classifyTranscriptLifecycleState(
  transcript: Transcript,
): TranscriptLifecycleState {
  if (transcript.archive.isArchived) {
    return 'archived';
  }
  return transcript.isActiveVersion ? 'active' : 'historical';
}

export interface WorkspaceTranscriptListItemDto {
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: MediaSourceLifecycleState;
  readonly isMediaSourceArchived: boolean;
  readonly transcript: Transcript;
  readonly transcriptState: TranscriptLifecycleState;
  readonly isTranscriptArchived: boolean;
  readonly isActiveVersion: boolean;
}

export interface TranscriptVersionSummaryDto {
  readonly transcript: Transcript;
  readonly state: TranscriptLifecycleState;
  readonly isArchived: boolean;
  readonly isActiveVersion: boolean;
}

export interface MediaSourceTranscriptCountsDto {
  readonly total: number;
  readonly active: number;
  readonly historical: number;
  readonly archived: number;
}

export interface MediaSourceDetailsDto {
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: MediaSourceLifecycleState;
  readonly isMediaSourceArchived: boolean;
  readonly canAcceptNewTranscriptVersions: boolean;
  readonly transcriptCounts: MediaSourceTranscriptCountsDto;
  readonly activeTranscriptId: string | null;
  readonly transcripts: readonly TranscriptVersionSummaryDto[];
  readonly linkedDeckCount: number;
  readonly activeLinkedDeckCount: number;
  readonly archivedLinkedDeckCount: number;
}

export interface TranscriptSegmentsDetailDto {
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: MediaSourceLifecycleState;
  readonly isMediaSourceArchived: boolean;
  readonly transcript: Transcript;
  readonly transcriptState: TranscriptLifecycleState;
  readonly isTranscriptArchived: boolean;
  readonly segments: readonly TranscriptSegment[];
}

export interface ActivateTranscriptVersionResultDto {
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: MediaSourceLifecycleState;
  readonly transcript: Transcript;
  readonly transcriptState: TranscriptLifecycleState;
}

export interface TranscriptArchiveImpactDto {
  readonly workspaceId: string;
  readonly mediaSourceId: string;
  readonly transcriptId: string;
  readonly versionNumber: number;
  readonly language: TranscriptLanguage;
  readonly transcriptState: TranscriptLifecycleState;
  readonly isCurrentlyActive: boolean;
  readonly isAlreadyArchived: boolean;
  readonly nonArchivedSiblingCount: number;
  readonly willLeaveSourceWithoutActiveTranscript: boolean;
  readonly linkedVocabularyOccurrenceCount: number;
  readonly snapshotNote: string;
}

export interface ArchiveTranscriptVersionResultDto {
  readonly status: 'archived' | 'already-archived';
  readonly transcript: Transcript;
  readonly transcriptState: 'archived';
  readonly wasActiveVersion: boolean;
  readonly preservesLineageAndOccurrences: true;
}

export interface MediaSourceArchiveImpactDto {
  readonly workspaceId: string;
  readonly mediaSourceId: string;
  readonly mediaSourceKind: MediaSource['kind'];
  readonly mediaSourceState: MediaSourceLifecycleState;
  readonly isAlreadyArchived: boolean;
  readonly transcriptCounts: MediaSourceTranscriptCountsDto;
  readonly linkedDeckCount: number;
  readonly activeLinkedDeckCount: number;
  readonly archivedLinkedDeckCount: number;
  readonly linkedVocabularyOccurrenceCount: number;
  readonly blocksNewTranscriptVersionsWhileArchived: true;
  readonly unavailableDependentCounts: {
    readonly aiJobs: 'unavailable-no-repository-contract';
  };
  readonly snapshotNote: string;
}

export interface ArchiveMediaSourceResultDto {
  readonly status: 'archived' | 'already-archived';
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: 'archived';
  readonly blocksNewTranscriptVersions: true;
  readonly childTranscriptsAndDecksPreserved: true;
}

export interface UpdateMediaSourceMetadataResultDto {
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: MediaSourceLifecycleState;
}

export interface RestoreMediaSourceResultDto {
  readonly status: 'restored' | 'already-active';
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: 'active';
}
