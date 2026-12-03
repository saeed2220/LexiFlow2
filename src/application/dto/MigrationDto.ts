import {z} from 'zod';
import {
  MIGRATION_ENTITY_SCOPES,
  MIGRATION_STATUSES,
  type MigrationCheckpoint,
  type MigrationVerificationSummary,
} from '../../domain';

export const migrationDeduplicationRuleSchema = z.object({
  lexicalFormStrategy: z.literal('match-normalized-form'),
  vocabularyItemStrategy: z.literal('match-lexical-and-sense'),
  flashcardStrategy: z.literal('one-active-per-vocabulary-deck'),
  reviewLogStrategy: z.literal('append-unique-event-id'),
});

export const guestMigrationRequestSchema = z.object({
  migrationId: z.string().min(1),
  idempotencyKey: z.string().min(8),
  sourceWorkspaceId: z.string().min(1),
  destinationUserId: z.string().min(1),
  destinationWorkspaceId: z.string().min(1),
  scopes: z.array(z.enum(MIGRATION_ENTITY_SCOPES)).min(1),
  deduplication: migrationDeduplicationRuleSchema,
});

export const migrationBatchResultSchema = z.object({
  migrationId: z.string().min(1),
  batchId: z.string().min(1),
  idempotencyKey: z.string().min(8),
  status: z.enum(MIGRATION_STATUSES),
  transferredCount: z.number().int().nonnegative(),
  deduplicatedCount: z.number().int().nonnegative(),
  failedRecordIds: z.array(z.string()),
  retryable: z.boolean(),
});

export const migrationVerificationSummarySchema = z.object({
  batchId: z.string().min(1),
  expectedCount: z.number().int().nonnegative(),
  verifiedCount: z.number().int().nonnegative(),
  verified: z.boolean(),
  verifiedAtIso: z.string().nullable(),
  canClearGuestSource: z.boolean(),
  cleanupDecisionReason: z.enum([
    'authorized',
    'missing-batch-id',
    'verification-failed',
    'empty-expected-count',
    'count-mismatch',
    'missing-verification-timestamp',
  ]),
});

export type MigrationDeduplicationRuleDto = z.infer<
  typeof migrationDeduplicationRuleSchema
>;
export type GuestMigrationRequestDto = z.infer<
  typeof guestMigrationRequestSchema
>;
export type MigrationBatchResultDto = z.infer<
  typeof migrationBatchResultSchema
>;
export type MigrationVerificationSummaryDto = z.infer<
  typeof migrationVerificationSummarySchema
>;

export interface GuestMigrationContractState {
  readonly checkpoint: MigrationCheckpoint | null;
  readonly verification: MigrationVerificationSummary | null;
  readonly canClearLocalGuestData: boolean;
}
