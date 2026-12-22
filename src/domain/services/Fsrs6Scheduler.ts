import {
  createEmptyCard,
  default_w,
  fsrs,
  FSRS6_DEFAULT_DECAY,
  FSRSVersion,
  generatorParameters,
  Rating,
  S_MAX,
  S_MIN,
  State,
  type Card,
  type Grade,
  type RecordLogItem,
} from 'ts-fsrs';
import type {ReviewLog} from '../entities/ReviewLog';
import {
  canIncrementSchedulingEpoch,
  isValidPositiveSchedulingEpoch,
  isValidSchedulingEpoch,
  PREVIOUS_SNAPSHOT_CAPTURE_STATUSES,
  SCHEDULING_RESET_REASONS,
  type PreviousSnapshotCaptureStatus,
  type SchedulingResetEvent,
  type SchedulingResetReason,
} from '../entities/SchedulingResetEvent';
import {
  FSRS_CARD_STATES,
  REVIEW_GRADES,
  type FsrsCardState,
  type FsrsSchedulingSnapshot,
  type ReviewGrade,
} from '../value-objects/FsrsCardState';

export const FSRS6_ALGORITHM_ID = 'fsrs-6' as const;
export const FSRS6_LIBRARY_PACKAGE = 'ts-fsrs' as const;
export const FSRS6_LIBRARY_VERSION = '5.4.2' as const;
export const FSRS6_DEFAULT_DESIRED_RETENTION = 0.9 as const;
export const FSRS6_DEFAULT_MAXIMUM_INTERVAL_DAYS = 36500 as const;
export const FSRS6_LEARNING_STEPS = ['1m', '10m'] as const;
export const FSRS6_RELEARNING_STEPS = ['10m'] as const;
export const FSRS6_ENABLE_SHORT_TERM = true as const;
export const FSRS6_ENABLE_FUZZ = false as const;
export const FSRS6_MIN_STABILITY = S_MIN;
export const FSRS6_MAX_STABILITY = S_MAX;
export const FSRS6_MIN_DIFFICULTY = 1 as const;
export const FSRS6_MAX_DIFFICULTY = 10 as const;
export const FSRS6_REPLAY_FLOAT_TOLERANCE = 1e-9 as const;

const MS_PER_MINUTE = 60 * 1000;
const ISO_UTC_OR_OFFSET_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

const VALID_CARD_STATES: ReadonlySet<string> = new Set(FSRS_CARD_STATES);
const VALID_REVIEW_GRADES: ReadonlySet<string> = new Set(REVIEW_GRADES);

export type Fsrs6ValidationErrorCode =
  | 'INVALID_TIMESTAMP'
  | 'INVALID_SNAPSHOT'
  | 'INVALID_GRADE'
  | 'MISSING_LEARNING_STEP'
  | 'INVALID_MODEL_CONFIG'
  | 'INVALID_SCHEDULER_OUTPUT';

export class Fsrs6ValidationError extends Error {
  public readonly code: Fsrs6ValidationErrorCode;

  public constructor(code: Fsrs6ValidationErrorCode, message: string) {
    super(message);
    this.name = 'Fsrs6ValidationError';
    this.code = code;
  }
}

export type Fsrs6IntervalUnit = 'minutes' | 'days';

export interface Fsrs6IntervalMetadata {
  readonly unit: Fsrs6IntervalUnit;
  readonly value: number;
  readonly totalMinutes: number;
  readonly totalDays: number;
}

export interface Fsrs6SchedulerConfig {
  readonly algorithm: typeof FSRS6_ALGORITHM_ID;
  readonly libraryPackage: typeof FSRS6_LIBRARY_PACKAGE;
  readonly libraryVersion: typeof FSRS6_LIBRARY_VERSION;
  readonly engineModelIdentifier: string;
  readonly desiredRetention: number;
  readonly maximumIntervalDays: number;
  readonly learningSteps: readonly string[];
  readonly relearningSteps: readonly string[];
  readonly enableShortTerm: boolean;
  readonly enableFuzz: boolean;
  readonly weightCount: number;
  readonly defaultWeights: readonly number[];
}

export interface ScheduleFsrs6ReviewInput {
  readonly currentSnapshot: FsrsSchedulingSnapshot;
  readonly grade: ReviewGrade;
  readonly reviewedAtIso: string;
  readonly learningStepOverride?: number;
}

export interface ScheduleFsrs6ReviewResult {
  readonly nextSnapshot: FsrsSchedulingSnapshot;
  readonly nextDueAtIso: string;
  readonly scheduledDays: number;
  readonly interval: Fsrs6IntervalMetadata;
  readonly isLapse: boolean;
  readonly nextLearningStep: number;
}

export interface Fsrs6GradePreview {
  readonly grade: ReviewGrade;
  readonly nextSnapshot: FsrsSchedulingSnapshot;
  readonly nextDueAtIso: string;
  readonly scheduledDays: number;
  readonly interval: Fsrs6IntervalMetadata;
  readonly isLapse: boolean;
  readonly nextLearningStep: number;
}

export type Fsrs6GradePreviewMap = Readonly<
  Record<ReviewGrade, Fsrs6GradePreview>
>;

export interface PreviewFsrs6GradesInput {
  readonly currentSnapshot: FsrsSchedulingSnapshot;
  readonly asOfIso: string;
  readonly learningStepOverride?: number;
}

export interface RawFsrs6TransitionCandidate {
  readonly state: FsrsCardState;
  readonly stability: number;
  readonly difficulty: number;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly reps: number;
  readonly lapses: number;
  readonly dueAtIso: string;
  readonly lastReviewAtIso: string | null;
}

export type Fsrs6ReplayDiagnosticCode =
  | 'EPOCH_CONSISTENCY_VIOLATION'
  | 'RESET_BASELINE_DIVERGENCE'
  | 'MISSING_PERSISTED_STATE'
  | 'MISSING_LOGS'
  | 'AMBIGUOUS_ORDERING'
  | 'NON_CHAINED_HISTORY'
  | 'TRANSITION_DIVERGENCE'
  | 'FINAL_STATE_DIVERGENCE';

export interface Fsrs6ReplayDiagnostic {
  readonly code: Fsrs6ReplayDiagnosticCode;
  readonly message: string;
  readonly canAutoRecover: boolean;
  readonly flashcardId?: string;
  readonly logId?: string;
  readonly resetEventId?: string;
  readonly stepIndex?: number;
  readonly field?: string;
}

export type Fsrs6RecoveryAction =
  | 'restore-reset-baseline'
  | 'rebuild-from-replay'
  | 'reset-required';

export interface Fsrs6ReplayRecoveryPlan {
  readonly canAutoRecover: boolean;
  readonly action: Fsrs6RecoveryAction;
  readonly targetEpoch?: number;
  readonly recoveredSnapshot?: FsrsSchedulingSnapshot;
  readonly recoveredLearningStep?: number;
}

export interface ReplayFsrs6LearningStepInput {
  readonly flashcardId?: string;
  readonly persistedSnapshot: FsrsSchedulingSnapshot | null;
  readonly persistedSchedulingEpoch?: number;
  readonly reviewLogs: readonly ReviewLog[];
  readonly resetEvents?: readonly SchedulingResetEvent[];
  readonly strictEpochValidation?: boolean;
}

export interface Fsrs6ReplayValidResult {
  readonly valid: true;
  readonly learningStep: number;
  readonly replayedLogCount: number;
  readonly excludedStubLogCount: number;
}

export interface Fsrs6ReplayInvalidResult {
  readonly valid: false;
  readonly canAutoRecover: boolean;
  readonly recovery: Fsrs6ReplayRecoveryPlan;
  readonly diagnostic: Fsrs6ReplayDiagnostic;
}

export type Fsrs6ReplayResult =
  | Fsrs6ReplayValidResult
  | Fsrs6ReplayInvalidResult;

export interface ValidateSchedulingResetEventResult {
  readonly valid: boolean;
  readonly message?: string;
  readonly field?: string;
}

export type ValidateResetEventChainResult =
  | {
      readonly valid: true;
      readonly maxResetEpoch: number;
      readonly latestResetEvent: SchedulingResetEvent | null;
      readonly orderedEvents: readonly SchedulingResetEvent[];
    }
  | {
      readonly valid: false;
      readonly diagnostic: Fsrs6ReplayDiagnostic;
    };

export interface PrepareNextResetEpochInput {
  readonly flashcardId?: string;
  readonly hasPersistedState: boolean;
  readonly persistedSchedulingEpoch?: number;
  readonly resetEvents: readonly SchedulingResetEvent[];
  readonly reviewLogs?: readonly ReviewLog[];
  readonly allowCorruptHistoryReset?: boolean;
  readonly persistedSnapshot?: FsrsSchedulingSnapshot | null;
}

export type PrepareNextResetEpochResult =
  | {
      readonly ok: true;
      readonly previousEpoch: number;
      readonly newEpoch: number;
      readonly latestResetEvent: SchedulingResetEvent | null;
    }
  | {
      readonly ok: false;
      readonly code: 'EPOCH_CONSISTENCY_VIOLATION' | 'EPOCH_OVERFLOW' | 'MISSING_PERSISTED_STATE';
      readonly message: string;
      readonly diagnostic: Fsrs6ReplayDiagnostic;
    };

export interface CreateCanonicalResetEventInput {
  readonly id: string;
  readonly workspaceId: string;
  readonly flashcardId: string;
  readonly previousEpoch: number;
  readonly reason: SchedulingResetReason;
  readonly diagnosticCode: Fsrs6ReplayDiagnosticCode | null;
  readonly occurredAtIso: string;
  readonly previousSchedulingUpdatedAtIso: string | null;
  readonly previousSnapshotStatus: PreviousSnapshotCaptureStatus;
  readonly previousSnapshot: FsrsSchedulingSnapshot | null;
}

function assertFsrs6LibraryIntegrity(): void {
  if (!FSRSVersion.includes('FSRS-6.0') || FSRSVersion.includes('FSRS-7')) {
    throw new Fsrs6ValidationError(
      'INVALID_MODEL_CONFIG',
      `Expected ts-fsrs FSRS-6.0 model, received "${FSRSVersion}".`,
    );
  }
  if (default_w.length !== 21 || default_w[20] !== FSRS6_DEFAULT_DECAY) {
    throw new Fsrs6ValidationError(
      'INVALID_MODEL_CONFIG',
      `Expected 21 canonical FSRS-6 default weights ending with ${FSRS6_DEFAULT_DECAY}, received length ${default_w.length}.`,
    );
  }
}

assertFsrs6LibraryIntegrity();

const CANONICAL_FSRS6_WEIGHTS: readonly number[] = Object.freeze([
  ...default_w,
]);

const FSRS6_PARAMETERS = generatorParameters({
  request_retention: FSRS6_DEFAULT_DESIRED_RETENTION,
  maximum_interval: FSRS6_DEFAULT_MAXIMUM_INTERVAL_DAYS,
  w: CANONICAL_FSRS6_WEIGHTS,
  enable_fuzz: FSRS6_ENABLE_FUZZ,
  enable_short_term: FSRS6_ENABLE_SHORT_TERM,
  learning_steps: [...FSRS6_LEARNING_STEPS],
  relearning_steps: [...FSRS6_RELEARNING_STEPS],
});

const FSRS6_ENGINE = fsrs(FSRS6_PARAMETERS);

export const FSRS6_SCHEDULER_CONFIG: Fsrs6SchedulerConfig = Object.freeze({
  algorithm: FSRS6_ALGORITHM_ID,
  libraryPackage: FSRS6_LIBRARY_PACKAGE,
  libraryVersion: FSRS6_LIBRARY_VERSION,
  engineModelIdentifier: FSRSVersion,
  desiredRetention: FSRS6_DEFAULT_DESIRED_RETENTION,
  maximumIntervalDays: FSRS6_DEFAULT_MAXIMUM_INTERVAL_DAYS,
  learningSteps: FSRS6_LEARNING_STEPS,
  relearningSteps: FSRS6_RELEARNING_STEPS,
  enableShortTerm: FSRS6_ENABLE_SHORT_TERM,
  enableFuzz: FSRS6_ENABLE_FUZZ,
  weightCount: CANONICAL_FSRS6_WEIGHTS.length,
  defaultWeights: CANONICAL_FSRS6_WEIGHTS,
});

function parseStrictIsoTimestamp(
  value: unknown,
  fieldName: string,
): {readonly ms: number; readonly utcIso: string} {
  if (typeof value !== 'string') {
    throw new Fsrs6ValidationError(
      'INVALID_TIMESTAMP',
      `${fieldName} must be a non-empty ISO 8601 string.`,
    );
  }

  const trimmed = value.trim();
  const match = ISO_UTC_OR_OFFSET_PATTERN.exec(trimmed);
  if (match === null) {
    throw new Fsrs6ValidationError(
      'INVALID_TIMESTAMP',
      `${fieldName} ("${value}") must be a valid ISO 8601 timestamp with timezone designator.`,
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetSign = match[8];
  const offsetHours = match[9] !== undefined ? Number(match[9]) : 0;
  const offsetMinutes = match[10] !== undefined ? Number(match[10]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    (offsetSign !== undefined && (offsetHours > 23 || offsetMinutes > 59))
  ) {
    throw new Fsrs6ValidationError(
      'INVALID_TIMESTAMP',
      `${fieldName} ("${value}") contains out-of-range calendar or time fields.`,
    );
  }

  const calendarCheck = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() + 1 !== month ||
    calendarCheck.getUTCDate() !== day
  ) {
    throw new Fsrs6ValidationError(
      'INVALID_TIMESTAMP',
      `${fieldName} ("${value}") is not a valid calendar date.`,
    );
  }

  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    throw new Fsrs6ValidationError(
      'INVALID_TIMESTAMP',
      `${fieldName} ("${value}") could not be parsed as an ISO 8601 timestamp.`,
    );
  }

  return {
    ms,
    utcIso: new Date(ms).toISOString(),
  };
}

function assertValidGrade(grade: unknown): ReviewGrade {
  if (typeof grade !== 'string' || !VALID_REVIEW_GRADES.has(grade)) {
    throw new Fsrs6ValidationError(
      'INVALID_GRADE',
      `Review grade "${String(grade)}" is invalid; expected one of ${REVIEW_GRADES.join(', ')}.`,
    );
  }
  return grade as ReviewGrade;
}

function assertValidSnapshotCommon(
  snapshot: FsrsSchedulingSnapshot,
  code: 'INVALID_SNAPSHOT' | 'INVALID_SCHEDULER_OUTPUT',
): {readonly dueMs: number; readonly lastReviewMs: number | null} {
  if (typeof snapshot !== 'object' || snapshot === null) {
    throw new Fsrs6ValidationError(
      code,
      'FsrsSchedulingSnapshot must be a non-null object.',
    );
  }

  if (
    typeof snapshot.state !== 'string' ||
    !VALID_CARD_STATES.has(snapshot.state)
  ) {
    throw new Fsrs6ValidationError(
      code,
      `Invalid FSRS card state "${String(snapshot.state)}".`,
    );
  }

  const numericChecks: ReadonlyArray<[string, number]> = [
    ['stability', snapshot.stability],
    ['difficulty', snapshot.difficulty],
    ['elapsedDays', snapshot.elapsedDays],
    ['scheduledDays', snapshot.scheduledDays],
  ];
  for (const [label, num] of numericChecks) {
    if (typeof num !== 'number' || !Number.isFinite(num) || num < 0) {
      throw new Fsrs6ValidationError(
        code,
        `Snapshot ${label} must be a finite non-negative number (received ${String(num)}).`,
      );
    }
  }

  if (
    typeof snapshot.reps !== 'number' ||
    !Number.isInteger(snapshot.reps) ||
    snapshot.reps < 0
  ) {
    throw new Fsrs6ValidationError(
      code,
      `Snapshot reps must be a non-negative integer (received ${String(snapshot.reps)}).`,
    );
  }

  if (
    typeof snapshot.lapses !== 'number' ||
    !Number.isInteger(snapshot.lapses) ||
    snapshot.lapses < 0 ||
    snapshot.lapses > snapshot.reps
  ) {
    throw new Fsrs6ValidationError(
      code,
      `Snapshot lapses must be a non-negative integer <= reps (received ${String(snapshot.lapses)}).`,
    );
  }

  let dueMs: number;
  let lastReviewMs: number | null = null;
  try {
    dueMs = parseStrictIsoTimestamp(snapshot.dueAtIso, 'snapshot.dueAtIso').ms;
    if (snapshot.lastReviewAtIso !== null) {
      lastReviewMs = parseStrictIsoTimestamp(
        snapshot.lastReviewAtIso,
        'snapshot.lastReviewAtIso',
      ).ms;
    }
  } catch (error) {
    if (error instanceof Fsrs6ValidationError && code === 'INVALID_SCHEDULER_OUTPUT') {
      throw new Fsrs6ValidationError(code, error.message);
    }
    throw error;
  }

  if (snapshot.state === 'new') {
    if (
      snapshot.stability !== 0 ||
      snapshot.difficulty !== 0 ||
      snapshot.elapsedDays !== 0 ||
      snapshot.scheduledDays !== 0 ||
      snapshot.reps !== 0 ||
      snapshot.lapses !== 0 ||
      snapshot.lastReviewAtIso !== null
    ) {
      throw new Fsrs6ValidationError(
        code,
        'New-state FSRS snapshot must have zeroed metrics and null lastReviewAtIso.',
      );
    }
    return {dueMs, lastReviewMs};
  }

  if (snapshot.reps < 1 || lastReviewMs === null) {
    throw new Fsrs6ValidationError(
      code,
      `Snapshot in state "${snapshot.state}" must have reps >= 1 and non-null lastReviewAtIso.`,
    );
  }

  if (
    snapshot.stability < FSRS6_MIN_STABILITY ||
    snapshot.stability > FSRS6_MAX_STABILITY
  ) {
    throw new Fsrs6ValidationError(
      code,
      `Snapshot stability ${snapshot.stability} is outside valid FSRS-6 bounds [${FSRS6_MIN_STABILITY}, ${FSRS6_MAX_STABILITY}].`,
    );
  }

  if (
    snapshot.difficulty < FSRS6_MIN_DIFFICULTY ||
    snapshot.difficulty > FSRS6_MAX_DIFFICULTY
  ) {
    throw new Fsrs6ValidationError(
      code,
      `Snapshot difficulty ${snapshot.difficulty} is outside valid FSRS-6 bounds [${FSRS6_MIN_DIFFICULTY}, ${FSRS6_MAX_DIFFICULTY}].`,
    );
  }

  if (snapshot.state === 'review' && snapshot.scheduledDays < 1) {
    throw new Fsrs6ValidationError(
      code,
      `Review-state FSRS snapshot must have scheduledDays >= 1 (received ${snapshot.scheduledDays}).`,
    );
  }

  if (
    (snapshot.state === 'learning' || snapshot.state === 'relearning') &&
    snapshot.scheduledDays !== 0
  ) {
    throw new Fsrs6ValidationError(
      code,
      `${snapshot.state}-state snapshot with sub-day steps must have scheduledDays === 0 (received ${snapshot.scheduledDays}).`,
    );
  }

  return {dueMs, lastReviewMs};
}

function toLibraryRating(grade: ReviewGrade): Grade {
  switch (grade) {
    case 'again':
      return Rating.Again;
    case 'hard':
      return Rating.Hard;
    case 'good':
      return Rating.Good;
    case 'easy':
      return Rating.Easy;
  }
}

function toLibraryState(state: FsrsCardState): State {
  switch (state) {
    case 'new':
      return State.New;
    case 'learning':
      return State.Learning;
    case 'review':
      return State.Review;
    case 'relearning':
      return State.Relearning;
  }
}

function fromLibraryState(state: State): FsrsCardState {
  switch (state) {
    case State.New:
      return 'new';
    case State.Learning:
      return 'learning';
    case State.Review:
      return 'review';
    case State.Relearning:
      return 'relearning';
    default:
      throw new Fsrs6ValidationError(
        'INVALID_SCHEDULER_OUTPUT',
        `Unsupported ts-fsrs State value "${String(state)}".`,
      );
  }
}

function resolveExplicitLearningStepIndex(
  state: FsrsCardState,
  learningStepOverride?: number,
): number {
  if (state === 'learning') {
    if (learningStepOverride === undefined) {
      throw new Fsrs6ValidationError(
        'MISSING_LEARNING_STEP',
        'Explicit verified learningStepOverride (0 or 1) is required to schedule or preview a card in "learning" state.',
      );
    }
    if (
      !Number.isInteger(learningStepOverride) ||
      learningStepOverride < 0 ||
      learningStepOverride >= FSRS6_LEARNING_STEPS.length
    ) {
      throw new Fsrs6ValidationError(
        'INVALID_SNAPSHOT',
        `learningStepOverride for "learning" state must be an integer in [0, ${FSRS6_LEARNING_STEPS.length - 1}] (received ${String(learningStepOverride)}).`,
      );
    }
    return learningStepOverride;
  }

  if (learningStepOverride !== undefined) {
    const maxStep =
      state === 'relearning' ? FSRS6_RELEARNING_STEPS.length - 1 : 0;
    if (
      !Number.isInteger(learningStepOverride) ||
      learningStepOverride < 0 ||
      learningStepOverride > maxStep
    ) {
      throw new Fsrs6ValidationError(
        'INVALID_SNAPSHOT',
        `learningStepOverride "${String(learningStepOverride)}" is invalid for state "${state}".`,
      );
    }
    return learningStepOverride;
  }

  return 0;
}

function toLibraryCard(
  snapshot: FsrsSchedulingSnapshot,
  learningStepOverride?: number,
): Card {
  const {dueMs, lastReviewMs} = assertValidSnapshotCommon(
    snapshot,
    'INVALID_SNAPSHOT',
  );
  const learningStep = resolveExplicitLearningStepIndex(
    snapshot.state,
    learningStepOverride,
  );
  if (snapshot.state === 'new') {
    return createEmptyCard(new Date(dueMs));
  }

  return {
    due: new Date(dueMs),
    stability: snapshot.stability,
    difficulty: snapshot.difficulty,
    elapsed_days: snapshot.elapsedDays,
    scheduled_days: snapshot.scheduledDays,
    learning_steps: learningStep,
    reps: snapshot.reps,
    lapses: snapshot.lapses,
    state: toLibraryState(snapshot.state),
    last_review: new Date(lastReviewMs!),
  };
}

function computeIntervalMetadata(
  nextSnapshot: FsrsSchedulingSnapshot,
  reviewedAtMs: number,
): Fsrs6IntervalMetadata {
  const dueMs = Date.parse(nextSnapshot.dueAtIso);
  if (nextSnapshot.state === 'review') {
    return {
      unit: 'days',
      value: nextSnapshot.scheduledDays,
      totalDays: nextSnapshot.scheduledDays,
      totalMinutes: nextSnapshot.scheduledDays * 1440,
    };
  }

  const minutes = Math.max(
    0,
    Math.round((dueMs - reviewedAtMs) / MS_PER_MINUTE),
  );
  return {
    unit: 'minutes',
    value: minutes,
    totalMinutes: minutes,
    totalDays: 0,
  };
}

function convertLibraryItemToResult(
  previousSnapshot: FsrsSchedulingSnapshot,
  grade: ReviewGrade,
  item: RecordLogItem,
  reviewedAtMs: number,
  reviewedAtUtcIso: string,
): Fsrs6GradePreview {
  const card = item.card;
  const dueMs = card.due instanceof Date ? card.due.getTime() : NaN;
  const lastReviewMs =
    card.last_review instanceof Date ? card.last_review.getTime() : NaN;

  if (!Number.isFinite(dueMs) || !Number.isFinite(lastReviewMs)) {
    throw new Fsrs6ValidationError(
      'INVALID_SCHEDULER_OUTPUT',
      'ts-fsrs returned non-finite due or last_review Date.',
    );
  }

  if (
    typeof card.learning_steps !== 'number' ||
    !Number.isInteger(card.learning_steps) ||
    card.learning_steps < 0
  ) {
    throw new Fsrs6ValidationError(
      'INVALID_SCHEDULER_OUTPUT',
      `ts-fsrs returned invalid learning_steps (${String(card.learning_steps)}).`,
    );
  }

  const rawOutput: RawFsrs6TransitionCandidate = {
    state: fromLibraryState(card.state),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsed_days,
    scheduledDays: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    dueAtIso: new Date(dueMs).toISOString(),
    lastReviewAtIso: new Date(lastReviewMs).toISOString(),
  };

  const nextSnapshot = validateFsrs6TransitionOutput(
    previousSnapshot,
    rawOutput,
    reviewedAtUtcIso,
  );

  return {
    grade,
    nextSnapshot,
    nextDueAtIso: nextSnapshot.dueAtIso,
    scheduledDays: nextSnapshot.scheduledDays,
    interval: computeIntervalMetadata(nextSnapshot, reviewedAtMs),
    isLapse: nextSnapshot.lapses > previousSnapshot.lapses,
    nextLearningStep: card.learning_steps,
  };
}

/**
 * Validates and freezes an engine transition output against LexiFlow2 FSRS-6
 * invariants. Also exported for deterministic verification of corrupt-output guards.
 */
export function validateFsrs6TransitionOutput(
  previousSnapshot: FsrsSchedulingSnapshot,
  rawOutput: RawFsrs6TransitionCandidate,
  reviewedAtUtcIso: string,
): FsrsSchedulingSnapshot {
  const candidate: FsrsSchedulingSnapshot = {
    state: rawOutput.state,
    stability: rawOutput.stability,
    difficulty: rawOutput.difficulty,
    elapsedDays: rawOutput.elapsedDays,
    scheduledDays: rawOutput.scheduledDays,
    reps: rawOutput.reps,
    lapses: rawOutput.lapses,
    dueAtIso: rawOutput.dueAtIso,
    lastReviewAtIso: rawOutput.lastReviewAtIso,
  };

  assertValidSnapshotCommon(candidate, 'INVALID_SCHEDULER_OUTPUT');

  if (candidate.state === 'new') {
    throw new Fsrs6ValidationError(
      'INVALID_SCHEDULER_OUTPUT',
      'Reviewed card transition cannot return state "new".',
    );
  }
  if (candidate.reps !== previousSnapshot.reps + 1) {
    throw new Fsrs6ValidationError(
      'INVALID_SCHEDULER_OUTPUT',
      `Expected reps to increment from ${previousSnapshot.reps} to ${previousSnapshot.reps + 1}, received ${candidate.reps}.`,
    );
  }
  if (candidate.lapses < previousSnapshot.lapses) {
    throw new Fsrs6ValidationError(
      'INVALID_SCHEDULER_OUTPUT',
      `Lapses cannot decrease (${previousSnapshot.lapses} -> ${candidate.lapses}).`,
    );
  }
  if (candidate.lastReviewAtIso !== reviewedAtUtcIso) {
    throw new Fsrs6ValidationError(
      'INVALID_SCHEDULER_OUTPUT',
      `Expected lastReviewAtIso "${reviewedAtUtcIso}", received "${String(candidate.lastReviewAtIso)}".`,
    );
  }

  return Object.freeze(candidate);
}

/**
 * Creates an unreviewed `new` FSRS-6 scheduling snapshot with zeroed memory
 * metrics and canonical UTC ISO timestamps.
 */
export function createInitialFsrsSnapshot(
  createdAtIso: string,
): FsrsSchedulingSnapshot {
  const {utcIso} = parseStrictIsoTimestamp(createdAtIso, 'createdAtIso');
  return Object.freeze({
    state: 'new',
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    dueAtIso: utcIso,
    lastReviewAtIso: null,
  });
}

function isCanonicalNewSnapshotSafe(
  snapshot: FsrsSchedulingSnapshot,
): boolean {
  try {
    assertValidSnapshotCommon(snapshot, 'INVALID_SNAPSHOT');
    return snapshot.state === 'new';
  } catch {
    return false;
  }
}

/**
 * Classifies legacy Stage 2.7 stub ReviewLogs produced before FSRS-6 was active.
 * Under the approved rule, a Stage 2.7 stub log has identical canonical `new`
 * snapshots before and after (`state: 'new'`, `reps: 0`, `lapses: 0`,
 * `stability: 0`, `difficulty: 0`, `elapsedDays: 0`, `scheduledDays: 0`,
 * `lastReviewAtIso: null`, matching `dueAtIso` timestamps).
 */
export function isLegacyStage27StubReviewLog(log: ReviewLog): boolean {
  if (
    !isCanonicalNewSnapshotSafe(log.beforeSnapshot) ||
    !isCanonicalNewSnapshotSafe(log.afterSnapshot)
  ) {
    return false;
  }
  return (
    Date.parse(log.beforeSnapshot.dueAtIso) ===
    Date.parse(log.afterSnapshot.dueAtIso)
  );
}

function findSnapshotMismatchField(
  actual: FsrsSchedulingSnapshot,
  expected: FsrsSchedulingSnapshot,
): string | null {
  if (actual.state !== expected.state) {
    return 'state';
  }
  if (actual.reps !== expected.reps) {
    return 'reps';
  }
  if (actual.lapses !== expected.lapses) {
    return 'lapses';
  }
  if (actual.elapsedDays !== expected.elapsedDays) {
    return 'elapsedDays';
  }
  if (actual.scheduledDays !== expected.scheduledDays) {
    return 'scheduledDays';
  }
  if (
    Math.abs(actual.stability - expected.stability) >
    FSRS6_REPLAY_FLOAT_TOLERANCE
  ) {
    return 'stability';
  }
  if (
    Math.abs(actual.difficulty - expected.difficulty) >
    FSRS6_REPLAY_FLOAT_TOLERANCE
  ) {
    return 'difficulty';
  }
  if (Date.parse(actual.dueAtIso) !== Date.parse(expected.dueAtIso)) {
    return 'dueAtIso';
  }
  if (actual.lastReviewAtIso === null || expected.lastReviewAtIso === null) {
    if (actual.lastReviewAtIso !== expected.lastReviewAtIso) {
      return 'lastReviewAtIso';
    }
  } else if (
    Date.parse(actual.lastReviewAtIso) !== Date.parse(expected.lastReviewAtIso)
  ) {
    return 'lastReviewAtIso';
  }
  return null;
}

const VALID_RESET_REASONS: ReadonlySet<string> = new Set(SCHEDULING_RESET_REASONS);
const VALID_CAPTURE_STATUSES: ReadonlySet<string> = new Set(
  PREVIOUS_SNAPSHOT_CAPTURE_STATUSES,
);
const VALID_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  'EPOCH_CONSISTENCY_VIOLATION',
  'RESET_BASELINE_DIVERGENCE',
  'MISSING_PERSISTED_STATE',
  'MISSING_LOGS',
  'AMBIGUOUS_ORDERING',
  'NON_CHAINED_HISTORY',
  'TRANSITION_DIVERGENCE',
  'FINAL_STATE_DIVERGENCE',
]);

function makeInvalidReplayResult(
  diagnostic: Fsrs6ReplayDiagnostic,
  recovery?: Fsrs6ReplayRecoveryPlan,
): Fsrs6ReplayInvalidResult {
  const effectiveRecovery: Fsrs6ReplayRecoveryPlan = recovery ?? {
    canAutoRecover: diagnostic.canAutoRecover,
    action: 'reset-required',
  };
  return {
    valid: false,
    canAutoRecover: diagnostic.canAutoRecover,
    recovery: effectiveRecovery,
    diagnostic,
  };
}

/**
 * Validates a single immutable SchedulingResetEvent against Domain epoch,
 * capture status, and canonical New resetSnapshot invariants.
 */
export function validateSchedulingResetEvent(
  event: SchedulingResetEvent,
): ValidateSchedulingResetEventResult {
  if (typeof event !== 'object' || event === null) {
    return {valid: false, message: 'SchedulingResetEvent must be a non-null object.'};
  }
  if (typeof event.id !== 'string' || event.id.trim().length === 0) {
    return {
      valid: false,
      field: 'id',
      message: 'SchedulingResetEvent id must be a non-empty string.',
    };
  }
  if (
    typeof event.workspaceId !== 'string' ||
    event.workspaceId.trim().length === 0
  ) {
    return {
      valid: false,
      field: 'workspaceId',
      message: 'SchedulingResetEvent workspaceId must be a non-empty string.',
    };
  }
  if (
    typeof event.flashcardId !== 'string' ||
    event.flashcardId.trim().length === 0
  ) {
    return {
      valid: false,
      field: 'flashcardId',
      message: 'SchedulingResetEvent flashcardId must be a non-empty string.',
    };
  }
  if (!isValidSchedulingEpoch(event.previousEpoch)) {
    return {
      valid: false,
      field: 'previousEpoch',
      message: `previousEpoch (${String(event.previousEpoch)}) must be a non-negative safe integer.`,
    };
  }
  if (!isValidPositiveSchedulingEpoch(event.newEpoch)) {
    return {
      valid: false,
      field: 'newEpoch',
      message: `newEpoch (${String(event.newEpoch)}) must be a positive safe integer.`,
    };
  }
  if (event.newEpoch !== event.previousEpoch + 1) {
    return {
      valid: false,
      field: 'newEpoch',
      message: `newEpoch (${event.newEpoch}) must equal previousEpoch + 1 (${event.previousEpoch + 1}).`,
    };
  }
  if (typeof event.reason !== 'string' || !VALID_RESET_REASONS.has(event.reason)) {
    return {
      valid: false,
      field: 'reason',
      message: `Invalid reset reason "${String(event.reason)}".`,
    };
  }
  if (
    event.diagnosticCode !== null &&
    (typeof event.diagnosticCode !== 'string' ||
      !VALID_DIAGNOSTIC_CODES.has(event.diagnosticCode))
  ) {
    return {
      valid: false,
      field: 'diagnosticCode',
      message: `Invalid diagnosticCode "${String(event.diagnosticCode)}".`,
    };
  }

  let occurredMs: number;
  try {
    occurredMs = parseStrictIsoTimestamp(event.occurredAtIso, 'occurredAtIso').ms;
    if (event.previousSchedulingUpdatedAtIso !== null) {
      parseStrictIsoTimestamp(
        event.previousSchedulingUpdatedAtIso,
        'previousSchedulingUpdatedAtIso',
      );
    }
  } catch (error) {
    return {
      valid: false,
      field: 'occurredAtIso',
      message:
        error instanceof Error
          ? error.message
          : 'Invalid timestamp on SchedulingResetEvent.',
    };
  }

  if (
    typeof event.previousSnapshotStatus !== 'string' ||
    !VALID_CAPTURE_STATUSES.has(event.previousSnapshotStatus)
  ) {
    return {
      valid: false,
      field: 'previousSnapshotStatus',
      message: `Invalid previousSnapshotStatus "${String(event.previousSnapshotStatus)}".`,
    };
  }

  if (event.previousSnapshotStatus === 'captured') {
    if (event.previousSnapshot === null) {
      return {
        valid: false,
        field: 'previousSnapshot',
        message: 'previousSnapshot is required when previousSnapshotStatus is "captured".',
      };
    }
    try {
      assertValidSnapshotCommon(event.previousSnapshot, 'INVALID_SNAPSHOT');
    } catch (error) {
      return {
        valid: false,
        field: 'previousSnapshot',
        message:
          error instanceof Error
            ? error.message
            : 'previousSnapshot violates FSRS-6 snapshot invariants.',
      };
    }
  } else if (event.previousSnapshotStatus === 'missing-state') {
    if (event.previousSnapshot !== null) {
      return {
        valid: false,
        field: 'previousSnapshot',
        message: 'previousSnapshot must be null when previousSnapshotStatus is "missing-state".',
      };
    }
  } else {
    // 'corrupt-omitted'
    if (event.previousSnapshot !== null) {
      return {
        valid: false,
        field: 'previousSnapshot',
        message: 'previousSnapshot must be null when previousSnapshotStatus is "corrupt-omitted" (raw corrupt snapshots must never be stored).',
      };
    }
    if (event.diagnosticCode === null) {
      return {
        valid: false,
        field: 'diagnosticCode',
        message: 'diagnosticCode must be non-null when previousSnapshotStatus is "corrupt-omitted".',
      };
    }
  }

  try {
    assertValidSnapshotCommon(event.resetSnapshot, 'INVALID_SNAPSHOT');
  } catch (error) {
    return {
      valid: false,
      field: 'resetSnapshot',
      message:
        error instanceof Error
          ? error.message
          : 'resetSnapshot is not a valid FSRS-6 snapshot.',
    };
  }

  if (event.resetSnapshot.state !== 'new') {
    return {
      valid: false,
      field: 'resetSnapshot',
      message: 'resetSnapshot must be in canonical "new" state.',
    };
  }
  if (Date.parse(event.resetSnapshot.dueAtIso) !== occurredMs) {
    return {
      valid: false,
      field: 'resetSnapshot.dueAtIso',
      message: 'resetSnapshot.dueAtIso must match occurredAtIso.',
    };
  }

  return {valid: true};
}

/**
 * Validates that a flashcard's SchedulingResetEvent list forms a contiguous,
 * duplicate-free epoch chain `[1, 2, ..., maxResetEpoch]`.
 */
export function validateResetEventChain(input: {
  readonly flashcardId?: string;
  readonly resetEvents: readonly SchedulingResetEvent[];
}): ValidateResetEventChainResult {
  const {flashcardId, resetEvents} = input;

  for (const event of resetEvents) {
    const check = validateSchedulingResetEvent(event);
    if (!check.valid) {
      return {
        valid: false,
        diagnostic: {
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: check.message ?? 'SchedulingResetEvent failed validation.',
          canAutoRecover: false,
          flashcardId: flashcardId ?? event?.flashcardId,
          resetEventId: event?.id,
          field: check.field,
        },
      };
    }
    if (flashcardId !== undefined && event.flashcardId !== flashcardId) {
      return {
        valid: false,
        diagnostic: {
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: `SchedulingResetEvent "${event.id}" belongs to flashcard "${event.flashcardId}", expected "${flashcardId}".`,
          canAutoRecover: false,
          flashcardId,
          resetEventId: event.id,
          field: 'flashcardId',
        },
      };
    }
  }

  if (resetEvents.length === 0) {
    return {
      valid: true,
      maxResetEpoch: 0,
      latestResetEvent: null,
      orderedEvents: [],
    };
  }

  const ordered = [...resetEvents].sort((a, b) => a.newEpoch - b.newEpoch);
  const seenEpochs = new Set<number>();

  for (let i = 0; i < ordered.length; i += 1) {
    const ev = ordered[i];
    if (seenEpochs.has(ev.newEpoch)) {
      return {
        valid: false,
        diagnostic: {
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: `Duplicate SchedulingResetEvent for newEpoch ${ev.newEpoch}.`,
          canAutoRecover: false,
          flashcardId: flashcardId ?? ev.flashcardId,
          resetEventId: ev.id,
          field: 'newEpoch',
        },
      };
    }
    seenEpochs.add(ev.newEpoch);

    const expectedNewEpoch = i + 1;
    if (ev.newEpoch !== expectedNewEpoch || ev.previousEpoch !== i) {
      return {
        valid: false,
        diagnostic: {
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: `Non-contiguous reset epoch chain at index ${i}: expected ${i} -> ${expectedNewEpoch}, received ${ev.previousEpoch} -> ${ev.newEpoch}.`,
          canAutoRecover: false,
          flashcardId: flashcardId ?? ev.flashcardId,
          resetEventId: ev.id,
          field: 'newEpoch',
        },
      };
    }
  }

  const latest = ordered[ordered.length - 1];
  return {
    valid: true,
    maxResetEpoch: latest.newEpoch,
    latestResetEvent: latest,
    orderedEvents: ordered,
  };
}

/**
 * Computes and strictly validates the next reset epoch (`previousEpoch -> previousEpoch + 1`).
 * Never masks mismatches via `Math.max(existingEpoch, maxResetEpoch)` and guards
 * against `Number.MAX_SAFE_INTEGER` overflow before persistence.
 */
export function prepareNextResetEpoch(
  input: PrepareNextResetEpochInput,
): PrepareNextResetEpochResult {
  const chain = validateResetEventChain({
    flashcardId: input.flashcardId,
    resetEvents: input.resetEvents,
  });
  if (!chain.valid) {
    return {
      ok: false,
      code: 'EPOCH_CONSISTENCY_VIOLATION',
      message: chain.diagnostic.message,
      diagnostic: chain.diagnostic,
    };
  }

  const {maxResetEpoch, latestResetEvent} = chain;

  if (input.hasPersistedState) {
    if (!isValidSchedulingEpoch(input.persistedSchedulingEpoch)) {
      const diagnostic: Fsrs6ReplayDiagnostic = {
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: `Persisted SchedulingState schedulingEpoch (${String(input.persistedSchedulingEpoch)}) must be a non-negative safe integer.`,
        canAutoRecover: false,
        flashcardId: input.flashcardId,
        field: 'schedulingEpoch',
      };
      return {
        ok: false,
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: diagnostic.message,
        diagnostic,
      };
    }
    if (input.persistedSchedulingEpoch !== maxResetEpoch) {
      const diagnostic: Fsrs6ReplayDiagnostic = {
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: `Persisted SchedulingState schedulingEpoch (${input.persistedSchedulingEpoch}) does not match reset chain maxResetEpoch (${maxResetEpoch}).`,
        canAutoRecover: false,
        flashcardId: input.flashcardId,
        resetEventId: latestResetEvent?.id,
        field: 'schedulingEpoch',
      };
      return {
        ok: false,
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: diagnostic.message,
        diagnostic,
      };
    }
  } else {
    if (input.persistedSchedulingEpoch !== undefined) {
      const diagnostic: Fsrs6ReplayDiagnostic = {
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: 'persistedSchedulingEpoch cannot be supplied when persisted SchedulingState is missing.',
        canAutoRecover: false,
        flashcardId: input.flashcardId,
        field: 'schedulingEpoch',
      };
      return {
        ok: false,
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: diagnostic.message,
        diagnostic,
      };
    }
  }

  if (input.reviewLogs !== undefined) {
    for (const log of input.reviewLogs) {
      if (!isValidSchedulingEpoch(log.schedulingEpoch)) {
        const diagnostic: Fsrs6ReplayDiagnostic = {
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: `ReviewLog "${log.id}" has invalid schedulingEpoch (${String(log.schedulingEpoch)}).`,
          canAutoRecover: false,
          flashcardId: input.flashcardId,
          logId: log.id,
          field: 'schedulingEpoch',
        };
        return {
          ok: false,
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: diagnostic.message,
          diagnostic,
        };
      }
      if (log.schedulingEpoch > maxResetEpoch) {
        const diagnostic: Fsrs6ReplayDiagnostic = {
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: `ReviewLog "${log.id}" references future schedulingEpoch ${log.schedulingEpoch} beyond maxResetEpoch ${maxResetEpoch}.`,
          canAutoRecover: false,
          flashcardId: input.flashcardId,
          logId: log.id,
          field: 'schedulingEpoch',
        };
        return {
          ok: false,
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: diagnostic.message,
          diagnostic,
        };
      }
    }

    if (!input.hasPersistedState && !input.allowCorruptHistoryReset) {
      const replayCheck = replayFsrs6LearningStep({
        flashcardId: input.flashcardId,
        persistedSnapshot: input.persistedSnapshot ?? null,
        reviewLogs: input.reviewLogs,
        resetEvents: chain.orderedEvents,
        strictEpochValidation: true,
      });
      if (!replayCheck.valid && !replayCheck.canAutoRecover) {
        return {
          ok: false,
          code: 'MISSING_PERSISTED_STATE',
          message: `Missing persisted SchedulingState is neither recoverable from replay nor from Reset baseline: ${replayCheck.diagnostic.message}`,
          diagnostic: replayCheck.diagnostic,
        };
      }
    }
  }

  if (!canIncrementSchedulingEpoch(maxResetEpoch)) {
    const diagnostic: Fsrs6ReplayDiagnostic = {
      code: 'EPOCH_CONSISTENCY_VIOLATION',
      message: `Cannot increment schedulingEpoch beyond Number.MAX_SAFE_INTEGER (${maxResetEpoch}).`,
      canAutoRecover: false,
      flashcardId: input.flashcardId,
      resetEventId: latestResetEvent?.id,
      field: 'previousEpoch',
    };
    return {
      ok: false,
      code: 'EPOCH_OVERFLOW',
      message: diagnostic.message,
      diagnostic,
    };
  }

  return {
    ok: true,
    previousEpoch: maxResetEpoch,
    newEpoch: maxResetEpoch + 1,
    latestResetEvent,
  };
}

/**
 * Constructs and validates an immutable SchedulingResetEvent with a canonical
 * New `resetSnapshot` aligned to `occurredAtIso`.
 */
export function createCanonicalResetEvent(
  input: CreateCanonicalResetEventInput,
): SchedulingResetEvent {
  if (!canIncrementSchedulingEpoch(input.previousEpoch)) {
    throw new Fsrs6ValidationError(
      'INVALID_SNAPSHOT',
      `Cannot create reset event from previousEpoch ${String(input.previousEpoch)}.`,
    );
  }
  const {utcIso: canonicalOccurredAtIso} = parseStrictIsoTimestamp(
    input.occurredAtIso,
    'occurredAtIso',
  );
  const resetSnapshot = createInitialFsrsSnapshot(canonicalOccurredAtIso);
  const event: SchedulingResetEvent = Object.freeze({
    id: input.id.trim(),
    workspaceId: input.workspaceId.trim(),
    flashcardId: input.flashcardId.trim(),
    previousEpoch: input.previousEpoch,
    newEpoch: input.previousEpoch + 1,
    reason: input.reason,
    diagnosticCode: input.diagnosticCode,
    occurredAtIso: canonicalOccurredAtIso,
    previousSchedulingUpdatedAtIso:
      input.previousSchedulingUpdatedAtIso === null
        ? null
        : parseStrictIsoTimestamp(
            input.previousSchedulingUpdatedAtIso,
            'previousSchedulingUpdatedAtIso',
          ).utcIso,
    previousSnapshotStatus: input.previousSnapshotStatus,
    previousSnapshot:
      input.previousSnapshotStatus === 'captured' ? input.previousSnapshot : null,
    resetSnapshot,
  });

  const validation = validateSchedulingResetEvent(event);
  if (!validation.valid) {
    throw new Fsrs6ValidationError(
      'INVALID_SNAPSHOT',
      validation.message ?? 'Invalid SchedulingResetEvent.',
    );
  }
  return event;
}

interface ReplayedFsrs6ChainSuccess {
  readonly ok: true;
  readonly learningStep: number;
  readonly replayedLogCount: number;
  readonly finalCard: Card;
  readonly finalSnapshot: FsrsSchedulingSnapshot;
}

type ReplayedFsrs6ChainOutcome =
  | ReplayedFsrs6ChainSuccess
  | {readonly ok: false; readonly invalidResult: Fsrs6ReplayInvalidResult};

function replayVerifiedFsrs6Chain(params: {
  readonly flashcardId?: string;
  readonly fsrsLogs: readonly ReviewLog[];
  readonly activeEpoch: number;
  readonly latestResetEvent: SchedulingResetEvent | null;
}): ReplayedFsrs6ChainOutcome {
  const {flashcardId, fsrsLogs, activeEpoch, latestResetEvent} = params;

  const parsedLogs: Array<{
    readonly log: ReviewLog;
    readonly reviewedAtMs: number;
    readonly reviewedAtUtcIso: string;
  }> = [];

  for (const log of fsrsLogs) {
    let reviewedAt: {readonly ms: number; readonly utcIso: string};
    try {
      reviewedAt = parseStrictIsoTimestamp(log.reviewedAtIso, 'log.reviewedAtIso');
      assertValidGrade(log.grade);
      assertValidSnapshotCommon(log.beforeSnapshot, 'INVALID_SNAPSHOT');
      assertValidSnapshotCommon(log.afterSnapshot, 'INVALID_SNAPSHOT');
    } catch (error) {
      return {
        ok: false,
        invalidResult: makeInvalidReplayResult({
          code: 'TRANSITION_DIVERGENCE',
          message:
            error instanceof Error
              ? error.message
              : `ReviewLog "${log.id}" contains invalid FSRS-6 data.`,
          canAutoRecover: false,
          flashcardId,
          logId: log.id,
        }),
      };
    }

    parsedLogs.push({
      log,
      reviewedAtMs: reviewedAt.ms,
      reviewedAtUtcIso: reviewedAt.utcIso,
    });
  }

  // Causal sort by (reviewedAtMs, beforeSnapshot.reps) — never tie-break by UUID.
  const ordered = [...parsedLogs].sort((a, b) => {
    if (a.reviewedAtMs !== b.reviewedAtMs) {
      return a.reviewedAtMs - b.reviewedAtMs;
    }
    return a.log.beforeSnapshot.reps - b.log.beforeSnapshot.reps;
  });

  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    if (
      prev.reviewedAtMs === curr.reviewedAtMs &&
      prev.log.beforeSnapshot.reps === curr.log.beforeSnapshot.reps
    ) {
      return {
        ok: false,
        invalidResult: makeInvalidReplayResult({
          code: 'AMBIGUOUS_ORDERING',
          message: `Cannot deterministically order FSRS-6 ReviewLogs "${prev.log.id}" and "${curr.log.id}" with equal timestamp and equal beforeSnapshot.reps (${curr.log.beforeSnapshot.reps}).`,
          canAutoRecover: false,
          flashcardId,
          logId: curr.log.id,
          stepIndex: i,
        }),
      };
    }
  }

  const firstEntry = ordered[0];
  if (activeEpoch > 0) {
    if (latestResetEvent === null) {
      return {
        ok: false,
        invalidResult: makeInvalidReplayResult({
          code: 'EPOCH_CONSISTENCY_VIOLATION',
          message: `Active epoch ${activeEpoch} requires a matching SchedulingResetEvent.`,
          canAutoRecover: false,
          flashcardId,
          field: 'schedulingEpoch',
        }),
      };
    }
    const baselineMismatch = findSnapshotMismatchField(
      firstEntry.log.beforeSnapshot,
      latestResetEvent.resetSnapshot,
    );
    if (baselineMismatch !== null) {
      return {
        ok: false,
        invalidResult: makeInvalidReplayResult({
          code: 'RESET_BASELINE_DIVERGENCE',
          message: `First active-epoch ReviewLog "${firstEntry.log.id}" beforeSnapshot does not match reset baseline (${baselineMismatch}).`,
          canAutoRecover: false,
          flashcardId,
          logId: firstEntry.log.id,
          resetEventId: latestResetEvent.id,
          stepIndex: 0,
          field: baselineMismatch,
        }),
      };
    }
  } else if (!isCanonicalNewSnapshotSafe(firstEntry.log.beforeSnapshot)) {
    return {
      ok: false,
      invalidResult: makeInvalidReplayResult({
        code: 'NON_CHAINED_HISTORY',
        message: `First FSRS-6 ReviewLog "${firstEntry.log.id}" does not start from a canonical New snapshot.`,
        canAutoRecover: false,
        flashcardId,
        logId: firstEntry.log.id,
        stepIndex: 0,
        field: 'beforeSnapshot',
      }),
    };
  }

  let currentCard: Card = createEmptyCard(
    new Date(Date.parse(firstEntry.log.beforeSnapshot.dueAtIso)),
  );
  let currentSnapshot: FsrsSchedulingSnapshot = createInitialFsrsSnapshot(
    firstEntry.log.beforeSnapshot.dueAtIso,
  );

  for (let i = 0; i < ordered.length; i += 1) {
    const entry = ordered[i];
    const {log, reviewedAtMs, reviewedAtUtcIso} = entry;

    if (i > 0) {
      const beforeMismatch = findSnapshotMismatchField(
        log.beforeSnapshot,
        currentSnapshot,
      );
      if (beforeMismatch !== null) {
        return {
          ok: false,
          invalidResult: makeInvalidReplayResult({
            code: 'NON_CHAINED_HISTORY',
            message: `ReviewLog "${log.id}" at step ${i} has non-chained beforeSnapshot (${beforeMismatch}).`,
            canAutoRecover: false,
            flashcardId,
            logId: log.id,
            stepIndex: i,
            field: beforeMismatch,
          }),
        };
      }
    }

    if (
      currentCard.last_review !== undefined &&
      reviewedAtMs < currentCard.last_review.getTime()
    ) {
      return {
        ok: false,
        invalidResult: makeInvalidReplayResult({
          code: 'TRANSITION_DIVERGENCE',
          message: `ReviewLog "${log.id}" timestamp precedes previous lastReviewAtIso.`,
          canAutoRecover: false,
          flashcardId,
          logId: log.id,
          stepIndex: i,
          field: 'reviewedAtIso',
        }),
      };
    }

    let computedItem: RecordLogItem;
    let computedPreview: Fsrs6GradePreview;
    try {
      computedItem = FSRS6_ENGINE.next(
        currentCard,
        new Date(reviewedAtMs),
        toLibraryRating(log.grade),
      );
      computedPreview = convertLibraryItemToResult(
        currentSnapshot,
        log.grade,
        computedItem,
        reviewedAtMs,
        reviewedAtUtcIso,
      );
    } catch (error) {
      return {
        ok: false,
        invalidResult: makeInvalidReplayResult({
          code: 'TRANSITION_DIVERGENCE',
          message:
            error instanceof Error
              ? error.message
              : `FSRS-6 replay calculation failed at step ${i}.`,
          canAutoRecover: false,
          flashcardId,
          logId: log.id,
          stepIndex: i,
        }),
      };
    }

    const afterMismatch = findSnapshotMismatchField(
      log.afterSnapshot,
      computedPreview.nextSnapshot,
    );
    if (afterMismatch !== null) {
      return {
        ok: false,
        invalidResult: makeInvalidReplayResult({
          code: 'TRANSITION_DIVERGENCE',
          message: `ReviewLog "${log.id}" at step ${i} afterSnapshot diverged from FSRS-6 (${afterMismatch}).`,
          canAutoRecover: false,
          flashcardId,
          logId: log.id,
          stepIndex: i,
          field: afterMismatch,
        }),
      };
    }

    currentCard = computedItem.card;
    currentSnapshot = computedPreview.nextSnapshot;
  }

  return {
    ok: true,
    learningStep: currentCard.learning_steps,
    replayedLogCount: ordered.length,
    finalCard: currentCard,
    finalSnapshot: currentSnapshot,
  };
}

/**
 * Deterministically replays persisted ReviewLogs in the active scheduling epoch
 * to verify FSRS-6 state integrity, recover `learningStep`, and compute exact
 * auto-recovery eligibility without ever falling back to duration heuristics.
 *
 * - Validates all epoch values, ResetEvent chains, and future-epoch absences
 *   BEFORE any state short-circuit or recovery decision.
 * - Excludes all historical logs from prior epochs (`< activeEpoch`) cleanly.
 * - Enforces full 9-field baseline match against `latestResetEvent.resetSnapshot`
 *   when `activeEpoch > 0`, while preserving the Epoch 0 arbitrary valid `dueAtIso`
 *   exception.
 */
export function replayFsrs6LearningStep(
  input: ReplayFsrs6LearningStepInput,
): Fsrs6ReplayResult {
  const {flashcardId, persistedSnapshot, reviewLogs} = input;
  const resetEvents = input.resetEvents ?? [];

  const hasExplicitEpochContext =
    input.strictEpochValidation === true ||
    input.resetEvents !== undefined ||
    input.persistedSchedulingEpoch !== undefined ||
    reviewLogs.some((log) => log.schedulingEpoch !== undefined);

  // 1. Validate ResetEvent chain BEFORE any persistedSnapshot/state short-circuit.
  const chainResult = validateResetEventChain({
    flashcardId,
    resetEvents,
  });
  if (!chainResult.valid) {
    return makeInvalidReplayResult(chainResult.diagnostic);
  }
  const {maxResetEpoch, latestResetEvent} = chainResult;

  // 2. Validate persistedSchedulingEpoch BEFORE any short-circuit.
  if (input.persistedSchedulingEpoch !== undefined) {
    if (!isValidSchedulingEpoch(input.persistedSchedulingEpoch)) {
      return makeInvalidReplayResult({
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: `Persisted schedulingEpoch (${String(input.persistedSchedulingEpoch)}) must be a non-negative safe integer.`,
        canAutoRecover: false,
        flashcardId,
        field: 'schedulingEpoch',
      });
    }
    if (persistedSnapshot === null) {
      return makeInvalidReplayResult({
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: 'persistedSchedulingEpoch cannot be supplied when persistedSnapshot is null.',
        canAutoRecover: false,
        flashcardId,
        field: 'schedulingEpoch',
      });
    }
    if (input.persistedSchedulingEpoch !== maxResetEpoch) {
      return makeInvalidReplayResult({
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: `Persisted schedulingEpoch (${input.persistedSchedulingEpoch}) does not match reset chain maxResetEpoch (${maxResetEpoch}).`,
        canAutoRecover: false,
        flashcardId,
        resetEventId: latestResetEvent?.id,
        field: 'schedulingEpoch',
      });
    }
  } else if (
    persistedSnapshot !== null &&
    (input.strictEpochValidation === true || maxResetEpoch > 0)
  ) {
    return makeInvalidReplayResult({
      code: 'EPOCH_CONSISTENCY_VIOLATION',
      message: `Missing persistedSchedulingEpoch for active reset chain (maxResetEpoch = ${maxResetEpoch}).`,
      canAutoRecover: false,
      flashcardId,
      resetEventId: latestResetEvent?.id,
      field: 'schedulingEpoch',
    });
  }

  const activeEpoch =
    persistedSnapshot !== null
      ? (input.persistedSchedulingEpoch ?? 0)
      : maxResetEpoch;

  // 3. Validate EVERY ReviewLog schedulingEpoch and reject future-epoch logs BEFORE short-circuit.
  const activeEpochLogs: ReviewLog[] = [];
  for (const log of reviewLogs) {
    if (hasExplicitEpochContext && !isValidSchedulingEpoch(log.schedulingEpoch)) {
      return makeInvalidReplayResult({
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: `ReviewLog "${log.id}" has missing or invalid schedulingEpoch (${String(log.schedulingEpoch)}).`,
        canAutoRecover: false,
        flashcardId,
        logId: log.id,
        field: 'schedulingEpoch',
      });
    }

    const logEpoch = log.schedulingEpoch ?? 0;
    if (logEpoch > activeEpoch) {
      return makeInvalidReplayResult({
        code: 'EPOCH_CONSISTENCY_VIOLATION',
        message: `ReviewLog "${log.id}" has future schedulingEpoch ${logEpoch} exceeding activeEpoch ${activeEpoch}.`,
        canAutoRecover: false,
        flashcardId,
        logId: log.id,
        field: 'schedulingEpoch',
      });
    }

    if (logEpoch === activeEpoch) {
      activeEpochLogs.push(log);
    }
  }

  // Classify Stage 2.7 stub logs cleanly within active epoch only.
  const stubLogs: ReviewLog[] = [];
  const fsrsLogs: ReviewLog[] = [];
  for (const log of activeEpochLogs) {
    if (isLegacyStage27StubReviewLog(log)) {
      stubLogs.push(log);
    } else {
      fsrsLogs.push(log);
    }
  }

  // 4. Missing SchedulingState recovery path (`persistedSnapshot === null`).
  if (persistedSnapshot === null) {
    if (fsrsLogs.length === 0) {
      if (activeEpoch === 0) {
        return {
          valid: true,
          learningStep: 0,
          replayedLogCount: 0,
          excludedStubLogCount: stubLogs.length,
        };
      }

      // activeEpoch > 0 with zero active logs: deterministic recovery from latestResetEvent.resetSnapshot
      return makeInvalidReplayResult(
        {
          code: 'MISSING_PERSISTED_STATE',
          message: `Flashcard "${flashcardId ?? 'unknown'}" is missing SchedulingState in epoch ${activeEpoch}; recoverable from reset baseline.`,
          canAutoRecover: true,
          flashcardId,
          resetEventId: latestResetEvent?.id,
        },
        {
          canAutoRecover: true,
          action: 'restore-reset-baseline',
          targetEpoch: activeEpoch,
          recoveredSnapshot: latestResetEvent!.resetSnapshot,
          recoveredLearningStep: 0,
        },
      );
    }

    // activeEpoch >= 0 with active FSRS logs: recover ONLY if entire active-epoch chain replays cleanly.
    const chainOutcome = replayVerifiedFsrs6Chain({
      flashcardId,
      fsrsLogs,
      activeEpoch,
      latestResetEvent,
    });
    if (!chainOutcome.ok) {
      return chainOutcome.invalidResult;
    }

    return makeInvalidReplayResult(
      {
        code: 'MISSING_PERSISTED_STATE',
        message: `Flashcard "${flashcardId ?? 'unknown'}" has ${fsrsLogs.length} FSRS-6 review log(s) in epoch ${activeEpoch} but is missing its persisted SchedulingState; recoverable from replay.`,
        canAutoRecover: true,
        flashcardId,
        logId: fsrsLogs[0].id,
      },
      {
        canAutoRecover: true,
        action: 'rebuild-from-replay',
        targetEpoch: activeEpoch,
        recoveredSnapshot: chainOutcome.finalSnapshot,
        recoveredLearningStep: chainOutcome.learningStep,
      },
    );
  }

  // 5. Persisted SchedulingState present: validate snapshot invariants.
  try {
    assertValidSnapshotCommon(persistedSnapshot, 'INVALID_SNAPSHOT');
  } catch (error) {
    return makeInvalidReplayResult({
      code: 'FINAL_STATE_DIVERGENCE',
      message:
        error instanceof Error
          ? error.message
          : 'Persisted SchedulingState snapshot failed FSRS-6 invariants.',
      canAutoRecover: false,
      flashcardId,
    });
  }

  // 6. CRITICAL: Exact Reset baseline verification BEFORE any non-learning short-circuit!
  if (activeEpoch > 0 && fsrsLogs.length === 0) {
    const baselineMismatch = findSnapshotMismatchField(
      persistedSnapshot,
      latestResetEvent!.resetSnapshot,
    );
    if (baselineMismatch !== null) {
      return makeInvalidReplayResult({
        code: 'RESET_BASELINE_DIVERGENCE',
        message: `Persisted SchedulingState in epoch ${activeEpoch} diverges from reset baseline (${baselineMismatch}) with zero active-epoch ReviewLogs.`,
        canAutoRecover: false,
        flashcardId,
        resetEventId: latestResetEvent!.id,
        field: baselineMismatch,
      });
    }
    return {
      valid: true,
      learningStep: 0,
      replayedLogCount: 0,
      excludedStubLogCount: stubLogs.length,
    };
  }

  // Non-learning cards in Epoch 0 with zero active FSRS-6 ReviewLogs short-circuit cleanly
  // (preserving legitimate compatibility when no active-epoch FSRS-6 logs exist).
  if (
    activeEpoch === 0 &&
    persistedSnapshot.state !== 'learning' &&
    fsrsLogs.length === 0
  ) {
    return {
      valid: true,
      learningStep: 0,
      replayedLogCount: 0,
      excludedStubLogCount: stubLogs.length,
    };
  }

  if (fsrsLogs.length === 0) {
    return makeInvalidReplayResult({
      code: 'MISSING_LOGS',
      message: `Flashcard "${flashcardId ?? 'unknown'}" is in "${persistedSnapshot.state}" state but has no FSRS-6 ReviewLogs in epoch ${activeEpoch} to recover its learningStep.`,
      canAutoRecover: false,
      flashcardId,
    });
  }

  // 7. Full deterministic replay across activeEpoch FSRS-6 logs.
  const chainOutcome = replayVerifiedFsrs6Chain({
    flashcardId,
    fsrsLogs,
    activeEpoch,
    latestResetEvent,
  });
  if (!chainOutcome.ok) {
    return chainOutcome.invalidResult;
  }

  const finalMismatch = findSnapshotMismatchField(
    persistedSnapshot,
    chainOutcome.finalSnapshot,
  );
  if (finalMismatch !== null) {
    return makeInvalidReplayResult({
      code: 'FINAL_STATE_DIVERGENCE',
      message: `Persisted SchedulingState diverged from verified FSRS-6 replay (${finalMismatch}).`,
      canAutoRecover: false,
      flashcardId,
      stepIndex: chainOutcome.replayedLogCount - 1,
      field: finalMismatch,
    });
  }

  return {
    valid: true,
    learningStep: chainOutcome.learningStep,
    replayedLogCount: chainOutcome.replayedLogCount,
    excludedStubLogCount: stubLogs.length,
  };
}

/**
 * Executes a single deterministic FSRS-6 scheduling transition without mutating
 * the input snapshot or accessing persistence/system clocks.
 * Cards in `learning` state MUST provide an explicit verified `learningStepOverride`.
 */
export function scheduleFsrs6Review(
  input: ScheduleFsrs6ReviewInput,
): ScheduleFsrs6ReviewResult {
  const grade = assertValidGrade(input.grade);
  const {ms: reviewedAtMs, utcIso: reviewedAtUtcIso} = parseStrictIsoTimestamp(
    input.reviewedAtIso,
    'reviewedAtIso',
  );
  const card = toLibraryCard(input.currentSnapshot, input.learningStepOverride);

  if (
    card.last_review !== undefined &&
    reviewedAtMs < card.last_review.getTime()
  ) {
    throw new Fsrs6ValidationError(
      'INVALID_TIMESTAMP',
      `reviewedAtIso ("${input.reviewedAtIso}") cannot precede snapshot.lastReviewAtIso ("${input.currentSnapshot.lastReviewAtIso}").`,
    );
  }

  const recordLogItem = FSRS6_ENGINE.next(
    card,
    new Date(reviewedAtMs),
    toLibraryRating(grade),
  );

  const previewResult = convertLibraryItemToResult(
    input.currentSnapshot,
    grade,
    recordLogItem,
    reviewedAtMs,
    reviewedAtUtcIso,
  );

  return {
    nextSnapshot: previewResult.nextSnapshot,
    nextDueAtIso: previewResult.nextDueAtIso,
    scheduledDays: previewResult.scheduledDays,
    interval: previewResult.interval,
    isLapse: previewResult.isLapse,
    nextLearningStep: previewResult.nextLearningStep,
  };
}

/**
 * Computes deterministic, non-mutating FSRS-6 scheduling previews for all four
 * grades (`again`, `hard`, `good`, `easy`) against a shared explicit `asOfIso`.
 * Cards in `learning` state MUST provide an explicit verified `learningStepOverride`.
 */
export function previewFsrs6Grades(
  input: PreviewFsrs6GradesInput,
): Fsrs6GradePreviewMap {
  const {ms: asOfMs, utcIso: asOfUtcIso} = parseStrictIsoTimestamp(
    input.asOfIso,
    'asOfIso',
  );
  const baseCard = toLibraryCard(
    input.currentSnapshot,
    input.learningStepOverride,
  );

  if (
    baseCard.last_review !== undefined &&
    asOfMs < baseCard.last_review.getTime()
  ) {
    throw new Fsrs6ValidationError(
      'INVALID_TIMESTAMP',
      `asOfIso ("${input.asOfIso}") cannot precede snapshot.lastReviewAtIso ("${input.currentSnapshot.lastReviewAtIso}").`,
    );
  }

  const recordLog = FSRS6_ENGINE.repeat(baseCard, new Date(asOfMs));

  return Object.freeze({
    again: convertLibraryItemToResult(
      input.currentSnapshot,
      'again',
      recordLog[Rating.Again],
      asOfMs,
      asOfUtcIso,
    ),
    hard: convertLibraryItemToResult(
      input.currentSnapshot,
      'hard',
      recordLog[Rating.Hard],
      asOfMs,
      asOfUtcIso,
    ),
    good: convertLibraryItemToResult(
      input.currentSnapshot,
      'good',
      recordLog[Rating.Good],
      asOfMs,
      asOfUtcIso,
    ),
    easy: convertLibraryItemToResult(
      input.currentSnapshot,
      'easy',
      recordLog[Rating.Easy],
      asOfMs,
      asOfUtcIso,
    ),
  });
}

/**
 * Classifies whether a card is currently due as of `asOfIso`.
 * A `null` legacy SchedulingState is treated as an unscheduled/new card and
 * classified as immediately due. Invalid dates throw `Fsrs6ValidationError`.
 */
export function isCardDue(
  snapshot: FsrsSchedulingSnapshot | null,
  asOfIso: string,
): boolean {
  const {ms: asOfMs} = parseStrictIsoTimestamp(asOfIso, 'asOfIso');
  if (snapshot === null) {
    return true;
  }
  const {dueMs} = assertValidSnapshotCommon(snapshot, 'INVALID_SNAPSHOT');
  return dueMs <= asOfMs;
}

export type DueReviewQueuePriorityTier = 'learning-relearning' | 'review' | 'new';

export interface DueReviewQueueSortKey {
  readonly state: FsrsCardState;
  readonly dueAtIso: string;
  readonly createdAtIso: string;
  readonly id: string;
}

/**
 * Validates an ISO 8601 timestamp with timezone designator and returns its
 * canonical UTC ISO representation (`...Z`).
 */
export function normalizeFsrs6Timestamp(
  value: string,
  fieldName = 'timestamp',
): string {
  return parseStrictIsoTimestamp(value, fieldName).utcIso;
}

/**
 * Classifies an FSRS card state into the approved due-queue priority tier:
 * 0 = Learning / Relearning, 1 = Review, 2 = New.
 */
export function classifyDueReviewQueueTier(
  state: FsrsCardState,
): DueReviewQueuePriorityTier {
  switch (state) {
    case 'learning':
    case 'relearning':
      return 'learning-relearning';
    case 'review':
      return 'review';
    case 'new':
      return 'new';
  }
}

export function getDueReviewQueueTierRank(state: FsrsCardState): 0 | 1 | 2 {
  switch (state) {
    case 'learning':
    case 'relearning':
      return 0;
    case 'review':
      return 1;
    case 'new':
      return 2;
  }
}

/**
 * Deterministic comparator for due review queue ordering:
 * 1. Tier rank: Learning/Relearning (0) < Review (1) < New (2)
 * 2. `dueAtIso` ascending (parsed UTC ms)
 * 3. `createdAtIso` ascending (parsed UTC ms)
 * 4. Stable `id` ascending (code-unit lexical order)
 */
export function compareDueReviewQueueEntries(
  a: DueReviewQueueSortKey,
  b: DueReviewQueueSortKey,
): number {
  const tierDiff =
    getDueReviewQueueTierRank(a.state) - getDueReviewQueueTierRank(b.state);
  if (tierDiff !== 0) {
    return tierDiff;
  }

  const aDueMs = parseStrictIsoTimestamp(a.dueAtIso, 'a.dueAtIso').ms;
  const bDueMs = parseStrictIsoTimestamp(b.dueAtIso, 'b.dueAtIso').ms;
  if (aDueMs !== bDueMs) {
    return aDueMs - bDueMs;
  }

  const aCreatedMs = parseStrictIsoTimestamp(
    a.createdAtIso,
    'a.createdAtIso',
  ).ms;
  const bCreatedMs = parseStrictIsoTimestamp(
    b.createdAtIso,
    'b.createdAtIso',
  ).ms;
  if (aCreatedMs !== bCreatedMs) {
    return aCreatedMs - bCreatedMs;
  }

  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}
