import type {TranscriptFormat} from '../../domain';

export const MAX_TRANSCRIPT_INPUT_BYTES = 2 * 1024 * 1024;
export const MAX_TRANSCRIPT_INPUT_CHARS = 1_500_000;
export const MAX_TRANSCRIPT_SEGMENTS = 5_000;
export const MAX_TRANSCRIPT_SEGMENT_CHARS = 10_000;

export type TranscriptParserInput =
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly format?: TranscriptFormat;
      readonly language?: string;
      readonly fileName?: string;
    }
  | {
      readonly kind: 'bytes';
      readonly bytes: Uint8Array;
      readonly format?: TranscriptFormat;
      readonly language?: string;
      readonly fileName?: string;
    };

export interface ParsedTranscriptSegmentDraft {
  readonly segmentIndex: number;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly speaker: string | null;
  readonly text: string;
}

export const INFORMATIONAL_TRANSCRIPT_WARNING_CODES = [
  'BOM_STRIPPED',
  'UTF16_DECODED',
  'VTT_METADATA_BLOCK_IGNORED',
  'INLINE_MARKUP_STRIPPED',
  'INLINE_TIMESTAMP_STRIPPED',
] as const;

export const STRUCTURAL_TRANSCRIPT_WARNING_CODES = [
  'NON_MONOTONIC_SRT_TIMESTAMP',
  'EMPTY_CUE_SKIPPED',
  'MULTIPLE_SPEAKERS_IN_CUE_FLATTENED',
  'UNRECOGNIZED_CUE_TAG_PRESERVED',
  'PLAIN_OVERSIZED_PARAGRAPH_SPLIT',
] as const;

export type InformationalTranscriptWarningCode =
  (typeof INFORMATIONAL_TRANSCRIPT_WARNING_CODES)[number];

export type StructuralTranscriptWarningCode =
  (typeof STRUCTURAL_TRANSCRIPT_WARNING_CODES)[number];

export type TranscriptParseWarningCode =
  | InformationalTranscriptWarningCode
  | StructuralTranscriptWarningCode;

export interface TranscriptParseWarning {
  readonly code: TranscriptParseWarningCode;
  readonly lineNumber: number | null;
  readonly cueOrdinal: number | null;
  readonly message: string;
}

export type TranscriptParseErrorCode =
  | 'INPUT_TOO_LARGE'
  | 'INVALID_LANGUAGE'
  | 'INVALID_TEXT_ENCODING'
  | 'UNSUPPORTED_TEXT_ENCODING'
  | 'BINARY_INPUT_DETECTED'
  | 'EMPTY_TRANSCRIPT'
  | 'FORMAT_MISMATCH'
  | 'UNSUPPORTED_FORMAT'
  | 'INVALID_VTT_HEADER'
  | 'INVALID_TIMESTAMP_SYNTAX'
  | 'INVALID_TIMESTAMP_RANGE'
  | 'NON_MONOTONIC_VTT_TIMESTAMP'
  | 'SEGMENT_LIMIT_EXCEEDED'
  | 'SEGMENT_TEXT_TOO_LARGE';

export class TranscriptParseError extends Error {
  public readonly code: TranscriptParseErrorCode;
  public readonly lineNumber: number | null;
  public readonly cueOrdinal: number | null;
  public readonly userMessageFa: string;

  public constructor(
    code: TranscriptParseErrorCode,
    message: string,
    userMessageFa: string,
    options?: {
      readonly lineNumber?: number | null;
      readonly cueOrdinal?: number | null;
      readonly cause?: unknown;
    },
  ) {
    super(
      message,
      options?.cause !== undefined ? {cause: options.cause} : undefined,
    );
    this.name = 'TranscriptParseError';
    this.code = code;
    this.lineNumber = options?.lineNumber ?? null;
    this.cueOrdinal = options?.cueOrdinal ?? null;
    this.userMessageFa = userMessageFa;
    Object.setPrototypeOf(this, TranscriptParseError.prototype);
  }
}

export interface TranscriptParseResult {
  readonly detectedFormat: TranscriptFormat;
  readonly language: string;
  readonly contentHash: string;
  readonly segments: readonly ParsedTranscriptSegmentDraft[];
  readonly warnings: readonly TranscriptParseWarning[];
}

/**
 * Platform-agnostic transcript parser contract accepting already-decoded strings
 * or raw byte arrays (`Uint8Array`) without browser DOM `File`/`Blob` dependencies.
 */
export interface ITranscriptParserService {
  parse(input: TranscriptParserInput): Promise<TranscriptParseResult>;
}
