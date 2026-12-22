export type StorageScope =
  | 'workspaces'
  | 'userProfiles'
  | 'appMeta'
  | 'lexicalForms'
  | 'vocabularyItems'
  | 'vocabularyOccurrences'
  | 'decks'
  | 'flashcards'
  | 'schedulingStates'
  | 'reviewLogs'
  | 'schedulingResetEvents'
  | 'mediaSources'
  | 'transcripts'
  | 'transcriptSegments';

export type TransactionMode = 'readonly' | 'readwrite';

/**
 * Storage-vendor-neutral transaction coordination contract in the Application layer.
 */
export interface IUnitOfWork {
  execute<T>(
    scopes: readonly StorageScope[],
    mode: TransactionMode,
    operation: () => Promise<T>,
  ): Promise<T>;
}
