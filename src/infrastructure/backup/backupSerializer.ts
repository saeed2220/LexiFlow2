import {
  backupCountsSchema,
  backupCountsV2Schema,
  backupCountsV3Schema,
  backupDeckSchema,
  backupFlashcardSchema,
  backupLegacyBaselineV2Schema,
  backupLexicalFormSchema,
  backupMediaSourceSchema,
  backupReviewLogSchema,
  backupReviewLogV3Schema,
  backupSchedulingResetEventSchema,
  backupSchedulingStateSchema,
  backupSchedulingStateV3Schema,
  backupTranscriptSchema,
  backupTranscriptSegmentSchema,
  backupUserProfileSchema,
  backupVocabularyItemSchema,
  backupVocabularyOccurrenceSchema,
  backupWorkspacePreferencesSchema,
  backupWorkspaceSchema,
  createZeroBackupCountsV3,
  LEXIFLOW_BACKUP_APP_ID,
  LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
  LEXIFLOW_BACKUP_FORMAT_ID,
  LEXIFLOW_BACKUP_FORMAT_VERSION,
  LEXIFLOW_BACKUP_FORMAT_VERSION_V2,
  LEXIFLOW_BACKUP_FORMAT_VERSION_V3,
  LEXIFLOW_BACKUP_MAX_JSON_BYTES,
  LEXIFLOW_BACKUP_MAX_TOTAL_RECORDS,
  LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION,
  LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V2,
  LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3,
  type BackupDataPayload,
  type BackupDataPayloadV2,
  type BackupDataPayloadV3,
  type BackupDocumentV1,
  type BackupDocumentV2,
  type BackupDocumentV3,
  type BackupEntityCounts,
  type BackupEntityCountsV2,
  type BackupEntityCountsV3,
  type BackupLegacyBaselineV2,
  type BackupValidationError,
} from '../../application';
import {
  isFlashcardActive,
  isTranscriptActive,
  normalizeLexicalForm,
  replayFsrs6LearningStep,
  validateResetEventChain,
  validateSegmentBackedOccurrenceSpan,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type MediaSource,
  type ReviewLog,
  type SchedulingResetEvent,
  type SchedulingState,
  type Transcript,
  type TranscriptSegment,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
  type WorkspacePreferences,
} from '../../domain';
import {
  toCleanMediaSource,
  toCleanTranscript,
  toCleanTranscriptSegment,
} from '../repositories/mediaRecordValidators';
import {
  cloneFsrsSchedulingSnapshot,
  sortSchedulingResetEvents,
  toCleanDeck,
  toCleanFlashcard,
  toCleanLexicalForm,
  toCleanReviewLog,
  toCleanSchedulingResetEvent,
  toCleanSchedulingState,
  toCleanVocabularyItem,
  toCleanVocabularyOccurrence,
} from '../repositories/studyRecordValidators';
import {
  isValidIsoTimestamp,
  LOCAL_SESSION_META_KEY,
} from '../repositories/workspaceRecordValidators';

const ALLOWED_V3_ROOT_KEYS: ReadonlySet<string> = new Set([
  'formatId',
  'formatVersion',
  'applicationId',
  'schemaVersion',
  'exportedAtIso',
  'integrity',
  'legacyBaseline',
  'data',
]);

const ALLOWED_V3_INTEGRITY_KEYS: ReadonlySet<string> = new Set([
  'counts',
  'checksumAlgorithm',
  'payloadChecksum',
]);

const ALLOWED_V3_DATA_KEYS: ReadonlySet<string> = new Set([
  'workspaces',
  'userProfiles',
  'workspacePreferences',
  'lexicalForms',
  'vocabularyItems',
  'vocabularyOccurrences',
  'decks',
  'flashcards',
  'schedulingStates',
  'reviewLogs',
  'schedulingResetEvents',
  'mediaSources',
  'transcripts',
  'transcriptSegments',
]);

export interface ParseBackupValidationOptions {
  readonly maxJsonBytes?: number;
  readonly maxTotalRecords?: number;
}

function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

const FORBIDDEN_TOP_OR_DATA_KEYS: ReadonlySet<string> = new Set([
  'session',
  'sessionPointer',
  'sessionMeta',
  'localSession',
  'appMeta',
  'credentials',
  'tokens',
  'accessToken',
  'refreshToken',
  'apiKey',
  'secret',
  'secrets',
  'password',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      out[key] = canonicalizeValue(record[key]);
    }
    return out;
  }
  return value;
}

/**
 * Non-cryptographic FNV-1a 32-bit checksum for accidental-corruption detection
 * (e.g. file truncation or bit flips). Does NOT provide tamper resistance or
 * cryptographic authenticity.
 */
export function computePayloadChecksum(
  data: BackupDataPayload | BackupDataPayloadV2 | BackupDataPayloadV3,
): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(data));
  let hash = 0x811c9dc5;

  for (let i = 0; i < canonicalJson.length; i += 1) {
    hash ^= canonicalJson.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function computeBackupCounts(
  data: BackupDataPayload,
): BackupEntityCounts {
  const workspaces = data.workspaces.length;
  const userProfiles = data.userProfiles.length;
  const workspacePreferences = data.workspacePreferences.length;
  const lexicalForms = data.lexicalForms.length;
  const vocabularyItems = data.vocabularyItems.length;
  const vocabularyOccurrences = data.vocabularyOccurrences.length;
  const decks = data.decks.length;
  const flashcards = data.flashcards.length;
  const schedulingStates = data.schedulingStates.length;
  const reviewLogs = data.reviewLogs.length;

  return {
    workspaces,
    userProfiles,
    workspacePreferences,
    lexicalForms,
    vocabularyItems,
    vocabularyOccurrences,
    decks,
    flashcards,
    schedulingStates,
    reviewLogs,
    totalRecords:
      workspaces +
      userProfiles +
      workspacePreferences +
      lexicalForms +
      vocabularyItems +
      vocabularyOccurrences +
      decks +
      flashcards +
      schedulingStates +
      reviewLogs,
  };
}

export function computeBackupCountsV2(
  data: BackupDataPayloadV2,
): BackupEntityCountsV2 {
  const base = computeBackupCounts(data);
  const mediaSources = data.mediaSources.length;
  const transcripts = data.transcripts.length;
  const transcriptSegments = data.transcriptSegments.length;

  return {
    ...base,
    mediaSources,
    transcripts,
    transcriptSegments,
    totalRecords:
      base.totalRecords + mediaSources + transcripts + transcriptSegments,
  };
}

export function computeBackupCountsV3(
  data: BackupDataPayloadV3,
): BackupEntityCountsV3 {
  const baseV2 = computeBackupCountsV2(data);
  const schedulingResetEvents = data.schedulingResetEvents.length;

  return {
    ...baseV2,
    schedulingResetEvents,
    totalRecords: baseV2.totalRecords + schedulingResetEvents,
  };
}

function toLegacyWireSchedulingState(
  record: SchedulingState | Omit<SchedulingState, 'schedulingEpoch'>,
): SchedulingState {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    flashcardId: record.flashcardId,
    algorithm: 'fsrs-6',
    snapshot: cloneFsrsSchedulingSnapshot(record.snapshot),
    updatedAtIso: record.updatedAtIso,
  } as unknown as SchedulingState;
}

function toLegacyWireReviewLog(
  record: ReviewLog | Omit<ReviewLog, 'schedulingEpoch'>,
): ReviewLog {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    flashcardId: record.flashcardId,
    grade: record.grade,
    reviewedAtIso: record.reviewedAtIso,
    durationMs: record.durationMs,
    beforeSnapshot: cloneFsrsSchedulingSnapshot(record.beforeSnapshot),
    afterSnapshot: cloneFsrsSchedulingSnapshot(record.afterSnapshot),
  } as unknown as ReviewLog;
}

function toLegacyWireDataV1(data: BackupDataPayload): BackupDataPayload {
  return {
    workspaces: data.workspaces,
    userProfiles: data.userProfiles,
    workspacePreferences: data.workspacePreferences,
    lexicalForms: data.lexicalForms,
    vocabularyItems: data.vocabularyItems,
    vocabularyOccurrences: data.vocabularyOccurrences,
    decks: data.decks,
    flashcards: data.flashcards,
    schedulingStates: data.schedulingStates.map(toLegacyWireSchedulingState),
    reviewLogs: data.reviewLogs.map(toLegacyWireReviewLog),
  };
}

function toLegacyWireDataV2(data: BackupDataPayloadV2): BackupDataPayloadV2 {
  return {
    ...toLegacyWireDataV1(data),
    mediaSources: data.mediaSources,
    transcripts: data.transcripts,
    transcriptSegments: data.transcriptSegments,
  };
}

export function buildBackupDocumentV1(
  data: BackupDataPayload,
  exportedAtIso: string,
): BackupDocumentV1 {
  const v1Data = toLegacyWireDataV1(data);
  const counts = computeBackupCounts(v1Data);
  const payloadChecksum = computePayloadChecksum(v1Data);

  return {
    formatId: LEXIFLOW_BACKUP_FORMAT_ID,
    formatVersion: LEXIFLOW_BACKUP_FORMAT_VERSION,
    applicationId: LEXIFLOW_BACKUP_APP_ID,
    schemaVersion: LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION,
    exportedAtIso,
    integrity: {
      counts,
      checksumAlgorithm: LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
      payloadChecksum,
    },
    data: v1Data,
  };
}

export function buildBackupDocumentV2(
  data: BackupDataPayloadV2,
  exportedAtIso: string,
  legacyBaseline: BackupLegacyBaselineV2 = {occurrenceIds: []},
): BackupDocumentV2 {
  const v2Data = toLegacyWireDataV2(data);
  const counts = computeBackupCountsV2(v2Data);
  const payloadChecksum = computePayloadChecksum(v2Data);
  const normalizedOccurrenceIds = Array.from(
    new Set(legacyBaseline.occurrenceIds.map((id) => id.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  return {
    formatId: LEXIFLOW_BACKUP_FORMAT_ID,
    formatVersion: LEXIFLOW_BACKUP_FORMAT_VERSION_V2,
    applicationId: LEXIFLOW_BACKUP_APP_ID,
    schemaVersion: LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V2,
    exportedAtIso,
    integrity: {
      counts,
      checksumAlgorithm: LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
      payloadChecksum,
    },
    legacyBaseline: {
      occurrenceIds: normalizedOccurrenceIds,
    },
    data: v2Data,
  };
}

export function buildBackupDocumentV3(
  data: BackupDataPayloadV3,
  exportedAtIso: string,
  legacyBaseline: BackupLegacyBaselineV2 = {occurrenceIds: []},
): BackupDocumentV3 {
  const v3Data: BackupDataPayloadV3 = {
    workspaces: data.workspaces,
    userProfiles: data.userProfiles,
    workspacePreferences: data.workspacePreferences,
    lexicalForms: data.lexicalForms,
    vocabularyItems: data.vocabularyItems,
    vocabularyOccurrences: data.vocabularyOccurrences,
    decks: data.decks,
    flashcards: data.flashcards,
    schedulingStates: data.schedulingStates,
    reviewLogs: data.reviewLogs,
    schedulingResetEvents: data.schedulingResetEvents,
    mediaSources: data.mediaSources,
    transcripts: data.transcripts,
    transcriptSegments: data.transcriptSegments,
  };
  const counts = computeBackupCountsV3(v3Data);
  const payloadChecksum = computePayloadChecksum(v3Data);
  const normalizedOccurrenceIds = Array.from(
    new Set(legacyBaseline.occurrenceIds.map((id) => id.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  return {
    formatId: LEXIFLOW_BACKUP_FORMAT_ID,
    formatVersion: LEXIFLOW_BACKUP_FORMAT_VERSION_V3,
    applicationId: LEXIFLOW_BACKUP_APP_ID,
    schemaVersion: LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3,
    exportedAtIso,
    integrity: {
      counts,
      checksumAlgorithm: LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
      payloadChecksum,
    },
    legacyBaseline: {
      occurrenceIds: normalizedOccurrenceIds,
    },
    data: v3Data,
  };
}

export interface ParsedBackupValidationResult {
  readonly isValid: boolean;
  readonly formatVersion: number | null;
  readonly schemaVersion: number | null;
  readonly exportedAtIso: string | null;
  readonly sourceCounts: BackupEntityCountsV3;
  readonly rejectedCounts: BackupEntityCountsV3;
  readonly data: BackupDataPayloadV3 | null;
  readonly legacyBaseline: BackupLegacyBaselineV2 | null;
  readonly errors: readonly BackupValidationError[];
}

export function deepRecordsEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => deepRecordsEqual(item, b[index]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const recA = a as Record<string, unknown>;
    const recB = b as Record<string, unknown>;
    const keysA = Object.keys(recA);
    const keysB = Object.keys(recB);
    if (keysA.length !== keysB.length) {
      return false;
    }
    return keysA.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(recB, key) &&
        deepRecordsEqual(recA[key], recB[key]),
    );
  }
  return false;
}

export function parseAndValidateBackupJson(
  rawJson: string,
  options: ParseBackupValidationOptions = {},
): ParsedBackupValidationResult {
  const errors: BackupValidationError[] = [];
  const zeroCounts = createZeroBackupCountsV3();
  const maxJsonBytes = options.maxJsonBytes ?? LEXIFLOW_BACKUP_MAX_JSON_BYTES;
  const maxTotalRecords =
    options.maxTotalRecords ?? LEXIFLOW_BACKUP_MAX_TOTAL_RECORDS;

  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return {
      isValid: false,
      formatVersion: null,
      schemaVersion: null,
      exportedAtIso: null,
      sourceCounts: zeroCounts,
      rejectedCounts: zeroCounts,
      data: null,
      legacyBaseline: null,
      errors: [
        {
          code: 'MALFORMED_JSON',
          message: 'Backup content must be a non-empty JSON string.',
        },
      ],
    };
  }

  const byteLength = getUtf8ByteLength(rawJson);
  if (byteLength > maxJsonBytes) {
    return {
      isValid: false,
      formatVersion: null,
      schemaVersion: null,
      exportedAtIso: null,
      sourceCounts: zeroCounts,
      rejectedCounts: zeroCounts,
      data: null,
      legacyBaseline: null,
      errors: [
        {
          code: 'BACKUP_SIZE_LIMIT_EXCEEDED',
          message: `Backup size (${byteLength} bytes) exceeds maximum allowed limit (${maxJsonBytes} bytes).`,
        },
      ],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      isValid: false,
      formatVersion: null,
      schemaVersion: null,
      exportedAtIso: null,
      sourceCounts: zeroCounts,
      rejectedCounts: zeroCounts,
      data: null,
      legacyBaseline: null,
      errors: [
        {
          code: 'MALFORMED_JSON',
          message: 'Backup file is not valid JSON.',
        },
      ],
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      isValid: false,
      formatVersion: null,
      schemaVersion: null,
      exportedAtIso: null,
      sourceCounts: zeroCounts,
      rejectedCounts: zeroCounts,
      data: null,
      legacyBaseline: null,
      errors: [
        {
          code: 'INVALID_METADATA',
          message: 'Backup root value must be a JSON object.',
        },
      ],
    };
  }

  for (const key of Object.keys(parsed)) {
    if (FORBIDDEN_TOP_OR_DATA_KEYS.has(key)) {
      errors.push({
        code:
          key.includes('session') || key === 'appMeta'
            ? 'FORBIDDEN_SESSION_POINTER'
            : 'FORBIDDEN_SECRET_MATERIAL',
        path: key,
        message: `Backup root contains forbidden key "${key}".`,
      });
    }
  }

  const formatVersion =
    typeof parsed.formatVersion === 'number' ? parsed.formatVersion : null;
  const schemaVersion =
    typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : null;
  const exportedAtIso =
    typeof parsed.exportedAtIso === 'string' &&
    isValidIsoTimestamp(parsed.exportedAtIso)
      ? parsed.exportedAtIso
      : null;

  if (parsed.formatId !== LEXIFLOW_BACKUP_FORMAT_ID) {
    errors.push({
      code: 'UNSUPPORTED_FORMAT',
      path: 'formatId',
      message: `Unsupported backup formatId: ${String(parsed.formatId)}.`,
    });
  }

  const isV1 = formatVersion === LEXIFLOW_BACKUP_FORMAT_VERSION;
  const isV2 = formatVersion === LEXIFLOW_BACKUP_FORMAT_VERSION_V2;
  const isV3 = formatVersion === LEXIFLOW_BACKUP_FORMAT_VERSION_V3;

  if (!isV1 && !isV2 && !isV3) {
    errors.push({
      code: 'UNSUPPORTED_FORMAT_VERSION',
      path: 'formatVersion',
      message: `Unsupported backup formatVersion: ${String(parsed.formatVersion)}.`,
    });
  }

  if (parsed.applicationId !== LEXIFLOW_BACKUP_APP_ID) {
    errors.push({
      code: 'UNSUPPORTED_APPLICATION',
      path: 'applicationId',
      message: `Unsupported backup applicationId: ${String(parsed.applicationId)}.`,
    });
  }

  if (isV1) {
    if (schemaVersion !== LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION) {
      errors.push({
        code: 'UNSUPPORTED_SCHEMA_VERSION',
        path: 'schemaVersion',
        message: `Backup formatVersion 1 requires schemaVersion 1 (received ${String(parsed.schemaVersion)}).`,
      });
    }
  } else if (isV2) {
    if (schemaVersion !== LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V2) {
      errors.push({
        code: 'UNSUPPORTED_SCHEMA_VERSION',
        path: 'schemaVersion',
        message: `Backup formatVersion 2 requires schemaVersion 2 (received ${String(parsed.schemaVersion)}).`,
      });
    }
  } else if (isV3) {
    if (schemaVersion !== LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3) {
      errors.push({
        code: 'UNSUPPORTED_SCHEMA_VERSION',
        path: 'schemaVersion',
        message: `Backup formatVersion 3 requires schemaVersion 3 (received ${String(parsed.schemaVersion)}).`,
      });
    }
  } else if (
    schemaVersion !== LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION &&
    schemaVersion !== LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V2 &&
    schemaVersion !== LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3
  ) {
    errors.push({
      code: 'UNSUPPORTED_SCHEMA_VERSION',
      path: 'schemaVersion',
      message: `Unsupported source schemaVersion: ${String(parsed.schemaVersion)}.`,
    });
  }

  if (isV3) {
    for (const rootKey of Object.keys(parsed)) {
      if (
        !FORBIDDEN_TOP_OR_DATA_KEYS.has(rootKey) &&
        !ALLOWED_V3_ROOT_KEYS.has(rootKey)
      ) {
        errors.push({
          code: 'INVALID_METADATA',
          path: rootKey,
          message: `Backup V3 root contains unexpected key "${rootKey}".`,
        });
      }
    }
  }

  if (exportedAtIso === null) {
    errors.push({
      code: 'INVALID_METADATA',
      path: 'exportedAtIso',
      message: 'exportedAtIso must be a valid ISO 8601 timestamp.',
    });
  }

  if (!isPlainRecord(parsed.integrity)) {
    errors.push({
      code: 'INVALID_METADATA',
      path: 'integrity',
      message: 'integrity metadata object is required.',
    });
  } else if (isV3) {
    for (const integrityKey of Object.keys(parsed.integrity)) {
      if (!ALLOWED_V3_INTEGRITY_KEYS.has(integrityKey)) {
        errors.push({
          code: 'INVALID_METADATA',
          path: `integrity.${integrityKey}`,
          message: `Backup V3 integrity contains unexpected key "${integrityKey}".`,
        });
      }
    }
  }

  let parsedLegacyBaseline: BackupLegacyBaselineV2 = {occurrenceIds: []};
  if (isV1 && parsed.legacyBaseline !== undefined) {
    errors.push({
      code: 'INVALID_METADATA',
      path: 'legacyBaseline',
      message: 'Backup formatVersion 1 cannot contain legacyBaseline metadata.',
    });
  } else if (isV3 && parsed.legacyBaseline === undefined) {
    errors.push({
      code: 'INVALID_METADATA',
      path: 'legacyBaseline',
      message: 'Backup formatVersion 3 requires legacyBaseline metadata.',
    });
  } else if ((isV2 || isV3) && parsed.legacyBaseline !== undefined) {
    const parsedBaselineResult = backupLegacyBaselineV2Schema.safeParse(
      parsed.legacyBaseline,
    );
    if (!parsedBaselineResult.success) {
      errors.push({
        code: 'INVALID_METADATA',
        path: 'legacyBaseline',
        message:
          parsedBaselineResult.error.issues[0]?.message ??
          'legacyBaseline metadata is invalid.',
      });
    } else {
      const seenBaselineIds = new Set<string>();
      for (const occId of parsedBaselineResult.data.occurrenceIds) {
        if (seenBaselineIds.has(occId)) {
          errors.push({
            code: 'DUPLICATE_ID',
            entityType: 'vocabularyOccurrence',
            recordId: occId,
            path: 'legacyBaseline.occurrenceIds',
            message: `Duplicate occurrence id "${occId}" inside legacyBaseline.`,
          });
        } else {
          seenBaselineIds.add(occId);
        }
      }
      parsedLegacyBaseline = {
        occurrenceIds: [...seenBaselineIds].sort((a, b) => a.localeCompare(b)),
      };
    }
  }

  if (!isPlainRecord(parsed.data)) {
    errors.push({
      code: 'INVALID_METADATA',
      path: 'data',
      message: 'Backup data payload object is required.',
    });
    return {
      isValid: false,
      formatVersion,
      schemaVersion,
      exportedAtIso,
      sourceCounts: zeroCounts,
      rejectedCounts: zeroCounts,
      data: null,
      legacyBaseline: null,
      errors,
    };
  }

  const rawData = parsed.data;
  for (const key of Object.keys(rawData)) {
    if (FORBIDDEN_TOP_OR_DATA_KEYS.has(key)) {
      errors.push({
        code:
          key.includes('session') || key === 'appMeta'
            ? 'FORBIDDEN_SESSION_POINTER'
            : 'FORBIDDEN_SECRET_MATERIAL',
        path: `data.${key}`,
        message: `Backup data payload contains forbidden key "${key}".`,
      });
    } else if (isV3 && !ALLOWED_V3_DATA_KEYS.has(key)) {
      errors.push({
        code: 'INVALID_METADATA',
        path: `data.${key}`,
        message: `Backup V3 data payload contains unexpected key "${key}".`,
      });
    }
  }

  const requiredV1Collections = [
    'workspaces',
    'userProfiles',
    'workspacePreferences',
    'lexicalForms',
    'vocabularyItems',
    'vocabularyOccurrences',
    'decks',
    'flashcards',
    'schedulingStates',
    'reviewLogs',
  ] as const;

  const v2ExtraCollections = [
    'mediaSources',
    'transcripts',
    'transcriptSegments',
  ] as const;

  const v3ExtraCollections = ['schedulingResetEvents'] as const;

  const hasMediaCollections = isV2 || isV3;
  const requiredCollections = isV3
    ? [...requiredV1Collections, ...v2ExtraCollections, ...v3ExtraCollections]
    : isV2
      ? [...requiredV1Collections, ...v2ExtraCollections]
      : [...requiredV1Collections];

  for (const collectionKey of requiredCollections) {
    if (!Array.isArray(rawData[collectionKey])) {
      errors.push({
        code: 'INVALID_METADATA',
        path: `data.${collectionKey}`,
        message: `Backup collection data.${collectionKey} must be an array.`,
      });
    }
  }

  if (
    requiredCollections.some((collectionKey) => !Array.isArray(rawData[collectionKey]))
  ) {
    return {
      isValid: false,
      formatVersion,
      schemaVersion,
      exportedAtIso,
      sourceCounts: zeroCounts,
      rejectedCounts: zeroCounts,
      data: null,
      legacyBaseline: null,
      errors,
    };
  }

  const rawWorkspaces = rawData.workspaces as unknown[];
  const rawProfiles = rawData.userProfiles as unknown[];
  const rawPreferences = rawData.workspacePreferences as unknown[];
  const rawLexicalForms = rawData.lexicalForms as unknown[];
  const rawVocabItems = rawData.vocabularyItems as unknown[];
  const rawOccurrences = rawData.vocabularyOccurrences as unknown[];
  const rawDecks = rawData.decks as unknown[];
  const rawFlashcards = rawData.flashcards as unknown[];
  const rawSchedulingStates = rawData.schedulingStates as unknown[];
  const rawReviewLogs = rawData.reviewLogs as unknown[];
  const rawSchedulingResetEvents = isV3
    ? (rawData.schedulingResetEvents as unknown[])
    : [];
  const rawMediaSources = hasMediaCollections
    ? (rawData.mediaSources as unknown[])
    : [];
  const rawTranscripts = hasMediaCollections
    ? (rawData.transcripts as unknown[])
    : [];
  const rawTranscriptSegments = hasMediaCollections
    ? (rawData.transcriptSegments as unknown[])
    : [];

  const sourceCountsV1: BackupEntityCounts = {
    workspaces: rawWorkspaces.length,
    userProfiles: rawProfiles.length,
    workspacePreferences: rawPreferences.length,
    lexicalForms: rawLexicalForms.length,
    vocabularyItems: rawVocabItems.length,
    vocabularyOccurrences: rawOccurrences.length,
    decks: rawDecks.length,
    flashcards: rawFlashcards.length,
    schedulingStates: rawSchedulingStates.length,
    reviewLogs: rawReviewLogs.length,
    totalRecords:
      rawWorkspaces.length +
      rawProfiles.length +
      rawPreferences.length +
      rawLexicalForms.length +
      rawVocabItems.length +
      rawOccurrences.length +
      rawDecks.length +
      rawFlashcards.length +
      rawSchedulingStates.length +
      rawReviewLogs.length,
  };

  const sourceCountsV2: BackupEntityCountsV2 = {
    ...sourceCountsV1,
    mediaSources: rawMediaSources.length,
    transcripts: rawTranscripts.length,
    transcriptSegments: rawTranscriptSegments.length,
    totalRecords:
      sourceCountsV1.totalRecords +
      rawMediaSources.length +
      rawTranscripts.length +
      rawTranscriptSegments.length,
  };

  const sourceCounts: BackupEntityCountsV3 = {
    ...sourceCountsV2,
    schedulingResetEvents: rawSchedulingResetEvents.length,
    totalRecords: sourceCountsV2.totalRecords + rawSchedulingResetEvents.length,
  };

  if (sourceCounts.totalRecords > maxTotalRecords) {
    errors.push({
      code: 'BACKUP_SIZE_LIMIT_EXCEEDED',
      message: `Backup record count (${sourceCounts.totalRecords}) exceeds maximum allowed limit (${maxTotalRecords}).`,
    });
    return {
      isValid: false,
      formatVersion,
      schemaVersion,
      exportedAtIso,
      sourceCounts,
      rejectedCounts: zeroCounts,
      data: null,
      legacyBaseline: null,
      errors,
    };
  }

  let rejWorkspaces = 0;
  let rejProfiles = 0;
  let rejPreferences = 0;
  let rejLexical = 0;
  let rejVocab = 0;
  let rejOccurrences = 0;
  let rejDecks = 0;
  let rejFlashcards = 0;
  let rejScheduling = 0;
  let rejReviewLogs = 0;
  let rejSchedulingResetEvents = 0;
  let rejMediaSources = 0;
  let rejTranscripts = 0;
  let rejTranscriptSegments = 0;

  const cleanWorkspaces: Workspace[] = [];
  const cleanProfiles: UserProfile[] = [];
  const cleanPreferences: WorkspacePreferences[] = [];
  const cleanLexicalForms: LexicalForm[] = [];
  const cleanVocabItems: VocabularyItem[] = [];
  const cleanOccurrences: VocabularyOccurrence[] = [];
  const cleanDecks: Deck[] = [];
  const cleanFlashcards: Flashcard[] = [];
  const cleanSchedulingStates: SchedulingState[] = [];
  const cleanReviewLogs: ReviewLog[] = [];
  const cleanSchedulingResetEvents: SchedulingResetEvent[] = [];
  const cleanMediaSources: MediaSource[] = [];
  const cleanTranscripts: Transcript[] = [];
  const cleanTranscriptSegments: TranscriptSegment[] = [];

  for (let i = 0; i < rawWorkspaces.length; i += 1) {
    const item = rawWorkspaces[i];
    if (
      isPlainRecord(item) &&
      (item.ownershipMode === 'account-cloud' || item.ownerUserId !== null)
    ) {
      rejWorkspaces += 1;
      errors.push({
        code: 'FORBIDDEN_OWNERSHIP',
        entityType: 'workspace',
        recordId: typeof item.id === 'string' ? item.id : undefined,
        path: `data.workspaces[${i}]`,
        message:
          'Backup cannot import account-cloud workspaces or non-null ownerUserId records.',
      });
      continue;
    }
    const parsedItem = backupWorkspaceSchema.safeParse(item);
    if (!parsedItem.success) {
      rejWorkspaces += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'workspace',
        recordId:
          isPlainRecord(item) && typeof item.id === 'string'
            ? item.id
            : undefined,
        path: `data.workspaces[${i}]`,
        message:
          parsedItem.error.issues[0]?.message ?? 'Invalid workspace record.',
      });
      continue;
    }
    cleanWorkspaces.push({
      ...parsedItem.data,
      name: parsedItem.data.name.trim(),
    });
  }

  for (let i = 0; i < rawProfiles.length; i += 1) {
    const item = rawProfiles[i];
    if (
      isPlainRecord(item) &&
      (item.mode === 'authenticated' || item.email !== null)
    ) {
      rejProfiles += 1;
      errors.push({
        code: 'FORBIDDEN_OWNERSHIP',
        entityType: 'userProfile',
        recordId: typeof item.id === 'string' ? item.id : undefined,
        path: `data.userProfiles[${i}]`,
        message:
          'Backup cannot import authenticated profiles or email-bearing accounts.',
      });
      continue;
    }
    const parsedItem = backupUserProfileSchema.safeParse(item);
    if (!parsedItem.success) {
      rejProfiles += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'userProfile',
        recordId:
          isPlainRecord(item) && typeof item.id === 'string'
            ? item.id
            : undefined,
        path: `data.userProfiles[${i}]`,
        message:
          parsedItem.error.issues[0]?.message ?? 'Invalid userProfile record.',
      });
      continue;
    }
    cleanProfiles.push({
      ...parsedItem.data,
      displayName: parsedItem.data.displayName.trim(),
    });
  }

  for (let i = 0; i < rawPreferences.length; i += 1) {
    const item = rawPreferences[i];
    if (
      isPlainRecord(item) &&
      typeof item.workspaceId === 'string' &&
      (item.workspaceId === LOCAL_SESSION_META_KEY ||
        item.workspaceId.startsWith('session:'))
    ) {
      rejPreferences += 1;
      errors.push({
        code: 'FORBIDDEN_SESSION_POINTER',
        entityType: 'workspacePreferences',
        recordId: item.workspaceId,
        path: `data.workspacePreferences[${i}]`,
        message:
          'Session pointer metadata is forbidden inside backup preferences.',
      });
      continue;
    }
    const parsedItem = backupWorkspacePreferencesSchema.safeParse(item);
    if (!parsedItem.success) {
      rejPreferences += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'workspacePreferences',
        recordId:
          isPlainRecord(item) && typeof item.workspaceId === 'string'
            ? item.workspaceId
            : undefined,
        path: `data.workspacePreferences[${i}]`,
        message:
          parsedItem.error.issues[0]?.message ??
          'Invalid workspacePreferences record.',
      });
      continue;
    }
    cleanPreferences.push(parsedItem.data);
  }

  for (let i = 0; i < rawLexicalForms.length; i += 1) {
    const item = rawLexicalForms[i];
    const parsedItem = backupLexicalFormSchema.safeParse(item);
    if (!parsedItem.success) {
      rejLexical += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'lexicalForm',
        recordId:
          isPlainRecord(item) && typeof item.id === 'string'
            ? item.id
            : undefined,
        path: `data.lexicalForms[${i}]`,
        message:
          parsedItem.error.issues[0]?.message ?? 'Invalid lexicalForm record.',
      });
      continue;
    }
    const expectedNorm = normalizeLexicalForm(
      parsedItem.data.writtenForm,
      parsedItem.data.language,
    );
    if (expectedNorm !== parsedItem.data.normalizedForm) {
      rejLexical += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'lexicalForm',
        recordId: parsedItem.data.id,
        path: `data.lexicalForms[${i}].normalizedForm`,
        message: `normalizedForm "${parsedItem.data.normalizedForm}" does not match Domain normalization "${expectedNorm}".`,
      });
      continue;
    }
    cleanLexicalForms.push(toCleanLexicalForm(parsedItem.data));
  }

  for (let i = 0; i < rawVocabItems.length; i += 1) {
    const item = rawVocabItems[i];
    const parsedItem = backupVocabularyItemSchema.safeParse(item);
    if (!parsedItem.success) {
      rejVocab += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'vocabularyItem',
        recordId:
          isPlainRecord(item) && typeof item.id === 'string'
            ? item.id
            : undefined,
        path: `data.vocabularyItems[${i}]`,
        message:
          parsedItem.error.issues[0]?.message ??
          'Invalid vocabularyItem record.',
      });
      continue;
    }
    cleanVocabItems.push(toCleanVocabularyItem(parsedItem.data));
  }

  for (let i = 0; i < rawOccurrences.length; i += 1) {
    const item = rawOccurrences[i];
    const parsedItem = backupVocabularyOccurrenceSchema.safeParse(item);
    if (!parsedItem.success) {
      rejOccurrences += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'vocabularyOccurrence',
        recordId:
          isPlainRecord(item) && typeof item.id === 'string'
            ? item.id
            : undefined,
        path: `data.vocabularyOccurrences[${i}]`,
        message:
          parsedItem.error.issues[0]?.message ??
          'Invalid vocabularyOccurrence record.',
      });
      continue;
    }
    cleanOccurrences.push(toCleanVocabularyOccurrence(parsedItem.data));
  }

  for (let i = 0; i < rawDecks.length; i += 1) {
    const item = rawDecks[i];
    const parsedItem = backupDeckSchema.safeParse(item);
    if (!parsedItem.success) {
      rejDecks += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'deck',
        recordId:
          isPlainRecord(item) && typeof item.id === 'string'
            ? item.id
            : undefined,
        path: `data.decks[${i}]`,
        message: parsedItem.error.issues[0]?.message ?? 'Invalid deck record.',
      });
      continue;
    }
    cleanDecks.push(toCleanDeck(parsedItem.data));
  }

  for (let i = 0; i < rawFlashcards.length; i += 1) {
    const item = rawFlashcards[i];
    const parsedItem = backupFlashcardSchema.safeParse(item);
    if (!parsedItem.success) {
      rejFlashcards += 1;
      errors.push({
        code: 'INVALID_RECORD',
        entityType: 'flashcard',
        recordId:
          isPlainRecord(item) && typeof item.id === 'string'
            ? item.id
            : undefined,
        path: `data.flashcards[${i}]`,
        message:
          parsedItem.error.issues[0]?.message ?? 'Invalid flashcard record.',
      });
      continue;
    }
    cleanFlashcards.push(toCleanFlashcard(parsedItem.data));
  }

  for (let i = 0; i < rawSchedulingStates.length; i += 1) {
    const item = rawSchedulingStates[i];
    if (isV3) {
      const parsedItem = backupSchedulingStateV3Schema.safeParse(item);
      if (!parsedItem.success) {
        rejScheduling += 1;
        const firstIssue = parsedItem.error.issues[0];
        const isEpochIssue = firstIssue?.path.includes('schedulingEpoch');
        errors.push({
          code: isEpochIssue ? 'BACKUP_EPOCH_INVALID' : 'INVALID_RECORD',
          entityType: 'schedulingState',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.schedulingStates[${i}]`,
          message:
            firstIssue?.message ?? 'Invalid V3 schedulingState record.',
        });
        continue;
      }
      cleanSchedulingStates.push(toCleanSchedulingState(parsedItem.data));
    } else {
      const parsedItem = backupSchedulingStateSchema.safeParse(item);
      if (!parsedItem.success) {
        rejScheduling += 1;
        errors.push({
          code: 'INVALID_RECORD',
          entityType: 'schedulingState',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.schedulingStates[${i}]`,
          message:
            parsedItem.error.issues[0]?.message ??
            'Invalid schedulingState record.',
        });
        continue;
      }
      cleanSchedulingStates.push({
        id: parsedItem.data.id,
        workspaceId: parsedItem.data.workspaceId,
        flashcardId: parsedItem.data.flashcardId,
        algorithm: 'fsrs-6',
        schedulingEpoch: 0,
        snapshot: cloneFsrsSchedulingSnapshot(parsedItem.data.snapshot),
        updatedAtIso: parsedItem.data.updatedAtIso,
      });
    }
  }

  for (let i = 0; i < rawReviewLogs.length; i += 1) {
    const item = rawReviewLogs[i];
    if (isV3) {
      const parsedItem = backupReviewLogV3Schema.safeParse(item);
      if (!parsedItem.success) {
        rejReviewLogs += 1;
        const firstIssue = parsedItem.error.issues[0];
        const isEpochIssue = firstIssue?.path.includes('schedulingEpoch');
        errors.push({
          code: isEpochIssue ? 'BACKUP_EPOCH_INVALID' : 'INVALID_RECORD',
          entityType: 'reviewLog',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.reviewLogs[${i}]`,
          message: firstIssue?.message ?? 'Invalid V3 reviewLog record.',
        });
        continue;
      }
      cleanReviewLogs.push(toCleanReviewLog(parsedItem.data));
    } else {
      const parsedItem = backupReviewLogSchema.safeParse(item);
      if (!parsedItem.success) {
        rejReviewLogs += 1;
        errors.push({
          code: 'INVALID_RECORD',
          entityType: 'reviewLog',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.reviewLogs[${i}]`,
          message:
            parsedItem.error.issues[0]?.message ?? 'Invalid reviewLog record.',
        });
        continue;
      }
      cleanReviewLogs.push({
        id: parsedItem.data.id,
        workspaceId: parsedItem.data.workspaceId,
        flashcardId: parsedItem.data.flashcardId,
        schedulingEpoch: 0,
        grade: parsedItem.data.grade,
        reviewedAtIso: parsedItem.data.reviewedAtIso,
        durationMs: parsedItem.data.durationMs,
        beforeSnapshot: cloneFsrsSchedulingSnapshot(parsedItem.data.beforeSnapshot),
        afterSnapshot: cloneFsrsSchedulingSnapshot(parsedItem.data.afterSnapshot),
      });
    }
  }

  if (isV3) {
    for (let i = 0; i < rawSchedulingResetEvents.length; i += 1) {
      const item = rawSchedulingResetEvents[i];
      const parsedItem = backupSchedulingResetEventSchema.safeParse(item);
      if (!parsedItem.success) {
        rejSchedulingResetEvents += 1;
        const firstIssue = parsedItem.error.issues[0];
        const issuePath = firstIssue?.path.join('.') ?? '';
        const code =
          issuePath === 'previousEpoch'
            ? 'BACKUP_EPOCH_INVALID'
            : issuePath.includes('newEpoch') ||
                issuePath.includes('resetSnapshot') ||
                issuePath.includes('diagnosticCode') ||
                issuePath.includes('previousSnapshot')
              ? 'BACKUP_RESET_CHAIN_INVALID'
              : 'INVALID_RECORD';
        errors.push({
          code,
          entityType: 'schedulingResetEvent',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.schedulingResetEvents[${i}]`,
          message:
            firstIssue?.message ?? 'Invalid schedulingResetEvent record.',
        });
        continue;
      }
      cleanSchedulingResetEvents.push(
        toCleanSchedulingResetEvent(parsedItem.data),
      );
    }
  }

  if (hasMediaCollections) {
    for (let i = 0; i < rawMediaSources.length; i += 1) {
      const item = rawMediaSources[i];
      const parsedItem = backupMediaSourceSchema.safeParse(item);
      if (!parsedItem.success) {
        rejMediaSources += 1;
        errors.push({
          code: 'INVALID_RECORD',
          entityType: 'mediaSource',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.mediaSources[${i}]`,
          message:
            parsedItem.error.issues[0]?.message ?? 'Invalid mediaSource record.',
        });
        continue;
      }
      cleanMediaSources.push(toCleanMediaSource(parsedItem.data));
    }

    for (let i = 0; i < rawTranscripts.length; i += 1) {
      const item = rawTranscripts[i];
      const parsedItem = backupTranscriptSchema.safeParse(item);
      if (!parsedItem.success) {
        rejTranscripts += 1;
        errors.push({
          code: 'INVALID_RECORD',
          entityType: 'transcript',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.transcripts[${i}]`,
          message:
            parsedItem.error.issues[0]?.message ?? 'Invalid transcript record.',
        });
        continue;
      }
      cleanTranscripts.push(toCleanTranscript(parsedItem.data));
    }

    for (let i = 0; i < rawTranscriptSegments.length; i += 1) {
      const item = rawTranscriptSegments[i];
      const parsedItem = backupTranscriptSegmentSchema.safeParse(item);
      if (!parsedItem.success) {
        rejTranscriptSegments += 1;
        errors.push({
          code: 'INVALID_RECORD',
          entityType: 'transcriptSegment',
          recordId:
            isPlainRecord(item) && typeof item.id === 'string'
              ? item.id
              : undefined,
          path: `data.transcriptSegments[${i}]`,
          message:
            parsedItem.error.issues[0]?.message ??
            'Invalid transcriptSegment record.',
        });
        continue;
      }
      cleanTranscriptSegments.push(toCleanTranscriptSegment(parsedItem.data));
    }
  }

  // Intra-backup duplicate IDs and unique key checks
  const workspaceMap = new Map<string, Workspace>();
  for (const ws of cleanWorkspaces) {
    if (workspaceMap.has(ws.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'workspace',
        recordId: ws.id,
        message: `Duplicate workspace id "${ws.id}" inside backup.`,
      });
    } else {
      workspaceMap.set(ws.id, ws);
    }
  }

  const profileIds = new Set<string>();
  for (const profile of cleanProfiles) {
    if (profileIds.has(profile.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'userProfile',
        recordId: profile.id,
        message: `Duplicate userProfile id "${profile.id}" inside backup.`,
      });
    } else {
      profileIds.add(profile.id);
    }
    if (!workspaceMap.has(profile.activeWorkspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'userProfile',
        recordId: profile.id,
        message: `UserProfile "${profile.id}" references missing workspace "${profile.activeWorkspaceId}".`,
      });
    }
  }

  const prefWorkspaceIds = new Set<string>();
  for (const pref of cleanPreferences) {
    if (prefWorkspaceIds.has(pref.workspaceId)) {
      errors.push({
        code: 'DUPLICATE_UNIQUE_KEY',
        entityType: 'workspacePreferences',
        recordId: pref.workspaceId,
        message: `Duplicate workspacePreferences for workspace "${pref.workspaceId}" inside backup.`,
      });
    } else {
      prefWorkspaceIds.add(pref.workspaceId);
    }
    if (!workspaceMap.has(pref.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'workspacePreferences',
        recordId: pref.workspaceId,
        message: `WorkspacePreferences references missing workspace "${pref.workspaceId}".`,
      });
    }
  }

  const mediaSourceMap = new Map<string, MediaSource>();
  for (const ms of cleanMediaSources) {
    if (mediaSourceMap.has(ms.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'mediaSource',
        recordId: ms.id,
        message: `Duplicate mediaSource id "${ms.id}" inside backup.`,
      });
    } else {
      mediaSourceMap.set(ms.id, ms);
    }
    if (!workspaceMap.has(ms.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'mediaSource',
        recordId: ms.id,
        message: `MediaSource "${ms.id}" references missing workspace "${ms.workspaceId}".`,
      });
    }
  }

  const transcriptMap = new Map<string, Transcript>();
  const transcriptVersionKeys = new Set<string>();
  const activeTranscriptKeys = new Set<string>();
  for (const tr of cleanTranscripts) {
    if (transcriptMap.has(tr.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'transcript',
        recordId: tr.id,
        message: `Duplicate transcript id "${tr.id}" inside backup.`,
      });
    } else {
      transcriptMap.set(tr.id, tr);
    }
    const verKey = `${tr.workspaceId}|${tr.mediaSourceId}|${tr.language}|${tr.versionNumber}`;
    if (transcriptVersionKeys.has(verKey)) {
      errors.push({
        code: 'DUPLICATE_UNIQUE_KEY',
        entityType: 'transcript',
        recordId: tr.id,
        message: `Duplicate transcript version ${tr.versionNumber} for MediaSource "${tr.mediaSourceId}" inside backup.`,
      });
    } else {
      transcriptVersionKeys.add(verKey);
    }
    if (isTranscriptActive(tr)) {
      const activeKey = `${tr.workspaceId}|${tr.mediaSourceId}|${tr.language}`;
      if (activeTranscriptKeys.has(activeKey)) {
        errors.push({
          code: 'DUPLICATE_UNIQUE_KEY',
          entityType: 'transcript',
          recordId: tr.id,
          message: `Multiple active transcripts for MediaSource "${tr.mediaSourceId}" (${tr.language}) inside backup.`,
        });
      } else {
        activeTranscriptKeys.add(activeKey);
      }
    }
    if (!workspaceMap.has(tr.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'transcript',
        recordId: tr.id,
        message: `Transcript "${tr.id}" references missing workspace "${tr.workspaceId}".`,
      });
    }
    const parentMedia = mediaSourceMap.get(tr.mediaSourceId);
    if (!parentMedia) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'transcript',
        recordId: tr.id,
        message: `Transcript "${tr.id}" references missing mediaSource "${tr.mediaSourceId}".`,
      });
    } else if (parentMedia.workspaceId !== tr.workspaceId) {
      errors.push({
        code: 'CROSS_WORKSPACE_REFERENCE',
        entityType: 'transcript',
        recordId: tr.id,
        message: `Transcript "${tr.id}" crosses workspace boundary referencing mediaSource "${tr.mediaSourceId}".`,
      });
    }
  }

  for (const tr of cleanTranscripts) {
    if (tr.parentTranscriptId !== null) {
      const parent = transcriptMap.get(tr.parentTranscriptId);
      if (!parent) {
        errors.push({
          code: 'DANGLING_REFERENCE',
          entityType: 'transcript',
          recordId: tr.id,
          message: `Transcript "${tr.id}" references missing parentTranscriptId "${tr.parentTranscriptId}".`,
        });
      } else if (parent.workspaceId !== tr.workspaceId) {
        errors.push({
          code: 'CROSS_WORKSPACE_REFERENCE',
          entityType: 'transcript',
          recordId: tr.id,
          message: `Transcript "${tr.id}" parentTranscriptId "${tr.parentTranscriptId}" belongs to another workspace.`,
        });
      } else if (
        parent.mediaSourceId !== tr.mediaSourceId ||
        parent.language !== tr.language ||
        parent.versionNumber >= tr.versionNumber
      ) {
        errors.push({
          code: 'INVALID_RECORD',
          entityType: 'transcript',
          recordId: tr.id,
          message: `Transcript "${tr.id}" parent lineage violates media/language/version ordering.`,
        });
      }
    }
  }

  const segmentMap = new Map<string, TranscriptSegment>();
  const segmentIndexKeys = new Set<string>();
  const segmentsByTranscript = new Map<string, TranscriptSegment[]>();
  for (const seg of cleanTranscriptSegments) {
    if (segmentMap.has(seg.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'transcriptSegment',
        recordId: seg.id,
        message: `Duplicate transcriptSegment id "${seg.id}" inside backup.`,
      });
    } else {
      segmentMap.set(seg.id, seg);
    }
    const idxKey = `${seg.transcriptId}|${seg.segmentIndex}`;
    if (segmentIndexKeys.has(idxKey)) {
      errors.push({
        code: 'DUPLICATE_UNIQUE_KEY',
        entityType: 'transcriptSegment',
        recordId: seg.id,
        message: `Duplicate segmentIndex ${seg.segmentIndex} for transcript "${seg.transcriptId}" inside backup.`,
      });
    } else {
      segmentIndexKeys.add(idxKey);
    }
    if (!workspaceMap.has(seg.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'transcriptSegment',
        recordId: seg.id,
        message: `TranscriptSegment "${seg.id}" references missing workspace "${seg.workspaceId}".`,
      });
    }
    const parentTr = transcriptMap.get(seg.transcriptId);
    if (!parentTr) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'transcriptSegment',
        recordId: seg.id,
        message: `TranscriptSegment "${seg.id}" references missing transcript "${seg.transcriptId}".`,
      });
    } else if (parentTr.workspaceId !== seg.workspaceId) {
      errors.push({
        code: 'CROSS_WORKSPACE_REFERENCE',
        entityType: 'transcriptSegment',
        recordId: seg.id,
        message: `TranscriptSegment "${seg.id}" references transcript "${seg.transcriptId}" in another workspace.`,
      });
    }
    const bucket = segmentsByTranscript.get(seg.transcriptId) ?? [];
    bucket.push(seg);
    segmentsByTranscript.set(seg.transcriptId, bucket);
  }

  for (const tr of cleanTranscripts) {
    const segs = segmentsByTranscript.get(tr.id) ?? [];
    if (segs.length !== tr.segmentCount) {
      errors.push({
        code: 'COUNT_MISMATCH',
        entityType: 'transcript',
        recordId: tr.id,
        message: `Transcript "${tr.id}" segmentCount (${tr.segmentCount}) does not match ${segs.length} transcriptSegments inside backup.`,
      });
      continue;
    }
    const sortedSegs = [...segs].sort(
      (a, b) => a.segmentIndex - b.segmentIndex,
    );
    for (let idx = 0; idx < sortedSegs.length; idx += 1) {
      if (sortedSegs[idx].segmentIndex !== idx) {
        errors.push({
          code: 'INVALID_RECORD',
          entityType: 'transcript',
          recordId: tr.id,
          message: `Transcript "${tr.id}" segments must have contiguous 0-based segmentIndex values (missing index ${idx}).`,
        });
        break;
      }
    }
  }

  const lexicalMap = new Map<string, LexicalForm>();
  const lexicalNormSet = new Set<string>();
  for (const lf of cleanLexicalForms) {
    if (lexicalMap.has(lf.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'lexicalForm',
        recordId: lf.id,
        message: `Duplicate lexicalForm id "${lf.id}" inside backup.`,
      });
    } else {
      lexicalMap.set(lf.id, lf);
    }
    if (lexicalNormSet.has(lf.normalizedForm)) {
      errors.push({
        code: 'DUPLICATE_UNIQUE_KEY',
        entityType: 'lexicalForm',
        recordId: lf.id,
        message: `Duplicate normalized lexical form "${lf.normalizedForm}" inside backup.`,
      });
    } else {
      lexicalNormSet.add(lf.normalizedForm);
    }
  }

  const vocabMap = new Map<string, VocabularyItem>();
  const vocabSenseKeys = new Set<string>();
  for (const item of cleanVocabItems) {
    if (vocabMap.has(item.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'vocabularyItem',
        recordId: item.id,
        message: `Duplicate vocabularyItem id "${item.id}" inside backup.`,
      });
    } else {
      vocabMap.set(item.id, item);
    }
    const senseKey = `${item.workspaceId}|${item.lexicalFormId}|${item.senseIndex}`;
    if (vocabSenseKeys.has(senseKey)) {
      errors.push({
        code: 'DUPLICATE_UNIQUE_KEY',
        entityType: 'vocabularyItem',
        recordId: item.id,
        message: `Duplicate (workspaceId, lexicalFormId, senseIndex) for vocabularyItem "${item.id}" inside backup.`,
      });
    } else {
      vocabSenseKeys.add(senseKey);
    }
    if (!workspaceMap.has(item.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'vocabularyItem',
        recordId: item.id,
        message: `VocabularyItem "${item.id}" references missing workspace "${item.workspaceId}".`,
      });
    }
    if (!lexicalMap.has(item.lexicalFormId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'vocabularyItem',
        recordId: item.id,
        message: `VocabularyItem "${item.id}" references missing lexicalForm "${item.lexicalFormId}".`,
      });
    }
  }

  const declaredLegacyIds = new Set(parsedLegacyBaseline.occurrenceIds);
  const occurrenceMap = new Map<string, VocabularyOccurrence>();
  for (const occ of cleanOccurrences) {
    if (occurrenceMap.has(occ.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'vocabularyOccurrence',
        recordId: occ.id,
        message: `Duplicate vocabularyOccurrence id "${occ.id}" inside backup.`,
      });
    } else {
      occurrenceMap.set(occ.id, occ);
    }
    if (!workspaceMap.has(occ.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'vocabularyOccurrence',
        recordId: occ.id,
        message: `VocabularyOccurrence "${occ.id}" references missing workspace "${occ.workspaceId}".`,
      });
    }
    const parentVocab = vocabMap.get(occ.vocabularyItemId);
    if (!parentVocab) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'vocabularyOccurrence',
        recordId: occ.id,
        message: `VocabularyOccurrence "${occ.id}" references missing vocabularyItem "${occ.vocabularyItemId}".`,
      });
    } else if (parentVocab.workspaceId !== occ.workspaceId) {
      errors.push({
        code: 'CROSS_WORKSPACE_REFERENCE',
        entityType: 'vocabularyOccurrence',
        recordId: occ.id,
        message: `VocabularyOccurrence "${occ.id}" crosses workspace boundary from "${occ.workspaceId}" to "${parentVocab.workspaceId}".`,
      });
    }

    if (hasMediaCollections) {
      const tr = transcriptMap.get(occ.transcriptId);
      const seg = segmentMap.get(occ.transcriptSegmentId);
      const isDeclaredLegacy = declaredLegacyIds.has(occ.id);

      if (tr === undefined && seg === undefined) {
        if (!isDeclaredLegacy) {
          errors.push({
            code: 'DANGLING_REFERENCE',
            entityType: 'vocabularyOccurrence',
            recordId: occ.id,
            message: `VocabularyOccurrence "${occ.id}" references missing transcript "${occ.transcriptId}" and transcriptSegment "${occ.transcriptSegmentId}".`,
          });
        }
      } else if (tr === undefined || seg === undefined) {
        errors.push({
          code: 'DANGLING_REFERENCE',
          entityType: 'vocabularyOccurrence',
          recordId: occ.id,
          message: `VocabularyOccurrence "${occ.id}" has a partially resolved transcript/segment reference inside backup.`,
        });
      } else {
        if (tr.workspaceId !== occ.workspaceId || seg.workspaceId !== occ.workspaceId) {
          errors.push({
            code: 'CROSS_WORKSPACE_REFERENCE',
            entityType: 'vocabularyOccurrence',
            recordId: occ.id,
            message: `VocabularyOccurrence "${occ.id}" crosses workspace boundary to transcript "${tr.id}" or segment "${seg.id}".`,
          });
        } else if (seg.transcriptId !== tr.id) {
          errors.push({
            code: 'DANGLING_REFERENCE',
            entityType: 'vocabularyOccurrence',
            recordId: occ.id,
            message: `VocabularyOccurrence "${occ.id}" segment "${seg.id}" does not belong to transcript "${tr.id}".`,
          });
        } else {
          const spanResult = validateSegmentBackedOccurrenceSpan(
            occ,
            seg,
            true,
          );
          if (!spanResult.ok) {
            errors.push({
              code: 'INVALID_RECORD',
              entityType: 'vocabularyOccurrence',
              recordId: occ.id,
              message: spanResult.message,
            });
          }
        }
      }
    }
  }

  if (hasMediaCollections) {
    for (const baselineOccId of parsedLegacyBaseline.occurrenceIds) {
      if (!occurrenceMap.has(baselineOccId)) {
        errors.push({
          code: 'DANGLING_REFERENCE',
          entityType: 'vocabularyOccurrence',
          recordId: baselineOccId,
          path: 'legacyBaseline.occurrenceIds',
          message: `legacyBaseline references missing vocabularyOccurrence "${baselineOccId}".`,
        });
      }
    }
  }

  const normalizedDecks: Deck[] = isV1
    ? cleanDecks.map((deck) =>
        deck.mediaSourceId !== null ? {...deck, mediaSourceId: null} : deck,
      )
    : cleanDecks;

  const deckMap = new Map<string, Deck>();
  for (const deck of normalizedDecks) {
    if (deckMap.has(deck.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'deck',
        recordId: deck.id,
        message: `Duplicate deck id "${deck.id}" inside backup.`,
      });
    } else {
      deckMap.set(deck.id, deck);
    }
    if (!workspaceMap.has(deck.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'deck',
        recordId: deck.id,
        message: `Deck "${deck.id}" references missing workspace "${deck.workspaceId}".`,
      });
    }
    if (hasMediaCollections && deck.mediaSourceId !== null) {
      const linkedMedia = mediaSourceMap.get(deck.mediaSourceId);
      if (!linkedMedia) {
        errors.push({
          code: 'DANGLING_REFERENCE',
          entityType: 'deck',
          recordId: deck.id,
          message: `Deck "${deck.id}" references missing mediaSource "${deck.mediaSourceId}".`,
        });
      } else if (linkedMedia.workspaceId !== deck.workspaceId) {
        errors.push({
          code: 'CROSS_WORKSPACE_REFERENCE',
          entityType: 'deck',
          recordId: deck.id,
          message: `Deck "${deck.id}" references mediaSource "${deck.mediaSourceId}" in another workspace.`,
        });
      }
    }
  }

  const flashcardMap = new Map<string, Flashcard>();
  const activeFlashcardKeys = new Set<string>();
  for (const card of cleanFlashcards) {
    if (flashcardMap.has(card.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'flashcard',
        recordId: card.id,
        message: `Duplicate flashcard id "${card.id}" inside backup.`,
      });
    } else {
      flashcardMap.set(card.id, card);
    }
    if (isFlashcardActive(card)) {
      const activeKey = `${card.vocabularyItemId}|${card.deckId}`;
      if (activeFlashcardKeys.has(activeKey)) {
        errors.push({
          code: 'DUPLICATE_UNIQUE_KEY',
          entityType: 'flashcard',
          recordId: card.id,
          message: `Duplicate active flashcard for (${card.vocabularyItemId}, ${card.deckId}) inside backup.`,
        });
      } else {
        activeFlashcardKeys.add(activeKey);
      }
    }
    if (!workspaceMap.has(card.workspaceId)) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'flashcard',
        recordId: card.id,
        message: `Flashcard "${card.id}" references missing workspace "${card.workspaceId}".`,
      });
    }
    const parentDeck = deckMap.get(card.deckId);
    if (!parentDeck) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'flashcard',
        recordId: card.id,
        message: `Flashcard "${card.id}" references missing deck "${card.deckId}".`,
      });
    } else if (parentDeck.workspaceId !== card.workspaceId) {
      errors.push({
        code: 'CROSS_WORKSPACE_REFERENCE',
        entityType: 'flashcard',
        recordId: card.id,
        message: `Flashcard "${card.id}" references deck "${card.deckId}" in another workspace.`,
      });
    }
    const parentVocab = vocabMap.get(card.vocabularyItemId);
    if (!parentVocab) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'flashcard',
        recordId: card.id,
        message: `Flashcard "${card.id}" references missing vocabularyItem "${card.vocabularyItemId}".`,
      });
    } else if (parentVocab.workspaceId !== card.workspaceId) {
      errors.push({
        code: 'CROSS_WORKSPACE_REFERENCE',
        entityType: 'flashcard',
        recordId: card.id,
        message: `Flashcard "${card.id}" references vocabularyItem "${card.vocabularyItemId}" in another workspace.`,
      });
    }
    if (card.primaryOccurrenceId !== null) {
      const occ = occurrenceMap.get(card.primaryOccurrenceId);
      if (!occ) {
        errors.push({
          code: 'DANGLING_REFERENCE',
          entityType: 'flashcard',
          recordId: card.id,
          message: `Flashcard "${card.id}" references missing occurrence "${card.primaryOccurrenceId}".`,
        });
      } else if (
        occ.workspaceId !== card.workspaceId ||
        occ.vocabularyItemId !== card.vocabularyItemId
      ) {
        errors.push({
          code: 'CROSS_WORKSPACE_REFERENCE',
          entityType: 'flashcard',
          recordId: card.id,
          message: `Flashcard "${card.id}" references occurrence "${card.primaryOccurrenceId}" outside its workspace/vocabularyItem.`,
        });
      }
    }
  }

  const schedulingIds = new Set<string>();
  const schedulingByFlashcardId = new Map<string, SchedulingState>();
  for (const sched of cleanSchedulingStates) {
    if (schedulingIds.has(sched.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'schedulingState',
        recordId: sched.id,
        message: `Duplicate schedulingState id "${sched.id}" inside backup.`,
      });
    } else {
      schedulingIds.add(sched.id);
    }
    if (schedulingByFlashcardId.has(sched.flashcardId)) {
      errors.push({
        code: 'DUPLICATE_UNIQUE_KEY',
        entityType: 'schedulingState',
        recordId: sched.id,
        message: `Duplicate schedulingState for flashcard "${sched.flashcardId}" inside backup.`,
      });
    } else {
      schedulingByFlashcardId.set(sched.flashcardId, sched);
    }
    const parentCard = flashcardMap.get(sched.flashcardId);
    if (!parentCard) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'schedulingState',
        recordId: sched.id,
        message: `SchedulingState "${sched.id}" references missing flashcard "${sched.flashcardId}".`,
      });
    } else if (parentCard.workspaceId !== sched.workspaceId) {
      errors.push({
        code: 'CROSS_WORKSPACE_REFERENCE',
        entityType: 'schedulingState',
        recordId: sched.id,
        message: `SchedulingState "${sched.id}" references flashcard "${sched.flashcardId}" in another workspace.`,
      });
    }
  }

  const reviewLogIds = new Set<string>();
  const reviewLogsByFlashcardId = new Map<string, ReviewLog[]>();
  for (const log of cleanReviewLogs) {
    if (reviewLogIds.has(log.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        entityType: 'reviewLog',
        recordId: log.id,
        message: `Duplicate reviewLog id "${log.id}" inside backup.`,
      });
    } else {
      reviewLogIds.add(log.id);
    }
    const parentCard = flashcardMap.get(log.flashcardId);
    if (!parentCard) {
      errors.push({
        code: 'DANGLING_REFERENCE',
        entityType: 'reviewLog',
        recordId: log.id,
        message: `ReviewLog "${log.id}" references missing flashcard "${log.flashcardId}".`,
      });
    } else if (parentCard.workspaceId !== log.workspaceId) {
      errors.push({
        code: 'CROSS_WORKSPACE_REFERENCE',
        entityType: 'reviewLog',
        recordId: log.id,
        message: `ReviewLog "${log.id}" references flashcard "${log.flashcardId}" in another workspace.`,
      });
    }
    const cardLogs = reviewLogsByFlashcardId.get(log.flashcardId) ?? [];
    cardLogs.push(log);
    reviewLogsByFlashcardId.set(log.flashcardId, cardLogs);
  }

  const resetEventIds = new Set<string>();
  const resetEventsByFlashcardId = new Map<string, SchedulingResetEvent[]>();
  const resetEventEpochKeys = new Set<string>();
  if (isV3) {
    for (const ev of cleanSchedulingResetEvents) {
      if (resetEventIds.has(ev.id)) {
        errors.push({
          code: 'DUPLICATE_ID',
          entityType: 'schedulingResetEvent',
          recordId: ev.id,
          message: `Duplicate schedulingResetEvent id "${ev.id}" inside backup.`,
        });
      } else {
        resetEventIds.add(ev.id);
      }
      if (!workspaceMap.has(ev.workspaceId)) {
        errors.push({
          code: 'DANGLING_REFERENCE',
          entityType: 'schedulingResetEvent',
          recordId: ev.id,
          message: `SchedulingResetEvent "${ev.id}" references missing workspace "${ev.workspaceId}".`,
        });
      }
      const parentCard = flashcardMap.get(ev.flashcardId);
      if (!parentCard) {
        errors.push({
          code: 'DANGLING_REFERENCE',
          entityType: 'schedulingResetEvent',
          recordId: ev.id,
          message: `SchedulingResetEvent "${ev.id}" references missing flashcard "${ev.flashcardId}".`,
        });
      } else if (parentCard.workspaceId !== ev.workspaceId) {
        errors.push({
          code: 'CROSS_WORKSPACE_REFERENCE',
          entityType: 'schedulingResetEvent',
          recordId: ev.id,
          message: `SchedulingResetEvent "${ev.id}" references flashcard "${ev.flashcardId}" in another workspace.`,
        });
      }
      const epochKey = `${ev.flashcardId}|${ev.newEpoch}`;
      if (resetEventEpochKeys.has(epochKey)) {
        errors.push({
          code: 'BACKUP_RESET_CHAIN_INVALID',
          entityType: 'schedulingResetEvent',
          recordId: ev.id,
          message: `Duplicate SchedulingResetEvent for flashcard "${ev.flashcardId}" at newEpoch ${ev.newEpoch}.`,
        });
      } else {
        resetEventEpochKeys.add(epochKey);
      }
      const cardResets = resetEventsByFlashcardId.get(ev.flashcardId) ?? [];
      cardResets.push(ev);
      resetEventsByFlashcardId.set(ev.flashcardId, cardResets);
    }

    // Intra-backup V3 ResetEvent chain, Epoch consistency, and FSRS-6 Replay check
    for (const card of flashcardMap.values()) {
      const schedState = schedulingByFlashcardId.get(card.id);
      const cardLogs = reviewLogsByFlashcardId.get(card.id) ?? [];
      const cardResets = sortSchedulingResetEvents(
        resetEventsByFlashcardId.get(card.id) ?? [],
      );

      if (
        schedState === undefined &&
        cardLogs.length === 0 &&
        cardResets.length === 0
      ) {
        continue;
      }

      const chainCheck = validateResetEventChain({
        flashcardId: card.id,
        resetEvents: cardResets,
      });
      if (!chainCheck.valid) {
        errors.push({
          code: 'BACKUP_RESET_CHAIN_INVALID',
          entityType: 'schedulingResetEvent',
          recordId: chainCheck.diagnostic.resetEventId,
          message: chainCheck.diagnostic.message,
        });
        continue;
      }

      const replayCheck = replayFsrs6LearningStep({
        flashcardId: card.id,
        persistedSnapshot: schedState?.snapshot ?? null,
        persistedSchedulingEpoch: schedState?.schedulingEpoch,
        reviewLogs: cardLogs,
        resetEvents: chainCheck.orderedEvents,
        strictEpochValidation: true,
      });
      if (!replayCheck.valid) {
        const diag = replayCheck.diagnostic;
        if (diag.code === 'EPOCH_CONSISTENCY_VIOLATION') {
          errors.push({
            code: 'BACKUP_EPOCH_INVALID',
            entityType: diag.logId
              ? 'reviewLog'
              : diag.resetEventId
                ? 'schedulingResetEvent'
                : 'schedulingState',
            recordId:
              diag.logId ?? diag.resetEventId ?? schedState?.id ?? card.id,
            message: diag.message,
          });
        } else {
          errors.push({
            code: 'BACKUP_SNAPSHOT_DIVERGENCE',
            entityType: diag.logId ? 'reviewLog' : 'schedulingState',
            recordId: diag.logId ?? schedState?.id ?? card.id,
            message: diag.message,
          });
        }
      }
    }
  }

  const v1ChecksumData: BackupDataPayload = {
    workspaces: cleanWorkspaces,
    userProfiles: cleanProfiles,
    workspacePreferences: cleanPreferences,
    lexicalForms: cleanLexicalForms,
    vocabularyItems: cleanVocabItems,
    vocabularyOccurrences: cleanOccurrences,
    decks: cleanDecks,
    flashcards: cleanFlashcards,
    schedulingStates: cleanSchedulingStates,
    reviewLogs: cleanReviewLogs,
  };

  const cleanDataV2: BackupDataPayloadV2 = {
    ...v1ChecksumData,
    decks: normalizedDecks,
    mediaSources: cleanMediaSources,
    transcripts: cleanTranscripts,
    transcriptSegments: cleanTranscriptSegments,
  };

  const cleanData: BackupDataPayloadV3 = {
    ...cleanDataV2,
    schedulingResetEvents: cleanSchedulingResetEvents,
  };

  const effectiveLegacyBaseline: BackupLegacyBaselineV2 = isV1
    ? {
        occurrenceIds: Array.from(occurrenceMap.keys()).sort((a, b) =>
          a.localeCompare(b),
        ),
      }
    : parsedLegacyBaseline;

  const totalRejected =
    rejWorkspaces +
    rejProfiles +
    rejPreferences +
    rejLexical +
    rejVocab +
    rejOccurrences +
    rejDecks +
    rejFlashcards +
    rejScheduling +
    rejReviewLogs +
    rejSchedulingResetEvents +
    rejMediaSources +
    rejTranscripts +
    rejTranscriptSegments;

  if (isPlainRecord(parsed.integrity)) {
    if (isV1) {
      const parsedCounts = backupCountsSchema.safeParse(parsed.integrity.counts);
      if (!parsedCounts.success) {
        errors.push({
          code: 'INVALID_METADATA',
          path: 'integrity.counts',
          message: 'Backup integrity.counts metadata is invalid.',
        });
      } else if (!deepRecordsEqual(parsedCounts.data, sourceCountsV1)) {
        errors.push({
          code: 'COUNT_MISMATCH',
          path: 'integrity.counts',
          message:
            'Backup integrity.counts do not match the payload record counts.',
        });
      }
    } else if (isV2) {
      const parsedCounts = backupCountsV2Schema.safeParse(
        parsed.integrity.counts,
      );
      if (!parsedCounts.success) {
        errors.push({
          code: 'INVALID_METADATA',
          path: 'integrity.counts',
          message: 'Backup integrity.counts metadata is invalid.',
        });
      } else if (!deepRecordsEqual(parsedCounts.data, sourceCountsV2)) {
        errors.push({
          code: 'COUNT_MISMATCH',
          path: 'integrity.counts',
          message:
            'Backup integrity.counts do not match the payload record counts.',
        });
      }
    } else if (isV3) {
      const parsedCounts = backupCountsV3Schema.safeParse(
        parsed.integrity.counts,
      );
      if (!parsedCounts.success) {
        errors.push({
          code: 'INVALID_METADATA',
          path: 'integrity.counts',
          message: 'Backup integrity.counts metadata is invalid.',
        });
      } else if (!deepRecordsEqual(parsedCounts.data, sourceCounts)) {
        errors.push({
          code: 'COUNT_MISMATCH',
          path: 'integrity.counts',
          message:
            'Backup integrity.counts do not match the payload record counts.',
        });
      }
    }

    if (
      parsed.integrity.checksumAlgorithm !== LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM ||
      typeof parsed.integrity.payloadChecksum !== 'string' ||
      !/^[0-9a-f]{8}$/.test(parsed.integrity.payloadChecksum)
    ) {
      errors.push({
        code: 'INVALID_METADATA',
        path: 'integrity.payloadChecksum',
        message: 'Backup checksum metadata is invalid or unsupported.',
      });
    } else if (isV3) {
      const expectedChecksum = computePayloadChecksum(
        rawData as unknown as BackupDataPayloadV3,
      );
      if (expectedChecksum !== parsed.integrity.payloadChecksum) {
        errors.push({
          code: 'CHECKSUM_MISMATCH',
          path: 'integrity.payloadChecksum',
          message:
            'Backup payload checksum does not match file contents (possible corruption).',
        });
      }
    } else if (totalRejected === 0) {
      const expectedChecksum = isV1
        ? computePayloadChecksum(toLegacyWireDataV1(v1ChecksumData))
        : computePayloadChecksum(toLegacyWireDataV2(cleanDataV2));
      if (expectedChecksum !== parsed.integrity.payloadChecksum) {
        errors.push({
          code: 'CHECKSUM_MISMATCH',
          path: 'integrity.payloadChecksum',
          message:
            'Backup payload checksum does not match file contents (possible corruption).',
        });
      }
    }
  }

  const rejectedCounts: BackupEntityCountsV3 = {
    workspaces: rejWorkspaces,
    userProfiles: rejProfiles,
    workspacePreferences: rejPreferences,
    lexicalForms: rejLexical,
    vocabularyItems: rejVocab,
    vocabularyOccurrences: rejOccurrences,
    decks: rejDecks,
    flashcards: rejFlashcards,
    schedulingStates: rejScheduling,
    reviewLogs: rejReviewLogs,
    schedulingResetEvents: rejSchedulingResetEvents,
    mediaSources: rejMediaSources,
    transcripts: rejTranscripts,
    transcriptSegments: rejTranscriptSegments,
    totalRecords: totalRejected,
  };

  return {
    isValid: errors.length === 0,
    formatVersion,
    schemaVersion,
    exportedAtIso,
    sourceCounts,
    rejectedCounts,
    data: errors.length === 0 ? cleanData : null,
    legacyBaseline: errors.length === 0 ? effectiveLegacyBaseline : null,
    errors,
  };
}
