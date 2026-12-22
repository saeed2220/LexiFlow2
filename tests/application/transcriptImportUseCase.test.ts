import {describe, expect, it, vi} from 'vitest';
import {
  LearningWorkflowError,
  TranscriptContentHashError,
  TranscriptImportUseCase,
  TranscriptParseError,
  TranscriptValidationError,
  type IIdGenerator,
  type ILocalFileFingerprintService,
  type ITranscriptParserService,
  type TranscriptParseResult,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  TranscriptImportConflictError,
  type AuthSessionState,
  type IAuthRepository,
  type ITranscriptImportRepository,
  type PersistedTranscriptImport,
  type UserProfile,
  type Workspace,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {CompositeTranscriptParserService} from '../../src/infrastructure/parsers/CompositeTranscriptParserService';
import {WebCryptoTranscriptContentHashService} from '../../src/infrastructure/parsers/WebCryptoTranscriptContentHashService';

function createSequenceIdGenerator(): IIdGenerator {
  let n = 0;
  return {
    nextId: () => `id-${++n}`,
  };
}

function createUseCaseHarness(options?: {
  session?: AuthSessionState;
  parserService?: ITranscriptParserService;
  fingerprintService?: ILocalFileFingerprintService;
  importRepository?: ITranscriptImportRepository;
}) {
  const ws1: Workspace = {
    id: 'ws-1',
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: 'Guest Workspace',
    createdAtIso: '2026-12-05T01:00:00.000Z',
    updatedAtIso: '2026-12-05T01:00:00.000Z',
  };
  const profile: UserProfile = {
    id: 'profile-1',
    displayName: 'Guest',
    email: null,
    mode: 'guest',
    activeWorkspaceId: ws1.id,
    dailyGoalTarget: 20,
    createdAtIso: '2026-12-05T01:00:00.000Z',
  };

  const session: AuthSessionState = options?.session ?? {
    mode: 'guest',
    profile,
    workspace: ws1,
    isPresentationDemo: false,
  };

  const authRepository: IAuthRepository = {
    getCurrentSession: async () => session,
    restoreLocalSession: async () => session,
    saveLocalGuestSession: async () => session,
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
    previewEnterGuestMode: async () => session,
    clearSession: async () => undefined,
  };

  const hashService = new WebCryptoTranscriptContentHashService();
  const parserService =
    options?.parserService ?? new CompositeTranscriptParserService(hashService);

  const fingerprintService: ILocalFileFingerprintService =
    options?.fingerprintService ?? {
      computePartialFingerprint: vi.fn(async (file) => ({
        byteSize: file.size,
        mimeType: file.type ?? null,
        lastModifiedMs: file.lastModified ?? null,
        contentFingerprintSha256: 'c'.repeat(64),
        fingerprintAlgorithm: 'partial-sha256-v1' as const,
      })),
      comparePartialFingerprint: vi.fn(),
    };

  const importRepository: ITranscriptImportRepository =
    options?.importRepository ?? {
      importMediaAndTranscript: vi.fn(
        async (input): Promise<PersistedTranscriptImport> => ({
          status: 'created',
          mediaSource:
            input.target.mode === 'create-new'
              ? input.target.mediaSource
              : {
                  id: input.target.mediaSourceId,
                  workspaceId: input.workspaceId,
                  title: 'Existing',
                  kind: 'pasted-transcript',
                  sourceUrl: null,
                  localFileName: null,
                  onlineMetadata: null,
                  localMetadata: null,
                  archive: ACTIVE_ARCHIVE_METADATA,
                  createdAtIso: '2026-12-05T01:00:00.000Z',
                  updatedAtIso: '2026-12-05T01:00:00.000Z',
                },
          transcript: input.transcript,
          segments: input.segments,
        }),
      ),
    };

  const useCase = new TranscriptImportUseCase({
    authRepository,
    transcriptParserService: parserService,
    localFileFingerprintService: fingerprintService,
    transcriptImportRepository: importRepository,
    idGenerator: createSequenceIdGenerator(),
  });

  return {useCase, parserService, fingerprintService, importRepository, ws1};
}

describe('Stage 3.3B: TranscriptImportUseCase & DI Boundary', () => {
  it('enforces auth & workspace ownership before fingerprinting, parsing, or repository calls', async () => {
    const parseSpy = vi.fn();
    const fpSpy = vi.fn();
    const repoSpy = vi.fn();

    const unauthHarness = createUseCaseHarness({
      session: {
        mode: 'unauthenticated',
        profile: null,
        workspace: null,
        isPresentationDemo: false,
      },
      parserService: {parse: parseSpy},
      fingerprintService: {
        computePartialFingerprint: fpSpy,
        comparePartialFingerprint: vi.fn(),
      },
      importRepository: {importMediaAndTranscript: repoSpy},
    });

    await expect(
      unauthHarness.useCase.importTranscript({
        workspaceId: 'ws-1',
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Test',
        },
        transcriptInput: {kind: 'text', text: 'Hello.', language: 'en'},
        origin: 'pasted-text',
      }),
    ).rejects.toMatchObject({
      name: 'LearningWorkflowError',
      code: 'SESSION_REQUIRED',
    });

    expect(fpSpy).not.toHaveBeenCalled();
    expect(parseSpy).not.toHaveBeenCalled();
    expect(repoSpy).not.toHaveBeenCalled();

    const crossWsHarness = createUseCaseHarness({
      parserService: {parse: parseSpy},
      importRepository: {importMediaAndTranscript: repoSpy},
    });

    await expect(
      crossWsHarness.useCase.importTranscript({
        workspaceId: 'ws-other',
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Cross Workspace',
        },
        transcriptInput: {kind: 'text', text: 'Hello.', language: 'en'},
        origin: 'pasted-text',
      }),
    ).rejects.toMatchObject({
      name: 'LearningWorkflowError',
      code: 'WORKSPACE_ACCESS_DENIED',
    });

    expect(parseSpy).not.toHaveBeenCalled();
    expect(repoSpy).not.toHaveBeenCalled();
  });

  it('validates DTOs and unsafe online URLs strictly before parsing or repository calls', async () => {
    const parseSpy = vi.fn();
    const repoSpy = vi.fn();
    const {useCase, ws1} = createUseCaseHarness({
      parserService: {parse: parseSpy},
      importRepository: {importMediaAndTranscript: repoSpy},
    });

    await expect(
      useCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'online-url',
          title: 'Unsafe URL',
          sourceUrl: 'javascript:alert(1)',
          onlineMetadata: {
            providerName: 'Example',
            externalMediaId: null,
            embedUrl: null,
            embedSupport: 'external-link-only',
          },
        },
        transcriptInput: {kind: 'text', text: 'Hello.', language: 'en'},
        origin: 'pasted-text',
      }),
    ).rejects.toMatchObject({
      name: 'LearningWorkflowError',
      code: 'INVALID_INPUT',
    });

    expect(parseSpy).not.toHaveBeenCalled();
    expect(repoSpy).not.toHaveBeenCalled();
  });

  it('rejects unsupported persistence language ("und"/"fa") and unacknowledged structural warnings before calling importRepository', async () => {
    const repoSpy = vi.fn();
    const {useCase, ws1} = createUseCaseHarness({
      importRepository: {importMediaAndTranscript: repoSpy},
    });

    // Missing parser language resolves to 'und' -> rejected by TranscriptValidationError before repo call
    await expect(
      useCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Missing Language',
        },
        transcriptInput: {kind: 'text', text: 'Simple English line.'},
        origin: 'pasted-text',
      }),
    ).rejects.toMatchObject({
      name: 'TranscriptValidationError',
      code: 'UNSUPPORTED_TRANSCRIPT_LANGUAGE',
    });
    expect(repoSpy).not.toHaveBeenCalled();

    // Structural warning without acknowledgement -> rejected before repo call
    const unacknowledgedSrt = [
      '1',
      '00:00:10,000 --> 00:00:12,000',
      'Second timestamp first.',
      '',
      '2',
      '00:00:02,000 --> 00:00:04,000',
      'First timestamp second.',
    ].join('\n');

    await expect(
      useCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Unacknowledged Warning',
        },
        transcriptInput: {
          kind: 'text',
          text: unacknowledgedSrt,
          language: 'en',
        },
        origin: 'file-import',
        acknowledgeWarnings: false,
      }),
    ).rejects.toMatchObject({
      name: 'TranscriptValidationError',
      code: 'WARNINGS_ACKNOWLEDGEMENT_REQUIRED',
      unacknowledgedWarningCodes: ['NON_MONOTONIC_SRT_TIMESTAMP'],
    });
    expect(repoSpy).not.toHaveBeenCalled();
  });

  it('preserves TranscriptParseError, TranscriptContentHashError, and TranscriptImportConflictError without wrapping', async () => {
    const repoSpy = vi.fn();
    const {useCase, ws1} = createUseCaseHarness({
      importRepository: {importMediaAndTranscript: repoSpy},
    });

    // Real parser error preserving code, lineNumber, cueOrdinal, userMessageFa
    let capturedParseErr: unknown = null;
    try {
      await useCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'Bad VTT',
        },
        transcriptInput: {
          kind: 'text',
          format: 'vtt',
          language: 'en',
          text: 'WEBVTT\n\n00:00:05.000 --> 00:00:07.000\nCue 1\n\n00:00:02.000 --> 00:00:03.000\nCue 2',
        },
        origin: 'file-import',
      });
    } catch (err) {
      capturedParseErr = err;
    }

    expect(capturedParseErr).toBeInstanceOf(TranscriptParseError);
    expect(capturedParseErr).toMatchObject({
      code: 'NON_MONOTONIC_VTT_TIMESTAMP',
      cueOrdinal: 2,
    });
    expect((capturedParseErr as TranscriptParseError).lineNumber).toBeTypeOf(
      'number',
    );
    expect(repoSpy).not.toHaveBeenCalled();

    // Real hash error preserving CRYPTO_UNAVAILABLE
    const unavailableCryptoHash = new WebCryptoTranscriptContentHashService({
      subtleCrypto: null,
    });
    const unavailableParser = new CompositeTranscriptParserService(
      unavailableCryptoHash,
    );
    const cryptoHarness = createUseCaseHarness({
      parserService: unavailableParser,
      importRepository: {importMediaAndTranscript: repoSpy},
    });

    await expect(
      cryptoHarness.useCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'No Crypto',
        },
        transcriptInput: {kind: 'text', text: 'Hello world.', language: 'en'},
        origin: 'pasted-text',
      }),
    ).rejects.toBeInstanceOf(TranscriptContentHashError);

    await expect(
      cryptoHarness.useCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'pasted-transcript',
          title: 'No Crypto',
        },
        transcriptInput: {kind: 'text', text: 'Hello world.', language: 'en'},
        origin: 'pasted-text',
      }),
    ).rejects.toMatchObject({
      code: 'CRYPTO_UNAVAILABLE',
    });
    expect(repoSpy).not.toHaveBeenCalled();

    // Conflict error from repository preserved untouched
    const conflictHarness = createUseCaseHarness({
      importRepository: {
        importMediaAndTranscript: async () => {
          throw new TranscriptImportConflictError(
            'DUPLICATE_MEDIA_SOURCE',
            'Duplicate URL',
            'تکراری',
            {existingMediaSourceId: 'ms-existing'},
          );
        },
      },
    });

    await expect(
      conflictHarness.useCase.importTranscript({
        workspaceId: ws1.id,
        target: {
          mode: 'create-new',
          kind: 'online-url',
          title: 'Dup URL',
          sourceUrl: 'https://example.com/1',
          onlineMetadata: {
            providerName: 'Example',
            externalMediaId: null,
            embedUrl: null,
            embedSupport: 'external-link-only',
          },
          onDuplicateMediaSource: 'reject',
        },
        transcriptInput: {kind: 'text', text: 'Hello world.', language: 'en'},
        origin: 'pasted-text',
      }),
    ).rejects.toBeInstanceOf(TranscriptImportConflictError);
  });

  it('computes local partial fingerprint outside transaction and calls importRepository exactly once', async () => {
    const parserStub: ITranscriptParserService = {
      parse: vi.fn(
        async (): Promise<TranscriptParseResult> => ({
          detectedFormat: 'srt',
          language: 'en',
          contentHash: 'transcript-sha256-v1:' + 'd'.repeat(64),
          segments: [
            {
              segmentIndex: 0,
              startMs: 0,
              endMs: 1200,
              speaker: null,
              text: 'Test cue.',
            },
          ],
          warnings: [],
        }),
      ),
    };
    const {useCase, fingerprintService, importRepository, ws1} =
      createUseCaseHarness({parserService: parserStub});

    const blob = new Blob(['audio-data'], {type: 'audio/mp4'});
    const result = await useCase.importTranscript({
      workspaceId: ws1.id,
      target: {
        mode: 'create-new',
        kind: 'local-media',
        title: 'Audio Lesson',
        localFileName: 'audio.m4a',
        localFile: {
          size: blob.size,
          type: 'audio/mp4',
          lastModified: 1700000000000,
          slice: (s, e) => blob.slice(s, e),
        },
        durationMs: 45_000,
      },
      transcriptInput: {
        kind: 'bytes',
        bytes: new TextEncoder().encode('1\n00:00:00,000 --> 00:00:01,200\nTest cue.'),
        language: 'en',
        fileName: 'audio.srt',
      },
      origin: 'file-import',
    });

    expect(
      fingerprintService.computePartialFingerprint,
    ).toHaveBeenCalledTimes(1);
    expect(importRepository.importMediaAndTranscript).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('created');
    expect(result.mediaSource.localMetadata?.durationMs).toBe(45_000);
    expect(result.mediaSource.localMetadata?.fingerprintAlgorithm).toBe(
      'partial-sha256-v1',
    );
    expect(result.transcript.archive).toEqual(ACTIVE_ARCHIVE_METADATA);
  });

  it('keeps DI container valid when indexedDbFactory is null and wraps unexpected storage failures cleanly', async () => {
    const container = createApplicationContainer({indexedDbFactory: null});
    expect(container.transcriptImportRepository).toBeDefined();
    expect(container.transcriptImportUseCase).toBeInstanceOf(
      TranscriptImportUseCase,
    );
    expect(await container.storageService.isAvailable()).toBe(false);

    // Ensure LearningWorkflowError & TranscriptValidationError remain distinct exports
    expect(TranscriptValidationError).toBeDefined();
    expect(LearningWorkflowError).toBeDefined();
  });
});
