import type {
  ITranscriptSegmentRepository,
  TranscriptSegment,
} from '../../domain';
import {type IndexedDbUnitOfWork, StorageError} from '../database';
import {
  isValidTranscript,
  isValidTranscriptSegment,
  sortTranscriptSegments,
  toCleanTranscript,
  toCleanTranscriptSegment,
  validateTranscriptSegmentCollection,
} from './mediaRecordValidators';
import {isNonEmptyString} from './workspaceRecordValidators';

/**
 * IndexedDB implementation of ITranscriptSegmentRepository backed by Schema v2
 * `transcriptSegments` store. Segments are strictly immutable once created.
 */
export class IndexedDbTranscriptSegmentRepository
  implements ITranscriptSegmentRepository
{
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async listByTranscript(
    workspaceId: string,
    transcriptId: string,
  ): Promise<readonly TranscriptSegment[]> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(transcriptId)) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['transcriptSegments'],
      'readonly',
      async (ctx) => {
        const rawRecords = await ctx.getAllByIndex<unknown>(
          'transcriptSegments',
          'by_transcript_id',
          transcriptId,
        );

        const matched: TranscriptSegment[] = [];
        for (const raw of rawRecords) {
          if (!isValidTranscriptSegment(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listSegmentsByTranscript',
              `Stored TranscriptSegment record for transcript "${transcriptId}" is malformed.`,
            );
          }
          if (raw.workspaceId === workspaceId) {
            matched.push(toCleanTranscriptSegment(raw));
          }
        }

        return sortTranscriptSegments(matched);
      },
    );
  }

  public async findById(id: string): Promise<TranscriptSegment | null> {
    if (!isNonEmptyString(id)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['transcriptSegments'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('transcriptSegments', id);
        if (record === undefined) {
          return null;
        }
        if (!isValidTranscriptSegment(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findTranscriptSegmentById',
            `Stored TranscriptSegment record "${id}" is malformed.`,
          );
        }
        return toCleanTranscriptSegment(record);
      },
    );
  }

  public async findByWorkspaceAndId(
    workspaceId: string,
    segmentId: string,
  ): Promise<TranscriptSegment | null> {
    if (!isNonEmptyString(workspaceId) || !isNonEmptyString(segmentId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['transcriptSegments'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('transcriptSegments', segmentId);
        if (record === undefined) {
          return null;
        }
        if (!isValidTranscriptSegment(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findTranscriptSegmentByWorkspaceAndId',
            `Stored TranscriptSegment record "${segmentId}" is malformed.`,
          );
        }
        if (record.workspaceId !== workspaceId) {
          return null;
        }
        return toCleanTranscriptSegment(record);
      },
    );
  }

  public async listByTimeRange(
    workspaceId: string,
    transcriptId: string,
    startMs: number,
    endMs: number,
  ): Promise<readonly TranscriptSegment[]> {
    if (
      !isNonEmptyString(workspaceId) ||
      !isNonEmptyString(transcriptId) ||
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      startMs < 0 ||
      endMs < startMs
    ) {
      return [];
    }

    return this.unitOfWork.executeWithContext(
      ['transcriptSegments'],
      'readonly',
      async (ctx) => {
        const rawRecords =
          typeof IDBKeyRange !== 'undefined'
            ? await ctx.getAllByIndex<unknown>(
                'transcriptSegments',
                'by_transcript_start_ms',
                IDBKeyRange.bound([transcriptId, 0], [transcriptId, endMs]),
              )
            : await ctx.getAllByIndex<unknown>(
                'transcriptSegments',
                'by_transcript_id',
                transcriptId,
              );

        const matched: TranscriptSegment[] = [];
        for (const raw of rawRecords) {
          if (!isValidTranscriptSegment(raw)) {
            throw new StorageError(
              'CORRUPT_RECORD',
              'listSegmentsByTimeRange',
              `Stored TranscriptSegment record for transcript "${transcriptId}" is malformed.`,
            );
          }
          if (raw.workspaceId !== workspaceId || raw.startMs === null) {
            continue;
          }
          const overlapsRange =
            raw.startMs < endMs &&
            (raw.endMs === null || raw.endMs > startMs);
          if (overlapsRange) {
            matched.push(toCleanTranscriptSegment(raw));
          }
        }

        return sortTranscriptSegments(matched);
      },
    );
  }

  public async createSegmentsForTranscript(
    transcriptId: string,
    segments: readonly TranscriptSegment[],
  ): Promise<readonly TranscriptSegment[]> {
    if (!isNonEmptyString(transcriptId) || segments.length === 0) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'createSegmentsForTranscript',
        'transcriptId must be non-empty and at least one TranscriptSegment is required.',
      );
    }

    return this.unitOfWork.executeWithContext(
      ['transcriptSegments', 'transcripts'],
      'readwrite',
      async (ctx) => {
        const [transcriptRaw, existingSegments] = await Promise.all([
          ctx.get<unknown>('transcripts', transcriptId),
          ctx.getAllByIndex<unknown>(
            'transcriptSegments',
            'by_transcript_id',
            transcriptId,
          ),
        ]);

        if (transcriptRaw === undefined || !isValidTranscript(transcriptRaw)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createSegmentsForTranscript',
            `Referenced Transcript "${transcriptId}" does not exist or is malformed.`,
          );
        }

        if (existingSegments.length > 0) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createSegmentsForTranscript',
            `Segments already exist for immutable Transcript "${transcriptId}".`,
          );
        }

        const cleanedTranscript = toCleanTranscript(transcriptRaw);
        const validation = validateTranscriptSegmentCollection(
          cleanedTranscript,
          segments,
        );
        if (!validation.ok) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'createSegmentsForTranscript',
            validation.message,
          );
        }

        await Promise.all(
          validation.cleaned.map((segment) =>
            ctx.add('transcriptSegments', segment),
          ),
        );

        return validation.cleaned;
      },
    );
  }
}
