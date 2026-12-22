import type {Deck} from '../entities/Deck';

export interface IDeckRepository {
  listByWorkspace(workspaceId: string): Promise<readonly Deck[]>;
  listActiveByWorkspace(workspaceId: string): Promise<readonly Deck[]>;
  findById(id: string): Promise<Deck | null>;
  findByWorkspaceAndId(workspaceId: string, deckId: string): Promise<Deck | null>;
  saveDeck(deck: Deck): Promise<Deck>;
  archiveDeck(
    workspaceId: string,
    deckId: string,
    archivedAtIso: string,
  ): Promise<Deck | null>;
}
