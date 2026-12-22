import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';
import type {WorkspaceTranscriptListItemDto} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  type MediaSource,
  type Transcript,
  type Workspace,
} from '../../src/domain';
import {MediaImportPage, ProcessingQueuePage} from '../../src/features/media';
import {
  buildAddVersionImportUrl,
  buildMediaSourceQueueGroups,
  executeActivateTranscriptAction,
  executeArchiveMediaSourceAction,
  executeArchiveTranscriptAction,
  executeInspectMediaSourceArchiveImpact,
  executeInspectTranscriptArchiveImpact,
  executeRestoreMediaSourceAction,
  executeUpdateMediaSourceTitleAction,
  filterPersistedTranscriptItems,
  loadWorkspacePersistedTranscripts,
  resolveImportMediaSourceQueryParam,
  runWithSubmissionLock,
  sortSourceTranscriptVersions,
  validateMediaSourceTitleDraft,
} from '../../src/features/media/transcriptImportHelpers';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../src/shared';

function renderWithSession(
  node: ReturnType<typeof createElement>,
  overrides: Partial<PresentationSessionContextValue>,
  initialEntries: string[] = ['/queue'],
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
      {initialEntries},
      createElement(AppContainerContext.Provider, {value}, node),
    ),
  );
}

async function createSeededUiContainer() {
  const factory = new FakeIDBFactory();
  const container = createApplicationContainer({indexedDbFactory: factory});
  const guest = await container.guestSessionUseCase.enterOrResumeGuestSession();
  const workspace = guest.workspace!;
  return {container, workspace};
}

function makeMediaSource(
  workspaceId: string,
  overrides: Partial<MediaSource> = {},
): MediaSource {
  return {
    id: 'ms-1',
    workspaceId,
    title: 'Sample Source',
    kind: 'online-url',
    sourceUrl: 'https://example.com/media/1',
    localFileName: null,
    onlineMetadata: {
      providerName: 'Example',
      externalMediaId: 'media-1',
      embedUrl: null,
      embedSupport: 'external-link-only',
    },
    localMetadata: null,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-06T08:00:00.000Z',
    updatedAtIso: '2026-12-06T08:00:00.000Z',
    ...overrides,
  };
}

function makeTranscript(
  workspaceId: string,
  mediaSourceId: string,
  overrides: Partial<Transcript> = {},
): Transcript {
  return {
    id: 'tr-1',
    workspaceId,
    mediaSourceId,
    language: 'en',
    format: 'srt',
    origin: 'pasted-text',
    versionNumber: 1,
    parentTranscriptId: null,
    isActiveVersion: true,
    contentHash: `transcript-sha256-v1:${'a'.repeat(64)}`,
    segmentCount: 2,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-06T08:00:00.000Z',
    updatedAtIso: '2026-12-06T08:00:00.000Z',
    ...overrides,
  };
}

function makeListItem(
  mediaSource: MediaSource,
  transcript: Transcript,
): WorkspaceTranscriptListItemDto {
  const isMediaSourceArchived = mediaSource.archive.isArchived;
  const isTranscriptArchived = transcript.archive.isArchived;
  return {
    mediaSource,
    mediaSourceState: isMediaSourceArchived ? 'archived' : 'active',
    isMediaSourceArchived,
    transcript,
    transcriptState: isTranscriptArchived
      ? 'archived'
      : transcript.isActiveVersion
        ? 'active'
        : 'historical',
    isTranscriptArchived,
    isActiveVersion: transcript.isActiveVersion,
  };
}

describe('Stage 3.4C: Transcript Queue & MediaSource Management UI', () => {
  it('separates Active, Historical, and Archived filters and preserves independent source/transcript states and grouping order', () => {
    const wsId = 'ws-filter';
    const activeSource = makeMediaSource(wsId, {
      id: 'ms-active',
      title: 'Beta Lecture',
      kind: 'online-url',
    });
    const archivedSource = makeMediaSource(wsId, {
      id: 'ms-arch',
      title: 'Alpha Podcast',
      kind: 'local-media',
      sourceUrl: null,
      localFileName: 'alpha.mp3',
      onlineMetadata: null,
      localMetadata: {
        mimeType: 'audio/mp3',
        byteSize: 1024,
        lastModifiedMs: 1700000000000,
        durationMs: null,
        contentFingerprintSha256: null,
        fingerprintAlgorithm: null,
      },
      archive: createArchivedMetadata('2026-12-06T12:00:00.000Z'),
    });

    const trActiveOnActiveSource = makeListItem(
      activeSource,
      makeTranscript(wsId, activeSource.id, {
        id: 'tr-v2',
        versionNumber: 2,
        parentTranscriptId: 'tr-v1',
        isActiveVersion: true,
        createdAtIso: '2026-12-06T09:00:00.000Z',
      }),
    );
    const trHistoricalOnActiveSource = makeListItem(
      activeSource,
      makeTranscript(wsId, activeSource.id, {
        id: 'tr-v1',
        versionNumber: 1,
        isActiveVersion: false,
        createdAtIso: '2026-12-06T08:00:00.000Z',
      }),
    );
    const trArchivedOnActiveSource = makeListItem(
      activeSource,
      makeTranscript(wsId, activeSource.id, {
        id: 'tr-v0',
        versionNumber: 0,
        isActiveVersion: false,
        archive: createArchivedMetadata('2026-12-06T08:30:00.000Z'),
        createdAtIso: '2026-12-06T07:00:00.000Z',
      }),
    );
    const trActiveOnArchivedSource = makeListItem(
      archivedSource,
      makeTranscript(wsId, archivedSource.id, {
        id: 'tr-arch-src-active',
        versionNumber: 1,
        isActiveVersion: true,
        createdAtIso: '2026-12-06T10:00:00.000Z',
      }),
    );

    const all = [
      trActiveOnActiveSource,
      trHistoricalOnActiveSource,
      trArchivedOnActiveSource,
      trActiveOnArchivedSource,
    ];

    expect(filterPersistedTranscriptItems(all, 'all')).toHaveLength(4);
    expect(
      filterPersistedTranscriptItems(all, 'active').map((i) => i.transcript.id),
    ).toEqual(['tr-v2', 'tr-arch-src-active']);
    expect(
      filterPersistedTranscriptItems(all, 'historical').map(
        (i) => i.transcript.id,
      ),
    ).toEqual(['tr-v1']);
    expect(
      filterPersistedTranscriptItems(all, 'archived').map(
        (i) => i.transcript.id,
      ),
    ).toEqual(['tr-v0']);

    // Active transcript under archived MediaSource remains visible and keeps both independent flags
    const groupsAll = buildMediaSourceQueueGroups(all, {
      transcriptFilter: 'active',
      mediaKindFilter: 'all',
      mediaArchiveFilter: 'all',
      searchQuery: '',
      sortOrder: 'source-title',
    });
    expect(groupsAll).toHaveLength(2);
    expect(groupsAll[0]?.mediaSource.title).toBe('Alpha Podcast');
    expect(groupsAll[0]?.isMediaSourceArchived).toBe(true);
    expect(groupsAll[0]?.items[0]?.transcriptState).toBe('active');

    // Within-source version ordering: ascending by versionNumber with deterministic tie-breaking
    const tied1 = makeListItem(
      activeSource,
      makeTranscript(wsId, activeSource.id, {
        id: 'tr-tie-b',
        versionNumber: 3,
        createdAtIso: '2026-12-06T11:00:00.000Z',
      }),
    );
    const tied2 = makeListItem(
      activeSource,
      makeTranscript(wsId, activeSource.id, {
        id: 'tr-tie-a',
        versionNumber: 3,
        createdAtIso: '2026-12-06T11:00:00.000Z',
      }),
    );
    const sortedVersions = sortSourceTranscriptVersions([
      trActiveOnActiveSource,
      tied1,
      trHistoricalOnActiveSource,
      tied2,
    ]);
    expect(sortedVersions.map((i) => i.transcript.id)).toEqual([
      'tr-v1',
      'tr-v2',
      'tr-tie-a',
      'tr-tie-b',
    ]);

    // Search + kind + source archive filters
    const filteredLocalArchived = buildMediaSourceQueueGroups(all, {
      transcriptFilter: 'all',
      mediaKindFilter: 'local-media',
      mediaArchiveFilter: 'archived',
      searchQuery: 'Alpha',
      sortOrder: 'newest-first',
    });
    expect(filteredLocalArchived).toHaveLength(1);
    expect(filteredLocalArchived[0]?.mediaSource.id).toBe('ms-arch');
  });

  it('executes full lifecycle workflow via MediaLibraryUseCase: activate historical, inspect & archive transcript, inspect & archive source, edit title, and restore source', async () => {
    const {container, workspace} = await createSeededUiContainer();

    const v1Import = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: 'Episode One',
        sourceUrl: 'https://example.com/ep/1',
        onlineMetadata: {
          providerName: 'Example',
          externalMediaId: 'ep-1',
          embedUrl: null,
          embedSupport: 'external-link-only',
        },
      },
      transcriptInput: {
        kind: 'text',
        language: 'en',
        text: '1\n00:00:00,000 --> 00:00:02,000\nVersion one text.',
      },
      origin: 'file-import',
    });

    const v2Import = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'attach-to-existing',
        mediaSourceId: v1Import.mediaSource.id,
      },
      transcriptInput: {
        kind: 'text',
        language: 'en',
        text: '1\n00:00:00,000 --> 00:00:02,000\nVersion two text.',
      },
      origin: 'file-import',
      isActiveVersion: true,
    });

    // 1. Activate historical v1 -> v1 becomes active, v2 becomes historical
    const activateOutcome = await executeActivateTranscriptAction(
      container,
      workspace.id,
      v1Import.transcript.id,
    );
    expect(activateOutcome.ok).toBe(true);
    let refreshed = await loadWorkspacePersistedTranscripts(
      container,
      workspace.id,
    );
    expect(
      refreshed.find((i) => i.transcript.id === v1Import.transcript.id)
        ?.transcriptState,
    ).toBe('active');
    expect(
      refreshed.find((i) => i.transcript.id === v2Import.transcript.id)
        ?.transcriptState,
    ).toBe('historical');

    // 2. Inspect transcript archive impact on currently active v1 -> warns leaving source without active transcript
    const v1Impact = await executeInspectTranscriptArchiveImpact(
      container,
      workspace.id,
      v1Import.transcript.id,
    );
    expect(v1Impact.ok).toBe(true);
    if (v1Impact.ok) {
      expect(v1Impact.data.isCurrentlyActive).toBe(true);
      expect(v1Impact.data.willLeaveSourceWithoutActiveTranscript).toBe(true);
    }

    // 3. Archive historical v2 -> moves to archived, v1 stays active
    const archiveV2Outcome = await executeArchiveTranscriptAction(
      container,
      workspace.id,
      v2Import.transcript.id,
    );
    expect(archiveV2Outcome.ok).toBe(true);
    refreshed = await loadWorkspacePersistedTranscripts(container, workspace.id);
    expect(
      refreshed.find((i) => i.transcript.id === v2Import.transcript.id)
        ?.transcriptState,
    ).toBe('archived');
    expect(
      refreshed.find((i) => i.transcript.id === v1Import.transcript.id)
        ?.transcriptState,
    ).toBe('active');

    // 4. Archived transcript cannot be activated
    const blockedActivate = await executeActivateTranscriptAction(
      container,
      workspace.id,
      v2Import.transcript.id,
    );
    expect(blockedActivate.ok).toBe(false);
    if (!blockedActivate.ok) {
      expect(blockedActivate.code).toBe('ARCHIVED_TARGET_NOT_ALLOWED');
    }

    // 5. Inspect MediaSource archive impact -> aiJobs explicitly unavailable, never zero
    const sourceImpact = await executeInspectMediaSourceArchiveImpact(
      container,
      workspace.id,
      v1Import.mediaSource.id,
    );
    expect(sourceImpact.ok).toBe(true);
    if (sourceImpact.ok) {
      expect(sourceImpact.data.transcriptCounts.total).toBe(2);
      expect(sourceImpact.data.transcriptCounts.active).toBe(1);
      expect(sourceImpact.data.transcriptCounts.archived).toBe(1);
      expect(sourceImpact.data.unavailableDependentCounts.aiJobs).toBe(
        'unavailable-no-repository-contract',
      );
    }

    // 6. Archive MediaSource -> child transcript states remain completely unchanged
    const archiveSourceOutcome = await executeArchiveMediaSourceAction(
      container,
      workspace.id,
      v1Import.mediaSource.id,
    );
    expect(archiveSourceOutcome.ok).toBe(true);
    refreshed = await loadWorkspacePersistedTranscripts(container, workspace.id);
    expect(refreshed.every((i) => i.isMediaSourceArchived)).toBe(true);
    expect(
      refreshed.find((i) => i.transcript.id === v1Import.transcript.id)
        ?.transcriptState,
    ).toBe('active');
    expect(
      refreshed.find((i) => i.transcript.id === v2Import.transcript.id)
        ?.transcriptState,
    ).toBe('archived');

    // 7. Edit title only -> preserves URL, kind, and archive metadata
    expect(validateMediaSourceTitleDraft('   ').ok).toBe(false);
    expect(validateMediaSourceTitleDraft('x'.repeat(201)).ok).toBe(false);
    const renameOutcome = await executeUpdateMediaSourceTitleAction(
      container,
      workspace.id,
      v1Import.mediaSource.id,
      '  Episode One — Renamed  ',
    );
    expect(renameOutcome.ok).toBe(true);
    if (renameOutcome.ok) {
      expect(renameOutcome.data.mediaSource.title).toBe(
        'Episode One — Renamed',
      );
      expect(renameOutcome.data.mediaSource.sourceUrl).toBe(
        'https://example.com/ep/1',
      );
      expect(renameOutcome.data.mediaSource.archive.isArchived).toBe(true);
    }

    // 8. Restore MediaSource -> source active again, archived v2 stays archived
    const restoreOutcome = await executeRestoreMediaSourceAction(
      container,
      workspace.id,
      v1Import.mediaSource.id,
    );
    expect(restoreOutcome.ok).toBe(true);
    refreshed = await loadWorkspacePersistedTranscripts(container, workspace.id);
    expect(refreshed.every((i) => !i.isMediaSourceArchived)).toBe(true);
    expect(
      refreshed.find((i) => i.transcript.id === v2Import.transcript.id)
        ?.transcriptState,
    ).toBe('archived');
    expect(
      refreshed.find((i) => i.transcript.id === v1Import.transcript.id)
        ?.mediaSource.title,
    ).toBe('Episode One — Renamed');
  });

  it('prevents duplicate concurrent lifecycle mutations via runWithSubmissionLock and returns clean error outcomes on failure', async () => {
    const lockRef = {current: false};
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = vi.fn(async () => {
      await gate;
      return 'ok';
    });

    const first = runWithSubmissionLock(lockRef, spy);
    const second = runWithSubmissionLock(lockRef, spy);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await second).toEqual({executed: false});
    release();
    expect(await first).toEqual({executed: true, value: 'ok'});

    const {container, workspace} = await createSeededUiContainer();
    const missingOutcome = await executeActivateTranscriptAction(
      container,
      workspace.id,
      'non-existent-transcript',
    );
    expect(missingOutcome.ok).toBe(false);
    if (!missingOutcome.ok) {
      expect(missingOutcome.code).toBe('NOT_FOUND');
      expect(missingOutcome.messageFa.length).toBeGreaterThan(0);
    }
  });

  it('encodes Add New Version URLs and validates ?mediaSourceId against workspace ownership and archive state', async () => {
    expect(buildAddVersionImportUrl('ms/1?a=b')).toBe(
      '/import?mediaSourceId=ms%2F1%3Fa%3Db',
    );

    const {container, workspace} = await createSeededUiContainer();
    const created = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'pasted-transcript',
        title: 'Attachable Lesson',
      },
      transcriptInput: {
        kind: 'text',
        language: 'en',
        text: 'Sentence one.',
      },
      origin: 'pasted-text',
    });

    // Valid active source
    const activeRes = await resolveImportMediaSourceQueryParam(
      container,
      workspace.id,
      created.mediaSource.id,
    );
    expect(activeRes.status).toBe('valid-active');
    if (activeRes.status === 'valid-active') {
      expect(activeRes.mediaSource.id).toBe(created.mediaSource.id);
    }

    // Archived source cannot be attached
    await executeArchiveMediaSourceAction(
      container,
      workspace.id,
      created.mediaSource.id,
    );
    const archivedRes = await resolveImportMediaSourceQueryParam(
      container,
      workspace.id,
      created.mediaSource.id,
    );
    expect(archivedRes.status).toBe('archived');

    // Missing / foreign source fails safely without leaking existence
    const missingRes = await resolveImportMediaSourceQueryParam(
      container,
      workspace.id,
      'foreign-source-id',
    );
    expect(missingRes.status).toBe('unavailable');
  });

  it('renders loading, error, unauthenticated gate, and ready queue/import states with RTL/LTR isolation', () => {
    const sampleWorkspace: Workspace = {
      id: 'ws-queue-render',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای کار تست',
      createdAtIso: '2026-12-06T10:00:00.000Z',
      updatedAtIso: '2026-12-06T10:00:00.000Z',
    };

    const loadingHtml = renderWithSession(
      createElement(ProcessingQueuePage),
      {sessionStatus: 'loading'},
    );
    expect(loadingHtml).toContain('در حال بازیابی فضای کار محلی');

    const errorHtml = renderWithSession(createElement(ProcessingQueuePage), {
      sessionStatus: 'error',
      sessionErrorCode: 'STORAGE_UNAVAILABLE',
      sessionErrorMessageFa: 'حافظه محلی در دسترس نیست.',
    });
    expect(errorHtml).toContain('خطا در دسترسی به فضای کار محلی');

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
          createdAtIso: '2026-12-06T10:00:00.000Z',
        },
        workspace: sampleWorkspace,
        isPresentationDemo: false,
      },
    };

    const queueHtml = renderWithSession(
      createElement(ProcessingQueuePage),
      readyOverrides,
    );
    expect(queueHtml).toContain('فهرست رونوشت‌های ذخیره‌شده');
    expect(queueHtml).toContain('Transcript Library · Persisted Transcripts');
    expect(queueHtml).toContain('نسخه‌های فعال');
    expect(queueHtml).toContain('نسخه‌های تاریخی');
    expect(queueHtml).toContain('بایگانی‌شده');
    expect(queueHtml).toContain('جدیدترین ثبت');
    expect(queueHtml).toContain('منابع بایگانی‌شده');

    const importHtml = renderWithSession(
      createElement(MediaImportPage),
      readyOverrides,
      ['/import?mediaSourceId=ms-sample'],
    );
    expect(importHtml).toContain('مرکز بارگذاری و ثبت رونوشت');
  });

  it('keeps Presentation layer completely decoupled from Repository imports and container repository calls', () => {
    const uiFiles = import.meta.glob(
      [
        '/src/features/**/*.{ts,tsx}',
        '/src/app/**/*.{ts,tsx}',
        '/src/shared/**/*.{ts,tsx}',
      ],
      {query: '?raw', import: 'default', eager: true},
    ) as Record<string, string>;

    const files = Object.entries(uiFiles);
    expect(files.length).toBeGreaterThan(0);

    for (const [filePath, source] of files) {
      expect(
        source,
        `${filePath} must not import repositories`,
      ).not.toMatch(/from\s+['"][^'"]*repositories[^'"]*['"]/);

      if (filePath !== '/src/app/providers/ContainerProvider.tsx') {
        expect(
          source,
          `${filePath} must not import infrastructure outside ContainerProvider`,
        ).not.toMatch(/from\s+['"][^'"]*infrastructure[^'"]*['"]/);
      }

      expect(
        source,
        `${filePath} must not access container.*Repository`,
      ).not.toMatch(/\bcontainer\.[A-Za-z0-9_]*Repository\b/);

      expect(
        source,
        `${filePath} must not directly reference repository container properties`,
      ).not.toMatch(
        /\.(mediaSourceRepository|transcriptRepository|transcriptSegmentRepository|deckRepository|vocabularyRepository|reviewRepository|authRepository)\b/,
      );
    }
  });

  it('loads only active non-archived workspace MediaSources via MediaLibraryUseCase.listActiveMediaSources', async () => {
    const {container, workspace} = await createSeededUiContainer();

    const activeImport = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'pasted-transcript',
        title: 'Active Target',
      },
      transcriptInput: {
        kind: 'text',
        language: 'en',
        text: 'Active line one.',
      },
      origin: 'pasted-text',
    });

    const archivedImport =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Archived Target',
        },
        transcriptInput: {
          kind: 'text',
          language: 'en',
          text: 'Archived line one.',
        },
        origin: 'pasted-text',
      });

    await executeArchiveMediaSourceAction(
      container,
      workspace.id,
      archivedImport.mediaSource.id,
    );

    const activeSources =
      await container.mediaLibraryUseCase.listActiveMediaSources(workspace.id);

    expect(activeSources.map((source) => source.id)).toEqual([
      activeImport.mediaSource.id,
    ]);
  });
});
