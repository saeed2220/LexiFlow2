import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';
import {
  TranscriptImportConflictError,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type Workspace,
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
} from '../../src/domain';
import {
  MediaImportPage,
  ProcessingQueuePage,
} from '../../src/features/media';
import {TranscriptSegmentsPreview} from '../../src/features/media/components/TranscriptSegmentsPreview';
import {
  buildImportTranscriptInputDto,
  createInitialTranscriptImportFormState,
  executeTranscriptImportStep,
  executeTranscriptPreviewStep,
  filterPersistedTranscriptItems,
  loadTranscriptSegmentsForInspection,
  loadWorkspacePersistedTranscripts,
  runWithSubmissionLock,
  type PersistedTranscriptRecordItem,
} from '../../src/features/media/transcriptImportHelpers';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../src/shared';

function renderWithSession(
  node: ReturnType<typeof createElement>,
  overrides: Partial<PresentationSessionContextValue>,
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
      null,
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

const SAMPLE_SRT = [
  '1',
  '00:00:01,000 --> 00:00:03,500',
  'Alice: Hello world.',
  '',
  '2',
  '00:00:04,000 --> 00:00:06,250',
  'Bob: Testing SRT import.',
].join('\n');

const SAMPLE_VTT = [
  'WEBVTT',
  '',
  '00:00:00.500 --> 00:00:02.000',
  '<v Host>First VTT line.',
  '',
  '00:00:02.500 --> 00:00:05.000',
  'Second VTT line.',
].join('\n');

const NON_MONOTONIC_SRT = [
  '1',
  '00:00:10,000 --> 00:00:12,000',
  'Later cue first.',
  '',
  '2',
  '00:00:02,000 --> 00:00:04,000',
  'Earlier cue second.',
].join('\n');

describe('Stage 3.3D: Transcript Import UI Integration', () => {
  it('invokes TranscriptImportUseCase correctly for valid plain-text, TXT, SRT, and VTT inputs (text & bytes)', async () => {
    const {container, workspace} = await createSeededUiContainer();
    const importSpy = vi.spyOn(
      container.transcriptImportUseCase,
      'importTranscript',
    );

    // 1. Plain-text pasted transcript
    const plainForm = {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'pasted-transcript' as const,
      mediaTitle: 'Plain Lesson',
      inputSourceMode: 'paste' as const,
      pastedText: 'First English sentence.\n\nSecond English paragraph.',
      formatOption: 'plain' as const,
      languageInput: 'en',
    };
    const plainRes = await executeTranscriptImportStep(
      container,
      workspace.id,
      plainForm,
    );
    expect(plainRes.uiStatus).toBe('success');
    expect(plainRes.result?.status).toBe('created');
    expect(plainRes.result?.transcript.format).toBe('plain');
    expect(plainRes.result?.segments).toHaveLength(2);
    expect(importSpy).toHaveBeenCalledTimes(1);

    // 2. TXT file bytes input
    const txtBytes = new TextEncoder().encode('Line one in TXT.\n\nLine two.');
    const txtForm = {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'pasted-transcript' as const,
      mediaTitle: 'TXT File Lesson',
      inputSourceMode: 'file' as const,
      selectedTranscriptFile: {
        name: 'lesson.txt',
        byteSize: txtBytes.byteLength,
        bytes: txtBytes,
      },
      formatOption: 'txt' as const,
      languageInput: 'en',
    };
    const txtDto = buildImportTranscriptInputDto(workspace.id, txtForm);
    expect(txtDto.ok).toBe(true);
    if (txtDto.ok) {
      expect(txtDto.dto.origin).toBe('file-import');
      expect(txtDto.dto.transcriptInput.kind).toBe('bytes');
      expect(txtDto.dto.transcriptInput.format).toBe('txt');
    }
    const txtRes = await executeTranscriptImportStep(
      container,
      workspace.id,
      txtForm,
    );
    expect(txtRes.uiStatus).toBe('success');
    expect(txtRes.result?.transcript.format).toBe('txt');

    // 3. SRT file bytes input + online-url target
    const srtBytes = new TextEncoder().encode(SAMPLE_SRT);
    const srtForm = {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'online-url' as const,
      mediaTitle: 'SRT Video',
      sourceUrl: 'https://example.com/videos/10',
      providerName: 'Example Video',
      inputSourceMode: 'file' as const,
      selectedTranscriptFile: {
        name: 'subtitles.srt',
        byteSize: srtBytes.byteLength,
        bytes: srtBytes,
      },
      formatOption: 'srt' as const,
      languageInput: 'en',
    };
    const srtRes = await executeTranscriptImportStep(
      container,
      workspace.id,
      srtForm,
    );
    expect(srtRes.uiStatus).toBe('success');
    expect(srtRes.result?.transcript.format).toBe('srt');
    expect(srtRes.result?.segments.map((s) => s.startMs)).toEqual([1000, 4000]);

    // 4. VTT pasted text input + local-media fingerprint target
    const localBlob = new Blob(['local-audio-bytes-sample'], {
      type: 'audio/mp3',
    });
    const vttForm = {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'local-media' as const,
      mediaTitle: 'Local Audio VTT',
      selectedLocalMedia: {
        name: 'lecture.mp3',
        byteSize: localBlob.size,
        mimeType: 'audio/mp3',
        file: {
          size: localBlob.size,
          type: 'audio/mp3',
          lastModified: 1700000000000,
          slice: (s?: number, e?: number) => localBlob.slice(s, e),
        },
      },
      inputSourceMode: 'paste' as const,
      pastedText: SAMPLE_VTT,
      formatOption: 'vtt' as const,
      languageInput: 'en',
    };
    const vttRes = await executeTranscriptImportStep(
      container,
      workspace.id,
      vttForm,
    );
    expect(vttRes.uiStatus).toBe('success');
    expect(vttRes.result?.transcript.format).toBe('vtt');
    expect(vttRes.result?.mediaSource.kind).toBe('local-media');
  });

  it('requires structural warning acknowledgement before import and succeeds once acknowledged', async () => {
    const {container, workspace} = await createSeededUiContainer();

    const baseWarningForm = {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'pasted-transcript' as const,
      mediaTitle: 'Warning SRT',
      inputSourceMode: 'paste' as const,
      pastedText: NON_MONOTONIC_SRT,
      formatOption: 'srt' as const,
      languageInput: 'en',
      acknowledgeWarnings: false,
    };

    // Preview detects structural warning & blocks until acknowledged
    const preview = await executeTranscriptPreviewStep(
      container,
      baseWarningForm,
    );
    expect(preview.uiStatus).toBe('warning-ack-required');
    expect(preview.error?.unacknowledgedWarningCodes).toContain(
      'NON_MONOTONIC_SRT_TIMESTAMP',
    );

    // Direct submit without acknowledgement also rejects cleanly
    const blockedSubmit = await executeTranscriptImportStep(
      container,
      workspace.id,
      baseWarningForm,
    );
    expect(blockedSubmit.uiStatus).toBe('warning-ack-required');
    expect(blockedSubmit.result).toBeNull();
    expect(blockedSubmit.error?.code).toBe('WARNINGS_ACKNOWLEDGEMENT_REQUIRED');

    // Acknowledged submit succeeds
    const ackForm = {...baseWarningForm, acknowledgeWarnings: true};
    const ackSubmit = await executeTranscriptImportStep(
      container,
      workspace.id,
      ackForm,
    );
    expect(ackSubmit.uiStatus).toBe('success');
    expect(ackSubmit.result?.acknowledgedStructuralWarnings).toBe(true);
    expect(
      ackSubmit.result?.warnings.some(
        (w) => w.code === 'NON_MONOTONIC_SRT_TIMESTAMP',
      ),
    ).toBe(true);
  });

  it('prevents duplicate concurrent submissions while an import is pending', async () => {
    const lockRef = {current: false};
    let resolvePending!: (val: string) => void;
    const pendingTask = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvePending = resolve;
        }),
    );

    const firstCall = runWithSubmissionLock(lockRef, pendingTask);
    const secondCall = runWithSubmissionLock(lockRef, pendingTask);

    expect(pendingTask).toHaveBeenCalledTimes(1);
    expect(await secondCall).toEqual({executed: false});

    resolvePending('done');
    expect(await firstCall).toEqual({executed: true, value: 'done'});

    // Lock releases after completion
    const thirdCall = await runWithSubmissionLock(lockRef, async () => 'next');
    expect(thirdCall).toEqual({executed: true, value: 'next'});
  });

  it('distinguishes newly created vs reused-existing imports and preserves user input on validation and import failures', async () => {
    const {container, workspace} = await createSeededUiContainer();

    const onlineForm = {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'online-url' as const,
      mediaTitle: 'Podcast Episode 1',
      sourceUrl: 'https://example.com/podcast/1',
      providerName: 'Example Podcast',
      onDuplicateMediaSource: 'reuse-active' as const,
      inputSourceMode: 'paste' as const,
      pastedText: SAMPLE_SRT,
      formatOption: 'auto' as const,
      languageInput: 'en',
      onDuplicateTranscript: 'return-existing' as const,
    };

    const firstOutcome = await executeTranscriptImportStep(
      container,
      workspace.id,
      onlineForm,
    );
    expect(firstOutcome.uiStatus).toBe('success');
    expect(firstOutcome.result?.status).toBe('created');

    // Replay identical URL + identical transcript -> reused-existing UI status
    const replayOutcome = await executeTranscriptImportStep(
      container,
      workspace.id,
      onlineForm,
    );
    expect(replayOutcome.uiStatus).toBe('reused-existing');
    expect(replayOutcome.result?.status).toBe('reused-existing');
    expect(replayOutcome.result?.transcript.id).toBe(
      firstOutcome.result?.transcript.id,
    );

    // Validation failure preserves user input & never shows success
    const invalidLangForm = {
      ...onlineForm,
      languageInput: 'fa',
    };
    const previewFailure = await executeTranscriptPreviewStep(
      container,
      invalidLangForm,
    );
    expect(previewFailure.uiStatus).toBe('validation-failure');
    expect(invalidLangForm.pastedText).toBe(SAMPLE_SRT);

    const submitValidationFailure = await executeTranscriptImportStep(
      container,
      workspace.id,
      invalidLangForm,
    );
    expect(submitValidationFailure.uiStatus).toBe('validation-failure');
    expect(submitValidationFailure.result).toBeNull();
    expect(submitValidationFailure.error?.code).toBe(
      'UNSUPPORTED_TRANSCRIPT_LANGUAGE',
    );
    expect(invalidLangForm.pastedText).toBe(SAMPLE_SRT);

    // Conflict / Import failure preserves user input & never shows success
    const rejectConflictForm = {
      ...onlineForm,
      onDuplicateMediaSource: 'reject' as const,
    };
    const conflictOutcome = await executeTranscriptImportStep(
      container,
      workspace.id,
      rejectConflictForm,
    );
    expect(conflictOutcome.uiStatus).toBe('import-failure');
    expect(conflictOutcome.result).toBeNull();
    expect(conflictOutcome.error?.code).toBe('DUPLICATE_MEDIA_SOURCE');
    expect(conflictOutcome.error?.existingMediaSourceId).toBe(
      firstOutcome.result?.mediaSource.id,
    );
    expect(rejectConflictForm.pastedText).toBe(SAMPLE_SRT);

    // Direct mock conflict error check
    vi.spyOn(
      container.transcriptImportUseCase,
      'importTranscript',
    ).mockRejectedValueOnce(
      new TranscriptImportConflictError(
        'DUPLICATE_TRANSCRIPT_CONTENT',
        'dup',
        'تکراری',
        {
          existingMediaSourceId: 'ms-1',
          existingTranscriptId: 'tr-1',
        },
      ),
    );
    const mockedConflict = await executeTranscriptImportStep(
      container,
      workspace.id,
      onlineForm,
    );
    expect(mockedConflict.uiStatus).toBe('import-failure');
    expect(mockedConflict.result).toBeNull();
    expect(mockedConflict.error?.existingTranscriptId).toBe('tr-1');
  });

  it('loads persisted transcripts, versions, and segments via existing repository contracts and handles empty/filtered queue states', async () => {
    const {container, workspace} = await createSeededUiContainer();

    // Empty state before any imports
    const initialList = await loadWorkspacePersistedTranscripts(
      container,
      workspace.id,
    );
    expect(initialList).toEqual([]);

    // Import v1 then v2 for the same online-url MediaSource
    const v1Outcome = await executeTranscriptImportStep(container, workspace.id, {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'online-url',
      mediaTitle: 'Series Talk',
      sourceUrl: 'https://example.com/series/1',
      providerName: 'Example',
      pastedText: SAMPLE_SRT,
      languageInput: 'en',
    });
    expect(v1Outcome.uiStatus).toBe('success');

    const v2Outcome = await executeTranscriptImportStep(container, workspace.id, {
      ...createInitialTranscriptImportFormState(),
      targetMode: 'attach-to-existing',
      selectedExistingMediaSourceId: v1Outcome.result!.mediaSource.id,
      pastedText: SAMPLE_VTT,
      languageInput: 'en',
    });
    expect(v2Outcome.uiStatus).toBe('success');
    expect(v2Outcome.result?.transcript.versionNumber).toBe(2);

    const loaded = await loadWorkspacePersistedTranscripts(
      container,
      workspace.id,
    );
    expect(loaded).toHaveLength(2);
    expect(filterPersistedTranscriptItems(loaded, 'active')).toHaveLength(1);
    expect(filterPersistedTranscriptItems(loaded, 'historical')).toHaveLength(1);
    expect(filterPersistedTranscriptItems(loaded, 'archived')).toHaveLength(0);

    const v2Segments = await loadTranscriptSegmentsForInspection(
      container,
      workspace.id,
      v2Outcome.result!.transcript.id,
    );
    expect(v2Segments.map((s) => s.segmentIndex)).toEqual([0, 1]);
    expect(v2Segments[0]?.speaker).toBe('Host');

    // Filter unit check with archived transcript
    const dummyMedia: MediaSource = {
      id: 'ms-q',
      workspaceId: workspace.id,
      title: 'Queue Media',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-06T10:00:00.000Z',
      updatedAtIso: '2026-12-06T10:00:00.000Z',
    };
    const archivedTranscript: Transcript = {
      id: 'tr-arch',
      workspaceId: workspace.id,
      mediaSourceId: dummyMedia.id,
      language: 'en',
      format: 'plain',
      origin: 'pasted-text',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: false,
      contentHash: 'transcript-sha256-v1:' + 'a'.repeat(64),
      segmentCount: 1,
      archive: createArchivedMetadata('2026-12-06T10:05:00.000Z'),
      createdAtIso: '2026-12-06T10:00:00.000Z',
      updatedAtIso: '2026-12-06T10:05:00.000Z',
    };
    const synthetic: PersistedTranscriptRecordItem[] = [
      {mediaSource: dummyMedia, transcript: archivedTranscript},
    ];
    expect(filterPersistedTranscriptItems(synthetic, 'active')).toHaveLength(0);
    expect(filterPersistedTranscriptItems(synthetic, 'historical')).toHaveLength(0);
    expect(filterPersistedTranscriptItems(synthetic, 'archived')).toHaveLength(1);
  });

  it('renders MediaImportPage, ProcessingQueuePage, and TranscriptSegmentsPreview with RTL/LTR isolation', () => {
    const sampleWorkspace: Workspace = {
      id: 'ws-ui-media',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای کار مهمان',
      createdAtIso: '2026-12-06T10:00:00.000Z',
      updatedAtIso: '2026-12-06T10:00:00.000Z',
    };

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

    const importHtml = renderWithSession(
      createElement(MediaImportPage),
      readyOverrides,
    );
    expect(importHtml).toContain('مرکز بارگذاری و ثبت رونوشت');
    expect(importHtml).toContain('Transcript Import Center');
    expect(importHtml).toContain('dir="ltr"');
    expect(importHtml).toContain('unicode-bidi:isolate');
    expect(importHtml).toContain('تأیید و ثبت رونوشت');

    const queueHtml = renderWithSession(
      createElement(ProcessingQueuePage),
      readyOverrides,
    );
    expect(queueHtml).toContain('فهرست رونوشت‌های ذخیره‌شده');
    expect(queueHtml).toContain('Persisted Transcripts');

    const unauthHtml = renderWithSession(createElement(MediaImportPage), {
      sessionStatus: 'ready',
    });
    expect(unauthHtml).toContain('ادامه به عنوان مهمان و شروع یادگیری');

    const sampleSegs: TranscriptSegment[] = [
      {
        id: 'seg-1',
        workspaceId: sampleWorkspace.id,
        transcriptId: 'tr-1',
        segmentIndex: 0,
        startMs: 1000,
        endMs: 3500,
        speaker: 'Alice',
        text: 'Hello mixed English cue.',
      },
    ];
    const segmentsHtml = renderToStaticMarkup(
      createElement(TranscriptSegmentsPreview, {segments: sampleSegs}),
    );
    expect(segmentsHtml).toContain('dir="ltr"');
    expect(segmentsHtml).toContain('tabular-nums');
    expect(segmentsHtml).toContain('00:01.000');
    expect(segmentsHtml).toContain('00:03.500');
    expect(segmentsHtml).toContain('Alice');
    expect(segmentsHtml).toContain('Hello mixed English cue.');
  });
});
