import {
  MAX_TRANSCRIPT_SEGMENT_CHARS,
  MAX_TRANSCRIPT_SEGMENTS,
  TranscriptParseError,
  type ParsedTranscriptSegmentDraft,
  type TranscriptParseWarning,
} from '../../application/services/ITranscriptParserService';

export interface PlainTextParseOutput {
  readonly segments: readonly ParsedTranscriptSegmentDraft[];
  readonly warnings: readonly TranscriptParseWarning[];
}

interface ParagraphSpan {
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
}

const SENTENCE_BOUNDARY_REGEX = /[.!?]+["'”’)\]]*([ \t]+)/g;

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function adjustDownForSurrogatePair(
  text: string,
  minOffset: number,
  candidateOffset: number,
): number {
  if (
    candidateOffset > minOffset &&
    candidateOffset < text.length &&
    isHighSurrogate(text.charCodeAt(candidateOffset - 1)) &&
    isLowSurrogate(text.charCodeAt(candidateOffset))
  ) {
    return candidateOffset - 1;
  }
  return candidateOffset;
}

function isBlankLineSlice(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    const ch = text[i];
    if (ch !== ' ' && ch !== '\t') {
      return false;
    }
  }
  return true;
}

/**
 * Extracts paragraph spans delimited by blank lines (`\n[ \t]*\n`) without
 * trimming away non-blank lines' internal or edge characters.
 */
function extractParagraphSpans(text: string): ParagraphSpan[] {
  const spans: ParagraphSpan[] = [];
  let paragraphStart: number | null = null;
  let paragraphStartLine = 1;
  let lastNonBlankLineEnd = 0;

  let cursor = 0;
  let lineNumber = 1;

  while (cursor <= text.length) {
    const nextNl = text.indexOf('\n', cursor);
    const lineEnd = nextNl === -1 ? text.length : nextNl;
    const isBlank = isBlankLineSlice(text, cursor, lineEnd);

    if (isBlank) {
      if (paragraphStart !== null) {
        spans.push({
          start: paragraphStart,
          end: lastNonBlankLineEnd,
          startLine: paragraphStartLine,
        });
        paragraphStart = null;
      }
    } else {
      if (paragraphStart === null) {
        paragraphStart = cursor;
        paragraphStartLine = lineNumber;
      }
      lastNonBlankLineEnd = lineEnd;
    }

    if (nextNl === -1) {
      break;
    }
    cursor = nextNl + 1;
    lineNumber += 1;
  }

  if (paragraphStart !== null) {
    spans.push({
      start: paragraphStart,
      end: lastNonBlankLineEnd,
      startLine: paragraphStartLine,
    });
  }

  return spans;
}

function findLastHorizontalWhitespaceRunEnd(
  text: string,
  start: number,
  maxEnd: number,
): number {
  let end = start;
  while (end < maxEnd && (text[end] === ' ' || text[end] === '\t')) {
    end += 1;
  }
  return end;
}

function hasNonWhitespace(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    const ch = text[i];
    if (ch !== ' ' && ch !== '\t' && ch !== '\n') {
      return true;
    }
  }
  return false;
}

function buildFullCoverageParagraphSpans(
  text: string,
  contentSpans: readonly ParagraphSpan[],
): ParagraphSpan[] {
  if (contentSpans.length === 0) {
    return [];
  }

  const starts: number[] = new Array<number>(contentSpans.length);
  const ends: number[] = new Array<number>(contentSpans.length);

  starts[0] = 0;
  for (let i = 0; i < contentSpans.length - 1; i += 1) {
    const curr = contentSpans[i];
    const next = contentSpans[i + 1];
    const defaultWithTrailingGapLen = next.start - starts[i];
    const currWithoutTrailingGapLen = curr.end - starts[i];

    // Attach inter-paragraph blank lines to the trailing end of paragraph `i` by default;
    // if doing so would push an otherwise single-segment paragraph over the segment limit
    // while paragraph `i+1` can accommodate the separator, shift the gap to paragraph `i+1`.
    if (
      defaultWithTrailingGapLen > MAX_TRANSCRIPT_SEGMENT_CHARS &&
      currWithoutTrailingGapLen <= MAX_TRANSCRIPT_SEGMENT_CHARS &&
      next.end - curr.end <= MAX_TRANSCRIPT_SEGMENT_CHARS
    ) {
      ends[i] = curr.end;
      starts[i + 1] = curr.end;
    } else {
      ends[i] = next.start;
      starts[i + 1] = next.start;
    }
  }
  ends[contentSpans.length - 1] = text.length;

  return contentSpans.map((span, idx) => ({
    start: starts[idx],
    end: ends[idx],
    startLine: span.startLine,
  }));
}

function splitParagraphLossless(
  text: string,
  span: ParagraphSpan,
): {readonly chunks: readonly string[]; readonly wasSplit: boolean} {
  if (span.end - span.start <= MAX_TRANSCRIPT_SEGMENT_CHARS) {
    return {
      chunks: [text.slice(span.start, span.end)],
      wasSplit: false,
    };
  }

  const chunks: string[] = [];
  let pos = span.start;

  while (span.end - pos > MAX_TRANSCRIPT_SEGMENT_CHARS) {
    const rawLimit = pos + MAX_TRANSCRIPT_SEGMENT_CHARS;
    const limit = adjustDownForSurrogatePair(text, pos, rawLimit);

    let splitEnd = -1;

    // Tier 1: Prefer splitting immediately AFTER a newline (`\n`) so the separator
    // stays at the end of the preceding segment within `limit`.
    for (let i = limit - 1; i > pos; i -= 1) {
      if (
        text[i] === '\n' &&
        hasNonWhitespace(text, pos, i) &&
        hasNonWhitespace(text, i + 1, span.end)
      ) {
        splitEnd = i + 1;
        break;
      }
    }

    // Tier 2: Prefer splitting immediately AFTER sentence punctuation + horizontal whitespace
    // (`[.!?]+["'”’)\]]*[ \t]+`) provided the full separator stays within `limit`.
    if (splitEnd === -1) {
      const windowSlice = text.slice(pos, limit);
      SENTENCE_BOUNDARY_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = SENTENCE_BOUNDARY_REGEX.exec(windowSlice)) !== null) {
        const punctEnd =
          pos + match.index + match[0].length - match[1].length;
        const fullWsEnd = findLastHorizontalWhitespaceRunEnd(
          text,
          punctEnd,
          span.end,
        );
        if (
          fullWsEnd <= limit &&
          hasNonWhitespace(text, pos, punctEnd) &&
          hasNonWhitespace(text, fullWsEnd, span.end)
        ) {
          splitEnd = fullWsEnd;
        }
      }
    }

    // Tier 3: Fall back to horizontal whitespace (`[ \t]+`) keeping the full separator
    // attached to the end of the preceding segment within `limit`.
    if (splitEnd === -1) {
      for (let i = limit - 1; i > pos; i -= 1) {
        const ch = text[i];
        if (ch === ' ' || ch === '\t') {
          let wsStart = i;
          while (
            wsStart > pos &&
            (text[wsStart - 1] === ' ' || text[wsStart - 1] === '\t')
          ) {
            wsStart -= 1;
          }
          const wsEnd = findLastHorizontalWhitespaceRunEnd(
            text,
            i + 1,
            span.end,
          );
          if (
            wsEnd <= limit &&
            wsStart > pos &&
            hasNonWhitespace(text, pos, wsStart) &&
            hasNonWhitespace(text, wsEnd, span.end)
          ) {
            splitEnd = wsEnd;
            break;
          }
          i = wsStart;
        }
      }
    }

    // Exact-limit separator fallback: if an intact <= 10,000-char leading token terminates
    // right at or inside a whitespace boundary straddling `limit`, split at `limit` so the
    // separator (or remaining portion) starts the next segment without splitting a token.
    if (splitEnd === -1 && limit > pos && limit < span.end) {
      const prevChar = text[limit - 1];
      const nextChar = text[limit];
      const touchesWhitespaceBoundary =
        prevChar === ' ' ||
        prevChar === '\t' ||
        prevChar === '\n' ||
        nextChar === ' ' ||
        nextChar === '\t' ||
        nextChar === '\n';
      if (
        touchesWhitespaceBoundary &&
        hasNonWhitespace(text, pos, limit) &&
        hasNonWhitespace(text, limit, span.end)
      ) {
        splitEnd = limit;
      }
    }

    // Tier 4: Unbroken token or trailing unsplit whitespace run exceeds limit -> hard reject.
    if (splitEnd === -1 || splitEnd <= pos) {
      throw new TranscriptParseError(
        'SEGMENT_TEXT_TOO_LARGE',
        `Plain-text paragraph starting at line ${span.startLine} contains an unbroken token exceeding ${MAX_TRANSCRIPT_SEGMENT_CHARS} UTF-16 code units.`,
        `یکی از کلمات یا بخش‌های غیرقابل‌شکستن متن از سقف ${MAX_TRANSCRIPT_SEGMENT_CHARS} کاراکتر بیشتر است.`,
        {lineNumber: span.startLine},
      );
    }

    chunks.push(text.slice(pos, splitEnd));
    pos = splitEnd;
  }

  if (pos < span.end && hasNonWhitespace(text, pos, span.end)) {
    chunks.push(text.slice(pos, span.end));
  }

  return {
    chunks,
    wasSplit: chunks.length > 1,
  };
}

/**
 * Deterministic, genuinely lossless plain-text parser.
 * After input-stage BOM stripping and `\r\n`/`\r` -> `\n` normalization, every
 * character (spaces, tabs, punctuation, newlines, and blank-line separators)
 * is preserved verbatim across the resulting segments such that
 * `segments.map(s => s.text).join('') === normalizedText`.
 */
export function parsePlainTextTranscript(
  normalizedText: string,
): PlainTextParseOutput {
  const contentSpans = extractParagraphSpans(normalizedText);
  if (contentSpans.length === 0) {
    throw new TranscriptParseError(
      'EMPTY_TRANSCRIPT',
      'Plain-text transcript contains no non-whitespace paragraphs.',
      'متن رونوشت هیچ محتوای متنی معتبری ندارد.',
    );
  }

  const fullSpans = buildFullCoverageParagraphSpans(normalizedText, contentSpans);
  const segments: ParsedTranscriptSegmentDraft[] = [];
  const warnings: TranscriptParseWarning[] = [];

  for (const span of fullSpans) {
    const splitResult = splitParagraphLossless(normalizedText, span);
    if (splitResult.wasSplit) {
      warnings.push({
        code: 'PLAIN_OVERSIZED_PARAGRAPH_SPLIT',
        lineNumber: span.startLine,
        cueOrdinal: null,
        message: `Split oversized paragraph at line ${span.startLine} into ${splitResult.chunks.length} lossless segments within ${MAX_TRANSCRIPT_SEGMENT_CHARS} UTF-16 code units.`,
      });
    }

    for (const chunk of splitResult.chunks) {
      if (segments.length >= MAX_TRANSCRIPT_SEGMENTS) {
        throw new TranscriptParseError(
          'SEGMENT_LIMIT_EXCEEDED',
          `Transcript exceeds maximum limit of ${MAX_TRANSCRIPT_SEGMENTS} segments.`,
          `تعداد بخش‌های رونوشت بیش از سقف مجاز ${MAX_TRANSCRIPT_SEGMENTS} بخش است.`,
          {lineNumber: span.startLine},
        );
      }

      segments.push({
        segmentIndex: segments.length,
        startMs: null,
        endMs: null,
        speaker: null,
        text: chunk,
      });
    }
  }

  if (segments.length === 0) {
    throw new TranscriptParseError(
      'EMPTY_TRANSCRIPT',
      'Plain-text transcript produced zero segments.',
      'متن رونوشت هیچ بخش معتبری تولید نکرد.',
    );
  }

  return {segments, warnings};
}
