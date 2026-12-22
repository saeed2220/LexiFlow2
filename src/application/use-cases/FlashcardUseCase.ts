import {
  ACTIVE_ARCHIVE_METADATA,
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  type Deck,
  type Flashcard,
  type IAuthRepository,
  type IDeckRepository,
  type IFlashcardRepository,
  type IVocabularyRepository,
  type LexicalForm,
  type SchedulingState,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import {
  archiveFlashcardInputSchema,
  createFlashcardInputSchema,
  updateFlashcardInputSchema,
  type ArchiveFlashcardInputDto,
  type CreateFlashcardInputDto,
  type FlashcardDetailDto,
  type UpdateFlashcardInputDto,
} from '../dto/StudyDto';
import type {IIdGenerator} from '../services/IIdGenerator';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';

export interface FlashcardUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly flashcardRepository: IFlashcardRepository;
  readonly deckRepository: IDeckRepository;
  readonly vocabularyRepository: IVocabularyRepository;
  readonly idGenerator: IIdGenerator;
}

/**
 * Application use case governing Flashcard creation, Deck filtering,
 * occurrence association updates, and non-destructive archiving while
 * preserving the 1-active-card-per-(vocabularyItemId, deckId) invariant.
 */
export class FlashcardUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly flashcardRepository: IFlashcardRepository;
  private readonly deckRepository: IDeckRepository;
  private readonly vocabularyRepository: IVocabularyRepository;
  private readonly idGenerator: IIdGenerator;

  public constructor(deps: FlashcardUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.flashcardRepository = deps.flashcardRepository;
    this.deckRepository = deps.deckRepository;
    this.vocabularyRepository = deps.vocabularyRepository;
    this.idGenerator = deps.idGenerator;
  }

  public async listWorkspaceFlashcards(
    workspaceId: string,
    filter?: {readonly deckId?: string},
  ): Promise<readonly FlashcardDetailDto[]> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);

      const deckIdFilter = filter?.deckId?.trim();
      if (deckIdFilter !== undefined && deckIdFilter.length > 0) {
        const ownedDeck = await this.deckRepository.findByWorkspaceAndId(
          workspaceId,
          deckIdFilter,
        );
        if (ownedDeck === null) {
          return [];
        }
      }

      const [cards, decks, vocabItems, reviewLogs, schedulingStates] =
        await Promise.all([
          this.flashcardRepository.listByWorkspace(workspaceId),
          this.deckRepository.listByWorkspace(workspaceId),
          this.vocabularyRepository.listByWorkspace(workspaceId),
          this.flashcardRepository.listReviewLogsByWorkspace(workspaceId),
          this.flashcardRepository.listSchedulingStatesByWorkspace(workspaceId),
        ]);

      const deckMap = new Map<string, Deck>(decks.map((d) => [d.id, d]));
      const vocabMap = new Map<string, VocabularyItem>(
        vocabItems.map((v) => [v.id, v]),
      );
      const schedulingMap = new Map<string, SchedulingState>(
        schedulingStates.map((s) => [s.flashcardId, s]),
      );

      const reviewCountMap = new Map<string, number>();
      for (const log of reviewLogs) {
        reviewCountMap.set(
          log.flashcardId,
          (reviewCountMap.get(log.flashcardId) ?? 0) + 1,
        );
      }

      const scopedCards =
        deckIdFilter !== undefined && deckIdFilter.length > 0
          ? cards.filter((card) => card.deckId === deckIdFilter)
          : cards;

      if (scopedCards.length === 0) {
        return [];
      }

      const resolvedEntries: Array<{
        readonly flashcard: Flashcard;
        readonly deck: Deck;
        readonly vocabularyItem: VocabularyItem;
      }> = [];
      const lexicalFormIds: string[] = [];
      const seenLexicalFormIds = new Set<string>();

      for (const flashcard of scopedCards) {
        const deck = deckMap.get(flashcard.deckId);
        const vocabularyItem = vocabMap.get(flashcard.vocabularyItemId);
        if (deck === undefined || vocabularyItem === undefined) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Flashcard "${flashcard.id}" references missing Deck or VocabularyItem in workspace "${workspaceId}".`,
            'ارتباط فلش‌کارت با دسته یا واژه در حافظه محلی ناسازگار است.',
            'CORRUPT_RECORD',
          );
        }
        if (!seenLexicalFormIds.has(vocabularyItem.lexicalFormId)) {
          seenLexicalFormIds.add(vocabularyItem.lexicalFormId);
          lexicalFormIds.push(vocabularyItem.lexicalFormId);
        }
        resolvedEntries.push({flashcard, deck, vocabularyItem});
      }

      const [lexicalForms, workspaceOccurrences] = await Promise.all([
        this.vocabularyRepository.listLexicalFormsByIds(lexicalFormIds),
        this.vocabularyRepository.listOccurrencesByWorkspace(workspaceId),
      ]);

      const lexicalFormMap = new Map<string, LexicalForm>(
        lexicalForms.map((lf) => [lf.id, lf]),
      );

      const occurrencesByVocabMap = new Map<string, VocabularyOccurrence[]>();
      for (const occ of workspaceOccurrences) {
        if (occ.workspaceId !== workspaceId) {
          continue;
        }
        const existing = occurrencesByVocabMap.get(occ.vocabularyItemId);
        if (existing !== undefined) {
          existing.push(occ);
        } else {
          occurrencesByVocabMap.set(occ.vocabularyItemId, [occ]);
        }
      }

      const results: FlashcardDetailDto[] = [];
      for (const {flashcard, deck, vocabularyItem} of resolvedEntries) {
        const lexicalForm = lexicalFormMap.get(vocabularyItem.lexicalFormId);
        if (lexicalForm === undefined) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Missing LexicalForm "${vocabularyItem.lexicalFormId}".`,
            'فرم نوشتاری مرتبط با واژه یافت نشد.',
            'CORRUPT_RECORD',
          );
        }

        const availableOccurrences =
          occurrencesByVocabMap.get(vocabularyItem.id) ?? [];

        const primaryOccurrence =
          flashcard.primaryOccurrenceId !== null
            ? (availableOccurrences.find(
                (occ) => occ.id === flashcard.primaryOccurrenceId,
              ) ?? null)
            : null;

        const schedulingState = schedulingMap.get(flashcard.id) ?? null;

        results.push({
          flashcard,
          deck,
          vocabularyItem,
          lexicalForm,
          primaryOccurrence,
          availableOccurrences,
          schedulingState,
          reviewLogCount: reviewCountMap.get(flashcard.id) ?? 0,
        });
      }

      return results;
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async createFlashcard(
    input: CreateFlashcardInputDto,
  ): Promise<FlashcardDetailDto> {
    try {
      const parsed = createFlashcardInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const [deck, vocabularyItem] = await Promise.all([
        this.deckRepository.findById(parsed.deckId),
        this.vocabularyRepository.findById(parsed.vocabularyItemId),
      ]);

      if (deck === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Deck "${parsed.deckId}" was not found.`,
          'دسته انتخاب‌شده یافت نشد.',
        );
      }
      if (deck.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'CROSS_WORKSPACE_REFERENCE',
          `Deck "${parsed.deckId}" belongs to another workspace.`,
          'امکان ساخت فلش‌کارت در دسته‌ای از فضای کار دیگر وجود ندارد.',
        );
      }
      if (deck.archive.isArchived) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Deck "${parsed.deckId}" is archived.`,
          'امکان افزودن فلش‌کارت جدید به دسته بایگانی‌شده وجود ندارد.',
        );
      }

      if (vocabularyItem === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `VocabularyItem "${parsed.vocabularyItemId}" was not found.`,
          'واژه انتخاب‌شده یافت نشد.',
        );
      }
      if (vocabularyItem.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'CROSS_WORKSPACE_REFERENCE',
          `VocabularyItem "${parsed.vocabularyItemId}" belongs to another workspace.`,
          'امکان ساخت فلش‌کارت از واژه‌ای در فضای کار دیگر وجود ندارد.',
        );
      }
      if (vocabularyItem.archive.isArchived) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `VocabularyItem "${parsed.vocabularyItemId}" is archived.`,
          'امکان ساخت فلش‌کارت جدید برای واژه بایگانی‌شده وجود ندارد.',
        );
      }

      const occurrences = (
        await this.vocabularyRepository.listOccurrencesByVocabularyItem(
          vocabularyItem.id,
        )
      ).filter((occ) => occ.workspaceId === parsed.workspaceId);

      let primaryOccurrence: VocabularyOccurrence | null = null;
      if (parsed.primaryOccurrenceId !== null) {
        primaryOccurrence =
          occurrences.find((occ) => occ.id === parsed.primaryOccurrenceId) ??
          null;
        if (primaryOccurrence === null) {
          throw new LearningWorkflowError(
            'INVALID_INPUT',
            `primaryOccurrenceId "${parsed.primaryOccurrenceId}" is not valid for vocabulary "${vocabularyItem.id}".`,
            'شاهد متنی انتخاب‌شده متعلق به این واژه در فضای کار فعال نیست.',
          );
        }
      }

      const lexicalForm = await this.vocabularyRepository.findLexicalFormById(
        vocabularyItem.lexicalFormId,
      );
      if (lexicalForm === null) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Missing LexicalForm "${vocabularyItem.lexicalFormId}".`,
          'فرم نوشتاری واژه یافت نشد.',
          'CORRUPT_RECORD',
        );
      }

      const nowIso = new Date().toISOString();
      const flashcardId = this.idGenerator.nextId();
      const schedulingStateId = this.idGenerator.nextId();

      const createResult =
        await this.flashcardRepository.createFlashcardWithSchedulingState({
          flashcard: {
            id: flashcardId,
            workspaceId: parsed.workspaceId,
            deckId: deck.id,
            vocabularyItemId: vocabularyItem.id,
            primaryOccurrenceId: parsed.primaryOccurrenceId,
            archive: ACTIVE_ARCHIVE_METADATA,
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          },
          initialSchedulingState: {
            id: schedulingStateId,
            workspaceId: parsed.workspaceId,
            flashcardId,
            algorithm: FSRS6_ALGORITHM_ID,
            schedulingEpoch: 0,
            snapshot: createInitialFsrsSnapshot(nowIso),
            updatedAtIso: nowIso,
          },
        });

      if (createResult.status === 'rejected') {
        const messageFa =
          createResult.code === 'DUPLICATE_ACTIVE_FLASHCARD'
            ? 'برای این واژه در دسته انتخاب‌شده هم‌اکنون یک فلش‌کارت فعال وجود دارد. برای ساخت کارت جدید ابتدا کارت قبلی را بایگانی کنید یا دسته دیگری انتخاب کنید.'
            : createResult.code === 'ARCHIVED_TARGET_NOT_ALLOWED'
              ? createResult.target === 'deck'
                ? 'امکان افزودن فلش‌کارت جدید به دسته بایگانی‌شده وجود ندارد.'
                : 'امکان ساخت فلش‌کارت جدید برای واژه بایگانی‌شده وجود ندارد.'
              : createResult.code === 'CROSS_WORKSPACE_REFERENCE'
                ? 'امکان ارجاع به رکوردی از فضای کار دیگر وجود ندارد.'
                : createResult.code === 'NOT_FOUND'
                  ? 'دسته یا واژه انتخاب‌شده یافت نشد.'
                  : 'اطلاعات ساخت فلش‌کارت معتبر نیست.';
        throw new LearningWorkflowError(
          createResult.code,
          createResult.message,
          messageFa,
        );
      }

      return {
        flashcard: createResult.flashcard,
        deck,
        vocabularyItem,
        lexicalForm,
        primaryOccurrence,
        availableOccurrences: occurrences,
        schedulingState: createResult.schedulingState,
        reviewLogCount: 0,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async updateFlashcard(
    input: UpdateFlashcardInputDto,
  ): Promise<Flashcard> {
    try {
      const parsed = updateFlashcardInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const existing = await this.flashcardRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.flashcardId,
      );
      if (existing === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Flashcard "${parsed.flashcardId}" was not found in workspace "${parsed.workspaceId}".`,
          'فلش‌کارت مورد نظر برای ویرایش یافت نشد.',
        );
      }

      if (parsed.primaryOccurrenceId !== null) {
        const occurrences =
          await this.vocabularyRepository.listOccurrencesByVocabularyItem(
            existing.vocabularyItemId,
          );
        const match = occurrences.find(
          (occ) =>
            occ.id === parsed.primaryOccurrenceId &&
            occ.workspaceId === parsed.workspaceId,
        );
        if (match === undefined) {
          throw new LearningWorkflowError(
            'INVALID_INPUT',
            `primaryOccurrenceId "${parsed.primaryOccurrenceId}" is not valid for Flashcard "${existing.id}".`,
            'شاهد متنی انتخاب‌شده با این واژه و فضای کار هم‌خوانی ندارد.',
          );
        }
      }

      return this.flashcardRepository.saveFlashcard({
        ...existing,
        primaryOccurrenceId: parsed.primaryOccurrenceId,
        updatedAtIso: new Date().toISOString(),
      });
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async archiveFlashcard(
    input: ArchiveFlashcardInputDto,
  ): Promise<Flashcard> {
    try {
      const parsed = archiveFlashcardInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const archived = await this.flashcardRepository.archiveFlashcard(
        parsed.workspaceId,
        parsed.flashcardId,
        new Date().toISOString(),
      );
      if (archived === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Flashcard "${parsed.flashcardId}" was not found in workspace "${parsed.workspaceId}".`,
          'فلش‌کارت مورد نظر برای بایگانی یافت نشد.',
        );
      }

      return archived;
    } catch (error) {
      throw wrapLearningError(error);
    }
  }
}
