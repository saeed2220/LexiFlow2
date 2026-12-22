import {
  createEmptyCard,
  default_w,
  fsrs,
  FSRS6_DEFAULT_DECAY,
  FSRSVersion,
  generatorParameters,
  Rating,
  State,
} from 'ts-fsrs';
import {describe, expect, it} from 'vitest';
import {backupSchedulingStateSchema} from '../../src/application';
import {
  canIncrementSchedulingEpoch,
  classifyDueReviewQueueTier,
  compareDueReviewQueueEntries,
  createCanonicalResetEvent,
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  FSRS6_DEFAULT_DESIRED_RETENTION,
  FSRS6_DEFAULT_MAXIMUM_INTERVAL_DAYS,
  FSRS6_ENABLE_FUZZ,
  FSRS6_ENABLE_SHORT_TERM,
  FSRS6_LEARNING_STEPS,
  FSRS6_LIBRARY_PACKAGE,
  FSRS6_LIBRARY_VERSION,
  FSRS6_RELEARNING_STEPS,
  FSRS6_REPLAY_FLOAT_TOLERANCE,
  FSRS6_SCHEDULER_CONFIG,
  Fsrs6ValidationError,
  isCardDue,
  isLegacyStage27StubReviewLog,
  isValidPositiveSchedulingEpoch,
  isValidSchedulingEpoch,
  normalizeFsrs6Timestamp,
  prepareNextResetEpoch,
  previewFsrs6Grades,
  replayFsrs6LearningStep,
  scheduleFsrs6Review,
  validateFsrs6TransitionOutput,
  validateResetEventChain,
  validateSchedulingResetEvent,
  type DueReviewQueueSortKey,
  type FsrsSchedulingSnapshot,
  type ReviewGrade,
  type ReviewLog,
  type SchedulingResetEvent,
} from '../../src/domain';
import {
  isValidFsrsSchedulingSnapshot,
  isValidSchedulingState,
} from '../../src/infrastructure/repositories/studyRecordValidators';

function createReferenceEngine() {
  return fsrs(
    generatorParameters({
      request_retention: 0.9,
      maximum_interval: 36500,
      enable_fuzz: false,
      enable_short_term: true,
      learning_steps: ['1m', '10m'],
      relearning_steps: ['10m'],
    }),
  );
}

function assertCompatibleWithExistingValidators(
  snapshot: FsrsSchedulingSnapshot,
): void {
  expect(isValidFsrsSchedulingSnapshot(snapshot)).toBe(true);
  const stateRecord = {
    id: 'sched-test-1',
    workspaceId: 'ws-test-1',
    flashcardId: 'card-test-1',
    algorithm: FSRS6_ALGORITHM_ID,
    snapshot,
    updatedAtIso: snapshot.lastReviewAtIso ?? snapshot.dueAtIso,
  };
  expect(
    isValidSchedulingState({
      ...stateRecord,
      schedulingEpoch: 0,
    }),
  ).toBe(true);
  expect(backupSchedulingStateSchema.safeParse(stateRecord).success).toBe(true);
}

describe('Domain FSRS-6 Scheduler Adapter', () => {
  describe('A. Initial snapshot', () => {
    it('creates a valid new-state FsrsSchedulingSnapshot compatible with existing validators', () => {
      const snapshot = createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z');

      expect(snapshot).toEqual({
        state: 'new',
        stability: 0,
        difficulty: 0,
        elapsedDays: 0,
        scheduledDays: 0,
        reps: 0,
        lapses: 0,
        dueAtIso: '2026-12-08T10:00:00.000Z',
        lastReviewAtIso: null,
      });
      assertCompatibleWithExistingValidators(snapshot);
    });

    it('normalizes offset ISO 8601 inputs to canonical UTC ISO strings', () => {
      const snapshot = createInitialFsrsSnapshot('2026-12-08T13:30:00+03:30');
      expect(snapshot.dueAtIso).toBe('2026-12-08T10:00:00.000Z');
      expect(snapshot.lastReviewAtIso).toBeNull();
    });
  });

  describe('B. FSRS-6 model identity and pinned configuration', () => {
    it('explicitly selects FSRS-6 with 21 canonical default weights and no FSRS-7 fallback', () => {
      expect(FSRS6_SCHEDULER_CONFIG.algorithm).toBe('fsrs-6');
      expect(FSRS6_SCHEDULER_CONFIG.libraryPackage).toBe(FSRS6_LIBRARY_PACKAGE);
      expect(FSRS6_SCHEDULER_CONFIG.libraryVersion).toBe(FSRS6_LIBRARY_VERSION);
      expect(FSRS6_SCHEDULER_CONFIG.engineModelIdentifier).toContain(
        'FSRS-6.0',
      );
      expect(FSRS6_SCHEDULER_CONFIG.engineModelIdentifier).not.toContain(
        'FSRS-7',
      );

      expect(FSRS6_SCHEDULER_CONFIG.weightCount).toBe(21);
      expect(FSRS6_SCHEDULER_CONFIG.defaultWeights).toHaveLength(21);
      expect(FSRS6_SCHEDULER_CONFIG.defaultWeights).toEqual([...default_w]);
      expect(FSRS6_SCHEDULER_CONFIG.defaultWeights[20]).toBe(
        FSRS6_DEFAULT_DECAY,
      );

      expect(FSRS6_SCHEDULER_CONFIG.desiredRetention).toBe(
        FSRS6_DEFAULT_DESIRED_RETENTION,
      );
      expect(FSRS6_SCHEDULER_CONFIG.maximumIntervalDays).toBe(
        FSRS6_DEFAULT_MAXIMUM_INTERVAL_DAYS,
      );
      expect(FSRS6_SCHEDULER_CONFIG.learningSteps).toEqual(
        FSRS6_LEARNING_STEPS,
      );
      expect(FSRS6_SCHEDULER_CONFIG.relearningSteps).toEqual(
        FSRS6_RELEARNING_STEPS,
      );
      expect(FSRS6_SCHEDULER_CONFIG.enableShortTerm).toBe(
        FSRS6_ENABLE_SHORT_TERM,
      );
      expect(FSRS6_SCHEDULER_CONFIG.enableFuzz).toBe(FSRS6_ENABLE_FUZZ);
    });

    it('pins ts-fsrs to an exact runtime version matching FSRS6_LIBRARY_VERSION', () => {
      expect(FSRSVersion).toBe(`v${FSRS6_LIBRARY_VERSION} using FSRS-6.0`);
      expect(FSRS6_SCHEDULER_CONFIG.libraryVersion).toBe('5.4.2');
      expect(FSRS6_SCHEDULER_CONFIG.engineModelIdentifier).toBe(FSRSVersion);
    });
  });

  describe('C. Four grades vs reference ts-fsrs FSRS-6 outputs', () => {
    it('computes exact transitions for Again, Hard, Good, and Easy from a new card', () => {
      const createdAtIso = '2026-12-08T10:00:00.000Z';
      const initial = createInitialFsrsSnapshot(createdAtIso);
      const refEngine = createReferenceEngine();
      const refCard = createEmptyCard(new Date(createdAtIso));
      const refPreview = refEngine.repeat(refCard, new Date(createdAtIso));

      const cases: ReadonlyArray<{
        readonly grade: ReviewGrade;
        readonly rating: Rating.Again | Rating.Hard | Rating.Good | Rating.Easy;
        readonly expectedUnit: 'minutes' | 'days';
        readonly expectedValue: number;
      }> = [
        {grade: 'again', rating: Rating.Again, expectedUnit: 'minutes', expectedValue: 1},
        {grade: 'hard', rating: Rating.Hard, expectedUnit: 'minutes', expectedValue: 6},
        {grade: 'good', rating: Rating.Good, expectedUnit: 'minutes', expectedValue: 10},
        {grade: 'easy', rating: Rating.Easy, expectedUnit: 'days', expectedValue: 8},
      ];

      for (const testCase of cases) {
        const result = scheduleFsrs6Review({
          currentSnapshot: initial,
          grade: testCase.grade,
          reviewedAtIso: createdAtIso,
        });
        const expected = refPreview[testCase.rating].card;

        expect(result.nextSnapshot.state).toBe(
          expected.state === State.Review ? 'review' : 'learning',
        );
        expect(result.nextSnapshot.stability).toBe(expected.stability);
        expect(result.nextSnapshot.difficulty).toBe(expected.difficulty);
        expect(result.nextSnapshot.elapsedDays).toBe(expected.elapsed_days);
        expect(result.nextSnapshot.scheduledDays).toBe(expected.scheduled_days);
        expect(result.nextSnapshot.reps).toBe(expected.reps);
        expect(result.nextSnapshot.lapses).toBe(expected.lapses);
        expect(result.nextSnapshot.dueAtIso).toBe(expected.due.toISOString());
        expect(result.nextSnapshot.lastReviewAtIso).toBe(createdAtIso);
        expect(result.nextDueAtIso).toBe(expected.due.toISOString());
        expect(result.scheduledDays).toBe(expected.scheduled_days);
        expect(result.interval.unit).toBe(testCase.expectedUnit);
        expect(result.interval.value).toBe(testCase.expectedValue);
        expect(result.isLapse).toBe(false);
        assertCompatibleWithExistingValidators(result.nextSnapshot);
      }
    });
  });

  describe('D. State transitions and chronology', () => {
    it('advances New -> Learning (10m step) -> Review (2d) cleanly', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const s0 = createInitialFsrsSnapshot(t0);

      const step1 = scheduleFsrs6Review({
        currentSnapshot: s0,
        grade: 'good',
        reviewedAtIso: t0,
      });
      expect(step1.nextSnapshot.state).toBe('learning');
      expect(step1.interval).toEqual({
        unit: 'minutes',
        value: 10,
        totalMinutes: 10,
        totalDays: 0,
      });
      expect(step1.nextDueAtIso).toBe('2026-12-08T10:10:00.000Z');

      expect(step1.nextLearningStep).toBe(1);

      const step2 = scheduleFsrs6Review({
        currentSnapshot: step1.nextSnapshot,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:10:00.000Z',
        learningStepOverride: step1.nextLearningStep,
      });
      expect(step2.nextSnapshot.state).toBe('review');
      expect(step2.nextSnapshot.scheduledDays).toBe(2);
      expect(step2.nextSnapshot.reps).toBe(2);
      expect(step2.nextDueAtIso).toBe('2026-12-10T10:10:00.000Z');
      expect(step2.interval).toEqual({
        unit: 'days',
        value: 2,
        totalMinutes: 2880,
        totalDays: 2,
      });
      assertCompatibleWithExistingValidators(step2.nextSnapshot);
    });

    it('handles multi-day Review success, Lapse -> Relearning, and recovery back to Review', () => {
      const refEngine = createReferenceEngine();
      const t0 = '2026-12-08T10:00:00.000Z';
      const s0 = createInitialFsrsSnapshot(t0);

      // Graduate via Easy (+8d)
      const r1 = scheduleFsrs6Review({
        currentSnapshot: s0,
        grade: 'easy',
        reviewedAtIso: t0,
      });
      expect(r1.nextSnapshot.state).toBe('review');
      expect(r1.nextSnapshot.scheduledDays).toBe(8);

      // Review 8 days later with Good -> matches reference engine
      const t1 = '2026-12-16T10:00:00.000Z';
      const rGood = scheduleFsrs6Review({
        currentSnapshot: r1.nextSnapshot,
        grade: 'good',
        reviewedAtIso: t1,
      });
      const refEasy = refEngine.next(createEmptyCard(new Date(t0)), new Date(t0), Rating.Easy).card;
      const refGood = refEngine.next(refEasy, new Date(t1), Rating.Good).card;

      expect(rGood.nextSnapshot.state).toBe('review');
      expect(rGood.nextSnapshot.elapsedDays).toBe(8);
      expect(rGood.nextSnapshot.scheduledDays).toBe(refGood.scheduled_days);
      expect(rGood.nextSnapshot.stability).toBe(refGood.stability);
      expect(rGood.nextSnapshot.difficulty).toBe(refGood.difficulty);
      expect(rGood.isLapse).toBe(false);

      // Lapse with Again 8 days after r1 -> enters Relearning with 10m step & lapse count 1
      const rLapse = scheduleFsrs6Review({
        currentSnapshot: r1.nextSnapshot,
        grade: 'again',
        reviewedAtIso: t1,
      });
      expect(rLapse.isLapse).toBe(true);
      expect(rLapse.nextSnapshot.state).toBe('relearning');
      expect(rLapse.nextSnapshot.lapses).toBe(1);
      expect(rLapse.nextSnapshot.scheduledDays).toBe(0);
      expect(rLapse.interval.unit).toBe('minutes');
      expect(rLapse.interval.value).toBe(10);
      expect(rLapse.nextDueAtIso).toBe('2026-12-16T10:10:00.000Z');

      // Relearning -> Good graduates back to Review
      const t2 = '2026-12-16T10:10:00.000Z';
      const rRecovered = scheduleFsrs6Review({
        currentSnapshot: rLapse.nextSnapshot,
        grade: 'good',
        reviewedAtIso: t2,
      });
      expect(rRecovered.isLapse).toBe(false);
      expect(rRecovered.nextSnapshot.state).toBe('review');
      expect(rRecovered.nextSnapshot.lapses).toBe(1);
      expect(rRecovered.nextSnapshot.reps).toBe(3);
      expect(rRecovered.nextSnapshot.scheduledDays).toBe(1);
      assertCompatibleWithExistingValidators(rRecovered.nextSnapshot);
    });

    it('applies FSRS-6 same-day short-term transition identically across equivalent timezone offsets', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const r1 = scheduleFsrs6Review({
        currentSnapshot: createInitialFsrsSnapshot(t0),
        grade: 'easy',
        reviewedAtIso: t0,
      });

      const sameDayUtc = scheduleFsrs6Review({
        currentSnapshot: r1.nextSnapshot,
        grade: 'easy',
        reviewedAtIso: '2026-12-08T12:00:00.000Z',
      });
      const sameDayOffset = scheduleFsrs6Review({
        currentSnapshot: r1.nextSnapshot,
        grade: 'easy',
        reviewedAtIso: '2026-12-08T15:30:00+03:30',
      });

      expect(sameDayUtc.nextSnapshot).toEqual(sameDayOffset.nextSnapshot);
      expect(sameDayUtc.nextSnapshot.elapsedDays).toBe(0);
      expect(sameDayUtc.nextSnapshot.lastReviewAtIso).toBe(
        '2026-12-08T12:00:00.000Z',
      );
      expect(sameDayUtc.nextSnapshot.stability).toBeGreaterThan(
        r1.nextSnapshot.stability,
      );
      expect(sameDayUtc.nextSnapshot.scheduledDays).toBeGreaterThan(
        r1.nextSnapshot.scheduledDays,
      );
    });
  });

  describe('E. Preview determinism and non-mutation', () => {
    it('returns deterministic previews for all four grades without mutating input and agrees with scheduleFsrs6Review', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const initial = createInitialFsrsSnapshot(t0);
      const afterEasy = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'easy',
        reviewedAtIso: t0,
      }).nextSnapshot;

      const frozenSnapshot = Object.freeze({...afterEasy});
      const asOfIso = '2026-12-16T10:00:00.000Z';

      const preview1 = previewFsrs6Grades({
        currentSnapshot: frozenSnapshot,
        asOfIso,
      });
      const preview2 = previewFsrs6Grades({
        currentSnapshot: frozenSnapshot,
        asOfIso,
      });

      expect(preview1).toEqual(preview2);
      expect(Object.keys(preview1).sort()).toEqual([
        'again',
        'easy',
        'good',
        'hard',
      ]);

      for (const grade of ['again', 'hard', 'good', 'easy'] as const) {
        const committed = scheduleFsrs6Review({
          currentSnapshot: frozenSnapshot,
          grade,
          reviewedAtIso: asOfIso,
        });
        expect(preview1[grade].nextSnapshot).toEqual(committed.nextSnapshot);
        expect(preview1[grade].nextDueAtIso).toBe(committed.nextDueAtIso);
        expect(preview1[grade].scheduledDays).toBe(committed.scheduledDays);
        expect(preview1[grade].interval).toEqual(committed.interval);
        expect(preview1[grade].isLapse).toBe(committed.isLapse);
      }
    });
  });

  describe('F. Validation and due classification', () => {
    it('classifies null legacy state and initialized snapshots accurately in isCardDue', () => {
      expect(isCardDue(null, '2026-12-08T10:00:00.000Z')).toBe(true);

      const snapshot = createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z');
      expect(isCardDue(snapshot, '2026-12-08T09:59:59.999Z')).toBe(false);
      expect(isCardDue(snapshot, '2026-12-08T10:00:00.000Z')).toBe(true);
      expect(isCardDue(snapshot, '2026-12-08T10:00:00.001Z')).toBe(true);
    });

    it('rejects invalid ISO timestamps, impossible calendar dates, and backward review times', () => {
      const snapshot = createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z');

      expect(() => createInitialFsrsSnapshot('')).toThrow(Fsrs6ValidationError);
      expect(() => createInitialFsrsSnapshot('not-a-date')).toThrow(
        Fsrs6ValidationError,
      );
      expect(() => createInitialFsrsSnapshot('2026-12-08')).toThrow(
        Fsrs6ValidationError,
      );
      expect(() =>
        createInitialFsrsSnapshot('2026-02-30T10:00:00.000Z'),
      ).toThrow(Fsrs6ValidationError);

      expect(() => isCardDue(null, 'invalid-date')).toThrow(
        Fsrs6ValidationError,
      );
      expect(() =>
        isCardDue(
          {...snapshot, dueAtIso: 'invalid-due'},
          '2026-12-08T10:00:00.000Z',
        ),
      ).toThrow(Fsrs6ValidationError);

      const reviewed = scheduleFsrs6Review({
        currentSnapshot: snapshot,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      }).nextSnapshot;

      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: reviewed,
          grade: 'good',
          reviewedAtIso: '2026-12-08T10:05:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);

      expect(() =>
        previewFsrs6Grades({
          currentSnapshot: reviewed,
          asOfIso: '2026-12-08T10:05:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);

      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: reviewed,
          grade: 'good',
          reviewedAtIso: '2026-12-08T09:59:59.000Z',
          learningStepOverride: 1,
        }),
      ).toThrow(Fsrs6ValidationError);
    });

    it('rejects invalid grades, non-finite numbers, bounds violations, and inconsistent snapshot states', () => {
      const initial = createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z');
      const reviewed = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'easy',
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      }).nextSnapshot;

      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: initial,
          grade: 'manual' as ReviewGrade,
          reviewedAtIso: '2026-12-08T10:00:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);

      // Inconsistent new-state invariants
      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: {...initial, stability: 2.5},
          grade: 'good',
          reviewedAtIso: '2026-12-08T10:00:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);

      // Out-of-bounds difficulty and stability
      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: {...reviewed, difficulty: 10.5},
          grade: 'good',
          reviewedAtIso: '2026-12-16T10:00:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);

      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: {...reviewed, stability: 0.0001},
          grade: 'good',
          reviewedAtIso: '2026-12-16T10:00:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);

      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: {...reviewed, stability: Number.NaN},
          grade: 'good',
          reviewedAtIso: '2026-12-16T10:00:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);

      // Inconsistent review state (scheduledDays = 0 or reps = 0)
      expect(() =>
        scheduleFsrs6Review({
          currentSnapshot: {...reviewed, scheduledDays: 0},
          grade: 'good',
          reviewedAtIso: '2026-12-16T10:00:00.000Z',
        }),
      ).toThrow(Fsrs6ValidationError);
    });

    it('rejects malformed or out-of-bounds library outputs cleanly', () => {
      const initial = createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z');
      const reviewedAtIso = '2026-12-08T10:00:00.000Z';

      expect(() =>
        validateFsrs6TransitionOutput(
          initial,
          {
            state: 'new',
            stability: 0,
            difficulty: 0,
            elapsedDays: 0,
            scheduledDays: 0,
            reps: 0,
            lapses: 0,
            dueAtIso: reviewedAtIso,
            lastReviewAtIso: null,
          },
          reviewedAtIso,
        ),
      ).toThrow(Fsrs6ValidationError);

      expect(() =>
        validateFsrs6TransitionOutput(
          initial,
          {
            state: 'review',
            stability: Number.POSITIVE_INFINITY,
            difficulty: 5,
            elapsedDays: 0,
            scheduledDays: 4,
            reps: 1,
            lapses: 0,
            dueAtIso: '2026-12-12T10:00:00.000Z',
            lastReviewAtIso: reviewedAtIso,
          },
          reviewedAtIso,
        ),
      ).toThrow(Fsrs6ValidationError);

      expect(() =>
        validateFsrs6TransitionOutput(
          initial,
          {
            state: 'review',
            stability: 4,
            difficulty: 0.5,
            elapsedDays: 0,
            scheduledDays: 4,
            reps: 1,
            lapses: 0,
            dueAtIso: '2026-12-12T10:00:00.000Z',
            lastReviewAtIso: reviewedAtIso,
          },
          reviewedAtIso,
        ),
      ).toThrow(Fsrs6ValidationError);
    });
  });

  describe('G. Deterministic ReviewLog replay and stub classification', () => {
    function makeLog(params: {
      id: string;
      grade: ReviewGrade;
      reviewedAtIso: string;
      beforeSnapshot: FsrsSchedulingSnapshot;
      afterSnapshot: FsrsSchedulingSnapshot;
      schedulingEpoch?: number;
      flashcardId?: string;
    }): ReviewLog {
      return {
        id: params.id,
        workspaceId: 'ws-test-1',
        flashcardId: params.flashcardId ?? 'card-test-1',
        schedulingEpoch: params.schedulingEpoch ?? 0,
        grade: params.grade,
        reviewedAtIso: params.reviewedAtIso,
        durationMs: 1200,
        beforeSnapshot: params.beforeSnapshot,
        afterSnapshot: params.afterSnapshot,
      };
    }

    it('recovers exact learningStep for New -> Good -> Hard -> Good (step 1) and New -> Again -> Hard -> Good (step 0)', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const createdAt = '2026-12-08T09:00:00.000Z';
      const initial = createInitialFsrsSnapshot(createdAt);

      // Path A: New -> Good (step 1) -> Hard (stays step 1) -> Good (Review +2d)
      const a1 = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'good',
        reviewedAtIso: t0,
      });
      expect(a1.nextLearningStep).toBe(1);
      const t1 = '2026-12-08T10:10:00.000Z';
      const a2 = scheduleFsrs6Review({
        currentSnapshot: a1.nextSnapshot,
        grade: 'hard',
        reviewedAtIso: t1,
        learningStepOverride: a1.nextLearningStep,
      });
      expect(a2.nextSnapshot.state).toBe('learning');
      expect(a2.nextLearningStep).toBe(1);

      const replayA = replayFsrs6LearningStep({
        flashcardId: 'card-a',
        persistedSnapshot: a2.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-a1',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initial,
            afterSnapshot: a1.nextSnapshot,
          }),
          makeLog({
            id: 'log-a2',
            grade: 'hard',
            reviewedAtIso: t1,
            beforeSnapshot: a1.nextSnapshot,
            afterSnapshot: a2.nextSnapshot,
          }),
        ],
      });
      expect(replayA).toEqual({
        valid: true,
        learningStep: 1,
        replayedLogCount: 2,
        excludedStubLogCount: 0,
      });

      const a3 = scheduleFsrs6Review({
        currentSnapshot: a2.nextSnapshot,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:20:00.000Z',
        learningStepOverride: replayA.valid ? replayA.learningStep : undefined,
      });
      expect(a3.nextSnapshot.state).toBe('review');
      expect(a3.scheduledDays).toBe(2);

      // Path B: New -> Again (step 0) -> Hard (stays step 0) -> Good (Learning 10m, step 1)
      const b1 = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'again',
        reviewedAtIso: t0,
      });
      expect(b1.nextLearningStep).toBe(0);
      const b2 = scheduleFsrs6Review({
        currentSnapshot: b1.nextSnapshot,
        grade: 'hard',
        reviewedAtIso: t1,
        learningStepOverride: b1.nextLearningStep,
      });
      expect(b2.nextSnapshot.state).toBe('learning');
      expect(b2.nextLearningStep).toBe(0);

      const replayB = replayFsrs6LearningStep({
        flashcardId: 'card-b',
        persistedSnapshot: b2.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-b1',
            grade: 'again',
            reviewedAtIso: t0,
            beforeSnapshot: initial,
            afterSnapshot: b1.nextSnapshot,
          }),
          makeLog({
            id: 'log-b2',
            grade: 'hard',
            reviewedAtIso: t1,
            beforeSnapshot: b1.nextSnapshot,
            afterSnapshot: b2.nextSnapshot,
          }),
        ],
      });
      expect(replayB).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 2,
        excludedStubLogCount: 0,
      });

      const b3 = scheduleFsrs6Review({
        currentSnapshot: b2.nextSnapshot,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:20:00.000Z',
        learningStepOverride: replayB.valid ? replayB.learningStep : undefined,
      });
      expect(b3.nextSnapshot.state).toBe('learning');
      expect(b3.nextLearningStep).toBe(1);
      expect(b3.interval.unit).toBe('minutes');
      expect(b3.interval.value).toBe(10);
    });

    it('accepts canonical New initial beforeSnapshot even when dueAtIso differs from flashcard.createdAtIso', () => {
      const dueA = '2026-12-01T08:00:00.000Z';
      const initialBefore = createInitialFsrsSnapshot(dueA);
      const t0 = '2026-12-08T10:00:00.000Z';
      const r1 = scheduleFsrs6Review({
        currentSnapshot: initialBefore,
        grade: 'good',
        reviewedAtIso: t0,
      });

      const replay = replayFsrs6LearningStep({
        flashcardId: 'card-dec2',
        persistedSnapshot: r1.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-dec2',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initialBefore,
            afterSnapshot: r1.nextSnapshot,
          }),
        ],
      });
      expect(replay.valid).toBe(true);
      if (replay.valid) {
        expect(replay.learningStep).toBe(1);
      }
    });

    it('short-circuits non-learning states without requiring ReviewLogs', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const initial = createInitialFsrsSnapshot(t0);
      const reviewCard = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'easy',
        reviewedAtIso: t0,
      }).nextSnapshot;
      const relearningCard = scheduleFsrs6Review({
        currentSnapshot: reviewCard,
        grade: 'again',
        reviewedAtIso: '2026-12-16T10:00:00.000Z',
      }).nextSnapshot;

      expect(
        replayFsrs6LearningStep({
          flashcardId: 'card-new',
          persistedSnapshot: initial,
          reviewLogs: [],
        }),
      ).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 0,
        excludedStubLogCount: 0,
      });

      expect(
        replayFsrs6LearningStep({
          flashcardId: 'card-review',
          persistedSnapshot: reviewCard,
          reviewLogs: [],
        }),
      ).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 0,
        excludedStubLogCount: 0,
      });

      expect(
        replayFsrs6LearningStep({
          flashcardId: 'card-relearning',
          persistedSnapshot: relearningCard,
          reviewLogs: [],
        }),
      ).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 0,
        excludedStubLogCount: 0,
      });
    });

    it('classifies and excludes Stage 2.7 stub logs cleanly across both learning replay and null legacy state', () => {
      const stubSnapshot = createInitialFsrsSnapshot('2026-12-04T10:00:00.000Z');
      const stubLog = makeLog({
        id: 'stub-1',
        grade: 'good',
        reviewedAtIso: '2026-12-04T10:05:00.000Z',
        beforeSnapshot: stubSnapshot,
        afterSnapshot: createInitialFsrsSnapshot('2026-12-04T13:30:00+03:30'),
      });
      expect(isLegacyStage27StubReviewLog(stubLog)).toBe(true);

      // Legacy null state with only stub logs is allowed to start from canonical New
      const legacyNullResult = replayFsrs6LearningStep({
        flashcardId: 'card-legacy',
        persistedSnapshot: null,
        reviewLogs: [stubLog],
      });
      expect(legacyNullResult).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 0,
        excludedStubLogCount: 1,
      });

      // Learning state with excluded stub log + valid FSRS-6 transition succeeds
      const fsrsStart = createInitialFsrsSnapshot('2026-12-08T10:00:00.000Z');
      const fsrsStep1 = scheduleFsrs6Review({
        currentSnapshot: fsrsStart,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
      });
      const fsrsLog = makeLog({
        id: 'fsrs-1',
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:00:00.000Z',
        beforeSnapshot: fsrsStart,
        afterSnapshot: fsrsStep1.nextSnapshot,
      });
      expect(isLegacyStage27StubReviewLog(fsrsLog)).toBe(false);

      const mixedResult = replayFsrs6LearningStep({
        flashcardId: 'card-mixed',
        persistedSnapshot: fsrsStep1.nextSnapshot,
        reviewLogs: [stubLog, fsrsLog],
      });
      expect(mixedResult).toEqual({
        valid: true,
        learningStep: 1,
        replayedLogCount: 1,
        excludedStubLogCount: 1,
      });

      // Null state with a non-stub FSRS-6 log fails with MISSING_PERSISTED_STATE
      const missingStateResult = replayFsrs6LearningStep({
        flashcardId: 'card-missing-state',
        persistedSnapshot: null,
        reviewLogs: [stubLog, fsrsLog],
      });
      expect(missingStateResult.valid).toBe(false);
      if (!missingStateResult.valid) {
        expect(missingStateResult.diagnostic.code).toBe(
          'MISSING_PERSISTED_STATE',
        );
      }
    });

    it('orders equal-timestamp logs by beforeSnapshot.reps and rejects AMBIGUOUS_ORDERING when timestamps and reps both match', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const initial = createInitialFsrsSnapshot(t0);
      const r1 = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'good',
        reviewedAtIso: t0,
      });
      const r2 = scheduleFsrs6Review({
        currentSnapshot: r1.nextSnapshot,
        grade: 'hard',
        reviewedAtIso: t0,
        learningStepOverride: r1.nextLearningStep,
      });

      // Out-of-order array with equal timestamp but distinct reps (0 vs 1) succeeds
      const orderedResult = replayFsrs6LearningStep({
        flashcardId: 'card-tiebreak',
        persistedSnapshot: r2.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-z-second',
            grade: 'hard',
            reviewedAtIso: t0,
            beforeSnapshot: r1.nextSnapshot,
            afterSnapshot: r2.nextSnapshot,
          }),
          makeLog({
            id: 'log-a-first',
            grade: 'good',
            reviewedAtIso: '2026-12-08T13:30:00+03:30',
            beforeSnapshot: initial,
            afterSnapshot: r1.nextSnapshot,
          }),
        ],
      });
      expect(orderedResult).toEqual({
        valid: true,
        learningStep: 1,
        replayedLogCount: 2,
        excludedStubLogCount: 0,
      });

      // Equal UTC timestamp AND equal beforeSnapshot.reps fails with AMBIGUOUS_ORDERING
      const ambiguousResult = replayFsrs6LearningStep({
        flashcardId: 'card-ambiguous',
        persistedSnapshot: r1.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-1',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initial,
            afterSnapshot: r1.nextSnapshot,
          }),
          makeLog({
            id: 'log-2',
            grade: 'again',
            reviewedAtIso: '2026-12-08T13:30:00+03:30',
            beforeSnapshot: initial,
            afterSnapshot: r1.nextSnapshot,
          }),
        ],
      });
      expect(ambiguousResult.valid).toBe(false);
      if (!ambiguousResult.valid) {
        expect(ambiguousResult.diagnostic.code).toBe('AMBIGUOUS_ORDERING');
      }
    });

    it('detects MISSING_LOGS, NON_CHAINED_HISTORY, TRANSITION_DIVERGENCE, FINAL_STATE_DIVERGENCE, and enforces 1e-9 float tolerance', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const t1 = '2026-12-08T10:10:00.000Z';
      const initial = createInitialFsrsSnapshot(t0);
      const r1 = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'good',
        reviewedAtIso: t0,
      });
      const r2 = scheduleFsrs6Review({
        currentSnapshot: r1.nextSnapshot,
        grade: 'hard',
        reviewedAtIso: t1,
        learningStepOverride: r1.nextLearningStep,
      });

      // 1. MISSING_LOGS
      const missingLogs = replayFsrs6LearningStep({
        flashcardId: 'card-missing-logs',
        persistedSnapshot: r1.nextSnapshot,
        reviewLogs: [],
      });
      expect(missingLogs.valid).toBe(false);
      if (!missingLogs.valid) {
        expect(missingLogs.diagnostic.code).toBe('MISSING_LOGS');
      }

      // 2. NON_CHAINED_HISTORY (missing first log)
      const nonChainedStart = replayFsrs6LearningStep({
        flashcardId: 'card-non-chained',
        persistedSnapshot: r2.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-2',
            grade: 'hard',
            reviewedAtIso: t1,
            beforeSnapshot: r1.nextSnapshot,
            afterSnapshot: r2.nextSnapshot,
          }),
        ],
      });
      expect(nonChainedStart.valid).toBe(false);
      if (!nonChainedStart.valid) {
        expect(nonChainedStart.diagnostic.code).toBe('NON_CHAINED_HISTORY');
      }

      // 3. NON_CHAINED_HISTORY (gap between log 1 after and log 2 before)
      const tamperedBefore = {...r1.nextSnapshot, stability: r1.nextSnapshot.stability + 0.5};
      const nonChainedMiddle = replayFsrs6LearningStep({
        flashcardId: 'card-non-chained-mid',
        persistedSnapshot: r2.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-1',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initial,
            afterSnapshot: r1.nextSnapshot,
          }),
          makeLog({
            id: 'log-2',
            grade: 'hard',
            reviewedAtIso: t1,
            beforeSnapshot: tamperedBefore,
            afterSnapshot: r2.nextSnapshot,
          }),
        ],
      });
      expect(nonChainedMiddle.valid).toBe(false);
      if (!nonChainedMiddle.valid) {
        expect(nonChainedMiddle.diagnostic.code).toBe('NON_CHAINED_HISTORY');
        expect(nonChainedMiddle.diagnostic.field).toBe('stability');
      }

      // 4. TRANSITION_DIVERGENCE (afterSnapshot outside 1e-9 float tolerance)
      const slightlyBeyondTolerance = {
        ...r1.nextSnapshot,
        stability: r1.nextSnapshot.stability + FSRS6_REPLAY_FLOAT_TOLERANCE * 10,
      };
      const transitionDiv = replayFsrs6LearningStep({
        flashcardId: 'card-div-trans',
        persistedSnapshot: slightlyBeyondTolerance,
        reviewLogs: [
          makeLog({
            id: 'log-1',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initial,
            afterSnapshot: slightlyBeyondTolerance,
          }),
        ],
      });
      expect(transitionDiv.valid).toBe(false);
      if (!transitionDiv.valid) {
        expect(transitionDiv.diagnostic.code).toBe('TRANSITION_DIVERGENCE');
        expect(transitionDiv.diagnostic.field).toBe('stability');
      }

      // 5. Within 1e-9 float tolerance passes
      const withinTolerance = {
        ...r1.nextSnapshot,
        stability: r1.nextSnapshot.stability + FSRS6_REPLAY_FLOAT_TOLERANCE * 0.5,
        difficulty: r1.nextSnapshot.difficulty + FSRS6_REPLAY_FLOAT_TOLERANCE * 0.5,
      };
      const withinTolResult = replayFsrs6LearningStep({
        flashcardId: 'card-tol-ok',
        persistedSnapshot: withinTolerance,
        reviewLogs: [
          makeLog({
            id: 'log-1',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initial,
            afterSnapshot: withinTolerance,
          }),
        ],
      });
      expect(withinTolResult.valid).toBe(true);

      // 6. FINAL_STATE_DIVERGENCE (persisted snapshot disagrees with last replayed log)
      const finalDiv = replayFsrs6LearningStep({
        flashcardId: 'card-div-final',
        persistedSnapshot: r2.nextSnapshot,
        reviewLogs: [
          makeLog({
            id: 'log-1',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initial,
            afterSnapshot: r1.nextSnapshot,
          }),
        ],
      });
      expect(finalDiv.valid).toBe(false);
      if (!finalDiv.valid) {
        expect(finalDiv.diagnostic.code).toBe('FINAL_STATE_DIVERGENCE');
      }
    });
  });

  describe('H. Deterministic due queue ordering and timestamp normalization', () => {
    it('normalizes offset timestamps to canonical UTC ISO and classifies queue tiers accurately', () => {
      expect(
        normalizeFsrs6Timestamp('2026-12-08T13:30:00+03:30', 'asOfIso'),
      ).toBe('2026-12-08T10:00:00.000Z');
      expect(classifyDueReviewQueueTier('learning')).toBe('learning-relearning');
      expect(classifyDueReviewQueueTier('relearning')).toBe(
        'learning-relearning',
      );
      expect(classifyDueReviewQueueTier('review')).toBe('review');
      expect(classifyDueReviewQueueTier('new')).toBe('new');
    });

    it('orders Learning/Relearning < Review < New, then dueAt ascending, createdAt ascending, and id ascending regardless of input order', () => {
      const items: readonly DueReviewQueueSortKey[] = [
        {
          id: 'new-b',
          state: 'new',
          dueAtIso: '2026-12-01T10:00:00.000Z',
          createdAtIso: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'new-a',
          state: 'new',
          dueAtIso: '2026-12-01T10:00:00.000Z',
          createdAtIso: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'new-earlier-created',
          state: 'new',
          dueAtIso: '2026-12-01T10:00:00.000Z',
          createdAtIso: '2026-12-01T09:00:00.000Z',
        },
        {
          id: 'review-later',
          state: 'review',
          dueAtIso: '2026-12-07T10:00:00.000Z',
          createdAtIso: '2026-12-01T08:00:00.000Z',
        },
        {
          id: 'review-earlier',
          state: 'review',
          dueAtIso: '2026-12-06T10:00:00.000Z',
          createdAtIso: '2026-12-02T08:00:00.000Z',
        },
        {
          id: 'relearning-due-2',
          state: 'relearning',
          dueAtIso: '2026-12-08T10:05:00.000Z',
          createdAtIso: '2026-12-01T08:00:00.000Z',
        },
        {
          id: 'learning-due-1',
          state: 'learning',
          dueAtIso: '2026-12-08T13:31:00+03:30', // 10:01:00Z
          createdAtIso: '2026-12-02T08:00:00.000Z',
        },
      ];

      const forward = [...items].sort(compareDueReviewQueueEntries).map((i) => i.id);
      const reversed = [...items]
        .reverse()
        .sort(compareDueReviewQueueEntries)
        .map((i) => i.id);

      expect(forward).toEqual([
        'learning-due-1',
        'relearning-due-2',
        'review-earlier',
        'review-later',
        'new-earlier-created',
        'new-a',
        'new-b',
      ]);
      expect(reversed).toEqual(forward);
    });
  });

  describe('I. Stage 3.6E.2A: Scheduling Epoch, SchedulingResetEvent, and Replay Recovery', () => {
    function makeTestLog(params: {
      id: string;
      grade: ReviewGrade;
      reviewedAtIso: string;
      beforeSnapshot: FsrsSchedulingSnapshot;
      afterSnapshot: FsrsSchedulingSnapshot;
      schedulingEpoch: number;
      flashcardId?: string;
    }): ReviewLog {
      return {
        id: params.id,
        workspaceId: 'ws-test-1',
        flashcardId: params.flashcardId ?? 'card-epoch-1',
        schedulingEpoch: params.schedulingEpoch,
        grade: params.grade,
        reviewedAtIso: params.reviewedAtIso,
        durationMs: 950,
        beforeSnapshot: params.beforeSnapshot,
        afterSnapshot: params.afterSnapshot,
      };
    }

    it('1. enforces Safe Integer epoch bounds and rejects unsafe/negative/overflow epochs', () => {
      expect(isValidSchedulingEpoch(0)).toBe(true);
      expect(isValidSchedulingEpoch(1)).toBe(true);
      expect(isValidSchedulingEpoch(Number.MAX_SAFE_INTEGER)).toBe(true);
      expect(isValidPositiveSchedulingEpoch(0)).toBe(false);
      expect(isValidPositiveSchedulingEpoch(1)).toBe(true);
      expect(isValidPositiveSchedulingEpoch(Number.MAX_SAFE_INTEGER)).toBe(true);

      for (const badEpoch of [
        Number.MAX_SAFE_INTEGER + 1,
        1e21,
        -1,
        1.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
      ]) {
        expect(isValidSchedulingEpoch(badEpoch)).toBe(false);
        expect(isValidPositiveSchedulingEpoch(badEpoch)).toBe(false);
      }

      expect(canIncrementSchedulingEpoch(Number.MAX_SAFE_INTEGER - 1)).toBe(
        true,
      );
      expect(canIncrementSchedulingEpoch(Number.MAX_SAFE_INTEGER)).toBe(false);

      expect(() =>
        createCanonicalResetEvent({
          id: 'reset-overflow',
          workspaceId: 'ws-test-1',
          flashcardId: 'card-epoch-1',
          previousEpoch: Number.MAX_SAFE_INTEGER,
          reason: 'user-confirmed-reset',
          diagnosticCode: null,
          occurredAtIso: '2026-12-09T10:00:00.000Z',
          previousSchedulingUpdatedAtIso: null,
          previousSnapshotStatus: 'missing-state',
          previousSnapshot: null,
        }),
      ).toThrow(Fsrs6ValidationError);

      const unsafePersistedReplay = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: createInitialFsrsSnapshot('2026-12-09T10:00:00.000Z'),
        persistedSchedulingEpoch: Number.MAX_SAFE_INTEGER + 1,
        reviewLogs: [],
        resetEvents: [],
      });
      expect(unsafePersistedReplay.valid).toBe(false);
      if (!unsafePersistedReplay.valid) {
        expect(unsafePersistedReplay.diagnostic.code).toBe(
          'EPOCH_CONSISTENCY_VIOLATION',
        );
        expect(unsafePersistedReplay.canAutoRecover).toBe(false);
      }
    });

    it('2. validates SchedulingResetEvent chains (contiguous, gapped, duplicate, wrong start) and capture statuses', () => {
      const t1 = '2026-12-08T12:00:00.000Z';
      const t2 = '2026-12-09T12:00:00.000Z';
      const prevSnap = scheduleFsrs6Review({
        currentSnapshot: createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z'),
        grade: 'easy',
        reviewedAtIso: '2026-12-01T10:00:00.000Z',
      }).nextSnapshot;

      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: t1,
        previousSchedulingUpdatedAtIso: '2026-12-01T10:00:00.000Z',
        previousSnapshotStatus: 'captured',
        previousSnapshot: prevSnap,
      });
      const ev2 = createCanonicalResetEvent({
        id: 'reset-2',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 1,
        reason: 'corruption-repair-reset',
        diagnosticCode: 'TRANSITION_DIVERGENCE',
        occurredAtIso: t2,
        previousSchedulingUpdatedAtIso: null,
        previousSnapshotStatus: 'corrupt-omitted',
        previousSnapshot: null,
      });

      const validChain = validateResetEventChain({
        flashcardId: 'card-epoch-1',
        resetEvents: [ev2, ev1], // out-of-order input sorted cleanly
      });
      expect(validChain.valid).toBe(true);
      if (validChain.valid) {
        expect(validChain.maxResetEpoch).toBe(2);
        expect(validChain.latestResetEvent?.id).toBe('reset-2');
      }

      // Gapped [1, 3]
      const ev3 = createCanonicalResetEvent({
        id: 'reset-3',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 2,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: '2026-12-10T12:00:00.000Z',
        previousSchedulingUpdatedAtIso: null,
        previousSnapshotStatus: 'missing-state',
        previousSnapshot: null,
      });
      const gapped = validateResetEventChain({
        flashcardId: 'card-epoch-1',
        resetEvents: [ev1, ev3],
      });
      expect(gapped.valid).toBe(false);
      if (!gapped.valid) {
        expect(gapped.diagnostic.code).toBe('EPOCH_CONSISTENCY_VIOLATION');
      }

      // Duplicate [1, 1]
      const duplicate = validateResetEventChain({
        flashcardId: 'card-epoch-1',
        resetEvents: [ev1, {...ev1, id: 'reset-1-dup'}],
      });
      expect(duplicate.valid).toBe(false);
      if (!duplicate.valid) {
        expect(duplicate.diagnostic.code).toBe('EPOCH_CONSISTENCY_VIOLATION');
      }

      // Wrong start [2]
      const wrongStart = validateResetEventChain({
        flashcardId: 'card-epoch-1',
        resetEvents: [ev2],
      });
      expect(wrongStart.valid).toBe(false);
      if (!wrongStart.valid) {
        expect(wrongStart.diagnostic.code).toBe('EPOCH_CONSISTENCY_VIOLATION');
      }

      // corrupt-omitted requires non-null diagnosticCode and null previousSnapshot; never raw corrupt data
      const rawCorruptOmittedWithDiagNull: SchedulingResetEvent = {
        ...ev2,
        diagnosticCode: null,
      };
      expect(
        validateSchedulingResetEvent(rawCorruptOmittedWithDiagNull).valid,
      ).toBe(false);

      const corruptOmittedWithPayload: SchedulingResetEvent = {
        ...ev2,
        previousSnapshot: prevSnap,
      };
      expect(validateSchedulingResetEvent(corruptOmittedWithPayload).valid).toBe(
        false,
      );

      // resetSnapshot.dueAtIso must equal occurredAtIso
      const mismatchedResetDue: SchedulingResetEvent = {
        ...ev1,
        resetSnapshot: createInitialFsrsSnapshot('2026-12-08T12:00:01.000Z'),
      };
      expect(validateSchedulingResetEvent(mismatchedResetDue).valid).toBe(false);
    });

    it('3. rejects ReviewLog with future schedulingEpoch > activeEpoch even before null or non-learning short-circuits', () => {
      const t0 = '2026-12-08T10:00:00.000Z';
      const initial = createInitialFsrsSnapshot(t0);
      const reviewed = scheduleFsrs6Review({
        currentSnapshot: initial,
        grade: 'easy',
        reviewedAtIso: t0,
      }).nextSnapshot;

      const futureLog = makeTestLog({
        id: 'log-future',
        grade: 'easy',
        reviewedAtIso: t0,
        beforeSnapshot: initial,
        afterSnapshot: reviewed,
        schedulingEpoch: 1,
      });

      // Review (non-learning) state in epoch 0 with future log in epoch 1 -> EPOCH_CONSISTENCY_VIOLATION
      const nonLearningRes = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: reviewed,
        persistedSchedulingEpoch: 0,
        reviewLogs: [futureLog],
        resetEvents: [],
      });
      expect(nonLearningRes.valid).toBe(false);
      if (!nonLearningRes.valid) {
        expect(nonLearningRes.diagnostic.code).toBe(
          'EPOCH_CONSISTENCY_VIOLATION',
        );
        expect(nonLearningRes.canAutoRecover).toBe(false);
      }

      // Missing state (null) with activeEpoch = 0 and future log in epoch 1 -> EPOCH_CONSISTENCY_VIOLATION
      const missingStateRes = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: null,
        reviewLogs: [futureLog],
        resetEvents: [],
      });
      expect(missingStateRes.valid).toBe(false);
      if (!missingStateRes.valid) {
        expect(missingStateRes.diagnostic.code).toBe(
          'EPOCH_CONSISTENCY_VIOLATION',
        );
        expect(missingStateRes.canAutoRecover).toBe(false);
      }
    });

    it('4. strictly excludes prior-epoch ReviewLogs from replay and learningStep calculation', () => {
      const t0 = '2026-12-01T10:00:00.000Z';
      const init0 = createInitialFsrsSnapshot(t0);
      const e0Step1 = scheduleFsrs6Review({
        currentSnapshot: init0,
        grade: 'good',
        reviewedAtIso: t0,
      });

      // Broken/divergent log in Epoch 0 that MUST NOT affect Epoch 1 replay
      const brokenEpoch0Log = makeTestLog({
        id: 'log-e0-broken',
        grade: 'good',
        reviewedAtIso: t0,
        beforeSnapshot: init0,
        afterSnapshot: {
          ...e0Step1.nextSnapshot,
          stability: e0Step1.nextSnapshot.stability + 42,
        },
        schedulingEpoch: 0,
      });

      const resetAt = '2026-12-08T10:00:00.000Z';
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'corruption-repair-reset',
        diagnosticCode: 'TRANSITION_DIVERGENCE',
        occurredAtIso: resetAt,
        previousSchedulingUpdatedAtIso: t0,
        previousSnapshotStatus: 'corrupt-omitted',
        previousSnapshot: null,
      });

      // Epoch 1: New -> Again (step 0) -> Hard (stays step 0)
      const e1Step1 = scheduleFsrs6Review({
        currentSnapshot: ev1.resetSnapshot,
        grade: 'again',
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
      });
      const e1Step2 = scheduleFsrs6Review({
        currentSnapshot: e1Step1.nextSnapshot,
        grade: 'hard',
        reviewedAtIso: '2026-12-08T10:06:00.000Z',
        learningStepOverride: e1Step1.nextLearningStep,
      });

      const res = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: e1Step2.nextSnapshot,
        persistedSchedulingEpoch: 1,
        resetEvents: [ev1],
        reviewLogs: [
          brokenEpoch0Log,
          makeTestLog({
            id: 'log-e1-1',
            grade: 'again',
            reviewedAtIso: '2026-12-08T10:05:00.000Z',
            beforeSnapshot: ev1.resetSnapshot,
            afterSnapshot: e1Step1.nextSnapshot,
            schedulingEpoch: 1,
          }),
          makeTestLog({
            id: 'log-e1-2',
            grade: 'hard',
            reviewedAtIso: '2026-12-08T10:06:00.000Z',
            beforeSnapshot: e1Step1.nextSnapshot,
            afterSnapshot: e1Step2.nextSnapshot,
            schedulingEpoch: 1,
          }),
        ],
      });

      expect(res).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 2,
        excludedStubLogCount: 0,
      });
    });

    it('5. checks all 9 fields of persisted snapshot against latestResetEvent.resetSnapshot BEFORE any non-learning short-circuit when activeEpoch > 0 and active logs = 0', () => {
      const resetAt = '2026-12-08T10:00:00.000Z';
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: resetAt,
        previousSchedulingUpdatedAtIso: null,
        previousSnapshotStatus: 'missing-state',
        previousSnapshot: null,
      });

      // Exact match passes
      expect(
        replayFsrs6LearningStep({
          flashcardId: 'card-epoch-1',
          persistedSnapshot: ev1.resetSnapshot,
          persistedSchedulingEpoch: 1,
          resetEvents: [ev1],
          reviewLogs: [],
        }),
      ).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 0,
        excludedStubLogCount: 0,
      });

      // Tampering dueAtIso in New state must NOT short-circuit -> RESET_BASELINE_DIVERGENCE
      const badDueRes = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: createInitialFsrsSnapshot('2026-12-09T10:00:00.000Z'),
        persistedSchedulingEpoch: 1,
        resetEvents: [ev1],
        reviewLogs: [],
      });
      expect(badDueRes.valid).toBe(false);
      if (!badDueRes.valid) {
        expect(badDueRes.diagnostic.code).toBe('RESET_BASELINE_DIVERGENCE');
        expect(badDueRes.diagnostic.field).toBe('dueAtIso');
        expect(badDueRes.canAutoRecover).toBe(false);
      }

      // Tampering to valid non-new (e.g., review) state with 0 active logs must NOT short-circuit
      const graduated = scheduleFsrs6Review({
        currentSnapshot: ev1.resetSnapshot,
        grade: 'easy',
        reviewedAtIso: resetAt,
      }).nextSnapshot;

      const badStateRes = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: graduated,
        persistedSchedulingEpoch: 1,
        resetEvents: [ev1],
        reviewLogs: [],
      });
      expect(badStateRes.valid).toBe(false);
      if (!badStateRes.valid) {
        expect(badStateRes.diagnostic.code).toBe('RESET_BASELINE_DIVERGENCE');
        expect(badStateRes.diagnostic.field).toBe('state');
        expect(badStateRes.canAutoRecover).toBe(false);
      }
    });

    it('6. preserves the Epoch 0 arbitrary valid dueAtIso exception', () => {
      const arbitraryDue = '2025-01-15T06:30:00.000Z';
      const initBefore = createInitialFsrsSnapshot(arbitraryDue);
      const t0 = '2026-12-08T10:00:00.000Z';
      const step1 = scheduleFsrs6Review({
        currentSnapshot: initBefore,
        grade: 'good',
        reviewedAtIso: t0,
      });

      const res = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-0',
        persistedSnapshot: step1.nextSnapshot,
        persistedSchedulingEpoch: 0,
        resetEvents: [],
        reviewLogs: [
          makeTestLog({
            id: 'log-e0-1',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: initBefore,
            afterSnapshot: step1.nextSnapshot,
            schedulingEpoch: 0,
            flashcardId: 'card-epoch-0',
          }),
        ],
      });

      expect(res).toEqual({
        valid: true,
        learningStep: 1,
        replayedLogCount: 1,
        excludedStubLogCount: 0,
      });
    });

    it('7. recovers missing SchedulingState in activeEpoch > 0 with zero active logs from latestResetEvent.resetSnapshot', () => {
      const t0 = '2026-12-01T10:00:00.000Z';
      const init0 = createInitialFsrsSnapshot(t0);
      const r0 = scheduleFsrs6Review({
        currentSnapshot: init0,
        grade: 'easy',
        reviewedAtIso: t0,
      });
      const resetAt = '2026-12-08T10:00:00.000Z';
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: resetAt,
        previousSchedulingUpdatedAtIso: t0,
        previousSnapshotStatus: 'captured',
        previousSnapshot: r0.nextSnapshot,
      });

      const res = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: null,
        resetEvents: [ev1],
        reviewLogs: [
          makeTestLog({
            id: 'log-e0-1',
            grade: 'easy',
            reviewedAtIso: t0,
            beforeSnapshot: init0,
            afterSnapshot: r0.nextSnapshot,
            schedulingEpoch: 0,
          }),
        ],
      });

      expect(res.valid).toBe(false);
      if (!res.valid) {
        expect(res.diagnostic.code).toBe('MISSING_PERSISTED_STATE');
        expect(res.canAutoRecover).toBe(true);
        expect(res.recovery).toEqual({
          canAutoRecover: true,
          action: 'restore-reset-baseline',
          targetEpoch: 1,
          recoveredSnapshot: ev1.resetSnapshot,
          recoveredLearningStep: 0,
        });
      }
    });

    it('8. recovers missing SchedulingState from valid multi-log FSRS-6 chain in both epoch = 0 and epoch = 1', () => {
      // Epoch 0 multi-log recovery
      const t0 = '2026-12-08T10:00:00.000Z';
      const t1 = '2026-12-08T10:01:00.000Z';
      const init0 = createInitialFsrsSnapshot(t0);
      const e0s1 = scheduleFsrs6Review({
        currentSnapshot: init0,
        grade: 'again',
        reviewedAtIso: t0,
      });
      const e0s2 = scheduleFsrs6Review({
        currentSnapshot: e0s1.nextSnapshot,
        grade: 'good',
        reviewedAtIso: t1,
        learningStepOverride: e0s1.nextLearningStep,
      });

      const recEpoch0 = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-0',
        persistedSnapshot: null,
        resetEvents: [],
        reviewLogs: [
          makeTestLog({
            id: 'log-e0-1',
            grade: 'again',
            reviewedAtIso: t0,
            beforeSnapshot: init0,
            afterSnapshot: e0s1.nextSnapshot,
            schedulingEpoch: 0,
            flashcardId: 'card-epoch-0',
          }),
          makeTestLog({
            id: 'log-e0-2',
            grade: 'good',
            reviewedAtIso: t1,
            beforeSnapshot: e0s1.nextSnapshot,
            afterSnapshot: e0s2.nextSnapshot,
            schedulingEpoch: 0,
            flashcardId: 'card-epoch-0',
          }),
        ],
      });

      expect(recEpoch0.valid).toBe(false);
      if (!recEpoch0.valid) {
        expect(recEpoch0.diagnostic.code).toBe('MISSING_PERSISTED_STATE');
        expect(recEpoch0.canAutoRecover).toBe(true);
        expect(recEpoch0.recovery).toEqual({
          canAutoRecover: true,
          action: 'rebuild-from-replay',
          targetEpoch: 0,
          recoveredSnapshot: e0s2.nextSnapshot,
          recoveredLearningStep: e0s2.nextLearningStep,
        });
      }

      // Epoch 1 multi-log recovery (ignoring divergent Epoch 0 history)
      const resetAt = '2026-12-09T09:00:00.000Z';
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: resetAt,
        previousSchedulingUpdatedAtIso: t1,
        previousSnapshotStatus: 'captured',
        previousSnapshot: e0s2.nextSnapshot,
      });

      const e1t0 = '2026-12-09T09:05:00.000Z';
      const e1t1 = '2026-12-09T09:15:00.000Z';
      const e1s1 = scheduleFsrs6Review({
        currentSnapshot: ev1.resetSnapshot,
        grade: 'good',
        reviewedAtIso: e1t0,
      });
      const e1s2 = scheduleFsrs6Review({
        currentSnapshot: e1s1.nextSnapshot,
        grade: 'good',
        reviewedAtIso: e1t1,
        learningStepOverride: e1s1.nextLearningStep,
      });
      expect(e1s2.nextSnapshot.state).toBe('review');

      const recEpoch1 = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: null,
        resetEvents: [ev1],
        reviewLogs: [
          makeTestLog({
            id: 'log-e0-diverged',
            grade: 'good',
            reviewedAtIso: t0,
            beforeSnapshot: init0,
            afterSnapshot: {...e0s1.nextSnapshot, stability: 999},
            schedulingEpoch: 0,
          }),
          makeTestLog({
            id: 'log-e1-1',
            grade: 'good',
            reviewedAtIso: e1t0,
            beforeSnapshot: ev1.resetSnapshot,
            afterSnapshot: e1s1.nextSnapshot,
            schedulingEpoch: 1,
          }),
          makeTestLog({
            id: 'log-e1-2',
            grade: 'good',
            reviewedAtIso: e1t1,
            beforeSnapshot: e1s1.nextSnapshot,
            afterSnapshot: e1s2.nextSnapshot,
            schedulingEpoch: 1,
          }),
        ],
      });

      expect(recEpoch1.valid).toBe(false);
      if (!recEpoch1.valid) {
        expect(recEpoch1.diagnostic.code).toBe('MISSING_PERSISTED_STATE');
        expect(recEpoch1.canAutoRecover).toBe(true);
        expect(recEpoch1.recovery).toEqual({
          canAutoRecover: true,
          action: 'rebuild-from-replay',
          targetEpoch: 1,
          recoveredSnapshot: e1s2.nextSnapshot,
          recoveredLearningStep: e1s2.nextLearningStep,
        });
      }
    });

    it('9-12. forbids missing-state auto-recovery on RESET_BASELINE_DIVERGENCE, AMBIGUOUS_ORDERING, NON_CHAINED_HISTORY, and TRANSITION_DIVERGENCE', () => {
      const resetAt = '2026-12-08T10:00:00.000Z';
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: resetAt,
        previousSchedulingUpdatedAtIso: null,
        previousSnapshotStatus: 'missing-state',
        previousSnapshot: null,
      });
      const r1 = scheduleFsrs6Review({
        currentSnapshot: ev1.resetSnapshot,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
      });
      const r2 = scheduleFsrs6Review({
        currentSnapshot: r1.nextSnapshot,
        grade: 'hard',
        reviewedAtIso: '2026-12-08T10:15:00.000Z',
        learningStepOverride: r1.nextLearningStep,
      });

      // 9. RESET_BASELINE_DIVERGENCE (first active log beforeSnapshot doesn't match resetSnapshot)
      const wrongBaselineBefore = createInitialFsrsSnapshot(
        '2026-12-08T09:59:00.000Z',
      );
      const rWrongBase = scheduleFsrs6Review({
        currentSnapshot: wrongBaselineBefore,
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
      });
      const resBaselineDiv = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: null,
        resetEvents: [ev1],
        reviewLogs: [
          makeTestLog({
            id: 'log-bad-base',
            grade: 'good',
            reviewedAtIso: '2026-12-08T10:05:00.000Z',
            beforeSnapshot: wrongBaselineBefore,
            afterSnapshot: rWrongBase.nextSnapshot,
            schedulingEpoch: 1,
          }),
        ],
      });
      expect(resBaselineDiv.valid).toBe(false);
      if (!resBaselineDiv.valid) {
        expect(resBaselineDiv.diagnostic.code).toBe(
          'RESET_BASELINE_DIVERGENCE',
        );
        expect(resBaselineDiv.canAutoRecover).toBe(false);
        expect(resBaselineDiv.recovery.action).toBe('reset-required');
      }

      // 10. AMBIGUOUS_ORDERING
      const resAmbiguous = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: null,
        resetEvents: [ev1],
        reviewLogs: [
          makeTestLog({
            id: 'log-amb-1',
            grade: 'good',
            reviewedAtIso: '2026-12-08T10:05:00.000Z',
            beforeSnapshot: ev1.resetSnapshot,
            afterSnapshot: r1.nextSnapshot,
            schedulingEpoch: 1,
          }),
          makeTestLog({
            id: 'log-amb-2',
            grade: 'again',
            reviewedAtIso: '2026-12-08T10:05:00.000Z',
            beforeSnapshot: ev1.resetSnapshot,
            afterSnapshot: r1.nextSnapshot,
            schedulingEpoch: 1,
          }),
        ],
      });
      expect(resAmbiguous.valid).toBe(false);
      if (!resAmbiguous.valid) {
        expect(resAmbiguous.diagnostic.code).toBe('AMBIGUOUS_ORDERING');
        expect(resAmbiguous.canAutoRecover).toBe(false);
        expect(resAmbiguous.recovery.action).toBe('reset-required');
      }

      // 11. NON_CHAINED_HISTORY
      const resNonChained = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: null,
        resetEvents: [ev1],
        reviewLogs: [
          makeTestLog({
            id: 'log-nc-1',
            grade: 'good',
            reviewedAtIso: '2026-12-08T10:05:00.000Z',
            beforeSnapshot: ev1.resetSnapshot,
            afterSnapshot: r1.nextSnapshot,
            schedulingEpoch: 1,
          }),
          makeTestLog({
            id: 'log-nc-2',
            grade: 'hard',
            reviewedAtIso: '2026-12-08T10:15:00.000Z',
            beforeSnapshot: {
              ...r1.nextSnapshot,
              stability: r1.nextSnapshot.stability + 1.0,
            },
            afterSnapshot: r2.nextSnapshot,
            schedulingEpoch: 1,
          }),
        ],
      });
      expect(resNonChained.valid).toBe(false);
      if (!resNonChained.valid) {
        expect(resNonChained.diagnostic.code).toBe('NON_CHAINED_HISTORY');
        expect(resNonChained.canAutoRecover).toBe(false);
        expect(resNonChained.recovery.action).toBe('reset-required');
      }

      // 12. TRANSITION_DIVERGENCE
      const resTransDiv = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: null,
        resetEvents: [ev1],
        reviewLogs: [
          makeTestLog({
            id: 'log-td-1',
            grade: 'good',
            reviewedAtIso: '2026-12-08T10:05:00.000Z',
            beforeSnapshot: ev1.resetSnapshot,
            afterSnapshot: {
              ...r1.nextSnapshot,
              stability: r1.nextSnapshot.stability + 0.05,
            },
            schedulingEpoch: 1,
          }),
        ],
      });
      expect(resTransDiv.valid).toBe(false);
      if (!resTransDiv.valid) {
        expect(resTransDiv.diagnostic.code).toBe('TRANSITION_DIVERGENCE');
        expect(resTransDiv.canAutoRecover).toBe(false);
        expect(resTransDiv.recovery.action).toBe('reset-required');
      }
    });

    it('13. rejects FINAL_STATE_DIVERGENCE (canAutoRecover: false) when persisted snapshot mismatches active-epoch replay tail', () => {
      const resetAt = '2026-12-08T10:00:00.000Z';
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: resetAt,
        previousSchedulingUpdatedAtIso: null,
        previousSnapshotStatus: 'missing-state',
        previousSnapshot: null,
      });

      const r1 = scheduleFsrs6Review({
        currentSnapshot: ev1.resetSnapshot,
        grade: 'easy',
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
      });

      const res = replayFsrs6LearningStep({
        flashcardId: 'card-epoch-1',
        persistedSnapshot: {
          ...r1.nextSnapshot,
          scheduledDays: r1.nextSnapshot.scheduledDays + 3,
        },
        persistedSchedulingEpoch: 1,
        resetEvents: [ev1],
        reviewLogs: [
          makeTestLog({
            id: 'log-e1-easy',
            grade: 'easy',
            reviewedAtIso: '2026-12-08T10:05:00.000Z',
            beforeSnapshot: ev1.resetSnapshot,
            afterSnapshot: r1.nextSnapshot,
            schedulingEpoch: 1,
          }),
        ],
      });

      expect(res.valid).toBe(false);
      if (!res.valid) {
        expect(res.diagnostic.code).toBe('FINAL_STATE_DIVERGENCE');
        expect(res.diagnostic.field).toBe('scheduledDays');
        expect(res.canAutoRecover).toBe(false);
      }
    });

    it('14. separates Stage 2.7 stub logs cleanly from real FSRS-6 logs across epoch boundaries', () => {
      const stubSnap = createInitialFsrsSnapshot('2026-12-01T10:00:00.000Z');
      const stubLog0 = makeTestLog({
        id: 'stub-e0',
        grade: 'good',
        reviewedAtIso: '2026-12-01T10:01:00.000Z',
        beforeSnapshot: stubSnap,
        afterSnapshot: stubSnap,
        schedulingEpoch: 0,
      });

      // Epoch 0 with only stub log and null state stays valid legacy New
      expect(
        replayFsrs6LearningStep({
          flashcardId: 'card-epoch-1',
          persistedSnapshot: null,
          resetEvents: [],
          reviewLogs: [stubLog0],
          strictEpochValidation: true,
        }),
      ).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 0,
        excludedStubLogCount: 1,
      });

      // Reset to Epoch 1: Epoch 0 stub log is ignored; persisted resetSnapshot is valid
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: '2026-12-08T10:00:00.000Z',
        previousSchedulingUpdatedAtIso: null,
        previousSnapshotStatus: 'missing-state',
        previousSnapshot: null,
      });

      expect(
        replayFsrs6LearningStep({
          flashcardId: 'card-epoch-1',
          persistedSnapshot: ev1.resetSnapshot,
          persistedSchedulingEpoch: 1,
          resetEvents: [ev1],
          reviewLogs: [stubLog0],
        }),
      ).toEqual({
        valid: true,
        learningStep: 0,
        replayedLogCount: 0,
        excludedStubLogCount: 0,
      });
    });

    it('15. prepareNextResetEpoch enforces strict persistedSchedulingEpoch === maxResetEpoch without Math.max masking', () => {
      const ev1 = createCanonicalResetEvent({
        id: 'reset-1',
        workspaceId: 'ws-test-1',
        flashcardId: 'card-epoch-1',
        previousEpoch: 0,
        reason: 'user-confirmed-reset',
        diagnosticCode: null,
        occurredAtIso: '2026-12-08T10:00:00.000Z',
        previousSchedulingUpdatedAtIso: null,
        previousSnapshotStatus: 'missing-state',
        previousSnapshot: null,
      });

      // Valid match: persistedSchedulingEpoch (1) === maxResetEpoch (1) -> newEpoch 2
      const okNext = prepareNextResetEpoch({
        flashcardId: 'card-epoch-1',
        hasPersistedState: true,
        persistedSchedulingEpoch: 1,
        resetEvents: [ev1],
        reviewLogs: [],
      });
      expect(okNext).toEqual({
        ok: true,
        previousEpoch: 1,
        newEpoch: 2,
        latestResetEvent: ev1,
      });

      // Mismatch 1: persistedSchedulingEpoch (0) < maxResetEpoch (1) must FAIL (not mask via Math.max)
      const stalePersisted = prepareNextResetEpoch({
        flashcardId: 'card-epoch-1',
        hasPersistedState: true,
        persistedSchedulingEpoch: 0,
        resetEvents: [ev1],
        reviewLogs: [],
      });
      expect(stalePersisted.ok).toBe(false);
      if (!stalePersisted.ok) {
        expect(stalePersisted.code).toBe('EPOCH_CONSISTENCY_VIOLATION');
      }

      // Mismatch 2: persistedSchedulingEpoch (2) > maxResetEpoch (1) must FAIL
      const aheadPersisted = prepareNextResetEpoch({
        flashcardId: 'card-epoch-1',
        hasPersistedState: true,
        persistedSchedulingEpoch: 2,
        resetEvents: [ev1],
        reviewLogs: [],
      });
      expect(aheadPersisted.ok).toBe(false);
      if (!aheadPersisted.ok) {
        expect(aheadPersisted.code).toBe('EPOCH_CONSISTENCY_VIOLATION');
      }

      // Mismatch 3: missing persisted state with non-recoverable corrupt log blocked unless allowCorruptHistoryReset
      const corruptLog = makeTestLog({
        id: 'log-corrupt',
        grade: 'good',
        reviewedAtIso: '2026-12-08T10:05:00.000Z',
        beforeSnapshot: ev1.resetSnapshot,
        afterSnapshot: {
          ...ev1.resetSnapshot,
          state: 'review',
          stability: 5,
          difficulty: 5,
          scheduledDays: 5,
          reps: 1,
          lastReviewAtIso: '2026-12-08T10:05:00.000Z',
          dueAtIso: '2026-12-13T10:05:00.000Z',
        },
        schedulingEpoch: 1,
      });
      const blockedCorruptReset = prepareNextResetEpoch({
        flashcardId: 'card-epoch-1',
        hasPersistedState: false,
        resetEvents: [ev1],
        reviewLogs: [corruptLog],
      });
      expect(blockedCorruptReset.ok).toBe(false);
      if (!blockedCorruptReset.ok) {
        expect(blockedCorruptReset.code).toBe('MISSING_PERSISTED_STATE');
      }

      const allowedCorruptReset = prepareNextResetEpoch({
        flashcardId: 'card-epoch-1',
        hasPersistedState: false,
        resetEvents: [ev1],
        reviewLogs: [corruptLog],
        allowCorruptHistoryReset: true,
      });
      expect(allowedCorruptReset.ok).toBe(true);
      if (allowedCorruptReset.ok) {
        expect(allowedCorruptReset.previousEpoch).toBe(1);
        expect(allowedCorruptReset.newEpoch).toBe(2);
      }
    });

    describe('16. F-01 Epoch 0 non-learning full FSRS-6 chain verification', () => {
      it('verifies Epoch 0 review cards when active FSRS-6 ReviewLogs match and rejects stability/reps FINAL_STATE_DIVERGENCE', () => {
        const init = createInitialFsrsSnapshot('2026-12-01T09:00:00.000Z');
        const t1 = '2026-12-01T10:00:00.000Z';
        const t2 = '2026-12-05T10:00:00.000Z';
        const r1 = scheduleFsrs6Review({
          currentSnapshot: init,
          grade: 'easy',
          reviewedAtIso: t1,
        });
        expect(r1.nextSnapshot.state).toBe('review');

        const r2 = scheduleFsrs6Review({
          currentSnapshot: r1.nextSnapshot,
          grade: 'good',
          reviewedAtIso: t2,
        });
        expect(r2.nextSnapshot.state).toBe('review');

        const validLogs = [
          makeTestLog({
            id: 'f01-rev-1',
            flashcardId: 'card-f01-rev',
            grade: 'easy',
            reviewedAtIso: t1,
            beforeSnapshot: init,
            afterSnapshot: r1.nextSnapshot,
            schedulingEpoch: 0,
          }),
          makeTestLog({
            id: 'f01-rev-2',
            flashcardId: 'card-f01-rev',
            grade: 'good',
            reviewedAtIso: t2,
            beforeSnapshot: r1.nextSnapshot,
            afterSnapshot: r2.nextSnapshot,
            schedulingEpoch: 0,
          }),
        ];

        const ok = replayFsrs6LearningStep({
          flashcardId: 'card-f01-rev',
          persistedSnapshot: r2.nextSnapshot,
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: validLogs,
        });
        expect(ok).toEqual({
          valid: true,
          learningStep: 0,
          replayedLogCount: 2,
          excludedStubLogCount: 0,
        });

        const alteredStability = replayFsrs6LearningStep({
          flashcardId: 'card-f01-rev',
          persistedSnapshot: {
            ...r2.nextSnapshot,
            stability: r2.nextSnapshot.stability + 0.5,
          },
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: validLogs,
        });
        expect(alteredStability.valid).toBe(false);
        if (!alteredStability.valid) {
          expect(alteredStability.diagnostic.code).toBe('FINAL_STATE_DIVERGENCE');
          expect(alteredStability.diagnostic.field).toBe('stability');
          expect(alteredStability.canAutoRecover).toBe(false);
        }

        const alteredReps = replayFsrs6LearningStep({
          flashcardId: 'card-f01-rev',
          persistedSnapshot: {
            ...r2.nextSnapshot,
            reps: r2.nextSnapshot.reps + 1,
          },
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: validLogs,
        });
        expect(alteredReps.valid).toBe(false);
        if (!alteredReps.valid) {
          expect(alteredReps.diagnostic.code).toBe('FINAL_STATE_DIVERGENCE');
          expect(alteredReps.diagnostic.field).toBe('reps');
          expect(alteredReps.canAutoRecover).toBe(false);
        }
      });

      it('verifies Epoch 0 relearning cards against active FSRS-6 logs and rejects FINAL_STATE_DIVERGENCE', () => {
        const init = createInitialFsrsSnapshot('2026-12-01T09:00:00.000Z');
        const t1 = '2026-12-01T10:00:00.000Z';
        const t2 = '2026-12-08T10:00:00.000Z';
        const r1 = scheduleFsrs6Review({
          currentSnapshot: init,
          grade: 'easy',
          reviewedAtIso: t1,
        });
        const r2 = scheduleFsrs6Review({
          currentSnapshot: r1.nextSnapshot,
          grade: 'again',
          reviewedAtIso: t2,
        });
        expect(r2.nextSnapshot.state).toBe('relearning');

        const logs = [
          makeTestLog({
            id: 'f01-rel-1',
            flashcardId: 'card-f01-rel',
            grade: 'easy',
            reviewedAtIso: t1,
            beforeSnapshot: init,
            afterSnapshot: r1.nextSnapshot,
            schedulingEpoch: 0,
          }),
          makeTestLog({
            id: 'f01-rel-2',
            flashcardId: 'card-f01-rel',
            grade: 'again',
            reviewedAtIso: t2,
            beforeSnapshot: r1.nextSnapshot,
            afterSnapshot: r2.nextSnapshot,
            schedulingEpoch: 0,
          }),
        ];

        const ok = replayFsrs6LearningStep({
          flashcardId: 'card-f01-rel',
          persistedSnapshot: r2.nextSnapshot,
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: logs,
        });
        expect(ok).toEqual({
          valid: true,
          learningStep: r2.nextLearningStep,
          replayedLogCount: 2,
          excludedStubLogCount: 0,
        });

        const divergent = replayFsrs6LearningStep({
          flashcardId: 'card-f01-rel',
          persistedSnapshot: {
            ...r2.nextSnapshot,
            lapses: r2.nextSnapshot.lapses + 1,
          },
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: logs,
        });
        expect(divergent.valid).toBe(false);
        if (!divergent.valid) {
          expect(divergent.diagnostic.code).toBe('FINAL_STATE_DIVERGENCE');
          expect(divergent.diagnostic.field).toBe('lapses');
          expect(divergent.canAutoRecover).toBe(false);
        }
      });

      it('preserves Epoch 0 new card compatibility with 0 active logs and arbitrary valid dueAtIso while rejecting non-empty active FSRS logs', () => {
        const arbitraryNew = createInitialFsrsSnapshot('2025-05-01T04:15:00.000Z');
        expect(
          replayFsrs6LearningStep({
            flashcardId: 'card-f01-new',
            persistedSnapshot: arbitraryNew,
            persistedSchedulingEpoch: 0,
            resetEvents: [],
            reviewLogs: [],
          }),
        ).toEqual({
          valid: true,
          learningStep: 0,
          replayedLogCount: 0,
          excludedStubLogCount: 0,
        });

        const r1 = scheduleFsrs6Review({
          currentSnapshot: arbitraryNew,
          grade: 'easy',
          reviewedAtIso: '2026-12-01T10:00:00.000Z',
        });
        const newWithLog = replayFsrs6LearningStep({
          flashcardId: 'card-f01-new',
          persistedSnapshot: arbitraryNew,
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: [
            makeTestLog({
              id: 'f01-new-log',
              flashcardId: 'card-f01-new',
              grade: 'easy',
              reviewedAtIso: '2026-12-01T10:00:00.000Z',
              beforeSnapshot: arbitraryNew,
              afterSnapshot: r1.nextSnapshot,
              schedulingEpoch: 0,
            }),
          ],
        });
        expect(newWithLog.valid).toBe(false);
        if (!newWithLog.valid) {
          expect(newWithLog.diagnostic.code).toBe('FINAL_STATE_DIVERGENCE');
          expect(newWithLog.canAutoRecover).toBe(false);
        }
      });

      it('rejects Epoch 0 non-learning cards with TRANSITION_DIVERGENCE or NON_CHAINED_HISTORY', () => {
        const init = createInitialFsrsSnapshot('2026-12-01T09:00:00.000Z');
        const t1 = '2026-12-01T10:00:00.000Z';
        const t2 = '2026-12-06T10:00:00.000Z';
        const r1 = scheduleFsrs6Review({
          currentSnapshot: init,
          grade: 'easy',
          reviewedAtIso: t1,
        });
        const r2 = scheduleFsrs6Review({
          currentSnapshot: r1.nextSnapshot,
          grade: 'again',
          reviewedAtIso: t2,
        });

        // 1. TRANSITION_DIVERGENCE on Epoch 0 review card (tampered afterSnapshot)
        const transDiv = replayFsrs6LearningStep({
          flashcardId: 'card-f01-td',
          persistedSnapshot: r1.nextSnapshot,
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: [
            makeTestLog({
              id: 'f01-td-1',
              flashcardId: 'card-f01-td',
              grade: 'easy',
              reviewedAtIso: t1,
              beforeSnapshot: init,
              afterSnapshot: {
                ...r1.nextSnapshot,
                stability: r1.nextSnapshot.stability + 2,
              },
              schedulingEpoch: 0,
            }),
          ],
        });
        expect(transDiv.valid).toBe(false);
        if (!transDiv.valid) {
          expect(transDiv.diagnostic.code).toBe('TRANSITION_DIVERGENCE');
          expect(transDiv.canAutoRecover).toBe(false);
        }

        // 2. NON_CHAINED_HISTORY on Epoch 0 review card (non-New initial beforeSnapshot)
        const nonNewInitial = replayFsrs6LearningStep({
          flashcardId: 'card-f01-nc0',
          persistedSnapshot: r2.nextSnapshot,
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: [
            makeTestLog({
              id: 'f01-nc0-1',
              flashcardId: 'card-f01-nc0',
              grade: 'again',
              reviewedAtIso: t2,
              beforeSnapshot: r1.nextSnapshot,
              afterSnapshot: r2.nextSnapshot,
              schedulingEpoch: 0,
            }),
          ],
        });
        expect(nonNewInitial.valid).toBe(false);
        if (!nonNewInitial.valid) {
          expect(nonNewInitial.diagnostic.code).toBe('NON_CHAINED_HISTORY');
          expect(nonNewInitial.canAutoRecover).toBe(false);
        }

        // 3. NON_CHAINED_HISTORY on Epoch 0 relearning card (broken middle link)
        const brokenMiddle = replayFsrs6LearningStep({
          flashcardId: 'card-f01-nc1',
          persistedSnapshot: r2.nextSnapshot,
          persistedSchedulingEpoch: 0,
          resetEvents: [],
          reviewLogs: [
            makeTestLog({
              id: 'f01-nc1-1',
              flashcardId: 'card-f01-nc1',
              grade: 'easy',
              reviewedAtIso: t1,
              beforeSnapshot: init,
              afterSnapshot: r1.nextSnapshot,
              schedulingEpoch: 0,
            }),
            makeTestLog({
              id: 'f01-nc1-2',
              flashcardId: 'card-f01-nc1',
              grade: 'again',
              reviewedAtIso: t2,
              beforeSnapshot: {
                ...r1.nextSnapshot,
                difficulty: r1.nextSnapshot.difficulty + 0.25,
              },
              afterSnapshot: r2.nextSnapshot,
              schedulingEpoch: 0,
            }),
          ],
        });
        expect(brokenMiddle.valid).toBe(false);
        if (!brokenMiddle.valid) {
          expect(brokenMiddle.diagnostic.code).toBe('NON_CHAINED_HISTORY');
          expect(brokenMiddle.canAutoRecover).toBe(false);
        }
      });
    });
  });
});
