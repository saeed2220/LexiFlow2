import type {
  LocalFileFingerprintState,
  MediaSourceLocalMetadata,
} from '../../domain';

export const PARTIAL_FILE_FINGERPRINT_ALGORITHM = 'partial-sha256-v1' as const;
export const PARTIAL_FILE_FINGERPRINT_SLICE_BYTES = 64 * 1024;

export interface LocalFileFingerprintTarget {
  readonly size: number;
  readonly type?: string;
  readonly lastModified?: number;
  slice(start?: number, end?: number): Blob;
}

export interface PartialFileFingerprint {
  readonly byteSize: number;
  readonly mimeType: string | null;
  readonly lastModifiedMs: number | null;
  readonly contentFingerprintSha256: string | null;
  readonly fingerprintAlgorithm: 'partial-sha256-v1' | null;
}

export interface LocalFileFingerprintComparisonResult {
  readonly state: LocalFileFingerprintState;
  readonly fileByteSize: number;
  readonly expectedByteSize: number;
  readonly computedFingerprintSha256: string | null;
  readonly expectedFingerprintSha256: string | null;
}

/**
 * Computes and verifies partial local-file fingerprints (`partial-sha256-v1`).
 * Implementations MUST run strictly outside IndexedDB transactions.
 */
export interface ILocalFileFingerprintService {
  computePartialFingerprint(
    file: LocalFileFingerprintTarget,
  ): Promise<PartialFileFingerprint>;
  comparePartialFingerprint(
    file: LocalFileFingerprintTarget,
    stored: Pick<
      MediaSourceLocalMetadata,
      'byteSize' | 'contentFingerprintSha256' | 'fingerprintAlgorithm'
    >,
  ): Promise<LocalFileFingerprintComparisonResult>;
}
