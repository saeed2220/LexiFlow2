export type {
  AuthMode,
  AuthSessionState,
  UserProfile,
  Workspace,
  WorkspaceOwnershipMode,
} from './entities/User';
export type {LexicalForm} from './entities/LexicalForm';
export type {VocabularyCategory, VocabularyItem} from './entities/VocabularyItem';
export type {VocabularyOccurrence} from './entities/VocabularyOccurrence';
export type {Deck} from './entities/Deck';
export type {Flashcard} from './entities/Flashcard';
export {isFlashcardActive} from './entities/Flashcard';
export type {SchedulingState} from './entities/SchedulingState';
export type {ReviewLog} from './entities/ReviewLog';
export type {MediaSource, MediaSourceKind} from './entities/MediaSource';
export type {
  Transcript,
  TranscriptFormat,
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
export type {IVocabularyRepository} from './repositories/IVocabularyRepository';
export type {IDeckRepository} from './repositories/IDeckRepository';
export type {IFlashcardRepository} from './repositories/IFlashcardRepository';
export type {IStorageService} from './services/IStorageService';
export type {IAiEnrichmentProvider} from './services/IAiEnrichmentProvider';
export type {
  GuestMigrationPlan,
  IGuestMigrationService,
} from './services/IGuestMigrationService';
