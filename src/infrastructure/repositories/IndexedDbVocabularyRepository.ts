import {
  createArchivedMetadata,
  type IVocabularyRepository,
  type LexicalForm,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import {type IndexedDbUnitOfWork, StorageError} from '../database';
import {IndexedDbLexicalFormRepository} from './IndexedDbLexicalFormRepository';
import {IndexedDbVocabularyOccurrenceRepository} from './IndexedDbVocabularyOccurrenceRepository';
import {
  isValidLexicalForm,
  isValidVocabularyItem,
  sortByCreatedAtThenId,
  toCleanVocabularyItem,
} from './studyRecordValidators';
import {
  isNonEmptyString,
  isValidIsoTimestamp,
  isValidWorkspace,
} from './workspaceRecordValidators';

/**
 * IndexedDB implementation of IVocabularyRepository backed by Schema v1 stores
 * (`lexicalForms`, `vocabularyItems`, `vocabularyOccurrences`, `workspaces`).
 */
export class IndexedDbVocabularyRepository implements IVocabularyRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;
  private readonly lexicalFormRepository: IndexedDbLexicalFormRepository;
  private readonly occurrenceRepository: IndexedDbVocabularyOccurrenceRepository;

  public constructor(
    unitOfWork: IndexedDbUnitOfWork,
    lexicalFormRepository: IndexedDbLexicalFormRepository = new IndexedDbLexicalFormRepository(
      unitOfWork,
    ),
    occurrenceRepository: IndexedDbVocabularyOccurrenceRepository = new IndexedDbVocabularyOccurrenceRepository(
      unitOfWork,
    ),
  ) {
    this.unitOfWork = unitOfWork;
    this.lexicalFormRepository = lexicalFormRepository;
    this.occurrenceRepository = occurrenceRepository;
  }

  public async listByWorkspace(
    workspaceId: string,
  ): Promise<readonly VocabularyItem[]> {
    if (!isNonEmptyString(workspaceId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyItems'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'vocabularyItems',
          'by_workspace_id',
          workspaceId,
        );

        const validated = rawRecords.map((raw) => {
          if (!isValidVocabularyItem(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listVocabularyByWorkspace',
              `Stored VocabularyItem record in workspace "${workspaceId}" is malformed.`,
            );
          }
          return toCleanVocabularyItem(raw);
        });

        return sortByCreatedAtThenId(validated);
      },
    );
  }

  public async listActiveByWorkspace(
    workspaceId: string,
  ): Promise<readonly VocabularyItem[]> {
    const items = await this.listByWorkspace(workspaceId);
    return items.filter((item) => !item.archive.isArchived);
  }

  public async findById(id: string): Promise<VocabularyItem | null> {
    if (!isNonEmptyString(id)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyItems'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('vocabularyItems', id);
        if (record === undefined) {
          return null;
        }
        if (!isValidVocabularyItem(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findVocabularyItemById',
            `Stored VocabularyItem record "${id}" is malformed.`,
          );
        }
        return toCleanVocabularyItem(record);
      },
    );
  }

  public async findByWorkspaceAndLexicalSense(
    workspaceId: string,
    lexicalFormId: string,
    senseIndex: number,
  ): Promise<VocabularyItem | null> {
    if (
      !isNonEmptyString(workspaceId) ||
      !isNonEmptyString(lexicalFormId) ||
      !Number.isInteger(senseIndex) ||
      senseIndex < 1
    ) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyItems'],
      'readonly',
      async (ctx) => {
        const record = await ctx.getByIndex<unknown>(
          'vocabularyItems',
          'by_workspace_lexical_sense',
          [workspaceId, lexicalFormId, senseIndex],
        );
        if (record === undefined) {
          return null;
        }
        if (!isValidVocabularyItem(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findByWorkspaceAndLexicalSense',
            `Stored VocabularyItem record for (${workspaceId}, ${lexicalFormId}, ${senseIndex}) is malformed.`,
          );
        }
        return toCleanVocabularyItem(record);
      },
    );
  }

  public findLexicalFormById(id: string): Promise<LexicalForm | null> {
    return this.lexicalFormRepository.findById(id);
  }

  public listLexicalFormsByIds(
    ids: readonly string[],
  ): Promise<readonly LexicalForm[]> {
    return this.lexicalFormRepository.listByIds(ids);
  }

  public findLexicalFormByNormalized(
    normalizedForm: string,
  ): Promise<LexicalForm | null> {
    return this.lexicalFormRepository.findByNormalized(normalizedForm);
  }

  public saveLexicalForm(lexicalForm: LexicalForm): Promise<LexicalForm> {
    return this.lexicalFormRepository.save(lexicalForm);
  }

  public async saveVocabularyItem(
    item: VocabularyItem,
  ): Promise<VocabularyItem> {
    if (!isValidVocabularyItem(item)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveVocabularyItem',
        'VocabularyItem violates required domain fields or senseIndex invariants.',
      );
    }

    const cleaned = toCleanVocabularyItem(item);

    return this.unitOfWork.executeWithContext(
      ['vocabularyItems', 'lexicalForms', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          cleaned.workspaceId,
        );
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveVocabularyItem',
            `Workspace "${cleaned.workspaceId}" does not exist.`,
          );
        }

        const lexicalForm = await ctx.get<unknown>(
          'lexicalForms',
          cleaned.lexicalFormId,
        );
        if (lexicalForm === undefined || !isValidLexicalForm(lexicalForm)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveVocabularyItem',
            `Referenced LexicalForm "${cleaned.lexicalFormId}" does not exist.`,
          );
        }

        const existingById = await ctx.get<unknown>(
          'vocabularyItems',
          cleaned.id,
        );
        let createdAtIso = cleaned.createdAtIso;

        if (existingById !== undefined) {
          if (!isValidVocabularyItem(existingById)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveVocabularyItem',
              `Existing VocabularyItem "${cleaned.id}" is malformed.`,
            );
          }
          if (
            existingById.workspaceId !== cleaned.workspaceId ||
            existingById.lexicalFormId !== cleaned.lexicalFormId
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveVocabularyItem',
              'Cannot reassign VocabularyItem workspaceId or lexicalFormId.',
            );
          }
          createdAtIso = existingById.createdAtIso;
        }

        const existingBySense = await ctx.getByIndex<unknown>(
          'vocabularyItems',
          'by_workspace_lexical_sense',
          [cleaned.workspaceId, cleaned.lexicalFormId, cleaned.senseIndex],
        );
        if (existingBySense !== undefined) {
          if (!isValidVocabularyItem(existingBySense)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveVocabularyItem',
              `Existing VocabularyItem for sense (${cleaned.workspaceId}, ${cleaned.lexicalFormId}, ${cleaned.senseIndex}) is malformed.`,
            );
          }
          if (existingBySense.id !== cleaned.id) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveVocabularyItem',
              `VocabularyItem already exists for workspace "${cleaned.workspaceId}", lexicalForm "${cleaned.lexicalFormId}", senseIndex ${cleaned.senseIndex}.`,
            );
          }
        }

        const recordToSave: VocabularyItem = {
          ...cleaned,
          createdAtIso,
        };

        await ctx.put('vocabularyItems', recordToSave);
        return recordToSave;
      },
    );
  }

  public async archiveVocabularyItem(
    workspaceId: string,
    vocabularyItemId: string,
    archivedAtIso: string,
  ): Promise<VocabularyItem | null> {
    if (!isValidIsoTimestamp(archivedAtIso)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'archiveVocabularyItem',
        'archivedAtIso must be a valid ISO timestamp.',
      );
    }
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(vocabularyItemId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['vocabularyItems', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>('workspaces', workspaceId);
        if (workspace === undefined || !isValidWorkspace(workspace)) {
          return null;
        }

        const existing = await ctx.get<unknown>(
          'vocabularyItems',
          vocabularyItemId,
        );
        if (existing === undefined) {
          return null;
        }
        if (!isValidVocabularyItem(existing)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'archiveVocabularyItem',
            `Stored VocabularyItem "${vocabularyItemId}" is malformed.`,
          );
        }
        if (existing.workspaceId !== workspaceId) {
          return null;
        }

        const archived: VocabularyItem = {
          ...toCleanVocabularyItem(existing),
          archive: createArchivedMetadata(archivedAtIso),
          updatedAtIso: archivedAtIso.trim(),
        };

        await ctx.put('vocabularyItems', archived);
        return archived;
      },
    );
  }

  public listOccurrencesByVocabularyItem(
    vocabularyItemId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return this.occurrenceRepository.listByVocabularyItem(vocabularyItemId);
  }

  public findOccurrenceById(id: string): Promise<VocabularyOccurrence | null> {
    return this.occurrenceRepository.findById(id);
  }

  public listOccurrencesByWorkspace(
    workspaceId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return this.occurrenceRepository.listByWorkspace(workspaceId);
  }

  public listOccurrencesByTranscript(
    workspaceId: string,
    transcriptId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return this.occurrenceRepository.listByTranscript(
      workspaceId,
      transcriptId,
    );
  }

  public listOccurrencesBySegment(
    workspaceId: string,
    transcriptSegmentId: string,
  ): Promise<readonly VocabularyOccurrence[]> {
    return this.occurrenceRepository.listBySegment(
      workspaceId,
      transcriptSegmentId,
    );
  }

  public saveOccurrence(
    occurrence: VocabularyOccurrence,
  ): Promise<VocabularyOccurrence> {
    return this.occurrenceRepository.save(occurrence);
  }
}
