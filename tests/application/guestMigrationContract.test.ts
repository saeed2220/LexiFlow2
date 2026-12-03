import {describe, expect, it} from 'vitest';
import {
  GuestMigrationContractUseCase,
  guestMigrationRequestSchema,
  migrationBatchResultSchema,
  migrationVerificationSummarySchema,
} from '../../src/application';
import {
  createMigrationVerificationSummary,
  type IGuestMigrationService,
} from '../../src/domain';
import {PlaceholderGuestMigrationService} from '../../src/infrastructure/sync/PlaceholderGuestMigrationService';

describe('Guest-to-Account Migration Contracts', () => {
  it('prohibits clearing guest source data after placeholder or failed verification', async () => {
    const service = new PlaceholderGuestMigrationService();
    const useCase = new GuestMigrationContractUseCase(service);

    const verification = await useCase.verifyBeforeGuestCleanup('batch-1', 42);
    expect(verification.verified).toBe(false);
    expect(verification.verifiedCount).toBe(0);
    expect(verification.canClearGuestSource).toBe(false);
    expect(verification.cleanupDecisionReason).toBe('verification-failed');
    expect(service.canSafelyClearGuestSource(verification)).toBe(false);
  });

  it('prohibits guest cleanup when expectedCount is zero even if verified is true', async () => {
    const service = new PlaceholderGuestMigrationService();
    const summary = createMigrationVerificationSummary({
      batchId: 'batch-empty',
      expectedCount: 0,
      verifiedCount: 0,
      verified: true,
      verifiedAtIso: '2026-12-03T12:00:00.000Z',
    });

    expect(summary.canClearGuestSource).toBe(false);
    expect(summary.cleanupDecisionReason).toBe('empty-expected-count');
    expect(service.canSafelyClearGuestSource(summary)).toBe(false);
    expect(
      service.canSafelyClearGuestSource({
        ...summary,
        canClearGuestSource: true,
      }),
    ).toBe(false);

    const fakeService: IGuestMigrationService = {
      getLatestCheckpoint: async () => null,
      verifyDestinationRecords: async (batchId, expectedCount) => ({
        batchId,
        expectedCount,
        verifiedCount: 0,
        verified: true,
        verifiedAtIso: '2026-12-03T12:00:00.000Z',
        canClearGuestSource: true,
        cleanupDecisionReason: 'authorized',
      }),
      canSafelyClearGuestSource: () => true,
    };

    const guarded = await new GuestMigrationContractUseCase(
      fakeService,
    ).verifyBeforeGuestCleanup('batch-empty', 0);
    expect(guarded.canClearGuestSource).toBe(false);
    expect(guarded.cleanupDecisionReason).toBe('empty-expected-count');
  });

  it('prohibits guest cleanup after partial or inconsistent verification', () => {
    const service = new PlaceholderGuestMigrationService();

    const partial = createMigrationVerificationSummary({
      batchId: 'batch-partial',
      expectedCount: 42,
      verifiedCount: 41,
      verified: true,
      verifiedAtIso: '2026-12-03T12:00:00.000Z',
    });
    expect(partial.canClearGuestSource).toBe(false);
    expect(partial.cleanupDecisionReason).toBe('count-mismatch');
    expect(service.canSafelyClearGuestSource(partial)).toBe(false);

    const inconsistentTimestamp = createMigrationVerificationSummary({
      batchId: 'batch-no-ts',
      expectedCount: 42,
      verifiedCount: 42,
      verified: true,
      verifiedAtIso: null,
    });
    expect(inconsistentTimestamp.canClearGuestSource).toBe(false);
    expect(inconsistentTimestamp.cleanupDecisionReason).toBe(
      'missing-verification-timestamp',
    );
    expect(service.canSafelyClearGuestSource(inconsistentTimestamp)).toBe(false);
  });

  it('authorizes guest cleanup only after complete successful verification', () => {
    const service = new PlaceholderGuestMigrationService();
    const complete = createMigrationVerificationSummary({
      batchId: 'batch-1',
      expectedCount: 42,
      verifiedCount: 42,
      verified: true,
      verifiedAtIso: '2026-12-03T12:00:00.000Z',
    });

    expect(complete.canClearGuestSource).toBe(true);
    expect(complete.cleanupDecisionReason).toBe('authorized');
    expect(service.canSafelyClearGuestSource(complete)).toBe(true);
    expect(migrationVerificationSummarySchema.safeParse(complete).success).toBe(
      true,
    );
  });

  it('resumes migration plan only from remaining scopes using existing idempotency key', () => {
    const service = new PlaceholderGuestMigrationService();
    const useCase = new GuestMigrationContractUseCase(service);

    const resumed = useCase.prepareResumablePlan(
      {
        migrationId: 'mig-1',
        idempotencyKey: 'new-key-unused',
        sourceWorkspaceId: 'ws-guest',
        destinationUserId: 'user-1',
        destinationWorkspaceId: 'ws-cloud',
        scopes: ['decks', 'lexicalForms', 'vocabularyItems', 'flashcards'],
      },
      {
        migrationId: 'mig-1',
        idempotencyKey: 'idemp-key-12345',
        status: 'transferring',
        lastCompletedScope: 'lexicalForms',
        processedRecordCount: 15,
        totalRecordCount: 42,
        updatedAtIso: '2026-12-03T12:00:00.000Z',
      },
    );

    expect(resumed.idempotencyKey).toBe('idemp-key-12345');
    expect(resumed.scopes).toEqual(['vocabularyItems', 'flashcards']);
  });

  it('validates deduplication rules and retryable partial batch outcomes', () => {
    const parsedRequest = guestMigrationRequestSchema.safeParse({
      migrationId: 'mig-1',
      idempotencyKey: 'idemp-12345678',
      sourceWorkspaceId: 'ws-guest',
      destinationUserId: 'user-1',
      destinationWorkspaceId: 'ws-cloud',
      scopes: ['decks', 'vocabularyItems'],
      deduplication: {
        lexicalFormStrategy: 'match-normalized-form',
        vocabularyItemStrategy: 'match-lexical-and-sense',
        flashcardStrategy: 'one-active-per-vocabulary-deck',
        reviewLogStrategy: 'append-unique-event-id',
      },
    });
    expect(parsedRequest.success).toBe(true);

    const parsedBatch = migrationBatchResultSchema.parse({
      migrationId: 'mig-1',
      batchId: 'batch-1',
      idempotencyKey: 'idemp-12345678',
      status: 'failed',
      transferredCount: 10,
      deduplicatedCount: 2,
      failedRecordIds: ['rec-11'],
      retryable: true,
    });

    const useCase = new GuestMigrationContractUseCase(
      new PlaceholderGuestMigrationService(),
    );
    expect(useCase.evaluateBatchRetry(parsedBatch)).toBe(true);
  });
});
