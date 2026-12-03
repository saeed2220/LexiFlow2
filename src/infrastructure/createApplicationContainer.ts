import {
  GuestMigrationContractUseCase,
  PreviewAuthSessionUseCase,
  type ApplicationContainer,
} from '../application';
import {PlaceholderAiProvider} from './ai/PlaceholderAiProvider';
import {PlaceholderLocalStorageService} from './database/PlaceholderLocalStorageService';
import {PlaceholderAuthRepository} from './repositories/PlaceholderAuthRepository';
import {
  PlaceholderDeckRepository,
  PlaceholderFlashcardRepository,
  PlaceholderVocabularyRepository,
} from './repositories/PlaceholderStudyRepositories';
import {PlaceholderGuestMigrationService} from './sync/PlaceholderGuestMigrationService';

export function createApplicationContainer(): ApplicationContainer {
  const authRepository = new PlaceholderAuthRepository();
  const vocabularyRepository = new PlaceholderVocabularyRepository();
  const deckRepository = new PlaceholderDeckRepository();
  const flashcardRepository = new PlaceholderFlashcardRepository();
  const storageService = new PlaceholderLocalStorageService();
  const aiProvider = new PlaceholderAiProvider();
  const guestMigrationService = new PlaceholderGuestMigrationService();

  return {
    previewAuthSessionUseCase: new PreviewAuthSessionUseCase(authRepository),
    guestMigrationContractUseCase: new GuestMigrationContractUseCase(
      guestMigrationService,
    ),
    vocabularyRepository,
    deckRepository,
    flashcardRepository,
    storageService,
    aiProvider,
    guestMigrationService,
  };
}
