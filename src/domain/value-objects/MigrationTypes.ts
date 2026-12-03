export const MIGRATION_STATUSES = [
  'idle',
  'preparing',
  'transferring',
  'verifying',
  'completed',
  'failed',
] as const;

export type MigrationStatus = (typeof MIGRATION_STATUSES)[number];

export const MIGRATION_ENTITY_SCOPES = [
  'decks',
  'lexicalForms',
  'vocabularyItems',
  'occurrences',
  'flashcards',
  'schedulingStates',
  'reviewLogs',
] as const;

export type MigrationEntityScope = (typeof MIGRATION_ENTITY_SCOPES)[number];

export type GuestCleanupDecisionReason =
  | 'authorized'
  | 'missing-batch-id'
  | 'verification-failed'
  | 'empty-expected-count'
  | 'count-mismatch'
  | 'missing-verification-timestamp';

export interface MigrationVerificationInput {
  readonly batchId: string;
  readonly expectedCount: number;
  readonly verifiedCount: number;
  readonly verified: boolean;
  readonly verifiedAtIso: string | null;
}

export interface MigrationVerificationSummary extends MigrationVerificationInput {
  readonly canClearGuestSource: boolean;
  readonly cleanupDecisionReason: GuestCleanupDecisionReason;
}

export function evaluateGuestCleanupDecision(
  verification: MigrationVerificationInput,
): {
  readonly canClearGuestSource: boolean;
  readonly cleanupDecisionReason: GuestCleanupDecisionReason;
} {
  if (verification.batchId.trim().length === 0) {
    return {
      canClearGuestSource: false,
      cleanupDecisionReason: 'missing-batch-id',
    };
  }
  if (!verification.verified) {
    return {
      canClearGuestSource: false,
      cleanupDecisionReason: 'verification-failed',
    };
  }
  if (
    !Number.isInteger(verification.expectedCount) ||
    verification.expectedCount <= 0
  ) {
    return {
      canClearGuestSource: false,
      cleanupDecisionReason: 'empty-expected-count',
    };
  }
  if (
    !Number.isInteger(verification.verifiedCount) ||
    verification.verifiedCount !== verification.expectedCount
  ) {
    return {
      canClearGuestSource: false,
      cleanupDecisionReason: 'count-mismatch',
    };
  }
  if (
    verification.verifiedAtIso === null ||
    verification.verifiedAtIso.trim().length === 0
  ) {
    return {
      canClearGuestSource: false,
      cleanupDecisionReason: 'missing-verification-timestamp',
    };
  }

  return {
    canClearGuestSource: true,
    cleanupDecisionReason: 'authorized',
  };
}

export function createMigrationVerificationSummary(
  input: MigrationVerificationInput,
): MigrationVerificationSummary {
  const decision = evaluateGuestCleanupDecision(input);
  return {
    ...input,
    canClearGuestSource: decision.canClearGuestSource,
    cleanupDecisionReason: decision.cleanupDecisionReason,
  };
}

export interface MigrationCheckpoint {
  readonly migrationId: string;
  readonly idempotencyKey: string;
  readonly status: MigrationStatus;
  readonly lastCompletedScope: MigrationEntityScope | null;
  readonly processedRecordCount: number;
  readonly totalRecordCount: number;
  readonly updatedAtIso: string;
}
