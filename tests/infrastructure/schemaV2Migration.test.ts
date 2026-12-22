import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  DEFAULT_LOCALE_CONFIG,
  prepareLexicalForm,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type ReviewLog,
  type SchedulingState,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbUnitOfWork,
  LEXIFLOW_DB_NAME,
  SCHEMA_MIGRATIONS,
  V1_OBJECT_STORES,
  V1_TO_V2_BASELINE_META_KEY,
  V2_OBJECT_STORES,
  runIndexedDbTransaction,
} from '../../src/infrastructure/database';
import {LOCAL_SESSION_META_KEY} from '../../src/infrastructure/repositories/workspaceRecordValidators';

describe('Stage 3.2: Schema v2 & Safe Event-Driven v1 -> v2 Migration', () => {
  it('installs Schema v2 cleanly on fresh database with 13 stores, no boolean isActiveVersion index, and no migration baseline marker', async () => {
    const factory = new FakeIDBFactory();
    const client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
    });
    const db = await client.open();

    expect(db.name).toBe(LEXIFLOW_DB_NAME);
    expect(db.version).toBe(2);
    expect(Array.from(db.objectStoreNames).sort()).toEqual(
      V2_OBJECT_STORES.map((s) => s.name).sort(),
    );

    await runIndexedDbTransaction(
      client,
      ['transcripts', 'appMeta'],
      'readonly',
      async (ctx) => {
        const transcriptsStore = ctx.store('transcripts');
        expect(
          Array.from(transcriptsStore.indexNames).includes('isActiveVersion'),
        ).toBe(false);
        expect(
          Array.from(transcriptsStore.indexNames).includes(
            'by_media_lang_active',
          ),
        ).toBe(false);

        const baseline = await ctx.get('appMeta', V1_TO_V2_BASELINE_META_KEY);
        expect(baseline).toBeUndefined();
      },
    );

    client.close();
  });

  it('upgrades authentic Schema v1 DB to v2 using event-driven cursors, clears dangling Deck links, records baseline, and preserves all learning data and active session', async () => {
    const factory = new FakeIDBFactory();

    // 1. Open database strictly at Schema v1 and seed full Phase 2 records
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

    const workspace: Workspace = {
      id: 'ws-v1',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای نسخه یک',
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };
    const profile: UserProfile = {
      id: 'prof-v1',
      displayName: 'کاربر مهمان',
      email: null,
      mode: 'guest',
      activeWorkspaceId: workspace.id,
      dailyGoalTarget: 20,
      createdAtIso: '2026-12-03T10:00:00.000Z',
    };
    const prep = prepareLexicalForm('Tenacious', 'en');
    const lexical: LexicalForm = {
      id: 'lex-v1',
      writtenForm: prep.writtenForm,
      normalizedForm: prep.normalizedForm,
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-03T10:05:00.000Z',
    };
    const vocab: VocabularyItem = {
      id: 'voc-v1',
      workspaceId: workspace.id,
      lexicalFormId: lexical.id,
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'سرسخت',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:06:00.000Z',
      updatedAtIso: '2026-12-03T10:06:00.000Z',
    };
    const occ1: VocabularyOccurrence = {
      id: 'occ-v1-a',
      workspaceId: workspace.id,
      vocabularyItemId: vocab.id,
      transcriptId: 'legacy-tr-1',
      transcriptSegmentId: 'legacy-seg-1',
      startOffset: 0,
      endOffset: 9,
      contextSnippetEn: 'Tenacious learners succeed.',
      contextTranslationFa: 'فراگیران سرسخت موفق می‌شوند.',
      createdAtIso: '2026-12-03T10:07:00.000Z',
    };
    const occ2: VocabularyOccurrence = {
      id: 'occ-v1-b',
      workspaceId: workspace.id,
      vocabularyItemId: vocab.id,
      transcriptId: 'legacy-tr-2',
      transcriptSegmentId: 'legacy-seg-2',
      startOffset: 2,
      endOffset: 11,
      contextSnippetEn: 'A tenacious effort.',
      contextTranslationFa: null,
      createdAtIso: '2026-12-03T10:08:00.000Z',
    };
    const deckDangling: Deck = {
      id: 'deck-dangling',
      workspaceId: workspace.id,
      title: 'دسته متصل به رسانه قدیمی',
      description: 'دارای ارجاع معلق در نسخه ۱',
      mediaSourceId: 'nonexistent-v1-media-99',
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:09:00.000Z',
      updatedAtIso: '2026-12-03T10:09:00.000Z',
    };
    const deckClean: Deck = {
      id: 'deck-clean',
      workspaceId: workspace.id,
      title: 'دسته بدون رسانه',
      description: '',
      mediaSourceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:10:00.000Z',
      updatedAtIso: '2026-12-03T10:10:00.000Z',
    };
    const flashcard: Flashcard = {
      id: 'card-v1',
      workspaceId: workspace.id,
      deckId: deckDangling.id,
      vocabularyItemId: vocab.id,
      primaryOccurrenceId: occ1.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:11:00.000Z',
      updatedAtIso: '2026-12-03T10:11:00.000Z',
    };
    const sched: Omit<SchedulingState, 'schedulingEpoch'> = {
      id: 'sched-v1',
      workspaceId: workspace.id,
      flashcardId: flashcard.id,
      algorithm: 'fsrs-6',
      snapshot: {
        state: 'new',
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        dueAtIso: '2026-12-04T10:00:00.000Z',
        lastReviewAtIso: null,
      },
      updatedAtIso: '2026-12-03T10:12:00.000Z',
    };
    const log: Omit<ReviewLog, 'schedulingEpoch'> = {
      id: 'log-v1',
      workspaceId: workspace.id,
      flashcardId: flashcard.id,
      grade: 'good',
      reviewedAtIso: '2026-12-03T10:15:00.000Z',
      durationMs: 1500,
      beforeSnapshot: sched.snapshot,
      afterSnapshot: {...sched.snapshot, reps: 1},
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
        await ctx.put('workspaces', workspace);
        await ctx.put('userProfiles', profile);
        await ctx.put('appMeta', {
          key: LOCAL_SESSION_META_KEY,
          mode: 'guest',
          profileId: profile.id,
          workspaceId: workspace.id,
          updatedAtIso: '2026-12-03T10:00:00.000Z',
        });
        await ctx.put('appMeta', {
          key: `preferences:${workspace.id}`,
          workspaceId: workspace.id,
          locale: DEFAULT_LOCALE_CONFIG,
          updatedAtIso: '2026-12-03T10:00:00.000Z',
        });
        await ctx.put('lexicalForms', lexical);
        await ctx.put('vocabularyItems', vocab);
        await ctx.put('vocabularyOccurrences', occ1);
        await ctx.put('vocabularyOccurrences', occ2);
        await ctx.put('decks', deckDangling);
        await ctx.put('decks', deckClean);
        await ctx.put('flashcards', flashcard);
        await ctx.put('schedulingStates', sched);
        await ctx.add('reviewLogs', log);
      },
    );
    v1Client.close();

    // 2. Boot ApplicationContainer at Schema v2 -> runs automatic v1 -> v2 upgrade
    const container = createApplicationContainer({indexedDbFactory: factory});
    const hydrated = await container.guestSessionUseCase.hydrateSession();
    expect(hydrated.status).toBe('ready');
    expect(hydrated.session.mode).toBe('guest');
    expect(hydrated.session.workspace?.id).toBe(workspace.id);

    // 3. Verify all v1 records intact & dangling Deck.mediaSourceId cleared cleanly
    const migratedDanglingDeck = await container.deckRepository.findById(
      deckDangling.id,
    );
    expect(migratedDanglingDeck?.mediaSourceId).toBeNull();
    expect(migratedDanglingDeck?.title).toBe(deckDangling.title);

    const migratedCleanDeck = await container.deckRepository.findById(
      deckClean.id,
    );
    expect(migratedCleanDeck).toEqual(deckClean);

    expect(
      await container.flashcardRepository.listReviewLogs(flashcard.id),
    ).toEqual([{...log, schedulingEpoch: 0}]);

    const uow = container.unitOfWork as IndexedDbUnitOfWork;
    const rawReviewLog = await uow.executeWithContext(
      ['reviewLogs'],
      'readonly',
      (ctx) => ctx.get<ReviewLog>('reviewLogs', log.id),
    );
    expect(rawReviewLog).toEqual({...log, schedulingEpoch: 0});

    // 4. Verify baseline metadata in appMeta
    const baselineMeta = await uow.executeWithContext(
      ['appMeta'],
      'readonly',
      (ctx) =>
        ctx.get<{
          key: string;
          value: {
            schemaFrom: number;
            schemaTo: number;
            occurrenceIds: string[];
            clearedDeckMediaLinks: Array<{
              deckId: string;
              workspaceId: string;
              previousMediaSourceId: string;
            }>;
          };
        }>('appMeta', V1_TO_V2_BASELINE_META_KEY),
    );
    expect(baselineMeta?.value.schemaFrom).toBe(1);
    expect(baselineMeta?.value.schemaTo).toBe(2);
    expect(baselineMeta?.value.occurrenceIds).toEqual(['occ-v1-a', 'occ-v1-b']);
    expect(baselineMeta?.value.clearedDeckMediaLinks).toEqual([
      {
        deckId: 'deck-dangling',
        workspaceId: workspace.id,
        previousMediaSourceId: 'nonexistent-v1-media-99',
      },
    ]);

    // 5. Legacy occurrences remain readable and context-editable, while new/partial writes still enforce Schema v2 rules
    const loadedOccurrences =
      await container.vocabularyRepository.listOccurrencesByVocabularyItem(
        vocab.id,
      );
    expect(loadedOccurrences).toHaveLength(2);

    const updatedLegacyOcc =
      await container.vocabularyRepository.saveOccurrence({
        ...occ1,
        contextTranslationFa: 'ترجمه به‌روزرسانی‌شده یادگار نسخه ۱',
      });
    expect(updatedLegacyOcc.contextTranslationFa).toBe(
      'ترجمه به‌روزرسانی‌شده یادگار نسخه ۱',
    );

    // Mutating offsets/transcript refs on legacy unresolved occurrence without real Transcript+Segment must reject
    await expect(
      container.vocabularyRepository.saveOccurrence({
        ...occ1,
        startOffset: 1,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
  });

  it('aborts v1 -> v2 migration atomically on corrupt cursor records while preserving root CORRUPT_RECORD error and intact v1 data', async () => {
    const factory = new FakeIDBFactory();
    const v1Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    await v1Client.open();

    // Seed one valid Deck + one corrupt VocabularyOccurrence (id is non-string / empty)
    await runIndexedDbTransaction(
      v1Client,
      ['decks', 'vocabularyOccurrences'],
      'readwrite',
      async (ctx) => {
        await ctx.put('decks', {
          id: 'deck-survive',
          workspaceId: 'ws-1',
          title: 'Surviving Deck',
          description: '',
          mediaSourceId: 'old-ms-1',
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-03T10:00:00.000Z',
          updatedAtIso: '2026-12-03T10:00:00.000Z',
        });
        await ctx.store('vocabularyOccurrences').put({
          id: '   ',
          workspaceId: 'ws-1',
        });
      },
    );
    v1Client.close();

    // Attempting Schema v2 upgrade must reject with root CORRUPT_RECORD (never masked as AbortError)
    const v2Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
    });
    await expect(v2Client.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CORRUPT_RECORD',
    });
    expect(v2Client.getLastErrorCode()).toBe('CORRUPT_RECORD');
    expect(v2Client.isOpen()).toBe(false);

    // Database must remain cleanly at Schema v1 with zero partial v2 stores or baseline writes
    const checkV1Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    const dbStillV1 = await checkV1Client.open();
    expect(dbStillV1.version).toBe(1);
    expect(dbStillV1.objectStoreNames.contains('mediaSources')).toBe(false);

    const preservedDeck = await runIndexedDbTransaction(
      checkV1Client,
      ['decks'],
      'readonly',
      (ctx) => ctx.get<Deck>('decks', 'deck-survive'),
    );
    expect(preservedDeck?.mediaSourceId).toBe('old-ms-1');
    checkV1Client.close();
  });

  it('Stage 3.2R: aborts v1 -> v2 migration atomically on a corrupt Deck record and preserves v1 data, session pointer, preferences, and zero baseline', async () => {
    const factory = new FakeIDBFactory();
    const v1Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    await v1Client.open();

    const workspace: Workspace = {
      id: 'ws-deck-corrupt',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'WS Deck Corrupt Test',
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };
    const profile: UserProfile = {
      id: 'prof-deck-corrupt',
      displayName: 'Guest',
      email: null,
      mode: 'guest',
      activeWorkspaceId: workspace.id,
      dailyGoalTarget: 20,
      createdAtIso: '2026-12-03T10:00:00.000Z',
    };
    const validDeck: Deck = {
      id: 'deck-valid-keep',
      workspaceId: workspace.id,
      title: 'Valid Deck',
      description: 'Keep intact on abort',
      mediaSourceId: 'old-media-ref',
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:01:00.000Z',
      updatedAtIso: '2026-12-03T10:01:00.000Z',
    };
    const prep = prepareLexicalForm('resilient', 'en');
    const lexical: LexicalForm = {
      id: 'lf-keep',
      writtenForm: prep.writtenForm,
      normalizedForm: prep.normalizedForm,
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-03T10:02:00.000Z',
    };
    const vocab: VocabularyItem = {
      id: 'voc-keep',
      workspaceId: workspace.id,
      lexicalFormId: lexical.id,
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'تاب‌آور',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:02:00.000Z',
      updatedAtIso: '2026-12-03T10:02:00.000Z',
    };
    const occ: VocabularyOccurrence = {
      id: 'occ-keep',
      workspaceId: workspace.id,
      vocabularyItemId: vocab.id,
      transcriptId: 'v1-tr',
      transcriptSegmentId: 'v1-seg',
      startOffset: 0,
      endOffset: 9,
      contextSnippetEn: 'Resilient systems recover cleanly.',
      contextTranslationFa: null,
      createdAtIso: '2026-12-03T10:03:00.000Z',
    };
    const card: Flashcard = {
      id: 'card-keep',
      workspaceId: workspace.id,
      deckId: validDeck.id,
      vocabularyItemId: vocab.id,
      primaryOccurrenceId: occ.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:04:00.000Z',
      updatedAtIso: '2026-12-03T10:04:00.000Z',
    };
    const sched: Omit<SchedulingState, 'schedulingEpoch'> = {
      id: 'sched-keep',
      workspaceId: workspace.id,
      flashcardId: card.id,
      algorithm: 'fsrs-6',
      snapshot: {
        state: 'new',
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        dueAtIso: '2026-12-04T10:00:00.000Z',
        lastReviewAtIso: null,
      },
      updatedAtIso: '2026-12-03T10:05:00.000Z',
    };
    const log: Omit<ReviewLog, 'schedulingEpoch'> = {
      id: 'log-keep',
      workspaceId: workspace.id,
      flashcardId: card.id,
      grade: 'good',
      reviewedAtIso: '2026-12-03T10:06:00.000Z',
      durationMs: 1200,
      beforeSnapshot: sched.snapshot,
      afterSnapshot: {...sched.snapshot, reps: 1},
    };
    const sessionMeta = {
      key: LOCAL_SESSION_META_KEY,
      mode: 'guest',
      profileId: profile.id,
      workspaceId: workspace.id,
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };
    const prefMeta = {
      key: `preferences:${workspace.id}`,
      workspaceId: workspace.id,
      locale: DEFAULT_LOCALE_CONFIG,
      updatedAtIso: '2026-12-03T10:00:00.000Z',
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
        await ctx.put('workspaces', workspace);
        await ctx.put('userProfiles', profile);
        await ctx.put('appMeta', sessionMeta);
        await ctx.put('appMeta', prefMeta);
        await ctx.put('lexicalForms', lexical);
        await ctx.put('vocabularyItems', vocab);
        await ctx.put('vocabularyOccurrences', occ);
        await ctx.put('decks', validDeck);
        // Inject a corrupt Deck record (non-string mediaSourceId)
        await ctx.store('decks').put({
          id: 'deck-corrupt-record',
          workspaceId: workspace.id,
          title: 'Corrupt Deck',
          description: '',
          mediaSourceId: 12345,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-03T10:01:30.000Z',
          updatedAtIso: '2026-12-03T10:01:30.000Z',
        });
        await ctx.put('flashcards', card);
        await ctx.put('schedulingStates', sched);
        await ctx.add('reviewLogs', log);
      },
    );
    v1Client.close();

    const v2Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 2,
      migrations: SCHEMA_MIGRATIONS.slice(0, 2),
    });
    await expect(v2Client.open()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CORRUPT_RECORD',
    });
    expect(v2Client.getLastErrorCode()).toBe('CORRUPT_RECORD');
    expect(v2Client.isOpen()).toBe(false);

    // Verify DB stayed at v1, v2 stores rolled back, and all v1 data + session + preferences + no baseline remained intact
    const verifyV1Client = new IndexedDbClient({
      indexedDbFactory: factory,
      schemaVersion: 1,
      migrations: [SCHEMA_MIGRATIONS[0]],
    });
    const db = await verifyV1Client.open();
    expect(db.version).toBe(1);
    expect(db.objectStoreNames.contains('mediaSources')).toBe(false);
    expect(db.objectStoreNames.contains('transcripts')).toBe(false);
    expect(db.objectStoreNames.contains('transcriptSegments')).toBe(false);

    await runIndexedDbTransaction(
      verifyV1Client,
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
      'readonly',
      async (ctx) => {
        expect(await ctx.get('workspaces', workspace.id)).toEqual(workspace);
        expect(await ctx.get('userProfiles', profile.id)).toEqual(profile);
        expect(await ctx.get('appMeta', LOCAL_SESSION_META_KEY)).toEqual(
          sessionMeta,
        );
        expect(await ctx.get('appMeta', prefMeta.key)).toEqual(prefMeta);
        expect(
          await ctx.get('appMeta', V1_TO_V2_BASELINE_META_KEY),
        ).toBeUndefined();
        expect(await ctx.get('decks', validDeck.id)).toEqual(validDeck);
        expect(await ctx.get('vocabularyItems', vocab.id)).toEqual(vocab);
        expect(await ctx.get('vocabularyOccurrences', occ.id)).toEqual(occ);
        expect(await ctx.get('flashcards', card.id)).toEqual(card);
        expect(await ctx.get('schedulingStates', sched.id)).toEqual(sched);
        expect(await ctx.get('reviewLogs', log.id)).toEqual(log);
      },
    );

    verifyV1Client.close();
  });
});
