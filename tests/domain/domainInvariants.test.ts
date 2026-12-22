import {describe, expect, it} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  canIncrementSchedulingEpoch,
  createArchivedMetadata,
  DEFAULT_LOCALE_CONFIG,
  isFlashcardActive,
  isValidPositiveSchedulingEpoch,
  isValidSchedulingEpoch,
  PREVIOUS_SNAPSHOT_CAPTURE_STATUSES,
  SCHEDULING_RESET_REASONS,
  type Deck,
  type Flashcard,
  type FsrsSchedulingSnapshot,
  type IFlashcardRepository,
  type IStorageService,
  type IWorkspaceRepository,
  type LexicalForm,
  type ReviewLog,
  type SchedulingResetEvent,
  type SchedulingState,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
  type WorkspacePreferences,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  PlaceholderIdGenerator,
  PlaceholderLocalStorageService,
  PlaceholderUnitOfWork,
} from '../../src/infrastructure/database/PlaceholderLocalStorageService';
import {PlaceholderFlashcardRepository} from '../../src/infrastructure/repositories/PlaceholderStudyRepositories';
import {PlaceholderWorkspaceRepository} from '../../src/infrastructure/repositories/PlaceholderWorkspaceRepository';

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
      schedulingEpoch: 0,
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
      schedulingEpoch: 0,
      grade: 'good',
      reviewedAtIso: '2026-12-03T11:00:00.000Z',
      durationMs: 2400,
      beforeSnapshot: baseSnapshot,
      afterSnapshot: scheduling.snapshot,
    });

    expect(scheduling.id).not.toBe(reviewLog.id);
    expect(scheduling.flashcardId).toBe(reviewLog.flashcardId);
    expect(scheduling.schedulingEpoch).toBe(0);
    expect(reviewLog.schedulingEpoch).toBe(0);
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
      schedulingEpoch: 0,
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

  it('IFlashcardRepository enforces append-only review history contract with no mutation or deletion methods', async () => {
    const repo: IFlashcardRepository = new PlaceholderFlashcardRepository();

    expect(typeof repo.appendReviewLog).toBe('function');
    expect(typeof repo.listReviewLogs).toBe('function');
    expect(typeof repo.listReviewLogsByWorkspace).toBe('function');
    expect('updateReviewLog' in repo).toBe(false);
    expect('deleteReviewLog' in repo).toBe(false);
    expect('removeReviewLog' in repo).toBe(false);

    const logs = await repo.listReviewLogs('card-1');
    const workspaceLogs = await repo.listReviewLogsByWorkspace('ws-1');
    expect(logs).toEqual([]);
    expect(workspaceLogs).toEqual([]);
  });

  it('Workspace invariants and repository/DI contracts remain consistent and vendor-neutral', async () => {
    const guestWorkspace: Workspace = {
      id: 'ws-guest-1',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای کار مهمان',
      createdAtIso: '2026-12-03T10:00:00.000Z',
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };
    const guestProfile: UserProfile = {
      id: 'user-guest-1',
      displayName: 'کاربر مهمان',
      email: null,
      mode: 'guest',
      activeWorkspaceId: guestWorkspace.id,
      dailyGoalTarget: 20,
      createdAtIso: '2026-12-03T10:00:00.000Z',
    };
    const prefs: WorkspacePreferences = {
      workspaceId: guestWorkspace.id,
      locale: DEFAULT_LOCALE_CONFIG,
      updatedAtIso: '2026-12-03T10:00:00.000Z',
    };

    expect(guestWorkspace.ownerUserId).toBeNull();
    expect(guestWorkspace.ownershipMode).toBe('guest-local');
    expect(guestProfile.activeWorkspaceId).toBe(guestWorkspace.id);
    expect(prefs.locale.direction).toBe('rtl');
    expect(prefs.locale.contentDirection).toBe('ltr');

    const workspaceRepo: IWorkspaceRepository =
      new PlaceholderWorkspaceRepository();
    const storage: IStorageService = new PlaceholderLocalStorageService();
    const placeholderIds = new PlaceholderIdGenerator();
    const placeholderUow = new PlaceholderUnitOfWork();
    const container = createApplicationContainer({indexedDbFactory: null});

    expect(await workspaceRepo.listWorkspacesByMode('guest-local')).toEqual([]);
    expect(await storage.isAvailable()).toBe(false);
    expect((await storage.getHealthStatus()).schemaVersion).toBe(0);
    expect(placeholderIds.nextId()).toBe('placeholder-id-1');
    await expect(
      placeholderUow.execute(['workspaces'], 'readonly', async () => 'ok'),
    ).resolves.toBe('ok');

    expect(container.storageService.driverName).toBe('indexeddb');
    expect(typeof container.guestSessionUseCase.hydrateSession).toBe('function');
    expect(container.idGenerator.nextId().trim().length).toBeGreaterThan(0);
  });

  it('SchedulingResetEvent enforces Safe Integer epoch boundaries and approved reset/capture contracts', () => {
    expect(SCHEDULING_RESET_REASONS).toEqual([
      'corruption-repair-reset',
      'user-confirmed-reset',
    ]);
    expect(PREVIOUS_SNAPSHOT_CAPTURE_STATUSES).toEqual([
      'captured',
      'missing-state',
      'corrupt-omitted',
    ]);

    expect(isValidSchedulingEpoch(0)).toBe(true);
    expect(isValidSchedulingEpoch(1)).toBe(true);
    expect(isValidSchedulingEpoch(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isValidSchedulingEpoch(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(isValidSchedulingEpoch(1e21)).toBe(false);
    expect(isValidSchedulingEpoch(-1)).toBe(false);
    expect(isValidSchedulingEpoch(1.5)).toBe(false);
    expect(isValidSchedulingEpoch(Number.NaN)).toBe(false);
    expect(isValidSchedulingEpoch(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidSchedulingEpoch('0')).toBe(false);

    expect(isValidPositiveSchedulingEpoch(0)).toBe(false);
    expect(isValidPositiveSchedulingEpoch(1)).toBe(true);
    expect(isValidPositiveSchedulingEpoch(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isValidPositiveSchedulingEpoch(Number.MAX_SAFE_INTEGER + 1)).toBe(
      false,
    );

    expect(canIncrementSchedulingEpoch(0)).toBe(true);
    expect(canIncrementSchedulingEpoch(Number.MAX_SAFE_INTEGER - 1)).toBe(true);
    expect(canIncrementSchedulingEpoch(Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(canIncrementSchedulingEpoch(Number.MAX_SAFE_INTEGER + 1)).toBe(false);

    const resetEvent: SchedulingResetEvent = {
      id: 'reset-1',
      workspaceId: 'ws-1',
      flashcardId: 'card-1',
      previousEpoch: 0,
      newEpoch: 1,
      reason: 'user-confirmed-reset',
      diagnosticCode: null,
      occurredAtIso: '2026-12-03T12:00:00.000Z',
      previousSchedulingUpdatedAtIso: '2026-12-03T11:00:00.000Z',
      previousSnapshotStatus: 'captured',
      previousSnapshot: baseSnapshot,
      resetSnapshot: baseSnapshot,
    };
    expect(resetEvent.newEpoch).toBe(resetEvent.previousEpoch + 1);
  });
});
