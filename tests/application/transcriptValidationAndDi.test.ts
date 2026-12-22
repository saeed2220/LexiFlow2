import {describe, expect, it} from 'vitest';
import {
  classifyTranscriptWarning,
  getUnacknowledgedWarnings,
  hasNoUnpairedUtf16Surrogates,
  prepareTranscriptPersistenceDraft,
  requiresWarningAcknowledgement,
  TranscriptValidationError,
  validatePreparedOccurrenceSpan,
  type PrepareTranscriptPersistenceInputDto,
} from '../../src/application';
import {ACTIVE_ARCHIVE_METADATA} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';

const SAMPLE_HASH =
  'transcript-sha256-v1:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function makeValidDto(
  overrides: Partial<PrepareTranscriptPersistenceInputDto> = {},
): PrepareTranscriptPersistenceInputDto {
  return {
    transcriptId: 'tr-1',
    workspaceId: 'ws-1',
    mediaSourceId: 'ms-1',
    language: 'en',
    format: 'srt',
    origin: 'file-import',
    versionNumber: 1,
    parentTranscriptId: null,
    isActiveVersion: true,
    contentHash: SAMPLE_HASH,
    segments: [
      {
        segmentIndex: 0,
        startMs: 1000,
        endMs: 2500,
        speaker: 'Alice',
        text: 'Hello world.',
      },
    ],
    segmentIds: ['seg-1'],
    warnings: [],
    acknowledgeWarnings: false,
    createdAtIso: '2026-12-01T10:00:00.000Z',
    updatedAtIso: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Stage 3.3A.2: Application Transcript Persistence Validation & DI', () => {
  it('enforces MVP persistence language restriction ("en" only) while allowing parser-normalized tags elsewhere', () => {
    const accepted = prepareTranscriptPersistenceDraft(
      makeValidDto({language: '  EN  '}),
    );
    expect(accepted.transcript.language).toBe('en');
    expect(accepted.transcript.archive).toEqual(ACTIVE_ARCHIVE_METADATA);
    expect(accepted.transcript.segmentCount).toBe(1);

    for (const unsupported of ['und', 'fa', 'fr', 'en-US']) {
      expect(() =>
        prepareTranscriptPersistenceDraft(makeValidDto({language: unsupported})),
      ).toThrowError(TranscriptValidationError);

      try {
        prepareTranscriptPersistenceDraft(makeValidDto({language: unsupported}));
      } catch (err) {
        expect(err).toBeInstanceOf(TranscriptValidationError);
        expect((err as TranscriptValidationError).code).toBe(
          'UNSUPPORTED_TRANSCRIPT_LANGUAGE',
        );
      }
    }
  });

  it('implements fail-closed warning classification and acknowledgement gating', () => {
    expect(classifyTranscriptWarning('BOM_STRIPPED')).toBe('informational');
    expect(classifyTranscriptWarning('INLINE_MARKUP_STRIPPED')).toBe(
      'informational',
    );
    expect(classifyTranscriptWarning('NON_MONOTONIC_SRT_TIMESTAMP')).toBe(
      'structural',
    );
    expect(classifyTranscriptWarning('PLAIN_OVERSIZED_PARAGRAPH_SPLIT')).toBe(
      'structural',
    );
    expect(classifyTranscriptWarning('FUTURE_UNEXPECTED_WARNING')).toBe(
      'unknown',
    );

    const informationalOnly = [
      {
        code: 'BOM_STRIPPED',
        lineNumber: 1,
        cueOrdinal: null,
        message: 'Stripped UTF-8 BOM.',
      },
      {
        code: 'VTT_METADATA_BLOCK_IGNORED',
        lineNumber: 3,
        cueOrdinal: null,
        message: 'Ignored NOTE block.',
      },
    ];
    expect(requiresWarningAcknowledgement(informationalOnly)).toBe(false);
    expect(getUnacknowledgedWarnings(informationalOnly)).toEqual([]);

    const passedInfo = prepareTranscriptPersistenceDraft(
      makeValidDto({warnings: informationalOnly, acknowledgeWarnings: false}),
    );
    expect(passedInfo.acknowledgedStructuralWarnings).toBe(false);

    // Structural warnings require explicit acknowledgement
    const structuralWarnings = [
      ...informationalOnly,
      {
        code: 'NON_MONOTONIC_SRT_TIMESTAMP',
        lineNumber: 10,
        cueOrdinal: 2,
        message: 'Out of order cue.',
      },
    ];
    expect(requiresWarningAcknowledgement(structuralWarnings)).toBe(true);
    expect(() =>
      prepareTranscriptPersistenceDraft(
        makeValidDto({warnings: structuralWarnings, acknowledgeWarnings: false}),
      ),
    ).toThrowError(TranscriptValidationError);

    try {
      prepareTranscriptPersistenceDraft(
        makeValidDto({warnings: structuralWarnings, acknowledgeWarnings: false}),
      );
    } catch (err) {
      const validationErr = err as TranscriptValidationError;
      expect(validationErr.code).toBe('WARNINGS_ACKNOWLEDGEMENT_REQUIRED');
      expect(validationErr.unacknowledgedWarningCodes).toEqual([
        'NON_MONOTONIC_SRT_TIMESTAMP',
      ]);
    }

    const acknowledged = prepareTranscriptPersistenceDraft(
      makeValidDto({warnings: structuralWarnings, acknowledgeWarnings: true}),
    );
    expect(acknowledged.acknowledgedStructuralWarnings).toBe(true);

    // Unknown warning codes MUST fail closed!
    const unknownWarnings = [
      {
        code: 'NEW_UNCLASSIFIED_PARSER_WARNING',
        lineNumber: 2,
        cueOrdinal: 1,
        message: 'Unexpected parser anomaly.',
      },
    ];
    expect(requiresWarningAcknowledgement(unknownWarnings)).toBe(true);
    expect(() =>
      prepareTranscriptPersistenceDraft(
        makeValidDto({warnings: unknownWarnings, acknowledgeWarnings: false}),
      ),
    ).toThrowError(TranscriptValidationError);

    const acknowledgedUnknown = prepareTranscriptPersistenceDraft(
      makeValidDto({warnings: unknownWarnings, acknowledgeWarnings: true}),
    );
    expect(acknowledgedUnknown.acknowledgedStructuralWarnings).toBe(true);
  });

  it('rejects invalid persistence inputs, unpaired UTF-16 surrogates, non-contiguous segments, and bad lineage before entity construction', () => {
    // Unpaired high surrogate
    expect(hasNoUnpairedUtf16Surrogates('Hello \uD83D world')).toBe(false);
    expect(hasNoUnpairedUtf16Surrogates('Hello 😀 world')).toBe(true);

    const invalidCases: PrepareTranscriptPersistenceInputDto[] = [
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: null,
            endMs: null,
            speaker: null,
            text: 'Broken \uD83D surrogate',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: null,
            endMs: null,
            speaker: null,
            text: 'Contains\rCR',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 1,
            startMs: null,
            endMs: null,
            speaker: null,
            text: 'Wrong starting index',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: null,
            endMs: null,
            speaker: null,
            text: 'One',
          },
          {
            segmentIndex: 1,
            startMs: null,
            endMs: null,
            speaker: null,
            text: 'Two',
          },
        ],
        segmentIds: ['dup', 'dup'],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: 100,
            endMs: null,
            speaker: null,
            text: 'Partially timed start only',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: null,
            endMs: 500,
            speaker: null,
            text: 'Partially timed end only',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: -1,
            endMs: 500,
            speaker: null,
            text: 'Negative start',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: 1.25,
            endMs: 500,
            speaker: null,
            text: 'Fractional start',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: 500,
            endMs: 500,
            speaker: null,
            text: 'Zero duration',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: 900,
            endMs: 500,
            speaker: null,
            text: 'Inverted timing',
          },
        ],
      }),
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: Number.MAX_SAFE_INTEGER,
            endMs: Number.MAX_SAFE_INTEGER + 1,
            speaker: null,
            text: 'Unsafe integer endMs',
          },
        ],
      }),
      makeValidDto({segmentIds: ['seg-1', 'seg-extra']}),
      makeValidDto({contentHash: 'md5:abc'}),
      makeValidDto({versionNumber: 2, parentTranscriptId: null}),
      makeValidDto({parentTranscriptId: 'tr-1'}),
    ];

    for (const invalidDto of invalidCases) {
      expect(() => prepareTranscriptPersistenceDraft(invalidDto)).toThrowError(
        TranscriptValidationError,
      );
    }

    // Valid MAX_SAFE_INTEGER upper boundary
    const maxSafeDraft = prepareTranscriptPersistenceDraft(
      makeValidDto({
        segments: [
          {
            segmentIndex: 0,
            startMs: Number.MAX_SAFE_INTEGER - 1,
            endMs: Number.MAX_SAFE_INTEGER,
            speaker: 'Alice',
            text: 'Hello world.',
          },
        ],
      }),
    );
    expect(maxSafeDraft.segments[0]?.endMs).toBe(Number.MAX_SAFE_INTEGER);

    // Valid prepared occurrence span check
    const prepared = prepareTranscriptPersistenceDraft(makeValidDto());
    const validSpan = validatePreparedOccurrenceSpan(
      {
        workspaceId: 'ws-1',
        transcriptId: 'tr-1',
        transcriptSegmentId: 'seg-1',
        startOffset: 0,
        endOffset: 5,
        contextSnippetEn: 'Hello',
      },
      prepared.segments[0]!,
    );
    expect(validSpan.ok).toBe(true);
  });

  it('resolves transcriptParserService and transcriptContentHashService cleanly from DI container without IndexedDB', async () => {
    const container = createApplicationContainer({indexedDbFactory: null});

    expect(container.transcriptContentHashService).toBeDefined();
    expect(container.transcriptParserService).toBeDefined();
    expect(await container.storageService.isAvailable()).toBe(false);

    const parsed = await container.transcriptParserService.parse({
      kind: 'text',
      text: '1\n00:00:01,000 --> 00:00:03,000\n<i>Take off</i> at dawn.',
      language: 'EN',
    });
    expect(parsed.detectedFormat).toBe('srt');
    expect(parsed.language).toBe('en');

    const directHash = await container.transcriptContentHashService.computeHash(
      parsed.language,
      parsed.segments,
    );
    expect(parsed.contentHash).toBe(directHash);

    const prepared = prepareTranscriptPersistenceDraft({
      transcriptId: 'tr-di-1',
      workspaceId: 'ws-guest',
      mediaSourceId: 'ms-di-1',
      language: parsed.language,
      format: parsed.detectedFormat,
      origin: 'file-import',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: true,
      contentHash: parsed.contentHash,
      segments: parsed.segments,
      segmentIds: parsed.segments.map((_, i) => `seg-di-${i}`),
      warnings: parsed.warnings,
      acknowledgeWarnings: false,
      createdAtIso: '2026-12-01T12:00:00.000Z',
      updatedAtIso: '2026-12-01T12:00:00.000Z',
    });

    expect(prepared.transcript.archive).toEqual(ACTIVE_ARCHIVE_METADATA);
    expect(prepared.segments[0]?.text).toBe('Take off at dawn.');
  });
});
