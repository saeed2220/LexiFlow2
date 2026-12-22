import {IDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  MediaLibraryUseCase,
  type WorkspaceTranscriptListItemDto,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  type AuthSessionState,
  type Deck,
  type IAuthRepository,
  type IDeckRepository,
  type IMediaSourceRepository,
  type ITranscriptRepository,
  type ITranscriptSegmentRepository,
  type IVocabularyRepository,
  type LexicalForm,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';
import {StorageError} from '../../src/infrastructure/database';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';

function createMockMediaLibraryHarness(options?: {
  session?: AuthSessionState;
}) {
  const ws1: Workspace = {
    id: 'ws-1',
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: 'Workspace 1',
    createdAtIso: '2026-12-05T08:00:00.000Z',
    updatedAtIso: '2026-12-05T08:00:00.000Z',
  };
  const ws2: Workspace = {
    id: 'ws-2',
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: 'Workspace 2',
    createdAtIso: '2026-12-05T08:00:00.000Z',
    updatedAtIso: '2026-12-05T08:00:00.000Z',
  };
  const profile: UserProfile = {
    id: 'profile-1',
    displayName: 'Guest',
    email: null,
    mode: 'guest',
    activeWorkspaceId: ws1.id,
    dailyGoalTarget: 20,
    createdAtIso: '2026-12-05T08:00:00.000Z',
  };

  let session: AuthSessionState = options?.session ?? {
    mode: 'guest',
    profile,
    workspace: ws1,
    isPresentationDemo: false,
  };

  const mediaSources = new Map<string, MediaSource>();
  const transcripts = new Map<string, Transcript>();
  const segments = new Map<string, TranscriptSegment[]>();
  const decks = new Map<string, Deck>();
  const vocabItems = new Map<string, VocabularyItem>();
  const occurrences = new Map<string, VocabularyOccurrence>();

  const authRepository: IAuthRepository = {
    restoreLocalSession: async () => session,
    getCurrentSession: async () => session,
    previewEnterGuestMode: async () => session,
    saveLocalGuestSession: async (nextProfile, nextWorkspace) => {
      session = {
        mode: 'guest',
        profile: nextProfile,
        workspace: nextWorkspace,
        isPresentationDemo: false,
      };
      return session;
    },
    previewSignIn: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: 'preview',
    }),
    previewSignUp: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: 'preview',
    }),
    previewPasswordReset: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'RECOVERY_PREVIEW',
      messageFa: 'preview',
    }),
    clearSession: async () => undefined,
  };

  const mediaSourceRepository: IMediaSourceRepository = {
    listByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(mediaSources.values()).filter(
        (m) => m.workspaceId === workspaceId,
      ),
    ),
    listActiveByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(mediaSources.values()).filter(
        (m) => m.workspaceId === workspaceId && !m.archive.isArchived,
      ),
    ),
    listByWorkspaceAndKind: vi.fn(async (workspaceId, kind) =>
      Array.from(mediaSources.values()).filter(
        (m) => m.workspaceId === workspaceId && m.kind === kind,
      ),
    ),
    findById: vi.fn(async (id) => mediaSources.get(id) ?? null),
    findByWorkspaceAndId: vi.fn(async (workspaceId, mediaSourceId) => {
      const found = mediaSources.get(mediaSourceId);
      return found && found.workspaceId === workspaceId ? found : null;
    }),
    findByWorkspaceAndSourceUrl: vi.fn(async () => null),
    saveMediaSource: vi.fn(async (mediaSource) => {
      mediaSources.set(mediaSource.id, mediaSource);
      return mediaSource;
    }),
    archiveMediaSource: vi.fn(
      async (workspaceId, mediaSourceId, archivedAtIso) => {
        const found = mediaSources.get(mediaSourceId);
        if (!found || found.workspaceId !== workspaceId) {
          return null;
        }
        const archived: MediaSource = {
          ...found,
          archive: createArchivedMetadata(archivedAtIso),
          updatedAtIso: archivedAtIso,
        };
        mediaSources.set(archived.id, archived);
        return archived;
      },
    ),
  };

  const transcriptRepository: ITranscriptRepository = {
    listByMediaSource: vi.fn(async (workspaceId, mediaSourceId, language) =>
      Array.from(transcripts.values()).filter(
        (t) =>
          t.workspaceId === workspaceId &&
          t.mediaSourceId === mediaSourceId &&
          (language === undefined || t.language === language),
      ),
    ),
    findById: vi.fn(async (id) => transcripts.get(id) ?? null),
    findByWorkspaceAndId: vi.fn(async (workspaceId, transcriptId) => {
      const found = transcripts.get(transcriptId);
      return found && found.workspaceId === workspaceId ? found : null;
    }),
    findActiveByMediaSource: vi.fn(async () => null),
    findByContentHash: vi.fn(async () => null),
    createTranscriptVersion: vi.fn(),
    activateTranscript: vi.fn(
      async (workspaceId, transcriptId, activatedAtIso) => {
        const target = transcripts.get(transcriptId);
        if (!target || target.workspaceId !== workspaceId) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'activateTranscript',
            'Not found',
          );
        }
        if (target.archive.isArchived) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'activateTranscript',
            'Archived',
          );
        }
        for (const sibling of transcripts.values()) {
          if (
            sibling.id !== target.id &&
            sibling.workspaceId === workspaceId &&
            sibling.mediaSourceId === target.mediaSourceId &&
            sibling.language === target.language &&
            sibling.isActiveVersion
          ) {
            transcripts.set(sibling.id, {
              ...sibling,
              isActiveVersion: false,
              updatedAtIso: activatedAtIso,
            });
          }
        }
        const activated: Transcript = {
          ...target,
          isActiveVersion: true,
          updatedAtIso: activatedAtIso,
        };
        transcripts.set(activated.id, activated);
        return activated;
      },
    ),
    archiveTranscript: vi.fn(
      async (workspaceId, transcriptId, archivedAtIso) => {
        const found = transcripts.get(transcriptId);
        if (!found || found.workspaceId !== workspaceId) {
          return null;
        }
        const archived: Transcript = {
          ...found,
          isActiveVersion: false,
          archive: createArchivedMetadata(archivedAtIso),
          updatedAtIso: archivedAtIso,
        };
        transcripts.set(archived.id, archived);
        return archived;
      },
    ),
  };

  const transcriptSegmentRepository: ITranscriptSegmentRepository = {
    listByTranscript: vi.fn(async (workspaceId, transcriptId) =>
      (segments.get(transcriptId) ?? []).filter(
        (seg) => seg.workspaceId === workspaceId,
      ),
    ),
    findById: vi.fn(async () => null),
    findByWorkspaceAndId: vi.fn(async () => null),
    listByTimeRange: vi.fn(async () => []),
    createSegmentsForTranscript: vi.fn(),
  };

  const deckRepository: IDeckRepository = {
    listByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(decks.values()).filter((d) => d.workspaceId === workspaceId),
    ),
    listActiveByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(decks.values()).filter(
        (d) => d.workspaceId === workspaceId && !d.archive.isArchived,
      ),
    ),
    findById: vi.fn(async (id) => decks.get(id) ?? null),
    findByWorkspaceAndId: vi.fn(async (workspaceId, deckId) => {
      const found = decks.get(deckId);
      return found && found.workspaceId === workspaceId ? found : null;
    }),
    saveDeck: vi.fn(async (deck) => deck),
    archiveDeck: vi.fn(async () => null),
  };

  const vocabularyRepository: IVocabularyRepository = {
    listByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(vocabItems.values()).filter(
        (v) => v.workspaceId === workspaceId,
      ),
    ),
    listActiveByWorkspace: vi.fn(async () => []),
    findById: vi.fn(async () => null),
    findByWorkspaceAndLexicalSense: vi.fn(async () => null),
    findLexicalFormById: vi.fn(async () => null),
    listLexicalFormsByIds: vi.fn(async () => []),
    findLexicalFormByNormalized: vi.fn(async () => null),
    saveLexicalForm: vi.fn(async (lf: LexicalForm) => lf),
    saveVocabularyItem: vi.fn(async (v) => v),
    archiveVocabularyItem: vi.fn(async () => null),
    findOccurrenceById: vi.fn(async (id) => occurrences.get(id) ?? null),
    listOccurrencesByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(occurrences.values()).filter(
        (occ) => occ.workspaceId === workspaceId,
      ),
    ),
    listOccurrencesByVocabularyItem: vi.fn(async (vocabId) =>
      Array.from(occurrences.values()).filter(
        (occ) => occ.vocabularyItemId === vocabId,
      ),
    ),
    listOccurrencesByTranscript: vi.fn(async (workspaceId, transcriptId) =>
      Array.from(occurrences.values()).filter(
        (occ) =>
          occ.workspaceId === workspaceId && occ.transcriptId === transcriptId,
      ),
    ),
    listOccurrencesBySegment: vi.fn(async (workspaceId, transcriptSegmentId) =>
      Array.from(occurrences.values()).filter(
        (occ) =>
          occ.workspaceId === workspaceId &&
          occ.transcriptSegmentId === transcriptSegmentId,
      ),
    ),
    saveOccurrence: vi.fn(async (occ) => occ),
  };

  const useCase = new MediaLibraryUseCase({
    authRepository,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    deckRepository,
    vocabularyRepository,
  });

  return {
    ws1,
    ws2,
    setSession: (next: AuthSessionState) => {
      session = next;
    },
    mediaSources,
    transcripts,
    segments,
    decks,
    vocabItems,
    occurrences,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    deckRepository,
    vocabularyRepository,
    useCase,
  };
}

function seedMediaSource(
  overrides: Partial<MediaSource> = {},
): MediaSource {
  return {
    id: 'ms-1',
    workspaceId: 'ws-1',
    title: 'Sample Podcast',
    kind: 'online-url',
    sourceUrl: 'https://example.com/podcast/1',
    localFileName: null,
    onlineMetadata: {
      providerName: 'ExampleCast',
      externalMediaId: 'ep-1',
      embedUrl: 'https://example.com/embed/1',
      embedSupport: 'embedded-player',
    },
    localMetadata: null,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-05T09:00:00.000Z',
    updatedAtIso: '2026-12-05T09:00:00.000Z',
    ...overrides,
  };
}

function seedTranscript(overrides: Partial<Transcript> = {}): Transcript {
  return {
    id: 'tr-1',
    workspaceId: 'ws-1',
    mediaSourceId: 'ms-1',
    language: 'en',
    format: 'srt',
    origin: 'file-import',
    versionNumber: 1,
    parentTranscriptId: null,
    isActiveVersion: true,
    contentHash: 'transcript-sha256-v1:' + 'a'.repeat(64),
    segmentCount: 1,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-05T09:05:00.000Z',
    updatedAtIso: '2026-12-05T09:05:00.000Z',
    ...overrides,
  };
}

describe('Stage 3.4B: MediaLibraryUseCase', () => {
  it('enforces workspace authorization before any repository read or write across all public methods', async () => {
    const h = createMockMediaLibraryHarness();
    const foreignMs = seedMediaSource({id: 'ms-foreign', workspaceId: h.ws2.id});
    const foreignTr = seedTranscript({
      id: 'tr-foreign',
      workspaceId: h.ws2.id,
      mediaSourceId: foreignMs.id,
    });
    h.mediaSources.set(foreignMs.id, foreignMs);
    h.transcripts.set(foreignTr.id, foreignTr);

    const assertNoRepoCalls = () => {
      expect(h.mediaSourceRepository.listByWorkspace).not.toHaveBeenCalled();
      expect(
        h.mediaSourceRepository.listActiveByWorkspace,
      ).not.toHaveBeenCalled();
      expect(h.mediaSourceRepository.findByWorkspaceAndId).not.toHaveBeenCalled();
      expect(h.mediaSourceRepository.saveMediaSource).not.toHaveBeenCalled();
      expect(h.mediaSourceRepository.archiveMediaSource).not.toHaveBeenCalled();
      expect(h.transcriptRepository.listByMediaSource).not.toHaveBeenCalled();
      expect(h.transcriptRepository.findByWorkspaceAndId).not.toHaveBeenCalled();
      expect(h.transcriptRepository.activateTranscript).not.toHaveBeenCalled();
      expect(h.transcriptRepository.archiveTranscript).not.toHaveBeenCalled();
      expect(
        h.transcriptSegmentRepository.listByTranscript,
      ).not.toHaveBeenCalled();
      expect(h.deckRepository.listByWorkspace).not.toHaveBeenCalled();
      expect(h.vocabularyRepository.listByWorkspace).not.toHaveBeenCalled();
      expect(
        h.vocabularyRepository.listOccurrencesByTranscript,
      ).not.toHaveBeenCalled();
    };

    // 1. Cross-workspace calls rejected with WORKSPACE_ACCESS_DENIED and zero repo calls
    const crossWorkspaceCalls: Array<() => Promise<unknown>> = [
      () => h.useCase.listActiveMediaSources(h.ws2.id),
      () => h.useCase.listWorkspaceTranscripts(h.ws2.id),
      () => h.useCase.getMediaSourceDetails(h.ws2.id, foreignMs.id),
      () => h.useCase.listTranscriptSegments(h.ws2.id, foreignTr.id),
      () =>
        h.useCase.activateTranscriptVersion({
          workspaceId: h.ws2.id,
          transcriptId: foreignTr.id,
        }),
      () =>
        h.useCase.inspectTranscriptArchiveImpact({
          workspaceId: h.ws2.id,
          transcriptId: foreignTr.id,
        }),
      () =>
        h.useCase.archiveTranscriptVersion({
          workspaceId: h.ws2.id,
          transcriptId: foreignTr.id,
        }),
      () =>
        h.useCase.inspectMediaSourceArchiveImpact({
          workspaceId: h.ws2.id,
          mediaSourceId: foreignMs.id,
        }),
      () =>
        h.useCase.archiveMediaSource({
          workspaceId: h.ws2.id,
          mediaSourceId: foreignMs.id,
        }),
      () =>
        h.useCase.updateMediaSourceMetadata({
          workspaceId: h.ws2.id,
          mediaSourceId: foreignMs.id,
          title: 'Hacked',
        }),
      () =>
        h.useCase.restoreMediaSource({
          workspaceId: h.ws2.id,
          mediaSourceId: foreignMs.id,
        }),
    ];

    for (const call of crossWorkspaceCalls) {
      await expect(call()).rejects.toMatchObject({
        name: 'LearningWorkflowError',
        code: 'WORKSPACE_ACCESS_DENIED',
      });
    }
    assertNoRepoCalls();

    // 2. Unauthenticated session rejected with SESSION_REQUIRED and zero repo calls
    h.setSession({
      mode: 'unauthenticated',
      profile: null,
      workspace: null,
      isPresentationDemo: false,
    });
    for (const call of crossWorkspaceCalls) {
      await expect(call()).rejects.toMatchObject({
        name: 'LearningWorkflowError',
        code: 'SESSION_REQUIRED',
      });
    }
    assertNoRepoCalls();

    // 3. Authorized workspace attempting to read/mutate foreign IDs receives NOT_FOUND (never leaks foreign records)
    const authed = createMockMediaLibraryHarness();
    authed.mediaSources.set(foreignMs.id, foreignMs);
    authed.transcripts.set(foreignTr.id, foreignTr);
    authed.segments.set(foreignTr.id, [
      {
        id: 'seg-foreign',
        workspaceId: h.ws2.id,
        transcriptId: foreignTr.id,
        segmentIndex: 0,
        startMs: 0,
        endMs: 1000,
        speaker: null,
        text: 'Secret foreign transcript line',
      },
    ]);

    await expect(
      authed.useCase.getMediaSourceDetails(h.ws1.id, foreignMs.id),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(
      authed.useCase.listTranscriptSegments(h.ws1.id, foreignTr.id),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(
      authed.useCase.activateTranscriptVersion({
        workspaceId: h.ws1.id,
        transcriptId: foreignTr.id,
      }),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(
      authed.useCase.archiveTranscriptVersion({
        workspaceId: h.ws1.id,
        transcriptId: foreignTr.id,
      }),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(
      authed.useCase.archiveMediaSource({
        workspaceId: h.ws1.id,
        mediaSourceId: foreignMs.id,
      }),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(
      authed.useCase.updateMediaSourceMetadata({
        workspaceId: h.ws1.id,
        mediaSourceId: foreignMs.id,
        title: 'Nope',
      }),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
    await expect(
      authed.useCase.restoreMediaSource({
        workspaceId: h.ws1.id,
        mediaSourceId: foreignMs.id,
      }),
    ).rejects.toMatchObject({code: 'NOT_FOUND'});
  });

  it('distinguishes Active, Historical, and Archived transcript states independently from MediaSource archive state and enforces bounded batching', async () => {
    const h = createMockMediaLibraryHarness();
    const activeMs = seedMediaSource({id: 'ms-active', title: 'Active Source'});
    const archivedMs = seedMediaSource({
      id: 'ms-archived',
      title: 'Archived Source',
      archive: createArchivedMetadata('2026-12-05T10:00:00.000Z'),
    });
    h.mediaSources.set(activeMs.id, activeMs);
    h.mediaSources.set(archivedMs.id, archivedMs);

    const tArchived = seedTranscript({
      id: 'tr-1',
      mediaSourceId: activeMs.id,
      versionNumber: 1,
      isActiveVersion: false,
      archive: createArchivedMetadata('2026-12-05T09:10:00.000Z'),
      createdAtIso: '2026-12-05T09:01:00.000Z',
    });
    const tHistorical = seedTranscript({
      id: 'tr-2',
      mediaSourceId: activeMs.id,
      versionNumber: 2,
      parentTranscriptId: tArchived.id,
      isActiveVersion: false,
      createdAtIso: '2026-12-05T09:02:00.000Z',
    });
    const tActiveOnArchivedSource = seedTranscript({
      id: 'tr-3',
      mediaSourceId: archivedMs.id,
      versionNumber: 1,
      isActiveVersion: true,
      createdAtIso: '2026-12-05T09:03:00.000Z',
    });
    h.transcripts.set(tArchived.id, tArchived);
    h.transcripts.set(tHistorical.id, tHistorical);
    h.transcripts.set(tActiveOnArchivedSource.id, tActiveOnArchivedSource);

    // Seed 12 extra sources to verify bounded batching across >10 MediaSources
    for (let i = 0; i < 12; i += 1) {
      const extraMs = seedMediaSource({id: `ms-extra-${i}`, title: `Extra ${i}`});
      h.mediaSources.set(extraMs.id, extraMs);
      const extraTr = seedTranscript({
        id: `tr-extra-${i}`,
        mediaSourceId: extraMs.id,
        createdAtIso: '2026-12-05T08:30:00.000Z',
      });
      h.transcripts.set(extraTr.id, extraTr);
    }

    const listed = await h.useCase.listWorkspaceTranscripts(h.ws1.id);
    expect(listed).toHaveLength(15);

    const byId = new Map<string, WorkspaceTranscriptListItemDto>(
      listed.map((item) => [item.transcript.id, item]),
    );

    expect(byId.get('tr-1')).toMatchObject({
      transcriptState: 'archived',
      isTranscriptArchived: true,
      isActiveVersion: false,
      mediaSourceState: 'active',
      isMediaSourceArchived: false,
    });
    expect(byId.get('tr-2')).toMatchObject({
      transcriptState: 'historical',
      isTranscriptArchived: false,
      isActiveVersion: false,
      mediaSourceState: 'active',
      isMediaSourceArchived: false,
    });
    // Archived MediaSource can independently hold an active Transcript
    expect(byId.get('tr-3')).toMatchObject({
      transcriptState: 'active',
      isTranscriptArchived: false,
      isActiveVersion: true,
      mediaSourceState: 'archived',
      isMediaSourceArchived: true,
    });

    h.segments.set(tActiveOnArchivedSource.id, [
      {
        id: 'seg-3-0',
        workspaceId: h.ws1.id,
        transcriptId: tActiveOnArchivedSource.id,
        segmentIndex: 0,
        startMs: 0,
        endMs: 1500,
        speaker: 'Host',
        text: 'Welcome back.',
      },
    ]);

    const segDetails = await h.useCase.listTranscriptSegments(
      h.ws1.id,
      tActiveOnArchivedSource.id,
    );
    expect(segDetails.mediaSourceState).toBe('archived');
    expect(segDetails.transcriptState).toBe('active');
    expect(segDetails.segments).toHaveLength(1);
    expect(segDetails.segments[0]?.text).toBe('Welcome back.');
  });

  it('activates historical transcripts atomically, blocks archived transcripts and archived MediaSources, and propagates repo failures cleanly', async () => {
    const h = createMockMediaLibraryHarness();
    const activeMs = seedMediaSource({id: 'ms-1'});
    const archivedMs = seedMediaSource({
      id: 'ms-archived',
      archive: createArchivedMetadata('2026-12-05T10:00:00.000Z'),
    });
    h.mediaSources.set(activeMs.id, activeMs);
    h.mediaSources.set(archivedMs.id, archivedMs);

    const v1 = seedTranscript({
      id: 'tr-v1',
      mediaSourceId: activeMs.id,
      versionNumber: 1,
      isActiveVersion: false,
    });
    const v2 = seedTranscript({
      id: 'tr-v2',
      mediaSourceId: activeMs.id,
      versionNumber: 2,
      parentTranscriptId: v1.id,
      isActiveVersion: true,
    });
    const v3Archived = seedTranscript({
      id: 'tr-v3-arch',
      mediaSourceId: activeMs.id,
      versionNumber: 3,
      parentTranscriptId: v2.id,
      isActiveVersion: false,
      archive: createArchivedMetadata('2026-12-05T11:00:00.000Z'),
    });
    const onArchivedSource = seedTranscript({
      id: 'tr-on-arch-ms',
      mediaSourceId: archivedMs.id,
      versionNumber: 1,
      isActiveVersion: false,
    });
    h.transcripts.set(v1.id, v1);
    h.transcripts.set(v2.id, v2);
    h.transcripts.set(v3Archived.id, v3Archived);
    h.transcripts.set(onArchivedSource.id, onArchivedSource);

    // Rejects archived Transcript
    await expect(
      h.useCase.activateTranscriptVersion({
        workspaceId: h.ws1.id,
        transcriptId: v3Archived.id,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    // Rejects activation when parent MediaSource is archived & does not restore it
    await expect(
      h.useCase.activateTranscriptVersion({
        workspaceId: h.ws1.id,
        transcriptId: onArchivedSource.id,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});
    expect(h.mediaSources.get(archivedMs.id)?.archive.isArchived).toBe(true);
    expect(h.transcriptRepository.activateTranscript).not.toHaveBeenCalled();

    // Activates historical v1 and deactivates v2
    const activated = await h.useCase.activateTranscriptVersion({
      workspaceId: h.ws1.id,
      transcriptId: v1.id,
    });
    expect(activated.transcriptState).toBe('active');
    expect(h.transcripts.get(v1.id)?.isActiveVersion).toBe(true);
    expect(h.transcripts.get(v2.id)?.isActiveVersion).toBe(false);

    // Repository failure propagates cleanly without false success
    vi.mocked(h.transcriptRepository.activateTranscript).mockRejectedValueOnce(
      new StorageError(
        'TRANSACTION_ABORTED',
        'activateTranscript',
        'Simulated abort',
      ),
    );
    await expect(
      h.useCase.activateTranscriptVersion({
        workspaceId: h.ws1.id,
        transcriptId: v2.id,
      }),
    ).rejects.toMatchObject({
      name: 'LearningWorkflowError',
      code: 'STORAGE_ERROR',
      storageCode: 'TRANSACTION_ABORTED',
    });
    expect(h.transcripts.get(v2.id)?.isActiveVersion).toBe(false);
  });

  it('inspects and archives active/historical transcripts idempotently without auto-promoting siblings or altering archivedAtIso', async () => {
    const h = createMockMediaLibraryHarness();
    const ms = seedMediaSource({id: 'ms-1'});
    h.mediaSources.set(ms.id, ms);

    const v1Historical = seedTranscript({
      id: 'tr-v1',
      mediaSourceId: ms.id,
      versionNumber: 1,
      isActiveVersion: false,
    });
    const v2Active = seedTranscript({
      id: 'tr-v2',
      mediaSourceId: ms.id,
      versionNumber: 2,
      parentTranscriptId: v1Historical.id,
      isActiveVersion: true,
    });
    h.transcripts.set(v1Historical.id, v1Historical);
    h.transcripts.set(v2Active.id, v2Active);

    const vocab1: VocabularyItem = {
      id: 'vocab-1',
      workspaceId: h.ws1.id,
      lexicalFormId: 'lf-1',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'نمونه',
      category: 'word',
      cefrLevel: 'A2',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T09:00:00.000Z',
      updatedAtIso: '2026-12-05T09:00:00.000Z',
    };
    const occ1: VocabularyOccurrence = {
      id: 'occ-1',
      workspaceId: h.ws1.id,
      vocabularyItemId: vocab1.id,
      transcriptId: v2Active.id,
      transcriptSegmentId: 'seg-1',
      startOffset: 0,
      endOffset: 5,
      contextSnippetEn: 'Hello world',
      contextTranslationFa: null,
      createdAtIso: '2026-12-05T09:10:00.000Z',
    };
    h.vocabItems.set(vocab1.id, vocab1);
    h.occurrences.set(occ1.id, occ1);

    const impact = await h.useCase.inspectTranscriptArchiveImpact({
      workspaceId: h.ws1.id,
      transcriptId: v2Active.id,
    });
    expect(impact).toMatchObject({
      transcriptId: v2Active.id,
      versionNumber: 2,
      isCurrentlyActive: true,
      isAlreadyArchived: false,
      nonArchivedSiblingCount: 1,
      willLeaveSourceWithoutActiveTranscript: true,
      linkedVocabularyOccurrenceCount: 1,
    });

    const archivedActive = await h.useCase.archiveTranscriptVersion({
      workspaceId: h.ws1.id,
      transcriptId: v2Active.id,
    });
    expect(archivedActive.status).toBe('archived');
    expect(archivedActive.wasActiveVersion).toBe(true);
    expect(archivedActive.transcript.isActiveVersion).toBe(false);
    expect(archivedActive.transcript.archive.isArchived).toBe(true);
    const originalArchivedAt = archivedActive.transcript.archive.archivedAtIso;
    expect(originalArchivedAt).not.toBeNull();

    // v1Historical is NOT auto-promoted; parent lineage and occurrences remain intact
    expect(h.transcripts.get(v1Historical.id)?.isActiveVersion).toBe(false);
    expect(h.transcripts.get(v2Active.id)?.parentTranscriptId).toBe(
      v1Historical.id,
    );
    expect(h.occurrences.get(occ1.id)).toEqual(occ1);

    // Repeated archive is idempotent and does NOT overwrite archivedAtIso
    const repeated = await h.useCase.archiveTranscriptVersion({
      workspaceId: h.ws1.id,
      transcriptId: v2Active.id,
    });
    expect(repeated.status).toBe('already-archived');
    expect(repeated.transcript.archive.archivedAtIso).toBe(originalArchivedAt);
    expect(h.transcriptRepository.archiveTranscript).toHaveBeenCalledTimes(1);

    // Archiving historical version also succeeds cleanly
    const archivedHistorical = await h.useCase.archiveTranscriptVersion({
      workspaceId: h.ws1.id,
      transcriptId: v1Historical.id,
    });
    expect(archivedHistorical.status).toBe('archived');
    expect(archivedHistorical.wasActiveVersion).toBe(false);
  });

  it('rejects strict metadata mutation attempts and updates only MediaSource title while preserving archive and protected fields', async () => {
    const h = createMockMediaLibraryHarness();
    const localMs = seedMediaSource({
      id: 'ms-local-archived',
      title: 'Original Local Title',
      kind: 'local-media',
      sourceUrl: null,
      localFileName: 'lecture.mp4',
      onlineMetadata: null,
      localMetadata: {
        mimeType: 'video/mp4',
        byteSize: 4096,
        lastModifiedMs: 1700000000000,
        durationMs: 120_000,
        contentFingerprintSha256: 'b'.repeat(64),
        fingerprintAlgorithm: 'partial-sha256-v1',
      },
      archive: createArchivedMetadata('2026-12-05T10:30:00.000Z'),
    });
    h.mediaSources.set(localMs.id, localMs);

    // Invalid titles rejected
    await expect(
      h.useCase.updateMediaSourceMetadata({
        workspaceId: h.ws1.id,
        mediaSourceId: localMs.id,
        title: '   ',
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    await expect(
      h.useCase.updateMediaSourceMetadata({
        workspaceId: h.ws1.id,
        mediaSourceId: localMs.id,
        title: 'x'.repeat(201),
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    // Strict schema rejects any forbidden fields passed via untyped/malicious payloads
    await expect(
      h.useCase.updateMediaSourceMetadata({
        workspaceId: h.ws1.id,
        mediaSourceId: localMs.id,
        title: 'Renamed',
        archive: ACTIVE_ARCHIVE_METADATA,
      } as unknown as Parameters<typeof h.useCase.updateMediaSourceMetadata>[0]),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    await expect(
      h.useCase.updateMediaSourceMetadata({
        workspaceId: h.ws1.id,
        mediaSourceId: localMs.id,
        title: 'Renamed',
        kind: 'online-url',
        sourceUrl: 'https://evil.example/video',
      } as unknown as Parameters<typeof h.useCase.updateMediaSourceMetadata>[0]),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    // Valid title update preserves archived state and every protected field
    const updated = await h.useCase.updateMediaSourceMetadata({
      workspaceId: h.ws1.id,
      mediaSourceId: localMs.id,
      title: '  Renamed Local Lecture  ',
    });

    expect(updated.mediaSourceState).toBe('archived');
    expect(updated.mediaSource.title).toBe('Renamed Local Lecture');
    expect(updated.mediaSource.archive).toEqual(localMs.archive);
    expect(updated.mediaSource.kind).toBe('local-media');
    expect(updated.mediaSource.localFileName).toBe('lecture.mp4');
    expect(updated.mediaSource.localMetadata).toEqual(localMs.localMetadata);
    expect(updated.mediaSource.createdAtIso).toBe(localMs.createdAtIso);
  });

  it('archives and restores MediaSource idempotently while preserving all child transcripts, occurrences, and deck links', async () => {
    const h = createMockMediaLibraryHarness();
    const ms = seedMediaSource({id: 'ms-1', title: 'Podcast Episode'});
    h.mediaSources.set(ms.id, ms);

    const trActive = seedTranscript({
      id: 'tr-1',
      mediaSourceId: ms.id,
      versionNumber: 1,
      isActiveVersion: true,
    });
    const trHistorical = seedTranscript({
      id: 'tr-2',
      mediaSourceId: ms.id,
      versionNumber: 2,
      parentTranscriptId: trActive.id,
      isActiveVersion: false,
    });
    h.transcripts.set(trActive.id, trActive);
    h.transcripts.set(trHistorical.id, trHistorical);

    const deckActive: Deck = {
      id: 'deck-1',
      workspaceId: h.ws1.id,
      title: 'Episode Deck',
      description: '',
      mediaSourceId: ms.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T09:20:00.000Z',
      updatedAtIso: '2026-12-05T09:20:00.000Z',
    };
    h.decks.set(deckActive.id, deckActive);

    const impact = await h.useCase.inspectMediaSourceArchiveImpact({
      workspaceId: h.ws1.id,
      mediaSourceId: ms.id,
    });
    expect(impact).toMatchObject({
      mediaSourceId: ms.id,
      mediaSourceKind: 'online-url',
      mediaSourceState: 'active',
      isAlreadyArchived: false,
      transcriptCounts: {
        total: 2,
        active: 1,
        historical: 1,
        archived: 0,
      },
      linkedDeckCount: 1,
      activeLinkedDeckCount: 1,
      archivedLinkedDeckCount: 0,
      blocksNewTranscriptVersionsWhileArchived: true,
      unavailableDependentCounts: {
        aiJobs: 'unavailable-no-repository-contract',
      },
    });

    const archived = await h.useCase.archiveMediaSource({
      workspaceId: h.ws1.id,
      mediaSourceId: ms.id,
    });
    expect(archived.status).toBe('archived');
    expect(archived.mediaSource.archive.isArchived).toBe(true);
    const archivedAtIso = archived.mediaSource.archive.archivedAtIso;

    // Child transcripts and deck link untouched
    expect(h.transcripts.get(trActive.id)?.archive.isArchived).toBe(false);
    expect(h.transcripts.get(trActive.id)?.isActiveVersion).toBe(true);
    expect(h.decks.get(deckActive.id)?.mediaSourceId).toBe(ms.id);

    // Repeated archive preserves original archivedAtIso
    const repeatedArchive = await h.useCase.archiveMediaSource({
      workspaceId: h.ws1.id,
      mediaSourceId: ms.id,
    });
    expect(repeatedArchive.status).toBe('already-archived');
    expect(repeatedArchive.mediaSource.archive.archivedAtIso).toBe(
      archivedAtIso,
    );
    expect(h.mediaSourceRepository.archiveMediaSource).toHaveBeenCalledTimes(1);

    // Restore archived MediaSource
    const restored = await h.useCase.restoreMediaSource({
      workspaceId: h.ws1.id,
      mediaSourceId: ms.id,
    });
    expect(restored.status).toBe('restored');
    expect(restored.mediaSource.archive).toEqual(ACTIVE_ARCHIVE_METADATA);
    expect(restored.mediaSource.sourceUrl).toBe(ms.sourceUrl);
    expect(restored.mediaSource.onlineMetadata).toEqual(ms.onlineMetadata);
    expect(restored.mediaSource.createdAtIso).toBe(ms.createdAtIso);

    // Child transcript states and deck links unchanged by restore
    expect(h.transcripts.get(trActive.id)?.isActiveVersion).toBe(true);
    expect(h.transcripts.get(trHistorical.id)?.isActiveVersion).toBe(false);
    expect(h.decks.get(deckActive.id)?.mediaSourceId).toBe(ms.id);

    // Repeated restore on active MediaSource is idempotent without writing again
    vi.mocked(h.mediaSourceRepository.saveMediaSource).mockClear();
    const alreadyActive = await h.useCase.restoreMediaSource({
      workspaceId: h.ws1.id,
      mediaSourceId: ms.id,
    });
    expect(alreadyActive.status).toBe('already-active');
    expect(h.mediaSourceRepository.saveMediaSource).not.toHaveBeenCalled();
  });

  it('resolves cleanly from DI container without IndexedDB and integrates end-to-end with fake-indexeddb and Backup V2', async () => {
    const nullIdbContainer = createApplicationContainer({
      indexedDbFactory: null,
    });
    expect(nullIdbContainer.mediaLibraryUseCase).toBeInstanceOf(
      MediaLibraryUseCase,
    );
    expect(await nullIdbContainer.storageService.isAvailable()).toBe(false);

    const container = createApplicationContainer({
      indexedDbFactory: new IDBFactory(),
    });
    const session =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const workspaceId = session.workspace!.id;

    // 1. Import v1 and v2 transcripts on an online MediaSource
    const v1Import = await container.transcriptImportUseCase.importTranscript({
      workspaceId,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: 'Lesson One',
        sourceUrl: 'https://example.com/lessons/1',
        onlineMetadata: {
          providerName: 'Example',
          externalMediaId: 'lesson-1',
          embedUrl: null,
          embedSupport: 'external-link-only',
        },
      },
      transcriptInput: {
        kind: 'text',
        language: 'en',
        text: '1\n00:00:00,000 --> 00:00:02,000\nFirst version phrase.',
      },
      origin: 'file-import',
    });

    const v2Import = await container.transcriptImportUseCase.importTranscript({
      workspaceId,
      target: {
        mode: 'attach-to-existing',
        mediaSourceId: v1Import.mediaSource.id,
      },
      transcriptInput: {
        kind: 'text',
        language: 'en',
        text: '1\n00:00:00,000 --> 00:00:02,000\nSecond version phrase.',
      },
      origin: 'file-import',
      isActiveVersion: true,
    });

    // Link a Deck and a VocabularyOccurrence to v2
    const deck = await container.deckRepository.saveDeck({
      id: container.idGenerator.nextId(),
      workspaceId,
      title: 'Lesson 1 Deck',
      description: 'Linked deck',
      mediaSourceId: v1Import.mediaSource.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T12:00:00.000Z',
      updatedAtIso: '2026-12-05T12:00:00.000Z',
    });
    const vocabEntry = await container.vocabularyUseCase.createVocabularyItem({
      workspaceId,
      writtenForm: 'phrase',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'عبارت',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
    });
    await container.vocabularyRepository.saveOccurrence({
      id: container.idGenerator.nextId(),
      workspaceId,
      vocabularyItemId: vocabEntry.item.id,
      transcriptId: v2Import.transcript.id,
      transcriptSegmentId: v2Import.segments[0]!.id,
      startOffset: 15,
      endOffset: 21,
      contextSnippetEn: 'Second version phrase.',
      contextTranslationFa: null,
      createdAtIso: '2026-12-05T12:01:00.000Z',
    });

    // 2. Query details & impact
    const details = await container.mediaLibraryUseCase.getMediaSourceDetails(
      workspaceId,
      v1Import.mediaSource.id,
    );
    expect(details.transcriptCounts).toEqual({
      total: 2,
      active: 1,
      historical: 1,
      archived: 0,
    });
    expect(details.activeTranscriptId).toBe(v2Import.transcript.id);
    expect(details.linkedDeckCount).toBe(1);

    const v2Impact =
      await container.mediaLibraryUseCase.inspectTranscriptArchiveImpact({
        workspaceId,
        transcriptId: v2Import.transcript.id,
      });
    expect(v2Impact.linkedVocabularyOccurrenceCount).toBe(1);
    expect(v2Impact.willLeaveSourceWithoutActiveTranscript).toBe(true);

    // 3. Switch active back to v1, then archive MediaSource
    await container.mediaLibraryUseCase.activateTranscriptVersion({
      workspaceId,
      transcriptId: v1Import.transcript.id,
    });
    await container.mediaLibraryUseCase.archiveMediaSource({
      workspaceId,
      mediaSourceId: v1Import.mediaSource.id,
    });

    // 4. Archived MediaSource blocks activation & new imports, permits title edit, then restores cleanly
    await expect(
      container.mediaLibraryUseCase.activateTranscriptVersion({
        workspaceId,
        transcriptId: v2Import.transcript.id,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    const renamedWhileArchived =
      await container.mediaLibraryUseCase.updateMediaSourceMetadata({
        workspaceId,
        mediaSourceId: v1Import.mediaSource.id,
        title: 'Lesson One (Updated)',
      });
    expect(renamedWhileArchived.mediaSourceState).toBe('archived');
    expect(renamedWhileArchived.mediaSource.title).toBe('Lesson One (Updated)');

    const restoredSource =
      await container.mediaLibraryUseCase.restoreMediaSource({
        workspaceId,
        mediaSourceId: v1Import.mediaSource.id,
      });
    expect(restoredSource.status).toBe('restored');
    expect(restoredSource.mediaSourceState).toBe('active');

    // Now v2 activation works again
    const reactivatedV2 =
      await container.mediaLibraryUseCase.activateTranscriptVersion({
        workspaceId,
        transcriptId: v2Import.transcript.id,
      });
    expect(reactivatedV2.transcriptState).toBe('active');

    // Archive v1 historical cleanly
    await container.mediaLibraryUseCase.archiveTranscriptVersion({
      workspaceId,
      transcriptId: v1Import.transcript.id,
    });

    // Backup V2 export preserves full referential integrity after all lifecycle operations
    const backup = await container.localBackupUseCase.exportBackup();
    expect(backup.document.integrity.counts.mediaSources).toBe(1);
    expect(backup.document.integrity.counts.transcripts).toBe(2);
    expect(backup.document.integrity.counts.decks).toBe(1);
    expect(backup.document.data.decks[0]?.id).toBe(deck.id);
    expect(backup.document.data.decks[0]?.mediaSourceId).toBe(
      v1Import.mediaSource.id,
    );
  });

  it('listActiveMediaSources validates input with Zod, enforces workspace auth, and filters archived or foreign sources', async () => {
    const h = createMockMediaLibraryHarness();
    const activeOwned = seedMediaSource({
      id: 'ms-active',
      workspaceId: h.ws1.id,
      title: 'Active Owned',
      archive: ACTIVE_ARCHIVE_METADATA,
    });
    const archivedOwned = seedMediaSource({
      id: 'ms-archived',
      workspaceId: h.ws1.id,
      title: 'Archived Owned',
      archive: createArchivedMetadata('2026-12-06T09:00:00.000Z'),
    });
    const foreignSource = seedMediaSource({
      id: 'ms-foreign',
      workspaceId: h.ws2.id,
      title: 'Foreign Active',
      archive: ACTIVE_ARCHIVE_METADATA,
    });

    await expect(h.useCase.listActiveMediaSources('   ')).rejects.toMatchObject(
      {
        name: 'LearningWorkflowError',
        code: 'INVALID_INPUT',
      },
    );
    expect(h.mediaSourceRepository.listActiveByWorkspace).not.toHaveBeenCalled();

    vi.mocked(h.mediaSourceRepository.listActiveByWorkspace).mockResolvedValueOnce([
      activeOwned,
      archivedOwned,
      foreignSource,
    ]);

    const result = await h.useCase.listActiveMediaSources(h.ws1.id);
    expect(h.mediaSourceRepository.listActiveByWorkspace).toHaveBeenCalledWith(
      h.ws1.id,
    );
    expect(result.map((item) => item.id)).toEqual(['ms-active']);
  });
});
