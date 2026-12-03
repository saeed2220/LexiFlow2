import type {
  MigrationCheckpoint,
  MigrationEntityScope,
  MigrationVerificationSummary,
} from '../value-objects/MigrationTypes';

export interface GuestMigrationPlan {
  readonly migrationId: string;
  readonly idempotencyKey: string;
  readonly sourceWorkspaceId: string;
  readonly destinationUserId: string;
  readonly destinationWorkspaceId: string;
  readonly scopes: readonly MigrationEntityScope[];
}

/**
 * Contract for future non-destructive guest-to-account migration.
 * Local guest records must remain untouched until verification confirms transferred records.
 */
export interface IGuestMigrationService {
  getLatestCheckpoint(sourceWorkspaceId: string): Promise<MigrationCheckpoint | null>;
  verifyDestinationRecords(
    batchId: string,
    expectedCount: number,
  ): Promise<MigrationVerificationSummary>;
  canSafelyClearGuestSource(verification: MigrationVerificationSummary): boolean;
}
