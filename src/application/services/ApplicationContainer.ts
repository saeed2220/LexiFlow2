import type {
  IAiEnrichmentProvider,
  IDeckRepository,
  IFlashcardRepository,
  IGuestMigrationService,
  IStorageService,
  IVocabularyRepository,
} from '../../domain';
import type {GuestMigrationContractUseCase} from '../use-cases/GuestMigrationContract';
import type {PreviewAuthSessionUseCase} from '../use-cases/PreviewAuthSessionUseCase';

export interface ApplicationContainer {
  readonly previewAuthSessionUseCase: PreviewAuthSessionUseCase;
  readonly guestMigrationContractUseCase: GuestMigrationContractUseCase;
  readonly vocabularyRepository: IVocabularyRepository;
  readonly deckRepository: IDeckRepository;
  readonly flashcardRepository: IFlashcardRepository;
  readonly storageService: IStorageService;
  readonly aiProvider: IAiEnrichmentProvider;
  readonly guestMigrationService: IGuestMigrationService;
}
