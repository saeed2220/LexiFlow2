import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it} from 'vitest';
import type {
  DeckSummaryDto,
  FlashcardDetailDto,
  VocabularyEntryDto,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  type Workspace,
} from '../../src/domain';
import {DecksPage} from '../../src/features/decks';
import {FlashcardsPage} from '../../src/features/flashcards';
import {
  filterDeckSummaries,
  filterFlashcardDetails,
  filterVocabularyEntries,
  validateDeckForm,
  validateVocabularyForm,
} from '../../src/features/learning/learningViewHelpers';
import {ReviewPage} from '../../src/features/review';
import {VocabularyLibraryPage} from '../../src/features/vocabulary';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../src/shared';

function renderWithSession(
  node: ReturnType<typeof createElement>,
  overrides: Partial<PresentationSessionContextValue>,
): string {
  const container = createApplicationContainer({indexedDbFactory: null});
  const value: PresentationSessionContextValue = {
    container,
    session: {
      mode: 'unauthenticated',
      profile: null,
      workspace: null,
      isPresentationDemo: false,
    },
    sessionStatus: 'ready',
    sessionErrorCode: null,
    sessionErrorMessageFa: null,
    hydrateSession: async () => undefined,
    enterGuestPreview: async () => undefined,
    resetSessionPreview: async () => undefined,
    selectActiveWorkspace: async () => undefined,
    ...overrides,
  };

  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(AppContainerContext.Provider, {value}, node),
    ),
  );
}

describe('Stage 2.7 Learning UI Helpers & Component Rendering', () => {
  it('validates vocabulary and deck forms cleanly', () => {
    const vocabInvalid = validateVocabularyForm(
      {
        writtenForm: '   ',
        senseIndexText: '0',
        partOfSpeech: '',
        persianMeaning: '',
        category: 'word',
        cefrLevel: 'B1',
        usageNoteFa: '',
        ipa: '',
      },
      false,
    );
    expect(vocabInvalid.writtenForm).toBeDefined();
    expect(vocabInvalid.senseIndexText).toBeDefined();
    expect(vocabInvalid.partOfSpeech).toBeDefined();
    expect(vocabInvalid.persianMeaning).toBeDefined();

    const vocabValid = validateVocabularyForm(
      {
        writtenForm: 'Eloquent',
        senseIndexText: '1',
        partOfSpeech: 'adjective',
        persianMeaning: 'فصیح و شیوا',
        category: 'word',
        cefrLevel: 'C1',
        usageNoteFa: '',
        ipa: '/ˈɛləkwənt/',
      },
      false,
    );
    expect(vocabValid).toEqual({});

    expect(
      validateDeckForm({title: '  ', description: ''}).title,
    ).toBeDefined();
    expect(
      validateDeckForm({title: 'واژگان روزمره', description: 'توضیح'}),
    ).toEqual({});
  });

  it('filters vocabulary entries, decks, and flashcards accurately', () => {
    const wsId = 'ws-1';
    const lf = {
      id: 'lf-1',
      writtenForm: 'Resilient',
      normalizedForm: 'resilient',
      language: 'en' as const,
      ipa: '/rɪˈzɪljənt/',
      createdAtIso: '2026-12-04T09:00:00.000Z',
    };
    const activeVocab: VocabularyEntryDto = {
      item: {
        id: 'voc-1',
        workspaceId: wsId,
        lexicalFormId: lf.id,
        senseIndex: 1,
        partOfSpeech: 'adjective',
        persianMeaning: 'تاب‌آور',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:00:00.000Z',
        updatedAtIso: '2026-12-04T09:00:00.000Z',
      },
      lexicalForm: lf,
      occurrences: [],
      flashcardCount: 1,
      activeFlashcardCount: 1,
      reviewLogCount: 0,
    };
    const archivedVocab: VocabularyEntryDto = {
      ...activeVocab,
      item: {
        ...activeVocab.item,
        id: 'voc-2',
        senseIndex: 2,
        cefrLevel: 'C1',
        persianMeaning: 'انعطاف‌پذیر',
        archive: createArchivedMetadata('2026-12-04T10:00:00.000Z'),
      },
    };

    expect(
      filterVocabularyEntries([activeVocab, archivedVocab], {
        query: 'resil',
        archiveFilter: 'active',
        cefrFilter: 'ALL',
      }),
    ).toHaveLength(1);

    expect(
      filterVocabularyEntries([activeVocab, archivedVocab], {
        query: 'انعطاف',
        archiveFilter: 'all',
        cefrFilter: 'C1',
      }),
    ).toHaveLength(1);

    const activeDeck: DeckSummaryDto = {
      deck: {
        id: 'deck-1',
        workspaceId: wsId,
        title: 'سفر',
        description: 'مکالمات سفر',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:00:00.000Z',
        updatedAtIso: '2026-12-04T09:00:00.000Z',
      },
      activeFlashcardCount: 1,
      archivedFlashcardCount: 0,
      totalFlashcardCount: 1,
      reviewLogCount: 0,
    };
    expect(
      filterDeckSummaries([activeDeck], {
        query: 'سفر',
        archiveFilter: 'active',
      }),
    ).toHaveLength(1);

    const cardDetail: FlashcardDetailDto = {
      flashcard: {
        id: 'card-1',
        workspaceId: wsId,
        deckId: activeDeck.deck.id,
        vocabularyItemId: activeVocab.item.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:00:00.000Z',
        updatedAtIso: '2026-12-04T09:00:00.000Z',
      },
      deck: activeDeck.deck,
      vocabularyItem: activeVocab.item,
      lexicalForm: lf,
      primaryOccurrence: null,
      availableOccurrences: [],
      schedulingState: null,
      reviewLogCount: 0,
    };
    expect(
      filterFlashcardDetails([cardDetail], {
        deckId: 'deck-1',
        archiveFilter: 'active',
      }),
    ).toHaveLength(1);
    expect(
      filterFlashcardDetails([cardDetail], {
        deckId: 'deck-2',
        archiveFilter: 'active',
      }),
    ).toHaveLength(0);
  });

  it('renders loading, storage error, unauthenticated gate, and ready learning shells cleanly with RTL/LTR markup', () => {
    const sampleWorkspace: Workspace = {
      id: 'ws-ui-1',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای کار مهمان',
      createdAtIso: '2026-12-04T09:00:00.000Z',
      updatedAtIso: '2026-12-04T09:00:00.000Z',
    };

    const loadingHtml = renderWithSession(
      createElement(VocabularyLibraryPage),
      {sessionStatus: 'loading'},
    );
    expect(loadingHtml).toContain('در حال بازیابی فضای کار محلی');

    const errorHtml = renderWithSession(createElement(DecksPage), {
      sessionStatus: 'error',
      sessionErrorCode: 'STORAGE_UNAVAILABLE',
      sessionErrorMessageFa: 'حافظه محلی در دسترس نیست.',
    });
    expect(errorHtml).toContain('خطا در دسترسی به فضای کار محلی');
    expect(errorHtml).toContain('تلاش مجدد بازیابی نشست');

    const unauthHtml = renderWithSession(createElement(FlashcardsPage), {
      sessionStatus: 'ready',
    });
    expect(unauthHtml).toContain('ادامه به عنوان مهمان و شروع یادگیری');

    const readyOverrides: Partial<PresentationSessionContextValue> = {
      sessionStatus: 'ready',
      session: {
        mode: 'guest',
        profile: {
          id: 'p-1',
          displayName: 'مهمان',
          email: null,
          mode: 'guest',
          activeWorkspaceId: sampleWorkspace.id,
          dailyGoalTarget: 20,
          createdAtIso: '2026-12-04T09:00:00.000Z',
        },
        workspace: sampleWorkspace,
        isPresentationDemo: false,
      },
    };

    expect(
      renderWithSession(createElement(VocabularyLibraryPage), readyOverrides),
    ).toContain('کتابخانه واژگان');
    expect(
      renderWithSession(createElement(DecksPage), readyOverrides),
    ).toContain('مدیریت دسته‌ها');
    expect(
      renderWithSession(createElement(FlashcardsPage), readyOverrides),
    ).toContain('فلش‌کارت‌ها');

    const reviewHtml = renderWithSession(
      createElement(ReviewPage),
      readyOverrides,
    );
    expect(reviewHtml).toContain('مرور و تمرین کارت‌ها');
    expect(reviewHtml).toContain('FSRS-6');
  });

  it('confirms Presentation feature modules contain no direct Infrastructure or IndexedDB imports', () => {
    const featureSources = import.meta.glob('/src/features/**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;

    const entries = Object.entries(featureSources);
    expect(entries.length).toBeGreaterThan(0);

    for (const [, content] of entries) {
      expect(content).not.toMatch(
        /(?:from|import)\s+['"][^'"]*infrastructure[^'"]*['"]/i,
      );
      expect(content).not.toMatch(
        /\bIDB(Database|Factory|Transaction|Request|ObjectStore)\b/,
      );
    }
  });
});
