import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type ReviewLog,
  type SchedulingState,
  type VocabularyItem,
  type Workspace,
} from '../../src/domain';
import {
  ensureIndex,
  ensureObjectStore,
  IndexedDbClient,
  IndexedDbStorageService,
  IndexedDbUnitOfWork,
  LEXIFLOW_DB_NAME,
  mapDomExceptionToStorageErrorCode,
  runIndexedDbTransaction,
  SCHEMA_MIGRATIONS,
  SCHEMA_VERSION,
  StorageError,
  V1_OBJECT_STORES,
  V3_OBJECT_STORES,
  validateSchemaMigrations,
  type SchemaMigration,
} from '../../src/infrastructure/database';

function createTestClient(
  factory: IDBFactory = new FakeIDBFactory(),
  overrides: {
    dbName?: string;
    schemaVersion?: number;
    migrations?: readonly SchemaMigration[];
    blockedTimeoutMs?: number;
    onVersionChange?: () => void;
  } = {},
): IndexedDbClient {
  return new IndexedDbClient({
    indexedDbFactory: factory,
    dbName: overrides.dbName ?? LEXIFLOW_DB_NAME,
    schemaVersion: overrides.schemaVersion ?? SCHEMA_VERSION,
    migrations: overrides.migrations ?? SCHEMA_MIGRATIONS,
    blockedTimeoutMs: overrides.blockedTimeoutMs ?? 40,
    onVersionChange: overrides.onVersionChange,
  });
}

function createDeferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

describe('IndexedDB Core Engine & Schema v3', () => {
  it('1. creates lexiflow2-local-db at schema v3 and memoizes concurrent open()', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);

    expect(client.isAvailable()).toBe(true);
    expect(client.getDbName()).toBe('lexiflow2-local-db');
    expect(client.getTargetSchemaVersion()).toBe(SCHEMA_VERSION);
    expect(client.getObservedSchemaVersion()).toBe(0);

    const openA = client.open();
    const openB = client.open();
    expect(openA).toBe(openB);

    const [dbA, dbB] = await Promise.all([openA, openB]);
    expect(dbA).toBe(dbB);
    expect(dbA.name).toBe('lexiflow2-local-db');
    expect(dbA.version).toBe(3);
    expect(client.isOpen()).toBe(true);
    expect(client.getObservedSchemaVersion()).toBe(3);

    client.close();
  });

  it('2. creates exact v3 object stores (14 stores) and indexes including schedulingResetEvents', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);
    const db = await client.open();

    const actualStores = Array.from(db.objectStoreNames).sort();
    const expectedStores = [
      'appMeta',
      'decks',
      'flashcards',
      'lexicalForms',
      'mediaSources',
      'reviewLogs',
      'schedulingResetEvents',
      'schedulingStates',
      'transcripts',
      'transcriptSegments',
      'userProfiles',
      'vocabularyItems',
      'vocabularyOccurrences',
      'workspaces',
    ].sort();

    expect(actualStores).toEqual(expectedStores);
    expect(actualStores).toHaveLength(14);
    expect(db.objectStoreNames.contains('mediaSources')).toBe(true);
    expect(db.objectStoreNames.contains('transcripts')).toBe(true);
    expect(db.objectStoreNames.contains('transcriptSegments')).toBe(true);
    expect(db.objectStoreNames.contains('schedulingResetEvents')).toBe(true);

    await runIndexedDbTransaction(
      client,
      V3_OBJECT_STORES.map((s) => s.name),
      'readonly',
      (ctx) => {
        for (const expectedStore of V3_OBJECT_STORES) {
          const store = ctx.store(expectedStore.name);
          expect(store.keyPath).toEqual(expectedStore.keyPath);

          const actualIndexNames = Array.from(store.indexNames).sort();
          const expectedIndexNames = expectedStore.indexes
            .map((i) => i.name)
            .sort();
          expect(actualIndexNames).toEqual(expectedIndexNames);

          for (const expectedIndex of expectedStore.indexes) {
            const idx = store.index(expectedIndex.name);
            expect(idx.unique).toBe(expectedIndex.unique);
            expect(idx.keyPath).toEqual(expectedIndex.keyPath);
          }
        }
      },
    );

    client.close();
  });

  it('3. reopens an existing database without losing persisted data', async () => {
    const factory = new FakeIDBFactory();
    const firstClient = createTestClient(factory);

    const workspace: Workspace = {
      id: 'ws-guest-1',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای کار مهمان',
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    await runIndexedDbTransaction(
      firstClient,
      ['workspaces'],
      'readwrite',
      async (ctx) => {
        await ctx.put('workspaces', workspace);
      },
    );
    firstClient.close();

    const reopenedClient = createTestClient(factory);
    const restored = await runIndexedDbTransaction(
      reopenedClient,
      ['workspaces'],
      'readonly',
      (ctx) => ctx.get<Workspace>('workspaces', workspace.id),
    );

    expect(restored).toEqual(workspace);
    reopenedClient.close();
  });

  it('4. supports safe close and reopen, including closing while open() is still pending', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);

    const db1 = await client.open();
    expect(client.isOpen()).toBe(true);
    client.close();
    expect(client.isOpen()).toBe(false);
    client.close();

    const db2 = await client.open();
    expect(db2).not.toBe(db1);
    expect(client.isOpen()).toBe(true);
    client.close();

    const pending = client.open();
    client.close();
    await expect(pending).rejects.toMatchObject({
      code: 'TRANSACTION_ABORTED',
    });
    expect(client.isOpen()).toBe(false);

    const db3 = await client.open();
    expect(db3.version).toBe(SCHEMA_VERSION);
    client.close();
  });

  it('5. reports unavailable cleanly when IndexedDB is missing', async () => {
    const missingClient = new IndexedDbClient({
      indexedDbFactory: null,
    });
    const storageService = new IndexedDbStorageService(missingClient, {
      storageManager: null,
    });

    expect(missingClient.isAvailable()).toBe(false);
    await expect(missingClient.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'STORAGE_UNAVAILABLE',
    });

    expect(await storageService.isAvailable()).toBe(false);
    const status = await storageService.initialize();
    expect(status).toEqual({
      driverName: 'indexeddb',
      available: false,
      persistenceStatus: 'unknown',
      schemaVersion: 0,
      lastErrorCode: 'STORAGE_UNAVAILABLE',
    });
  });

  it('6. handles forward-only upgrades, idempotency, continuity checks, and failed upgrade rollback', async () => {
    const factory = new FakeIDBFactory();
    const clientV1 = createTestClient(factory, {
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });

    const deck: Deck = {
      id: 'deck-upgrade-1',
      workspaceId: 'ws-1',
      title: 'Core Vocabulary',
      description: 'Must survive v1 -> v2 -> v3 upgrade',
      mediaSourceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    await runIndexedDbTransaction(clientV1, ['decks'], 'readwrite', (ctx) =>
      ctx.put('decks', deck),
    );
    clientV1.close();

    // Contiguous versions [1, 2, 3, 4] are accepted and preserve existing data.
    const simulatedV4Migrations: readonly SchemaMigration[] = [
      ...SCHEMA_MIGRATIONS,
      {
        version: 4,
        description: 'Idempotent v4 migration verification',
        upgrade(database, transaction) {
          // Re-running ensureObjectStore / ensureIndex on existing v1/v2/v3 store must be idempotent and non-destructive.
          const existingDecksStore = ensureObjectStore(
            database,
            transaction,
            V1_OBJECT_STORES.find((s) => s.name === 'decks')!,
          );
          ensureIndex(existingDecksStore, {
            name: 'by_workspace_id',
            keyPath: 'workspaceId',
            unique: false,
          });
          if (!database.objectStoreNames.contains('v4ProbeStore')) {
            database.createObjectStore('v4ProbeStore', {keyPath: 'id'});
          }
        },
      },
    ];

    expect(validateSchemaMigrations(simulatedV4Migrations)).toHaveLength(4);

    const clientV4 = createTestClient(factory, {
      schemaVersion: 4,
      migrations: simulatedV4Migrations,
    });

    const upgradedDb = await clientV4.open();
    expect(upgradedDb.version).toBe(4);
    expect(upgradedDb.objectStoreNames.contains('v4ProbeStore')).toBe(true);

    const preservedDeck = await runIndexedDbTransaction(
      clientV4,
      ['decks'],
      'readonly',
      (ctx) => ctx.get<Deck>('decks', deck.id),
    );
    expect(preservedDeck).toEqual(deck);
    clientV4.close();

    // Failed v5 upgrade aborts upgrade transaction without bumping version or leaving partial store.
    const failingV5Client = createTestClient(factory, {
      schemaVersion: 5,
      migrations: [
        ...simulatedV4Migrations,
        {
          version: 5,
          description: 'Failing v5 migration',
          upgrade(database) {
            database.createObjectStore('partialStore', {keyPath: 'id'});
            throw new Error('Simulated migration failure');
          },
        },
      ],
    });
    await expect(failingV5Client.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });

    const verifyStillV4Client = createTestClient(factory, {
      schemaVersion: 4,
      migrations: simulatedV4Migrations,
    });
    const reopenedV4Db = await verifyStillV4Client.open();
    expect(reopenedV4Db.version).toBe(4);
    expect(reopenedV4Db.objectStoreNames.contains('partialStore')).toBe(false);
    verifyStillV4Client.close();

    // Downgrade attempt maps to UPGRADE_BLOCKED and does not erase database.
    const downgradeClient = createTestClient(factory, {schemaVersion: 1});
    await expect(downgradeClient.open()).rejects.toMatchObject({
      code: 'UPGRADE_BLOCKED',
    });

    // Duplicate versions are rejected.
    expect(() =>
      validateSchemaMigrations([
        ...SCHEMA_MIGRATIONS,
        {version: 2, description: 'duplicate', upgrade() {}},
      ]),
    ).toThrow(/Duplicate/);

    // Non-contiguous gap [1, 3] is rejected.
    expect(() =>
      validateSchemaMigrations([
        SCHEMA_MIGRATIONS[0],
        {version: 3, description: 'gap', upgrade() {}},
      ]),
    ).toThrow(/Missing IndexedDB schema migration version 2/);

    // Target schemaVersion 4 with only migrations [1, 2, 3] is rejected without opening/upgrading DB.
    const incompleteFactory = new FakeIDBFactory();
    const incompleteClient = createTestClient(incompleteFactory, {
      schemaVersion: 4,
      migrations: SCHEMA_MIGRATIONS,
    });
    await expect(incompleteClient.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });
    expect(incompleteClient.isOpen()).toBe(false);
    expect(incompleteClient.getObservedSchemaVersion()).toBe(0);
  });

  it('7. supports multi-store transactions, explicit executeWithContext, and strict ReviewLog append-only enforcement', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);
    const unitOfWork = new IndexedDbUnitOfWork(client);

    const workspace: Workspace = {
      id: 'ws-tx-1',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'Guest Workspace',
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    const schedulingState: SchedulingState = {
      id: 'sched-tx-1',
      workspaceId: workspace.id,
      flashcardId: 'card-tx-1',
      algorithm: 'fsrs-6',
      schedulingEpoch: 0,
      snapshot: {
        state: 'review',
        stability: 4.2,
        difficulty: 5.1,
        elapsedDays: 2,
        scheduledDays: 6,
        reps: 3,
        lapses: 0,
        dueAtIso: '2026-12-09T10:00:00.000Z',
        lastReviewAtIso: '2026-12-03T10:00:00.000Z',
      },
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    const reviewLog: ReviewLog = {
      id: 'log-tx-1',
      workspaceId: workspace.id,
      flashcardId: 'card-tx-1',
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-03T10:00:00.000Z',
      durationMs: 1900,
      beforeSnapshot: schedulingState.snapshot,
      afterSnapshot: schedulingState.snapshot,
    };

    let txCompletedBeforeReturn = false;

    const committed = await runIndexedDbTransaction(
      client,
      ['workspaces', 'schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        ctx.transaction.addEventListener('complete', () => {
          txCompletedBeforeReturn = true;
        });
        await ctx.put('workspaces', workspace);
        await ctx.put('schedulingStates', schedulingState);
        await ctx.add('reviewLogs', reviewLog);
        return 'committed';
      },
    );

    expect(committed).toBe('committed');
    expect(txCompletedBeforeReturn).toBe(true);

    // Duplicate reviewLog ID via add() must fail with CONSTRAINT_VIOLATION and preserve original log.
    const overwrittenAttempt: ReviewLog = {
      ...reviewLog,
      grade: 'again',
      durationMs: 9999,
    };
    await expect(
      runIndexedDbTransaction(client, ['reviewLogs'], 'readwrite', (ctx) =>
        ctx.add('reviewLogs', overwrittenAttempt),
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Runtime guards must block ctx.put('reviewLogs', ...) and store('reviewLogs').put/delete/clear.
    await expect(
      runIndexedDbTransaction(client, ['reviewLogs'], 'readwrite', (ctx) =>
        (ctx.put as (s: string, v: ReviewLog) => Promise<IDBValidKey>)(
          'reviewLogs',
          overwrittenAttempt,
        ),
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    await expect(
      runIndexedDbTransaction(client, ['reviewLogs'], 'readwrite', (ctx) => {
        ctx.store('reviewLogs').delete(reviewLog.id);
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    await expect(
      runIndexedDbTransaction(client, ['reviewLogs'], 'readwrite', (ctx) => {
        ctx.store('reviewLogs').clear();
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    const byNestedDueIndex = await runIndexedDbTransaction(
      client,
      ['schedulingStates', 'reviewLogs'],
      'readonly',
      async (ctx) => {
        const due = await ctx.getByIndex<SchedulingState>(
          'schedulingStates',
          'by_workspace_due',
          [workspace.id, '2026-12-09T10:00:00.000Z'],
        );
        const logs = await ctx.getAllByIndex<ReviewLog>(
          'reviewLogs',
          'by_flashcard_id',
          'card-tx-1',
        );
        return {due, logs};
      },
    );

    expect(byNestedDueIndex.due).toEqual(schedulingState);
    expect(byNestedDueIndex.logs).toEqual([reviewLog]);

    const uowCount = await unitOfWork.executeWithContext(
      ['workspaces'],
      'readonly',
      (ctx) => ctx.count('workspaces'),
    );
    expect(uowCount).toBe(1);

    client.close();
  });

  it('8. rolls back all writes across multiple stores on thrown errors, request failures, and explicit abort', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);
    const unitOfWork = new IndexedDbUnitOfWork(client);

    const workspace: Workspace = {
      id: 'ws-rollback-1',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'Should Roll Back',
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    const deck: Deck = {
      id: 'deck-rollback-1',
      workspaceId: workspace.id,
      title: 'Rolled Back Deck',
      description: 'Must not persist',
      mediaSourceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    await expect(
      runIndexedDbTransaction(
        client,
        ['workspaces', 'decks'],
        'readwrite',
        async (ctx) => {
          await ctx.put('workspaces', workspace);
          await ctx.put('decks', deck);
          throw new Error('Simulated business failure after writes');
        },
      ),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });

    // Explicit abort without throwing must still reject and roll back.
    await expect(
      runIndexedDbTransaction(
        client,
        ['workspaces'],
        'readwrite',
        async (ctx) => {
          await ctx.put('workspaces', workspace);
          ctx.abort();
        },
      ),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });

    // Writing inside readonly transaction rejects with TRANSACTION_ABORTED (ReadOnlyError).
    await expect(
      runIndexedDbTransaction(client, ['workspaces'], 'readonly', (ctx) =>
        ctx.put('workspaces', workspace),
      ),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });

    const countsAfterThrow = await runIndexedDbTransaction(
      client,
      ['workspaces', 'decks'],
      'readonly',
      async (ctx) => ({
        workspaces: await ctx.count('workspaces'),
        decks: await ctx.count('decks'),
      }),
    );
    expect(countsAfterThrow).toEqual({workspaces: 0, decks: 0});

    const existingLexical: LexicalForm = {
      id: 'lf-1',
      writtenForm: 'run',
      normalizedForm: 'run',
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-03T10:00:00.000Z',
    };
    await runIndexedDbTransaction(
      client,
      ['lexicalForms'],
      'readwrite',
      (ctx) => ctx.add('lexicalForms', existingLexical),
    );

    const duplicateLexical: LexicalForm = {
      id: 'lf-2',
      writtenForm: 'Run',
      normalizedForm: 'run',
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-03T10:05:00.000Z',
    };

    await expect(
      unitOfWork.executeWithContext(
        ['workspaces', 'lexicalForms'],
        'readwrite',
        async (ctx) => {
          await ctx.put('workspaces', workspace);
          await ctx.put('lexicalForms', duplicateLexical);
        },
      ),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CONSTRAINT_VIOLATION',
    });

    const countsAfterConstraint = await runIndexedDbTransaction(
      client,
      ['workspaces', 'lexicalForms'],
      'readonly',
      async (ctx) => ({
        workspaces: await ctx.count('workspaces'),
        lexicalForms: await ctx.count('lexicalForms'),
      }),
    );
    expect(countsAfterConstraint).toEqual({workspaces: 0, lexicalForms: 1});

    client.close();
  });

  it('9. enforces unique compound indexes while allowing archived + active flashcard coexistence', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);

    const lf1: LexicalForm = {
      id: 'lf-take',
      writtenForm: 'take',
      normalizedForm: 'take',
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-03T10:00:00.000Z',
    };
    const lfDup: LexicalForm = {
      ...lf1,
      id: 'lf-take-duplicate',
    };

    await runIndexedDbTransaction(
      client,
      ['lexicalForms'],
      'readwrite',
      (ctx) => ctx.add('lexicalForms', lf1),
    );
    await expect(
      runIndexedDbTransaction(client, ['lexicalForms'], 'readwrite', (ctx) =>
        ctx.add('lexicalForms', lfDup),
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    const vocab1: VocabularyItem = {
      id: 'vocab-1',
      workspaceId: 'ws-1',
      lexicalFormId: lf1.id,
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'گرفتن',
      category: 'word',
      cefrLevel: 'A1',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };
    const vocabDupSense: VocabularyItem = {
      ...vocab1,
      id: 'vocab-2',
    };

    await runIndexedDbTransaction(
      client,
      ['vocabularyItems'],
      'readwrite',
      (ctx) => ctx.add('vocabularyItems', vocab1),
    );
    await expect(
      runIndexedDbTransaction(client, ['vocabularyItems'], 'readwrite', (ctx) =>
        ctx.add('vocabularyItems', vocabDupSense),
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    const sched1: SchedulingState = {
      id: 'sched-1',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      algorithm: 'fsrs-6',
      schedulingEpoch: 0,
      snapshot: {
        state: 'new',
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        dueAtIso: '2026-12-03T10:00:00.000Z',
        lastReviewAtIso: null,
      },
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };
    const schedDup: SchedulingState = {
      ...sched1,
      id: 'sched-2',
    };

    await runIndexedDbTransaction(
      client,
      ['schedulingStates'],
      'readwrite',
      (ctx) => ctx.add('schedulingStates', sched1),
    );
    await expect(
      runIndexedDbTransaction(
        client,
        ['schedulingStates'],
        'readwrite',
        (ctx) => ctx.add('schedulingStates', schedDup),
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    const archivedCard: Flashcard = {
      id: 'card-archived-1',
      workspaceId: 'ws-1',
      deckId: 'deck-1',
      vocabularyItemId: vocab1.id,
      primaryOccurrenceId: null,
      archive: createArchivedMetadata('2026-12-03T11:00:00.000Z'),
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T11:00:00.000Z',
    };
    const activeCard: Flashcard = {
      id: 'card-active-2',
      workspaceId: 'ws-1',
      deckId: 'deck-1',
      vocabularyItemId: vocab1.id,
      primaryOccurrenceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T12:00:00.000Z',
      updatedAtIso: '2026-12-03T12:00:00.000Z',
    };

    const coexisting = await runIndexedDbTransaction(
      client,
      ['flashcards'],
      'readwrite',
      async (ctx) => {
        await ctx.add('flashcards', archivedCard);
        await ctx.add('flashcards', activeCard);
        return ctx.getAllByIndex<Flashcard>('flashcards', 'by_vocab_deck', [
          vocab1.id,
          'deck-1',
        ]);
      },
    );

    expect(coexisting).toHaveLength(2);
    client.close();
  });

  it('10. maps DOMException errors and clears stale storage health errors after recovery', async () => {
    expect(
      mapDomExceptionToStorageErrorCode({name: 'QuotaExceededError'}),
    ).toBe('QUOTA_EXCEEDED');
    expect(
      mapDomExceptionToStorageErrorCode({name: 'NS_ERROR_DOM_QUOTA_REACHED'}),
    ).toBe('QUOTA_EXCEEDED');
    expect(mapDomExceptionToStorageErrorCode({name: 'ConstraintError'})).toBe(
      'CONSTRAINT_VIOLATION',
    );
    expect(mapDomExceptionToStorageErrorCode({name: 'VersionError'})).toBe(
      'UPGRADE_BLOCKED',
    );
    expect(mapDomExceptionToStorageErrorCode({name: 'DataError'})).toBe(
      'CORRUPT_RECORD',
    );
    expect(mapDomExceptionToStorageErrorCode({name: 'DataCloneError'})).toBe(
      'CORRUPT_RECORD',
    );
    expect(mapDomExceptionToStorageErrorCode({name: 'SecurityError'})).toBe(
      'STORAGE_UNAVAILABLE',
    );
    expect(mapDomExceptionToStorageErrorCode({name: 'AbortError'})).toBe(
      'TRANSACTION_ABORTED',
    );
    expect(
      mapDomExceptionToStorageErrorCode({name: 'TransactionInactiveError'}),
    ).toBe('TRANSACTION_ABORTED');
    expect(
      mapDomExceptionToStorageErrorCode(
        new DOMException('quota', 'QuotaExceededError'),
      ),
    ).toBe('QUOTA_EXCEEDED');
    expect(
      mapDomExceptionToStorageErrorCode(
        new StorageError('CORRUPT_RECORD', 'read', 'bad'),
      ),
    ).toBe('CORRUPT_RECORD');

    const factory = new FakeIDBFactory();
    const blockingDb = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(LEXIFLOW_DB_NAME, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    // Fail initialization due to UPGRADE_BLOCKED while uncooperative blockingDb stays open.
    const upgradeClient = createTestClient(factory, {
      schemaVersion: 3,
      blockedTimeoutMs: 20,
      migrations: SCHEMA_MIGRATIONS,
    });
    const persistSpy = vi.fn(async () => true);
    const storageService = new IndexedDbStorageService(upgradeClient, {
      storageManager: {
        persisted: vi.fn(async () => false),
        persist: persistSpy,
      } as {persisted: () => Promise<boolean>; persist: () => Promise<boolean>},
    });

    const failedHealth = await storageService.initialize();
    expect(failedHealth).toEqual({
      driverName: 'indexeddb',
      available: true,
      persistenceStatus: 'not-persisted',
      schemaVersion: 0,
      lastErrorCode: 'UPGRADE_BLOCKED',
    });
    expect(persistSpy).not.toHaveBeenCalled();

    // Release blocker and recover directly via client.open(); service must clear stale error.
    blockingDb.close();
    await upgradeClient.open();

    const recoveredHealth = await storageService.getHealthStatus();
    expect(recoveredHealth).toEqual({
      driverName: 'indexeddb',
      available: true,
      persistenceStatus: 'not-persisted',
      schemaVersion: 3,
      lastErrorCode: null,
    });

    // Subsequent failure after recovery is reported accurately.
    upgradeClient.close();
    const downgradeClient = createTestClient(factory, {schemaVersion: 1});
    const downgradeService = new IndexedDbStorageService(downgradeClient, {
      storageManager: {persisted: async () => true},
    });
    const postRecoveryFailure = await downgradeService.initialize();
    expect(postRecoveryFailure).toEqual({
      driverName: 'indexeddb',
      available: true,
      persistenceStatus: 'persisted',
      schemaVersion: 0,
      lastErrorCode: 'UPGRADE_BLOCKED',
    });

    const unsupportedStorageManagerService = new IndexedDbStorageService(
      upgradeClient,
      {
        storageManager: {
          persisted: async () => {
            throw new Error('denied');
          },
        },
      },
    );
    expect(
      (await unsupportedStorageManagerService.getHealthStatus())
        .persistenceStatus,
    ).toBe('unknown');

    upgradeClient.close();
  });

  it('11. serializes concurrent UnitOfWork calls cleanly, supports explicit nesting, and rejects empty scopes', async () => {
    const factory = new FakeIDBFactory();
    const openSpy = vi.spyOn(factory, 'open');
    const client = createTestClient(factory);
    const unitOfWork = new IndexedDbUnitOfWork(client);

    // Empty scopes rejected before queueing or calling factory.open().
    await expect(
      unitOfWork.execute([], 'readonly', async () => 'nope'),
    ).rejects.toMatchObject({code: 'TRANSACTION_ABORTED'});
    expect(openSpy).not.toHaveBeenCalled();

    await client.open();

    // Disjoint concurrent calls execute strictly sequentially in FIFO order.
    const disjointOrder: string[] = [];
    const releaseFirst = createDeferred<void>();
    const firstEntered = createDeferred<void>();

    const op1 = unitOfWork.executeWithContext(
      ['workspaces'],
      'readwrite',
      async (ctx) => {
        disjointOrder.push('op1:start');
        firstEntered.resolve();
        await releaseFirst.promise;
        // NOTE: This deferred completes synchronously on our trigger; use ctx only before yielding across IDB auto-commit.
        disjointOrder.push('op1:end');
        return ctx.transaction;
      },
    );

    await firstEntered.promise;

    const op2 = unitOfWork.executeWithContext(
      ['decks'],
      'readwrite',
      (ctx) => {
        disjointOrder.push('op2:start');
        ctx.store('decks').put({
          id: 'deck-seq-1',
          workspaceId: 'ws-seq',
          title: 'Sequential Deck',
          description: 'Safe',
          mediaSourceId: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-03T10:00:00.000Z',
          updatedAtIso: '2026-12-03T10:00:00.000Z',
        } satisfies Deck);
        disjointOrder.push('op2:end');
        return ctx.transaction;
      },
    );

    // op2 must not start while op1 is still running.
    await Promise.resolve();
    expect(disjointOrder).toEqual(['op1:start']);

    releaseFirst.resolve();
    const [tx1, tx2] = await Promise.all([op1, op2]);
    expect(disjointOrder).toEqual([
      'op1:start',
      'op1:end',
      'op2:start',
      'op2:end',
    ]);
    expect(tx1).not.toBe(tx2);

    // Overlapping concurrent calls: first fails after writing ws, second waits, writes ws safely without joining first's tx.
    const overlappingOrder: string[] = [];
    const firstOverlapStarted = createDeferred<void>();
    const failFirstOverlap = createDeferred<void>();

    const overlap1 = unitOfWork
      .executeWithContext(['workspaces'], 'readwrite', async (ctx) => {
        overlappingOrder.push('overlap1:start');
        ctx.store('workspaces').put({
          id: 'ws-overlap-fail',
          ownerUserId: null,
          ownershipMode: 'guest-local',
          name: 'Rolled back',
          createdAtIso: '2026-12-03T10:00:00.000Z',
          updatedAtIso: '2026-12-03T10:00:00.000Z',
        } satisfies Workspace);
        firstOverlapStarted.resolve();
        await failFirstOverlap.promise;
        throw new Error('overlap1 failure');
      })
      .catch((err) => {
        overlappingOrder.push('overlap1:caught');
        return err;
      });

    await firstOverlapStarted.promise;

    const overlap2 = unitOfWork.executeWithContext(
      ['workspaces'],
      'readwrite',
      (ctx) => {
        overlappingOrder.push('overlap2:run');
        ctx.store('workspaces').put({
          id: 'ws-overlap-ok',
          ownerUserId: null,
          ownershipMode: 'guest-local',
          name: 'Committed',
          createdAtIso: '2026-12-03T10:00:00.000Z',
          updatedAtIso: '2026-12-03T10:00:00.000Z',
        } satisfies Workspace);
        return 'ok';
      },
    );

    await Promise.resolve();
    expect(overlappingOrder).toEqual(['overlap1:start']);
    failFirstOverlap.resolve();

    const [err1, res2] = await Promise.all([overlap1, overlap2]);
    expect(err1).toMatchObject({code: 'TRANSACTION_ABORTED'});
    expect(res2).toBe('ok');
    expect(overlappingOrder).toEqual([
      'overlap1:start',
      'overlap1:caught',
      'overlap2:run',
    ]);

    const storedWorkspaces = await runIndexedDbTransaction(
      client,
      ['workspaces'],
      'readonly',
      (ctx) => ctx.getAll<Workspace>('workspaces'),
    );
    expect(storedWorkspaces.map((w) => w.id)).toEqual(['ws-overlap-ok']);

    // Explicit nested execution via parentContext succeeds for compatible scopes and rejects incompatible ones.
    const nestedResult = await unitOfWork.executeWithContext(
      ['workspaces', 'decks'],
      'readwrite',
      async (parentCtx) => {
        const inner = await unitOfWork.executeWithContext(
          ['decks'],
          'readonly',
          async (innerCtx) => {
            expect(innerCtx).toBe(parentCtx);
            return innerCtx.count('decks');
          },
          parentCtx,
        );

        await expect(
          unitOfWork.executeWithContext(
            ['flashcards'],
            'readonly',
            (c) => c.count('flashcards'),
            parentCtx,
          ),
        ).rejects.toMatchObject({code: 'TRANSACTION_ABORTED'});

        return inner;
      },
    );
    expect(nestedResult).toBe(1);

    // Concurrent top-level UnitOfWork.execute() calls serialize cleanly too.
    const execOrder: number[] = [];
    await Promise.all([
      unitOfWork.execute(['workspaces'], 'readonly', async () => {
        execOrder.push(1);
      }),
      unitOfWork.execute(['decks'], 'readonly', async () => {
        execOrder.push(2);
      }),
    ]);
    expect(execOrder).toEqual([1, 2]);

    client.close();
  });

  it('12. detects transaction lifecycle violations when executor resumes after native oncomplete', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);

    const ws: Workspace = {
      id: 'ws-lifecycle-1',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'Lifecycle Test',
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    // Case A: Executor resumes after transaction.oncomplete and returns normally -> MUST reject.
    const committedBeforeFinish = createDeferred<void>();
    await expect(
      runIndexedDbTransaction(client, ['workspaces'], 'readwrite', async (ctx) => {
        ctx.transaction.addEventListener('complete', () => {
          committedBeforeFinish.resolve();
        });
        await ctx.put('workspaces', ws);
        await committedBeforeFinish.promise;
        return 'false-success';
      }),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });

    // Case B: Executor resumes after transaction.oncomplete and attempts further ctx operations -> MUST reject immediately.
    const completedSignal = createDeferred<void>();
    let secondOpError: unknown = null;
    await expect(
      runIndexedDbTransaction(client, ['workspaces'], 'readwrite', async (ctx) => {
        ctx.transaction.addEventListener('complete', () => {
          completedSignal.resolve();
        });
        await ctx.count('workspaces');
        await completedSignal.promise;
        try {
          await ctx.get('workspaces', ws.id);
        } catch (err) {
          secondOpError = err;
          throw err;
        }
      }),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });
    expect(secondOpError).toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });

    client.close();
  });

  it('13. handles db1 close/open race deterministically without leaking connections or overwriting new db', async () => {
    const factory = new FakeIDBFactory();
    const client = createTestClient(factory);

    const db1 = await client.open();
    expect(client.isOpen()).toBe(true);

    const rawOpen = factory.open.bind(factory);
    const holdSecondOpen = createDeferred<void>();
    let openCallsForNewGen = 0;

    // Intercept next factory.open so the second open stays pending deterministically.
    vi.spyOn(factory, 'open').mockImplementationOnce(
      (name: string, version?: number): IDBOpenDBRequest => {
        openCallsForNewGen += 1;
        const innerRequest = rawOpen(name, version);
        const proxyRequest = {
          get result() {
            return innerRequest.result;
          },
          get error() {
            return innerRequest.error;
          },
          get transaction() {
            return innerRequest.transaction;
          },
          onupgradeneeded: null as
            | ((ev: IDBVersionChangeEvent) => void)
            | null,
          onblocked: null as (() => void) | null,
          onerror: null as ((ev: Event) => void) | null,
          onsuccess: null as ((ev: Event) => void) | null,
        };

        innerRequest.onupgradeneeded = (ev) => {
          proxyRequest.onupgradeneeded?.(ev);
        };
        innerRequest.onblocked = () => {
          proxyRequest.onblocked?.();
        };
        innerRequest.onerror = (ev) => {
          proxyRequest.onerror?.(ev);
        };
        innerRequest.onsuccess = (ev) => {
          void holdSecondOpen.promise.then(() => {
            proxyRequest.onsuccess?.(ev);
          });
        };

        return proxyRequest as unknown as IDBOpenDBRequest;
      },
    );

    // Simulate db1 closing (capturing old onclose handler to verify stale close event safety).
    const staleOnClose = db1.onclose;
    client.close();

    const pA = client.open();
    // Simulate stale db1 close event firing while new open pA is pending.
    staleOnClose?.call(db1, new Event('close'));
    const pB = client.open();

    expect(pA).toBe(pB);
    expect(openCallsForNewGen).toBe(1);

    holdSecondOpen.resolve();
    const [dbA, dbB] = await Promise.all([pA, pB]);
    expect(dbA).toBe(dbB);
    expect(dbA).not.toBe(db1);
    expect(client.isOpen()).toBe(true);

    client.close();
  });

  it('14. closes stale connections on versionchange and allows v2 upgrade', async () => {
    const coopFactory = new FakeIDBFactory();
    const onVersionChange = vi.fn();
    const clientV1 = createTestClient(coopFactory, {
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
      onVersionChange,
    });
    await clientV1.open();

    const clientV2 = createTestClient(coopFactory, {
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS,
    });

    const upgradedDb = await clientV2.open();
    expect(upgradedDb.version).toBe(2);
    expect(onVersionChange).toHaveBeenCalledTimes(1);
    expect(clientV1.isOpen()).toBe(false);
    clientV2.close();
  });

  it('15. succeeds on transient onblocked when blocker closes before timeout', async () => {
    const transientFactory = new FakeIDBFactory();
    const transientBlocker = await new Promise<IDBDatabase>(
      (resolve, reject) => {
        const req = transientFactory.open(LEXIFLOW_DB_NAME, 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      },
    );
    transientBlocker.onversionchange = () => {
      queueMicrotask(() => {
        transientBlocker.close();
      });
    };

    const transientClient = createTestClient(transientFactory, {
      schemaVersion: 2,
      blockedTimeoutMs: 250,
      migrations: SCHEMA_MIGRATIONS,
    });
    const transientDb = await transientClient.open();
    expect(transientDb.version).toBe(2);
    transientClient.close();
  });

  it('16. aborts late onupgradeneeded after blocked timeout without applying migrations', async () => {
    const blockedFactory = new FakeIDBFactory();
    const blockingDb = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = blockedFactory.open(LEXIFLOW_DB_NAME, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const lateUpgradeSpy = vi.fn();
    const rawBlockedOpen = blockedFactory.open.bind(blockedFactory);
    const lateUpgradeAborted = createDeferred<void>();

    vi.spyOn(blockedFactory, 'open').mockImplementationOnce(
      (name: string, version?: number) => {
        const req = rawBlockedOpen(name, version);
        req.addEventListener('error', () => {
          lateUpgradeAborted.resolve();
        });
        return req;
      },
    );

    const timedOutClient = createTestClient(blockedFactory, {
      schemaVersion: 2,
      blockedTimeoutMs: 20,
      migrations: [
        SCHEMA_MIGRATIONS[0],
        {
          version: 2,
          description: 'Must not run after timeout',
          upgrade() {
            lateUpgradeSpy();
          },
        },
      ],
    });

    await expect(timedOutClient.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'UPGRADE_BLOCKED',
    });
    expect(timedOutClient.getLastErrorCode()).toBe('UPGRADE_BLOCKED');

    blockingDb.close();
    await lateUpgradeAborted.promise;
    expect(lateUpgradeSpy).not.toHaveBeenCalled();
    expect(timedOutClient.isOpen()).toBe(false);

    const verifyV1Client = createTestClient(blockedFactory, {
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    const stillV1Db = await verifyV1Client.open();
    expect(stillV1Db.version).toBe(1);
    verifyV1Client.close();
  });

  it('17. clears blocked timer on close() and closes late onsuccess connections without overwriting newer generations', async () => {
    const cancelFactory = new FakeIDBFactory();
    const cancelBlocker = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = cancelFactory.open(LEXIFLOW_DB_NAME, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const cancelClient = createTestClient(cancelFactory, {
      schemaVersion: 2,
      blockedTimeoutMs: 5000,
      migrations: SCHEMA_MIGRATIONS,
    });
    const blockedOpenPromise = cancelClient.open();
    await new Promise((r) => setTimeout(r, 10));
    cancelClient.close();
    await expect(blockedOpenPromise).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });
    cancelBlocker.close();

    // Simulate late onsuccess from a cancelled open arriving after a newer generation is already open.
    const lateSuccessFactory = new FakeIDBFactory();
    const seedClient = createTestClient(lateSuccessFactory);
    await seedClient.open();
    seedClient.close();

    const rawLateSuccessOpen = lateSuccessFactory.open.bind(lateSuccessFactory);
    const deliverLateSuccess = createDeferred<void>();
    const lateCloseSpy = vi.fn();
    const lateRequestDone = createDeferred<void>();

    vi.spyOn(lateSuccessFactory, 'open').mockImplementationOnce(
      (name: string, version?: number) => {
        const innerReq = rawLateSuccessOpen(name, version);
        const proxyReq = {
          get result() {
            return innerReq.result;
          },
          get error() {
            return innerReq.error;
          },
          get transaction() {
            return innerReq.transaction;
          },
          onupgradeneeded: null as
            | ((ev: IDBVersionChangeEvent) => void)
            | null,
          onblocked: null as (() => void) | null,
          onerror: null as ((ev: Event) => void) | null,
          onsuccess: null as ((ev: Event) => void) | null,
        };
        innerReq.onupgradeneeded = (ev) => {
          proxyReq.onupgradeneeded?.(ev);
        };
        innerReq.onsuccess = (ev) => {
          const origClose = innerReq.result.close.bind(innerReq.result);
          innerReq.result.close = () => {
            lateCloseSpy();
            origClose();
          };
          void deliverLateSuccess.promise.then(() => {
            proxyReq.onsuccess?.(ev);
            lateRequestDone.resolve();
          });
        };
        return proxyReq as unknown as IDBOpenDBRequest;
      },
    );

    const raceClient = createTestClient(lateSuccessFactory);
    const cancelledOpen = raceClient.open();
    raceClient.close();
    await expect(cancelledOpen).rejects.toMatchObject({
      code: 'TRANSACTION_ABORTED',
    });

    const currentDb = await raceClient.open();
    deliverLateSuccess.resolve();
    await lateRequestDone.promise;

    expect(lateCloseSpy).toHaveBeenCalledTimes(1);
    expect(raceClient.isOpen()).toBe(true);
    expect(await raceClient.open()).toBe(currentDb);
    raceClient.close();
  });
});
