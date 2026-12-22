import type {MediaSourceLocalMetadata} from '../../domain';
import {
  PARTIAL_FILE_FINGERPRINT_ALGORITHM,
  PARTIAL_FILE_FINGERPRINT_SLICE_BYTES,
  type ILocalFileFingerprintService,
  type LocalFileFingerprintComparisonResult,
  type LocalFileFingerprintTarget,
  type PartialFileFingerprint,
} from '../../application/services/ILocalFileFingerprintService';

async function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  if (typeof Response !== 'undefined') {
    return new Response(blob).arrayBuffer();
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (): void => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
          return;
        }
        reject(new Error('FileReader did not produce an ArrayBuffer.'));
      };
      reader.onerror = (): void => {
        reject(reader.error ?? new Error('FileReader failed.'));
      };
      reader.readAsArrayBuffer(blob);
    });
  }
  throw new Error('No Blob ArrayBuffer reader is available in this runtime.');
}

function encodeUint64LittleEndian(value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  const normalized = Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const low = normalized >>> 0;
  const high = Math.floor(normalized / 0x100000000) >>> 0;
  view.setUint32(0, low, true);
  view.setUint32(4, high, true);
  return bytes;
}

function toLowerHex(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export interface WebCryptoPartialFileFingerprintServiceOptions {
  readonly subtleCrypto?: SubtleCrypto | null;
}

function resolveDefaultSubtleCrypto(): SubtleCrypto | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      globalThis.crypto &&
      typeof globalThis.crypto.subtle?.digest === 'function'
    ) {
      return globalThis.crypto.subtle;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * WebCrypto-backed adapter computing `partial-sha256-v1`:
 * SHA-256 over:
 * 1) 8-byte little-endian file byteSize header
 * 2) first 64 KiB (when size > 0)
 * 3) middle 64 KiB (when size > 128 KiB)
 * 4) last 64 KiB (when size > 64 KiB)
 *
 * Strictly executes outside IndexedDB transactions and never claims full-file equality.
 */
export class WebCryptoPartialFileFingerprintService
  implements ILocalFileFingerprintService
{
  private readonly subtleCrypto: SubtleCrypto | null;

  public constructor(
    options: WebCryptoPartialFileFingerprintServiceOptions = {},
  ) {
    this.subtleCrypto =
      options.subtleCrypto !== undefined
        ? options.subtleCrypto
        : resolveDefaultSubtleCrypto();
  }

  public async computePartialFingerprint(
    file: LocalFileFingerprintTarget,
  ): Promise<PartialFileFingerprint> {
    const byteSize =
      typeof file.size === 'number' &&
      Number.isSafeInteger(file.size) &&
      file.size >= 0
        ? file.size
        : 0;
    const mimeType =
      typeof file.type === 'string' && file.type.trim().length > 0
        ? file.type.trim()
        : null;
    const lastModifiedMs =
      typeof file.lastModified === 'number' && Number.isFinite(file.lastModified)
        ? Math.trunc(file.lastModified)
        : null;

    if (
      this.subtleCrypto === null ||
      typeof this.subtleCrypto.digest !== 'function'
    ) {
      return {
        byteSize,
        mimeType,
        lastModifiedMs,
        contentFingerprintSha256: null,
        fingerprintAlgorithm: null,
      };
    }

    try {
      const sliceBytes = PARTIAL_FILE_FINGERPRINT_SLICE_BYTES;
      const chunks: Uint8Array[] = [encodeUint64LittleEndian(byteSize)];

      if (byteSize > 0) {
        const firstEnd = Math.min(byteSize, sliceBytes);
        const firstBuf = await readBlobArrayBuffer(file.slice(0, firstEnd));
        chunks.push(new Uint8Array(firstBuf));

        if (byteSize > sliceBytes * 2) {
          const midStart = Math.floor((byteSize - sliceBytes) / 2);
          const midBuf = await readBlobArrayBuffer(
            file.slice(midStart, midStart + sliceBytes),
          );
          chunks.push(new Uint8Array(midBuf));
        }

        if (byteSize > sliceBytes) {
          const lastStart = byteSize - sliceBytes;
          const lastBuf = await readBlobArrayBuffer(
            file.slice(lastStart, byteSize),
          );
          chunks.push(new Uint8Array(lastBuf));
        }
      }

      const totalLength = chunks.reduce((acc, item) => acc + item.byteLength, 0);
      const combined = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }

      const digestBuffer = await this.subtleCrypto.digest('SHA-256', combined);
      return {
        byteSize,
        mimeType,
        lastModifiedMs,
        contentFingerprintSha256: toLowerHex(digestBuffer),
        fingerprintAlgorithm: PARTIAL_FILE_FINGERPRINT_ALGORITHM,
      };
    } catch {
      return {
        byteSize,
        mimeType,
        lastModifiedMs,
        contentFingerprintSha256: null,
        fingerprintAlgorithm: null,
      };
    }
  }

  public async comparePartialFingerprint(
    file: LocalFileFingerprintTarget,
    stored: Pick<
      MediaSourceLocalMetadata,
      'byteSize' | 'contentFingerprintSha256' | 'fingerprintAlgorithm'
    >,
  ): Promise<LocalFileFingerprintComparisonResult> {
    const computed = await this.computePartialFingerprint(file);

    if (
      stored.fingerprintAlgorithm !== PARTIAL_FILE_FINGERPRINT_ALGORITHM ||
      stored.contentFingerprintSha256 === null ||
      stored.contentFingerprintSha256.trim().length === 0 ||
      computed.fingerprintAlgorithm !== PARTIAL_FILE_FINGERPRINT_ALGORITHM ||
      computed.contentFingerprintSha256 === null
    ) {
      return {
        state: 'fingerprint-unavailable',
        fileByteSize: computed.byteSize,
        expectedByteSize: stored.byteSize,
        computedFingerprintSha256: computed.contentFingerprintSha256,
        expectedFingerprintSha256: stored.contentFingerprintSha256,
      };
    }

    const isPartialMatch =
      computed.byteSize === stored.byteSize &&
      computed.contentFingerprintSha256 ===
        stored.contentFingerprintSha256.toLowerCase();

    return {
      state: isPartialMatch ? 'high-confidence-partial-match' : 'mismatch',
      fileByteSize: computed.byteSize,
      expectedByteSize: stored.byteSize,
      computedFingerprintSha256: computed.contentFingerprintSha256,
      expectedFingerprintSha256: stored.contentFingerprintSha256.toLowerCase(),
    };
  }
}
