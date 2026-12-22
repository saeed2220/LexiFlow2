import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  createInitialFsrsSnapshot,
  type LexicalForm,
  type ReviewLog,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {IndexedDbUnitOfWork} from '../../src/infrastructure/database';

describe('Stage 3.6D.2 Batch Repository Queries & N+1 Elimination (IndexedDB)', () => {
  it('handles empty, duplicate, missing, and corrupt records cleanly in listLexicalFormsByIds using a single readonly transaction', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    await container.guestSessionUseCase.enterOrResumeGuestSession();

    const unitOfWork = container.unitOfWork as IndexedDbUnitOfWork;
    const executeSpy = vi.spyOn(unitOfWork, 'executeWithContext');

    // 1. Empty / whitespace-only IDs must NOT open any transaction
    expect(await container.vocabularyRepository.listLexicalFormsByIds([])).toEqual(
      [],
    );
    expect(
      await container.vocabularyRepository.listLexicalFormsByIds(['   ', '']),
    ).toEqual([]);
    expect(executeSpy).toHaveBeenCalledTimes(0);

    // Save two clean LexicalForms (stored globally, not workspace-owned)
    const lf1: LexicalForm = {
      id: 'lf-1',
      writtenForm: 'Ephemeral',
      normalizedForm: 'ephemeral',
      language: 'en',
      ipa: '/ɪˈfɛmərəl/',
      createdAtIso: '2026-12-08T09:00:00.000Z',
    };
    const lf2: LexicalForm = {
      id: 'lf-2',
      writtenForm: 'Catalyst',
      normalizedForm: 'catalyst',
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-08T09:01:00.000Z',
    };
    await container.vocabularyRepository.saveLexicalForm(lf1);
    await container.vocabularyRepository.saveLexicalForm(lf2);

    // 2. Deduplicates IDs, skips missing IDs, preserves deterministic order in ONE readonly tx
    executeSpy.mockClear();
    const batch = await container.vocabularyRepository.listLexicalFormsByIds([
      'lf-2',
      'missing-lf',
      'lf-1',
      'lf-2',
      '   ',
    ]);
    expect(batch.map((item) => item.id)).toEqual(['lf-2', 'lf-1']);
    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(executeSpy.mock.calls[0][0]).toEqual(['lexicalForms']);
    expect(executeSpy.mock.calls[0][1]).toBe('readonly');

    // 3. Corrupt IndexedDB LexicalForm record throws typed CORRUPT_RECORD
    await unitOfWork.executeWithContext(
      ['lexicalForms'],
      'readwrite',
      async (ctx) => {
        await ctx.put('lexicalForms', {
          id: 'lf-corrupt',
          writtenForm: 'Broken',
          normalizedForm: 'broken',
          language: 'en',
          ipa: null,
          createdAtIso: 'not-a-valid-iso',
        });
      },
    );

    await expect(
      container.vocabularyRepository.listLexicalFormsByIds([
        'lf-1',
        'lf-corrupt',
      ]),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CORRUPT_RECORD',
    });
  });

  it('eliminates per-card IndexedDB transactions in ReviewUseCase and FlashcardUseCase while preserving exact DTOs and targeted ReviewLog replay', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    const session =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const wsId = session.workspace!.id;

    // Seed 3 vocab items and 1 deck
    const deck = await container.deckUseCase.createDeck({
      workspaceId: wsId,
      title: 'دسته تست کارایی',
      description: '',
    });
    const vNew = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Tenacious',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'سرسخت',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
    });
    const vLearning = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Vivid',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'واضح و زنده',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
    });
    const vLegacyNull = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: wsId,
      writtenForm: 'Candor',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'صداقت',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
    });

    const cNew = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vNew.item.id,
      primaryOccurrenceId: null,
    });
    const cLearning = await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vLearning.item.id,
      primaryOccurrenceId: null,
    });

    // Advance cLearning to FSRS-6 'learning' step 1
    await container.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cLearning.flashcard.id,
      grade: 'good',
      durationMs: 800,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    });

    // Seed a legacy Stage 2.7 card with null SchedulingState and 1 Stage 2.7 stub ReviewLog
    const legacyCardId = 'legacy-null-card';
    const stubSnapshot = createInitialFsrsSnapshot('2026-12-01T09:00:00.000Z');
    await container.flashcardRepository.saveFlashcard({
      id: legacyCardId,
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vLegacyNull.item.id,
      primaryOccurrenceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-01T09:00:00.000Z',
      updatedAtIso: '2026-12-01T09:00:00.000Z',
    });
    const stubLog: ReviewLog = {
      id: 'stub-log-1',
      workspaceId: wsId,
      flashcardId: legacyCardId,
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-01T10:00:00.000Z',
      durationMs: 1200,
      beforeSnapshot: stubSnapshot,
      afterSnapshot: stubSnapshot,
    };
    await container.flashcardRepository.appendReviewLog(stubLog);

    // Cold reload container to clear VerifiedLearningStepCache
    const reloaded = createApplicationContainer({indexedDbFactory: factory});
    await reloaded.guestSessionUseCase.hydrateSession();

    const reloadedUow = reloaded.unitOfWork as IndexedDbUnitOfWork;
    const txSpy = vi.spyOn(reloadedUow, 'executeWithContext');
    const findLfSpy = vi.spyOn(
      reloaded.vocabularyRepository,
      'findLexicalFormById',
    );
    const listOccByVocabSpy = vi.spyOn(
      reloaded.vocabularyRepository,
      'listOccurrencesByVocabularyItem',
    );
    const listOccByWsSpy = vi.spyOn(
      reloaded.vocabularyRepository,
      'listOccurrencesByWorkspace',
    );
    const listLogsByWsSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'listReviewLogsByWorkspace',
    );
    const listLogsByCardIdsSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'listReviewLogsByFlashcardIds',
    );
    const countLogsByCardIdsSpy = vi.spyOn(
      reloaded.flashcardRepository,
      'countReviewLogsByFlashcardIds',
    );

    const candidates = await reloaded.reviewUseCase.loadReviewCandidates(
      wsId,
      deck.deck.id,
    );

    expect(candidates).toHaveLength(3);
    const byId = new Map(candidates.map((c) => [c.flashcard.id, c]));
    expect(byId.get(cNew.flashcard.id)?.reviewLogCount).toBe(0);
    expect(byId.get(cLearning.flashcard.id)?.reviewLogCount).toBe(1);
    expect(byId.get(legacyCardId)?.reviewLogCount).toBe(1);
    expect(byId.get(legacyCardId)?.schedulingState).toBeNull();

    // Verify zero per-card LexicalForm reads, zero occurrences reads, zero workspace-wide ReviewLog scans
    expect(findLfSpy).toHaveBeenCalledTimes(0);
    expect(listOccByVocabSpy).toHaveBeenCalledTimes(0);
    expect(listOccByWsSpy).toHaveBeenCalledTimes(0);
    expect(listLogsByWsSpy).toHaveBeenCalledTimes(0);

    // Targeted ReviewLog loading strictly for uncached learning + legacy null card
    expect(listLogsByCardIdsSpy).toHaveBeenCalledTimes(1);
    const calledTargetIds = listLogsByCardIdsSpy.mock.calls[0][1];
    expect([...calledTargetIds].sort()).toEqual(
      [cLearning.flashcard.id, legacyCardId].sort(),
    );
    expect(countLogsByCardIdsSpy).toHaveBeenCalledTimes(1);
    expect(countLogsByCardIdsSpy).toHaveBeenCalledWith(wsId, [
      cNew.flashcard.id,
    ]);

    // Verify exact IndexedDB transaction scopes (1 lexicalForms tx, 0 vocabularyOccurrences tx)
    const scopes = txSpy.mock.calls.map((call) => call[0].join(','));
    expect(scopes.filter((s) => s === 'lexicalForms')).toHaveLength(1);
    expect(scopes.filter((s) => s === 'vocabularyOccurrences')).toHaveLength(0);

    // Verify VerifiedLearningStepCache populated accurately -> Learning step 1 -> Hard keeps step 1 -> Good graduates to 2d
    expect(
      reloaded.learningStepCache.getVerifiedLearningStep(
        cLearning.flashcard.id,
        '2026-12-08T10:00:00.000Z',
        0,
      ),
    ).toBe(1);
    await reloaded.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cLearning.flashcard.id,
      grade: 'hard',
      durationMs: 500,
      reviewedAtIso: '2026-12-08T10:10:00.000Z',
    });
    const graduated = await reloaded.reviewUseCase.recordReviewResult({
      workspaceId: wsId,
      flashcardId: cLearning.flashcard.id,
      grade: 'good',
      durationMs: 500,
      reviewedAtIso: '2026-12-08T10:20:00.000Z',
    });
    expect(graduated.afterSnapshot.state).toBe('review');
    expect(graduated.afterSnapshot.scheduledDays).toBe(2);

    // Import real Schema v2 transcript and attach a valid segment-backed occurrence
    const imported = await reloaded.transcriptImportUseCase.importTranscript({
      workspaceId: wsId,
      target: {
        mode: 'create-new',
        kind: 'pasted-transcript',
        title: 'Batch Test Transcript',
      },
      transcriptInput: {
        kind: 'text',
        text: 'Tenacious pursuit of mastery.',
        format: 'plain',
        language: 'en',
      },
      origin: 'pasted-text',
    });
    const attached =
      await reloaded.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: wsId,
        vocabularyItemId: vNew.item.id,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: imported.segments[0].id,
        startOffset: 0,
        endOffset: 'Tenacious'.length,
        selectedText: 'Tenacious',
        contextSnippetEn: 'Tenacious pursuit of mastery.',
        contextTranslationFa: null,
      });
    await reloaded.flashcardUseCase.updateFlashcard({
      workspaceId: wsId,
      flashcardId: cNew.flashcard.id,
      primaryOccurrenceId: attached.occurrence.id,
    });

    vi.clearAllMocks();
    const withOccurrenceCandidates =
      await reloaded.reviewUseCase.loadReviewCandidates(wsId, deck.deck.id);
    const updatedNew = withOccurrenceCandidates.find(
      (c) => c.flashcard.id === cNew.flashcard.id,
    );
    expect(updatedNew?.primaryOccurrence?.id).toBe(attached.occurrence.id);
    expect(listOccByVocabSpy).toHaveBeenCalledTimes(0);
    expect(listOccByWsSpy).toHaveBeenCalledTimes(1);
    expect(listLogsByWsSpy).toHaveBeenCalledTimes(0);

    // Now cLearning is 'review', only legacyCardId has null state -> listLogsByCardIds only loads legacyCardId
    expect(listLogsByCardIdsSpy).toHaveBeenCalledTimes(1);
    expect(listLogsByCardIdsSpy).toHaveBeenCalledWith(wsId, [legacyCardId]);

    // FlashcardUseCase.listWorkspaceFlashcards also batches LexicalForms & occurrences
    vi.clearAllMocks();
    const details = await reloaded.flashcardUseCase.listWorkspaceFlashcards(
      wsId,
      {deckId: deck.deck.id},
    );
    expect(details).toHaveLength(3);
    expect(findLfSpy).toHaveBeenCalledTimes(0);
    expect(listOccByVocabSpy).toHaveBeenCalledTimes(0);
    expect(listOccByWsSpy).toHaveBeenCalledTimes(1);
  });

  it('enforces cross-workspace isolation on targeted ReviewLog queries and occurrence lookup', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    const session1 =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const ws1Id = session1.workspace!.id;

    // Seed card in workspace 1
    const deck1 = await container.deckUseCase.createDeck({
      workspaceId: ws1Id,
      title: 'دسته اول',
      description: '',
    });
    const vocab1 = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId: ws1Id,
      writtenForm: 'Pragmatic',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'عمل‌گرا',
      category: 'word',
      cefrLevel: 'C1',
      usageNoteFa: null,
    });
    const card1 = await container.flashcardUseCase.createFlashcard({
      workspaceId: ws1Id,
      deckId: deck1.deck.id,
      vocabularyItemId: vocab1.item.id,
      primaryOccurrenceId: null,
    });
    await container.reviewUseCase.recordReviewResult({
      workspaceId: ws1Id,
      flashcardId: card1.flashcard.id,
      grade: 'easy',
      durationMs: 500,
      reviewedAtIso: '2026-12-08T10:00:00.000Z',
    });

    // Seed foreign workspace + occurrence + corrupt cross-workspace card reference directly in IndexedDB
    const ws2Id = 'ws-foreign-2';
    const unitOfWork = container.unitOfWork as IndexedDbUnitOfWork;
    await unitOfWork.executeWithContext(
      ['workspaces', 'vocabularyOccurrences', 'flashcards'],
      'readwrite',
      async (ctx) => {
        await ctx.put('workspaces', {
          id: ws2Id,
          ownerUserId: null,
          ownershipMode: 'guest-local',
          name: 'فضای کار بیگانه',
          createdAtIso: '2026-12-08T09:00:00.000Z',
          updatedAtIso: '2026-12-08T09:00:00.000Z',
        });
        await ctx.put('vocabularyOccurrences', {
          id: 'occ-foreign',
          workspaceId: ws2Id,
          vocabularyItemId: vocab1.item.id,
          transcriptId: 'tr-f',
          transcriptSegmentId: 'seg-f',
          startOffset: 0,
          endOffset: 9,
          contextSnippetEn: 'Foreign leak snippet',
          contextTranslationFa: null,
          createdAtIso: '2026-12-08T09:00:00.000Z',
        });
        await ctx.put('flashcards', {
          ...card1.flashcard,
          primaryOccurrenceId: 'occ-foreign',
        });
      },
    );

    // Direct targeted ReviewLog queries with foreign workspaceId must return empty / omit foreign counts
    const foreignLogs =
      await container.flashcardRepository.listReviewLogsByFlashcardIds(ws2Id, [
        card1.flashcard.id,
      ]);
    expect(foreignLogs).toEqual([]);

    const foreignCounts =
      await container.flashcardRepository.countReviewLogsByFlashcardIds(
        ws2Id,
        [card1.flashcard.id],
      );
    expect(foreignCounts).toEqual({});

    const validCounts =
      await container.flashcardRepository.countReviewLogsByFlashcardIds(ws1Id, [
        card1.flashcard.id,
        'missing-card',
      ]);
    expect(validCounts).toEqual({[card1.flashcard.id]: 1});

    // ReviewUseCase never leaks foreign workspace occurrence even via corrupt card.primaryOccurrenceId
    const candidates = await container.reviewUseCase.loadReviewCandidates(ws1Id);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].primaryOccurrence).toBeNull();
    expect(candidates[0].reviewLogCount).toBe(1);
  });
});
