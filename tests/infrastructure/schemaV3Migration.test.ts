import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  createCanonicalResetEvent,
  createInitialFsrsSnapshot,
  DEFAULT_LOCALE_CONFIG,
  prepareLexicalForm,
  scheduleFsrs6Review,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type SchedulingResetEvent,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';
import {
  IndexedDbClient,
  IndexedDbStorageService,
  LEXIFLOW_DB_NAME,
  runIndexedDbTransaction,
  SCHEMA_MIGRATIONS,
  SCHEMA_VERSION,
  V1_OBJECT_STORES,
  V1_TO_V2_BASELINE_META_KEY,
  V2_OBJECT_STORES,
  V3_ADDED_OBJECT_STORES,
  V3_OBJECT_STORES,
} from '../../src/infrastructure/database';
import {LOCAL_SESSION_META_KEY} from '../../src/infrastructure/repositories/workspaceRecordValidators';

describe('Stage 3.6E.2B: Schema v3 & Atomic v2->v3 / v1->v3 Migration', () => {
  it('1, 4, 5, 6. installs fresh Schema v3 cleanly with exact 14 stores, all 13 preserved stores, and all 4 schedulingResetEvents indexes (including unique enforcement)', async () => {
    const factory = new FakeIDBFactory();
    const client = new IndexedDbClient({indexedDbFactory: factory});
    const db = await client.open();

    expect(db.name).toBe(LEXIFLOW_DB_NAME);
    expect(db.version).toBe(3);
    expect(SCHEMA_VERSION).toBe(3);

    const actualStoreNames = Array.from(db.objectStoreNames).sort();
    expect(actualStoreNames).toHaveLength(14);
    expect(actualStoreNames).toEqual(
      V3_OBJECT_STORES.map((s) => s.name).sort(),
    );

    // Every one of the 13 previous stores is preserved
    for (const prevStore of V2_OBJECT_STORES) {
      expect(db.objectStoreNames.contains(prevStore.name)).toBe(true);
    }
    expect(db.objectStoreNames.contains('schedulingResetEvents')).toBe(true);

    // Verify all 14 stores & every index definition including schedulingResetEvents
    await runIndexedDbTransaction(
      client,
      V3_OBJECT_STORES.map((s) => s.name),
      'readonly',
      async (ctx) => {
        for (const expectedStore of V3_OBJECT_STORES) {
          const store = ctx.store(expectedStore.name);
          expect(store.keyPath).toEqual(expectedStore.keyPath);
          const actualIndexes = Array.from(store.indexNames).sort();
          const expectedIndexes = expectedStore.indexes
            .map((i) => i.name)
            .sort();
          expect(actualIndexes).toEqual(expectedIndexes);

          for (const idxDef of expectedStore.indexes) {
            const idx = store.index(idxDef.name);
            expect(idx.unique).toBe(idxDef.unique);
            expect(idx.keyPath).toEqual(idxDef.keyPath);
          }
        }

        // Baseline marker must NOT exist on a fresh v3 DB
        expect(
          await ctx.get('appMeta', V1_TO_V2_BASELINE_META_KEY),
        ).toBeUndefined();
      },
    );

    // Verify live read/write & unique index enforcement on schedulingResetEvents
    const resetEvent1 = createCanonicalResetEvent({
      id: 'reset-fresh-1',
      workspaceId: 'ws-fresh',
      flashcardId: 'card-fresh-1',
      previousEpoch: 0,
      reason: 'user-confirmed-reset',
      diagnosticCode: null,
      occurredAtIso: '2026-12-09T10:00:00.000Z',
      previousSchedulingUpdatedAtIso: null,
      previousSnapshotStatus: 'missing-state',
      previousSnapshot: null,
    });

    await runIndexedDbTransaction(
      client,
      ['schedulingResetEvents'],
      'readwrite',
      (ctx) => ctx.add('schedulingResetEvents', resetEvent1),
    );

    // Duplicate (flashcardId, newEpoch) must fail ConstraintError -> CONSTRAINT_VIOLATION
    const duplicateEpochEvent: SchedulingResetEvent = {
      ...resetEvent1,
      id: 'reset-fresh-dup-epoch',
    };
    await expect(
      runIndexedDbTransaction(
        client,
        ['schedulingResetEvents'],
        'readwrite',
        (ctx) => ctx.add('schedulingResetEvents', duplicateEpochEvent),
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Verify querying all 4 indexes works
    const queried = await runIndexedDbTransaction(
      client,
      ['schedulingResetEvents'],
      'readonly',
      async (ctx) => ({
        byFlashcard: await ctx.getAllByIndex<SchedulingResetEvent>(
          'schedulingResetEvents',
          'by_flashcard_id',
          'card-fresh-1',
        ),
        byWorkspace: await ctx.getAllByIndex<SchedulingResetEvent>(
          'schedulingResetEvents',
          'by_workspace_id',
          'ws-fresh',
        ),
        byUniqueEpoch: await ctx.getByIndex<SchedulingResetEvent>(
          'schedulingResetEvents',
          'by_flashcard_new_epoch',
          ['card-fresh-1', 1],
        ),
        byOccurredAt: await ctx.getAllByIndex<SchedulingResetEvent>(
          'schedulingResetEvents',
          'by_flashcard_occurred_at',
          ['card-fresh-1', '2026-12-09T10:00:00.000Z'],
        ),
      }),
    );

    expect(queried.byFlashcard).toEqual([resetEvent1]);
    expect(queried.byWorkspace).toEqual([resetEvent1]);
    expect(queried.byUniqueEpoch).toEqual(resetEvent1);
    expect(queried.byOccurredAt).toEqual([resetEvent1]);
    expect(V3_ADDED_OBJECT_STORES[0].indexes.map((i) => i.name)).toEqual([
      'by_flashcard_id',
      'by_workspace_id',
      'by_flashcard_new_epoch',
      'by_flashcard_occurred_at',
    ]);

    client.close();
  });

  it('2, 4, 5, 6, 7, 8, 9. migrates v2 -> v3 preserving all 13 stores, appMeta, baseline, and ReviewLogs while initializing schedulingEpoch = 0', async () => {
    const factory = new FakeIDBFactory();
    const v2Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
    });
    const v2Db = await v2Client.open();
    expect(v2Db.version).toBe(2);
    expect(Array.from(v2Db.objectStoreNames)).toHaveLength(13);

    const initialSnap = createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z');
    const step1 = scheduleFsrs6Review({
      currentSnapshot: initialSnap,
      grade: 'good',
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
    });
    const step2 = scheduleFsrs6Review({
      currentSnapshot: step1.nextSnapshot,
      grade: 'good',
      reviewedAtIso: '2026-12-01T10:10:00.000Z',
      learningStepOverride: step1.nextLearningStep,
    });

    const v2Scheduling = {
      id: 'sched-v2-1',
      workspaceId: 'ws-v2',
      flashcardId: 'card-v2-1',
      algorithm: 'fsrs-6' as const,
      snapshot: step2.nextSnapshot,
      updatedAtIso: '2026-12-01T10:10:00.000Z',
    };
    const v2Log1 = {
      id: 'log-v2-1',
      workspaceId: 'ws-v2',
      flashcardId: 'card-v2-1',
      grade: 'good' as const,
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
      durationMs: 1100,
      beforeSnapshot: initialSnap,
      afterSnapshot: step1.nextSnapshot,
    };
    const v2Log2 = {
      id: 'log-v2-2',
      workspaceId: 'ws-v2',
      flashcardId: 'card-v2-1',
      grade: 'good' as const,
      reviewedAtIso: '2026-12-01T10:10:00.000Z',
      durationMs: null,
      beforeSnapshot: step1.nextSnapshot,
      afterSnapshot: step2.nextSnapshot,
    };
    const existingBaseline = {
      key: V1_TO_V2_BASELINE_META_KEY,
      value: {
        schemaFrom: 1,
        schemaTo: 2,
        migratedAtIso: '2026-12-02T00:00:00.000Z',
        occurrenceIds: ['occ-old-1'],
        clearedDeckMediaLinks: [],
      },
      updatedAtIso: '2026-12-02T00:00:00.000Z',
    };
    const sessionMeta = {
      key: LOCAL_SESSION_META_KEY,
      mode: 'guest',
      profileId: 'prof-v2',
      workspaceId: 'ws-v2',
      updatedAtIso: '2026-12-02T00:00:00.000Z',
    };

    await runIndexedDbTransaction(
      v2Client,
      ['appMeta', 'schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        await ctx.put('appMeta', existingBaseline);
        await ctx.put('appMeta', sessionMeta);
        await ctx.put('schedulingStates', v2Scheduling);
        await ctx.add('reviewLogs', v2Log1);
        await ctx.add('reviewLogs', v2Log2);
      },
    );
    v2Client.close();

    // Upgrade to Schema v3
    const v3Client = new IndexedDbClient({indexedDbFactory: factory});
    const v3Db = await v3Client.open();
    expect(v3Db.version).toBe(3);
    expect(Array.from(v3Db.objectStoreNames).sort()).toEqual(
      V3_OBJECT_STORES.map((s) => s.name).sort(),
    );
    expect(Array.from(v3Db.objectStoreNames)).toHaveLength(14);

    await runIndexedDbTransaction(
      v3Client,
      ['appMeta', 'schedulingStates', 'reviewLogs', 'schedulingResetEvents'],
      'readonly',
      async (ctx) => {
        // SchedulingState & ReviewLogs upgraded with schedulingEpoch: 0 and zero semantic/data loss
        expect(await ctx.get('schedulingStates', v2Scheduling.id)).toEqual({
          ...v2Scheduling,
          schedulingEpoch: 0,
        });
        const allLogs = await ctx.getAll('reviewLogs');
        expect(allLogs).toHaveLength(2);
        expect(allLogs).toEqual(
          expect.arrayContaining([
            {...v2Log1, schedulingEpoch: 0},
            {...v2Log2, schedulingEpoch: 0},
          ]),
        );

        // appMeta and baseline preserved untouched
        expect(await ctx.get('appMeta', V1_TO_V2_BASELINE_META_KEY)).toEqual(
          existingBaseline,
        );
        expect(await ctx.get('appMeta', LOCAL_SESSION_META_KEY)).toEqual(
          sessionMeta,
        );

        // schedulingResetEvents exists and is empty
        expect(await ctx.count('schedulingResetEvents')).toBe(0);
      },
    );

    v3Client.close();
  });

  it('3, 5, 7, 8, 9. performs chained direct v1 -> v2 -> v3 upgrade inside a single transaction preserving appMeta, baseline, and historical ReviewLogs', async () => {
    const factory = new FakeIDBFactory();
    const v1Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    const v1Db = await v1Client.open();
    expect(v1Db.version).toBe(1);
    expect(Array.from(v1Db.objectStoreNames).sort()).toEqual(
      V1_OBJECT_STORES.map((s) => s.name).sort(),
    );

    const ws: Workspace = {
      id: 'ws-v1-direct',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'Direct v1->v3 Workspace',
      createdAtIso: '2026-12-01T08:00:00.000Z',
      updatedAtIso: '2026-12-01T08:00:00.000Z',
    };
    const profile: UserProfile = {
      id: 'prof-v1-direct',
      displayName: 'کاربر مهمان',
      email: null,
      mode: 'guest',
      activeWorkspaceId: ws.id,
      dailyGoalTarget: 20,
      createdAtIso: '2026-12-01T08:00:00.000Z',
    };
    const prep = prepareLexicalForm('ubiquitous', 'en');
    const lexical: LexicalForm = {
      id: 'lf-v1-direct',
      writtenForm: prep.writtenForm,
      normalizedForm: prep.normalizedForm,
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-01T08:01:00.000Z',
    };
    const vocab: VocabularyItem = {
      id: 'voc-v1-direct',
      workspaceId: ws.id,
      lexicalFormId: lexical.id,
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'همه‌جاحاضر',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-01T08:02:00.000Z',
      updatedAtIso: '2026-12-01T08:02:00.000Z',
    };
    const occ: VocabularyOccurrence = {
      id: 'occ-v1-direct',
      workspaceId: ws.id,
      vocabularyItemId: vocab.id,
      transcriptId: 'legacy-tr',
      transcriptSegmentId: 'legacy-seg',
      startOffset: 0,
      endOffset: 10,
      contextSnippetEn: 'Ubiquitous examples.',
      contextTranslationFa: null,
      createdAtIso: '2026-12-01T08:03:00.000Z',
    };
    const deck: Deck = {
      id: 'deck-v1-direct',
      workspaceId: ws.id,
      title: 'Legacy Deck',
      description: 'Has dangling v1 ref',
      mediaSourceId: 'dangling-ref-1',
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-01T08:04:00.000Z',
      updatedAtIso: '2026-12-01T08:04:00.000Z',
    };
    const card: Flashcard = {
      id: 'card-v1-direct',
      workspaceId: ws.id,
      deckId: deck.id,
      vocabularyItemId: vocab.id,
      primaryOccurrenceId: occ.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-01T08:05:00.000Z',
      updatedAtIso: '2026-12-01T08:05:00.000Z',
    };
    const baseSnap = createInitialFsrsSnapshot('2026-12-01T08:05:00.000Z');
    const v1Sched = {
      id: 'sched-v1-direct',
      workspaceId: ws.id,
      flashcardId: card.id,
      algorithm: 'fsrs-6' as const,
      snapshot: baseSnap,
      updatedAtIso: '2026-12-01T08:05:00.000Z',
    };
    const v1StubLog = {
      id: 'log-v1-stub',
      workspaceId: ws.id,
      flashcardId: card.id,
      grade: 'good' as const,
      reviewedAtIso: '2026-12-01T08:06:00.000Z',
      durationMs: 1200,
      beforeSnapshot: baseSnap,
      afterSnapshot: {...baseSnap, reps: 1},
    };
    const sessionMeta = {
      key: LOCAL_SESSION_META_KEY,
      mode: 'guest',
      profileId: profile.id,
      workspaceId: ws.id,
      updatedAtIso: '2026-12-01T08:00:00.000Z',
    };
    const prefMeta = {
      key: `preferences:${ws.id}`,
      workspaceId: ws.id,
      locale: DEFAULT_LOCALE_CONFIG,
      updatedAtIso: '2026-12-01T08:00:00.000Z',
    };

    await runIndexedDbTransaction(
      v1Client,
      [
        'workspaces',
        'userProfiles',
        'appMeta',
        'lexicalForms',
        'vocabularyItems',
        'vocabularyOccurrences',
        'decks',
        'flashcards',
        'schedulingStates',
        'reviewLogs',
      ],
      'readwrite',
      async (ctx) => {
        await ctx.put('workspaces', ws);
        await ctx.put('userProfiles', profile);
        await ctx.put('appMeta', sessionMeta);
        await ctx.put('appMeta', prefMeta);
        await ctx.put('lexicalForms', lexical);
        await ctx.put('vocabularyItems', vocab);
        await ctx.put('vocabularyOccurrences', occ);
        await ctx.put('decks', deck);
        await ctx.put('flashcards', card);
        await ctx.put('schedulingStates', v1Sched);
        await ctx.add('reviewLogs', v1StubLog);
      },
    );
    v1Client.close();

    // Direct v1 -> v3 upgrade
    const v3Client = new IndexedDbClient({indexedDbFactory: factory});
    const v3Db = await v3Client.open();
    expect(v3Db.version).toBe(3);
    expect(Array.from(v3Db.objectStoreNames)).toHaveLength(14);
    expect(Array.from(v3Db.objectStoreNames).sort()).toEqual(
      V3_OBJECT_STORES.map((s) => s.name).sort(),
    );

    await runIndexedDbTransaction(
      v3Client,
      [
        'appMeta',
        'decks',
        'schedulingStates',
        'reviewLogs',
        'vocabularyOccurrences',
        'schedulingResetEvents',
      ],
      'readonly',
      async (ctx) => {
        // v1 -> v2 reconciliation ran cleanly (baseline written, dangling deck ref cleared)
        const baseline = await ctx.get<{
          key: string;
          value: {
            schemaFrom: number;
            schemaTo: number;
            occurrenceIds: string[];
            clearedDeckMediaLinks: Array<{deckId: string}>;
          };
        }>('appMeta', V1_TO_V2_BASELINE_META_KEY);
        expect(baseline?.value.schemaFrom).toBe(1);
        expect(baseline?.value.schemaTo).toBe(2);
        expect(baseline?.value.occurrenceIds).toEqual([occ.id]);
        expect(baseline?.value.clearedDeckMediaLinks).toHaveLength(1);
        expect((await ctx.get<Deck>('decks', deck.id))?.mediaSourceId).toBeNull();

        // appMeta session & preferences untouched
        expect(await ctx.get('appMeta', LOCAL_SESSION_META_KEY)).toEqual(
          sessionMeta,
        );
        expect(await ctx.get('appMeta', prefMeta.key)).toEqual(prefMeta);

        // v2 -> v3 epoch upgrade applied on top of v1 records without losing historical Stage 2.7 stub ReviewLog
        expect(await ctx.get('schedulingStates', v1Sched.id)).toEqual({
          ...v1Sched,
          schedulingEpoch: 0,
        });
        expect(await ctx.get('reviewLogs', v1StubLog.id)).toEqual({
          ...v1StubLog,
          schedulingEpoch: 0,
        });
        expect(await ctx.get('vocabularyOccurrences', occ.id)).toEqual(occ);
      },
    );

    v3Client.close();
  });

  it('10, 12. rejects non-Safe-Integer schedulingEpoch during v2 -> v3 migration with CORRUPT_RECORD and performs full rollback', async () => {
    const invalidEpochs: unknown[] = [
      Number.MAX_SAFE_INTEGER + 1,
      1e21,
      -1,
      1.5,
      '0',
      null,
      Number.NaN,
    ];

    for (const badEpoch of invalidEpochs) {
      const factory = new FakeIDBFactory();
      const v2Client = new IndexedDbClient({
        indexedDbFactory: factory,
        schemaVersion: 2,
        migrations: SCHEMA_MIGRATIONS.slice(0, 2),
      });
      await v2Client.open();

      const snap = createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z');
      const validSched = {
        id: 'sched-valid-neighbor',
        workspaceId: 'ws-1',
        flashcardId: 'card-1',
        algorithm: 'fsrs-6',
        snapshot: snap,
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      };
      const badEpochLog = {
        id: 'log-bad-epoch',
        workspaceId: 'ws-1',
        flashcardId: 'card-2',
        schedulingEpoch: badEpoch,
        grade: 'good',
        reviewedAtIso: '2026-12-01T10:05:00.000Z',
        durationMs: 1000,
        beforeSnapshot: snap,
        afterSnapshot: snap,
      };
      const metaSentinel = {
        key: 'sentinel:preserve',
        value: 'intact',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      };

      await runIndexedDbTransaction(
        v2Client,
        ['appMeta', 'schedulingStates', 'reviewLogs'],
        'readwrite',
        async (ctx) => {
          await ctx.put('appMeta', metaSentinel);
          await ctx.put('schedulingStates', validSched);
          await ctx.add('reviewLogs', badEpochLog);
        },
      );
      v2Client.close();

      const v3Client = new IndexedDbClient({indexedDbFactory: factory});
      await expect(v3Client.open()).rejects.toMatchObject({
        name: 'StorageError',
        code: 'CORRUPT_RECORD',
      });
      expect(v3Client.getLastErrorCode()).toBe('CORRUPT_RECORD');
      expect(v3Client.isOpen()).toBe(false);

      // Verify full rollback: version stayed 2, no schedulingResetEvents store, neighbor untouched without schedulingEpoch
      const verifyV2 = new IndexedDbClient({
        indexedDbFactory: factory,
        schemaVersion: 2,
        migrations: SCHEMA_MIGRATIONS.slice(0, 2),
      });
      const db = await verifyV2.open();
      expect(db.version).toBe(2);
      expect(Array.from(db.objectStoreNames)).toHaveLength(13);
      expect(db.objectStoreNames.contains('schedulingResetEvents')).toBe(false);

      await runIndexedDbTransaction(
        verifyV2,
        ['appMeta', 'schedulingStates', 'reviewLogs'],
        'readonly',
        async (ctx) => {
          expect(await ctx.get('appMeta', metaSentinel.key)).toEqual(
            metaSentinel,
          );
          expect(await ctx.get('schedulingStates', validSched.id)).toEqual(
            validSched,
          );
          expect(await ctx.get('reviewLogs', badEpochLog.id)).toEqual(
            badEpochLog,
          );
        },
      );
      verifyV2.close();
    }
  });

  it('11, 12. rejects structurally corrupt SchedulingState/ReviewLog in v2 -> v3 AND corrupt records in direct v1 -> v3 with complete rollback', async () => {
    // Case A: v2 -> v3 with valid ReviewLog + structurally corrupt SchedulingState (invalid snapshot)
    const factoryV2 = new FakeIDBFactory();
    const v2Client = new IndexedDbClient({
      indexedDbFactory: factoryV2,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
    });
    await v2Client.open();

    const snap = createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z');
    const validLog = {
      id: 'log-valid-keep',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      grade: 'easy',
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
      durationMs: 800,
      beforeSnapshot: snap,
      afterSnapshot: snap,
    };
    const corruptSched = {
      id: 'sched-corrupt',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      algorithm: 'sm-2', // invalid algorithm
      snapshot: null, // structurally corrupt
      updatedAtIso: '2026-12-01T10:00:00.000Z',
    };

    await runIndexedDbTransaction(
      v2Client,
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        await ctx.add('reviewLogs', validLog);
        await ctx.put('schedulingStates', corruptSched);
      },
    );
    v2Client.close();

    const failV3FromV2 = new IndexedDbClient({indexedDbFactory: factoryV2});
    await expect(failV3FromV2.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CORRUPT_RECORD',
    });

    const verifyV2 = new IndexedDbClient({
      indexedDbFactory: factoryV2,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
    });
    const stillV2 = await verifyV2.open();
    expect(stillV2.version).toBe(2);
    expect(stillV2.objectStoreNames.contains('schedulingResetEvents')).toBe(
      false,
    );
    await runIndexedDbTransaction(
      verifyV2,
      ['reviewLogs', 'schedulingStates'],
      'readonly',
      async (ctx) => {
        // validLog must NOT have been partially updated to include schedulingEpoch
        expect(await ctx.get('reviewLogs', validLog.id)).toEqual(validLog);
        expect(await ctx.get('schedulingStates', corruptSched.id)).toEqual(
          corruptSched,
        );
      },
    );
    verifyV2.close();

    // Case B: direct v1 -> v3 where v1->v2 decks are valid (dangling mediaSourceId)
    // but v2->v3 encounters corrupt ReviewLog -> MUST roll back BOTH v1->v2 and v2->v3!
    const factoryV1 = new FakeIDBFactory();
    const v1Client = new IndexedDbClient({
      indexedDbFactory: factoryV1,
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    await v1Client.open();

    const validDeckV1: Deck = {
      id: 'deck-v1-rollback',
      workspaceId: 'ws-1',
      title: 'Dangling Ref Must Stay Untouched On Rollback',
      description: '',
      mediaSourceId: 'old-v1-media',
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-01T10:00:00.000Z',
      updatedAtIso: '2026-12-01T10:00:00.000Z',
    };
    const corruptReviewLogV1 = {
      id: 'log-v1-corrupt',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      grade: 'invalid-grade',
      reviewedAtIso: 'not-a-timestamp',
      durationMs: -10,
      beforeSnapshot: snap,
      afterSnapshot: snap,
    };

    await runIndexedDbTransaction(
      v1Client,
      ['decks', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        await ctx.put('decks', validDeckV1);
        await ctx.add('reviewLogs', corruptReviewLogV1);
      },
    );
    v1Client.close();

    const failV3FromV1 = new IndexedDbClient({indexedDbFactory: factoryV1});
    await expect(failV3FromV1.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CORRUPT_RECORD',
    });

    const verifyV1 = new IndexedDbClient({
      indexedDbFactory: factoryV1,
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    const stillV1 = await verifyV1.open();
    expect(stillV1.version).toBe(1);
    expect(stillV1.objectStoreNames.contains('mediaSources')).toBe(false);
    expect(stillV1.objectStoreNames.contains('schedulingResetEvents')).toBe(
      false,
    );
    await runIndexedDbTransaction(
      verifyV1,
      ['appMeta', 'decks', 'reviewLogs'],
      'readonly',
      async (ctx) => {
        expect(
          await ctx.get('appMeta', V1_TO_V2_BASELINE_META_KEY),
        ).toBeUndefined();
        // Even Deck.mediaSourceId clearing from v1->v2 rolled back atomically!
        expect(await ctx.get('decks', validDeckV1.id)).toEqual(validDeckV1);
        expect(await ctx.get('reviewLogs', corruptReviewLogV1.id)).toEqual(
          corruptReviewLogV1,
        );
      },
    );
    verifyV1.close();
  });

  it('13. closes open competing tab connection cleanly on versionchange and completes v2 -> v3 upgrade', async () => {
    const factory = new FakeIDBFactory();
    const onVersionChange = vi.fn();

    const tab1V2 = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
      onVersionChange,
    });
    await tab1V2.open();
    expect(tab1V2.isOpen()).toBe(true);

    const schedV2 = {
      id: 'sched-tab-1',
      workspaceId: 'ws-tab',
      flashcardId: 'card-tab-1',
      algorithm: 'fsrs-6' as const,
      snapshot: createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z'),
      updatedAtIso: '2026-12-08T10:00:00.000Z',
    };
    await runIndexedDbTransaction(tab1V2, ['schedulingStates'], 'readwrite', (ctx) =>
      ctx.put('schedulingStates', schedV2),
    );

    // Tab 2 opens at Schema v3 while Tab 1 is open
    const tab2V3 = new IndexedDbClient({
      indexedDbFactory: factory,
      blockedTimeoutMs: 250,
    });
    const upgradedDb = await tab2V3.open();

    expect(onVersionChange).toHaveBeenCalledTimes(1);
    expect(tab1V2.isOpen()).toBe(false);
    expect(upgradedDb.version).toBe(3);
    expect(Array.from(upgradedDb.objectStoreNames)).toHaveLength(14);

    const migrated = await runIndexedDbTransaction(
      tab2V3,
      ['schedulingStates'],
      'readonly',
      (ctx) => ctx.get('schedulingStates', schedV2.id),
    );
    expect(migrated).toEqual({...schedV2, schedulingEpoch: 0});

    tab2V3.close();
  });

  it('14, 15. detects and reports UPGRADE_BLOCKED without claiming premature success, and succeeds upon retry after blocker closes', async () => {
    // Part A: StorageService initialization reports UPGRADE_BLOCKED cleanly and recovers after blocker closes.
    const factoryA = new FakeIDBFactory();
    const blockerDbA = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factoryA.open(LEXIFLOW_DB_NAME, 2);
      req.onupgradeneeded = () => {
        for (const def of V2_OBJECT_STORES) {
          if (!req.result.objectStoreNames.contains(def.name)) {
            req.result.createObjectStore(def.name, {
              keyPath:
                typeof def.keyPath === 'string'
                  ? def.keyPath
                  : [...def.keyPath],
            });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    blockerDbA.onversionchange = () => {
      // Intentionally refuse to close
    };

    const onBlockedA = vi.fn();
    const clientV3A = new IndexedDbClient({
      indexedDbFactory: factoryA,
      blockedTimeoutMs: 25,
      onBlocked: onBlockedA,
    });
    const storageService = new IndexedDbStorageService(clientV3A, {
      storageManager: null,
    });

    const blockedHealth = await storageService.initialize();
    expect(onBlockedA).toHaveBeenCalledTimes(1);
    expect(blockedHealth.lastErrorCode).toBe('UPGRADE_BLOCKED');
    expect(blockedHealth.schemaVersion).toBe(0);
    expect(clientV3A.isOpen()).toBe(false);
    expect(clientV3A.getLastErrorCode()).toBe('UPGRADE_BLOCKED');

    // Release blocking connection (unblocks pending request cleanly) and retry opening DB at v3.
    blockerDbA.close();
    const reopenedHealth = await storageService.initialize();
    expect(reopenedHealth.lastErrorCode).toBeNull();
    expect(reopenedHealth.schemaVersion).toBe(3);
    expect(clientV3A.isOpen()).toBe(true);

    const dbA = await clientV3A.open();
    expect(dbA.version).toBe(3);
    expect(Array.from(dbA.objectStoreNames)).toHaveLength(14);
    expect(dbA.objectStoreNames.contains('schedulingResetEvents')).toBe(true);
    clientV3A.close();

    // Part B: Direct IndexedDbClient.open() also rejects deterministically with UPGRADE_BLOCKED and recovers on retry.
    const factoryB = new FakeIDBFactory();
    const blockerDbB = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factoryB.open(LEXIFLOW_DB_NAME, 2);
      req.onupgradeneeded = () => {
        for (const def of V2_OBJECT_STORES) {
          if (!req.result.objectStoreNames.contains(def.name)) {
            req.result.createObjectStore(def.name, {
              keyPath:
                typeof def.keyPath === 'string'
                  ? def.keyPath
                  : [...def.keyPath],
            });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    blockerDbB.onversionchange = () => {
      // Intentionally refuse to close
    };

    const onBlockedB = vi.fn();
    const clientV3B = new IndexedDbClient({
      indexedDbFactory: factoryB,
      blockedTimeoutMs: 25,
      onBlocked: onBlockedB,
    });

    await expect(clientV3B.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'UPGRADE_BLOCKED',
    });
    expect(onBlockedB).toHaveBeenCalledTimes(1);
    expect(clientV3B.isOpen()).toBe(false);
    expect(clientV3B.getLastErrorCode()).toBe('UPGRADE_BLOCKED');

    blockerDbB.close();
    const dbB = await clientV3B.open();
    expect(dbB.version).toBe(3);
    expect(Array.from(dbB.objectStoreNames)).toHaveLength(14);
    clientV3B.close();
  });

  it('16. preserves existing valid schedulingEpoch > 0 records untouched without overwriting to 0 during v2 -> v3 migration', async () => {
    const factory = new FakeIDBFactory();
    const v2Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
    });
    await v2Client.open();

    const snap = createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z');
    const step1 = scheduleFsrs6Review({
      currentSnapshot: snap,
      grade: 'good',
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
    });

    const schedWithEpoch2 = {
      id: 'sched-preserve-epoch',
      workspaceId: 'ws-preserve',
      flashcardId: 'card-preserve',
      algorithm: 'fsrs-6' as const,
      schedulingEpoch: 2,
      snapshot: step1.nextSnapshot,
      updatedAtIso: '2026-12-01T10:00:00.000Z',
    };
    const logEpoch0 = {
      id: 'log-preserve-0',
      workspaceId: 'ws-preserve',
      flashcardId: 'card-preserve',
      schedulingEpoch: 0,
      grade: 'good' as const,
      reviewedAtIso: '2026-11-30T10:00:00.000Z',
      durationMs: 700,
      beforeSnapshot: snap,
      afterSnapshot: step1.nextSnapshot,
    };
    const logEpoch2 = {
      id: 'log-preserve-2',
      workspaceId: 'ws-preserve',
      flashcardId: 'card-preserve',
      schedulingEpoch: 2,
      grade: 'good' as const,
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
      durationMs: 900,
      beforeSnapshot: snap,
      afterSnapshot: step1.nextSnapshot,
    };

    await runIndexedDbTransaction(
      v2Client,
      ['schedulingStates', 'reviewLogs'],
      'readwrite',
      async (ctx) => {
        await ctx.put('schedulingStates', schedWithEpoch2);
        await ctx.add('reviewLogs', logEpoch0);
        await ctx.add('reviewLogs', logEpoch2);
      },
    );
    v2Client.close();

    const v3Client = new IndexedDbClient({indexedDbFactory: factory});
    const db = await v3Client.open();
    expect(db.version).toBe(3);

    await runIndexedDbTransaction(
      v3Client,
      ['schedulingStates', 'reviewLogs'],
      'readonly',
      async (ctx) => {
        expect(
          await ctx.get('schedulingStates', schedWithEpoch2.id),
        ).toEqual(schedWithEpoch2);
        expect(await ctx.get('reviewLogs', logEpoch0.id)).toEqual(logEpoch0);
        expect(await ctx.get('reviewLogs', logEpoch2.id)).toEqual(logEpoch2);
      },
    );

    v3Client.close();
  });
});
