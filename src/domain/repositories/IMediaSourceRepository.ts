import type {MediaSource, MediaSourceKind} from '../entities/MediaSource';

export interface IMediaSourceRepository {
  listByWorkspace(workspaceId: string): Promise<readonly MediaSource[]>;
  listActiveByWorkspace(workspaceId: string): Promise<readonly MediaSource[]>;
  listByWorkspaceAndKind(
    workspaceId: string,
    kind: MediaSourceKind,
  ): Promise<readonly MediaSource[]>;
  findById(id: string): Promise<MediaSource | null>;
  findByWorkspaceAndId(
    workspaceId: string,
    mediaSourceId: string,
  ): Promise<MediaSource | null>;
  findByWorkspaceAndSourceUrl(
    workspaceId: string,
    normalizedSourceUrl: string,
  ): Promise<MediaSource | null>;
  saveMediaSource(mediaSource: MediaSource): Promise<MediaSource>;
  archiveMediaSource(
    workspaceId: string,
    mediaSourceId: string,
    archivedAtIso: string,
  ): Promise<MediaSource | null>;
}
