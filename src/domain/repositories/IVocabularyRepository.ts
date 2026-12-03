import type {LexicalForm} from '../entities/LexicalForm';
import type {VocabularyItem} from '../entities/VocabularyItem';
import type {VocabularyOccurrence} from '../entities/VocabularyOccurrence';

export interface IVocabularyRepository {
  listByWorkspace(workspaceId: string): Promise<readonly VocabularyItem[]>;
  findById(id: string): Promise<VocabularyItem | null>;
  findLexicalFormByNormalized(normalizedForm: string): Promise<LexicalForm | null>;
  listOccurrencesByVocabularyItem(
    vocabularyItemId: string,
  ): Promise<readonly VocabularyOccurrence[]>;
}
