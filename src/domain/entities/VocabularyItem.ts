import type {CefrLevel} from '../value-objects/CefrLevel';
import type {ArchiveMetadata} from '../value-objects/FsrsCardState';

export const VOCABULARY_CATEGORIES = [
  'word',
  'phrasal-verb',
  'idiom',
  'collocation',
] as const;

export type VocabularyCategory = (typeof VOCABULARY_CATEGORIES)[number];

/**
 * Represents one semantic vocabulary unit linked to a LexicalForm.
 * Intentionally decoupled from Deck membership and FSRS scheduling state.
 */
export interface VocabularyItem {
  readonly id: string;
  readonly workspaceId: string;
  readonly lexicalFormId: string;
  readonly senseIndex: number;
  readonly partOfSpeech: string;
  readonly persianMeaning: string;
  readonly category: VocabularyCategory;
  readonly cefrLevel: CefrLevel;
  readonly usageNoteFa: string | null;
  readonly archive: ArchiveMetadata;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}
