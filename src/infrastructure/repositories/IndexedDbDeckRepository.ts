import {
  createArchivedMetadata,
  isMediaSourceActive,
  type Deck,
  type IDeckRepository,
} from '../../domain';
import {type IndexedDbUnitOfWork, StorageError} from '../database';
import {isValidMediaSource} from './mediaRecordValidators';
import {
  isValidDeck,
  sortByCreatedAtThenId,
  toCleanDeck,
} from './studyRecordValidators';
import {
  isNonEmptyString,
  isValidIsoTimestamp,
  isValidWorkspace,
} from './workspaceRecordValidators';

/**
 * IndexedDB implementation of IDeckRepository backed by Schema v2 `decks`,
 * `workspaces`, and `mediaSources` stores via IndexedDbUnitOfWork.
 */
export class IndexedDbDeckRepository implements IDeckRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async listByWorkspace(workspaceId: string): Promise<readonly Deck[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['decks'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'decks',
          'by_workspace_id',
          workspaceId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidDeck(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listDecksByWorkspace',
              `Stored Deck record in workspace "${workspaceId}" is malformed.`,
            );
          }
          return toCleanDeck(raw);
        });

        return sortByCreatedAtThenId(validated);
      },
    );
  }

  public async listActiveByWorkspace(
    workspaceId: string,
  ): Promise<readonly Deck[]> {
    const decks = await this.listByWorkspace(workspaceId);
    return decks.filter((deck) => !deck.archive.isArchived);
  }

  public async findById(id: string): Promise<Deck | null> {
    if (!isNonEmptyString(id)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['decks'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('decks', id);
        if (record === undefined) {
          return null;
        }
        if (!isValidDeck(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findDeckById',
            `Stored Deck record "${id}" is malformed.`,
          );
        }
        return toCleanDeck(record);
      },
    );
  }

  public async findByWorkspaceAndId(
    workspaceId: string,
    deckId: string,
  ): Promise<Deck | null> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(deckId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['decks'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('decks', deckId);
        if (record === undefined) {
          return null;
        }
        if (!isValidDeck(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findDeckByWorkspaceAndId',
            `Stored Deck record "${deckId}" is malformed.`,
          );
        }
        if (record.workspaceId !== workspaceId) {
          return null;
        }
        return toCleanDeck(record);
      },
    );
  }

  public async saveDeck(deck: Deck): Promise<Deck> {
    if (!isValidDeck(deck)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveDeck',
        'Deck entity violates required fields or archive invariants.',
      );
    }

    const cleaned = toCleanDeck(deck);

    return this.unitOfWork.executeWithContext(
      ['decks', 'workspaces', 'mediaSources'],
      'readwrite',
      async (ctx) => {
        const [workspace, existingById, mediaSourceRaw] = await Promise.all([
          ctx.get<unknown>('workspaces', cleaned.workspaceId),
          ctx.get<unknown>('decks', cleaned.id),
          cleaned.mediaSourceId !== null
            ? ctx.get<unknown>('mediaSources', cleaned.mediaSourceId)
            : Promise.resolve(undefined),
        ]);

        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveDeck',
            `Workspace "${cleaned.workspaceId}" does not exist.`,
          );
        }

        let createdAtIso = cleaned.createdAtIso;
        let previousMediaSourceId: string | null = null;

        if (existingById !== undefined) {
          if (!isValidDeck(existingById)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveDeck',
              `Existing Deck "${cleaned.id}" is malformed.`,
            );
          }
          if (existingById.workspaceId !== cleaned.workspaceId) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveDeck',
              `Cannot move Deck "${cleaned.id}" from workspace "${existingById.workspaceId}" to "${cleaned.workspaceId}".`,
            );
          }
          createdAtIso = existingById.createdAtIso;
          previousMediaSourceId = existingById.mediaSourceId;
        }

        if (cleaned.mediaSourceId !== null) {
          if (mediaSourceRaw === undefined) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveDeck',
              `Referenced MediaSource "${cleaned.mediaSourceId}" does not exist.`,
            );
          }
          if (!isValidMediaSource(mediaSourceRaw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveDeck',
              `Referenced MediaSource "${cleaned.mediaSourceId}" is malformed.`,
            );
          }
          if (mediaSourceRaw.workspaceId !== cleaned.workspaceId) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveDeck',
              `MediaSource "${cleaned.mediaSourceId}" belongs to a different workspace.`,
            );
          }
          const isNewOrChangedMediaLink =
            existingById === undefined ||
            previousMediaSourceId !== cleaned.mediaSourceId;
          if (isNewOrChangedMediaLink && !isMediaSourceActive(mediaSourceRaw)) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveDeck',
              `Cannot link Deck "${cleaned.id}" to archived MediaSource "${cleaned.mediaSourceId}".`,
            );
          }
        }

        const recordToSave: Deck = {
          ...cleaned,
          createdAtIso,
        };

        await ctx.put('decks', recordToSave);
        return recordToSave;
      },
    );
  }

  public async archiveDeck(
    workspaceId: string,
    deckId: string,
    archivedAtIso: string,
  ): Promise<Deck | null> {
    if (!isValidIsoTimestamp(archivedAtIso)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'archiveDeck',
        'archivedAtIso must be a valid ISO timestamp.',
      );
    }
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(deckId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['decks', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>('workspaces', workspaceId);
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          return null;
        }

        const existing = await ctx.get<unknown>('decks', deckId);
        if (existing === undefined) {
          return null;
        }
        if (!isValidDeck(existing)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'archiveDeck',
            `Stored Deck "${deckId}" is malformed.`,
          );
        }
        if (existing.workspaceId !== workspaceId) {
          return null;
        }

        const archived: Deck = {
          ...toCleanDeck(existing),
          archive: createArchivedMetadata(archivedAtIso),
          updatedAtIso: archivedAtIso.trim(),
        };

        await ctx.put('decks', archived);
        return archived;
      },
    );
  }
}
