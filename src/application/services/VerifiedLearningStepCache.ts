import {isValidSchedulingEpoch} from '../../domain';

/**
 * Per-session in-memory cache for verified FSRS-6 `'learning'` replay outcomes.
 *
 * Security & Integrity invariants:
 * - Strictly non-persistent (never written to IndexedDB or localStorage).
 * - Caches ONLY verified `'learning'` state replay results (`0 | 1`).
 * - Keyed by `(flashcardId, schedulingState.updatedAtIso, schedulingState.schedulingEpoch)`:
 *   hits require an exact match against the live persisted `SchedulingState.updatedAtIso`
 *   and `schedulingEpoch` inside the active transaction and never bypass transactional checks.
 * - Invalidated after successful review, recovery, or reset writes and cleared after backup imports.
 */
interface CachedLearningStepEntry {
  readonly updatedAtIso: string;
  readonly schedulingEpoch: number;
  readonly learningStep: number;
}

export class VerifiedLearningStepCache {
  private readonly entries = new Map<string, CachedLearningStepEntry>();

  public getVerifiedLearningStep(
    flashcardId: string,
    liveSchedulingUpdatedAtIso: string,
    liveSchedulingEpoch: number,
  ): number | null {
    if (!isValidSchedulingEpoch(liveSchedulingEpoch)) {
      return null;
    }
    const entry = this.entries.get(flashcardId);
    if (entry === undefined) {
      return null;
    }
    if (
      entry.updatedAtIso !== liveSchedulingUpdatedAtIso ||
      entry.schedulingEpoch !== liveSchedulingEpoch
    ) {
      return null;
    }
    return entry.learningStep;
  }

  public setVerifiedLearningStep(
    flashcardId: string,
    verifiedSchedulingUpdatedAtIso: string,
    schedulingEpoch: number,
    learningStep: number,
  ): void {
    if (
      flashcardId.trim().length === 0 ||
      verifiedSchedulingUpdatedAtIso.trim().length === 0 ||
      !isValidSchedulingEpoch(schedulingEpoch) ||
      !Number.isInteger(learningStep) ||
      learningStep < 0 ||
      learningStep > 1
    ) {
      return;
    }
    this.entries.set(flashcardId, {
      updatedAtIso: verifiedSchedulingUpdatedAtIso,
      schedulingEpoch,
      learningStep,
    });
  }

  public invalidateFlashcard(flashcardId: string): void {
    this.entries.delete(flashcardId);
  }

  public clear(): void {
    this.entries.clear();
  }

  public size(): number {
    return this.entries.size;
  }
}
