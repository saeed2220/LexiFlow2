export const TRANSCRIPT_CONTENT_HASH_ALGORITHM = 'transcript-sha256-v1' as const;

export type TranscriptContentHashErrorCode =
  | 'CRYPTO_UNAVAILABLE'
  | 'INVALID_HASH_INPUT';

export class TranscriptContentHashError extends Error {
  public readonly code: TranscriptContentHashErrorCode;
  public readonly userMessageFa: string;

  public constructor(
    code: TranscriptContentHashErrorCode,
    message: string,
    userMessageFa: string,
    cause?: unknown,
  ) {
    super(message, cause !== undefined ? {cause} : undefined);
    this.name = 'TranscriptContentHashError';
    this.code = code;
    this.userMessageFa = userMessageFa;
    Object.setPrototypeOf(this, TranscriptContentHashError.prototype);
  }
}

export interface TranscriptHashSegmentInput {
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly speaker: string | null;
  readonly text: string;
}

/**
 * Computes deterministic structured transcript content hashes (`transcript-sha256-v1`).
 * Implementations MUST run outside IndexedDB transactions and never depend on parser errors.
 */
export interface ITranscriptContentHashService {
  computeHash(
    language: string | undefined,
    segments: readonly TranscriptHashSegmentInput[],
  ): Promise<string>;
}
