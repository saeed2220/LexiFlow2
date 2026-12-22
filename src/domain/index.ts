export type {
  AuthMode,
  AuthSessionState,
  UserProfile,
  Workspace,
  WorkspaceOwnershipMode,
} from './entities/User';
export type {
  LexicalForm,
  LexicalLanguage,
  PreparedLexicalForm,
} from './entities/LexicalForm';
export {
  normalizeLexicalForm,
  prepareLexicalForm,
} from './entities/LexicalForm';
export {VOCABULARY_CATEGORIES} from './entities/VocabularyItem';
export type {VocabularyCategory, VocabularyItem} from './entities/VocabularyItem';
export type {VocabularyOccurrence} from './entities/VocabularyOccurrence';
export type {Deck} from './entities/Deck';
export type {Flashcard} from './entities/Flashcard';
export {isFlashcardActive} from './entities/Flashcard';
export type {SchedulingState} from './entities/SchedulingState';
export type {ReviewLog} from './entities/ReviewLog';
export {
  canIncrementSchedulingEpoch,
  isValidPositiveSchedulingEpoch,
  isValidSchedulingEpoch,
  PREVIOUS_SNAPSHOT_CAPTURE_STATUSES,
  SCHEDULING_RESET_REASONS,
} from './entities/SchedulingResetEvent';
export type {
  PreviousSnapshotCaptureStatus,
  SchedulingResetEvent,
  SchedulingResetReason,
} from './entities/SchedulingResetEvent';
export {
  isMediaSourceActive,
  normalizeMediaSourceUrl,
} from './entities/MediaSource';
export type {
  LocalFileFingerprintState,
  MediaSource,
  MediaSourceKind,
  MediaSourceLocalMetadata,
  MediaSourceOnlineMetadata,
  OnlineMediaEmbedSupport,
} from './entities/MediaSource';
export {
  isTranscriptActive,
  isValidUtf16ScalarBoundary,
  validateSegmentBackedOccurrenceSpan,
} from './entities/Transcript';
export type {
  OccurrenceSpanValidationResult,
  Transcript,
  TranscriptFormat,
  TranscriptLanguage,
  TranscriptOrigin,
  TranscriptSegment,
} from './entities/Transcript';
export type {
  AIConsentRecord,
  AIJob,
  AIJobStatus,
  AIJobType,
} from './entities/AIJob';

export type {CefrLevel} from './value-objects/CefrLevel';
export {CEFR_LEVELS} from './value-objects/CefrLevel';
export type {
  ArchiveMetadata,
  FsrsCardState,
  FsrsSchedulingSnapshot,
  ReviewGrade,
} from './value-objects/FsrsCardState';
export {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  FSRS_CARD_STATES,
  REVIEW_GRADES,
} from './value-objects/FsrsCardState';
export type {LocaleConfig, TextDirection, UiLocale} from './value-objects/Locale';
export {DEFAULT_LOCALE_CONFIG} from './value-objects/Locale';
export type {
  GuestCleanupDecisionReason,
  MigrationCheckpoint,
  MigrationEntityScope,
  MigrationStatus,
  MigrationVerificationInput,
  MigrationVerificationSummary,
} from './value-objects/MigrationTypes';
export {
  createMigrationVerificationSummary,
  evaluateGuestCleanupDecision,
  MIGRATION_ENTITY_SCOPES,
  MIGRATION_STATUSES,
} from './value-objects/MigrationTypes';

export type {AuthIntentResult, IAuthRepository} from './repositories/IAuthRepository';
export type {
  IWorkspaceRepository,
  WorkspacePreferences,
} from './repositories/IWorkspaceRepository';
export type {IVocabularyRepository} from './repositories/IVocabularyRepository';
export {VocabularyCaptureError} from './repositories/IVocabularyCaptureRepository';
export type {
  AddOccurrenceToVocabularyInput,
  CaptureVocabularyWithOccurrenceInput,
  ExistingSensePolicy,
  IVocabularyCaptureRepository,
  PersistedVocabularyCapture,
  PersistedVocabularyOccurrenceAttachment,
  VocabularyCaptureEntityStatus,
  VocabularyCaptureErrorCode,
} from './repositories/IVocabularyCaptureRepository';
export type {IDeckRepository} from './repositories/IDeckRepository';
export type {
  CreateFlashcardWithSchedulingStateInput,
  CreateFlashcardWithSchedulingStateResult,
  IFlashcardRepository,
  RecordReviewAtomicallyInput,
  RecordReviewAtomicallyResult,
  RecoverSchedulingProjectionAtomicallyInput,
  RecoverSchedulingProjectionAtomicallyResult,
  ResetFlashcardSchedulingAtomicallyInput,
  ResetFlashcardSchedulingAtomicallyResult,
  VerifiedLearningStepLookup,
} from './repositories/IFlashcardRepository';
export type {ISchedulingResetEventRepository} from './repositories/ISchedulingResetEventRepository';
export type {IMediaSourceRepository} from './repositories/IMediaSourceRepository';
export type {
  CreatedTranscriptVersion,
  ITranscriptRepository,
} from './repositories/ITranscriptRepository';
export type {ITranscriptSegmentRepository} from './repositories/ITranscriptSegmentRepository';
export {TranscriptImportConflictError} from './repositories/ITranscriptImportRepository';
export type {
  AtomicTranscriptImportInput,
  DuplicateMediaSourcePolicy,
  DuplicateTranscriptPolicy,
  ITranscriptImportRepository,
  PersistedTranscriptImport,
  TranscriptImportConflictCode,
  TranscriptImportPersistenceStatus,
  TranscriptImportRepositoryTarget,
} from './repositories/ITranscriptImportRepository';
export type {
  IStorageService,
  StorageErrorCode,
  StorageHealthStatus,
  StoragePersistenceStatus,
} from './services/IStorageService';
export type {IAiEnrichmentProvider} from './services/IAiEnrichmentProvider';
export type {
  GuestMigrationPlan,
  IGuestMigrationService,
} from './services/IGuestMigrationService';
export {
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
  FSRS6_MAX_DIFFICULTY,
  FSRS6_MAX_STABILITY,
  FSRS6_MIN_DIFFICULTY,
  FSRS6_MIN_STABILITY,
  FSRS6_RELEARNING_STEPS,
  FSRS6_REPLAY_FLOAT_TOLERANCE,
  FSRS6_SCHEDULER_CONFIG,
  Fsrs6ValidationError,
  getDueReviewQueueTierRank,
  isCardDue,
  isLegacyStage27StubReviewLog,
  normalizeFsrs6Timestamp,
  prepareNextResetEpoch,
  previewFsrs6Grades,
  replayFsrs6LearningStep,
  scheduleFsrs6Review,
  validateFsrs6TransitionOutput,
  validateResetEventChain,
  validateSchedulingResetEvent,
} from './services/Fsrs6Scheduler';
export type {
  CreateCanonicalResetEventInput,
  DueReviewQueuePriorityTier,
  DueReviewQueueSortKey,
  Fsrs6GradePreview,
  Fsrs6GradePreviewMap,
  Fsrs6IntervalMetadata,
  Fsrs6IntervalUnit,
  Fsrs6RecoveryAction,
  Fsrs6ReplayDiagnostic,
  Fsrs6ReplayDiagnosticCode,
  Fsrs6ReplayInvalidResult,
  Fsrs6ReplayRecoveryPlan,
  Fsrs6ReplayResult,
  Fsrs6ReplayValidResult,
  Fsrs6SchedulerConfig,
  Fsrs6ValidationErrorCode,
  PrepareNextResetEpochInput,
  PrepareNextResetEpochResult,
  PreviewFsrs6GradesInput,
  RawFsrs6TransitionCandidate,
  ReplayFsrs6LearningStepInput,
  ScheduleFsrs6ReviewInput,
  ScheduleFsrs6ReviewResult,
  ValidateResetEventChainResult,
  ValidateSchedulingResetEventResult,
} from './services/Fsrs6Scheduler';
