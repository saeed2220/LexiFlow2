import {describe, expect, it} from 'vitest';
import {
  TRANSCRIPT_CONTENT_HASH_ALGORITHM,
  TranscriptContentHashError,
  TranscriptParseError,
  type TranscriptHashSegmentInput,
} from '../../src/application';
import {WebCryptoTranscriptContentHashService} from '../../src/infrastructure/parsers/WebCryptoTranscriptContentHashService';

async function rawSha256Hex(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('Stage 3.3A.2: WebCryptoTranscriptContentHashService (transcript-sha256-v1)', () => {
  it('computes deterministic transcript-sha256-v1 digest matching canonical JSON payload', async () => {
    const service = new WebCryptoTranscriptContentHashService();
    const segments: TranscriptHashSegmentInput[] = [
      {
        startMs: 1000,
        endMs: 2500,
        speaker: 'Alice',
        text: 'Hello there!',
      },
      {
        startMs: 3000,
        endMs: 4200,
        speaker: null,
        text: 'General Kenobi.',
      },
    ];

    const hashA = await service.computeHash('en', segments);
    const hashB = await service.computeHash('en', segments);

    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^transcript-sha256-v1:[a-f0-9]{64}$/);

    const expectedHex = await rawSha256Hex({
      v: TRANSCRIPT_CONTENT_HASH_ALGORITHM,
      language: 'en',
      segments: [
        {startMs: 1000, endMs: 2500, speaker: 'Alice', text: 'Hello there!'},
        {startMs: 3000, endMs: 4200, speaker: null, text: 'General Kenobi.'},
      ],
    });
    expect(hashA).toBe(`transcript-sha256-v1:${expectedHex}`);
  });

  it('is sensitive to segment order, language tags, timing values, and speaker labels', async () => {
    const service = new WebCryptoTranscriptContentHashService();
    const baseSeg1: TranscriptHashSegmentInput = {
      startMs: 0,
      endMs: 1000,
      speaker: null,
      text: 'First line',
    };
    const baseSeg2: TranscriptHashSegmentInput = {
      startMs: 1000,
      endMs: 2000,
      speaker: null,
      text: 'Second line',
    };

    const baseHash = await service.computeHash('en', [baseSeg1, baseSeg2]);
    const reorderedHash = await service.computeHash('en', [baseSeg2, baseSeg1]);
    expect(reorderedHash).not.toBe(baseHash);

    // Language sensitivity & canonicalization ('undefined' resolves to 'und')
    const undExplicit = await service.computeHash('und', [baseSeg1]);
    const undImplicit = await service.computeHash(undefined, [baseSeg1]);
    expect(undImplicit).toBe(undExplicit);

    const faHash = await service.computeHash('fa', [baseSeg1]);
    const enHash = await service.computeHash('en', [baseSeg1]);
    expect(faHash).not.toBe(undExplicit);
    expect(enHash).not.toBe(undExplicit);
    expect(faHash).not.toBe(enHash);

    // Tag trimming & case normalization produce canonical lowercase digest
    const mixedCaseRegion = await service.computeHash('  EN-us  ', [baseSeg1]);
    const lowerRegion = await service.computeHash('en-US', [baseSeg1]);
    expect(mixedCaseRegion).toBe(lowerRegion);

    // Timing sensitivity (null vs timed, changed timestamps)
    const untimedHash = await service.computeHash('en', [
      {startMs: null, endMs: null, speaker: null, text: 'First line'},
    ]);
    const shiftedHash = await service.computeHash('en', [
      {startMs: 10, endMs: 1010, speaker: null, text: 'First line'},
    ]);
    expect(untimedHash).not.toBe(enHash);
    expect(shiftedHash).not.toBe(enHash);

    // Speaker sensitivity
    const spokenHash = await service.computeHash('en', [
      {startMs: 0, endMs: 1000, speaker: 'Narrator', text: 'First line'},
    ]);
    expect(spokenHash).not.toBe(enHash);
  });

  it('excludes non-content repository metadata and preserves NFC vs NFD code points', async () => {
    const service = new WebCryptoTranscriptContentHashService();

    const fullRecordA = {
      id: 'seg-a-1',
      workspaceId: 'ws-alpha',
      transcriptId: 'tr-1',
      mediaSourceId: 'ms-1',
      format: 'srt',
      origin: 'file-import',
      segmentIndex: 0,
      startMs: 100,
      endMs: 900,
      speaker: 'Alice',
      text: 'Hello',
    };
    const fullRecordB = {
      id: 'seg-b-99',
      workspaceId: 'ws-beta',
      transcriptId: 'tr-99',
      mediaSourceId: 'ms-99',
      format: 'vtt',
      origin: 'manual-edit',
      segmentIndex: 42,
      startMs: 100,
      endMs: 900,
      speaker: 'Alice',
      text: 'Hello',
    };

    const hashA = await service.computeHash('en', [fullRecordA]);
    const hashB = await service.computeHash('en', [fullRecordB]);
    expect(hashA).toBe(hashB);

    // Must NOT perform Unicode NFC/NFD normalization
    const nfcHash = await service.computeHash('fr', [
      {startMs: null, endMs: null, speaker: null, text: 'caf\u00e9'},
    ]);
    const nfdHash = await service.computeHash('fr', [
      {startMs: null, endMs: null, speaker: null, text: 'cafe\u0301'},
    ]);
    expect(nfcHash).not.toBe(nfdHash);
  });

  it('accepts MAX_SAFE_INTEGER timing bounds and rejects invalid segments, unsafe timestamps, or malformed BCP-47 tags with INVALID_HASH_INPUT', async () => {
    const service = new WebCryptoTranscriptContentHashService();

    const maxSafeHash = await service.computeHash('en', [
      {
        startMs: Number.MAX_SAFE_INTEGER - 1,
        endMs: Number.MAX_SAFE_INTEGER,
        speaker: null,
        text: 'Upper safe integer boundary',
      },
    ]);
    expect(maxSafeHash).toMatch(/^transcript-sha256-v1:[a-f0-9]{64}$/);

    const invalidCases: Array<() => Promise<string>> = [
      () => service.computeHash('en', []),
      () =>
        service.computeHash('en', [
          {startMs: null, endMs: null, speaker: null, text: '   \n\t '},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: null, endMs: null, speaker: null, text: 'Line 1\r\nLine 2'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: 100, endMs: null, speaker: null, text: 'Partial timing'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: null, endMs: 500, speaker: null, text: 'Partial timing'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: -1, endMs: 500, speaker: null, text: 'Negative start'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: 1.5, endMs: 500, speaker: null, text: 'Fractional start'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: 0, endMs: 500.25, speaker: null, text: 'Fractional end'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: Number.NaN, endMs: 500, speaker: null, text: 'NaN start'},
        ]),
      () =>
        service.computeHash('en', [
          {
            startMs: Number.MAX_SAFE_INTEGER,
            endMs: Number.MAX_SAFE_INTEGER + 1,
            speaker: null,
            text: 'Unsafe endMs',
          },
        ]),
      () =>
        service.computeHash('en', [
          {startMs: 500, endMs: 500, speaker: null, text: 'Zero duration'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: 900, endMs: 500, speaker: null, text: 'Inverted range'},
        ]),
      () =>
        service.computeHash('en', [
          {startMs: null, endMs: null, speaker: '   ', text: 'Blank speaker'},
        ]),
      () =>
        service.computeHash('   ', [
          {startMs: null, endMs: null, speaker: null, text: 'Hi'},
        ]),
      () =>
        service.computeHash('not_a_valid_bcp47_tag!', [
          {startMs: null, endMs: null, speaker: null, text: 'Hi'},
        ]),
      () =>
        service.computeHash('en--us', [
          {startMs: null, endMs: null, speaker: null, text: 'Hi'},
        ]),
      () =>
        service.computeHash('en_US', [
          {startMs: null, endMs: null, speaker: null, text: 'Hi'},
        ]),
    ];

    for (const invoke of invalidCases) {
      await expect(invoke()).rejects.toSatisfy((error: unknown) => {
        return (
          error instanceof TranscriptContentHashError &&
          !(error instanceof TranscriptParseError) &&
          error.code === 'INVALID_HASH_INPUT'
        );
      });
    }
  });

  it('throws independent TranscriptContentHashError(CRYPTO_UNAVAILABLE) when SubtleCrypto is absent or throws', async () => {
    const nullCryptoService = new WebCryptoTranscriptContentHashService({
      subtleCrypto: null,
    });
    const failingCryptoService = new WebCryptoTranscriptContentHashService({
      subtleCrypto: {
        digest: async () => {
          throw new Error('Hardware crypto locked');
        },
      } as unknown as SubtleCrypto,
    });

    const sample: TranscriptHashSegmentInput[] = [
      {startMs: null, endMs: null, speaker: null, text: 'Test line'},
    ];

    await expect(nullCryptoService.computeHash('en', sample)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof TranscriptContentHashError &&
        !(error instanceof TranscriptParseError) &&
        error.code === 'CRYPTO_UNAVAILABLE',
    );

    await expect(
      failingCryptoService.computeHash('en', sample),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof TranscriptContentHashError &&
        !(error instanceof TranscriptParseError) &&
        error.code === 'CRYPTO_UNAVAILABLE',
    );
  });
});
