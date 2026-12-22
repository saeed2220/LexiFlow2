import type {
  Transcript,
  TranscriptLanguage,
  TranscriptSegment,
} from '../entities/Transcript';

export interface CreatedTranscriptVersion {
  readonly transcript: Transcript;
  readonly segments: readonly TranscriptSegment[];
}

export interface ITranscriptRepository {
  listByMediaSource(
    workspaceId: string,
    mediaSourceId: string,
    language?: TranscriptLanguage,
  ): Promise<readonly Transcript[]>;
  findById(id: string): Promise<Transcript | null>;
  findByWorkspaceAndId(
    workspaceId: string,
    transcriptId: string,
  ): Promise<Transcript | null>;
  findActiveByMediaSource(
    workspaceId: string,
    mediaSourceId: string,
    language?: TranscriptLanguage,
  ): Promise<Transcript | null>;
  findByContentHash(
    workspaceId: string,
    mediaSourceId: string,
    language: TranscriptLanguage,
    contentHash: string,
  ): Promise<Transcript | null>;
  createTranscriptVersion(
    transcript: Transcript,
    segments: readonly TranscriptSegment[],
  ): Promise<CreatedTranscriptVersion>;
  activateTranscript(
    workspaceId: string,
    transcriptId: string,
    activatedAtIso: string,
  ): Promise<Transcript>;
  archiveTranscript(
    workspaceId: string,
    transcriptId: string,
    archivedAtIso: string,
  ): Promise<Transcript | null>;
}
