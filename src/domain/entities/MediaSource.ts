export type MediaSourceKind =
  | 'online-url'
  | 'local-media'
  | 'pasted-transcript';

export interface MediaSource {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly kind: MediaSourceKind;
  readonly sourceUrl: string | null;
  readonly localFileName: string | null;
  readonly createdAtIso: string;
}
