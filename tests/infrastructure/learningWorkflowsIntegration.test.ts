import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it} from 'vitest';
import type {Workspace} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  LEXIFLOW_DB_NAME,
  SCHEMA_VERSION,
  V3_OBJECT_STORES,
} from '../../src/infrastructure/database';

describe('Stage 2.7 Infrastructure Integration: Learning Workflows via fake-indexeddb', () => {
  it('persists full Vocabulary -> Deck -> Flashcard -> ReviewLog lifecycle across simulated browser reload and preserves backup compatibility', async () => {
    const sharedFactory = new FakeIDBFactory();
    const boot1 = createApplicationContainer({indexedDbFactory: sharedFactory});

    await boot1.guestSessionUseCase.hydrateSession();
    const session =
      await boot1.guestSessionUseCase.enterOrResumeGuestSession();
    const wsId = session.workspace!.id;

    // Create two senses of the same word
    const sense1 = await boot1.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Set',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'تنظیم کردن',
      category: 'word',
      cefrLevel: 'A1',
      usageNoteFa: 'کاربرد عمومی',
      ipa: '/sɛt/',
    });
    const sense2 = await boot1.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'set',
      language: 'en',
      senseIndex: 2,
      partOfSpeech: 'noun',
      persianMeaning: 'مجموعه',
      category: 'word',
      cefrLevel: 'A2',
      usageNoteFa: null,
    });
    expect(sense1.lexicalForm.id).toBe(sense2.lexicalForm.id);

    // Create two decks
    const deckA = await boot1.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته اول',
      description: 'توضیح دسته اول',
    });
    const deckB = await boot1.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته دوم',
      description: 'توضیح دسته دوم',
    });

    // Add same vocabulary item to two decks
    const cardA = await boot1.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deckA.deck.id,
      vocabularyItemId: sense1.item.id,
      primaryOccurrenceId: null,
    });
    await boot1.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deckB.deck.id,
      vocabularyItemId: sense1.item.id,
      primaryOccurrenceId: null,
    });

    // Prevent duplicate active flashcard in same deck
    await expect(
      boot1.flashcardUseCase.createFlashcard({
        workspaceId: wsId,
        deckId: deckA.deck.id,
        vocabularyItemId: sense1.item.id,
        primaryOccurrenceId: null,
      }),
    ).rejects.toMatchObject({code: 'DUPLICATE_ACTIVE_FLASHCARD'});

    // Review deckA candidate and record append-only ReviewLog
    const candidates = await boot1.reviewUseCase.loadReviewCandidates(
      wsId,
      deckA.deck.id,
    );
    expect(candidates).toHaveLength(1);

    const reviewLog = await boot1.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cardA.flashcard.id,
      grade: 'good',
      durationMs: 1800,
    });
    expect(reviewLog.grade).toBe('good');
    expect(reviewLog.beforeSnapshot.state).toBe('new');
    expect(reviewLog.afterSnapshot.state).toBe('learning');
    const persistedScheduling =
      await boot1.flashcardRepository.getSchedulingState(cardA.flashcard.id);
    expect(persistedScheduling).not.toBeNull();
    expect(persistedScheduling?.algorithm).toBe('fsrs-6');
    expect(persistedScheduling?.snapshot).toEqual(reviewLog.afterSnapshot);

    // Simulated reload with new container against same IndexedDB
    const boot2 = createApplicationContainer({indexedDbFactory: sharedFactory});
    const reloadedHydration = await boot2.guestSessionUseCase.hydrateSession();
    expect(reloadedHydration.status).toBe('ready');
    expect(reloadedHydration.session.workspace?.id).toBe(wsId);

    const reloadedVocab =
      await boot2.vocabularyUseCase.listWorkspaceVocabulary(wsId);
    expect(reloadedVocab).toHaveLength(2);

    const reloadedDecks = await boot2.deckUseCase.listWorkspaceDecks(wsId);
    expect(reloadedDecks.map((d) => d.activeFlashcardCount)).toEqual([1, 1]);

    const reloadedLogs = await boot2.flashcardRepository.listReviewLogs(
      cardA.flashcard.id,
    );
    expect(reloadedLogs).toHaveLength(1);
    expect(reloadedLogs[0].id).toBe(reviewLog.id);

    // Update VocabularyItem and Deck cleanly
    const updatedVocab = await boot2.vocabularyUseCase.updateVocabularyItem({
      workspaceId: wsId,
      vocabularyItemId: sense1.item.id,
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'تنظیم یا چیدن',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: 'به‌روزرسانی‌شده',
      ipa: '/sɛt/',
    });
    expect(updatedVocab.item.persianMeaning).toBe('تنظیم یا چیدن');

    const updatedDeck = await boot2.deckUseCase.updateDeck({
      workspaceId: wsId,
      deckId: deckB.deck.id,
      title: 'دسته دوم ویرایش‌شده',
      description: 'شرح جدید',
    });
    expect(updatedDeck.title).toBe('دسته دوم ویرایش‌شده');

    // Archive cardA -> ReviewLog preserved, replacement active card allowed in deckA
    await boot2.flashcardUseCase.archiveFlashcard({
      workspaceId: wsId,
      flashcardId: cardA.flashcard.id,
    });
    const replacementCard = await boot2.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deckA.deck.id,
      vocabularyItemId: sense1.item.id,
      primaryOccurrenceId: null,
    });
    expect(replacementCard.flashcard.id).not.toBe(cardA.flashcard.id);
    expect(
      await boot2.flashcardRepository.listReviewLogs(cardA.flashcard.id),
    ).toHaveLength(1);

    // Non-destructive Vocabulary & Deck archiving preserves underlying cards & review logs
    await boot2.vocabularyUseCase.archiveVocabularyItem({
      workspaceId: wsId,
      vocabularyItemId: sense2.item.id,
    });
    await boot2.deckUseCase.archiveDeck({
      workspaceId: wsId,
      deckId: deckB.deck.id,
    });
    expect(
      (await boot2.flashcardUseCase.listWorkspaceFlashcards(wsId)).length,
    ).toBe(3);
    expect(
      await boot2.flashcardRepository.listReviewLogs(cardA.flashcard.id),
    ).toHaveLength(1);

    // JSON Backup & Migration Readiness compatibility check
    const exported = await boot2.localBackupUseCase.exportBackup();
    const preview = await boot2.localBackupUseCase.previewImport(exported.json);
    expect(preview.isValid).toBe(true);

    const readiness =
      await boot2.localBackupUseCase.inspectGuestMigrationReadiness(wsId);
    expect(readiness.isEligibleForFutureMigration).toBe(true);

    // Schema v3 check
    const verifyClient = new IndexedDbClient({
      indexedDbFactory: sharedFactory,
    });
    const db = await verifyClient.open();
    expect(db.name).toBe(LEXIFLOW_DB_NAME);
    expect(db.version).toBe(SCHEMA_VERSION);
    expect(Array.from(db.objectStoreNames).sort()).toEqual(
      V3_OBJECT_STORES.map((s) => s.name).sort(),
    );
    verifyClient.close();
  });

  it('enforces strict workspace isolation and maps storage unavailability cleanly', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});

    const guest1 =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const ws1 = guest1.workspace!;

    const ws2: Workspace = {
      id: 'ws-isolated-2',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای دوم',
      createdAtIso: '2026-12-04T09:00:00.000Z',
      updatedAtIso: '2026-12-04T09:00:00.000Z',
    };
    await container.workspaceRepository.saveWorkspace(ws2);

    // While ws1 is active, ws2 operations are rejected
    await expect(
      container.vocabularyUseCase.listWorkspaceVocabulary(ws2.id),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});
    await expect(
      container.deckUseCase.createDeck({
        workspaceId: ws2.id,
        title: 'غيرمجاز',
        description: '',
      }),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});

    // Create item in ws1, then switch active workspace to ws2 and verify ws1 records are invisible
    const ws1Deck = await container.deckUseCase.createDeck({
      workspaceId: ws1.id,
      title: 'دسته فضای یک',
      description: '',
    });

    await container.guestSessionUseCase.selectActiveWorkspace(
      guest1.profile!.id,
      ws2.id,
    );

    expect(
      await container.deckUseCase.listWorkspaceDecks(ws2.id),
    ).toHaveLength(0);
    await expect(
      container.deckUseCase.getDeckDetails(ws2.id, ws1Deck.deck.id),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});

    // Unavailable IndexedDB maps cleanly
    const unavailable = createApplicationContainer({indexedDbFactory: null});
    await expect(
      unavailable.vocabularyUseCase.listWorkspaceVocabulary(ws1.id),
    ).rejects.toMatchObject({
      code: 'STORAGE_ERROR',
      storageCode: 'STORAGE_UNAVAILABLE',
    });
  });
});
