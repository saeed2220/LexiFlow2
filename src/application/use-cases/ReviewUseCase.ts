import {
  classifyDueReviewQueueTier,
  compareDueReviewQueueEntries,
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  isCardDue,
  isFlashcardActive,
  normalizeFsrs6Timestamp,
  previewFsrs6Grades,
  replayFsrs6LearningStep,
  validateResetEventChain,
  type Deck,
  type Flashcard,
  type Fsrs6ReplayDiagnostic,
  type Fsrs6ReplayRecoveryPlan,
  type FsrsCardState,
  type IAuthRepository,
  type IDeckRepository,
  type IFlashcardRepository,
  type IVocabularyRepository,
  type LexicalForm,
  type ReviewLog,
  type SchedulingResetEvent,
  type SchedulingState,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import {
  previewReviewGradesInputSchema,
  recordReviewInputSchema,
  recoverCardSchedulingInputSchema,
  resetCardSchedulingInputSchema,
  type DueReviewCandidateDto,
  type DueReviewQueueDto,
  type LoadDueReviewQueueOptionsDto,
  type PreviewReviewGradesInputDto,
  type PreviewReviewGradesResultDto,
  type RecordReviewInputDto,
  type RecoverCardSchedulingInputDto,
  type RecoverCardSchedulingResultDto,
  type RepairRequiredReviewItemDto,
  type ResetCardSchedulingInputDto,
  type ResetCardSchedulingResultDto,
  type ReviewCandidateDto,
} from '../dto/StudyDto';
import type {IIdGenerator} from '../services/IIdGenerator';
import {VerifiedLearningStepCache} from '../services/VerifiedLearningStepCache';
import {
  assertActiveAuthorizedWorkspace,
  LearningWorkflowError,
  wrapLearningError,
} from './LearningErrors';

export interface ReviewUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly flashcardRepository: IFlashcardRepository;
  readonly deckRepository: IDeckRepository;
  readonly vocabularyRepository: IVocabularyRepository;
  readonly idGenerator: IIdGenerator;
  readonly learningStepCache?: VerifiedLearningStepCache;
}

/**
 * Application use case governing FSRS-6 review session loading, scoped
 * learningStep replay caching, atomic review submission, and epoch-aware
 * scheduling recovery and reset.
 */
export class ReviewUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly flashcardRepository: IFlashcardRepository;
  private readonly deckRepository: IDeckRepository;
  private readonly vocabularyRepository: IVocabularyRepository;
  private readonly idGenerator: IIdGenerator;
  private readonly learningStepCache: VerifiedLearningStepCache;

  public constructor(deps: ReviewUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.flashcardRepository = deps.flashcardRepository;
    this.deckRepository = deps.deckRepository;
    this.vocabularyRepository = deps.vocabularyRepository;
    this.idGenerator = deps.idGenerator;
    this.learningStepCache =
      deps.learningStepCache ?? new VerifiedLearningStepCache();
  }

  public async loadReviewCandidates(
    workspaceId: string,
    deckId?: string,
  ): Promise<readonly ReviewCandidateDto[]> {
    try {
      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);

      const trimmedDeckId = deckId?.trim();
      if (trimmedDeckId !== undefined && trimmedDeckId.length > 0) {
        const selectedDeck = await this.deckRepository.findByWorkspaceAndId(
          workspaceId,
          trimmedDeckId,
        );
        if (selectedDeck === null) {
          throw new LearningWorkflowError(
            'NOT_FOUND',
            `Deck "${trimmedDeckId}" was not found in workspace "${workspaceId}".`,
            'دسته انتخاب‌شده در این فضای کار یافت نشد.',
          );
        }
        if (selectedDeck.archive.isArchived) {
          return [];
        }
      }

      const [rawCards, decks, vocabItems, schedulingStates] = await Promise.all(
        [
          trimmedDeckId !== undefined && trimmedDeckId.length > 0
            ? this.flashcardRepository.listActiveByDeck(
                workspaceId,
                trimmedDeckId,
              )
            : this.flashcardRepository.listByWorkspace(workspaceId),
          this.deckRepository.listByWorkspace(workspaceId),
          this.vocabularyRepository.listByWorkspace(workspaceId),
          this.flashcardRepository.listSchedulingStatesByWorkspace(workspaceId),
        ],
      );

      const deckMap = new Map<string, Deck>(decks.map((d) => [d.id, d]));
      const vocabMap = new Map<string, VocabularyItem>(
        vocabItems.map((v) => [v.id, v]),
      );
      const schedulingMap = new Map<string, SchedulingState>(
        schedulingStates.map((s) => [s.flashcardId, s]),
      );

      const preFilteredCards: Array<{
        readonly flashcard: Flashcard;
        readonly deck: Deck;
        readonly vocabularyItem: VocabularyItem;
        readonly schedulingState: SchedulingState | null;
      }> = [];

      for (const flashcard of rawCards) {
        if (!isFlashcardActive(flashcard)) {
          continue;
        }
        const deck = deckMap.get(flashcard.deckId);
        const vocabularyItem = vocabMap.get(flashcard.vocabularyItemId);
        if (deck === undefined || vocabularyItem === undefined) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Flashcard "${flashcard.id}" references missing Deck or VocabularyItem.`,
            'داده‌های فلش‌کارت با دسته یا واژه هم‌خوانی ندارد.',
            'CORRUPT_RECORD',
          );
        }
        if (deck.archive.isArchived || vocabularyItem.archive.isArchived) {
          continue;
        }

        preFilteredCards.push({
          flashcard,
          deck,
          vocabularyItem,
          schedulingState: schedulingMap.get(flashcard.id) ?? null,
        });
      }

      if (preFilteredCards.length === 0) {
        return [];
      }

      const resetEvents =
        await this.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          workspaceId,
          preFilteredCards.map((entry) => entry.flashcard.id),
        );
      const resetEventsByCardMap = new Map<string, SchedulingResetEvent[]>();
      for (const event of resetEvents) {
        const existing = resetEventsByCardMap.get(event.flashcardId);
        if (existing !== undefined) {
          existing.push(event);
        } else {
          resetEventsByCardMap.set(event.flashcardId, [event]);
        }
      }

      const eligibleCards: Array<{
        readonly flashcard: Flashcard;
        readonly deck: Deck;
        readonly vocabularyItem: VocabularyItem;
        readonly schedulingState: SchedulingState | null;
        readonly resetEvents: readonly SchedulingResetEvent[];
        readonly requiresReplay: boolean;
      }> = [];

      const lexicalFormIds: string[] = [];
      const seenLexicalFormIds = new Set<string>();
      const replayFlashcardIds: string[] = [];
      const countOnlyFlashcardIds: string[] = [];
      let needsOccurrences = false;

      for (const entry of preFilteredCards) {
        const {flashcard, deck, vocabularyItem, schedulingState} = entry;
        const cardResetEvents = resetEventsByCardMap.get(flashcard.id) ?? [];

        const hasResetHistoryOrPostResetEpoch =
          cardResetEvents.length > 0 ||
          (schedulingState !== null && schedulingState.schedulingEpoch > 0);

        const requiresReplay =
          schedulingState === null ||
          hasResetHistoryOrPostResetEpoch ||
          (schedulingState.snapshot.state === 'learning' &&
            this.learningStepCache.getVerifiedLearningStep(
              flashcard.id,
              schedulingState.updatedAtIso,
              schedulingState.schedulingEpoch,
            ) === null);

        eligibleCards.push({
          flashcard,
          deck,
          vocabularyItem,
          schedulingState,
          resetEvents: cardResetEvents,
          requiresReplay,
        });

        const lfId = vocabularyItem.lexicalFormId;
        if (!seenLexicalFormIds.has(lfId)) {
          seenLexicalFormIds.add(lfId);
          lexicalFormIds.push(lfId);
        }
        if (flashcard.primaryOccurrenceId !== null) {
          needsOccurrences = true;
        }
        if (requiresReplay) {
          replayFlashcardIds.push(flashcard.id);
        } else {
          countOnlyFlashcardIds.push(flashcard.id);
        }
      }

      const [
        lexicalForms,
        workspaceOccurrences,
        replayedLogs,
        logCountsByCard,
      ] = await Promise.all([
        this.vocabularyRepository.listLexicalFormsByIds(lexicalFormIds),
        needsOccurrences
          ? this.vocabularyRepository.listOccurrencesByWorkspace(workspaceId)
          : Promise.resolve<readonly VocabularyOccurrence[]>([]),
        replayFlashcardIds.length > 0
          ? this.flashcardRepository.listReviewLogsByFlashcardIds(
              workspaceId,
              replayFlashcardIds,
            )
          : Promise.resolve<readonly ReviewLog[]>([]),
        countOnlyFlashcardIds.length > 0
          ? this.flashcardRepository.countReviewLogsByFlashcardIds(
              workspaceId,
              countOnlyFlashcardIds,
            )
          : Promise.resolve<Readonly<Record<string, number>>>({}),
      ]);

      const lexicalFormMap = new Map<string, LexicalForm>(
        lexicalForms.map((lf) => [lf.id, lf]),
      );

      const occurrenceByIdMap = new Map<string, VocabularyOccurrence>();
      for (const occ of workspaceOccurrences) {
        if (occ.workspaceId === workspaceId) {
          occurrenceByIdMap.set(occ.id, occ);
        }
      }

      const logsByCardMap = new Map<string, ReviewLog[]>();
      for (const log of replayedLogs) {
        const existing = logsByCardMap.get(log.flashcardId);
        if (existing !== undefined) {
          existing.push(log);
        } else {
          logsByCardMap.set(log.flashcardId, [log]);
        }
      }

      const candidates: ReviewCandidateDto[] = [];

      for (const entry of eligibleCards) {
        const {
          flashcard,
          deck,
          vocabularyItem,
          schedulingState,
          resetEvents: cardResetEvents,
          requiresReplay,
        } = entry;

        const lexicalForm = lexicalFormMap.get(vocabularyItem.lexicalFormId);
        if (lexicalForm === undefined) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Missing LexicalForm "${vocabularyItem.lexicalFormId}".`,
            'فرم نوشتاری واژه در حافظه محلی یافت نشد.',
            'CORRUPT_RECORD',
          );
        }

        let primaryOccurrence: VocabularyOccurrence | null = null;
        if (flashcard.primaryOccurrenceId !== null) {
          const matchedOccurrence = occurrenceByIdMap.get(
            flashcard.primaryOccurrenceId,
          );
          if (
            matchedOccurrence !== undefined &&
            matchedOccurrence.workspaceId === workspaceId &&
            matchedOccurrence.vocabularyItemId === vocabularyItem.id
          ) {
            primaryOccurrence = matchedOccurrence;
          }
        }

        let reviewLogCount: number;
        if (requiresReplay) {
          const cardLogs = logsByCardMap.get(flashcard.id) ?? [];
          const replay = replayFsrs6LearningStep({
            flashcardId: flashcard.id,
            persistedSnapshot: schedulingState?.snapshot ?? null,
            persistedSchedulingEpoch: schedulingState?.schedulingEpoch,
            reviewLogs: cardLogs,
            resetEvents: cardResetEvents,
            strictEpochValidation: true,
          });
          if (
            schedulingState !== null &&
            schedulingState.snapshot.state === 'learning' &&
            replay.valid
          ) {
            this.learningStepCache.setVerifiedLearningStep(
              flashcard.id,
              schedulingState.updatedAtIso,
              schedulingState.schedulingEpoch,
              replay.learningStep,
            );
          }
          reviewLogCount = cardLogs.length;
        } else {
          reviewLogCount = logCountsByCard[flashcard.id] ?? 0;
        }

        candidates.push({
          flashcard,
          deck,
          vocabularyItem,
          lexicalForm,
          primaryOccurrence,
          schedulingState,
          reviewLogCount,
        });
      }

      return candidates;
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async loadDueReviewQueue(
    workspaceId: string,
    deckId?: string,
    options?: LoadDueReviewQueueOptionsDto,
  ): Promise<DueReviewQueueDto> {
    try {
      const asOfIso =
        options?.asOfIso !== undefined
          ? normalizeFsrs6Timestamp(options.asOfIso, 'asOfIso')
          : new Date().toISOString();

      await assertActiveAuthorizedWorkspace(this.authRepository, workspaceId);

      const trimmedDeckId = deckId?.trim();
      const hasDeckFilter =
        trimmedDeckId !== undefined && trimmedDeckId.length > 0;

      if (hasDeckFilter) {
        const selectedDeck = await this.deckRepository.findByWorkspaceAndId(
          workspaceId,
          trimmedDeckId,
        );
        if (selectedDeck === null) {
          throw new LearningWorkflowError(
            'NOT_FOUND',
            `Deck "${trimmedDeckId}" was not found in workspace "${workspaceId}".`,
            'دسته انتخاب‌شده در این فضای کار یافت نشد.',
          );
        }
        if (selectedDeck.archive.isArchived) {
          return {
            asOfIso,
            dueCandidates: [],
            upcomingCount: 0,
            nextDueAtIso: null,
            repairRequiredCount: 0,
            repairRequiredItems: [],
          };
        }
      }

      const [rawCards, decks, vocabItems, schedulingStates] = await Promise.all(
        [
          hasDeckFilter
            ? this.flashcardRepository.listActiveByDeck(
                workspaceId,
                trimmedDeckId,
              )
            : this.flashcardRepository.listByWorkspace(workspaceId),
          this.deckRepository.listByWorkspace(workspaceId),
          this.vocabularyRepository.listByWorkspace(workspaceId),
          this.flashcardRepository.listSchedulingStatesByWorkspace(workspaceId),
        ],
      );

      const deckMap = new Map<string, Deck>();
      for (const deck of decks) {
        if (deck.workspaceId === workspaceId) {
          deckMap.set(deck.id, deck);
        }
      }

      const vocabMap = new Map<string, VocabularyItem>();
      for (const item of vocabItems) {
        if (item.workspaceId === workspaceId) {
          vocabMap.set(item.id, item);
        }
      }

      const schedulingMap = new Map<string, SchedulingState>();
      for (const state of schedulingStates) {
        if (state.workspaceId === workspaceId) {
          schedulingMap.set(state.flashcardId, state);
        }
      }

      const activeEligibleEntries: Array<{
        readonly flashcard: Flashcard;
        readonly deck: Deck;
        readonly vocabularyItem: VocabularyItem;
        readonly schedulingState: SchedulingState | null;
      }> = [];

      for (const flashcard of rawCards) {
        if (flashcard.workspaceId !== workspaceId) {
          continue;
        }
        if (hasDeckFilter && flashcard.deckId !== trimmedDeckId) {
          continue;
        }
        if (!isFlashcardActive(flashcard)) {
          continue;
        }

        const deck = deckMap.get(flashcard.deckId);
        const vocabularyItem = vocabMap.get(flashcard.vocabularyItemId);
        if (deck === undefined || vocabularyItem === undefined) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Flashcard "${flashcard.id}" references missing Deck or VocabularyItem.`,
            'داده‌های فلش‌کارت با دسته یا واژه هم‌خوانی ندارد.',
            'CORRUPT_RECORD',
          );
        }
        if (deck.archive.isArchived || vocabularyItem.archive.isArchived) {
          continue;
        }

        activeEligibleEntries.push({
          flashcard,
          deck,
          vocabularyItem,
          schedulingState: schedulingMap.get(flashcard.id) ?? null,
        });
      }

      if (activeEligibleEntries.length === 0) {
        return {
          asOfIso,
          dueCandidates: [],
          upcomingCount: 0,
          nextDueAtIso: null,
          repairRequiredCount: 0,
          repairRequiredItems: [],
        };
      }

      const resetEvents =
        await this.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          workspaceId,
          activeEligibleEntries.map((entry) => entry.flashcard.id),
        );
      const resetEventsByCardMap = new Map<string, SchedulingResetEvent[]>();
      for (const event of resetEvents) {
        const existing = resetEventsByCardMap.get(event.flashcardId);
        if (existing !== undefined) {
          existing.push(event);
        } else {
          resetEventsByCardMap.set(event.flashcardId, [event]);
        }
      }

      interface ClassifiedDueEntry {
        readonly flashcard: Flashcard;
        readonly deck: Deck;
        readonly vocabularyItem: VocabularyItem;
        readonly schedulingState: SchedulingState | null;
        readonly resetEvents: readonly SchedulingResetEvent[];
        readonly activeEpoch: number;
        readonly effectiveState: FsrsCardState;
        readonly effectiveDueAtIso: string;
        readonly preloadedLogCount: number | null;
      }

      const verifiedDueEntries: ClassifiedDueEntry[] = [];
      const replayPendingEntries: ClassifiedDueEntry[] = [];
      const replayFlashcardIds: string[] = [];
      const countOnlyFlashcardIds: string[] = [];
      const repairRequiredItems: RepairRequiredReviewItemDto[] = [];
      let upcomingCount = 0;
      let earliestUpcomingDueMs: number | null = null;

      const buildRepairItem = (
        flashcard: Flashcard,
        deck: Deck,
        vocabularyItem: VocabularyItem,
        schedulingState: SchedulingState | null,
        diagnostic: Fsrs6ReplayDiagnostic,
        options?: {
          readonly activeSchedulingEpoch?: number | null;
          readonly canAutoRecover?: boolean;
          readonly recoveryPlan?: Fsrs6ReplayRecoveryPlan | null;
        },
      ): RepairRequiredReviewItemDto => ({
        flashcardId: flashcard.id,
        deckId: deck.id,
        deckTitle: deck.title,
        vocabularyItemId: vocabularyItem.id,
        persianMeaning: vocabularyItem.persianMeaning,
        persistedState: schedulingState?.snapshot.state ?? null,
        schedulingUpdatedAtIso: schedulingState?.updatedAtIso ?? null,
        schedulingEpoch: schedulingState?.schedulingEpoch ?? null,
        activeSchedulingEpoch:
          options?.activeSchedulingEpoch ??
          schedulingState?.schedulingEpoch ??
          null,
        canAutoRecover: options?.canAutoRecover ?? diagnostic.canAutoRecover,
        recoveryPlan: options?.recoveryPlan ?? null,
        diagnostic: {
          ...diagnostic,
          flashcardId: diagnostic.flashcardId ?? flashcard.id,
        },
      });

      for (const entry of activeEligibleEntries) {
        const {flashcard, deck, vocabularyItem, schedulingState} = entry;
        const cardResetEvents = resetEventsByCardMap.get(flashcard.id) ?? [];

        const chainCheck = validateResetEventChain({
          flashcardId: flashcard.id,
          resetEvents: cardResetEvents,
        });
        if (!chainCheck.valid) {
          repairRequiredItems.push(
            buildRepairItem(
              flashcard,
              deck,
              vocabularyItem,
              schedulingState,
              chainCheck.diagnostic,
              {
                activeSchedulingEpoch: null,
                canAutoRecover: false,
                recoveryPlan: null,
              },
            ),
          );
          continue;
        }

        if (
          schedulingState !== null &&
          schedulingState.schedulingEpoch !== chainCheck.maxResetEpoch
        ) {
          repairRequiredItems.push(
            buildRepairItem(
              flashcard,
              deck,
              vocabularyItem,
              schedulingState,
              {
                code: 'EPOCH_CONSISTENCY_VIOLATION',
                message: `Persisted schedulingEpoch (${schedulingState.schedulingEpoch}) does not match reset chain maxResetEpoch (${chainCheck.maxResetEpoch}).`,
                canAutoRecover: false,
                flashcardId: flashcard.id,
                resetEventId: chainCheck.latestResetEvent?.id,
                field: 'schedulingEpoch',
              },
              {
                activeSchedulingEpoch: chainCheck.maxResetEpoch,
                canAutoRecover: false,
                recoveryPlan: null,
              },
            ),
          );
          continue;
        }

        const activeEpoch =
          schedulingState !== null
            ? schedulingState.schedulingEpoch
            : chainCheck.maxResetEpoch;

        if (schedulingState === null) {
          let initialDueAtIso: string;
          try {
            isCardDue(null, asOfIso);
            initialDueAtIso = createInitialFsrsSnapshot(
              flashcard.createdAtIso,
            ).dueAtIso;
          } catch (error) {
            repairRequiredItems.push(
              buildRepairItem(
                flashcard,
                deck,
                vocabularyItem,
                null,
                {
                  code: 'FINAL_STATE_DIVERGENCE',
                  message:
                    error instanceof Error
                      ? error.message
                      : 'Flashcard createdAtIso is invalid for canonical New snapshot.',
                  canAutoRecover: false,
                  flashcardId: flashcard.id,
                },
                {
                  activeSchedulingEpoch: activeEpoch,
                  canAutoRecover: false,
                  recoveryPlan: null,
                },
              ),
            );
            continue;
          }

          replayFlashcardIds.push(flashcard.id);
          replayPendingEntries.push({
            flashcard,
            deck,
            vocabularyItem,
            schedulingState: null,
            resetEvents: chainCheck.orderedEvents,
            activeEpoch,
            effectiveState: 'new',
            effectiveDueAtIso: initialDueAtIso,
            preloadedLogCount: null,
          });
          continue;
        }

        if (schedulingState.algorithm !== FSRS6_ALGORITHM_ID) {
          repairRequiredItems.push(
            buildRepairItem(
              flashcard,
              deck,
              vocabularyItem,
              schedulingState,
              {
                code: 'FINAL_STATE_DIVERGENCE',
                message: `Unsupported scheduling algorithm "${String(schedulingState.algorithm)}".`,
                canAutoRecover: false,
                flashcardId: flashcard.id,
                field: 'algorithm',
              },
              {
                activeSchedulingEpoch: activeEpoch,
                canAutoRecover: false,
                recoveryPlan: null,
              },
            ),
          );
          continue;
        }

        let dueNow: boolean;
        let canonicalDueAtIso: string;
        try {
          dueNow = isCardDue(schedulingState.snapshot, asOfIso);
          canonicalDueAtIso = normalizeFsrs6Timestamp(
            schedulingState.snapshot.dueAtIso,
            'snapshot.dueAtIso',
          );
        } catch (error) {
          repairRequiredItems.push(
            buildRepairItem(
              flashcard,
              deck,
              vocabularyItem,
              schedulingState,
              {
                code: 'FINAL_STATE_DIVERGENCE',
                message:
                  error instanceof Error
                    ? error.message
                    : 'Persisted SchedulingState snapshot failed FSRS-6 validation.',
                canAutoRecover: false,
                flashcardId: flashcard.id,
              },
              {
                activeSchedulingEpoch: activeEpoch,
                canAutoRecover: false,
                recoveryPlan: null,
              },
            ),
          );
          continue;
        }

        if (!dueNow) {
          upcomingCount += 1;
          const dueMs = Date.parse(canonicalDueAtIso);
          if (earliestUpcomingDueMs === null || dueMs < earliestUpcomingDueMs) {
            earliestUpcomingDueMs = dueMs;
          }
          continue;
        }

        if (schedulingState.snapshot.state === 'learning') {
          const cachedStep = this.learningStepCache.getVerifiedLearningStep(
            flashcard.id,
            schedulingState.updatedAtIso,
            schedulingState.schedulingEpoch,
          );
          if (cachedStep !== null) {
            countOnlyFlashcardIds.push(flashcard.id);
            verifiedDueEntries.push({
              flashcard,
              deck,
              vocabularyItem,
              schedulingState,
              resetEvents: chainCheck.orderedEvents,
              activeEpoch,
              effectiveState: 'learning',
              effectiveDueAtIso: canonicalDueAtIso,
              preloadedLogCount: null,
            });
          } else {
            replayFlashcardIds.push(flashcard.id);
            replayPendingEntries.push({
              flashcard,
              deck,
              vocabularyItem,
              schedulingState,
              resetEvents: chainCheck.orderedEvents,
              activeEpoch,
              effectiveState: 'learning',
              effectiveDueAtIso: canonicalDueAtIso,
              preloadedLogCount: null,
            });
          }
          continue;
        }

        if (activeEpoch > 0) {
          replayFlashcardIds.push(flashcard.id);
          replayPendingEntries.push({
            flashcard,
            deck,
            vocabularyItem,
            schedulingState,
            resetEvents: chainCheck.orderedEvents,
            activeEpoch,
            effectiveState: schedulingState.snapshot.state,
            effectiveDueAtIso: canonicalDueAtIso,
            preloadedLogCount: null,
          });
          continue;
        }

        countOnlyFlashcardIds.push(flashcard.id);
        verifiedDueEntries.push({
          flashcard,
          deck,
          vocabularyItem,
          schedulingState,
          resetEvents: chainCheck.orderedEvents,
          activeEpoch,
          effectiveState: schedulingState.snapshot.state,
          effectiveDueAtIso: canonicalDueAtIso,
          preloadedLogCount: null,
        });
      }

      if (replayFlashcardIds.length > 0) {
        const replayedLogs =
          await this.flashcardRepository.listReviewLogsByFlashcardIds(
            workspaceId,
            replayFlashcardIds,
          );
        const logsByCardMap = new Map<string, ReviewLog[]>();
        for (const log of replayedLogs) {
          const existing = logsByCardMap.get(log.flashcardId);
          if (existing !== undefined) {
            existing.push(log);
          } else {
            logsByCardMap.set(log.flashcardId, [log]);
          }
        }

        for (const entry of replayPendingEntries) {
          const cardLogs = logsByCardMap.get(entry.flashcard.id) ?? [];
          const replay = replayFsrs6LearningStep({
            flashcardId: entry.flashcard.id,
            persistedSnapshot: entry.schedulingState?.snapshot ?? null,
            persistedSchedulingEpoch: entry.schedulingState?.schedulingEpoch,
            reviewLogs: cardLogs,
            resetEvents: entry.resetEvents,
            strictEpochValidation: true,
          });
          if (!replay.valid) {
            repairRequiredItems.push(
              buildRepairItem(
                entry.flashcard,
                entry.deck,
                entry.vocabularyItem,
                entry.schedulingState,
                replay.diagnostic,
                {
                  activeSchedulingEpoch: entry.activeEpoch,
                  canAutoRecover: replay.canAutoRecover,
                  recoveryPlan: replay.recovery,
                },
              ),
            );
            continue;
          }

          if (
            entry.schedulingState !== null &&
            entry.schedulingState.snapshot.state === 'learning'
          ) {
            this.learningStepCache.setVerifiedLearningStep(
              entry.flashcard.id,
              entry.schedulingState.updatedAtIso,
              entry.schedulingState.schedulingEpoch,
              replay.learningStep,
            );
          }

          verifiedDueEntries.push({
            ...entry,
            preloadedLogCount: cardLogs.length,
          });
        }
      }

      repairRequiredItems.sort((a, b) =>
        a.flashcardId < b.flashcardId
          ? -1
          : a.flashcardId > b.flashcardId
            ? 1
            : 0,
      );

      if (verifiedDueEntries.length === 0) {
        return {
          asOfIso,
          dueCandidates: [],
          upcomingCount,
          nextDueAtIso:
            earliestUpcomingDueMs !== null
              ? new Date(earliestUpcomingDueMs).toISOString()
              : null,
          repairRequiredCount: repairRequiredItems.length,
          repairRequiredItems,
        };
      }

      const lexicalFormIds: string[] = [];
      const seenLexicalFormIds = new Set<string>();
      let needsOccurrences = false;

      for (const entry of verifiedDueEntries) {
        const lfId = entry.vocabularyItem.lexicalFormId;
        if (!seenLexicalFormIds.has(lfId)) {
          seenLexicalFormIds.add(lfId);
          lexicalFormIds.push(lfId);
        }
        if (entry.flashcard.primaryOccurrenceId !== null) {
          needsOccurrences = true;
        }
      }

      const [lexicalForms, workspaceOccurrences, logCountsByCard] =
        await Promise.all([
          this.vocabularyRepository.listLexicalFormsByIds(lexicalFormIds),
          needsOccurrences
            ? this.vocabularyRepository.listOccurrencesByWorkspace(workspaceId)
            : Promise.resolve<readonly VocabularyOccurrence[]>([]),
          countOnlyFlashcardIds.length > 0
            ? this.flashcardRepository.countReviewLogsByFlashcardIds(
                workspaceId,
                countOnlyFlashcardIds,
              )
            : Promise.resolve<Readonly<Record<string, number>>>({}),
        ]);

      const lexicalFormMap = new Map<string, LexicalForm>(
        lexicalForms.map((lf) => [lf.id, lf]),
      );

      const occurrenceByIdMap = new Map<string, VocabularyOccurrence>();
      for (const occ of workspaceOccurrences) {
        if (occ.workspaceId === workspaceId) {
          occurrenceByIdMap.set(occ.id, occ);
        }
      }

      const dueCandidates: DueReviewCandidateDto[] = [];

      for (const entry of verifiedDueEntries) {
        const {flashcard, deck, vocabularyItem, schedulingState} = entry;

        const lexicalForm = lexicalFormMap.get(vocabularyItem.lexicalFormId);
        if (lexicalForm === undefined) {
          throw new LearningWorkflowError(
            'STORAGE_ERROR',
            `Missing LexicalForm "${vocabularyItem.lexicalFormId}".`,
            'فرم نوشتاری واژه در حافظه محلی یافت نشد.',
            'CORRUPT_RECORD',
          );
        }

        let primaryOccurrence: VocabularyOccurrence | null = null;
        if (flashcard.primaryOccurrenceId !== null) {
          const matchedOccurrence = occurrenceByIdMap.get(
            flashcard.primaryOccurrenceId,
          );
          if (
            matchedOccurrence !== undefined &&
            matchedOccurrence.workspaceId === workspaceId &&
            matchedOccurrence.vocabularyItemId === vocabularyItem.id
          ) {
            primaryOccurrence = matchedOccurrence;
          }
        }

        dueCandidates.push({
          flashcard,
          deck,
          vocabularyItem,
          lexicalForm,
          primaryOccurrence,
          schedulingState,
          reviewLogCount:
            entry.preloadedLogCount ?? logCountsByCard[flashcard.id] ?? 0,
          expectedSchedulingUpdatedAtIso:
            schedulingState !== null ? schedulingState.updatedAtIso : null,
          expectedSchedulingEpoch:
            schedulingState !== null
              ? schedulingState.schedulingEpoch
              : entry.activeEpoch,
          dueAtIso: entry.effectiveDueAtIso,
          queueTier: classifyDueReviewQueueTier(entry.effectiveState),
          effectiveState: entry.effectiveState,
        });
      }

      dueCandidates.sort((a, b) =>
        compareDueReviewQueueEntries(
          {
            state: a.effectiveState,
            dueAtIso: a.dueAtIso,
            createdAtIso: a.flashcard.createdAtIso,
            id: a.flashcard.id,
          },
          {
            state: b.effectiveState,
            dueAtIso: b.dueAtIso,
            createdAtIso: b.flashcard.createdAtIso,
            id: b.flashcard.id,
          },
        ),
      );

      return {
        asOfIso,
        dueCandidates,
        upcomingCount,
        nextDueAtIso:
          earliestUpcomingDueMs !== null
            ? new Date(earliestUpcomingDueMs).toISOString()
            : null,
        repairRequiredCount: repairRequiredItems.length,
        repairRequiredItems,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async previewReviewGrades(
    input: PreviewReviewGradesInputDto,
  ): Promise<PreviewReviewGradesResultDto> {
    try {
      const parsed = previewReviewGradesInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const requestedAsOfIso =
        parsed.asOfIso !== undefined
          ? normalizeFsrs6Timestamp(parsed.asOfIso, 'asOfIso')
          : new Date().toISOString();

      const flashcard = await this.flashcardRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.flashcardId,
      );
      if (flashcard === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Flashcard "${parsed.flashcardId}" was not found in workspace "${parsed.workspaceId}".`,
          'فلش‌کارت مورد نظر یافت نشد.',
        );
      }
      if (!isFlashcardActive(flashcard)) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Flashcard "${flashcard.id}" is archived.`,
          'امکان پیش‌نمایش زمان‌بندی برای فلش‌کارت بایگانی‌شده وجود ندارد.',
        );
      }

      const [deck, vocabularyItem, schedulingState, resetEvents] =
        await Promise.all([
          this.deckRepository.findByWorkspaceAndId(
            parsed.workspaceId,
            flashcard.deckId,
          ),
          this.vocabularyRepository.findById(flashcard.vocabularyItemId),
          this.flashcardRepository.getSchedulingState(flashcard.id),
          this.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
            parsed.workspaceId,
            [flashcard.id],
          ),
        ]);

      if (deck === null || deck.workspaceId !== parsed.workspaceId) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Flashcard "${flashcard.id}" references missing or cross-workspace Deck "${flashcard.deckId}".`,
          'دسته مرتبط با این فلش‌کارت معتبر نیست.',
          'CORRUPT_RECORD',
        );
      }
      if (deck.archive.isArchived) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Parent Deck "${deck.id}" is archived.`,
          'امکان پیش‌نمایش زمان‌بندی برای فلش‌کارتِ دسته بایگانی‌شده وجود ندارد.',
        );
      }

      if (
        vocabularyItem === null ||
        vocabularyItem.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `Flashcard "${flashcard.id}" references missing or cross-workspace VocabularyItem "${flashcard.vocabularyItemId}".`,
          'واژه مرتبط با این فلش‌کارت معتبر نیست.',
          'CORRUPT_RECORD',
        );
      }
      if (vocabularyItem.archive.isArchived) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Parent VocabularyItem "${vocabularyItem.id}" is archived.`,
          'امکان پیش‌نمایش زمان‌بندی برای واژه بایگانی‌شده وجود ندارد.',
        );
      }

      if (
        schedulingState !== null &&
        schedulingState.workspaceId !== parsed.workspaceId
      ) {
        throw new LearningWorkflowError(
          'STORAGE_ERROR',
          `SchedulingState "${schedulingState.id}" belongs to a different workspace.`,
          'وضعیت زمان‌بندی فلش‌کارت متعلق به این فضای کار نیست.',
          'CORRUPT_RECORD',
        );
      }

      const chainCheck = validateResetEventChain({
        flashcardId: flashcard.id,
        resetEvents,
      });
      if (!chainCheck.valid) {
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          chainCheck.diagnostic.message,
          'زنجیره بازنشانی این فلش‌کارت ناسازگار است و قابل پیش‌نمایش نیست.',
          null,
          chainCheck.diagnostic,
        );
      }

      const actualUpdatedAtIso = schedulingState?.updatedAtIso ?? null;
      const actualSchedulingEpoch = schedulingState?.schedulingEpoch ?? null;
      if (
        (parsed.expectedSchedulingUpdatedAtIso !== undefined &&
          parsed.expectedSchedulingUpdatedAtIso !== actualUpdatedAtIso) ||
        (parsed.expectedSchedulingEpoch !== undefined &&
          parsed.expectedSchedulingEpoch !== actualSchedulingEpoch)
      ) {
        throw new LearningWorkflowError(
          'CONCURRENT_REVIEW_CONFLICT',
          `Concurrent scheduling state mismatch for Flashcard "${flashcard.id}".`,
          'وضعیت این فلش‌کارت هم‌زمان تغییر کرده است. لطفاً جلسه مرور را به‌روزرسانی کنید.',
        );
      }

      if (
        schedulingState !== null &&
        schedulingState.schedulingEpoch !== chainCheck.maxResetEpoch
      ) {
        const diagnostic: Fsrs6ReplayDiagnostic = {
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: `Persisted schedulingEpoch (${schedulingState.schedulingEpoch}) does not match reset chain maxResetEpoch (${chainCheck.maxResetEpoch}).`,
          canAutoRecover: false,
          flashcardId: flashcard.id,
          resetEventId: chainCheck.latestResetEvent?.id,
          field: 'schedulingEpoch',
        };
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          diagnostic.message,
          'دوره زمان‌بندی این فلش‌کارت با سابقه بازنشانی هم‌خوانی ندارد.',
          null,
          diagnostic,
        );
      }

      const activeEpoch =
        schedulingState !== null
          ? schedulingState.schedulingEpoch
          : chainCheck.maxResetEpoch;

      let currentSnapshot;
      let verifiedLearningStep: number | null = null;

      if (schedulingState === null) {
        const logs =
          await this.flashcardRepository.listReviewLogsByFlashcardIds(
            parsed.workspaceId,
            [flashcard.id],
          );
        const replay = replayFsrs6LearningStep({
          flashcardId: flashcard.id,
          persistedSnapshot: null,
          reviewLogs: logs,
          resetEvents: chainCheck.orderedEvents,
          strictEpochValidation: true,
        });
        if (!replay.valid) {
          throw new LearningWorkflowError(
            'SCHEDULING_REPAIR_REQUIRED',
            replay.diagnostic.message,
            'سابقه زمان‌بندی این فلش‌کارت ناسازگار یا ناقص است و قابل پیش‌نمایش نیست.',
            null,
            replay.diagnostic,
          );
        }
        currentSnapshot = createInitialFsrsSnapshot(flashcard.createdAtIso);
      } else if (schedulingState.algorithm !== FSRS6_ALGORITHM_ID) {
        const diagnostic: Fsrs6ReplayDiagnostic = {
          code: 'FINAL_STATE_DIVERGENCE',
          message: `Unsupported scheduling algorithm "${String(schedulingState.algorithm)}".`,
          canAutoRecover: false,
          flashcardId: flashcard.id,
          field: 'algorithm',
        };
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          diagnostic.message,
          'الگوریتم زمان‌بندی این فلش‌کارت با FSRS-6 ناسازگار است.',
          null,
          diagnostic,
        );
      } else if (schedulingState.snapshot.state === 'learning') {
        const cachedStep = this.learningStepCache.getVerifiedLearningStep(
          flashcard.id,
          schedulingState.updatedAtIso,
          schedulingState.schedulingEpoch,
        );
        if (cachedStep !== null) {
          verifiedLearningStep = cachedStep;
        } else {
          const logs =
            await this.flashcardRepository.listReviewLogsByFlashcardIds(
              parsed.workspaceId,
              [flashcard.id],
            );
          const replay = replayFsrs6LearningStep({
            flashcardId: flashcard.id,
            persistedSnapshot: schedulingState.snapshot,
            persistedSchedulingEpoch: schedulingState.schedulingEpoch,
            reviewLogs: logs,
            resetEvents: chainCheck.orderedEvents,
            strictEpochValidation: true,
          });
          if (!replay.valid) {
            throw new LearningWorkflowError(
              'SCHEDULING_REPAIR_REQUIRED',
              replay.diagnostic.message,
              'سابقه زمان‌بندی این فلش‌کارت ناسازگار یا ناقص است و قابل پیش‌نمایش نیست.',
              null,
              replay.diagnostic,
            );
          }
          // Strictly non-mutating: preview must NEVER populate or alter VerifiedLearningStepCache.
          verifiedLearningStep = replay.learningStep;
        }
        currentSnapshot = schedulingState.snapshot;
      } else {
        const logs =
          activeEpoch > 0
            ? await this.flashcardRepository.listReviewLogsByFlashcardIds(
                parsed.workspaceId,
                [flashcard.id],
              )
            : [];
        const replay = replayFsrs6LearningStep({
          flashcardId: flashcard.id,
          persistedSnapshot: schedulingState.snapshot,
          persistedSchedulingEpoch: schedulingState.schedulingEpoch,
          reviewLogs: logs,
          resetEvents: chainCheck.orderedEvents,
          strictEpochValidation: true,
        });
        if (!replay.valid) {
          throw new LearningWorkflowError(
            'SCHEDULING_REPAIR_REQUIRED',
            replay.diagnostic.message,
            'داده‌های زمان‌بندی این فلش‌کارت معتبر نیست و نیاز به بررسی دارد.',
            null,
            replay.diagnostic,
          );
        }
        currentSnapshot = schedulingState.snapshot;
      }

      const requestedMs = Date.parse(requestedAsOfIso);
      const lastReviewMs =
        currentSnapshot.lastReviewAtIso !== null
          ? Date.parse(currentSnapshot.lastReviewAtIso)
          : null;

      let clockSkewDetected = false;
      let clockSkewMs = 0;
      let effectiveAsOfIso = requestedAsOfIso;

      if (lastReviewMs !== null && requestedMs < lastReviewMs) {
        clockSkewDetected = true;
        clockSkewMs = lastReviewMs - requestedMs;
        effectiveAsOfIso = new Date(lastReviewMs).toISOString();
      }

      const previews = previewFsrs6Grades({
        currentSnapshot,
        asOfIso: effectiveAsOfIso,
        learningStepOverride: verifiedLearningStep ?? undefined,
      });

      return {
        flashcardId: flashcard.id,
        schedulingEpoch: activeEpoch,
        requestedAsOfIso,
        effectiveAsOfIso,
        clockSkewDetected,
        clockSkewMs,
        currentState: currentSnapshot.state,
        verifiedLearningStep,
        previews,
      };
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async recordReviewResult(
    input: RecordReviewInputDto,
  ): Promise<ReviewLog> {
    try {
      const parsed = recordReviewInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const reviewedAtIso = parsed.reviewedAtIso ?? new Date().toISOString();
      // Strict pre-transaction ISO timestamp validation
      createInitialFsrsSnapshot(reviewedAtIso);

      const reviewLogId = this.idGenerator.nextId();
      const initialSchedulingStateId = this.idGenerator.nextId();

      const result = await this.flashcardRepository.recordReviewAtomically({
        workspaceId: parsed.workspaceId,
        flashcardId: parsed.flashcardId,
        grade: parsed.grade,
        reviewedAtIso,
        durationMs:
          parsed.durationMs === null ? null : Math.round(parsed.durationMs),
        reviewLogId,
        initialSchedulingStateId,
        expectedSchedulingUpdatedAtIso: parsed.expectedSchedulingUpdatedAtIso,
        expectedSchedulingEpoch: parsed.expectedSchedulingEpoch,
        getCachedLearningStep: (
          flashcardId,
          liveUpdatedAtIso,
          liveSchedulingEpoch,
        ) =>
          this.learningStepCache.getVerifiedLearningStep(
            flashcardId,
            liveUpdatedAtIso,
            liveSchedulingEpoch,
          ),
      });

      if (result.status === 'recorded') {
        this.learningStepCache.invalidateFlashcard(parsed.flashcardId);
        return result.reviewLog;
      }

      if (result.status === 'repair-required') {
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          result.diagnostic.message,
          'سابقه زمان‌بندی این فلش‌کارت ناسازگار یا ناقص است و پیش از ترمیم قابل زمان‌بندی نیست. داده‌های فعلی بدون تغییر حفظ شدند.',
          null,
          result.diagnostic,
        );
      }

      if (result.status === 'conflict') {
        throw new LearningWorkflowError(
          'CONCURRENT_REVIEW_CONFLICT',
          result.message,
          'وضعیت این فلش‌کارت هم‌زمان تغییر کرده است. لطفاً جلسه مرور را به‌روزرسانی کنید.',
        );
      }

      if (result.code === 'NOT_FOUND') {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          result.message,
          'فلش‌کارت مورد نظر برای ثبت مرور یافت نشد.',
        );
      }
      if (result.code === 'ARCHIVED_TARGET_NOT_ALLOWED') {
        const messageFa =
          result.target === 'deck'
            ? 'امکان ثبت مرور برای فلش‌کارتی در دسته بایگانی‌شده وجود ندارد.'
            : result.target === 'vocabularyItem'
              ? 'امکان ثبت مرور برای واژه بایگانی‌شده وجود ندارد.'
              : 'امکان ثبت مرور برای فلش‌کارت بایگانی‌شده وجود ندارد.';
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          result.message,
          messageFa,
        );
      }
      if (result.code === 'CROSS_WORKSPACE_REFERENCE') {
        throw new LearningWorkflowError(
          'CROSS_WORKSPACE_REFERENCE',
          result.message,
          'دسترسی به رکوردی از فضای کار دیگر مجاز نیست.',
        );
      }

      throw new LearningWorkflowError(
        'INVALID_INPUT',
        result.message,
        'زمان یا مقادیر ثبت مرور معتبر نیست.',
      );
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async recoverFlashcardScheduling(
    input: RecoverCardSchedulingInputDto,
  ): Promise<RecoverCardSchedulingResultDto> {
    try {
      const parsed = recoverCardSchedulingInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const flashcard = await this.flashcardRepository.findByWorkspaceAndId(
        parsed.workspaceId,
        parsed.flashcardId,
      );
      if (flashcard === null) {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          `Flashcard "${parsed.flashcardId}" was not found in workspace "${parsed.workspaceId}".`,
          'فلش‌کارت مورد نظر برای بازیابی یافت نشد.',
        );
      }
      if (!isFlashcardActive(flashcard)) {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          `Flashcard "${flashcard.id}" is archived.`,
          'امکان بازیابی زمان‌بندی برای فلش‌کارت بایگانی‌شده وجود ندارد.',
        );
      }

      const [schedulingState, resetEvents, reviewLogs] = await Promise.all([
        this.flashcardRepository.getSchedulingState(flashcard.id),
        this.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          parsed.workspaceId,
          [flashcard.id],
        ),
        this.flashcardRepository.listReviewLogsByFlashcardIds(
          parsed.workspaceId,
          [flashcard.id],
        ),
      ]);

      if (schedulingState !== null) {
        throw new LearningWorkflowError(
          'CONCURRENT_REVIEW_CONFLICT',
          `SchedulingState already exists for Flashcard "${flashcard.id}".`,
          'وضعیت زمان‌بندی این فلش‌کارت هم‌اکنون بازیابی یا به‌روزرسانی شده است.',
        );
      }

      const chainCheck = validateResetEventChain({
        flashcardId: flashcard.id,
        resetEvents,
      });
      if (!chainCheck.valid) {
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          chainCheck.diagnostic.message,
          'زنجیره بازنشانی این فلش‌کارت برای بازیابی خودکار معتبر نیست.',
          null,
          chainCheck.diagnostic,
        );
      }

      const replayResult = replayFsrs6LearningStep({
        flashcardId: flashcard.id,
        persistedSnapshot: null,
        reviewLogs,
        resetEvents: chainCheck.orderedEvents,
        strictEpochValidation: true,
      });

      if (replayResult.valid) {
        throw new LearningWorkflowError(
          'INVALID_INPUT',
          `Flashcard "${flashcard.id}" has no missing SchedulingState projection to recover.`,
          'این فلش‌کارت فاقد وضعیت مفقودشده قابل بازیابی است.',
        );
      }

      if (
        !replayResult.canAutoRecover ||
        replayResult.recovery.recoveredSnapshot === undefined ||
        replayResult.recovery.targetEpoch === undefined
      ) {
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          replayResult.diagnostic.message,
          'این فلش‌کارت قابل بازیابی خودکار از روی سوابق نیست و نیاز به بازنشانی تأییدشده دارد.',
          null,
          replayResult.diagnostic,
        );
      }

      const updatedAtIso =
        parsed.recoveredAtIso !== undefined
          ? normalizeFsrs6Timestamp(parsed.recoveredAtIso, 'recoveredAtIso')
          : new Date().toISOString();

      const atomicResult =
        await this.flashcardRepository.recoverSchedulingProjectionAtomically({
          workspaceId: parsed.workspaceId,
          flashcardId: flashcard.id,
          newSchedulingStateId: this.idGenerator.nextId(),
          expectedTargetEpoch: replayResult.recovery.targetEpoch,
          expectedResetEventCount: chainCheck.orderedEvents.length,
          expectedLatestResetEventId: chainCheck.latestResetEvent?.id ?? null,
          recoveredSnapshot: replayResult.recovery.recoveredSnapshot,
          updatedAtIso,
        });

      if (atomicResult.status === 'recovered') {
        this.learningStepCache.invalidateFlashcard(flashcard.id);
        return {
          flashcardId: flashcard.id,
          schedulingState: atomicResult.schedulingState,
          targetEpoch: atomicResult.targetEpoch,
          replayedLearningStep: atomicResult.replayedLearningStep,
        };
      }

      if (atomicResult.status === 'conflict') {
        throw new LearningWorkflowError(
          'CONCURRENT_REVIEW_CONFLICT',
          atomicResult.message,
          'وضعیت این فلش‌کارت پیش از اتمام بازیابی به‌طور هم‌زمان تغییر کرده است.',
        );
      }

      if (atomicResult.status === 'repair-required') {
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          atomicResult.diagnostic.message,
          'بازیابی خودکار ممکن نشد؛ کارت نیازمند بازنشانی تأییدشده است.',
          null,
          atomicResult.diagnostic,
        );
      }

      if (atomicResult.code === 'NOT_FOUND') {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          atomicResult.message,
          'فلش‌کارت مورد نظر یافت نشد.',
        );
      }
      if (atomicResult.code === 'ARCHIVED_TARGET_NOT_ALLOWED') {
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          atomicResult.message,
          'امکان بازیابی فلش‌کارت یا والد بایگانی‌شده وجود ندارد.',
        );
      }

      throw new LearningWorkflowError(
        'INVALID_INPUT',
        atomicResult.message,
        'مقادیر بازیابی زمان‌بندی معتبر نیست.',
      );
    } catch (error) {
      throw wrapLearningError(error);
    }
  }

  public async resetFlashcardScheduling(
    input: ResetCardSchedulingInputDto,
  ): Promise<ResetCardSchedulingResultDto> {
    try {
      const parsed = resetCardSchedulingInputSchema.parse(input);
      await assertActiveAuthorizedWorkspace(
        this.authRepository,
        parsed.workspaceId,
      );

      const occurredAtIso = normalizeFsrs6Timestamp(
        parsed.occurredAtIso ?? new Date().toISOString(),
        'occurredAtIso',
      );

      const result =
        await this.flashcardRepository.resetFlashcardSchedulingAtomically({
          workspaceId: parsed.workspaceId,
          flashcardId: parsed.flashcardId,
          resetEventId: this.idGenerator.nextId(),
          initialSchedulingStateId: this.idGenerator.nextId(),
          reason: parsed.reason,
          occurredAtIso,
          diagnosticCode: parsed.diagnosticCode ?? null,
          allowCorruptHistoryReset: parsed.allowCorruptHistoryReset ?? false,
          expectedSchedulingUpdatedAtIso: parsed.expectedSchedulingUpdatedAtIso,
          expectedSchedulingEpoch: parsed.expectedSchedulingEpoch,
        });

      if (result.status === 'reset') {
        this.learningStepCache.invalidateFlashcard(parsed.flashcardId);
        return {
          flashcardId: parsed.flashcardId,
          schedulingState: result.schedulingState,
          resetEvent: result.resetEvent,
          previousEpoch: result.previousEpoch,
          newEpoch: result.newEpoch,
        };
      }

      if (result.status === 'conflict') {
        throw new LearningWorkflowError(
          'CONCURRENT_REVIEW_CONFLICT',
          result.message,
          'وضعیت این فلش‌کارت هم‌زمان تغییر کرده است. لطفاً پیش از بازنشانی صف را تازه کنید.',
        );
      }

      if (result.status === 'repair-required') {
        if (result.code === 'EPOCH_OVERFLOW') {
          throw new LearningWorkflowError(
            'EPOCH_OVERFLOW',
            result.message,
            'شمارنده دوره بازنشانی این کارت به سقف ایمن رسیده است و امکان افزایش بیشتر آن وجود ندارد.',
            null,
            result.diagnostic,
          );
        }
        throw new LearningWorkflowError(
          'SCHEDULING_REPAIR_REQUIRED',
          result.message,
          'داده‌های زمان‌بندی یا زنجیره دوره این کارت ناسازگار است و بازنشانی لغو شد.',
          null,
          result.diagnostic,
        );
      }

      if (result.code === 'NOT_FOUND') {
        throw new LearningWorkflowError(
          'NOT_FOUND',
          result.message,
          'فلش‌کارت مورد نظر برای بازنشانی یافت نشد.',
        );
      }
      if (result.code === 'ARCHIVED_TARGET_NOT_ALLOWED') {
        const messageFa =
          result.target === 'deck'
            ? 'امکان بازنشانی فلش‌کارتی در دسته بایگانی‌شده وجود ندارد.'
            : result.target === 'vocabularyItem'
              ? 'امکان بازنشانی واژه بایگانی‌شده وجود ندارد.'
              : 'امکان بازنشانی فلش‌کارت بایگانی‌شده وجود ندارد.';
        throw new LearningWorkflowError(
          'ARCHIVED_TARGET_NOT_ALLOWED',
          result.message,
          messageFa,
        );
      }

      throw new LearningWorkflowError(
        'INVALID_INPUT',
        result.message,
        'زمان یا مقادیر بازنشانی معتبر نیست.',
      );
    } catch (error) {
      throw wrapLearningError(error);
    }
  }
}
