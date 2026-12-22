import type {SchedulingResetEvent} from '../entities/SchedulingResetEvent';

/**
 * Strictly append-only repository contract for immutable FSRS-6 scheduling
 * epoch reset audit events (`schedulingResetEvents`).
 *
 * Exposes NO update, put, delete, or clear methods.
 */
export interface ISchedulingResetEventRepository {
  listByFlashcard(
    workspaceId: string,
    flashcardId: string,
  ): Promise<readonly SchedulingResetEvent[]>;
  listByFlashcardIds(
    workspaceId: string,
    flashcardIds: readonly string[],
  ): Promise<readonly SchedulingResetEvent[]>;
  listByWorkspace(
    workspaceId: string,
  ): Promise<readonly SchedulingResetEvent[]>;
  append(event: SchedulingResetEvent): Promise<SchedulingResetEvent>;
}
