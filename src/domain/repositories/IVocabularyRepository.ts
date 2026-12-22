import type {LexicalForm} from '../entities/LexicalForm';
import type {VocabularyItem} from '../entities/VocabularyItem';
import type {VocabularyOccurrence} from '../entities/VocabularyOccurrence';

export interface IVocabularyRepository {
  listByWorkspace(workspaceId: string): Promise<readonly VocabularyItem[]>;
  listActiveByWorkspace(workspaceId: string): Promise<readonly VocabularyItem[]>;
  findById(id: string): Promise<VocabularyItem | null>;
  findByWorkspaceAndLexicalSense(
    workspaceId: string,
    lexicalFormId: string,
    senseIndex: number,
  ): Promise<VocabularyItem | null>;
  findLexicalFormById(id: string): Promise<LexicalForm | null>;
  listLexicalFormsByIds(ids: readonly string[]): Promise<readonly LexicalForm[]>;
  findLexicalFormByNormalized(normalizedForm: string): Promise<LexicalForm | null>;
  saveLexicalForm(lexicalForm: LexicalForm): Promise<LexicalForm>;
  saveVocabularyItem(item: VocabularyItem): Promise<VocabularyItem>;
  archiveVocabularyItem(
    workspaceId: string,
    vocabularyItemId: string,
    archivedAtIso: string,
  ): Promise<VocabularyItem | null>;
  listOccurrencesByVocabularyItem(
    vocabularyItemId: string,
  ): Promise<readonly VocabularyOccurrence[]>;
  findOccurrenceById(id: string): Promise<VocabularyOccurrence | null>;
  listOccurrencesByWorkspace(
    workspaceId: string,
  ): Promise<readonly VocabularyOccurrence[]>;
  listOccurrencesByTranscript(
    workspaceId: string,
    transcriptId: string,
  ): Promise<readonly VocabularyOccurrence[]>;
  listOccurrencesBySegment(
    workspaceId: string,
    transcriptSegmentId: string,
  ): Promise<readonly VocabularyOccurrence[]>;
  saveOccurrence(occurrence: VocabularyOccurrence): Promise<VocabularyOccurrence>;
}
