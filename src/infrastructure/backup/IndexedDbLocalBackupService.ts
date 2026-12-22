import {
  createZeroBackupCountsV3,
  type BackupConflictRecord,
  type BackupDataPayloadV3,
  type BackupEntityCountsV3,
  type BackupExportOptions,
  type BackupExportResult,
  type BackupImportPreview,
  type BackupImportResult,
  type ILocalBackupService,
  type LocalMigrationReadinessReport,
} from '../../application';
import {
  isFlashcardActive,
  isTranscriptActive,
  replayFsrs6LearningStep,
  validateResetEventChain,
  validateSegmentBackedOccurrenceSpan,
  type Deck,
  type Flashcard,
  type LexicalForm,
  type MediaSource,
  type ReviewLog,
  type SchedulingResetEvent,
  type SchedulingState,
  type Transcript,
  type TranscriptSegment,
  type UserProfile,
  type VocabularyItem,
  type VocabularyOccurrence,
  type Workspace,
  type WorkspacePreferences,
} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  StorageError,
  V1_TO_V2_BASELINE_META_KEY,
} from '../database';
import {
  isValidMediaSource,
  isValidTranscript,
  isValidTranscriptSegment,
  parseV1ToV2MigrationBaseline,
  sortTranscriptSegments,
  sortTranscriptsByVersion,
  toCleanMediaSource,
  toCleanTranscript,
  toCleanTranscriptSegment,
  type ClearedDeckMediaLinkRecord,
} from '../repositories/mediaRecordValidators';
import {
  cloneFsrsSchedulingSnapshot,
  isValidDeck,
  isValidFlashcard,
  isValidLexicalForm,
  isValidReviewLog,
  isValidSchedulingResetEventRecord,
  isValidSchedulingState,
  isValidVocabularyItem,
  isValidVocabularyOccurrence,
  sortByCreatedAtThenId,
  sortReviewLogsChronologically,
  sortSchedulingResetEvents,
  toCleanDeck,
  toCleanFlashcard,
  toCleanLexicalForm,
  toCleanReviewLog,
  toCleanSchedulingResetEvent,
  toCleanSchedulingState,
  toCleanVocabularyItem,
  toCleanVocabularyOccurrence,
} from '../repositories/studyRecordValidators';
import {
  getWorkspacePreferencesMetaKey,
  isValidUserProfile,
  isValidWorkspace,
  isValidWorkspacePreferencesMeta,
  LOCAL_SESSION_META_KEY,
  toDomainWorkspacePreferences,
  type StoredWorkspacePreferencesMeta,
} from '../repositories/workspaceRecordValidators';
import {
  buildBackupDocumentV3,
  computeBackupCountsV3,
  deepRecordsEqual,
  parseAndValidateBackupJson,
} from './backupSerializer';

const ALL_BACKUP_SCOPES = [
  'workspaces',
  'userProfiles',
  'appMeta',
  'lexicalForms',
  'vocabularyItems',
  'vocabularyOccurrences',
  'decks',
  'flashcards',
  'schedulingStates',
  'reviewLogs',
  'schedulingResetEvents',
  'mediaSources',
  'transcripts',
  'transcriptSegments',
] as const;

interface ClassifiedImportPlan {
  readonly importable: BackupDataPayloadV3;
  readonly importableCounts: BackupEntityCountsV3;
  readonly identicalCounts: BackupEntityCountsV3;
  readonly conflictCounts: BackupEntityCountsV3;
  readonly conflicts: readonly BackupConflictRecord[];
  readonly rebuiltLegacyOccurrenceIds: readonly string[];
  readonly baselineNeedsUpdate: boolean;
  readonly existingClearedDeckMediaLinks: readonly ClearedDeckMediaLinkRecord[];
}

function isRecordPreferencesMeta(
  raw: unknown,
): raw is StoredWorkspacePreferencesMeta {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return false;
  }
  const key = (raw as {key?: unknown}).key;
  const workspaceId = (raw as {workspaceId?: unknown}).workspaceId;
  if (
    typeof key !== 'string' ||
    typeof workspaceId !== 'string' ||
    !key.startsWith('preferences:')
  ) {
    return false;
  }
  return isValidWorkspacePreferencesMeta(raw, workspaceId);
}

function sortedArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export interface IndexedDbLocalBackupServiceOptions {
  readonly onBackupImported?: () => void;
}

/**
 * Infrastructure adapter implementing Schema v3 versioned JSON export (Backup V3),
 * V1+V2+V3 import validation/preview, Phase B effective-final-state verification
 * (including ResetEvent chain & FSRS-6 Epoch replay consistency), atomic
 * single-transaction import across all 14 stores, and guest-local migration
 * readiness inspection.
 */
export class IndexedDbLocalBackupService implements ILocalBackupService {
  private readonly unitOfWork: IndexedDbUnitOfWork;
  private readonly onBackupImported?: () => void;

  public constructor(
    unitOfWork: IndexedDbUnitOfWork,
    options: IndexedDbLocalBackupServiceOptions = {},
  ) {
    this.unitOfWork = unitOfWork;
    this.onBackupImported = options.onBackupImported;
  }

  public async exportBackup(
    options?: BackupExportOptions,
  ): Promise<BackupExportResult> {
    const exportedAtIso = new Date().toISOString();

    const {data, legacyOccurrenceIds} = await this.unitOfWork.executeWithContext(
      ALL_BACKUP_SCOPES,
      'readonly',
      async (ctx) => {
        const [
          rawWorkspaces,
          rawProfiles,
          rawAppMeta,
          rawLexicalForms,
          rawVocabItems,
          rawOccurrences,
          rawDecks,
          rawFlashcards,
          rawScheduling,
          rawReviewLogs,
          rawResetEvents,
          rawMediaSources,
          rawTranscripts,
          rawTranscriptSegments,
        ] = await Promise.all([
          ctx.getAll<unknown>('workspaces'),
          ctx.getAll<unknown>('userProfiles'),
          ctx.getAll<unknown>('appMeta'),
          ctx.getAll<unknown>('lexicalForms'),
          ctx.getAll<unknown>('vocabularyItems'),
          ctx.getAll<unknown>('vocabularyOccurrences'),
          ctx.getAll<unknown>('decks'),
          ctx.getAll<unknown>('flashcards'),
          ctx.getAll<unknown>('schedulingStates'),
          ctx.getAll<unknown>('reviewLogs'),
          ctx.getAll<unknown>('schedulingResetEvents'),
          ctx.getAll<unknown>('mediaSources'),
          ctx.getAll<unknown>('transcripts'),
          ctx.getAll<unknown>('transcriptSegments'),
        ]);

        // 1. Validate full DB records and extract baseline
        const dbWorkspacesById = new Map<string, Workspace>();
        const guestWorkspaceIds = new Set<string>();
        for (const raw of rawWorkspaces) {
          if (!isValidWorkspace(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed Workspace record during backup export.',
            );
          }
          dbWorkspacesById.set(raw.id, raw);
          if (raw.ownershipMode === 'guest-local' && raw.ownerUserId === null) {
            guestWorkspaceIds.add(raw.id);
          }
        }

        // Resolve requested export workspace scope
        let exportedWorkspaceIds: Set<string>;
        if (options?.workspaceIds !== undefined) {
          if (options.workspaceIds.length === 0) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'exportBackup',
              'Explicit workspaceIds export filter cannot be empty.',
            );
          }
          exportedWorkspaceIds = new Set<string>();
          for (const requestedId of options.workspaceIds) {
            if (!guestWorkspaceIds.has(requestedId)) {
              throw new StorageError(
                'CONSTRAINT_VIOLATION',
                'exportBackup',
                `Workspace "${requestedId}" does not exist or is not eligible for local backup export.`,
              );
            }
            exportedWorkspaceIds.add(requestedId);
          }
        } else {
          exportedWorkspaceIds = guestWorkspaceIds;
        }

        const rawBaselineEntry = rawAppMeta.find(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            (entry as {key?: unknown}).key === V1_TO_V2_BASELINE_META_KEY,
        );
        let dbLegacyIds: ReadonlySet<string>;
        try {
          dbLegacyIds =
            parseV1ToV2MigrationBaseline(rawBaselineEntry)?.occurrenceIds ??
            new Set();
        } catch (error) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'exportBackup',
            error instanceof Error
              ? error.message
              : 'Stored v1-to-v2 baseline metadata is malformed.',
          );
        }

        const dbMediaById = new Map<string, MediaSource>();
        for (const raw of rawMediaSources) {
          if (!isValidMediaSource(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed MediaSource record during backup export.',
            );
          }
          const clean = toCleanMediaSource(raw);
          dbMediaById.set(clean.id, clean);
        }

        const dbTranscriptById = new Map<string, Transcript>();
        for (const raw of rawTranscripts) {
          if (!isValidTranscript(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed Transcript record during backup export.',
            );
          }
          const clean = toCleanTranscript(raw);
          dbTranscriptById.set(clean.id, clean);
        }

        const dbSegmentById = new Map<string, TranscriptSegment>();
        const dbSegmentsByTranscriptId = new Map<string, TranscriptSegment[]>();
        for (const raw of rawTranscriptSegments) {
          if (!isValidTranscriptSegment(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed TranscriptSegment record during backup export.',
            );
          }
          const clean = toCleanTranscriptSegment(raw);
          dbSegmentById.set(clean.id, clean);
          const list = dbSegmentsByTranscriptId.get(clean.transcriptId) ?? [];
          list.push(clean);
          dbSegmentsByTranscriptId.set(clean.transcriptId, list);
        }

        const dbLexicalById = new Map<string, LexicalForm>();
        for (const raw of rawLexicalForms) {
          if (!isValidLexicalForm(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed LexicalForm record during backup export.',
            );
          }
          const clean = toCleanLexicalForm(raw);
          dbLexicalById.set(clean.id, clean);
        }

        const dbVocabById = new Map<string, VocabularyItem>();
        for (const raw of rawVocabItems) {
          if (!isValidVocabularyItem(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed VocabularyItem record during backup export.',
            );
          }
          const clean = toCleanVocabularyItem(raw);
          dbVocabById.set(clean.id, clean);
        }

        const dbDeckById = new Map<string, Deck>();
        for (const raw of rawDecks) {
          if (!isValidDeck(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed Deck record during backup export.',
            );
          }
          const clean = toCleanDeck(raw);
          dbDeckById.set(clean.id, clean);
        }

        const dbFlashcardById = new Map<string, Flashcard>();
        for (const raw of rawFlashcards) {
          if (!isValidFlashcard(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed Flashcard record during backup export.',
            );
          }
          const clean = toCleanFlashcard(raw);
          dbFlashcardById.set(clean.id, clean);
        }

        // 2. Collect workspace-scoped exports and verify full-DB integrity
        const exportedWorkspaces: Workspace[] = [];
        for (const ws of dbWorkspacesById.values()) {
          if (exportedWorkspaceIds.has(ws.id)) {
            exportedWorkspaces.push(ws);
          }
        }

        const exportedProfiles: UserProfile[] = [];
        for (const raw of rawProfiles) {
          if (!isValidUserProfile(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed UserProfile record during backup export.',
            );
          }
          if (
            raw.mode === 'guest' &&
            raw.email === null &&
            exportedWorkspaceIds.has(raw.activeWorkspaceId)
          ) {
            exportedProfiles.push(raw);
          }
        }

        // Strict allowlist on appMeta: export ONLY portable WorkspacePreferences for
        // selected guest-local workspaces. Never export `session:local-current` or baseline keys.
        const exportedPreferences: WorkspacePreferences[] = [];
        for (const raw of rawAppMeta) {
          if (
            typeof raw === 'object' &&
            raw !== null &&
            (raw as {key?: unknown}).key === LOCAL_SESSION_META_KEY
          ) {
            continue;
          }
          if (isRecordPreferencesMeta(raw)) {
            if (exportedWorkspaceIds.has(raw.workspaceId)) {
              exportedPreferences.push(toDomainWorkspacePreferences(raw));
            }
          }
        }

        const exportedMediaSources: MediaSource[] = [];
        const exportedMediaIds = new Set<string>();
        for (const ms of dbMediaById.values()) {
          if (exportedWorkspaceIds.has(ms.workspaceId)) {
            exportedMediaSources.push(ms);
            exportedMediaIds.add(ms.id);
          }
        }

        const exportedTranscripts: Transcript[] = [];
        const exportedTranscriptIds = new Set<string>();
        for (const tr of dbTranscriptById.values()) {
          if (!exportedWorkspaceIds.has(tr.workspaceId)) {
            continue;
          }
          const parentMedia = dbMediaById.get(tr.mediaSourceId);
          if (!parentMedia) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `Transcript "${tr.id}" references missing MediaSource "${tr.mediaSourceId}".`,
            );
          }
          if (parentMedia.workspaceId !== tr.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] Transcript "${tr.id}" references MediaSource "${tr.mediaSourceId}" in another workspace.`,
            );
          }
          if (tr.parentTranscriptId !== null) {
            const parentTr = dbTranscriptById.get(tr.parentTranscriptId);
            if (!parentTr) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `Transcript "${tr.id}" references missing parentTranscriptId "${tr.parentTranscriptId}".`,
              );
            }
            if (parentTr.workspaceId !== tr.workspaceId) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `[CROSS_WORKSPACE_REFERENCE] Transcript "${tr.id}" references parentTranscriptId "${tr.parentTranscriptId}" in another workspace.`,
              );
            }
          }
          const trSegs = dbSegmentsByTranscriptId.get(tr.id) ?? [];
          if (trSegs.length !== tr.segmentCount) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `Transcript "${tr.id}" segmentCount (${tr.segmentCount}) does not match stored segment count (${trSegs.length}).`,
            );
          }
          exportedTranscripts.push(tr);
          exportedTranscriptIds.add(tr.id);
        }

        const exportedSegments: TranscriptSegment[] = [];
        const exportedSegmentIds = new Set<string>();
        for (const seg of dbSegmentById.values()) {
          if (!exportedWorkspaceIds.has(seg.workspaceId)) {
            continue;
          }
          const parentTr = dbTranscriptById.get(seg.transcriptId);
          if (!parentTr) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `TranscriptSegment "${seg.id}" references missing Transcript "${seg.transcriptId}".`,
            );
          }
          if (parentTr.workspaceId !== seg.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] TranscriptSegment "${seg.id}" references Transcript "${seg.transcriptId}" in another workspace.`,
            );
          }
          exportedSegments.push(seg);
          exportedSegmentIds.add(seg.id);
        }

        const exportedVocabItems: VocabularyItem[] = [];
        const exportedVocabIds = new Set<string>();
        const exportedLexicalIds = new Set<string>();
        const nonExportedLexicalIds = new Set<string>();

        for (const item of dbVocabById.values()) {
          if (!dbLexicalById.has(item.lexicalFormId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `VocabularyItem "${item.id}" references missing LexicalForm "${item.lexicalFormId}".`,
            );
          }
          if (exportedWorkspaceIds.has(item.workspaceId)) {
            exportedVocabItems.push(item);
            exportedVocabIds.add(item.id);
            exportedLexicalIds.add(item.lexicalFormId);
          } else if (dbWorkspacesById.has(item.workspaceId)) {
            nonExportedLexicalIds.add(item.lexicalFormId);
          }
        }

        const exportedLexicalForms: LexicalForm[] = [];
        for (const lf of dbLexicalById.values()) {
          if (options?.workspaceIds !== undefined) {
            if (exportedLexicalIds.has(lf.id)) {
              exportedLexicalForms.push(lf);
            }
          } else {
            const exclusivelyNonExported =
              nonExportedLexicalIds.has(lf.id) && !exportedLexicalIds.has(lf.id);
            if (!exclusivelyNonExported) {
              exportedLexicalForms.push(lf);
            }
          }
        }

        const exportedDecks: Deck[] = [];
        for (const deck of dbDeckById.values()) {
          if (!exportedWorkspaceIds.has(deck.workspaceId)) {
            continue;
          }
          if (deck.mediaSourceId !== null) {
            const ms = dbMediaById.get(deck.mediaSourceId);
            if (!ms) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `Deck "${deck.id}" references missing MediaSource "${deck.mediaSourceId}".`,
              );
            }
            if (ms.workspaceId !== deck.workspaceId || !exportedMediaIds.has(ms.id)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `[CROSS_WORKSPACE_REFERENCE] Deck "${deck.id}" references MediaSource "${deck.mediaSourceId}" outside its workspace.`,
              );
            }
          }
          exportedDecks.push(deck);
        }

        // Stage 3.1R5: Classify VocabularyOccurrence against FULL-DB maps first,
        // never against export-scope projection maps.
        const exportedOccurrences: VocabularyOccurrence[] = [];
        const exportedOccurrenceIds = new Set<string>();
        const exportedLegacyOccurrenceIds: string[] = [];

        for (const raw of rawOccurrences) {
          if (!isValidVocabularyOccurrence(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed VocabularyOccurrence record during backup export.',
            );
          }
          const occ = toCleanVocabularyOccurrence(raw);
          if (!exportedWorkspaceIds.has(occ.workspaceId)) {
            continue;
          }

          const parentVocab = dbVocabById.get(occ.vocabularyItemId);
          if (!parentVocab) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `VocabularyOccurrence "${occ.id}" references missing VocabularyItem "${occ.vocabularyItemId}".`,
            );
          }
          if (parentVocab.workspaceId !== occ.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] VocabularyOccurrence "${occ.id}" references VocabularyItem "${occ.vocabularyItemId}" in another workspace.`,
            );
          }

          const dbTranscript = dbTranscriptById.get(occ.transcriptId);
          const dbSegment = dbSegmentById.get(occ.transcriptSegmentId);

          if ((dbTranscript === undefined) !== (dbSegment === undefined)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[INVALID_PARTIAL_OR_INCONSISTENT] VocabularyOccurrence "${occ.id}" has a partially resolved Transcript/TranscriptSegment reference in database.`,
            );
          }

          if (dbTranscript !== undefined && dbSegment !== undefined) {
            if (
              dbTranscript.workspaceId !== occ.workspaceId ||
              dbSegment.workspaceId !== occ.workspaceId
            ) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `[CROSS_WORKSPACE_REFERENCE] VocabularyOccurrence "${occ.id}" references Transcript/Segment outside workspace "${occ.workspaceId}".`,
              );
            }
            if (dbSegment.transcriptId !== dbTranscript.id) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `[INVALID_PARTIAL_OR_INCONSISTENT] VocabularyOccurrence "${occ.id}" segment "${dbSegment.id}" does not belong to transcript "${dbTranscript.id}".`,
              );
            }
            if (
              !exportedTranscriptIds.has(dbTranscript.id) ||
              !exportedSegmentIds.has(dbSegment.id)
            ) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `[CROSS_WORKSPACE_REFERENCE] Resolved VocabularyOccurrence "${occ.id}" references Transcript/Segment excluded from export projection.`,
              );
            }
            const spanValidation = validateSegmentBackedOccurrenceSpan(
              occ,
              dbSegment,
              !dbLegacyIds.has(occ.id),
            );
            if (!spanValidation.ok) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `[INVALID_PARTIAL_OR_INCONSISTENT] ${spanValidation.message}`,
              );
            }
          } else {
            // Neither exists in DB -> allowed ONLY if registered in v1-to-v2 legacy baseline
            if (!dbLegacyIds.has(occ.id)) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'exportBackup',
                `VocabularyOccurrence "${occ.id}" references missing Transcript/Segment without legacy baseline registration.`,
              );
            }
            exportedLegacyOccurrenceIds.push(occ.id);
          }

          exportedOccurrences.push(occ);
          exportedOccurrenceIds.add(occ.id);
        }

        const exportedFlashcards: Flashcard[] = [];
        const exportedFlashcardIds = new Set<string>();
        for (const card of dbFlashcardById.values()) {
          if (!exportedWorkspaceIds.has(card.workspaceId)) {
            continue;
          }
          const parentDeck = dbDeckById.get(card.deckId);
          if (!parentDeck || parentDeck.workspaceId !== card.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] Flashcard "${card.id}" references missing or cross-workspace Deck "${card.deckId}".`,
            );
          }
          const parentVocab = dbVocabById.get(card.vocabularyItemId);
          if (!parentVocab || parentVocab.workspaceId !== card.workspaceId) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] Flashcard "${card.id}" references missing or cross-workspace VocabularyItem "${card.vocabularyItemId}".`,
            );
          }
          if (
            card.primaryOccurrenceId !== null &&
            !exportedOccurrenceIds.has(card.primaryOccurrenceId)
          ) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] Flashcard "${card.id}" references missing or cross-workspace primaryOccurrenceId "${card.primaryOccurrenceId}".`,
            );
          }
          exportedFlashcards.push(card);
          exportedFlashcardIds.add(card.id);
        }

        const exportedScheduling: SchedulingState[] = [];
        const exportedSchedulingByFlashcardId = new Map<string, SchedulingState>();
        for (const raw of rawScheduling) {
          if (!isValidSchedulingState(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed SchedulingState record during backup export.',
            );
          }
          const clean = toCleanSchedulingState(raw);
          if (!exportedWorkspaceIds.has(clean.workspaceId)) {
            continue;
          }
          if (!exportedFlashcardIds.has(clean.flashcardId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] SchedulingState "${clean.id}" references Flashcard "${clean.flashcardId}" outside exported workspace.`,
            );
          }
          if (exportedSchedulingByFlashcardId.has(clean.flashcardId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `Duplicate SchedulingState detected for Flashcard "${clean.flashcardId}" during backup export.`,
            );
          }
          exportedSchedulingByFlashcardId.set(clean.flashcardId, clean);
          exportedScheduling.push(clean);
        }

        const exportedResetEvents: SchedulingResetEvent[] = [];
        const exportedResetEventsByFlashcardId = new Map<
          string,
          SchedulingResetEvent[]
        >();
        const exportedResetEpochKeys = new Set<string>();
        for (const rawResetEvent of rawResetEvents) {
          if (!isValidSchedulingResetEventRecord(rawResetEvent)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed SchedulingResetEvent record during backup export.',
            );
          }
          const clean = toCleanSchedulingResetEvent(rawResetEvent);
          if (!exportedWorkspaceIds.has(clean.workspaceId)) {
            continue;
          }
          if (!exportedFlashcardIds.has(clean.flashcardId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] SchedulingResetEvent "${clean.id}" references Flashcard "${clean.flashcardId}" outside exported workspace.`,
            );
          }
          const epochKey = `${clean.flashcardId}|${clean.newEpoch}`;
          if (exportedResetEpochKeys.has(epochKey)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `Duplicate SchedulingResetEvent for Flashcard "${clean.flashcardId}" at newEpoch ${clean.newEpoch}.`,
            );
          }
          exportedResetEpochKeys.add(epochKey);
          exportedResetEvents.push(clean);
          const cardResets =
            exportedResetEventsByFlashcardId.get(clean.flashcardId) ?? [];
          cardResets.push(clean);
          exportedResetEventsByFlashcardId.set(clean.flashcardId, cardResets);
        }

        const exportedReviewLogs: ReviewLog[] = [];
        const exportedReviewLogsByFlashcardId = new Map<string, ReviewLog[]>();
        for (const raw of rawReviewLogs) {
          if (!isValidReviewLog(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              'Encountered malformed ReviewLog record during backup export.',
            );
          }
          const clean = toCleanReviewLog(raw);
          if (!exportedWorkspaceIds.has(clean.workspaceId)) {
            continue;
          }
          if (!exportedFlashcardIds.has(clean.flashcardId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `[CROSS_WORKSPACE_REFERENCE] ReviewLog "${clean.id}" references Flashcard "${clean.flashcardId}" outside exported workspace.`,
            );
          }
          const clonedLog: ReviewLog = {
            id: clean.id,
            workspaceId: clean.workspaceId,
            flashcardId: clean.flashcardId,
            schedulingEpoch: clean.schedulingEpoch,
            grade: clean.grade,
            reviewedAtIso: clean.reviewedAtIso,
            durationMs: clean.durationMs,
            beforeSnapshot: cloneFsrsSchedulingSnapshot(clean.beforeSnapshot),
            afterSnapshot: cloneFsrsSchedulingSnapshot(clean.afterSnapshot),
          };
          exportedReviewLogs.push(clonedLog);
          const cardLogs =
            exportedReviewLogsByFlashcardId.get(clean.flashcardId) ?? [];
          cardLogs.push(clonedLog);
          exportedReviewLogsByFlashcardId.set(clean.flashcardId, cardLogs);
        }

        for (const card of exportedFlashcards) {
          const schedState = exportedSchedulingByFlashcardId.get(card.id);
          const cardLogs = exportedReviewLogsByFlashcardId.get(card.id) ?? [];
          const cardResets = sortSchedulingResetEvents(
            exportedResetEventsByFlashcardId.get(card.id) ?? [],
          );

          if (
            schedState === undefined &&
            cardLogs.length === 0 &&
            cardResets.length === 0
          ) {
            continue;
          }

          const chainCheck = validateResetEventChain({
            flashcardId: card.id,
            resetEvents: cardResets,
          });
          if (!chainCheck.valid) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `Invalid SchedulingResetEvent chain for Flashcard "${card.id}": ${chainCheck.diagnostic.message}`,
            );
          }

          const replayCheck = replayFsrs6LearningStep({
            flashcardId: card.id,
            persistedSnapshot: schedState?.snapshot ?? null,
            persistedSchedulingEpoch: schedState?.schedulingEpoch,
            reviewLogs: cardLogs,
            resetEvents: chainCheck.orderedEvents,
            strictEpochValidation: true,
          });
          if (!replayCheck.valid) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'exportBackup',
              `FSRS-6 epoch/replay integrity check failed for Flashcard "${card.id}": ${replayCheck.diagnostic.message}`,
            );
          }
        }

        return {
          legacyOccurrenceIds: exportedLegacyOccurrenceIds.sort((a, b) =>
            a.localeCompare(b),
          ),
          data: {
            workspaces: sortByCreatedAtThenId(exportedWorkspaces),
            userProfiles: sortByCreatedAtThenId(exportedProfiles),
            workspacePreferences: [...exportedPreferences].sort((a, b) =>
              a.workspaceId.localeCompare(b.workspaceId),
            ),
            lexicalForms: sortByCreatedAtThenId(exportedLexicalForms),
            vocabularyItems: sortByCreatedAtThenId(exportedVocabItems),
            vocabularyOccurrences: sortByCreatedAtThenId(exportedOccurrences),
            decks: sortByCreatedAtThenId(exportedDecks),
            flashcards: sortByCreatedAtThenId(exportedFlashcards),
            schedulingStates: [...exportedScheduling].sort((a, b) =>
              a.id.localeCompare(b.id),
            ),
            reviewLogs: sortReviewLogsChronologically(exportedReviewLogs),
            schedulingResetEvents:
              sortSchedulingResetEvents(exportedResetEvents),
            mediaSources: sortByCreatedAtThenId(exportedMediaSources),
            transcripts: sortTranscriptsByVersion(exportedTranscripts),
            transcriptSegments: sortTranscriptSegments(exportedSegments),
          } satisfies BackupDataPayloadV3,
        };
      },
    );

    const document = buildBackupDocumentV3(data, exportedAtIso, {
      occurrenceIds: legacyOccurrenceIds,
    });
    const json = JSON.stringify(document, null, 2);
    const dateStamp = exportedAtIso.slice(0, 10);

    return {
      document,
      json,
      fileName: `lexiflow2-backup-${dateStamp}.json`,
    };
  }

  public async previewImport(rawJson: string): Promise<BackupImportPreview> {
    const validated = parseAndValidateBackupJson(rawJson);
    if (
      !validated.isValid ||
      validated.data === null ||
      validated.legacyBaseline === null
    ) {
      return {
        isValid: false,
        canImport: false,
        formatVersion: validated.formatVersion,
        schemaVersion: validated.schemaVersion,
        exportedAtIso: validated.exportedAtIso,
        sourceCounts: validated.sourceCounts,
        importableCounts: createZeroBackupCountsV3(),
        identicalCounts: createZeroBackupCountsV3(),
        conflictCounts: createZeroBackupCountsV3(),
        rejectedCounts: validated.rejectedCounts,
        validationErrors: validated.errors,
        conflicts: [],
      };
    }

    const plan = await this.unitOfWork.executeWithContext(
      ALL_BACKUP_SCOPES,
      'readonly',
      (ctx) =>
        this.classifyAgainstLocalState(
          ctx,
          validated.data!,
          validated.legacyBaseline!.occurrenceIds,
        ),
    );

    return {
      isValid: true,
      canImport: plan.conflicts.length === 0,
      formatVersion: validated.formatVersion,
      schemaVersion: validated.schemaVersion,
      exportedAtIso: validated.exportedAtIso,
      sourceCounts: validated.sourceCounts,
      importableCounts: plan.importableCounts,
      identicalCounts: plan.identicalCounts,
      conflictCounts: plan.conflictCounts,
      rejectedCounts: validated.rejectedCounts,
      validationErrors: [],
      conflicts: plan.conflicts,
    };
  }

  public async importBackup(rawJson: string): Promise<BackupImportResult> {
    const validated = parseAndValidateBackupJson(rawJson);
    if (
      !validated.isValid ||
      validated.data === null ||
      validated.legacyBaseline === null
    ) {
      return {
        success: false,
        status: 'rejected-validation',
        importedCounts: createZeroBackupCountsV3(),
        skippedCounts: createZeroBackupCountsV3(),
        conflictCounts: createZeroBackupCountsV3(),
        rejectedCounts: validated.rejectedCounts,
        validationErrors: validated.errors,
        conflicts: [],
        errorMessage:
          validated.errors[0]?.message ?? 'Backup document failed validation.',
      };
    }

    try {
      const result = await this.unitOfWork.executeWithContext(
        ALL_BACKUP_SCOPES,
        'readwrite',
        async (ctx) => {
          const plan = await this.classifyAgainstLocalState(
            ctx,
            validated.data!,
            validated.legacyBaseline!.occurrenceIds,
          );

          if (plan.conflicts.length > 0) {
            return {
              success: false,
              status: 'rejected-conflict' as const,
              importedCounts: createZeroBackupCountsV3(),
              skippedCounts: plan.identicalCounts,
              conflictCounts: plan.conflictCounts,
              rejectedCounts: createZeroBackupCountsV3(),
              validationErrors: [],
              conflicts: plan.conflicts,
              errorMessage:
                plan.conflicts[0]?.message ??
                'Backup contains conflicts with existing local data.',
            };
          }

          if (plan.importableCounts.totalRecords === 0 && !plan.baselineNeedsUpdate) {
            return {
              success: true,
              status: 'no-op-identical' as const,
              importedCounts: createZeroBackupCountsV3(),
              skippedCounts: plan.identicalCounts,
              conflictCounts: createZeroBackupCountsV3(),
              rejectedCounts: createZeroBackupCountsV3(),
              validationErrors: [],
              conflicts: [],
              errorMessage: null,
            };
          }

          for (const ws of plan.importable.workspaces) {
            await ctx.put('workspaces', ws);
          }
          for (const profile of plan.importable.userProfiles) {
            await ctx.put('userProfiles', profile);
          }
          for (const pref of plan.importable.workspacePreferences) {
            const meta: StoredWorkspacePreferencesMeta = {
              key: getWorkspacePreferencesMetaKey(pref.workspaceId),
              workspaceId: pref.workspaceId,
              locale: {
                uiLocale: pref.locale.uiLocale,
                direction: pref.locale.direction,
                contentLocale: pref.locale.contentLocale,
                contentDirection: pref.locale.contentDirection,
              },
              updatedAtIso: pref.updatedAtIso,
            };
            await ctx.put('appMeta', meta);
          }
          for (const ms of plan.importable.mediaSources) {
            await ctx.put('mediaSources', ms);
          }
          for (const tr of plan.importable.transcripts) {
            await ctx.put('transcripts', tr);
          }
          for (const seg of plan.importable.transcriptSegments) {
            await ctx.put('transcriptSegments', seg);
          }
          for (const lf of plan.importable.lexicalForms) {
            await ctx.put('lexicalForms', lf);
          }
          for (const item of plan.importable.vocabularyItems) {
            await ctx.put('vocabularyItems', item);
          }
          for (const occ of plan.importable.vocabularyOccurrences) {
            await ctx.put('vocabularyOccurrences', occ);
          }
          for (const deck of plan.importable.decks) {
            await ctx.put('decks', deck);
          }
          for (const card of plan.importable.flashcards) {
            await ctx.put('flashcards', card);
          }
          for (const state of plan.importable.schedulingStates) {
            await ctx.put('schedulingStates', state);
          }
          // ReviewLog is strictly append-only: use ctx.add exclusively.
          for (const log of sortReviewLogsChronologically(
            plan.importable.reviewLogs,
          )) {
            await ctx.add('reviewLogs', log);
          }
          // SchedulingResetEvent is strictly append-only: use ctx.add exclusively.
          for (const resetEvent of sortSchedulingResetEvents(
            plan.importable.schedulingResetEvents,
          )) {
            await ctx.add('schedulingResetEvents', resetEvent);
          }

          if (plan.baselineNeedsUpdate) {
            const nowIso = new Date().toISOString();
            await ctx.put('appMeta', {
              key: V1_TO_V2_BASELINE_META_KEY,
              value: {
                schemaFrom: 1,
                schemaTo: 2,
                migratedAtIso: nowIso,
                occurrenceIds: plan.rebuiltLegacyOccurrenceIds,
                clearedDeckMediaLinks: plan.existingClearedDeckMediaLinks,
              },
              updatedAtIso: nowIso,
            });
          }

          return {
            success: true,
            status: 'imported' as const,
            importedCounts: plan.importableCounts,
            skippedCounts: plan.identicalCounts,
            conflictCounts: createZeroBackupCountsV3(),
            rejectedCounts: createZeroBackupCountsV3(),
            validationErrors: [],
            conflicts: [],
            errorMessage: null,
          };
        },
      );
      if (result.success && result.status === 'imported') {
        this.onBackupImported?.();
      }
      return result;
    } catch (error) {
      return {
        success: false,
        status: 'failed',
        importedCounts: createZeroBackupCountsV3(),
        skippedCounts: createZeroBackupCountsV3(),
        conflictCounts: createZeroBackupCountsV3(),
        rejectedCounts: createZeroBackupCountsV3(),
        validationErrors: [],
        conflicts: [],
        errorMessage:
          error instanceof Error
            ? error.message
            : 'Unexpected IndexedDB error during backup import.',
      };
    }
  }

  public async inspectGuestMigrationReadiness(
    workspaceId: string,
  ): Promise<LocalMigrationReadinessReport> {
    return this.unitOfWork.executeWithContext(
      [
        'workspaces',
        'appMeta',
        'lexicalForms',
        'vocabularyItems',
        'vocabularyOccurrences',
        'decks',
        'flashcards',
        'schedulingStates',
        'reviewLogs',
        'schedulingResetEvents',
        'mediaSources',
        'transcripts',
        'transcriptSegments',
      ],
      'readonly',
      async (ctx) => {
        const rawWorkspace = await ctx.get<unknown>('workspaces', workspaceId);
        if (rawWorkspace === undefined || !isValidWorkspace(rawWorkspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'inspectGuestMigrationReadiness',
            `Workspace "${workspaceId}" does not exist or is malformed.`,
          );
        }

        if (
          rawWorkspace.ownershipMode !== 'guest-local' ||
          rawWorkspace.ownerUserId !== null
        ) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'inspectGuestMigrationReadiness',
            `Workspace "${workspaceId}" is not an unowned guest-local workspace.`,
          );
        }

        const [
          rawBaselineMeta,
          rawDecks,
          rawVocab,
          rawOccurrences,
          rawFlashcards,
          rawScheduling,
          rawReviewLogs,
          rawResetEvents,
          rawMediaSources,
          rawTranscripts,
          rawSegments,
        ] = await Promise.all([
          ctx.get<unknown>('appMeta', V1_TO_V2_BASELINE_META_KEY),
          ctx.getAllByIndex<unknown>('decks', 'by_workspace_id', workspaceId),
          ctx.getAllByIndex<unknown>(
            'vocabularyItems',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'vocabularyOccurrences',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'flashcards',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'schedulingStates',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'reviewLogs',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'schedulingResetEvents',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'mediaSources',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'transcripts',
            'by_workspace_id',
            workspaceId,
          ),
          ctx.getAllByIndex<unknown>(
            'transcriptSegments',
            'by_workspace_id',
            workspaceId,
          ),
        ]);

        let legacyBaselineIds: ReadonlySet<string>;
        try {
          legacyBaselineIds =
            parseV1ToV2MigrationBaseline(rawBaselineMeta)?.occurrenceIds ??
            new Set();
        } catch (error) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'inspectGuestMigrationReadiness',
            error instanceof Error
              ? error.message
              : 'Stored v1-to-v2 baseline metadata is malformed.',
          );
        }

        const mediaIds = new Set<string>();
        for (const raw of rawMediaSources) {
          if (!isValidMediaSource(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed MediaSource detected during readiness check.',
            );
          }
          mediaIds.add(raw.id);
        }

        const transcriptIds = new Set<string>();
        for (const raw of rawTranscripts) {
          if (!isValidTranscript(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed Transcript detected during readiness check.',
            );
          }
          if (!mediaIds.has(raw.mediaSourceId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `Transcript "${raw.id}" references missing MediaSource "${raw.mediaSourceId}" in workspace "${workspaceId}".`,
            );
          }
          transcriptIds.add(raw.id);
        }

        const segmentById = new Map<string, TranscriptSegment>();
        for (const raw of rawSegments) {
          if (!isValidTranscriptSegment(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed TranscriptSegment detected during readiness check.',
            );
          }
          if (!transcriptIds.has(raw.transcriptId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `TranscriptSegment "${raw.id}" references missing Transcript "${raw.transcriptId}" in workspace "${workspaceId}".`,
            );
          }
          segmentById.set(raw.id, raw);
        }

        const lexicalIds = new Set<string>();
        const vocabIds = new Set<string>();
        const deckIds = new Set<string>();
        const occurrenceIds = new Set<string>();
        const flashcardIds = new Set<string>();
        const vocabSenseKeys = new Set<string>();
        let deduplicationKeysReady = true;

        for (const raw of rawVocab) {
          if (!isValidVocabularyItem(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed VocabularyItem detected during readiness check.',
            );
          }
          vocabIds.add(raw.id);
          lexicalIds.add(raw.lexicalFormId);
          const senseKey = `${raw.lexicalFormId}|${raw.senseIndex}`;
          if (vocabSenseKeys.has(senseKey)) {
            deduplicationKeysReady = false;
          }
          vocabSenseKeys.add(senseKey);
        }

        for (const lexicalId of lexicalIds) {
          const lf = await ctx.get<unknown>('lexicalForms', lexicalId);
          if (lf === undefined || !isValidLexicalForm(lf)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `Referenced LexicalForm "${lexicalId}" is missing or malformed.`,
            );
          }
        }

        for (const raw of rawDecks) {
          if (!isValidDeck(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed Deck detected during readiness check.',
            );
          }
          if (raw.mediaSourceId !== null && !mediaIds.has(raw.mediaSourceId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `Deck "${raw.id}" references missing MediaSource "${raw.mediaSourceId}" in workspace "${workspaceId}".`,
            );
          }
          deckIds.add(raw.id);
        }

        for (const raw of rawOccurrences) {
          if (!isValidVocabularyOccurrence(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed VocabularyOccurrence detected during readiness check.',
            );
          }
          if (!vocabIds.has(raw.vocabularyItemId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `VocabularyOccurrence "${raw.id}" references missing VocabularyItem "${raw.vocabularyItemId}" in workspace "${workspaceId}".`,
            );
          }
          const hasTr = transcriptIds.has(raw.transcriptId);
          const seg = segmentById.get(raw.transcriptSegmentId);
          const hasSeg = seg !== undefined;
          if (hasTr !== hasSeg) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `VocabularyOccurrence "${raw.id}" has a partially resolved Transcript/TranscriptSegment reference.`,
            );
          }
          if (!hasTr && !legacyBaselineIds.has(raw.id)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `VocabularyOccurrence "${raw.id}" has unresolved Transcript/TranscriptSegment references without legacy baseline registration.`,
            );
          }
          occurrenceIds.add(raw.id);
        }

        const activeVocabDeckKeys = new Set<string>();
        for (const raw of rawFlashcards) {
          if (!isValidFlashcard(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed Flashcard detected during readiness check.',
            );
          }
          if (!deckIds.has(raw.deckId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `Flashcard "${raw.id}" references missing Deck "${raw.deckId}" in workspace "${workspaceId}".`,
            );
          }
          if (!vocabIds.has(raw.vocabularyItemId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `Flashcard "${raw.id}" references missing VocabularyItem "${raw.vocabularyItemId}" in workspace "${workspaceId}".`,
            );
          }
          if (
            raw.primaryOccurrenceId !== null &&
            !occurrenceIds.has(raw.primaryOccurrenceId)
          ) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `Flashcard "${raw.id}" references missing VocabularyOccurrence "${raw.primaryOccurrenceId}" in workspace "${workspaceId}".`,
            );
          }
          flashcardIds.add(raw.id);
          if (isFlashcardActive(raw)) {
            const key = `${raw.vocabularyItemId}|${raw.deckId}`;
            if (activeVocabDeckKeys.has(key)) {
              deduplicationKeysReady = false;
            }
            activeVocabDeckKeys.add(key);
          }
        }

        const schedByFlashcardId = new Map<string, SchedulingState>();
        const schedFlashcardIds = new Set<string>();
        for (const raw of rawScheduling) {
          if (!isValidSchedulingState(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed SchedulingState detected during readiness check.',
            );
          }
          if (!flashcardIds.has(raw.flashcardId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `SchedulingState "${raw.id}" references missing Flashcard "${raw.flashcardId}" in workspace "${workspaceId}".`,
            );
          }
          if (schedFlashcardIds.has(raw.flashcardId)) {
            deduplicationKeysReady = false;
          }
          schedFlashcardIds.add(raw.flashcardId);
          schedByFlashcardId.set(raw.flashcardId, toCleanSchedulingState(raw));
        }

        const logsByFlashcardId = new Map<string, ReviewLog[]>();
        for (const raw of rawReviewLogs) {
          if (!isValidReviewLog(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed ReviewLog detected during readiness check.',
            );
          }
          if (!flashcardIds.has(raw.flashcardId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `ReviewLog "${raw.id}" references missing Flashcard "${raw.flashcardId}" in workspace "${workspaceId}".`,
            );
          }
          const list = logsByFlashcardId.get(raw.flashcardId) ?? [];
          list.push(toCleanReviewLog(raw));
          logsByFlashcardId.set(raw.flashcardId, list);
        }

        const resetEventsByFlashcardId = new Map<
          string,
          SchedulingResetEvent[]
        >();
        const resetEpochKeys = new Set<string>();
        for (const raw of rawResetEvents) {
          if (!isValidSchedulingResetEventRecord(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              'Malformed SchedulingResetEvent detected during readiness check.',
            );
          }
          if (!flashcardIds.has(raw.flashcardId)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `SchedulingResetEvent "${raw.id}" references missing Flashcard "${raw.flashcardId}" in workspace "${workspaceId}".`,
            );
          }
          const epochKey = `${raw.flashcardId}|${raw.newEpoch}`;
          if (resetEpochKeys.has(epochKey)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `Duplicate SchedulingResetEvent detected for Flashcard "${raw.flashcardId}" at epoch ${raw.newEpoch}.`,
            );
          }
          resetEpochKeys.add(epochKey);
          const list = resetEventsByFlashcardId.get(raw.flashcardId) ?? [];
          list.push(toCleanSchedulingResetEvent(raw));
          resetEventsByFlashcardId.set(raw.flashcardId, list);
        }

        for (const flashcardId of flashcardIds) {
          const sched = schedByFlashcardId.get(flashcardId);
          const cardLogs = logsByFlashcardId.get(flashcardId) ?? [];
          const cardResets = sortSchedulingResetEvents(
            resetEventsByFlashcardId.get(flashcardId) ?? [],
          );
          if (
            sched === undefined &&
            cardLogs.length === 0 &&
            cardResets.length === 0
          ) {
            continue;
          }
          const chainCheck = validateResetEventChain({
            flashcardId,
            resetEvents: cardResets,
          });
          if (!chainCheck.valid) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `SchedulingResetEvent chain integrity failed for Flashcard "${flashcardId}": ${chainCheck.diagnostic.message}`,
            );
          }
          if (
            sched !== undefined &&
            sched.schedulingEpoch !== chainCheck.maxResetEpoch
          ) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'inspectGuestMigrationReadiness',
              `SchedulingState "${sched.id}" epoch (${sched.schedulingEpoch}) diverges from latest ResetEvent epoch (${chainCheck.maxResetEpoch}).`,
            );
          }
          for (const log of cardLogs) {
            if (log.schedulingEpoch > chainCheck.maxResetEpoch) {
              throw new StorageError(
                'CORRUPT_RECORD',
                'inspectGuestMigrationReadiness',
                `ReviewLog "${log.id}" references future epoch ${log.schedulingEpoch} > maxResetEpoch ${chainCheck.maxResetEpoch}.`,
              );
            }
          }
        }

        const scopeCounts = {
          decks: rawDecks.length,
          lexicalForms: lexicalIds.size,
          vocabularyItems: rawVocab.length,
          occurrences: rawOccurrences.length,
          flashcards: rawFlashcards.length,
          schedulingStates: rawScheduling.length,
          reviewLogs: rawReviewLogs.length,
        };

        const totalRecords =
          scopeCounts.decks +
          scopeCounts.lexicalForms +
          scopeCounts.vocabularyItems +
          scopeCounts.occurrences +
          scopeCounts.flashcards +
          scopeCounts.schedulingStates +
          scopeCounts.reviewLogs;

        return {
          workspaceId,
          ownershipMode: 'guest-local',
          isEligibleForFutureMigration: deduplicationKeysReady,
          totalRecords,
          scopeCounts,
          stableIdsVerified: true,
          deduplicationKeysReady,
          inspectedAtIso: new Date().toISOString(),
        };
      },
    );
  }

  private async classifyAgainstLocalState(
    ctx: IndexedDbTransactionContext,
    payload: BackupDataPayloadV3,
    declaredBackupLegacyOccurrenceIds: readonly string[],
  ): Promise<ClassifiedImportPlan> {
    const conflicts: BackupConflictRecord[] = [];

    // Upfront snapshot reads across all 14 stores before any mutation
    const [
      existingWorkspaces,
      existingProfiles,
      existingAppMeta,
      existingLexical,
      existingVocab,
      existingOccurrences,
      existingDecks,
      existingFlashcards,
      existingScheduling,
      existingReviewLogs,
      existingResetEvents,
      existingMediaSources,
      existingTranscripts,
      existingTranscriptSegments,
    ] = await Promise.all([
      ctx.getAll<unknown>('workspaces'),
      ctx.getAll<unknown>('userProfiles'),
      ctx.getAll<unknown>('appMeta'),
      ctx.getAll<unknown>('lexicalForms'),
      ctx.getAll<unknown>('vocabularyItems'),
      ctx.getAll<unknown>('vocabularyOccurrences'),
      ctx.getAll<unknown>('decks'),
      ctx.getAll<unknown>('flashcards'),
      ctx.getAll<unknown>('schedulingStates'),
      ctx.getAll<unknown>('reviewLogs'),
      ctx.getAll<unknown>('schedulingResetEvents'),
      ctx.getAll<unknown>('mediaSources'),
      ctx.getAll<unknown>('transcripts'),
      ctx.getAll<unknown>('transcriptSegments'),
    ]);

    const workspaceById = new Map<string, Workspace>();
    for (const raw of existingWorkspaces) {
      if (!isValidWorkspace(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local Workspace record during backup classification.',
        );
      }
      workspaceById.set(raw.id, raw);
    }

    const profileById = new Map<string, UserProfile>();
    for (const raw of existingProfiles) {
      if (!isValidUserProfile(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local UserProfile record during backup classification.',
        );
      }
      profileById.set(raw.id, raw);
    }

    const prefByWorkspaceId = new Map<string, WorkspacePreferences>();
    let rawLocalBaselineMeta: unknown = undefined;
    for (const raw of existingAppMeta) {
      if (
        typeof raw === 'object' &&
        raw !== null &&
        (raw as {key?: unknown}).key === V1_TO_V2_BASELINE_META_KEY
      ) {
        rawLocalBaselineMeta = raw;
      }
      if (isRecordPreferencesMeta(raw)) {
        prefByWorkspaceId.set(
          raw.workspaceId,
          toDomainWorkspacePreferences(raw),
        );
      }
    }

    let parsedLocalBaseline;
    try {
      parsedLocalBaseline = parseV1ToV2MigrationBaseline(rawLocalBaselineMeta);
    } catch (error) {
      throw new StorageError(
        'CORRUPT_RECORD',
        'classifyAgainstLocalState',
        error instanceof Error
          ? error.message
          : 'Stored v1-to-v2 baseline metadata is malformed.',
      );
    }
    const localLegacyIds = parsedLocalBaseline?.occurrenceIds ?? new Set<string>();
    const existingClearedDeckMediaLinks =
      parsedLocalBaseline?.clearedDeckMediaLinks ?? [];

    const lexicalById = new Map<string, LexicalForm>();
    const lexicalByNorm = new Map<string, LexicalForm>();
    for (const raw of existingLexical) {
      if (!isValidLexicalForm(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local LexicalForm record during backup classification.',
        );
      }
      const clean = toCleanLexicalForm(raw);
      lexicalById.set(clean.id, clean);
      lexicalByNorm.set(clean.normalizedForm, clean);
    }

    const vocabById = new Map<string, VocabularyItem>();
    const vocabBySense = new Map<string, VocabularyItem>();
    for (const raw of existingVocab) {
      if (!isValidVocabularyItem(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local VocabularyItem record during backup classification.',
        );
      }
      const clean = toCleanVocabularyItem(raw);
      vocabById.set(clean.id, clean);
      vocabBySense.set(
        `${clean.workspaceId}|${clean.lexicalFormId}|${clean.senseIndex}`,
        clean,
      );
    }

    const occurrenceById = new Map<string, VocabularyOccurrence>();
    for (const raw of existingOccurrences) {
      if (!isValidVocabularyOccurrence(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local VocabularyOccurrence record during backup classification.',
        );
      }
      const clean = toCleanVocabularyOccurrence(raw);
      occurrenceById.set(clean.id, clean);
    }

    const deckById = new Map<string, Deck>();
    for (const raw of existingDecks) {
      if (!isValidDeck(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local Deck record during backup classification.',
        );
      }
      const clean = toCleanDeck(raw);
      deckById.set(clean.id, clean);
    }

    const flashcardById = new Map<string, Flashcard>();
    const activeFlashcardByVocabDeck = new Map<string, Flashcard>();
    for (const raw of existingFlashcards) {
      if (!isValidFlashcard(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local Flashcard record during backup classification.',
        );
      }
      const clean = toCleanFlashcard(raw);
      flashcardById.set(clean.id, clean);
      if (isFlashcardActive(clean)) {
        activeFlashcardByVocabDeck.set(
          `${clean.vocabularyItemId}|${clean.deckId}`,
          clean,
        );
      }
    }

    const schedulingById = new Map<string, SchedulingState>();
    const schedulingByFlashcardId = new Map<string, SchedulingState>();
    for (const raw of existingScheduling) {
      if (!isValidSchedulingState(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local SchedulingState record during backup classification.',
        );
      }
      const clean = toCleanSchedulingState(raw);
      schedulingById.set(clean.id, clean);
      schedulingByFlashcardId.set(clean.flashcardId, clean);
    }

    const reviewLogById = new Map<string, ReviewLog>();
    const reviewLogsByFlashcardId = new Map<string, ReviewLog[]>();
    for (const raw of existingReviewLogs) {
      if (!isValidReviewLog(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local ReviewLog record during backup classification.',
        );
      }
      const clean = toCleanReviewLog(raw);
      const cloned: ReviewLog = {
        id: clean.id,
        workspaceId: clean.workspaceId,
        flashcardId: clean.flashcardId,
        schedulingEpoch: clean.schedulingEpoch,
        grade: clean.grade,
        reviewedAtIso: clean.reviewedAtIso,
        durationMs: clean.durationMs,
        beforeSnapshot: cloneFsrsSchedulingSnapshot(clean.beforeSnapshot),
        afterSnapshot: cloneFsrsSchedulingSnapshot(clean.afterSnapshot),
      };
      reviewLogById.set(clean.id, cloned);
      const list = reviewLogsByFlashcardId.get(clean.flashcardId) ?? [];
      list.push(cloned);
      reviewLogsByFlashcardId.set(clean.flashcardId, list);
    }

    const resetEventById = new Map<string, SchedulingResetEvent>();
    const resetEventByCardEpoch = new Map<string, SchedulingResetEvent>();
    const resetEventsByFlashcardId = new Map<string, SchedulingResetEvent[]>();
    for (const raw of existingResetEvents) {
      if (!isValidSchedulingResetEventRecord(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local SchedulingResetEvent record during backup classification.',
        );
      }
      const clean = toCleanSchedulingResetEvent(raw);
      resetEventById.set(clean.id, clean);
      resetEventByCardEpoch.set(`${clean.flashcardId}|${clean.newEpoch}`, clean);
      const list = resetEventsByFlashcardId.get(clean.flashcardId) ?? [];
      list.push(clean);
      resetEventsByFlashcardId.set(clean.flashcardId, list);
    }

    const mediaSourceById = new Map<string, MediaSource>();
    for (const raw of existingMediaSources) {
      if (!isValidMediaSource(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local MediaSource record during backup classification.',
        );
      }
      const clean = toCleanMediaSource(raw);
      mediaSourceById.set(clean.id, clean);
    }

    const transcriptById = new Map<string, Transcript>();
    const transcriptByVerKey = new Map<string, Transcript>();
    const activeTranscriptByMediaLang = new Map<string, Transcript>();
    for (const raw of existingTranscripts) {
      if (!isValidTranscript(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local Transcript record during backup classification.',
        );
      }
      const clean = toCleanTranscript(raw);
      transcriptById.set(clean.id, clean);
      transcriptByVerKey.set(
        `${clean.workspaceId}|${clean.mediaSourceId}|${clean.language}|${clean.versionNumber}`,
        clean,
      );
      if (isTranscriptActive(clean)) {
        activeTranscriptByMediaLang.set(
          `${clean.workspaceId}|${clean.mediaSourceId}|${clean.language}`,
          clean,
        );
      }
    }

    const segmentById = new Map<string, TranscriptSegment>();
    const segmentByTxIndexKey = new Map<string, TranscriptSegment>();
    for (const raw of existingTranscriptSegments) {
      if (!isValidTranscriptSegment(raw)) {
        throw new StorageError(
          'CORRUPT_RECORD',
          'classifyAgainstLocalState',
          'Encountered malformed local TranscriptSegment record during backup classification.',
        );
      }
      const clean = toCleanTranscriptSegment(raw);
      segmentById.set(clean.id, clean);
      segmentByTxIndexKey.set(`${clean.transcriptId}|${clean.segmentIndex}`, clean);
    }

    const impWorkspaces: Workspace[] = [];
    const impProfiles: UserProfile[] = [];
    const impPreferences: WorkspacePreferences[] = [];
    const impLexical: LexicalForm[] = [];
    const impVocab: VocabularyItem[] = [];
    const impOccurrences: VocabularyOccurrence[] = [];
    const impDecks: Deck[] = [];
    const impFlashcards: Flashcard[] = [];
    const impScheduling: SchedulingState[] = [];
    const impReviewLogs: ReviewLog[] = [];
    const impResetEvents: SchedulingResetEvent[] = [];
    const impMediaSources: MediaSource[] = [];
    const impTranscripts: Transcript[] = [];
    const impTranscriptSegments: TranscriptSegment[] = [];

    let idWorkspaces = 0;
    let idProfiles = 0;
    let idPreferences = 0;
    let idLexical = 0;
    let idVocab = 0;
    let idOccurrences = 0;
    let idDecks = 0;
    let idFlashcards = 0;
    let idScheduling = 0;
    let idReviewLogs = 0;
    let idResetEvents = 0;
    let idMediaSources = 0;
    let idTranscripts = 0;
    let idTranscriptSegments = 0;

    let cfWorkspaces = 0;
    let cfProfiles = 0;
    let cfPreferences = 0;
    let cfLexical = 0;
    let cfVocab = 0;
    let cfOccurrences = 0;
    let cfDecks = 0;
    let cfFlashcards = 0;
    let cfScheduling = 0;
    let cfReviewLogs = 0;
    let cfResetEvents = 0;
    let cfMediaSources = 0;
    let cfTranscripts = 0;
    let cfTranscriptSegments = 0;

    const conflictedTranscriptIds = new Set<string>();
    const conflictedSegmentIds = new Set<string>();
    const conflictedDeckIds = new Set<string>();
    const conflictedOccurrenceIds = new Set<string>();
    const conflictedSchedulingIds = new Set<string>();
    const conflictedReviewLogIds = new Set<string>();
    const conflictedResetEventIds = new Set<string>();

    for (const ws of payload.workspaces) {
      const existing = workspaceById.get(ws.id);
      if (existing) {
        if (
          existing.ownershipMode !== 'guest-local' ||
          existing.ownerUserId !== null
        ) {
          cfWorkspaces += 1;
          conflicts.push({
            entityType: 'workspace',
            recordId: ws.id,
            reasonCode: 'ACCOUNT_OWNERSHIP_PROTECTED',
            message: `Workspace "${ws.id}" exists locally as account-cloud and cannot be overwritten.`,
          });
        } else if (deepRecordsEqual(existing, ws)) {
          idWorkspaces += 1;
        } else {
          cfWorkspaces += 1;
          conflicts.push({
            entityType: 'workspace',
            recordId: ws.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `Workspace "${ws.id}" exists locally with different fields.`,
          });
        }
      } else {
        impWorkspaces.push(ws);
      }
    }

    for (const profile of payload.userProfiles) {
      const existing = profileById.get(profile.id);
      if (existing) {
        if (existing.mode !== 'guest') {
          cfProfiles += 1;
          conflicts.push({
            entityType: 'userProfile',
            recordId: profile.id,
            reasonCode: 'ACCOUNT_OWNERSHIP_PROTECTED',
            message: `UserProfile "${profile.id}" exists locally as an authenticated account.`,
          });
        } else if (deepRecordsEqual(existing, profile)) {
          idProfiles += 1;
        } else {
          cfProfiles += 1;
          conflicts.push({
            entityType: 'userProfile',
            recordId: profile.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `UserProfile "${profile.id}" exists locally with different fields.`,
          });
        }
      } else {
        impProfiles.push(profile);
      }
    }

    for (const pref of payload.workspacePreferences) {
      const existing = prefByWorkspaceId.get(pref.workspaceId);
      if (existing) {
        if (deepRecordsEqual(existing, pref)) {
          idPreferences += 1;
        } else {
          cfPreferences += 1;
          conflicts.push({
            entityType: 'workspacePreferences',
            recordId: pref.workspaceId,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `WorkspacePreferences for "${pref.workspaceId}" differ from existing local preferences.`,
          });
        }
      } else {
        impPreferences.push(pref);
      }
    }

    for (const ms of payload.mediaSources) {
      const existing = mediaSourceById.get(ms.id);
      if (existing) {
        if (deepRecordsEqual(existing, ms)) {
          idMediaSources += 1;
        } else {
          cfMediaSources += 1;
          conflicts.push({
            entityType: 'mediaSource',
            recordId: ms.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `MediaSource "${ms.id}" exists locally with different fields.`,
          });
        }
      } else {
        impMediaSources.push(ms);
      }
    }

    for (const tr of payload.transcripts) {
      const existing = transcriptById.get(tr.id);
      if (existing) {
        if (deepRecordsEqual(existing, tr)) {
          idTranscripts += 1;
        } else {
          cfTranscripts += 1;
          conflictedTranscriptIds.add(tr.id);
          conflicts.push({
            entityType: 'transcript',
            recordId: tr.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `Transcript "${tr.id}" exists locally with different fields.`,
          });
        }
      } else {
        const verCollision = transcriptByVerKey.get(
          `${tr.workspaceId}|${tr.mediaSourceId}|${tr.language}|${tr.versionNumber}`,
        );
        const activeCollision = isTranscriptActive(tr)
          ? activeTranscriptByMediaLang.get(
              `${tr.workspaceId}|${tr.mediaSourceId}|${tr.language}`,
            )
          : undefined;

        if (verCollision) {
          cfTranscripts += 1;
          conflictedTranscriptIds.add(tr.id);
          conflicts.push({
            entityType: 'transcript',
            recordId: tr.id,
            reasonCode: 'DUPLICATE_TRANSCRIPT_VERSION',
            message: `Transcript "${tr.id}" collides on versionNumber ${tr.versionNumber} with existing local transcript "${verCollision.id}".`,
          });
        } else if (activeCollision) {
          cfTranscripts += 1;
          conflictedTranscriptIds.add(tr.id);
          conflicts.push({
            entityType: 'transcript',
            recordId: tr.id,
            reasonCode: 'MULTIPLE_ACTIVE_TRANSCRIPTS',
            message: `Transcript "${tr.id}" cannot be active alongside existing active local transcript "${activeCollision.id}".`,
          });
        } else {
          impTranscripts.push(tr);
        }
      }
    }

    for (const seg of payload.transcriptSegments) {
      const existing = segmentById.get(seg.id);
      if (existing) {
        if (deepRecordsEqual(existing, seg)) {
          idTranscriptSegments += 1;
        } else {
          cfTranscriptSegments += 1;
          conflictedSegmentIds.add(seg.id);
          conflicts.push({
            entityType: 'transcriptSegment',
            recordId: seg.id,
            reasonCode: 'IMMUTABLE_RECORD_MISMATCH',
            message: `Immutable TranscriptSegment "${seg.id}" exists locally with different content.`,
          });
        }
      } else {
        const idxCollision = segmentByTxIndexKey.get(
          `${seg.transcriptId}|${seg.segmentIndex}`,
        );
        if (idxCollision) {
          cfTranscriptSegments += 1;
          conflictedSegmentIds.add(seg.id);
          conflicts.push({
            entityType: 'transcriptSegment',
            recordId: seg.id,
            reasonCode: 'IMMUTABLE_RECORD_MISMATCH',
            message: `TranscriptSegment "${seg.id}" collides on (transcriptId, segmentIndex) with existing segment "${idxCollision.id}".`,
          });
        } else {
          impTranscriptSegments.push(seg);
        }
      }
    }

    for (const lf of payload.lexicalForms) {
      const existing = lexicalById.get(lf.id);
      if (existing) {
        if (deepRecordsEqual(existing, lf)) {
          idLexical += 1;
        } else {
          cfLexical += 1;
          conflicts.push({
            entityType: 'lexicalForm',
            recordId: lf.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `LexicalForm "${lf.id}" exists locally with different fields.`,
          });
        }
      } else {
        const existingNorm = lexicalByNorm.get(lf.normalizedForm);
        if (existingNorm) {
          cfLexical += 1;
          conflicts.push({
            entityType: 'lexicalForm',
            recordId: lf.id,
            reasonCode: 'DUPLICATE_LEXICAL_FORM',
            message: `LexicalForm "${lf.id}" shares normalized form "${lf.normalizedForm}" with existing local record "${existingNorm.id}".`,
          });
        } else {
          impLexical.push(lf);
        }
      }
    }

    for (const item of payload.vocabularyItems) {
      const existing = vocabById.get(item.id);
      if (existing) {
        if (deepRecordsEqual(existing, item)) {
          idVocab += 1;
        } else {
          cfVocab += 1;
          conflicts.push({
            entityType: 'vocabularyItem',
            recordId: item.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `VocabularyItem "${item.id}" exists locally with different fields.`,
          });
        }
      } else {
        const existingSense = vocabBySense.get(
          `${item.workspaceId}|${item.lexicalFormId}|${item.senseIndex}`,
        );
        if (existingSense) {
          cfVocab += 1;
          conflicts.push({
            entityType: 'vocabularyItem',
            recordId: item.id,
            reasonCode: 'DUPLICATE_VOCABULARY_SENSE',
            message: `VocabularyItem "${item.id}" collides on (workspaceId, lexicalFormId, senseIndex) with local record "${existingSense.id}".`,
          });
        } else {
          impVocab.push(item);
        }
      }
    }

    for (const occ of payload.vocabularyOccurrences) {
      const existing = occurrenceById.get(occ.id);
      if (existing) {
        if (deepRecordsEqual(existing, occ)) {
          idOccurrences += 1;
        } else {
          cfOccurrences += 1;
          conflictedOccurrenceIds.add(occ.id);
          conflicts.push({
            entityType: 'vocabularyOccurrence',
            recordId: occ.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `VocabularyOccurrence "${occ.id}" exists locally with different fields.`,
          });
        }
      } else {
        impOccurrences.push(occ);
      }
    }

    for (const deck of payload.decks) {
      const existing = deckById.get(deck.id);
      if (existing) {
        if (deepRecordsEqual(existing, deck)) {
          idDecks += 1;
        } else {
          cfDecks += 1;
          conflictedDeckIds.add(deck.id);
          conflicts.push({
            entityType: 'deck',
            recordId: deck.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `Deck "${deck.id}" exists locally with different fields.`,
          });
        }
      } else {
        impDecks.push(deck);
      }
    }

    for (const card of payload.flashcards) {
      const existing = flashcardById.get(card.id);
      if (existing) {
        if (deepRecordsEqual(existing, card)) {
          idFlashcards += 1;
        } else {
          cfFlashcards += 1;
          conflicts.push({
            entityType: 'flashcard',
            recordId: card.id,
            reasonCode: 'ID_CONTENT_MISMATCH',
            message: `Flashcard "${card.id}" exists locally with different fields.`,
          });
        }
      } else if (isFlashcardActive(card)) {
        const existingActive = activeFlashcardByVocabDeck.get(
          `${card.vocabularyItemId}|${card.deckId}`,
        );
        if (existingActive) {
          cfFlashcards += 1;
          conflicts.push({
            entityType: 'flashcard',
            recordId: card.id,
            reasonCode: 'DUPLICATE_ACTIVE_FLASHCARD',
            message: `Flashcard "${card.id}" duplicates an existing active Flashcard "${existingActive.id}" for (${card.vocabularyItemId}, ${card.deckId}).`,
          });
        } else {
          impFlashcards.push(card);
        }
      } else {
        impFlashcards.push(card);
      }
    }

    for (const state of payload.schedulingStates) {
      const existing = schedulingById.get(state.id);
      if (existing) {
        if (deepRecordsEqual(existing, state)) {
          idScheduling += 1;
        } else {
          cfScheduling += 1;
          conflictedSchedulingIds.add(state.id);
          conflicts.push({
            entityType: 'schedulingState',
            recordId: state.id,
            reasonCode:
              existing.schedulingEpoch !== state.schedulingEpoch
                ? 'EPOCH_MERGE_CONFLICT'
                : 'ID_CONTENT_MISMATCH',
            message:
              existing.schedulingEpoch !== state.schedulingEpoch
                ? `SchedulingState "${state.id}" schedulingEpoch (${state.schedulingEpoch}) conflicts with local schedulingEpoch (${existing.schedulingEpoch}).`
                : `SchedulingState "${state.id}" exists locally with different fields.`,
          });
        }
      } else {
        const existingByCard = schedulingByFlashcardId.get(state.flashcardId);
        if (existingByCard) {
          cfScheduling += 1;
          conflictedSchedulingIds.add(state.id);
          conflicts.push({
            entityType: 'schedulingState',
            recordId: state.id,
            reasonCode:
              existingByCard.schedulingEpoch !== state.schedulingEpoch
                ? 'EPOCH_MERGE_CONFLICT'
                : 'DUPLICATE_SCHEDULING_STATE',
            message:
              existingByCard.schedulingEpoch !== state.schedulingEpoch
                ? `SchedulingState "${state.id}" for flashcard "${state.flashcardId}" (epoch ${state.schedulingEpoch}) conflicts with local record "${existingByCard.id}" (epoch ${existingByCard.schedulingEpoch}).`
                : `SchedulingState "${state.id}" collides on flashcardId "${state.flashcardId}" with existing record "${existingByCard.id}".`,
          });
        } else {
          impScheduling.push(state);
        }
      }
    }

    for (const log of payload.reviewLogs) {
      const existing = reviewLogById.get(log.id);
      if (existing) {
        if (deepRecordsEqual(existing, log)) {
          idReviewLogs += 1;
        } else {
          cfReviewLogs += 1;
          conflictedReviewLogIds.add(log.id);
          conflicts.push({
            entityType: 'reviewLog',
            recordId: log.id,
            reasonCode: 'REVIEW_LOG_ID_COLLISION',
            message: `ReviewLog "${log.id}" exists locally with different fields and cannot be overwritten.`,
          });
        }
      } else {
        impReviewLogs.push(log);
      }
    }

    for (const ev of payload.schedulingResetEvents) {
      const existing = resetEventById.get(ev.id);
      if (existing) {
        if (deepRecordsEqual(existing, ev)) {
          idResetEvents += 1;
        } else {
          cfResetEvents += 1;
          conflictedResetEventIds.add(ev.id);
          conflicts.push({
            entityType: 'schedulingResetEvent',
            recordId: ev.id,
            reasonCode: 'RESET_EVENT_ID_COLLISION',
            message: `SchedulingResetEvent "${ev.id}" exists locally with different fields and cannot be overwritten.`,
          });
        }
      } else {
        const epochCollision = resetEventByCardEpoch.get(
          `${ev.flashcardId}|${ev.newEpoch}`,
        );
        if (epochCollision) {
          cfResetEvents += 1;
          conflictedResetEventIds.add(ev.id);
          conflicts.push({
            entityType: 'schedulingResetEvent',
            recordId: ev.id,
            reasonCode: 'RESET_EVENT_EPOCH_COLLISION',
            message: `SchedulingResetEvent "${ev.id}" collides on (flashcardId="${ev.flashcardId}", newEpoch=${ev.newEpoch}) with existing local event "${epochCollision.id}".`,
          });
        } else {
          impResetEvents.push(ev);
        }
      }
    }

    // Phase B: Effective-Final-State verification across combined local + importable records
    const effectiveMediaById = new Map<string, MediaSource>(mediaSourceById);
    for (const ms of impMediaSources) {
      effectiveMediaById.set(ms.id, ms);
    }

    const effectiveTranscriptById = new Map<string, Transcript>(transcriptById);
    for (const tr of impTranscripts) {
      effectiveTranscriptById.set(tr.id, tr);
    }

    const effectiveSegmentById = new Map<string, TranscriptSegment>(segmentById);
    for (const seg of impTranscriptSegments) {
      effectiveSegmentById.set(seg.id, seg);
    }

    const effectiveDeckById = new Map<string, Deck>(deckById);
    for (const deck of impDecks) {
      effectiveDeckById.set(deck.id, deck);
    }

    const effectiveFlashcardById = new Map<string, Flashcard>(flashcardById);
    for (const card of impFlashcards) {
      effectiveFlashcardById.set(card.id, card);
    }

    const effectiveSchedulingByFlashcardId = new Map<string, SchedulingState>(
      schedulingByFlashcardId,
    );
    for (const state of impScheduling) {
      effectiveSchedulingByFlashcardId.set(state.flashcardId, state);
    }

    const effectiveReviewLogsByFlashcardId = new Map<string, ReviewLog[]>();
    for (const [cardId, logs] of reviewLogsByFlashcardId.entries()) {
      effectiveReviewLogsByFlashcardId.set(cardId, [...logs]);
    }
    for (const log of impReviewLogs) {
      const arr = effectiveReviewLogsByFlashcardId.get(log.flashcardId) ?? [];
      arr.push(log);
      effectiveReviewLogsByFlashcardId.set(log.flashcardId, arr);
    }

    const effectiveResetEventsByFlashcardId = new Map<
      string,
      SchedulingResetEvent[]
    >();
    for (const [cardId, events] of resetEventsByFlashcardId.entries()) {
      effectiveResetEventsByFlashcardId.set(cardId, [...events]);
    }
    for (const ev of impResetEvents) {
      const arr = effectiveResetEventsByFlashcardId.get(ev.flashcardId) ?? [];
      arr.push(ev);
      effectiveResetEventsByFlashcardId.set(ev.flashcardId, arr);
    }

    const affectedSchedulingFlashcardIds = new Set<string>([
      ...impScheduling.map((s) => s.flashcardId),
      ...impReviewLogs.map((l) => l.flashcardId),
      ...impResetEvents.map((r) => r.flashcardId),
    ]);

    for (const flashcardId of affectedSchedulingFlashcardIds) {
      const effCard = effectiveFlashcardById.get(flashcardId);
      const effSched = effectiveSchedulingByFlashcardId.get(flashcardId);
      const effLogs = effectiveReviewLogsByFlashcardId.get(flashcardId) ?? [];
      const effResets = sortSchedulingResetEvents(
        effectiveResetEventsByFlashcardId.get(flashcardId) ?? [],
      );

      if (!effCard) {
        for (const s of impScheduling) {
          if (s.flashcardId === flashcardId && !conflictedSchedulingIds.has(s.id)) {
            cfScheduling += 1;
            conflictedSchedulingIds.add(s.id);
            conflicts.push({
              entityType: 'schedulingState',
              recordId: s.id,
              reasonCode: 'PARENT_CONFLICT_OR_MISSING',
              message: `SchedulingState "${s.id}" references missing or conflicted Flashcard "${flashcardId}".`,
            });
          }
        }
        for (const l of impReviewLogs) {
          if (l.flashcardId === flashcardId && !conflictedReviewLogIds.has(l.id)) {
            cfReviewLogs += 1;
            conflictedReviewLogIds.add(l.id);
            conflicts.push({
              entityType: 'reviewLog',
              recordId: l.id,
              reasonCode: 'PARENT_CONFLICT_OR_MISSING',
              message: `ReviewLog "${l.id}" references missing or conflicted Flashcard "${flashcardId}".`,
            });
          }
        }
        for (const r of impResetEvents) {
          if (r.flashcardId === flashcardId && !conflictedResetEventIds.has(r.id)) {
            cfResetEvents += 1;
            conflictedResetEventIds.add(r.id);
            conflicts.push({
              entityType: 'schedulingResetEvent',
              recordId: r.id,
              reasonCode: 'PARENT_CONFLICT_OR_MISSING',
              message: `SchedulingResetEvent "${r.id}" references missing or conflicted Flashcard "${flashcardId}".`,
            });
          }
        }
        continue;
      }

      const chainCheck = validateResetEventChain({
        flashcardId,
        resetEvents: effResets,
      });
      if (!chainCheck.valid) {
        const diagResetId = chainCheck.diagnostic.resetEventId;
        const targetReset =
          impResetEvents.find((r) => r.id === diagResetId) ??
          impResetEvents.find((r) => r.flashcardId === flashcardId);
        if (targetReset && !conflictedResetEventIds.has(targetReset.id)) {
          cfResetEvents += 1;
          conflictedResetEventIds.add(targetReset.id);
        } else if (effSched && !conflictedSchedulingIds.has(effSched.id)) {
          cfScheduling += 1;
          conflictedSchedulingIds.add(effSched.id);
        }
        conflicts.push({
          entityType: 'schedulingResetEvent',
          recordId: targetReset?.id ?? diagResetId ?? flashcardId,
          reasonCode: 'EPOCH_MERGE_CONFLICT',
          message: `Combining local and backup SchedulingResetEvents for Flashcard "${flashcardId}" broke epoch chain integrity: ${chainCheck.diagnostic.message}`,
        });
        continue;
      }

      const replayCheck = replayFsrs6LearningStep({
        flashcardId,
        persistedSnapshot: effSched?.snapshot ?? null,
        persistedSchedulingEpoch: effSched?.schedulingEpoch,
        reviewLogs: effLogs,
        resetEvents: chainCheck.orderedEvents,
        strictEpochValidation: true,
      });
      if (!replayCheck.valid) {
        const diag = replayCheck.diagnostic;
        const impLog = impReviewLogs.find(
          (l) => l.id === diag.logId || l.flashcardId === flashcardId,
        );
        const impReset = impResetEvents.find(
          (r) => r.id === diag.resetEventId || r.flashcardId === flashcardId,
        );
        const impState = impScheduling.find((s) => s.flashcardId === flashcardId);

        let entityType: BackupConflictRecord['entityType'] = 'schedulingState';
        let recordId = effSched?.id ?? flashcardId;

        if (diag.logId && impLog && !conflictedReviewLogIds.has(impLog.id)) {
          cfReviewLogs += 1;
          conflictedReviewLogIds.add(impLog.id);
          entityType = 'reviewLog';
          recordId = impLog.id;
        } else if (
          diag.resetEventId &&
          impReset &&
          !conflictedResetEventIds.has(impReset.id)
        ) {
          cfResetEvents += 1;
          conflictedResetEventIds.add(impReset.id);
          entityType = 'schedulingResetEvent';
          recordId = impReset.id;
        } else if (impState && !conflictedSchedulingIds.has(impState.id)) {
          cfScheduling += 1;
          conflictedSchedulingIds.add(impState.id);
          entityType = 'schedulingState';
          recordId = impState.id;
        } else if (impReset && !conflictedResetEventIds.has(impReset.id)) {
          cfResetEvents += 1;
          conflictedResetEventIds.add(impReset.id);
          entityType = 'schedulingResetEvent';
          recordId = impReset.id;
        } else if (impLog && !conflictedReviewLogIds.has(impLog.id)) {
          cfReviewLogs += 1;
          conflictedReviewLogIds.add(impLog.id);
          entityType = 'reviewLog';
          recordId = impLog.id;
        }

        conflicts.push({
          entityType,
          recordId,
          reasonCode: 'EPOCH_MERGE_CONFLICT',
          message: `Combining local and backup scheduling state for Flashcard "${flashcardId}" failed strict epoch/replay verification: ${diag.message}`,
        });
      }
    }

    const effectiveOccurrenceById = new Map<string, VocabularyOccurrence>(
      occurrenceById,
    );
    for (const occ of impOccurrences) {
      effectiveOccurrenceById.set(occ.id, occ);
    }

    // Verify effective Deck.mediaSourceId links
    for (const deck of impDecks) {
      if (deck.mediaSourceId !== null && !conflictedDeckIds.has(deck.id)) {
        const linkedMs = effectiveMediaById.get(deck.mediaSourceId);
        if (!linkedMs || linkedMs.workspaceId !== deck.workspaceId) {
          cfDecks += 1;
          conflictedDeckIds.add(deck.id);
          conflicts.push({
            entityType: 'deck',
            recordId: deck.id,
            reasonCode: 'DANGLING_MEDIA_SOURCE_LINK',
            message: `Deck "${deck.id}" references missing or cross-workspace MediaSource "${deck.mediaSourceId}" in effective final state.`,
          });
        }
      }
    }

    // Verify effective Transcript lineage and segment completeness for incoming transcripts/segments
    const effectiveSegmentsByTxId = new Map<string, TranscriptSegment[]>();
    for (const seg of effectiveSegmentById.values()) {
      const arr = effectiveSegmentsByTxId.get(seg.transcriptId) ?? [];
      arr.push(seg);
      effectiveSegmentsByTxId.set(seg.transcriptId, arr);
    }

    const affectedTranscriptIds = new Set<string>([
      ...impTranscripts.map((t) => t.id),
      ...impTranscriptSegments.map((s) => s.transcriptId),
    ]);

    for (const trId of affectedTranscriptIds) {
      const tr = effectiveTranscriptById.get(trId);
      if (!tr) {
        continue;
      }
      const linkedMs = effectiveMediaById.get(tr.mediaSourceId);
      if (
        (!linkedMs || linkedMs.workspaceId !== tr.workspaceId) &&
        !conflictedTranscriptIds.has(tr.id)
      ) {
        cfTranscripts += 1;
        conflictedTranscriptIds.add(tr.id);
        conflicts.push({
          entityType: 'transcript',
          recordId: tr.id,
          reasonCode: 'PARENT_CONFLICT_OR_MISSING',
          message: `Transcript "${tr.id}" references missing or cross-workspace MediaSource "${tr.mediaSourceId}".`,
        });
      }
      if (tr.parentTranscriptId !== null && !conflictedTranscriptIds.has(tr.id)) {
        const parent = effectiveTranscriptById.get(tr.parentTranscriptId);
        if (
          !parent ||
          parent.workspaceId !== tr.workspaceId ||
          parent.mediaSourceId !== tr.mediaSourceId ||
          parent.language !== tr.language ||
          parent.versionNumber >= tr.versionNumber
        ) {
          cfTranscripts += 1;
          conflictedTranscriptIds.add(tr.id);
          conflicts.push({
            entityType: 'transcript',
            recordId: tr.id,
            reasonCode: 'PARENT_CONFLICT_OR_MISSING',
            message: `Transcript "${tr.id}" has invalid or missing parentTranscriptId "${tr.parentTranscriptId}" in effective final state.`,
          });
        }
      }
      const segs = effectiveSegmentsByTxId.get(tr.id) ?? [];
      if (segs.length !== tr.segmentCount && !conflictedTranscriptIds.has(tr.id)) {
        cfTranscripts += 1;
        conflictedTranscriptIds.add(tr.id);
        conflicts.push({
          entityType: 'transcript',
          recordId: tr.id,
          reasonCode: 'PARENT_CONFLICT_OR_MISSING',
          message: `Transcript "${tr.id}" effective segment count (${segs.length}) does not match declared segmentCount (${tr.segmentCount}).`,
        });
      }
    }

    // Verify all effective VocabularyOccurrences & compute rebuilt legacy baseline
    const backupOccurrenceIds = new Set(
      payload.vocabularyOccurrences.map((occ) => occ.id),
    );
    const backupLegacySet = new Set(declaredBackupLegacyOccurrenceIds);
    const impTranscriptIdSet = new Set(impTranscripts.map((t) => t.id));
    const impSegmentIdSet = new Set(impTranscriptSegments.map((s) => s.id));
    const impOccurrenceIdSet = new Set(impOccurrences.map((o) => o.id));
    const rebuiltLegacyIds: string[] = [];

    for (const occ of effectiveOccurrenceById.values()) {
      if (conflictedOccurrenceIds.has(occ.id)) {
        continue;
      }

      const effTr = effectiveTranscriptById.get(occ.transcriptId);
      const effSeg = effectiveSegmentById.get(occ.transcriptSegmentId);
      const wasLocalLegacy =
        occurrenceById.has(occ.id) && localLegacyIds.has(occ.id);
      const isBackupLegacy =
        backupOccurrenceIds.has(occ.id) && backupLegacySet.has(occ.id);
      const isAuthorizedLegacy = wasLocalLegacy || isBackupLegacy;

      if ((effTr === undefined) !== (effSeg === undefined)) {
        // Phase B rule: partial resolution MUST ALWAYS be rejected, even if declared legacy!
        if (impOccurrenceIdSet.has(occ.id)) {
          cfOccurrences += 1;
          conflictedOccurrenceIds.add(occ.id);
        }
        conflicts.push({
          entityType: 'vocabularyOccurrence',
          recordId: occ.id,
          reasonCode: 'INVALID_OCCURRENCE_LINKAGE',
          message: `VocabularyOccurrence "${occ.id}" is only partially resolved in effective final state (Transcript ${effTr ? 'present' : 'missing'}, TranscriptSegment ${effSeg ? 'present' : 'missing'}).`,
        });
      } else if (effTr !== undefined && effSeg !== undefined) {
        const spanCheck =
          effTr.workspaceId !== occ.workspaceId ||
          effSeg.workspaceId !== occ.workspaceId ||
          effSeg.transcriptId !== effTr.id
            ? {
                ok: false as const,
                message: `VocabularyOccurrence "${occ.id}" Transcript "${effTr.id}" and Segment "${effSeg.id}" mismatch workspace or transcript ownership.`,
              }
            : validateSegmentBackedOccurrenceSpan(
                occ,
                effSeg,
                true,
              );

        if (!spanCheck.ok) {
          if (impOccurrenceIdSet.has(occ.id)) {
            cfOccurrences += 1;
            conflictedOccurrenceIds.add(occ.id);
          } else if (
            impTranscriptIdSet.has(effTr.id) ||
            impSegmentIdSet.has(effSeg.id)
          ) {
            if (impTranscriptIdSet.has(effTr.id) && !conflictedTranscriptIds.has(effTr.id)) {
              cfTranscripts += 1;
              conflictedTranscriptIds.add(effTr.id);
            }
          }
          conflicts.push({
            entityType: 'vocabularyOccurrence',
            recordId: occ.id,
            reasonCode: 'INVALID_OCCURRENCE_LINKAGE',
            message: spanCheck.message,
          });
        }
      } else {
        // Neither transcript nor segment exists in effective final state
        if (!isAuthorizedLegacy) {
          if (impOccurrenceIdSet.has(occ.id)) {
            cfOccurrences += 1;
            conflictedOccurrenceIds.add(occ.id);
          }
          conflicts.push({
            entityType: 'vocabularyOccurrence',
            recordId: occ.id,
            reasonCode: 'INVALID_OCCURRENCE_LINKAGE',
            message: `VocabularyOccurrence "${occ.id}" references missing Transcript "${occ.transcriptId}" and TranscriptSegment "${occ.transcriptSegmentId}".`,
          });
        } else {
          rebuiltLegacyIds.push(occ.id);
        }
      }
    }

    const sortedRebuiltLegacyIds = Array.from(new Set(rebuiltLegacyIds)).sort(
      (a, b) => a.localeCompare(b),
    );
    const sortedLocalLegacyIds = Array.from(localLegacyIds).sort((a, b) =>
      a.localeCompare(b),
    );
    const baselineNeedsUpdate =
      conflicts.length === 0 &&
      !sortedArraysEqual(sortedRebuiltLegacyIds, sortedLocalLegacyIds) &&
      (sortedRebuiltLegacyIds.length > 0 || rawLocalBaselineMeta !== undefined);

    const importable: BackupDataPayloadV3 = {
      workspaces: impWorkspaces,
      userProfiles: impProfiles,
      workspacePreferences: impPreferences,
      lexicalForms: impLexical,
      vocabularyItems: impVocab,
      vocabularyOccurrences: impOccurrences,
      decks: impDecks,
      flashcards: impFlashcards,
      schedulingStates: impScheduling,
      reviewLogs: impReviewLogs,
      schedulingResetEvents: impResetEvents,
      mediaSources: impMediaSources,
      transcripts: impTranscripts,
      transcriptSegments: impTranscriptSegments,
    };

    const importableCounts = computeBackupCountsV3(importable);
    const identicalCounts: BackupEntityCountsV3 = {
      workspaces: idWorkspaces,
      userProfiles: idProfiles,
      workspacePreferences: idPreferences,
      lexicalForms: idLexical,
      vocabularyItems: idVocab,
      vocabularyOccurrences: idOccurrences,
      decks: idDecks,
      flashcards: idFlashcards,
      schedulingStates: idScheduling,
      reviewLogs: idReviewLogs,
      schedulingResetEvents: idResetEvents,
      mediaSources: idMediaSources,
      transcripts: idTranscripts,
      transcriptSegments: idTranscriptSegments,
      totalRecords:
        idWorkspaces +
        idProfiles +
        idPreferences +
        idLexical +
        idVocab +
        idOccurrences +
        idDecks +
        idFlashcards +
        idScheduling +
        idReviewLogs +
        idResetEvents +
        idMediaSources +
        idTranscripts +
        idTranscriptSegments,
    };
    const conflictCounts: BackupEntityCountsV3 = {
      workspaces: cfWorkspaces,
      userProfiles: cfProfiles,
      workspacePreferences: cfPreferences,
      lexicalForms: cfLexical,
      vocabularyItems: cfVocab,
      vocabularyOccurrences: cfOccurrences,
      decks: cfDecks,
      flashcards: cfFlashcards,
      schedulingStates: cfScheduling,
      reviewLogs: cfReviewLogs,
      schedulingResetEvents: cfResetEvents,
      mediaSources: cfMediaSources,
      transcripts: cfTranscripts,
      transcriptSegments: cfTranscriptSegments,
      totalRecords:
        cfWorkspaces +
        cfProfiles +
        cfPreferences +
        cfLexical +
        cfVocab +
        cfOccurrences +
        cfDecks +
        cfFlashcards +
        cfScheduling +
        cfReviewLogs +
        cfResetEvents +
        cfMediaSources +
        cfTranscripts +
        cfTranscriptSegments,
    };

    return {
      importable,
      importableCounts,
      identicalCounts,
      conflictCounts,
      conflicts,
      rebuiltLegacyOccurrenceIds: sortedRebuiltLegacyIds,
      baselineNeedsUpdate,
      existingClearedDeckMediaLinks,
    };
  }
}
