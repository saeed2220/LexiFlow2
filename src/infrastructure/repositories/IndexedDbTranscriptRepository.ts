import {
  createArchivedMetadata,
  isMediaSourceActive,
  isTranscriptActive,
  type CreatedTranscriptVersion,
  type ITranscriptRepository,
  type Transcript,
  type TranscriptLanguage,
  type TranscriptSegment,
} from '../../domain';
import {type IndexedDbUnitOfWork, StorageError} from '../database';
import {
  isValidMediaSource,
  isValidTranscript,
  sortTranscriptsByVersion,
  toCleanTranscript,
  validateTranscriptSegmentCollection,
} from './mediaRecordValidators';
import {
  isNonEmptyString,
  isValidIsoTimestamp,
  isValidWorkspace,
} from './workspaceRecordValidators';

/**
 * IndexedDB implementation of ITranscriptRepository backed by Schema v2
 * `transcripts` and `transcriptSegments` stores via IndexedDbUnitOfWork.
 */
export class IndexedDbTranscriptRepository implements ITranscriptRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async listByMediaSource(
    workspaceId: string,
    mediaSourceId: string,
    language?: TranscriptLanguage,
  ): Promise<readonly Transcript[]> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(mediaSourceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['transcripts'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'transcripts',
          'by_media_source_id',
          mediaSourceId,
        );

        const matched: Transcript[] = [];
        for (const raw of rawRecords) {
          if (!isValidTranscript(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listTranscriptsByMediaSource',
              `Stored Transcript record for MediaSource "${mediaSourceId}" is malformed.`,
            );
          }
          if (
            raw.workspaceId === workspaceId &&
            (language === undefined || raw.language === language)
          ) {
            matched.push(toCleanTranscript(raw));
          }
        }

        return sortTranscriptsByVersion(matched);
      },
    );
  }

  public async findById(id: string): Promise<Transcript | null> {
    if (!isNonEmptyString(id)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['transcripts'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('transcripts', id);
        if (record === undefined) {
          return null;
        }
        if (!isValidTranscript(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findTranscriptById',
            `Stored Transcript record "${id}" is malformed.`,
          );
        }
        return toCleanTranscript(record);
      },
    );
  }

  public async findByWorkspaceAndId(
    workspaceId: string,
    transcriptId: string,
  ): Promise<Transcript | null> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(transcriptId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['transcripts'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('transcripts', transcriptId);
        if (record === undefined) {
          return null;
        }
        if (!isValidTranscript(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findTranscriptByWorkspaceAndId',
            `Stored Transcript record "${transcriptId}" is malformed.`,
          );
        }
        if (record.workspaceId !== workspaceId) {
          return null;
        }
        return toCleanTranscript(record);
      },
    );
  }

  public async findActiveByMediaSource(
    workspaceId: string,
    mediaSourceId: string,
    language: TranscriptLanguage = 'en',
  ): Promise<Transcript | null> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(mediaSourceId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['transcripts'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'transcripts',
          'by_media_source_id',
          mediaSourceId,
        );

        const activeVersions: Transcript[] = [];
        for (const raw of rawRecords) {
          if (!isValidTranscript(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'findActiveTranscriptByMediaSource',
              `Stored Transcript record for MediaSource "${mediaSourceId}" is malformed.`,
            );
          }
          if (
            raw.workspaceId === workspaceId &&
            raw.language === language &&
            isTranscriptActive(raw)
          ) {
            activeVersions.push(toCleanTranscript(raw));
          }
        }

        if (activeVersions.length > 1) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findActiveTranscriptByMediaSource',
            `Multiple active transcripts exist for MediaSource "${mediaSourceId}" (${language}).`,
          );
        }

        return activeVersions[0] ?? null;
      },
    );
  }

  public async findByContentHash(
    workspaceId: string,
    mediaSourceId: string,
    language: TranscriptLanguage,
    contentHash: string,
  ): Promise<Transcript | null> {
    if (
      !isNonEmptyString(workspaceId) ||
      !isNonEmptyString(mediaSourceId) ||
      !isNonEmptyString(contentHash)
    ) {
      return null;
    }

    const trimmedHash = contentHash.trim();

    return this.unitOfWork.executeWithContext(
      ['transcripts'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'transcripts',
          'by_media_lang_hash',
          [mediaSourceId, language, trimmedHash],
        );

        const matched: Transcript[] = [];
        for (const raw of rawRecords) {
          if (!isValidTranscript(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'findTranscriptByContentHash',
              `Stored Transcript record for hash "${trimmedHash}" is malformed.`,
            );
          }
          if (raw.workspaceId === workspaceId) {
            matched.push(toCleanTranscript(raw));
          }
        }

        if (matched.length === 0) {
          return null;
        }

        const sorted = sortTranscriptsByVersion(matched);
        const activeMatch = sorted.find((t) => isTranscriptActive(t));
        return activeMatch ?? sorted[sorted.length - 1] ?? null;
      },
    );
  }

  public async createTranscriptVersion(
    transcript: Transcript,
    segments: readonly TranscriptSegment[],
  ): Promise<CreatedTranscriptVersion> {
    if (!isValidTranscript(transcript)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'createTranscriptVersion',
        'Transcript entity violates required fields, version, segmentCount, or archive invariants.',
      );
    }

    const cleanedTranscript = toCleanTranscript(transcript);
    const segmentValidation = validateTranscriptSegmentCollection(
      cleanedTranscript,
      segments,
    );
    if (!segmentValidation.ok) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'createTranscriptVersion',
        segmentValidation.message,
      );
    }
    const cleanedSegments = segmentValidation.cleaned;

    return this.unitOfWork.executeWithContext(
      ['transcripts', 'transcriptSegments', 'mediaSources', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const [workspaceRaw, mediaSourceRaw, existingById, siblingRaws] =
          await Promise.all([
            ctx.get<unknown>('workspaces', cleanedTranscript.workspaceId),
            ctx.get<unknown>('mediaSources', cleanedTranscript.mediaSourceId),
            ctx.get<unknown>('transcripts', cleanedTranscript.id),
            ctx.getAllByIndex<unknown>(
              'transcripts',
              'by_media_source_id',
              cleanedTranscript.mediaSourceId,
            ),
          ]);

        if (workspaceRaw === undefined || !isValidWorkspace(workspaceRaw)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createTranscriptVersion',
            `Workspace "${cleanedTranscript.workspaceId}" does not exist.`,
          );
        }

        if (
          mediaSourceRaw === undefined ||
          !isValidMediaSource(mediaSourceRaw)
        ) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createTranscriptVersion',
            `Referenced MediaSource "${cleanedTranscript.mediaSourceId}" does not exist.`,
          );
        }
        if (mediaSourceRaw.workspaceId !== cleanedTranscript.workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createTranscriptVersion',
            `MediaSource "${cleanedTranscript.mediaSourceId}" belongs to a different workspace.`,
          );
        }
        if (!isMediaSourceActive(mediaSourceRaw)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createTranscriptVersion',
            `Cannot create a transcript version for archived MediaSource "${cleanedTranscript.mediaSourceId}".`,
          );
        }

        if (existingById !== undefined) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createTranscriptVersion',
            `Transcript "${cleanedTranscript.id}" already exists; versions are immutable once created.`,
          );
        }

        const siblingMap = new Map<string, Transcript>();
        for (const rawSibling of siblingRaws) {
          if (!isValidTranscript(rawSibling)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'createTranscriptVersion',
              `Stored sibling Transcript for MediaSource "${cleanedTranscript.mediaSourceId}" is malformed.`,
            );
          }
          const cleanSibling = toCleanTranscript(rawSibling);
          siblingMap.set(cleanSibling.id, cleanSibling);

          if (
            cleanSibling.workspaceId === cleanedTranscript.workspaceId &&
            cleanSibling.language === cleanedTranscript.language &&
            cleanSibling.versionNumber === cleanedTranscript.versionNumber
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'createTranscriptVersion',
              `Transcript version ${cleanedTranscript.versionNumber} already exists for MediaSource "${cleanedTranscript.mediaSourceId}" (${cleanedTranscript.language}).`,
            );
          }
        }

        if (cleanedTranscript.parentTranscriptId !== null) {
          const parent =
            siblingMap.get(cleanedTranscript.parentTranscriptId) ??
            (await (async () => {
              const rawParent = await ctx.get<unknown>(
                'transcripts',
                cleanedTranscript.parentTranscriptId!,
              );
              if (rawParent === undefined) {
                return undefined;
              }
              if (!isValidTranscript(rawParent)) {
                throw new StorageError(
                  'CORRUPT_RECORD',
                  'createTranscriptVersion',
                  `Parent Transcript "${cleanedTranscript.parentTranscriptId}" is malformed.`,
                );
              }
              return toCleanTranscript(rawParent);
            })());

          if (parent === undefined) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'createTranscriptVersion',
              `Parent Transcript "${cleanedTranscript.parentTranscriptId}" does not exist.`,
            );
          }
          if (
            parent.workspaceId !== cleanedTranscript.workspaceId ||
            parent.mediaSourceId !== cleanedTranscript.mediaSourceId ||
            parent.language !== cleanedTranscript.language
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'createTranscriptVersion',
              `Parent Transcript "${parent.id}" does not belong to the same workspace, media source, and language.`,
            );
          }
          if (parent.versionNumber >= cleanedTranscript.versionNumber) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'createTranscriptVersion',
              `Parent Transcript "${parent.id}" (v${parent.versionNumber}) must precede child version v${cleanedTranscript.versionNumber}.`,
            );
          }
        }

        const updates: Array<Promise<IDBValidKey>> = [];

        if (cleanedTranscript.isActiveVersion) {
          for (const sibling of siblingMap.values()) {
            if (
              sibling.workspaceId === cleanedTranscript.workspaceId &&
              sibling.language === cleanedTranscript.language &&
              sibling.isActiveVersion
            ) {
              updates.push(
                ctx.put('transcripts', {
                  ...sibling,
                  isActiveVersion: false,
                  updatedAtIso: cleanedTranscript.updatedAtIso,
                }),
              );
            }
          }
        }

        updates.push(ctx.add('transcripts', cleanedTranscript));
        for (const segment of cleanedSegments) {
          updates.push(ctx.add('transcriptSegments', segment));
        }

        await Promise.all(updates);

        return {
          transcript: cleanedTranscript,
          segments: cleanedSegments,
        };
      },
    );
  }

  public async activateTranscript(
    workspaceId: string,
    transcriptId: string,
    activatedAtIso: string,
  ): Promise<Transcript> {
    if (!isValidIsoTimestamp(activatedAtIso)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'activateTranscript',
        'activatedAtIso must be a valid ISO timestamp.',
      );
    }
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(transcriptId)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'activateTranscript',
        'workspaceId and transcriptId must be non-empty.',
      );
    }

    const trimmedActivatedAt = activatedAtIso.trim();

    return this.unitOfWork.executeWithContext(
      ['transcripts', 'mediaSources', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const [workspaceRaw, targetRaw] = await Promise.all([
          ctx.get<unknown>('workspaces', workspaceId),
          ctx.get<unknown>('transcripts', transcriptId),
        ]);

        if (workspaceRaw === undefined || !isValidWorkspace(workspaceRaw)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'activateTranscript',
            `Workspace "${workspaceId}" does not exist.`,
          );
        }
        if (targetRaw === undefined) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'activateTranscript',
            `Transcript "${transcriptId}" does not exist.`,
          );
        }
        if (!isValidTranscript(targetRaw)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'activateTranscript',
            `Stored Transcript "${transcriptId}" is malformed.`,
          );
        }
        if (targetRaw.workspaceId !== workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'activateTranscript',
            `Transcript "${transcriptId}" belongs to a different workspace.`,
          );
        }
        if (targetRaw.archive.isArchived) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'activateTranscript',
            `Cannot activate archived Transcript "${transcriptId}".`,
          );
        }

        const mediaSourceRaw = await ctx.get<unknown>(
          'mediaSources',
          targetRaw.mediaSourceId,
        );
        if (
          mediaSourceRaw === undefined ||
          !isValidMediaSource(mediaSourceRaw) ||
          mediaSourceRaw.workspaceId !== workspaceId
        ) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'activateTranscript',
            `Referenced MediaSource "${targetRaw.mediaSourceId}" is missing or belongs to another workspace.`,
          );
        }

        const siblingRaws = await ctx.getAllByIndex<unknown>(
          'transcripts',
          'by_media_source_id',
          targetRaw.mediaSourceId,
        );

        const writes: Array<Promise<IDBValidKey>> = [];
        for (const rawSibling of siblingRaws) {
          if (!isValidTranscript(rawSibling)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'activateTranscript',
              `Stored sibling Transcript for MediaSource "${targetRaw.mediaSourceId}" is malformed.`,
            );
          }
          const sibling = toCleanTranscript(rawSibling);
          if (
            sibling.id !== targetRaw.id &&
            sibling.workspaceId === workspaceId &&
            sibling.language === targetRaw.language &&
            sibling.isActiveVersion
          ) {
            writes.push(
              ctx.put('transcripts', {
                ...sibling,
                isActiveVersion: false,
                updatedAtIso: trimmedActivatedAt,
              }),
            );
          }
        }

        const activated: Transcript = {
          ...toCleanTranscript(targetRaw),
          isActiveVersion: true,
          updatedAtIso: trimmedActivatedAt,
        };
        writes.push(ctx.put('transcripts', activated));
        await Promise.all(writes);
        return activated;
      },
    );
  }

  public async archiveTranscript(
    workspaceId: string,
    transcriptId: string,
    archivedAtIso: string,
  ): Promise<Transcript | null> {
    if (!isValidIsoTimestamp(archivedAtIso)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'archiveTranscript',
        'archivedAtIso must be a valid ISO timestamp.',
      );
    }
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(transcriptId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['transcripts', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const [workspaceRaw, existingRaw] = await Promise.all([
          ctx.get<unknown>('workspaces', workspaceId),
          ctx.get<unknown>('transcripts', transcriptId),
        ]);

        if (workspaceRaw === undefined || !isValidWorkspace(workspaceRaw)) {
          return null;
        }
        if (existingRaw === undefined) {
          return null;
        }
        if (!isValidTranscript(existingRaw)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'archiveTranscript',
            `Stored Transcript "${transcriptId}" is malformed.`,
          );
        }
        if (existingRaw.workspaceId !== workspaceId) {
          return null;
        }

        const archived: Transcript = {
          ...toCleanTranscript(existingRaw),
          isActiveVersion: false,
          archive: createArchivedMetadata(archivedAtIso),
          updatedAtIso: archivedAtIso.trim(),
        };

        await ctx.put('transcripts', archived);
        return archived;
      },
    );
  }
}
