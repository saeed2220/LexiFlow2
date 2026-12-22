import {
  isMediaSourceActive,
  isTranscriptActive,
  TranscriptImportConflictError,
  type AtomicTranscriptImportInput,
  type ITranscriptImportRepository,
  type MediaSource,
  type PersistedTranscriptImport,
  type Transcript,
  type TranscriptSegment,
} from '../../domain';
import {type IndexedDbUnitOfWork, StorageError} from '../database';
import {
  isValidMediaSource,
  isValidTranscript,
  isValidTranscriptSegment,
  sortTranscriptSegments,
  sortTranscriptsByVersion,
  toCleanMediaSource,
  toCleanTranscript,
  toCleanTranscriptSegment,
  validateTranscriptSegmentCollection,
} from './mediaRecordValidators';
import {sortByCreatedAtThenId} from './studyRecordValidators';
import {isNonEmptyString, isValidWorkspace} from './workspaceRecordValidators';

/**
 * Single-transaction IndexedDB implementation of `ITranscriptImportRepository`.
 *
 * Atomicity invariants:
 * - Executes across `['workspaces', 'mediaSources', 'transcripts', 'transcriptSegments']`
 *   in a single `'readwrite'` transaction via `IndexedDbUnitOfWork.executeWithContext`.
 * - Performs zero unrelated async work (no parsing, hashing, fingerprinting, or timers)
 *   while the transaction is active.
 * - Uses `ctx.add` for all newly created `MediaSource`, `Transcript`, and
 *   `TranscriptSegment` records so primary-key collisions never silently overwrite.
 * - Uses `ctx.put` exclusively to deactivate previously active sibling transcripts
 *   when creating a new active version on an existing `MediaSource`.
 */
export class IndexedDbTranscriptImportRepository
  implements ITranscriptImportRepository
{
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async importMediaAndTranscript(
    input: AtomicTranscriptImportInput,
  ): Promise<PersistedTranscriptImport> {
    if (!isNonEmptyString(input.workspaceId)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'importMediaAndTranscript',
        'workspaceId must be a non-empty string.',
      );
    }

    const workspaceId = input.workspaceId.trim();

    if (!isValidTranscript(input.transcript)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'importMediaAndTranscript',
        'Transcript entity violates required fields, version, segmentCount, or archive invariants.',
      );
    }

    const cleanedTranscript = toCleanTranscript(input.transcript);
    if (cleanedTranscript.workspaceId !== workspaceId) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'importMediaAndTranscript',
        `Transcript "${cleanedTranscript.id}" workspace "${cleanedTranscript.workspaceId}" does not match import workspace "${workspaceId}".`,
      );
    }

    const segmentValidation = validateTranscriptSegmentCollection(
      cleanedTranscript,
      input.segments,
    );
    if (!segmentValidation.ok) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'importMediaAndTranscript',
        segmentValidation.message,
      );
    }
    const cleanedSegments = segmentValidation.cleaned;

    let cleanedNewMediaSource: MediaSource | null = null;
    if (input.target.mode === 'create-new') {
      if (!isValidMediaSource(input.target.mediaSource)) {
        throw new StorageError(
          'CONSTRAINT_VIOLATION',
          'importMediaAndTranscript',
          'MediaSource entity violates required fields, URL safety, metadata discriminants, or archive invariants.',
        );
      }
      const candidateMedia = toCleanMediaSource(input.target.mediaSource);
      if (candidateMedia.workspaceId !== workspaceId) {
        throw new StorageError(
          'CONSTRAINT_VIOLATION',
          'importMediaAndTranscript',
          `MediaSource "${candidateMedia.id}" belongs to workspace "${candidateMedia.workspaceId}" instead of "${workspaceId}".`,
        );
      }
      if (!isMediaSourceActive(candidateMedia)) {
        throw new StorageError(
          'CONSTRAINT_VIOLATION',
          'importMediaAndTranscript',
          'Cannot import a transcript with an already-archived new MediaSource.',
        );
      }
      if (cleanedTranscript.mediaSourceId !== candidateMedia.id) {
        throw new StorageError(
          'CONSTRAINT_VIOLATION',
          'importMediaAndTranscript',
          `Transcript mediaSourceId "${cleanedTranscript.mediaSourceId}" does not match new MediaSource "${candidateMedia.id}".`,
        );
      }
      if (
        cleanedTranscript.versionNumber !== 1 ||
        cleanedTranscript.parentTranscriptId !== null
      ) {
        throw new StorageError(
          'CONSTRAINT_VIOLATION',
          'importMediaAndTranscript',
          'Initial transcript for a new MediaSource must be version 1 with null parentTranscriptId.',
        );
      }
      cleanedNewMediaSource = candidateMedia;
    } else {
      if (!isNonEmptyString(input.target.mediaSourceId)) {
        throw new StorageError(
          'CONSTRAINT_VIOLATION',
          'importMediaAndTranscript',
          'Target mediaSourceId must be non-empty when attaching to an existing MediaSource.',
        );
      }
      if (cleanedTranscript.mediaSourceId !== input.target.mediaSourceId.trim()) {
        throw new StorageError(
          'CONSTRAINT_VIOLATION',
          'importMediaAndTranscript',
          `Transcript mediaSourceId "${cleanedTranscript.mediaSourceId}" does not match target MediaSource "${input.target.mediaSourceId}".`,
        );
      }
    }

    let conflictError: TranscriptImportConflictError | null = null;

    try {
      return await this.unitOfWork.executeWithContext(
        ['workspaces', 'mediaSources', 'transcripts', 'transcriptSegments'],
        'readwrite',
        async (ctx) => {
        const workspaceRaw = await ctx.get<unknown>('workspaces', workspaceId);
        if (workspaceRaw === undefined || !isValidWorkspace(workspaceRaw)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'importMediaAndTranscript',
            `Workspace "${workspaceId}" does not exist.`,
          );
        }

        let resolvedMediaSource: MediaSource;
        let isNewMediaSource = false;

        if (input.target.mode === 'attach-to-existing') {
          const existingMediaRaw = await ctx.get<unknown>(
            'mediaSources',
            input.target.mediaSourceId.trim(),
          );
          if (existingMediaRaw === undefined) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'importMediaAndTranscript',
              `Target MediaSource "${input.target.mediaSourceId}" does not exist.`,
            );
          }
          if (!isValidMediaSource(existingMediaRaw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'importMediaAndTranscript',
              `Stored MediaSource "${input.target.mediaSourceId}" is malformed.`,
            );
          }
          if (existingMediaRaw.workspaceId !== workspaceId) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'importMediaAndTranscript',
              `MediaSource "${input.target.mediaSourceId}" belongs to a different workspace.`,
            );
          }
          if (!isMediaSourceActive(existingMediaRaw)) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'importMediaAndTranscript',
              `Cannot import a transcript onto archived MediaSource "${input.target.mediaSourceId}".`,
            );
          }
          resolvedMediaSource = toCleanMediaSource(existingMediaRaw);
        } else {
          const newMedia = cleanedNewMediaSource!;
          const duplicatePolicy = input.target.onDuplicateMediaSource;
          let duplicateActiveMedia: MediaSource | null = null;

          if (
            newMedia.kind !== 'pasted-transcript' &&
            duplicatePolicy !== 'create-separate'
          ) {
            if (newMedia.kind === 'online-url' && newMedia.sourceUrl !== null) {
              const rawMatches = await ctx.getAllByIndex<unknown>(
                'mediaSources',
                'by_workspace_source_url',
                [workspaceId, newMedia.sourceUrl],
              );
              const activeMatches: MediaSource[] = [];
              for (const raw of rawMatches) {
                if (!isValidMediaSource(raw)) {
                  throw new StorageError(
                    'CORRUPT_RECORD',
                    'importMediaAndTranscript',
                    `Stored MediaSource record for sourceUrl "${newMedia.sourceUrl}" is malformed.`,
                  );
                }
                if (
                  raw.workspaceId === workspaceId &&
                  raw.kind === 'online-url' &&
                  isMediaSourceActive(raw)
                ) {
                  activeMatches.push(toCleanMediaSource(raw));
                }
              }
              if (activeMatches.length > 0) {
                duplicateActiveMedia =
                  sortByCreatedAtThenId(activeMatches)[0] ?? null;
              }
            } else if (
              newMedia.kind === 'local-media' &&
              newMedia.localMetadata !== null &&
              newMedia.localMetadata.fingerprintAlgorithm === 'partial-sha256-v1' &&
              newMedia.localMetadata.contentFingerprintSha256 !== null
            ) {
              const targetDigest =
                newMedia.localMetadata.contentFingerprintSha256.toLowerCase();
              const targetByteSize = newMedia.localMetadata.byteSize;
              const rawLocals = await ctx.getAllByIndex<unknown>(
                'mediaSources',
                'by_workspace_kind',
                [workspaceId, 'local-media'],
              );
              const activeMatches: MediaSource[] = [];
              for (const raw of rawLocals) {
                if (!isValidMediaSource(raw)) {
                  throw new StorageError(
                    'CORRUPT_RECORD',
                    'importMediaAndTranscript',
                    `Stored local-media MediaSource in workspace "${workspaceId}" is malformed.`,
                  );
                }
                if (
                  raw.workspaceId === workspaceId &&
                  raw.kind === 'local-media' &&
                  isMediaSourceActive(raw) &&
                  raw.localMetadata !== null &&
                  raw.localMetadata.fingerprintAlgorithm === 'partial-sha256-v1' &&
                  raw.localMetadata.contentFingerprintSha256 !== null &&
                  raw.localMetadata.contentFingerprintSha256.toLowerCase() ===
                    targetDigest &&
                  raw.localMetadata.byteSize === targetByteSize
                ) {
                  activeMatches.push(toCleanMediaSource(raw));
                }
              }
              if (activeMatches.length > 0) {
                duplicateActiveMedia =
                  sortByCreatedAtThenId(activeMatches)[0] ?? null;
              }
            }
          }

          if (duplicateActiveMedia !== null) {
            if (duplicatePolicy === 'reject') {
              conflictError = new TranscriptImportConflictError(
                'DUPLICATE_MEDIA_SOURCE',
                `Active MediaSource "${duplicateActiveMedia.id}" already matches the imported media source.`,
                'این منبع رسانه پیش‌تر در فضای کار ثبت شده است.',
                {existingMediaSourceId: duplicateActiveMedia.id},
              );
              throw conflictError;
            }
            resolvedMediaSource = duplicateActiveMedia;
          } else {
            resolvedMediaSource = newMedia;
            isNewMediaSource = true;
          }
        }

        if (isNewMediaSource) {
          const writes: Array<Promise<IDBValidKey>> = [
            ctx.add('mediaSources', resolvedMediaSource),
            ctx.add('transcripts', cleanedTranscript),
            ...cleanedSegments.map((segment) =>
              ctx.add('transcriptSegments', segment),
            ),
          ];
          await Promise.all(writes);

          return {
            status: 'created',
            mediaSource: resolvedMediaSource,
            transcript: cleanedTranscript,
            segments: cleanedSegments,
          };
        }

        // Existing active MediaSource path: resolve duplicate transcript hash & version lineage.
        const [hashMatchesRaw, allSiblingsRaw] = await Promise.all([
          ctx.getAllByIndex<unknown>('transcripts', 'by_media_lang_hash', [
            resolvedMediaSource.id,
            cleanedTranscript.language,
            cleanedTranscript.contentHash,
          ]),
          ctx.getAllByIndex<unknown>(
            'transcripts',
            'by_media_source_id',
            resolvedMediaSource.id,
          ),
        ]);

        const siblingMap = new Map<string, Transcript>();
        for (const rawSibling of allSiblingsRaw) {
          if (!isValidTranscript(rawSibling)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'importMediaAndTranscript',
              `Stored Transcript record for MediaSource "${resolvedMediaSource.id}" is malformed.`,
            );
          }
          const cleanSibling = toCleanTranscript(rawSibling);
          if (
            cleanSibling.workspaceId === workspaceId &&
            cleanSibling.language === cleanedTranscript.language
          ) {
            siblingMap.set(cleanSibling.id, cleanSibling);
          }
        }

        const matchedHashes: Transcript[] = [];
        for (const rawMatch of hashMatchesRaw) {
          if (!isValidTranscript(rawMatch)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'importMediaAndTranscript',
              `Stored Transcript record for hash "${cleanedTranscript.contentHash}" is malformed.`,
            );
          }
          const cleanMatch = toCleanTranscript(rawMatch);
          if (
            cleanMatch.workspaceId === workspaceId &&
            cleanMatch.mediaSourceId === resolvedMediaSource.id &&
            cleanMatch.language === cleanedTranscript.language &&
            cleanMatch.contentHash === cleanedTranscript.contentHash
          ) {
            matchedHashes.push(cleanMatch);
          }
        }

        const sortedSiblings = sortTranscriptsByVersion(
          Array.from(siblingMap.values()),
        );
        const sortedMatches = sortTranscriptsByVersion(matchedHashes);
        const nonArchivedMatches = sortedMatches.filter(
          (t) => !t.archive.isArchived,
        );
        const archivedMatches = sortedMatches.filter(
          (t) => t.archive.isArchived,
        );

        if (nonArchivedMatches.length > 0) {
          const activeMatch =
            nonArchivedMatches.find((t) => isTranscriptActive(t)) ??
            nonArchivedMatches[nonArchivedMatches.length - 1]!;

          if (input.onDuplicateTranscript === 'reject') {
            conflictError = new TranscriptImportConflictError(
              'DUPLICATE_TRANSCRIPT_CONTENT',
              `Transcript "${activeMatch.id}" with identical contentHash already exists for MediaSource "${resolvedMediaSource.id}".`,
              'این رونوشت پیش‌تر برای این رسانه ثبت شده است.',
              {
                existingMediaSourceId: resolvedMediaSource.id,
                existingTranscriptId: activeMatch.id,
              },
            );
            throw conflictError;
          }

          const rawExistingSegments = await ctx.getAllByIndex<unknown>(
            'transcriptSegments',
            'by_transcript_id',
            activeMatch.id,
          );
          const validatedSegments: TranscriptSegment[] = [];
          for (const rawSeg of rawExistingSegments) {
            if (!isValidTranscriptSegment(rawSeg)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'importMediaAndTranscript',
                `Stored TranscriptSegment for Transcript "${activeMatch.id}" is malformed.`,
              );
            }
            if (rawSeg.workspaceId === workspaceId) {
              validatedSegments.push(toCleanTranscriptSegment(rawSeg));
            }
          }
          const sortedSegments = sortTranscriptSegments(validatedSegments);
          if (sortedSegments.length !== activeMatch.segmentCount) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'importMediaAndTranscript',
              `Stored segment count (${sortedSegments.length}) does not match Transcript "${activeMatch.id}" segmentCount (${activeMatch.segmentCount}).`,
            );
          }

          return {
            status: 'reused-existing',
            mediaSource: resolvedMediaSource,
            transcript: activeMatch,
            segments: sortedSegments,
          };
        }

        const maxVersionNumber = sortedSiblings.reduce(
          (max, item) => Math.max(max, item.versionNumber),
          0,
        );
        const nextVersionNumber = maxVersionNumber + 1;

        let parentTranscriptId: string | null = null;
        if (archivedMatches.length > 0) {
          parentTranscriptId =
            archivedMatches[archivedMatches.length - 1]!.id;
        } else if (sortedSiblings.length > 0) {
          const activeSibling = sortedSiblings.find((s) =>
            isTranscriptActive(s),
          );
          parentTranscriptId = activeSibling
            ? activeSibling.id
            : sortedSiblings[sortedSiblings.length - 1]!.id;
        }

        const shouldActivate =
          archivedMatches.length > 0 ? true : cleanedTranscript.isActiveVersion;

        const transcriptToCreate: Transcript = {
          ...cleanedTranscript,
          mediaSourceId: resolvedMediaSource.id,
          versionNumber: nextVersionNumber,
          parentTranscriptId,
          isActiveVersion: shouldActivate,
        };

        const writes: Array<Promise<IDBValidKey>> = [];
        if (shouldActivate) {
          for (const sibling of sortedSiblings) {
            if (sibling.isActiveVersion) {
              writes.push(
                ctx.put('transcripts', {
                  ...sibling,
                  isActiveVersion: false,
                  updatedAtIso: transcriptToCreate.updatedAtIso,
                }),
              );
            }
          }
        }

        writes.push(ctx.add('transcripts', transcriptToCreate));
        for (const segment of cleanedSegments) {
          writes.push(ctx.add('transcriptSegments', segment));
        }

        await Promise.all(writes);

        return {
          status: 'created',
          mediaSource: resolvedMediaSource,
          transcript: transcriptToCreate,
          segments: cleanedSegments,
        };
      },
    );
    } catch (error) {
      if (
        conflictError !== null &&
        (error === conflictError ||
          (error instanceof Error && error.cause === conflictError))
      ) {
        throw conflictError;
      }
      throw error;
    }
  }
}
