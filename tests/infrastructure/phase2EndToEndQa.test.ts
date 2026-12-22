import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  DEFAULT_LOCALE_CONFIG,
  isFlashcardActive,
  prepareLexicalForm,
  scheduleFsrs6Review,
  type Deck,
  type Flashcard,
  type FsrsSchedulingSnapshot,
  type LexicalForm,
  type ReviewLog,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbStorageService,
  IndexedDbUnitOfWork,
  LEXIFLOW_DB_NAME,
  SCHEMA_VERSION,
  V3_OBJECT_STORES,
} from '../../src/infrastructure/database';
import {LOCAL_SESSION_META_KEY} from '../../src/infrastructure/repositories/workspaceRecordValidators';

const initialSnapshot: FsrsSchedulingSnapshot = {
  state: 'new',
  stability: 0,
  difficulty: 0,
  elapsedDays: 0,
  scheduledDays: 0,
  reps: 0,
  lapses: 0,
  dueAtIso: '2026-12-04T10:00:00.000Z',
  lastReviewAtIso: null,
};

const reviewedSnapshot: FsrsSchedulingSnapshot = {
  state: 'learning',
  stability: 2.1,
  difficulty: 4.4,
  elapsedDays: 0,
  scheduledDays: 1,
  reps: 1,
  lapses: 0,
  dueAtIso: '2026-12-05T10:00:00.000Z',
  lastReviewAtIso: '2026-12-04T10:15:00.000Z',
};

describe('Stage 2.6: Phase 2 End-to-End Integration & Stabilization QA', () => {
  it('Scenario A: initializes first local guest session cleanly from empty DB', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const factory = new FakeIDBFactory();
      const container = createApplicationContainer({indexedDbFactory: factory});

      const hydrated = await container.guestSessionUseCase.hydrateSession();
      expect(hydrated.status).toBe('ready');
      expect(hydrated.session.mode).toBe('unauthenticated');
      if (hydrated.status === 'ready') {
        expect(hydrated.storageHealth.schemaVersion).toBe(SCHEMA_VERSION);
        expect(hydrated.storageHealth.available).toBe(true);
      }

      const entered =
        await container.guestSessionUseCase.enterOrResumeGuestSession();
      expect(entered.mode).toBe('guest');
      expect(entered.isPresentationDemo).toBe(false);
      expect(entered.profile).not.toBeNull();
      expect(entered.workspace).not.toBeNull();

      const guestWorkspaces =
        await container.workspaceRepository.listWorkspacesByMode('guest-local');
      expect(guestWorkspaces).toHaveLength(1);
      expect(guestWorkspaces[0].id).toBe(entered.workspace!.id);
      expect(guestWorkspaces[0].ownerUserId).toBeNull();

      const uow = container.unitOfWork as IndexedDbUnitOfWork;
      const counts = await uow.executeWithContext(
        ['userProfiles', 'workspaces', 'appMeta'],
        'readonly',
        async (ctx) => ({
          profiles: await ctx.count('userProfiles'),
          workspaces: await ctx.count('workspaces'),
          pointer: await ctx.get<{
            key: string;
            mode: string;
            profileId: string;
            workspaceId: string;
          }>('appMeta', LOCAL_SESSION_META_KEY),
        }),
      );

      expect(counts.profiles).toBe(1);
      expect(counts.workspaces).toBe(1);
      expect(counts.pointer).toMatchObject({
        key: LOCAL_SESSION_META_KEY,
        mode: 'guest',
        profileId: entered.profile!.id,
        workspaceId: entered.workspace!.id,
      });

      const prefs = await container.guestSessionUseCase.getWorkspacePreferences(
        entered.workspace!.id,
      );
      expect(prefs.workspaceId).toBe(entered.workspace!.id);
      expect(prefs.locale).toEqual(DEFAULT_LOCALE_CONFIG);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('Scenario B & C: restores session across reload, preserves data across logout/re-entry, and avoids duplicates', async () => {
    const sharedFactory = new FakeIDBFactory();

    // First session boot + preferences update + learning data
    const boot1 = createApplicationContainer({indexedDbFactory: sharedFactory});
    await boot1.guestSessionUseCase.hydrateSession();
    const guest = await boot1.guestSessionUseCase.enterOrResumeGuestSession();
    const wsId = guest.workspace!.id;
    const profileId = guest.profile!.id;

    await boot1.guestSessionUseCase.updateWorkspacePreferences(
      {
        workspaceId: wsId,
        uiLocale: 'fa',
        dailyGoalTarget: 40,
      },
      profileId,
    );

    const prepared = prepareLexicalForm('Perseverance', 'en');
    const lex: LexicalForm = {
      id: boot1.idGenerator.nextId(),
      writtenForm: prepared.writtenForm,
      normalizedForm: prepared.normalizedForm,
      language: 'en',
      ipa: '/ˌpɜːsɪˈvɪərəns/',
      createdAtIso: '2026-12-04T09:00:00.000Z',
    };
    await boot1.vocabularyRepository.saveLexicalForm(lex);

    const vocab: VocabularyItem = {
      id: boot1.idGenerator.nextId(),
      workspaceId: wsId,
      lexicalFormId: lex.id,
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'پشتکار',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:01:00.000Z',
      updatedAtIso: '2026-12-04T09:01:00.000Z',
    };
    await boot1.vocabularyRepository.saveVocabularyItem(vocab);

    // Scenario B: Simulated reload (fresh container against same DB)
    const boot2 = createApplicationContainer({indexedDbFactory: sharedFactory});
    const hydratedReload = await boot2.guestSessionUseCase.hydrateSession();
    expect(hydratedReload.status).toBe('ready');
    expect(hydratedReload.session.mode).toBe('guest');
    expect(hydratedReload.session.profile?.id).toBe(profileId);
    expect(hydratedReload.session.profile?.dailyGoalTarget).toBe(40);
    expect(hydratedReload.session.workspace?.id).toBe(wsId);

    // Scenario C: Clear local session pointer -> reload -> re-enter guest mode
    await boot2.guestSessionUseCase.clearLocalSession();
    const afterLogoutHydration =
      await boot2.guestSessionUseCase.hydrateSession();
    expect(afterLogoutHydration.status).toBe('ready');
    expect(afterLogoutHydration.session.mode).toBe('unauthenticated');

    const boot3 = createApplicationContainer({indexedDbFactory: sharedFactory});
    const reentered =
      await boot3.guestSessionUseCase.enterOrResumeGuestSession();
    expect(reentered.workspace?.id).toBe(wsId);
    expect(reentered.profile?.id).toBe(profileId);
    expect(
      await boot3.workspaceRepository.listWorkspacesByMode('guest-local'),
    ).toHaveLength(1);

    const preservedVocab =
      await boot3.vocabularyRepository.listByWorkspace(wsId);
    expect(preservedVocab).toHaveLength(1);
    expect(preservedVocab[0].id).toBe(vocab.id);
  });

  it('Scenario D: executes full learning data lifecycle with archive, replacement card, and append-only ReviewLog', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    const guest =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const wsId = guest.workspace!.id;

    // 1. LexicalForm
    const prep = prepareLexicalForm('  Eloquent  ', 'en');
    const lex = await container.vocabularyRepository.saveLexicalForm({
      id: 'lex-eloquent',
      writtenForm: prep.writtenForm,
      normalizedForm: prep.normalizedForm,
      language: 'en',
      ipa: '/ˈɛləkwənt/',
      createdAtIso: '2026-12-04T09:00:00.000Z',
    });

    // 2. VocabularyItem
    const vocab = await container.vocabularyRepository.saveVocabularyItem({
      id: 'voc-eloquent-1',
      workspaceId: wsId,
      lexicalFormId: lex.id,
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'فصیح و شیوا',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: 'در سخنرانی یا نوشتار ادبی',
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:05:00.000Z',
      updatedAtIso: '2026-12-04T09:05:00.000Z',
    });

    // 3. Deck
    const deck = await container.deckRepository.saveDeck({
      id: 'deck-core',
      workspaceId: wsId,
      title: 'واژگان سخنرانی',
      description: 'مجموعه عبارت‌های کلیدی',
      mediaSourceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:06:00.000Z',
      updatedAtIso: '2026-12-04T09:06:00.000Z',
    });

    // 3b. MediaSource, Transcript, and TranscriptSegment (Schema v2 requirement for new occurrences)
    await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-1',
      workspaceId: wsId,
      title: 'Summit Keynote',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:06:30.000Z',
      updatedAtIso: '2026-12-04T09:06:30.000Z',
    });
    await container.transcriptRepository.createTranscriptVersion(
      {
        id: 'tr-1',
        workspaceId: wsId,
        mediaSourceId: 'ms-1',
        language: 'en',
        format: 'plain',
        origin: 'pasted-text',
        versionNumber: 1,
        parentTranscriptId: null,
        isActiveVersion: true,
        contentHash: 'hash-eloquent-1',
        segmentCount: 1,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:06:45.000Z',
        updatedAtIso: '2026-12-04T09:06:45.000Z',
      },
      [
        {
          id: 'seg-1',
          workspaceId: wsId,
          transcriptId: 'tr-1',
          segmentIndex: 0,
          startMs: 0,
          endMs: 4000,
          speaker: null,
          text: 'She gave an eloquent speech at the summit.',
        },
      ],
    );

    // 4. VocabularyOccurrence (linked before or alongside Flashcard primaryOccurrenceId)
    const occ: VocabularyOccurrence = {
      id: 'occ-eloquent-1',
      workspaceId: wsId,
      vocabularyItemId: vocab.id,
      transcriptId: 'tr-1',
      transcriptSegmentId: 'seg-1',
      startOffset: 12,
      endOffset: 20,
      contextSnippetEn: 'She gave an eloquent speech at the summit.',
      contextTranslationFa: 'او در نشست سخنرانی شیوایی ایراد کرد.',
      createdAtIso: '2026-12-04T09:07:00.000Z',
    };
    await container.vocabularyRepository.saveOccurrence(occ);

    // 5. Flashcard
    const card1 = await container.flashcardRepository.saveFlashcard({
      id: 'card-eloquent-1',
      workspaceId: wsId,
      deckId: deck.id,
      vocabularyItemId: vocab.id,
      primaryOccurrenceId: occ.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:08:00.000Z',
      updatedAtIso: '2026-12-04T09:08:00.000Z',
    });

    // 6. SchedulingState
    const sched = await container.flashcardRepository.saveSchedulingState({
      id: 'sched-eloquent-1',
      workspaceId: wsId,
      flashcardId: card1.id,
      algorithm: 'fsrs-6',
      schedulingEpoch: 0,
      snapshot: initialSnapshot,
      updatedAtIso: '2026-12-04T09:09:00.000Z',
    });

    // 7. Append ReviewLog
    const reviewLog: ReviewLog = {
      id: 'log-eloquent-1',
      workspaceId: wsId,
      flashcardId: card1.id,
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-04T10:15:00.000Z',
      durationMs: 1900,
      beforeSnapshot: initialSnapshot,
      afterSnapshot: reviewedSnapshot,
    };
    await container.flashcardRepository.appendReviewLog(reviewLog);

    // 8. Allowed updates
    const updatedDeck = await container.deckRepository.saveDeck({
      ...deck,
      title: 'واژگان سخنرانی (ویرایش‌شده)',
      updatedAtIso: '2026-12-04T10:20:00.000Z',
    });
    expect(updatedDeck.title).toBe('واژگان سخنرانی (ویرایش‌شده)');

    const updatedSched =
      await container.flashcardRepository.saveSchedulingState({
        ...sched,
        snapshot: reviewedSnapshot,
        updatedAtIso: '2026-12-04T10:15:00.000Z',
      });
    expect(updatedSched.snapshot.reps).toBe(1);

    // 9. Archive card1 -> replacement active card allowed for same (vocab, deck), while ReviewLog preserved
    const archivedCard1 = await container.flashcardRepository.archiveFlashcard(
      wsId,
      card1.id,
      '2026-12-04T11:00:00.000Z',
    );
    expect(archivedCard1?.archive).toEqual(
      createArchivedMetadata('2026-12-04T11:00:00.000Z'),
    );
    expect(isFlashcardActive(archivedCard1!)).toBe(false);

    const card2 = await container.flashcardRepository.saveFlashcard({
      id: 'card-eloquent-2',
      workspaceId: wsId,
      deckId: deck.id,
      vocabularyItemId: vocab.id,
      primaryOccurrenceId: occ.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T11:05:00.000Z',
      updatedAtIso: '2026-12-04T11:05:00.000Z',
    });
    expect(
      (await container.flashcardRepository.listActiveByDeck(wsId, deck.id)).map(
        (c) => c.id,
      ),
    ).toEqual([card2.id]);
    expect(
      await container.flashcardRepository.listReviewLogs(card1.id),
    ).toEqual([reviewLog]);
    expect(
      await container.flashcardRepository.listReviewLogsByWorkspace(wsId),
    ).toEqual([reviewLog]);
  });

  it('Scenario E: enforces strict workspace isolation across reads, writes, archiving, and active selection', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});

    const guest =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const ws1 = guest.workspace!;
    const ws2: Workspace = {
      id: 'ws-guest-2',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای دوم',
      createdAtIso: '2026-12-04T08:00:00.000Z',
      updatedAtIso: '2026-12-04T08:00:00.000Z',
    };
    await container.workspaceRepository.saveWorkspace(ws2);

    const prep = prepareLexicalForm('Candid', 'en');
    const lex = await container.vocabularyRepository.saveLexicalForm({
      id: 'lex-candid',
      writtenForm: prep.writtenForm,
      normalizedForm: prep.normalizedForm,
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-04T08:00:00.000Z',
    });

    const voc1 = await container.vocabularyRepository.saveVocabularyItem({
      id: 'voc-ws1',
      workspaceId: ws1.id,
      lexicalFormId: lex.id,
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'صریح',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T08:10:00.000Z',
      updatedAtIso: '2026-12-04T08:10:00.000Z',
    });
    const deck1 = await container.deckRepository.saveDeck({
      id: 'deck-ws1',
      workspaceId: ws1.id,
      title: 'دسته ۱',
      description: '',
      mediaSourceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T08:11:00.000Z',
      updatedAtIso: '2026-12-04T08:11:00.000Z',
    });
    const card1 = await container.flashcardRepository.saveFlashcard({
      id: 'card-ws1',
      workspaceId: ws1.id,
      deckId: deck1.id,
      vocabularyItemId: voc1.id,
      primaryOccurrenceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T08:12:00.000Z',
      updatedAtIso: '2026-12-04T08:12:00.000Z',
    });

    // Cross-workspace reads must return null / empty
    expect(
      await container.deckRepository.findByWorkspaceAndId(ws2.id, deck1.id),
    ).toBeNull();
    expect(
      await container.flashcardRepository.findByWorkspaceAndId(
        ws2.id,
        card1.id,
      ),
    ).toBeNull();
    expect(
      await container.flashcardRepository.listActiveByDeck(ws2.id, deck1.id),
    ).toEqual([]);
    expect(
      await container.vocabularyRepository.listByWorkspace(ws2.id),
    ).toEqual([]);

    // Cross-workspace archives must return null and NOT archive the target record
    expect(
      await container.deckRepository.archiveDeck(
        ws2.id,
        deck1.id,
        '2026-12-04T12:00:00.000Z',
      ),
    ).toBeNull();
    expect(
      await container.vocabularyRepository.archiveVocabularyItem(
        ws2.id,
        voc1.id,
        '2026-12-04T12:00:00.000Z',
      ),
    ).toBeNull();
    expect(
      await container.flashcardRepository.archiveFlashcard(
        ws2.id,
        card1.id,
        '2026-12-04T12:00:00.000Z',
      ),
    ).toBeNull();
    expect((await container.deckRepository.findById(deck1.id))?.archive.isArchived).toBe(
      false,
    );

    // Cross-workspace writes must reject with CONSTRAINT_VIOLATION
    await expect(
      container.flashcardRepository.saveFlashcard({
        id: 'card-cross-1',
        workspaceId: ws2.id,
        deckId: deck1.id,
        vocabularyItemId: voc1.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:00:00.000Z',
        updatedAtIso: '2026-12-04T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    await expect(
      container.vocabularyRepository.saveOccurrence({
        id: 'occ-cross-1',
        workspaceId: ws2.id,
        vocabularyItemId: voc1.id,
        transcriptId: 'tr-1',
        transcriptSegmentId: 'seg-1',
        startOffset: 0,
        endOffset: 5,
        contextSnippetEn: 'Candid reply',
        contextTranslationFa: null,
        createdAtIso: '2026-12-04T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    await expect(
      container.flashcardRepository.saveSchedulingState({
        id: 'sched-cross-1',
        workspaceId: ws2.id,
        flashcardId: card1.id,
        algorithm: 'fsrs-6',
        schedulingEpoch: 0,
        snapshot: initialSnapshot,
        updatedAtIso: '2026-12-04T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    await expect(
      container.flashcardRepository.appendReviewLog({
        id: 'log-cross-1',
        workspaceId: ws2.id,
        flashcardId: card1.id,
        schedulingEpoch: 0,
        grade: 'good',
        reviewedAtIso: '2026-12-04T09:00:00.000Z',
        durationMs: 1200,
        beforeSnapshot: initialSnapshot,
        afterSnapshot: reviewedSnapshot,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
  });

  it('Scenario F: executes full E2E export -> preview -> isolated import -> idempotent re-import -> conflict protection -> active session preservation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const sourceFactory = new FakeIDBFactory();
      const srcContainer = createApplicationContainer({
        indexedDbFactory: sourceFactory,
      });
      const srcGuest =
        await srcContainer.guestSessionUseCase.enterOrResumeGuestSession();
      const srcWsId = srcGuest.workspace!.id;

      const prep = prepareLexicalForm('Lucid', 'en');
      const lex = await srcContainer.vocabularyRepository.saveLexicalForm({
        id: 'lex-lucid',
        writtenForm: prep.writtenForm,
        normalizedForm: prep.normalizedForm,
        language: 'en',
        ipa: '/ˈluːsɪd/',
        createdAtIso: '2026-12-04T09:00:00.000Z',
      });
      const vocab = await srcContainer.vocabularyRepository.saveVocabularyItem({
        id: 'voc-lucid',
        workspaceId: srcWsId,
        lexicalFormId: lex.id,
        senseIndex: 1,
        partOfSpeech: 'adjective',
        persianMeaning: 'روشن و واضح',
        category: 'word',
        cefrLevel: 'C1',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:01:00.000Z',
        updatedAtIso: '2026-12-04T09:01:00.000Z',
      });
      const deck = await srcContainer.deckRepository.saveDeck({
        id: 'deck-lucid',
        workspaceId: srcWsId,
        title: 'دسته آزمایشی',
        description: '',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:02:00.000Z',
        updatedAtIso: '2026-12-04T09:02:00.000Z',
      });
      const card = await srcContainer.flashcardRepository.saveFlashcard({
        id: 'card-lucid',
        workspaceId: srcWsId,
        deckId: deck.id,
        vocabularyItemId: vocab.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:03:00.000Z',
        updatedAtIso: '2026-12-04T09:03:00.000Z',
      });
      const fReviewed = scheduleFsrs6Review({
        currentSnapshot: initialSnapshot,
        grade: 'good',
        reviewedAtIso: '2026-12-04T09:04:00.000Z',
      }).nextSnapshot;
      await srcContainer.flashcardRepository.saveSchedulingState({
        id: 'sched-lucid',
        workspaceId: srcWsId,
        flashcardId: card.id,
        algorithm: 'fsrs-6',
        schedulingEpoch: 0,
        snapshot: fReviewed,
        updatedAtIso: '2026-12-04T09:04:00.000Z',
      });
      await srcContainer.flashcardRepository.appendReviewLog({
        id: 'log-lucid',
        workspaceId: srcWsId,
        flashcardId: card.id,
        schedulingEpoch: 0,
        grade: 'good',
        reviewedAtIso: '2026-12-04T09:04:00.000Z',
        durationMs: 1500,
        beforeSnapshot: initialSnapshot,
        afterSnapshot: fReviewed,
      });

      const exported = await srcContainer.localBackupUseCase.exportBackup();
      expect(exported.document.formatVersion).toBe(3);
      expect(exported.document.schemaVersion).toBe(3);
      expect(exported.json).not.toContain(LOCAL_SESSION_META_KEY);

      // Isolated target DB already has its own active guest session
      const targetFactory = new FakeIDBFactory();
      const targetContainer = createApplicationContainer({
        indexedDbFactory: targetFactory,
      });
      const existingTargetGuest =
        await targetContainer.guestSessionUseCase.enterOrResumeGuestSession();

      const preview = await targetContainer.localBackupUseCase.previewImport(
        exported.json,
      );
      expect(preview.isValid).toBe(true);
      expect(preview.canImport).toBe(true);
      expect(preview.importableCounts.totalRecords).toBe(9);

      const imported = await targetContainer.localBackupUseCase.importBackup(
        exported.json,
        {confirmed: true},
      );
      expect(imported.status).toBe('imported');
      expect(imported.importedCounts.totalRecords).toBe(9);

      // Active target guest session remains unchanged
      const hydratedTarget =
        await targetContainer.guestSessionUseCase.hydrateSession();
      expect(hydratedTarget.status).toBe('ready');
      expect(hydratedTarget.session.workspace?.id).toBe(
        existingTargetGuest.workspace!.id,
      );

      // Re-import -> no-op-identical
      const reimported = await targetContainer.localBackupUseCase.importBackup(
        exported.json,
        {confirmed: true},
      );
      expect(reimported.status).toBe('no-op-identical');
      expect(reimported.skippedCounts.totalRecords).toBe(9);

      // Mutate deck title in source & re-export -> conflict in target without overwrite
      await srcContainer.deckRepository.saveDeck({
        ...deck,
        title: 'عنوان متعارض',
        updatedAtIso: '2026-12-04T12:00:00.000Z',
      });
      const conflictingExport =
        await srcContainer.localBackupUseCase.exportBackup();
      const conflictRes = await targetContainer.localBackupUseCase.importBackup(
        conflictingExport.json,
        {confirmed: true},
      );
      expect(conflictRes.success).toBe(false);
      expect(conflictRes.status).toBe('rejected-conflict');
      expect(
        (await targetContainer.deckRepository.findById(deck.id))?.title,
      ).toBe('دسته آزمایشی');

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('Scenario G: handles storage unavailability, quota errors, corrupt records, aborted tx, concurrency, and readiness orphan regression without destructive resets', async () => {
    // 1. IndexedDB unavailable
    const unavailable = createApplicationContainer({indexedDbFactory: null});
    const unavailableHydration =
      await unavailable.guestSessionUseCase.hydrateSession();
    expect(unavailableHydration.status).toBe('error');
    if (unavailableHydration.status === 'error') {
      expect(unavailableHydration.errorCode).toBe('STORAGE_UNAVAILABLE');
    }
    await expect(
      unavailable.guestSessionUseCase.enterOrResumeGuestSession(),
    ).rejects.toMatchObject({code: 'STORAGE_UNAVAILABLE'});

    // 2. Concurrent session hydration + guest entry + repository writes serialize cleanly
    const sharedFactory = new FakeIDBFactory();
    const container = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });
    const [h1, h2, g1, g2] = await Promise.all([
      container.guestSessionUseCase.hydrateSession(),
      container.guestSessionUseCase.hydrateSession(),
      container.guestSessionUseCase.enterOrResumeGuestSession(),
      container.guestSessionUseCase.enterOrResumeGuestSession(),
    ]);
    expect(h1.status).toBe('ready');
    expect(h2.status).toBe('ready');
    expect(g1.workspace!.id).toBe(g2.workspace!.id);
    expect(g1.profile!.id).toBe(g2.profile!.id);

    const wsId = g1.workspace!.id;
    const prepA = prepareLexicalForm('Concise', 'en');
    const prepB = prepareLexicalForm('Nuance', 'en');
    await Promise.all([
      container.vocabularyRepository.saveLexicalForm({
        id: 'lex-concise',
        writtenForm: prepA.writtenForm,
        normalizedForm: prepA.normalizedForm,
        language: 'en',
        ipa: null,
        createdAtIso: '2026-12-04T09:00:00.000Z',
      }),
      container.vocabularyRepository.saveLexicalForm({
        id: 'lex-nuance',
        writtenForm: prepB.writtenForm,
        normalizedForm: prepB.normalizedForm,
        language: 'en',
        ipa: null,
        createdAtIso: '2026-12-04T09:00:01.000Z',
      }),
    ]);
    await Promise.all([
      container.deckRepository.saveDeck({
        id: 'deck-c1',
        workspaceId: wsId,
        title: 'دسته الف',
        description: '',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:05:00.000Z',
        updatedAtIso: '2026-12-04T09:05:00.000Z',
      }),
      container.deckRepository.saveDeck({
        id: 'deck-c2',
        workspaceId: wsId,
        title: 'دسته ب',
        description: '',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:05:01.000Z',
        updatedAtIso: '2026-12-04T09:05:01.000Z',
      }),
    ]);
    expect(await container.deckRepository.listByWorkspace(wsId)).toHaveLength(
      2,
    );

    // 3. Simulated QuotaExceededError DOMException maps to QUOTA_EXCEEDED and rolls back
    const uow = container.unitOfWork as IndexedDbUnitOfWork;
    await expect(
      uow.executeWithContext(['decks'], 'readwrite', async (ctx) => {
        await ctx.put('decks', {
          id: 'deck-quota-rollback',
          workspaceId: wsId,
          title: 'Should Roll Back',
          description: '',
          mediaSourceId: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-04T09:10:00.000Z',
          updatedAtIso: '2026-12-04T09:10:00.000Z',
        } satisfies Deck);
        throw new DOMException('Quota reached', 'QuotaExceededError');
      }),
    ).rejects.toMatchObject({code: 'QUOTA_EXCEEDED'});

    expect(
      await container.deckRepository.findById('deck-quota-rollback'),
    ).toBeNull();

    // 4. Aborted transaction rolls back without destructive DB deletion
    await expect(
      uow.executeWithContext(['decks'], 'readwrite', async (ctx) => {
        await ctx.put('decks', {
          id: 'deck-manual-abort',
          workspaceId: wsId,
          title: 'Manual Abort',
          description: '',
          mediaSourceId: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-04T09:11:00.000Z',
          updatedAtIso: '2026-12-04T09:11:00.000Z',
        } satisfies Deck);
        ctx.abort();
      }),
    ).rejects.toMatchObject({code: 'TRANSACTION_ABORTED'});

    expect(
      await container.deckRepository.findById('deck-manual-abort'),
    ).toBeNull();
    expect(await container.deckRepository.listByWorkspace(wsId)).toHaveLength(
      2,
    );

    // 5. Corrupt record & ReviewLog append-only enforcement + regression test for
    //    orphaned references in inspectGuestMigrationReadiness
    await uow.executeWithContext(['flashcards'], 'readwrite', async (ctx) => {
      await ctx.put('flashcards', {
        id: 'orphan-card',
        workspaceId: wsId,
        deckId: 'missing-deck',
        vocabularyItemId: 'missing-vocab',
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:15:00.000Z',
        updatedAtIso: '2026-12-04T09:15:00.000Z',
      } satisfies Flashcard);
    });

    await expect(
      container.localBackupUseCase.inspectGuestMigrationReadiness(wsId),
    ).rejects.toMatchObject({
      code: 'CORRUPT_RECORD',
    });

    // ReviewLog store blocks put/delete/clear at UnitOfWork transaction level
    await expect(
      uow.executeWithContext(['reviewLogs'], 'readwrite', (ctx) => {
        const raw = ctx.store('reviewLogs');
        raw.clear();
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Verify Schema v3 object stores and version remained intact
    const verifyClient = new IndexedDbClient({
      indexedDbFactory: sharedFactory,
    });
    const db = await verifyClient.open();
    expect(db.name).toBe(LEXIFLOW_DB_NAME);
    expect(db.version).toBe(SCHEMA_VERSION);
    expect(Array.from(db.objectStoreNames).sort()).toEqual(
      V3_OBJECT_STORES.map((s) => s.name).sort(),
    );
    const storageHealth = await new IndexedDbStorageService(
      verifyClient,
    ).getHealthStatus();
    expect(storageHealth.schemaVersion).toBe(SCHEMA_VERSION);
    verifyClient.close();
  });
});
