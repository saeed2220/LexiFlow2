import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  prepareLexicalForm,
  type Deck,
  type Flashcard,
  type FsrsSchedulingSnapshot,
  type LexicalForm,
  type ReviewLog,
  type SchedulingState,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbUnitOfWork,
  StorageError,
} from '../../src/infrastructure/database';
import {IndexedDbReviewLogRepository} from '../../src/infrastructure/repositories/IndexedDbReviewLogRepository';

const baseSnapshot: FsrsSchedulingSnapshot = {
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

function createTestWorkspace(
  id: string,
  name = `Workspace ${id}`,
): Workspace {
  return {
    id,
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name,
    createdAtIso: '2026-12-04T09:00:00.000Z',
    updatedAtIso: '2026-12-04T09:00:00.000Z',
  };
}

async function seedTwoWorkspaces(factory: IDBFactory) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const ws1 = await container.workspaceRepository.saveWorkspace(
    createTestWorkspace('ws-1'),
  );
  const ws2 = await container.workspaceRepository.saveWorkspace(
    createTestWorkspace('ws-2'),
  );
  return {container, ws1, ws2};
}

describe('Stage 2.4: IndexedDB Learning Data Repositories', () => {
  describe('LexicalForm repository', () => {
    it('creates, normalizes, retrieves, updates, and enforces normalized-form uniqueness', async () => {
      const factory = new FakeIDBFactory();
      const {container} = await seedTwoWorkspaces(factory);

      const prepared = prepareLexicalForm('  Break   Through  ', 'en');
      const form: LexicalForm = {
        id: container.idGenerator.nextId(),
        writtenForm: prepared.writtenForm,
        normalizedForm: prepared.normalizedForm,
        language: 'en',
        ipa: '/breɪk θruː/',
        createdAtIso: '2026-12-04T09:05:00.000Z',
      };

      const saved = await container.vocabularyRepository.saveLexicalForm(form);
      expect(saved).toEqual(form);

      // Lookup works cleanly via normalized query or unnormalized English equivalent
      const foundExact =
        await container.vocabularyRepository.findLexicalFormByNormalized(
          'break through',
        );
      const foundVariant =
        await container.vocabularyRepository.findLexicalFormByNormalized(
          '  BREAK   THROUGH ',
        );
      expect(foundExact).toEqual(saved);
      expect(foundVariant).toEqual(saved);

      // Idempotent update via same ID preserves createdAtIso
      const updated = await container.vocabularyRepository.saveLexicalForm({
        ...saved,
        ipa: '/ˈbreɪk θruː/',
        createdAtIso: '2026-12-04T12:00:00.000Z',
      });
      expect(updated.ipa).toBe('/ˈbreɪk θruː/');
      expect(updated.createdAtIso).toBe(form.createdAtIso);

      // Different ID with duplicate normalized form must be rejected
      await expect(
        container.vocabularyRepository.saveLexicalForm({
          id: container.idGenerator.nextId(),
          writtenForm: 'break through',
          normalizedForm: 'break through',
          language: 'en',
          ipa: null,
          createdAtIso: '2026-12-04T09:10:00.000Z',
        }),
      ).rejects.toMatchObject({
        name: 'StorageError',
        code: 'CONSTRAINT_VIOLATION',
      });

      // Invalid normalization consistency must be rejected
      await expect(
        container.vocabularyRepository.saveLexicalForm({
          id: container.idGenerator.nextId(),
          writtenForm: 'Run Away',
          normalizedForm: 'Run Away',
          language: 'en',
          ipa: null,
          createdAtIso: '2026-12-04T09:11:00.000Z',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    });

    it('rejects malformed stored LexicalForm records on read', async () => {
      const factory = new FakeIDBFactory();
      const {container} = await seedTwoWorkspaces(factory);

      await (
        container.unitOfWork as IndexedDbUnitOfWork
      ).executeWithContext(['lexicalForms'], 'readwrite', async (ctx) => {
        await ctx.put('lexicalForms', {
          id: 'corrupt-lf',
          writtenForm: 'Test',
          normalizedForm: 'test',
          language: 'en',
          ipa: null,
          createdAtIso: 'not-an-iso-date',
        });
      });

      await expect(
        container.vocabularyRepository.findLexicalFormByNormalized('test'),
      ).rejects.toMatchObject({
        name: 'StorageError',
        code: 'CORRUPT_RECORD',
      });
    });
  });

  describe('VocabularyItem and VocabularyOccurrence repositories', () => {
    it('stores distinct semantic senses separately and enforces unique (workspaceId, lexicalFormId, senseIndex)', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1, ws2} = await seedTwoWorkspaces(factory);

      const lexicalForm = await container.vocabularyRepository.saveLexicalForm({
        id: 'lf-run',
        writtenForm: 'run',
        normalizedForm: 'run',
        language: 'en',
        ipa: '/rʌn/',
        createdAtIso: '2026-12-04T09:00:00.000Z',
      });

      const sense1: VocabularyItem = {
        id: 'vocab-run-1',
        workspaceId: ws1.id,
        lexicalFormId: lexicalForm.id,
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'دویدن',
        category: 'word',
        cefrLevel: 'A1',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:01:00.000Z',
        updatedAtIso: '2026-12-04T09:01:00.000Z',
      };

      const sense2: VocabularyItem = {
        id: 'vocab-run-2',
        workspaceId: ws1.id,
        lexicalFormId: lexicalForm.id,
        senseIndex: 2,
        partOfSpeech: 'verb',
        persianMeaning: 'اجرا یا مدیریت کردن',
        category: 'word',
        cefrLevel: 'B1',
        usageNoteFa: 'در بافت کسب‌وکار',
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:02:00.000Z',
        updatedAtIso: '2026-12-04T09:02:00.000Z',
      };

      await container.vocabularyRepository.saveVocabularyItem(sense1);
      await container.vocabularyRepository.saveVocabularyItem(sense2);

      const allWs1 = await container.vocabularyRepository.listByWorkspace(ws1.id);
      expect(allWs1).toHaveLength(2);
      expect(
        await container.vocabularyRepository.findByWorkspaceAndLexicalSense(
          ws1.id,
          lexicalForm.id,
          2,
        ),
      ).toEqual(sense2);

      // Duplicate (workspaceId, lexicalFormId, senseIndex) with new ID fails
      await expect(
        container.vocabularyRepository.saveVocabularyItem({
          ...sense1,
          id: 'vocab-run-dup',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Same senseIndex in a different workspace is allowed and isolated
      const ws2Sense1 =
        await container.vocabularyRepository.saveVocabularyItem({
          ...sense1,
          id: 'vocab-run-ws2-1',
          workspaceId: ws2.id,
        });
      expect(
        await container.vocabularyRepository.listByWorkspace(ws2.id),
      ).toEqual([ws2Sense1]);

      // Missing LexicalForm or missing Workspace fails
      await expect(
        container.vocabularyRepository.saveVocabularyItem({
          ...sense1,
          id: 'vocab-missing-lf',
          lexicalFormId: 'missing-lf',
          senseIndex: 3,
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      await expect(
        container.vocabularyRepository.saveVocabularyItem({
          ...sense1,
          id: 'vocab-missing-ws',
          workspaceId: 'missing-ws',
          senseIndex: 3,
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Cross-workspace archive returns null and leaves item active
      expect(
        await container.vocabularyRepository.archiveVocabularyItem(
          ws2.id,
          sense1.id,
          '2026-12-04T10:00:00.000Z',
        ),
      ).toBeNull();
      expect((await container.vocabularyRepository.findById(sense1.id))?.archive.isArchived).toBe(false);

      // Valid archive within owning workspace preserves item and hides from active list
      const archived =
        await container.vocabularyRepository.archiveVocabularyItem(
          ws1.id,
          sense1.id,
          '2026-12-04T10:00:00.000Z',
        );
      expect(archived?.archive.isArchived).toBe(true);
      const activeWs1 =
        await container.vocabularyRepository.listActiveByWorkspace(ws1.id);
      expect(activeWs1).toEqual([sense2]);
    });

    it('creates, retrieves, and validates VocabularyOccurrences against VocabularyItem and workspace', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1, ws2} = await seedTwoWorkspaces(factory);

      await container.vocabularyRepository.saveLexicalForm({
        id: 'lf-pivot',
        writtenForm: 'pivot',
        normalizedForm: 'pivot',
        language: 'en',
        ipa: null,
        createdAtIso: '2026-12-04T09:00:00.000Z',
      });
      const vocab = await container.vocabularyRepository.saveVocabularyItem({
        id: 'vocab-pivot-1',
        workspaceId: ws1.id,
        lexicalFormId: 'lf-pivot',
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'تغییر مسیر دادن',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:01:00.000Z',
        updatedAtIso: '2026-12-04T09:01:00.000Z',
      });

      await container.mediaSourceRepository.saveMediaSource({
        id: 'ms-1',
        workspaceId: ws1.id,
        title: 'Pivot Talk',
        kind: 'pasted-transcript',
        sourceUrl: null,
        localFileName: null,
        onlineMetadata: null,
        localMetadata: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:02:00.000Z',
        updatedAtIso: '2026-12-04T09:02:00.000Z',
      });
      await container.transcriptRepository.createTranscriptVersion(
        {
          id: 'tr-1',
          workspaceId: ws1.id,
          mediaSourceId: 'ms-1',
          language: 'en',
          format: 'plain',
          origin: 'pasted-text',
          versionNumber: 1,
          parentTranscriptId: null,
          isActiveVersion: true,
          contentHash: 'hash-pivot-1',
          segmentCount: 1,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-04T09:03:00.000Z',
          updatedAtIso: '2026-12-04T09:03:00.000Z',
        },
        [
          {
            id: 'seg-2',
            workspaceId: ws1.id,
            transcriptId: 'tr-1',
            segmentIndex: 0,
            startMs: 1000,
            endMs: 3500,
            speaker: null,
            text: 'We had to pivot quickly.',
          },
        ],
      );

      const occurrence: VocabularyOccurrence = {
        id: 'occ-1',
        workspaceId: ws1.id,
        vocabularyItemId: vocab.id,
        transcriptId: 'tr-1',
        transcriptSegmentId: 'seg-2',
        startOffset: 10,
        endOffset: 15,
        contextSnippetEn: 'We had to pivot quickly.',
        contextTranslationFa: 'مجبور شدیم سریع تغییر مسیر دهیم.',
        createdAtIso: '2026-12-04T09:05:00.000Z',
      };

      const saved =
        await container.vocabularyRepository.saveOccurrence(occurrence);
      expect(saved).toEqual(occurrence);

      const list =
        await container.vocabularyRepository.listOccurrencesByVocabularyItem(
          vocab.id,
        );
      expect(list).toEqual([occurrence]);

      // Rejects missing VocabularyItem reference
      await expect(
        container.vocabularyRepository.saveOccurrence({
          ...occurrence,
          id: 'occ-bad-vocab',
          vocabularyItemId: 'missing-vocab',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Rejects cross-workspace VocabularyItem reference
      await expect(
        container.vocabularyRepository.saveOccurrence({
          ...occurrence,
          id: 'occ-cross-ws',
          workspaceId: ws2.id,
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Rejects invalid offset bounds
      await expect(
        container.vocabularyRepository.saveOccurrence({
          ...occurrence,
          id: 'occ-bad-offset',
          startOffset: 20,
          endOffset: 5,
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    });
  });

  describe('Deck repository', () => {
    it('creates, updates, archives, enforces workspace isolation, and rejects invalid ownership changes', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1, ws2} = await seedTwoWorkspaces(factory);

      const deck1: Deck = {
        id: 'deck-1',
        workspaceId: ws1.id,
        title: 'Core Verbs',
        description: 'Essential action verbs',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:00:00.000Z',
        updatedAtIso: '2026-12-04T09:00:00.000Z',
      };

      const saved = await container.deckRepository.saveDeck(deck1);
      expect(saved).toEqual(deck1);
      expect(await container.deckRepository.findById(deck1.id)).toEqual(deck1);
      expect(
        await container.deckRepository.findByWorkspaceAndId(ws1.id, deck1.id),
      ).toEqual(deck1);

      // Workspace isolation: ws2 cannot find or list ws1's deck
      expect(
        await container.deckRepository.findByWorkspaceAndId(ws2.id, deck1.id),
      ).toBeNull();
      expect(await container.deckRepository.listByWorkspace(ws2.id)).toEqual(
        [],
      );

      // Valid update preserves createdAtIso
      const updated = await container.deckRepository.saveDeck({
        ...deck1,
        title: 'Core Verbs Updated',
        createdAtIso: '2026-12-04T12:00:00.000Z',
        updatedAtIso: '2026-12-04T09:30:00.000Z',
      });
      expect(updated.title).toBe('Core Verbs Updated');
      expect(updated.createdAtIso).toBe(deck1.createdAtIso);

      // Reject moving deck to another workspace or missing workspace
      await expect(
        container.deckRepository.saveDeck({
          ...deck1,
          workspaceId: ws2.id,
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
      await expect(
        container.deckRepository.saveDeck({
          ...deck1,
          id: 'deck-no-ws',
          workspaceId: 'missing-ws',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Archive attempt from wrong workspace returns null and leaves deck active
      expect(
        await container.deckRepository.archiveDeck(
          ws2.id,
          deck1.id,
          '2026-12-04T10:00:00.000Z',
        ),
      ).toBeNull();
      expect(
        (await container.deckRepository.findById(deck1.id))?.archive.isArchived,
      ).toBe(false);

      // Archive within owning workspace succeeds
      const archived = await container.deckRepository.archiveDeck(
        ws1.id,
        deck1.id,
        '2026-12-04T10:00:00.000Z',
      );
      expect(archived?.archive.isArchived).toBe(true);
      expect(
        await container.deckRepository.listActiveByWorkspace(ws1.id),
      ).toEqual([]);
      expect(
        await container.deckRepository.listByWorkspace(ws1.id),
      ).toHaveLength(1);
    });
  });

  describe('Flashcard, SchedulingState, and append-only ReviewLog repositories', () => {
    async function seedStudyFixtures(factory: IDBFactory) {
      const {container, ws1, ws2} = await seedTwoWorkspaces(factory);

      await container.vocabularyRepository.saveLexicalForm({
        id: 'lf-adapt',
        writtenForm: 'adapt',
        normalizedForm: 'adapt',
        language: 'en',
        ipa: '/əˈdæpt/',
        createdAtIso: '2026-12-04T09:00:00.000Z',
      });

      const vocab1 = await container.vocabularyRepository.saveVocabularyItem({
        id: 'vocab-adapt-1',
        workspaceId: ws1.id,
        lexicalFormId: 'lf-adapt',
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'سازگار شدن',
        category: 'word',
        cefrLevel: 'B1',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:01:00.000Z',
        updatedAtIso: '2026-12-04T09:01:00.000Z',
      });

      const deckA = await container.deckRepository.saveDeck({
        id: 'deck-a',
        workspaceId: ws1.id,
        title: 'Deck A',
        description: 'First deck',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:02:00.000Z',
        updatedAtIso: '2026-12-04T09:02:00.000Z',
      });

      const deckB = await container.deckRepository.saveDeck({
        id: 'deck-b',
        workspaceId: ws1.id,
        title: 'Deck B',
        description: 'Second deck',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:03:00.000Z',
        updatedAtIso: '2026-12-04T09:03:00.000Z',
      });

      const deckWs2 = await container.deckRepository.saveDeck({
        id: 'deck-ws2',
        workspaceId: ws2.id,
        title: 'Other Workspace Deck',
        description: 'Isolated deck',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:04:00.000Z',
        updatedAtIso: '2026-12-04T09:04:00.000Z',
      });

      return {container, ws1, ws2, vocab1, deckA, deckB, deckWs2};
    }

    it('supports same VocabularyItem in multiple Decks, prevents duplicate active Flashcards, and allows replacement after archiving', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1, ws2, vocab1, deckA, deckB, deckWs2} =
        await seedStudyFixtures(factory);

      const cardA: Flashcard = {
        id: 'card-a-1',
        workspaceId: ws1.id,
        deckId: deckA.id,
        vocabularyItemId: vocab1.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:10:00.000Z',
        updatedAtIso: '2026-12-04T09:10:00.000Z',
      };
      const cardB: Flashcard = {
        ...cardA,
        id: 'card-b-1',
        deckId: deckB.id,
      };

      await container.flashcardRepository.saveFlashcard(cardA);
      await container.flashcardRepository.saveFlashcard(cardB);

      expect(
        await container.flashcardRepository.findActiveByVocabularyAndDeck(
          vocab1.id,
          deckA.id,
        ),
      ).toEqual(cardA);
      expect(
        await container.flashcardRepository.findActiveByVocabularyAndDeck(
          vocab1.id,
          deckB.id,
        ),
      ).toEqual(cardB);

      // Idempotent save with same ID succeeds
      await expect(
        container.flashcardRepository.saveFlashcard({
          ...cardA,
          updatedAtIso: '2026-12-04T09:11:00.000Z',
        }),
      ).resolves.toMatchObject({id: cardA.id});

      // Second active flashcard with different ID for same (vocab, deck) fails
      await expect(
        container.flashcardRepository.saveFlashcard({
          ...cardA,
          id: 'card-a-dup',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Invalid Deck, VocabularyItem, or cross-workspace reference fails
      await expect(
        container.flashcardRepository.saveFlashcard({
          ...cardA,
          id: 'card-missing-deck',
          deckId: 'missing-deck',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
      await expect(
        container.flashcardRepository.saveFlashcard({
          ...cardA,
          id: 'card-cross-deck',
          deckId: deckWs2.id,
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
      await expect(
        container.flashcardRepository.saveFlashcard({
          ...cardA,
          id: 'card-missing-occ',
          deckId: deckA.id,
          primaryOccurrenceId: 'missing-occ',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Workspace isolation on findByWorkspaceAndId
      expect(
        await container.flashcardRepository.findByWorkspaceAndId(
          ws2.id,
          cardA.id,
        ),
      ).toBeNull();

      // Archiving cardA removes it from active list and allows creating a new active card in deckA
      const archived = await container.flashcardRepository.archiveFlashcard(
        ws1.id,
        cardA.id,
        '2026-12-04T10:00:00.000Z',
      );
      expect(archived?.archive.isArchived).toBe(true);
      expect(
        await container.flashcardRepository.listActiveByDeck(ws1.id, deckA.id),
      ).toEqual([]);

      const replacementCardA: Flashcard = {
        ...cardA,
        id: 'card-a-2',
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T10:05:00.000Z',
        updatedAtIso: '2026-12-04T10:05:00.000Z',
      };
      await container.flashcardRepository.saveFlashcard(replacementCardA);

      expect(
        await container.flashcardRepository.listByDeck(deckA.id),
      ).toHaveLength(2);
      expect(
        await container.flashcardRepository.findActiveByVocabularyAndDeck(
          vocab1.id,
          deckA.id,
        ),
      ).toEqual(replacementCardA);
    });

    it('persists SchedulingState with 1:1 unique Flashcard constraint and rejects invalid references', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1, ws2, vocab1, deckA} =
        await seedStudyFixtures(factory);

      const card = await container.flashcardRepository.saveFlashcard({
        id: 'card-sched-1',
        workspaceId: ws1.id,
        deckId: deckA.id,
        vocabularyItemId: vocab1.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:10:00.000Z',
        updatedAtIso: '2026-12-04T09:10:00.000Z',
      });

      const state1: SchedulingState = {
        id: 'sched-1',
        workspaceId: ws1.id,
        flashcardId: card.id,
        algorithm: 'fsrs-6',
        schedulingEpoch: 0,
        snapshot: baseSnapshot,
        updatedAtIso: '2026-12-04T09:10:00.000Z',
      };

      await container.flashcardRepository.saveSchedulingState(state1);
      expect(
        await container.flashcardRepository.getSchedulingState(card.id),
      ).toEqual(state1);

      // Update with same ID succeeds
      const updatedState: SchedulingState = {
        ...state1,
        snapshot: {
          ...baseSnapshot,
          state: 'learning',
          stability: 2.1,
          difficulty: 4.5,
          reps: 1,
          scheduledDays: 1,
          lastReviewAtIso: '2026-12-04T09:15:00.000Z',
          dueAtIso: '2026-12-05T09:15:00.000Z',
        },
        updatedAtIso: '2026-12-04T09:15:00.000Z',
      };
      await container.flashcardRepository.saveSchedulingState(updatedState);
      expect(
        await container.flashcardRepository.getSchedulingState(card.id),
      ).toEqual(updatedState);

      // Second SchedulingState with different ID for same flashcardId must fail
      await expect(
        container.flashcardRepository.saveSchedulingState({
          ...updatedState,
          id: 'sched-duplicate',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Invalid or cross-workspace Flashcard reference must fail
      await expect(
        container.flashcardRepository.saveSchedulingState({
          ...state1,
          id: 'sched-missing-card',
          flashcardId: 'missing-card',
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
      await expect(
        container.flashcardRepository.saveSchedulingState({
          ...state1,
          id: 'sched-wrong-ws',
          workspaceId: ws2.id,
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    });

    it('enforces strictly append-only ReviewLog persistence, chronological retrieval, and history preservation across archiving', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1, ws2, vocab1, deckA} =
        await seedStudyFixtures(factory);

      const card = await container.flashcardRepository.saveFlashcard({
        id: 'card-log-1',
        workspaceId: ws1.id,
        deckId: deckA.id,
        vocabularyItemId: vocab1.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:10:00.000Z',
        updatedAtIso: '2026-12-04T09:10:00.000Z',
      });

      const logLater: ReviewLog = {
        id: 'log-2',
        workspaceId: ws1.id,
        flashcardId: card.id,
        schedulingEpoch: 0,
        grade: 'easy',
        reviewedAtIso: '2026-12-04T11:00:00.000Z',
        durationMs: 1400,
        beforeSnapshot: baseSnapshot,
        afterSnapshot: {...baseSnapshot, reps: 2},
      };
      const logEarlier: ReviewLog = {
        id: 'log-1',
        workspaceId: ws1.id,
        flashcardId: card.id,
        schedulingEpoch: 0,
        grade: 'good',
        reviewedAtIso: '2026-12-04T10:00:00.000Z',
        durationMs: 2100,
        beforeSnapshot: baseSnapshot,
        afterSnapshot: {...baseSnapshot, reps: 1},
      };

      // Append out of chronological order
      await container.flashcardRepository.appendReviewLog(logLater);
      await container.flashcardRepository.appendReviewLog(logEarlier);

      // Retrieval returns chronological ascending order
      const logsByCard =
        await container.flashcardRepository.listReviewLogs(card.id);
      expect(logsByCard.map((l) => l.id)).toEqual(['log-1', 'log-2']);

      const logsByWorkspace =
        await container.flashcardRepository.listReviewLogsByWorkspace(ws1.id);
      expect(logsByWorkspace.map((l) => l.id)).toEqual(['log-1', 'log-2']);
      expect(
        await container.flashcardRepository.listReviewLogsByWorkspace(ws2.id),
      ).toEqual([]);

      // Re-appending existing log ID must reject (append-only, no overwrite)
      await expect(
        container.flashcardRepository.appendReviewLog(logEarlier),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Repository API exposes no mutation/deletion methods
      const flashcardRepo = container.flashcardRepository;
      const reviewLogRepo = new IndexedDbReviewLogRepository(
        container.unitOfWork as IndexedDbUnitOfWork,
      );
      expect('updateReviewLog' in flashcardRepo).toBe(false);
      expect('deleteReviewLog' in flashcardRepo).toBe(false);
      expect('clearReviewLogs' in flashcardRepo).toBe(false);
      expect('put' in reviewLogRepo).toBe(false);
      expect('update' in reviewLogRepo).toBe(false);
      expect('delete' in reviewLogRepo).toBe(false);
      expect('clear' in reviewLogRepo).toBe(false);

      // Transaction-level append-only protection remains active
      const uow = container.unitOfWork as IndexedDbUnitOfWork;
      await expect(
        uow.executeWithContext(['reviewLogs'], 'readwrite', (ctx) =>
          // @ts-expect-error verifying runtime guard against mutable reviewLogs put
          ctx.put('reviewLogs', logEarlier),
        ),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
      await expect(
        uow.executeWithContext(['reviewLogs'], 'readwrite', (ctx) => {
          ctx.store('reviewLogs').delete(logEarlier.id);
        }),
      ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

      // Archiving Flashcard and Deck preserves ReviewLog history
      await container.flashcardRepository.archiveFlashcard(
        ws1.id,
        card.id,
        '2026-12-04T12:00:00.000Z',
      );
      await container.deckRepository.archiveDeck(
        ws1.id,
        deckA.id,
        '2026-12-04T12:01:00.000Z',
      );

      expect(
        (await container.flashcardRepository.listReviewLogs(card.id)).map(
          (l) => l.id,
        ),
      ).toEqual(['log-1', 'log-2']);
    });
  });

  describe('Cross-repository atomicity, concurrency, recovery, and fallback', () => {
    it('rolls back multi-store writes on deliberate transaction failure and recovers cleanly afterward', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1} = await seedTwoWorkspaces(factory);

      await container.vocabularyRepository.saveLexicalForm({
        id: 'lf-atomic',
        writtenForm: 'resilient',
        normalizedForm: 'resilient',
        language: 'en',
        ipa: null,
        createdAtIso: '2026-12-04T09:00:00.000Z',
      });

      const uow = container.unitOfWork as IndexedDbUnitOfWork;
      const originalExecuteWithContext = uow.executeWithContext.bind(uow);
      vi.spyOn(uow, 'executeWithContext').mockImplementationOnce(
        async (scopes, mode, executor) =>
          originalExecuteWithContext(scopes, mode, async (ctx) => {
            const originalPut = ctx.put.bind(ctx);
            vi.spyOn(ctx, 'put').mockImplementationOnce(
              async (storeName, value, key) => {
                await originalPut(storeName, value, key);
                throw new StorageError(
                  'TRANSACTION_ABORTED',
                  'saveVocabularyItem',
                  'Simulated mid-transaction failure after put',
                );
              },
            );
            return executor(ctx);
          }),
      );

      const vocabCandidate: VocabularyItem = {
        id: 'vocab-rollback',
        workspaceId: ws1.id,
        lexicalFormId: 'lf-atomic',
        senseIndex: 1,
        partOfSpeech: 'adjective',
        persianMeaning: 'تاب‌آور',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:10:00.000Z',
        updatedAtIso: '2026-12-04T09:10:00.000Z',
      };

      await expect(
        container.vocabularyRepository.saveVocabularyItem(vocabCandidate),
      ).rejects.toMatchObject({code: 'TRANSACTION_ABORTED'});

      // Rolled back cleanly
      expect(
        await container.vocabularyRepository.findById(vocabCandidate.id),
      ).toBeNull();

      // Subsequent operations recover and succeed cleanly
      const recovered =
        await container.vocabularyRepository.saveVocabularyItem(vocabCandidate);
      expect(recovered).toEqual(vocabCandidate);
    });

    it('serializes concurrent operations safely without losing writes or duplicating records', async () => {
      const factory = new FakeIDBFactory();
      const {container, ws1} = await seedTwoWorkspaces(factory);

      const lf = await container.vocabularyRepository.saveLexicalForm({
        id: 'lf-concurrent',
        writtenForm: 'set',
        normalizedForm: 'set',
        language: 'en',
        ipa: '/set/',
        createdAtIso: '2026-12-04T09:00:00.000Z',
      });

      const items = await Promise.all([
        container.vocabularyRepository.saveVocabularyItem({
          id: 'vocab-set-1',
          workspaceId: ws1.id,
          lexicalFormId: lf.id,
          senseIndex: 1,
          partOfSpeech: 'verb',
          persianMeaning: 'تنظیم کردن',
          category: 'word',
          cefrLevel: 'A1',
          usageNoteFa: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-04T09:01:00.000Z',
          updatedAtIso: '2026-12-04T09:01:00.000Z',
        }),
        container.vocabularyRepository.saveVocabularyItem({
          id: 'vocab-set-2',
          workspaceId: ws1.id,
          lexicalFormId: lf.id,
          senseIndex: 2,
          partOfSpeech: 'noun',
          persianMeaning: 'مجموعه',
          category: 'word',
          cefrLevel: 'A2',
          usageNoteFa: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-04T09:02:00.000Z',
          updatedAtIso: '2026-12-04T09:02:00.000Z',
        }),
        container.deckRepository.saveDeck({
          id: 'deck-concurrent-1',
          workspaceId: ws1.id,
          title: 'Concurrent Deck 1',
          description: '',
          mediaSourceId: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-04T09:03:00.000Z',
          updatedAtIso: '2026-12-04T09:03:00.000Z',
        }),
      ]);

      expect(items).toHaveLength(3);
      expect(
        await container.vocabularyRepository.listByWorkspace(ws1.id),
      ).toHaveLength(2);
      expect(
        await container.deckRepository.listByWorkspace(ws1.id),
      ).toHaveLength(1);
    });

    it('rejects study repository operations cleanly with STORAGE_UNAVAILABLE when IndexedDB is unavailable', async () => {
      const container = createApplicationContainer({indexedDbFactory: null});
      expect(await container.storageService.isAvailable()).toBe(false);

      await expect(
        container.deckRepository.listByWorkspace('ws-1'),
      ).rejects.toMatchObject({
        name: 'StorageError',
        code: 'STORAGE_UNAVAILABLE',
      });
      await expect(
        container.vocabularyRepository.listByWorkspace('ws-1'),
      ).rejects.toMatchObject({code: 'STORAGE_UNAVAILABLE'});
      await expect(
        container.flashcardRepository.listByWorkspace('ws-1'),
      ).rejects.toMatchObject({code: 'STORAGE_UNAVAILABLE'});
    });
  });
});
