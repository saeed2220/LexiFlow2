import {
  evaluateGuestCleanupDecision,
  type GuestMigrationPlan,
  type IGuestMigrationService,
  type MigrationCheckpoint,
  type MigrationVerificationSummary,
} from '../../domain';
import type {
  GuestMigrationContractState,
  MigrationBatchResultDto,
} from '../dto/MigrationDto';

/**
 * Contract-only application boundary for future guest-to-account migration.
 * Does NOT perform data transfer, IndexedDB reads, or Supabase writes in Phase 1.
 */
export interface IGuestMigrationOrchestrator {
  inspectContractState(
    sourceWorkspaceId: string,
  ): Promise<GuestMigrationContractState>;
  prepareResumablePlan(
    plan: GuestMigrationPlan,
    checkpoint: MigrationCheckpoint | null,
  ): GuestMigrationPlan;
  evaluateBatchRetry(batchResult: MigrationBatchResultDto): boolean;
  verifyBeforeGuestCleanup(
    batchId: string,
    expectedCount: number,
  ): Promise<MigrationVerificationSummary>;
}

export class GuestMigrationContractUseCase
  implements IGuestMigrationOrchestrator
{
  private readonly migrationService: IGuestMigrationService;

  constructor(migrationService: IGuestMigrationService) {
    this.migrationService = migrationService;
  }

  public async inspectContractState(
    sourceWorkspaceId: string,
  ): Promise<GuestMigrationContractState> {
    const checkpoint =
      await this.migrationService.getLatestCheckpoint(sourceWorkspaceId);
    return {
      checkpoint,
      verification: null,
      canClearLocalGuestData: false,
    };
  }

  public prepareResumablePlan(
    plan: GuestMigrationPlan,
    checkpoint: MigrationCheckpoint | null,
  ): GuestMigrationPlan {
    if (!checkpoint || !checkpoint.lastCompletedScope) {
      return plan;
    }
    const lastIndex = plan.scopes.indexOf(checkpoint.lastCompletedScope);
    if (lastIndex < 0) {
      return plan;
    }
    return {
      ...plan,
      idempotencyKey: checkpoint.idempotencyKey,
      scopes: plan.scopes.slice(lastIndex + 1),
    };
  }

  public evaluateBatchRetry(batchResult: MigrationBatchResultDto): boolean {
    return batchResult.retryable && batchResult.failedRecordIds.length > 0;
  }

  public async verifyBeforeGuestCleanup(
    batchId: string,
    expectedCount: number,
  ): Promise<MigrationVerificationSummary> {
    const verification = await this.migrationService.verifyDestinationRecords(
      batchId,
      expectedCount,
    );
    const decision = evaluateGuestCleanupDecision({
      batchId: verification.batchId,
      expectedCount,
      verifiedCount: verification.verifiedCount,
      verified: verification.verified,
      verifiedAtIso: verification.verifiedAtIso,
    });
    const serviceAuthorized =
      this.migrationService.canSafelyClearGuestSource(verification);

    return {
      ...verification,
      expectedCount,
      canClearGuestSource: decision.canClearGuestSource && serviceAuthorized,
      cleanupDecisionReason: decision.cleanupDecisionReason,
    };
  }
}
