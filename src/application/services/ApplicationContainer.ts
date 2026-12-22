import type {
  IAiEnrichmentProvider,
  IDeckRepository,
  IFlashcardRepository,
  IGuestMigrationService,
  IMediaSourceRepository,
  ISchedulingResetEventRepository,
  IStorageService,
  ITranscriptImportRepository,
  ITranscriptRepository,
  ITranscriptSegmentRepository,
  IVocabularyCaptureRepository,
  IVocabularyRepository,
  IWorkspaceRepository,
} from '../../domain';
import type {DeckUseCase} from '../use-cases/DeckUseCase';
import type {FlashcardUseCase} from '../use-cases/FlashcardUseCase';
import type {GuestMigrationContractUseCase} from '../use-cases/GuestMigrationContract';
import type {GuestSessionUseCase} from '../use-cases/GuestSessionUseCase';
import type {LocalBackupUseCase} from '../use-cases/LocalBackupUseCase';
import type {MediaLibraryUseCase} from '../use-cases/MediaLibraryUseCase';
import type {PreviewAuthSessionUseCase} from '../use-cases/PreviewAuthSessionUseCase';
import type {ReviewUseCase} from '../use-cases/ReviewUseCase';
import type {StudyAnalyticsUseCase} from '../use-cases/StudyAnalyticsUseCase';
import type {TranscriptImportUseCase} from '../use-cases/TranscriptImportUseCase';
import type {VocabularyTranscriptUseCase} from '../use-cases/VocabularyTranscriptUseCase';
import type {VocabularyUseCase} from '../use-cases/VocabularyUseCase';
import type {IIdGenerator} from './IIdGenerator';
import type {ILocalFileFingerprintService} from './ILocalFileFingerprintService';
import type {ITranscriptContentHashService} from './ITranscriptContentHashService';
import type {ITranscriptParserService} from './ITranscriptParserService';
import type {IUnitOfWork} from './IUnitOfWork';
import type {VerifiedLearningStepCache} from './VerifiedLearningStepCache';

export interface ApplicationContainer {
  readonly previewAuthSessionUseCase: PreviewAuthSessionUseCase;
  readonly guestSessionUseCase: GuestSessionUseCase;
  readonly guestMigrationContractUseCase: GuestMigrationContractUseCase;
  readonly localBackupUseCase: LocalBackupUseCase;
  readonly vocabularyUseCase: VocabularyUseCase;
  readonly vocabularyTranscriptUseCase: VocabularyTranscriptUseCase;
  readonly deckUseCase: DeckUseCase;
  readonly flashcardUseCase: FlashcardUseCase;
  readonly reviewUseCase: ReviewUseCase;
  readonly studyAnalyticsUseCase: StudyAnalyticsUseCase;
  readonly transcriptImportUseCase: TranscriptImportUseCase;
  readonly mediaLibraryUseCase: MediaLibraryUseCase;
  readonly workspaceRepository: IWorkspaceRepository;
  readonly vocabularyRepository: IVocabularyRepository;
  readonly vocabularyCaptureRepository: IVocabularyCaptureRepository;
  readonly deckRepository: IDeckRepository;
  readonly flashcardRepository: IFlashcardRepository;
  readonly schedulingResetEventRepository: ISchedulingResetEventRepository;
  readonly mediaSourceRepository: IMediaSourceRepository;
  readonly transcriptRepository: ITranscriptRepository;
  readonly transcriptSegmentRepository: ITranscriptSegmentRepository;
  readonly transcriptImportRepository: ITranscriptImportRepository;
  readonly localFileFingerprintService: ILocalFileFingerprintService;
  readonly transcriptContentHashService: ITranscriptContentHashService;
  readonly transcriptParserService: ITranscriptParserService;
  readonly storageService: IStorageService;
  readonly aiProvider: IAiEnrichmentProvider;
  readonly guestMigrationService: IGuestMigrationService;
  readonly idGenerator: IIdGenerator;
  readonly unitOfWork: IUnitOfWork;
  readonly learningStepCache: VerifiedLearningStepCache;
}
