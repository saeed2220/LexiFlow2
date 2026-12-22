import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
  LEXIFLOW_BACKUP_FORMAT_ID,
  LEXIFLOW_BACKUP_FORMAT_VERSION_V3,
  LEXIFLOW_BACKUP_MAX_JSON_BYTES,
  LEXIFLOW_BACKUP_MAX_TOTAL_RECORDS,
  LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3,
  LocalBackupUseCase,
  type BackupDocumentV3,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createCanonicalResetEvent,
  createInitialFsrsSnapshot,
  FSRS6_ALGORITHM_ID,
  scheduleFsrs6Review,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type ReviewLog,
  type SchedulingState,
  type UserProfile,
  type VocabularyItem,
  type Workspace,
} from '../../src/domain';
import {
  buildBackupDocumentV1,
  buildBackupDocumentV2,
  buildBackupDocumentV3,
  computePayloadChecksum,
  parseAndValidateBackupJson,
} from '../../src/infrastructure/backup/backupSerializer';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbUnitOfWork,
  SCHEMA_VERSION,
  V3_OBJECT_STORES,
} from '../../src/infrastructure/database';
import {LOCAL_SESSION_META_KEY} from '../../src/infrastructure/repositories/workspaceRecordValidators';

async function setupMultiEpochWorkspace(factory: IDBFactory) {
  const container = createApplicationContainer({indexedDbFactory: factory});
  await container.guestSessionUseCase.hydrateSession();
  const session =
    await container.guestSessionUseCase.enterOrResumeGuestSession();
  const wsId = session.workspace!.id;

  const deck = await container.deckUseCase.createDeck({
    workspaceId: wsId,
    title: 'دسته آزمون بکاپ نسخه ۳',
    description: '',
  });

  // Card 1: Epoch 0 -> review -> Reset (Epoch 1) -> review -> Reset (Epoch 2) -> review
  const vocab1 = await container.vocabularyUseCase.createVocabularyItem({
    workspaceId: wsId,
    writtenForm: 'Serendipity',
    language: 'en',
    senseIndex: 1,
    partOfSpeech: 'noun',
    persianMeaning: 'خوش‌اقبالی تصادفی',
    category: 'word',
    cefrLevel: 'C1',
    usageNoteFa: null,
  });
  const card1 = (
    await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vocab1.item.id,
      primaryOccurrenceId: null,
    })
  ).flashcard;

  const rev1 = await container.reviewUseCase.recordReviewResult({
    workspaceId: wsId,
    flashcardId: card1.id,
    grade: 'good',
    durationMs: 1200,
    reviewedAtIso: '2026-12-08T08:00:00.000Z',
  });
  const rst1 = await container.reviewUseCase.resetFlashcardScheduling({
    workspaceId: wsId,
    flashcardId: card1.id,
    reason: 'user-confirmed-reset',
    confirmed: true,
    occurredAtIso: '2026-12-08T09:00:00.000Z',
    expectedSchedulingEpoch: 0,
    expectedSchedulingUpdatedAtIso: rev1.reviewedAtIso,
  });
  const rev2 = await container.reviewUseCase.recordReviewResult({
    workspaceId: wsId,
    flashcardId: card1.id,
    grade: 'hard',
    durationMs: 1400,
    reviewedAtIso: '2026-12-08T09:05:00.000Z',
    expectedSchedulingEpoch: 1,
    expectedSchedulingUpdatedAtIso: rst1.schedulingState.updatedAtIso,
  });
  const rst2 = await container.reviewUseCase.resetFlashcardScheduling({
    workspaceId: wsId,
    flashcardId: card1.id,
    reason: 'user-confirmed-reset',
    confirmed: true,
    occurredAtIso: '2026-12-08T10:00:00.000Z',
    expectedSchedulingEpoch: 1,
    expectedSchedulingUpdatedAtIso: rev2.reviewedAtIso,
  });
  await container.reviewUseCase.recordReviewResult({
    workspaceId: wsId,
    flashcardId: card1.id,
    grade: 'good',
    durationMs: 950,
    reviewedAtIso: '2026-12-08T10:05:00.000Z',
    expectedSchedulingEpoch: 2,
    expectedSchedulingUpdatedAtIso: rst2.schedulingState.updatedAtIso,
  });

  // Card 2: Stays in Epoch 0 with genuine review
  const vocab2 = await container.vocabularyUseCase.createVocabularyItem({
    workspaceId: wsId,
    writtenForm: 'Resilient',
    language: 'en',
    senseIndex: 1,
    partOfSpeech: 'adjective',
    persianMeaning: 'تاب‌آور',
    category: 'word',
    cefrLevel: 'B2',
    usageNoteFa: null,
  });
  const card2 = (
    await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vocab2.item.id,
      primaryOccurrenceId: null,
    })
  ).flashcard;
  await container.reviewUseCase.recordReviewResult({
    workspaceId: wsId,
    flashcardId: card2.id,
    grade: 'easy',
    durationMs: 800,
    reviewedAtIso: '2026-12-08T08:30:00.000Z',
  });

  // Card 3: Epoch 0 had corrupt history -> recovered via corruption-repair-reset ('corrupt-omitted') -> Epoch 1 reset baseline
  const vocab3 = await container.vocabularyUseCase.createVocabularyItem({
    workspaceId: wsId,
    writtenForm: 'Tenacious',
    language: 'en',
    senseIndex: 1,
    partOfSpeech: 'adjective',
    persianMeaning: 'سرسخت',
    category: 'word',
    cefrLevel: 'C1',
    usageNoteFa: null,
  });
  const card3 = (
    await container.flashcardUseCase.createFlashcard({
      workspaceId: wsId,
      deckId: deck.deck.id,
      vocabularyItemId: vocab3.item.id,
      primaryOccurrenceId: null,
    })
  ).flashcard;
  const existingSched3 =
    (await container.flashcardRepository.getSchedulingState(card3.id))!;
  const corruptSnap0 = existingSched3.snapshot;
  const badAfter0 = {
    ...scheduleFsrs6Review({
      currentSnapshot: corruptSnap0,
      grade: 'good',
      reviewedAtIso: '2026-12-08T07:05:00.000Z',
    }).nextSnapshot,
    difficulty: 99,
  };
  const card3Uow = new IndexedDbUnitOfWork(
    new IndexedDbClient({indexedDbFactory: factory}),
  );
  await card3Uow.executeWithContext(
    ['schedulingStates', 'reviewLogs'],
    'readwrite',
    async (ctx) => {
      await ctx.put('schedulingStates', {
        ...existingSched3,
        snapshot: {
          ...corruptSnap0,
          state: 'review',
          stability: -99,
        },
        updatedAtIso: '2026-12-08T07:05:00.000Z',
      });
      await ctx.add('reviewLogs', {
        id: `log-${card3.id}-corrupt0`,
        workspaceId: wsId,
        flashcardId: card3.id,
        schedulingEpoch: 0,
        grade: 'good',
        reviewedAtIso: '2026-12-08T07:05:00.000Z',
        durationMs: 700,
        beforeSnapshot: corruptSnap0,
        afterSnapshot: badAfter0,
      });
    },
  );
  await container.reviewUseCase.resetFlashcardScheduling({
    workspaceId: wsId,
    flashcardId: card3.id,
    reason: 'corruption-repair-reset',
    confirmed: true,
    allowCorruptHistoryReset: true,
    diagnosticCode: 'FINAL_STATE_DIVERGENCE',
    occurredAtIso: '2026-12-08T09:30:00.000Z',
    expectedSchedulingEpoch: 0,
    expectedSchedulingUpdatedAtIso: '2026-12-08T07:05:00.000Z',
  });

  return {container, wsId, deck: deck.deck, card1, card2, card3};
}

function rebuildChecksumV3(doc: BackupDocumentV3): BackupDocumentV3 {
  const nextCounts = {
    ...doc.integrity.counts,
    schedulingResetEvents: doc.data.schedulingResetEvents.length,
    reviewLogs: doc.data.reviewLogs.length,
    schedulingStates: doc.data.schedulingStates.length,
    totalRecords:
      doc.data.workspaces.length +
      doc.data.userProfiles.length +
      doc.data.workspacePreferences.length +
      doc.data.lexicalForms.length +
      doc.data.vocabularyItems.length +
      doc.data.vocabularyOccurrences.length +
      doc.data.decks.length +
      doc.data.flashcards.length +
      doc.data.schedulingStates.length +
      doc.data.reviewLogs.length +
      doc.data.schedulingResetEvents.length +
      doc.data.mediaSources.length +
      doc.data.transcripts.length +
      doc.data.transcriptSegments.length,
  };
  return {
    ...doc,
    integrity: {
      counts: nextCounts,
      checksumAlgorithm: LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
      payloadChecksum: computePayloadChecksum(doc.data),
    },
  };
}

describe('Stage 3.6E.2D: Backup V3 Integration (Schema v3, Scheduling Epoch, Reset History & Compatibility)', () => {
  describe('A. Export V3', () => {
    it('exports Backup V3 containing Epoch 0, Multi-Epoch 0->1->2, corrupt-omitted ResetEvents, historical logs, deterministic checksum, and zero session/cloud leakage', async () => {
      const factory = new FakeIDBFactory();
      const {container, wsId, card1, card2, card3} =
        await setupMultiEpochWorkspace(factory);

      // Inject an unrelated cloud workspace & secret appMeta pointer that must never export
      const uow = new IndexedDbUnitOfWork(
        new IndexedDbClient({indexedDbFactory: factory}),
      );
      await uow.executeWithContext(
        ['workspaces', 'userProfiles', 'appMeta'],
        'readwrite',
        async (ctx) => {
          await ctx.put('workspaces', {
            id: 'ws-cloud-excluded',
            name: 'Cloud WS',
            ownershipMode: 'account-cloud',
            ownerUserId: 'cloud-user-9',
            createdAtIso: '2026-12-01T00:00:00.000Z',
            updatedAtIso: '2026-12-01T00:00:00.000Z',
          } satisfies Workspace);
          await ctx.put('userProfiles', {
            id: 'user-cloud-excluded',
            mode: 'authenticated',
            displayName: 'Cloud User',
            email: 'cloud@example.com',
            activeWorkspaceId: 'ws-cloud-excluded',
            dailyGoalTarget: 20,
            createdAtIso: '2026-12-01T00:00:00.000Z',
          } satisfies UserProfile);
          await ctx.put('appMeta', {
            key: 'internal:api-secret',
            token: 'never-export-secret',
          });
        },
      );

      const exported = await container.localBackupUseCase.exportBackup();
      const doc = exported.document;

      expect(doc.formatId).toBe(LEXIFLOW_BACKUP_FORMAT_ID);
      expect(doc.formatVersion).toBe(LEXIFLOW_BACKUP_FORMAT_VERSION_V3);
      expect(doc.schemaVersion).toBe(LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3);
      expect(doc.integrity.payloadChecksum).toBe(
        computePayloadChecksum(doc.data),
      );
      expect(exported.json).not.toContain(LOCAL_SESSION_META_KEY);
      expect(exported.json).not.toContain('never-export-secret');
      expect(exported.json).not.toContain('ws-cloud-excluded');
      expect(exported.json).not.toContain('cloud@example.com');

      // Deterministic checksum parity via builder
      const rebuilt = buildBackupDocumentV3(
        doc.data,
        doc.exportedAtIso,
        doc.legacyBaseline,
      );
      expect(rebuilt.integrity.payloadChecksum).toBe(
        doc.integrity.payloadChecksum,
      );

      // Card 1 in Epoch 2, Card 2 in Epoch 0, Card 3 in Epoch 1
      const c1State = doc.data.schedulingStates.find(
        (s) => s.flashcardId === card1.id,
      );
      const c2State = doc.data.schedulingStates.find(
        (s) => s.flashcardId === card2.id,
      );
      const c3State = doc.data.schedulingStates.find(
        (s) => s.flashcardId === card3.id,
      );
      expect(c1State?.schedulingEpoch).toBe(2);
      expect(c2State?.schedulingEpoch).toBe(0);
      expect(c3State?.schedulingEpoch).toBe(1);

      // Historical ReviewLogs preserved across Epoch 0, 1, 2
      const c1Logs = doc.data.reviewLogs.filter(
        (l) => l.flashcardId === card1.id,
      );
      expect(c1Logs.map((l) => l.schedulingEpoch)).toEqual([0, 1, 2]);
      expect(
        doc.data.reviewLogs.filter((l) => l.flashcardId === card3.id).length,
      ).toBe(1);

      // SchedulingResetEvents include card1 (epochs 1, 2) and card3 (corrupt-omitted epoch 1)
      expect(doc.integrity.counts.schedulingResetEvents).toBe(3);
      expect(
        doc.data.schedulingResetEvents
          .filter((e) => e.flashcardId === card1.id)
          .map((e) => e.newEpoch),
      ).toEqual([1, 2]);
      const c3Reset = doc.data.schedulingResetEvents.find(
        (e) => e.flashcardId === card3.id,
      );
      expect(c3Reset?.previousSnapshotStatus).toBe('corrupt-omitted');
      expect(c3Reset?.previousSnapshot).toBeNull();
      expect(c3Reset?.diagnosticCode).toBe('FINAL_STATE_DIVERGENCE');
      expect(doc.data.workspaces.map((w) => w.id)).toEqual([wsId]);
    });

    it('rejects export before serialization when DB contains broken ResetEvent chain, invalid epoch, or snapshot divergence', async () => {
      // 1. Gapped ResetEvent chain in DB
      {
        const factory = new FakeIDBFactory();
        const {container, wsId, card1} = await setupMultiEpochWorkspace(factory);
        const uow = new IndexedDbUnitOfWork(
          new IndexedDbClient({indexedDbFactory: factory}),
        );
        await uow.executeWithContext(
          ['schedulingResetEvents'],
          'readwrite',
          async (ctx) => {
            await ctx.add(
              'schedulingResetEvents',
              createCanonicalResetEvent({
                id: 'rst-gap-4',
                workspaceId: wsId,
                flashcardId: card1.id,
                previousEpoch: 3, // gap: 2 -> 4 (missing 3)
                reason: 'user-confirmed-reset',
                diagnosticCode: null,
                occurredAtIso: '2026-12-08T12:00:00.000Z',
                previousSchedulingUpdatedAtIso: null,
                previousSnapshotStatus: 'missing-state',
                previousSnapshot: null,
              }),
            );
          },
        );
        await expect(container.localBackupUseCase.exportBackup()).rejects.toThrow(
          /Invalid SchedulingResetEvent chain/,
        );
      }

      // 2. Snapshot divergence from active epoch logs
      {
        const factory = new FakeIDBFactory();
        const {container, card1} = await setupMultiEpochWorkspace(factory);
        const uow = new IndexedDbUnitOfWork(
          new IndexedDbClient({indexedDbFactory: factory}),
        );
        const sched = await container.flashcardRepository.getSchedulingState(
          card1.id,
        );
        await uow.executeWithContext(
          ['schedulingStates'],
          'readwrite',
          async (ctx) => {
            const existing = await ctx.get<SchedulingState>(
              'schedulingStates',
              sched!.id,
            );
            await ctx.put('schedulingStates', {
              ...existing!,
              snapshot: {
                ...existing!.snapshot,
                reps: 99,
              },
            });
          },
        );
        await expect(container.localBackupUseCase.exportBackup()).rejects.toThrow(
          /FSRS-6 epoch\/replay integrity check failed/,
        );
      }
    });
  });

  describe('B. Import V1, V2, and V3', () => {
    it('imports legacy Backup V1 & V2 cleanly with schedulingEpoch 0 and zero synthetic ResetEvents while keeping V2 schema strict against schedulingEpoch', async () => {
      const baseWs: Workspace = {
        id: 'ws-legacy',
        name: 'Legacy WS',
        ownershipMode: 'guest-local',
        ownerUserId: null,
        createdAtIso: '2026-12-01T10:00:00.000Z',
        updatedAtIso: '2026-12-01T10:00:00.000Z',
      };
      const baseProfile: UserProfile = {
        id: 'prof-legacy',
        mode: 'guest',
        displayName: 'مهمان',
        email: null,
        activeWorkspaceId: baseWs.id,
        dailyGoalTarget: 20,
        createdAtIso: '2026-12-01T10:00:00.000Z',
      };
      const lexical: LexicalForm = {
        id: 'lex-legacy',
        writtenForm: 'vivid',
        normalizedForm: 'vivid',
        language: 'en',
        ipa: null,
        createdAtIso: '2026-12-01T10:01:00.000Z',
      };
      const vocab: VocabularyItem = {
        id: 'vocab-legacy',
        workspaceId: baseWs.id,
        lexicalFormId: lexical.id,
        senseIndex: 1,
        partOfSpeech: 'adjective',
        persianMeaning: 'شفاف و زنده',
        category: 'word',
        cefrLevel: 'B2',
        usageNoteFa: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-01T10:02:00.000Z',
        updatedAtIso: '2026-12-01T10:02:00.000Z',
      };
      const deck: Deck = {
        id: 'deck-legacy',
        workspaceId: baseWs.id,
        title: 'دسته قدیمی',
        description: '',
        mediaSourceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-01T10:03:00.000Z',
        updatedAtIso: '2026-12-01T10:03:00.000Z',
      };
      const card: Flashcard = {
        id: 'card-legacy',
        workspaceId: baseWs.id,
        deckId: deck.id,
        vocabularyItemId: vocab.id,
        primaryOccurrenceId: null,
        archive: ACTIVE_ARCHIVE_METADATA,
        createdAtIso: '2026-12-01T10:04:00.000Z',
        updatedAtIso: '2026-12-01T10:04:00.000Z',
      };
      const snap0 = createInitialFsrsSnapshot('2026-12-01T10:04:00.000Z');
      const snap1 = scheduleFsrs6Review({
        currentSnapshot: snap0,
        grade: 'good',
        reviewedAtIso: '2026-12-01T10:05:00.000Z',
      }).nextSnapshot;
      const sched: SchedulingState = {
        id: 'sched-legacy',
        workspaceId: baseWs.id,
        flashcardId: card.id,
        algorithm: FSRS6_ALGORITHM_ID,
        schedulingEpoch: 0,
        snapshot: snap1,
        updatedAtIso: '2026-12-01T10:05:00.000Z',
      };
      const log: ReviewLog = {
        id: 'log-legacy',
        workspaceId: baseWs.id,
        flashcardId: card.id,
        schedulingEpoch: 0,
        grade: 'good',
        reviewedAtIso: '2026-12-01T10:05:00.000Z',
        durationMs: 1100,
        beforeSnapshot: snap0,
        afterSnapshot: snap1,
      };

      const v1Doc = buildBackupDocumentV1(
        {
          workspaces: [baseWs],
          userProfiles: [baseProfile],
          workspacePreferences: [],
          lexicalForms: [lexical],
          vocabularyItems: [vocab],
          vocabularyOccurrences: [],
          decks: [deck],
          flashcards: [card],
          schedulingStates: [sched],
          reviewLogs: [log],
        },
        '2026-12-01T11:00:00.000Z',
      );
      const v2Doc = buildBackupDocumentV2(
        {
          workspaces: [baseWs],
          userProfiles: [baseProfile],
          workspacePreferences: [],
          lexicalForms: [lexical],
          vocabularyItems: [vocab],
          vocabularyOccurrences: [],
          decks: [deck],
          flashcards: [card],
          schedulingStates: [sched],
          reviewLogs: [log],
          mediaSources: [],
          transcripts: [],
          transcriptSegments: [],
        },
        '2026-12-01T11:00:00.000Z',
      );

      // V1 import -> epoch 0, 0 resetEvents
      const c1 = createApplicationContainer({indexedDbFactory: new FakeIDBFactory()});
      const res1 = await c1.localBackupUseCase.importBackup(
        JSON.stringify(v1Doc),
        {confirmed: true},
      );
      expect(res1.status).toBe('imported');
      expect(
        (await c1.flashcardRepository.getSchedulingState(card.id))
          ?.schedulingEpoch,
      ).toBe(0);
      expect(
        await c1.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          baseWs.id,
          [card.id],
        ),
      ).toEqual([]);

      // V2 import -> epoch 0, 0 resetEvents
      const c2 = createApplicationContainer({indexedDbFactory: new FakeIDBFactory()});
      const res2 = await c2.localBackupUseCase.importBackup(
        JSON.stringify(v2Doc),
        {confirmed: true},
      );
      expect(res2.status).toBe('imported');
      expect(
        (await c2.flashcardRepository.getSchedulingState(card.id))
          ?.schedulingEpoch,
      ).toBe(0);
      expect(
        await c2.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          baseWs.id,
          [card.id],
        ),
      ).toEqual([]);

      // V2 wire schema remains strictly unchanged: injecting schedulingEpoch onto a V2 record must be rejected
      const v2WithEpochWire = {
        ...v2Doc,
        data: {
          ...v2Doc.data,
          schedulingStates: [
            {...v2Doc.data.schedulingStates[0], schedulingEpoch: 0},
          ],
        },
      };
      const badV2 = parseAndValidateBackupJson(JSON.stringify(v2WithEpochWire));
      expect(badV2.isValid).toBe(false);
    });

    it('roundtrips Backup V3 multi-epoch & corrupt-omitted state accurately and is idempotent on re-import', async () => {
      const srcFactory = new FakeIDBFactory();
      const {container: src, wsId, card1, card2, card3} =
        await setupMultiEpochWorkspace(srcFactory);
      const exported = await src.localBackupUseCase.exportBackup();

      const dstFactory = new FakeIDBFactory();
      const dst = createApplicationContainer({indexedDbFactory: dstFactory});
      const targetGuest =
        await dst.guestSessionUseCase.enterOrResumeGuestSession();

      const preview = await dst.localBackupUseCase.previewImport(exported.json);
      expect(preview.isValid).toBe(true);
      expect(preview.canImport).toBe(true);
      expect(preview.sourceCounts.schedulingResetEvents).toBe(3);

      const imported = await dst.localBackupUseCase.importBackup(exported.json, {
        confirmed: true,
      });
      expect(imported.status).toBe('imported');
      expect(imported.importedCounts.schedulingResetEvents).toBe(3);

      expect(
        (await dst.flashcardRepository.getSchedulingState(card1.id))
          ?.schedulingEpoch,
      ).toBe(2);
      expect(
        (await dst.flashcardRepository.listReviewLogs(card1.id)).map(
          (l) => l.schedulingEpoch,
        ),
      ).toEqual([0, 1, 2]);
      expect(
        (
          await dst.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
            wsId,
            [card1.id],
          )
        ).map((e) => e.newEpoch),
      ).toEqual([1, 2]);

      expect(
        (await dst.flashcardRepository.getSchedulingState(card2.id))
          ?.schedulingEpoch,
      ).toBe(0);

      const c3Resets =
        await dst.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          wsId,
          [card3.id],
        );
      expect(c3Resets).toHaveLength(1);
      expect(c3Resets[0].previousSnapshotStatus).toBe('corrupt-omitted');

      // Active session on target DB unchanged
      const hydrated = await dst.guestSessionUseCase.hydrateSession();
      expect(hydrated.status).toBe('ready');
      expect(hydrated.session.workspace?.id).toBe(targetGuest.workspace!.id);

      // Re-import -> no-op-identical
      const reimported = await dst.localBackupUseCase.importBackup(
        exported.json,
        {confirmed: true},
      );
      expect(reimported.status).toBe('no-op-identical');
      expect(reimported.skippedCounts.schedulingResetEvents).toBe(3);
    });

    it('rejects all invalid/tampered/divergent V3 backups with deterministic diagnostic codes', async () => {
      const {container: src, card1, card3} = await setupMultiEpochWorkspace(
        new FakeIDBFactory(),
      );
      const validDoc = (await src.localBackupUseCase.exportBackup()).document;

      // 1. Checksum mismatch
      const badChecksum = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          integrity: {...validDoc.integrity, payloadChecksum: 'deadbeef'},
        }),
      );
      expect(badChecksum.isValid).toBe(false);
      expect(badChecksum.errors.map((e) => e.code)).toContain(
        'CHECKSUM_MISMATCH',
      );

      // 2. Count mismatch
      const badCount = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          integrity: {
            ...validDoc.integrity,
            counts: {...validDoc.integrity.counts, schedulingResetEvents: 99},
          },
        }),
      );
      expect(badCount.isValid).toBe(false);
      expect(badCount.errors.map((e) => e.code)).toContain('COUNT_MISMATCH');

      // 3. Gapped ResetEvent chain (removing epoch 1 leaving epoch 2)
      const gappedResets = validDoc.data.schedulingResetEvents.filter(
        (e) => !(e.flashcardId === card1.id && e.newEpoch === 1),
      );
      const gappedDoc = rebuildChecksumV3({
        ...validDoc,
        data: {...validDoc.data, schedulingResetEvents: gappedResets},
      });
      const badChain = parseAndValidateBackupJson(JSON.stringify(gappedDoc));
      expect(badChain.isValid).toBe(false);
      expect(badChain.errors.map((e) => e.code)).toContain(
        'BACKUP_RESET_CHAIN_INVALID',
      );

      // 4. Duplicate ResetEvent epoch for same flashcard
      const card1Event2 = validDoc.data.schedulingResetEvents.find(
        (e) => e.flashcardId === card1.id && e.newEpoch === 2,
      )!;
      const dupEpochDoc = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          schedulingResetEvents: [
            ...validDoc.data.schedulingResetEvents,
            {...card1Event2, id: 'rst-dup-epoch-2'},
          ],
        },
      });
      const badDupEpoch = parseAndValidateBackupJson(
        JSON.stringify(dupEpochDoc),
      );
      expect(badDupEpoch.isValid).toBe(false);
      expect(badDupEpoch.errors.map((e) => e.code)).toContain(
        'BACKUP_RESET_CHAIN_INVALID',
      );

      // 5. Future-epoch ReviewLog (> maxResetEpoch)
      const card1Epoch2Log = validDoc.data.reviewLogs.find(
        (l) => l.flashcardId === card1.id && l.schedulingEpoch === 2,
      )!;
      const futureLogDoc = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          reviewLogs: [
            ...validDoc.data.reviewLogs,
            {
              ...card1Epoch2Log,
              id: 'log-future-epoch-3',
              schedulingEpoch: 3,
              reviewedAtIso: '2026-12-08T10:15:00.000Z',
            },
          ],
        },
      });
      const badFutureLog = parseAndValidateBackupJson(
        JSON.stringify(futureLogDoc),
      );
      expect(badFutureLog.isValid).toBe(false);
      expect(badFutureLog.errors.map((e) => e.code)).toContain(
        'BACKUP_EPOCH_INVALID',
      );

      // 6a. Divergent FSRS-6 Snapshot with activeEpoch > 0 and > 0 active logs
      const divergentActiveDoc = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          schedulingStates: validDoc.data.schedulingStates.map((s) =>
            s.flashcardId === card1.id
              ? {...s, snapshot: {...s.snapshot, reps: 42}}
              : s,
          ),
        },
      });
      const badReplay = parseAndValidateBackupJson(
        JSON.stringify(divergentActiveDoc),
      );
      expect(badReplay.isValid).toBe(false);
      expect(badReplay.errors.map((e) => e.code)).toContain(
        'BACKUP_SNAPSHOT_DIVERGENCE',
      );

      // 6b. Divergent Snapshot vs reset baseline with activeEpoch > 0 and 0 active logs (card3)
      const divergentBaselineDoc = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          schedulingStates: validDoc.data.schedulingStates.map((s) =>
            s.flashcardId === card3.id
              ? {...s, snapshot: {...s.snapshot, reps: 1}}
              : s,
          ),
        },
      });
      const badBaseline = parseAndValidateBackupJson(
        JSON.stringify(divergentBaselineDoc),
      );
      expect(badBaseline.isValid).toBe(false);
      expect(badBaseline.errors.map((e) => e.code)).toContain(
        'BACKUP_SNAPSHOT_DIVERGENCE',
      );

      // 7. Non-SafeInteger / negative / float schedulingEpoch across SchedulingState & ReviewLog
      for (const badEpoch of [
        -1,
        1.5,
        Number.MAX_SAFE_INTEGER + 1,
      ] as number[]) {
        const badStateEpochDoc = rebuildChecksumV3({
          ...validDoc,
          data: {
            ...validDoc.data,
            schedulingStates: validDoc.data.schedulingStates.map((s) =>
              s.flashcardId === card1.id
                ? {...s, schedulingEpoch: badEpoch}
                : s,
            ),
          },
        });
        const res = parseAndValidateBackupJson(JSON.stringify(badStateEpochDoc));
        expect(res.isValid).toBe(false);
        expect(res.errors.map((e) => e.code)).toContain('BACKUP_EPOCH_INVALID');

        const badLogEpochDoc = rebuildChecksumV3({
          ...validDoc,
          data: {
            ...validDoc.data,
            reviewLogs: validDoc.data.reviewLogs.map((l) =>
              l.id === card1Epoch2Log.id
                ? {...l, schedulingEpoch: badEpoch}
                : l,
            ),
          },
        });
        const logRes = parseAndValidateBackupJson(JSON.stringify(badLogEpochDoc));
        expect(logRes.isValid).toBe(false);
        expect(logRes.errors.map((e) => e.code)).toContain(
          'BACKUP_EPOCH_INVALID',
        );
      }

      // 8. Dangling & cross-workspace ResetEvent ref
      const danglingResetDoc = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          schedulingResetEvents: [
            ...validDoc.data.schedulingResetEvents,
            createCanonicalResetEvent({
              id: 'rst-dangling',
              workspaceId: validDoc.data.workspaces[0].id,
              flashcardId: 'missing-card-id',
              previousEpoch: 0,
              reason: 'user-confirmed-reset',
              diagnosticCode: null,
              occurredAtIso: '2026-12-08T12:00:00.000Z',
              previousSchedulingUpdatedAtIso: null,
              previousSnapshotStatus: 'missing-state',
              previousSnapshot: null,
            }),
          ],
        },
      });
      const badDangling = parseAndValidateBackupJson(
        JSON.stringify(danglingResetDoc),
      );
      expect(badDangling.isValid).toBe(false);
      expect(badDangling.errors.map((e) => e.code)).toContain(
        'DANGLING_REFERENCE',
      );

      const crossWsResetDoc = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          schedulingResetEvents: validDoc.data.schedulingResetEvents.map((ev) =>
            ev.flashcardId === card3.id ? {...ev, workspaceId: 'other-ws'} : ev,
          ),
        },
      });
      const badCrossWs = parseAndValidateBackupJson(
        JSON.stringify(crossWsResetDoc),
      );
      expect(badCrossWs.isValid).toBe(false);
      expect(badCrossWs.errors.map((e) => e.code)).toEqual(
        expect.arrayContaining(['DANGLING_REFERENCE', 'CROSS_WORKSPACE_REFERENCE']),
      );

      // 9. Size & record limit enforcement
      const oversizedBytes = parseAndValidateBackupJson(
        JSON.stringify(validDoc),
        {maxJsonBytes: 256},
      );
      expect(oversizedBytes.isValid).toBe(false);
      expect(oversizedBytes.errors.map((e) => e.code)).toContain(
        'BACKUP_SIZE_LIMIT_EXCEEDED',
      );

      const oversizedRecords = parseAndValidateBackupJson(
        JSON.stringify(validDoc),
        {maxTotalRecords: 5},
      );
      expect(oversizedRecords.isValid).toBe(false);
      expect(oversizedRecords.errors.map((e) => e.code)).toContain(
        'BACKUP_SIZE_LIMIT_EXCEEDED',
      );

      // 10. Unexpected top-level / nested V3 keys + secret/session keys
      const extraKeysRes = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          unexpectedRootField: 123,
          session: {id: 'x'},
        }),
      );
      expect(extraKeysRes.isValid).toBe(false);
      expect(extraKeysRes.errors.map((e) => e.code)).toEqual(
        expect.arrayContaining(['INVALID_METADATA', 'FORBIDDEN_SESSION_POINTER']),
      );
    });
  });

  describe('C. Atomicity & Merge Policy', () => {
    it('fails validation before any IndexedDB transaction and rolls back all 14 stores atomically on mid-transaction write failure', async () => {
      const {container: src, wsId, card1} = await setupMultiEpochWorkspace(
        new FakeIDBFactory(),
      );
      const validExport = await src.localBackupUseCase.exportBackup();

      // Target DB already holds an unrelated guest workspace and cloud workspace
      const targetFactory = new FakeIDBFactory();
      const target = createApplicationContainer({indexedDbFactory: targetFactory});
      const targetGuest =
        await target.guestSessionUseCase.enterOrResumeGuestSession();
      const targetUow = new IndexedDbUnitOfWork(
        new IndexedDbClient({indexedDbFactory: targetFactory}),
      );
      await targetUow.executeWithContext(
        ['workspaces'],
        'readwrite',
        async (ctx) => {
          await ctx.put('workspaces', {
            id: 'ws-cloud-protected',
            name: 'Cloud Workspace',
            ownershipMode: 'account-cloud',
            ownerUserId: 'cloud-user-1',
            createdAtIso: '2026-12-01T00:00:00.000Z',
            updatedAtIso: '2026-12-01T00:00:00.000Z',
          } satisfies Workspace);
        },
      );

      // 1. Validation failure touches zero IndexedDB transactions
      const spy = vi.spyOn(IndexedDbUnitOfWork.prototype, 'executeWithContext');
      const invalidImport = await target.localBackupUseCase.importBackup(
        '{"not":"valid"}',
        {confirmed: true},
      );
      expect(invalidImport.status).toBe('rejected-validation');
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();

      // 2. Mid-transaction failure during ctx.add('schedulingResetEvents', ...) rolls back all 14 stores
      const origExecute = IndexedDbUnitOfWork.prototype.executeWithContext;
      const failSpy = vi
        .spyOn(IndexedDbUnitOfWork.prototype, 'executeWithContext')
        .mockImplementation(function (
          this: IndexedDbUnitOfWork,
          stores,
          mode,
          callback,
        ) {
          return origExecute.call(this, stores, mode, async (ctx) => {
            if (mode === 'readwrite') {
              const wrappedCtx = {
                ...ctx,
                get: ctx.get.bind(ctx),
                getAll: ctx.getAll.bind(ctx),
                getAllByIndex: ctx.getAllByIndex.bind(ctx),
                put: ctx.put.bind(ctx),
                add: async (storeName: never, value: never) => {
                  if (storeName === 'schedulingResetEvents') {
                    throw new Error(
                      'Injected write failure on schedulingResetEvents',
                    );
                  }
                  return ctx.add(storeName, value);
                },
              };
              return callback(wrappedCtx as unknown as typeof ctx);
            }
            return callback(ctx);
          });
        });

      const failedRes = await target.localBackupUseCase.importBackup(
        validExport.json,
        {confirmed: true},
      );
      failSpy.mockRestore();

      expect(failedRes.success).toBe(false);
      expect(failedRes.status).toBe('failed');
      expect(failedRes.errorMessage).toContain('schedulingResetEvents');

      // Nothing from backup leaked into any store & existing target workspaces preserved
      expect(
        await target.workspaceRepository.findWorkspaceById(wsId),
      ).toBeNull();
      expect(
        await target.flashcardRepository.findByWorkspaceAndId(wsId, card1.id),
      ).toBeNull();
      expect(
        await target.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          wsId,
          [card1.id],
        ),
      ).toEqual([]);
      expect(
        await target.workspaceRepository.findWorkspaceById(
          targetGuest.workspace!.id,
        ),
      ).not.toBeNull();
      expect(
        await target.workspaceRepository.findWorkspaceById(
          'ws-cloud-protected',
        ),
      ).not.toBeNull();
    });

    it('rejects Epoch, ResetEvent ID, and ResetEvent Epoch collisions across local DB and backup without Math.max merge', async () => {
      const factoryA = new FakeIDBFactory();
      const {container: srcA, wsId, card1, card3} =
        await setupMultiEpochWorkspace(factoryA);
      const exportEpoch2 = await srcA.localBackupUseCase.exportBackup();

      // Build target DB starting from identical workspace, then perform one extra reset to Epoch 3
      const factoryB = new FakeIDBFactory();
      const dstB = createApplicationContainer({indexedDbFactory: factoryB});
      await dstB.localBackupUseCase.importBackup(exportEpoch2.json, {
        confirmed: true,
      });
      await new IndexedDbUnitOfWork(
        new IndexedDbClient({indexedDbFactory: factoryB}),
      ).executeWithContext(['appMeta'], 'readwrite', async (ctx) => {
        await ctx.put('appMeta', {
          key: LOCAL_SESSION_META_KEY,
          mode: 'guest',
          workspaceId: wsId,
          profileId: exportEpoch2.document.data.userProfiles[0].id,
          updatedAtIso: '2026-12-08T10:55:00.000Z',
        });
      });
      const localCard1State =
        await dstB.flashcardRepository.getSchedulingState(card1.id);
      await dstB.reviewUseCase.resetFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: card1.id,
        reason: 'user-confirmed-reset',
        confirmed: true,
        occurredAtIso: '2026-12-08T11:00:00.000Z',
        expectedSchedulingEpoch: 2,
        expectedSchedulingUpdatedAtIso: localCard1State!.updatedAtIso,
      });

      // 1. Older Epoch 2 backup against local Epoch 3 state -> strict EPOCH_MERGE_CONFLICT
      const conflictRes = await dstB.localBackupUseCase.importBackup(
        exportEpoch2.json,
        {confirmed: true},
      );
      expect(conflictRes.success).toBe(false);
      expect(conflictRes.status).toBe('rejected-conflict');
      expect(conflictRes.conflicts.map((c) => c.reasonCode)).toContain(
        'EPOCH_MERGE_CONFLICT',
      );
      // Local remains strictly at Epoch 3 (no overwrite or Math.max rollback)
      expect(
        (await dstB.flashcardRepository.getSchedulingState(card1.id))
          ?.schedulingEpoch,
      ).toBe(3);

      // 2. ResetEvent ID Collision (same id, different fields, valid intra-backup)
      const idCollisionDoc: BackupDocumentV3 = rebuildChecksumV3({
        ...exportEpoch2.document,
        data: {
          ...exportEpoch2.document.data,
          schedulingResetEvents:
            exportEpoch2.document.data.schedulingResetEvents.map((ev) =>
              ev.flashcardId === card3.id && ev.newEpoch === 1
                ? {
                    ...ev,
                    diagnosticCode: 'EPOCH_CONSISTENCY_VIOLATION',
                  }
                : ev,
            ),
        },
      });
      const idColPreview = await dstB.localBackupUseCase.previewImport(
        JSON.stringify(idCollisionDoc),
      );
      expect(idColPreview.isValid).toBe(true);
      expect(idColPreview.canImport).toBe(false);
      expect(idColPreview.conflicts.map((c) => c.reasonCode)).toContain(
        'RESET_EVENT_ID_COLLISION',
      );

      // 3. ResetEvent Epoch Collision (same card + same newEpoch, different event id)
      const epochCollisionDoc: BackupDocumentV3 = rebuildChecksumV3({
        ...exportEpoch2.document,
        data: {
          ...exportEpoch2.document.data,
          schedulingResetEvents:
            exportEpoch2.document.data.schedulingResetEvents.map((ev) =>
              ev.flashcardId === card1.id && ev.newEpoch === 2
                ? {...ev, id: 'rst-forged-different-id'}
                : ev,
            ),
        },
      });
      const epochColPreview = await dstB.localBackupUseCase.previewImport(
        JSON.stringify(epochCollisionDoc),
      );
      expect(epochColPreview.canImport).toBe(false);
      expect(epochColPreview.conflicts.map((c) => c.reasonCode)).toContain(
        'RESET_EVENT_EPOCH_COLLISION',
      );

      // 4. Concurrent import lock on LocalBackupUseCase
      let releaseLock!: () => void;
      const lockGate = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      const fakeService = {
        exportBackup: vi.fn(),
        previewImport: vi.fn(),
        importBackup: vi.fn(async () => {
          await lockGate;
          return {
            success: true,
            status: 'no-op-identical' as const,
            importedCounts: exportEpoch2.document.integrity.counts,
            skippedCounts: exportEpoch2.document.integrity.counts,
            conflictCounts: exportEpoch2.document.integrity.counts,
            rejectedCounts: exportEpoch2.document.integrity.counts,
            validationErrors: [],
            conflicts: [],
            errorMessage: null,
          };
        }),
        inspectGuestMigrationReadiness: vi.fn(),
      };
      const uc = new LocalBackupUseCase({localBackupService: fakeService});
      const p1 = uc.importBackup('{}', {confirmed: true});
      await expect(uc.importBackup('{}', {confirmed: true})).rejects.toThrow(
        /already in progress/,
      );
      releaseLock();
      await p1;
    });
  });

  describe('D. Regression & Post-Import FSRS-6 Continuation', () => {
    it('keeps Schema v3 14-store layout intact and allows imported Epoch 2 flashcards to continue FSRS-6 review and subsequent reset cleanly', async () => {
      const srcFactory = new FakeIDBFactory();
      const {container: src, wsId, card1} =
        await setupMultiEpochWorkspace(srcFactory);
      const exported = await src.localBackupUseCase.exportBackup();

      const dstFactory = new FakeIDBFactory();
      const dst = createApplicationContainer({indexedDbFactory: dstFactory});
      await dst.localBackupUseCase.importBackup(exported.json, {
        confirmed: true,
      });

      // Verify Schema v3 14 stores
      const client = new IndexedDbClient({indexedDbFactory: dstFactory});
      const db = await client.open();
      expect(db.version).toBe(SCHEMA_VERSION);
      expect(Array.from(db.objectStoreNames).sort()).toEqual(
        V3_OBJECT_STORES.map((s) => s.name).sort(),
      );
      db.close();

      // Switch active session to imported workspace to simulate post-restore review session
      await new IndexedDbUnitOfWork(
        new IndexedDbClient({indexedDbFactory: dstFactory}),
      ).executeWithContext(['appMeta'], 'readwrite', async (ctx) => {
        await ctx.put('appMeta', {
          key: LOCAL_SESSION_META_KEY,
          mode: 'guest',
          workspaceId: wsId,
          profileId: exported.document.data.userProfiles[0].id,
          updatedAtIso: '2026-12-08T12:00:00.000Z',
        });
      });

      // Continue FSRS-6 review on imported Epoch 2 card
      const queue = await dst.reviewUseCase.loadDueReviewQueue(wsId, undefined, {
        asOfIso: '2026-12-08T10:20:00.000Z',
      });
      expect(queue.repairRequiredCount).toBe(0);
      const item = queue.dueCandidates.find((c) => c.flashcard.id === card1.id);
      expect(item).toBeDefined();
      expect(item?.expectedSchedulingEpoch).toBe(2);

      const postImportLog = await dst.reviewUseCase.recordReviewResult({
        workspaceId: wsId,
        flashcardId: card1.id,
        grade: 'good',
        durationMs: 900,
        reviewedAtIso: '2026-12-08T10:20:00.000Z',
        expectedSchedulingEpoch: item!.expectedSchedulingEpoch,
        expectedSchedulingUpdatedAtIso: item!.expectedSchedulingUpdatedAtIso,
      });
      expect(postImportLog.schedulingEpoch).toBe(2);
      const updatedState =
        await dst.flashcardRepository.getSchedulingState(card1.id);
      expect(updatedState?.schedulingEpoch).toBe(2);

      // Trigger another reset -> advances cleanly to Epoch 3
      const postImportReset = await dst.reviewUseCase.resetFlashcardScheduling({
        workspaceId: wsId,
        flashcardId: card1.id,
        reason: 'user-confirmed-reset',
        confirmed: true,
        occurredAtIso: '2026-12-08T11:00:00.000Z',
        expectedSchedulingEpoch: 2,
        expectedSchedulingUpdatedAtIso: updatedState!.updatedAtIso,
      });
      expect(postImportReset.newEpoch).toBe(3);
      expect(postImportReset.schedulingState.schedulingEpoch).toBe(3);

      const logs = await dst.flashcardRepository.listReviewLogs(card1.id);
      expect(logs.map((l) => l.schedulingEpoch)).toEqual([0, 1, 2, 2]);
      const resets =
        await dst.flashcardRepository.listSchedulingResetEventsByFlashcardIds(
          wsId,
          [card1.id],
        );
      expect(resets.map((r) => r.newEpoch)).toEqual([1, 2, 3]);
    });
  });

  describe('E. F-01 Regression: Epoch 0 Non-Learning Chain Enforcement in Backup V3', () => {
    it('rejects Epoch 0 divergent review card on Export and Import Phase A', async () => {
      const factory = new FakeIDBFactory();
      const {container, card2} = await setupMultiEpochWorkspace(factory);

      // Export valid baseline first so we can verify both Export failure and Phase A Import failure
      const cleanExport = await container.localBackupUseCase.exportBackup();
      const card2State = await container.flashcardRepository.getSchedulingState(
        card2.id,
      );
      expect(card2State?.schedulingEpoch).toBe(0);
      expect(card2State?.snapshot.state).toBe('review');

      // 1. Export rejects when DB holds divergent Epoch 0 'review' snapshot (tampered reps)
      const uow = new IndexedDbUnitOfWork(
        new IndexedDbClient({indexedDbFactory: factory}),
      );
      await uow.executeWithContext(['schedulingStates'], 'readwrite', async (ctx) => {
        await ctx.put('schedulingStates', {
          ...card2State!,
          snapshot: {
            ...card2State!.snapshot,
            reps: card2State!.snapshot.reps + 1,
          },
        });
      });

      await expect(container.localBackupUseCase.exportBackup()).rejects.toThrow(
        /integrity check|replay/i,
      );

      // 2. Import Phase A rejects the same divergent Epoch 0 'review' snapshot even with recomputed checksum
      const divergentPhaseADoc: BackupDocumentV3 = rebuildChecksumV3({
        ...cleanExport.document,
        data: {
          ...cleanExport.document.data,
          schedulingStates: cleanExport.document.data.schedulingStates.map((s) =>
            s.flashcardId === card2.id
              ? {
                  ...s,
                  snapshot: {
                    ...s.snapshot,
                    stability: s.snapshot.stability + 1.25,
                  },
                }
              : s,
          ),
        },
      });
      const phaseARes = parseAndValidateBackupJson(
        JSON.stringify(divergentPhaseADoc),
      );
      expect(phaseARes.isValid).toBe(false);
      expect(phaseARes.errors.map((e) => e.code)).toContain(
        'BACKUP_SNAPSHOT_DIVERGENCE',
      );
    });

    it('rejects Import Phase B merge when standalone-valid Epoch 0 review backup conflicts with existing local Epoch 0 ReviewLog', async () => {
      // Build standalone-valid Backup V3 containing card2 in Epoch 0 'review' state
      const srcFactory = new FakeIDBFactory();
      const {container: src, wsId, card2} = await setupMultiEpochWorkspace(
        srcFactory,
      );
      const validExport = await src.localBackupUseCase.exportBackup();
      const docData = validExport.document.data;

      // Build target DB containing the identical card2 & parent records,
      // missing card2 SchedulingState, and holding a different local Epoch 0 ReviewLog for card2.
      const targetFactory = new FakeIDBFactory();
      const target = createApplicationContainer({indexedDbFactory: targetFactory});
      const targetUow = new IndexedDbUnitOfWork(
        new IndexedDbClient({indexedDbFactory: targetFactory}),
      );
      const localInit = createInitialFsrsSnapshot('2026-12-07T08:00:00.000Z');
      const localRev = scheduleFsrs6Review({
        currentSnapshot: localInit,
        grade: 'good',
        reviewedAtIso: '2026-12-07T09:00:00.000Z',
      });
      const localOnlyLog: ReviewLog = {
        id: 'log-local-conflicting-e0',
        workspaceId: wsId,
        flashcardId: card2.id,
        schedulingEpoch: 0,
        grade: 'good',
        reviewedAtIso: '2026-12-07T09:00:00.000Z',
        durationMs: 1100,
        beforeSnapshot: localInit,
        afterSnapshot: localRev.nextSnapshot,
      };

      await targetUow.executeWithContext(
        [
          'workspaces',
          'userProfiles',
          'lexicalForms',
          'vocabularyItems',
          'decks',
          'flashcards',
          'reviewLogs',
        ],
        'readwrite',
        async (ctx) => {
          for (const w of docData.workspaces) await ctx.put('workspaces', w);
          for (const p of docData.userProfiles) await ctx.put('userProfiles', p);
          for (const lf of docData.lexicalForms) await ctx.put('lexicalForms', lf);
          for (const vi of docData.vocabularyItems) {
            await ctx.put('vocabularyItems', vi);
          }
          for (const d of docData.decks) await ctx.put('decks', d);
          const targetCard2 = docData.flashcards.find((c) => c.id === card2.id)!;
          await ctx.put('flashcards', targetCard2);
          await ctx.add('reviewLogs', localOnlyLog);
        },
      );
      for (const wp of docData.workspacePreferences) {
        await target.workspaceRepository.saveWorkspacePreferences(wp);
      }

      // Phase A standalone check on backup must be valid
      expect(parseAndValidateBackupJson(validExport.json).isValid).toBe(true);

      // Phase B merge combines incoming Epoch 0 'review' SchedulingState with [localOnlyLog, backupCard2Log]
      // and must reject with EPOCH_MERGE_CONFLICT rather than bypassing Epoch 0 non-learning replay.
      const importRes = await target.localBackupUseCase.importBackup(
        validExport.json,
        {confirmed: true},
      );
      expect(importRes.success).toBe(false);
      expect(importRes.status).toBe('rejected-conflict');
      expect(importRes.conflicts.map((c) => c.reasonCode)).toContain(
        'EPOCH_MERGE_CONFLICT',
      );

      // Existing local DB remains completely untouched (no partial writes)
      expect(
        await target.flashcardRepository.getSchedulingState(card2.id),
      ).toBeNull();
      const localLogsAfter =
        await target.flashcardRepository.listReviewLogs(card2.id);
      expect(localLogsAfter.map((l) => l.id)).toEqual([localOnlyLog.id]);
    });
  });

  describe('F. Additional Backup V3 Integrity & Canonicalization Coverage', () => {
    it('rejects missing SchedulingState with active history or post-reset 0-log baseline without mutating target DB', async () => {
      const srcFactory = new FakeIDBFactory();
      const {container: src, card2, card3} = await setupMultiEpochWorkspace(
        srcFactory,
      );
      const validExport = await src.localBackupUseCase.exportBackup();
      const validDoc = validExport.document;

      // Existing target DB with seeded guest data that must remain untouched
      const targetFactory = new FakeIDBFactory();
      const target = createApplicationContainer({indexedDbFactory: targetFactory});
      const targetSession =
        await target.guestSessionUseCase.enterOrResumeGuestSession();
      const existingDeck = await target.deckUseCase.createDeck({
        workspaceId: targetSession.workspace!.id,
        title: 'دسته محلی محافظت‌شده',
        description: '',
      });

      // 1. Missing SchedulingState for card2 (active Epoch 0 FSRS ReviewLog present)
      const missingActiveStateDoc: BackupDocumentV3 = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          schedulingStates: validDoc.data.schedulingStates.filter(
            (s) => s.flashcardId !== card2.id,
          ),
        },
      });
      const activeImportRes = await target.localBackupUseCase.importBackup(
        JSON.stringify(missingActiveStateDoc),
        {confirmed: true},
      );
      expect(activeImportRes.success).toBe(false);
      expect(activeImportRes.status).toBe('rejected-validation');
      expect(
        activeImportRes.validationErrors.map((e) => e.code),
      ).toContain('BACKUP_SNAPSHOT_DIVERGENCE');

      // 2. Missing SchedulingState for card3 (Epoch 1 ResetEvent present, 0 active logs)
      const missingPostResetStateDoc: BackupDocumentV3 = rebuildChecksumV3({
        ...validDoc,
        data: {
          ...validDoc.data,
          schedulingStates: validDoc.data.schedulingStates.filter(
            (s) => s.flashcardId !== card3.id,
          ),
        },
      });
      const resetImportRes = await target.localBackupUseCase.importBackup(
        JSON.stringify(missingPostResetStateDoc),
        {confirmed: true},
      );
      expect(resetImportRes.success).toBe(false);
      expect(resetImportRes.status).toBe('rejected-validation');
      expect(
        resetImportRes.validationErrors.map((e) => e.code),
      ).toContain('BACKUP_SNAPSHOT_DIVERGENCE');

      // Target DB still contains only its pre-existing workspace & deck
      expect(
        await target.workspaceRepository.findWorkspaceById(
          validDoc.data.workspaces[0].id,
        ),
      ).toBeNull();
      expect(
        await target.deckRepository.findById(existingDeck.deck.id),
      ).not.toBeNull();
    });

    it('rejects nested unknown keys across V3 metadata and entity/snapshot objects cleanly', async () => {
      const factory = new FakeIDBFactory();
      const {container} = await setupMultiEpochWorkspace(factory);
      const validDoc = (await container.localBackupUseCase.exportBackup())
        .document;

      // 1. Unknown key inside integrity
      const extraIntegrity = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          integrity: {
            ...validDoc.integrity,
            unexpectedIntegrityKey: 'bad',
          },
        }),
      );
      expect(extraIntegrity.isValid).toBe(false);
      expect(extraIntegrity.errors.map((e) => e.code)).toContain(
        'INVALID_METADATA',
      );

      // 2. Unknown key inside integrity.counts
      const extraCounts = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          integrity: {
            ...validDoc.integrity,
            counts: {
              ...validDoc.integrity.counts,
              unexpectedCountKey: 1,
            },
          },
        }),
      );
      expect(extraCounts.isValid).toBe(false);
      expect(extraCounts.errors.map((e) => e.code)).toContain(
        'INVALID_METADATA',
      );

      // 3. Unknown key inside legacyBaseline
      const extraLegacy = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          legacyBaseline: {
            ...validDoc.legacyBaseline,
            unexpectedBaselineKey: true,
          },
        }),
      );
      expect(extraLegacy.isValid).toBe(false);
      expect(extraLegacy.errors.map((e) => e.code)).toContain(
        'INVALID_METADATA',
      );

      // 4. Unknown key inside data object
      const extraDataKey = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          data: {
            ...validDoc.data,
            unexpectedCollection: [],
          },
        }),
      );
      expect(extraDataKey.isValid).toBe(false);
      expect(extraDataKey.errors.map((e) => e.code)).toContain(
        'INVALID_METADATA',
      );

      // 5. Unknown key inside nested SchedulingState, snapshot, SchedulingResetEvent, and resetSnapshot (checksum recomputed so Zod strictness runs)
      const cases = [
        {
          expectedCode: 'INVALID_RECORD',
          doc: rebuildChecksumV3({
            ...validDoc,
            data: {
              ...validDoc.data,
              schedulingStates: validDoc.data.schedulingStates.map((s, idx) =>
                idx === 0 ? ({...s, extraEntityProp: 'bad'} as never) : s,
              ),
            },
          }),
        },
        {
          expectedCode: 'INVALID_RECORD',
          doc: rebuildChecksumV3({
            ...validDoc,
            data: {
              ...validDoc.data,
              schedulingStates: validDoc.data.schedulingStates.map((s, idx) =>
                idx === 0
                  ? {
                      ...s,
                      snapshot: {...s.snapshot, extraSnapProp: 1} as never,
                    }
                  : s,
              ),
            },
          }),
        },
        {
          expectedCode: 'INVALID_RECORD',
          doc: rebuildChecksumV3({
            ...validDoc,
            data: {
              ...validDoc.data,
              schedulingResetEvents: validDoc.data.schedulingResetEvents.map(
                (ev, idx) =>
                  idx === 0 ? ({...ev, extraResetProp: 'bad'} as never) : ev,
              ),
            },
          }),
        },
        {
          expectedCode: 'BACKUP_RESET_CHAIN_INVALID',
          doc: rebuildChecksumV3({
            ...validDoc,
            data: {
              ...validDoc.data,
              schedulingResetEvents: validDoc.data.schedulingResetEvents.map(
                (ev, idx) =>
                  idx === 0
                    ? {
                        ...ev,
                        resetSnapshot: {
                          ...ev.resetSnapshot,
                          extraResetSnapProp: true,
                        } as never,
                      }
                    : ev,
              ),
            },
          }),
        },
      ] as const;

      for (const {doc, expectedCode} of cases) {
        const res = parseAndValidateBackupJson(JSON.stringify(doc));
        expect(res.isValid).toBe(false);
        expect(res.errors.map((e) => e.code)).toContain(expectedCode);
      }
    });

    it('preserves canonical checksum across nested object key reordering and whitespace while rejecting array order mutations and enforcing backup caps', async () => {
      expect(LEXIFLOW_BACKUP_MAX_JSON_BYTES).toBe(16 * 1024 * 1024);
      expect(LEXIFLOW_BACKUP_MAX_TOTAL_RECORDS).toBe(100_000);

      const factory = new FakeIDBFactory();
      const {container} = await setupMultiEpochWorkspace(factory);
      const validDoc = (await container.localBackupUseCase.exportBackup())
        .document;

      const reverseObjectKeysDeep = (value: unknown): unknown => {
        if (Array.isArray(value)) {
          return value.map(reverseObjectKeysDeep);
        }
        if (value !== null && typeof value === 'object') {
          const entries = Object.entries(value as Record<string, unknown>).reverse();
          return Object.fromEntries(
            entries.map(([k, v]) => [k, reverseObjectKeysDeep(v)]),
          );
        }
        return value;
      };

      // 1. Deeply reversed object keys yield identical checksum & pass validation
      const reorderedData = reverseObjectKeysDeep(
        validDoc.data,
      ) as BackupDocumentV3['data'];
      expect(computePayloadChecksum(reorderedData)).toBe(
        validDoc.integrity.payloadChecksum,
      );
      const reorderedDoc = reverseObjectKeysDeep({
        ...validDoc,
        data: reorderedData,
      });
      expect(
        parseAndValidateBackupJson(JSON.stringify(reorderedDoc)).isValid,
      ).toBe(true);

      // 2. Arbitrary JSON indentation/whitespace preserves validity
      expect(
        parseAndValidateBackupJson(JSON.stringify(validDoc, null, 4)).isValid,
      ).toBe(true);

      // 3. Reordering array elements (reviewLogs) alters checksum & fails unmodified doc with CHECKSUM_MISMATCH
      expect(validDoc.data.reviewLogs.length).toBeGreaterThan(1);
      const reorderedArrayData: BackupDocumentV3['data'] = {
        ...validDoc.data,
        reviewLogs: [...validDoc.data.reviewLogs].reverse(),
      };
      expect(computePayloadChecksum(reorderedArrayData)).not.toBe(
        validDoc.integrity.payloadChecksum,
      );
      const reorderedArrayRes = parseAndValidateBackupJson(
        JSON.stringify({
          ...validDoc,
          data: reorderedArrayData,
        }),
      );
      expect(reorderedArrayRes.isValid).toBe(false);
      expect(reorderedArrayRes.errors.map((e) => e.code)).toContain(
        'CHECKSUM_MISMATCH',
      );
    });
  });
});
