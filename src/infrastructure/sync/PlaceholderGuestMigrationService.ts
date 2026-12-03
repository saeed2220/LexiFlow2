import {
  createMigrationVerificationSummary,
  evaluateGuestCleanupDecision,
  type IGuestMigrationService,
  type MigrationCheckpoint,
  type MigrationVerificationSummary,
} from '../../domain';

/**
 * Placeholder migration adapter for Phase 1 contracts.
 * Performs no real data transfer, IndexedDB reads, or Supabase writes.
 */
export class PlaceholderGuestMigrationService implements IGuestMigrationService {
  public async getLatestCheckpoint(
    _sourceWorkspaceId: string,
  ): Promise<MigrationCheckpoint | null> {
    return null;
  }

  public async verifyDestinationRecords(
    batchId: string,
    expectedCount: number,
  ): Promise<MigrationVerificationSummary> {
    return createMigrationVerificationSummary({
      batchId,
      expectedCount,
      verifiedCount: 0,
      verified: false,
      verifiedAtIso: null,
    });
  }

  public canSafelyClearGuestSource(
    verification: MigrationVerificationSummary,
  ): boolean {
    const decision = evaluateGuestCleanupDecision(verification);
    return (
      verification.canClearGuestSource &&
      decision.canClearGuestSource &&
      decision.cleanupDecisionReason === 'authorized'
    );
  }
}
