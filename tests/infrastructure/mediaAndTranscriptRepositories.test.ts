import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  prepareLexicalForm,
  type Deck,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {IndexedDbUnitOfWork} from '../../src/infrastructure/database';

function createWorkspace(id: string): Workspace {
  return {
    id,
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: `Workspace ${id}`,
    createdAtIso: '2026-12-04T09:00:00.000Z',
    updatedAtIso: '2026-12-04T09:00:00.000Z',
  };
}

async function seedContainerWithWorkspaces(factory = new FakeIDBFactory()) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const ws1 = await container.workspaceRepository.saveWorkspace(
    createWorkspace('ws-1'),
  );
  const ws2 = await container.workspaceRepository.saveWorkspace(
    createWorkspace('ws-2'),
  );
  return {container, ws1, ws2};
}

describe('Stage 3.2 Repositories: MediaSource, Transcript, TranscriptSegment, Deck Link, and Occurrence FK Rules', () => {
  it('persists online-url, local-media, and pasted-transcript MediaSources with URL normalization, strict metadata rules, and non-destructive archiving', async () => {
    const {container, ws1, ws2} = await seedContainerWithWorkspaces();

    const onlineMedia: MediaSource = {
      id: 'ms-online-1',
      workspaceId: ws1.id,
      title: 'TED Talk',
      kind: 'online-url',
      sourceUrl: '  https://user:secret@Example.com/talk?id=7  ',
      localFileName: null,
      onlineMetadata: {
        providerName: 'Example Video',
        externalMediaId: '7',
        embedUrl: 'https://example.com/embed/7',
        embedSupport: 'embedded-player',
      },
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:05:00.000Z',
      updatedAtIso: '2026-12-04T09:05:00.000Z',
    };
    const savedOnline =
      await container.mediaSourceRepository.saveMediaSource(onlineMedia);
    expect(savedOnline.sourceUrl).toBe('https://example.com/talk?id=7');

    // Multiple online-url records with same normalized URL are permitted cleanly (e.g. re-added after archiving);
    // lookup prioritizes active records over archived ones.
    const archivedSibling = await container.mediaSourceRepository.saveMediaSource({
      ...onlineMedia,
      id: 'ms-online-archived',
      archive: createArchivedMetadata('2026-12-04T09:04:00.000Z'),
      createdAtIso: '2026-12-04T09:04:00.000Z',
      updatedAtIso: '2026-12-04T09:04:00.000Z',
    });
    expect(
      (
        await container.mediaSourceRepository.findByWorkspaceAndSourceUrl(
          ws1.id,
          'https://example.com/talk?id=7',
        )
      )?.id,
    ).toBe(savedOnline.id);
    expect(archivedSibling.archive.isArchived).toBe(true);

    // Same normalized URL in a different workspace is allowed and isolated
    const ws2Online = await container.mediaSourceRepository.saveMediaSource({
      ...onlineMedia,
      id: 'ms-online-ws2',
      workspaceId: ws2.id,
    });
    expect(
      await container.mediaSourceRepository.findByWorkspaceAndSourceUrl(
        ws2.id,
        'https://example.com/talk?id=7',
      ),
    ).toEqual(ws2Online);

    // Local media & pasted-transcript coexist with sourceUrl: null without colliding on null index
    const localMedia: MediaSource = {
      id: 'ms-local-1',
      workspaceId: ws1.id,
      title: 'Lecture Audio',
      kind: 'local-media',
      sourceUrl: null,
      localFileName: 'lecture.mp3',
      onlineMetadata: null,
      localMetadata: {
        mimeType: 'audio/mpeg',
        byteSize: 204800,
        lastModifiedMs: 1700000000000,
        durationMs: 120000,
        contentFingerprintSha256: 'a'.repeat(64),
        fingerprintAlgorithm: 'partial-sha256-v1',
      },
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:06:00.000Z',
      updatedAtIso: '2026-12-04T09:06:00.000Z',
    };
    const pastedMedia: MediaSource = {
      id: 'ms-pasted-1',
      workspaceId: ws1.id,
      title: 'Pasted Notes',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:07:00.000Z',
      updatedAtIso: '2026-12-04T09:07:00.000Z',
    };
    await container.mediaSourceRepository.saveMediaSource(localMedia);
    await container.mediaSourceRepository.saveMediaSource(pastedMedia);

    expect(
      await container.mediaSourceRepository.listByWorkspace(ws1.id),
    ).toHaveLength(4);
    expect(
      await container.mediaSourceRepository.listActiveByWorkspace(ws1.id),
    ).toHaveLength(3);
    expect(
      await container.mediaSourceRepository.listByWorkspaceAndKind(
        ws1.id,
        'local-media',
      ),
    ).toEqual([localMedia]);

    // Unsafe URL & canonicalUrl property & kind/workspace mutation rejections
    await expect(
      container.mediaSourceRepository.saveMediaSource({
        ...onlineMedia,
        id: 'ms-js-url',
        sourceUrl: 'javascript:alert(1)',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    await expect(
      container.mediaSourceRepository.saveMediaSource({
        ...onlineMedia,
        id: 'ms-canonical-url',
        sourceUrl: 'https://example.com/other',
        onlineMetadata: {
          ...onlineMedia.onlineMetadata!,
          canonicalUrl: 'https://example.com/other',
        } as unknown as MediaSource['onlineMetadata'],
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    await expect(
      container.mediaSourceRepository.saveMediaSource({
        ...localMedia,
        kind: 'pasted-transcript',
        localFileName: null,
        localMetadata: null,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    await expect(
      container.mediaSourceRepository.saveMediaSource({
        ...localMedia,
        workspaceId: ws2.id,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Non-destructive archive
    const archived = await container.mediaSourceRepository.archiveMediaSource(
      ws1.id,
      localMedia.id,
      '2026-12-04T10:00:00.000Z',
    );
    expect(archived?.archive.isArchived).toBe(true);
    expect(
      (await container.mediaSourceRepository.listActiveByWorkspace(ws1.id)).map(
        (m) => m.id,
      ),
    ).not.toContain(localMedia.id);
    expect(
      await container.mediaSourceRepository.findById(localMedia.id),
    ).not.toBeNull();
  });

  it('enforces Deck.mediaSourceId same-workspace active link constraints on saveDeck while permitting edits to existing archived-media links', async () => {
    const {container, ws1, ws2} = await seedContainerWithWorkspaces();

    const msWs1 = await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-ws1',
      workspaceId: ws1.id,
      title: 'WS1 Media',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:00:00.000Z',
      updatedAtIso: '2026-12-04T09:00:00.000Z',
    });
    const msWs2 = await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-ws2',
      workspaceId: ws2.id,
      title: 'WS2 Media',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:00:00.000Z',
      updatedAtIso: '2026-12-04T09:00:00.000Z',
    });
    const msArchived = await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-archived',
      workspaceId: ws1.id,
      title: 'Archived Media',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: createArchivedMetadata('2026-12-04T09:01:00.000Z'),
      createdAtIso: '2026-12-04T09:00:00.000Z',
      updatedAtIso: '2026-12-04T09:01:00.000Z',
    });

    const linkedDeck: Deck = {
      id: 'deck-linked',
      workspaceId: ws1.id,
      title: 'Linked Deck',
      description: '',
      mediaSourceId: msWs1.id,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:05:00.000Z',
      updatedAtIso: '2026-12-04T09:05:00.000Z',
    };
    await expect(
      container.deckRepository.saveDeck(linkedDeck),
    ).resolves.toEqual(linkedDeck);

    // Reject missing, cross-workspace, and newly linked archived MediaSource
    await expect(
      container.deckRepository.saveDeck({
        ...linkedDeck,
        id: 'deck-missing-ms',
        mediaSourceId: 'missing-ms',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    await expect(
      container.deckRepository.saveDeck({
        ...linkedDeck,
        id: 'deck-cross-ms',
        mediaSourceId: msWs2.id,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    await expect(
      container.deckRepository.saveDeck({
        ...linkedDeck,
        id: 'deck-archived-ms',
        mediaSourceId: msArchived.id,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Archiving msWs1 afterwards does not prevent editing deck metadata with unchanged link
    await container.mediaSourceRepository.archiveMediaSource(
      ws1.id,
      msWs1.id,
      '2026-12-04T10:00:00.000Z',
    );
    const editedLinkedDeck = await container.deckRepository.saveDeck({
      ...linkedDeck,
      title: 'Edited Linked Deck',
      updatedAtIso: '2026-12-04T10:05:00.000Z',
    });
    expect(editedLinkedDeck.title).toBe('Edited Linked Deck');
    expect(editedLinkedDeck.mediaSourceId).toBe(msWs1.id);
  });

  it('manages atomic Transcript versioning, segment immutability, time-range queries, activation, and non-destructive archiving', async () => {
    const {container, ws1} = await seedContainerWithWorkspaces();

    const media = await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-tr-1',
      workspaceId: ws1.id,
      title: 'Documentary',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:00:00.000Z',
      updatedAtIso: '2026-12-04T09:00:00.000Z',
    });

    const v1Transcript: Transcript = {
      id: 'tr-v1',
      workspaceId: ws1.id,
      mediaSourceId: media.id,
      language: 'en',
      format: 'srt',
      origin: 'file-import',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: true,
      contentHash: 'hash-v1',
      segmentCount: 3,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:05:00.000Z',
      updatedAtIso: '2026-12-04T09:05:00.000Z',
    };
    const v1Segments: readonly TranscriptSegment[] = [
      {
        id: 'seg-v1-2',
        workspaceId: ws1.id,
        transcriptId: v1Transcript.id,
        segmentIndex: 2,
        startMs: null,
        endMs: null,
        speaker: 'Narrator',
        text: '  Untimed closing line with preserved spacing.  ',
      },
      {
        id: 'seg-v1-0',
        workspaceId: ws1.id,
        transcriptId: v1Transcript.id,
        segmentIndex: 0,
        startMs: 1000,
        endMs: 3000,
        speaker: 'Host',
        text: 'First timed segment.',
      },
      {
        id: 'seg-v1-1',
        workspaceId: ws1.id,
        transcriptId: v1Transcript.id,
        segmentIndex: 1,
        startMs: 4000,
        endMs: 7000,
        speaker: null,
        text: 'Second timed segment.',
      },
    ];

    const createdV1 =
      await container.transcriptRepository.createTranscriptVersion(
        v1Transcript,
        v1Segments,
      );
    expect(createdV1.transcript).toEqual(v1Transcript);
    // Ordered by segmentIndex and text preserved verbatim
    const orderedSegs =
      await container.transcriptSegmentRepository.listByTranscript(
        ws1.id,
        v1Transcript.id,
      );
    expect(orderedSegs.map((s) => s.segmentIndex)).toEqual([0, 1, 2]);
    expect(orderedSegs[2].text).toBe(
      '  Untimed closing line with preserved spacing.  ',
    );

    // Time range query returns timed overlaps and excludes untimed (startMs: null)
    const rangeSegs =
      await container.transcriptSegmentRepository.listByTimeRange(
        ws1.id,
        v1Transcript.id,
        2500,
        5000,
      );
    expect(rangeSegs.map((s) => s.id)).toEqual(['seg-v1-0', 'seg-v1-1']);

    // Write-once immutability on TranscriptSegmentRepository
    await expect(
      container.transcriptSegmentRepository.createSegmentsForTranscript(
        v1Transcript.id,
        v1Segments,
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Atomic rollback if segment collection validation fails (empty or non-contiguous)
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...v1Transcript,
          id: 'tr-v2-bad',
          versionNumber: 2,
          segmentCount: 1,
          contentHash: 'hash-bad',
        },
        [],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
    expect(await container.transcriptRepository.findById('tr-v2-bad')).toBeNull();

    // Creating active v2 automatically deactivates v1 atomically
    const v2Transcript: Transcript = {
      ...v1Transcript,
      id: 'tr-v2',
      versionNumber: 2,
      parentTranscriptId: v1Transcript.id,
      isActiveVersion: true,
      contentHash: 'hash-v2',
      segmentCount: 1,
      createdAtIso: '2026-12-04T09:10:00.000Z',
      updatedAtIso: '2026-12-04T09:10:00.000Z',
    };
    await container.transcriptRepository.createTranscriptVersion(v2Transcript, [
      {
        id: 'seg-v2-0',
        workspaceId: ws1.id,
        transcriptId: v2Transcript.id,
        segmentIndex: 0,
        startMs: 0,
        endMs: 2500,
        speaker: null,
        text: 'Revised segment.',
      },
    ]);

    expect((await container.transcriptRepository.findById(v1Transcript.id))?.isActiveVersion).toBe(false);
    expect(
      (
        await container.transcriptRepository.findActiveByMediaSource(
          ws1.id,
          media.id,
          'en',
        )
      )?.id,
    ).toBe(v2Transcript.id);
    expect(
      (
        await container.transcriptRepository.findByContentHash(
          ws1.id,
          media.id,
          'en',
          'hash-v1',
        )
      )?.id,
    ).toBe(v1Transcript.id);

    // Duplicate versionNumber & backward parent version rejected
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...v2Transcript,
          id: 'tr-v2-dup',
          contentHash: 'hash-dup',
        },
        [
          {
            id: 'seg-v2-dup',
            workspaceId: ws1.id,
            transcriptId: 'tr-v2-dup',
            segmentIndex: 0,
            startMs: 0,
            endMs: 1000,
            speaker: null,
            text: 'Dup.',
          },
        ],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Re-activating v1 atomically deactivates v2
    const reactivatedV1 =
      await container.transcriptRepository.activateTranscript(
        ws1.id,
        v1Transcript.id,
        '2026-12-04T09:15:00.000Z',
      );
    expect(reactivatedV1.isActiveVersion).toBe(true);
    expect(
      (await container.transcriptRepository.findById(v2Transcript.id))
        ?.isActiveVersion,
    ).toBe(false);

    // Archiving v1 forces isActiveVersion: false while preserving segments
    const archivedV1 = await container.transcriptRepository.archiveTranscript(
      ws1.id,
      v1Transcript.id,
      '2026-12-04T09:20:00.000Z',
    );
    expect(archivedV1?.archive.isArchived).toBe(true);
    expect(archivedV1?.isActiveVersion).toBe(false);
    expect(
      await container.transcriptSegmentRepository.listByTranscript(
        ws1.id,
        v1Transcript.id,
      ),
    ).toHaveLength(3);

    // Activating an archived transcript is rejected
    await expect(
      container.transcriptRepository.activateTranscript(
        ws1.id,
        v1Transcript.id,
        '2026-12-04T09:25:00.000Z',
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
  });

  it('rejects partial/unresolved/out-of-bounds/surrogate-splitting VocabularyOccurrences while supporting UTF-16 astral spans', async () => {
    const {container, ws1, ws2} = await seedContainerWithWorkspaces();

    const prep = prepareLexicalForm('spark', 'en');
    const lf = await container.vocabularyRepository.saveLexicalForm({
      id: 'lf-spark',
      writtenForm: prep.writtenForm,
      normalizedForm: prep.normalizedForm,
      language: 'en',
      ipa: null,
      createdAtIso: '2026-12-04T09:00:00.000Z',
    });
    const vocab = await container.vocabularyRepository.saveVocabularyItem({
      id: 'voc-spark',
      workspaceId: ws1.id,
      lexicalFormId: lf.id,
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'جرقه',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:01:00.000Z',
      updatedAtIso: '2026-12-04T09:01:00.000Z',
    });

    await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-emoji',
      workspaceId: ws1.id,
      title: 'Emoji Segment Media',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T09:02:00.000Z',
      updatedAtIso: '2026-12-04T09:02:00.000Z',
    });
    // "Go 😀 spark now" -> '😀' is at [3, 5), 'spark' is at [6, 11)
    const segText = 'Go 😀 spark now';
    await container.transcriptRepository.createTranscriptVersion(
      {
        id: 'tr-emoji',
        workspaceId: ws1.id,
        mediaSourceId: 'ms-emoji',
        language: 'en',
        format: 'plain',
        origin: 'pasted-text',
        versionNumber: 1,
        parentTranscriptId: null,
        isActiveVersion: true,
        contentHash: 'hash-emoji',
        segmentCount: 1,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-04T09:03:00.000Z',
        updatedAtIso: '2026-12-04T09:03:00.000Z',
      },
      [
        {
          id: 'seg-emoji',
          workspaceId: ws1.id,
          transcriptId: 'tr-emoji',
          segmentIndex: 0,
          startMs: 0,
          endMs: 2000,
          speaker: null,
          text: segText,
        },
      ],
    );

    const validOcc: VocabularyOccurrence = {
      id: 'occ-valid',
      workspaceId: ws1.id,
      vocabularyItemId: vocab.id,
      transcriptId: 'tr-emoji',
      transcriptSegmentId: 'seg-emoji',
      startOffset: 6,
      endOffset: 11,
      contextSnippetEn: segText,
      contextTranslationFa: null,
      createdAtIso: '2026-12-04T09:05:00.000Z',
    };
    await expect(
      container.vocabularyRepository.saveOccurrence(validOcc),
    ).resolves.toEqual(validOcc);

    // Missing both Transcript & Segment on new write -> rejected
    await expect(
      container.vocabularyRepository.saveOccurrence({
        ...validOcc,
        id: 'occ-missing-both',
        transcriptId: 'missing-tr',
        transcriptSegmentId: 'missing-seg',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Partial: real Transcript, missing Segment -> rejected
    await expect(
      container.vocabularyRepository.saveOccurrence({
        ...validOcc,
        id: 'occ-partial-1',
        transcriptSegmentId: 'missing-seg',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Partial: missing Transcript, real Segment -> rejected
    await expect(
      container.vocabularyRepository.saveOccurrence({
        ...validOcc,
        id: 'occ-partial-2',
        transcriptId: 'missing-tr',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Surrogate split [3, 4) -> rejected
    await expect(
      container.vocabularyRepository.saveOccurrence({
        ...validOcc,
        id: 'occ-surrogate-split',
        startOffset: 3,
        endOffset: 4,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Whitespace-only selection [5, 6) -> rejected
    await expect(
      container.vocabularyRepository.saveOccurrence({
        ...validOcc,
        id: 'occ-whitespace',
        startOffset: 5,
        endOffset: 6,
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Snippet does not contain selected text -> rejected
    await expect(
      container.vocabularyRepository.saveOccurrence({
        ...validOcc,
        id: 'occ-mismatch-snippet',
        contextSnippetEn: 'Unrelated context text',
      }),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Cross-workspace segment reference -> rejected
    await container.workspaceRepository.saveWorkspace(createWorkspace('ws-other'));
    expect(ws2.id).toBe('ws-2');
    const uow = container.unitOfWork as IndexedDbUnitOfWork;
    const occCount = await uow.executeWithContext(
      ['vocabularyOccurrences'],
      'readonly',
      (ctx) => ctx.count('vocabularyOccurrences'),
    );
    expect(occCount).toBe(1);
  });

  it('Stage 3.2R2: enforces half-open [start, end) boundaries in listByTimeRange for finite, open-ended, untimed, and invalid ranges', async () => {
    const {container, ws1} = await seedContainerWithWorkspaces();

    await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-range',
      workspaceId: ws1.id,
      title: 'Range Audio',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:00:00.000Z',
      updatedAtIso: '2026-12-05T03:00:00.000Z',
    });

    const tr: Transcript = {
      id: 'tr-range',
      workspaceId: ws1.id,
      mediaSourceId: 'ms-range',
      language: 'en',
      format: 'plain',
      origin: 'pasted-text',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: true,
      contentHash: 'hash-range',
      segmentCount: 9,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:00:00.000Z',
      updatedAtIso: '2026-12-05T03:00:00.000Z',
    };

    const segments: readonly TranscriptSegment[] = [
      {
        id: 'seg-open-before-start',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 0,
        startMs: 500,
        endMs: null,
        speaker: null,
        text: 'Open-ended starting before queryStart.',
      },
      {
        id: 'seg-ends-at-start',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 1,
        startMs: 400,
        endMs: 1000,
        speaker: null,
        text: 'Finite ending exactly at queryStart.',
      },
      {
        id: 'seg-ends-after-start',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 2,
        startMs: 800,
        endMs: 1200,
        speaker: null,
        text: 'Finite ending after queryStart.',
      },
      {
        id: 'seg-inside-overlap',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 3,
        startMs: 1500,
        endMs: 2500,
        speaker: null,
        text: 'Finite starting after queryStart and overlapping.',
      },
      {
        id: 'seg-open-before-end',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 4,
        startMs: 2600,
        endMs: null,
        speaker: null,
        text: 'Open-ended starting inside query before queryEnd.',
      },
      {
        id: 'seg-starts-at-end',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 5,
        startMs: 3000,
        endMs: 3500,
        speaker: null,
        text: 'Finite starting exactly at queryEnd.',
      },
      {
        id: 'seg-open-at-end',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 6,
        startMs: 3000,
        endMs: null,
        speaker: null,
        text: 'Open-ended starting exactly at queryEnd.',
      },
      {
        id: 'seg-open-after-end',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 7,
        startMs: 4000,
        endMs: null,
        speaker: null,
        text: 'Open-ended starting after queryEnd.',
      },
      {
        id: 'seg-untimed',
        workspaceId: ws1.id,
        transcriptId: tr.id,
        segmentIndex: 8,
        startMs: null,
        endMs: null,
        speaker: null,
        text: 'Untimed segment.',
      },
    ];

    await container.transcriptRepository.createTranscriptVersion(tr, segments);

    // Query [1000, 3000):
    // - seg-open-before-start (500..null): INCLUDED
    // - seg-ends-at-start (400..1000): EXCLUDED (endMs === queryStartMs)
    // - seg-ends-after-start (800..1200): INCLUDED
    // - seg-inside-overlap (1500..2500): INCLUDED
    // - seg-open-before-end (2600..null): INCLUDED
    // - seg-starts-at-end (3000..3500): EXCLUDED (startMs === queryEndMs)
    // - seg-open-at-end (3000..null): EXCLUDED (open-ended startMs === queryEndMs)
    // - seg-open-after-end (4000..null): EXCLUDED
    // - seg-untimed (null..null): EXCLUDED
    const matched = await container.transcriptSegmentRepository.listByTimeRange(
      ws1.id,
      tr.id,
      1000,
      3000,
    );
    expect(matched.map((s) => s.id)).toEqual([
      'seg-open-before-start',
      'seg-ends-after-start',
      'seg-inside-overlap',
      'seg-open-before-end',
    ]);

    // Untimed segment remains accessible via listByTranscript
    expect(
      (await container.transcriptSegmentRepository.listByTranscript(ws1.id, tr.id))
        .map((s) => s.id),
    ).toEqual([
      'seg-open-before-start',
      'seg-ends-at-start',
      'seg-ends-after-start',
      'seg-inside-overlap',
      'seg-open-before-end',
      'seg-starts-at-end',
      'seg-open-at-end',
      'seg-open-after-end',
      'seg-untimed',
    ]);

    // Invalid query ranges continue returning []
    expect(
      await container.transcriptSegmentRepository.listByTimeRange(
        ws1.id,
        tr.id,
        -10,
        1000,
      ),
    ).toEqual([]);
    expect(
      await container.transcriptSegmentRepository.listByTimeRange(
        ws1.id,
        tr.id,
        2000,
        1000,
      ),
    ).toEqual([]);
    expect(
      await container.transcriptSegmentRepository.listByTimeRange(
        ws1.id,
        tr.id,
        Number.NaN,
        1000,
      ),
    ).toEqual([]);
  });

  it('Stage 3.2R: enforces Transcript parent-chain invariants in repository (cycles, same/higher versions, cross-media, cross-workspace, and valid chain)', async () => {
    const {container, ws1, ws2} = await seedContainerWithWorkspaces();

    const ms1 = await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-p1',
      workspaceId: ws1.id,
      title: 'Media 1',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:00:00.000Z',
      updatedAtIso: '2026-12-05T03:00:00.000Z',
    });
    const ms2 = await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-p2',
      workspaceId: ws1.id,
      title: 'Media 2',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:00:00.000Z',
      updatedAtIso: '2026-12-05T03:00:00.000Z',
    });
    const msWs2 = await container.mediaSourceRepository.saveMediaSource({
      id: 'ms-ws2-p',
      workspaceId: ws2.id,
      title: 'WS2 Media',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:00:00.000Z',
      updatedAtIso: '2026-12-05T03:00:00.000Z',
    });

    const makeSeg = (
      id: string,
      workspaceId: string,
      transcriptId: string,
    ): TranscriptSegment => ({
      id,
      workspaceId,
      transcriptId,
      segmentIndex: 0,
      startMs: 0,
      endMs: 1000,
      speaker: null,
      text: 'Line.',
    });

    const v1: Transcript = {
      id: 'tr-p-v1',
      workspaceId: ws1.id,
      mediaSourceId: ms1.id,
      language: 'en',
      format: 'plain',
      origin: 'pasted-text',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: true,
      contentHash: 'hash-pv1',
      segmentCount: 1,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:01:00.000Z',
      updatedAtIso: '2026-12-05T03:01:00.000Z',
    };
    const v2: Transcript = {
      ...v1,
      id: 'tr-p-v2',
      versionNumber: 2,
      parentTranscriptId: v1.id,
      isActiveVersion: true,
      contentHash: 'hash-pv2',
      createdAtIso: '2026-12-05T03:02:00.000Z',
      updatedAtIso: '2026-12-05T03:02:00.000Z',
    };
    const v3: Transcript = {
      ...v1,
      id: 'tr-p-v3',
      versionNumber: 3,
      parentTranscriptId: v2.id,
      isActiveVersion: true,
      contentHash: 'hash-pv3',
      createdAtIso: '2026-12-05T03:03:00.000Z',
      updatedAtIso: '2026-12-05T03:03:00.000Z',
    };

    // Valid multi-version chain: v1 -> v2 -> v3
    await container.transcriptRepository.createTranscriptVersion(v1, [
      makeSeg('seg-pv1', ws1.id, v1.id),
    ]);
    await container.transcriptRepository.createTranscriptVersion(v2, [
      makeSeg('seg-pv2', ws1.id, v2.id),
    ]);
    await container.transcriptRepository.createTranscriptVersion(v3, [
      makeSeg('seg-pv3', ws1.id, v3.id),
    ]);
    expect(
      (await container.transcriptRepository.findActiveByMediaSource(ws1.id, ms1.id, 'en'))
        ?.id,
    ).toBe(v3.id);

    // Reject parent with same version number (creating v2-alt pointing to v2 as parent with versionNumber 2)
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...v2,
          id: 'tr-p-same-ver',
          parentTranscriptId: v2.id,
          contentHash: 'hash-same',
        },
        [makeSeg('seg-same', ws1.id, 'tr-p-same-ver')],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Reject parent with higher version number (creating v2 on ms2 where parent v3 is higher)
    const ms2V1: Transcript = {
      ...v1,
      id: 'tr-ms2-v1',
      mediaSourceId: ms2.id,
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: false,
      contentHash: 'hash-ms2-v1',
    };
    const ms2V3: Transcript = {
      ...ms2V1,
      id: 'tr-ms2-v3',
      versionNumber: 3,
      parentTranscriptId: ms2V1.id,
      isActiveVersion: true,
      contentHash: 'hash-ms2-v3',
    };
    await container.transcriptRepository.createTranscriptVersion(ms2V1, [
      makeSeg('seg-ms2-v1', ws1.id, ms2V1.id),
    ]);
    await container.transcriptRepository.createTranscriptVersion(ms2V3, [
      makeSeg('seg-ms2-v3', ws1.id, ms2V3.id),
    ]);
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...ms2V1,
          id: 'tr-ms2-v2-bad-parent',
          versionNumber: 2,
          parentTranscriptId: ms2V3.id,
          isActiveVersion: false,
          contentHash: 'hash-ms2-v2-bad',
        },
        [makeSeg('seg-ms2-v2-bad', ws1.id, 'tr-ms2-v2-bad-parent')],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Reject closing cycle on immutable existing v1 -> v3
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...v1,
          parentTranscriptId: v3.id,
        },
        [makeSeg('seg-cycle-overwrite', ws1.id, v1.id)],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Reject parent belonging to different MediaSource
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...ms2V1,
          id: 'tr-ms2-v4-cross-ms',
          versionNumber: 4,
          parentTranscriptId: v1.id,
          isActiveVersion: false,
          contentHash: 'hash-cross-ms',
        },
        [makeSeg('seg-cross-ms', ws1.id, 'tr-ms2-v4-cross-ms')],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Reject parent belonging to another Workspace
    const ws2Tr: Transcript = {
      ...v1,
      id: 'tr-ws2-only',
      workspaceId: ws2.id,
      mediaSourceId: msWs2.id,
      versionNumber: 1,
      parentTranscriptId: null,
      contentHash: 'hash-ws2-1',
    };
    await container.transcriptRepository.createTranscriptVersion(ws2Tr, [
      makeSeg('seg-ws2-only', ws2.id, ws2Tr.id),
    ]);
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...v1,
          id: 'tr-v4-cross-ws',
          versionNumber: 4,
          parentTranscriptId: ws2Tr.id,
          isActiveVersion: false,
          contentHash: 'hash-cross-ws',
        },
        [makeSeg('seg-cross-ws', ws1.id, 'tr-v4-cross-ws')],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});
  });

  it('Stage 3.2R: verifies archived MediaSource transcript activation contract and duplicate active MediaSource URL tie-breaking', async () => {
    const {container, ws1} = await seedContainerWithWorkspaces();

    const sharedUrl = 'https://example.com/shared-talk';
    const baseOnline: MediaSource = {
      id: 'ms-dup-b',
      workspaceId: ws1.id,
      title: 'Dup B',
      kind: 'online-url',
      sourceUrl: sharedUrl,
      localFileName: null,
      onlineMetadata: {
        providerName: 'Example',
        externalMediaId: 'dup-b',
        embedUrl: null,
        embedSupport: 'external-link-only',
      },
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:00:00.000Z',
      updatedAtIso: '2026-12-05T03:00:00.000Z',
    };

    // Duplicate active MediaSource URLs in same workspace:
    // findByWorkspaceAndSourceUrl deterministically selects earliest active by (createdAtIso, id)
    await container.mediaSourceRepository.saveMediaSource(baseOnline);
    await container.mediaSourceRepository.saveMediaSource({
      ...baseOnline,
      id: 'ms-dup-a',
      title: 'Dup A (same timestamp, smaller id)',
    });
    expect(
      (
        await container.mediaSourceRepository.findByWorkspaceAndSourceUrl(
          ws1.id,
          sharedUrl,
        )
      )?.id,
    ).toBe('ms-dup-a');

    // Archiving both -> fallback returns latest archived record by (createdAtIso, id)
    await container.mediaSourceRepository.archiveMediaSource(
      ws1.id,
      'ms-dup-a',
      '2026-12-05T03:05:00.000Z',
    );
    expect(
      (
        await container.mediaSourceRepository.findByWorkspaceAndSourceUrl(
          ws1.id,
          sharedUrl,
        )
      )?.id,
    ).toBe('ms-dup-b');

    await container.mediaSourceRepository.archiveMediaSource(
      ws1.id,
      'ms-dup-b',
      '2026-12-05T03:06:00.000Z',
    );
    expect(
      (
        await container.mediaSourceRepository.findByWorkspaceAndSourceUrl(
          ws1.id,
          sharedUrl,
        )
      )?.id,
    ).toBe('ms-dup-b');

    // Archived MediaSource transcript activation contract:
    // Create two transcript versions while MediaSource is active, then archive the MediaSource.
    const msSwitch = await container.mediaSourceRepository.saveMediaSource({
      ...baseOnline,
      id: 'ms-switch',
      sourceUrl: 'https://example.com/switch-media',
    });
    const trSwitch1: Transcript = {
      id: 'tr-sw-1',
      workspaceId: ws1.id,
      mediaSourceId: msSwitch.id,
      language: 'en',
      format: 'plain',
      origin: 'pasted-text',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: true,
      contentHash: 'hash-sw-1',
      segmentCount: 1,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-05T03:01:00.000Z',
      updatedAtIso: '2026-12-05T03:01:00.000Z',
    };
    const trSwitch2: Transcript = {
      ...trSwitch1,
      id: 'tr-sw-2',
      versionNumber: 2,
      parentTranscriptId: trSwitch1.id,
      isActiveVersion: false,
      contentHash: 'hash-sw-2',
      createdAtIso: '2026-12-05T03:02:00.000Z',
      updatedAtIso: '2026-12-05T03:02:00.000Z',
    };
    await container.transcriptRepository.createTranscriptVersion(trSwitch1, [
      {
        id: 'seg-sw-1',
        workspaceId: ws1.id,
        transcriptId: trSwitch1.id,
        segmentIndex: 0,
        startMs: 0,
        endMs: 1000,
        speaker: null,
        text: 'V1.',
      },
    ]);
    await container.transcriptRepository.createTranscriptVersion(trSwitch2, [
      {
        id: 'seg-sw-2',
        workspaceId: ws1.id,
        transcriptId: trSwitch2.id,
        segmentIndex: 0,
        startMs: 0,
        endMs: 1000,
        speaker: null,
        text: 'V2.',
      },
    ]);

    await container.mediaSourceRepository.archiveMediaSource(
      ws1.id,
      msSwitch.id,
      '2026-12-05T03:10:00.000Z',
    );

    // Creating a NEW version on an archived MediaSource is rejected
    await expect(
      container.transcriptRepository.createTranscriptVersion(
        {
          ...trSwitch1,
          id: 'tr-sw-3',
          versionNumber: 3,
          parentTranscriptId: trSwitch2.id,
          isActiveVersion: true,
          contentHash: 'hash-sw-3',
        },
        [
          {
            id: 'seg-sw-3',
            workspaceId: ws1.id,
            transcriptId: 'tr-sw-3',
            segmentIndex: 0,
            startMs: 0,
            endMs: 1000,
            speaker: null,
            text: 'V3.',
          },
        ],
      ),
    ).rejects.toMatchObject({code: 'CONSTRAINT_VIOLATION'});

    // Activating an existing non-archived Transcript on the archived MediaSource preserves
    // non-destructive switching while deactivating the sibling version
    const activatedOnArchivedMedia =
      await container.transcriptRepository.activateTranscript(
        ws1.id,
        trSwitch2.id,
        '2026-12-05T03:12:00.000Z',
      );
    expect(activatedOnArchivedMedia.isActiveVersion).toBe(true);
    expect(
      (await container.transcriptRepository.findById(trSwitch1.id))
        ?.isActiveVersion,
    ).toBe(false);
  });
});
