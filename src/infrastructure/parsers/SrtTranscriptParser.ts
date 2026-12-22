import {
  MAX_TRANSCRIPT_SEGMENT_CHARS,
  MAX_TRANSCRIPT_SEGMENTS,
  TranscriptParseError,
  type ParsedTranscriptSegmentDraft,
  type TranscriptParseWarning,
} from '../../application/services/ITranscriptParserService';
import {normalizeCuePayload} from './cueTextNormalizer';
import {parseSrtTimingLine} from './timestampParser';

export interface SrtParseOutput {
  readonly segments: readonly ParsedTranscriptSegmentDraft[];
  readonly warnings: readonly TranscriptParseWarning[];
}

interface LineBlock {
  readonly startLineNumber: number;
  readonly lines: readonly string[];
}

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
 * Linear SRT parser preserving original cue source order and overlaps,
 * emitting NON_MONOTONIC_SRT_TIMESTAMP warnings on out-of-order start times,
 * and assigning contiguous 0..N-1 segmentIndex values to non-empty cues.
 */
export function parseSrtTranscript(normalizedText: string): SrtParseOutput {
  const blocks = splitIntoBlocks(normalizedText);
  if (blocks.length === 0) {
    throw new TranscriptParseError(
      'EMPTY_TRANSCRIPT',
      'SRT transcript contains no cue blocks.',
      'فایل SRT هیچ بخش زیرنویسی ندارد.',
    );
  }

  const segments: ParsedTranscriptSegmentDraft[] = [];
  const warnings: TranscriptParseWarning[] = [];
  let previousStartMs: number | null = null;

  for (let blockIdx = 0; blockIdx < blocks.length; blockIdx += 1) {
    const block = blocks[blockIdx];
    const cueOrdinal = blockIdx + 1;
    let timingLineIndex: number;

    if (block.lines[0].includes('-->')) {
      timingLineIndex = 0;
    } else if (
      block.lines.length >= 2 &&
      /^\d+$/.test(block.lines[0].trim()) &&
      block.lines[1].includes('-->')
    ) {
      timingLineIndex = 1;
    } else {
      throw new TranscriptParseError(
        'INVALID_TIMESTAMP_SYNTAX',
        `SRT cue ${cueOrdinal} at line ${block.startLineNumber} is missing a valid timing line.`,
        `خط زمان‌بندی معتبر در زیرنویس شماره ${cueOrdinal} (خط ${block.startLineNumber}) یافت نشد.`,
        {lineNumber: block.startLineNumber, cueOrdinal},
      );
    }

    const timingLineNumber = block.startLineNumber + timingLineIndex;
    const timing = parseSrtTimingLine(
      block.lines[timingLineIndex],
      timingLineNumber,
      cueOrdinal,
    );

    if (previousStartMs !== null && timing.startMs < previousStartMs) {
      warnings.push({
        code: 'NON_MONOTONIC_SRT_TIMESTAMP',
        lineNumber: timingLineNumber,
        cueOrdinal,
        message: `SRT cue ${cueOrdinal} startMs (${timing.startMs}) precedes previous cue startMs (${previousStartMs}); source order preserved.`,
      });
    }
    previousStartMs = timing.startMs;

    const payloadLines = block.lines.slice(timingLineIndex + 1);
    const payloadLineNumber = timingLineNumber + 1;
    const normalized = normalizeCuePayload(
      payloadLines,
      'srt',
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
        message: `Skipped empty SRT cue ${cueOrdinal} at line ${timingLineNumber}.`,
      });
      continue;
    }

    if (normalized.text.length > MAX_TRANSCRIPT_SEGMENT_CHARS) {
      throw new TranscriptParseError(
        'SEGMENT_TEXT_TOO_LARGE',
        `SRT cue ${cueOrdinal} at line ${payloadLineNumber} exceeds ${MAX_TRANSCRIPT_SEGMENT_CHARS} UTF-16 code units.`,
        `متن زیرنویس شماره ${cueOrdinal} بیش از سقف ${MAX_TRANSCRIPT_SEGMENT_CHARS} کاراکتر است.`,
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
      'SRT transcript produced zero non-empty cues.',
      'فایل SRT پس از حذف موارد خالی هیچ زیرنویس معتبری ندارد.',
    );
  }

  return {segments, warnings};
}
