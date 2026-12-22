import type {Fsrs6ReplayDiagnosticCode} from '../services/Fsrs6Scheduler';
import type {FsrsSchedulingSnapshot} from '../value-objects/FsrsCardState';

export const SCHEDULING_RESET_REASONS = [
  'corruption-repair-reset',
  'user-confirmed-reset',
] as const;

export type SchedulingResetReason = (typeof SCHEDULING_RESET_REASONS)[number];

export const PREVIOUS_SNAPSHOT_CAPTURE_STATUSES = [
  'captured',
  'missing-state',
  'corrupt-omitted',
] as const;

export type PreviousSnapshotCaptureStatus =
  (typeof PREVIOUS_SNAPSHOT_CAPTURE_STATUSES)[number];

/**
 * Immutable, append-only Domain audit record for a confirmed FSRS-6 scheduling
 * epoch reset (`previousEpoch -> previousEpoch + 1`).
 *
 * Pre-reset `ReviewLog` records remain untouched in their prior epochs, and
 * raw corrupt snapshot data is never stored inside this entity.
 */
export interface SchedulingResetEvent {
  readonly id: string;
  readonly workspaceId: string;
  readonly flashcardId: string;
  readonly previousEpoch: number;
  readonly newEpoch: number;
  readonly reason: SchedulingResetReason;
  readonly diagnosticCode: Fsrs6ReplayDiagnosticCode | null;
  readonly occurredAtIso: string;
  readonly previousSchedulingUpdatedAtIso: string | null;
  readonly previousSnapshotStatus: PreviousSnapshotCaptureStatus;
  readonly previousSnapshot: FsrsSchedulingSnapshot | null;
  readonly resetSnapshot: FsrsSchedulingSnapshot;
}

export function isValidSchedulingEpoch(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isValidPositiveSchedulingEpoch(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export function canIncrementSchedulingEpoch(previousEpoch: unknown): boolean {
  return (
    isValidSchedulingEpoch(previousEpoch) &&
    previousEpoch < Number.MAX_SAFE_INTEGER
  );
}
