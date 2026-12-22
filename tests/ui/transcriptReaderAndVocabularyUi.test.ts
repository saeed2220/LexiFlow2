import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it} from 'vitest';
import type {
  TranscriptVocabularySummaryDto,
  VocabularyEntryDto,
  VocabularyOccurrenceDetailDto,
  WorkspaceTranscriptListItemDto,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  type LexicalForm,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
} from '../../src/domain';
import {ProcessingQueuePage} from '../../src/features/media';
import {TranscriptReaderPanel} from '../../src/features/media/components/TranscriptReaderPanel';
import {TranscriptVocabularyCaptureDialog} from '../../src/features/media/components/TranscriptVocabularyCaptureDialog';
import {
  buildAddOccurrenceToVocabularyInput,
  buildCreateVocabularyWithOccurrenceInput,
  buildQueueTranscriptNavigationUrl,
  createInitialCaptureVocabularyFormValues,
  extractSegmentWordTokens,
  extractSelectionOffsetsFromSegmentElement,
  loadTranscriptReaderSummary,
  parseQueueTranscriptNavigationParams,
  splitSegmentTextWithHighlights,
  validateCaptureVocabularyForm,
  validateTranscriptTextSelection,
} from '../../src/features/media/transcriptReaderHelpers';
import {
  groupOccurrencesByVocabularyId,
  VOCABULARY_PAGE_SIZE,
} from '../../src/features/learning/learningViewHelpers';
import {VocabularyLibraryPage} from '../../src/features/vocabulary/pages/VocabularyLibraryPage';
import {VocabularyDetailPanel} from '../../src/features/vocabulary/components/VocabularyDetailPanel';
import {VocabularyFormPanel} from '../../src/features/vocabulary/components/VocabularyFormPanel';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../src/shared';

function renderWithSession(
  node: ReturnType<typeof createElement>,
  overrides: Partial<PresentationSessionContextValue> = {},
  initialEntries: string[] = ['/queue'],
): string {
  const container = createApplicationContainer({indexedDbFactory: null});
  const sampleWorkspace: Workspace = {
    id: 'ws-render-1',
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: 'فضای کار تست',
    createdAtIso: '2026-12-07T08:00:00.000Z',
    updatedAtIso: '2026-12-07T08:00:00.000Z',
  };

  const value: PresentationSessionContextValue = {
    container,
    session: {
      mode: 'guest',
      profile: {
        id: 'profile-1',
        displayName: 'مهمان',
        email: null,
        mode: 'guest',
        activeWorkspaceId: sampleWorkspace.id,
        dailyGoalTarget: 20,
        createdAtIso: '2026-12-07T08:00:00.000Z',
      },
      workspace: sampleWorkspace,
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

async function createSeededContainer() {
  const factory = new FakeIDBFactory();
  const container = createApplicationContainer({indexedDbFactory: factory});
  const guest = await container.guestSessionUseCase.enterOrResumeGuestSession();
  return {
    container,
    workspace: guest.workspace!,
  };
}

function makeSampleEntities() {
  const workspaceId = 'ws-sample';
  const mediaSource: MediaSource = {
    id: 'ms-1',
    workspaceId,
    title: 'Engineering Talk',
    kind: 'pasted-transcript',
    sourceUrl: null,
    localFileName: null,
    onlineMetadata: null,
    localMetadata: null,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-07T08:00:00.000Z',
    updatedAtIso: '2026-12-07T08:00:00.000Z',
  };
  const transcript: Transcript = {
    id: 'tr-2',
    workspaceId,
    mediaSourceId: mediaSource.id,
    language: 'en',
    format: 'srt',
    origin: 'pasted-text',
    versionNumber: 2,
    parentTranscriptId: 'tr-1',
    isActiveVersion: true,
    contentHash: `transcript-sha256-v1:${'a'.repeat(64)}`,
    segmentCount: 2,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-07T08:05:00.000Z',
    updatedAtIso: '2026-12-07T08:05:00.000Z',
  };
  const segment1: TranscriptSegment = {
    id: 'seg-1',
    workspaceId,
    transcriptId: transcript.id,
    segmentIndex: 0,
    startMs: 1200,
    endMs: 4500,
    speaker: 'Host',
    text: 'Resilient 😀 systems recover quickly.',
  };
  const segment2: TranscriptSegment = {
    id: 'seg-2',
    workspaceId,
    transcriptId: transcript.id,
    segmentIndex: 1,
    startMs: 4600,
    endMs: 8200,
    speaker: null,
    text: 'Clarity matters in technical writing.',
  };
  const lexicalForm: LexicalForm = {
    id: 'lf-1',
    writtenForm: 'Resilient',
    normalizedForm: 'resilient',
    language: 'en',
    ipa: '/rɪˈzɪljənt/',
    createdAtIso: '2026-12-07T08:06:00.000Z',
  };
  const vocabularyItem: VocabularyItem = {
    id: 'voc-1',
    workspaceId,
    lexicalFormId: lexicalForm.id,
    senseIndex: 1,
    partOfSpeech: 'adjective',
    persianMeaning: 'تاب‌آور',
    category: 'word',
    cefrLevel: 'B2',
    usageNoteFa: 'برای سامانه‌ها و افراد به‌کار می‌رود.',
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-07T08:06:00.000Z',
    updatedAtIso: '2026-12-07T08:06:00.000Z',
  };
  const occurrence: VocabularyOccurrence = {
    id: 'occ-1',
    workspaceId,
    vocabularyItemId: vocabularyItem.id,
    transcriptId: transcript.id,
    transcriptSegmentId: segment1.id,
    startOffset: 0,
    endOffset: 9,
    contextSnippetEn: segment1.text,
    contextTranslationFa: 'سامانه‌های تاب‌آور سریع بازیابی می‌شوند.',
    createdAtIso: '2026-12-07T08:06:00.000Z',
  };
  const detail: VocabularyOccurrenceDetailDto = {
    occurrence,
    vocabularyItem,
    lexicalForm,
    mediaSource,
    transcript,
    segment: segment1,
    mediaSourceState: 'active',
    transcriptState: 'active',
    isHistoricalTranscriptVersion: false,
    isArchivedContext: false,
    isLegacyUnlinked: false,
    selectedText: 'Resilient',
    navigationRef: {
      mediaSourceId: mediaSource.id,
      transcriptId: transcript.id,
      transcriptSegmentId: segment1.id,
      segmentIndex: segment1.segmentIndex,
      startMs: segment1.startMs,
      endMs: segment1.endMs,
    },
  };
  const entry: VocabularyEntryDto = {
    item: vocabularyItem,
    lexicalForm,
    occurrences: [occurrence],
    flashcardCount: 1,
    activeFlashcardCount: 1,
    reviewLogCount: 0,
  };
  const summary: TranscriptVocabularySummaryDto = {
    mediaSource,
    mediaSourceState: 'active',
    transcript,
    transcriptState: 'active',
    isHistoricalTranscriptVersion: false,
    isArchivedContext: false,
    canCaptureVocabulary: true,
    totalOccurrenceCount: 1,
    uniqueVocabularyCount: 1,
    segments: [
      {segment: segment1, occurrences: [detail]},
      {segment: segment2, occurrences: []},
    ],
    vocabularyItems: [
      {
        vocabularyItem,
        lexicalForm,
        occurrenceCount: 1,
        segmentIds: [segment1.id],
        occurrences: [detail],
      },
    ],
  };

  return {
    workspaceId,
    mediaSource,
    transcript,
    segment1,
    segment2,
    lexicalForm,
    vocabularyItem,
    occurrence,
    detail,
    entry,
    summary,
  };
}

describe('Stage 3.5D: Transcript Reader & Vocabulary Capture UI', () => {
  it('validates UTF-16 scalar boundaries, trims selection whitespace, and preserves exact segment slices across highlights', () => {
    const sample = makeSampleEntities();
    // "Resilient 😀 systems recover quickly."
    // Emoji 😀 sits at UTF-16 code units [10, 12)
    const splitInsideEmoji = validateTranscriptTextSelection(
      sample.segment1,
      11,
      20,
    );
    expect(splitInsideEmoji.ok).toBe(false);

    const trimmedSpaces = validateTranscriptTextSelection(
      sample.segment1,
      12, // leading space before "systems"
      21, // trailing space after "systems"
    );
    expect(trimmedSpaces.ok).toBe(true);
    if (trimmedSpaces.ok) {
      expect(trimmedSpaces.selection.selectedText).toBe('systems');
      expect(trimmedSpaces.selection.startOffset).toBe(13);
      expect(trimmedSpaces.selection.endOffset).toBe(20);
    }

    const whitespaceOnly = validateTranscriptTextSelection(
      sample.segment1,
      9,
      10,
    );
    expect(whitespaceOnly.ok).toBe(false);

    // Adjacent & overlapping occurrences reconstruct segment.text byte-for-byte
    const overlappingDetail: VocabularyOccurrenceDetailDto = {
      ...sample.detail,
      occurrence: {
        ...sample.occurrence,
        id: 'occ-overlap',
        startOffset: 0,
        endOffset: 20, // covers "Resilient 😀 systems"
      },
    };
    const slices = splitSegmentTextWithHighlights(
      sample.segment1.text,
      [sample.detail, overlappingDetail],
      'occ-1',
    );
    expect(slices.map((s) => s.text).join('')).toBe(sample.segment1.text);
    expect(slices[0]?.isFocused).toBe(true);
    expect(slices[0]?.occurrenceIds).toEqual(['occ-1', 'occ-overlap']);

    const tokens = extractSegmentWordTokens(sample.segment1.text);
    expect(tokens.map((t) => t.text)).toEqual([
      'Resilient',
      '😀',
      'systems',
      'recover',
      'quickly.',
    ]);
  });

  it('extracts exact DOM offsets across text and mark nodes and rejects cross-segment or empty selections', () => {
    const sample = makeSampleEntities();

    const textNode1 = {textContent: 'Resilient'};
    const markChild = {textContent: ' 😀 '};
    const textNode2 = {textContent: 'systems recover quickly.'};
    const allNodes = [textNode1, markChild, textNode2];

    const containerNode = {
      childNodes: allNodes,
      contains: (node: unknown) => allNodes.includes(node as typeof textNode1),
      ownerDocument: {
        createTreeWalker: () => {
          let idx = -1;
          return {
            nextNode: () => {
              idx += 1;
              return idx < allNodes.length ? allNodes[idx] : null;
            },
          };
        },
      },
    } as unknown as Node;

    const validDomSelection = {
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => ({
        startContainer: textNode2,
        startOffset: 0,
        endContainer: textNode2,
        endOffset: 7,
      }),
    } as unknown as Selection;

    const validRes = extractSelectionOffsetsFromSegmentElement(
      containerNode,
      sample.segment1,
      validDomSelection,
    );
    expect(validRes.ok).toBe(true);
    if (validRes.ok) {
      expect(validRes.selection.selectedText).toBe('systems');
      expect(validRes.selection.startOffset).toBe(13);
      expect(validRes.selection.endOffset).toBe(20);
    }

    const crossSegmentSelection = {
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => ({
        startContainer: textNode1,
        startOffset: 0,
        endContainer: {textContent: 'other segment'},
        endOffset: 5,
      }),
    } as unknown as Selection;

    const crossRes = extractSelectionOffsetsFromSegmentElement(
      containerNode,
      sample.segment1,
      crossSegmentSelection,
    );
    expect(crossRes.ok).toBe(false);
    if (!crossRes.ok) {
      expect(crossRes.reason).toBe('cross-segment');
    }

    const collapsedRes = extractSelectionOffsetsFromSegmentElement(
      containerNode,
      sample.segment1,
      {rangeCount: 1, isCollapsed: true} as unknown as Selection,
    );
    expect(collapsedRes.ok).toBe(false);
    if (!collapsedRes.ok) {
      expect(collapsedRes.reason).toBe('empty');
    }
  });

  it('builds Zod-validated capture DTOs preserving onExistingSense reject default and navigation URL round-trip', () => {
    const sample = makeSampleEntities();
    const selCheck = validateTranscriptTextSelection(sample.segment2, 0, 7);
    expect(selCheck.ok).toBe(true);
    if (!selCheck.ok) {
      return;
    }

    const form = {
      ...createInitialCaptureVocabularyFormValues(selCheck.selection.selectedText),
      persianMeaning: 'وضوح',
      ipa: '/ˈklærəti/',
      contextTranslationFa: 'وضوح در نوشتار فنی اهمیت دارد.',
    };
    expect(
      validateCaptureVocabularyForm(form, selCheck.selection, sample.segment2),
    ).toEqual({});

    const createDto = buildCreateVocabularyWithOccurrenceInput(
      sample.workspaceId,
      selCheck.selection,
      form,
    );
    expect(createDto.ok).toBe(true);
    if (createDto.ok) {
      expect(createDto.dto.onExistingSense).toBeUndefined();
      expect(createDto.dto.startOffset).toBe(0);
      expect(createDto.dto.endOffset).toBe(7);
      expect(createDto.dto.selectedText).toBe('Clarity');
    }

    const attachDto = buildAddOccurrenceToVocabularyInput(
      sample.workspaceId,
      sample.vocabularyItem.id,
      selCheck.selection,
      'ترجمه نمونه',
    );
    expect(attachDto.ok).toBe(true);

    const url = buildQueueTranscriptNavigationUrl(
      sample.detail.navigationRef!,
      sample.occurrence.id,
    );
    expect(url).toContain('/queue?');
    const parsed = parseQueueTranscriptNavigationParams(
      new URLSearchParams(url.split('?')[1]),
    );
    expect(parsed).toEqual({
      mediaSourceId: sample.mediaSource.id,
      transcriptId: sample.transcript.id,
      segmentId: sample.segment1.id,
      occurrenceId: sample.occurrence.id,
    });
  });

  it('executes full IndexedDB workflow: capture, duplicate occurrence feedback, existing-sense conflict, historical capture, archival lock, and non-mutating IPA edit', async () => {
    const {container, workspace} = await createSeededContainer();

    const importedV1 = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'create-new',
        kind: 'pasted-transcript',
        title: 'Local Podcast Episode',
        onDuplicateMediaSource: 'create-separate',
      },
      transcriptInput: {
        kind: 'text',
        text: 'Resilient systems adapt fast.\nClarity improves teamwork.',
        language: 'en',
        format: 'plain',
      },
      origin: 'pasted-text',
      onDuplicateTranscript: 'reject',
      isActiveVersion: true,
    });

    const importedV2 = await container.transcriptImportUseCase.importTranscript({
      workspaceId: workspace.id,
      target: {
        mode: 'attach-to-existing',
        mediaSourceId: importedV1.mediaSource.id,
      },
      transcriptInput: {
        kind: 'text',
        text: '1\n00:00:01,000 --> 00:00:04,000\nResilient teams communicate openly.\n\n2\n00:00:05,000 --> 00:00:08,000\nConsistent habits compound.',
        language: 'en',
        format: 'srt',
      },
      origin: 'pasted-text',
      onDuplicateTranscript: 'reject',
      isActiveVersion: true,
    });

    // Load active v2 transcript summary via VocabularyTranscriptUseCase
    const activeSummary = await loadTranscriptReaderSummary(
      container,
      workspace.id,
      importedV2.transcript.id,
    );
    expect(activeSummary.canCaptureVocabulary).toBe(true);
    expect(activeSummary.isHistoricalTranscriptVersion).toBe(false);
    expect(activeSummary.segments).toHaveLength(2);

    const seg0 = activeSummary.segments[0]!.segment;
    const sel0 = validateTranscriptTextSelection(seg0, 0, 9);
    expect(sel0.ok).toBe(true);
    if (!sel0.ok) {
      return;
    }

    const dto1 = buildCreateVocabularyWithOccurrenceInput(
      workspace.id,
      sel0.selection,
      {
        ...createInitialCaptureVocabularyFormValues('Resilient'),
        partOfSpeech: 'adjective',
        persianMeaning: 'تاب‌آور',
        ipa: '/rɪˈzɪljənt/',
        contextTranslationFa: 'تیم‌های تاب‌آور شفاف گفتگو می‌کنند.',
      },
    );
    expect(dto1.ok).toBe(true);
    if (!dto1.ok) {
      return;
    }

    const captured1 =
      await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        dto1.dto,
      );
    expect(captured1.occurrenceStatus).toBe('created');
    expect(captured1.detail.selectedText).toBe('Resilient');

    // Duplicate exact occurrence attachment returns reused-existing without duplicate record
    const duplicateAttach =
      await container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: workspace.id,
        vocabularyItemId: captured1.vocabularyItem.id,
        transcriptId: seg0.transcriptId,
        transcriptSegmentId: seg0.id,
        startOffset: 0,
        endOffset: 9,
        selectedText: 'Resilient',
        contextSnippetEn: seg0.text,
        contextTranslationFa: null,
      });
    expect(duplicateAttach.status).toBe('reused-existing');
    expect(duplicateAttach.occurrence.id).toBe(captured1.occurrence.id);

    // Existing sense with default reject throws DUPLICATE_VOCABULARY_SENSE
    await expect(
      container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
        dto1.dto,
      ),
    ).rejects.toMatchObject({code: 'DUPLICATE_VOCABULARY_SENSE'});

    // Historical v1 remains capturable while parent MediaSource is active
    const historicalSummary = await loadTranscriptReaderSummary(
      container,
      workspace.id,
      importedV1.transcript.id,
    );
    expect(historicalSummary.isHistoricalTranscriptVersion).toBe(true);
    expect(historicalSummary.canCaptureVocabulary).toBe(true);
    const histSeg0 = historicalSummary.segments[0]!.segment;
    const historicalAttach =
      await container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: workspace.id,
        vocabularyItemId: captured1.vocabularyItem.id,
        transcriptId: histSeg0.transcriptId,
        transcriptSegmentId: histSeg0.id,
        startOffset: 0,
        endOffset: 9,
        selectedText: 'Resilient',
        contextSnippetEn: histSeg0.text,
        contextTranslationFa: null,
      });
    expect(historicalAttach.status).toBe('created');
    expect(historicalAttach.detail.isHistoricalTranscriptVersion).toBe(true);

    // Editing VocabularyItem without IPA preserves shared LexicalForm.ipa
    const updatedVocab = await container.vocabularyUseCase.updateVocabularyItem({
      workspaceId: workspace.id,
      vocabularyItemId: captured1.vocabularyItem.id,
      senseIndex: 1,
      partOfSpeech: 'adjective',
      persianMeaning: 'تاب‌آور و انعطاف‌پذیر',
      category: 'word',
      cefrLevel: 'B2',
      usageNoteFa: 'یادداشت به‌روزشده',
    });
    expect(updatedVocab.lexicalForm.ipa).toBe('/rɪˈzɪljənt/');
    expect(updatedVocab.item.persianMeaning).toBe('تاب‌آور و انعطاف‌پذیر');

    // Archiving v2 disables further capture on v2 while preserving existing occurrences
    await container.mediaLibraryUseCase.archiveTranscriptVersion({
      workspaceId: workspace.id,
      transcriptId: importedV2.transcript.id,
    });
    const archivedV2Summary = await loadTranscriptReaderSummary(
      container,
      workspace.id,
      importedV2.transcript.id,
    );
    expect(archivedV2Summary.canCaptureVocabulary).toBe(false);
    expect(archivedV2Summary.isArchivedContext).toBe(true);
    expect(archivedV2Summary.totalOccurrenceCount).toBe(1);

    const v2Seg1 = archivedV2Summary.segments[1]!.segment;
    await expect(
      container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary({
        workspaceId: workspace.id,
        vocabularyItemId: captured1.vocabularyItem.id,
        transcriptId: v2Seg1.transcriptId,
        transcriptSegmentId: v2Seg1.id,
        startOffset: 0,
        endOffset: 10,
        selectedText: 'Consistent',
        contextSnippetEn: v2Seg1.text,
        contextTranslationFa: null,
      }),
    ).rejects.toMatchObject({code: 'ARCHIVED_TARGET_NOT_ALLOWED'});

    // Archiving MediaSource also disables capture on non-archived v1 while keeping occurrences readable
    await container.mediaLibraryUseCase.archiveMediaSource({
      workspaceId: workspace.id,
      mediaSourceId: importedV1.mediaSource.id,
    });
    const sourceArchivedV1Summary = await loadTranscriptReaderSummary(
      container,
      workspace.id,
      importedV1.transcript.id,
    );
    expect(sourceArchivedV1Summary.canCaptureVocabulary).toBe(false);
    expect(sourceArchivedV1Summary.isArchivedContext).toBe(true);
    expect(sourceArchivedV1Summary.totalOccurrenceCount).toBe(1);

    // Batched workspace occurrences contain both captured occurrences cleanly
    const batchedOccurrences =
      await container.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
        workspaceId: workspace.id,
      });
    expect(batchedOccurrences.totalCount).toBe(2);
    const grouped = groupOccurrencesByVocabularyId(batchedOccurrences.items);
    expect(grouped.get(captured1.vocabularyItem.id)).toHaveLength(2);

    // Unauthorized workspace check
    await expect(
      loadTranscriptReaderSummary(
        container,
        'other-unauthorized-ws',
        importedV2.transcript.id,
      ),
    ).rejects.toMatchObject({code: 'WORKSPACE_ACCESS_DENIED'});
  });

  it('renders TranscriptReaderPanel for active, historical, and archived transcripts cleanly', () => {
    const sample = makeSampleEntities();

    const activeHtml = renderWithSession(
      createElement(TranscriptReaderPanel, {
        summary: sample.summary,
        isLoading: false,
        errorFa: null,
        onRetry: () => undefined,
        selectedSegmentId: sample.segment1.id,
        focusedOccurrenceId: sample.occurrence.id,
        activeSiblingTranscript: null,
        onSelectSegment: () => undefined,
        onNavigateToActiveTranscript: () => undefined,
        onRequestCaptureSelection: () => undefined,
      }),
    );
    expect(activeHtml).toContain('Engineering Talk');
    expect(activeHtml).toContain('بخش انتخاب‌شده');
    expect(activeHtml).toContain('dir="ltr"');
    expect(activeHtml).toContain('<mark');
    expect(activeHtml).toContain('ثبت واژه از این بخش');
    expect(activeHtml).toContain('انتخاب با صفحه‌کلید / لمس');
    expect(activeHtml).not.toContain('بازیابی رونوشت');
    expect(activeHtml).not.toContain('حذف شاهد');

    const historicalSibling: WorkspaceTranscriptListItemDto = {
      mediaSource: sample.mediaSource,
      mediaSourceState: 'active',
      isMediaSourceArchived: false,
      transcript: sample.transcript,
      transcriptState: 'active',
      isTranscriptArchived: false,
      isActiveVersion: true,
    };
    const historicalSummary: TranscriptVocabularySummaryDto = {
      ...sample.summary,
      transcript: {
        ...sample.transcript,
        id: 'tr-1',
        versionNumber: 1,
        isActiveVersion: false,
      },
      transcriptState: 'historical',
      isHistoricalTranscriptVersion: true,
      canCaptureVocabulary: true,
    };
    const historicalHtml = renderWithSession(
      createElement(TranscriptReaderPanel, {
        summary: historicalSummary,
        isLoading: false,
        errorFa: null,
        onRetry: () => undefined,
        selectedSegmentId: sample.segment1.id,
        focusedOccurrenceId: null,
        activeSiblingTranscript: historicalSibling,
        onSelectSegment: () => undefined,
        onNavigateToActiveTranscript: () => undefined,
        onRequestCaptureSelection: () => undefined,
      }),
    );
    expect(historicalHtml).toContain('در حال مشاهده نسخه تاریخی');
    expect(historicalHtml).toContain('رفتن به نسخه فعال');
    expect(historicalHtml).toContain('ثبت واژه از این بخش');

    const archivedSummary: TranscriptVocabularySummaryDto = {
      ...sample.summary,
      mediaSource: {
        ...sample.mediaSource,
        archive: createArchivedMetadata('2026-12-07T09:00:00.000Z'),
      },
      mediaSourceState: 'archived',
      isArchivedContext: true,
      canCaptureVocabulary: false,
    };
    const archivedHtml = renderWithSession(
      createElement(TranscriptReaderPanel, {
        summary: archivedSummary,
        isLoading: false,
        errorFa: null,
        onRetry: () => undefined,
        selectedSegmentId: sample.segment1.id,
        focusedOccurrenceId: null,
        activeSiblingTranscript: null,
        onSelectSegment: () => undefined,
        onNavigateToActiveTranscript: () => undefined,
        onRequestCaptureSelection: () => undefined,
      }),
    );
    expect(archivedHtml).toContain('ثبت واژه جدید در این رونوشت غیرفعال است');
    expect(archivedHtml).not.toContain('ثبت واژه از این بخش');
    expect(archivedHtml).toContain('شواهد ثبت‌شده در این بخش');
  });

  it('renders TranscriptVocabularyCaptureDialog, VocabularyFormPanel (create vs read-only IPA edit), and VocabularyDetailPanel (linked, legacy unlinked, and error states)', () => {
    const sample = makeSampleEntities();
    const sel = validateTranscriptTextSelection(sample.segment2, 0, 7);
    expect(sel.ok).toBe(true);
    if (!sel.ok) {
      return;
    }

    const dialogHtml = renderWithSession(
      createElement(TranscriptVocabularyCaptureDialog, {
        workspaceId: sample.workspaceId,
        summary: {
          ...sample.summary,
          isHistoricalTranscriptVersion: true,
          transcriptState: 'historical',
        },
        segment: sample.segment2,
        selection: sel.selection,
        onClose: () => undefined,
        onCaptureSuccess: () => undefined,
      }),
    );
    expect(dialogHtml).toContain('role="dialog"');
    expect(dialogHtml).toContain('aria-modal="true"');
    expect(dialogHtml).toContain('ثبت از نسخه تاریخی رونوشت');
    expect(dialogHtml).toContain('id="capture-written-form"');
    expect(dialogHtml).toContain('id="capture-ipa"');

    // Create form includes editable vocab-ipa
    const createFormHtml = renderWithSession(
      createElement(VocabularyFormPanel, {
        editingEntry: null,
        formValues: {
          writtenForm: 'Clarity',
          senseIndexText: '1',
          partOfSpeech: 'noun',
          persianMeaning: 'وضوح',
          category: 'word',
          cefrLevel: 'B2',
          usageNoteFa: '',
          ipa: '/ˈklærəti/',
        },
        formErrors: {},
        senseHintText: null,
        isSubmitting: false,
        onChangeValues: () => undefined,
        onWrittenFormBlur: () => undefined,
        onClose: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    expect(createFormHtml).toContain('id="vocab-ipa"');

    // Edit form excludes editable vocab-ipa and displays shared IPA read-only
    const editFormHtml = renderWithSession(
      createElement(VocabularyFormPanel, {
        editingEntry: sample.entry,
        formValues: {
          writtenForm: sample.lexicalForm.writtenForm,
          senseIndexText: '1',
          partOfSpeech: sample.vocabularyItem.partOfSpeech,
          persianMeaning: sample.vocabularyItem.persianMeaning,
          category: sample.vocabularyItem.category,
          cefrLevel: sample.vocabularyItem.cefrLevel,
          usageNoteFa: '',
          ipa: sample.lexicalForm.ipa ?? '',
        },
        formErrors: {},
        senseHintText: null,
        isSubmitting: false,
        onChangeValues: () => undefined,
        onWrittenFormBlur: () => undefined,
        onClose: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    expect(editFormHtml).not.toContain('id="vocab-ipa"');
    expect(editFormHtml).toContain('data-testid="vocab-ipa-readonly"');
    expect(editFormHtml).toContain('/rɪˈzɪljənt/');
    expect(editFormHtml).toContain('LexicalForm');

    // Detail panel with linked occurrence renders deep-link to /queue
    const linkedDetailHtml = renderWithSession(
      createElement(VocabularyDetailPanel, {
        selectedEntry: sample.entry,
        occurrenceDetails: [sample.detail],
        isLoadingOccurrences: false,
        occurrenceLoadErrorFa: null,
        onRetryOccurrences: () => undefined,
        onClose: () => undefined,
      }),
    );
    expect(linkedDetailHtml).toContain('Engineering Talk');
    expect(linkedDetailHtml).toContain('مشاهده در رونوشت');
    expect(linkedDetailHtml).toContain('/queue?mediaSourceId=ms-1');
    expect(linkedDetailHtml).toContain('occurrenceId=occ-1');

    // Detail panel with legacy unlinked occurrence renders explicit unavailable state with ZERO /queue navigation links
    const legacyDetail: VocabularyOccurrenceDetailDto = {
      occurrence: {
        ...sample.occurrence,
        id: 'occ-legacy',
        transcriptId: 'legacy-transcript-id',
        transcriptSegmentId: 'legacy-segment-id',
      },
      vocabularyItem: sample.vocabularyItem,
      lexicalForm: sample.lexicalForm,
      mediaSource: null,
      transcript: null,
      segment: null,
      mediaSourceState: null,
      transcriptState: null,
      isHistoricalTranscriptVersion: false,
      isArchivedContext: false,
      isLegacyUnlinked: true,
      selectedText: null,
      navigationRef: null,
    };
    const legacyDetailHtml = renderWithSession(
      createElement(VocabularyDetailPanel, {
        selectedEntry: sample.entry,
        occurrenceDetails: [legacyDetail],
        isLoadingOccurrences: false,
        occurrenceLoadErrorFa: null,
        onRetryOccurrences: () => undefined,
        onClose: () => undefined,
      }),
    );
    expect(legacyDetailHtml).toContain('شاهد قدیمی / منبع در دسترس نیست');
    expect(legacyDetailHtml).toContain(sample.occurrence.contextSnippetEn);
    expect(legacyDetailHtml).not.toContain('/queue?');

    // Corrupt / storage failure renders safe error notice without fabricating links
    const errorDetailHtml = renderWithSession(
      createElement(VocabularyDetailPanel, {
        selectedEntry: sample.entry,
        occurrenceDetails: [],
        isLoadingOccurrences: false,
        occurrenceLoadErrorFa: 'اطلاعات رونوشت مرتبط ناسازگار است.',
        onRetryOccurrences: () => undefined,
        onClose: () => undefined,
      }),
    );
    expect(errorDetailHtml).toContain('خطا در بارگذاری جزئیات شواهد متنی');
    expect(errorDetailHtml).toContain('تلاش مجدد');
    expect(errorDetailHtml).not.toContain('/queue?');
  });

  it('renders Queue deep-link route and Library route cleanly without crashing and exports page size constant', () => {
    expect(VOCABULARY_PAGE_SIZE).toBe(12);
    const queueHtml = renderWithSession(
      createElement(ProcessingQueuePage),
      {},
      ['/queue?mediaSourceId=ms-1&transcriptId=tr-2&segmentId=seg-1&occurrenceId=occ-1'],
    );
    expect(queueHtml).toContain('فهرست رونوشت‌های ذخیره‌شده');

    const libraryHtml = renderWithSession(
      createElement(VocabularyLibraryPage),
      {},
      ['/library'],
    );
    expect(libraryHtml).toContain('کتابخانه واژگان');
  });
});
