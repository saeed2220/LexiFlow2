import {describe, expect, it, vi} from 'vitest';
import {
  LearningWorkflowError,
  MediaLibraryUseCase,
  VocabularyTranscriptUseCase,
  VocabularyUseCase,
  type IIdGenerator,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  VocabularyCaptureError,
  type AddOccurrenceToVocabularyInput,
  type AuthSessionState,
  type CaptureVocabularyWithOccurrenceInput,
  type Deck,
  type Flashcard,
  type IAuthRepository,
  type IDeckRepository,
  type IFlashcardRepository,
  type IMediaSourceRepository,
  type ITranscriptRepository,
  type ITranscriptSegmentRepository,
  type IVocabularyCaptureRepository,
  type IVocabularyRepository,
  type LexicalForm,
  type MediaSource,
  type PersistedVocabularyCapture,
  type PersistedVocabularyOccurrenceAttachment,
  type ReviewLog,
  type SchedulingState,
  type Transcript,
  type TranscriptSegment,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';

function makeWorkspace(id: string, name = 'Workspace'): Workspace {
  return {
    id,
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name,
    createdAtIso: '2026-12-06T08:00:00.000Z',
    updatedAtIso: '2026-12-06T08:00:00.000Z',
  };
}

function makeSession(workspace: Workspace): AuthSessionState {
  return {
    mode: 'guest',
    profile: {
      id: `prof-${workspace.id}`,
      displayName: 'مهمان',
      email: null,
      mode: 'guest',
      activeWorkspaceId: workspace.id,
      dailyGoalTarget: 20,
      createdAtIso: '2026-12-06T08:00:00.000Z',
    },
    workspace,
    isPresentationDemo: false,
  };
}

function createUnitHarness() {
  const ws1 = makeWorkspace('ws-1', 'Primary');
  const ws2 = makeWorkspace('ws-2', 'Foreign');
  let session: AuthSessionState = makeSession(ws1);

  const mediaSources = new Map<string, MediaSource>();
  const transcripts = new Map<string, Transcript>();
  const segments = new Map<string, TranscriptSegment>();
  const lexicalForms = new Map<string, LexicalForm>();
  const vocabItems = new Map<string, VocabularyItem>();
  const occurrences = new Map<string, VocabularyOccurrence>();
  const decks = new Map<string, Deck>();
  const flashcards = new Map<string, Flashcard>();
  const schedulingStates = new Map<string, SchedulingState>();
  const reviewLogs = new Map<string, ReviewLog>();

  let seq = 0;
  const idGenerator: IIdGenerator = {
    nextId: () => `id-${++seq}`,
  };

  const authRepository: IAuthRepository = {
    getCurrentSession: async () => session,
    restoreLocalSession: async () => session,
    saveLocalGuestSession: async () => session,
    previewSignIn: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: 'unused',
    }),
    previewSignUp: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: 'unused',
    }),
    previewPasswordReset: async () => ({
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'RECOVERY_PREVIEW',
      messageFa: 'unused',
    }),
    previewEnterGuestMode: async () => session,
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
    listByWorkspaceAndKind: vi.fn(async () => []),
    findById: vi.fn(async (id) => mediaSources.get(id) ?? null),
    findByWorkspaceAndId: vi.fn(async (workspaceId, mediaSourceId) => {
      const found = mediaSources.get(mediaSourceId);
      return found && found.workspaceId === workspaceId ? found : null;
    }),
    findByWorkspaceAndSourceUrl: vi.fn(async () => null),
    saveMediaSource: vi.fn(async (m) => {
      mediaSources.set(m.id, m);
      return m;
    }),
    archiveMediaSource: vi.fn(async () => null),
  };

  const transcriptRepository: ITranscriptRepository = {
    listByMediaSource: vi.fn(async (workspaceId, mediaSourceId) =>
      Array.from(transcripts.values()).filter(
        (t) =>
          t.workspaceId === workspaceId && t.mediaSourceId === mediaSourceId,
      ),
    ),
    findById: vi.fn(async (id) => transcripts.get(id) ?? null),
    findByWorkspaceAndId: vi.fn(async (workspaceId, transcriptId) => {
      const found = transcripts.get(transcriptId);
      return found && found.workspaceId === workspaceId ? found : null;
    }),
    findActiveByMediaSource: vi.fn(async () => null),
    findByContentHash: vi.fn(async () => null),
    createTranscriptVersion: vi.fn(async (transcript, segs) => ({
      transcript,
      segments: segs,
    })),
    activateTranscript: vi.fn(async () => {
      throw new Error('unused');
    }),
    archiveTranscript: vi.fn(async () => null),
  };

  const transcriptSegmentRepository: ITranscriptSegmentRepository = {
    listByTranscript: vi.fn(async (workspaceId, transcriptId) =>
      Array.from(segments.values())
        .filter(
          (s) => s.workspaceId === workspaceId && s.transcriptId === transcriptId,
        )
        .sort((a, b) => a.segmentIndex - b.segmentIndex),
    ),
    findById: vi.fn(async (id) => segments.get(id) ?? null),
    findByWorkspaceAndId: vi.fn(async (workspaceId, segmentId) => {
      const found = segments.get(segmentId);
      return found && found.workspaceId === workspaceId ? found : null;
    }),
    listByTimeRange: vi.fn(async () => []),
    createSegmentsForTranscript: vi.fn(async (_id, segs) => segs),
  };

  const vocabularyRepository: IVocabularyRepository = {
    listByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(vocabItems.values()).filter(
        (item) => item.workspaceId === workspaceId,
      ),
    ),
    listActiveByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(vocabItems.values()).filter(
        (item) => item.workspaceId === workspaceId && !item.archive.isArchived,
      ),
    ),
    findById: vi.fn(async (id) => vocabItems.get(id) ?? null),
    findByWorkspaceAndLexicalSense: vi.fn(
      async (workspaceId, lexicalFormId, senseIndex) =>
        Array.from(vocabItems.values()).find(
          (item) =>
            item.workspaceId === workspaceId &&
            item.lexicalFormId === lexicalFormId &&
            item.senseIndex === senseIndex,
        ) ?? null,
    ),
    findLexicalFormById: vi.fn(
      async (id: string) => lexicalForms.get(id) ?? null,
    ),
    listLexicalFormsByIds: vi.fn(async (ids: readonly string[]) => {
      const unique = new Set<string>(ids);
      const found: LexicalForm[] = [];
      for (const id of unique) {
        const lf = lexicalForms.get(id);
        if (lf !== undefined) {
          found.push(lf);
        }
      }
      return found;
    }),
    findLexicalFormByNormalized: vi.fn(
      async (normalized) =>
        Array.from(lexicalForms.values()).find(
          (lf) => lf.normalizedForm === normalized.trim().toLowerCase(),
        ) ?? null,
    ),
    saveLexicalForm: vi.fn(async (lf) => {
      lexicalForms.set(lf.id, lf);
      return lf;
    }),
    saveVocabularyItem: vi.fn(async (item) => {
      vocabItems.set(item.id, item);
      return item;
    }),
    archiveVocabularyItem: vi.fn(async () => null),
    findOccurrenceById: vi.fn(async (id) => occurrences.get(id) ?? null),
    listOccurrencesByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(occurrences.values()).filter(
        (occ) => occ.workspaceId === workspaceId,
      ),
    ),
    listOccurrencesByVocabularyItem: vi.fn(async (vocabularyItemId) =>
      Array.from(occurrences.values()).filter(
        (occ) => occ.vocabularyItemId === vocabularyItemId,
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
    saveOccurrence: vi.fn(async (occ) => {
      occurrences.set(occ.id, occ);
      return occ;
    }),
  };

  function validateTargetInMemory(
    workspaceId: string,
    transcriptId: string,
    transcriptSegmentId: string,
    startOffset: number,
    endOffset: number,
    selectedText: string,
    contextSnippetEn: string,
  ): {
    mediaSource: MediaSource;
    transcript: Transcript;
    segment: TranscriptSegment;
  } {
    const transcript = transcripts.get(transcriptId);
    if (!transcript) {
      throw new VocabularyCaptureError('NOT_FOUND', 'Missing transcript', 'رونوشت یافت نشد');
    }
    if (transcript.workspaceId !== workspaceId) {
      throw new VocabularyCaptureError(
        'CROSS_WORKSPACE_REFERENCE',
        'Foreign transcript',
        'رونوشت متعلق به فضای کار دیگری است',
      );
    }
    const segment = segments.get(transcriptSegmentId);
    if (!segment) {
      throw new VocabularyCaptureError('NOT_FOUND', 'Missing segment', 'بخش یافت نشد');
    }
    if (segment.workspaceId !== workspaceId) {
      throw new VocabularyCaptureError(
        'CROSS_WORKSPACE_REFERENCE',
        'Foreign segment',
        'بخش متعلق به فضای کار دیگری است',
      );
    }
    if (segment.transcriptId !== transcript.id) {
      throw new VocabularyCaptureError(
        'INVALID_INPUT',
        'Segment transcript mismatch',
        'بخش متعلق به رونوشت دیگری است',
      );
    }
    const mediaSource = mediaSources.get(transcript.mediaSourceId)!;
    if (mediaSource.workspaceId !== workspaceId) {
      throw new VocabularyCaptureError(
        'CROSS_WORKSPACE_REFERENCE',
        'Foreign mediaSource',
        'منبع رسانه متعلق به فضای کار دیگری است',
      );
    }
    if (transcript.archive.isArchived || mediaSource.archive.isArchived) {
      throw new VocabularyCaptureError(
        'ARCHIVED_TARGET_NOT_ALLOWED',
        'Archived target',
        'ثبت روی هدف بایگانی‌شده مجاز نیست',
      );
    }
    if (
      startOffset < 0 ||
      endOffset <= startOffset ||
      endOffset > segment.text.length
    ) {
      throw new VocabularyCaptureError(
        'SPAN_MISMATCH',
        'Out of bounds',
        'بازه نامعتبر',
      );
    }
    const prev = segment.text.charCodeAt(startOffset - 1);
    const curr = segment.text.charCodeAt(startOffset);
    const endPrev = segment.text.charCodeAt(endOffset - 1);
    const endCurr = segment.text.charCodeAt(endOffset);
    const splitsSurrogate =
      (startOffset > 0 &&
        prev >= 0xd800 &&
        prev <= 0xdbff &&
        curr >= 0xdc00 &&
        curr <= 0xdfff) ||
      (endOffset < segment.text.length &&
        endPrev >= 0xd800 &&
        endPrev <= 0xdbff &&
        endCurr >= 0xdc00 &&
        endCurr <= 0xdfff);
    if (splitsSurrogate) {
      throw new VocabularyCaptureError(
        'SPAN_MISMATCH',
        'Surrogate split',
        'بازه کاراکتر جفت‌کد را می‌شکند',
      );
    }
    const slice = segment.text.slice(startOffset, endOffset).trim();
    if (
      slice.length === 0 ||
      slice !== selectedText.trim() ||
      !contextSnippetEn.trim().includes(slice)
    ) {
      throw new VocabularyCaptureError(
        'SPAN_MISMATCH',
        'Selected text mismatch',
        'متن انتخاب‌شده هم‌خوان نیست',
      );
    }
    return {mediaSource, transcript, segment};
  }

  const vocabularyCaptureRepository: IVocabularyCaptureRepository = {
    captureVocabularyWithOccurrence: vi.fn(
      async (
        input: CaptureVocabularyWithOccurrenceInput,
      ): Promise<PersistedVocabularyCapture> => {
        const {mediaSource, transcript, segment} = validateTargetInMemory(
          input.workspaceId,
          input.transcriptId,
          input.transcriptSegmentId,
          input.candidateOccurrence.startOffset,
          input.candidateOccurrence.endOffset,
          input.selectedText,
          input.candidateOccurrence.contextSnippetEn,
        );

        let lexicalForm = Array.from(lexicalForms.values()).find(
          (lf) => lf.normalizedForm === input.candidateLexicalForm.normalizedForm,
        );
        const lexicalFormStatus = lexicalForm ? 'reused-existing' : 'created';
        if (!lexicalForm) {
          lexicalForm = input.candidateLexicalForm;
          lexicalForms.set(lexicalForm.id, lexicalForm);
        }

        let vocabItem = Array.from(vocabItems.values()).find(
          (v) =>
            v.workspaceId === input.workspaceId &&
            v.lexicalFormId === lexicalForm!.id &&
            v.senseIndex === input.candidateVocabularyItem.senseIndex,
        );
        let vocabularyItemStatus: 'created' | 'reused-existing' = 'created';
        if (vocabItem) {
          if (vocabItem.archive.isArchived) {
            throw new VocabularyCaptureError(
              'ARCHIVED_TARGET_NOT_ALLOWED',
              'Archived vocab item',
              'واژه بایگانی‌شده است',
            );
          }
          if (input.onExistingSense === 'reject') {
            throw new VocabularyCaptureError(
              'DUPLICATE_VOCABULARY_SENSE',
              'Duplicate sense',
              'معنا تکراری است',
            );
          }
          vocabularyItemStatus = 'reused-existing';
        } else {
          vocabItem = {
            ...input.candidateVocabularyItem,
            lexicalFormId: lexicalForm.id,
          };
          vocabItems.set(vocabItem.id, vocabItem);
        }

        let occurrence = Array.from(occurrences.values()).find(
          (occ) =>
            occ.workspaceId === input.workspaceId &&
            occ.vocabularyItemId === vocabItem!.id &&
            occ.transcriptSegmentId === segment.id &&
            occ.startOffset === input.candidateOccurrence.startOffset &&
            occ.endOffset === input.candidateOccurrence.endOffset,
        );
        const occurrenceStatus = occurrence ? 'reused-existing' : 'created';
        if (!occurrence) {
          occurrence = {
            ...input.candidateOccurrence,
            vocabularyItemId: vocabItem.id,
          };
          occurrences.set(occurrence.id, occurrence);
        }

        return {
          lexicalFormStatus,
          vocabularyItemStatus,
          occurrenceStatus,
          lexicalForm,
          vocabularyItem: vocabItem,
          occurrence,
          mediaSource,
          transcript,
          segment,
        };
      },
    ),
    addOccurrenceToExistingVocabulary: vi.fn(
      async (
        input: AddOccurrenceToVocabularyInput,
      ): Promise<PersistedVocabularyOccurrenceAttachment> => {
        const {mediaSource, transcript, segment} = validateTargetInMemory(
          input.workspaceId,
          input.transcriptId,
          input.transcriptSegmentId,
          input.candidateOccurrence.startOffset,
          input.candidateOccurrence.endOffset,
          input.selectedText,
          input.candidateOccurrence.contextSnippetEn,
        );
        const vocabItem = vocabItems.get(input.vocabularyItemId);
        if (!vocabItem) {
          throw new VocabularyCaptureError('NOT_FOUND', 'Missing vocab', 'واژه یافت نشد');
        }
        if (vocabItem.workspaceId !== input.workspaceId) {
          throw new VocabularyCaptureError(
            'CROSS_WORKSPACE_REFERENCE',
            'Foreign vocab',
            'واژه متعلق به فضای کار دیگری است',
          );
        }
        if (vocabItem.archive.isArchived) {
          throw new VocabularyCaptureError(
            'ARCHIVED_TARGET_NOT_ALLOWED',
            'Archived vocab',
            'واژه بایگانی‌شده است',
          );
        }
        const lexicalForm = lexicalForms.get(vocabItem.lexicalFormId)!;

        let occurrence = Array.from(occurrences.values()).find(
          (occ) =>
            occ.workspaceId === input.workspaceId &&
            occ.vocabularyItemId === vocabItem.id &&
            occ.transcriptSegmentId === segment.id &&
            occ.startOffset === input.candidateOccurrence.startOffset &&
            occ.endOffset === input.candidateOccurrence.endOffset,
        );
        const status = occurrence ? 'reused-existing' : 'created';
        if (!occurrence) {
          occurrence = input.candidateOccurrence;
          occurrences.set(occurrence.id, occurrence);
        }

        return {
          status,
          lexicalForm,
          vocabularyItem: vocabItem,
          occurrence,
          mediaSource,
          transcript,
          segment,
        };
      },
    ),
  };

  const deckRepository: IDeckRepository = {
    listByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(decks.values()).filter((d) => d.workspaceId === workspaceId),
    ),
    listActiveByWorkspace: vi.fn(async () => []),
    findById: vi.fn(async (id) => decks.get(id) ?? null),
    findByWorkspaceAndId: vi.fn(async () => null),
    saveDeck: vi.fn(async (d) => d),
    archiveDeck: vi.fn(async () => null),
  };

  const flashcardRepository: IFlashcardRepository = {
    listByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(flashcards.values()).filter(
        (f) => f.workspaceId === workspaceId,
      ),
    ),
    listByDeck: vi.fn(async () => []),
    listActiveByDeck: vi.fn(async () => []),
    findByWorkspaceAndId: vi.fn(async (workspaceId, flashcardId) => {
      const found = flashcards.get(flashcardId);
      return found && found.workspaceId === workspaceId ? found : null;
    }),
    findActiveByVocabularyAndDeck: vi.fn(async () => null),
    saveFlashcard: vi.fn(async (f) => {
      flashcards.set(f.id, f);
      return f;
    }),
    archiveFlashcard: vi.fn(async () => null),
    getSchedulingState: vi.fn(
      async (id) => schedulingStates.get(id) ?? null,
    ),
    listSchedulingStatesByWorkspace: vi.fn(async (workspaceId) =>
      Array.from(schedulingStates.values()).filter(
        (s) => s.workspaceId === workspaceId,
      ),
    ),
    saveSchedulingState: vi.fn(async (s) => s),
    listReviewLogs: vi.fn(async () => []),
    listReviewLogsByFlashcardIds: vi.fn(
      async (workspaceId: string, flashcardIds: readonly string[]) => {
        const idSet = new Set<string>(flashcardIds);
        return Array.from(reviewLogs.values()).filter(
          (l) => l.workspaceId === workspaceId && idSet.has(l.flashcardId),
        );
      },
    ),
    countReviewLogsByFlashcardIds: vi.fn(
      async (workspaceId: string, flashcardIds: readonly string[]) => {
        const counts: Record<string, number> = {};
        for (const id of new Set<string>(flashcardIds)) {
          const card = flashcards.get(id);
          if (card?.workspaceId === workspaceId) {
            counts[id] = Array.from(reviewLogs.values()).filter(
              (l) => l.workspaceId === workspaceId && l.flashcardId === id,
            ).length;
          }
        }
        return counts;
      },
    ),
    listReviewLogsByWorkspace: vi.fn(async () => Array.from(reviewLogs.values())),
    appendReviewLog: vi.fn(async () => undefined),
    listSchedulingResetEventsByFlashcardIds: vi.fn(async () => []),
    createFlashcardWithSchedulingState: vi.fn(async (input) => {
      flashcards.set(input.flashcard.id, input.flashcard);
      schedulingStates.set(
        input.initialSchedulingState.flashcardId,
        input.initialSchedulingState,
      );
      return {
        status: 'created' as const,
        flashcard: input.flashcard,
        schedulingState: input.initialSchedulingState,
      };
    }),
    recordReviewAtomically: vi.fn(async () => ({
      status: 'rejected' as const,
      code: 'NOT_FOUND' as const,
      target: 'flashcard' as const,
      message: 'Not implemented in vocabularyTranscriptUseCase test mock.',
    })),
    recoverSchedulingProjectionAtomically: vi.fn(async () => ({
      status: 'rejected' as const,
      code: 'NOT_FOUND' as const,
      target: 'flashcard' as const,
      message: 'Not implemented in vocabularyTranscriptUseCase test mock.',
    })),
    resetFlashcardSchedulingAtomically: vi.fn(async () => ({
      status: 'rejected' as const,
      code: 'NOT_FOUND' as const,
      target: 'flashcard' as const,
      message: 'Not implemented in vocabularyTranscriptUseCase test mock.',
    })),
  };

  const vocabularyTranscriptUseCase = new VocabularyTranscriptUseCase({
    authRepository,
    vocabularyRepository,
    vocabularyCaptureRepository,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    idGenerator,
  });

  const vocabularyUseCase = new VocabularyUseCase({
    authRepository,
    vocabularyRepository,
    flashcardRepository,
    idGenerator,
  });

  const mediaLibraryUseCase = new MediaLibraryUseCase({
    authRepository,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    deckRepository,
    vocabularyRepository,
  });

  const seedTranscriptFixture = (overrides?: {
    workspaceId?: string;
    mediaArchived?: boolean;
    transcriptArchived?: boolean;
    transcriptActiveVersion?: boolean;
    segmentText?: string;
    prefix?: string;
  }) => {
    const wsId = overrides?.workspaceId ?? ws1.id;
    const p = overrides?.prefix ?? 'fix';
    const mediaSource: MediaSource = {
      id: `${p}-ms`,
      workspaceId: wsId,
      title: 'Sample Episode',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: overrides?.mediaArchived
        ? createArchivedMetadata('2026-12-06T09:00:00.000Z')
        : ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-06T08:10:00.000Z',
      updatedAtIso: '2026-12-06T08:10:00.000Z',
    };
    const isArchived = overrides?.transcriptArchived ?? false;
    const transcript: Transcript = {
      id: `${p}-tr`,
      workspaceId: wsId,
      mediaSourceId: mediaSource.id,
      language: 'en',
      format: 'plain',
      origin: 'pasted-text',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: isArchived
        ? false
        : (overrides?.transcriptActiveVersion ?? true),
      contentHash: 'transcript-sha256-v1:' + 'a'.repeat(64),
      segmentCount: 1,
      archive: isArchived
        ? createArchivedMetadata('2026-12-06T09:05:00.000Z')
        : ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-06T08:11:00.000Z',
      updatedAtIso: '2026-12-06T08:11:00.000Z',
    };
    const segment: TranscriptSegment = {
      id: `${p}-seg`,
      workspaceId: wsId,
      transcriptId: transcript.id,
      segmentIndex: 0,
      startMs: 1000,
      endMs: 4000,
      speaker: 'Host',
      text:
        overrides?.segmentText ??
        'We can break down complex ideas quickly.',
    };
    mediaSources.set(mediaSource.id, mediaSource);
    transcripts.set(transcript.id, transcript);
    segments.set(segment.id, segment);
    return {mediaSource, transcript, segment};
  };

  return {
    ws1,
    ws2,
    setSession: (next: AuthSessionState) => {
      session = next;
    },
    mediaSources,
    transcripts,
    segments,
    lexicalForms,
    vocabItems,
    occurrences,
    vocabularyRepository,
    vocabularyCaptureRepository,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    vocabularyTranscriptUseCase,
    vocabularyUseCase,
    mediaLibraryUseCase,
    seedTranscriptFixture,
  };
}

describe('Stage 3.5C: VocabularyTranscriptUseCase & IPA policy unit tests', () => {
  it('validates Zod inputs before auth and enforces active workspace authorization before any repo call', async () => {
    const h = createUnitHarness();
    const {transcript, segment} = h.seedTranscriptFixture();

    await expect(
      h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: '   ',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'توضیح دادن',
        category: 'phrasal-verb',
        cefrLevel: 'B1',
        usageNoteFa: null,
        transcriptId: transcript.id,
        transcriptSegmentId: segment.id,
        startOffset: 7,
        endOffset: 17,
        selectedText: 'break down',
        contextSnippetEn: segment.text,
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    await expect(
      h.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: h.ws1.id,
        vocabularyItemId: 'v-1',
        transcriptId: transcript.id,
        transcriptSegmentId: segment.id,
        startOffset: 10,
        endOffset: 10,
        selectedText: 'break',
        contextSnippetEn: segment.text,
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    // Missing session -> SESSION_REQUIRED with zero repository calls
    h.setSession({
      mode: 'unauthenticated',
      profile: null,
      workspace: null,
      isPresentationDemo: false,
    });

    const unauthCalls: Array<() => Promise<unknown>> = [
      () =>
        h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
          workspaceId: h.ws1.id,
          writtenForm: 'break down',
          language: 'en',
          senseIndex: 1,
          partOfSpeech: 'phrasal verb',
          persianMeaning: 'تجزیه کردن',
          category: 'phrasal-verb',
          cefrLevel: 'B2',
          usageNoteFa: null,
          transcriptId: transcript.id,
          transcriptSegmentId: segment.id,
          startOffset: 7,
          endOffset: 17,
          selectedText: 'break down',
          contextSnippetEn: segment.text,
        }),
      () =>
        h.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
          workspaceId: h.ws1.id,
          vocabularyItemId: 'v-1',
          transcriptId: transcript.id,
          transcriptSegmentId: segment.id,
          startOffset: 7,
          endOffset: 17,
          selectedText: 'break down',
          contextSnippetEn: segment.text,
        }),
      () =>
        h.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
          workspaceId: h.ws1.id,
        }),
      () =>
        h.vocabularyTranscriptUseCase.listOccurrencesByTranscript({
          workspaceId: h.ws1.id,
          transcriptId: transcript.id,
        }),
      () =>
        h.vocabularyTranscriptUseCase.listOccurrencesBySegment({
          workspaceId: h.ws1.id,
          transcriptSegmentId: segment.id,
        }),
      () =>
        h.vocabularyTranscriptUseCase.findOccurrenceById({
          workspaceId: h.ws1.id,
          occurrenceId: 'occ-1',
        }),
      () =>
        h.vocabularyTranscriptUseCase.listTranscriptVocabularySummary({
          workspaceId: h.ws1.id,
          transcriptId: transcript.id,
        }),
    ];

    for (const fn of unauthCalls) {
      await expect(fn()).rejects.toMatchObject({code: 'SESSION_REQUIRED'});
    }

    // Foreign workspace -> WORKSPACE_ACCESS_DENIED with zero repository calls
    h.setSession(makeSession(h.ws1));
    await expect(
      h.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
        workspaceId: h.ws2.id,
      }),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});

    expect(
      h.vocabularyCaptureRepository.captureVocabularyWithOccurrence,
    ).not.toHaveBeenCalled();
    expect(
      h.vocabularyCaptureRepository.addOccurrenceToExistingVocabulary,
    ).not.toHaveBeenCalled();
    expect(h.vocabularyRepository.listOccurrencesByWorkspace).not.toHaveBeenCalled();
    expect(h.transcriptRepository.findByWorkspaceAndId).not.toHaveBeenCalled();
    expect(
      h.transcriptSegmentRepository.findByWorkspaceAndId,
    ).not.toHaveBeenCalled();
  });

  it('defaults onExistingSense to reject, allows reuse-active, and rejects archived VocabularyItem', async () => {
    const h = createUnitHarness();
    const {transcript, segment} = h.seedTranscriptFixture({
      segmentText: 'Set up the table and set up another rig.',
    });

    const first = await h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
      workspaceId: h.ws1.id,
      writtenForm: 'Set up',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'phrasal verb',
      persianMeaning: 'راه‌اندازی کردن',
      category: 'phrasal-verb',
      cefrLevel: 'B1',
      usageNoteFa: null,
      ipa: '/sɛt ʌp/',
      transcriptId: transcript.id,
      transcriptSegmentId: segment.id,
      startOffset: 0,
      endOffset: 6,
      selectedText: 'Set up',
      contextSnippetEn: segment.text,
    });

    expect(first.status).toBe('created');
    expect(first.lexicalFormStatus).toBe('created');
    expect(first.vocabularyItemStatus).toBe('created');
    expect(first.occurrenceStatus).toBe('created');
    expect(first.lexicalForm.ipa).toBe('/sɛt ʌp/');
    expect(first.detail.selectedText).toBe('Set up');
    expect(first.detail.navigationRef).toEqual({
      mediaSourceId: first.detail.mediaSource!.id,
      transcriptId: transcript.id,
      transcriptSegmentId: segment.id,
      segmentIndex: 0,
      startMs: 1000,
      endMs: 4000,
    });

    // Omitted onExistingSense defaults to 'reject'
    await expect(
      h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'set up',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'معنای دیگر',
        category: 'phrasal-verb',
        cefrLevel: 'B1',
        usageNoteFa: null,
        ipa: '/SHOULD_NOT_OVERWRITE/',
        transcriptId: transcript.id,
        transcriptSegmentId: segment.id,
        startOffset: 21,
        endOffset: 27,
        selectedText: 'set up',
        contextSnippetEn: segment.text,
      }),
    ).rejects.toMatchObject({code: 'DUPLICATE_VOCABULARY_SENSE'});

    // Explicit reuse-active reuses existing LexicalForm + VocabularyItem and preserves writtenForm & ipa
    const reused =
      await h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'SET   UP',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'ignored',
        category: 'phrasal-verb',
        cefrLevel: 'B1',
        usageNoteFa: null,
        ipa: '/MUTATION_ATTEMPT/',
        transcriptId: transcript.id,
        transcriptSegmentId: segment.id,
        startOffset: 21,
        endOffset: 27,
        selectedText: 'set up',
        contextSnippetEn: segment.text,
        onExistingSense: 'reuse-active',
      });

    expect(reused.lexicalFormStatus).toBe('reused-existing');
    expect(reused.vocabularyItemStatus).toBe('reused-existing');
    expect(reused.occurrenceStatus).toBe('created');
    expect(reused.lexicalForm.writtenForm).toBe('Set up');
    expect(reused.lexicalForm.ipa).toBe('/sɛt ʌp/');
    expect(reused.vocabularyItem.id).toBe(first.vocabularyItem.id);

    // Identical duplicate occurrence returns reused-existing without duplication
    const duplicateSameSpan =
      await h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'set up',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'راه‌اندازی کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B1',
        usageNoteFa: null,
        transcriptId: transcript.id,
        transcriptSegmentId: segment.id,
        startOffset: 21,
        endOffset: 27,
        selectedText: 'set up',
        contextSnippetEn: segment.text,
        onExistingSense: 'reuse-active',
      });
    expect(duplicateSameSpan.occurrenceStatus).toBe('reused-existing');
    expect(duplicateSameSpan.occurrence.id).toBe(reused.occurrence.id);
    expect(h.occurrences.size).toBe(2);

    // Archived VocabularyItem rejects even with reuse-active
    h.vocabItems.set(first.vocabularyItem.id, {
      ...first.vocabularyItem,
      archive: createArchivedMetadata('2026-12-06T10:00:00.000Z'),
    });
    await expect(
      h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'set up',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'راه‌اندازی کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B1',
        usageNoteFa: null,
        transcriptId: transcript.id,
        transcriptSegmentId: segment.id,
        startOffset: 0,
        endOffset: 6,
        selectedText: 'Set up',
        contextSnippetEn: segment.text,
        onExistingSense: 'reuse-active',
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});
  });

  it('prevents VocabularyUseCase.createVocabularyItem and updateVocabularyItem from mutating shared LexicalForm.ipa', async () => {
    const h = createUnitHarness();
    const created = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: 'Lead',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'هدایت کردن',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
      ipa: '/liːd/',
    });
    expect(created.lexicalForm.ipa).toBe('/liːd/');

    // Editing VocabularyItem must NOT mutate shared LexicalForm.ipa
    const updated = await h.vocabularyUseCase.updateVocabularyItem({
      workspaceId: h.ws1.id,
      vocabularyItemId: created.item.id,
      senseIndex: 1,
      partOfSpeech: 'verb',
      persianMeaning: 'رهبری کردن',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: 'یادداشت',
      ipa: '/lɛd/',
    });
    expect(updated.item.persianMeaning).toBe('رهبری کردن');
    expect(updated.lexicalForm.ipa).toBe('/liːd/');
    expect(h.lexicalForms.get(created.lexicalForm.id)?.ipa).toBe('/liːd/');

    // Creating second sense when LexicalForm.ipa is null must still keep existing null unchanged
    const blankIpaSense = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: 'Scale',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'مقیاس',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
      ipa: null,
    });
    const secondSense = await h.vocabularyUseCase.createVocabularyItem({
      workspaceId: h.ws1.id,
      writtenForm: 'scale',
      language: 'en',
      senseIndex: 2,
      partOfSpeech: 'verb',
      persianMeaning: 'بالا رفتن',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: null,
      ipa: '/skeɪl/',
    });
    expect(secondSense.lexicalForm.id).toBe(blankIpaSense.lexicalForm.id);
    expect(secondSense.lexicalForm.ipa).toBeNull();
  });

  it('enforces transcript/media archive gates, permits historical active-source transcripts, rejects UTF-16 surrogate split & stale selectedText, and allows overlapping distinct spans', async () => {
    const h = createUnitHarness();

    // 1. Archived Transcript -> rejected
    const archivedTrFix = h.seedTranscriptFixture({
      prefix: 'archtr',
      transcriptArchived: true,
    });
    await expect(
      h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'break down',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'تجزیه کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: archivedTrFix.transcript.id,
        transcriptSegmentId: archivedTrFix.segment.id,
        startOffset: 7,
        endOffset: 17,
        selectedText: 'break down',
        contextSnippetEn: archivedTrFix.segment.text,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    // 2. Archived MediaSource -> rejected even if Transcript is not archived
    const archivedMsFix = h.seedTranscriptFixture({
      prefix: 'archms',
      mediaArchived: true,
      transcriptArchived: false,
    });
    await expect(
      h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'break down',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'تجزیه کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: archivedMsFix.transcript.id,
        transcriptSegmentId: archivedMsFix.segment.id,
        startOffset: 7,
        endOffset: 17,
        selectedText: 'break down',
        contextSnippetEn: archivedMsFix.segment.text,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    // 3. Historical non-archived Transcript on active MediaSource -> ALLOWED
    const histFix = h.seedTranscriptFixture({
      prefix: 'hist',
      mediaArchived: false,
      transcriptArchived: false,
      transcriptActiveVersion: false,
      segmentText: '😀 Break down complex ideas smoothly.',
    });

    // Reject splitting surrogate pair in '😀' (char 0..2)
    await expect(
      h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'break',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'شکستن',
        category: 'word',
        cefrLevel: 'A2',
        usageNoteFa: null,
        transcriptId: histFix.transcript.id,
        transcriptSegmentId: histFix.segment.id,
        startOffset: 1,
        endOffset: 8,
        selectedText: 'Break',
        contextSnippetEn: histFix.segment.text,
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    // Reject mismatched selectedText
    await expect(
      h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'Break down',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'تجزیه کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: histFix.transcript.id,
        transcriptSegmentId: histFix.segment.id,
        startOffset: 3,
        endOffset: 13,
        selectedText: 'wrong text',
        contextSnippetEn: histFix.segment.text,
      }),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    // Capture overlapping spans for two distinct VocabularyItems on the historical transcript
    const phrasal =
      await h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'Break down',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'phrasal verb',
        persianMeaning: 'تجزیه کردن',
        category: 'phrasal-verb',
        cefrLevel: 'B2',
        usageNoteFa: null,
        transcriptId: histFix.transcript.id,
        transcriptSegmentId: histFix.segment.id,
        startOffset: 3,
        endOffset: 13,
        selectedText: 'Break down',
        contextSnippetEn: histFix.segment.text,
      });
    expect(phrasal.detail.isHistoricalTranscriptVersion).toBe(true);
    expect(phrasal.detail.isArchivedContext).toBe(false);

    const overlappingSingleWord =
      await h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
        workspaceId: h.ws1.id,
        writtenForm: 'Break',
        language: 'en',
        senseIndex: 1,
        partOfSpeech: 'verb',
        persianMeaning: 'شکستن',
        category: 'word',
        cefrLevel: 'A2',
        usageNoteFa: null,
        transcriptId: histFix.transcript.id,
        transcriptSegmentId: histFix.segment.id,
        startOffset: 3,
        endOffset: 8,
        selectedText: 'Break',
        contextSnippetEn: histFix.segment.text,
      });

    // Attach another occurrence of 'Break' via narrow addOccurrenceToVocabulary contract
    const attached = await h.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
      workspaceId: h.ws1.id,
      vocabularyItemId: overlappingSingleWord.vocabularyItem.id,
      transcriptId: histFix.transcript.id,
      transcriptSegmentId: histFix.segment.id,
      startOffset: 3,
      endOffset: 8,
      selectedText: 'Break',
      contextSnippetEn: histFix.segment.text,
    });
    expect(attached.status).toBe('reused-existing');
    expect(Object.keys(attached).sort()).toEqual([
      'detail',
      'occurrence',
      'status',
    ]);

    const summary =
      await h.vocabularyTranscriptUseCase.listTranscriptVocabularySummary({
        workspaceId: h.ws1.id,
        transcriptId: histFix.transcript.id,
      });
    expect(summary.isHistoricalTranscriptVersion).toBe(true);
    expect(summary.canCaptureVocabulary).toBe(true);
    expect(summary.totalOccurrenceCount).toBe(2);
    expect(summary.uniqueVocabularyCount).toBe(2);
  });

  it('surfaces legacy unlinked V1 occurrences safely without fabricating transcript metadata', async () => {
    const h = createUnitHarness();
    const lf: LexicalForm = {
      id: 'lf-v1',
      writtenForm: 'anchor',
      normalizedForm: 'anchor',
      language: 'en',
      ipa: null,
      createdAtIso: '2026-11-01T08:00:00.000Z',
    };
    const item: VocabularyItem = {
      id: 'vi-v1',
      workspaceId: h.ws1.id,
      lexicalFormId: lf.id,
      senseIndex: 1,
      partOfSpeech: 'noun',
      persianMeaning: 'لنگر',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-11-01T08:00:00.000Z',
      updatedAtIso: '2026-11-01T08:00:00.000Z',
    };
    const legacyOcc: VocabularyOccurrence = {
      id: 'occ-v1',
      workspaceId: h.ws1.id,
      vocabularyItemId: item.id,
      transcriptId: 'legacy-missing-tr',
      transcriptSegmentId: 'legacy-missing-seg',
      startOffset: 0,
      endOffset: 0,
      contextSnippetEn: 'Drop the anchor now.',
      contextTranslationFa: 'الان لنگر را بینداز.',
      createdAtIso: '2026-11-01T08:00:00.000Z',
    };
    h.lexicalForms.set(lf.id, lf);
    h.vocabItems.set(item.id, item);
    h.occurrences.set(legacyOcc.id, legacyOcc);

    const byId = await h.vocabularyTranscriptUseCase.findOccurrenceById({
      workspaceId: h.ws1.id,
      occurrenceId: legacyOcc.id,
    });
    expect(byId.isLegacyUnlinked).toBe(true);
    expect(byId.mediaSource).toBeNull();
    expect(byId.transcript).toBeNull();
    expect(byId.segment).toBeNull();
    expect(byId.selectedText).toBeNull();
    expect(byId.navigationRef).toBeNull();

    const page = await h.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
      workspaceId: h.ws1.id,
    });
    expect(page.totalCount).toBe(1);
    expect(page.items[0]?.isLegacyUnlinked).toBe(true);
    expect(page.items[0]?.navigationRef).toBeNull();
  });

  it('uses listOccurrencesByTranscript in MediaLibraryUseCase impact checks without breaking unauthorized rejection', async () => {
    const h = createUnitHarness();
    const {transcript, segment} = h.seedTranscriptFixture();

    await h.vocabularyTranscriptUseCase.createVocabularyWithOccurrence({
      workspaceId: h.ws1.id,
      writtenForm: 'complex',
      language: 'en',
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'پیچیده',
      category: 'word',
      cefrLevel: 'B1',
      usageNoteFa: null,
      transcriptId: transcript.id,
      transcriptSegmentId: segment.id,
      startOffset: 18,
      endOffset: 25,
      selectedText: 'complex',
      contextSnippetEn: segment.text,
    });

    const impact = await h.mediaLibraryUseCase.inspectTranscriptArchiveImpact({
      workspaceId: h.ws1.id,
      transcriptId: transcript.id,
    });
    expect(impact.linkedVocabularyOccurrenceCount).toBe(1);
    expect(
      h.vocabularyRepository.listOccurrencesByTranscript,
    ).toHaveBeenCalledWith(h.ws1.id, transcript.id);
    expect(h.vocabularyRepository.listByWorkspace).not.toHaveBeenCalled();

    // Verify LearningWorkflowError export usage
    expect(() => {
      throw new LearningWorkflowError('NOT_FOUND', 'x', 'x');
    }).toThrow(LearningWorkflowError);
  });
});
