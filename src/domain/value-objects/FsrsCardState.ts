export const FSRS_CARD_STATES = [
  'new',
  'learning',
  'review',
  'relearning',
] as const;

export type FsrsCardState = (typeof FSRS_CARD_STATES)[number];

export const REVIEW_GRADES = ['again', 'hard', 'good', 'easy'] as const;

export type ReviewGrade = (typeof REVIEW_GRADES)[number];

export interface FsrsSchedulingSnapshot {
  readonly state: FsrsCardState;
  readonly stability: number;
  readonly difficulty: number;
  readonly elapsedDays: number;
  readonly scheduledDays: number;
  readonly reps: number;
  readonly lapses: number;
  readonly dueAtIso: string;
  readonly lastReviewAtIso: string | null;
}

export type ArchiveMetadata =
  | {
      readonly isArchived: false;
      readonly archivedAtIso: null;
    }
  | {
      readonly isArchived: true;
      readonly archivedAtIso: string;
    };

export const ACTIVE_ARCHIVE_METADATA: ArchiveMetadata = {
  isArchived: false,
  archivedAtIso: null,
};

export function createArchivedMetadata(archivedAtIso: string): ArchiveMetadata {
  const trimmed = archivedAtIso.trim();
  if (trimmed.length === 0) {
    throw new Error('archivedAtIso must be a non-empty ISO timestamp');
  }
  return {
    isArchived: true,
    archivedAtIso: trimmed,
  };
}
