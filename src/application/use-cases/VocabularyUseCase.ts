import {
  ACTIVE_ARCHIVE_METADATA,
  prepareLexicalForm,
  type IAuthRepository,
  type IFlashcardRepository,
  type IVocabularyRepository,
  type LexicalForm,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import {
  archiveVocabularyInputSchema,
  createVocabularyInputSchema,
  updateVocabularyInputSchema,
  type ArchiveVocabularyInputDto,
  type CreateVocabularyInputDto,
  type UpdateVocabularyInputDto,
  type VocabularyArchiveImpactDto,
  type VocabularyEntryDto,
} from '../dto/StudyDto';
import type {IIdGenerator} from '../services/IIdGenerator';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';

export interface VocabularyUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly vocabularyRepository: IVocabularyRepository;
  readonly flashcardRepository: IFlashcardRepository;
  readonly idGenerator: IIdGenerator;
}

function normalizeNullableText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Application use case governing workspace-scoped VocabularyItem management
 * while preserving LexicalForm normalization, multi-sense isolation, and
 * non-destructive archiving.
 */
export class VocabularyUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly vocabularyRepository: IVocabularyRepository;
  private readonly flashcardRepository: IFlashcardRepository;
  private readonly idGenerator: IIdGenerator;

  public constructor(deps: VocabularyUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.vocabularyRepository = deps.vocabularyRepository;
    this.flashcardRepository = deps.flashcardRepository;
    this.idGenerator = deps.idGenerator;
  }

  public async listWorkspaceVocabulary(
    workspaceId: string,
  ): Promise<readonly VocabularyEntryDto[]> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);

      const [items, flashcards, reviewLogs] = await Promise.all([
        this.vocabularyRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listReviewLogsByWorkspace(workspaceId),
      ]);

      const reviewCountByFlashcard = new Map<string, number>();
      for (const log of reviewLogs) {
        reviewCountByFlashcard.set(
          log.flashcardId,
          (reviewCountByFlashcard.get(log.flashcardId) ?? 0) + 1,
        );
      }

      const cardStatsByVocab = new Map<
        string,
        {total: number; active: number; reviewLogCount: number}
      >();
      for (const card of flashcards) {
        const current = cardStatsByVocab.get(card.vocabularyItemId) ?? {
          total: 0,
          active: 0,
          reviewLogCount: 0,
        };
        cardStatsByVocab.set(card.vocabularyItemId, {
          total: current.total + 1,
          active: current.active + (card.archive.isArchived ? 0 : 1),
          reviewLogCount:
            current.reviewLogCount +
            (reviewCountByFlashcard.get(card.id) ?? 0),
        });
      }

      const lexicalFormCache = new Map<string, LexicalForm>();
      const entries: VocabularyEntryDto[] = [];

      for (const item of items) {
        let lexicalForm = lexicalFormCache.get(item.lexicalFormId);
        if (lexicalForm === undefined) {
          const found = await this.vocabularyRepository.findLexicalFormById(
            item.lexicalFormId,
          );
          if (found === null) {
            throw new LearningWorkflowError(
              'STORAGE_ERROR',
              `Missing LexicalForm "${item.lexicalFormId}" for VocabularyItem "${item.id}".`,
              'فرم نوشتاری مرتبط با این واژه در حافظه محلی یافت نشد.',
              'CORRUPT_RECORD',
            );
          }
          lexicalForm = found;
          lexicalFormCache.set(item.lexicalFormId, found);
        }

        const occurrences = (
          await this.vocabularyRepository.listOccurrencesByVocabularyItem(item.id)
        ).filter((occ) => occ.workspaceId === workspaceId);

        const stats = cardStatsByVocab.get(item.id) ?? {
          total: 0,
          active: 0,
          reviewLogCount: 0,
        };

        entries.push({
          item,
          lexicalForm,
          occurrences,
          flashcardCount: stats.total,
          activeFlashcardCount: stats.active,
          reviewLogCount: stats.reviewLogCount,
        });
      }

      return entries;
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async getVocabularyDetails(
    workspaceId: string,
    vocabularyItemId: string,
  ): Promise<VocabularyEntryDto> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);
      if (vocabularyItemId.trim().length === 0) {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          'vocabularyItemId must be non-empty.',
          'شناسه واژه معتبر نیست.',
        );
      }

      const item = await this.vocabularyRepository.findById(vocabularyItemId);
      if (item === null || item.workspaceId !== workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `VocabularyItem "${vocabularyItemId}" was not found in workspace "${workspaceId}".`,
          'واژه مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const [lexicalForm, occurrences, flashcards, reviewLogs] =
        await Promise.all([
          this.vocabularyRepository.findLexicalFormById(item.lexicalFormId),
          this.vocabularyRepository.listOccurrencesByVocabularyItem(item.id),
          this.flashcardRepository.listByWorkspace(workspaceId),
          this.flashcardRepository.listReviewLogsByWorkspace(workspaceId),
        ]);

      if (lexicalForm === null) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Missing LexicalForm "${item.lexicalFormId}".`,
          'فرم نوشتاری واژه در حافظه محلی یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      const relatedCards = flashcards.filter(
        (card) => card.vocabularyItemId === item.id,
      );
      const relatedCardIds = new Set(relatedCards.map((card) => card.id));
      const reviewLogCount = reviewLogs.filter((log) =>
        relatedCardIds.has(log.flashcardId),
      ).length;

      return {
        item,
        lexicalForm,
        occurrences: occurrences.filter((occ) => occ.workspaceId === workspaceId),
        flashcardCount: relatedCards.length,
        activeFlashcardCount: relatedCards.filter(
          (card) => !card.archive.isArchived,
        ).length,
        reviewLogCount,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async suggestNextSenseIndex(
    workspaceId: string,
    writtenForm: string,
  ): Promise<{
    readonly normalizedForm: string;
    readonly existingSenses: readonly number[];
    readonly suggestedSenseIndex: number;
  }> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);
      const prepared = prepareLexicalForm(writtenForm, 'en');
      const existingLexical =
        await this.vocabularyRepository.findLexicalFormByNormalized(
          prepared.normalizedForm,
        );
      if (existingLexical === null) {
        return {
          normalizedForm: prepared.normalizedForm,
          existingSenses: [],
          suggestedSenseIndex: 1,
        };
      }

      const workspaceItems =
        await this.vocabularyRepository.listByWorkspace(workspaceId);
      const existingSenses = workspaceItems
        .filter((item) => item.lexicalFormId === existingLexical.id)
        .map((item) => item.senseIndex)
        .sort((a, b) => a - b);

      const maxSense =
        existingSenses.length > 0 ? existingSenses[existingSenses.length - 1] : 0;

      return {
        normalizedForm: prepared.normalizedForm,
        existingSenses,
        suggestedSenseIndex: maxSense + 1,
      };
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'Lexical form cannot be empty'
      ) {
        return {
          normalizedForm: '',
          existingSenses: [],
          suggestedSenseIndex: 1,
        };
      }
      throw wrapLearningError(error);
    }
  }

  public async createVocabularyItem(
    input: CreateVocabularyInputDto,
  ): Promise<VocabularyEntryDto> {
    try {
      const parsed = createVocabularyInputSchema.parse(input);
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
      let lexicalForm =
        await this.vocabularyRepository.findLexicalFormByNormalized(
          prepared.normalizedForm,
        );

      const requestedIpa = normalizeNullableText(parsed.ipa);
      if (lexicalForm === null) {
        lexicalForm = await this.vocabularyRepository.saveLexicalForm({
          id: this.idGenerator.nextId(),
          writtenForm: prepared.writtenForm,
          normalizedForm: prepared.normalizedForm,
          language: 'en',
          ipa: requestedIpa,
          createdAtIso: nowIso,
        });
      }

      const existingSense =
        await this.vocabularyRepository.findByWorkspaceAndLexicalSense(
          parsed.workspaceId,
          lexicalForm.id,
          parsed.senseIndex,
        );
      if (existingSense !== null) {
        throw new LearningWorkflowError(
          'DUPLICATE_VOCABULARY_SENSE',
          `VocabularyItem already exists for (${parsed.workspaceId}, ${lexicalForm.id}, ${parsed.senseIndex}).`,
          `برای واژه «${lexicalForm.writtenForm}» شماره معنای ${parsed.senseIndex} قبلاً در این فضای کار ثبت شده است. برای معنای متفاوت شماره معنای جدیدی وارد کنید.`,
        );
      }

      const createdItem: VocabularyItem =
        await this.vocabularyRepository.saveVocabularyItem({
          id: this.idGenerator.nextId(),
          workspaceId: parsed.workspaceId,
          lexicalFormId: lexicalForm.id,
          senseIndex: parsed.senseIndex,
          partOfSpeech: parsed.partOfSpeech.trim(),
          persianMeaning: parsed.persianMeaning.trim(),
          category: parsed.category,
          cefrLevel: parsed.cefrLevel,
          usageNoteFa: normalizeNullableText(parsed.usageNoteFa),
          archive: ACTIVE_ARCHIVE_METADATA,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        });

      return {
        item: createdItem,
        lexicalForm,
        occurrences: [],
        flashcardCount: 0,
        activeFlashcardCount: 0,
        reviewLogCount: 0,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async updateVocabularyItem(
    input: UpdateVocabularyInputDto,
  ): Promise<VocabularyEntryDto> {
    try {
      const parsed = updateVocabularyInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const existing = await this.vocabularyRepository.findById(
        parsed.vocabularyItemId,
      );
      if (existing === null || existing.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `VocabularyItem "${parsed.vocabularyItemId}" was not found in workspace "${parsed.workspaceId}".`,
          'واژه مورد نظر برای ویرایش یافت نشد.',
        );
      }

      const collidingSense =
        await this.vocabularyRepository.findByWorkspaceAndLexicalSense(
          parsed.workspaceId,
          existing.lexicalFormId,
          parsed.senseIndex,
        );
      if (collidingSense !== null && collidingSense.id !== existing.id) {
        throw new LearningWorkflowError(
          'DUPLICATE_VOCABULARY_SENSE',
          `Sense ${parsed.senseIndex} already exists for lexicalForm "${existing.lexicalFormId}" in workspace "${parsed.workspaceId}".`,
          `شماره معنای ${parsed.senseIndex} برای این واژه قبلاً ثبت شده است و امکان ادغام دو معنا وجود ندارد.`,
        );
      }

      const nowIso = new Date().toISOString();
      const savedItem = await this.vocabularyRepository.saveVocabularyItem({
        ...existing,
        senseIndex: parsed.senseIndex,
        partOfSpeech: parsed.partOfSpeech.trim(),
        persianMeaning: parsed.persianMeaning.trim(),
        category: parsed.category,
        cefrLevel: parsed.cefrLevel,
        usageNoteFa: normalizeNullableText(parsed.usageNoteFa),
        updatedAtIso: nowIso,
      });

      const lexicalForm = await this.vocabularyRepository.findLexicalFormById(
        savedItem.lexicalFormId,
      );
      if (lexicalForm === null) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Missing LexicalForm "${savedItem.lexicalFormId}".`,
          'فرم نوشتاری واژه یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      const [occurrences, flashcards, reviewLogs] = await Promise.all([
        this.vocabularyRepository.listOccurrencesByVocabularyItem(savedItem.id),
        this.flashcardRepository.listByWorkspace(parsed.workspaceId),
        this.flashcardRepository.listReviewLogsByWorkspace(parsed.workspaceId),
      ]);

      const relatedCards = flashcards.filter(
        (card) => card.vocabularyItemId === savedItem.id,
      );
      const relatedCardIds = new Set(relatedCards.map((card) => card.id));

      return {
        item: savedItem,
        lexicalForm,
        occurrences: occurrences.filter(
          (occ): occ is VocabularyOccurrence =>
            occ.workspaceId === parsed.workspaceId,
        ),
        flashcardCount: relatedCards.length,
        activeFlashcardCount: relatedCards.filter(
          (card) => !card.archive.isArchived,
        ).length,
        reviewLogCount: reviewLogs.filter((log) =>
          relatedCardIds.has(log.flashcardId),
        ).length,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async inspectArchiveImpact(
    workspaceId: string,
    vocabularyItemId: string,
  ): Promise<VocabularyArchiveImpactDto> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);
      const item = await this.vocabularyRepository.findById(vocabularyItemId);
      if (item === null || item.workspaceId !== workspaceId) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `VocabularyItem "${vocabularyItemId}" was not found.`,
          'واژه مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const [occurrences, flashcards, reviewLogs] = await Promise.all([
        this.vocabularyRepository.listOccurrencesByVocabularyItem(item.id),
        this.flashcardRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listReviewLogsByWorkspace(workspaceId),
      ]);

      const relatedCards = flashcards.filter(
        (card) => card.vocabularyItemId === item.id,
      );
      const relatedCardIds = new Set(relatedCards.map((card) => card.id));

      return {
        vocabularyItemId: item.id,
        flashcardCount: relatedCards.length,
        activeFlashcardCount: relatedCards.filter(
          (card) => !card.archive.isArchived,
        ).length,
        occurrenceCount: occurrences.filter(
          (occ) => occ.workspaceId === workspaceId,
        ).length,
        reviewLogCount: reviewLogs.filter((log) =>
          relatedCardIds.has(log.flashcardId),
        ).length,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async archiveVocabularyItem(
    input: ArchiveVocabularyInputDto,
  ): Promise<VocabularyItem> {
    try {
      const parsed = archiveVocabularyInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const archived = await this.vocabularyRepository.archiveVocabularyItem(
        parsed.workspaceId,
        parsed.vocabularyItemId,
        new Date().toISOString(),
      );
      if (archived === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `VocabularyItem "${parsed.vocabularyItemId}" was not found in workspace "${parsed.workspaceId}".`,
          'واژه مورد نظر برای بایگانی یافت نشد.',
        );
      }

      return archived;
    } catch (error) {
      throw wrapLearningError(error);
    }
  }
}
