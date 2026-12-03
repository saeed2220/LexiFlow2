/**
 * Represents one contextual appearance of a VocabularyItem in a TranscriptSegment.
 * One VocabularyItem may have multiple VocabularyOccurrence records across transcripts.
 */
export interface VocabularyOccurrence {
  readonly id: string;
  readonly workspaceId: string;
  readonly vocabularyItemId: string;
  readonly transcriptId: string;
  readonly transcriptSegmentId: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly contextSnippetEn: string;
  readonly contextTranslationFa: string | null;
  readonly createdAtIso: string;
}
