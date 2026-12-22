import {
  isFlashcardActive,
  type CefrLevel,
  type ReviewGrade,
  type VocabularyCategory,
} from '../../domain';
import type {
  DeckSummaryDto,
  FlashcardDetailDto,
  VocabularyEntryDto,
  VocabularyOccurrenceDetailDto,
} from '../../application';

export const VOCABULARY_PAGE_SIZE = 12;

export function groupOccurrencesByVocabularyId(
  details: readonly VocabularyOccurrenceDetailDto[],
): ReadonlyMap<string, readonly VocabularyOccurrenceDetailDto[]> {
  const map = new Map<string, VocabularyOccurrenceDetailDto[]>();
  for (const detail of details) {
    const existing = map.get(detail.occurrence.vocabularyItemId);
    if (existing !== undefined) {
      existing.push(detail);
    } else {
      map.set(detail.occurrence.vocabularyItemId, [detail]);
    }
  }
  return map;
}

export type ArchiveFilterMode = 'active' | 'all' | 'archived';

export const CATEGORY_LABELS_FA: Record<VocabularyCategory, string> = {
  word: 'واژه',
  'phrasal-verb': 'فعل عبارتی',
  idiom: 'اصطلاح',
  collocation: 'هم‌آیی',
};

export const REVIEW_GRADE_OPTIONS: ReadonlyArray<{
  readonly grade: ReviewGrade;
  readonly labelFa: string;
  readonly hintFa: string;
}> = [
  {grade: 'again', labelFa: 'دوباره', hintFa: 'نیاز به مرور بیشتر'},
  {grade: 'hard', labelFa: 'سخت', hintFa: 'با مکث به یاد آمد'},
  {grade: 'good', labelFa: 'خوب', hintFa: 'یادآوری مناسب'},
  {grade: 'easy', labelFa: 'آسان', hintFa: 'یادآوری فوری'},
];

export const PART_OF_SPEECH_SUGGESTIONS: readonly string[] = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'phrasal verb',
  'idiom',
  'preposition',
];

export interface VocabularyFormValues {
  readonly writtenForm: string;
  readonly senseIndexText: string;
  readonly partOfSpeech: string;
  readonly persianMeaning: string;
  readonly category: VocabularyCategory;
  readonly cefrLevel: CefrLevel;
  readonly usageNoteFa: string;
  readonly ipa: string;
}

export interface VocabularyFormErrors {
  readonly writtenForm?: string;
  readonly senseIndexText?: string;
  readonly partOfSpeech?: string;
  readonly persianMeaning?: string;
}

export function validateVocabularyForm(
  values: VocabularyFormValues,
  isEditing: boolean,
): VocabularyFormErrors {
  const errors: Record<string, string> = {};

  if (!isEditing && values.writtenForm.trim().length === 0) {
    errors.writtenForm = 'عبارت انگلیسی را وارد کنید.';
  } else if (!isEditing && values.writtenForm.trim().length > 200) {
    errors.writtenForm = 'عبارت انگلیسی نباید بیش از ۲۰۰ نویسه باشد.';
  }

  const parsedSense = Number(values.senseIndexText.trim());
  if (
    values.senseIndexText.trim().length === 0 ||
    !Number.isInteger(parsedSense) ||
    parsedSense < 1
  ) {
    errors.senseIndexText = 'شماره معنا باید یک عدد صحیح بزرگ‌تر از صفر باشد.';
  }

  if (values.partOfSpeech.trim().length === 0) {
    errors.partOfSpeech = 'نقش دستوری (مثلاً noun یا verb) را وارد کنید.';
  } else if (values.partOfSpeech.trim().length > 40) {
    errors.partOfSpeech = 'نقش دستوری نباید بیش از ۴۰ نویسه باشد.';
  }

  if (values.persianMeaning.trim().length === 0) {
    errors.persianMeaning = 'معنی فارسی واژه را وارد کنید.';
  } else if (values.persianMeaning.trim().length > 500) {
    errors.persianMeaning = 'معنی فارسی نباید بیش از ۵۰۰ نویسه باشد.';
  }

  return errors;
}

export interface DeckFormValues {
  readonly title: string;
  readonly description: string;
}

export interface DeckFormErrors {
  readonly title?: string;
  readonly description?: string;
}

export function validateDeckForm(values: DeckFormValues): DeckFormErrors {
  const errors: Record<string, string> = {};
  const trimmedTitle = values.title.trim();

  if (trimmedTitle.length === 0) {
    errors.title = 'عنوان دسته را وارد کنید.';
  } else if (trimmedTitle.length > 120) {
    errors.title = 'عنوان دسته نباید بیش از ۱۲۰ نویسه باشد.';
  }

  if (values.description.trim().length > 500) {
    errors.description = 'توضیحات دسته نباید بیش از ۵۰۰ نویسه باشد.';
  }

  return errors;
}

export function filterVocabularyEntries(
  entries: readonly VocabularyEntryDto[],
  options: {
    readonly query: string;
    readonly archiveFilter: ArchiveFilterMode;
    readonly cefrFilter: CefrLevel | 'ALL';
  },
): readonly VocabularyEntryDto[] {
  const normalizedQuery = options.query.trim().toLowerCase();

  return entries.filter((entry) => {
    if (
      options.archiveFilter === 'active' &&
      entry.item.archive.isArchived
    ) {
      return false;
    }
    if (
      options.archiveFilter === 'archived' &&
      !entry.item.archive.isArchived
    ) {
      return false;
    }
    if (
      options.cefrFilter !== 'ALL' &&
      entry.item.cefrLevel !== options.cefrFilter
    ) {
      return false;
    }
    if (normalizedQuery.length === 0) {
      return true;
    }

    return (
      entry.lexicalForm.writtenForm.toLowerCase().includes(normalizedQuery) ||
      entry.lexicalForm.normalizedForm.includes(normalizedQuery) ||
      entry.item.persianMeaning.toLowerCase().includes(normalizedQuery) ||
      entry.item.partOfSpeech.toLowerCase().includes(normalizedQuery)
    );
  });
}

export function filterDeckSummaries(
  decks: readonly DeckSummaryDto[],
  options: {
    readonly query: string;
    readonly archiveFilter: ArchiveFilterMode;
  },
): readonly DeckSummaryDto[] {
  const normalizedQuery = options.query.trim().toLowerCase();

  return decks.filter((summary) => {
    if (
      options.archiveFilter === 'active' &&
      summary.deck.archive.isArchived
    ) {
      return false;
    }
    if (
      options.archiveFilter === 'archived' &&
      !summary.deck.archive.isArchived
    ) {
      return false;
    }
    if (normalizedQuery.length === 0) {
      return true;
    }

    return (
      summary.deck.title.toLowerCase().includes(normalizedQuery) ||
      summary.deck.description.toLowerCase().includes(normalizedQuery)
    );
  });
}

export function filterFlashcardDetails(
  cards: readonly FlashcardDetailDto[],
  options: {
    readonly deckId: string;
    readonly archiveFilter: ArchiveFilterMode;
  },
): readonly FlashcardDetailDto[] {
  const trimmedDeckId = options.deckId.trim();

  return cards.filter((detail) => {
    const active = isFlashcardActive(detail.flashcard);
    if (options.archiveFilter === 'active' && !active) {
      return false;
    }
    if (options.archiveFilter === 'archived' && active) {
      return false;
    }
    if (trimmedDeckId.length > 0 && detail.flashcard.deckId !== trimmedDeckId) {
      return false;
    }
    return true;
  });
}
