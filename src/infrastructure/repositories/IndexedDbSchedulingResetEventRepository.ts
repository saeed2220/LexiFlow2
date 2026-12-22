import {
  validateResetEventChain,
  type ISchedulingResetEventRepository,
  type SchedulingResetEvent,
} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
} from '../database';
import {
  isValidFlashcard,
  isValidSchedulingResetEventRecord,
  sortSchedulingResetEvents,
  toCleanSchedulingResetEvent,
} from './studyRecordValidators';
import {isNonEmptyString, isValidWorkspace} from './workspaceRecordValidators';

/**
 * Strictly append-only IndexedDB repository for the `schedulingResetEvents`
 * object store (Schema v3).
 *
 * Security & Integrity Invariants:
 * - Only `ctx.add('schedulingResetEvents', ...)` is permitted on writes.
 * - Exposes no update, put, delete, or clear methods.
 * - Enforces contiguous per-flashcard epoch progression before appending.
 */
export class IndexedDbSchedulingResetEventRepository
  implements ISchedulingResetEventRepository
{
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async listByFlashcard(
    workspaceId: string,
    flashcardId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly SchedulingResetEvent[]> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(flashcardId)) {
      return [];
    }

    const trimmedWorkspaceId = workspaceId.trim();
    const trimmedFlashcardId = flashcardId.trim();

    return this.unitOfWork.executeWithContext(
      ['schedulingResetEvents'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'schedulingResetEvents',
          'by_flashcard_id',
          trimmedFlashcardId,
        );

        const validated: SchedulingResetEvent[] = [];
        for (const raw of rawRecords) {
          if (!isValidSchedulingResetEventRecord(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listSchedulingResetEventsByFlashcard',
              `Stored SchedulingResetEvent record for flashcard "${trimmedFlashcardId}" is malformed.`,
            );
          }
          if (raw.workspaceId === trimmedWorkspaceId) {
            validated.push(toCleanSchedulingResetEvent(raw));
          }
        }

        return sortSchedulingResetEvents(validated);
      },
      parentContext,
    );
  }

  public async listByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly SchedulingResetEvent[]> {
    if (!isNonEmptyString(workspaceId) || flashcardIds.length === 0) {
      return [];
    }

    const trimmedWorkspaceId = workspaceId.trim();
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of flashcardIds) {
      if (!isNonEmptyString(id)) {
        continue;
      }
      const trimmedId = id.trim();
      if (seen.has(trimmedId)) {
        continue;
      }
      seen.add(trimmedId);
      uniqueIds.push(trimmedId);
    }

    if (uniqueIds.length === 0) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['schedulingResetEvents'],
      'readonly',
      async (ctx) => {
        const perCardRecords = await Promise.all(
          uniqueIds.map((flashcardId) =>
            ctx.getAllByIndex<unknown>(
              'schedulingResetEvents',
              'by_flashcard_id',
              flashcardId,
            ),
          ),
        );

        const matched: SchedulingResetEvent[] = [];
        for (let i = 0; i < uniqueIds.length; i += 1) {
          const flashcardId = uniqueIds[i];
          for (const raw of perCardRecords[i]) {
            if (!isValidSchedulingResetEventRecord(raw)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'listSchedulingResetEventsByFlashcardIds',
                `Stored SchedulingResetEvent record for flashcard "${flashcardId}" is malformed.`,
              );
            }
            if (raw.workspaceId === trimmedWorkspaceId) {
              matched.push(toCleanSchedulingResetEvent(raw));
            }
          }
        }

        return sortSchedulingResetEvents(matched);
      },
      parentContext,
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly SchedulingResetEvent[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    const trimmedWorkspaceId = workspaceId.trim();

    return this.unitOfWork.executeWithContext(
      ['schedulingResetEvents'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'schedulingResetEvents',
          'by_workspace_id',
          trimmedWorkspaceId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidSchedulingResetEventRecord(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listSchedulingResetEventsByWorkspace',
              `Stored SchedulingResetEvent record in workspace "${trimmedWorkspaceId}" is malformed.`,
            );
          }
          return toCleanSchedulingResetEvent(raw);
        });

        return sortSchedulingResetEvents(validated);
      },
      parentContext,
    );
  }

  public async append(
    event: SchedulingResetEvent,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<SchedulingResetEvent> {
    if (!isValidSchedulingResetEventRecord(event)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'appendSchedulingResetEvent',
        'SchedulingResetEvent violates required epoch, snapshot, or audit invariants.',
      );
    }

    const cleanEvent = toCleanSchedulingResetEvent(event);

    await this.unitOfWork.executeWithContext(
      ['schedulingResetEvents', 'flashcards', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          cleanEvent.workspaceId,
        );
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendSchedulingResetEvent',
            `Workspace "${cleanEvent.workspaceId}" does not exist.`,
          );
        }

        const flashcard = await ctx.get<unknown>(
          'flashcards',
          cleanEvent.flashcardId,
        );
        if (flashcard === undefined || !isValidFlashcard(flashcard)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendSchedulingResetEvent',
            `Referenced Flashcard "${cleanEvent.flashcardId}" does not exist.`,
          );
        }
        if (flashcard.workspaceId !== cleanEvent.workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendSchedulingResetEvent',
            `Flashcard "${cleanEvent.flashcardId}" belongs to a different workspace.`,
          );
        }

        const rawExisting = await ctx.getAllByIndex<unknown>(
          'schedulingResetEvents',
          'by_flashcard_id',
          cleanEvent.flashcardId,
        );
        const existingEvents: SchedulingResetEvent[] = [];
        for (const raw of rawExisting) {
          if (!isValidSchedulingResetEventRecord(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'appendSchedulingResetEvent',
              `Existing SchedulingResetEvent record for flashcard "${cleanEvent.flashcardId}" is malformed.`,
            );
          }
          if (raw.workspaceId !== cleanEvent.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'appendSchedulingResetEvent',
              `Existing SchedulingResetEvent "${raw.id}" belongs to another workspace.`,
            );
          }
          existingEvents.push(toCleanSchedulingResetEvent(raw));
        }

        const chainCheck = validateResetEventChain({
          flashcardId: cleanEvent.flashcardId,
          resetEvents: [...existingEvents, cleanEvent],
        });
        if (!chainCheck.valid) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendSchedulingResetEvent',
            chainCheck.diagnostic.message,
          );
        }

        await ctx.add('schedulingResetEvents', cleanEvent);
      },
      parentContext,
    );

    return cleanEvent;
  }
}
