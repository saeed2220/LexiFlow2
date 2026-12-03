import {describe, expect, it} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  isFlashcardActive,
  type Deck,
  type Flashcard,
  type FsrsSchedulingSnapshot,
  type LexicalForm,
  type ReviewLog,
  type SchedulingState,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../src/domain';

const baseSnapshot: FsrsSchedulingSnapshot = {
  state: 'new',
  stability: 0,
  difficulty: 0,
  elapsedDays: 0,
  scheduledDays: 0,
  reps: 0,
  lapses: 0,
  dueAtIso: '2026-12-03T12:00:00.000Z',
  lastReviewAtIso: null,
};

describe('Domain Model Invariants', () => {
  it('VocabularyItem is independent of Deck membership and FSRS scheduling state', () => {
    const lexicalForm: LexicalForm = {
      id: 'lf-run',
      writtenForm: 'run',
      normalizedForm: 'run',
      language: 'en',
      ipa: '/rʌn/',
      createdAtIso: '2026-12-03T10:00:00.000Z',
    };

    const senseOne: VocabularyItem = {
      id: 'vocab-run-1',
      workspaceId: 'ws-1',
      lexicalFormId: lexicalForm.id,
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'دویدن',
      category: 'word',
      cefrLevel: 'A1',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    const senseTwo: VocabularyItem = {
      id: 'vocab-run-2',
      workspaceId: 'ws-1',
      lexicalFormId: lexicalForm.id,
      senseIndex: 2,
      partOfSpeech: 'verb',
      persianMeaning: 'اداره کردن / اجرا کردن',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: 'در بافت کسب‌وکار یا نرم‌افزار',
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:01:00.000Z',
      updatedAtIso: '2026-12-03T10:01:00.000Z',
    };

    expect('deckId' in senseOne).toBe(false);
    expect('fsrs' in senseOne).toBe(false);
    expect(senseOne.lexicalFormId).toBe(senseTwo.lexicalFormId);
    expect(senseOne.senseIndex).not.toBe(senseTwo.senseIndex);
  });

  it('Flashcard connects a VocabularyItem to a Deck separately from semantic meaning', () => {
    const deck: Deck = {
      id: 'deck-1',
      workspaceId: 'ws-1',
      title: 'Daily Idioms',
      description: 'Core expressions',
      mediaSourceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    const occurrence: VocabularyOccurrence = {
      id: 'occ-1',
      workspaceId: 'ws-1',
      vocabularyItemId: 'vocab-run-2',
      transcriptId: 'tr-1',
      transcriptSegmentId: 'seg-3',
      startOffset: 12,
      endOffset: 15,
      contextSnippetEn: 'We need to run the experiment carefully.',
      contextTranslationFa: 'باید آزمایش را با دقت اجرا کنیم.',
      createdAtIso: '2026-12-03T10:05:00.000Z',
    };

    const card: Flashcard = {
      id: 'card-1',
      workspaceId: 'ws-1',
      deckId: deck.id,
      vocabularyItemId: 'vocab-run-2',
      primaryOccurrenceId: occurrence.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:06:00.000Z',
      updatedAtIso: '2026-12-03T10:06:00.000Z',
    };

    expect(card.deckId).toBe(deck.id);
    expect(card.vocabularyItemId).toBe('vocab-run-2');
    expect('status' in card).toBe(false);
    expect('reviewLogs' in card).toBe(false);
    expect('schedulingState' in card).toBe(false);
  });

  it('Flashcard archive state has one authoritative representation without contradictory status', () => {
    const activeCard: Flashcard = {
      id: 'card-active',
      workspaceId: 'ws-1',
      deckId: 'deck-1',
      vocabularyItemId: 'vocab-run-1',
      primaryOccurrenceId: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    const archivedCard: Flashcard = {
      ...activeCard,
      id: 'card-archived',
      archive: createArchivedMetadata('2026-12-03T12:00:00.000Z'),
      updatedAtIso: '2026-12-03T12:00:00.000Z',
    };

    expect(isFlashcardActive(activeCard)).toBe(true);
    expect(activeCard.archive.isArchived).toBe(false);
    expect(activeCard.archive.archivedAtIso).toBeNull();

    expect(isFlashcardActive(archivedCard)).toBe(false);
    expect(archivedCard.archive.isArchived).toBe(true);
    expect(archivedCard.archive.archivedAtIso).toBe('2026-12-03T12:00:00.000Z');
    expect('status' in archivedCard).toBe(false);
    expect(() => createArchivedMetadata('   ')).toThrow();
  });

  it('SchedulingState is separate from immutable ReviewLog events', () => {
    const scheduling: SchedulingState = {
      id: 'sched-1',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      algorithm: 'fsrs-6',
      snapshot: {
        ...baseSnapshot,
        state: 'learning',
        stability: 1.5,
        difficulty: 4.8,
        reps: 1,
        scheduledDays: 1,
        lastReviewAtIso: '2026-12-03T11:00:00.000Z',
        dueAtIso: '2026-12-04T11:00:00.000Z',
      },
      updatedAtIso: '2026-12-03T11:00:00.000Z',
    };

    const reviewLog: ReviewLog = Object.freeze({
      id: 'log-1',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      grade: 'good',
      reviewedAtIso: '2026-12-03T11:00:00.000Z',
      durationMs: 2400,
      beforeSnapshot: baseSnapshot,
      afterSnapshot: scheduling.snapshot,
    });

    expect(scheduling.id).not.toBe(reviewLog.id);
    expect(scheduling.flashcardId).toBe(reviewLog.flashcardId);
    expect(Object.isFrozen(reviewLog)).toBe(true);
    expect(reviewLog.grade).toBe('good');
    expect(reviewLog.beforeSnapshot.reps).toBe(0);
    expect(reviewLog.afterSnapshot.reps).toBe(1);
  });

  it('Archiving Deck or Flashcard preserves independent ReviewLog history', () => {
    const archivedCard: Flashcard = {
      id: 'card-1',
      workspaceId: 'ws-1',
      deckId: 'deck-1',
      vocabularyItemId: 'vocab-run-2',
      primaryOccurrenceId: null,
      archive: createArchivedMetadata('2026-12-03T12:00:00.000Z'),
      createdAtIso: '2026-12-03T10:06:00.000Z',
      updatedAtIso: '2026-12-03T12:00:00.000Z',
    };

    const historicalLog: ReviewLog = {
      id: 'log-1',
      workspaceId: 'ws-1',
      flashcardId: archivedCard.id,
      grade: 'easy',
      reviewedAtIso: '2026-12-03T11:00:00.000Z',
      durationMs: 1800,
      beforeSnapshot: baseSnapshot,
      afterSnapshot: baseSnapshot,
    };

    expect(archivedCard.archive.isArchived).toBe(true);
    expect(isFlashcardActive(archivedCard)).toBe(false);
    expect(historicalLog.flashcardId).toBe(archivedCard.id);
    expect('archive' in historicalLog).toBe(false);
  });
});
