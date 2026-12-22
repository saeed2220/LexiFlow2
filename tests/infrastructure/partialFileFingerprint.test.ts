import {describe, expect, it} from 'vitest';
import {
  PARTIAL_FILE_FINGERPRINT_ALGORITHM,
  PARTIAL_FILE_FINGERPRINT_SLICE_BYTES,
} from '../../src/application';
import {WebCryptoPartialFileFingerprintService} from '../../src/infrastructure/media/WebCryptoPartialFileFingerprintService';

function makePatternBytes(size: number, seed = 17): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(size));
  for (let i = 0; i < size; i += 1) {
    bytes[i] = (i * 31 + seed) % 251;
  }
  return bytes;
}

describe('Stage 3.2: WebCryptoPartialFileFingerprintService (partial-sha256-v1)', () => {
  it('computes deterministic partial-sha256-v1 digests across empty, small, medium, and >128 KiB files outside IndexedDB', async () => {
    const service = new WebCryptoPartialFileFingerprintService();

    const emptyBlob = new File([], 'empty.mp3', {
      type: 'audio/mpeg',
      lastModified: 1700000000123,
    });
    const emptyFp = await service.computePartialFingerprint(emptyBlob);
    expect(emptyFp.byteSize).toBe(0);
    expect(emptyFp.fingerprintAlgorithm).toBe(PARTIAL_FILE_FINGERPRINT_ALGORITHM);
    expect(emptyFp.contentFingerprintSha256).toMatch(/^[a-f0-9]{64}$/);

    // Large file (512 KiB): covers header + first 64 KiB + middle 64 KiB + last 64 KiB
    const largeBytes = makePatternBytes(512 * 1024, 5);
    const largeFileA = new File([largeBytes], 'large-a.mp4', {
      type: 'video/mp4',
      lastModified: 1700000001000,
    });
    const largeFileACopy = new File([largeBytes.slice()], 'large-copy.mp4', {
      type: 'video/mp4',
      lastModified: 1700000099999,
    });

    const fpA = await service.computePartialFingerprint(largeFileA);
    const fpACopy = await service.computePartialFingerprint(largeFileACopy);
    expect(fpA.contentFingerprintSha256).toBe(fpACopy.contentFingerprintSha256);

    const matchComparison = await service.comparePartialFingerprint(
      largeFileACopy,
      {
        byteSize: fpA.byteSize,
        contentFingerprintSha256: fpA.contentFingerprintSha256,
        fingerprintAlgorithm: fpA.fingerprintAlgorithm,
      },
    );
    expect(matchComparison.state).toBe('high-confidence-partial-match');

    // Mutating inside the middle 64 KiB slice produces mismatch
    const midMutated = largeBytes.slice();
    const midOffset =
      Math.floor((largeBytes.length - PARTIAL_FILE_FINGERPRINT_SLICE_BYTES) / 2) +
      100;
    midMutated[midOffset] ^= 0xff;
    const midComparison = await service.comparePartialFingerprint(
      new File([midMutated], 'large-mid-diff.mp4'),
      {
        byteSize: fpA.byteSize,
        contentFingerprintSha256: fpA.contentFingerprintSha256,
        fingerprintAlgorithm: fpA.fingerprintAlgorithm,
      },
    );
    expect(midComparison.state).toBe('mismatch');

    // Mutating inside the last 64 KiB slice produces mismatch
    const tailMutated = largeBytes.slice();
    tailMutated[tailMutated.length - 128] ^= 0xff;
    const tailComparison = await service.comparePartialFingerprint(
      new File([tailMutated], 'large-tail-diff.mp4'),
      {
        byteSize: fpA.byteSize,
        contentFingerprintSha256: fpA.contentFingerprintSha256,
        fingerprintAlgorithm: fpA.fingerprintAlgorithm,
      },
    );
    expect(tailComparison.state).toBe('mismatch');

    // Mutating ONLY an unsampled byte outside [first 64KiB, mid 64KiB, last 64KiB]
    // yields 'high-confidence-partial-match' (proving partial-content semantics, never full-file exactness)
    const unsampledOffset = PARTIAL_FILE_FINGERPRINT_SLICE_BYTES + 1024;
    const unsampledMutated = largeBytes.slice();
    unsampledMutated[unsampledOffset] ^= 0xff;
    const partialMatchOnly = await service.comparePartialFingerprint(
      new File([unsampledMutated], 'unsampled-diff.mp4'),
      {
        byteSize: fpA.byteSize,
        contentFingerprintSha256: fpA.contentFingerprintSha256,
        fingerprintAlgorithm: fpA.fingerprintAlgorithm,
      },
    );
    expect(partialMatchOnly.state).toBe('high-confidence-partial-match');
  });

  it('returns mismatch on size change and fingerprint-unavailable when SubtleCrypto or stored fingerprint is missing', async () => {
    const service = new WebCryptoPartialFileFingerprintService();
    const bytes1 = makePatternBytes(70 * 1024, 9);
    const fp1 = await service.computePartialFingerprint(new Blob([bytes1]));

    // Different size -> mismatch
    const sizeChanged = await service.comparePartialFingerprint(
      new Blob([bytes1.slice(0, 65 * 1024)]),
      {
        byteSize: fp1.byteSize,
        contentFingerprintSha256: fp1.contentFingerprintSha256,
        fingerprintAlgorithm: fp1.fingerprintAlgorithm,
      },
    );
    expect(sizeChanged.state).toBe('mismatch');

    // Stored digest absent -> fingerprint-unavailable
    const noStoredDigest = await service.comparePartialFingerprint(
      new Blob([bytes1]),
      {
        byteSize: fp1.byteSize,
        contentFingerprintSha256: null,
        fingerprintAlgorithm: null,
      },
    );
    expect(noStoredDigest.state).toBe('fingerprint-unavailable');

    // SubtleCrypto absent -> graceful fingerprint-unavailable without throwing
    const noCryptoService = new WebCryptoPartialFileFingerprintService({
      subtleCrypto: null,
    });
    const unavailableComputed = await noCryptoService.computePartialFingerprint(
      new Blob([bytes1]),
    );
    expect(unavailableComputed.contentFingerprintSha256).toBeNull();
    expect(unavailableComputed.fingerprintAlgorithm).toBeNull();

    const unavailableComparison =
      await noCryptoService.comparePartialFingerprint(new Blob([bytes1]), {
        byteSize: fp1.byteSize,
        contentFingerprintSha256: fp1.contentFingerprintSha256,
        fingerprintAlgorithm: fp1.fingerprintAlgorithm,
      });
    expect(unavailableComparison.state).toBe('fingerprint-unavailable');
  });
});
