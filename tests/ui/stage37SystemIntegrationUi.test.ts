import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';
import {DashboardShellLayout} from '../../src/app/layouts/DashboardShellLayout';
import type {
  RepairRequiredReviewItemDto,
  VocabularyEntryDto,
} from '../../src/application';
import {ACTIVE_ARCHIVE_METADATA, type Workspace} from '../../src/domain';
import {AnalyticsPage} from '../../src/features/analytics';
import {DashboardPage} from '../../src/features/dashboard';
import {RepairQueueNotice} from '../../src/features/review/components/RepairQueueNotice';
import {SettingsPage} from '../../src/features/settings';
import {VocabularyDetailPanel} from '../../src/features/vocabulary/components/VocabularyDetailPanel';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../src/shared';

function createSessionValue(
  overrides: Partial<PresentationSessionContextValue> = {},
): PresentationSessionContextValue {
  const container = createApplicationContainer({indexedDbFactory: null});
  return {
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
}

function renderWithContext(
  node: ReturnType<typeof createElement>,
  overrides: Partial<PresentationSessionContextValue> = {},
): string {
  const value = createSessionValue(overrides);
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(AppContainerContext.Provider, {value}, node),
    ),
  );
}

const SAMPLE_WORKSPACE: Workspace = {
  id: 'ws-stage37-ui',
  ownerUserId: null,
  ownershipMode: 'guest-local',
  name: 'فضای مطالعه تست',
  createdAtIso: '2026-12-01T08:00:00.000Z',
  updatedAtIso: '2026-12-01T08:00:00.000Z',
};

const READY_GUEST_OVERRIDES: Partial<PresentationSessionContextValue> = {
  sessionStatus: 'ready',
  session: {
    mode: 'guest',
    profile: {
      id: 'profile-37',
      displayName: 'مهمان',
      email: null,
      mode: 'guest',
      activeWorkspaceId: SAMPLE_WORKSPACE.id,
      dailyGoalTarget: 25,
      createdAtIso: '2026-12-01T08:00:00.000Z',
    },
    workspace: SAMPLE_WORKSPACE,
    isPresentationDemo: false,
  },
};

describe('Stage 3.7 System Integration UI & Navigation Regression Tests', () => {
  it('replaces legacy Dashboard, Analytics, Settings, and Shell placeholders with real product surfaces', () => {
    const shellHtml = renderWithContext(
      createElement(DashboardShellLayout, {
        pageTitleFa: 'داشبورد',
        children: createElement(DashboardPage),
      }),
      READY_GUEST_OVERRIDES,
    );

    expect(shellHtml).not.toContain('فاز ۱.۱');
    expect(shellHtml).not.toContain('در فازهای بعدی');
    expect(shellHtml).toContain('فهرست رونوشت‌ها');
    expect(shellHtml).toContain('aria-label="جستجوی واژگان"');
    expect(shellHtml).toContain('aria-label="مرور و تمرین"');
    expect(shellHtml).toContain('aria-label="تنظیمات و حریم خصوصی"');
    expect(shellHtml).toContain(SAMPLE_WORKSPACE.name);

    const analyticsUnauthHtml = renderWithContext(createElement(AnalyticsPage));
    expect(analyticsUnauthHtml).toContain('ادامه به عنوان مهمان و شروع یادگیری');
    expect(analyticsUnauthHtml).not.toContain('فاز ۵ (در برنامه آینده)');

    const analyticsReadyHtml = renderWithContext(
      createElement(AnalyticsPage),
      READY_GUEST_OVERRIDES,
    );
    expect(analyticsReadyHtml).toContain('پیشرفت و تحلیل یادگیری');
    expect(analyticsReadyHtml).not.toContain('فاز ۵ (در برنامه آینده)');

    const settingsHtml = renderWithContext(
      createElement(SettingsPage),
      READY_GUEST_OVERRIDES,
    );
    expect(settingsHtml).not.toContain('فاز ۲ و ۵ (در برنامه آینده)');
    expect(settingsHtml).toContain('هدف مرور روزانه');
    expect(settingsHtml).toContain('پشتیبان‌گیری و بازگردانی محلی (نسخه ۳)');
  });

  it('deep-links active VocabularyDetailPanel entries directly into Flashcards creation flow', () => {
    const entry: VocabularyEntryDto = {
      item: {
        id: 'vocab-link-1',
        workspaceId: SAMPLE_WORKSPACE.id,
        lexicalFormId: 'lf-1',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'همدلی',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-01T09:00:00.000Z',
        updatedAtIso: '2026-12-01T09:00:00.000Z',
      },
      lexicalForm: {
        id: 'lf-1',
        language: 'en',
        writtenForm: 'Empathy',
        normalizedForm: 'empathy',
        ipa: '/ˈɛmpəθi/',
        createdAtIso: '2026-12-01T09:00:00.000Z',
      },
      occurrences: [],
      flashcardCount: 0,
      activeFlashcardCount: 0,
      reviewLogCount: 0,
    };

    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(VocabularyDetailPanel, {
          selectedEntry: entry,
          occurrenceDetails: [],
          isLoadingOccurrences: false,
          occurrenceLoadErrorFa: null,
          onRetryOccurrences: () => undefined,
          onClose: () => undefined,
        }),
      ),
    );

    expect(html).toContain('/flashcards?vocabId=vocab-link-1&amp;create=1');
    expect(html).toContain('ساخت یا مدیریت فلش‌کارت');
  });

  it('renders optional auto-recover and safe epoch-reset controls inside RepairQueueNotice dialog cleanly', () => {
    const repairItem: RepairRequiredReviewItemDto = {
      flashcardId: 'card-repair-37',
      deckId: 'deck-1',
      deckTitle: 'دسته اصلی',
      vocabularyItemId: 'vocab-1',
      persianMeaning: 'استمرار',
      persistedState: 'learning',
      schedulingUpdatedAtIso: '2026-12-05T10:00:00.000Z',
      schedulingEpoch: 1,
      activeSchedulingEpoch: 1,
      canAutoRecover: true,
      diagnostic: {
        code: 'MISSING_PERSISTED_STATE',
        message: 'Persisted SchedulingState missing for card-repair-37.',
        canAutoRecover: true,
        flashcardId: 'card-repair-37',
      },
    };

    const onAutoRecoverItem = vi.fn();
    const onResetCorruptItem = vi.fn();

    const modalHtml = renderToStaticMarkup(
      createElement(RepairQueueNotice, {
        items: [repairItem],
        isInspectOpen: true,
        isRefreshing: false,
        onOpenInspect: () => undefined,
        onCloseInspect: () => undefined,
        onDismissForSession: () => undefined,
        onRefreshQueue: () => undefined,
        onAutoRecoverItem,
        onResetCorruptItem,
      }),
    );

    expect(modalHtml).toContain('بازیابی خودکار از روی سوابق');
    expect(modalHtml).toContain('بازنشانی ایمن زمان‌بندی (تغییر دوره)');
    expect(modalHtml).toContain('MISSING_PERSISTED_STATE');
    expect(modalHtml).not.toContain('loadReviewCandidates');
  });
});
