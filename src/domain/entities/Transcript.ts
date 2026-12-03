export type TranscriptFormat = 'plain' | 'txt' | 'srt' | 'vtt';

export interface Transcript {
  readonly id: string;
  readonly workspaceId: string;
  readonly mediaSourceId: string;
  readonly language: 'en';
  readonly format: TranscriptFormat;
  readonly contentHash: string;
  readonly createdAtIso: string;
}

export interface TranscriptSegment {
  readonly id: string;
  readonly transcriptId: string;
  readonly segmentIndex: number;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly text: string;
}
