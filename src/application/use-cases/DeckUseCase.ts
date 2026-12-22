import {
  ACTIVE_ARCHIVE_METADATA,
  isFlashcardActive,
  type Deck,
  type IAuthRepository,
  type IDeckRepository,
  type IFlashcardRepository,
} from '../../domain';
import {
  archiveDeckInputSchema,
  createDeckInputSchema,
  updateDeckInputSchema,
  type ArchiveDeckInputDto,
  type CreateDeckInputDto,
  type DeckSummaryDto,
  type UpdateDeckInputDto,
} from '../dto/StudyDto';
import type {IIdGenerator} from '../services/IIdGenerator';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';

export interface DeckUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly deckRepository: IDeckRepository;
  readonly flashcardRepository: IFlashcardRepository;
  readonly idGenerator: IIdGenerator;
}

/**
 * Application use case governing workspace-scoped Deck management,
 * active Flashcard counts, and non-destructive Deck archiving.
 */
export class DeckUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly deckRepository: IDeckRepository;
  private readonly flashcardRepository: IFlashcardRepository;
  private readonly idGenerator: IIdGenerator;

  public constructor(deps: DeckUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.deckRepository = deps.deckRepository;
    this.flashcardRepository = deps.flashcardRepository;
    this.idGenerator = deps.idGenerator;
  }

  public async listWorkspaceDecks(
    workspaceId: string,
  ): Promise<readonly DeckSummaryDto[]> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);

      const [decks, flashcards, reviewLogs] = await Promise.all([
        this.deckRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listReviewLogsByWorkspace(workspaceId),
      ]);

      const reviewCountsByCard = new Map<string, number>();
      for (const log of reviewLogs) {
        reviewCountsByCard.set(
          log.flashcardId,
          (reviewCountsByCard.get(log.flashcardId) ?? 0) + 1,
        );
      }

      const statsByDeck = new Map<
        string,
        {active: number; archived: number; total: number; reviewLogs: number}
      >();
      for (const card of flashcards) {
        const current = statsByDeck.get(card.deckId) ?? {
          active: 0,
          archived: 0,
          total: 0,
          reviewLogs: 0,
        };
        const active = isFlashcardActive(card);
        statsByDeck.set(card.deckId, {
          active: current.active + (active ? 1 : 0),
          archived: current.archived + (active ? 0 : 1),
          total: current.total + 1,
          reviewLogs:
            current.reviewLogs + (reviewCountsByCard.get(card.id) ?? 0),
        });
      }

      return decks.map((deck) => {
        const stats = statsByDeck.get(deck.id) ?? {
          active: 0,
          archived: 0,
          total: 0,
          reviewLogs: 0,
        };
        return {
          deck,
          activeFlashcardCount: stats.active,
          archivedFlashcardCount: stats.archived,
          totalFlashcardCount: stats.total,
          reviewLogCount: stats.reviewLogs,
        };
      });
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async getDeckDetails(
    workspaceId: string,
    deckId: string,
  ): Promise<DeckSummaryDto> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);
      if (deckId.trim().length === 0) {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          'deckId must be non-empty.',
          'شناسه دسته معتبر نیست.',
        );
      }

      const deck = await this.deckRepository.findByWorkspaceAndId(
        workspaceId,
        deckId,
      );
      if (deck === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Deck "${deckId}" was not found in workspace "${workspaceId}".`,
          'دسته مورد نظر در این فضای کار یافت نشد.',
        );
      }

      const [cards, reviewLogs] = await Promise.all([
        this.flashcardRepository.listByWorkspace(workspaceId),
        this.flashcardRepository.listReviewLogsByWorkspace(workspaceId),
      ]);

      const deckCards = cards.filter((card) => card.deckId === deck.id);
      const deckCardIds = new Set(deckCards.map((card) => card.id));
      const activeFlashcardCount = deckCards.filter((card) =>
        isFlashcardActive(card),
      ).length;

      return {
        deck,
        activeFlashcardCount,
        archivedFlashcardCount: deckCards.length - activeFlashcardCount,
        totalFlashcardCount: deckCards.length,
        reviewLogCount: reviewLogs.filter((log) =>
          deckCardIds.has(log.flashcardId),
        ).length,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async createDeck(input: CreateDeckInputDto): Promise<DeckSummaryDto> {
    try {
      const parsed = createDeckInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const nowIso = new Date().toISOString();
      const deck = await this.deckRepository.saveDeck({
        id: this.idGenerator.nextId(),
        workspaceId: parsed.workspaceId,
        title: parsed.title.trim(),
        description: parsed.description.trim(),
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      });

      return {
        deck,
        activeFlashcardCount: 0,
        archivedFlashcardCount: 0,
        totalFlashcardCount: 0,
        reviewLogCount: 0,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async updateDeck(input: UpdateDeckInputDto): Promise<Deck> {
    try {
      const parsed = updateDeckInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const existing = await this.deckRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.deckId,
      );
      if (existing === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Deck "${parsed.deckId}" was not found in workspace "${parsed.workspaceId}".`,
          'دسته مورد نظر برای ویرایش یافت نشد.',
        );
      }

      return this.deckRepository.saveDeck({
        ...existing,
        title: parsed.title.trim(),
        description: parsed.description.trim(),
        updatedAtIso: new Date().toISOString(),
      });
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async archiveDeck(input: ArchiveDeckInputDto): Promise<Deck> {
    try {
      const parsed = archiveDeckInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const archived = await this.deckRepository.archiveDeck(
        parsed.workspaceId,
        parsed.deckId,
        new Date().toISOString(),
      );
      if (archived === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Deck "${parsed.deckId}" was not found in workspace "${parsed.workspaceId}".`,
          'دسته مورد نظر برای بایگانی یافت نشد.',
        );
      }

      return archived;
    } catch (error) {
      throw wrapLearningError(error);
    }
  }
}
