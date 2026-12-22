import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it} from 'vitest';
import {
  LEXIFLOW_BACKUP_FORMAT_VERSION_V3,
  LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  prepareLexicalForm,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
  type WorkspacePreferences,
} from '../../src/domain';
import {
  buildBackupDocumentV1,
  buildBackupDocumentV2,
} from '../../src/infrastructure/backup/backupSerializer';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbUnitOfWork,
  V1_TO_V2_BASELINE_META_KEY,
} from '../../src/infrastructure/database';
import {LOCAL_SESSION_META_KEY} from '../../src/infrastructure/repositories/workspaceRecordValidators';

function makeWorkspaceBundle(suffix: string) {
  const workspace: Workspace = {
    id: `ws-${suffix}`,
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: `Workspace ${suffix}`,
    createdAtIso: '2026-12-04T09:00:00.000Z',
    updatedAtIso: '2026-12-04T09:00:00.000Z',
  };
  const profile: UserProfile = {
    id: `prof-${suffix}`,
    displayName: `Guest ${suffix}`,
    email: null,
    mode: 'guest',
    activeWorkspaceId: workspace.id,
    dailyGoalTarget: 20,
    createdAtIso: '2026-12-04T09:00:00.000Z',
  };
  const preferences: WorkspacePreferences = {
    workspaceId: workspace.id,
    locale: {
      uiLocale: 'fa',
      direction: 'rtl',
      contentLocale: 'en',
      contentDirection: 'ltr',
    },
    updatedAtIso: '2026-12-04T09:00:00.000Z',
  };
  const mediaSource: MediaSource = {
    id: `ms-${suffix}`,
    workspaceId: workspace.id,
    title: `Podcast ${suffix}`,
    kind: 'online-url',
    sourceUrl: `https://example.com/podcasts/${suffix}`,
    localFileName: null,
    onlineMetadata: {
      providerName: 'ExampleCast',
      externalMediaId: suffix,
      embedUrl: null,
      embedSupport: 'external-link-only',
    },
    localMetadata: null,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T09:01:00.000Z',
    updatedAtIso: '2026-12-04T09:01:00.000Z',
  };
  const transcript: Transcript = {
    id: `tr-${suffix}`,
    workspaceId: workspace.id,
    mediaSourceId: mediaSource.id,
    language: 'en',
    format: 'srt',
    origin: 'file-import',
    versionNumber: 1,
    parentTranscriptId: null,
    isActiveVersion: true,
    contentHash: `hash-${suffix}-1`,
    segmentCount: 1,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T09:02:00.000Z',
    updatedAtIso: '2026-12-04T09:02:00.000Z',
  };
  const segment: TranscriptSegment = {
    id: `seg-${suffix}`,
    workspaceId: workspace.id,
    transcriptId: transcript.id,
    segmentIndex: 0,
    startMs: 1000,
    endMs: 4000,
    speaker: 'Host',
    text: `Clear context ${suffix} word here.`,
  };
  const prep = prepareLexicalForm(`word-${suffix}`, 'en');
  const lexicalForm: LexicalForm = {
    id: `lf-${suffix}`,
    writtenForm: prep.writtenForm,
    normalizedForm: prep.normalizedForm,
    language: 'en',
    ipa: null,
    createdAtIso: '2026-12-04T09:03:00.000Z',
  };
  const vocabItem: VocabularyItem = {
    id: `voc-${suffix}`,
    workspaceId: workspace.id,
    lexicalFormId: lexicalForm.id,
    senseIndex: 1,
    partOfSpeech: 'noun',
    persianMeaning: 'واژه',
    category: 'word',
    cefrLevel: 'B1',
    usageNoteFa: null,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T09:04:00.000Z',
    updatedAtIso: '2026-12-04T09:04:00.000Z',
  };
  const startOffset = segment.text.indexOf('context');
  const occurrence: VocabularyOccurrence = {
    id: `occ-${suffix}`,
    workspaceId: workspace.id,
    vocabularyItemId: vocabItem.id,
    transcriptId: transcript.id,
    transcriptSegmentId: segment.id,
    startOffset,
    endOffset: startOffset + 'context'.length,
    contextSnippetEn: segment.text,
    contextTranslationFa: null,
    createdAtIso: '2026-12-04T09:05:00.000Z',
  };
  const deck: Deck = {
    id: `deck-${suffix}`,
    workspaceId: workspace.id,
    title: `Deck ${suffix}`,
    description: 'Media linked deck',
    mediaSourceId: mediaSource.id,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T09:06:00.000Z',
    updatedAtIso: '2026-12-04T09:06:00.000Z',
  };
  const flashcard: Flashcard = {
    id: `card-${suffix}`,
    workspaceId: workspace.id,
    deckId: deck.id,
    vocabularyItemId: vocabItem.id,
    primaryOccurrenceId: occurrence.id,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T09:07:00.000Z',
    updatedAtIso: '2026-12-04T09:07:00.000Z',
  };

  return {
    workspace,
    profile,
    preferences,
    mediaSource,
    transcript,
    segment,
    lexicalForm,
    vocabItem,
    occurrence,
    deck,
    flashcard,
  };
}

async function seedBundle(
  container: ReturnType<typeof createApplicationContainer>,
  b: ReturnType<typeof makeWorkspaceBundle>,
) {
  await container.workspaceRepository.saveWorkspace(b.workspace);
  await container.workspaceRepository.saveWorkspacePreferences(b.preferences);
  const uow = container.unitOfWork as IndexedDbUnitOfWork;
  await uow.executeWithContext(['userProfiles'], 'readwrite', (ctx) =>
    ctx.put('userProfiles', b.profile),
  );
  await container.mediaSourceRepository.saveMediaSource(b.mediaSource);
  await container.transcriptRepository.createTranscriptVersion(b.transcript, [
    b.segment,
  ]);
  await container.vocabularyRepository.saveLexicalForm(b.lexicalForm);
  await container.vocabularyRepository.saveVocabularyItem(b.vocabItem);
  await container.vocabularyRepository.saveOccurrence(b.occurrence);
  await container.deckRepository.saveDeck(b.deck);
  await container.flashcardRepository.saveFlashcard(b.flashcard);
}

describe('Stage 3.2 Backup V2, V1 Compatibility, Phase B Verification & Stage 3.1R5 Export Integrity', () => {
  it('roundtrips Backup V2 with media, transcripts, segments, linked decks, and idempotent re-import', async () => {
    const srcFactory = new FakeIDBFactory();
    const src = createApplicationContainer({indexedDbFactory: srcFactory});
    const b1 = makeWorkspaceBundle('alpha');
    await seedBundle(src, b1);

    const exported = await src.localBackupUseCase.exportBackup();
    expect(exported.document.formatVersion).toBe(
      LEXIFLOW_BACKUP_FORMAT_VERSION_V3,
    );
    expect(exported.document.schemaVersion).toBe(
      LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3,
    );
    expect(exported.document.legacyBaseline.occurrenceIds).toEqual([]);
    expect(exported.document.data.mediaSources).toEqual([b1.mediaSource]);
    expect(exported.document.data.transcripts).toEqual([b1.transcript]);
    expect(exported.document.data.transcriptSegments).toEqual([b1.segment]);

    // Target DB has active guest session
    const dstFactory = new FakeIDBFactory();
    const dst = createApplicationContainer({indexedDbFactory: dstFactory});
    const targetGuest =
      await dst.guestSessionUseCase.enterOrResumeGuestSession();

    const imported = await dst.localBackupUseCase.importBackup(exported.json, {
      confirmed: true,
    });
    expect(imported.status).toBe('imported');
    expect(imported.importedCounts.mediaSources).toBe(1);
    expect(imported.importedCounts.transcripts).toBe(1);
    expect(imported.importedCounts.transcriptSegments).toBe(1);

    expect(await dst.mediaSourceRepository.findById(b1.mediaSource.id)).toEqual(
      b1.mediaSource,
    );
    expect(await dst.transcriptRepository.findById(b1.transcript.id)).toEqual(
      b1.transcript,
    );
    expect(
      await dst.transcriptSegmentRepository.listByTranscript(
        b1.workspace.id,
        b1.transcript.id,
      ),
    ).toEqual([b1.segment]);
    expect((await dst.deckRepository.findById(b1.deck.id))?.mediaSourceId).toBe(
      b1.mediaSource.id,
    );

    // Active guest session pointer untouched
    const hydrated = await dst.guestSessionUseCase.hydrateSession();
    expect(hydrated.status).toBe('ready');
    expect(hydrated.session.workspace?.id).toBe(targetGuest.workspace!.id);

    // Re-import -> no-op-identical
    const reimport = await dst.localBackupUseCase.importBackup(exported.json, {
      confirmed: true,
    });
    expect(reimport.status).toBe('no-op-identical');
  });

  it('imports legacy Backup V1 documents into Schema v2 safely, clearing Deck.mediaSourceId and registering legacyBaseline', async () => {
    const b1 = makeWorkspaceBundle('v1');
    const v1Doc = buildBackupDocumentV1(
      {
        workspaces: [b1.workspace],
        userProfiles: [b1.profile],
        workspacePreferences: [b1.preferences],
        lexicalForms: [b1.lexicalForm],
        vocabularyItems: [b1.vocabItem],
        vocabularyOccurrences: [
          {
            ...b1.occurrence,
            transcriptId: 'legacy-tr-only',
            transcriptSegmentId: 'legacy-seg-only',
          },
        ],
        decks: [
          {
            ...b1.deck,
            mediaSourceId: 'old-v1-dangling-media',
          },
        ],
        flashcards: [b1.flashcard],
        schedulingStates: [],
        reviewLogs: [],
      },
      '2026-12-04T10:00:00.000Z',
    );

    const dst = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });
    const session = await dst.guestSessionUseCase.enterOrResumeGuestSession();

    const preview = await dst.localBackupUseCase.previewImport(
      JSON.stringify(v1Doc),
    );
    expect(preview.isValid).toBe(true);
    expect(preview.formatVersion).toBe(1);
    expect(preview.schemaVersion).toBe(1);

    const res = await dst.localBackupUseCase.importBackup(
      JSON.stringify(v1Doc),
      {confirmed: true},
    );
    expect(res.status).toBe('imported');

    const importedDeck = await dst.deckRepository.findById(b1.deck.id);
    expect(importedDeck?.mediaSourceId).toBeNull();

    // Verify baseline stored in appMeta & legacy occurrence editable cleanly
    const uow = dst.unitOfWork as IndexedDbUnitOfWork;
    const baseline = await uow.executeWithContext(
      ['appMeta'],
      'readonly',
      (ctx) =>
        ctx.get<{value: {occurrenceIds: string[]}}>(
          'appMeta',
          V1_TO_V2_BASELINE_META_KEY,
        ),
    );
    expect(baseline?.value.occurrenceIds).toEqual([b1.occurrence.id]);

    // Original local session pointer preserved
    const sessionMeta = await uow.executeWithContext(
      ['appMeta'],
      'readonly',
      (ctx) => ctx.get<{workspaceId: string}>('appMeta', LOCAL_SESSION_META_KEY),
    );
    expect(sessionMeta?.workspaceId).toBe(session.workspace!.id);
  });

  it('rejects Phase A invalid V2 documents and version mismatches without touching IndexedDB', async () => {
    const b1 = makeWorkspaceBundle('phasea');
    const dst = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });

    const basePayload = {
      workspaces: [b1.workspace],
      userProfiles: [b1.profile],
      workspacePreferences: [b1.preferences],
      lexicalForms: [b1.lexicalForm],
      vocabularyItems: [b1.vocabItem],
      vocabularyOccurrences: [b1.occurrence],
      decks: [b1.deck],
      flashcards: [b1.flashcard],
      schedulingStates: [],
      reviewLogs: [],
      mediaSources: [b1.mediaSource],
      transcripts: [b1.transcript],
      transcriptSegments: [b1.segment],
    };

    // 1. formatVersion 1 + schemaVersion 2 mismatch
    const v1Schema2Mismatch = {
      ...buildBackupDocumentV2(basePayload, '2026-12-04T10:00:00.000Z'),
      formatVersion: 1,
    };
    const pMismatch = await dst.localBackupUseCase.previewImport(
      JSON.stringify(v1Schema2Mismatch),
    );
    expect(pMismatch.isValid).toBe(false);

    // 2. Unsafe MediaSource URL
    const unsafeMediaDoc = buildBackupDocumentV2(
      {
        ...basePayload,
        mediaSources: [
          {
            ...b1.mediaSource,
            sourceUrl: 'javascript:alert(1)',
          },
        ],
      },
      '2026-12-04T10:00:00.000Z',
    );
    expect(
      (await dst.localBackupUseCase.previewImport(JSON.stringify(unsafeMediaDoc)))
        .isValid,
    ).toBe(false);

    // 3. Archived Transcript with isActiveVersion: true
    const archivedActiveTrDoc = buildBackupDocumentV2(
      {
        ...basePayload,
        transcripts: [
          {
            ...b1.transcript,
            isActiveVersion: true,
            archive: createArchivedMetadata('2026-12-04T10:00:00.000Z'),
          },
        ],
      },
      '2026-12-04T10:00:00.000Z',
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(archivedActiveTrDoc),
        )
      ).isValid,
    ).toBe(false);

    // 4. Partial VocabularyOccurrence inside backup (transcript exists, segment missing)
    const partialOccDoc = buildBackupDocumentV2(
      {
        ...basePayload,
        vocabularyOccurrences: [
          {
            ...b1.occurrence,
            transcriptSegmentId: 'missing-seg-id',
          },
        ],
      },
      '2026-12-04T10:00:00.000Z',
      {occurrenceIds: [b1.occurrence.id]},
    );
    expect(
      (await dst.localBackupUseCase.previewImport(JSON.stringify(partialOccDoc)))
        .isValid,
    ).toBe(false);

    // 5. legacyBaseline referencing a missing occurrence ID & unresolved occurrence without baseline -> rejected
    const danglingBaselineDoc = buildBackupDocumentV2(
      basePayload,
      '2026-12-04T10:00:00.000Z',
      {occurrenceIds: ['missing-baseline-occ']},
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(danglingBaselineDoc),
        )
      ).isValid,
    ).toBe(false);

    const unregisteredUnresolvedDoc = buildBackupDocumentV2(
      {
        ...basePayload,
        vocabularyOccurrences: [
          {
            ...b1.occurrence,
            id: 'occ-unregistered-unresolved',
            transcriptId: 'missing-tr-id',
            transcriptSegmentId: 'missing-seg-id',
          },
        ],
      },
      '2026-12-04T10:00:00.000Z',
      {occurrenceIds: []},
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(unregisteredUnresolvedDoc),
        )
      ).isValid,
    ).toBe(false);
  });

  it('enforces Phase B effective-final-state conflicts (duplicate version, multiple active transcripts, immutable segment mismatch, dangling archived link, partial occurrence across DB + backup)', async () => {
    const factory = new FakeIDBFactory();
    const dst = createApplicationContainer({indexedDbFactory: factory});
    const b1 = makeWorkspaceBundle('phaseb');
    await seedBundle(dst, b1);

    // 1. DUPLICATE_TRANSCRIPT_VERSION (different ID, same workspaceId+mediaSourceId+language+versionNumber)
    const dupVersionDoc = buildBackupDocumentV2(
      {
        workspaces: [b1.workspace],
        userProfiles: [],
        workspacePreferences: [],
        lexicalForms: [],
        vocabularyItems: [],
        vocabularyOccurrences: [],
        decks: [],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [b1.mediaSource],
        transcripts: [
          {
            ...b1.transcript,
            id: 'tr-different-id-same-v1',
            isActiveVersion: false,
            contentHash: 'hash-other',
          },
        ],
        transcriptSegments: [
          {
            ...b1.segment,
            id: 'seg-different-id',
            transcriptId: 'tr-different-id-same-v1',
          },
        ],
      },
      '2026-12-04T10:00:00.000Z',
    );
    const dupVersionRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(dupVersionDoc),
      {confirmed: true},
    );
    expect(dupVersionRes.status).toBe('rejected-conflict');
    expect(dupVersionRes.conflicts.map((c) => c.reasonCode)).toContain(
      'DUPLICATE_TRANSCRIPT_VERSION',
    );

    // 2. MULTIPLE_ACTIVE_TRANSCRIPTS (versionNumber: 2, isActiveVersion: true while local v1 is active)
    const multiActiveDoc = buildBackupDocumentV2(
      {
        workspaces: [b1.workspace],
        userProfiles: [],
        workspacePreferences: [],
        lexicalForms: [],
        vocabularyItems: [],
        vocabularyOccurrences: [],
        decks: [],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [b1.mediaSource],
        transcripts: [
          {
            ...b1.transcript,
            id: 'tr-v2-active-conflict',
            versionNumber: 2,
            isActiveVersion: true,
            contentHash: 'hash-v2-conflict',
          },
        ],
        transcriptSegments: [
          {
            ...b1.segment,
            id: 'seg-v2-active-conflict',
            transcriptId: 'tr-v2-active-conflict',
          },
        ],
      },
      '2026-12-04T10:00:00.000Z',
    );
    const multiActiveRes = await dst.localBackupUseCase.previewImport(
      JSON.stringify(multiActiveDoc),
    );
    expect(multiActiveRes.conflicts.map((c) => c.reasonCode)).toContain(
      'MULTIPLE_ACTIVE_TRANSCRIPTS',
    );

    // 3. IMMUTABLE_RECORD_MISMATCH on TranscriptSegment
    const modifiedSegmentDoc = buildBackupDocumentV2(
      {
        workspaces: [b1.workspace],
        userProfiles: [],
        workspacePreferences: [],
        lexicalForms: [],
        vocabularyItems: [],
        vocabularyOccurrences: [],
        decks: [],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [b1.mediaSource],
        transcripts: [b1.transcript],
        transcriptSegments: [
          {
            ...b1.segment,
            text: 'Mutated segment text',
          },
        ],
      },
      '2026-12-04T10:00:00.000Z',
    );
    const segMismatchRes = await dst.localBackupUseCase.previewImport(
      JSON.stringify(modifiedSegmentDoc),
    );
    expect(segMismatchRes.conflicts.map((c) => c.reasonCode)).toContain(
      'IMMUTABLE_RECORD_MISMATCH',
    );

    // 4. DANGLING_MEDIA_SOURCE_LINK (Deck in ws-link-conflict links to MediaSource ID whose incoming ws-link-conflict definition conflicts with existing b1.mediaSource in ws-phaseb)
    const otherBundle = makeWorkspaceBundle('link-conflict');
    const danglingLinkDoc = buildBackupDocumentV2(
      {
        workspaces: [otherBundle.workspace],
        userProfiles: [],
        workspacePreferences: [],
        lexicalForms: [],
        vocabularyItems: [],
        vocabularyOccurrences: [],
        decks: [
          {
            ...otherBundle.deck,
            mediaSourceId: b1.mediaSource.id,
          },
        ],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [
          {
            ...otherBundle.mediaSource,
            id: b1.mediaSource.id,
          },
        ],
        transcripts: [],
        transcriptSegments: [],
      },
      '2026-12-04T10:00:00.000Z',
    );
    const danglingLinkRes = await dst.localBackupUseCase.previewImport(
      JSON.stringify(danglingLinkDoc),
    );
    expect(danglingLinkRes.conflicts.map((c) => c.reasonCode)).toContain(
      'DANGLING_MEDIA_SOURCE_LINK',
    );

    // 5. INVALID_OCCURRENCE_LINKAGE: legacy-declared occurrence in backup becomes PARTIAL when combined with local Transcript!
    const partialAcrossDbDoc = buildBackupDocumentV2(
      {
        workspaces: [b1.workspace],
        userProfiles: [],
        workspacePreferences: [],
        lexicalForms: [b1.lexicalForm],
        vocabularyItems: [b1.vocabItem],
        vocabularyOccurrences: [
          {
            ...b1.occurrence,
            id: 'occ-legacy-partial-in-db',
            transcriptId: b1.transcript.id, // exists locally!
            transcriptSegmentId: 'nonexistent-seg-999', // missing!
          },
        ],
        decks: [],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [],
        transcripts: [],
        transcriptSegments: [],
      },
      '2026-12-04T10:00:00.000Z',
      {occurrenceIds: ['occ-legacy-partial-in-db']},
    );
    const partialAcrossDbRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(partialAcrossDbDoc),
      {confirmed: true},
    );
    expect(partialAcrossDbRes.status).toBe('rejected-conflict');
    expect(partialAcrossDbRes.conflicts.map((c) => c.reasonCode)).toContain(
      'INVALID_OCCURRENCE_LINKAGE',
    );
  });

  it('enforces Stage 3.1R5 full-DB classification during scoped exports without false legacy downgrade or appMeta mutation', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    const bA = makeWorkspaceBundle('A');
    const bB = makeWorkspaceBundle('B');

    await seedBundle(container, bA);
    await seedBundle(container, bB);

    // Add one genuine unresolved legacy occurrence to ws-A and one to ws-B
    const uow = container.unitOfWork as IndexedDbUnitOfWork;
    const legacyOccA: VocabularyOccurrence = {
      id: 'occ-legacy-A',
      workspaceId: bA.workspace.id,
      vocabularyItemId: bA.vocabItem.id,
      transcriptId: 'legacy-only-tr-A',
      transcriptSegmentId: 'legacy-only-seg-A',
      startOffset: 0,
      endOffset: 4,
      contextSnippetEn: 'Legacy A text',
      contextTranslationFa: null,
      createdAtIso: '2026-12-04T09:10:00.000Z',
    };
    const legacyOccB: VocabularyOccurrence = {
      id: 'occ-legacy-B',
      workspaceId: bB.workspace.id,
      vocabularyItemId: bB.vocabItem.id,
      transcriptId: 'legacy-only-tr-B',
      transcriptSegmentId: 'legacy-only-seg-B',
      startOffset: 0,
      endOffset: 4,
      contextSnippetEn: 'Legacy B text',
      contextTranslationFa: null,
      createdAtIso: '2026-12-04T09:10:00.000Z',
    };
    await uow.executeWithContext(
      ['vocabularyOccurrences', 'appMeta'],
      'readwrite',
      async (ctx) => {
        await ctx.put('vocabularyOccurrences', legacyOccA);
        await ctx.put('vocabularyOccurrences', legacyOccB);
        await ctx.put('appMeta', {
          key: V1_TO_V2_BASELINE_META_KEY,
          value: {
            schemaFrom: 1,
            schemaTo: 2,
            migratedAtIso: '2026-12-04T08:00:00.000Z',
            occurrenceIds: ['occ-legacy-A', 'occ-legacy-B'],
            clearedDeckMediaLinks: [],
          },
          updatedAtIso: '2026-12-04T08:00:00.000Z',
        });
      },
    );

    // 1. Clean scoped export of ws-A includes ws-A records + only occ-legacy-A (excludes ws-B & occ-legacy-B)
    const scopedA = await container.localBackupUseCase.exportBackup({
      workspaceIds: [bA.workspace.id],
    });
    expect(scopedA.document.data.workspaces.map((w) => w.id)).toEqual([
      bA.workspace.id,
    ]);
    expect(scopedA.document.legacyBaseline.occurrenceIds).toEqual([
      'occ-legacy-A',
    ]);
    expect(scopedA.json).not.toContain('occ-legacy-B');

    // appMeta baseline remains untouched by exportBackup (purely readonly)
    const baselineAfterExport = await uow.executeWithContext(
      ['appMeta'],
      'readonly',
      (ctx) =>
        ctx.get<{value: {occurrenceIds: string[]}}>(
          'appMeta',
          V1_TO_V2_BASELINE_META_KEY,
        ),
    );
    expect(baselineAfterExport?.value.occurrenceIds).toEqual([
      'occ-legacy-A',
      'occ-legacy-B',
    ]);

    // 2. R5 Critical Case: Occurrence in ws-A points to Transcript & Segment that exist in ws-B (excluded from export scope).
    // Scoped export of ws-A MUST reject loudly as CROSS_WORKSPACE_REFERENCE (never misclassify as legacy!).
    const crossWsOcc: VocabularyOccurrence = {
      id: 'occ-cross-A-to-B',
      workspaceId: bA.workspace.id,
      vocabularyItemId: bA.vocabItem.id,
      transcriptId: bB.transcript.id,
      transcriptSegmentId: bB.segment.id,
      startOffset: 0,
      endOffset: 5,
      contextSnippetEn: bB.segment.text,
      contextTranslationFa: null,
      createdAtIso: '2026-12-04T09:11:00.000Z',
    };
    await uow.executeWithContext(
      ['vocabularyOccurrences'],
      'readwrite',
      (ctx) => ctx.put('vocabularyOccurrences', crossWsOcc),
    );

    await expect(
      container.localBackupUseCase.exportBackup({
        workspaceIds: [bA.workspace.id],
      }),
    ).rejects.toThrow(/CROSS_WORKSPACE_REFERENCE/);

    // 3. R5 Critical Case: Replace with a PARTIAL DB occurrence (Transcript exists in DB, Segment missing).
    // Must reject loudly as INVALID_PARTIAL_OR_INCONSISTENT even if ID were present in baseline.
    await uow.executeWithContext(
      ['vocabularyOccurrences', 'appMeta'],
      'readwrite',
      async (ctx) => {
        await ctx.put('vocabularyOccurrences', {
          ...crossWsOcc,
          transcriptId: bA.transcript.id,
          transcriptSegmentId: 'missing-seg-in-db',
        });
        await ctx.put('appMeta', {
          key: V1_TO_V2_BASELINE_META_KEY,
          value: {
            schemaFrom: 1,
            schemaTo: 2,
            migratedAtIso: '2026-12-04T08:00:00.000Z',
            occurrenceIds: ['occ-legacy-A', 'occ-legacy-B', crossWsOcc.id],
            clearedDeckMediaLinks: [],
          },
          updatedAtIso: '2026-12-04T08:00:00.000Z',
        });
      },
    );

    await expect(
      container.localBackupUseCase.exportBackup({
        workspaceIds: [bA.workspace.id],
      }),
    ).rejects.toThrow(/INVALID_PARTIAL_OR_INCONSISTENT/);
  });

  it('Stage 3.2R: enforces strict Phase A/B occurrence validation regardless of legacyBaseline, removes resolved IDs from baseline, and keeps failed imports atomic', async () => {
    const b1 = makeWorkspaceBundle('s32r');
    const basePayload = {
      workspaces: [b1.workspace],
      userProfiles: [b1.profile],
      workspacePreferences: [b1.preferences],
      lexicalForms: [b1.lexicalForm],
      vocabularyItems: [b1.vocabItem],
      vocabularyOccurrences: [b1.occurrence],
      decks: [b1.deck],
      flashcards: [b1.flashcard],
      schedulingStates: [],
      reviewLogs: [],
      mediaSources: [b1.mediaSource],
      transcripts: [b1.transcript],
      transcriptSegments: [b1.segment],
    };

    // Seed destination with an existing unrelated workspace to verify failed imports leave destination untouched
    const dst = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });
    const destSeed = makeWorkspaceBundle('dest-keep');
    await seedBundle(dst, destSeed);
    const uow = dst.unitOfWork as IndexedDbUnitOfWork;

    // 1. Resolved occurrence + declared legacy ID + empty [0, 0) span -> MUST reject in Phase A and leave destination unchanged
    const resolvedLegacyEmptySpanDoc = buildBackupDocumentV2(
      {
        ...basePayload,
        vocabularyOccurrences: [
          {
            ...b1.occurrence,
            startOffset: 0,
            endOffset: 0,
          },
        ],
      },
      '2026-12-05T03:00:00.000Z',
      {occurrenceIds: [b1.occurrence.id]},
    );
    const emptySpanRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(resolvedLegacyEmptySpanDoc),
      {confirmed: true},
    );
    expect(emptySpanRes.status).toBe('rejected-validation');
    expect(
      await dst.workspaceRepository.findWorkspaceById(b1.workspace.id),
    ).toBeNull();
    expect(
      await dst.workspaceRepository.findWorkspaceById(destSeed.workspace.id),
    ).toEqual(destSeed.workspace);

    // 2. Undeclared unresolved occurrence -> reject and leave destination unchanged
    const undeclaredUnresolvedDoc = buildBackupDocumentV2(
      {
        ...basePayload,
        vocabularyOccurrences: [
          {
            ...b1.occurrence,
            id: 'occ-undeclared',
            transcriptId: 'missing-tr-undeclared',
            transcriptSegmentId: 'missing-seg-undeclared',
          },
        ],
        flashcards: [],
      },
      '2026-12-05T03:00:00.000Z',
      {occurrenceIds: []},
    );
    const undeclaredRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(undeclaredUnresolvedDoc),
      {confirmed: true},
    );
    expect(undeclaredRes.status).toBe('rejected-validation');
    expect(
      await dst.workspaceRepository.findWorkspaceById(b1.workspace.id),
    ).toBeNull();

    // 3. Exactly one missing reference -> reject (Phase A) and leave destination unchanged
    const oneMissingRefDoc = buildBackupDocumentV2(
      {
        ...basePayload,
        vocabularyOccurrences: [
          {
            ...b1.occurrence,
            transcriptId: 'missing-only-tr',
          },
        ],
      },
      '2026-12-05T03:00:00.000Z',
      {occurrenceIds: [b1.occurrence.id]},
    );
    const oneMissingRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(oneMissingRefDoc),
      {confirmed: true},
    );
    expect(oneMissingRes.status).toBe('rejected-validation');
    expect(
      await dst.workspaceRepository.findWorkspaceById(b1.workspace.id),
    ).toBeNull();

    // 4. Phase B: Occurrence in backup has unresolved refs inside backup + declared legacy + empty [0, 0) span,
    //    when destination ALREADY contains matching Transcript + TranscriptSegment -> MUST reject in Phase B!
    const backupLegacyEmptyAgainstDestDoc = buildBackupDocumentV2(
      {
        workspaces: [destSeed.workspace],
        userProfiles: [],
        workspacePreferences: [],
        lexicalForms: [destSeed.lexicalForm],
        vocabularyItems: [destSeed.vocabItem],
        vocabularyOccurrences: [
          {
            ...destSeed.occurrence,
            id: 'occ-empty-against-dest',
            startOffset: 0,
            endOffset: 0,
          },
        ],
        decks: [],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [],
        transcripts: [],
        transcriptSegments: [],
      },
      '2026-12-05T03:00:00.000Z',
      {occurrenceIds: ['occ-empty-against-dest']},
    );
    const phaseBEmptyRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(backupLegacyEmptyAgainstDestDoc),
      {confirmed: true},
    );
    expect(phaseBEmptyRes.status).toBe('rejected-conflict');
    expect(phaseBEmptyRes.conflicts.map((c) => c.reasonCode)).toContain(
      'INVALID_OCCURRENCE_LINKAGE',
    );
    expect(
      await dst.vocabularyRepository.listOccurrencesByVocabularyItem(
        destSeed.vocabItem.id,
      ),
    ).toEqual([destSeed.occurrence]);

    // 5. Resolved occurrence + declared legacy ID + valid span -> accept and remove ID from effective legacy baseline
    const resolvedDeclaredLegacyValidDoc = buildBackupDocumentV2(
      basePayload,
      '2026-12-05T03:00:00.000Z',
      {occurrenceIds: [b1.occurrence.id]},
    );
    const resolvedValidRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(resolvedDeclaredLegacyValidDoc),
      {confirmed: true},
    );
    expect(resolvedValidRes.status).toBe('imported');
    const baselineAfterResolved = await uow.executeWithContext(
      ['appMeta'],
      'readonly',
      (ctx) =>
        ctx.get<{value: {occurrenceIds: string[]}}>(
          'appMeta',
          V1_TO_V2_BASELINE_META_KEY,
        ),
    );
    expect(baselineAfterResolved).toBeUndefined();

    // 6. Truly unresolved occurrence + declared legacy ID -> accept as legacy and record in effective legacy baseline
    const legacyUnresolvedOcc: VocabularyOccurrence = {
      ...b1.occurrence,
      id: 'occ-truly-legacy',
      transcriptId: 'legacy-only-tr-99',
      transcriptSegmentId: 'legacy-only-seg-99',
      startOffset: 0,
      endOffset: 0,
      contextSnippetEn: 'Legacy snippet preserved.',
    };
    const b2 = makeWorkspaceBundle('legacy-only');
    const trulyLegacyDoc = buildBackupDocumentV2(
      {
        workspaces: [b2.workspace],
        userProfiles: [b2.profile],
        workspacePreferences: [b2.preferences],
        lexicalForms: [b2.lexicalForm],
        vocabularyItems: [b2.vocabItem],
        vocabularyOccurrences: [
          {
            ...legacyUnresolvedOcc,
            workspaceId: b2.workspace.id,
            vocabularyItemId: b2.vocabItem.id,
          },
        ],
        decks: [{...b2.deck, mediaSourceId: null}],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [],
        transcripts: [],
        transcriptSegments: [],
      },
      '2026-12-05T03:05:00.000Z',
      {occurrenceIds: [legacyUnresolvedOcc.id]},
    );
    const trulyLegacyRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(trulyLegacyDoc),
      {confirmed: true},
    );
    expect(trulyLegacyRes.status).toBe('imported');
    const baselineAfterLegacy = await uow.executeWithContext(
      ['appMeta'],
      'readonly',
      (ctx) =>
        ctx.get<{value: {occurrenceIds: string[]}}>(
          'appMeta',
          V1_TO_V2_BASELINE_META_KEY,
        ),
    );
    expect(baselineAfterLegacy?.value.occurrenceIds).toEqual([
      legacyUnresolvedOcc.id,
    ]);

    // 7. Existing destination references + baseline healing:
    //    Destination has a pre-existing legacy occurrence pointing to missing tr-heal/seg-heal with a valid span;
    //    importing backup that supplies tr-heal/seg-heal heals it and removes its ID from appMeta baseline!
    const bHeal = makeWorkspaceBundle('heal');
    await seedBundle(dst, {
      ...bHeal,
      mediaSource: bHeal.mediaSource,
    });
    const healOccId = 'occ-local-to-heal';
    const healTrId = 'tr-heal-v2';
    const healSegId = 'seg-heal-v2';
    const healText = 'Healed context snippet ready.';
    await uow.executeWithContext(
      ['vocabularyOccurrences', 'appMeta'],
      'readwrite',
      async (ctx) => {
        await ctx.put('vocabularyOccurrences', {
          id: healOccId,
          workspaceId: bHeal.workspace.id,
          vocabularyItemId: bHeal.vocabItem.id,
          transcriptId: healTrId,
          transcriptSegmentId: healSegId,
          startOffset: 7,
          endOffset: 14,
          contextSnippetEn: healText,
          contextTranslationFa: null,
          createdAtIso: '2026-12-05T03:06:00.000Z',
        } satisfies VocabularyOccurrence);
        await ctx.put('appMeta', {
          key: V1_TO_V2_BASELINE_META_KEY,
          value: {
            schemaFrom: 1,
            schemaTo: 2,
            migratedAtIso: '2026-12-05T03:06:00.000Z',
            occurrenceIds: [legacyUnresolvedOcc.id, healOccId],
            clearedDeckMediaLinks: [],
          },
          updatedAtIso: '2026-12-05T03:06:00.000Z',
        });
      },
    );

    const healBackupDoc = buildBackupDocumentV2(
      {
        workspaces: [bHeal.workspace],
        userProfiles: [],
        workspacePreferences: [],
        lexicalForms: [],
        vocabularyItems: [],
        vocabularyOccurrences: [],
        decks: [],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
        mediaSources: [bHeal.mediaSource],
        transcripts: [
          {
            ...bHeal.transcript,
            id: healTrId,
            versionNumber: 2,
            parentTranscriptId: bHeal.transcript.id,
            isActiveVersion: false,
            contentHash: 'hash-heal-v2',
            segmentCount: 1,
          },
          // Also include identical bHeal.transcript as existing destination parent reference
          bHeal.transcript,
        ],
        transcriptSegments: [
          {
            ...bHeal.segment,
            id: healSegId,
            transcriptId: healTrId,
            text: healText,
          },
          bHeal.segment,
        ],
      },
      '2026-12-05T03:07:00.000Z',
    );
    const healRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(healBackupDoc),
      {confirmed: true},
    );
    expect(healRes.status).toBe('imported');

    const baselineAfterHeal = await uow.executeWithContext(
      ['appMeta'],
      'readonly',
      (ctx) =>
        ctx.get<{value: {occurrenceIds: string[]}}>(
          'appMeta',
          V1_TO_V2_BASELINE_META_KEY,
        ),
    );
    expect(baselineAfterHeal?.value.occurrenceIds).toEqual([
      legacyUnresolvedOcc.id,
    ]);
  });

  it('Stage 3.2R: enforces Transcript parent-chain invariants (cycles, same/higher parent versions, cross-media, cross-workspace, and valid multi-version chain) in backup Phase A and Phase B', async () => {
    const bA = makeWorkspaceBundle('chainA');
    const bB = makeWorkspaceBundle('chainB');

    const tr1: Transcript = {
      ...bA.transcript,
      id: 'tr-chain-1',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: false,
      contentHash: 'hash-c1',
    };
    const tr2: Transcript = {
      ...bA.transcript,
      id: 'tr-chain-2',
      versionNumber: 2,
      parentTranscriptId: tr1.id,
      isActiveVersion: false,
      contentHash: 'hash-c2',
    };
    const tr3: Transcript = {
      ...bA.transcript,
      id: 'tr-chain-3',
      versionNumber: 3,
      parentTranscriptId: tr2.id,
      isActiveVersion: true,
      contentHash: 'hash-c3',
    };
    const seg1: TranscriptSegment = {
      ...bA.segment,
      id: 'seg-chain-1',
      transcriptId: tr1.id,
    };
    const seg2: TranscriptSegment = {
      ...bA.segment,
      id: 'seg-chain-2',
      transcriptId: tr2.id,
    };
    const seg3: TranscriptSegment = {
      ...bA.segment,
      id: 'seg-chain-3',
      transcriptId: tr3.id,
    };

    const baseDocPayload = {
      workspaces: [bA.workspace, bB.workspace],
      userProfiles: [],
      workspacePreferences: [],
      lexicalForms: [],
      vocabularyItems: [],
      vocabularyOccurrences: [],
      decks: [],
      flashcards: [],
      schedulingStates: [],
      reviewLogs: [],
      mediaSources: [
        bA.mediaSource,
        {
          ...bA.mediaSource,
          id: 'ms-other-in-wsA',
          sourceUrl: 'https://example.com/podcasts/otherA',
        },
        bB.mediaSource,
      ],
      transcripts: [tr1, tr2, tr3],
      transcriptSegments: [seg1, seg2, seg3],
    };

    const dst = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });

    // 1. Multi-hop cycle A -> B -> C -> A (tr1 -> tr3 -> tr2 -> tr1)
    const cycleDoc = buildBackupDocumentV2(
      {
        ...baseDocPayload,
        transcripts: [
          {...tr1, parentTranscriptId: tr3.id},
          tr2,
          tr3,
        ],
      },
      '2026-12-05T03:10:00.000Z',
    );
    const cyclePreview = await dst.localBackupUseCase.previewImport(
      JSON.stringify(cycleDoc),
    );
    expect(cyclePreview.isValid).toBe(false);
    expect(cyclePreview.validationErrors.map((e) => e.code)).toContain(
      'INVALID_RECORD',
    );

    // 2. Parent with same version number (must reject)
    const sameVersionDoc = buildBackupDocumentV2(
      {
        ...baseDocPayload,
        transcripts: [
          tr1,
          {...tr2, versionNumber: 1, contentHash: 'hash-same-v'},
        ],
        transcriptSegments: [seg1, seg2],
      },
      '2026-12-05T03:10:00.000Z',
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(sameVersionDoc),
        )
      ).isValid,
    ).toBe(false);

    // 3. Parent with higher version number (v1 parented to v2 -> must reject)
    const higherParentDoc = buildBackupDocumentV2(
      {
        ...baseDocPayload,
        transcripts: [
          {...tr1, parentTranscriptId: tr2.id},
          {...tr2, parentTranscriptId: null, isActiveVersion: true},
        ],
        transcriptSegments: [seg1, seg2],
      },
      '2026-12-05T03:10:00.000Z',
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(higherParentDoc),
        )
      ).isValid,
    ).toBe(false);

    // 4. Parent belonging to a different MediaSource -> reject
    const diffMediaParentDoc = buildBackupDocumentV2(
      {
        ...baseDocPayload,
        transcripts: [
          {...tr1, mediaSourceId: 'ms-other-in-wsA'},
          tr2,
        ],
        transcriptSegments: [seg1, seg2],
      },
      '2026-12-05T03:10:00.000Z',
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(diffMediaParentDoc),
        )
      ).isValid,
    ).toBe(false);

    // 5. Parent belonging to another Workspace -> reject
    const diffWsParentDoc = buildBackupDocumentV2(
      {
        ...baseDocPayload,
        transcripts: [
          {
            ...bB.transcript,
            id: 'tr-wsB-parent',
            isActiveVersion: true,
          },
          {
            ...tr2,
            parentTranscriptId: 'tr-wsB-parent',
            isActiveVersion: true,
          },
        ],
        transcriptSegments: [
          {
            ...bB.segment,
            id: 'seg-wsB-parent',
            transcriptId: 'tr-wsB-parent',
          },
          seg2,
        ],
      },
      '2026-12-05T03:10:00.000Z',
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(diffWsParentDoc),
        )
      ).isValid,
    ).toBe(false);

    // 6. Valid multi-version parent chain (v1 -> v2 -> v3) imports cleanly
    const validChainDoc = buildBackupDocumentV2(
      baseDocPayload,
      '2026-12-05T03:10:00.000Z',
    );
    const validImport = await dst.localBackupUseCase.importBackup(
      JSON.stringify(validChainDoc),
      {confirmed: true},
    );
    expect(validImport.status).toBe('imported');
    expect(validImport.importedCounts.transcripts).toBe(3);

    // 7. Phase B check against pre-existing destination records:
    //    Attempting to import an edited tr1 pointing to tr3 (closing a cycle against existing DB) is rejected as ID_CONTENT_MISMATCH
    const phaseBCycleAttemptDoc = buildBackupDocumentV2(
      {
        ...baseDocPayload,
        transcripts: [
          {...tr1, parentTranscriptId: tr3.id},
          tr2,
          tr3,
        ],
      },
      '2026-12-05T03:11:00.000Z',
    );
    const phaseBCycleRes = await dst.localBackupUseCase.importBackup(
      JSON.stringify(phaseBCycleAttemptDoc),
      {confirmed: true},
    );
    expect(phaseBCycleRes.status).toBe('rejected-validation');

    //    Attempting to import tr4 (v4) whose parent is tr3 in wsA while tr4 claims ms-other-in-wsA
    //    against existing destination tr3 fails parent mediaSource check in Phase A/B
    const crossMediaAgainstDestDoc = buildBackupDocumentV2(
      {
        ...baseDocPayload,
        transcripts: [
          tr1,
          tr2,
          tr3,
          {
            ...tr3,
            id: 'tr-chain-4',
            mediaSourceId: 'ms-other-in-wsA',
            versionNumber: 4,
            parentTranscriptId: tr3.id,
            contentHash: 'hash-c4',
          },
        ],
        transcriptSegments: [
          seg1,
          seg2,
          seg3,
          {
            ...seg3,
            id: 'seg-chain-4',
            transcriptId: 'tr-chain-4',
          },
        ],
      },
      '2026-12-05T03:12:00.000Z',
    );
    expect(
      (
        await dst.localBackupUseCase.previewImport(
          JSON.stringify(crossMediaAgainstDestDoc),
        )
      ).isValid,
    ).toBe(false);
  });
});
