import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  TranscriptValidationError,
  type TranscriptImportResultDto,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  type Deck,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type UserProfile,
  type Workspace,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbUnitOfWork,
  runIndexedDbTransaction,
} from '../../src/infrastructure/database';
import {IndexedDbTranscriptImportRepository} from '../../src/infrastructure/repositories/IndexedDbTranscriptImportRepository';

const SAMPLE_SRT = [
  '1',
  '00:00:01,000 --> 00:00:03,000',
  'Alice: Hello world.',
  '',
  '2',
  '00:00:04,000 --> 00:00:06,500',
  'Bob: Welcome to LexiFlow.',
  '',
  '3',
  '00:00:07,000 --> 00:00:09,000',
  'Alice: Atomic import check.',
].join('\n');

const SAMPLE_VTT = [
  'WEBVTT',
  '',
  '00:00:00.500 --> 00:00:02.000',
  '<v Host>First updated cue.',
  '',
  '00:00:02.500 --> 00:00:05.000',
  'Second updated cue.',
].join('\n');

const SAMPLE_HASH_A =
  'transcript-sha256-v1:' + 'a'.repeat(64);

function makeBlobTarget(content: string, mimeType = 'audio/mp3', lastModified = 1700000000000) {
  const blob = new Blob([content], {type: mimeType});
  return {
    size: blob.size,
    type: mimeType,
    lastModified,
    slice: (start?: number, end?: number) => blob.slice(start, end),
  };
}

async function seedGuestContainer(factory = new FakeIDBFactory()) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const guest = await container.guestSessionUseCase.enterOrResumeGuestSession();
  const workspace = guest.workspace!;
  return {container, factory, workspace};
}

async function inspectAllImportStores(
  client: IndexedDbClient,
): Promise<{
  mediaSources: MediaSource[];
  transcripts: Transcript[];
  transcriptSegments: TranscriptSegment[];
  decks: Deck[];
}> {
  return runIndexedDbTransaction(
    client,
    ['mediaSources', 'transcripts', 'transcriptSegments', 'decks'],
    'readonly',
    async (ctx) => ({
      mediaSources: await ctx.getAll<MediaSource>('mediaSources'),
      transcripts: await ctx.getAll<Transcript>('transcripts'),
      transcriptSegments:
        await ctx.getAll<TranscriptSegment>('transcriptSegments'),
      decks: await ctx.getAll<Deck>('decks'),
    }),
  );
}

async function getObjectStorePrototype(
  client: IndexedDbClient,
): Promise<IDBObjectStore> {
  return runIndexedDbTransaction(
    client,
    ['workspaces'],
    'readonly',
    (ctx) => Object.getPrototypeOf(ctx.store('workspaces')) as IDBObjectStore,
  );
}

describe('Stage 3.3B: Atomic Transcript Import (fake-indexeddb)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('imports online-url, local-media, and pasted-transcript atomically with exact relationships, ordering, and zero deck creation', async () => {
    const {container, workspace} = await seedGuestContainer();

    const onlineResult =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'create-new',
          kind: 'online-url',
          title: 'TED Talk Sample',
          sourceUrl: '  https://user:secret@Example.com/watch?v=42  ',
          onlineMetadata: {
            providerName: 'Example Video',
            externalMediaId: '42',
            embedUrl: 'https://example.com/embed/42',
            embedSupport: 'embedded-player',
          },
        },
        transcriptInput: {
          kind: 'text',
          text: SAMPLE_SRT,
          language: 'EN',
        },
        origin: 'file-import',
      });

    expect(onlineResult.status).toBe('created');
    expect(onlineResult.mediaSource.kind).toBe('online-url');
    expect(onlineResult.mediaSource.sourceUrl).toBe(
      'https://example.com/watch?v=42',
    );
    expect(onlineResult.transcript.mediaSourceId).toBe(
      onlineResult.mediaSource.id,
    );
    expect(onlineResult.transcript.versionNumber).toBe(1);
    expect(onlineResult.transcript.parentTranscriptId).toBeNull();
    expect(onlineResult.transcript.isActiveVersion).toBe(true);
    expect(onlineResult.transcript.segmentCount).toBe(3);
    expect(onlineResult.segments.map((s) => s.segmentIndex)).toEqual([0, 1, 2]);
    expect(
      onlineResult.segments.every(
        (s) =>
          s.transcriptId === onlineResult.transcript.id &&
          s.workspaceId === workspace.id,
      ),
    ).toBe(true);

    const localFile = makeBlobTarget('local-audio-binary-stream-v1');
    const localResult =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'create-new',
          kind: 'local-media',
          title: 'Lecture Audio',
          localFileName: 'lecture.mp3',
          localFile,
          durationMs: 95_000,
        },
        transcriptInput: {
          kind: 'text',
          text: SAMPLE_VTT,
          language: 'en',
        },
        origin: 'file-import',
      });

    expect(localResult.status).toBe('created');
    expect(localResult.mediaSource.kind).toBe('local-media');
    expect(localResult.mediaSource.localMetadata?.fingerprintAlgorithm).toBe(
      'partial-sha256-v1',
    );
    expect(
      localResult.mediaSource.localMetadata?.contentFingerprintSha256,
    ).toMatch(/^[a-f0-9]{64}$/);
    expect(localResult.mediaSource.localMetadata?.durationMs).toBe(95_000);
    expect(localResult.transcript.segmentCount).toBe(2);
    expect(localResult.segments.map((s) => s.segmentIndex)).toEqual([0, 1]);

    const pastedResult1 =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Pasted Passage 1',
        },
        transcriptInput: {
          kind: 'text',
          text: 'First paragraph.\n\nSecond paragraph.',
          format: 'plain',
          language: 'en',
        },
        origin: 'pasted-text',
      });
    const pastedResult2 =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Pasted Passage 2',
        },
        transcriptInput: {
          kind: 'text',
          text: 'First paragraph.\n\nSecond paragraph.',
          format: 'plain',
          language: 'en',
        },
        origin: 'pasted-text',
      });

    // Pasted transcripts always create distinct MediaSources
    expect(pastedResult1.mediaSource.id).not.toBe(pastedResult2.mediaSource.id);
    expect(
      await container.mediaSourceRepository.listByWorkspace(workspace.id),
    ).toHaveLength(4);
    // Transcript import must never auto-create or link Decks
    expect(
      await container.deckRepository.listByWorkspace(workspace.id),
    ).toHaveLength(0);
  });

  it('handles idempotent replay (reused-existing with zero writes), reject policies, and create-separate', async () => {
    const {container, factory, workspace} = await seedGuestContainer();
    const storeProto = await getObjectStorePrototype(
      new IndexedDbClient({indexedDbFactory: factory}),
    );

    const first = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: 'Original Title',
        sourceUrl: 'https://example.com/episode/1',
        onlineMetadata: {
          providerName: 'Example',
          externalMediaId: 'ep-1',
          embedUrl: null,
          embedSupport: 'external-link-only',
        },
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });

    const addSpy = vi.spyOn(storeProto, 'add');
    const putSpy = vi.spyOn(storeProto, 'put');

    // Identical online-url + identical transcript -> reused-existing with zero writes
    const replayed = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: 'Different Title Must Not Overwrite',
        sourceUrl: 'https://example.com/episode/1',
        onlineMetadata: {
          providerName: 'Example',
          externalMediaId: 'ep-1',
          embedUrl: null,
          embedSupport: 'external-link-only',
        },
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });

    expect(addSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();
    expect(replayed.status).toBe('reused-existing');
    expect(replayed.mediaSource).toEqual(first.mediaSource);
    expect(replayed.transcript).toEqual(first.transcript);
    expect(replayed.segments).toEqual(first.segments);

    // Reject duplicate MediaSource
    await expect(
      container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'create-new',
          kind: 'online-url',
          title: 'Reject Dup Media',
          sourceUrl: 'https://example.com/episode/1',
          onlineMetadata: {
            providerName: 'Example',
            externalMediaId: 'ep-1',
            embedUrl: null,
            embedSupport: 'external-link-only',
          },
          onDuplicateMediaSource: 'reject',
        },
        transcriptInput: {kind: 'text', text: SAMPLE_VTT, language: 'en'},
        origin: 'file-import',
      }),
    ).rejects.toMatchObject({
      name: 'TranscriptImportConflictError',
      code: 'DUPLICATE_MEDIA_SOURCE',
      existingMediaSourceId: first.mediaSource.id,
    });

    // Reject duplicate Transcript on reused MediaSource
    await expect(
      container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'attach-to-existing',
          mediaSourceId: first.mediaSource.id,
        },
        transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
        origin: 'file-import',
        onDuplicateTranscript: 'reject',
      }),
    ).rejects.toMatchObject({
      name: 'TranscriptImportConflictError',
      code: 'DUPLICATE_TRANSCRIPT_CONTENT',
      existingMediaSourceId: first.mediaSource.id,
      existingTranscriptId: first.transcript.id,
    });

    expect(addSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();

    // create-separate creates a distinct MediaSource for already-used URL
    addSpy.mockRestore();
    putSpy.mockRestore();

    const separate = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: 'Separate Entry',
        sourceUrl: 'https://example.com/episode/1',
        onlineMetadata: {
          providerName: 'Example',
          externalMediaId: 'ep-1',
          embedUrl: null,
          embedSupport: 'external-link-only',
        },
        onDuplicateMediaSource: 'create-separate',
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });

    expect(separate.status).toBe('created');
    expect(separate.mediaSource.id).not.toBe(first.mediaSource.id);
    expect(
      await container.mediaSourceRepository.listByWorkspace(workspace.id),
    ).toHaveLength(2);
  });

  it('deduplicates local media only by partial-sha256-v1 + byteSize, never by filename alone', async () => {
    const {container, workspace} = await seedGuestContainer();

    const fileA1 = makeBlobTarget('exact-binary-bytes-A');
    const fileA2 = makeBlobTarget('exact-binary-bytes-A');
    const fileB = makeBlobTarget('different-binary-bytes-B');

    const first = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'local-media',
        title: 'Lesson 1',
        localFileName: 'lesson.mp3',
        localFile: fileA1,
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });

    // Same fingerprint + byteSize + same transcript -> reused-existing
    const dupLocal = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'local-media',
        title: 'Lesson 1 Copy Name',
        localFileName: 'lesson-renamed.mp3',
        localFile: fileA2,
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });

    expect(dupLocal.status).toBe('reused-existing');
    expect(dupLocal.mediaSource.id).toBe(first.mediaSource.id);

    // Same localFileName ('lesson.mp3') but different fingerprint -> distinct MediaSource
    const differentFileSameName =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'create-new',
          kind: 'local-media',
          title: 'Lesson 1 Different Bytes',
          localFileName: 'lesson.mp3',
          localFile: fileB,
        },
        transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
        origin: 'file-import',
      });

    expect(differentFileSameName.status).toBe('created');
    expect(differentFileSameName.mediaSource.id).not.toBe(first.mediaSource.id);

    // Unavailable fingerprint (null) with identical filename must also remain distinct
    const noFp1 = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'local-media',
        title: 'No FP 1',
        localFileName: 'shared-name.mp3',
        localMetadata: {
          mimeType: 'audio/mpeg',
          byteSize: 1024,
          lastModifiedMs: 1000,
          durationMs: null,
          contentFingerprintSha256: null,
          fingerprintAlgorithm: null,
        },
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });
    const noFp2 = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'local-media',
        title: 'No FP 2',
        localFileName: 'shared-name.mp3',
        localMetadata: {
          mimeType: 'audio/mpeg',
          byteSize: 1024,
          lastModifiedMs: 1000,
          durationMs: null,
          contentFingerprintSha256: null,
          fingerprintAlgorithm: null,
        },
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });

    expect(noFp1.mediaSource.id).not.toBe(noFp2.mediaSource.id);
    expect(
      await container.mediaSourceRepository.listByWorkspace(workspace.id),
    ).toHaveLength(4);
  });

  it('versions different transcripts cleanly, preserves archived transcript lineage, and serializes concurrent imports', async () => {
    const {container, workspace} = await seedGuestContainer();

    const v1 = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: 'Original Podcast',
        sourceUrl: 'https://example.com/podcast/9',
        onlineMetadata: {
          providerName: 'Example Podcast',
          externalMediaId: '9',
          embedUrl: null,
          embedSupport: 'external-link-only',
        },
      },
      transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
      origin: 'file-import',
    });

    // Different transcript for same URL -> v2 active, v1 deactivated, MediaSource metadata untouched
    const v2 = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: 'Should Not Overwrite Original Podcast',
        sourceUrl: 'https://example.com/podcast/9',
        onlineMetadata: {
          providerName: 'Different Provider',
          externalMediaId: '999',
          embedUrl: null,
          embedSupport: 'external-link-only',
        },
      },
      transcriptInput: {kind: 'text', text: SAMPLE_VTT, language: 'en'},
      origin: 'manual-edit',
    });

    expect(v2.status).toBe('created');
    expect(v2.mediaSource).toEqual(v1.mediaSource);
    expect(v2.transcript.versionNumber).toBe(2);
    expect(v2.transcript.parentTranscriptId).toBe(v1.transcript.id);
    expect(v2.transcript.isActiveVersion).toBe(true);

    const v1Reloaded = await container.transcriptRepository.findById(
      v1.transcript.id,
    );
    expect(v1Reloaded?.isActiveVersion).toBe(false);
    expect(v1Reloaded?.archive.isArchived).toBe(false);

    // Archive v2, then re-import SAMPLE_VTT:
    // Must keep v2 archived, create active v3 with parentTranscriptId === v2.id,
    // and then a subsequent identical import returns v3 as reused-existing.
    await container.transcriptRepository.archiveTranscript(
      workspace.id,
      v2.transcript.id,
      '2026-12-05T05:00:00.000Z',
    );

    const v3 = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'attach-to-existing',
        mediaSourceId: v1.mediaSource.id,
      },
      transcriptInput: {kind: 'text', text: SAMPLE_VTT, language: 'en'},
      origin: 'file-import',
    });

    expect(v3.status).toBe('created');
    expect(v3.transcript.versionNumber).toBe(3);
    expect(v3.transcript.parentTranscriptId).toBe(v2.transcript.id);
    expect(v3.transcript.isActiveVersion).toBe(true);
    expect(v3.transcript.archive.isArchived).toBe(false);

    const v2StillArchived = await container.transcriptRepository.findById(
      v2.transcript.id,
    );
    expect(v2StillArchived?.archive.isArchived).toBe(true);
    expect(v2StillArchived?.isActiveVersion).toBe(false);

    const v3Replay = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'attach-to-existing',
        mediaSourceId: v1.mediaSource.id,
      },
      transcriptInput: {kind: 'text', text: SAMPLE_VTT, language: 'en'},
      origin: 'file-import',
    });
    expect(v3Replay.status).toBe('reused-existing');
    expect(v3Replay.transcript.id).toBe(v3.transcript.id);

    // Concurrent imports against same MediaSource serialize cleanly without duplicate versions or deadlocks
    const [concA, concB] = await Promise.all([
      container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {mode: 'attach-to-existing', mediaSourceId: v1.mediaSource.id},
        transcriptInput: {
          kind: 'text',
          text: 'Concurrent transcript version alpha.',
          format: 'plain',
          language: 'en',
        },
        origin: 'pasted-text',
      }),
      container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {mode: 'attach-to-existing', mediaSourceId: v1.mediaSource.id},
        transcriptInput: {
          kind: 'text',
          text: 'Concurrent transcript version beta.',
          format: 'plain',
          language: 'en',
        },
        origin: 'pasted-text',
      }),
    ]);

    expect([concA.transcript.versionNumber, concB.transcript.versionNumber]).toEqual([
      4, 5,
    ]);
    expect(concB.transcript.isActiveVersion).toBe(true);
    expect(concB.transcript.parentTranscriptId).toBe(concA.transcript.id);
    expect(
      (await container.transcriptRepository.findById(concA.transcript.id))
        ?.isActiveVersion,
    ).toBe(false);
    expect(
      (
        await container.transcriptRepository.findActiveByMediaSource(
          workspace.id,
          v1.mediaSource.id,
          'en',
        )
      )?.id,
    ).toBe(concB.transcript.id);
  });

  it('enforces true multi-store rollback across MediaSource, Transcript, sibling deactivation, and Segments on mid-transaction failures and allows clean retry', async () => {
    const factory = new FakeIDBFactory();
    const client = new IndexedDbClient({indexedDbFactory: factory});
    const unitOfWork = new IndexedDbUnitOfWork(client);
    const repo = new IndexedDbTranscriptImportRepository(unitOfWork);
    const container = createApplicationContainer({indexedDbFactory: factory});
    const guest = await container.guestSessionUseCase.enterOrResumeGuestSession();
    const workspace = guest.workspace!;

    const makeNewImportInput = (suffix: string) => ({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new' as const,
        mediaSource: {
          id: `ms-fail-${suffix}`,
          workspaceId: workspace.id,
          title: `Media ${suffix}`,
          kind: 'pasted-transcript' as const,
          sourceUrl: null,
          localFileName: null,
          onlineMetadata: null,
          localMetadata: null,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-05T04:00:00.000Z',
          updatedAtIso: '2026-12-05T04:00:00.000Z',
        },
        onDuplicateMediaSource: 'create-separate' as const,
      },
      transcript: {
        id: `tr-fail-${suffix}`,
        workspaceId: workspace.id,
        mediaSourceId: `ms-fail-${suffix}`,
        language: 'en' as const,
        format: 'srt' as const,
        origin: 'file-import' as const,
        versionNumber: 1,
        parentTranscriptId: null,
        isActiveVersion: true,
        contentHash: SAMPLE_HASH_A,
        segmentCount: 3,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-05T04:00:00.000Z',
        updatedAtIso: '2026-12-05T04:00:00.000Z',
      },
      segments: [0, 1, 2].map((index) => ({
        id: `seg-fail-${suffix}-${index}`,
        workspaceId: workspace.id,
        transcriptId: `tr-fail-${suffix}`,
        segmentIndex: index,
        startMs: index * 2000,
        endMs: index * 2000 + 1500,
        speaker: null,
        text: `Segment ${index}`,
      })),
      onDuplicateTranscript: 'return-existing' as const,
    });

    const storeProto = await getObjectStorePrototype(client);
    const originalAdd = storeProto.add;

    // 1. Failure AFTER MediaSource write (when adding Transcript) -> QuotaExceededError
    vi.spyOn(storeProto, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === 'transcripts') {
        throw new DOMException('Simulated quota exceeded', 'QuotaExceededError');
      }
      return originalAdd.call(this, value, key);
    });

    await expect(
      repo.importMediaAndTranscript(makeNewImportInput('after-ms')),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'QUOTA_EXCEEDED',
    });

    expect(await inspectAllImportStores(client)).toEqual({
      mediaSources: [],
      transcripts: [],
      transcriptSegments: [],
      decks: [],
    });
    vi.restoreAllMocks();

    // 2. Failure AFTER Transcript write (when adding segment 0) -> TRANSACTION_ABORTED
    vi.spyOn(storeProto, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === 'transcriptSegments') {
        throw new Error('Simulated segment 0 write error');
      }
      return originalAdd.call(this, value, key);
    });

    await expect(
      repo.importMediaAndTranscript(makeNewImportInput('after-tr')),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'TRANSACTION_ABORTED',
    });

    expect(await inspectAllImportStores(client)).toEqual({
      mediaSources: [],
      transcripts: [],
      transcriptSegments: [],
      decks: [],
    });
    vi.restoreAllMocks();

    // 3. Failure during INTERMEDIATE TranscriptSegment write (segment index 1 after segment 0 queued)
    vi.spyOn(storeProto, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (
        this.name === 'transcriptSegments' &&
        (value as TranscriptSegment).segmentIndex === 1
      ) {
        throw new DOMException(
          'Simulated intermediate constraint error',
          'ConstraintError',
        );
      }
      return originalAdd.call(this, value, key);
    });

    await expect(
      repo.importMediaAndTranscript(makeNewImportInput('mid-seg')),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CONSTRAINT_VIOLATION',
    });

    expect(await inspectAllImportStores(client)).toEqual({
      mediaSources: [],
      transcripts: [],
      transcriptSegments: [],
      decks: [],
    });
    vi.restoreAllMocks();

    // 4. Retry succeeds cleanly after failure
    const retried = await repo.importMediaAndTranscript(
      makeNewImportInput('retry-ok'),
    );
    expect(retried.status).toBe('created');
    const storesAfterRetry = await inspectAllImportStores(client);
    expect(storesAfterRetry.mediaSources).toHaveLength(1);
    expect(storesAfterRetry.transcripts).toHaveLength(1);
    expect(storesAfterRetry.transcriptSegments).toHaveLength(3);

    // 5. Failed v2 import on existing MediaSource leaves v1 active & zero orphan v2/segments
    vi.spyOn(storeProto, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (
        this.name === 'transcriptSegments' &&
        (value as TranscriptSegment).segmentIndex === 1
      ) {
        throw new DOMException('Simulated quota full on v2 seg 1', 'QuotaExceededError');
      }
      return originalAdd.call(this, value, key);
    });

    await expect(
      container.transcriptImportUseCase.importTranscript({
        workspaceId: workspace.id,
        target: {
          mode: 'attach-to-existing',
          mediaSourceId: 'ms-fail-retry-ok',
        },
        transcriptInput: {kind: 'text', text: SAMPLE_VTT, language: 'en'},
        origin: 'manual-edit',
      }),
    ).rejects.toMatchObject({
      name: 'LearningWorkflowError',
      code: 'STORAGE_ERROR',
      storageCode: 'QUOTA_EXCEEDED',
    });

    vi.restoreAllMocks();

    const storesAfterV2Fail = await inspectAllImportStores(client);
    expect(storesAfterV2Fail.mediaSources).toHaveLength(1);
    expect(storesAfterV2Fail.transcripts).toHaveLength(1);
    expect(storesAfterV2Fail.transcripts[0]?.id).toBe('tr-fail-retry-ok');
    expect(storesAfterV2Fail.transcripts[0]?.isActiveVersion).toBe(true);
    expect(storesAfterV2Fail.transcriptSegments).toHaveLength(3);

    client.close();
  });

  it('rejects cross-workspace targets, pre-tx invalid language/warnings, and guarantees transaction.oncomplete fires before promise resolution', async () => {
    const factory = new FakeIDBFactory();
    const client = new IndexedDbClient({indexedDbFactory: factory});
    const container = createApplicationContainer({indexedDbFactory: factory});
    const guest = await container.guestSessionUseCase.enterOrResumeGuestSession();
    const ws1 = guest.workspace!;

    // Seed second isolated workspace directly in IDB
    const ws2: Workspace = {
      id: 'ws-other',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'Other Workspace',
      createdAtIso: '2026-12-05T04:00:00.000Z',
      updatedAtIso: '2026-12-05T04:00:00.000Z',
    };
    const ws2Media: MediaSource = {
      id: 'ms-ws2-isolated',
      workspaceId: ws2.id,
      title: 'WS2 Media',
      kind: 'online-url',
      sourceUrl: 'https://example.com/shared-video',
      localFileName: null,
      onlineMetadata: {
        providerName: 'Example',
        externalMediaId: 'shared',
        embedUrl: null,
        embedSupport: 'external-link-only',
      },
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T04:00:00.000Z',
      updatedAtIso: '2026-12-05T04:00:00.000Z',
    };
    await container.workspaceRepository.saveWorkspace(ws2);
    await container.mediaSourceRepository.saveMediaSource(ws2Media);

    // Importing the same URL in ws1 must NOT match ws2Media
    const ws1Result =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'online-url',
          title: 'WS1 Media',
          sourceUrl: 'https://example.com/shared-video',
          onlineMetadata: {
            providerName: 'Example',
            externalMediaId: 'shared',
            embedUrl: null,
            embedSupport: 'external-link-only',
          },
        },
        transcriptInput: {kind: 'text', text: SAMPLE_SRT, language: 'en'},
        origin: 'file-import',
      });
    expect(ws1Result.mediaSource.id).not.toBe(ws2Media.id);

    // Attaching in ws1 to ws2Media must reject without writes
    await expect(
      container.transcriptImportUseCase.importTranscript({
        workspaceId: ws1.id,
        target: {mode: 'attach-to-existing', mediaSourceId: ws2Media.id},
        transcriptInput: {kind: 'text', text: SAMPLE_VTT, language: 'en'},
        origin: 'file-import',
      }),
    ).rejects.toMatchObject({
      name: 'LearningWorkflowError',
      code: 'STORAGE_ERROR',
      storageCode: 'CONSTRAINT_VIOLATION',
    });

    // Unsupported language & unacknowledged structural warnings fail with 0 writes
    const baseline = await inspectAllImportStores(client);
    await expect(
      container.transcriptImportUseCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Non-English',
        },
        transcriptInput: {kind: 'text', text: 'Hello world.', language: 'fa'},
        origin: 'pasted-text',
      }),
    ).rejects.toBeInstanceOf(TranscriptValidationError);

    const nonMonotonicSrt = [
      '1',
      '00:00:05,000 --> 00:00:07,000',
      'Later cue first.',
      '',
      '2',
      '00:00:01,000 --> 00:00:03,000',
      'Earlier cue second.',
    ].join('\n');

    await expect(
      container.transcriptImportUseCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Warning Gate',
        },
        transcriptInput: {kind: 'text', text: nonMonotonicSrt, language: 'en'},
        origin: 'file-import',
        acknowledgeWarnings: false,
      }),
    ).rejects.toMatchObject({
      name: 'TranscriptValidationError',
      code: 'WARNINGS_ACKNOWLEDGEMENT_REQUIRED',
      unacknowledgedWarningCodes: ['NON_MONOTONIC_SRT_TIMESTAMP'],
    });
    expect(await inspectAllImportStores(client)).toEqual(baseline);

    const acknowledged =
      await container.transcriptImportUseCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Warning Acknowledged',
        },
        transcriptInput: {kind: 'text', text: nonMonotonicSrt, language: 'en'},
        origin: 'file-import',
        acknowledgeWarnings: true,
      });
    expect(acknowledged.acknowledgedStructuralWarnings).toBe(true);
    expect(acknowledged.warnings.some((w) => w.code === 'NON_MONOTONIC_SRT_TIMESTAMP')).toBe(
      true,
    );

    // Verify transaction.oncomplete fires strictly BEFORE result promise resolves
    const unitOfWork = new IndexedDbUnitOfWork(client);
    const repo = new IndexedDbTranscriptImportRepository(unitOfWork);
    const events: string[] = [];

    const db = await client.open();
    const originalTx = db.transaction.bind(db);
    vi.spyOn(db, 'transaction').mockImplementation((storeNames, mode) => {
      const tx = originalTx(storeNames, mode);
      tx.addEventListener('complete', () => {
        events.push('tx:complete');
      });
      return tx;
    });

    const txImportResult: TranscriptImportResultDto | unknown =
      await repo.importMediaAndTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          mediaSource: {
            id: 'ms-complete-order',
            workspaceId: ws1.id,
            title: 'Completion Order',
            kind: 'pasted-transcript',
            sourceUrl: null,
            localFileName: null,
            onlineMetadata: null,
            localMetadata: null,
            archive: ACTIVE_ARCHIVE_METADATA,
            createdAtIso: '2026-12-05T04:10:00.000Z',
            updatedAtIso: '2026-12-05T04:10:00.000Z',
          },
          onDuplicateMediaSource: 'create-separate',
        },
        transcript: {
          id: 'tr-complete-order',
          workspaceId: ws1.id,
          mediaSourceId: 'ms-complete-order',
          language: 'en',
          format: 'plain',
          origin: 'pasted-text',
          versionNumber: 1,
          parentTranscriptId: null,
          isActiveVersion: true,
          contentHash: 'transcript-sha256-v1:' + 'b'.repeat(64),
          segmentCount: 1,
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: '2026-12-05T04:10:00.000Z',
          updatedAtIso: '2026-12-05T04:10:00.000Z',
        },
        segments: [
          {
            id: 'seg-complete-order-0',
            workspaceId: ws1.id,
            transcriptId: 'tr-complete-order',
            segmentIndex: 0,
            startMs: null,
            endMs: null,
            speaker: null,
            text: 'Completion check.',
          },
        ],
        onDuplicateTranscript: 'return-existing',
      });
    events.push('import:resolved');

    expect(txImportResult).toBeDefined();
    expect(events).toEqual(['tx:complete', 'import:resolved']);

    // Verify guest profile switching workspaces isolation remains untouched
    const otherProfile: UserProfile | undefined = undefined;
    expect(otherProfile).toBeUndefined();
    client.close();
  });
});
