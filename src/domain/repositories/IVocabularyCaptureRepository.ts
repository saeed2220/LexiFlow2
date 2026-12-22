import type {LexicalForm} from '../entities/LexicalForm';
import type {MediaSource} from '../entities/MediaSource';
import type {Transcript, TranscriptSegment} from '../entities/Transcript';
import type {VocabularyItem} from '../entities/VocabularyItem';
import type {VocabularyOccurrence} from '../entities/VocabularyOccurrence';

export type VocabularyCaptureErrorCode =
  | 'NOT_FOUND'
  | 'CROSS_WORKSPACE_REFERENCE'
  | 'ARCHIVED_TARGET_NOT_ALLOWED'
  | 'DUPLICATE_VOCABULARY_SENSE'
  | 'SPAN_MISMATCH'
  | 'INVALID_INPUT';

export class VocabularyCaptureError extends Error {
  public readonly code: VocabularyCaptureErrorCode;
  public readonly userMessageFa: string;

  public constructor(
    code: VocabularyCaptureErrorCode,
    message: string,
    userMessageFa: string,
  ) {
    super(message);
    this.name = 'VocabularyCaptureError';
    this.code = code;
    this.userMessageFa = userMessageFa;
    Object.setPrototypeOf(this, VocabularyCaptureError.prototype);
  }
}

export type ExistingSensePolicy = 'reject' | 'reuse-active';

export type VocabularyCaptureEntityStatus = 'created' | 'reused-existing';

export interface CaptureVocabularyWithOccurrenceInput {
  readonly workspaceId: string;
  readonly transcriptId: string;
  readonly transcriptSegmentId: string;
  readonly selectedText: string;
  readonly candidateLexicalForm: LexicalForm;
  readonly candidateVocabularyItem: Omit<VocabularyItem, 'lexicalFormId'>;
  readonly candidateOccurrence: Omit<VocabularyOccurrence, 'vocabularyItemId'>;
  readonly onExistingSense: ExistingSensePolicy;
}

export interface PersistedVocabularyCapture {
  readonly lexicalFormStatus: VocabularyCaptureEntityStatus;
  readonly vocabularyItemStatus: VocabularyCaptureEntityStatus;
  readonly occurrenceStatus: VocabularyCaptureEntityStatus;
  readonly lexicalForm: LexicalForm;
  readonly vocabularyItem: VocabularyItem;
  readonly occurrence: VocabularyOccurrence;
  readonly mediaSource: MediaSource;
  readonly transcript: Transcript;
  readonly segment: TranscriptSegment;
}

export interface AddOccurrenceToVocabularyInput {
  readonly workspaceId: string;
  readonly vocabularyItemId: string;
  readonly transcriptId: string;
  readonly transcriptSegmentId: string;
  readonly selectedText: string;
  readonly candidateOccurrence: VocabularyOccurrence;
}

export interface PersistedVocabularyOccurrenceAttachment {
  readonly status: VocabularyCaptureEntityStatus;
  readonly lexicalForm: LexicalForm;
  readonly vocabularyItem: VocabularyItem;
  readonly occurrence: VocabularyOccurrence;
  readonly mediaSource: MediaSource;
  readonly transcript: Transcript;
  readonly segment: TranscriptSegment;
}

/**
 * Atomic single-transaction persistence boundary for capturing vocabulary items
 * and segment-backed VocabularyOccurrence links from non-archived transcripts
 * on active MediaSources.
 */
export interface IVocabularyCaptureRepository {
  captureVocabularyWithOccurrence(
    input: CaptureVocabularyWithOccurrenceInput,
  ): Promise<PersistedVocabularyCapture>;
  addOccurrenceToExistingVocabulary(
    input: AddOccurrenceToVocabularyInput,
  ): Promise<PersistedVocabularyOccurrenceAttachment>;
}
