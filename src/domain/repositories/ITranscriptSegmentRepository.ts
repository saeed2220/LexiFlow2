import type {TranscriptSegment} from '../entities/Transcript';

export interface ITranscriptSegmentRepository {
  listByTranscript(
    workspaceId: string,
    transcriptId: string,
  ): Promise<readonly TranscriptSegment[]>;
  findById(id: string): Promise<TranscriptSegment | null>;
  findByWorkspaceAndId(
    workspaceId: string,
    segmentId: string,
  ): Promise<TranscriptSegment | null>;
  listByTimeRange(
    workspaceId: string,
    transcriptId: string,
    startMs: number,
    endMs: number,
  ): Promise<readonly TranscriptSegment[]>;
  createSegmentsForTranscript(
    transcriptId: string,
    segments: readonly TranscriptSegment[],
  ): Promise<readonly TranscriptSegment[]>;
}
