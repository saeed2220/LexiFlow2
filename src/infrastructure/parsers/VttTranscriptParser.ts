import {
  MAX_TRANSCRIPT_SEGMENT_CHARS,
  MAX_TRANSCRIPT_SEGMENTS,
  TranscriptParseError,
  type ParsedTranscriptSegmentDraft,
  type TranscriptParseWarning,
} from '../../application/services/ITranscriptParserService';
import {normalizeCuePayload} from './cueTextNormalizer';
import {parseVttTimingLine} from './timestampParser';

export interface VttParseOutput {
  readonly segments: readonly ParsedTranscriptSegmentDraft[];
  readonly warnings: readonly TranscriptParseWarning[];
}

interface LineBlock {
  readonly startLineNumber: number;
  readonly lines: readonly string[];
}

const VALID_VTT_HEADER_LINE_REGEX = /^WEBVTT(?:$|[ \t])/;
const VTT_METADATA_BLOCK_PREFIX_REGEX = /^(?:NOTE|STYLE|REGION)(?:$|[ \t])/;

function splitIntoBlocks(normalizedText: string): LineBlock[] {
  const allLines = normalizedText.split('\n');
  const blocks: LineBlock[] = [];
  let currentLines: string[] = [];
  let currentStartLine = 1;

  for (let i = 0; i < allLines.length; i += 1) {
    const line = allLines[i];
    if (line.trim().length === 0) {
      if (currentLines.length > 0) {
        blocks.push({
          startLineNumber: currentStartLine,
          lines: currentLines,
        });
        currentLines = [];
      }
      continue;
    }

    if (currentLines.length === 0) {
      currentStartLine = i + 1;
    }
    currentLines.push(line);
  }

  if (currentLines.length > 0) {
    blocks.push({
      startLineNumber: currentStartLine,
      lines: currentLines,
    });
  }

  return blocks;
}

/**
 * Linear WebVTT parser enforcing W3C WEBVTT header, nondecreasing cue startMs,
 * strictly positive duration (`endMs > startMs`), overlap preservation, and
 * contiguous 0..N-1 segmentIndex values.
 */
export function parseVttTranscript(normalizedText: string): VttParseOutput {
  const firstNewline = normalizedText.indexOf('\n');
  const firstLine =
    firstNewline === -1 ? normalizedText : normalizedText.slice(0, firstNewline);

  if (!VALID_VTT_HEADER_LINE_REGEX.test(firstLine)) {
    throw new TranscriptParseError(
      'INVALID_VTT_HEADER',
      'WebVTT input must begin with a valid "WEBVTT" header on line 1.',
      'فایل WebVTT باید در خط اول با سرصفحه معتبر WEBVTT شروع شود.',
      {lineNumber: 1},
    );
  }

  const blocks = splitIntoBlocks(normalizedText);
  if (blocks.length === 0) {
    throw new TranscriptParseError(
      'EMPTY_TRANSCRIPT',
      'WebVTT transcript contains no cues.',
      'فایل WebVTT هیچ زیرنویسی ندارد.',
    );
  }

  // Block 0 must be the WEBVTT header block (optionally containing header metadata without `-->`).
  const headerBlock = blocks[0];
  if (headerBlock.startLineNumber !== 1) {
    throw new TranscriptParseError(
      'INVALID_VTT_HEADER',
      'WebVTT header must start on line 1.',
      'سرصفحه WEBVTT باید در خط اول قرار داشته باشد.',
      {lineNumber: 1},
    );
  }
  for (let i = 1; i < headerBlock.lines.length; i += 1) {
    if (headerBlock.lines[i].includes('-->')) {
      throw new TranscriptParseError(
        'INVALID_VTT_HEADER',
        'WebVTT header block must be separated from cues by a blank line.',
        'سرصفحه WEBVTT باید با یک خط خالی از زیرنویس‌ها جدا شود.',
        {lineNumber: headerBlock.startLineNumber + i},
      );
    }
  }

  const segments: ParsedTranscriptSegmentDraft[] = [];
  const warnings: TranscriptParseWarning[] = [];
  let previousStartMs: number | null = null;
  let cueOrdinal = 0;

  for (let blockIdx = 1; blockIdx < blocks.length; blockIdx += 1) {
    const block = blocks[blockIdx];
    const leadLine = block.lines[0];

    if (VTT_METADATA_BLOCK_PREFIX_REGEX.test(leadLine)) {
      warnings.push({
        code: 'VTT_METADATA_BLOCK_IGNORED',
        lineNumber: block.startLineNumber,
        cueOrdinal: null,
        message: `Ignored WebVTT ${leadLine.split(/[ \t]/, 1)[0]} metadata block at line ${block.startLineNumber}.`,
      });
      continue;
    }

    cueOrdinal += 1;
    let timingLineIndex = -1;

    if (block.lines[0].includes('-->')) {
      timingLineIndex = 0;
    } else if (block.lines.length >= 2 && block.lines[1].includes('-->')) {
      // Optional WebVTT cue identifier precedes the timing line.
      timingLineIndex = 1;
    }

    if (timingLineIndex === -1) {
      throw new TranscriptParseError(
        'INVALID_TIMESTAMP_SYNTAX',
        `WebVTT cue ${cueOrdinal} at line ${block.startLineNumber} is missing a timing line.`,
        `خط زمان‌بندی معتبر در زیرنویس WebVTT شماره ${cueOrdinal} (خط ${block.startLineNumber}) یافت نشد.`,
        {lineNumber: block.startLineNumber, cueOrdinal},
      );
    }

    const timingLineNumber = block.startLineNumber + timingLineIndex;
    const timing = parseVttTimingLine(
      block.lines[timingLineIndex],
      timingLineNumber,
      cueOrdinal,
    );

    if (previousStartMs !== null && timing.startMs < previousStartMs) {
      throw new TranscriptParseError(
        'NON_MONOTONIC_VTT_TIMESTAMP',
        `WebVTT cue ${cueOrdinal} at line ${timingLineNumber} has non-monotonic startMs (${timing.startMs} < ${previousStartMs}).`,
        `زمان شروع زیرنویس WebVTT شماره ${cueOrdinal} (خط ${timingLineNumber}) نمی‌تواند از زیرنویس قبلی کوچک‌تر باشد.`,
        {lineNumber: timingLineNumber, cueOrdinal},
      );
    }
    previousStartMs = timing.startMs;

    const payloadLines = block.lines.slice(timingLineIndex + 1);
    const payloadLineNumber = timingLineNumber + 1;
    const normalized = normalizeCuePayload(
      payloadLines,
      'vtt',
      payloadLineNumber,
      cueOrdinal,
    );

    for (const w of normalized.warnings) {
      warnings.push(w);
    }

    if (normalized.isEmpty) {
      warnings.push({
        code: 'EMPTY_CUE_SKIPPED',
        lineNumber: timingLineNumber,
        cueOrdinal,
        message: `Skipped empty WebVTT cue ${cueOrdinal} at line ${timingLineNumber}.`,
      });
      continue;
    }

    if (normalized.text.length > MAX_TRANSCRIPT_SEGMENT_CHARS) {
      throw new TranscriptParseError(
        'SEGMENT_TEXT_TOO_LARGE',
        `WebVTT cue ${cueOrdinal} at line ${payloadLineNumber} exceeds ${MAX_TRANSCRIPT_SEGMENT_CHARS} UTF-16 code units.`,
        `متن زیرنویس WebVTT شماره ${cueOrdinal} بیش از سقف ${MAX_TRANSCRIPT_SEGMENT_CHARS} کاراکتر است.`,
        {lineNumber: payloadLineNumber, cueOrdinal},
      );
    }

    if (segments.length >= MAX_TRANSCRIPT_SEGMENTS) {
      throw new TranscriptParseError(
        'SEGMENT_LIMIT_EXCEEDED',
        `Transcript exceeds maximum limit of ${MAX_TRANSCRIPT_SEGMENTS} segments.`,
        `تعداد بخش‌های رونوشت بیش از سقف مجاز ${MAX_TRANSCRIPT_SEGMENTS} بخش است.`,
        {lineNumber: timingLineNumber, cueOrdinal},
      );
    }

    segments.push({
      segmentIndex: segments.length,
      startMs: timing.startMs,
      endMs: timing.endMs,
      speaker: normalized.speaker,
      text: normalized.text,
    });
  }

  if (segments.length === 0) {
    throw new TranscriptParseError(
      'EMPTY_TRANSCRIPT',
      'WebVTT transcript produced zero non-empty cues.',
      'فایل WebVTT پس از حذف موارد خالی هیچ زیرنویس معتبری ندارد.',
    );
  }

  return {segments, warnings};
}
