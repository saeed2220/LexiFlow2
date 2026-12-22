import {
  ACTIVE_ARCHIVE_METADATA,
  CEFR_LEVELS,
  createArchivedMetadata,
  FSRS_CARD_STATES,
  isValidSchedulingEpoch,
  normalizeLexicalForm,
  REVIEW_GRADES,
  validateSchedulingResetEvent,
  VOCABULARY_CATEGORIES,
  type ArchiveMetadata,
  type CefrLevel,
  type Deck,
  type Flashcard,
  type FsrsCardState,
  type FsrsSchedulingSnapshot,
  type LexicalForm,
  type ReviewGrade,
  type ReviewLog,
  type SchedulingResetEvent,
  type SchedulingState,
  type VocabularyCategory,
  type VocabularyItem,
  type VocabularyOccurrence,
} from '../../domain';
import {
  isNonEmptyString,
  isValidIsoTimestamp,
} from './workspaceRecordValidators';

const VALID_CATEGORIES: ReadonlySet<string> = new Set(VOCABULARY_CATEGORIES);
const VALID_CEFR_LEVELS: ReadonlySet<string> = new Set(CEFR_LEVELS);
const VALID_FSRS_STATES: ReadonlySet<string> = new Set(FSRS_CARD_STATES);
const VALID_REVIEW_GRADES: ReadonlySet<string> = new Set(REVIEW_GRADES);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= 0
  );
}

export function isValidArchiveMetadata(
  value: unknown,
): value is ArchiveMetadata {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (value.isArchived === false) {
    return value.archivedAtIso === null;
  }
  if (value.isArchived === true) {
    return isValidIsoTimestamp(value.archivedAtIso);
  }
  return false;
}

export function cloneArchiveMetadata(
  archive: ArchiveMetadata,
): ArchiveMetadata {
  return archive.isArchived
    ? createArchivedMetadata(archive.archivedAtIso)
    : ACTIVE_ARCHIVE_METADATA;
}

export function isValidFsrsSchedulingSnapshot(
  value: unknown,
): value is FsrsSchedulingSnapshot {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    typeof value.state !== 'string' ||
    !VALID_FSRS_STATES.has(value.state as FsrsCardState)
  ) {
    return false;
  }
  if (
    !isFiniteNonNegativeNumber(value.stability) ||
    !isFiniteNonNegativeNumber(value.difficulty) ||
    !isFiniteNonNegativeNumber(value.elapsedDays) ||
    !isFiniteNonNegativeNumber(value.scheduledDays) ||
    !isNonNegativeInteger(value.reps) ||
    !isNonNegativeInteger(value.lapses)
  ) {
    return false;
  }
  if (!isValidIsoTimestamp(value.dueAtIso)) {
    return false;
  }
  if (
    value.lastReviewAtIso !== null &&
    !isValidIsoTimestamp(value.lastReviewAtIso)
  ) {
    return false;
  }
  return true;
}

export function cloneFsrsSchedulingSnapshot(
  snapshot: FsrsSchedulingSnapshot,
): FsrsSchedulingSnapshot {
  return {
    state: snapshot.state,
    stability: snapshot.stability,
    difficulty: snapshot.difficulty,
    elapsedDays: snapshot.elapsedDays,
    scheduledDays: snapshot.scheduledDays,
    reps: snapshot.reps,
    lapses: snapshot.lapses,
    dueAtIso: snapshot.dueAtIso,
    lastReviewAtIso: snapshot.lastReviewAtIso,
  };
}

export function isValidLexicalForm(value: unknown): value is LexicalForm {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.writtenForm) ||
    !isNonEmptyString(value.normalizedForm)
  ) {
    return false;
  }
  if (value.language !== 'en') {
    return false;
  }
  if (value.ipa !== null && typeof value.ipa !== 'string') {
    return false;
  }
  if (!isValidIsoTimestamp(value.createdAtIso)) {
    return false;
  }
  const expectedNormalized = normalizeLexicalForm(
    value.writtenForm,
    value.language,
  );
  return (
    expectedNormalized.length > 0 && value.normalizedForm === expectedNormalized
  );
}

export function toCleanLexicalForm(record: LexicalForm): LexicalForm {
  return {
    id: record.id,
    writtenForm: record.writtenForm.trim(),
    normalizedForm: normalizeLexicalForm(record.writtenForm, record.language),
    language: 'en',
    ipa: record.ipa === null ? null : record.ipa.trim(),
    createdAtIso: record.createdAtIso,
  };
}

export function isValidVocabularyItem(
  value: unknown,
): value is VocabularyItem {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.lexicalFormId) ||
    !isNonEmptyString(value.partOfSpeech) ||
    !isNonEmptyString(value.persianMeaning)
  ) {
    return false;
  }
  if (
    typeof value.senseIndex !== 'number' ||
    !Number.isInteger(value.senseIndex) ||
    value.senseIndex < 1
  ) {
    return false;
  }
  if (
    typeof value.category !== 'string' ||
    !VALID_CATEGORIES.has(value.category as VocabularyCategory)
  ) {
    return false;
  }
  if (
    typeof value.cefrLevel !== 'string' ||
    !VALID_CEFR_LEVELS.has(value.cefrLevel as CefrLevel)
  ) {
    return false;
  }
  if (value.usageNoteFa !== null && typeof value.usageNoteFa !== 'string') {
    return false;
  }
  return (
    isValidArchiveMetadata(value.archive) &&
    isValidIsoTimestamp(value.createdAtIso) &&
    isValidIsoTimestamp(value.updatedAtIso)
  );
}

export function toCleanVocabularyItem(
  record: VocabularyItem,
): VocabularyItem {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    lexicalFormId: record.lexicalFormId,
    senseIndex: record.senseIndex,
    partOfSpeech: record.partOfSpeech.trim(),
    persianMeaning: record.persianMeaning.trim(),
    category: record.category,
    cefrLevel: record.cefrLevel,
    usageNoteFa:
      record.usageNoteFa === null ? null : record.usageNoteFa.trim(),
    archive: cloneArchiveMetadata(record.archive),
    createdAtIso: record.createdAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

export function isValidVocabularyOccurrence(
  value: unknown,
): value is VocabularyOccurrence {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.vocabularyItemId) ||
    !isNonEmptyString(value.transcriptId) ||
    !isNonEmptyString(value.transcriptSegmentId) ||
    !isNonEmptyString(value.contextSnippetEn)
  ) {
    return false;
  }
  if (
    !isNonNegativeInteger(value.startOffset) ||
    !isNonNegativeInteger(value.endOffset) ||
    value.endOffset < value.startOffset
  ) {
    return false;
  }
  if (
    value.contextTranslationFa !== null &&
    typeof value.contextTranslationFa !== 'string'
  ) {
    return false;
  }
  return isValidIsoTimestamp(value.createdAtIso);
}

export function toCleanVocabularyOccurrence(
  record: VocabularyOccurrence,
): VocabularyOccurrence {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    vocabularyItemId: record.vocabularyItemId,
    transcriptId: record.transcriptId,
    transcriptSegmentId: record.transcriptSegmentId,
    startOffset: record.startOffset,
    endOffset: record.endOffset,
    contextSnippetEn: record.contextSnippetEn.trim(),
    contextTranslationFa:
      record.contextTranslationFa === null
        ? null
        : record.contextTranslationFa.trim(),
    createdAtIso: record.createdAtIso,
  };
}

export function isValidDeck(value: unknown): value is Deck {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.title) ||
    typeof value.description !== 'string'
  ) {
    return false;
  }
  if (
    value.mediaSourceId !== null &&
    !isNonEmptyString(value.mediaSourceId)
  ) {
    return false;
  }
  return (
    isValidArchiveMetadata(value.archive) &&
    isValidIsoTimestamp(value.createdAtIso) &&
    isValidIsoTimestamp(value.updatedAtIso)
  );
}

export function toCleanDeck(record: Deck): Deck {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    title: record.title.trim(),
    description: record.description.trim(),
    mediaSourceId: record.mediaSourceId,
    archive: cloneArchiveMetadata(record.archive),
    createdAtIso: record.createdAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

export function isValidFlashcard(value: unknown): value is Flashcard {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.deckId) ||
    !isNonEmptyString(value.vocabularyItemId)
  ) {
    return false;
  }
  if (
    value.primaryOccurrenceId !== null &&
    !isNonEmptyString(value.primaryOccurrenceId)
  ) {
    return false;
  }
  return (
    isValidArchiveMetadata(value.archive) &&
    isValidIsoTimestamp(value.createdAtIso) &&
    isValidIsoTimestamp(value.updatedAtIso)
  );
}

export function toCleanFlashcard(record: Flashcard): Flashcard {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    deckId: record.deckId,
    vocabularyItemId: record.vocabularyItemId,
    primaryOccurrenceId: record.primaryOccurrenceId,
    archive: cloneArchiveMetadata(record.archive),
    createdAtIso: record.createdAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

function hasValidSchedulingStateCore(value: Record<string, unknown>): boolean {
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.flashcardId)
  ) {
    return false;
  }
  if (value.algorithm !== 'fsrs-6') {
    return false;
  }
  return (
    isValidFsrsSchedulingSnapshot(value.snapshot) &&
    isValidIsoTimestamp(value.updatedAtIso)
  );
}

/**
 * Legacy Schema v1/v2 validator used strictly by `v2 -> v3` cursor migration.
 * Allows missing (`undefined`) `schedulingEpoch` so pre-v3 records can be upgraded to 0,
 * while strictly rejecting `null` or any non-Safe-Integer / negative value if present.
 */
export function isValidLegacySchedulingState(value: unknown): boolean {
  if (!isPlainRecord(value) || !hasValidSchedulingStateCore(value)) {
    return false;
  }
  if (
    value.schedulingEpoch !== undefined &&
    !isValidSchedulingEpoch(value.schedulingEpoch)
  ) {
    return false;
  }
  return true;
}

/**
 * Strict Schema v3 operational validator for `SchedulingState`.
 * `schedulingEpoch` MUST be a non-negative Safe Integer (`undefined` / `null` rejected).
 */
export function isValidSchedulingState(
  value: unknown,
): value is SchedulingState {
  if (!isPlainRecord(value) || !hasValidSchedulingStateCore(value)) {
    return false;
  }
  return isValidSchedulingEpoch(value.schedulingEpoch);
}

export function toCleanSchedulingState(
  record: SchedulingState,
): SchedulingState {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    flashcardId: record.flashcardId,
    algorithm: 'fsrs-6',
    schedulingEpoch: record.schedulingEpoch,
    snapshot: cloneFsrsSchedulingSnapshot(record.snapshot),
    updatedAtIso: record.updatedAtIso,
  };
}

function hasValidReviewLogCore(value: Record<string, unknown>): boolean {
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.flashcardId)
  ) {
    return false;
  }
  if (
    typeof value.grade !== 'string' ||
    !VALID_REVIEW_GRADES.has(value.grade as ReviewGrade)
  ) {
    return false;
  }
  if (!isValidIsoTimestamp(value.reviewedAtIso)) {
    return false;
  }
  if (
    value.durationMs !== null &&
    !isFiniteNonNegativeNumber(value.durationMs)
  ) {
    return false;
  }
  return (
    isValidFsrsSchedulingSnapshot(value.beforeSnapshot) &&
    isValidFsrsSchedulingSnapshot(value.afterSnapshot)
  );
}

/**
 * Legacy Schema v1/v2 validator used strictly by `v2 -> v3` cursor migration.
 * Allows missing (`undefined`) `schedulingEpoch` so pre-v3 records can be upgraded to 0,
 * while strictly rejecting `null` or any non-Safe-Integer / negative value if present.
 */
export function isValidLegacyReviewLog(value: unknown): boolean {
  if (!isPlainRecord(value) || !hasValidReviewLogCore(value)) {
    return false;
  }
  if (
    value.schedulingEpoch !== undefined &&
    !isValidSchedulingEpoch(value.schedulingEpoch)
  ) {
    return false;
  }
  return true;
}

/**
 * Strict Schema v3 operational validator for `ReviewLog`.
 * `schedulingEpoch` MUST be a non-negative Safe Integer (`undefined` / `null` rejected).
 */
export function isValidReviewLog(value: unknown): value is ReviewLog {
  if (!isPlainRecord(value) || !hasValidReviewLogCore(value)) {
    return false;
  }
  return isValidSchedulingEpoch(value.schedulingEpoch);
}

export function isValidSchedulingResetEventRecord(
  value: unknown,
): value is SchedulingResetEvent {
  if (!isPlainRecord(value)) {
    return false;
  }
  return validateSchedulingResetEvent(
    value as unknown as SchedulingResetEvent,
  ).valid;
}

export function toCleanSchedulingResetEvent(
  record: SchedulingResetEvent,
): SchedulingResetEvent {
  return Object.freeze({
    id: record.id,
    workspaceId: record.workspaceId,
    flashcardId: record.flashcardId,
    previousEpoch: record.previousEpoch,
    newEpoch: record.newEpoch,
    reason: record.reason,
    diagnosticCode: record.diagnosticCode,
    occurredAtIso: record.occurredAtIso,
    previousSchedulingUpdatedAtIso: record.previousSchedulingUpdatedAtIso,
    previousSnapshotStatus: record.previousSnapshotStatus,
    previousSnapshot:
      record.previousSnapshot === null
        ? null
        : cloneFsrsSchedulingSnapshot(record.previousSnapshot),
    resetSnapshot: cloneFsrsSchedulingSnapshot(record.resetSnapshot),
  });
}

export function sortSchedulingResetEvents(
  events: readonly SchedulingResetEvent[],
): SchedulingResetEvent[] {
  return [...events].sort((a, b) => {
    if (a.flashcardId !== b.flashcardId) {
      return a.flashcardId < b.flashcardId ? -1 : 1;
    }
    if (a.newEpoch !== b.newEpoch) {
      return a.newEpoch - b.newEpoch;
    }
    const timeDiff = Date.parse(a.occurredAtIso) - Date.parse(b.occurredAtIso);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function toCleanReviewLog(record: ReviewLog): ReviewLog {
  return Object.freeze({
    id: record.id,
    workspaceId: record.workspaceId,
    flashcardId: record.flashcardId,
    schedulingEpoch: record.schedulingEpoch,
    grade: record.grade,
    reviewedAtIso: record.reviewedAtIso,
    durationMs: record.durationMs,
    beforeSnapshot: cloneFsrsSchedulingSnapshot(record.beforeSnapshot),
    afterSnapshot: cloneFsrsSchedulingSnapshot(record.afterSnapshot),
  });
}

export function sortByCreatedAtThenId<
  T extends {readonly createdAtIso: string; readonly id: string},
>(records: readonly T[]): T[] {
  return [...records].sort((a, b) => {
    const timeDiff = Date.parse(a.createdAtIso) - Date.parse(b.createdAtIso);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    const isoCmp = a.createdAtIso.localeCompare(b.createdAtIso);
    return isoCmp !== 0 ? isoCmp : a.id.localeCompare(b.id);
  });
}

export function sortReviewLogsChronologically(
  logs: readonly ReviewLog[],
): ReviewLog[] {
  return [...logs].sort((a, b) => {
    const timeDiff = Date.parse(a.reviewedAtIso) - Date.parse(b.reviewedAtIso);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    const isoCmp = a.reviewedAtIso.localeCompare(b.reviewedAtIso);
    return isoCmp !== 0 ? isoCmp : a.id.localeCompare(b.id);
  });
}
