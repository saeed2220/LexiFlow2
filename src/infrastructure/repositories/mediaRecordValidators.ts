import {
  normalizeMediaSourceUrl,
  type MediaSource,
  type MediaSourceKind,
  type MediaSourceLocalMetadata,
  type MediaSourceOnlineMetadata,
  type OnlineMediaEmbedSupport,
  type Transcript,
  type TranscriptFormat,
  type TranscriptOrigin,
  type TranscriptSegment,
} from '../../domain';
import {cloneArchiveMetadata, isValidArchiveMetadata} from './studyRecordValidators';
import {isNonEmptyString, isValidIsoTimestamp} from './workspaceRecordValidators';

export interface ClearedDeckMediaLinkRecord {
  readonly deckId: string;
  readonly workspaceId: string;
  readonly previousMediaSourceId: string;
}

export interface V1ToV2MigrationBaseline {
  readonly occurrenceIds: ReadonlySet<string>;
  readonly clearedDeckMediaLinks: readonly ClearedDeckMediaLinkRecord[];
}

const VALID_MEDIA_SOURCE_KINDS: ReadonlySet<MediaSourceKind> = new Set([
  'online-url',
  'local-media',
  'pasted-transcript',
]);

const VALID_EMBED_SUPPORT: ReadonlySet<OnlineMediaEmbedSupport> = new Set([
  'embedded-player',
  'external-link-only',
]);

const VALID_TRANSCRIPT_FORMATS: ReadonlySet<TranscriptFormat> = new Set([
  'plain',
  'txt',
  'srt',
  'vtt',
]);

const VALID_TRANSCRIPT_ORIGINS: ReadonlySet<TranscriptOrigin> = new Set([
  'pasted-text',
  'file-import',
  'manual-edit',
  'stt-import',
]);

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidNonNegativeSafeInt(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isValidFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function isValidMediaSourceOnlineMetadata(
  value: unknown,
): value is MediaSourceOnlineMetadata {
  if (!isPlainRecord(value)) {
    return false;
  }
  if ('canonicalUrl' in value && value.canonicalUrl !== undefined) {
    return false;
  }
  if (!isNonEmptyString(value.providerName)) {
    return false;
  }
  if (
    value.externalMediaId !== null &&
    !isNonEmptyString(value.externalMediaId)
  ) {
    return false;
  }
  if (
    typeof value.embedSupport !== 'string' ||
    !VALID_EMBED_SUPPORT.has(value.embedSupport as OnlineMediaEmbedSupport)
  ) {
    return false;
  }
  if (value.embedUrl !== null) {
    if (
      typeof value.embedUrl !== 'string' ||
      normalizeMediaSourceUrl(value.embedUrl) === null
    ) {
      return false;
    }
  }
  return true;
}

export function isValidMediaSourceLocalMetadata(
  value: unknown,
): value is MediaSourceLocalMetadata {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (value.mimeType !== null && !isNonEmptyString(value.mimeType)) {
    return false;
  }
  if (!isValidNonNegativeSafeInt(value.byteSize)) {
    return false;
  }
  if (
    value.lastModifiedMs !== null &&
    !isValidFiniteNonNegativeNumber(value.lastModifiedMs)
  ) {
    return false;
  }
  if (
    value.durationMs !== null &&
    !isValidFiniteNonNegativeNumber(value.durationMs)
  ) {
    return false;
  }

  if (
    value.contentFingerprintSha256 === null &&
    value.fingerprintAlgorithm === null
  ) {
    return true;
  }

  return (
    value.fingerprintAlgorithm === 'partial-sha256-v1' &&
    typeof value.contentFingerprintSha256 === 'string' &&
    SHA256_HEX_REGEX.test(value.contentFingerprintSha256)
  );
}

export function isValidMediaSource(value: unknown): value is MediaSource {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.title)
  ) {
    return false;
  }
  if (
    typeof value.kind !== 'string' ||
    !VALID_MEDIA_SOURCE_KINDS.has(value.kind as MediaSourceKind)
  ) {
    return false;
  }
  if (
    !isValidArchiveMetadata(value.archive) ||
    !isValidIsoTimestamp(value.createdAtIso) ||
    !isValidIsoTimestamp(value.updatedAtIso)
  ) {
    return false;
  }

  if (value.kind === 'online-url') {
    if (
      typeof value.sourceUrl !== 'string' ||
      normalizeMediaSourceUrl(value.sourceUrl) === null
    ) {
      return false;
    }
    return (
      value.localFileName === null &&
      value.localMetadata === null &&
      isValidMediaSourceOnlineMetadata(value.onlineMetadata)
    );
  }

  if (value.kind === 'local-media') {
    return (
      value.sourceUrl === null &&
      value.onlineMetadata === null &&
      isNonEmptyString(value.localFileName) &&
      isValidMediaSourceLocalMetadata(value.localMetadata)
    );
  }

  // kind === 'pasted-transcript'
  return (
    value.sourceUrl === null &&
    value.localFileName === null &&
    value.onlineMetadata === null &&
    value.localMetadata === null
  );
}

export function toCleanMediaSource(record: MediaSource): MediaSource {
  const cleanOnlineMetadata: MediaSourceOnlineMetadata | null =
    record.kind === 'online-url' && record.onlineMetadata !== null
      ? {
          providerName: record.onlineMetadata.providerName.trim(),
          externalMediaId:
            record.onlineMetadata.externalMediaId === null
              ? null
              : record.onlineMetadata.externalMediaId.trim(),
          embedUrl:
            record.onlineMetadata.embedUrl === null
              ? null
              : normalizeMediaSourceUrl(record.onlineMetadata.embedUrl),
          embedSupport: record.onlineMetadata.embedSupport,
        }
      : null;

  const cleanLocalMetadata: MediaSourceLocalMetadata | null =
    record.kind === 'local-media' && record.localMetadata !== null
      ? {
          mimeType:
            record.localMetadata.mimeType === null
              ? null
              : record.localMetadata.mimeType.trim(),
          byteSize: record.localMetadata.byteSize,
          lastModifiedMs:
            record.localMetadata.lastModifiedMs === null
              ? null
              : Math.trunc(record.localMetadata.lastModifiedMs),
          durationMs: record.localMetadata.durationMs,
          contentFingerprintSha256:
            record.localMetadata.contentFingerprintSha256 === null
              ? null
              : record.localMetadata.contentFingerprintSha256.toLowerCase(),
          fingerprintAlgorithm: record.localMetadata.fingerprintAlgorithm,
        }
      : null;

  return {
    id: record.id,
    workspaceId: record.workspaceId,
    title: record.title.trim(),
    kind: record.kind,
    sourceUrl:
      record.kind === 'online-url' && record.sourceUrl !== null
        ? normalizeMediaSourceUrl(record.sourceUrl)
        : null,
    localFileName:
      record.kind === 'local-media' && record.localFileName !== null
        ? record.localFileName.trim()
        : null,
    onlineMetadata: cleanOnlineMetadata,
    localMetadata: cleanLocalMetadata,
    archive: cloneArchiveMetadata(record.archive),
    createdAtIso: record.createdAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

export function isValidTranscript(value: unknown): value is Transcript {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.mediaSourceId) ||
    !isNonEmptyString(value.contentHash)
  ) {
    return false;
  }
  if (value.language !== 'en') {
    return false;
  }
  if (
    typeof value.format !== 'string' ||
    !VALID_TRANSCRIPT_FORMATS.has(value.format as TranscriptFormat)
  ) {
    return false;
  }
  if (
    typeof value.origin !== 'string' ||
    !VALID_TRANSCRIPT_ORIGINS.has(value.origin as TranscriptOrigin)
  ) {
    return false;
  }
  if (
    typeof value.versionNumber !== 'number' ||
    !Number.isInteger(value.versionNumber) ||
    value.versionNumber < 1
  ) {
    return false;
  }
  if (value.parentTranscriptId !== null) {
    if (
      !isNonEmptyString(value.parentTranscriptId) ||
      value.parentTranscriptId === value.id
    ) {
      return false;
    }
  }
  if (typeof value.isActiveVersion !== 'boolean') {
    return false;
  }
  if (
    typeof value.segmentCount !== 'number' ||
    !Number.isInteger(value.segmentCount) ||
    value.segmentCount < 1
  ) {
    return false;
  }
  if (!isValidArchiveMetadata(value.archive)) {
    return false;
  }
  if (value.archive.isArchived && value.isActiveVersion) {
    return false;
  }
  return (
    isValidIsoTimestamp(value.createdAtIso) &&
    isValidIsoTimestamp(value.updatedAtIso)
  );
}

export function toCleanTranscript(record: Transcript): Transcript {
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    mediaSourceId: record.mediaSourceId,
    language: 'en',
    format: record.format,
    origin: record.origin,
    versionNumber: record.versionNumber,
    parentTranscriptId: record.parentTranscriptId,
    isActiveVersion: record.archive.isArchived ? false : record.isActiveVersion,
    contentHash: record.contentHash.trim(),
    segmentCount: record.segmentCount,
    archive: cloneArchiveMetadata(record.archive),
    createdAtIso: record.createdAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

export function isValidTranscriptSegment(
  value: unknown,
): value is TranscriptSegment {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.transcriptId) ||
    !isNonEmptyString(value.text)
  ) {
    return false;
  }
  if (!isValidNonNegativeSafeInt(value.segmentIndex)) {
    return false;
  }
  if (value.speaker !== null && !isNonEmptyString(value.speaker)) {
    return false;
  }
  if (value.startMs === null) {
    return value.endMs === null;
  }
  if (!isValidFiniteNonNegativeNumber(value.startMs)) {
    return false;
  }
  if (value.endMs !== null) {
    if (
      !isValidFiniteNonNegativeNumber(value.endMs) ||
      value.endMs < value.startMs
    ) {
      return false;
    }
  }
  return true;
}

export function toCleanTranscriptSegment(
  record: TranscriptSegment,
): TranscriptSegment {
  // Preserve `text` verbatim so UTF-16 occurrence offsets remain exact.
  return {
    id: record.id,
    workspaceId: record.workspaceId,
    transcriptId: record.transcriptId,
    segmentIndex: record.segmentIndex,
    startMs: record.startMs,
    endMs: record.endMs,
    speaker: record.speaker === null ? null : record.speaker.trim(),
    text: record.text,
  };
}

export function validateTranscriptSegmentCollection(
  transcript: Transcript,
  segments: readonly TranscriptSegment[],
): {readonly ok: true; readonly cleaned: TranscriptSegment[]} | {
  readonly ok: false;
  readonly message: string;
} {
  if (segments.length === 0) {
    return {
      ok: false,
      message: `Transcript "${transcript.id}" must have at least one TranscriptSegment.`,
    };
  }
  if (segments.length !== transcript.segmentCount) {
    return {
      ok: false,
      message: `Transcript "${transcript.id}" segmentCount (${transcript.segmentCount}) does not match supplied segment count (${segments.length}).`,
    };
  }

  const seenIds = new Set<string>();
  const cleaned: TranscriptSegment[] = [];

  for (const rawSegment of segments) {
    if (!isValidTranscriptSegment(rawSegment)) {
      return {
        ok: false,
        message: 'Supplied TranscriptSegment violates required field or timing invariants.',
      };
    }
    if (rawSegment.workspaceId !== transcript.workspaceId) {
      return {
        ok: false,
        message: `TranscriptSegment "${rawSegment.id}" workspace "${rawSegment.workspaceId}" does not match Transcript workspace "${transcript.workspaceId}".`,
      };
    }
    if (rawSegment.transcriptId !== transcript.id) {
      return {
        ok: false,
        message: `TranscriptSegment "${rawSegment.id}" transcriptId "${rawSegment.transcriptId}" does not match Transcript "${transcript.id}".`,
      };
    }
    if (seenIds.has(rawSegment.id)) {
      return {
        ok: false,
        message: `Duplicate TranscriptSegment id "${rawSegment.id}" in transcript "${transcript.id}".`,
      };
    }
    seenIds.add(rawSegment.id);
    cleaned.push(toCleanTranscriptSegment(rawSegment));
  }

  cleaned.sort((a, b) => a.segmentIndex - b.segmentIndex);

  for (let index = 0; index < cleaned.length; index += 1) {
    if (cleaned[index].segmentIndex !== index) {
      return {
        ok: false,
        message: `Transcript "${transcript.id}" segments must have contiguous zero-based segmentIndex values (expected ${index}, got ${cleaned[index].segmentIndex}).`,
      };
    }
  }

  return {ok: true, cleaned};
}

export function sortTranscriptsByVersion(
  records: readonly Transcript[],
): Transcript[] {
  return [...records].sort((a, b) => {
    if (a.versionNumber !== b.versionNumber) {
      return a.versionNumber - b.versionNumber;
    }
    const timeDiff = Date.parse(a.createdAtIso) - Date.parse(b.createdAtIso);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    return a.id.localeCompare(b.id);
  });
}

export function sortTranscriptSegments(
  segments: readonly TranscriptSegment[],
): TranscriptSegment[] {
  return [...segments].sort((a, b) => {
    if (a.segmentIndex !== b.segmentIndex) {
      return a.segmentIndex - b.segmentIndex;
    }
    return a.id.localeCompare(b.id);
  });
}

export function parseV1ToV2MigrationBaseline(
  metaRecord: unknown,
): V1ToV2MigrationBaseline | null {
  if (metaRecord === undefined || metaRecord === null) {
    return null;
  }
  if (!isPlainRecord(metaRecord) || !isPlainRecord(metaRecord.value)) {
    throw new Error('Stored migration:v1-to-v2-baseline record is malformed.');
  }

  const value = metaRecord.value;
  if (!Array.isArray(value.occurrenceIds)) {
    throw new Error(
      'Stored migration:v1-to-v2-baseline.value.occurrenceIds must be an array.',
    );
  }

  const occurrenceIds = new Set<string>();
  for (const rawId of value.occurrenceIds) {
    if (!isNonEmptyString(rawId)) {
      throw new Error(
        'Stored migration:v1-to-v2-baseline.value.occurrenceIds contains an invalid ID.',
      );
    }
    occurrenceIds.add(rawId);
  }

  const clearedDeckMediaLinks: ClearedDeckMediaLinkRecord[] = [];
  if (value.clearedDeckMediaLinks !== undefined) {
    if (!Array.isArray(value.clearedDeckMediaLinks)) {
      throw new Error(
        'Stored migration:v1-to-v2-baseline.value.clearedDeckMediaLinks must be an array.',
      );
    }
    for (const item of value.clearedDeckMediaLinks) {
      if (
        !isPlainRecord(item) ||
        !isNonEmptyString(item.deckId) ||
        !isNonEmptyString(item.workspaceId) ||
        !isNonEmptyString(item.previousMediaSourceId)
      ) {
        throw new Error(
          'Stored migration:v1-to-v2-baseline.value.clearedDeckMediaLinks contains a malformed entry.',
        );
      }
      clearedDeckMediaLinks.push({
        deckId: item.deckId,
        workspaceId: item.workspaceId,
        previousMediaSourceId: item.previousMediaSourceId,
      });
    }
  }

  return {
    occurrenceIds,
    clearedDeckMediaLinks,
  };
}
