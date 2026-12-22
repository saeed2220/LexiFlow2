import {
  createArchivedMetadata,
  isMediaSourceActive,
  normalizeMediaSourceUrl,
  type IMediaSourceRepository,
  type MediaSource,
  type MediaSourceKind,
} from '../../domain';
import {type IndexedDbUnitOfWork, StorageError} from '../database';
import {isValidMediaSource, toCleanMediaSource} from './mediaRecordValidators';
import {sortByCreatedAtThenId} from './studyRecordValidators';
import {
  isNonEmptyString,
  isValidIsoTimestamp,
  isValidWorkspace,
} from './workspaceRecordValidators';

const VALID_KINDS: ReadonlySet<string> = new Set<MediaSourceKind>([
  'online-url',
  'local-media',
  'pasted-transcript',
]);

/**
 * IndexedDB implementation of IMediaSourceRepository backed by Schema v2 `mediaSources` store.
 */
export class IndexedDbMediaSourceRepository implements IMediaSourceRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async listByWorkspace(
    workspaceId: string,
  ): Promise<readonly MediaSource[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['mediaSources'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'mediaSources',
          'by_workspace_id',
          workspaceId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidMediaSource(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listMediaSourcesByWorkspace',
              `Stored MediaSource record in workspace "${workspaceId}" is malformed.`,
            );
          }
          return toCleanMediaSource(raw);
        });

        return sortByCreatedAtThenId(validated);
      },
    );
  }

  public async listActiveByWorkspace(
    workspaceId: string,
  ): Promise<readonly MediaSource[]> {
    const all = await this.listByWorkspace(workspaceId);
    return all.filter((item) => isMediaSourceActive(item));
  }

  public async listByWorkspaceAndKind(
    workspaceId: string,
    kind: MediaSourceKind,
  ): Promise<readonly MediaSource[]> {
    if (!isNonEmptyString(workspaceId) || !VALID_KINDS.has(kind)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['mediaSources'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'mediaSources',
          'by_workspace_kind',
          [workspaceId, kind],
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidMediaSource(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listMediaSourcesByWorkspaceAndKind',
              `Stored MediaSource record for (${workspaceId}, ${kind}) is malformed.`,
            );
          }
          return toCleanMediaSource(raw);
        });

        return sortByCreatedAtThenId(validated);
      },
    );
  }

  public async findById(id: string): Promise<MediaSource | null> {
    if (!isNonEmptyString(id)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['mediaSources'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('mediaSources', id);
        if (record === undefined) {
          return null;
        }
        if (!isValidMediaSource(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findMediaSourceById',
            `Stored MediaSource record "${id}" is malformed.`,
          );
        }
        return toCleanMediaSource(record);
      },
    );
  }

  public async findByWorkspaceAndId(
    workspaceId: string,
    mediaSourceId: string,
  ): Promise<MediaSource | null> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(mediaSourceId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['mediaSources'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('mediaSources', mediaSourceId);
        if (record === undefined) {
          return null;
        }
        if (!isValidMediaSource(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findMediaSourceByWorkspaceAndId',
            `Stored MediaSource record "${mediaSourceId}" is malformed.`,
          );
        }
        if (record.workspaceId !== workspaceId) {
          return null;
        }
        return toCleanMediaSource(record);
      },
    );
  }

  public async findByWorkspaceAndSourceUrl(
    workspaceId: string,
    normalizedSourceUrl: string,
  ): Promise<MediaSource | null> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(normalizedSourceUrl)) {
      return null;
    }

    const normalized = normalizeMediaSourceUrl(normalizedSourceUrl);
    if (normalized === null) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['mediaSources'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'mediaSources',
          'by_workspace_source_url',
          [workspaceId, normalized],
        );

        const matches: MediaSource[] = [];
        for (const raw of rawRecords) {
          if (!isValidMediaSource(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'findMediaSourceByWorkspaceAndSourceUrl',
              `Stored MediaSource record for source URL "${normalized}" is malformed.`,
            );
          }
          if (raw.kind === 'online-url') {
            matches.push(toCleanMediaSource(raw));
          }
        }

        if (matches.length === 0) {
          return null;
        }

        const sorted = sortByCreatedAtThenId(matches);
        const activeMatch = sorted.find((item) => isMediaSourceActive(item));
        return activeMatch ?? sorted[sorted.length - 1] ?? null;
      },
    );
  }

  public async saveMediaSource(mediaSource: MediaSource): Promise<MediaSource> {
    if (!isValidMediaSource(mediaSource)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveMediaSource',
        'MediaSource entity violates required fields, URL safety, metadata discriminants, or archive invariants.',
      );
    }

    const cleaned = toCleanMediaSource(mediaSource);

    return this.unitOfWork.executeWithContext(
      ['mediaSources', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          cleaned.workspaceId,
        );
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveMediaSource',
            `Workspace "${cleaned.workspaceId}" does not exist.`,
          );
        }

        const existingById = await ctx.get<unknown>('mediaSources', cleaned.id);
        let createdAtIso = cleaned.createdAtIso;

        if (existingById !== undefined) {
          if (!isValidMediaSource(existingById)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveMediaSource',
              `Existing MediaSource "${cleaned.id}" is malformed.`,
            );
          }
          if (existingById.workspaceId !== cleaned.workspaceId) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveMediaSource',
              `Cannot move MediaSource "${cleaned.id}" from workspace "${existingById.workspaceId}" to "${cleaned.workspaceId}".`,
            );
          }
          if (existingById.kind !== cleaned.kind) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveMediaSource',
              `Cannot change MediaSource "${cleaned.id}" kind from "${existingById.kind}" to "${cleaned.kind}".`,
            );
          }
          createdAtIso = existingById.createdAtIso;
        }

        const recordToSave: MediaSource = {
          ...cleaned,
          createdAtIso,
        };

        await ctx.put('mediaSources', recordToSave);
        return recordToSave;
      },
    );
  }

  public async archiveMediaSource(
    workspaceId: string,
    mediaSourceId: string,
    archivedAtIso: string,
  ): Promise<MediaSource | null> {
    if (!isValidIsoTimestamp(archivedAtIso)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'archiveMediaSource',
        'archivedAtIso must be a valid ISO timestamp.',
      );
    }
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(mediaSourceId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['mediaSources', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>('workspaces', workspaceId);
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          return null;
        }

        const existing = await ctx.get<unknown>('mediaSources', mediaSourceId);
        if (existing === undefined) {
          return null;
        }
        if (!isValidMediaSource(existing)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'archiveMediaSource',
            `Stored MediaSource "${mediaSourceId}" is malformed.`,
          );
        }
        if (existing.workspaceId !== workspaceId) {
          return null;
        }

        const archived: MediaSource = {
          ...toCleanMediaSource(existing),
          archive: createArchivedMetadata(archivedAtIso),
          updatedAtIso: archivedAtIso.trim(),
        };

        await ctx.put('mediaSources', archived);
        return archived;
      },
    );
  }
}
