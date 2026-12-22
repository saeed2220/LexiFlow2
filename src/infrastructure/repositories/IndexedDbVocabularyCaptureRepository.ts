import {
  isMediaSourceActive,
  validateSegmentBackedOccurrenceSpan,
  VocabularyCaptureError,
  type AddOccurrenceToVocabularyInput,
  type CaptureVocabularyWithOccurrenceInput,
  type IVocabularyCaptureRepository,
  type LexicalForm,
  type MediaSource,
  type PersistedVocabularyCapture,
  type PersistedVocabularyOccurrenceAttachment,
  type Transcript,
  type TranscriptSegment,
  type VocabularyCaptureEntityStatus,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
} from '../database';
import {
  isValidMediaSource,
  isValidTranscript,
  isValidTranscriptSegment,
  toCleanMediaSource,
  toCleanTranscript,
  toCleanTranscriptSegment,
} from './mediaRecordValidators';
import {
  isValidLexicalForm,
  isValidVocabularyItem,
  isValidVocabularyOccurrence,
  toCleanLexicalForm,
  toCleanVocabularyItem,
  toCleanVocabularyOccurrence,
} from './studyRecordValidators';
import {isNonEmptyString, isValidWorkspace} from './workspaceRecordValidators';

const CAPTURE_STORE_SCOPES = [
  'workspaces',
  'mediaSources',
  'transcripts',
  'transcriptSegments',
  'lexicalForms',
  'vocabularyItems',
  'vocabularyOccurrences',
] as const;

interface ResolvedTranscriptTarget {
  readonly mediaSource: MediaSource;
  readonly transcript: Transcript;
  readonly segment: TranscriptSegment;
}

/**
 * Single-transaction IndexedDB implementation of `IVocabularyCaptureRepository`.
 *
 * Atomicity & Concurrency invariants:
 * - Executes all reads and writes in a single `'readwrite'` transaction across
 *   `CAPTURE_STORE_SCOPES`, serialized through `IndexedDbUnitOfWork`.
 * - Performs zero unrelated async work while the transaction is active.
 * - Uses `ctx.add` for every newly created `LexicalForm`, `VocabularyItem`, and
 *   `VocabularyOccurrence` so key collisions abort cleanly without silent overwrites.
 * - Never modifies existing `LexicalForm.writtenForm` or `LexicalForm.ipa`,
 *   existing `VocabularyItem` rows, or existing `VocabularyOccurrence` rows.
 */
export class IndexedDbVocabularyCaptureRepository
  implements IVocabularyCaptureRepository
{
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async captureVocabularyWithOccurrence(
    input: CaptureVocabularyWithOccurrenceInput,
  ): Promise<PersistedVocabularyCapture> {
    if (
      !isNonEmptyString(input.workspaceId) ||
      !isNonEmptyString(input.transcriptId) ||
      !isNonEmptyString(input.transcriptSegmentId) ||
      !isNonEmptyString(input.selectedText)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        'workspaceId, transcriptId, transcriptSegmentId, and selectedText must be non-empty.',
      );
    }

    if (
      input.onExistingSense !== 'reject' &&
      input.onExistingSense !== 'reuse-active'
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        'onExistingSense must be "reject" or "reuse-active".',
      );
    }

    const workspaceId = input.workspaceId.trim();
    const transcriptId = input.transcriptId.trim();
    const transcriptSegmentId = input.transcriptSegmentId.trim();
    const selectedText = input.selectedText.trim();

    if (!isValidLexicalForm(input.candidateLexicalForm)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        'Candidate LexicalForm violates required normalization or timestamp invariants.',
      );
    }
    const cleanCandidateLexical = toCleanLexicalForm(input.candidateLexicalForm);

    const candidateVocabWithLexical: VocabularyItem = {
      ...input.candidateVocabularyItem,
      lexicalFormId: cleanCandidateLexical.id,
    };
    if (!isValidVocabularyItem(candidateVocabWithLexical)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        'Candidate VocabularyItem violates required sense, meaning, or archive invariants.',
      );
    }
    const cleanCandidateVocab = toCleanVocabularyItem(candidateVocabWithLexical);
    if (cleanCandidateVocab.workspaceId !== workspaceId) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        `Candidate VocabularyItem workspace "${cleanCandidateVocab.workspaceId}" does not match "${workspaceId}".`,
      );
    }
    if (cleanCandidateVocab.archive.isArchived) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        'Cannot capture a new VocabularyItem with archived metadata.',
      );
    }

    const candidateOccWithVocab: VocabularyOccurrence = {
      ...input.candidateOccurrence,
      vocabularyItemId: cleanCandidateVocab.id,
    };
    if (
      !isValidVocabularyOccurrence(candidateOccWithVocab) ||
      candidateOccWithVocab.endOffset <= candidateOccWithVocab.startOffset
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        'Candidate VocabularyOccurrence violates required fields or non-empty offset bounds.',
      );
    }
    const cleanCandidateOccurrence = toCleanVocabularyOccurrence(
      candidateOccWithVocab,
    );
    if (
      cleanCandidateOccurrence.workspaceId !== workspaceId ||
      cleanCandidateOccurrence.transcriptId !== transcriptId ||
      cleanCandidateOccurrence.transcriptSegmentId !== transcriptSegmentId
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'captureVocabularyWithOccurrence',
        'Candidate VocabularyOccurrence ownership does not match capture target IDs.',
      );
    }

    let domainError: VocabularyCaptureError | null = null;
    const captureError = (err: VocabularyCaptureError): never => {
      domainError = err;
      throw err;
    };

    try {
      return await this.unitOfWork.executeWithContext(
        CAPTURE_STORE_SCOPES,
        'readwrite',
        async (ctx) => {
          const target = await this.resolveAndValidateTarget(
            ctx,
            'captureVocabularyWithOccurrence',
            workspaceId,
            transcriptId,
            transcriptSegmentId,
            cleanCandidateOccurrence,
            selectedText,
            captureError,
          );

          const rawLexicalMatches = await ctx.getAllByIndex<unknown>(
            'lexicalForms',
            'by_language_normalized',
            ['en', cleanCandidateLexical.normalizedForm],
          );

          let resolvedLexicalForm: LexicalForm;
          let lexicalFormStatus: VocabularyCaptureEntityStatus;

          if (rawLexicalMatches.length > 0) {
            const existingRaw = rawLexicalMatches[0];
            if (!isValidLexicalForm(existingRaw)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'captureVocabularyWithOccurrence',
                `Stored LexicalForm record for "${cleanCandidateLexical.normalizedForm}" is malformed.`,
              );
            }
            resolvedLexicalForm = toCleanLexicalForm(existingRaw);
            lexicalFormStatus = 'reused-existing';
          } else {
            await ctx.add('lexicalForms', cleanCandidateLexical);
            resolvedLexicalForm = cleanCandidateLexical;
            lexicalFormStatus = 'created';
          }

          const rawSenseMatches = await ctx.getAllByIndex<unknown>(
            'vocabularyItems',
            'by_workspace_lexical_sense',
            [workspaceId, resolvedLexicalForm.id, cleanCandidateVocab.senseIndex],
          );

          let resolvedVocabularyItem: VocabularyItem;
          let vocabularyItemStatus: VocabularyCaptureEntityStatus;

          if (rawSenseMatches.length > 0) {
            const existingVocabRaw = rawSenseMatches[0];
            if (!isValidVocabularyItem(existingVocabRaw)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'captureVocabularyWithOccurrence',
                `Stored VocabularyItem for (${workspaceId}, ${resolvedLexicalForm.id}, ${cleanCandidateVocab.senseIndex}) is malformed.`,
              );
            }
            const existingVocab = toCleanVocabularyItem(existingVocabRaw);

            if (existingVocab.archive.isArchived) {
              captureError(
                new VocabularyCaptureError(
                  'ARCHIVED_TARGET_NOT_ALLOWED',
                  `VocabularyItem "${existingVocab.id}" (sense ${existingVocab.senseIndex}) is archived.`,
                  'این معنای واژه در بایگانی قرار دارد و امکان ثبت مستقیم روی آن وجود ندارد.',
                ),
              );
            }

            if (input.onExistingSense === 'reject') {
              captureError(
                new VocabularyCaptureError(
                  'DUPLICATE_VOCABULARY_SENSE',
                  `VocabularyItem already exists for (${workspaceId}, ${resolvedLexicalForm.id}, ${cleanCandidateVocab.senseIndex}).`,
                  `برای واژه «${resolvedLexicalForm.writtenForm}» شماره معنای ${cleanCandidateVocab.senseIndex} قبلاً در این فضای کار ثبت شده است.`,
                ),
              );
            }

            resolvedVocabularyItem = existingVocab;
            vocabularyItemStatus = 'reused-existing';
          } else {
            const itemToCreate: VocabularyItem = {
              ...cleanCandidateVocab,
              lexicalFormId: resolvedLexicalForm.id,
            };
            await ctx.add('vocabularyItems', itemToCreate);
            resolvedVocabularyItem = itemToCreate;
            vocabularyItemStatus = 'created';
          }

          const duplicateOccurrence = await this.findExactDuplicateOccurrence(
            ctx,
            'captureVocabularyWithOccurrence',
            workspaceId,
            resolvedVocabularyItem.id,
            target.segment.id,
            cleanCandidateOccurrence.startOffset,
            cleanCandidateOccurrence.endOffset,
          );

          if (duplicateOccurrence !== null) {
            return {
              lexicalFormStatus,
              vocabularyItemStatus,
              occurrenceStatus: 'reused-existing',
              lexicalForm: resolvedLexicalForm,
              vocabularyItem: resolvedVocabularyItem,
              occurrence: duplicateOccurrence,
              mediaSource: target.mediaSource,
              transcript: target.transcript,
              segment: target.segment,
            };
          }

          const occurrenceToCreate: VocabularyOccurrence = {
            ...cleanCandidateOccurrence,
            vocabularyItemId: resolvedVocabularyItem.id,
          };
          await ctx.add('vocabularyOccurrences', occurrenceToCreate);

          return {
            lexicalFormStatus,
            vocabularyItemStatus,
            occurrenceStatus: 'created',
            lexicalForm: resolvedLexicalForm,
            vocabularyItem: resolvedVocabularyItem,
            occurrence: occurrenceToCreate,
            mediaSource: target.mediaSource,
            transcript: target.transcript,
            segment: target.segment,
          };
        },
      );
    } catch (error) {
      if (
        domainError !== null &&
        (error === domainError ||
          (error instanceof Error && error.cause === domainError))
      ) {
        throw domainError;
      }
      throw error;
    }
  }

  public async addOccurrenceToExistingVocabulary(
    input: AddOccurrenceToVocabularyInput,
  ): Promise<PersistedVocabularyOccurrenceAttachment> {
    if (
      !isNonEmptyString(input.workspaceId) ||
      !isNonEmptyString(input.vocabularyItemId) ||
      !isNonEmptyString(input.transcriptId) ||
      !isNonEmptyString(input.transcriptSegmentId) ||
      !isNonEmptyString(input.selectedText)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'addOccurrenceToExistingVocabulary',
        'workspaceId, vocabularyItemId, transcriptId, transcriptSegmentId, and selectedText must be non-empty.',
      );
    }

    const workspaceId = input.workspaceId.trim();
    const vocabularyItemId = input.vocabularyItemId.trim();
    const transcriptId = input.transcriptId.trim();
    const transcriptSegmentId = input.transcriptSegmentId.trim();
    const selectedText = input.selectedText.trim();

    if (
      !isValidVocabularyOccurrence(input.candidateOccurrence) ||
      input.candidateOccurrence.endOffset <= input.candidateOccurrence.startOffset
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'addOccurrenceToExistingVocabulary',
        'Candidate VocabularyOccurrence violates required fields or non-empty offset bounds.',
      );
    }
    const cleanCandidateOccurrence = toCleanVocabularyOccurrence(
      input.candidateOccurrence,
    );
    if (
      cleanCandidateOccurrence.workspaceId !== workspaceId ||
      cleanCandidateOccurrence.vocabularyItemId !== vocabularyItemId ||
      cleanCandidateOccurrence.transcriptId !== transcriptId ||
      cleanCandidateOccurrence.transcriptSegmentId !== transcriptSegmentId
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'addOccurrenceToExistingVocabulary',
        'Candidate VocabularyOccurrence ownership does not match target IDs.',
      );
    }

    let domainError: VocabularyCaptureError | null = null;
    const captureError = (err: VocabularyCaptureError): never => {
      domainError = err;
      throw err;
    };

    try {
      return await this.unitOfWork.executeWithContext(
        CAPTURE_STORE_SCOPES,
        'readwrite',
        async (ctx) => {
          const target = await this.resolveAndValidateTarget(
            ctx,
            'addOccurrenceToExistingVocabulary',
            workspaceId,
            transcriptId,
            transcriptSegmentId,
            cleanCandidateOccurrence,
            selectedText,
            captureError,
          );

          const vocabRaw = await ctx.get<unknown>(
            'vocabularyItems',
            vocabularyItemId,
          );
          if (vocabRaw === undefined) {
            captureError(
              new VocabularyCaptureError(
                'NOT_FOUND',
                `VocabularyItem "${vocabularyItemId}" was not found.`,
                'واژه مورد نظر در این فضای کار یافت نشد.',
              ),
            );
          }
          if (!isValidVocabularyItem(vocabRaw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'addOccurrenceToExistingVocabulary',
              `Stored VocabularyItem "${vocabularyItemId}" is malformed.`,
            );
          }
          const vocabularyItem = toCleanVocabularyItem(vocabRaw);
          if (vocabularyItem.workspaceId !== workspaceId) {
            captureError(
              new VocabularyCaptureError(
                'CROSS_WORKSPACE_REFERENCE',
                `VocabularyItem "${vocabularyItemId}" belongs to workspace "${vocabularyItem.workspaceId}" instead of "${workspaceId}".`,
                'واژه انتخاب‌شده متعلق به فضای کار دیگری است.',
              ),
            );
          }
          if (vocabularyItem.archive.isArchived) {
            captureError(
              new VocabularyCaptureError(
                'ARCHIVED_TARGET_NOT_ALLOWED',
                `Cannot attach occurrence to archived VocabularyItem "${vocabularyItem.id}".`,
                'برای واژه بایگانی‌شده نمی‌توان رخداد جدید ثبت کرد.',
              ),
            );
          }

          const lexicalRaw = await ctx.get<unknown>(
            'lexicalForms',
            vocabularyItem.lexicalFormId,
          );
          if (lexicalRaw === undefined || !isValidLexicalForm(lexicalRaw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'addOccurrenceToExistingVocabulary',
              `Referenced LexicalForm "${vocabularyItem.lexicalFormId}" is missing or malformed.`,
            );
          }
          const lexicalForm = toCleanLexicalForm(lexicalRaw);

          const duplicateOccurrence = await this.findExactDuplicateOccurrence(
            ctx,
            'addOccurrenceToExistingVocabulary',
            workspaceId,
            vocabularyItem.id,
            target.segment.id,
            cleanCandidateOccurrence.startOffset,
            cleanCandidateOccurrence.endOffset,
          );

          if (duplicateOccurrence !== null) {
            return {
              status: 'reused-existing',
              lexicalForm,
              vocabularyItem,
              occurrence: duplicateOccurrence,
              mediaSource: target.mediaSource,
              transcript: target.transcript,
              segment: target.segment,
            };
          }

          await ctx.add('vocabularyOccurrences', cleanCandidateOccurrence);

          return {
            status: 'created',
            lexicalForm,
            vocabularyItem,
            occurrence: cleanCandidateOccurrence,
            mediaSource: target.mediaSource,
            transcript: target.transcript,
            segment: target.segment,
          };
        },
      );
    } catch (error) {
      if (
        domainError !== null &&
        (error === domainError ||
          (error instanceof Error && error.cause === domainError))
      ) {
        throw domainError;
      }
      throw error;
    }
  }

  private async resolveAndValidateTarget(
    ctx: IndexedDbTransactionContext,
    operation: string,
    workspaceId: string,
    transcriptId: string,
    transcriptSegmentId: string,
    occurrenceSpan: Pick<
      VocabularyOccurrence,
      | 'workspaceId'
      | 'transcriptId'
      | 'transcriptSegmentId'
      | 'startOffset'
      | 'endOffset'
      | 'contextSnippetEn'
    >,
    selectedText: string,
    captureError: (err: VocabularyCaptureError) => never,
  ): Promise<ResolvedTranscriptTarget> {
    const [workspaceRaw, transcriptRaw, segmentRaw] = await Promise.all([
      ctx.get<unknown>('workspaces', workspaceId),
      ctx.get<unknown>('transcripts', transcriptId),
      ctx.get<unknown>('transcriptSegments', transcriptSegmentId),
    ]);

    if (workspaceRaw === undefined) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        operation,
        `Workspace "${workspaceId}" does not exist.`,
      );
    }
    if (!isValidWorkspace(workspaceRaw)) {
      throw new StorageError(
        'CORRUPT_RECORD',
        operation,
        `Stored Workspace "${workspaceId}" is malformed.`,
      );
    }

    if (transcriptRaw === undefined) {
      captureError(
        new VocabularyCaptureError(
          'NOT_FOUND',
          `Transcript "${transcriptId}" was not found.`,
          'رونوشت مورد نظر یافت نشد.',
        ),
      );
    }
    if (!isValidTranscript(transcriptRaw)) {
      throw new StorageError(
        'CORRUPT_RECORD',
        operation,
        `Stored Transcript "${transcriptId}" is malformed.`,
      );
    }
    const transcript = toCleanTranscript(transcriptRaw);
    if (transcript.workspaceId !== workspaceId) {
      captureError(
        new VocabularyCaptureError(
          'CROSS_WORKSPACE_REFERENCE',
          `Transcript "${transcriptId}" belongs to workspace "${transcript.workspaceId}" instead of "${workspaceId}".`,
          'رونوشت انتخاب‌شده متعلق به فضای کار دیگری است.',
        ),
      );
    }

    if (segmentRaw === undefined) {
      captureError(
        new VocabularyCaptureError(
          'NOT_FOUND',
          `TranscriptSegment "${transcriptSegmentId}" was not found.`,
          'بخش انتخاب‌شده از رونوشت یافت نشد.',
        ),
      );
    }
    if (!isValidTranscriptSegment(segmentRaw)) {
      throw new StorageError(
        'CORRUPT_RECORD',
        operation,
        `Stored TranscriptSegment "${transcriptSegmentId}" is malformed.`,
      );
    }
    const segment = toCleanTranscriptSegment(segmentRaw);
    if (segment.workspaceId !== workspaceId) {
      captureError(
        new VocabularyCaptureError(
          'CROSS_WORKSPACE_REFERENCE',
          `TranscriptSegment "${transcriptSegmentId}" belongs to workspace "${segment.workspaceId}" instead of "${workspaceId}".`,
          'بخش انتخاب‌شده متعلق به فضای کار دیگری است.',
        ),
      );
    }
    if (segment.transcriptId !== transcript.id) {
      captureError(
        new VocabularyCaptureError(
          'INVALID_INPUT',
          `TranscriptSegment "${segment.id}" belongs to Transcript "${segment.transcriptId}" instead of "${transcript.id}".`,
          'بخش انتخاب‌شده به رونوشت اعلام‌شده تعلق ندارد.',
        ),
      );
    }

    const mediaSourceRaw = await ctx.get<unknown>(
      'mediaSources',
      transcript.mediaSourceId,
    );
    if (mediaSourceRaw === undefined || !isValidMediaSource(mediaSourceRaw)) {
      throw new StorageError(
        'CORRUPT_RECORD',
        operation,
        `Parent MediaSource "${transcript.mediaSourceId}" for Transcript "${transcript.id}" is missing or malformed.`,
      );
    }
    const mediaSource = toCleanMediaSource(mediaSourceRaw);
    if (mediaSource.workspaceId !== workspaceId) {
      captureError(
        new VocabularyCaptureError(
          'CROSS_WORKSPACE_REFERENCE',
          `Parent MediaSource "${mediaSource.id}" belongs to workspace "${mediaSource.workspaceId}" instead of "${workspaceId}".`,
          'منبع رسانه مرتبط با این رونوشت متعلق به فضای کار دیگری است.',
        ),
      );
    }

    if (transcript.archive.isArchived) {
      captureError(
        new VocabularyCaptureError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Cannot capture vocabulary from archived Transcript "${transcript.id}".`,
          'ثبت واژه از روی رونوشت بایگانی‌شده مجاز نیست.',
        ),
      );
    }

    if (!isMediaSourceActive(mediaSource)) {
      captureError(
        new VocabularyCaptureError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Cannot capture vocabulary from Transcript "${transcript.id}" while parent MediaSource "${mediaSource.id}" is archived.`,
          'تا زمانی که منبع رسانه در بایگانی است، ثبت واژه از این رونوشت مجاز نیست.',
        ),
      );
    }

    const spanValidation = validateSegmentBackedOccurrenceSpan(
      occurrenceSpan,
      segment,
      true,
    );
    if (!spanValidation.ok) {
      captureError(
        new VocabularyCaptureError(
          'SPAN_MISMATCH',
          spanValidation.message,
          'بازه متن انتخاب‌شده در این بخش از رونوشت معتبر نیست.',
        ),
      );
    }

    const sliceTrimmed = segment.text
      .slice(occurrenceSpan.startOffset, occurrenceSpan.endOffset)
      .trim();
    if (sliceTrimmed !== selectedText) {
      captureError(
        new VocabularyCaptureError(
          'SPAN_MISMATCH',
          `Selected text "${selectedText}" does not match segment slice "${sliceTrimmed}" at [${occurrenceSpan.startOffset}, ${occurrenceSpan.endOffset}).`,
          'متن انتخاب‌شده با بازه مشخص‌شده در رونوشت هم‌خوانی ندارد.',
        ),
      );
    }

    return {
      mediaSource,
      transcript,
      segment,
    };
  }

  private async findExactDuplicateOccurrence(
    ctx: IndexedDbTransactionContext,
    operation: string,
    workspaceId: string,
    vocabularyItemId: string,
    transcriptSegmentId: string,
    startOffset: number,
    endOffset: number,
  ): Promise<VocabularyOccurrence | null> {
    const rawSegmentOccurrences = await ctx.getAllByIndex<unknown>(
      'vocabularyOccurrences',
      'by_transcript_segment_id',
      transcriptSegmentId,
    );

    const matches: VocabularyOccurrence[] = [];
    for (const raw of rawSegmentOccurrences) {
      if (!isValidVocabularyOccurrence(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          operation,
          `Stored VocabularyOccurrence record for TranscriptSegment "${transcriptSegmentId}" is malformed.`,
        );
      }
      if (
        raw.workspaceId === workspaceId &&
        raw.vocabularyItemId === vocabularyItemId &&
        raw.transcriptSegmentId === transcriptSegmentId &&
        raw.startOffset === startOffset &&
        raw.endOffset === endOffset
      ) {
        matches.push(toCleanVocabularyOccurrence(raw));
      }
    }

    return matches[0] ?? null;
  }
}
