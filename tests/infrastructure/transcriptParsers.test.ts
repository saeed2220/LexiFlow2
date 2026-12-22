import {describe, expect, it} from 'vitest';
import {
  MAX_TRANSCRIPT_INPUT_BYTES,
  MAX_TRANSCRIPT_INPUT_CHARS,
  MAX_TRANSCRIPT_SEGMENT_CHARS,
  MAX_TRANSCRIPT_SEGMENTS,
  TranscriptContentHashError,
  TranscriptParseError,
} from '../../src/application';
import {validateSegmentBackedOccurrenceSpan} from '../../src/domain';
import {CompositeTranscriptParserService} from '../../src/infrastructure/parsers/CompositeTranscriptParserService';
import {WebCryptoTranscriptContentHashService} from '../../src/infrastructure/parsers/WebCryptoTranscriptContentHashService';

function createParser(subtleCrypto?: SubtleCrypto | null) {
  const hashService = new WebCryptoTranscriptContentHashService(
    subtleCrypto !== undefined ? {subtleCrypto} : {},
  );
  return new CompositeTranscriptParserService(hashService);
}

function encodeUtf16Le(text: string, includeBom: boolean): Uint8Array {
  const offset = includeBom ? 2 : 0;
  const out = new Uint8Array(offset + text.length * 2);
  if (includeBom) {
    out[0] = 0xff;
    out[1] = 0xfe;
  }
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[offset + i * 2] = code & 0xff;
    out[offset + i * 2 + 1] = code >> 8;
  }
  return out;
}

function encodeUtf16Be(text: string, includeBom: boolean): Uint8Array {
  const offset = includeBom ? 2 : 0;
  const out = new Uint8Array(offset + text.length * 2);
  if (includeBom) {
    out[0] = 0xfe;
    out[1] = 0xff;
  }
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[offset + i * 2] = code >> 8;
    out[offset + i * 2 + 1] = code & 0xff;
  }
  return out;
}

describe('Stage 3.3A.2: CompositeTranscriptParserService & Parsers', () => {
  it('enforces explicit format hint validation, FORMAT_MISMATCH, malformed VTT rejection, and safe plain-text disambiguation', async () => {
    const parser = createParser();

    const sampleVtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello VTT\n';
    const sampleSrt = '1\n00:00:01,000 --> 00:00:02,000\nHello SRT\n';

    await expect(
      parser.parse({kind: 'text', text: sampleVtt, format: 'srt'}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError && err.code === 'FORMAT_MISMATCH',
    );

    await expect(
      parser.parse({kind: 'text', text: sampleSrt, format: 'vtt'}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError && err.code === 'FORMAT_MISMATCH',
    );

    await expect(
      parser.parse({kind: 'text', text: sampleVtt, format: 'plain'}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError && err.code === 'FORMAT_MISMATCH',
    );

    await expect(
      parser.parse({kind: 'text', text: sampleSrt, format: 'txt'}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError && err.code === 'FORMAT_MISMATCH',
    );

    // Valid plain & txt hints preserve detectedFormat
    const txtRes = await parser.parse({
      kind: 'text',
      text: 'Simple English notes.',
      format: 'txt',
      language: 'en',
    });
    expect(txtRes.detectedFormat).toBe('txt');

    // Malformed VTT headers / headerless VTT timing lines
    const malformedVtts = [
      'WEBVTT2\n\n00:00:01.000 --> 00:00:02.000\nHi',
      'webvtt\n\n00:00:01.000 --> 00:00:02.000\nHi',
      '00:00:01.000 --> 00:00:02.000\nHeaderless VTT cue',
      'WEBVTT\n00:00:01.000 --> 00:00:02.000\nMissing blank line after header',
    ];
    for (const badVtt of malformedVtts) {
      await expect(
        parser.parse({kind: 'text', text: badVtt}),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof TranscriptParseError &&
          err.code === 'INVALID_VTT_HEADER',
      );
    }

    // Ambiguous plain text MUST auto-detect as plain
    const chapterText = await parser.parse({
      kind: 'text',
      text: '1\nChapter One\nHello world.',
    });
    expect(chapterText.detectedFormat).toBe('plain');
    expect(chapterText.segments).toHaveLength(1);

    const arrowText = await parser.parse({
      kind: 'text',
      text: 'A --> B\nNext line',
    });
    expect(arrowText.detectedFormat).toBe('plain');
    expect(arrowText.segments[0]?.text).toBe('A --> B\nNext line');
  });

  it('decodes UTF-8/UTF-16 BOM inputs cleanly without duplicate BOM_STRIPPED warnings and rejects invalid encodings/binary bytes', async () => {
    const parser = createParser();
    const srtBody = '1\r\n00:00:01,000 --> 00:00:02,500\r\nHello Café!\r\n';
    const utf8Encoder = new TextEncoder();

    const noBomRes = await parser.parse({
      kind: 'bytes',
      bytes: utf8Encoder.encode(srtBody),
      language: 'en',
    });
    const utf8BomBytes = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...utf8Encoder.encode(srtBody),
    ]);
    const utf8BomRes = await parser.parse({
      kind: 'bytes',
      bytes: utf8BomBytes,
      language: 'en',
    });
    const utf16LeRes = await parser.parse({
      kind: 'bytes',
      bytes: encodeUtf16Le(srtBody, true),
      language: 'en',
    });
    const utf16BeRes = await parser.parse({
      kind: 'bytes',
      bytes: encodeUtf16Be(srtBody, true),
      language: 'en',
    });

    expect(utf8BomRes.segments).toEqual(noBomRes.segments);
    expect(utf16LeRes.segments).toEqual(noBomRes.segments);
    expect(utf16BeRes.segments).toEqual(noBomRes.segments);
    expect(utf8BomRes.contentHash).toBe(noBomRes.contentHash);
    expect(utf16LeRes.contentHash).toBe(noBomRes.contentHash);
    expect(utf16BeRes.contentHash).toBe(noBomRes.contentHash);

    expect(utf8BomRes.warnings.filter((w) => w.code === 'BOM_STRIPPED')).toHaveLength(1);
    expect(utf16LeRes.warnings.map((w) => w.code)).toEqual([
      'BOM_STRIPPED',
      'UTF16_DECODED',
    ]);
    expect(utf16BeRes.warnings.map((w) => w.code)).toEqual([
      'BOM_STRIPPED',
      'UTF16_DECODED',
    ]);

    // Pre-decoded string input with U+FEFF & double-BOM bytes emit BOM_STRIPPED at most once
    const stringBomRes = await parser.parse({
      kind: 'text',
      text: `\uFEFF${srtBody}`,
      language: 'en',
    });
    expect(stringBomRes.warnings.filter((w) => w.code === 'BOM_STRIPPED')).toHaveLength(1);
    expect(stringBomRes.contentHash).toBe(noBomRes.contentHash);

    const doubleBomUtf8 = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      0xef,
      0xbb,
      0xbf,
      ...utf8Encoder.encode('Hello'),
    ]);
    const doubleBomRes = await parser.parse({
      kind: 'bytes',
      bytes: doubleBomUtf8,
    });
    expect(doubleBomRes.warnings.filter((w) => w.code === 'BOM_STRIPPED')).toHaveLength(1);
    expect(doubleBomRes.segments[0]?.text).toBe('Hello');

    // UTF-32 BE & LE rejection
    await expect(
      parser.parse({
        kind: 'bytes',
        bytes: new Uint8Array([0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x41]),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'UNSUPPORTED_TEXT_ENCODING',
    );
    await expect(
      parser.parse({
        kind: 'bytes',
        bytes: new Uint8Array([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'UNSUPPORTED_TEXT_ENCODING',
    );

    // Invalid UTF-8 & odd UTF-16 byte lengths
    await expect(
      parser.parse({
        kind: 'bytes',
        bytes: new Uint8Array([0xff, 0x80, 0x80]),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'INVALID_TEXT_ENCODING',
    );
    await expect(
      parser.parse({
        kind: 'bytes',
        bytes: new Uint8Array([0xff, 0xfe, 0x41]),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'INVALID_TEXT_ENCODING',
    );

    // Binary NUL byte detection
    await expect(
      parser.parse({kind: 'bytes', bytes: new Uint8Array([0x41, 0x00, 0x42])}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'BINARY_INPUT_DETECTED',
    );
    await expect(
      parser.parse({kind: 'text', text: 'abc\u0000def'}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'BINARY_INPUT_DETECTED',
    );
  });

  it('enforces input byte, char, segment count, and per-segment size limits', async () => {
    const parser = createParser();

    const oversizedBytes = new Uint8Array(MAX_TRANSCRIPT_INPUT_BYTES + 1);
    oversizedBytes.fill(0x61);
    await expect(
      parser.parse({kind: 'bytes', bytes: oversizedBytes}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError && err.code === 'INPUT_TOO_LARGE',
    );

    await expect(
      parser.parse({
        kind: 'text',
        text: 'a'.repeat(MAX_TRANSCRIPT_INPUT_CHARS + 1),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError && err.code === 'INPUT_TOO_LARGE',
    );

    // > MAX_TRANSCRIPT_SEGMENTS plain paragraphs
    const tooManyParagraphs = Array.from(
      {length: MAX_TRANSCRIPT_SEGMENTS + 1},
      (_, i) => `P${i}`,
    ).join('\n\n');
    await expect(
      parser.parse({kind: 'text', text: tooManyParagraphs}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'SEGMENT_LIMIT_EXCEEDED',
    );

    // Unbroken > MAX_TRANSCRIPT_SEGMENT_CHARS token in plain text
    await expect(
      parser.parse({
        kind: 'text',
        text: 'x'.repeat(MAX_TRANSCRIPT_SEGMENT_CHARS + 1),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'SEGMENT_TEXT_TOO_LARGE',
    );

    // > MAX_TRANSCRIPT_SEGMENT_CHARS SRT cue payload
    const oversizedSrtCue = `1\n00:00:01,000 --> 00:00:05,000\n${'word '.repeat(2100)}`;
    await expect(
      parser.parse({kind: 'text', text: oversizedSrtCue}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'SEGMENT_TEXT_TOO_LARGE',
    );
  });

  it('validates timestamps strictly, preserves SRT out-of-order/overlap cues with warnings, and enforces VTT monotonicity', async () => {
    const parser = createParser();

    // Invalid timestamp syntax & zero/inverted ranges
    await expect(
      parser.parse({
        kind: 'text',
        text: '1\n00:60:01,000 --> 00:60:02,000\nInvalid minute',
        format: 'srt',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'INVALID_TIMESTAMP_SYNTAX',
    );

    await expect(
      parser.parse({
        kind: 'text',
        text: '1\n00:00:02,000 --> 00:00:02,000\nZero duration',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'INVALID_TIMESTAMP_RANGE',
    );

    await expect(
      parser.parse({
        kind: 'text',
        text: 'WEBVTT\n\n00:05.000 --> 00:03.000\nInverted range',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'INVALID_TIMESTAMP_RANGE',
    );

    // VTT strictly rejects non-monotonic cue start times
    await expect(
      parser.parse({
        kind: 'text',
        text: [
          'WEBVTT',
          '',
          '00:05.000 --> 00:07.000',
          'First',
          '',
          '00:04.000 --> 00:06.000',
          'Out of order',
        ].join('\n'),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError &&
        err.code === 'NON_MONOTONIC_VTT_TIMESTAMP',
    );

    // VTT permits overlapping cues & skips NOTE/STYLE/REGION blocks + empty cues
    const vttOverlapping = await parser.parse({
      kind: 'text',
      text: [
        'WEBVTT - Demo Header',
        '',
        'NOTE comment block',
        'ignored line',
        '',
        'STYLE',
        '::cue { color: white; }',
        '',
        'REGION',
        'id:top',
        '',
        'cue-1',
        '00:01.000 --> 00:05.000 align:start',
        'First overlap',
        '',
        '00:01.000 --> 00:03.000',
        '   ',
        '',
        '00:02.500 --> 00:04.000',
        'Second overlap',
      ].join('\n'),
    });
    expect(vttOverlapping.detectedFormat).toBe('vtt');
    expect(vttOverlapping.segments).toEqual([
      {
        segmentIndex: 0,
        startMs: 1000,
        endMs: 5000,
        speaker: null,
        text: 'First overlap',
      },
      {
        segmentIndex: 1,
        startMs: 2500,
        endMs: 4000,
        speaker: null,
        text: 'Second overlap',
      },
    ]);
    expect(vttOverlapping.warnings.map((w) => w.code)).toEqual([
      'VTT_METADATA_BLOCK_IGNORED',
      'VTT_METADATA_BLOCK_IGNORED',
      'VTT_METADATA_BLOCK_IGNORED',
      'EMPTY_CUE_SKIPPED',
    ]);

    // SRT preserves out-of-order source order and overlaps, emits warning, reindexes contiguously after empty cue
    const srtNonMonotonic = await parser.parse({
      kind: 'text',
      text: [
        '1',
        '00:00:10,000 --> 00:00:15,000',
        'Later start',
        '',
        '2',
        '00:00:11,000 --> 00:00:12,000',
        '<i>  </i>',
        '',
        '3',
        '00:00:05,000 --> 00:00:12,000',
        'Earlier start overlapping',
      ].join('\n'),
    });
    expect(srtNonMonotonic.segments).toEqual([
      {
        segmentIndex: 0,
        startMs: 10000,
        endMs: 15000,
        speaker: null,
        text: 'Later start',
      },
      {
        segmentIndex: 1,
        startMs: 5000,
        endMs: 12000,
        speaker: null,
        text: 'Earlier start overlapping',
      },
    ]);
    expect(srtNonMonotonic.warnings.map((w) => w.code)).toContain(
      'NON_MONOTONIC_SRT_TIMESTAMP',
    );
    expect(srtNonMonotonic.warnings.map((w) => w.code)).toContain(
      'EMPTY_CUE_SKIPPED',
    );

    // All cues empty -> EMPTY_TRANSCRIPT
    await expect(
      parser.parse({
        kind: 'text',
        text: '1\n00:00:01,000 --> 00:00:02,000\n<b>   </b>',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptParseError && err.code === 'EMPTY_TRANSCRIPT',
    );
  });

  it('normalizes cue markup, ASS allowlist, inline VTT timestamps, single-pass entities, speakers, and preserves unknown tags safely', async () => {
    const parser = createParser();

    const srtMarkup = await parser.parse({
      kind: 'text',
      text: [
        '1',
        '00:00:01,000 --> 00:00:03,000',
        '{\\an8\\pos(10,20)}<i>&amp;lt;Hello&amp;gt;</i> {name} &apos;world&apos; &#x2014; &#65;',
        '',
        '2',
        '00:00:04,000 --> 00:00:06,000',
        '<script>alert(1)</script> {"a":1}',
      ].join('\n'),
    });

    expect(srtMarkup.segments[0]?.text).toBe(
      "&lt;Hello&gt; {name} 'world' — A",
    );
    expect(srtMarkup.segments[1]?.text).toBe('<script>alert(1)</script> {"a":1}');
    expect(srtMarkup.warnings.map((w) => w.code)).toEqual([
      'INLINE_MARKUP_STRIPPED',
      'UNRECOGNIZED_CUE_TAG_PRESERVED',
    ]);

    const vttVoice = await parser.parse({
      kind: 'text',
      text: [
        'WEBVTT',
        '',
        '00:00:01.000 --> 00:00:03.000',
        '<v Alice><i>Hello <00:00:01.500> world</i></v>',
        '',
        '00:00:04.000 --> 00:00:06.000',
        '<v Alice>Hi</v> <v Bob>Yo &lt;pal&gt;</v>',
        '',
        '00:00:07.000 --> 00:00:09.000',
        'Time <12:99.000> or 12:30:45 stays literal <00:00:08.000> end',
      ].join('\n'),
    });

    expect(vttVoice.segments[0]).toEqual({
      segmentIndex: 0,
      startMs: 1000,
      endMs: 3000,
      speaker: 'Alice',
      text: 'Hello world',
    });
    expect(vttVoice.segments[1]).toEqual({
      segmentIndex: 1,
      startMs: 4000,
      endMs: 6000,
      speaker: null,
      text: 'Alice: Hi\nBob: Yo <pal>',
    });
    expect(vttVoice.segments[2]?.text).toBe(
      'Time <12:99.000> or 12:30:45 stays literal end',
    );
    expect(vttVoice.warnings.map((w) => w.code)).toContain(
      'INLINE_MARKUP_STRIPPED',
    );
    expect(vttVoice.warnings.map((w) => w.code)).toContain(
      'INLINE_TIMESTAMP_STRIPPED',
    );
    expect(vttVoice.warnings.map((w) => w.code)).toContain(
      'MULTIPLE_SPEAKERS_IN_CUE_FLATTENED',
    );
  });

  it('performs genuinely lossless deterministic plain-text segmentation across all split tiers, blank-line separators, CRLF, and surrogate boundaries', async () => {
    const parser = createParser();

    // 1. Multiple paragraphs with leading/trailing blank lines and space-containing blank-line separators
    const multiParagraphSource =
      '\n\n  First line preserved.  \nSecond line.\n   \n\n   Third paragraph\twith tab.\n\n';
    const normalParsed = await parser.parse({
      kind: 'text',
      text: multiParagraphSource,
      language: 'en',
    });
    expect(normalParsed.segments.map((s) => s.text)).toEqual([
      '\n\n  First line preserved.  \nSecond line.\n   \n\n',
      '   Third paragraph\twith tab.\n\n',
    ]);
    expect(normalParsed.segments.map((s) => s.text).join('')).toBe(
      multiParagraphSource,
    );
    expect(normalParsed.warnings).toHaveLength(0);

    // 2. Tier 1 newline splits (> 10,000 UTF-16 code units, preserving every \n verbatim)
    const tier1Line = 'Line payload without terminal punctuation here\n';
    const tier1Source = `${tier1Line.repeat(240)}Final trailing line`;
    expect(tier1Source.length).toBeGreaterThan(MAX_TRANSCRIPT_SEGMENT_CHARS);
    const tier1Parsed = await parser.parse({
      kind: 'text',
      text: tier1Source,
      language: 'en',
    });
    expect(tier1Parsed.warnings.map((w) => w.code)).toEqual([
      'PLAIN_OVERSIZED_PARAGRAPH_SPLIT',
    ]);
    expect(tier1Parsed.segments.length).toBeGreaterThan(1);
    for (const seg of tier1Parsed.segments) {
      expect(seg.text.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_SEGMENT_CHARS);
    }
    expect(tier1Parsed.segments.map((s) => s.text).join('')).toBe(tier1Source);

    // 3. Tier 2 sentence-boundary splits with varied punctuation, multi-space/tab runs, and emoji surrogate pairs
    const sentenceWithVaryingWs =
      'Hello world 😀!  \tWait what?   Yes indeed. ';
    const tier2Source = sentenceWithVaryingWs.repeat(300);
    expect(tier2Source.length).toBeGreaterThan(MAX_TRANSCRIPT_SEGMENT_CHARS);

    const splitA = await parser.parse({
      kind: 'text',
      text: tier2Source,
      language: 'en',
    });
    const splitB = await parser.parse({
      kind: 'text',
      text: tier2Source,
      language: 'en',
    });
    expect(splitA).toEqual(splitB);
    expect(splitA.warnings.map((w) => w.code)).toEqual([
      'PLAIN_OVERSIZED_PARAGRAPH_SPLIT',
    ]);
    expect(splitA.segments.length).toBeGreaterThan(1);

    for (let i = 0; i < splitA.segments.length; i += 1) {
      const seg = splitA.segments[i];
      expect(seg.segmentIndex).toBe(i);
      expect(seg.text.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_SEGMENT_CHARS);
      const wordOffset = seg.text.indexOf('Hello');
      expect(wordOffset).toBeGreaterThanOrEqual(0);
      const spanCheck = validateSegmentBackedOccurrenceSpan(
        {
          workspaceId: 'ws-1',
          transcriptId: 'tr-1',
          transcriptSegmentId: `seg-${i}`,
          startOffset: wordOffset,
          endOffset: wordOffset + 5,
          contextSnippetEn: 'Hello',
        },
        {
          id: `seg-${i}`,
          workspaceId: 'ws-1',
          transcriptId: 'tr-1',
          text: seg.text,
        },
        true,
      );
      expect(spanCheck.ok).toBe(true);
    }
    expect(splitA.segments.map((s) => s.text).join('')).toBe(tier2Source);

    // 4. Tier 3 multiple spaces and tabs without sentence punctuation, plus separator straddling 10,000-unit boundary
    const wordWithMultiWs = 'wordone   \t  wordtwo\t\t';
    const tier3Source = `${wordWithMultiWs.repeat(500)}finalword`;
    expect(tier3Source.length).toBeGreaterThan(MAX_TRANSCRIPT_SEGMENT_CHARS);
    const tier3Parsed = await parser.parse({
      kind: 'text',
      text: tier3Source,
      language: 'en',
    });
    expect(tier3Parsed.warnings.map((w) => w.code)).toEqual([
      'PLAIN_OVERSIZED_PARAGRAPH_SPLIT',
    ]);
    for (const seg of tier3Parsed.segments) {
      expect(seg.text.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_SEGMENT_CHARS);
    }
    expect(tier3Parsed.segments.map((s) => s.text).join('')).toBe(tier3Source);

    // Straddling separator exceeding 10,000 limit selects earlier valid split boundary
    const straddlingSeparatorSource = `${'word '.repeat(1998)}alpha${' '.repeat(12)}beta`;
    const straddlingParsed = await parser.parse({
      kind: 'text',
      text: straddlingSeparatorSource,
      language: 'en',
    });
    expect(straddlingParsed.segments).toHaveLength(2);
    expect(straddlingParsed.segments[0]?.text.length).toBeLessThanOrEqual(
      MAX_TRANSCRIPT_SEGMENT_CHARS,
    );
    expect(straddlingParsed.segments[1]?.text).toBe(
      `alpha${' '.repeat(12)}beta`,
    );
    expect(straddlingParsed.segments.map((s) => s.text).join('')).toBe(
      straddlingSeparatorSource,
    );

    // Boundary check: separator starting at exact 10,000 limit keeps token intact
    const exactTokenPlusSep = `${'a'.repeat(MAX_TRANSCRIPT_SEGMENT_CHARS)}   next`;
    const exactTokenParsed = await parser.parse({
      kind: 'text',
      text: exactTokenPlusSep,
      language: 'en',
    });
    expect(exactTokenParsed.segments.map((s) => s.text)).toEqual([
      'a'.repeat(MAX_TRANSCRIPT_SEGMENT_CHARS),
      '   next',
    ]);
    expect(exactTokenParsed.segments.map((s) => s.text).join('')).toBe(
      exactTokenPlusSep,
    );

    // 5. Surrogate-pair boundary near index 10,000 (emoji straddling raw 10,000 offset)
    const emojiStraddleSource = `${'word '.repeat(1999)}end😀  ${'tail '.repeat(100)}`;
    const emojiStraddleParsed = await parser.parse({
      kind: 'text',
      text: emojiStraddleSource,
      language: 'en',
    });
    expect(emojiStraddleParsed.segments.map((s) => s.text).join('')).toBe(
      emojiStraddleSource,
    );
    for (const seg of emojiStraddleParsed.segments) {
      expect(seg.text.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_SEGMENT_CHARS);
      // Verify no unpaired high/low surrogates exist at boundaries
      expect(() => encodeURIComponent(seg.text)).not.toThrow();
    }

    // 6. CRLF input across mixed paragraphs + oversized splits after documented line-ending normalization
    const crlfSource =
      'Intro paragraph.\r\n\r\n' +
      'Line A\r\nLine B\r\n'.repeat(800) +
      '\r\n  \r\nFinal\tparagraph.\r\n';
    const expectedNormalized = crlfSource.replace(/\r\n?/g, '\n');
    const crlfParsed = await parser.parse({
      kind: 'text',
      text: crlfSource,
      language: 'en',
    });
    expect(crlfParsed.segments.map((s) => s.text).join('')).toBe(
      expectedNormalized,
    );

    // 7. Surrogate-pair boundary safety after VTT cue normalization + occurrence span check
    const emojiCue = await parser.parse({
      kind: 'text',
      text: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<b>😀 Hello</b>',
      language: 'en',
    });
    const normalizedEmojiText = emojiCue.segments[0]!.text;
    expect(normalizedEmojiText).toBe('😀 Hello');
    const badSurrogateOffset = validateSegmentBackedOccurrenceSpan(
      {
        workspaceId: 'ws-1',
        transcriptId: 'tr-1',
        transcriptSegmentId: 'seg-emoji',
        startOffset: 1, // mid-surrogate!
        endOffset: 8,
        contextSnippetEn: normalizedEmojiText.slice(1, 8),
      },
      {
        id: 'seg-emoji',
        workspaceId: 'ws-1',
        transcriptId: 'tr-1',
        text: normalizedEmojiText,
      },
      true,
    );
    expect(badSurrogateOffset.ok).toBe(false);
  });

  it('normalizes parser language independently (defaulting to und), rejects malformed BCP-47 tags, and propagates CRYPTO_UNAVAILABLE without wrapping in TranscriptParseError', async () => {
    const parser = createParser();

    const defaultLang = await parser.parse({kind: 'text', text: 'Sample text'});
    expect(defaultLang.language).toBe('und');

    const normalizedFa = await parser.parse({
      kind: 'text',
      text: 'متن فارسی نمونه',
      language: '  FA ',
    });
    expect(normalizedFa.language).toBe('fa');

    for (const malformedTag of ['bad language!', 'en--us', 'en_US']) {
      await expect(
        parser.parse({kind: 'text', text: 'Hello', language: malformedTag}),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof TranscriptParseError && err.code === 'INVALID_LANGUAGE',
      );
    }

    const noCryptoParser = createParser(null);
    await expect(
      noCryptoParser.parse({kind: 'text', text: 'Valid transcript'}),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TranscriptContentHashError &&
        !(err instanceof TranscriptParseError) &&
        err.code === 'CRYPTO_UNAVAILABLE',
    );
  });
});
