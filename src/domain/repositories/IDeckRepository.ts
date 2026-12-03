import type {Deck} from '../entities/Deck';

export interface IDeckRepository {
  listByWorkspace(workspaceId: string): Promise<readonly Deck[]>;
  findById(id: string): Promise<Deck | null>;
}
