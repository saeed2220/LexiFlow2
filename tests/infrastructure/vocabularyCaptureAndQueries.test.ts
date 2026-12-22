import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it} from 'vitest';
import {
  VocabularyTranscriptUseCase,
  type IIdGenerator,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  type LexicalForm,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../src/domain';
import {buildBackupDocumentV1} from '../../src/infrastructure/backup/backupSerializer';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  runIndexedDbTransaction,
} from '../../src/infrastructure/database';

const SAMPLE_SRT = [
  '1',
  '00:00:01,000 --> 00:00:04,000',
  'Host: We need to break down this architecture carefully.',
  '',
  '2',
  '00:00:05,000 --> 00:00:08,000',
  'Guest: Let us set up a reliable baseline first.',
].join('\n');

const SAMPLE_SRT_V2 = [
  '1',
  '00:00:01,000 --> 00:00:04,000',
  'Host: Updated transcript version with 😀 surrogate emoji and clear text.',
].join('\n');

async function seedWorkspaceAndTranscript(factory = new FakeIDBFactory()) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const guest = await container.guestSessionUseCase.enterOrResumeGuestSession();
  const workspace = guest.workspace!;

  const imported =
    await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'pasted-transcript',
        title: 'Engineering Talk',
        onDuplicateMediaSource: 'create-separate',
      },
      transcriptInput: {
        kind: 'text',
        text: SAMPLE_SRT,
        format: 'srt',
        language: 'en',
      },
      origin: 'pasted-text',
      acknowledgeWarnings: true,
      onDuplicateTranscript: 'reject',
    });

  return {container, factory, workspace, imported};
}

async function readVocabularyStores(client: IndexedDbClient): Promise<{
  lexicalForms: LexicalForm[];
  vocabularyItems: VocabularyItem[];
  vocabularyOccurrences: VocabularyOccurrence[];
}> {
  return runIndexedDbTransaction(
    client,
    ['lexicalForms', 'vocabularyItems', 'vocabularyOccurrences'],
    'readonly',
    async (ctx) => ({
      lexicalForms: await ctx.getAll<LexicalForm>('lexicalForms'),
      vocabularyItems: await ctx.getAll<VocabularyItem>('vocabularyItems'),
      vocabularyOccurrences: await ctx.getAll<VocabularyOccurrence>(
        'vocabularyOccurrences',
      ),
    }),
  );
}

describe('Stage 3.5C: IndexedDB vocabulary capture, atomic rollback, queries, and backup integrity', () => {
  it('resolves vocabularyTranscriptUseCase cleanly when indexedDbFactory is null without opening IndexedDB', () => {
    const container = createApplicationContainer({indexedDbFactory: null});
    expect(container.vocabularyTranscriptUseCase).toBeDefined();
    expect(container.vocabularyCaptureRepository).toBeDefined();
  });

  it('captures vocabulary atomically, supports historical versions, enforces archive gates, preserves post-archive reads & Flashcard primaryOccurrenceId', async () => {
    const {container, workspace, imported} = await seedWorkspaceAndTranscript();
    const seg0 = imported.segments[0]!;
    const seg1 = imported.segments[1]!;

    const seg0Text = seg0.text;
    const breakOffset = seg0Text.indexOf('break down');
    const archOffset = seg0Text.indexOf('architecture');

    const captured1 =
      await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        {
          workspaceId: workspace.id,
          writtenForm: 'Break down',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'phrasal verb',
          persianMeaning: 'تجزیه کردن',
          category: 'phrasal-verb',
          cefrLevel: 'B2',
          usageNoteFa: 'در متن فنی',
          ipa: '/breɪk daʊn/',
          transcriptId: imported.transcript.id,
          transcriptSegmentId: seg0.id,
          startOffset: breakOffset,
          endOffset: breakOffset + 'break down'.length,
          selectedText: 'break down',
          contextSnippetEn: seg0Text,
          contextTranslationFa: 'ما باید این معماری را با دقت تجزیه کنیم.',
        },
      );

    expect(captured1.status).toBe('created');
    expect(captured1.detail.selectedText).toBe('break down');
    expect(captured1.detail.isHistoricalTranscriptVersion).toBe(false);
    expect(captured1.detail.isArchivedContext).toBe(false);

    // Protect shared LexicalForm.ipa through VocabularyUseCase.updateVocabularyItem
    const edited = await container.vocabularyUseCase.updateVocabularyItem({
      workspaceId: workspace.id,
      vocabularyItemId: captured1.vocabularyItem.id,
      senseIndex: 1,
      partOfSpeech: 'phrasal verb',
      persianMeaning: 'تجزیه و تحلیل کردن',
      category: 'phrasal-verb',
      cefrLevel: 'B2',
      usageNoteFa: 'به‌روزشده',
      ipa: '/SHOULD_NOT_CHANGE/',
    });
    expect(edited.lexicalForm.ipa).toBe('/breɪk daʊn/');

    // Second vocab & occurrence on seg0 (earlier/later offset sorting test) + seg1
    const captured2 =
      await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        {
          workspaceId: workspace.id,
          writtenForm: 'architecture',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'noun',
          persianMeaning: 'معماری',
          category: 'word',
          cefrLevel: 'B2',
          usageNoteFa: null,
          ipa: null,
          transcriptId: imported.transcript.id,
          transcriptSegmentId: seg0.id,
          startOffset: archOffset,
          endOffset: archOffset + 'architecture'.length,
          selectedText: 'architecture',
          contextSnippetEn: seg0Text,
        },
      );

    // Overlapping span on same segment for a distinct VocabularyItem ("break")
    const capturedOverlap =
      await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        {
          workspaceId: workspace.id,
          writtenForm: 'break',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'verb',
          persianMeaning: 'شکستن',
          category: 'word',
          cefrLevel: 'A2',
          usageNoteFa: null,
          transcriptId: imported.transcript.id,
          transcriptSegmentId: seg0.id,
          startOffset: breakOffset,
          endOffset: breakOffset + 'break'.length,
          selectedText: 'break',
          contextSnippetEn: seg0Text,
        },
      );

    // Attach occurrence on segment 1 via addOccurrenceToVocabulary
    const seg1ArchOffset = seg1.text.indexOf('reliable');
    await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
      workspaceId: workspace.id,
      writtenForm: 'reliable',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'قابل اعتماد',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
      transcriptId: imported.transcript.id,
      transcriptSegmentId: seg1.id,
      startOffset: seg1ArchOffset,
      endOffset: seg1ArchOffset + 'reliable'.length,
      selectedText: 'reliable',
      contextSnippetEn: seg1.text,
    });

    // Attach another occurrence of "break" in seg1
    const seg1SetOffset = seg1.text.indexOf('set up');
    const attached =
      await container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: workspace.id,
        vocabularyItemId: capturedOverlap.vocabularyItem.id,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg1.id,
        startOffset: seg1SetOffset,
        endOffset: seg1SetOffset + 'set up'.length,
        selectedText: 'set up',
        contextSnippetEn: seg1.text,
      });
    expect(attached.status).toBe('created');

    // Create a Deck and Flashcard referencing primaryOccurrenceId from transcript capture
    const deckSummary = await container.deckUseCase.createDeck({
      workspaceId: workspace.id,
      title: 'Tech Vocab',
      description: 'Talk vocabulary',
    });
    const flashcard = await container.flashcardUseCase.createFlashcard({
      workspaceId: workspace.id,
      deckId: deckSummary.deck.id,
      vocabularyItemId: captured1.vocabularyItem.id,
      primaryOccurrenceId: captured1.occurrence.id,
    });
    expect(flashcard.flashcard.primaryOccurrenceId).toBe(
      captured1.occurrence.id,
    );

    // Query checks: segment ordering, transcript ordering, workspace pagination
    const seg0Occs =
      await container.vocabularyTranscriptUseCase.listOccurrencesBySegment({
        workspaceId: workspace.id,
        transcriptSegmentId: seg0.id,
      });
    expect(seg0Occs.map((d) => d.selectedText)).toEqual([
      'break',
      'break down',
      'architecture',
    ]);

    const trOccs =
      await container.vocabularyTranscriptUseCase.listOccurrencesByTranscript({
        workspaceId: workspace.id,
        transcriptId: imported.transcript.id,
      });
    expect(trOccs).toHaveLength(5);
    expect(trOccs.map((d) => d.segment?.segmentIndex)).toEqual([0, 0, 0, 1, 1]);

    const page1 =
      await container.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
        workspaceId: workspace.id,
        limit: 2,
        offset: 0,
      });
    expect(page1.totalCount).toBe(5);
    expect(page1.items).toHaveLength(2);

    // Import v2 transcript -> v1 becomes historical (non-archived) -> capture STILL permitted on v1
    await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'attach-to-existing',
        mediaSourceId: imported.mediaSource.id,
      },
      transcriptInput: {
        kind: 'text',
        text: SAMPLE_SRT_V2,
        format: 'srt',
        language: 'en',
      },
      origin: 'pasted-text',
      acknowledgeWarnings: true,
      onDuplicateTranscript: 'reject',
    });

    const careOffset = seg0Text.indexOf('carefully');
    const historicalCapture =
      await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        {
          workspaceId: workspace.id,
          writtenForm: 'carefully',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'adverb',
          persianMeaning: 'با دقت',
          category: 'word',
          cefrLevel: 'A2',
          usageNoteFa: null,
          transcriptId: imported.transcript.id,
          transcriptSegmentId: seg0.id,
          startOffset: careOffset,
          endOffset: careOffset + 'carefully'.length,
          selectedText: 'carefully',
          contextSnippetEn: seg0Text,
        },
      );
    expect(historicalCapture.detail.isHistoricalTranscriptVersion).toBe(true);

    // MediaLibraryUseCase impact count reflects exact occurrences via listOccurrencesByTranscript
    const trImpact =
      await container.mediaLibraryUseCase.inspectTranscriptArchiveImpact({
        workspaceId: workspace.id,
        transcriptId: imported.transcript.id,
      });
    expect(trImpact.linkedVocabularyOccurrenceCount).toBe(6);

    // Archive MediaSource -> new capture rejected, existing reads + Flashcard.primaryOccurrenceId intact
    await container.mediaLibraryUseCase.archiveMediaSource({
      workspaceId: workspace.id,
      mediaSourceId: imported.mediaSource.id,
    });

    await expect(
      container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: workspace.id,
        vocabularyItemId: captured2.vocabularyItem.id,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg0.id,
        startOffset: archOffset,
        endOffset: archOffset + 'architecture'.length,
        selectedText: 'architecture',
        contextSnippetEn: seg0Text,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    const postArchiveDetail =
      await container.vocabularyTranscriptUseCase.findOccurrenceById({
        workspaceId: workspace.id,
        occurrenceId: captured1.occurrence.id,
      });
    expect(postArchiveDetail.isArchivedContext).toBe(true);

    const flashcardDetail =
      await container.flashcardUseCase.listWorkspaceFlashcards(workspace.id, {
        deckId: deckSummary.deck.id,
      });
    expect(flashcardDetail[0]?.primaryOccurrence?.id).toBe(
      captured1.occurrence.id,
    );
  });

  it('rolls back LexicalForm and VocabularyItem atomically with zero orphans when a later write fails in the IDB transaction', async () => {
    const factory = new FakeIDBFactory();
    const {container, workspace, imported} =
      await seedWorkspaceAndTranscript(factory);
    const seg0 = imported.segments[0]!;
    const offset = seg0.text.indexOf('architecture');

    // Pre-seed a colliding ID so VocabularyItem or Occurrence ctx.add hits ConstraintError mid-transaction
    const seeded =
      await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        {
          workspaceId: workspace.id,
          writtenForm: 'baseline',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'noun',
          persianMeaning: 'خط مبنا',
          category: 'word',
          cefrLevel: 'B2',
          usageNoteFa: null,
          transcriptId: imported.transcript.id,
          transcriptSegmentId: imported.segments[1]!.id,
          startOffset: imported.segments[1]!.text.indexOf('baseline'),
          endOffset:
            imported.segments[1]!.text.indexOf('baseline') + 'baseline'.length,
          selectedText: 'baseline',
          contextSnippetEn: imported.segments[1]!.text,
        },
      );

    const makeGuestAuthRepo = (): import('../../src/domain').IAuthRepository => {
      const session = {
        mode: 'guest' as const,
        profile: {
          id: 'p1',
          displayName: 'مهمان',
          email: null,
          mode: 'guest' as const,
          activeWorkspaceId: workspace.id,
          dailyGoalTarget: 20,
          createdAtIso: workspace.createdAtIso,
        },
        workspace,
        isPresentationDemo: false,
      };
      return {
        getCurrentSession: async () => session,
        restoreLocalSession: async () => session,
        saveLocalGuestSession: async () => session,
        previewSignIn: async () => ({
          accepted: false,
          isPresentationPlaceholder: true,
          code: 'DEFERRED_REAL_AUTH',
          messageFa: 'x',
        }),
        previewSignUp: async () => ({
          accepted: false,
          isPresentationPlaceholder: true,
          code: 'DEFERRED_REAL_AUTH',
          messageFa: 'x',
        }),
        previewPasswordReset: async () => ({
          accepted: false,
          isPresentationPlaceholder: true,
          code: 'RECOVERY_PREVIEW',
          messageFa: 'x',
        }),
        previewEnterGuestMode: async () => session,
        clearSession: async () => undefined,
      };
    };

    // Case A: Force failure on VocabularyItem write (collision with seeded.vocabularyItem.id) after LexicalForm is written
    const idsCollisionVocab = ['fresh-lf-id', seeded.vocabularyItem.id, 'fresh-occ-id'];
    let idxA = 0;
    const collisionUseCaseA = new VocabularyTranscriptUseCase({
      authRepository: makeGuestAuthRepo(),
      vocabularyRepository: container.vocabularyRepository,
      vocabularyCaptureRepository: container.vocabularyCaptureRepository,
      mediaSourceRepository: container.mediaSourceRepository,
      transcriptRepository: container.transcriptRepository,
      transcriptSegmentRepository: container.transcriptSegmentRepository,
      idGenerator: {
        nextId: () => idsCollisionVocab[idxA++]!,
      } satisfies IIdGenerator,
    });

    await expect(
      collisionUseCaseA.createVocabularyWithOccurrence({
        workspaceId: workspace.id,
        writtenForm: 'architecture',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'معماری',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg0.id,
        startOffset: offset,
        endOffset: offset + 'architecture'.length,
        selectedText: 'architecture',
        contextSnippetEn: seg0.text,
      }),
    ).rejects.toMatchObject({code: 'STORAGE_ERROR'});

    const client = new IndexedDbClient({indexedDbFactory: factory});
    const afterFailureA = await readVocabularyStores(client);
    expect(afterFailureA.lexicalForms.map((l) => l.normalizedForm)).toEqual([
      'baseline',
    ]);
    expect(afterFailureA.vocabularyItems).toHaveLength(1);
    expect(afterFailureA.vocabularyOccurrences).toHaveLength(1);

    // Case B: Force failure on Occurrence write (collision with seeded.occurrence.id) after LexicalForm & VocabularyItem are written
    const idsCollisionOcc = ['fresh-lf-2', 'fresh-vi-2', seeded.occurrence.id];
    let idxB = 0;
    const collisionUseCaseB = new VocabularyTranscriptUseCase({
      authRepository: makeGuestAuthRepo(),
      vocabularyRepository: container.vocabularyRepository,
      vocabularyCaptureRepository: container.vocabularyCaptureRepository,
      mediaSourceRepository: container.mediaSourceRepository,
      transcriptRepository: container.transcriptRepository,
      transcriptSegmentRepository: container.transcriptSegmentRepository,
      idGenerator: {
        nextId: () => idsCollisionOcc[idxB++]!,
      },
    });

    await expect(
      collisionUseCaseB.createVocabularyWithOccurrence({
        workspaceId: workspace.id,
        writtenForm: 'architecture',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'معماری',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg0.id,
        startOffset: offset,
        endOffset: offset + 'architecture'.length,
        selectedText: 'architecture',
        contextSnippetEn: seg0.text,
      }),
    ).rejects.toMatchObject({code: 'STORAGE_ERROR'});

    const afterFailureB = await readVocabularyStores(client);
    expect(afterFailureB.lexicalForms.map((l) => l.normalizedForm)).toEqual([
      'baseline',
    ]);
    expect(afterFailureB.vocabularyItems).toHaveLength(1);
    expect(afterFailureB.vocabularyOccurrences).toHaveLength(1);
  });

  it('handles concurrent duplicate Promise.all submissions idempotently and serializes reject conflicts cleanly', async () => {
    const {container, factory, workspace, imported} =
      await seedWorkspaceAndTranscript();
    const seg0 = imported.segments[0]!;
    const breakOffset = seg0.text.indexOf('break down');
    const archOffset = seg0.text.indexOf('architecture');

    // Concurrent createVocabularyWithOccurrence with reuse-active
    const [resA, resB] = await Promise.all([
      container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: workspace.id,
        writtenForm: 'break down',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'تجزیه کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg0.id,
        startOffset: breakOffset,
        endOffset: breakOffset + 'break down'.length,
        selectedText: 'break down',
        contextSnippetEn: seg0.text,
        onExistingSense: 'reuse-active',
      }),
      container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: workspace.id,
        writtenForm: 'Break down',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'تجزیه کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg0.id,
        startOffset: breakOffset,
        endOffset: breakOffset + 'break down'.length,
        selectedText: 'break down',
        contextSnippetEn: seg0.text,
        onExistingSense: 'reuse-active',
      }),
    ]);

    expect(
      [resA.occurrenceStatus, resB.occurrenceStatus].sort(),
    ).toEqual(['created', 'reused-existing']);
    expect(resA.occurrence.id).toBe(resB.occurrence.id);

    // Concurrent addOccurrenceToVocabulary on identical span
    const seg1 = imported.segments[1]!;
    const setOffset = seg1.text.indexOf('set up');
    const [attA, attB] = await Promise.all([
      container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: workspace.id,
        vocabularyItemId: resA.vocabularyItem.id,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg1.id,
        startOffset: setOffset,
        endOffset: setOffset + 'set up'.length,
        selectedText: 'set up',
        contextSnippetEn: seg1.text,
      }),
      container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: workspace.id,
        vocabularyItemId: resA.vocabularyItem.id,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg1.id,
        startOffset: setOffset,
        endOffset: setOffset + 'set up'.length,
        selectedText: 'set up',
        contextSnippetEn: seg1.text,
      }),
    ]);
    expect([attA.status, attB.status].sort()).toEqual([
      'created',
      'reused-existing',
    ]);
    expect(attA.occurrence.id).toBe(attB.occurrence.id);

    // Concurrent create with default onExistingSense ('reject') -> 1 succeeds, 1 fails with DUPLICATE_VOCABULARY_SENSE
    const settled = await Promise.allSettled([
      container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: workspace.id,
        writtenForm: 'architecture',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'معماری',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg0.id,
        startOffset: archOffset,
        endOffset: archOffset + 'architecture'.length,
        selectedText: 'architecture',
        contextSnippetEn: seg0.text,
      }),
      container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: workspace.id,
        writtenForm: 'architecture',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'noun',
        persianMeaning: 'معماری ۲',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: imported.transcript.id,
        transcriptSegmentId: seg0.id,
        startOffset: archOffset,
        endOffset: archOffset + 'architecture'.length,
        selectedText: 'architecture',
        contextSnippetEn: seg0.text,
      }),
    ]);

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'DUPLICATE_VOCABULARY_SENSE',
    });

    const stores = await readVocabularyStores(
      new IndexedDbClient({indexedDbFactory: factory}),
    );
    expect(stores.vocabularyItems).toHaveLength(2);
    expect(stores.vocabularyOccurrences).toHaveLength(3);
  });

  it('enforces workspace isolation and corrupt-record detection on all new IVocabularyRepository occurrence queries', async () => {
    const factory = new FakeIDBFactory();
    const {container, workspace, imported} =
      await seedWorkspaceAndTranscript(factory);
    const seg0 = imported.segments[0]!;
    const offset = seg0.text.indexOf('architecture');

    const captured =
      await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        {
          workspaceId: workspace.id,
          writtenForm: 'architecture',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'noun',
          persianMeaning: 'معماری',
          category: 'word',
          cefrLevel: 'B2',
          usageNoteFa: null,
          transcriptId: imported.transcript.id,
          transcriptSegmentId: seg0.id,
          startOffset: offset,
          endOffset: offset + 'architecture'.length,
          selectedText: 'architecture',
          contextSnippetEn: seg0.text,
        },
      );

    expect(
      (await container.vocabularyRepository.findOccurrenceById(
        captured.occurrence.id,
      ))?.id,
    ).toBe(captured.occurrence.id);
    expect(
      await container.vocabularyRepository.findOccurrenceById(''),
    ).toBeNull();
    expect(
      await container.vocabularyRepository.listOccurrencesByWorkspace(
        workspace.id,
      ),
    ).toHaveLength(1);
    expect(
      await container.vocabularyRepository.listOccurrencesByWorkspace(
        'other-workspace',
      ),
    ).toEqual([]);
    expect(
      await container.vocabularyRepository.listOccurrencesByTranscript(
        workspace.id,
        imported.transcript.id,
      ),
    ).toHaveLength(1);
    expect(
      await container.vocabularyRepository.listOccurrencesByTranscript(
        'other-workspace',
        imported.transcript.id,
      ),
    ).toEqual([]);
    expect(
      await container.vocabularyRepository.listOccurrencesBySegment(
        workspace.id,
        seg0.id,
      ),
    ).toHaveLength(1);
    expect(
      await container.vocabularyRepository.listOccurrencesBySegment(
        'other-workspace',
        seg0.id,
      ),
    ).toEqual([]);

    // Inject corrupt occurrence record and verify CORRUPT_RECORD error
    const client = new IndexedDbClient({indexedDbFactory: factory});
    await runIndexedDbTransaction(
      client,
      ['vocabularyOccurrences'],
      'readwrite',
      async (ctx) => {
        await ctx.put('vocabularyOccurrences', {
          id: 'corrupt-occ',
          workspaceId: workspace.id,
          vocabularyItemId: captured.vocabularyItem.id,
          transcriptId: imported.transcript.id,
          transcriptSegmentId: seg0.id,
          startOffset: -5,
          endOffset: 3,
          contextSnippetEn: '',
          contextTranslationFa: null,
          createdAtIso: 'bad-date',
        });
      },
    );

    await expect(
      container.vocabularyRepository.findOccurrenceById('corrupt-occ'),
    ).rejects.toMatchObject({code: 'CORRUPT_RECORD'});
    await expect(
      container.vocabularyRepository.listOccurrencesByWorkspace(workspace.id),
    ).rejects.toMatchObject({code: 'CORRUPT_RECORD'});
    await expect(
      container.vocabularyRepository.listOccurrencesByTranscript(
        workspace.id,
        imported.transcript.id,
      ),
    ).rejects.toMatchObject({code: 'CORRUPT_RECORD'});
    await expect(
      container.vocabularyRepository.listOccurrencesBySegment(
        workspace.id,
        seg0.id,
      ),
    ).rejects.toMatchObject({code: 'CORRUPT_RECORD'});
  });

  it('preserves Backup V2 export/import/re-import compatibility and Backup V1 legacy occurrence readability', async () => {
    // 1. Export V2 after Stage 3.5C capture, import into fresh DB, and re-import into same DB
    const src = await seedWorkspaceAndTranscript(new FakeIDBFactory());
    const seg0 = src.imported.segments[0]!;
    const offset = seg0.text.indexOf('architecture');

    const captured =
      await src.container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        {
          workspaceId: src.workspace.id,
          writtenForm: 'architecture',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'noun',
          persianMeaning: 'معماری',
          category: 'word',
          cefrLevel: 'B2',
          usageNoteFa: null,
          transcriptId: src.imported.transcript.id,
          transcriptSegmentId: seg0.id,
          startOffset: offset,
          endOffset: offset + 'architecture'.length,
          selectedText: 'architecture',
          contextSnippetEn: seg0.text,
        },
      );

    const exportedV2 = await src.container.localBackupUseCase.exportBackup({
      workspaceIds: [src.workspace.id],
    });

    const dstContainer = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });
    const importResult = await dstContainer.localBackupUseCase.importBackup(
      exportedV2.json,
      {confirmed: true},
    );
    expect(importResult.status).toBe('imported');
    expect(importResult.importedCounts).toMatchObject({
      vocabularyItems: 1,
      vocabularyOccurrences: 1,
      transcripts: 1,
      transcriptSegments: 2,
    });

    // Re-import into same DB cleanly (idempotent)
    const reimportResult = await dstContainer.localBackupUseCase.importBackup(
      exportedV2.json,
      {confirmed: true},
    );
    expect(reimportResult.status).toBe('no-op-identical');

    // Ensure dst session can read restored occurrence with full navigationRef
    const dstBoot =
      await dstContainer.guestSessionUseCase.enterOrResumeGuestSession();
    const restoredOcc =
      await dstContainer.vocabularyTranscriptUseCase.findOccurrenceById({
        workspaceId: dstBoot.workspace!.id,
        occurrenceId: captured.occurrence.id,
      });
    expect(restoredOcc.isLegacyUnlinked).toBe(false);
    expect(restoredOcc.selectedText).toBe('architecture');
    expect(restoredOcc.navigationRef?.transcriptSegmentId).toBe(seg0.id);

    // 2. Import Backup V1 with legacy unlinked VocabularyOccurrence
    const v1WsId = 'v1-ws-1';
    const v1Doc = buildBackupDocumentV1(
      {
        workspaces: [
          {
            id: v1WsId,
            ownerUserId: null,
            ownershipMode: 'guest-local',
            name: 'V1 Workspace',
            createdAtIso: '2026-11-15T09:00:00.000Z',
            updatedAtIso: '2026-11-15T09:00:00.000Z',
          },
        ],
        userProfiles: [
          {
            id: 'v1-prof-1',
            displayName: 'مهمان',
            email: null,
            mode: 'guest',
            activeWorkspaceId: v1WsId,
            dailyGoalTarget: 20,
            createdAtIso: '2026-11-15T09:00:00.000Z',
          },
        ],
        workspacePreferences: [
          {
            workspaceId: v1WsId,
            locale: {
              uiLocale: 'fa',
              direction: 'rtl',
              contentLocale: 'en',
              contentDirection: 'ltr',
            },
            updatedAtIso: '2026-11-15T09:00:00.000Z',
          },
        ],
        lexicalForms: [
          {
            id: 'v1-lf-1',
            writtenForm: 'legacy',
            normalizedForm: 'legacy',
            language: 'en',
            ipa: null,
            createdAtIso: '2026-11-15T09:01:00.000Z',
          },
        ],
        vocabularyItems: [
          {
            id: 'v1-vi-1',
            workspaceId: v1WsId,
            lexicalFormId: 'v1-lf-1',
            senseIndex: 1,
            partOfSpeech: 'noun',
            persianMeaning: 'میراث',
            category: 'word',
            cefrLevel: 'B2',
            usageNoteFa: null,
            archive: ACTIVE_ARCHIVE_METADATA,
            createdAtIso: '2026-11-15T09:01:00.000Z',
            updatedAtIso: '2026-11-15T09:01:00.000Z',
          },
        ],
        vocabularyOccurrences: [
          {
            id: 'v1-occ-1',
            workspaceId: v1WsId,
            vocabularyItemId: 'v1-vi-1',
            transcriptId: 'legacy-tr-missing',
            transcriptSegmentId: 'legacy-seg-missing',
            startOffset: 0,
            endOffset: 0,
            contextSnippetEn: 'Legacy sentence example.',
            contextTranslationFa: null,
            createdAtIso: '2026-11-15T09:02:00.000Z',
          },
        ],
        decks: [],
        flashcards: [],
        schedulingStates: [],
        reviewLogs: [],
      },
      '2026-11-15T10:00:00.000Z',
    );

    const v1Container = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });
    const v1Import = await v1Container.localBackupUseCase.importBackup(
      JSON.stringify(v1Doc),
      {confirmed: true},
    );
    expect(v1Import.status).toBe('imported');
    const v1Session =
      await v1Container.guestSessionUseCase.enterOrResumeGuestSession();
    const v1Occurrences =
      await v1Container.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
        workspaceId: v1Session.workspace!.id,
      });
    expect(v1Occurrences.totalCount).toBe(1);
    expect(v1Occurrences.items[0]?.isLegacyUnlinked).toBe(true);
    expect(v1Occurrences.items[0]?.navigationRef).toBeNull();
  });
});
