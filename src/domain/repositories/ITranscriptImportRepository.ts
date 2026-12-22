import type {MediaSource} from '../entities/MediaSource';
import type {Transcript, TranscriptSegment} from '../entities/Transcript';

export type DuplicateMediaSourcePolicy =
  | 'reuse-active'
  | 'create-separate'
  | 'reject';

export type DuplicateTranscriptPolicy = 'return-existing' | 'reject';

export type TranscriptImportPersistenceStatus = 'created' | 'reused-existing';

export type TranscriptImportConflictCode =
  | 'DUPLICATE_MEDIA_SOURCE'
  | 'DUPLICATE_TRANSCRIPT_CONTENT';

export class TranscriptImportConflictError extends Error {
  public readonly code: TranscriptImportConflictCode;
  public readonly userMessageFa: string;
  public readonly existingMediaSourceId: string;
  public readonly existingTranscriptId: string | null;

  public constructor(
    code: TranscriptImportConflictCode,
    message: string,
    userMessageFa: string,
    details: {
      readonly existingMediaSourceId: string;
      readonly existingTranscriptId?: string | null;
    },
  ) {
    super(message);
    this.name = 'TranscriptImportConflictError';
    this.code = code;
    this.userMessageFa = userMessageFa;
    this.existingMediaSourceId = details.existingMediaSourceId;
    this.existingTranscriptId = details.existingTranscriptId ?? null;
    Object.setPrototypeOf(this, TranscriptImportConflictError.prototype);
  }
}

export type TranscriptImportRepositoryTarget =
  | {
      readonly mode: 'create-new';
      readonly mediaSource: MediaSource;
      readonly onDuplicateMediaSource: DuplicateMediaSourcePolicy;
    }
  | {
      readonly mode: 'attach-to-existing';
      readonly mediaSourceId: string;
    };

export interface AtomicTranscriptImportInput {
  readonly workspaceId: string;
  readonly target: TranscriptImportRepositoryTarget;
  readonly transcript: Transcript;
  readonly segments: readonly TranscriptSegment[];
  readonly onDuplicateTranscript: DuplicateTranscriptPolicy;
}

export interface PersistedTranscriptImport {
  readonly status: TranscriptImportPersistenceStatus;
  readonly mediaSource: MediaSource;
  readonly transcript: Transcript;
  readonly segments: readonly TranscriptSegment[];
}

/**
 * Atomic persistence boundary for importing a MediaSource (or attaching to an
 * existing active MediaSource), Transcript version, and TranscriptSegments in
 * a single unit of work.
 */
export interface ITranscriptImportRepository {
  importMediaAndTranscript(
    input: AtomicTranscriptImportInput,
  ): Promise<PersistedTranscriptImport>;
}
