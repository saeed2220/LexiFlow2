import {
  validateSegmentBackedOccurrenceSpan,
  type VocabularyOccurrence,
} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
  V1_TO_V2_BASELINE_META_KEY,
} from '../database';
import {
  isValidTranscript,
  isValidTranscriptSegment,
  parseV1ToV2MigrationBaseline,
  toCleanTranscript,
  toCleanTranscriptSegment,
} from './mediaRecordValidators';
import {
  isValidVocabularyItem,
  isValidVocabularyOccurrence,
  sortByCreatedAtThenId,
  toCleanVocabularyOccurrence,
} from './studyRecordValidators';
import {isNonEmptyString, isValidWorkspace} from './workspaceRecordValidators';

/**
 * IndexedDB repository for the `vocabularyOccurrences` object store.
 * Enforces Schema v2 Transcript + TranscriptSegment referential integrity and
 * UTF-16 span invariants while honoring the v1 -> v2 legacy baseline for
 * updates to pre-migration unresolved occurrences.
 */
export class IndexedDbVocabularyOccurrenceRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async listByVocabularyItem(
    vocabularyItemId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly VocabularyOccurrence[]> {
    if (!isNonEmptyString(vocabularyItemId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyOccurrences'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'vocabularyOccurrences',
          'by_vocabulary_item_id',
          vocabularyItemId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidVocabularyOccurrence(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listOccurrencesByVocabularyItem',
              `Stored VocabularyOccurrence record for vocabulary item "${vocabularyItemId}" is malformed.`,
            );
          }
          return toCleanVocabularyOccurrence(raw);
        });

        return sortByCreatedAtThenId(validated);
      },
      parentContext,
    );
  }

  public async listByWorkspace(
    workspaceId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly VocabularyOccurrence[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyOccurrences'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'vocabularyOccurrences',
          'by_workspace_id',
          workspaceId,
        );

        const matched: VocabularyOccurrence[] = [];
        for (const raw of rawRecords) {
          if (!isValidVocabularyOccurrence(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listOccurrencesByWorkspace',
              `Stored VocabularyOccurrence record in workspace "${workspaceId}" is malformed.`,
            );
          }
          if (raw.workspaceId === workspaceId) {
            matched.push(toCleanVocabularyOccurrence(raw));
          }
        }

        return sortByCreatedAtThenId(matched);
      },
      parentContext,
    );
  }

  public async listByTranscript(
    workspaceId: string,
    transcriptId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly VocabularyOccurrence[]> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(transcriptId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyOccurrences'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'vocabularyOccurrences',
          'by_transcript_id',
          transcriptId,
        );

        const matched: VocabularyOccurrence[] = [];
        for (const raw of rawRecords) {
          if (!isValidVocabularyOccurrence(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listOccurrencesByTranscript',
              `Stored VocabularyOccurrence record for Transcript "${transcriptId}" is malformed.`,
            );
          }
          if (raw.workspaceId === workspaceId) {
            matched.push(toCleanVocabularyOccurrence(raw));
          }
        }

        return sortByCreatedAtThenId(matched);
      },
      parentContext,
    );
  }

  public async listBySegment(
    workspaceId: string,
    transcriptSegmentId: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly VocabularyOccurrence[]> {
    if (
      !isNonEmptyString(workspaceId) ||
      !isNonEmptyString(transcriptSegmentId)
    ) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyOccurrences'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'vocabularyOccurrences',
          'by_transcript_segment_id',
          transcriptSegmentId,
        );

        const matched: VocabularyOccurrence[] = [];
        for (const raw of rawRecords) {
          if (!isValidVocabularyOccurrence(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listOccurrencesBySegment',
              `Stored VocabularyOccurrence record for TranscriptSegment "${transcriptSegmentId}" is malformed.`,
            );
          }
          if (raw.workspaceId === workspaceId) {
            matched.push(toCleanVocabularyOccurrence(raw));
          }
        }

        return [...matched].sort((a, b) => {
          if (a.startOffset !== b.startOffset) {
            return a.startOffset - b.startOffset;
          }
          if (a.endOffset !== b.endOffset) {
            return a.endOffset - b.endOffset;
          }
          const timeDiff =
            Date.parse(a.createdAtIso) - Date.parse(b.createdAtIso);
          if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
            return timeDiff;
          }
          const isoCmp = a.createdAtIso.localeCompare(b.createdAtIso);
          return isoCmp !== 0 ? isoCmp : a.id.localeCompare(b.id);
        });
      },
      parentContext,
    );
  }

  public async findById(
    id: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<VocabularyOccurrence | null> {
    if (!isNonEmptyString(id)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyOccurrences'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('vocabularyOccurrences', id);
        if (record === undefined) {
          return null;
        }
        if (!isValidVocabularyOccurrence(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findOccurrenceById',
            `Stored VocabularyOccurrence record "${id}" is malformed.`,
          );
        }
        return toCleanVocabularyOccurrence(record);
      },
      parentContext,
    );
  }

  public async save(
    occurrence: VocabularyOccurrence,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<VocabularyOccurrence> {
    if (!isValidVocabularyOccurrence(occurrence)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveOccurrence',
        'VocabularyOccurrence violates required fields or offset bounds.',
      );
    }

    const cleaned = toCleanVocabularyOccurrence(occurrence);

    return this.unitOfWork.executeWithContext(
      [
        'vocabularyOccurrences',
        'vocabularyItems',
        'workspaces',
        'transcripts',
        'transcriptSegments',
        'appMeta',
      ],
      'readwrite',
      async (ctx) => {
        const [
          workspace,
          vocabularyItem,
          existingById,
          transcriptRaw,
          segmentRaw,
          baselineMetaRaw,
        ] = await Promise.all([
          ctx.get<unknown>('workspaces', cleaned.workspaceId),
          ctx.get<unknown>('vocabularyItems', cleaned.vocabularyItemId),
          ctx.get<unknown>('vocabularyOccurrences', cleaned.id),
          ctx.get<unknown>('transcripts', cleaned.transcriptId),
          ctx.get<unknown>('transcriptSegments', cleaned.transcriptSegmentId),
          ctx.get<unknown>('appMeta', V1_TO_V2_BASELINE_META_KEY),
        ]);

        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveOccurrence',
            `Workspace "${cleaned.workspaceId}" does not exist.`,
          );
        }

        if (
          vocabularyItem === undefined ||
          !isValidVocabularyItem(vocabularyItem)
        ) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveOccurrence',
            `Referenced VocabularyItem "${cleaned.vocabularyItemId}" does not exist.`,
          );
        }

        if (vocabularyItem.workspaceId !== cleaned.workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveOccurrence',
            `VocabularyItem "${cleaned.vocabularyItemId}" belongs to a different workspace.`,
          );
        }

        let createdAtIso = cleaned.createdAtIso;
        let existingClean: VocabularyOccurrence | null = null;

        if (existingById !== undefined) {
          if (!isValidVocabularyOccurrence(existingById)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveOccurrence',
              `Existing VocabularyOccurrence "${cleaned.id}" is malformed.`,
            );
          }
          if (
            existingById.workspaceId !== cleaned.workspaceId ||
            existingById.vocabularyItemId !== cleaned.vocabularyItemId
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveOccurrence',
              'Cannot reassign VocabularyOccurrence workspaceId or vocabularyItemId.',
            );
          }
          existingClean = toCleanVocabularyOccurrence(existingById);
          createdAtIso = existingClean.createdAtIso;
        }

        let baselineOccurrenceIds: ReadonlySet<string>;
        try {
          const parsedBaseline = parseV1ToV2MigrationBaseline(baselineMetaRaw);
          baselineOccurrenceIds = parsedBaseline?.occurrenceIds ?? new Set();
        } catch (error) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'saveOccurrence',
            error instanceof Error
              ? error.message
              : 'Stored v1-to-v2 migration baseline is malformed.',
          );
        }

        const isRegisteredLegacy =
          existingClean !== null && baselineOccurrenceIds.has(cleaned.id);

        if (transcriptRaw === undefined && segmentRaw === undefined) {
          const canPreserveLegacyLinkage =
            isRegisteredLegacy &&
            existingClean !== null &&
            cleaned.transcriptId === existingClean.transcriptId &&
            cleaned.transcriptSegmentId === existingClean.transcriptSegmentId &&
            cleaned.startOffset === existingClean.startOffset &&
            cleaned.endOffset === existingClean.endOffset;

          if (!canPreserveLegacyLinkage) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveOccurrence',
              `VocabularyOccurrence "${cleaned.id}" must reference existing Transcript "${cleaned.transcriptId}" and TranscriptSegment "${cleaned.transcriptSegmentId}".`,
            );
          }
        } else if (transcriptRaw === undefined || segmentRaw === undefined) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveOccurrence',
            `VocabularyOccurrence "${cleaned.id}" has a partially resolved Transcript/TranscriptSegment reference.`,
          );
        } else {
          if (!isValidTranscript(transcriptRaw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveOccurrence',
              `Referenced Transcript "${cleaned.transcriptId}" is malformed.`,
            );
          }
          if (!isValidTranscriptSegment(segmentRaw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveOccurrence',
              `Referenced TranscriptSegment "${cleaned.transcriptSegmentId}" is malformed.`,
            );
          }

          const cleanTranscript = toCleanTranscript(transcriptRaw);
          const cleanSegment = toCleanTranscriptSegment(segmentRaw);

          if (cleanTranscript.workspaceId !== cleaned.workspaceId) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveOccurrence',
              `Transcript "${cleanTranscript.id}" belongs to a different workspace.`,
            );
          }

          const isCreatingOrRelinking =
            existingClean === null ||
            existingClean.transcriptId !== cleanTranscript.id;
          if (isCreatingOrRelinking && cleanTranscript.archive.isArchived) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveOccurrence',
              `Cannot attach VocabularyOccurrence "${cleaned.id}" to archived Transcript "${cleanTranscript.id}".`,
            );
          }

          const spanCheck = validateSegmentBackedOccurrenceSpan(
            cleaned,
            cleanSegment,
            !isRegisteredLegacy,
          );
          if (!spanCheck.ok) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveOccurrence',
              spanCheck.message,
            );
          }
        }

        const recordToSave: VocabularyOccurrence = {
          ...cleaned,
          createdAtIso,
        };

        await ctx.put('vocabularyOccurrences', recordToSave);
        return recordToSave;
      },
      parentContext,
    );
  }
}
