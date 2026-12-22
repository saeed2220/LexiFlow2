import {
  DeckUseCase,
  FlashcardUseCase,
  GuestMigrationContractUseCase,
  GuestSessionUseCase,
  LocalBackupUseCase,
  MediaLibraryUseCase,
  PreviewAuthSessionUseCase,
  ReviewUseCase,
  StudyAnalyticsUseCase,
  TranscriptImportUseCase,
  VerifiedLearningStepCache,
  VocabularyTranscriptUseCase,
  VocabularyUseCase,
  type ApplicationContainer,
} from '../application';
import {PlaceholderAiProvider} from './ai/PlaceholderAiProvider';
import {IndexedDbLocalBackupService} from './backup/IndexedDbLocalBackupService';
import {
  BrowserIdGenerator,
  IndexedDbClient,
  IndexedDbStorageService,
  IndexedDbUnitOfWork,
} from './database';
import {IndexedDbAuthRepository} from './repositories/IndexedDbAuthRepository';
import {IndexedDbDeckRepository} from './repositories/IndexedDbDeckRepository';
import {IndexedDbFlashcardRepository} from './repositories/IndexedDbFlashcardRepository';
import {IndexedDbMediaSourceRepository} from './repositories/IndexedDbMediaSourceRepository';
import {IndexedDbReviewLogRepository} from './repositories/IndexedDbReviewLogRepository';
import {IndexedDbSchedulingResetEventRepository} from './repositories/IndexedDbSchedulingResetEventRepository';
import {IndexedDbSchedulingStateRepository} from './repositories/IndexedDbSchedulingStateRepository';
import {IndexedDbTranscriptImportRepository} from './repositories/IndexedDbTranscriptImportRepository';
import {IndexedDbTranscriptRepository} from './repositories/IndexedDbTranscriptRepository';
import {IndexedDbTranscriptSegmentRepository} from './repositories/IndexedDbTranscriptSegmentRepository';
import {IndexedDbVocabularyCaptureRepository} from './repositories/IndexedDbVocabularyCaptureRepository';
import {IndexedDbVocabularyRepository} from './repositories/IndexedDbVocabularyRepository';
import {IndexedDbWorkspaceRepository} from './repositories/IndexedDbWorkspaceRepository';
import {WebCryptoPartialFileFingerprintService} from './media/WebCryptoPartialFileFingerprintService';
import {CompositeTranscriptParserService} from './parsers/CompositeTranscriptParserService';
import {WebCryptoTranscriptContentHashService} from './parsers/WebCryptoTranscriptContentHashService';
import {PlaceholderGuestMigrationService} from './sync/PlaceholderGuestMigrationService';

export interface CreateApplicationContainerOptions {
  readonly indexedDbFactory?: IDBFactory | null;
  readonly dbName?: string;
  readonly blockedTimeoutMs?: number;
}

export function createApplicationContainer(
  options: CreateApplicationContainerOptions = {},
): ApplicationContainer {
  const dbClient = new IndexedDbClient({
    indexedDbFactory: options.indexedDbFactory,
    dbName: options.dbName,
    blockedTimeoutMs: options.blockedTimeoutMs,
  });

  const storageService = new IndexedDbStorageService(dbClient);
  const unitOfWork = new IndexedDbUnitOfWork(dbClient);
  const idGenerator = new BrowserIdGenerator();
  const learningStepCache = new VerifiedLearningStepCache();

  const workspaceRepository = new IndexedDbWorkspaceRepository(unitOfWork);
  const authRepository = new IndexedDbAuthRepository(unitOfWork, idGenerator);

  const vocabularyRepository = new IndexedDbVocabularyRepository(unitOfWork);
  const vocabularyCaptureRepository = new IndexedDbVocabularyCaptureRepository(
    unitOfWork,
  );
  const deckRepository = new IndexedDbDeckRepository(unitOfWork);
  const schedulingStateRepository = new IndexedDbSchedulingStateRepository(
    unitOfWork,
  );
  const reviewLogRepository = new IndexedDbReviewLogRepository(unitOfWork);
  const schedulingResetEventRepository =
    new IndexedDbSchedulingResetEventRepository(unitOfWork);
  const flashcardRepository = new IndexedDbFlashcardRepository(
    unitOfWork,
    schedulingStateRepository,
    reviewLogRepository,
    schedulingResetEventRepository,
  );
  const mediaSourceRepository = new IndexedDbMediaSourceRepository(unitOfWork);
  const transcriptRepository = new IndexedDbTranscriptRepository(unitOfWork);
  const transcriptSegmentRepository =
    new IndexedDbTranscriptSegmentRepository(unitOfWork);
  const transcriptImportRepository = new IndexedDbTranscriptImportRepository(
    unitOfWork,
  );
  const localFileFingerprintService =
    new WebCryptoPartialFileFingerprintService();
  const transcriptContentHashService =
    new WebCryptoTranscriptContentHashService();
  const transcriptParserService = new CompositeTranscriptParserService(
    transcriptContentHashService,
  );
  const localBackupService = new IndexedDbLocalBackupService(unitOfWork, {
    onBackupImported: () => {
      learningStepCache.clear();
    },
  });
  const aiProvider = new PlaceholderAiProvider();
  const guestMigrationService = new PlaceholderGuestMigrationService();

  const previewAuthSessionUseCase = new PreviewAuthSessionUseCase(
    authRepository,
  );
  const guestSessionUseCase = new GuestSessionUseCase({
    authRepository,
    workspaceRepository,
    storageService,
  });
  const guestMigrationContractUseCase = new GuestMigrationContractUseCase(
    guestMigrationService,
  );
  const localBackupUseCase = new LocalBackupUseCase({
    localBackupService,
  });
  const vocabularyUseCase = new VocabularyUseCase({
    authRepository,
    vocabularyRepository,
    flashcardRepository,
    idGenerator,
  });
  const deckUseCase = new DeckUseCase({
    authRepository,
    deckRepository,
    flashcardRepository,
    idGenerator,
  });
  const flashcardUseCase = new FlashcardUseCase({
    authRepository,
    flashcardRepository,
    deckRepository,
    vocabularyRepository,
    idGenerator,
  });
  const reviewUseCase = new ReviewUseCase({
    authRepository,
    flashcardRepository,
    deckRepository,
    vocabularyRepository,
    idGenerator,
    learningStepCache,
  });
  const studyAnalyticsUseCase = new StudyAnalyticsUseCase({
    authRepository,
    vocabularyRepository,
    deckRepository,
    flashcardRepository,
    mediaSourceRepository,
    transcriptRepository,
    reviewUseCase,
  });
  const transcriptImportUseCase = new TranscriptImportUseCase({
    authRepository,
    transcriptParserService,
    localFileFingerprintService,
    transcriptImportRepository,
    idGenerator,
  });
  const mediaLibraryUseCase = new MediaLibraryUseCase({
    authRepository,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    deckRepository,
    vocabularyRepository,
  });
  const vocabularyTranscriptUseCase = new VocabularyTranscriptUseCase({
    authRepository,
    vocabularyRepository,
    vocabularyCaptureRepository,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    idGenerator,
  });

  return {
    previewAuthSessionUseCase,
    guestSessionUseCase,
    guestMigrationContractUseCase,
    localBackupUseCase,
    vocabularyUseCase,
    vocabularyTranscriptUseCase,
    deckUseCase,
    flashcardUseCase,
    reviewUseCase,
    studyAnalyticsUseCase,
    transcriptImportUseCase,
    mediaLibraryUseCase,
    workspaceRepository,
    vocabularyRepository,
    vocabularyCaptureRepository,
    deckRepository,
    flashcardRepository,
    schedulingResetEventRepository,
    mediaSourceRepository,
    transcriptRepository,
    transcriptSegmentRepository,
    transcriptImportRepository,
    localFileFingerprintService,
    transcriptContentHashService,
    transcriptParserService,
    storageService,
    aiProvider,
    guestMigrationService,
    idGenerator,
    unitOfWork,
    learningStepCache,
  };
}
