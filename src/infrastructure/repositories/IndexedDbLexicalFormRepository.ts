import {normalizeLexicalForm, type LexicalForm} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
} from '../database';
import {isValidLexicalForm, toCleanLexicalForm} from './studyRecordValidators';
import {isNonEmptyString} from './workspaceRecordValidators';

/**
 * IndexedDB repository for the `lexicalForms` object store.
 * Enforces Domain language/normalization consistency and the unique
 * `(language, normalizedForm)` constraint.
 */
export class IndexedDbLexicalFormRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async findById(
    id: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<LexicalForm | null> {
    if (!isNonEmptyString(id)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['lexicalForms'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('lexicalForms', id);
        if (record === undefined) {
          return null;
        }
        if (!isValidLexicalForm(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findLexicalFormById',
            `Stored LexicalForm record "${id}" is malformed.`,
          );
        }
        return toCleanLexicalForm(record);
      },
      parentContext,
    );
  }

  public async listByIds(
    ids: readonly string[],
    parentContext?: IndexedDbTransactionContext,
  ): Promise<readonly LexicalForm[]> {
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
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
      ['lexicalForms'],
      'readonly',
      async (ctx) => {
        const rawRecords = await Promise.all(
          uniqueIds.map((id) => ctx.get<unknown>('lexicalForms', id)),
        );

        const results: LexicalForm[] = [];
        for (let i = 0; i < uniqueIds.length; i += 1) {
          const record = rawRecords[i];
          if (record === undefined) {
            continue;
          }
          if (!isValidLexicalForm(record)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listLexicalFormsByIds',
              `Stored LexicalForm record "${uniqueIds[i]}" is malformed.`,
            );
          }
          results.push(toCleanLexicalForm(record));
        }

        return results;
      },
      parentContext,
    );
  }

  public async findByNormalized(
    normalizedForm: string,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<LexicalForm | null> {
    if (!isNonEmptyString(normalizedForm)) {
      return null;
    }

    const canonical = normalizeLexicalForm(normalizedForm, 'en');
    if (canonical.length === 0) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['lexicalForms'],
      'readonly',
      async (ctx) => {
        const record = await ctx.getByIndex<unknown>(
          'lexicalForms',
          'by_language_normalized',
          ['en', canonical],
        );
        if (record === undefined) {
          return null;
        }
        if (!isValidLexicalForm(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findLexicalFormByNormalized',
            `Stored LexicalForm record for "${canonical}" is malformed.`,
          );
        }
        return toCleanLexicalForm(record);
      },
      parentContext,
    );
  }

  public async save(
    lexicalForm: LexicalForm,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<LexicalForm> {
    if (!isValidLexicalForm(lexicalForm)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveLexicalForm',
        'LexicalForm violates required fields, language, or Domain normalization invariants.',
      );
    }

    const cleaned = toCleanLexicalForm(lexicalForm);

    return this.unitOfWork.executeWithContext(
      ['lexicalForms'],
      'readwrite',
      async (ctx) => {
        const existingById = await ctx.get<unknown>('lexicalForms', cleaned.id);
        let createdAtIso = cleaned.createdAtIso;

        if (existingById !== undefined) {
          if (!isValidLexicalForm(existingById)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveLexicalForm',
              `Existing LexicalForm record "${cleaned.id}" is malformed.`,
            );
          }
          createdAtIso = existingById.createdAtIso;
        }

        const existingByNormalized = await ctx.getByIndex<unknown>(
          'lexicalForms',
          'by_language_normalized',
          ['en', cleaned.normalizedForm],
        );
        if (existingByNormalized !== undefined) {
          if (!isValidLexicalForm(existingByNormalized)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'saveLexicalForm',
              `Existing LexicalForm record for "${cleaned.normalizedForm}" is malformed.`,
            );
          }
          if (existingByNormalized.id !== cleaned.id) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveLexicalForm',
              `LexicalForm with normalized form "${cleaned.normalizedForm}" already exists under id "${existingByNormalized.id}".`,
            );
          }
        }

        const recordToSave: LexicalForm = {
          ...cleaned,
          createdAtIso,
        };

        await ctx.put('lexicalForms', recordToSave);
        return recordToSave;
      },
      parentContext,
    );
  }
}
