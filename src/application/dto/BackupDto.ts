import {z} from 'zod';
import {
  CEFR_LEVELS,
  FSRS_CARD_STATES,
  isValidPositiveSchedulingEpoch,
  isValidSchedulingEpoch,
  normalizeMediaSourceUrl,
  PREVIOUS_SNAPSHOT_CAPTURE_STATUSES,
  REVIEW_GRADES,
  SCHEDULING_RESET_REASONS,
  VOCABULARY_CATEGORIES,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type MediaSource,
  type MigrationEntityScope,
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

export const LEXIFLOW_BACKUP_FORMAT_ID = 'lexiflow2.local-backup' as const;
export const LEXIFLOW_BACKUP_FORMAT_VERSION = 1 as const;
export const LEXIFLOW_BACKUP_FORMAT_VERSION_V2 = 2 as const;
export const LEXIFLOW_BACKUP_FORMAT_VERSION_V3 = 3 as const;
export const LEXIFLOW_BACKUP_APP_ID = 'lexiflow2' as const;
export const LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION = 1 as const;
export const LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V2 = 2 as const;
export const LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3 = 3 as const;
export const LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM = 'fnv1a-32' as const;
export const LEXIFLOW_BACKUP_MAX_JSON_BYTES = 16 * 1024 * 1024;
export const LEXIFLOW_BACKUP_MAX_TOTAL_RECORDS = 100_000;

export const BACKUP_ENTITY_TYPES = [
  'workspace',
  'userProfile',
  'workspacePreferences',
  'lexicalForm',
  'vocabularyItem',
  'vocabularyOccurrence',
  'deck',
  'flashcard',
  'schedulingState',
  'reviewLog',
] as const;

export const BACKUP_ENTITY_TYPES_V2 = [
  ...BACKUP_ENTITY_TYPES,
  'mediaSource',
  'transcript',
  'transcriptSegment',
] as const;

export const BACKUP_ENTITY_TYPES_V3 = [
  ...BACKUP_ENTITY_TYPES_V2,
  'schedulingResetEvent',
] as const;

export type BackupEntityType = (typeof BACKUP_ENTITY_TYPES_V3)[number];

export interface BackupEntityCounts {
  readonly workspaces: number;
  readonly userProfiles: number;
  readonly workspacePreferences: number;
  readonly lexicalForms: number;
  readonly vocabularyItems: number;
  readonly vocabularyOccurrences: number;
  readonly decks: number;
  readonly flashcards: number;
  readonly schedulingStates: number;
  readonly reviewLogs: number;
  readonly totalRecords: number;
}

export interface BackupEntityCountsV2 extends BackupEntityCounts {
  readonly mediaSources: number;
  readonly transcripts: number;
  readonly transcriptSegments: number;
}

export interface BackupEntityCountsV3 extends BackupEntityCountsV2 {
  readonly schedulingResetEvents: number;
}

export interface BackupDataPayload {
  readonly workspaces: readonly Workspace[];
  readonly userProfiles: readonly UserProfile[];
  readonly workspacePreferences: readonly WorkspacePreferences[];
  readonly lexicalForms: readonly LexicalForm[];
  readonly vocabularyItems: readonly VocabularyItem[];
  readonly vocabularyOccurrences: readonly VocabularyOccurrence[];
  readonly decks: readonly Deck[];
  readonly flashcards: readonly Flashcard[];
  readonly schedulingStates: readonly SchedulingState[];
  readonly reviewLogs: readonly ReviewLog[];
}

export interface BackupDataPayloadV2 extends BackupDataPayload {
  readonly mediaSources: readonly MediaSource[];
  readonly transcripts: readonly Transcript[];
  readonly transcriptSegments: readonly TranscriptSegment[];
}

export interface BackupDataPayloadV3 extends BackupDataPayloadV2 {
  readonly schedulingResetEvents: readonly SchedulingResetEvent[];
}

export interface BackupLegacyBaselineV2 {
  readonly occurrenceIds: readonly string[];
}

export interface BackupIntegrityMetadata {
  readonly counts: BackupEntityCounts;
  /**
   * Non-cryptographic accidental-corruption checksum over canonicalized `data`.
   * Detects file truncation or bit corruption; MUST NOT be treated as cryptographic
   * authenticity or tamper protection.
   */
  readonly checksumAlgorithm: typeof LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM;
  readonly payloadChecksum: string;
}

export interface BackupIntegrityMetadataV2 {
  readonly counts: BackupEntityCountsV2;
  /**
   * Non-cryptographic accidental-corruption checksum over canonicalized `data`.
   */
  readonly checksumAlgorithm: typeof LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM;
  readonly payloadChecksum: string;
}

export interface BackupIntegrityMetadataV3 {
  readonly counts: BackupEntityCountsV3;
  /**
   * Non-cryptographic accidental-corruption checksum over canonicalized `data`.
   */
  readonly checksumAlgorithm: typeof LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM;
  readonly payloadChecksum: string;
}

export interface BackupDocumentV1 {
  readonly formatId: typeof LEXIFLOW_BACKUP_FORMAT_ID;
  readonly formatVersion: typeof LEXIFLOW_BACKUP_FORMAT_VERSION;
  readonly applicationId: typeof LEXIFLOW_BACKUP_APP_ID;
  readonly schemaVersion: typeof LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION;
  readonly exportedAtIso: string;
  readonly integrity: BackupIntegrityMetadata;
  readonly data: BackupDataPayload;
}

export interface BackupDocumentV2 {
  readonly formatId: typeof LEXIFLOW_BACKUP_FORMAT_ID;
  readonly formatVersion: typeof LEXIFLOW_BACKUP_FORMAT_VERSION_V2;
  readonly applicationId: typeof LEXIFLOW_BACKUP_APP_ID;
  readonly schemaVersion: typeof LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V2;
  readonly exportedAtIso: string;
  readonly integrity: BackupIntegrityMetadataV2;
  readonly legacyBaseline: BackupLegacyBaselineV2;
  readonly data: BackupDataPayloadV2;
}

export interface BackupDocumentV3 {
  readonly formatId: typeof LEXIFLOW_BACKUP_FORMAT_ID;
  readonly formatVersion: typeof LEXIFLOW_BACKUP_FORMAT_VERSION_V3;
  readonly applicationId: typeof LEXIFLOW_BACKUP_APP_ID;
  readonly schemaVersion: typeof LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3;
  readonly exportedAtIso: string;
  readonly integrity: BackupIntegrityMetadataV3;
  readonly legacyBaseline: BackupLegacyBaselineV2;
  readonly data: BackupDataPayloadV3;
}

export type BackupValidationErrorCode =
  | 'MALFORMED_JSON'
  | 'BACKUP_SIZE_LIMIT_EXCEEDED'
  | 'UNSUPPORTED_FORMAT'
  | 'UNSUPPORTED_FORMAT_VERSION'
  | 'UNSUPPORTED_APPLICATION'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'INVALID_METADATA'
  | 'CHECKSUM_MISMATCH'
  | 'COUNT_MISMATCH'
  | 'INVALID_RECORD'
  | 'BACKUP_EPOCH_INVALID'
  | 'BACKUP_RESET_CHAIN_INVALID'
  | 'BACKUP_SNAPSHOT_DIVERGENCE'
  | 'DUPLICATE_ID'
  | 'DUPLICATE_UNIQUE_KEY'
  | 'DANGLING_REFERENCE'
  | 'CROSS_WORKSPACE_REFERENCE'
  | 'FORBIDDEN_SESSION_POINTER'
  | 'FORBIDDEN_OWNERSHIP'
  | 'FORBIDDEN_SECRET_MATERIAL';

export interface BackupValidationError {
  readonly code: BackupValidationErrorCode;
  readonly entityType?: BackupEntityType;
  readonly recordId?: string;
  readonly path?: string;
  readonly message: string;
}

export type BackupConflictReasonCode =
  | 'ID_CONTENT_MISMATCH'
  | 'DUPLICATE_LEXICAL_FORM'
  | 'DUPLICATE_VOCABULARY_SENSE'
  | 'DUPLICATE_ACTIVE_FLASHCARD'
  | 'DUPLICATE_SCHEDULING_STATE'
  | 'REVIEW_LOG_ID_COLLISION'
  | 'RESET_EVENT_ID_COLLISION'
  | 'RESET_EVENT_EPOCH_COLLISION'
  | 'EPOCH_MERGE_CONFLICT'
  | 'ACCOUNT_OWNERSHIP_PROTECTED'
  | 'PARENT_CONFLICT_OR_MISSING'
  | 'SESSION_INVARIANT_CONFLICT'
  | 'DUPLICATE_TRANSCRIPT_VERSION'
  | 'MULTIPLE_ACTIVE_TRANSCRIPTS'
  | 'IMMUTABLE_RECORD_MISMATCH'
  | 'DANGLING_MEDIA_SOURCE_LINK'
  | 'INVALID_OCCURRENCE_LINKAGE';

export interface BackupConflictRecord {
  readonly entityType: BackupEntityType;
  readonly recordId: string;
  readonly reasonCode: BackupConflictReasonCode;
  readonly message: string;
}

export interface BackupExportOptions {
  readonly workspaceIds?: readonly string[];
}

export interface BackupExportResult {
  readonly document: BackupDocumentV3;
  readonly json: string;
  readonly fileName: string;
}

export interface BackupImportPreview {
  readonly isValid: boolean;
  readonly canImport: boolean;
  readonly formatVersion: number | null;
  readonly schemaVersion: number | null;
  readonly exportedAtIso: string | null;
  readonly sourceCounts: BackupEntityCountsV3;
  readonly importableCounts: BackupEntityCountsV3;
  readonly identicalCounts: BackupEntityCountsV3;
  readonly conflictCounts: BackupEntityCountsV3;
  readonly rejectedCounts: BackupEntityCountsV3;
  readonly validationErrors: readonly BackupValidationError[];
  readonly conflicts: readonly BackupConflictRecord[];
}

export interface BackupImportResult {
  readonly success: boolean;
  readonly status:
    | 'imported'
    | 'no-op-identical'
    | 'rejected-validation'
    | 'rejected-conflict'
    | 'failed';
  readonly importedCounts: BackupEntityCountsV3;
  readonly skippedCounts: BackupEntityCountsV3;
  readonly conflictCounts: BackupEntityCountsV3;
  readonly rejectedCounts: BackupEntityCountsV3;
  readonly validationErrors: readonly BackupValidationError[];
  readonly conflicts: readonly BackupConflictRecord[];
  readonly errorMessage: string | null;
}

export interface LocalMigrationReadinessReport {
  readonly workspaceId: string;
  readonly ownershipMode: 'guest-local';
  readonly isEligibleForFutureMigration: boolean;
  readonly totalRecords: number;
  readonly scopeCounts: Readonly<Record<MigrationEntityScope, number>>;
  readonly stableIdsVerified: boolean;
  readonly deduplicationKeysReady: boolean;
  readonly inspectedAtIso: string;
}

const isoTimestampSchema = z
  .string()
  .trim()
  .min(1)
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: 'Invalid ISO 8601 timestamp',
  });

const archiveMetadataSchema = z.discriminatedUnion('isArchived', [
  z
    .object({
      isArchived: z.literal(false),
      archivedAtIso: z.null(),
    })
    .strict(),
  z
    .object({
      isArchived: z.literal(true),
      archivedAtIso: isoTimestampSchema,
    })
    .strict(),
]);

const fsrsSnapshotSchema = z
  .object({
    state: z.enum(FSRS_CARD_STATES),
    stability: z.number().finite().nonnegative(),
    difficulty: z.number().finite().nonnegative(),
    elapsedDays: z.number().finite().nonnegative(),
    scheduledDays: z.number().finite().nonnegative(),
    reps: z.number().int().nonnegative(),
    lapses: z.number().int().nonnegative(),
    dueAtIso: isoTimestampSchema,
    lastReviewAtIso: isoTimestampSchema.nullable(),
  })
  .strict();

export const backupCountsSchema = z
  .object({
    workspaces: z.number().int().nonnegative(),
    userProfiles: z.number().int().nonnegative(),
    workspacePreferences: z.number().int().nonnegative(),
    lexicalForms: z.number().int().nonnegative(),
    vocabularyItems: z.number().int().nonnegative(),
    vocabularyOccurrences: z.number().int().nonnegative(),
    decks: z.number().int().nonnegative(),
    flashcards: z.number().int().nonnegative(),
    schedulingStates: z.number().int().nonnegative(),
    reviewLogs: z.number().int().nonnegative(),
    totalRecords: z.number().int().nonnegative(),
  })
  .strict();

export const backupCountsV2Schema = z
  .object({
    workspaces: z.number().int().nonnegative(),
    userProfiles: z.number().int().nonnegative(),
    workspacePreferences: z.number().int().nonnegative(),
    lexicalForms: z.number().int().nonnegative(),
    vocabularyItems: z.number().int().nonnegative(),
    vocabularyOccurrences: z.number().int().nonnegative(),
    decks: z.number().int().nonnegative(),
    flashcards: z.number().int().nonnegative(),
    schedulingStates: z.number().int().nonnegative(),
    reviewLogs: z.number().int().nonnegative(),
    mediaSources: z.number().int().nonnegative(),
    transcripts: z.number().int().nonnegative(),
    transcriptSegments: z.number().int().nonnegative(),
    totalRecords: z.number().int().nonnegative(),
  })
  .strict();

export const backupCountsV3Schema = z
  .object({
    workspaces: z.number().int().nonnegative(),
    userProfiles: z.number().int().nonnegative(),
    workspacePreferences: z.number().int().nonnegative(),
    lexicalForms: z.number().int().nonnegative(),
    vocabularyItems: z.number().int().nonnegative(),
    vocabularyOccurrences: z.number().int().nonnegative(),
    decks: z.number().int().nonnegative(),
    flashcards: z.number().int().nonnegative(),
    schedulingStates: z.number().int().nonnegative(),
    reviewLogs: z.number().int().nonnegative(),
    schedulingResetEvents: z.number().int().nonnegative(),
    mediaSources: z.number().int().nonnegative(),
    transcripts: z.number().int().nonnegative(),
    transcriptSegments: z.number().int().nonnegative(),
    totalRecords: z.number().int().nonnegative(),
  })
  .strict();

export const backupLegacyBaselineV2Schema = z
  .object({
    occurrenceIds: z.array(z.string().trim().min(1)),
  })
  .strict();

export const backupWorkspaceSchema = z
  .object({
    id: z.string().trim().min(1),
    ownerUserId: z.null(),
    ownershipMode: z.literal('guest-local'),
    name: z.string().trim().min(1),
    createdAtIso: isoTimestampSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export const backupUserProfileSchema = z
  .object({
    id: z.string().trim().min(1),
    displayName: z.string().trim().min(1),
    email: z.null(),
    mode: z.literal('guest'),
    activeWorkspaceId: z.string().trim().min(1),
    dailyGoalTarget: z.number().int().min(1).max(500),
    createdAtIso: isoTimestampSchema,
  })
  .strict();

export const backupWorkspacePreferencesSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    locale: z
      .object({
        uiLocale: z.enum(['fa', 'en']),
        direction: z.enum(['rtl', 'ltr']),
        contentLocale: z.literal('en'),
        contentDirection: z.literal('ltr'),
      })
      .strict(),
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export const backupLexicalFormSchema = z
  .object({
    id: z.string().trim().min(1),
    writtenForm: z.string().trim().min(1),
    normalizedForm: z.string().trim().min(1),
    language: z.literal('en'),
    ipa: z.string().nullable(),
    createdAtIso: isoTimestampSchema,
  })
  .strict();

export const backupVocabularyItemSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    lexicalFormId: z.string().trim().min(1),
    senseIndex: z.number().int().min(1),
    partOfSpeech: z.string().trim().min(1),
    persianMeaning: z.string().trim().min(1),
    category: z.enum(VOCABULARY_CATEGORIES),
    cefrLevel: z.enum(CEFR_LEVELS),
    usageNoteFa: z.string().nullable(),
    archive: archiveMetadataSchema,
    createdAtIso: isoTimestampSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export const backupVocabularyOccurrenceSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    vocabularyItemId: z.string().trim().min(1),
    transcriptId: z.string().trim().min(1),
    transcriptSegmentId: z.string().trim().min(1),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().nonnegative(),
    contextSnippetEn: z.string().trim().min(1),
    contextTranslationFa: z.string().nullable(),
    createdAtIso: isoTimestampSchema,
  })
  .strict()
  .refine((occ) => occ.endOffset >= occ.startOffset, {
    message: 'endOffset must be >= startOffset',
  });

export const backupDeckSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    title: z.string().trim().min(1),
    description: z.string(),
    mediaSourceId: z.string().trim().min(1).nullable(),
    archive: archiveMetadataSchema,
    createdAtIso: isoTimestampSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export const backupFlashcardSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    deckId: z.string().trim().min(1),
    vocabularyItemId: z.string().trim().min(1),
    primaryOccurrenceId: z.string().trim().min(1).nullable(),
    archive: archiveMetadataSchema,
    createdAtIso: isoTimestampSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export const safeNonNegativeEpochSchema = z
  .number()
  .refine((val) => isValidSchedulingEpoch(val), {
    message: 'schedulingEpoch must be a non-negative safe integer',
  });

export const safePositiveEpochSchema = z
  .number()
  .refine((val) => isValidPositiveSchedulingEpoch(val), {
    message: 'newEpoch must be a positive safe integer',
  });

export const REPLAY_DIAGNOSTIC_CODES = [
  'EPOCH_CONSISTENCY_VIOLATION',
  'RESET_BASELINE_DIVERGENCE',
  'MISSING_PERSISTED_STATE',
  'MISSING_LOGS',
  'AMBIGUOUS_ORDERING',
  'NON_CHAINED_HISTORY',
  'TRANSITION_DIVERGENCE',
  'FINAL_STATE_DIVERGENCE',
] as const;

export const backupSchedulingStateSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    flashcardId: z.string().trim().min(1),
    algorithm: z.literal('fsrs-6'),
    snapshot: fsrsSnapshotSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export const backupSchedulingStateV3Schema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    flashcardId: z.string().trim().min(1),
    algorithm: z.literal('fsrs-6'),
    schedulingEpoch: safeNonNegativeEpochSchema,
    snapshot: fsrsSnapshotSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export const backupReviewLogSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    flashcardId: z.string().trim().min(1),
    grade: z.enum(REVIEW_GRADES),
    reviewedAtIso: isoTimestampSchema,
    durationMs: z.number().finite().nonnegative().nullable(),
    beforeSnapshot: fsrsSnapshotSchema,
    afterSnapshot: fsrsSnapshotSchema,
  })
  .strict();

export const backupReviewLogV3Schema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    flashcardId: z.string().trim().min(1),
    schedulingEpoch: safeNonNegativeEpochSchema,
    grade: z.enum(REVIEW_GRADES),
    reviewedAtIso: isoTimestampSchema,
    durationMs: z.number().finite().nonnegative().nullable(),
    beforeSnapshot: fsrsSnapshotSchema,
    afterSnapshot: fsrsSnapshotSchema,
  })
  .strict();

export const backupSchedulingResetEventSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    flashcardId: z.string().trim().min(1),
    previousEpoch: safeNonNegativeEpochSchema,
    newEpoch: safePositiveEpochSchema,
    reason: z.enum(SCHEDULING_RESET_REASONS),
    diagnosticCode: z.enum(REPLAY_DIAGNOSTIC_CODES).nullable(),
    occurredAtIso: isoTimestampSchema,
    previousSchedulingUpdatedAtIso: isoTimestampSchema.nullable(),
    previousSnapshotStatus: z.enum(PREVIOUS_SNAPSHOT_CAPTURE_STATUSES),
    previousSnapshot: fsrsSnapshotSchema.nullable(),
    resetSnapshot: fsrsSnapshotSchema,
  })
  .strict()
  .superRefine((ev, ctx) => {
    if (ev.newEpoch !== ev.previousEpoch + 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['newEpoch'],
        message: `newEpoch (${ev.newEpoch}) must equal previousEpoch + 1 (${ev.previousEpoch + 1})`,
      });
    }
    if (ev.previousSnapshotStatus === 'captured') {
      if (ev.previousSnapshot === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['previousSnapshot'],
          message:
            'previousSnapshot is required when previousSnapshotStatus is "captured"',
        });
      }
    } else if (ev.previousSnapshot !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['previousSnapshot'],
        message: `previousSnapshot must be null when previousSnapshotStatus is "${ev.previousSnapshotStatus}"`,
      });
    }
    if (
      ev.previousSnapshotStatus === 'corrupt-omitted' &&
      ev.diagnosticCode === null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['diagnosticCode'],
        message:
          'diagnosticCode must be non-null when previousSnapshotStatus is "corrupt-omitted"',
      });
    }
    if (ev.resetSnapshot.state !== 'new') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['resetSnapshot', 'state'],
        message: 'resetSnapshot must be in canonical "new" state',
      });
    }
    if (
      ev.resetSnapshot.stability !== 0 ||
      ev.resetSnapshot.difficulty !== 0 ||
      ev.resetSnapshot.elapsedDays !== 0 ||
      ev.resetSnapshot.scheduledDays !== 0 ||
      ev.resetSnapshot.reps !== 0 ||
      ev.resetSnapshot.lapses !== 0 ||
      ev.resetSnapshot.lastReviewAtIso !== null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['resetSnapshot'],
        message:
          'resetSnapshot must have zeroed FSRS metrics and null lastReviewAtIso',
      });
    }
    if (Date.parse(ev.resetSnapshot.dueAtIso) !== Date.parse(ev.occurredAtIso)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['resetSnapshot', 'dueAtIso'],
        message: 'resetSnapshot.dueAtIso must match occurredAtIso',
      });
    }
  });

const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine((val) => normalizeMediaSourceUrl(val) !== null, {
    message: 'URL must be a valid http or https URL',
  });

const backupMediaSourceOnlineMetadataSchema = z
  .object({
    providerName: z.string().trim().min(1),
    externalMediaId: z.string().trim().min(1).nullable(),
    embedUrl: httpUrlSchema.nullable(),
    embedSupport: z.enum(['embedded-player', 'external-link-only']),
  })
  .strict();

const backupMediaSourceLocalMetadataSchema = z
  .object({
    mimeType: z.string().trim().min(1).nullable(),
    byteSize: z.number().int().nonnegative(),
    lastModifiedMs: z.number().finite().nonnegative().nullable(),
    durationMs: z.number().finite().nonnegative().nullable(),
    contentFingerprintSha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/i, 'Invalid SHA-256 hex digest')
      .nullable(),
    fingerprintAlgorithm: z.literal('partial-sha256-v1').nullable(),
  })
  .strict()
  .refine(
    (meta) =>
      (meta.contentFingerprintSha256 === null &&
        meta.fingerprintAlgorithm === null) ||
      (meta.contentFingerprintSha256 !== null &&
        meta.fingerprintAlgorithm === 'partial-sha256-v1'),
    {
      message:
        'contentFingerprintSha256 and fingerprintAlgorithm must both be set or both null',
    },
  );

export const backupMediaSourceSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    title: z.string().trim().min(1),
    kind: z.enum(['online-url', 'local-media', 'pasted-transcript']),
    sourceUrl: httpUrlSchema.nullable(),
    localFileName: z.string().trim().min(1).nullable(),
    onlineMetadata: backupMediaSourceOnlineMetadataSchema.nullable(),
    localMetadata: backupMediaSourceLocalMetadataSchema.nullable(),
    archive: archiveMetadataSchema,
    createdAtIso: isoTimestampSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict()
  .refine(
    (ms) => {
      if (ms.kind === 'online-url') {
        return (
          ms.sourceUrl !== null &&
          ms.localFileName === null &&
          ms.onlineMetadata !== null &&
          ms.localMetadata === null
        );
      }
      if (ms.kind === 'local-media') {
        return (
          ms.sourceUrl === null &&
          ms.localFileName !== null &&
          ms.onlineMetadata === null &&
          ms.localMetadata !== null
        );
      }
      return (
        ms.sourceUrl === null &&
        ms.localFileName === null &&
        ms.onlineMetadata === null &&
        ms.localMetadata === null
      );
    },
    {
      message:
        'MediaSource metadata fields must match its discriminated kind invariant',
    },
  );

export const backupTranscriptSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    mediaSourceId: z.string().trim().min(1),
    language: z.literal('en'),
    format: z.enum(['plain', 'txt', 'srt', 'vtt']),
    origin: z.enum(['pasted-text', 'file-import', 'manual-edit', 'stt-import']),
    versionNumber: z.number().int().min(1),
    parentTranscriptId: z.string().trim().min(1).nullable(),
    isActiveVersion: z.boolean(),
    contentHash: z.string().trim().min(1),
    segmentCount: z.number().int().min(1),
    archive: archiveMetadataSchema,
    createdAtIso: isoTimestampSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict()
  .refine((t) => !(t.archive.isArchived && t.isActiveVersion), {
    message: 'Archived transcript cannot have isActiveVersion: true',
  })
  .refine((t) => t.parentTranscriptId !== t.id, {
    message: 'Transcript cannot reference itself as parentTranscriptId',
  });

export const backupTranscriptSegmentSchema = z
  .object({
    id: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    transcriptId: z.string().trim().min(1),
    segmentIndex: z.number().int().nonnegative(),
    startMs: z.number().finite().nonnegative().nullable(),
    endMs: z.number().finite().nonnegative().nullable(),
    speaker: z.string().trim().min(1).nullable(),
    text: z
      .string()
      .refine((text) => text.trim().length > 0, {
        message: 'TranscriptSegment text must contain non-whitespace characters',
      }),
  })
  .strict()
  .refine(
    (seg) =>
      seg.startMs === null
        ? seg.endMs === null
        : seg.endMs === null || seg.endMs >= seg.startMs,
    {
      message: 'TranscriptSegment timing bounds are invalid',
    },
  );

export function createZeroBackupCounts(): BackupEntityCounts {
  return {
    workspaces: 0,
    userProfiles: 0,
    workspacePreferences: 0,
    lexicalForms: 0,
    vocabularyItems: 0,
    vocabularyOccurrences: 0,
    decks: 0,
    flashcards: 0,
    schedulingStates: 0,
    reviewLogs: 0,
    totalRecords: 0,
  };
}

export function createZeroBackupCountsV2(): BackupEntityCountsV2 {
  return {
    workspaces: 0,
    userProfiles: 0,
    workspacePreferences: 0,
    lexicalForms: 0,
    vocabularyItems: 0,
    vocabularyOccurrences: 0,
    decks: 0,
    flashcards: 0,
    schedulingStates: 0,
    reviewLogs: 0,
    mediaSources: 0,
    transcripts: 0,
    transcriptSegments: 0,
    totalRecords: 0,
  };
}

export function createZeroBackupCountsV3(): BackupEntityCountsV3 {
  return {
    workspaces: 0,
    userProfiles: 0,
    workspacePreferences: 0,
    lexicalForms: 0,
    vocabularyItems: 0,
    vocabularyOccurrences: 0,
    decks: 0,
    flashcards: 0,
    schedulingStates: 0,
    reviewLogs: 0,
    schedulingResetEvents: 0,
    mediaSources: 0,
    transcripts: 0,
    transcriptSegments: 0,
    totalRecords: 0,
  };
}
