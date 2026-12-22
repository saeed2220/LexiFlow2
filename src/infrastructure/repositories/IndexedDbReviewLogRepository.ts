import {validateResetEventChain, type ReviewLog, type SchedulingResetEvent} from '../../domain';
import {
  requestToPromise,
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
} from '../database';
import {
  cloneFsrsSchedulingSnapshot,
  isValidFlashcard,
  isValidReviewLog,
  isValidSchedulingResetEventRecord,
  isValidSchedulingState,
  sortReviewLogsChronologically,
  toCleanReviewLog,
  toCleanSchedulingResetEvent,
  toCleanSchedulingState,
} from './studyRecordValidators';
import {isNonEmptyString, isValidWorkspace} from './workspaceRecordValidators';

/**
 * Strictly append-only IndexedDB repository for the `reviewLogs` object store.
 *
 * Security & Integrity Invariant:
 * - Only `ctx.add('reviewLogs', ...)` is permitted on writes.
 * - Exposes no update, delete, or clear methods.
 */
export class IndexedDbReviewLogRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async listByFlashcard(
    flashcardId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly ReviewLog[]> {
    if (!isNonEmptyString(flashcardId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['reviewLogs'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'reviewLogs',
          'by_flashcard_id',
          flashcardId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidReviewLog(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listReviewLogs',
              `Stored ReviewLog record for flashcard "${flashcardId}" is malformed.`,
            );
          }
          return toCleanReviewLog(raw);
        });

        return sortReviewLogsChronologically(validated);
      },
      parentContext,
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly ReviewLog[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['reviewLogs'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'reviewLogs',
          'by_workspace_id',
          workspaceId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidReviewLog(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listReviewLogsByWorkspace',
              `Stored ReviewLog record in workspace "${workspaceId}" is malformed.`,
            );
          }
          return toCleanReviewLog(raw);
        });

        return sortReviewLogsChronologically(validated);
      },
      parentContext,
    );
  }

  public async listByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly ReviewLog[]> {
    if (!isNonEmptyString(workspaceId) || flashcardIds.length === 0) {
      return [];
    }

    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of flashcardIds) {
      if (!isNonEmptyString(id) || seen.has(id)) {
        continue;
      }
      seen.add(id);
      uniqueIds.push(id);
    }

    if (uniqueIds.length === 0) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['reviewLogs'],
      'readonly',
      async (ctx) => {
        const perCardRecords = await Promise.all(
          uniqueIds.map((flashcardId) =>
            ctx.getAllByIndex<unknown>(
              'reviewLogs',
              'by_flashcard_id',
              flashcardId,
            ),
          ),
        );

        const matched: ReviewLog[] = [];
        for (let i = 0; i < uniqueIds.length; i += 1) {
          const flashcardId = uniqueIds[i];
          for (const raw of perCardRecords[i]) {
            if (!isValidReviewLog(raw)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'listReviewLogsByFlashcardIds',
                `Stored ReviewLog record for flashcard "${flashcardId}" is malformed.`,
              );
            }
            if (raw.workspaceId === workspaceId) {
              matched.push(toCleanReviewLog(raw));
            }
          }
        }

        return sortReviewLogsChronologically(matched);
      },
      parentContext,
    );
  }

  public async countByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
    parentContext?: IndexedDbTransactionContext,
  ): Promise<Readonly<Record<string, number>>> {
    if (!isNonEmptyString(workspaceId) || flashcardIds.length === 0) {
      return {};
    }

    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of flashcardIds) {
      if (!isNonEmptyString(id) || seen.has(id)) {
        continue;
      }
      seen.add(id);
      uniqueIds.push(id);
    }

    if (uniqueIds.length === 0) {
      return {};
    }

    return this.unitOfWork.executeWithContext(
      ['reviewLogs', 'flashcards'],
      'readonly',
      async (ctx) => {
        const rawCards = await Promise.all(
          uniqueIds.map((id) => ctx.get<unknown>('flashcards', id)),
        );

        const authorizedIds: string[] = [];
        for (let i = 0; i < uniqueIds.length; i += 1) {
          const cardId = uniqueIds[i];
          const rawCard = rawCards[i];
          if (rawCard === undefined) {
            continue;
          }
          if (!isValidFlashcard(rawCard)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'countReviewLogsByFlashcardIds',
              `Stored Flashcard "${cardId}" is malformed.`,
            );
          }
          if (rawCard.workspaceId === workspaceId) {
            authorizedIds.push(cardId);
          }
        }

        if (authorizedIds.length === 0) {
          return {};
        }

        const logIndex = ctx.store('reviewLogs').index('by_flashcard_id');
        const counts = await Promise.all(
          authorizedIds.map((cardId) =>
            requestToPromise(
              logIndex.count(cardId),
              'indexCount(reviewLogs.by_flashcard_id)',
            ),
          ),
        );

        const result: Record<string, number> = {};
        for (let i = 0; i < authorizedIds.length; i += 1) {
          result[authorizedIds[i]] = counts[i];
        }
        return result;
      },
      parentContext,
    );
  }

  public async append(
    log: ReviewLog,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<void> {
    if (!isValidReviewLog(log)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'appendReviewLog',
        'ReviewLog violates required fields, schedulingEpoch, grade, or FSRS snapshot invariants.',
      );
    }

    const plainRecord: ReviewLog = {
      id: log.id,
      workspaceId: log.workspaceId,
      flashcardId: log.flashcardId,
      schedulingEpoch: log.schedulingEpoch,
      grade: log.grade,
      reviewedAtIso: log.reviewedAtIso,
      durationMs: log.durationMs,
      beforeSnapshot: cloneFsrsSchedulingSnapshot(log.beforeSnapshot),
      afterSnapshot: cloneFsrsSchedulingSnapshot(log.afterSnapshot),
    };

    await this.unitOfWork.executeWithContext(
      [
        'reviewLogs',
        'flashcards',
        'workspaces',
        'schedulingStates',
        'schedulingResetEvents',
      ],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          plainRecord.workspaceId,
        );
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendReviewLog',
            `Workspace "${plainRecord.workspaceId}" does not exist.`,
          );
        }

        const flashcard = await ctx.get<unknown>(
          'flashcards',
          plainRecord.flashcardId,
        );
        if (flashcard === undefined || !isValidFlashcard(flashcard)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendReviewLog',
            `Referenced Flashcard "${plainRecord.flashcardId}" does not exist.`,
          );
        }
        if (flashcard.workspaceId !== plainRecord.workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendReviewLog',
            `Flashcard "${plainRecord.flashcardId}" belongs to a different workspace.`,
          );
        }

        const [rawScheduling, rawResetEvents] = await Promise.all([
          ctx.getByIndex<unknown>(
            'schedulingStates',
            'by_flashcard_id',
            plainRecord.flashcardId,
          ),
          ctx.getAllByIndex<unknown>(
            'schedulingResetEvents',
            'by_flashcard_id',
            plainRecord.flashcardId,
          ),
        ]);

        const resetEvents: SchedulingResetEvent[] = [];
        for (const rawEvent of rawResetEvents) {
          if (!isValidSchedulingResetEventRecord(rawEvent)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'appendReviewLog',
              `Stored SchedulingResetEvent for flashcard "${plainRecord.flashcardId}" is malformed.`,
            );
          }
          if (rawEvent.workspaceId !== plainRecord.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'appendReviewLog',
              `SchedulingResetEvent "${rawEvent.id}" belongs to another workspace.`,
            );
          }
          resetEvents.push(toCleanSchedulingResetEvent(rawEvent));
        }

        const chainCheck = validateResetEventChain({
          flashcardId: plainRecord.flashcardId,
          resetEvents,
        });
        if (!chainCheck.valid) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'appendReviewLog',
            chainCheck.diagnostic.message,
          );
        }

        let activeEpoch = chainCheck.maxResetEpoch;
        if (rawScheduling !== undefined) {
          if (!isValidSchedulingState(rawScheduling)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'appendReviewLog',
              `Stored SchedulingState for flashcard "${plainRecord.flashcardId}" is malformed.`,
            );
          }
          const cleanScheduling = toCleanSchedulingState(rawScheduling);
          if (cleanScheduling.workspaceId !== plainRecord.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'appendReviewLog',
              `SchedulingState "${cleanScheduling.id}" belongs to another workspace.`,
            );
          }
          if (cleanScheduling.schedulingEpoch !== chainCheck.maxResetEpoch) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'appendReviewLog',
              `SchedulingState schedulingEpoch (${cleanScheduling.schedulingEpoch}) does not match active reset epoch (${chainCheck.maxResetEpoch}).`,
            );
          }
          activeEpoch = cleanScheduling.schedulingEpoch;
        }

        if (plainRecord.schedulingEpoch !== activeEpoch) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'appendReviewLog',
            `ReviewLog schedulingEpoch (${plainRecord.schedulingEpoch}) does not match active epoch (${activeEpoch}) for flashcard "${plainRecord.flashcardId}".`,
          );
        }

        await ctx.add('reviewLogs', plainRecord);
      },
      parentContext,
    );
  }
}
