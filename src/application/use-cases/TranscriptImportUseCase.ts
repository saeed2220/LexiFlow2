import {
  ACTIVE_ARCHIVE_METADATA,
  normalizeMediaSourceUrl,
  TranscriptImportConflictError,
  type DuplicateMediaSourcePolicy,
  type IAuthRepository,
  type ITranscriptImportRepository,
  type MediaSource,
  type MediaSourceLocalMetadata,
  type TranscriptImportRepositoryTarget,
} from '../../domain';
import {
  prepareTranscriptPersistenceDraft,
  type PreparedTranscriptPersistenceDraft,
} from '../dto/TranscriptDto';
import {
  importTranscriptInputSchema,
  type ImportTranscriptInputDto,
  type TranscriptImportResultDto,
} from '../dto/TranscriptImportDto';
import type {IIdGenerator} from '../services/IIdGenerator';
import type {ILocalFileFingerprintService} from '../services/ILocalFileFingerprintService';
import type {
  ITranscriptParserService,
  TranscriptParseResult,
} from '../services/ITranscriptParserService';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';

export interface TranscriptImportUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly transcriptParserService: ITranscriptParserService;
  readonly localFileFingerprintService: ILocalFileFingerprintService;
  readonly transcriptImportRepository: ITranscriptImportRepository;
  readonly idGenerator: IIdGenerator;
}

/**
 * Application orchestrator for atomic MediaSource + Transcript + TranscriptSegment
 * import workflows.
 *
 * Pre-transaction rule:
 * - Auth/workspace checks, URL normalization, local partial fingerprinting,
 *   transcript parsing, content hashing, language & warning gating, ID
 *   generation, and timestamp generation all complete strictly before calling
 *   `ITranscriptImportRepository`.
 *
 * Error preservation:
 * - `TranscriptParseError`, `TranscriptContentHashError`,
 *   `TranscriptValidationError`, and `TranscriptImportConflictError` are
 *   preserved with their original types and diagnostic fields.
 */
export class TranscriptImportUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly transcriptParserService: ITranscriptParserService;
  private readonly localFileFingerprintService: ILocalFileFingerprintService;
  private readonly transcriptImportRepository: ITranscriptImportRepository;
  private readonly idGenerator: IIdGenerator;

  public constructor(deps: TranscriptImportUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.transcriptParserService = deps.transcriptParserService;
    this.localFileFingerprintService = deps.localFileFingerprintService;
    this.transcriptImportRepository = deps.transcriptImportRepository;
    this.idGenerator = deps.idGenerator;
  }

  public async importTranscript(
    input: ImportTranscriptInputDto,
  ): Promise<TranscriptImportResultDto> {
    // 1. Validate input DTOs.
    let parsedInput: ReturnType<typeof importTranscriptInputSchema.parse>;
    try {
      parsedInput = importTranscriptInputSchema.parse(input);
    } catch (error) {
      throw wrapLearningError(error);
    }

    // 2. Validate workspace session and ownership via existing IAuthRepository contract.
    try {
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsedInput.workspaceId,
      );
    } catch (error) {
      throw wrapLearningError(error);
    }

    // 3-4. Validate/normalize target media metadata and compute partial fingerprint if needed.
    const preparedMedia = await this.prepareMediaTarget(
      parsedInput.workspaceId,
      parsedInput.target,
    );

    // 5. Parse and hash transcript input strictly outside any IndexedDB transaction.
    //    Let TranscriptParseError and TranscriptContentHashError propagate untouched.
    const parsedTranscript: TranscriptParseResult =
      await this.transcriptParserService.parse(parsedInput.transcriptInput);

    // 6-10. Generate IDs and timestamps synchronously before opening the transaction,
    //       then enforce warning acknowledgement, MVP language ('en'), and DTO invariants.
    const nowIso = new Date().toISOString();
    const mediaSourceId =
      preparedMedia.mode === 'create-new'
        ? this.idGenerator.nextId()
        : preparedMedia.mediaSourceId;
    const transcriptId = this.idGenerator.nextId();
    const segmentIds = parsedTranscript.segments.map(() =>
      this.idGenerator.nextId(),
    );

    // Let TranscriptValidationError propagate untouched.
    const preparedDraft: PreparedTranscriptPersistenceDraft =
      prepareTranscriptPersistenceDraft({
        transcriptId,
        workspaceId: parsedInput.workspaceId,
        mediaSourceId,
        language: parsedTranscript.language,
        format: parsedTranscript.detectedFormat,
        origin: parsedInput.origin,
        versionNumber: 1,
        parentTranscriptId: null,
        isActiveVersion: parsedInput.isActiveVersion,
        contentHash: parsedTranscript.contentHash,
        segments: parsedTranscript.segments,
        segmentIds,
        warnings: parsedTranscript.warnings,
        acknowledgeWarnings: parsedInput.acknowledgeWarnings,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      });

    const repoTarget: TranscriptImportRepositoryTarget =
      preparedMedia.mode === 'create-new'
        ? {
            mode: 'create-new',
            mediaSource: preparedMedia.buildMediaSource(mediaSourceId, nowIso),
            onDuplicateMediaSource: preparedMedia.onDuplicateMediaSource,
          }
        : {
            mode: 'attach-to-existing',
            mediaSourceId: preparedMedia.mediaSourceId,
          };

    // 11. Call ITranscriptImportRepository exactly once for atomic persistence.
    try {
      const persisted =
        await this.transcriptImportRepository.importMediaAndTranscript({
          workspaceId: parsedInput.workspaceId,
          target: repoTarget,
          transcript: preparedDraft.transcript,
          segments: preparedDraft.segments,
          onDuplicateTranscript: parsedInput.onDuplicateTranscript,
        });

      return {
        status: persisted.status,
        mediaSource: persisted.mediaSource,
        transcript: persisted.transcript,
        segments: persisted.segments,
        warnings: parsedTranscript.warnings,
        acknowledgedStructuralWarnings:
          preparedDraft.acknowledgedStructuralWarnings,
      };
    } catch (error) {
      if (error instanceof TranscriptImportConflictError) {
        throw error;
      }
      throw wrapLearningError(error);
    }
  }

  private async prepareMediaTarget(
    workspaceId: string,
    target: ReturnType<typeof importTranscriptInputSchema.parse>['target'],
  ): Promise<
    | {
        readonly mode: 'create-new';
        readonly onDuplicateMediaSource: DuplicateMediaSourcePolicy;
        buildMediaSource(id: string, nowIso: string): MediaSource;
      }
    | {
        readonly mode: 'attach-to-existing';
        readonly mediaSourceId: string;
      }
  > {
    if (target.mode === 'attach-to-existing') {
      return {
        mode: 'attach-to-existing',
        mediaSourceId: target.mediaSourceId,
      };
    }

    if (target.kind === 'online-url') {
      const normalizedSourceUrl = normalizeMediaSourceUrl(target.sourceUrl);
      if (normalizedSourceUrl === null) {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          'Online MediaSource sourceUrl must be a valid HTTP/HTTPS URL.',
          'نشانی رسانه آنلاین باید یک آدرس معتبر HTTP یا HTTPS باشد.',
        );
      }

      const normalizedEmbedUrl =
        target.onlineMetadata.embedUrl === null
          ? null
          : normalizeMediaSourceUrl(target.onlineMetadata.embedUrl);
      if (
        target.onlineMetadata.embedUrl !== null &&
        normalizedEmbedUrl === null
      ) {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          'Online MediaSource embedUrl must be a valid HTTP/HTTPS URL.',
          'نشانی پخش‌کننده آنلاین باید یک آدرس معتبر HTTP یا HTTPS باشد.',
        );
      }

      const onDuplicateMediaSource: DuplicateMediaSourcePolicy =
        target.onDuplicateMediaSource ?? 'reuse-active';

      return {
        mode: 'create-new',
        onDuplicateMediaSource,
        buildMediaSource: (id: string, nowIso: string): MediaSource => ({
          id,
          workspaceId,
          title: target.title,
          kind: 'online-url',
          sourceUrl: normalizedSourceUrl,
          localFileName: null,
          onlineMetadata: {
            providerName: target.onlineMetadata.providerName,
            externalMediaId: target.onlineMetadata.externalMediaId,
            embedUrl: normalizedEmbedUrl,
            embedSupport: target.onlineMetadata.embedSupport,
          },
          localMetadata: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        }),
      };
    }

    if (target.kind === 'local-media') {
      let localMetadata: MediaSourceLocalMetadata;
      if (target.localFile !== undefined) {
        const fingerprint =
          await this.localFileFingerprintService.computePartialFingerprint(
            target.localFile,
          );
        const durationMs =
          target.durationMs !== undefined
            ? target.durationMs
            : (target.localMetadata?.durationMs ?? null);
        localMetadata = {
          mimeType: fingerprint.mimeType,
          byteSize: fingerprint.byteSize,
          lastModifiedMs: fingerprint.lastModifiedMs,
          durationMs,
          contentFingerprintSha256: fingerprint.contentFingerprintSha256,
          fingerprintAlgorithm: fingerprint.fingerprintAlgorithm,
        };
      } else if (target.localMetadata !== undefined) {
        localMetadata = {
          mimeType: target.localMetadata.mimeType,
          byteSize: target.localMetadata.byteSize,
          lastModifiedMs:
            target.localMetadata.lastModifiedMs === null
              ? null
              : Math.trunc(target.localMetadata.lastModifiedMs),
          durationMs:
            target.durationMs !== undefined
              ? target.durationMs
              : target.localMetadata.durationMs,
          contentFingerprintSha256:
            target.localMetadata.contentFingerprintSha256 === null
              ? null
              : target.localMetadata.contentFingerprintSha256.toLowerCase(),
          fingerprintAlgorithm: target.localMetadata.fingerprintAlgorithm,
        };
      } else {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          'local-media import target requires either localFile or localMetadata.',
          'برای افزودن فایل محلی ارائه فایل یا فراداده معتبر الزامی است.',
        );
      }

      const onDuplicateMediaSource: DuplicateMediaSourcePolicy =
        target.onDuplicateMediaSource ?? 'reuse-active';

      return {
        mode: 'create-new',
        onDuplicateMediaSource,
        buildMediaSource: (id: string, nowIso: string): MediaSource => ({
          id,
          workspaceId,
          title: target.title,
          kind: 'local-media',
          sourceUrl: null,
          localFileName: target.localFileName,
          onlineMetadata: null,
          localMetadata,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        }),
      };
    }

    // kind === 'pasted-transcript': always creates a distinct MediaSource.
    return {
      mode: 'create-new',
      onDuplicateMediaSource: 'create-separate',
      buildMediaSource: (id: string, nowIso: string): MediaSource => ({
        id,
        workspaceId,
        title: target.title,
        kind: 'pasted-transcript',
        sourceUrl: null,
        localFileName: null,
        onlineMetadata: null,
        localMetadata: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      }),
    };
  }
}
