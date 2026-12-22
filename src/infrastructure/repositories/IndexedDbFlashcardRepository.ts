import {
  createArchivedMetadata,
  createCanonicalResetEvent,
  createInitialFsrsSnapshot,
  FSRS6_REPLAY_FLOAT_TOLERANCE,
  Fsrs6ValidationError,
  isFlashcardActive,
  isValidSchedulingEpoch,
  normalizeFsrs6Timestamp,
  prepareNextResetEpoch,
  replayFsrs6LearningStep,
  scheduleFsrs6Review,
  SCHEDULING_RESET_REASONS,
  validateResetEventChain,
  type CreateFlashcardWithSchedulingStateInput,
  type CreateFlashcardWithSchedulingStateResult,
  type Flashcard,
  type Fsrs6ReplayDiagnosticCode,
  type FsrsSchedulingSnapshot,
  type IFlashcardRepository,
  type PreviousSnapshotCaptureStatus,
  type RecordReviewAtomicallyInput,
  type RecordReviewAtomicallyResult,
  type RecoverSchedulingProjectionAtomicallyInput,
  type RecoverSchedulingProjectionAtomicallyResult,
  type ResetFlashcardSchedulingAtomicallyInput,
  type ResetFlashcardSchedulingAtomicallyResult,
  type ReviewLog,
  type SchedulingResetEvent,
  type SchedulingState,
} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
} from '../database';
import {IndexedDbReviewLogRepository} from './IndexedDbReviewLogRepository';
import {IndexedDbSchedulingResetEventRepository} from './IndexedDbSchedulingResetEventRepository';
import {IndexedDbSchedulingStateRepository} from './IndexedDbSchedulingStateRepository';
import {
  cloneFsrsSchedulingSnapshot,
  isValidDeck,
  isValidFlashcard,
  isValidReviewLog,
  isValidSchedulingResetEventRecord,
  isValidSchedulingState,
  isValidVocabularyItem,
  isValidVocabularyOccurrence,
  sortByCreatedAtThenId,
  sortReviewLogsChronologically,
  toCleanFlashcard,
  toCleanReviewLog,
  toCleanSchedulingResetEvent,
  toCleanSchedulingState,
} from './studyRecordValidators';
import {
  isNonEmptyString,
  isValidIsoTimestamp,
  isValidWorkspace,
} from './workspaceRecordValidators';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function areSnapshotsEquivalent(
  a: FsrsSchedulingSnapshot,
  b: FsrsSchedulingSnapshot,
): boolean {
  if (a.state !== b.state || a.reps !== b.reps || a.lapses !== b.lapses) {
    return false;
  }
  if (
    Math.abs(a.stability - b.stability) > FSRS6_REPLAY_FLOAT_TOLERANCE ||
    Math.abs(a.difficulty - b.difficulty) > FSRS6_REPLAY_FLOAT_TOLERANCE ||
    Math.abs(a.elapsedDays - b.elapsedDays) > FSRS6_REPLAY_FLOAT_TOLERANCE ||
    Math.abs(a.scheduledDays - b.scheduledDays) > FSRS6_REPLAY_FLOAT_TOLERANCE
  ) {
    return false;
  }
  if (Date.parse(a.dueAtIso) !== Date.parse(b.dueAtIso)) {
    return false;
  }
  if (a.lastReviewAtIso === null || b.lastReviewAtIso === null) {
    return a.lastReviewAtIso === b.lastReviewAtIso;
  }
  return Date.parse(a.lastReviewAtIso) === Date.parse(b.lastReviewAtIso);
}

/**
 * IndexedDB implementation of IFlashcardRepository backed by Schema v3 stores
 * (`flashcards`, `decks`, `vocabularyItems`, `vocabularyOccurrences`,
 * `schedulingStates`, `reviewLogs`, `schedulingResetEvents`, `workspaces`).
 *
 * Enforces one active Flashcard per `(vocabularyItemId, deckId)`, strictly
 * append-only `reviewLogs` & `schedulingResetEvents`, and epoch-scoped
 * FSRS-6 optimistic concurrency, recovery, and reset invariants.
 */
export class IndexedDbFlashcardRepository implements IFlashcardRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;
  private readonly schedulingStateRepository: IndexedDbSchedulingStateRepository;
  private readonly reviewLogRepository: IndexedDbReviewLogRepository;
  private readonly schedulingResetEventRepository: IndexedDbSchedulingResetEventRepository;

  public constructor(
    unitOfWork: IndexedDbUnitOfWork,
    schedulingStateRepository: IndexedDbSchedulingStateRepository = new IndexedDbSchedulingStateRepository(
      unitOfWork,
    ),
    reviewLogRepository: IndexedDbReviewLogRepository = new IndexedDbReviewLogRepository(
      unitOfWork,
    ),
    schedulingResetEventRepository: IndexedDbSchedulingResetEventRepository = new IndexedDbSchedulingResetEventRepository(
      unitOfWork,
    ),
  ) {
    this.unitOfWork = unitOfWork;
    this.schedulingStateRepository = schedulingStateRepository;
    this.reviewLogRepository = reviewLogRepository;
    this.schedulingResetEventRepository = schedulingResetEventRepository;
  }

  public async listByWorkspace(
    workspaceId: string,
  ): Promise<readonly Flashcard[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['flashcards'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'flashcards',
          'by_workspace_id',
          workspaceId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidFlashcard(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listFlashcardsByWorkspace',
              `Stored Flashcard record in workspace "${workspaceId}" is malformed.`,
            );
          }
          return toCleanFlashcard(raw);
        });

        return sortByCreatedAtThenId(validated);
      },
    );
  }

  public async listByDeck(deckId: string): Promise<readonly Flashcard[]> {
    if (!isNonEmptyString(deckId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['flashcards'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'flashcards',
          'by_deck_id',
          deckId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidFlashcard(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listFlashcardsByDeck',
              `Stored Flashcard record in deck "${deckId}" is malformed.`,
            );
          }
          return toCleanFlashcard(raw);
        });

        return sortByCreatedAtThenId(validated);
      },
    );
  }

  public async listActiveByDeck(
    workspaceId: string,
    deckId: string,
  ): Promise<readonly Flashcard[]> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(deckId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['flashcards'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'flashcards',
          'by_workspace_deck',
          [workspaceId, deckId],
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidFlashcard(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listActiveFlashcardsByDeck',
              `Stored Flashcard record for (${workspaceId}, ${deckId}) is malformed.`,
            );
          }
          return toCleanFlashcard(raw);
        });

        return sortByCreatedAtThenId(
          validated.filter((card) => isFlashcardActive(card)),
        );
      },
    );
  }

  public async findByWorkspaceAndId(
    workspaceId: string,
    flashcardId: string,
  ): Promise<Flashcard | null> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(flashcardId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['flashcards'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('flashcards', flashcardId);
        if (record === undefined) {
          return null;
        }
        if (!isValidFlashcard(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findFlashcardByWorkspaceAndId',
            `Stored Flashcard record "${flashcardId}" is malformed.`,
          );
        }
        if (record.workspaceId !== workspaceId) {
          return null;
        }
        return toCleanFlashcard(record);
      },
    );
  }

  public async findActiveByVocabularyAndDeck(
    vocabularyItemId: string,
    deckId: string,
  ): Promise<Flashcard | null> {
    if (!isNonEmptyString(vocabularyItemId) || !isNonEmptyString(deckId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['flashcards'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'flashcards',
          'by_vocab_deck',
          [vocabularyItemId, deckId],
        );

        const activeCards: Flashcard[] = [];
        for (const raw of rawRecords) {
          if (!isValidFlashcard(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'findActiveByVocabularyAndDeck',
              `Stored Flashcard record for (${vocabularyItemId}, ${deckId}) is malformed.`,
            );
          }
          const clean = toCleanFlashcard(raw);
          if (isFlashcardActive(clean)) {
            activeCards.push(clean);
          }
        }

        if (activeCards.length > 1) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findActiveByVocabularyAndDeck',
            `Multiple active Flashcards found for vocabulary "${vocabularyItemId}" in deck "${deckId}".`,
          );
        }

        return activeCards[0] ?? null;
      },
    );
  }

  public async saveFlashcard(flashcard: Flashcard): Promise<Flashcard> {
    if (!isValidFlashcard(flashcard)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveFlashcard',
        'Flashcard entity violates required fields or archive invariants.',
      );
    }

    const cleaned = toCleanFlashcard(flashcard);

    return this.unitOfWork.executeWithContext(
      [
        'flashcards',
        'decks',
        'vocabularyItems',
        'vocabularyOccurrences',
        'workspaces',
      ],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          cleaned.workspaceId,
        );
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveFlashcard',
            `Workspace "${cleaned.workspaceId}" does not exist.`,
          );
        }

        const deck = await ctx.get<unknown>('decks', cleaned.deckId);
        if (deck === undefined || !isValidDeck(deck)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveFlashcard',
            `Referenced Deck "${cleaned.deckId}" does not exist.`,
          );
        }
        if (deck.workspaceId !== cleaned.workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveFlashcard',
            `Deck "${cleaned.deckId}" belongs to a different workspace.`,
          );
        }

        const vocabularyItem = await ctx.get<unknown>(
          'vocabularyItems',
          cleaned.vocabularyItemId,
        );
        if (
          vocabularyItem === undefined ||
          !isValidVocabularyItem(vocabularyItem)
        ) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveFlashcard',
            `Referenced VocabularyItem "${cleaned.vocabularyItemId}" does not exist.`,
          );
        }
        if (vocabularyItem.workspaceId !== cleaned.workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveFlashcard',
            `VocabularyItem "${cleaned.vocabularyItemId}" belongs to a different workspace.`,
          );
        }

        if (cleaned.primaryOccurrenceId !== null) {
          const occurrence = await ctx.get<unknown>(
            'vocabularyOccurrences',
            cleaned.primaryOccurrenceId,
          );
          if (
            occurrence === undefined ||
            !isValidVocabularyOccurrence(occurrence)
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveFlashcard',
              `Referenced primaryOccurrenceId "${cleaned.primaryOccurrenceId}" does not exist.`,
            );
          }
          if (
            occurrence.workspaceId !== cleaned.workspaceId ||
            occurrence.vocabularyItemId !== cleaned.vocabularyItemId
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveFlashcard',
              `primaryOccurrenceId "${cleaned.primaryOccurrenceId}" does not belong to the same workspace and VocabularyItem.`,
            );
          }
        }

        const existingById = await ctx.get<unknown>('flashcards', cleaned.id);
        let createdAtIso = cleaned.createdAtIso;

        if (existingById !== undefined) {
          if (!isValidFlashcard(existingById)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveFlashcard',
              `Existing Flashcard "${cleaned.id}" is malformed.`,
            );
          }
          if (
            existingById.workspaceId !== cleaned.workspaceId ||
            existingById.deckId !== cleaned.deckId ||
            existingById.vocabularyItemId !== cleaned.vocabularyItemId
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveFlashcard',
              'Cannot reassign Flashcard workspaceId, deckId, or vocabularyItemId.',
            );
          }
          createdAtIso = existingById.createdAtIso;
        }

        if (isFlashcardActive(cleaned)) {
          const siblingRecords = await ctx.getAllByIndex<unknown>(
            'flashcards',
            'by_vocab_deck',
            [cleaned.vocabularyItemId, cleaned.deckId],
          );

          for (const rawSibling of siblingRecords) {
            if (!isValidFlashcard(rawSibling)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'saveFlashcard',
                `Existing Flashcard record for (${cleaned.vocabularyItemId}, ${cleaned.deckId}) is malformed.`,
              );
            }
            if (isFlashcardActive(rawSibling) && rawSibling.id !== cleaned.id) {
              throw new StorageError(
                'CONSTRAINT_VIOLATION',
                'saveFlashcard',
                `An active Flashcard already exists for vocabulary "${cleaned.vocabularyItemId}" in deck "${cleaned.deckId}".`,
              );
            }
          }
        }

        const recordToSave: Flashcard = {
          ...cleaned,
          createdAtIso,
        };

        await ctx.put('flashcards', recordToSave);
        return recordToSave;
      },
    );
  }

  public async createFlashcardWithSchedulingState(
    input: CreateFlashcardWithSchedulingStateInput,
  ): Promise<CreateFlashcardWithSchedulingStateResult> {
    if (!isValidFlashcard(input.flashcard)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'createFlashcardWithSchedulingState',
        'Flashcard entity violates required fields or archive invariants.',
      );
    }
    if (!isValidSchedulingState(input.initialSchedulingState)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'createFlashcardWithSchedulingState',
        'Initial SchedulingState violates required fields, schedulingEpoch, or FSRS-6 snapshot invariants.',
      );
    }

    const cleanFlashcard = toCleanFlashcard(input.flashcard);
    const cleanState = toCleanSchedulingState(input.initialSchedulingState);

    if (
      cleanState.flashcardId !== cleanFlashcard.id ||
      cleanState.workspaceId !== cleanFlashcard.workspaceId
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'createFlashcardWithSchedulingState',
        'Initial SchedulingState flashcardId/workspaceId must match Flashcard.',
      );
    }
    if (!isFlashcardActive(cleanFlashcard)) {
      return {
        status: 'rejected',
        code: 'INVALID_INPUT',
        target: 'flashcard',
        message: 'Cannot create a newly initialized Flashcard as archived.',
      };
    }

    return this.unitOfWork.executeWithContext(
      [
        'workspaces',
        'decks',
        'vocabularyItems',
        'vocabularyOccurrences',
        'flashcards',
        'schedulingStates',
      ],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          cleanFlashcard.workspaceId,
        );
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createFlashcardWithSchedulingState',
            `Workspace "${cleanFlashcard.workspaceId}" does not exist.`,
          );
        }

        const deck = await ctx.get<unknown>('decks', cleanFlashcard.deckId);
        if (deck === undefined || !isValidDeck(deck)) {
          return {
            status: 'rejected',
            code: 'NOT_FOUND',
            target: 'deck',
            message: `Deck "${cleanFlashcard.deckId}" was not found.`,
          };
        }
        if (deck.workspaceId !== cleanFlashcard.workspaceId) {
          return {
            status: 'rejected',
            code: 'CROSS_WORKSPACE_REFERENCE',
            target: 'deck',
            message: `Deck "${cleanFlashcard.deckId}" belongs to another workspace.`,
          };
        }
        if (deck.archive.isArchived) {
          return {
            status: 'rejected',
            code: 'ARCHIVED_TARGET_NOT_ALLOWED',
            target: 'deck',
            message: `Deck "${cleanFlashcard.deckId}" is archived.`,
          };
        }

        const vocabularyItem = await ctx.get<unknown>(
          'vocabularyItems',
          cleanFlashcard.vocabularyItemId,
        );
        if (
          vocabularyItem === undefined ||
          !isValidVocabularyItem(vocabularyItem)
        ) {
          return {
            status: 'rejected',
            code: 'NOT_FOUND',
            target: 'vocabularyItem',
            message: `VocabularyItem "${cleanFlashcard.vocabularyItemId}" was not found.`,
          };
        }
        if (vocabularyItem.workspaceId !== cleanFlashcard.workspaceId) {
          return {
            status: 'rejected',
            code: 'CROSS_WORKSPACE_REFERENCE',
            target: 'vocabularyItem',
            message: `VocabularyItem "${cleanFlashcard.vocabularyItemId}" belongs to another workspace.`,
          };
        }
        if (vocabularyItem.archive.isArchived) {
          return {
            status: 'rejected',
            code: 'ARCHIVED_TARGET_NOT_ALLOWED',
            target: 'vocabularyItem',
            message: `VocabularyItem "${cleanFlashcard.vocabularyItemId}" is archived.`,
          };
        }

        if (cleanFlashcard.primaryOccurrenceId !== null) {
          const occurrence = await ctx.get<unknown>(
            'vocabularyOccurrences',
            cleanFlashcard.primaryOccurrenceId,
          );
          if (
            occurrence === undefined ||
            !isValidVocabularyOccurrence(occurrence) ||
            occurrence.workspaceId !== cleanFlashcard.workspaceId ||
            occurrence.vocabularyItemId !== cleanFlashcard.vocabularyItemId
          ) {
            return {
              status: 'rejected',
              code: 'INVALID_INPUT',
              target: 'primaryOccurrence',
              message: `primaryOccurrenceId "${cleanFlashcard.primaryOccurrenceId}" is not valid for vocabulary "${cleanFlashcard.vocabularyItemId}".`,
            };
          }
        }

        const siblingRecords = await ctx.getAllByIndex<unknown>(
          'flashcards',
          'by_vocab_deck',
          [cleanFlashcard.vocabularyItemId, cleanFlashcard.deckId],
        );
        for (const rawSibling of siblingRecords) {
          if (!isValidFlashcard(rawSibling)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'createFlashcardWithSchedulingState',
              `Existing Flashcard record for (${cleanFlashcard.vocabularyItemId}, ${cleanFlashcard.deckId}) is malformed.`,
            );
          }
          if (isFlashcardActive(rawSibling)) {
            return {
              status: 'rejected',
              code: 'DUPLICATE_ACTIVE_FLASHCARD',
              target: 'flashcard',
              message: `Active Flashcard already exists for vocabulary "${cleanFlashcard.vocabularyItemId}" in deck "${cleanFlashcard.deckId}".`,
            };
          }
        }

        const existingScheduling = await ctx.getByIndex<unknown>(
          'schedulingStates',
          'by_flashcard_id',
          cleanFlashcard.id,
        );
        if (existingScheduling !== undefined) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createFlashcardWithSchedulingState',
            `Flashcard "${cleanFlashcard.id}" already has an existing SchedulingState.`,
          );
        }

        await ctx.add('flashcards', cleanFlashcard);
        await ctx.add('schedulingStates', cleanState);

        return {
          status: 'created',
          flashcard: cleanFlashcard,
          schedulingState: cleanState,
        };
      },
    );
  }

  public async archiveFlashcard(
    workspaceId: string,
    flashcardId: string,
    archivedAtIso: string,
  ): Promise<Flashcard | null> {
    if (!isValidIsoTimestamp(archivedAtIso)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'archiveFlashcard',
        'archivedAtIso must be a valid ISO timestamp.',
      );
    }
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(flashcardId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['flashcards', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>('workspaces', workspaceId);
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          return null;
        }

        const existing = await ctx.get<unknown>('flashcards', flashcardId);
        if (existing === undefined) {
          return null;
        }
        if (!isValidFlashcard(existing)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'archiveFlashcard',
            `Stored Flashcard "${flashcardId}" is malformed.`,
          );
        }
        if (existing.workspaceId !== workspaceId) {
          return null;
        }

        const archived: Flashcard = {
          ...toCleanFlashcard(existing),
          archive: createArchivedMetadata(archivedAtIso),
          updatedAtIso: archivedAtIso.trim(),
        };

        await ctx.put('flashcards', archived);
        return archived;
      },
    );
  }

  public getSchedulingState(
    flashcardId: string,
  ): Promise<SchedulingState | null> {
    return this.schedulingStateRepository.getByFlashcardId(flashcardId);
  }

  public listSchedulingStatesByWorkspace(
    workspaceId: string,
  ): Promise<readonly SchedulingState[]> {
    return this.schedulingStateRepository.listByWorkspace(workspaceId);
  }

  public saveSchedulingState(
    state: SchedulingState,
  ): Promise<SchedulingState> {
    return this.schedulingStateRepository.save(state);
  }

  public listReviewLogs(flashcardId: string): Promise<readonly ReviewLog[]> {
    return this.reviewLogRepository.listByFlashcard(flashcardId);
  }

  public listReviewLogsByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
  ): Promise<readonly ReviewLog[]> {
    return this.reviewLogRepository.listByFlashcardIds(
      workspaceId,
      flashcardIds,
    );
  }

  public countReviewLogsByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
  ): Promise<Readonly<Record<string, number>>> {
    return this.reviewLogRepository.countByFlashcardIds(
      workspaceId,
      flashcardIds,
    );
  }

  public listReviewLogsByWorkspace(
    workspaceId: string,
  ): Promise<readonly ReviewLog[]> {
    return this.reviewLogRepository.listByWorkspace(workspaceId);
  }

  public appendReviewLog(log: ReviewLog): Promise<void> {
    return this.reviewLogRepository.append(log);
  }

  public listSchedulingResetEventsByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
  ): Promise<readonly SchedulingResetEvent[]> {
    return this.schedulingResetEventRepository.listByFlashcardIds(
      workspaceId,
      flashcardIds,
    );
  }

  private async loadAndValidateCardParentsInTx(
    ctx: IndexedDbTransactionContext,
    operationName: string,
    workspaceId: string,
    flashcardId: string,
  ): Promise<
    | {readonly ok: true; readonly flashcard: Flashcard}
    | {
        readonly ok: false;
        readonly rejection: {
          readonly status: 'rejected';
          readonly code: 'NOT_FOUND' | 'ARCHIVED_TARGET_NOT_ALLOWED';
          readonly target: 'flashcard' | 'deck' | 'vocabularyItem';
          readonly message: string;
        };
      }
  > {
    const workspace = await ctx.get<unknown>('workspaces', workspaceId);
    if (workspace === undefined || !isValidWorkspace(workspace)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        operationName,
        `Workspace "${workspaceId}" does not exist.`,
      );
    }

    const rawFlashcard = await ctx.get<unknown>('flashcards', flashcardId);
    if (rawFlashcard === undefined) {
      return {
        ok: false,
        rejection: {
          status: 'rejected',
          code: 'NOT_FOUND',
          target: 'flashcard',
          message: `Flashcard "${flashcardId}" was not found in workspace "${workspaceId}".`,
        },
      };
    }
    if (!isValidFlashcard(rawFlashcard)) {
      throw new StorageError(
        'CORRUPT_RECORD',
        operationName,
        `Stored Flashcard "${flashcardId}" is malformed.`,
      );
    }
    const flashcard = toCleanFlashcard(rawFlashcard);
    if (flashcard.workspaceId !== workspaceId) {
      return {
        ok: false,
        rejection: {
          status: 'rejected',
          code: 'NOT_FOUND',
          target: 'flashcard',
          message: `Flashcard "${flashcardId}" was not found in workspace "${workspaceId}".`,
        },
      };
    }
    if (!isFlashcardActive(flashcard)) {
      return {
        ok: false,
        rejection: {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'flashcard',
          message: `Flashcard "${flashcardId}" is archived.`,
        },
      };
    }

    const rawDeck = await ctx.get<unknown>('decks', flashcard.deckId);
    if (
      rawDeck === undefined ||
      !isValidDeck(rawDeck) ||
      rawDeck.workspaceId !== workspaceId
    ) {
      throw new StorageError(
        'CORRUPT_RECORD',
        operationName,
        `Flashcard "${flashcard.id}" references missing or cross-workspace Deck "${flashcard.deckId}".`,
      );
    }
    if (rawDeck.archive.isArchived) {
      return {
        ok: false,
        rejection: {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'deck',
          message: `Parent Deck "${rawDeck.id}" is archived.`,
        },
      };
    }

    const rawVocab = await ctx.get<unknown>(
      'vocabularyItems',
      flashcard.vocabularyItemId,
    );
    if (
      rawVocab === undefined ||
      !isValidVocabularyItem(rawVocab) ||
      rawVocab.workspaceId !== workspaceId
    ) {
      throw new StorageError(
        'CORRUPT_RECORD',
        operationName,
        `Flashcard "${flashcard.id}" references missing or cross-workspace VocabularyItem "${flashcard.vocabularyItemId}".`,
      );
    }
    if (rawVocab.archive.isArchived) {
      return {
        ok: false,
        rejection: {
          status: 'rejected',
          code: 'ARCHIVED_TARGET_NOT_ALLOWED',
          target: 'vocabularyItem',
          message: `Parent VocabularyItem "${rawVocab.id}" is archived.`,
        },
      };
    }

    return {ok: true, flashcard};
  }

  private async loadCardResetEventsInTx(
    ctx: IndexedDbTransactionContext,
    operationName: string,
    workspaceId: string,
    flashcardId: string,
  ): Promise<readonly SchedulingResetEvent[]> {
    const rawEvents = await ctx.getAllByIndex<unknown>(
      'schedulingResetEvents',
      'by_flashcard_id',
      flashcardId,
    );
    return rawEvents.map((raw) => {
      if (!isValidSchedulingResetEventRecord(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          operationName,
          `Stored SchedulingResetEvent record for flashcard "${flashcardId}" is malformed.`,
        );
      }
      if (raw.workspaceId !== workspaceId) {
        throw new StorageError(
          'CORRUPT_RECORD',
          operationName,
          `SchedulingResetEvent "${raw.id}" belongs to a different workspace.`,
        );
      }
      return toCleanSchedulingResetEvent(raw);
    });
  }

  private async loadCardReviewLogsInTx(
    ctx: IndexedDbTransactionContext,
    operationName: string,
    workspaceId: string,
    flashcardId: string,
  ): Promise<readonly ReviewLog[]> {
    const rawLogs = await ctx.getAllByIndex<unknown>(
      'reviewLogs',
      'by_flashcard_id',
      flashcardId,
    );
    return sortReviewLogsChronologically(
      rawLogs.map((raw) => {
        if (!isValidReviewLog(raw)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            operationName,
            `Stored ReviewLog record for flashcard "${flashcardId}" is malformed.`,
          );
        }
        if (raw.workspaceId !== workspaceId) {
          throw new StorageError(
            'CORRUPT_RECORD',
            operationName,
            `ReviewLog "${raw.id}" belongs to a different workspace.`,
          );
        }
        return toCleanReviewLog(raw);
      }),
    );
  }

  public async recordReviewAtomically(
    input: RecordReviewAtomicallyInput,
  ): Promise<RecordReviewAtomicallyResult> {
    if (
      !isNonEmptyString(input.workspaceId) ||
      !isNonEmptyString(input.flashcardId) ||
      !isNonEmptyString(input.reviewLogId) ||
      !isNonEmptyString(input.initialSchedulingStateId) ||
      !isValidIsoTimestamp(input.reviewedAtIso)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'recordReviewAtomically',
        'Review submission requires valid workspaceId, flashcardId, reviewLogId, initialSchedulingStateId, and reviewedAtIso.',
      );
    }

    if (
      input.expectedSchedulingEpoch !== undefined &&
      input.expectedSchedulingEpoch !== null &&
      !isValidSchedulingEpoch(input.expectedSchedulingEpoch)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'recordReviewAtomically',
        'expectedSchedulingEpoch must be null, undefined, or a non-negative safe integer.',
      );
    }

    if (
      input.durationMs !== null &&
      (typeof input.durationMs !== 'number' ||
        !Number.isFinite(input.durationMs) ||
        input.durationMs < 0)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'recordReviewAtomically',
        'durationMs must be null or a finite non-negative number.',
      );
    }

    const workspaceId = input.workspaceId.trim();
    const flashcardId = input.flashcardId.trim();
    const reviewLogId = input.reviewLogId.trim();
    const initialSchedulingStateId = input.initialSchedulingStateId.trim();

    return this.unitOfWork.executeWithContext(
      [
        'workspaces',
        'decks',
        'vocabularyItems',
        'flashcards',
        'schedulingStates',
        'reviewLogs',
        'schedulingResetEvents',
      ],
      'readwrite',
      async (ctx) => {
        const parentCheck = await this.loadAndValidateCardParentsInTx(
          ctx,
          'recordReviewAtomically',
          workspaceId,
          flashcardId,
        );
        if (!parentCheck.ok) {
          return parentCheck.rejection;
        }
        const {flashcard} = parentCheck;

        const [rawScheduling, resetEvents] = await Promise.all([
          ctx.getByIndex<unknown>(
            'schedulingStates',
            'by_flashcard_id',
            flashcard.id,
          ),
          this.loadCardResetEventsInTx(
            ctx,
            'recordReviewAtomically',
            workspaceId,
            flashcard.id,
          ),
        ]);

        let existingScheduling: SchedulingState | null = null;
        if (rawScheduling !== undefined) {
          if (!isValidSchedulingState(rawScheduling)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'recordReviewAtomically',
              `Stored SchedulingState for flashcard "${flashcard.id}" is malformed.`,
            );
          }
          existingScheduling = toCleanSchedulingState(rawScheduling);
          if (existingScheduling.workspaceId !== workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'recordReviewAtomically',
              `SchedulingState "${existingScheduling.id}" belongs to a different workspace.`,
            );
          }
        }

        const chainCheck = validateResetEventChain({
          flashcardId: flashcard.id,
          resetEvents,
        });
        if (!chainCheck.valid) {
          return {
            status: 'repair-required',
            diagnostic: chainCheck.diagnostic,
          };
        }

        const actualUpdatedAtIso = existingScheduling?.updatedAtIso ?? null;
        const actualSchedulingEpoch =
          existingScheduling?.schedulingEpoch ?? null;

        if (
          (input.expectedSchedulingUpdatedAtIso !== undefined &&
            input.expectedSchedulingUpdatedAtIso !== actualUpdatedAtIso) ||
          (input.expectedSchedulingEpoch !== undefined &&
            input.expectedSchedulingEpoch !== actualSchedulingEpoch)
        ) {
          return {
            status: 'conflict',
            expectedUpdatedAtIso: input.expectedSchedulingUpdatedAtIso ?? null,
            actualUpdatedAtIso,
            expectedSchedulingEpoch: input.expectedSchedulingEpoch,
            actualSchedulingEpoch,
            message: `Concurrent scheduling state mismatch for Flashcard "${flashcard.id}" (expected updatedAt=${String(input.expectedSchedulingUpdatedAtIso)}, epoch=${String(input.expectedSchedulingEpoch)}; found updatedAt=${String(actualUpdatedAtIso)}, epoch=${String(actualSchedulingEpoch)}).`,
          };
        }

        if (
          existingScheduling !== null &&
          existingScheduling.schedulingEpoch !== chainCheck.maxResetEpoch
        ) {
          return {
            status: 'repair-required',
            diagnostic: {
              code: 'EPOCH_CONSISTENCY_VIOLATION',
              message: `Persisted SchedulingState schedulingEpoch (${existingScheduling.schedulingEpoch}) does not match reset chain maxResetEpoch (${chainCheck.maxResetEpoch}).`,
              canAutoRecover: false,
              flashcardId: flashcard.id,
              resetEventId: chainCheck.latestResetEvent?.id,
              field: 'schedulingEpoch',
            },
          };
        }

        const activeEpoch =
          existingScheduling !== null
            ? existingScheduling.schedulingEpoch
            : chainCheck.maxResetEpoch;

        let currentSnapshot = createInitialFsrsSnapshot(flashcard.createdAtIso);
        let learningStepOverride: number | undefined;
        let replayedLearningStep: number | null = null;
        let usedCache = false;

        if (existingScheduling === null) {
          const logs = await this.loadCardReviewLogsInTx(
            ctx,
            'recordReviewAtomically',
            workspaceId,
            flashcard.id,
          );
          const replayResult = replayFsrs6LearningStep({
            flashcardId: flashcard.id,
            persistedSnapshot: null,
            reviewLogs: logs,
            resetEvents: chainCheck.orderedEvents,
            strictEpochValidation: true,
          });
          if (!replayResult.valid) {
            return {
              status: 'repair-required',
              diagnostic: replayResult.diagnostic,
            };
          }
        } else if (existingScheduling.snapshot.state === 'learning') {
          currentSnapshot = existingScheduling.snapshot;
          const cachedStep =
            input.getCachedLearningStep?.(
              flashcard.id,
              existingScheduling.updatedAtIso,
              existingScheduling.schedulingEpoch,
            ) ?? null;
          if (
            cachedStep !== null &&
            Number.isInteger(cachedStep) &&
            cachedStep >= 0 &&
            cachedStep <= 1
          ) {
            learningStepOverride = cachedStep;
            replayedLearningStep = cachedStep;
            usedCache = true;
          } else {
            const logs = await this.loadCardReviewLogsInTx(
              ctx,
              'recordReviewAtomically',
              workspaceId,
              flashcard.id,
            );
            const replayResult = replayFsrs6LearningStep({
              flashcardId: flashcard.id,
              persistedSnapshot: existingScheduling.snapshot,
              persistedSchedulingEpoch: existingScheduling.schedulingEpoch,
              reviewLogs: logs,
              resetEvents: chainCheck.orderedEvents,
              strictEpochValidation: true,
            });
            if (!replayResult.valid) {
              return {
                status: 'repair-required',
                diagnostic: replayResult.diagnostic,
              };
            }
            learningStepOverride = replayResult.learningStep;
            replayedLearningStep = replayResult.learningStep;
            usedCache = false;
          }
        } else {
          currentSnapshot = existingScheduling.snapshot;
          if (activeEpoch > 0) {
            const logs = await this.loadCardReviewLogsInTx(
              ctx,
              'recordReviewAtomically',
              workspaceId,
              flashcard.id,
            );
            const replayResult = replayFsrs6LearningStep({
              flashcardId: flashcard.id,
              persistedSnapshot: existingScheduling.snapshot,
              persistedSchedulingEpoch: existingScheduling.schedulingEpoch,
              reviewLogs: logs,
              resetEvents: chainCheck.orderedEvents,
              strictEpochValidation: true,
            });
            if (!replayResult.valid) {
              return {
                status: 'repair-required',
                diagnostic: replayResult.diagnostic,
              };
            }
          }
        }

        let scheduleResult;
        try {
          scheduleResult = scheduleFsrs6Review({
            currentSnapshot,
            grade: input.grade,
            reviewedAtIso: input.reviewedAtIso,
            learningStepOverride,
          });
        } catch (error) {
          if (
            error instanceof Fsrs6ValidationError &&
            error.code === 'INVALID_TIMESTAMP'
          ) {
            return {
              status: 'rejected',
              code: 'INVALID_INPUT',
              target: 'timestamp',
              message: error.message,
            };
          }
          throw error;
        }

        const canonicalReviewedAtIso =
          scheduleResult.nextSnapshot.lastReviewAtIso!;

        const nextSchedulingState: SchedulingState = {
          id:
            existingScheduling !== null
              ? existingScheduling.id
              : initialSchedulingStateId,
          workspaceId,
          flashcardId: flashcard.id,
          algorithm: 'fsrs-6',
          schedulingEpoch: activeEpoch,
          snapshot: cloneFsrsSchedulingSnapshot(scheduleResult.nextSnapshot),
          updatedAtIso: canonicalReviewedAtIso,
        };

        const reviewLog: ReviewLog = {
          id: reviewLogId,
          workspaceId,
          flashcardId: flashcard.id,
          schedulingEpoch: activeEpoch,
          grade: input.grade,
          reviewedAtIso: canonicalReviewedAtIso,
          durationMs:
            input.durationMs === null ? null : Math.round(input.durationMs),
          beforeSnapshot: cloneFsrsSchedulingSnapshot(currentSnapshot),
          afterSnapshot: cloneFsrsSchedulingSnapshot(
            scheduleResult.nextSnapshot,
          ),
        };

        if (!isValidSchedulingState(nextSchedulingState)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'recordReviewAtomically',
            'Computed SchedulingState violates persistence invariants.',
          );
        }
        if (!isValidReviewLog(reviewLog)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'recordReviewAtomically',
            'Computed ReviewLog violates persistence invariants.',
          );
        }

        if (existingScheduling === null) {
          await ctx.add('schedulingStates', nextSchedulingState);
        } else {
          await ctx.put('schedulingStates', nextSchedulingState);
        }
        await ctx.add('reviewLogs', reviewLog);

        return {
          status: 'recorded',
          flashcard,
          schedulingState: nextSchedulingState,
          reviewLog: Object.freeze(reviewLog),
          replayedLearningStep,
          usedCache,
        };
      },
    );
  }

  public async recoverSchedulingProjectionAtomically(
    input: RecoverSchedulingProjectionAtomicallyInput,
  ): Promise<RecoverSchedulingProjectionAtomicallyResult> {
    if (
      !isNonEmptyString(input.workspaceId) ||
      !isNonEmptyString(input.flashcardId) ||
      !isNonEmptyString(input.newSchedulingStateId) ||
      !isValidSchedulingEpoch(input.expectedTargetEpoch) ||
      !Number.isSafeInteger(input.expectedResetEventCount) ||
      input.expectedResetEventCount < 0
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'recoverSchedulingProjectionAtomically',
        'Recovery requires valid workspaceId, flashcardId, newSchedulingStateId, expectedTargetEpoch, and expectedResetEventCount.',
      );
    }

    let canonicalUpdatedAtIso: string;
    try {
      canonicalUpdatedAtIso = normalizeFsrs6Timestamp(
        input.updatedAtIso,
        'updatedAtIso',
      );
    } catch (error) {
      return {
        status: 'rejected',
        code: 'INVALID_INPUT',
        target: 'timestamp',
        message:
          error instanceof Error
            ? error.message
            : 'updatedAtIso must be a valid ISO 8601 timestamp.',
      };
    }

    const workspaceId = input.workspaceId.trim();
    const flashcardId = input.flashcardId.trim();
    const newSchedulingStateId = input.newSchedulingStateId.trim();

    return this.unitOfWork.executeWithContext(
      [
        'workspaces',
        'decks',
        'vocabularyItems',
        'flashcards',
        'schedulingStates',
        'reviewLogs',
        'schedulingResetEvents',
      ],
      'readwrite',
      async (ctx) => {
        const parentCheck = await this.loadAndValidateCardParentsInTx(
          ctx,
          'recoverSchedulingProjectionAtomically',
          workspaceId,
          flashcardId,
        );
        if (!parentCheck.ok) {
          return parentCheck.rejection;
        }
        const {flashcard} = parentCheck;

        const [rawScheduling, resetEvents, logs] = await Promise.all([
          ctx.getByIndex<unknown>(
            'schedulingStates',
            'by_flashcard_id',
            flashcard.id,
          ),
          this.loadCardResetEventsInTx(
            ctx,
            'recoverSchedulingProjectionAtomically',
            workspaceId,
            flashcard.id,
          ),
          this.loadCardReviewLogsInTx(
            ctx,
            'recoverSchedulingProjectionAtomically',
            workspaceId,
            flashcard.id,
          ),
        ]);

        if (rawScheduling !== undefined) {
          return {
            status: 'conflict',
            message: `SchedulingState already exists for Flashcard "${flashcard.id}" and does not require missing-state recovery.`,
          };
        }

        const chainCheck = validateResetEventChain({
          flashcardId: flashcard.id,
          resetEvents,
        });
        if (!chainCheck.valid) {
          return {
            status: 'repair-required',
            diagnostic: chainCheck.diagnostic,
          };
        }

        const actualLatestId = chainCheck.latestResetEvent?.id ?? null;
        if (
          chainCheck.maxResetEpoch !== input.expectedTargetEpoch ||
          chainCheck.orderedEvents.length !== input.expectedResetEventCount ||
          actualLatestId !== input.expectedLatestResetEventId
        ) {
          return {
            status: 'conflict',
            message: `Reset event chain changed concurrently for Flashcard "${flashcard.id}" before recovery could commit.`,
          };
        }

        const replayResult = replayFsrs6LearningStep({
          flashcardId: flashcard.id,
          persistedSnapshot: null,
          reviewLogs: logs,
          resetEvents: chainCheck.orderedEvents,
          strictEpochValidation: true,
        });

        if (replayResult.valid) {
          return {
            status: 'conflict',
            message: `Flashcard "${flashcard.id}" has no missing scheduling projection to recover in epoch ${chainCheck.maxResetEpoch}.`,
          };
        }

        if (
          !replayResult.canAutoRecover ||
          replayResult.recovery.recoveredSnapshot === undefined ||
          replayResult.recovery.targetEpoch !== input.expectedTargetEpoch
        ) {
          return {
            status: 'repair-required',
            diagnostic: replayResult.diagnostic,
          };
        }

        if (
          !areSnapshotsEquivalent(
            input.recoveredSnapshot,
            replayResult.recovery.recoveredSnapshot,
          )
        ) {
          return {
            status: 'conflict',
            message: `Recovered snapshot plan became stale for Flashcard "${flashcard.id}" due to concurrent changes.`,
          };
        }

        const effectiveUpdatedAtIso =
          replayResult.recovery.recoveredSnapshot.lastReviewAtIso ??
          chainCheck.latestResetEvent?.occurredAtIso ??
          canonicalUpdatedAtIso;

        const restoredState: SchedulingState = {
          id: newSchedulingStateId,
          workspaceId,
          flashcardId: flashcard.id,
          algorithm: 'fsrs-6',
          schedulingEpoch: input.expectedTargetEpoch,
          snapshot: cloneFsrsSchedulingSnapshot(
            replayResult.recovery.recoveredSnapshot,
          ),
          updatedAtIso: effectiveUpdatedAtIso,
        };

        if (!isValidSchedulingState(restoredState)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'recoverSchedulingProjectionAtomically',
            'Recovered SchedulingState violates persistence invariants.',
          );
        }

        await ctx.add('schedulingStates', restoredState);

        return {
          status: 'recovered',
          flashcard,
          schedulingState: restoredState,
          targetEpoch: input.expectedTargetEpoch,
          replayedLearningStep:
            replayResult.recovery.recoveredLearningStep ?? 0,
        };
      },
    );
  }

  public async resetFlashcardSchedulingAtomically(
    input: ResetFlashcardSchedulingAtomicallyInput,
  ): Promise<ResetFlashcardSchedulingAtomicallyResult> {
    if (
      !isNonEmptyString(input.workspaceId) ||
      !isNonEmptyString(input.flashcardId) ||
      !isNonEmptyString(input.resetEventId) ||
      !isNonEmptyString(input.initialSchedulingStateId) ||
      !SCHEDULING_RESET_REASONS.includes(input.reason)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'resetFlashcardSchedulingAtomically',
        'Scheduling reset requires valid workspaceId, flashcardId, resetEventId, initialSchedulingStateId, and reason.',
      );
    }

    if (
      input.expectedSchedulingEpoch !== undefined &&
      input.expectedSchedulingEpoch !== null &&
      !isValidSchedulingEpoch(input.expectedSchedulingEpoch)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'resetFlashcardSchedulingAtomically',
        'expectedSchedulingEpoch must be null, undefined, or a non-negative safe integer.',
      );
    }

    let canonicalOccurredAtIso: string;
    try {
      canonicalOccurredAtIso = normalizeFsrs6Timestamp(
        input.occurredAtIso,
        'occurredAtIso',
      );
    } catch (error) {
      return {
        status: 'rejected',
        code: 'INVALID_INPUT',
        target: 'timestamp',
        message:
          error instanceof Error
            ? error.message
            : 'occurredAtIso must be a valid ISO 8601 timestamp.',
      };
    }

    const workspaceId = input.workspaceId.trim();
    const flashcardId = input.flashcardId.trim();
    const resetEventId = input.resetEventId.trim();
    const initialSchedulingStateId = input.initialSchedulingStateId.trim();
    const allowCorruptHistoryReset = input.allowCorruptHistoryReset === true;

    return this.unitOfWork.executeWithContext(
      [
        'workspaces',
        'decks',
        'vocabularyItems',
        'flashcards',
        'schedulingStates',
        'reviewLogs',
        'schedulingResetEvents',
      ],
      'readwrite',
      async (ctx) => {
        const parentCheck = await this.loadAndValidateCardParentsInTx(
          ctx,
          'resetFlashcardSchedulingAtomically',
          workspaceId,
          flashcardId,
        );
        if (!parentCheck.ok) {
          return parentCheck.rejection;
        }
        const {flashcard} = parentCheck;

        const [rawScheduling, resetEvents, rawLogs] = await Promise.all([
          ctx.getByIndex<unknown>(
            'schedulingStates',
            'by_flashcard_id',
            flashcard.id,
          ),
          this.loadCardResetEventsInTx(
            ctx,
            'resetFlashcardSchedulingAtomically',
            workspaceId,
            flashcard.id,
          ),
          ctx.getAllByIndex<unknown>(
            'reviewLogs',
            'by_flashcard_id',
            flashcard.id,
          ),
        ]);

        let actualUpdatedAtIso: string | null = null;
        let actualSchedulingEpoch: number | null = null;
        let hasPersistedState = false;
        let persistedEpochForPrep: number | undefined;
        let existingSchedulingId: string | null = null;
        let validPersistedState: SchedulingState | null = null;

        if (rawScheduling !== undefined) {
          if (!isPlainRecord(rawScheduling)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'resetFlashcardSchedulingAtomically',
              `Stored SchedulingState for flashcard "${flashcard.id}" is malformed.`,
            );
          }
          if (rawScheduling.workspaceId !== workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'resetFlashcardSchedulingAtomically',
              `Stored SchedulingState for flashcard "${flashcard.id}" belongs to another workspace.`,
            );
          }
          hasPersistedState = true;
          if (isNonEmptyString(rawScheduling.id)) {
            existingSchedulingId = rawScheduling.id.trim();
          }
          if (
            typeof rawScheduling.updatedAtIso === 'string' &&
            isValidIsoTimestamp(rawScheduling.updatedAtIso)
          ) {
            actualUpdatedAtIso = rawScheduling.updatedAtIso;
          }
          if (isValidSchedulingEpoch(rawScheduling.schedulingEpoch)) {
            actualSchedulingEpoch = rawScheduling.schedulingEpoch;
            persistedEpochForPrep = rawScheduling.schedulingEpoch;
          }
          if (isValidSchedulingState(rawScheduling)) {
            validPersistedState = toCleanSchedulingState(rawScheduling);
          } else if (!allowCorruptHistoryReset) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'resetFlashcardSchedulingAtomically',
              `Stored SchedulingState for flashcard "${flashcard.id}" is malformed.`,
            );
          }
        }

        if (
          (input.expectedSchedulingUpdatedAtIso !== undefined &&
            input.expectedSchedulingUpdatedAtIso !== actualUpdatedAtIso) ||
          (input.expectedSchedulingEpoch !== undefined &&
            input.expectedSchedulingEpoch !== actualSchedulingEpoch)
        ) {
          return {
            status: 'conflict',
            expectedUpdatedAtIso: input.expectedSchedulingUpdatedAtIso ?? null,
            actualUpdatedAtIso,
            expectedSchedulingEpoch: input.expectedSchedulingEpoch ?? null,
            actualSchedulingEpoch,
            message: `Concurrent scheduling state mismatch before reset for Flashcard "${flashcard.id}".`,
          };
        }

        const validReviewLogs: ReviewLog[] = [];
        let corruptLogDetected = false;
        let rawCorruptLogEpochError: {
          readonly message: string;
          readonly logId?: string;
        } | null = null;

        for (const raw of rawLogs) {
          if (isValidReviewLog(raw)) {
            if (raw.workspaceId !== workspaceId) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'resetFlashcardSchedulingAtomically',
                `ReviewLog "${raw.id}" belongs to a different workspace.`,
              );
            }
            validReviewLogs.push(toCleanReviewLog(raw));
          } else if (!allowCorruptHistoryReset) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'resetFlashcardSchedulingAtomically',
              `Stored ReviewLog record for flashcard "${flashcard.id}" is malformed.`,
            );
          } else {
            corruptLogDetected = true;
            if (
              !isPlainRecord(raw) ||
              !isValidSchedulingEpoch(raw.schedulingEpoch)
            ) {
              rawCorruptLogEpochError = {
                message: `ReviewLog record for flashcard "${flashcard.id}" has invalid schedulingEpoch.`,
                logId:
                  isPlainRecord(raw) && typeof raw.id === 'string'
                    ? raw.id
                    : undefined,
              };
            }
          }
        }

        if (rawCorruptLogEpochError !== null) {
          return {
            status: 'repair-required',
            code: 'EPOCH_CONSISTENCY_VIOLATION',
            message: rawCorruptLogEpochError.message,
            diagnostic: {
              code: 'EPOCH_CONSISTENCY_VIOLATION',
              message: rawCorruptLogEpochError.message,
              canAutoRecover: false,
              flashcardId: flashcard.id,
              logId: rawCorruptLogEpochError.logId,
              field: 'schedulingEpoch',
            },
          };
        }

        const prepResult = prepareNextResetEpoch({
          flashcardId: flashcard.id,
          hasPersistedState,
          persistedSchedulingEpoch: persistedEpochForPrep,
          resetEvents,
          reviewLogs: sortReviewLogsChronologically(validReviewLogs),
          allowCorruptHistoryReset,
          persistedSnapshot: validPersistedState?.snapshot ?? null,
        });

        if (!prepResult.ok) {
          return {
            status: 'repair-required',
            code: prepResult.code,
            diagnostic: prepResult.diagnostic,
            message: prepResult.message,
          };
        }

        // Check if corrupt logs have epoch exceeding maxResetEpoch even when allowCorruptHistoryReset is true
        if (corruptLogDetected) {
          for (const raw of rawLogs) {
            if (
              isPlainRecord(raw) &&
              isValidSchedulingEpoch(raw.schedulingEpoch) &&
              raw.schedulingEpoch > prepResult.previousEpoch
            ) {
              const message = `ReviewLog references future schedulingEpoch ${raw.schedulingEpoch} beyond maxResetEpoch ${prepResult.previousEpoch}.`;
              return {
                status: 'repair-required',
                code: 'EPOCH_CONSISTENCY_VIOLATION',
                message,
                diagnostic: {
                  code: 'EPOCH_CONSISTENCY_VIOLATION',
                  message,
                  canAutoRecover: false,
                  flashcardId: flashcard.id,
                  field: 'schedulingEpoch',
                },
              };
            }
          }
        }

        let previousSnapshotStatus: PreviousSnapshotCaptureStatus;
        let previousSnapshot: FsrsSchedulingSnapshot | null;
        let diagnosticCode: Fsrs6ReplayDiagnosticCode | null =
          input.diagnosticCode ?? null;

        if (!hasPersistedState) {
          previousSnapshotStatus = 'missing-state';
          previousSnapshot = null;
        } else if (validPersistedState !== null) {
          previousSnapshotStatus = 'captured';
          previousSnapshot = cloneFsrsSchedulingSnapshot(
            validPersistedState.snapshot,
          );
          if (diagnosticCode === null && corruptLogDetected) {
            diagnosticCode = 'TRANSITION_DIVERGENCE';
          }
        } else {
          previousSnapshotStatus = 'corrupt-omitted';
          previousSnapshot = null;
          if (diagnosticCode === null) {
            diagnosticCode = 'FINAL_STATE_DIVERGENCE';
          }
        }

        const resetEvent = createCanonicalResetEvent({
          id: resetEventId,
          workspaceId,
          flashcardId: flashcard.id,
          previousEpoch: prepResult.previousEpoch,
          reason: input.reason,
          diagnosticCode,
          occurredAtIso: canonicalOccurredAtIso,
          previousSchedulingUpdatedAtIso: actualUpdatedAtIso,
          previousSnapshotStatus,
          previousSnapshot,
        });

        const nextSchedulingState: SchedulingState = {
          id: existingSchedulingId ?? initialSchedulingStateId,
          workspaceId,
          flashcardId: flashcard.id,
          algorithm: 'fsrs-6',
          schedulingEpoch: prepResult.newEpoch,
          snapshot: cloneFsrsSchedulingSnapshot(resetEvent.resetSnapshot),
          updatedAtIso: canonicalOccurredAtIso,
        };

        if (!isValidSchedulingState(nextSchedulingState)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'resetFlashcardSchedulingAtomically',
            'Reset SchedulingState violates persistence invariants.',
          );
        }

        await ctx.add('schedulingResetEvents', resetEvent);
        if (!hasPersistedState) {
          await ctx.add('schedulingStates', nextSchedulingState);
        } else {
          await ctx.put('schedulingStates', nextSchedulingState);
        }

        return {
          status: 'reset',
          flashcard,
          schedulingState: nextSchedulingState,
          resetEvent,
          previousEpoch: prepResult.previousEpoch,
          newEpoch: prepResult.newEpoch,
        };
      },
    );
  }
}
