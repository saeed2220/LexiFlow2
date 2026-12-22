import {
  ACTIVE_ARCHIVE_METADATA,
  isMediaSourceActive,
  isTranscriptActive,
  type IAuthRepository,
  type IDeckRepository,
  type IMediaSourceRepository,
  type ITranscriptRepository,
  type ITranscriptSegmentRepository,
  type IVocabularyRepository,
  type MediaSource,
  type Transcript,
} from '../../domain';
import {
  activateTranscriptVersionInputSchema,
  archiveMediaSourceInputSchema,
  archiveTranscriptVersionInputSchema,
  classifyMediaSourceLifecycleState,
  classifyTranscriptLifecycleState,
  inspectMediaSourceArchiveImpactInputSchema,
  inspectTranscriptArchiveImpactInputSchema,
  mediaSourceScopeInputSchema,
  restoreMediaSourceInputSchema,
  transcriptScopeInputSchema,
  updateMediaSourceMetadataInputSchema,
  workspaceScopeIdSchema,
  type ActivateTranscriptVersionInputDto,
  type ActivateTranscriptVersionResultDto,
  type ArchiveMediaSourceInputDto,
  type ArchiveMediaSourceResultDto,
  type ArchiveTranscriptVersionInputDto,
  type ArchiveTranscriptVersionResultDto,
  type InspectMediaSourceArchiveImpactInputDto,
  type InspectTranscriptArchiveImpactInputDto,
  type MediaSourceArchiveImpactDto,
  type MediaSourceDetailsDto,
  type MediaSourceTranscriptCountsDto,
  type RestoreMediaSourceInputDto,
  type RestoreMediaSourceResultDto,
  type TranscriptArchiveImpactDto,
  type TranscriptSegmentsDetailDto,
  type TranscriptVersionSummaryDto,
  type UpdateMediaSourceMetadataInputDto,
  type UpdateMediaSourceMetadataResultDto,
  type WorkspaceTranscriptListItemDto,
} from '../dto/MediaLifecycleDto';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';

const BOUNDED_REPOSITORY_BATCH_SIZE = 10;

const SNAPSHOT_IMPACT_NOTE =
  'Read-only snapshot composed across existing repository contracts; not transactionally locked across independent stores.';

export interface MediaLibraryUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly mediaSourceRepository: IMediaSourceRepository;
  readonly transcriptRepository: ITranscriptRepository;
  readonly transcriptSegmentRepository: ITranscriptSegmentRepository;
  readonly deckRepository: IDeckRepository;
  readonly vocabularyRepository: IVocabularyRepository;
}

async function runInBoundedBatches<TItem, TResult>(
  items: readonly TItem[],
  batchSize: number,
  task: (item: TItem) => Promise<TResult>,
): Promise<TResult[]> {
  const results: TResult[] = [];
  for (let index = 0; index < items.length; index += batchSize) {
    const chunk = items.slice(index, index + batchSize);
    const chunkResults = await Promise.all(chunk.map((item) => task(item)));
    results.push(...chunkResults);
  }
  return results;
}

function summarizeTranscripts(transcripts: readonly Transcript[]): {
  readonly counts: MediaSourceTranscriptCountsDto;
  readonly activeTranscriptId: string | null;
  readonly summaries: readonly TranscriptVersionSummaryDto[];
} {
  let active = 0;
  let historical = 0;
  let archived = 0;
  let activeTranscriptId: string | null = null;

  const sorted = [...transcripts].sort((a, b) => {
    if (a.versionNumber !== b.versionNumber) {
      return a.versionNumber - b.versionNumber;
    }
    const timeCmp = a.createdAtIso.localeCompare(b.createdAtIso);
    if (timeCmp !== 0) {
      return timeCmp;
    }
    return a.id.localeCompare(b.id);
  });

  const summaries: TranscriptVersionSummaryDto[] = sorted.map((transcript) => {
    const state = classifyTranscriptLifecycleState(transcript);
    if (state === 'active') {
      active += 1;
      if (activeTranscriptId === null) {
        activeTranscriptId = transcript.id;
      }
    } else if (state === 'historical') {
      historical += 1;
    } else {
      archived += 1;
    }

    return {
      transcript,
      state,
      isArchived: transcript.archive.isArchived,
      isActiveVersion: transcript.isActiveVersion,
    };
  });

  return {
    counts: {
      total: transcripts.length,
      active,
      historical,
      archived,
    },
    activeTranscriptId,
    summaries,
  };
}

/**
 * Application orchestrator for safe, non-destructive `MediaSource` and
 * `Transcript` lifecycle workflows.
 *
 * Architectural boundaries:
 * - Enforces active workspace authorization via `assertActiveAuthorizedWorkspace`
 *   before performing any repository access.
 * - Composes only existing public Repository contracts (`IMediaSourceRepository`,
 *   `ITranscriptRepository`, `ITranscriptSegmentRepository`, `IDeckRepository`,
 *   `IVocabularyRepository`) without altering Schema v2 or Backup V1/V2.
 * - Never deletes `MediaSource`, `Transcript`, or `TranscriptSegment` records
 *   and never unarchives `Transcript` records.
 * - Multi-store reads for queries and archive impact inspection are bounded
 *   read-only snapshots, not cross-store transaction locks.
 */
export class MediaLibraryUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly mediaSourceRepository: IMediaSourceRepository;
  private readonly transcriptRepository: ITranscriptRepository;
  private readonly transcriptSegmentRepository: ITranscriptSegmentRepository;
  private readonly deckRepository: IDeckRepository;
  private readonly vocabularyRepository: IVocabularyRepository;

  public constructor(deps: MediaLibraryUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.mediaSourceRepository = deps.mediaSourceRepository;
    this.transcriptRepository = deps.transcriptRepository;
    this.transcriptSegmentRepository = deps.transcriptSegmentRepository;
    this.deckRepository = deps.deckRepository;
    this.vocabularyRepository = deps.vocabularyRepository;
  }

  /**
   * Lists non-archived MediaSource records belonging to the authorized active
   * workspace using the existing `IMediaSourceRepository.listActiveByWorkspace`
   * contract.
   */
  public async listActiveMediaSources(
    workspaceId: string,
  ): Promise<readonly MediaSource[]> {
    try {
      const parsedWorkspaceId = workspaceScopeIdSchema.parse(workspaceId);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsedWorkspaceId,
      );

      const activeSources =
        await this.mediaSourceRepository.listActiveByWorkspace(
          parsedWorkspaceId,
        );

      return activeSources.filter(
        (source) =>
          source.workspaceId === parsedWorkspaceId &&
          isMediaSourceActive(source),
      );
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  /**
   * Lists workspace transcripts paired with their parent MediaSource lifecycle
   * state. Because `ITranscriptRepository` exposes `listByMediaSource` rather than
   * a workspace-wide query, this executes a bounded-batch fan-out per source.
   */
  public async listWorkspaceTranscripts(
    workspaceId: string,
  ): Promise<readonly WorkspaceTranscriptListItemDto[]> {
    try {
      const parsedWorkspaceId = workspaceScopeIdSchema.parse(workspaceId);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsedWorkspaceId,
      );

      const mediaSources = (
        await this.mediaSourceRepository.listByWorkspace(parsedWorkspaceId)
      ).filter((source) => source.workspaceId === parsedWorkspaceId);

      if (mediaSources.length === 0) {
        return [];
      }

      const groups = await runInBoundedBatches(
        mediaSources,
        BOUNDED_REPOSITORY_BATCH_SIZE,
        async (mediaSource) => {
          const transcripts = (
            await this.transcriptRepository.listByMediaSource(
              parsedWorkspaceId,
              mediaSource.id,
            )
          ).filter(
            (transcript) =>
              transcript.workspaceId === parsedWorkspaceId &&
              transcript.mediaSourceId === mediaSource.id,
          );

          const mediaSourceState =
            classifyMediaSourceLifecycleState(mediaSource);
          const isMediaSourceArchived = mediaSource.archive.isArchived;

          return transcripts.map(
            (transcript): WorkspaceTranscriptListItemDto => ({
              mediaSource,
              mediaSourceState,
              isMediaSourceArchived,
              transcript,
              transcriptState: classifyTranscriptLifecycleState(transcript),
              isTranscriptArchived: transcript.archive.isArchived,
              isActiveVersion: transcript.isActiveVersion,
            }),
          );
        },
      );

      return groups.flat().sort((a, b) => {
        const timeCmp = b.transcript.createdAtIso.localeCompare(
          a.transcript.createdAtIso,
        );
        if (timeCmp !== 0) {
          return timeCmp;
        }
        if (a.transcript.versionNumber !== b.transcript.versionNumber) {
          return b.transcript.versionNumber - a.transcript.versionNumber;
        }
        return b.transcript.id.localeCompare(a.transcript.id);
      });
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async getMediaSourceDetails(
    workspaceId: string,
    mediaSourceId: string,
  ): Promise<MediaSourceDetailsDto> {
    try {
      const parsed = mediaSourceScopeInputSchema.parse({
        workspaceId,
        mediaSourceId,
      });
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const mediaSource =
        await this.mediaSourceRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          parsed.mediaSourceId,
        );
      if (
        mediaSource === null ||
        mediaSource.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `MediaSource "${parsed.mediaSourceId}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const [rawTranscripts, rawDecks] = await Promise.all([
        this.transcriptRepository.listByMediaSource(
          parsed.workspaceId,
          mediaSource.id,
        ),
        this.deckRepository.listByWorkspace(parsed.workspaceId),
      ]);

      const transcripts = rawTranscripts.filter(
        (transcript) =>
          transcript.workspaceId === parsed.workspaceId &&
          transcript.mediaSourceId === mediaSource.id,
      );
      const linkedDecks = rawDecks.filter(
        (deck) =>
          deck.workspaceId === parsed.workspaceId &&
          deck.mediaSourceId === mediaSource.id,
      );

      const activeLinkedDeckCount = linkedDecks.filter(
        (deck) => !deck.archive.isArchived,
      ).length;
      const summary = summarizeTranscripts(transcripts);

      return {
        mediaSource,
        mediaSourceState: classifyMediaSourceLifecycleState(mediaSource),
        isMediaSourceArchived: mediaSource.archive.isArchived,
        canAcceptNewTranscriptVersions: isMediaSourceActive(mediaSource),
        transcriptCounts: summary.counts,
        activeTranscriptId: summary.activeTranscriptId,
        transcripts: summary.summaries,
        linkedDeckCount: linkedDecks.length,
        activeLinkedDeckCount,
        archivedLinkedDeckCount: linkedDecks.length - activeLinkedDeckCount,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async listTranscriptSegments(
    workspaceId: string,
    transcriptId: string,
  ): Promise<TranscriptSegmentsDetailDto> {
    try {
      const parsed = transcriptScopeInputSchema.parse({
        workspaceId,
        transcriptId,
      });
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const transcript = await this.transcriptRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.transcriptId,
      );
      if (transcript === null || transcript.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Transcript "${parsed.transcriptId}" was not found in workspace "${parsed.workspaceId}".`,
          'رونوشت مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const mediaSource =
        await this.mediaSourceRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          transcript.mediaSourceId,
        );
      if (
        mediaSource === null ||
        mediaSource.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Parent MediaSource "${transcript.mediaSourceId}" for Transcript "${transcript.id}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مرتبط با این رونوشت در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      const rawSegments =
        await this.transcriptSegmentRepository.listByTranscript(
          parsed.workspaceId,
          transcript.id,
        );
      const segments = rawSegments.filter(
        (segment) =>
          segment.workspaceId === parsed.workspaceId &&
          segment.transcriptId === transcript.id,
      );

      return {
        mediaSource,
        mediaSourceState: classifyMediaSourceLifecycleState(mediaSource),
        isMediaSourceArchived: mediaSource.archive.isArchived,
        transcript,
        transcriptState: classifyTranscriptLifecycleState(transcript),
        isTranscriptArchived: transcript.archive.isArchived,
        segments,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async activateTranscriptVersion(
    input: ActivateTranscriptVersionInputDto,
  ): Promise<ActivateTranscriptVersionResultDto> {
    try {
      const parsed = activateTranscriptVersionInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const transcript = await this.transcriptRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.transcriptId,
      );
      if (transcript === null || transcript.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Transcript "${parsed.transcriptId}" was not found in workspace "${parsed.workspaceId}".`,
          'رونوشت مورد نظر برای فعال‌سازی یافت نشد.',
        );
      }

      const mediaSource =
        await this.mediaSourceRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          transcript.mediaSourceId,
        );
      if (
        mediaSource === null ||
        mediaSource.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Parent MediaSource "${transcript.mediaSourceId}" for Transcript "${transcript.id}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مرتبط با این رونوشت در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      if (transcript.archive.isArchived) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Cannot activate archived Transcript "${transcript.id}".`,
          'امکان فعال‌سازی رونوشت بایگانی‌شده وجود ندارد.',
        );
      }

      if (!isMediaSourceActive(mediaSource)) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Cannot activate Transcript "${transcript.id}" while parent MediaSource "${mediaSource.id}" is archived.`,
          'تا زمانی که منبع رسانه در بایگانی است، تغییر یا فعال‌سازی نسخه رونوشت مجاز نیست. ابتدا منبع رسانه را بازیابی کنید.',
        );
      }

      const activated = await this.transcriptRepository.activateTranscript(
        parsed.workspaceId,
        transcript.id,
        new Date().toISOString(),
      );

      return {
        mediaSource,
        mediaSourceState: classifyMediaSourceLifecycleState(mediaSource),
        transcript: activated,
        transcriptState: classifyTranscriptLifecycleState(activated),
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async inspectTranscriptArchiveImpact(
    input: InspectTranscriptArchiveImpactInputDto,
  ): Promise<TranscriptArchiveImpactDto> {
    try {
      const parsed = inspectTranscriptArchiveImpactInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const transcript = await this.transcriptRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.transcriptId,
      );
      if (transcript === null || transcript.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Transcript "${parsed.transcriptId}" was not found in workspace "${parsed.workspaceId}".`,
          'رونوشت مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const siblings = (
        await this.transcriptRepository.listByMediaSource(
          parsed.workspaceId,
          transcript.mediaSourceId,
          transcript.language,
        )
      ).filter(
        (sibling) =>
          sibling.workspaceId === parsed.workspaceId &&
          sibling.mediaSourceId === transcript.mediaSourceId &&
          sibling.language === transcript.language &&
          sibling.id !== transcript.id,
      );

      const nonArchivedSiblingCount = siblings.filter(
        (sibling) => !sibling.archive.isArchived,
      ).length;
      const otherActiveSiblingCount = siblings.filter((sibling) =>
        isTranscriptActive(sibling),
      ).length;

      const linkedVocabularyOccurrenceCount =
        await this.countLinkedOccurrencesForTranscriptIds(
          parsed.workspaceId,
          new Set([transcript.id]),
        );

      return {
        workspaceId: parsed.workspaceId,
        mediaSourceId: transcript.mediaSourceId,
        transcriptId: transcript.id,
        versionNumber: transcript.versionNumber,
        language: transcript.language,
        transcriptState: classifyTranscriptLifecycleState(transcript),
        isCurrentlyActive: isTranscriptActive(transcript),
        isAlreadyArchived: transcript.archive.isArchived,
        nonArchivedSiblingCount,
        // Archiving never promotes an older version automatically.
        willLeaveSourceWithoutActiveTranscript: otherActiveSiblingCount === 0,
        linkedVocabularyOccurrenceCount,
        snapshotNote: SNAPSHOT_IMPACT_NOTE,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  /**
   * Non-destructively archives a Transcript version. Preserves segments,
   * parent lineage, and `VocabularyOccurrence` references, does not overwrite
   * `archivedAtIso` if already archived, and never auto-promotes older versions.
   */
  public async archiveTranscriptVersion(
    input: ArchiveTranscriptVersionInputDto,
  ): Promise<ArchiveTranscriptVersionResultDto> {
    try {
      const parsed = archiveTranscriptVersionInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const existing = await this.transcriptRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.transcriptId,
      );
      if (existing === null || existing.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Transcript "${parsed.transcriptId}" was not found in workspace "${parsed.workspaceId}".`,
          'رونوشت مورد نظر برای بایگانی یافت نشد.',
        );
      }

      if (existing.archive.isArchived) {
        return {
          status: 'already-archived',
          transcript: existing,
          transcriptState: 'archived',
          wasActiveVersion: false,
          preservesLineageAndOccurrences: true,
        };
      }

      const wasActiveVersion = isTranscriptActive(existing);
      const archived = await this.transcriptRepository.archiveTranscript(
        parsed.workspaceId,
        existing.id,
        new Date().toISOString(),
      );
      if (archived === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Transcript "${parsed.transcriptId}" was not found in workspace "${parsed.workspaceId}".`,
          'رونوشت مورد نظر برای بایگانی یافت نشد.',
        );
      }

      return {
        status: 'archived',
        transcript: archived,
        transcriptState: 'archived',
        wasActiveVersion,
        preservesLineageAndOccurrences: true,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async inspectMediaSourceArchiveImpact(
    input: InspectMediaSourceArchiveImpactInputDto,
  ): Promise<MediaSourceArchiveImpactDto> {
    try {
      const parsed = inspectMediaSourceArchiveImpactInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const mediaSource =
        await this.mediaSourceRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          parsed.mediaSourceId,
        );
      if (
        mediaSource === null ||
        mediaSource.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `MediaSource "${parsed.mediaSourceId}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const [rawTranscripts, rawDecks] = await Promise.all([
        this.transcriptRepository.listByMediaSource(
          parsed.workspaceId,
          mediaSource.id,
        ),
        this.deckRepository.listByWorkspace(parsed.workspaceId),
      ]);

      const transcripts = rawTranscripts.filter(
        (transcript) =>
          transcript.workspaceId === parsed.workspaceId &&
          transcript.mediaSourceId === mediaSource.id,
      );
      const summary = summarizeTranscripts(transcripts);

      const linkedDecks = rawDecks.filter(
        (deck) =>
          deck.workspaceId === parsed.workspaceId &&
          deck.mediaSourceId === mediaSource.id,
      );
      const activeLinkedDeckCount = linkedDecks.filter(
        (deck) => !deck.archive.isArchived,
      ).length;

      const linkedVocabularyOccurrenceCount =
        transcripts.length === 0
          ? 0
          : await this.countLinkedOccurrencesForTranscriptIds(
              parsed.workspaceId,
              new Set(transcripts.map((t) => t.id)),
            );

      return {
        workspaceId: parsed.workspaceId,
        mediaSourceId: mediaSource.id,
        mediaSourceKind: mediaSource.kind,
        mediaSourceState: classifyMediaSourceLifecycleState(mediaSource),
        isAlreadyArchived: mediaSource.archive.isArchived,
        transcriptCounts: summary.counts,
        linkedDeckCount: linkedDecks.length,
        activeLinkedDeckCount,
        archivedLinkedDeckCount: linkedDecks.length - activeLinkedDeckCount,
        linkedVocabularyOccurrenceCount,
        blocksNewTranscriptVersionsWhileArchived: true,
        unavailableDependentCounts: {
          aiJobs: 'unavailable-no-repository-contract',
        },
        snapshotNote: SNAPSHOT_IMPACT_NOTE,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  /**
   * Non-destructively archives a MediaSource without modifying or deleting child
   * Transcripts, TranscriptSegments, Decks, or VocabularyOccurrences.
   */
  public async archiveMediaSource(
    input: ArchiveMediaSourceInputDto,
  ): Promise<ArchiveMediaSourceResultDto> {
    try {
      const parsed = archiveMediaSourceInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const existing = await this.mediaSourceRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.mediaSourceId,
      );
      if (existing === null || existing.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `MediaSource "${parsed.mediaSourceId}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مورد نظر برای بایگانی یافت نشد.',
        );
      }

      if (existing.archive.isArchived) {
        return {
          status: 'already-archived',
          mediaSource: existing,
          mediaSourceState: 'archived',
          blocksNewTranscriptVersions: true,
          childTranscriptsAndDecksPreserved: true,
        };
      }

      const archived = await this.mediaSourceRepository.archiveMediaSource(
        parsed.workspaceId,
        existing.id,
        new Date().toISOString(),
      );
      if (archived === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `MediaSource "${parsed.mediaSourceId}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مورد نظر برای بایگانی یافت نشد.',
        );
      }

      return {
        status: 'archived',
        mediaSource: archived,
        mediaSourceState: 'archived',
        blocksNewTranscriptVersions: true,
        childTranscriptsAndDecksPreserved: true,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  /**
   * Updates only editable MediaSource metadata (currently `title`), preserving
   * identity, kind, URL/fingerprint metadata, archive state, and `createdAtIso`.
   */
  public async updateMediaSourceMetadata(
    input: UpdateMediaSourceMetadataInputDto,
  ): Promise<UpdateMediaSourceMetadataResultDto> {
    try {
      const parsed = updateMediaSourceMetadataInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const existing = await this.mediaSourceRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.mediaSourceId,
      );
      if (existing === null || existing.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `MediaSource "${parsed.mediaSourceId}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مورد نظر برای ویرایش یافت نشد.',
        );
      }

      const nextRecord: MediaSource = {
        id: existing.id,
        workspaceId: existing.workspaceId,
        title: parsed.title,
        kind: existing.kind,
        sourceUrl: existing.sourceUrl,
        localFileName: existing.localFileName,
        onlineMetadata: existing.onlineMetadata,
        localMetadata: existing.localMetadata,
        archive: existing.archive,
        createdAtIso: existing.createdAtIso,
        updatedAtIso: new Date().toISOString(),
      };

      const saved =
        await this.mediaSourceRepository.saveMediaSource(nextRecord);

      return {
        mediaSource: saved,
        mediaSourceState: classifyMediaSourceLifecycleState(saved),
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  /**
   * Restores an archived MediaSource by clearing its archive metadata via
   * `IMediaSourceRepository.saveMediaSource` without modifying child transcripts
   * or deck links. Repeated calls on an active source are safely idempotent.
   */
  public async restoreMediaSource(
    input: RestoreMediaSourceInputDto,
  ): Promise<RestoreMediaSourceResultDto> {
    try {
      const parsed = restoreMediaSourceInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const existing = await this.mediaSourceRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.mediaSourceId,
      );
      if (existing === null || existing.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `MediaSource "${parsed.mediaSourceId}" was not found in workspace "${parsed.workspaceId}".`,
          'منبع رسانه مورد نظر برای بازیابی یافت نشد.',
        );
      }

      if (!existing.archive.isArchived) {
        return {
          status: 'already-active',
          mediaSource: existing,
          mediaSourceState: 'active',
        };
      }

      const restoredCandidate: MediaSource = {
        id: existing.id,
        workspaceId: existing.workspaceId,
        title: existing.title,
        kind: existing.kind,
        sourceUrl: existing.sourceUrl,
        localFileName: existing.localFileName,
        onlineMetadata: existing.onlineMetadata,
        localMetadata: existing.localMetadata,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: existing.createdAtIso,
        updatedAtIso: new Date().toISOString(),
      };

      const restored =
        await this.mediaSourceRepository.saveMediaSource(restoredCandidate);

      return {
        status: 'restored',
        mediaSource: restored,
        mediaSourceState: 'active',
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  private async countLinkedOccurrencesForTranscriptIds(
    workspaceId: string,
    transcriptIds: ReadonlySet<string>,
  ): Promise<number> {
    if (transcriptIds.size === 0) {
      return 0;
    }

    const counts = await runInBoundedBatches(
      Array.from(transcriptIds),
      BOUNDED_REPOSITORY_BATCH_SIZE,
      async (transcriptId) => {
        const occurrences =
          await this.vocabularyRepository.listOccurrencesByTranscript(
            workspaceId,
            transcriptId,
          );
        let matchCount = 0;
        for (const occ of occurrences) {
          if (
            occ.workspaceId === workspaceId &&
            occ.transcriptId === transcriptId
          ) {
            matchCount += 1;
          }
        }
        return matchCount;
      },
    );

    return counts.reduce((total, count) => total + count, 0);
  }
}
