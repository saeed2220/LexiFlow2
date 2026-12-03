import type {ArchiveMetadata} from '../value-objects/FsrsCardState';

/**
 * Represents a collection of flashcards without owning lexical semantic definitions.
 */
export interface Deck {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly description: string;
  readonly mediaSourceId: string | null;
  readonly archive: ArchiveMetadata;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}
