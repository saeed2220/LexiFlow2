import type {ArchiveMetadata} from '../value-objects/FsrsCardState';
import type {VocabularyOccurrence} from './VocabularyOccurrence';

export type TranscriptFormat = 'plain' | 'txt' | 'srt' | 'vtt';

export type TranscriptOrigin =
  | 'pasted-text'
  | 'file-import'
  | 'manual-edit'
  | 'stt-import';

export type TranscriptLanguage = 'en';

export interface Transcript {
  readonly id: string;
  readonly workspaceId: string;
  readonly mediaSourceId: string;
  readonly language: TranscriptLanguage;
  readonly format: TranscriptFormat;
  readonly origin: TranscriptOrigin;
  readonly versionNumber: number;
  readonly parentTranscriptId: string | null;
  readonly isActiveVersion: boolean;
  readonly contentHash: string;
  readonly segmentCount: number;
  readonly archive: ArchiveMetadata;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface TranscriptSegment {
  readonly id: string;
  readonly workspaceId: string;
  readonly transcriptId: string;
  readonly segmentIndex: number;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly speaker: string | null;
  readonly text: string;
}

export function isTranscriptActive(transcript: Transcript): boolean {
  return !transcript.archive.isArchived && transcript.isActiveVersion;
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

/**
 * Ensures a UTF-16 code-unit offset falls on a valid Unicode scalar boundary
 * (i.e. does not split a surrogate pair inside `text`).
 */
export function isValidUtf16ScalarBoundary(
  text: string,
  offset: number,
): boolean {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) {
    return false;
  }
  if (offset === 0 || offset === text.length) {
    return true;
  }
  return !(
    isHighSurrogate(text.charCodeAt(offset - 1)) &&
    isLowSurrogate(text.charCodeAt(offset))
  );
}

export type OccurrenceSpanValidationResult =
  | {readonly ok: true}
  | {readonly ok: false; readonly message: string};

/**
 * Validates that a segment-backed `VocabularyOccurrence` satisfies:
 * - workspace and transcript ownership equality,
 * - half-open `[startOffset, endOffset)` UTF-16 code-unit bounds inside `segment.text`,
 * - UTF-16 scalar boundaries (never splits a surrogate pair),
 * - non-whitespace selected text (when non-empty / required), and
 * - `contextSnippetEn` containing the trimmed selected span as a substring.
 */
export function validateSegmentBackedOccurrenceSpan(
  occurrence: Pick<
    VocabularyOccurrence,
    | 'workspaceId'
    | 'transcriptId'
    | 'transcriptSegmentId'
    | 'startOffset'
    | 'endOffset'
    | 'contextSnippetEn'
  >,
  segment: Pick<TranscriptSegment, 'id' | 'workspaceId' | 'transcriptId' | 'text'>,
  requireNonEmptySpan: boolean,
): OccurrenceSpanValidationResult {
  if (occurrence.workspaceId !== segment.workspaceId) {
    return {
      ok: false,
      message: `Occurrence workspace "${occurrence.workspaceId}" does not match TranscriptSegment workspace "${segment.workspaceId}".`,
    };
  }
  if (occurrence.transcriptId !== segment.transcriptId) {
    return {
      ok: false,
      message: `Occurrence transcriptId "${occurrence.transcriptId}" does not match TranscriptSegment transcriptId "${segment.transcriptId}".`,
    };
  }
  if (occurrence.transcriptSegmentId !== segment.id) {
    return {
      ok: false,
      message: `Occurrence transcriptSegmentId "${occurrence.transcriptSegmentId}" does not match segment "${segment.id}".`,
    };
  }

  const {startOffset, endOffset} = occurrence;
  const textLength = segment.text.length;

  if (
    !Number.isInteger(startOffset) ||
    !Number.isInteger(endOffset) ||
    startOffset < 0 ||
    endOffset > textLength ||
    (requireNonEmptySpan ? endOffset <= startOffset : endOffset < startOffset)
  ) {
    return {
      ok: false,
      message: `Occurrence offsets [${startOffset}, ${endOffset}) are out of bounds for segment "${segment.id}" (length ${textLength}).`,
    };
  }

  if (
    !isValidUtf16ScalarBoundary(segment.text, startOffset) ||
    !isValidUtf16ScalarBoundary(segment.text, endOffset)
  ) {
    return {
      ok: false,
      message: `Occurrence offsets [${startOffset}, ${endOffset}) split a UTF-16 surrogate pair in segment "${segment.id}".`,
    };
  }

  const trimmedSnippet = occurrence.contextSnippetEn.trim();
  if (trimmedSnippet.length === 0) {
    return {
      ok: false,
      message: 'Occurrence contextSnippetEn must be non-empty.',
    };
  }

  const selectedRaw = segment.text.slice(startOffset, endOffset);
  const selectedTrimmed = selectedRaw.trim();

  if (requireNonEmptySpan && selectedTrimmed.length === 0) {
    return {
      ok: false,
      message: 'Selected span must contain non-whitespace characters.',
    };
  }

  if (selectedTrimmed.length > 0 && !trimmedSnippet.includes(selectedTrimmed)) {
    return {
      ok: false,
      message: `contextSnippetEn must contain the selected segment span "${selectedTrimmed}".`,
    };
  }

  return {ok: true};
}
