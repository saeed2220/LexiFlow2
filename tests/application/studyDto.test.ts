import {describe, expect, it} from 'vitest';
import {
  createDeckInputSchema,
  createFlashcardInputSchema,
  createVocabularyInputSchema,
  updateDeckInputSchema,
  workspacePreferencesInputSchema,
} from '../../src/application';

describe('Study & Workspace Persistence DTO Validation', () => {
  it('validates deck creation and update payloads', () => {
    expect(
      createDeckInputSchema.safeParse({
        workspaceId: 'ws-1',
        title: 'اصطلاحات روزمره',
        description: 'مجموعه تمرین پایه',
      }).success,
    ).toBe(true);

    expect(
      createDeckInputSchema.safeParse({
        workspaceId: 'ws-1',
        title: '   ',
        description: '',
      }).success,
    ).toBe(false);

    expect(
      updateDeckInputSchema.safeParse({
        workspaceId: 'ws-1',
        deckId: 'deck-1',
        title: 'عنوان جدید',
        description: 'توضیح به‌روز',
      }).success,
    ).toBe(true);
  });

  it('validates vocabulary, flashcard, and workspace preferences payloads', () => {
    expect(
      createVocabularyInputSchema.safeParse({
        workspaceId: 'ws-1',
        writtenForm: 'Take off',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'از زمین بلند شدن',
        category: 'phrasal-verb',
        cefrLevel: 'B1',
        usageNoteFa: null,
      }).success,
    ).toBe(true);

    expect(
      createVocabularyInputSchema.safeParse({
        workspaceId: 'ws-1',
        writtenForm: 'Take off',
        language: 'en',
        senseIndex: 0,
        partOfSpeech: 'verb',
        persianMeaning: 'معنی',
        category: 'word',
        cefrLevel: 'B1',
        usageNoteFa: null,
      }).success,
    ).toBe(false);

    expect(
      createFlashcardInputSchema.safeParse({
        workspaceId: 'ws-1',
        deckId: 'deck-1',
        vocabularyItemId: 'vocab-1',
        primaryOccurrenceId: null,
      }).success,
    ).toBe(true);

    expect(
      workspacePreferencesInputSchema.safeParse({
        workspaceId: 'ws-1',
        uiLocale: 'fa',
        dailyGoalTarget: 20,
      }).success,
    ).toBe(true);

    expect(
      workspacePreferencesInputSchema.safeParse({
        workspaceId: 'ws-1',
        uiLocale: 'fa',
        dailyGoalTarget: 0,
      }).success,
    ).toBe(false);
  });
});
