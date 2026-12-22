import type {SchedulingState} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
} from '../database';
import {
  isValidFlashcard,
  isValidSchedulingState,
  toCleanSchedulingState,
} from './studyRecordValidators';
import {isNonEmptyString, isValidWorkspace} from './workspaceRecordValidators';

/**
 * IndexedDB repository for the `schedulingStates` object store.
 * Preserves the strict 1:1 unique relationship between a Flashcard and its
 * current FSRS scheduling projection without implementing FSRS calculations.
 */
export class IndexedDbSchedulingStateRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async getByFlashcardId(
    flashcardId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<SchedulingState | null> {
    if (!isNonEmptyString(flashcardId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['schedulingStates'],
      'readonly',
      async (ctx) => {
        const record = await ctx.getByIndex<unknown>(
          'schedulingStates',
          'by_flashcard_id',
          flashcardId,
        );
        if (record === undefined) {
          return null;
        }
        if (!isValidSchedulingState(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'getSchedulingState',
            `Stored SchedulingState for flashcard "${flashcardId}" is malformed.`,
          );
        }
        return toCleanSchedulingState(record);
      },
      parentContext,
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly SchedulingState[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['schedulingStates'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'schedulingStates',
          'by_workspace_id',
          workspaceId,
        );
        return rawRecords.map((raw) => {
          if (!isValidSchedulingState(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listSchedulingStatesByWorkspace',
              `Stored SchedulingState record in workspace "${workspaceId}" is malformed.`,
            );
          }
          return toCleanSchedulingState(raw);
        });
      },
      parentContext,
    );
  }

  public async save(
    state: SchedulingState,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<SchedulingState> {
    if (!isValidSchedulingState(state)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveSchedulingState',
        'SchedulingState violates required fields, algorithm, or FSRS snapshot invariants.',
      );
    }

    const cleaned = toCleanSchedulingState(state);

    return this.unitOfWork.executeWithContext(
      ['schedulingStates', 'flashcards', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          cleaned.workspaceId,
        );
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveSchedulingState',
            `Workspace "${cleaned.workspaceId}" does not exist.`,
          );
        }

        const flashcard = await ctx.get<unknown>(
          'flashcards',
          cleaned.flashcardId,
        );
        if (flashcard === undefined || !isValidFlashcard(flashcard)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveSchedulingState',
            `Referenced Flashcard "${cleaned.flashcardId}" does not exist.`,
          );
        }
        if (flashcard.workspaceId !== cleaned.workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveSchedulingState',
            `Flashcard "${cleaned.flashcardId}" belongs to a different workspace.`,
          );
        }

        const existingById = await ctx.get<unknown>(
          'schedulingStates',
          cleaned.id,
        );
        if (existingById !== undefined) {
          if (!isValidSchedulingState(existingById)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveSchedulingState',
              `Existing SchedulingState "${cleaned.id}" is malformed.`,
            );
          }
          if (
            existingById.workspaceId !== cleaned.workspaceId ||
            existingById.flashcardId !== cleaned.flashcardId
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveSchedulingState',
              'Cannot reassign SchedulingState workspaceId or flashcardId.',
            );
          }
        }

        const existingByFlashcard = await ctx.getByIndex<unknown>(
          'schedulingStates',
          'by_flashcard_id',
          cleaned.flashcardId,
        );
        if (existingByFlashcard !== undefined) {
          if (!isValidSchedulingState(existingByFlashcard)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveSchedulingState',
              `Existing SchedulingState for flashcard "${cleaned.flashcardId}" is malformed.`,
            );
          }
          if (existingByFlashcard.id !== cleaned.id) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveSchedulingState',
              `Flashcard "${cleaned.flashcardId}" already has a SchedulingState under id "${existingByFlashcard.id}".`,
            );
          }
        }

        await ctx.put('schedulingStates', cleaned);
        return cleaned;
      },
      parentContext,
    );
  }
}
