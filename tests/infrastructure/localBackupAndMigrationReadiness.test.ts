import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {
  LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
  LEXIFLOW_BACKUP_FORMAT_ID,
  LEXIFLOW_BACKUP_FORMAT_VERSION_V3,
  LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3,
  LocalBackupUseCase,
  type BackupDocumentV3,
} from '../../src/application';
import {
  ACTIVE_ARCHIVE_METADATA,
  createInitialFsrsSnapshot,
  prepareLexicalForm,
  scheduleFsrs6Review,
  type Deck,
  type Flashcard,
  type FsrsSchedulingSnapshot,
  type LexicalForm,
  type MediaSource,
  type ReviewLog,
  type SchedulingState,
  type Transcript,
  type TranscriptSegment,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
  type WorkspacePreferences,
} from '../../src/domain';
import {IndexedDbLocalBackupService} from '../../src/infrastructure/backup/IndexedDbLocalBackupService';
import {
  buildBackupDocumentV1,
  buildBackupDocumentV2,
  computePayloadChecksum,
} from '../../src/infrastructure/backup/backupSerializer';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  IndexedDbClient,
  IndexedDbUnitOfWork,
} from '../../src/infrastructure/database';
import {LOCAL_SESSION_META_KEY} from '../../src/infrastructure/repositories/workspaceRecordValidators';

const baseSnapshot: FsrsSchedulingSnapshot = createInitialFsrsSnapshot(
  '2026-12-04T10:00:00.000Z',
);

const step1Result = scheduleFsrs6Review({
  currentSnapshot: baseSnapshot,
  grade: 'hard',
  reviewedAtIso: '2026-12-04T10:05:00.000Z',
});

const afterSnapshot1: FsrsSchedulingSnapshot = step1Result.nextSnapshot;

const step2Result = scheduleFsrs6Review({
  currentSnapshot: afterSnapshot1,
  grade: 'easy',
  reviewedAtIso: '2026-12-05T10:15:00.000Z',
  learningStepOverride: step1Result.nextLearningStep,
});

const afterSnapshot2: FsrsSchedulingSnapshot = step2Result.nextSnapshot;

function makeGuestSeedBundle(prefix = 'g1') {
  const workspaceId = `ws-${prefix}`;
  const profileId = `prof-${prefix}`;
  const lexicalId = `lex-${prefix}`;
  const vocabId = `voc-${prefix}`;
  const occId = `occ-${prefix}`;
  const deckId = `deck-${prefix}`;
  const cardId = `card-${prefix}`;
  const schedId = `sched-${prefix}`;
  const log1Id = `log-${prefix}-1`;
  const log2Id = `log-${prefix}-2`;

  const workspace: Workspace = {
    id: workspaceId,
    ownerUserId: null,
    ownershipMode: 'guest-local',
    name: `فضای مهمان ${prefix}`,
    createdAtIso: '2026-12-04T08:00:00.000Z',
    updatedAtIso: '2026-12-04T08:10:00.000Z',
  };

  const profile: UserProfile = {
    id: profileId,
    displayName: `مهمان ${prefix}`,
    email: null,
    mode: 'guest',
    activeWorkspaceId: workspaceId,
    dailyGoalTarget: 25,
    createdAtIso: '2026-12-04T08:00:00.000Z',
  };

  const preferences: WorkspacePreferences = {
    workspaceId,
    locale: {
      uiLocale: 'fa',
      direction: 'rtl',
      contentLocale: 'en',
      contentDirection: 'ltr',
    },
    updatedAtIso: '2026-12-04T08:15:00.000Z',
  };

  const preparedLex = prepareLexicalForm(
    prefix === 'g1' ? 'Resilience' : 'Serendipity',
    'en',
  );
  const lexicalForm: LexicalForm = {
    id: lexicalId,
    writtenForm: preparedLex.writtenForm,
    normalizedForm: preparedLex.normalizedForm,
    language: 'en',
    ipa: prefix === 'g1' ? '/rɪˈzɪliəns/' : '/ˌsɛrənˈdɪpɪti/',
    createdAtIso: '2026-12-04T08:20:00.000Z',
  };

  const vocabItem: VocabularyItem = {
    id: vocabId,
    workspaceId,
    lexicalFormId: lexicalId,
    senseIndex: 1,
    partOfSpeech: 'noun',
    persianMeaning: prefix === 'g1' ? 'تاب‌آوری' : 'خوش‌شانسی غیرمنتظره',
    category: 'word',
    cefrLevel: 'B2',
    usageNoteFa: 'کاربرد رسمی و عمومی',
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T08:25:00.000Z',
    updatedAtIso: '2026-12-04T08:25:00.000Z',
  };

  const mediaSourceId = `ms-${prefix}`;
  const transcriptId = `tr-${prefix}`;
  const segmentId = `seg-${prefix}`;

  const mediaSource: MediaSource = {
    id: mediaSourceId,
    workspaceId,
    title: `Media ${prefix}`,
    kind: 'pasted-transcript',
    sourceUrl: null,
    localFileName: null,
    onlineMetadata: null,
    localMetadata: null,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T08:16:00.000Z',
    updatedAtIso: '2026-12-04T08:16:00.000Z',
  };

  const transcript: Transcript = {
    id: transcriptId,
    workspaceId,
    mediaSourceId,
    language: 'en',
    format: 'plain',
    origin: 'pasted-text',
    versionNumber: 1,
    parentTranscriptId: null,
    isActiveVersion: true,
    contentHash: `hash-${prefix}`,
    segmentCount: 1,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T08:17:00.000Z',
    updatedAtIso: '2026-12-04T08:17:00.000Z',
  };

  const segmentText =
    prefix === 'g1'
      ? 'Her resilience inspired the whole team.'
      : 'Meeting you here was pure serendipity.';

  const transcriptSegment: TranscriptSegment = {
    id: segmentId,
    workspaceId,
    transcriptId,
    segmentIndex: 0,
    startMs: 0,
    endMs: 5000,
    speaker: null,
    text: segmentText,
  };

  const occurrence: VocabularyOccurrence = {
    id: occId,
    workspaceId,
    vocabularyItemId: vocabId,
    transcriptId,
    transcriptSegmentId: segmentId,
    startOffset: prefix === 'g1' ? 4 : 26,
    endOffset: prefix === 'g1' ? 14 : 37,
    contextSnippetEn: segmentText,
    contextTranslationFa:
      prefix === 'g1'
        ? 'تاب‌آوری او به تمام تیم انگیزه داد.'
        : 'دیدار شما اینجا یک اتفاق خوب تصادفی بود.',
    createdAtIso: '2026-12-04T08:30:00.000Z',
  };

  const deck: Deck = {
    id: deckId,
    workspaceId,
    title: `دسته ${prefix}`,
    description: 'توضیح دسته آزمایشی',
    mediaSourceId: null,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T08:35:00.000Z',
    updatedAtIso: '2026-12-04T08:35:00.000Z',
  };

  const flashcard: Flashcard = {
    id: cardId,
    workspaceId,
    deckId,
    vocabularyItemId: vocabId,
    primaryOccurrenceId: occId,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: '2026-12-04T08:40:00.000Z',
    updatedAtIso: '2026-12-04T08:40:00.000Z',
  };

  const schedulingState: SchedulingState = {
    id: schedId,
    workspaceId,
    flashcardId: cardId,
    algorithm: 'fsrs-6',
    schedulingEpoch: 0,
    snapshot: afterSnapshot2,
    updatedAtIso: '2026-12-05T10:15:00.000Z',
  };

  // Deliberately ordered out-of-chronological insertion order to verify export sorting
  const reviewLogLater: ReviewLog = {
    id: log2Id,
    workspaceId,
    flashcardId: cardId,
    schedulingEpoch: 0,
    grade: 'easy',
    reviewedAtIso: '2026-12-05T10:15:00.000Z',
    durationMs: 2400,
    beforeSnapshot: afterSnapshot1,
    afterSnapshot: afterSnapshot2,
  };

  const reviewLogEarlier: ReviewLog = {
    id: log1Id,
    workspaceId,
    flashcardId: cardId,
    schedulingEpoch: 0,
    grade: 'hard',
    reviewedAtIso: '2026-12-04T10:05:00.000Z',
    durationMs: 3100,
    beforeSnapshot: baseSnapshot,
    afterSnapshot: afterSnapshot1,
  };

  return {
    workspace,
    profile,
    preferences,
    mediaSource,
    transcript,
    transcriptSegment,
    lexicalForm,
    vocabItem,
    occurrence,
    deck,
    flashcard,
    schedulingState,
    reviewLogEarlier,
    reviewLogLater,
  };
}

async function seedGuestDataCleanly(factory: IDBFactory, prefix = 'g1') {
  const container = createApplicationContainer({indexedDbFactory: factory});
  const seed = makeGuestSeedBundle(prefix);

  await container.workspaceRepository.saveWorkspace(seed.workspace);
  await container.workspaceRepository.saveWorkspacePreferences(seed.preferences);

  const uow = container.unitOfWork as IndexedDbUnitOfWork;
  await uow.executeWithContext(
    ['userProfiles', 'appMeta'],
    'readwrite',
    async (ctx) => {
      await ctx.put('userProfiles', seed.profile);
      await ctx.put('appMeta', {
        key: LOCAL_SESSION_META_KEY,
        mode: 'guest',
        profileId: seed.profile.id,
        workspaceId: seed.workspace.id,
        updatedAtIso: '2026-12-04T09:00:00.000Z',
      });
    },
  );

  await container.mediaSourceRepository.saveMediaSource(seed.mediaSource);
  await container.transcriptRepository.createTranscriptVersion(seed.transcript, [
    seed.transcriptSegment,
  ]);
  await container.vocabularyRepository.saveLexicalForm(seed.lexicalForm);
  await container.vocabularyRepository.saveVocabularyItem(seed.vocabItem);
  await container.vocabularyRepository.saveOccurrence(seed.occurrence);
  await container.deckRepository.saveDeck(seed.deck);
  await container.flashcardRepository.saveFlashcard(seed.flashcard);
  await container.flashcardRepository.saveSchedulingState(seed.schedulingState);
  await container.flashcardRepository.appendReviewLog(seed.reviewLogLater);
  await container.flashcardRepository.appendReviewLog(seed.reviewLogEarlier);

  return {container, seed};
}

function tamperChecksum(doc: BackupDocumentV3): BackupDocumentV3 {
  return {
    ...doc,
    integrity: {
      ...doc.integrity,
      payloadChecksum: '00000000',
    },
  };
}

describe('Stage 2.5: Local Migration Readiness & Versioned JSON Backup', () => {
  describe('Export behavior, format metadata, and security/session isolation', () => {
    it('exports all 10 guest-local entity collections with exact counts, checksum, chronological review logs, and zero session/cloud leakage', async () => {
      const factory = new FakeIDBFactory();
      const {container, seed} = await seedGuestDataCleanly(factory, 'g1');

      // Seed an unrelated account-cloud workspace, authenticated profile, cloud-exclusive lexical form,
      // and secret-like unrelated appMeta key to verify strict guest-local allowlist exclusion.
      const uow = container.unitOfWork as IndexedDbUnitOfWork;
      await uow.executeWithContext(
        ['workspaces', 'userProfiles', 'lexicalForms', 'vocabularyItems', 'appMeta'],
        'readwrite',
        async (ctx) => {
          await ctx.put('workspaces', {
            id: 'ws-cloud-1',
            ownerUserId: 'user-auth-1',
            ownershipMode: 'account-cloud',
            name: 'Cloud Workspace',
            createdAtIso: '2026-12-04T07:00:00.000Z',
            updatedAtIso: '2026-12-04T07:00:00.000Z',
          });
          await ctx.put('userProfiles', {
            id: 'user-auth-1',
            displayName: 'Authenticated User',
            email: 'user@example.com',
            mode: 'authenticated',
            activeWorkspaceId: 'ws-cloud-1',
            dailyGoalTarget: 30,
            createdAtIso: '2026-12-04T07:00:00.000Z',
          });
          const cloudLex = prepareLexicalForm('Ephemeral', 'en');
          await ctx.put('lexicalForms', {
            id: 'lex-cloud-only',
            writtenForm: cloudLex.writtenForm,
            normalizedForm: cloudLex.normalizedForm,
            language: 'en',
            ipa: null,
            createdAtIso: '2026-12-04T07:05:00.000Z',
          });
          await ctx.put('vocabularyItems', {
            id: 'voc-cloud-1',
            workspaceId: 'ws-cloud-1',
            lexicalFormId: 'lex-cloud-only',
            senseIndex: 1,
            partOfSpeech: 'adjective',
            persianMeaning: 'زودگذر',
            category: 'word',
            cefrLevel: 'C1',
            usageNoteFa: null,
            archive: ACTIVE_ARCHIVE_METADATA,
            createdAtIso: '2026-12-04T07:06:00.000Z',
            updatedAtIso: '2026-12-04T07:06:00.000Z',
          });
          await ctx.put('appMeta', {
            key: 'internal:secret-token',
            token: 'should-never-export',
          });
        },
      );

      const exported = await container.localBackupUseCase.exportBackup();
      const doc = exported.document;

      expect(doc.formatId).toBe(LEXIFLOW_BACKUP_FORMAT_ID);
      expect(doc.formatVersion).toBe(LEXIFLOW_BACKUP_FORMAT_VERSION_V3);
      expect(doc.applicationId).toBe('lexiflow2');
      expect(doc.schemaVersion).toBe(LEXIFLOW_BACKUP_SOURCE_SCHEMA_VERSION_V3);
      expect(doc.integrity.checksumAlgorithm).toBe(
        LEXIFLOW_BACKUP_CHECKSUM_ALGORITHM,
      );
      expect(doc.integrity.payloadChecksum).toBe(
        computePayloadChecksum(doc.data),
      );
      expect(exported.fileName).toMatch(/^lexiflow2-backup-\d{4}-\d{2}-\d{2}\.json$/);

      expect(doc.integrity.counts).toEqual({
        workspaces: 1,
        userProfiles: 1,
        workspacePreferences: 1,
        lexicalForms: 1,
        vocabularyItems: 1,
        vocabularyOccurrences: 1,
        decks: 1,
        flashcards: 1,
        schedulingStates: 1,
        reviewLogs: 2,
        schedulingResetEvents: 0,
        mediaSources: 1,
        transcripts: 1,
        transcriptSegments: 1,
        totalRecords: 14,
      });

      // Cloud records & session pointers must never appear in exported JSON
      expect(doc.data.workspaces.map((w) => w.id)).toEqual([seed.workspace.id]);
      expect(doc.data.userProfiles.map((p) => p.id)).toEqual([seed.profile.id]);
      expect(doc.data.lexicalForms.map((l) => l.id)).toEqual([
        seed.lexicalForm.id,
      ]);
      expect(exported.json).not.toContain(LOCAL_SESSION_META_KEY);
      expect(exported.json).not.toContain('should-never-export');
      expect(exported.json).not.toContain('user@example.com');
      expect(exported.json).not.toContain('ws-cloud-1');

      // ReviewLog chronological ordering & FSRS snapshots preserved
      expect(doc.data.reviewLogs.map((l) => l.id)).toEqual([
        seed.reviewLogEarlier.id,
        seed.reviewLogLater.id,
      ]);
      expect(doc.data.schedulingStates[0].snapshot).toEqual(afterSnapshot2);
      expect(doc.data.reviewLogs[0].beforeSnapshot).toEqual(baseSnapshot);
      expect(doc.data.reviewLogs[1].afterSnapshot).toEqual(afterSnapshot2);

      // Export must remain strictly readonly
      const sessionMetaAfter = await uow.executeWithContext(
        ['appMeta'],
        'readonly',
        (ctx) => ctx.get('appMeta', LOCAL_SESSION_META_KEY),
      );
      expect(sessionMetaAfter).toMatchObject({
        key: LOCAL_SESSION_META_KEY,
        workspaceId: seed.workspace.id,
      });
    });
  });

  describe('Pre-write validation & versioned format checks', () => {
    it('rejects malformed JSON, unsupported format/version/app/schema, checksum mismatch, and count mismatch without touching IndexedDB', async () => {
      const factory = new FakeIDBFactory();
      const sourceContainer = await seedGuestDataCleanly(factory, 'g1');
      const validExport = await sourceContainer.container.localBackupUseCase.exportBackup();

      const emptyFactory = new FakeIDBFactory();
      const targetContainer = createApplicationContainer({
        indexedDbFactory: emptyFactory,
      });

      // 1. Malformed JSON
      const malformed =
        await targetContainer.localBackupUseCase.previewImport('{bad json');
      expect(malformed.isValid).toBe(false);
      expect(malformed.validationErrors[0].code).toBe('MALFORMED_JSON');

      // 2. Unsupported formatId / formatVersion / applicationId / schemaVersion
      const badFormatDoc = {
        ...validExport.document,
        formatId: 'other.format',
        formatVersion: 99,
        applicationId: 'other-app',
        schemaVersion: 99,
      };
      const badFormatPreview =
        await targetContainer.localBackupUseCase.previewImport(
          JSON.stringify(badFormatDoc),
        );
      expect(badFormatPreview.isValid).toBe(false);
      expect(badFormatPreview.validationErrors.map((e) => e.code)).toEqual(
        expect.arrayContaining([
          'UNSUPPORTED_FORMAT',
          'UNSUPPORTED_FORMAT_VERSION',
          'UNSUPPORTED_APPLICATION',
          'UNSUPPORTED_SCHEMA_VERSION',
        ]),
      );

      // 3. Invalid exportedAtIso
      const badTimePreview =
        await targetContainer.localBackupUseCase.previewImport(
          JSON.stringify({
            ...validExport.document,
            exportedAtIso: 'not-a-timestamp',
          }),
        );
      expect(badTimePreview.isValid).toBe(false);
      expect(badTimePreview.validationErrors.map((e) => e.code)).toContain(
        'INVALID_METADATA',
      );

      // 4. Tampered payload -> CHECKSUM_MISMATCH
      const tamperedPayloadDoc: BackupDocumentV3 = {
        ...validExport.document,
        data: {
          ...validExport.document.data,
          decks: [
            {
              ...validExport.document.data.decks[0],
              title: 'Tampered Title',
            },
          ],
        },
      };
      const checksumMismatch =
        await targetContainer.localBackupUseCase.previewImport(
          JSON.stringify(tamperedPayloadDoc),
        );
      expect(checksumMismatch.isValid).toBe(false);
      expect(checksumMismatch.validationErrors.map((e) => e.code)).toContain(
        'CHECKSUM_MISMATCH',
      );

      // 5. Tampered checksum metadata directly
      const fakeChecksum = await targetContainer.localBackupUseCase.previewImport(
        JSON.stringify(tamperChecksum(validExport.document)),
      );
      expect(fakeChecksum.isValid).toBe(false);
      expect(fakeChecksum.validationErrors.map((e) => e.code)).toContain(
        'CHECKSUM_MISMATCH',
      );

      // 6. Count mismatch
      const countMismatchDoc: BackupDocumentV3 = {
        ...validExport.document,
        integrity: {
          ...validExport.document.integrity,
          counts: {
            ...validExport.document.integrity.counts,
            decks: 99,
          },
        },
      };
      const countMismatch =
        await targetContainer.localBackupUseCase.previewImport(
          JSON.stringify(countMismatchDoc),
        );
      expect(countMismatch.isValid).toBe(false);
      expect(countMismatch.validationErrors.map((e) => e.code)).toContain(
        'COUNT_MISMATCH',
      );
    });

    it('rejects invalid records (zero silent drops), forbidden session/secret keys, forbidden ownership, duplicate keys, and dangling/cross-workspace references', async () => {
      const factory = new FakeIDBFactory();
      const {container: srcContainer} = await seedGuestDataCleanly(
        factory,
        'g1',
      );
      const validExport = await srcContainer.localBackupUseCase.exportBackup();
      const baseData = validExport.document.data;

      const target = createApplicationContainer({
        indexedDbFactory: new FakeIDBFactory(),
      });

      // 1. Forbidden session pointer & secret keys
      const withForbiddenKeys = {
        ...validExport.document,
        session: {key: LOCAL_SESSION_META_KEY},
        data: {
          ...baseData,
          tokens: {accessToken: 'abc'},
        },
      };
      const forbiddenKeysRes = await target.localBackupUseCase.previewImport(
        JSON.stringify(withForbiddenKeys),
      );
      expect(forbiddenKeysRes.isValid).toBe(false);
      expect(forbiddenKeysRes.validationErrors.map((e) => e.code)).toEqual(
        expect.arrayContaining([
          'FORBIDDEN_SESSION_POINTER',
          'FORBIDDEN_SECRET_MATERIAL',
        ]),
      );

      // 2. Forbidden account-cloud ownership & authenticated email profile
      const forbiddenOwnershipDoc = buildBackupDocumentV2(
        {
          ...baseData,
          workspaces: [
            {
              ...baseData.workspaces[0],
              ownershipMode: 'account-cloud',
              ownerUserId: 'cloud-user-1',
            } as unknown as Workspace,
          ],
          userProfiles: [
            {
              ...baseData.userProfiles[0],
              mode: 'authenticated',
              email: 'bad@example.com',
            } as unknown as UserProfile,
          ],
        },
        validExport.document.exportedAtIso,
      );
      const ownershipRes = await target.localBackupUseCase.importBackup(
        JSON.stringify(forbiddenOwnershipDoc),
        {confirmed: true},
      );
      expect(ownershipRes.success).toBe(false);
      expect(ownershipRes.status).toBe('rejected-validation');
      expect(ownershipRes.rejectedCounts.workspaces).toBe(1);
      expect(ownershipRes.rejectedCounts.userProfiles).toBe(1);
      expect(ownershipRes.validationErrors.map((e) => e.code)).toContain(
        'FORBIDDEN_OWNERSHIP',
      );

      // 3. Invalid record fields + extra strict properties (zero silent drop)
      const invalidDeckDoc = buildBackupDocumentV2(
        {
          ...baseData,
          decks: [
            {
              ...baseData.decks[0],
              title: '   ',
              unexpectedField: 'boom',
            } as unknown as Deck,
          ],
        },
        validExport.document.exportedAtIso,
      );
      const invalidDeckRes = await target.localBackupUseCase.previewImport(
        JSON.stringify(invalidDeckDoc),
      );
      expect(invalidDeckRes.isValid).toBe(false);
      expect(invalidDeckRes.rejectedCounts.decks).toBe(1);
      expect(invalidDeckRes.validationErrors.map((e) => e.code)).toContain(
        'INVALID_RECORD',
      );

      // 4. Duplicate IDs and duplicate unique keys inside backup
      const dupNormalizedLexDoc = buildBackupDocumentV2(
        {
          ...baseData,
          lexicalForms: [
            baseData.lexicalForms[0],
            {
              ...baseData.lexicalForms[0],
              id: 'lex-duplicate-norm',
            },
          ],
        },
        validExport.document.exportedAtIso,
      );
      const dupRes = await target.localBackupUseCase.previewImport(
        JSON.stringify(dupNormalizedLexDoc),
      );
      expect(dupRes.isValid).toBe(false);
      expect(dupRes.validationErrors.map((e) => e.code)).toContain(
        'DUPLICATE_UNIQUE_KEY',
      );

      // 5. Dangling reference and cross-workspace reference
      const otherSeed = makeGuestSeedBundle('g2');
      const crossWsDoc = buildBackupDocumentV2(
        {
          ...baseData,
          workspaces: [...baseData.workspaces, otherSeed.workspace],
          flashcards: [
            {
              ...baseData.flashcards[0],
              workspaceId: otherSeed.workspace.id,
            },
          ],
        },
        validExport.document.exportedAtIso,
      );
      const crossWsRes = await target.localBackupUseCase.previewImport(
        JSON.stringify(crossWsDoc),
      );
      expect(crossWsRes.isValid).toBe(false);
      expect(crossWsRes.validationErrors.map((e) => e.code)).toContain(
        'CROSS_WORKSPACE_REFERENCE',
      );

      const danglingDoc = buildBackupDocumentV2(
        {
          ...baseData,
          decks: [],
        },
        validExport.document.exportedAtIso,
      );
      const danglingRes = await target.localBackupUseCase.previewImport(
        JSON.stringify(danglingDoc),
      );
      expect(danglingRes.isValid).toBe(false);
      expect(danglingRes.validationErrors.map((e) => e.code)).toContain(
        'DANGLING_REFERENCE',
      );
    });
  });

  describe('Roundtrip import, confirmation gate, conflict rules, idempotency, and rollback', () => {
    it('restores complete backup into an empty database, enforces confirmation gate, supports idempotent re-import, and preserves active local session', async () => {
      const sourceFactory = new FakeIDBFactory();
      const {container: srcContainer, seed: seed1} = await seedGuestDataCleanly(
        sourceFactory,
        'g1',
      );
      const backup1 = await srcContainer.localBackupUseCase.exportBackup();

      // Target already has an active guest session g2
      const targetFactory = new FakeIDBFactory();
      const {container: targetContainer, seed: seed2} =
        await seedGuestDataCleanly(targetFactory, 'g2');

      // Confirmation gate must reject unconfirmed calls
      await expect(
        targetContainer.localBackupUseCase.importBackup(backup1.json, {
          confirmed: false,
        }),
      ).rejects.toThrow(/confirmation/i);

      // Preview before import: zero writes
      const preview = await targetContainer.localBackupUseCase.previewImport(
        backup1.json,
      );
      expect(preview.isValid).toBe(true);
      expect(preview.canImport).toBe(true);
      expect(preview.importableCounts.totalRecords).toBe(14);
      expect(preview.conflicts).toHaveLength(0);
      expect(
        await targetContainer.workspaceRepository.findWorkspaceById(
          seed1.workspace.id,
        ),
      ).toBeNull();

      // Confirmed import merges g1 cleanly alongside existing g2
      const importResult = await targetContainer.localBackupUseCase.importBackup(
        backup1.json,
        {confirmed: true},
      );
      expect(importResult.success).toBe(true);
      expect(importResult.status).toBe('imported');
      expect(importResult.importedCounts.totalRecords).toBe(14);

      // Both workspaces and all restored entities exist with exact round-trip fidelity
      expect(
        await targetContainer.workspaceRepository.findWorkspaceById(
          seed1.workspace.id,
        ),
      ).toEqual(seed1.workspace);
      expect(
        await targetContainer.workspaceRepository.getWorkspacePreferences(
          seed1.workspace.id,
        ),
      ).toEqual(seed1.preferences);
      expect(
        await targetContainer.deckRepository.listByWorkspace(
          seed1.workspace.id,
        ),
      ).toEqual([seed1.deck]);
      expect(
        await targetContainer.flashcardRepository.getSchedulingState(
          seed1.flashcard.id,
        ),
      ).toEqual(seed1.schedulingState);
      expect(
        await targetContainer.flashcardRepository.listReviewLogs(
          seed1.flashcard.id,
        ),
      ).toEqual([seed1.reviewLogEarlier, seed1.reviewLogLater]);

      // Active local session pointer for g2 MUST remain completely untouched
      const uow = targetContainer.unitOfWork as IndexedDbUnitOfWork;
      const sessionAfter = await uow.executeWithContext(
        ['appMeta'],
        'readonly',
        (ctx) => ctx.get('appMeta', LOCAL_SESSION_META_KEY),
      );
      expect(sessionAfter).toMatchObject({
        key: LOCAL_SESSION_META_KEY,
        profileId: seed2.profile.id,
        workspaceId: seed2.workspace.id,
      });

      // Repeated import is idempotent and yields no-op-identical
      const reimport = await targetContainer.localBackupUseCase.importBackup(
        backup1.json,
        {confirmed: true},
      );
      expect(reimport.success).toBe(true);
      expect(reimport.status).toBe('no-op-identical');
      expect(reimport.importedCounts.totalRecords).toBe(0);
      expect(reimport.skippedCounts.totalRecords).toBe(14);
    });

    it('detects all conflict types cleanly and rejects entire import without partial writes or silent overwrites', async () => {
      const factory = new FakeIDBFactory();
      const {container, seed} = await seedGuestDataCleanly(factory, 'g1');
      const exported = await container.localBackupUseCase.exportBackup();
      const baseData = exported.document.data;

      // 1. Existing record with same ID but modified content -> ID_CONTENT_MISMATCH
      const modifiedDeckDoc = buildBackupDocumentV2(
        {
          ...baseData,
          decks: [{...seed.deck, title: 'Renamed Elsewhere'}],
        },
        exported.document.exportedAtIso,
      );
      const idMismatchRes = await container.localBackupUseCase.importBackup(
        JSON.stringify(modifiedDeckDoc),
        {confirmed: true},
      );
      expect(idMismatchRes.success).toBe(false);
      expect(idMismatchRes.status).toBe('rejected-conflict');
      expect(idMismatchRes.conflicts[0]).toMatchObject({
        entityType: 'deck',
        recordId: seed.deck.id,
        reasonCode: 'ID_CONTENT_MISMATCH',
      });
      // Original local deck remains untouched
      expect(
        (await container.deckRepository.findById(seed.deck.id))?.title,
      ).toBe(seed.deck.title);

      // 2. Different ID with matching normalized LexicalForm -> DUPLICATE_LEXICAL_FORM
      const seed2 = makeGuestSeedBundle('g2');
      const dupLexDoc = buildBackupDocumentV1(
        {
          workspaces: [seed2.workspace],
          userProfiles: [seed2.profile],
          workspacePreferences: [seed2.preferences],
          lexicalForms: [
            {
              ...seed.lexicalForm,
              id: 'lex-different-id',
            },
          ],
          vocabularyItems: [
            {
              ...seed2.vocabItem,
              lexicalFormId: 'lex-different-id',
            },
          ],
          vocabularyOccurrences: [seed2.occurrence],
          decks: [seed2.deck],
          flashcards: [seed2.flashcard],
          schedulingStates: [seed2.schedulingState],
          reviewLogs: [seed2.reviewLogEarlier],
        },
        exported.document.exportedAtIso,
      );
      const dupLexRes = await container.localBackupUseCase.importBackup(
        JSON.stringify(dupLexDoc),
        {confirmed: true},
      );
      expect(dupLexRes.success).toBe(false);
      expect(dupLexRes.status).toBe('rejected-conflict');
      expect(dupLexRes.conflicts.map((c) => c.reasonCode)).toContain(
        'DUPLICATE_LEXICAL_FORM',
      );
      // Verify g2 parent workspace was NOT partially written due to atomic conflict abort
      expect(
        await container.workspaceRepository.findWorkspaceById(
          seed2.workspace.id,
        ),
      ).toBeNull();

      // 3. ReviewLog ID collision with differing fields -> REVIEW_LOG_ID_COLLISION
      const logCollisionDoc = buildBackupDocumentV2(
        {
          ...baseData,
          reviewLogs: [
            seed.reviewLogEarlier,
            {
              ...seed.reviewLogLater,
              durationMs: 9999,
            },
          ],
        },
        exported.document.exportedAtIso,
      );
      const logCollisionRes = await container.localBackupUseCase.importBackup(
        JSON.stringify(logCollisionDoc),
        {confirmed: true},
      );
      expect(logCollisionRes.success).toBe(false);
      expect(logCollisionRes.status).toBe('rejected-conflict');
      expect(logCollisionRes.conflicts.map((c) => c.reasonCode)).toContain(
        'REVIEW_LOG_ID_COLLISION',
      );

      // 4. Local account-cloud protection -> ACCOUNT_OWNERSHIP_PROTECTED
      const uow = container.unitOfWork as IndexedDbUnitOfWork;
      await uow.executeWithContext(['workspaces'], 'readwrite', async (ctx) => {
        await ctx.put('workspaces', {
          ...seed2.workspace,
          ownershipMode: 'account-cloud',
          ownerUserId: 'cloud-owner-1',
        });
      });
      const protectCloudDoc = buildBackupDocumentV2(
        {
          workspaces: [seed2.workspace],
          userProfiles: [],
          workspacePreferences: [],
          lexicalForms: [],
          vocabularyItems: [],
          vocabularyOccurrences: [],
          decks: [],
          flashcards: [],
          schedulingStates: [],
          reviewLogs: [],
          mediaSources: [],
          transcripts: [],
          transcriptSegments: [],
        },
        exported.document.exportedAtIso,
      );
      const protectRes = await container.localBackupUseCase.previewImport(
        JSON.stringify(protectCloudDoc),
      );
      expect(protectRes.canImport).toBe(false);
      expect(protectRes.conflicts[0]).toMatchObject({
        reasonCode: 'ACCOUNT_OWNERSHIP_PROTECTED',
      });
    });

    it('rolls back all writes atomically on mid-import failure, enforces ReviewLog append-only ctx.add, and recovers on subsequent valid import', async () => {
      const sourceFactory = new FakeIDBFactory();
      const {container: srcContainer, seed} = await seedGuestDataCleanly(
        sourceFactory,
        'g1',
      );
      const backup = await srcContainer.localBackupUseCase.exportBackup();

      const targetFactory = new FakeIDBFactory();
      const client = new IndexedDbClient({indexedDbFactory: targetFactory});
      const uow = new IndexedDbUnitOfWork(client);

      // Intercept executeWithContext to inspect ctx.add / ctx.put and simulate failure on second reviewLog add
      const originalExecuteWithContext = uow.executeWithContext.bind(uow);
      const putStores: string[] = [];
      const addStores: string[] = [];
      let failSecondReviewLogAdd = true;

      vi.spyOn(uow, 'executeWithContext').mockImplementation(
        async (scope, mode, work) => {
          return originalExecuteWithContext(scope, mode, async (ctx) => {
            let reviewLogAdds = 0;
            const wrappedCtx: typeof ctx = {
              transaction: ctx.transaction,
              mode: ctx.mode,
              storeNames: ctx.storeNames,
              isActive: () => ctx.isActive(),
              store: (s) => ctx.store(s),
              get: (s, k) => ctx.get(s, k),
              getAll: (s, q) => ctx.getAll(s, q),
              getByIndex: (s, i, q) => ctx.getByIndex(s, i, q),
              getAllByIndex: (s, i, q) => ctx.getAllByIndex(s, i, q),
              count: (s, q) => ctx.count(s, q),
              put: (s, v, k) => {
                putStores.push(s);
                return ctx.put(s, v, k);
              },
              add: (s, v, k) => {
                addStores.push(s);
                if (s === 'reviewLogs') {
                  reviewLogAdds += 1;
                  if (failSecondReviewLogAdd && reviewLogAdds === 2) {
                    throw new Error('Simulated mid-transaction failure');
                  }
                }
                return ctx.add(s, v, k);
              },
              abort: () => ctx.abort(),
            };
            return work(wrappedCtx);
          });
        },
      );

      const service = new IndexedDbLocalBackupService(uow);
      const useCase = new LocalBackupUseCase({localBackupService: service});

      const failedImport = await useCase.importBackup(backup.json, {
        confirmed: true,
      });
      expect(failedImport.success).toBe(false);
      expect(failedImport.status).toBe('failed');
      expect(failedImport.errorMessage).toContain(
        'Simulated mid-transaction failure',
      );
      // Verify ReviewLog used strictly add (never put)
      expect(putStores).not.toContain('reviewLogs');
      expect(addStores).toContain('reviewLogs');

      // Verify full atomic rollback: parent workspace, deck, flashcard, schedulingState, and first reviewLog are ALL absent
      const countsAfterFailure = await originalExecuteWithContext(
        [
          'workspaces',
          'decks',
          'vocabularyItems',
          'flashcards',
          'schedulingStates',
          'reviewLogs',
        ],
        'readonly',
        async (ctx) => ({
          workspaces: await ctx.count('workspaces'),
          decks: await ctx.count('decks'),
          vocab: await ctx.count('vocabularyItems'),
          cards: await ctx.count('flashcards'),
          sched: await ctx.count('schedulingStates'),
          logs: await ctx.count('reviewLogs'),
        }),
      );
      expect(countsAfterFailure).toEqual({
        workspaces: 0,
        decks: 0,
        vocab: 0,
        cards: 0,
        sched: 0,
        logs: 0,
      });

      // Recovery: next clean import completes fully without leftover partial state
      failSecondReviewLogAdd = false;
      const recovered = await useCase.importBackup(backup.json, {
        confirmed: true,
      });
      expect(recovered.success).toBe(true);
      expect(recovered.status).toBe('imported');
      expect(recovered.importedCounts.totalRecords).toBe(14);

      const persistedWorkspace = await originalExecuteWithContext(
        ['workspaces'],
        'readonly',
        (ctx) => ctx.get<Workspace>('workspaces', seed.workspace.id),
      );
      expect(persistedWorkspace).toEqual(seed.workspace);
    });

    it('rejects concurrent overlapping importBackup calls cleanly', async () => {
      const sourceFactory = new FakeIDBFactory();
      const {container: srcContainer} = await seedGuestDataCleanly(
        sourceFactory,
        'g1',
      );
      const backup = await srcContainer.localBackupUseCase.exportBackup();

      let resolvePending!: (val: Awaited<ReturnType<IndexedDbLocalBackupService['importBackup']>>) => void;
      const stubService: IndexedDbLocalBackupService = {
        exportBackup: () => srcContainer.localBackupUseCase.exportBackup(),
        previewImport: (j: string) =>
          srcContainer.localBackupUseCase.previewImport(j),
        inspectGuestMigrationReadiness: (id: string) =>
          srcContainer.localBackupUseCase.inspectGuestMigrationReadiness(id),
        importBackup: () =>
          new Promise((resolve) => {
            resolvePending = resolve;
          }),
      } as unknown as IndexedDbLocalBackupService;

      const useCase = new LocalBackupUseCase({localBackupService: stubService});
      const first = useCase.importBackup(backup.json, {confirmed: true});
      const second = useCase.importBackup(backup.json, {confirmed: true});

      await expect(second).rejects.toThrow(/already in progress/i);

      resolvePending({
        success: true,
        status: 'imported',
        importedCounts: backup.document.integrity.counts,
        skippedCounts: backup.document.integrity.counts,
        conflictCounts: backup.document.integrity.counts,
        rejectedCounts: backup.document.integrity.counts,
        validationErrors: [],
        conflicts: [],
        errorMessage: null,
      });
      await expect(first).resolves.toMatchObject({success: true});
    });
  });

  describe('Local guest-to-account migration readiness checks', () => {
    it('inspects guest-local workspace readiness accurately without network calls or deleting local data', async () => {
      const factory = new FakeIDBFactory();
      const {container, seed} = await seedGuestDataCleanly(factory, 'g1');

      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      try {
        const readiness =
          await container.localBackupUseCase.inspectGuestMigrationReadiness(
            seed.workspace.id,
          );

        expect(readiness).toMatchObject({
          workspaceId: seed.workspace.id,
          ownershipMode: 'guest-local',
          isEligibleForFutureMigration: true,
          stableIdsVerified: true,
          deduplicationKeysReady: true,
          totalRecords: 8,
          scopeCounts: {
            decks: 1,
            lexicalForms: 1,
            vocabularyItems: 1,
            occurrences: 1,
            flashcards: 1,
            schedulingStates: 1,
            reviewLogs: 2,
          },
        });
        expect(fetchSpy).not.toHaveBeenCalled();

        // Confirm zero deletions after inspection
        expect(
          await container.workspaceRepository.findWorkspaceById(
            seed.workspace.id,
          ),
        ).toEqual(seed.workspace);
        expect(
          await container.flashcardRepository.listReviewLogs(
            seed.flashcard.id,
          ),
        ).toHaveLength(2);

        // Missing or account-cloud workspaces must be rejected
        await expect(
          container.localBackupUseCase.inspectGuestMigrationReadiness(
            'missing-ws',
          ),
        ).rejects.toThrow(/does not exist/i);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
