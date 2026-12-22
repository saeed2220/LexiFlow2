import type {StorageScope} from '../../application';
import {isValidSchedulingEpoch} from '../../domain';
import {
  isValidLegacyReviewLog,
  isValidLegacySchedulingState,
} from '../repositories/studyRecordValidators';
import {StorageError} from './StorageErrors';

export const LEXIFLOW_DB_NAME = 'lexiflow2-local-db';
export const SCHEMA_VERSION = 3;
export const V1_TO_V2_BASELINE_META_KEY = 'migration:v1-to-v2-baseline';

export type ObjectStoreName = StorageScope;

export interface IndexDefinition {
  readonly name: string;
  readonly keyPath: string | readonly string[];
  readonly unique: boolean;
  readonly multiEntry?: boolean;
}

export interface ObjectStoreDefinition {
  readonly name: ObjectStoreName;
  readonly keyPath: string | readonly string[];
  readonly autoIncrement?: boolean;
  readonly indexes: readonly IndexDefinition[];
}

export interface SchemaMigrationContext {
  readonly oldVersion: number;
  readonly newVersion: number;
  readonly onAsyncError?: (error: unknown) => void;
}

export interface SchemaMigration {
  readonly version: number;
  readonly description: string;
  upgrade(
    database: IDBDatabase,
    transaction: IDBTransaction,
    context?: SchemaMigrationContext,
  ): void;
}

/**
 * Approved IndexedDB Schema v1 object stores and indexes (10 stores).
 * Preserved unchanged for deterministic v1 creation and v1 -> v2 upgrade continuity.
 */
export const V1_OBJECT_STORES: readonly ObjectStoreDefinition[] = [
  {
    name: 'workspaces',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_ownership_mode',
        keyPath: 'ownershipMode',
        unique: false,
      },
      {
        name: 'by_owner_user_id',
        keyPath: 'ownerUserId',
        unique: false,
      },
    ],
  },
  {
    name: 'userProfiles',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_mode',
        keyPath: 'mode',
        unique: false,
      },
      {
        name: 'by_active_workspace_id',
        keyPath: 'activeWorkspaceId',
        unique: false,
      },
    ],
  },
  {
    name: 'appMeta',
    keyPath: 'key',
    indexes: [
      {
        name: 'by_updated_at',
        keyPath: 'updatedAtIso',
        unique: false,
      },
    ],
  },
  {
    name: 'lexicalForms',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_language_normalized',
        keyPath: ['language', 'normalizedForm'],
        unique: true,
      },
      {
        name: 'by_normalized_form',
        keyPath: 'normalizedForm',
        unique: false,
      },
    ],
  },
  {
    name: 'vocabularyItems',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_workspace_lexical_sense',
        keyPath: ['workspaceId', 'lexicalFormId', 'senseIndex'],
        unique: true,
      },
      {
        name: 'by_lexical_form_id',
        keyPath: 'lexicalFormId',
        unique: false,
      },
      {
        name: 'by_workspace_updated',
        keyPath: ['workspaceId', 'updatedAtIso'],
        unique: false,
      },
    ],
  },
  {
    name: 'decks',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_workspace_updated',
        keyPath: ['workspaceId', 'updatedAtIso'],
        unique: false,
      },
      {
        name: 'by_media_source_id',
        keyPath: 'mediaSourceId',
        unique: false,
      },
    ],
  },
  {
    name: 'flashcards',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_deck_id',
        keyPath: 'deckId',
        unique: false,
      },
      {
        name: 'by_vocabulary_item_id',
        keyPath: 'vocabularyItemId',
        unique: false,
      },
      {
        // Intentionally non-unique so archived historical Flashcards can coexist
        // with one newly created active Flashcard for the same (vocabularyItemId, deckId).
        name: 'by_vocab_deck',
        keyPath: ['vocabularyItemId', 'deckId'],
        unique: false,
      },
      {
        name: 'by_workspace_deck',
        keyPath: ['workspaceId', 'deckId'],
        unique: false,
      },
    ],
  },
  {
    name: 'schedulingStates',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_flashcard_id',
        keyPath: 'flashcardId',
        unique: true,
      },
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_workspace_due',
        keyPath: ['workspaceId', 'snapshot.dueAtIso'],
        unique: false,
      },
    ],
  },
  {
    name: 'reviewLogs',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_flashcard_id',
        keyPath: 'flashcardId',
        unique: false,
      },
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_workspace_reviewed_at',
        keyPath: ['workspaceId', 'reviewedAtIso'],
        unique: false,
      },
      {
        name: 'by_flashcard_reviewed_at',
        keyPath: ['flashcardId', 'reviewedAtIso'],
        unique: false,
      },
    ],
  },
  {
    name: 'vocabularyOccurrences',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_vocabulary_item_id',
        keyPath: 'vocabularyItemId',
        unique: false,
      },
      {
        name: 'by_transcript_id',
        keyPath: 'transcriptId',
        unique: false,
      },
      {
        name: 'by_transcript_segment_id',
        keyPath: 'transcriptSegmentId',
        unique: false,
      },
    ],
  },
];

/**
 * Schema v2 additive object stores (Stage 3.2):
 * - mediaSources
 * - transcripts (boolean `isActiveVersion` intentionally excluded from IDB index keys)
 * - transcriptSegments
 */
export const V2_ADDED_OBJECT_STORES: readonly ObjectStoreDefinition[] = [
  {
    name: 'mediaSources',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_workspace_updated',
        keyPath: ['workspaceId', 'updatedAtIso'],
        unique: false,
      },
      {
        name: 'by_workspace_kind',
        keyPath: ['workspaceId', 'kind'],
        unique: false,
      },
      {
        name: 'by_workspace_source_url',
        keyPath: ['workspaceId', 'sourceUrl'],
        unique: false,
      },
    ],
  },
  {
    name: 'transcripts',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_media_source_id',
        keyPath: 'mediaSourceId',
        unique: false,
      },
      {
        name: 'by_workspace_media_lang_version',
        keyPath: ['workspaceId', 'mediaSourceId', 'language', 'versionNumber'],
        unique: true,
      },
      {
        name: 'by_media_lang_hash',
        keyPath: ['mediaSourceId', 'language', 'contentHash'],
        unique: false,
      },
    ],
  },
  {
    name: 'transcriptSegments',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_transcript_id',
        keyPath: 'transcriptId',
        unique: false,
      },
      {
        name: 'by_transcript_segment_index',
        keyPath: ['transcriptId', 'segmentIndex'],
        unique: true,
      },
      {
        name: 'by_transcript_start_ms',
        keyPath: ['transcriptId', 'startMs'],
        unique: false,
      },
    ],
  },
];

export const V2_OBJECT_STORES: readonly ObjectStoreDefinition[] = [
  ...V1_OBJECT_STORES,
  ...V2_ADDED_OBJECT_STORES,
];

/**
 * Schema v3 additive object store (Stage 3.6E.2B):
 * - schedulingResetEvents (immutable append-only epoch reset audit store)
 */
export const V3_ADDED_OBJECT_STORES: readonly ObjectStoreDefinition[] = [
  {
    name: 'schedulingResetEvents',
    keyPath: 'id',
    indexes: [
      {
        name: 'by_flashcard_id',
        keyPath: 'flashcardId',
        unique: false,
      },
      {
        name: 'by_workspace_id',
        keyPath: 'workspaceId',
        unique: false,
      },
      {
        name: 'by_flashcard_new_epoch',
        keyPath: ['flashcardId', 'newEpoch'],
        unique: true,
      },
      {
        name: 'by_flashcard_occurred_at',
        keyPath: ['flashcardId', 'occurredAtIso'],
        unique: false,
      },
    ],
  },
];

export const V3_OBJECT_STORES: readonly ObjectStoreDefinition[] = [
  ...V2_OBJECT_STORES,
  ...V3_ADDED_OBJECT_STORES,
];

export function ensureIndex(
  store: IDBObjectStore,
  definition: IndexDefinition,
): IDBIndex {
  if (store.indexNames.contains(definition.name)) {
    return store.index(definition.name);
  }
  const keyPath = Array.isArray(definition.keyPath)
    ? [...definition.keyPath]
    : (definition.keyPath as string);
  return store.createIndex(definition.name, keyPath, {
    unique: definition.unique,
    multiEntry: definition.multiEntry ?? false,
  });
}

export function ensureObjectStore(
  database: IDBDatabase,
  transaction: IDBTransaction,
  definition: ObjectStoreDefinition,
): IDBObjectStore {
  const keyPath = Array.isArray(definition.keyPath)
    ? [...definition.keyPath]
    : (definition.keyPath as string);

  const store = database.objectStoreNames.contains(definition.name)
    ? transaction.objectStore(definition.name)
    : database.createObjectStore(definition.name, {
        keyPath,
        autoIncrement: definition.autoIncrement ?? false,
      });

  for (const indexDefinition of definition.indexes) {
    ensureIndex(store, indexDefinition);
  }

  return store;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Pure event-driven Schema v1 -> v2 cursor reconciliation inside `versionchange`:
 * - ZERO `await`, Promises, timers, crypto, or fetch.
 * - Captures all pre-existing v1 VocabularyOccurrence IDs into appMeta baseline.
 * - Clears any dangling `Deck.mediaSourceId` values and records the cleared links.
 */
function runV1ToV2CursorReconciliation(
  transaction: IDBTransaction,
  context?: SchemaMigrationContext,
): void {
  const legacyOccurrenceIds: string[] = [];
  const clearedDeckMediaLinks: Array<{
    deckId: string;
    workspaceId: string;
    previousMediaSourceId: string;
  }> = [];

  let aborted = false;
  let occScanDone = false;
  let deckScanDone = false;

  const reportFailure = (error: unknown): void => {
    if (aborted) {
      return;
    }
    aborted = true;
    try {
      context?.onAsyncError?.(error);
    } catch {
      // Async error reporters must never throw inside IndexedDB callbacks.
    }
    try {
      transaction.abort();
    } catch {
      // Transaction may already be aborting or inactive.
    }
  };

  const maybeWriteBaseline = (): void => {
    if (aborted || !occScanDone || !deckScanDone) {
      return;
    }

    try {
      const appMetaStore = transaction.objectStore('appMeta');
      const nowIso = new Date().toISOString();
      const sortedOccurrenceIds = [...legacyOccurrenceIds].sort((a, b) =>
        a.localeCompare(b),
      );
      const sortedClearedDecks = [...clearedDeckMediaLinks].sort((a, b) =>
        a.deckId.localeCompare(b.deckId),
      );

      const putRequest = appMetaStore.put({
        key: V1_TO_V2_BASELINE_META_KEY,
        value: {
          schemaFrom: 1,
          schemaTo: 2,
          migratedAtIso: nowIso,
          occurrenceIds: sortedOccurrenceIds,
          clearedDeckMediaLinks: sortedClearedDecks,
        },
        updatedAtIso: nowIso,
      });

      putRequest.onerror = (): void => {
        reportFailure(
          putRequest.error ??
            new StorageError(
              'TRANSACTION_ABORTED',
              'upgrade.v2.appMetaPut',
              'Failed to persist Schema v1 -> v2 baseline metadata.',
            ),
        );
      };
    } catch (error) {
      reportFailure(error);
    }
  };

  const occurrencesStore = transaction.objectStore('vocabularyOccurrences');
  const decksStore = transaction.objectStore('decks');

  const occCursorRequest = occurrencesStore.openCursor();
  occCursorRequest.onsuccess = (): void => {
    if (aborted) {
      return;
    }
    const cursor = occCursorRequest.result;
    if (!cursor) {
      occScanDone = true;
      maybeWriteBaseline();
      return;
    }

    const record = cursor.value as unknown;
    if (
      !isPlainRecord(record) ||
      typeof record.id !== 'string' ||
      record.id.trim().length === 0
    ) {
      reportFailure(
        new StorageError(
          'CORRUPT_RECORD',
          'upgrade.v2.vocabularyOccurrences',
          'Encountered a corrupt VocabularyOccurrence record without a valid string id during Schema v1 -> v2 migration.',
        ),
      );
      return;
    }

    legacyOccurrenceIds.push(record.id);
    try {
      cursor.continue();
    } catch (error) {
      reportFailure(error);
    }
  };
  occCursorRequest.onerror = (): void => {
    reportFailure(
      occCursorRequest.error ??
        new StorageError(
          'TRANSACTION_ABORTED',
          'upgrade.v2.vocabularyOccurrences',
          'Failed scanning vocabularyOccurrences cursor during Schema v1 -> v2 migration.',
        ),
    );
  };

  const deckCursorRequest = decksStore.openCursor();
  deckCursorRequest.onsuccess = (): void => {
    if (aborted) {
      return;
    }
    const cursor = deckCursorRequest.result;
    if (!cursor) {
      deckScanDone = true;
      maybeWriteBaseline();
      return;
    }

    const record = cursor.value as unknown;
    if (
      !isPlainRecord(record) ||
      typeof record.id !== 'string' ||
      record.id.trim().length === 0 ||
      typeof record.workspaceId !== 'string' ||
      record.workspaceId.trim().length === 0
    ) {
      reportFailure(
        new StorageError(
          'CORRUPT_RECORD',
          'upgrade.v2.decks',
          'Encountered a corrupt Deck record during Schema v1 -> v2 migration.',
        ),
      );
      return;
    }

    const rawMediaSourceId = record.mediaSourceId;
    if (rawMediaSourceId !== null && rawMediaSourceId !== undefined) {
      if (typeof rawMediaSourceId !== 'string') {
        reportFailure(
          new StorageError(
            'CORRUPT_RECORD',
            'upgrade.v2.decks',
            `Deck "${record.id}" contains invalid non-string mediaSourceId during Schema v1 -> v2 migration.`,
          ),
        );
        return;
      }

      if (rawMediaSourceId.trim().length > 0) {
        clearedDeckMediaLinks.push({
          deckId: record.id,
          workspaceId: record.workspaceId,
          previousMediaSourceId: rawMediaSourceId,
        });
      }

      const clearedDeck: Record<string, unknown> = {
        ...record,
        mediaSourceId: null,
      };
      try {
        const updateRequest = cursor.update(clearedDeck);
        updateRequest.onsuccess = (): void => {
          if (aborted) {
            return;
          }
          try {
            cursor.continue();
          } catch (error) {
            reportFailure(error);
          }
        };
        updateRequest.onerror = (): void => {
          reportFailure(
            updateRequest.error ??
              new StorageError(
                'TRANSACTION_ABORTED',
                'upgrade.v2.decksUpdate',
                `Failed clearing dangling mediaSourceId on Deck "${record.id}".`,
              ),
          );
        };
      } catch (error) {
        reportFailure(error);
      }
      return;
    }

    try {
      cursor.continue();
    } catch (error) {
      reportFailure(error);
    }
  };
  deckCursorRequest.onerror = (): void => {
    reportFailure(
      deckCursorRequest.error ??
        new StorageError(
          'TRANSACTION_ABORTED',
          'upgrade.v2.decks',
          'Failed scanning decks cursor during Schema v1 -> v2 migration.',
        ),
    );
  };
}

/**
 * Pure event-driven Schema v2 -> v3 cursor migration inside `versionchange`:
 * - ZERO `await`, Promises, timers, crypto, or fetch.
 * - Pass 1 validates ALL existing `schedulingStates` and `reviewLogs` structurally
 *   (including Safe Integer `schedulingEpoch` validation when present) BEFORE
 *   issuing any writes.
 * - Pass 2 populates missing `schedulingEpoch: 0` cleanly while preserving all
 *   historical records, `appMeta`, and `migration:v1-to-v2-baseline` untouched.
 * - Aborts atomically with `CORRUPT_RECORD` on any malformed record or unsafe epoch.
 */
function runV2ToV3CursorMigration(
  transaction: IDBTransaction,
  context?: SchemaMigrationContext,
): void {
  const schedulingStatesToUpgrade: Array<Record<string, unknown>> = [];
  const reviewLogsToUpgrade: Array<Record<string, unknown>> = [];

  let aborted = false;
  let schedulingScanDone = false;
  let reviewLogScanDone = false;

  const reportFailure = (error: unknown): void => {
    if (aborted) {
      return;
    }
    aborted = true;
    try {
      context?.onAsyncError?.(error);
    } catch {
      // Async error reporters must never throw inside IndexedDB callbacks.
    }
    try {
      transaction.abort();
    } catch {
      // Transaction may already be aborting or inactive.
    }
  };

  const schedulingStore = transaction.objectStore('schedulingStates');
  const reviewLogStore = transaction.objectStore('reviewLogs');

  const applyEpochUpgrades = (): void => {
    if (aborted || !schedulingScanDone || !reviewLogScanDone) {
      return;
    }

    try {
      for (const record of schedulingStatesToUpgrade) {
        const putRequest = schedulingStore.put({
          ...record,
          schedulingEpoch: 0,
        });
        putRequest.onerror = (): void => {
          reportFailure(
            putRequest.error ??
              new StorageError(
                'TRANSACTION_ABORTED',
                'upgrade.v3.schedulingStatesPut',
                'Failed upgrading SchedulingState record with schedulingEpoch = 0.',
              ),
          );
        };
      }

      for (const record of reviewLogsToUpgrade) {
        const putRequest = reviewLogStore.put({
          ...record,
          schedulingEpoch: 0,
        });
        putRequest.onerror = (): void => {
          reportFailure(
            putRequest.error ??
              new StorageError(
                'TRANSACTION_ABORTED',
                'upgrade.v3.reviewLogsPut',
                'Failed upgrading ReviewLog record with schedulingEpoch = 0.',
              ),
          );
        };
      }
    } catch (error) {
      reportFailure(error);
    }
  };

  const schedulingCursorRequest = schedulingStore.openCursor();
  schedulingCursorRequest.onsuccess = (): void => {
    if (aborted) {
      return;
    }
    const cursor = schedulingCursorRequest.result;
    if (!cursor) {
      schedulingScanDone = true;
      applyEpochUpgrades();
      return;
    }

    const record = cursor.value as unknown;
    if (!isPlainRecord(record) || !isValidLegacySchedulingState(record)) {
      reportFailure(
        new StorageError(
          'CORRUPT_RECORD',
          'upgrade.v3.schedulingStates',
          'Encountered a corrupt or non-Safe-Integer SchedulingState record during Schema v2 -> v3 migration.',
        ),
      );
      return;
    }

    const rawEpoch = (record as {schedulingEpoch?: unknown}).schedulingEpoch;
    if (rawEpoch !== undefined && !isValidSchedulingEpoch(rawEpoch)) {
      reportFailure(
        new StorageError(
          'CORRUPT_RECORD',
          'upgrade.v3.schedulingStates',
          `SchedulingState "${String(record.id)}" has invalid schedulingEpoch (${String(rawEpoch)}).`,
        ),
      );
      return;
    }

    if (rawEpoch === undefined) {
      schedulingStatesToUpgrade.push(record);
    }

    try {
      cursor.continue();
    } catch (error) {
      reportFailure(error);
    }
  };
  schedulingCursorRequest.onerror = (): void => {
    reportFailure(
      schedulingCursorRequest.error ??
        new StorageError(
          'TRANSACTION_ABORTED',
          'upgrade.v3.schedulingStates',
          'Failed scanning schedulingStates cursor during Schema v2 -> v3 migration.',
        ),
    );
  };

  const reviewLogCursorRequest = reviewLogStore.openCursor();
  reviewLogCursorRequest.onsuccess = (): void => {
    if (aborted) {
      return;
    }
    const cursor = reviewLogCursorRequest.result;
    if (!cursor) {
      reviewLogScanDone = true;
      applyEpochUpgrades();
      return;
    }

    const record = cursor.value as unknown;
    if (!isPlainRecord(record) || !isValidLegacyReviewLog(record)) {
      reportFailure(
        new StorageError(
          'CORRUPT_RECORD',
          'upgrade.v3.reviewLogs',
          'Encountered a corrupt or non-Safe-Integer ReviewLog record during Schema v2 -> v3 migration.',
        ),
      );
      return;
    }

    const rawEpoch = (record as {schedulingEpoch?: unknown}).schedulingEpoch;
    if (rawEpoch !== undefined && !isValidSchedulingEpoch(rawEpoch)) {
      reportFailure(
        new StorageError(
          'CORRUPT_RECORD',
          'upgrade.v3.reviewLogs',
          `ReviewLog "${String(record.id)}" has invalid schedulingEpoch (${String(rawEpoch)}).`,
        ),
      );
      return;
    }

    if (rawEpoch === undefined) {
      reviewLogsToUpgrade.push(record);
    }

    try {
      cursor.continue();
    } catch (error) {
      reportFailure(error);
    }
  };
  reviewLogCursorRequest.onerror = (): void => {
    reportFailure(
      reviewLogCursorRequest.error ??
        new StorageError(
          'TRANSACTION_ABORTED',
          'upgrade.v3.reviewLogs',
          'Failed scanning reviewLogs cursor during Schema v2 -> v3 migration.',
        ),
    );
  };
}

export const SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    description:
      'Create Phase 2 local-first object stores and indexes (excluding deferred media/transcript stores)',
    upgrade(database: IDBDatabase, transaction: IDBTransaction): void {
      for (const storeDefinition of V1_OBJECT_STORES) {
        ensureObjectStore(database, transaction, storeDefinition);
      }
    },
  },
  {
    version: 2,
    description:
      'Add Schema v2 mediaSources, transcripts, and transcriptSegments stores and reconcile Schema v1 legacy baseline via event-driven cursors',
    upgrade(
      database: IDBDatabase,
      transaction: IDBTransaction,
      context?: SchemaMigrationContext,
    ): void {
      for (const storeDefinition of V2_OBJECT_STORES) {
        ensureObjectStore(database, transaction, storeDefinition);
      }

      if (context && context.oldVersion === 1) {
        runV1ToV2CursorReconciliation(transaction, context);
      }
    },
  },
  {
    version: 3,
    description:
      'Add Schema v3 schedulingResetEvents store and initialize schedulingEpoch = 0 across validated existing schedulingStates and reviewLogs',
    upgrade(
      database: IDBDatabase,
      transaction: IDBTransaction,
      context?: SchemaMigrationContext,
    ): void {
      for (const storeDefinition of V3_OBJECT_STORES) {
        ensureObjectStore(database, transaction, storeDefinition);
      }

      if (context && context.oldVersion >= 1 && context.oldVersion < 3) {
        runV2ToV3CursorMigration(transaction, context);
      }
    },
  },
];

export function validateSchemaMigrations(
  migrations: readonly SchemaMigration[],
): readonly SchemaMigration[] {
  if (migrations.length === 0) {
    throw new Error('IndexedDB schema migration registry cannot be empty.');
  }

  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  let expectedVersion = 1;

  for (const migration of sorted) {
    if (!Number.isInteger(migration.version) || migration.version < 1) {
      throw new Error(
        `Invalid IndexedDB schema migration version: ${migration.version}`,
      );
    }
    if (migration.version < expectedVersion) {
      throw new Error(
        `Duplicate IndexedDB schema migration version: ${migration.version}`,
      );
    }
    if (migration.version > expectedVersion) {
      throw new Error(
        `Missing IndexedDB schema migration version ${expectedVersion} before version ${migration.version}.`,
      );
    }
    expectedVersion += 1;
  }

  return sorted;
}

export function applySchemaMigrations(
  database: IDBDatabase,
  transaction: IDBTransaction,
  oldVersion: number,
  newVersion: number,
  migrations: readonly SchemaMigration[] = SCHEMA_MIGRATIONS,
  context?: Omit<SchemaMigrationContext, 'oldVersion' | 'newVersion'>,
): void {
  const orderedMigrations = validateSchemaMigrations(migrations);
  const highestVersion =
    orderedMigrations[orderedMigrations.length - 1].version;

  if (!Number.isInteger(newVersion) || newVersion < 1) {
    throw new Error(`Invalid target IndexedDB schema version: ${newVersion}`);
  }
  if (newVersion < oldVersion) {
    throw new Error(
      `Cannot downgrade IndexedDB schema from version ${oldVersion} to ${newVersion}.`,
    );
  }
  if (newVersion > highestVersion) {
    throw new Error(
      `Target IndexedDB schema version ${newVersion} exceeds highest registered migration version ${highestVersion}.`,
    );
  }

  const migrationContext: SchemaMigrationContext = {
    oldVersion,
    newVersion,
    onAsyncError: context?.onAsyncError,
  };

  for (const migration of orderedMigrations) {
    if (migration.version > oldVersion && migration.version <= newVersion) {
      migration.upgrade(database, transaction, migrationContext);
    }
  }
}
