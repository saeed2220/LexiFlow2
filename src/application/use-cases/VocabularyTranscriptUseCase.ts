import {
  ACTIVE_ARCHIVE_METADATA,
  isMediaSourceActive,
  prepareLexicalForm,
  type IAuthRepository,
  type IMediaSourceRepository,
  type ITranscriptRepository,
  type ITranscriptSegmentRepository,
  type IVocabularyCaptureRepository,
  type IVocabularyRepository,
  type LexicalForm,
  type MediaSource,
  type Transcript,
  type TranscriptSegment,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import {
  classifyMediaSourceLifecycleState,
  classifyTranscriptLifecycleState,
} from '../dto/MediaLifecycleDto';
import {
  addOccurrenceToVocabularyInputSchema,
  createVocabularyWithOccurrenceInputSchema,
  listWorkspaceOccurrencesInputSchema,
  occurrenceByIdScopeInputSchema,
  segmentOccurrencesScopeInputSchema,
  transcriptOccurrencesScopeInputSchema,
  type AddOccurrenceToVocabularyInputDto,
  type AddOccurrenceToVocabularyResultDto,
  type CreateVocabularyWithOccurrenceInputDto,
  type CreateVocabularyWithOccurrenceResultDto,
  type ListWorkspaceOccurrencesInputDto,
  type OccurrenceByIdScopeInputDto,
  type SegmentOccurrencesScopeInputDto,
  type SegmentVocabularyOccurrencesDto,
  type TranscriptOccurrencesScopeInputDto,
  type TranscriptVocabularySummaryDto,
  type TranscriptVocabularySummaryItemDto,
  type VocabularyOccurrenceDetailDto,
  type WorkspaceOccurrencesPageDto,
} from '../dto/VocabularyTranscriptDto';
import type {IIdGenerator} from '../services/IIdGenerator';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';

const BOUNDED_BATCH_SIZE = 10;

export interface VocabularyTranscriptUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly vocabularyRepository: IVocabularyRepository;
  readonly vocabularyCaptureRepository: IVocabularyCaptureRepository;
  readonly mediaSourceRepository: IMediaSourceRepository;
  readonly transcriptRepository: ITranscriptRepository;
  readonly transcriptSegmentRepository: ITranscriptSegmentRepository;
  readonly idGenerator: IIdGenerator;
}

function normalizeNullableText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function runInBoundedBatches<TItem, TResult>(
  items: readonly TItem[],
  batchSize: number,
  task: (item: TItem) => Promise<TResult>,
): Promise<TResult[]> {
  const results: TResult[] = [];
  for (let index = 0; index < items.length; index += batchSize) {
    const chunk = items.slice(index, index + batchSize);
    const chunkResults = await Promise.all(chunk.map((item) => task(item)));
    results.push(...chunkResults);
  }
  return results;
}

function compareOccurrencesNewestFirst(
  a: VocabularyOccurrence,
  b: VocabularyOccurrence,
): number {
  const timeDiff = Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso);
  if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
    return timeDiff;
  }
  const isoCmp = b.createdAtIso.localeCompare(a.createdAtIso);
  return isoCmp !== 0 ? isoCmp : b.id.localeCompare(a.id);
}

function compareOccurrencesInSegmentOrder(
  a: VocabularyOccurrence,
  b: VocabularyOccurrence,
): number {
  if (a.startOffset !== b.startOffset) {
    return a.startOffset - b.startOffset;
  }
  if (a.endOffset !== b.endOffset) {
    return a.endOffset - b.endOffset;
  }
  const timeDiff = Date.parse(a.createdAtIso) - Date.parse(b.createdAtIso);
  if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
    return timeDiff;
  }
  const isoCmp = a.createdAtIso.localeCompare(b.createdAtIso);
  return isoCmp !== 0 ? isoCmp : a.id.localeCompare(b.id);
}

function buildOccurrenceDetailDto(params: {
  readonly occurrence: VocabularyOccurrence;
  readonly vocabularyItem: VocabularyItem;
  readonly lexicalForm: LexicalForm;
  readonly mediaSource: MediaSource | null;
  readonly transcript: Transcript | null;
  readonly segment: TranscriptSegment | null;
}): VocabularyOccurrenceDetailDto {
  const {
    occurrence,
    vocabularyItem,
    lexicalForm,
    mediaSource,
    transcript,
    segment,
  } = params;

  if (mediaSource === null || transcript === null || segment === null) {
    return {
      occurrence,
      vocabularyItem,
      lexicalForm,
      mediaSource: null,
      transcript: null,
      segment: null,
      mediaSourceState: null,
      transcriptState: null,
      isHistoricalTranscriptVersion: false,
      isArchivedContext: false,
      isLegacyUnlinked: true,
      selectedText: null,
      navigationRef: null,
    };
  }

  const mediaSourceState = classifyMediaSourceLifecycleState(mediaSource);
  const transcriptState = classifyTranscriptLifecycleState(transcript);
  const isHistoricalTranscriptVersion =
    !transcript.archive.isArchived && !transcript.isActiveVersion;
  const isArchivedContext =
    mediaSource.archive.isArchived || transcript.archive.isArchived;

  const hasValidSlice =
    occurrence.startOffset >= 0 &&
    occurrence.endOffset > occurrence.startOffset &&
    occurrence.endOffset <= segment.text.length;

  return {
    occurrence,
    vocabularyItem,
    lexicalForm,
    mediaSource,
    transcript,
    segment,
    mediaSourceState,
    transcriptState,
    isHistoricalTranscriptVersion,
    isArchivedContext,
    isLegacyUnlinked: false,
    selectedText: hasValidSlice
      ? segment.text.slice(occurrence.startOffset, occurrence.endOffset)
      : null,
    navigationRef: {
      mediaSourceId: mediaSource.id,
      transcriptId: transcript.id,
      transcriptSegmentId: segment.id,
      segmentIndex: segment.segmentIndex,
      startMs: segment.startMs,
      endMs: segment.endMs,
    },
  };
}

/**
 * Application orchestrator bridging Transcript segments and Vocabulary management.
 *
 * Architectural boundaries:
 * - Enforces active workspace authorization (`assertActiveAuthorizedWorkspace`)
 *   before any repository access.
 * - Delegates atomic vocabulary + occurrence creation/attachment exclusively to
 *   `IVocabularyCaptureRepository` with pre-generated IDs and timestamps.
 * - Keeps `VocabularyOccurrence` immutable and respects archival gates on both
 *   `MediaSource` and `Transcript` while preserving read-only visibility of
 *   existing occurrences after archival and for legacy V1 occurrences.
 */
export class VocabularyTranscriptUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly vocabularyRepository: IVocabularyRepository;
  private readonly vocabularyCaptureRepository: IVocabularyCaptureRepository;
  private readonly mediaSourceRepository: IMediaSourceRepository;
  private readonly transcriptRepository: ITranscriptRepository;
  private readonly transcriptSegmentRepository: ITranscriptSegmentRepository;
  private readonly idGenerator: IIdGenerator;

  public constructor(deps: VocabularyTranscriptUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.vocabularyRepository = deps.vocabularyRepository;
    this.vocabularyCaptureRepository = deps.vocabularyCaptureRepository;
    this.mediaSourceRepository = deps.mediaSourceRepository;
    this.transcriptRepository = deps.transcriptRepository;
    this.transcriptSegmentRepository = deps.transcriptSegmentRepository;
    this.idGenerator = deps.idGenerator;
  }

  public async createVocabularyWithOccurrence(
    input: CreateVocabularyWithOccurrenceInputDto,
  ): Promise<CreateVocabularyWithOccurrenceResultDto> {
    try {
      const parsed = createVocabularyWithOccurrenceInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      let prepared;
      try {
        prepared = prepareLexicalForm(parsed.writtenForm, parsed.language);
      } catch {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          'Written lexical form cannot be empty.',
          'عبارت انگلیسی نمی‌تواند خالی باشد.',
        );
      }

      const nowIso = new Date().toISOString();
      const lexicalFormId = this.idGenerator.nextId();
      const vocabularyItemId = this.idGenerator.nextId();
      const occurrenceId = this.idGenerator.nextId();

      const persisted =
        await this.vocabularyCaptureRepository.captureVocabularyWithOccurrence({
          workspaceId: parsed.workspaceId,
          transcriptId: parsed.transcriptId,
          transcriptSegmentId: parsed.transcriptSegmentId,
          selectedText: parsed.selectedText,
          candidateLexicalForm: {
            id: lexicalFormId,
            writtenForm: prepared.writtenForm,
            normalizedForm: prepared.normalizedForm,
            language: 'en',
            ipa: normalizeNullableText(parsed.ipa),
            createdAtIso: nowIso,
          },
          candidateVocabularyItem: {
            id: vocabularyItemId,
            workspaceId: parsed.workspaceId,
            senseIndex: parsed.senseIndex,
            partOfSpeech: parsed.partOfSpeech.trim(),
            persianMeaning: parsed.persianMeaning.trim(),
            category: parsed.category,
            cefrLevel: parsed.cefrLevel,
            usageNoteFa: normalizeNullableText(parsed.usageNoteFa),
            archive: ACTIVE_ARCHIVE_METADATA,
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          },
          candidateOccurrence: {
            id: occurrenceId,
            workspaceId: parsed.workspaceId,
            transcriptId: parsed.transcriptId,
            transcriptSegmentId: parsed.transcriptSegmentId,
            startOffset: parsed.startOffset,
            endOffset: parsed.endOffset,
            contextSnippetEn: parsed.contextSnippetEn.trim(),
            contextTranslationFa: normalizeNullableText(
              parsed.contextTranslationFa,
            ),
            createdAtIso: nowIso,
          },
          onExistingSense: parsed.onExistingSense,
        });

      const detail = buildOccurrenceDetailDto({
        occurrence: persisted.occurrence,
        vocabularyItem: persisted.vocabularyItem,
        lexicalForm: persisted.lexicalForm,
        mediaSource: persisted.mediaSource,
        transcript: persisted.transcript,
        segment: persisted.segment,
      });

      return {
        status: persisted.occurrenceStatus,
        lexicalFormStatus: persisted.lexicalFormStatus,
        vocabularyItemStatus: persisted.vocabularyItemStatus,
        occurrenceStatus: persisted.occurrenceStatus,
        vocabularyItem: persisted.vocabularyItem,
        lexicalForm: persisted.lexicalForm,
        occurrence: persisted.occurrence,
        detail,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async addOccurrenceToVocabulary(
    input: AddOccurrenceToVocabularyInputDto,
  ): Promise<AddOccurrenceToVocabularyResultDto> {
    try {
      const parsed = addOccurrenceToVocabularyInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const nowIso = new Date().toISOString();
      const persisted =
        await this.vocabularyCaptureRepository.addOccurrenceToExistingVocabulary(
          {
            workspaceId: parsed.workspaceId,
            vocabularyItemId: parsed.vocabularyItemId,
            transcriptId: parsed.transcriptId,
            transcriptSegmentId: parsed.transcriptSegmentId,
            selectedText: parsed.selectedText,
            candidateOccurrence: {
              id: this.idGenerator.nextId(),
              workspaceId: parsed.workspaceId,
              vocabularyItemId: parsed.vocabularyItemId,
              transcriptId: parsed.transcriptId,
              transcriptSegmentId: parsed.transcriptSegmentId,
              startOffset: parsed.startOffset,
              endOffset: parsed.endOffset,
              contextSnippetEn: parsed.contextSnippetEn.trim(),
              contextTranslationFa: normalizeNullableText(
                parsed.contextTranslationFa,
              ),
              createdAtIso: nowIso,
            },
          },
        );

      const detail = buildOccurrenceDetailDto({
        occurrence: persisted.occurrence,
        vocabularyItem: persisted.vocabularyItem,
        lexicalForm: persisted.lexicalForm,
        mediaSource: persisted.mediaSource,
        transcript: persisted.transcript,
        segment: persisted.segment,
      });

      return {
        status: persisted.status,
        occurrence: persisted.occurrence,
        detail,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async listOccurrencesByWorkspace(
    input: ListWorkspaceOccurrencesInputDto,
  ): Promise<WorkspaceOccurrencesPageDto> {
    try {
      const parsed = listWorkspaceOccurrencesInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const occurrences = (
        await this.vocabularyRepository.listOccurrencesByWorkspace(
          parsed.workspaceId,
        )
      ).filter((occ) => occ.workspaceId === parsed.workspaceId);

      const sorted = [...occurrences].sort(compareOccurrencesNewestFirst);
      const offset = parsed.offset ?? 0;
      const pageOccurrences =
        parsed.limit !== undefined
          ? sorted.slice(offset, offset + parsed.limit)
          : sorted.slice(offset);

      if (pageOccurrences.length === 0) {
        return {
          items: [],
          totalCount: sorted.length,
        };
      }

      const [workspaceVocabItems, workspaceMediaSources] = await Promise.all([
        this.vocabularyRepository.listByWorkspace(parsed.workspaceId),
        this.mediaSourceRepository.listByWorkspace(parsed.workspaceId),
      ]);

      const vocabMap = new Map<string, VocabularyItem>();
      for (const item of workspaceVocabItems) {
        if (item.workspaceId === parsed.workspaceId) {
          vocabMap.set(item.id, item);
        }
      }

      const mediaMap = new Map<string, MediaSource>();
      for (const source of workspaceMediaSources) {
        if (source.workspaceId === parsed.workspaceId) {
          mediaMap.set(source.id, source);
        }
      }

      for (const occ of pageOccurrences) {
        if (!vocabMap.has(occ.vocabularyItemId)) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Missing VocabularyItem "${occ.vocabularyItemId}" for VocabularyOccurrence "${occ.id}".`,
            'واژه مرتبط با این رخداد در حافظه محلی یافت نشد.',
            'CORRUPT_RECORD',
          );
        }
      }

      const uniqueLexicalIds = Array.from(
        new Set(
          pageOccurrences.map(
            (occ) => vocabMap.get(occ.vocabularyItemId)!.lexicalFormId,
          ),
        ),
      );
      const uniqueTranscriptIds = Array.from(
        new Set(pageOccurrences.map((occ) => occ.transcriptId)),
      );

      const [lexicalFormsList, transcriptsList] = await Promise.all([
        runInBoundedBatches(
          uniqueLexicalIds,
          BOUNDED_BATCH_SIZE,
          async (lexicalId) => {
            const lf =
              await this.vocabularyRepository.findLexicalFormById(lexicalId);
            if (lf === null) {
              throw new LearningWorkflowError(
                'STORAGE_ERROR',
                `Missing LexicalForm "${lexicalId}".`,
                'فرم نوشتاری واژه در حافظه محلی یافت نشد.',
                'CORRUPT_RECORD',
              );
            }
            return lf;
          },
        ),
        runInBoundedBatches(
          uniqueTranscriptIds,
          BOUNDED_BATCH_SIZE,
          (transcriptId) =>
            this.transcriptRepository.findByWorkspaceAndId(
              parsed.workspaceId,
              transcriptId,
            ),
        ),
      ]);

      const lexicalMap = new Map<string, LexicalForm>();
      for (const lf of lexicalFormsList) {
        lexicalMap.set(lf.id, lf);
      }

      const transcriptMap = new Map<string, Transcript | null>();
      uniqueTranscriptIds.forEach((id, idx) => {
        const found = transcriptsList[idx] ?? null;
        transcriptMap.set(
          id,
          found !== null && found.workspaceId === parsed.workspaceId
            ? found
            : null,
        );
      });

      const resolvedTranscriptIds = Array.from(
        transcriptMap.values(),
      ).filter((t): t is Transcript => t !== null);

      const segmentLists = await runInBoundedBatches(
        resolvedTranscriptIds,
        BOUNDED_BATCH_SIZE,
        (transcript) =>
          this.transcriptSegmentRepository.listByTranscript(
            parsed.workspaceId,
            transcript.id,
          ),
      );

      const segmentMap = new Map<string, TranscriptSegment>();
      for (const segList of segmentLists) {
        for (const seg of segList) {
          if (seg.workspaceId === parsed.workspaceId) {
            segmentMap.set(seg.id, seg);
          }
        }
      }

      // Verify segment lookups for any occurrences whose transcript was null (legacy vs corrupt).
      const orphanSegmentIds = Array.from(
        new Set(
          pageOccurrences
            .filter((occ) => transcriptMap.get(occ.transcriptId) === null)
            .map((occ) => occ.transcriptSegmentId),
        ),
      );

      const orphanSegments = await runInBoundedBatches(
        orphanSegmentIds,
        BOUNDED_BATCH_SIZE,
        (segmentId) =>
          this.transcriptSegmentRepository.findByWorkspaceAndId(
            parsed.workspaceId,
            segmentId,
          ),
      );
      const orphanSegmentMap = new Map<string, TranscriptSegment | null>();
      orphanSegmentIds.forEach((segId, idx) => {
        orphanSegmentMap.set(segId, orphanSegments[idx] ?? null);
      });

      const details: VocabularyOccurrenceDetailDto[] = pageOccurrences.map(
        (occurrence) => {
          const vocabularyItem = vocabMap.get(occurrence.vocabularyItemId)!;
          const lexicalForm = lexicalMap.get(vocabularyItem.lexicalFormId)!;
          const transcript = transcriptMap.get(occurrence.transcriptId) ?? null;

          if (transcript === null) {
            const orphanSegment =
              orphanSegmentMap.get(occurrence.transcriptSegmentId) ?? null;
            if (orphanSegment !== null) {
              throw new LearningWorkflowError(
                'STORAGE_ERROR',
                `VocabularyOccurrence "${occurrence.id}" references missing Transcript "${occurrence.transcriptId}" while TranscriptSegment "${orphanSegment.id}" exists.`,
                'اطلاعات رونوشت مرتبط با این رخداد در حافظه محلی ناسازگار است.',
                'CORRUPT_RECORD',
              );
            }
            return buildOccurrenceDetailDto({
              occurrence,
              vocabularyItem,
              lexicalForm,
              mediaSource: null,
              transcript: null,
              segment: null,
            });
          }

          const mediaSource = mediaMap.get(transcript.mediaSourceId) ?? null;
          if (mediaSource === null) {
            throw new LearningWorkflowError(
              'STORAGE_ERROR',
              `Parent MediaSource "${transcript.mediaSourceId}" for Transcript "${transcript.id}" is missing.`,
              'منبع رسانه مرتبط با این رخداد در حافظه محلی یافت نشد.',
              'CORRUPT_RECORD',
            );
          }

          const segment = segmentMap.get(occurrence.transcriptSegmentId) ?? null;
          if (segment === null || segment.transcriptId !== transcript.id) {
            throw new LearningWorkflowError(
              'STORAGE_ERROR',
              `Referenced TranscriptSegment "${occurrence.transcriptSegmentId}" for Transcript "${transcript.id}" is missing or inconsistent.`,
              'بخش رونوشت مرتبط با این رخداد در حافظه محلی یافت نشد.',
              'CORRUPT_RECORD',
            );
          }

          return buildOccurrenceDetailDto({
            occurrence,
            vocabularyItem,
            lexicalForm,
            mediaSource,
            transcript,
            segment,
          });
        },
      );

      return {
        items: details,
        totalCount: sorted.length,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async listOccurrencesByTranscript(
    input: TranscriptOccurrencesScopeInputDto,
  ): Promise<readonly VocabularyOccurrenceDetailDto[]> {
    try {
      const parsed = transcriptOccurrencesScopeInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const {details} = await this.loadTranscriptOccurrencesContext(
        parsed.workspaceId,
        parsed.transcriptId,
      );
      return details;
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async listOccurrencesBySegment(
    input: SegmentOccurrencesScopeInputDto,
  ): Promise<readonly VocabularyOccurrenceDetailDto[]> {
    try {
      const parsed = segmentOccurrencesScopeInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const segment =
        await this.transcriptSegmentRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          parsed.transcriptSegmentId,
        );
      if (segment === null || segment.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `TranscriptSegment "${parsed.transcriptSegmentId}" was not found in workspace "${parsed.workspaceId}".`,
          'بخش رونوشت مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const [transcript, rawOccurrences] = await Promise.all([
        this.transcriptRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          segment.transcriptId,
        ),
        this.vocabularyRepository.listOccurrencesBySegment(
          parsed.workspaceId,
          segment.id,
        ),
      ]);

      if (transcript === null || transcript.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Parent Transcript "${segment.transcriptId}" for TranscriptSegment "${segment.id}" was not found.`,
          'رونوشت مرتبط با این بخش در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      const mediaSource =
        await this.mediaSourceRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          transcript.mediaSourceId,
        );
      if (
        mediaSource === null ||
        mediaSource.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Parent MediaSource "${transcript.mediaSourceId}" for Transcript "${transcript.id}" was not found.`,
          'منبع رسانه مرتبط با این رونوشت در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      const scopedOccurrences = rawOccurrences
        .filter(
          (occ) =>
            occ.workspaceId === parsed.workspaceId &&
            occ.transcriptSegmentId === segment.id &&
            occ.transcriptId === transcript.id,
        )
        .sort(compareOccurrencesInSegmentOrder);

      if (scopedOccurrences.length === 0) {
        return [];
      }

      const {vocabMap, lexicalMap} =
        await this.loadVocabularyAndLexicalMapsForOccurrences(
          parsed.workspaceId,
          scopedOccurrences,
        );

      return scopedOccurrences.map((occurrence) => {
        const vocabularyItem = vocabMap.get(occurrence.vocabularyItemId)!;
        const lexicalForm = lexicalMap.get(vocabularyItem.lexicalFormId)!;
        return buildOccurrenceDetailDto({
          occurrence,
          vocabularyItem,
          lexicalForm,
          mediaSource,
          transcript,
          segment,
        });
      });
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async findOccurrenceById(
    input: OccurrenceByIdScopeInputDto,
  ): Promise<VocabularyOccurrenceDetailDto> {
    try {
      const parsed = occurrenceByIdScopeInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const occurrence = await this.vocabularyRepository.findOccurrenceById(
        parsed.occurrenceId,
      );
      if (
        occurrence === null ||
        occurrence.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `VocabularyOccurrence "${parsed.occurrenceId}" was not found in workspace "${parsed.workspaceId}".`,
          'رخداد واژه مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const vocabularyItem = await this.vocabularyRepository.findById(
        occurrence.vocabularyItemId,
      );
      if (
        vocabularyItem === null ||
        vocabularyItem.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Missing VocabularyItem "${occurrence.vocabularyItemId}" for VocabularyOccurrence "${occurrence.id}".`,
          'واژه مرتبط با این رخداد در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      const [lexicalForm, transcript, segment] = await Promise.all([
        this.vocabularyRepository.findLexicalFormById(
          vocabularyItem.lexicalFormId,
        ),
        this.transcriptRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          occurrence.transcriptId,
        ),
        this.transcriptSegmentRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          occurrence.transcriptSegmentId,
        ),
      ]);

      if (lexicalForm === null) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Missing LexicalForm "${vocabularyItem.lexicalFormId}".`,
          'فرم نوشتاری واژه در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      if (transcript === null && segment === null) {
        return buildOccurrenceDetailDto({
          occurrence,
          vocabularyItem,
          lexicalForm,
          mediaSource: null,
          transcript: null,
          segment: null,
        });
      }

      if (transcript === null || segment === null) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `VocabularyOccurrence "${occurrence.id}" has partially resolved Transcript/TranscriptSegment references.`,
          'ارجاعات رونوشت مرتبط با این رخداد در حافظه محلی ناسازگار است.',
          'CORRUPT_RECORD',
        );
      }

      if (segment.transcriptId !== transcript.id) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `VocabularyOccurrence "${occurrence.id}" references Transcript "${transcript.id}" and TranscriptSegment "${segment.id}" from another transcript.`,
          'ارجاعات رونوشت و بخش آن در حافظه محلی ناسازگار است.',
          'CORRUPT_RECORD',
        );
      }

      const mediaSource =
        await this.mediaSourceRepository.findByWorkspaceAndId(
          parsed.workspaceId,
          transcript.mediaSourceId,
        );
      if (
        mediaSource === null ||
        mediaSource.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Parent MediaSource "${transcript.mediaSourceId}" for Transcript "${transcript.id}" was not found.`,
          'منبع رسانه مرتبط با این رونوشت در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      return buildOccurrenceDetailDto({
        occurrence,
        vocabularyItem,
        lexicalForm,
        mediaSource,
        transcript,
        segment,
      });
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async listTranscriptVocabularySummary(
    input: TranscriptOccurrencesScopeInputDto,
  ): Promise<TranscriptVocabularySummaryDto> {
    try {
      const parsed = transcriptOccurrencesScopeInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const {mediaSource, transcript, segments, details} =
        await this.loadTranscriptOccurrencesContext(
          parsed.workspaceId,
          parsed.transcriptId,
        );

      const occurrencesBySegmentId = new Map<
        string,
        VocabularyOccurrenceDetailDto[]
      >();
      for (const detail of details) {
        const list =
          occurrencesBySegmentId.get(detail.occurrence.transcriptSegmentId) ??
          [];
        list.push(detail);
        occurrencesBySegmentId.set(detail.occurrence.transcriptSegmentId, list);
      }

      const segmentSummaries: SegmentVocabularyOccurrencesDto[] = segments.map(
        (segment) => ({
          segment,
          occurrences: occurrencesBySegmentId.get(segment.id) ?? [],
        }),
      );

      const itemGroups = new Map<
        string,
        {
          readonly vocabularyItem: VocabularyItem;
          readonly lexicalForm: LexicalForm;
          readonly segmentIds: Set<string>;
          readonly occurrences: VocabularyOccurrenceDetailDto[];
        }
      >();
      for (const detail of details) {
        const existing = itemGroups.get(detail.vocabularyItem.id);
        if (existing === undefined) {
          itemGroups.set(detail.vocabularyItem.id, {
            vocabularyItem: detail.vocabularyItem,
            lexicalForm: detail.lexicalForm,
            segmentIds: new Set([detail.occurrence.transcriptSegmentId]),
            occurrences: [detail],
          });
        } else {
          existing.segmentIds.add(detail.occurrence.transcriptSegmentId);
          existing.occurrences.push(detail);
        }
      }

      const vocabularyItems: TranscriptVocabularySummaryItemDto[] = Array.from(
        itemGroups.values(),
      ).map((group) => ({
        vocabularyItem: group.vocabularyItem,
        lexicalForm: group.lexicalForm,
        occurrenceCount: group.occurrences.length,
        segmentIds: Array.from(group.segmentIds),
        occurrences: group.occurrences,
      }));

      const mediaSourceState = classifyMediaSourceLifecycleState(mediaSource);
      const transcriptState = classifyTranscriptLifecycleState(transcript);
      const isHistoricalTranscriptVersion =
        !transcript.archive.isArchived && !transcript.isActiveVersion;
      const isArchivedContext =
        mediaSource.archive.isArchived || transcript.archive.isArchived;

      return {
        mediaSource,
        mediaSourceState,
        transcript,
        transcriptState,
        isHistoricalTranscriptVersion,
        isArchivedContext,
        canCaptureVocabulary:
          isMediaSourceActive(mediaSource) && !transcript.archive.isArchived,
        totalOccurrenceCount: details.length,
        uniqueVocabularyCount: vocabularyItems.length,
        segments: segmentSummaries,
        vocabularyItems,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  private async loadTranscriptOccurrencesContext(
    workspaceId: string,
    transcriptId: string,
  ): Promise<{
    readonly mediaSource: MediaSource;
    readonly transcript: Transcript;
    readonly segments: readonly TranscriptSegment[];
    readonly details: readonly VocabularyOccurrenceDetailDto[];
  }> {
    const transcript = await this.transcriptRepository.findByWorkspaceAndId(
      workspaceId,
      transcriptId,
    );
    if (transcript === null || transcript.workspaceId !== workspaceId) {
      throw new LearningWorkflowError(
        'NOT_FOUND',
        `Transcript "${transcriptId}" was not found in workspace "${workspaceId}".`,
        'رونوشت مورد نظر در این فضای کار یافت نشد.',
      );
    }

    const [mediaSource, rawSegments, rawOccurrences] = await Promise.all([
      this.mediaSourceRepository.findByWorkspaceAndId(
        workspaceId,
        transcript.mediaSourceId,
      ),
      this.transcriptSegmentRepository.listByTranscript(
        workspaceId,
        transcript.id,
      ),
      this.vocabularyRepository.listOccurrencesByTranscript(
        workspaceId,
        transcript.id,
      ),
    ]);

    if (mediaSource === null || mediaSource.workspaceId !== workspaceId) {
      throw new LearningWorkflowError(
        'STORAGE_ERROR',
        `Parent MediaSource "${transcript.mediaSourceId}" for Transcript "${transcript.id}" was not found in workspace "${workspaceId}".`,
        'منبع رسانه مرتبط با این رونوشت در حافظه محلی یافت نشد.',
        'CORRUPT_RECORD',
      );
    }

    const segments = rawSegments
      .filter(
        (seg) =>
          seg.workspaceId === workspaceId && seg.transcriptId === transcript.id,
      )
      .sort((a, b) =>
        a.segmentIndex !== b.segmentIndex
          ? a.segmentIndex - b.segmentIndex
          : a.id.localeCompare(b.id),
      );

    const segmentMap = new Map<string, TranscriptSegment>();
    for (const seg of segments) {
      segmentMap.set(seg.id, seg);
    }

    const scopedOccurrences = rawOccurrences.filter(
      (occ) =>
        occ.workspaceId === workspaceId && occ.transcriptId === transcript.id,
    );

    if (scopedOccurrences.length === 0) {
      return {
        mediaSource,
        transcript,
        segments,
        details: [],
      };
    }

    for (const occ of scopedOccurrences) {
      if (!segmentMap.has(occ.transcriptSegmentId)) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Referenced TranscriptSegment "${occ.transcriptSegmentId}" for Transcript "${transcript.id}" is missing.`,
          'بخش رونوشت مرتبط با یکی از رخدادهای واژگان در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }
    }

    const {vocabMap, lexicalMap} =
      await this.loadVocabularyAndLexicalMapsForOccurrences(
        workspaceId,
        scopedOccurrences,
      );

    const sortedOccurrences = [...scopedOccurrences].sort((a, b) => {
      const segA = segmentMap.get(a.transcriptSegmentId)!;
      const segB = segmentMap.get(b.transcriptSegmentId)!;
      if (segA.segmentIndex !== segB.segmentIndex) {
        return segA.segmentIndex - segB.segmentIndex;
      }
      return compareOccurrencesInSegmentOrder(a, b);
    });

    const details = sortedOccurrences.map((occurrence) => {
      const vocabularyItem = vocabMap.get(occurrence.vocabularyItemId)!;
      const lexicalForm = lexicalMap.get(vocabularyItem.lexicalFormId)!;
      const segment = segmentMap.get(occurrence.transcriptSegmentId)!;
      return buildOccurrenceDetailDto({
        occurrence,
        vocabularyItem,
        lexicalForm,
        mediaSource,
        transcript,
        segment,
      });
    });

    return {
      mediaSource,
      transcript,
      segments,
      details,
    };
  }

  private async loadVocabularyAndLexicalMapsForOccurrences(
    workspaceId: string,
    occurrences: readonly VocabularyOccurrence[],
  ): Promise<{
    readonly vocabMap: ReadonlyMap<string, VocabularyItem>;
    readonly lexicalMap: ReadonlyMap<string, LexicalForm>;
  }> {
    const uniqueVocabIds = Array.from(
      new Set(occurrences.map((occ) => occ.vocabularyItemId)),
    );

    const vocabItems = await runInBoundedBatches(
      uniqueVocabIds,
      BOUNDED_BATCH_SIZE,
      async (vocabId) => {
        const item = await this.vocabularyRepository.findById(vocabId);
        if (item === null || item.workspaceId !== workspaceId) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Missing VocabularyItem "${vocabId}" in workspace "${workspaceId}".`,
            'واژه مرتبط با رخداد در حافظه محلی یافت نشد.',
            'CORRUPT_RECORD',
          );
        }
        return item;
      },
    );

    const vocabMap = new Map<string, VocabularyItem>();
    for (const item of vocabItems) {
      vocabMap.set(item.id, item);
    }

    const uniqueLexicalIds = Array.from(
      new Set(vocabItems.map((item) => item.lexicalFormId)),
    );
    const lexicalForms = await runInBoundedBatches(
      uniqueLexicalIds,
      BOUNDED_BATCH_SIZE,
      async (lexicalId) => {
        const lf =
          await this.vocabularyRepository.findLexicalFormById(lexicalId);
        if (lf === null) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Missing LexicalForm "${lexicalId}".`,
            'فرم نوشتاری واژه در حافظه محلی یافت نشد.',
            'CORRUPT_RECORD',
          );
        }
        return lf;
      },
    );

    const lexicalMap = new Map<string, LexicalForm>();
    for (const lf of lexicalForms) {
      lexicalMap.set(lf.id, lf);
    }

    return {vocabMap, lexicalMap};
  }
}
