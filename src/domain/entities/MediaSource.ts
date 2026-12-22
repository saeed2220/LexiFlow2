import type {ArchiveMetadata} from '../value-objects/FsrsCardState';

export type MediaSourceKind =
  | 'online-url'
  | 'local-media'
  | 'pasted-transcript';

export type OnlineMediaEmbedSupport = 'embedded-player' | 'external-link-only';

export type LocalFileFingerprintState =
  | 'high-confidence-partial-match'
  | 'mismatch'
  | 'fingerprint-unavailable';

export interface MediaSourceOnlineMetadata {
  readonly providerName: string;
  readonly externalMediaId: string | null;
  readonly embedUrl: string | null;
  readonly embedSupport: OnlineMediaEmbedSupport;
}

export interface MediaSourceLocalMetadata {
  readonly mimeType: string | null;
  readonly byteSize: number;
  readonly lastModifiedMs: number | null;
  readonly durationMs: number | null;
  readonly contentFingerprintSha256: string | null;
  readonly fingerprintAlgorithm: 'partial-sha256-v1' | null;
}

export interface MediaSource {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly kind: MediaSourceKind;
  /**
   * Sole authoritative normalized canonical URL when `kind === 'online-url'`.
   * Must be null for `local-media` and `pasted-transcript`.
   */
  readonly sourceUrl: string | null;
  readonly localFileName: string | null;
  readonly onlineMetadata: MediaSourceOnlineMetadata | null;
  readonly localMetadata: MediaSourceLocalMetadata | null;
  readonly archive: ArchiveMetadata;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export function isMediaSourceActive(mediaSource: MediaSource): boolean {
  return !mediaSource.archive.isArchived;
}

/**
 * Validates and normalizes an external HTTP/HTTPS media URL strictly without
 * executing HTML or permitting `javascript:`, `data:`, `file:`, or `vbscript:` schemes.
 * Returns null if the input is not a safe HTTP/HTTPS URL.
 */
export function normalizeMediaSourceUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return null;
  }

  if (parsed.hostname.trim().length === 0) {
    return null;
  }

  // Strip embedded credentials if supplied
  parsed.username = '';
  parsed.password = '';
  return parsed.toString();
}
