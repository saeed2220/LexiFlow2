import {
  TRANSCRIPT_CONTENT_HASH_ALGORITHM,
  TranscriptContentHashError,
  type ITranscriptContentHashService,
  type TranscriptHashSegmentInput,
} from '../../application/services/ITranscriptContentHashService';

export interface WebCryptoTranscriptContentHashServiceOptions {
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

function toLowerHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function hasWhitespaceOrControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || /\s/.test(value[i])) {
      return true;
    }
  }
  return false;
}

function normalizeAndValidateLanguageTag(language: string | undefined): string {
  if (language === undefined) {
    return 'und';
  }
  if (typeof language !== 'string') {
    throw new TranscriptContentHashError(
      'INVALID_HASH_INPUT',
      'Transcript language tag must be a string when provided.',
      'کد زبان رونوشت باید یک رشته معتبر باشد.',
    );
  }

  const trimmed = language.trim();
  if (trimmed.length === 0 || hasWhitespaceOrControlChar(trimmed)) {
    throw new TranscriptContentHashError(
      'INVALID_HASH_INPUT',
      `Invalid transcript language tag "${language}".`,
      'کد زبان رونوشت معتبر نیست.',
    );
  }

  try {
    const canonical = Intl.getCanonicalLocales(trimmed);
    if (canonical.length === 0 || canonical[0].trim().length === 0) {
      throw new TranscriptContentHashError(
        'INVALID_HASH_INPUT',
        `Invalid transcript language tag "${language}".`,
        'کد زبان رونوشت معتبر نیست.',
      );
    }
    return canonical[0].toLowerCase();
  } catch (error) {
    if (error instanceof TranscriptContentHashError) {
      throw error;
    }
    throw new TranscriptContentHashError(
      'INVALID_HASH_INPUT',
      `Malformed transcript language tag "${language}".`,
      'قالب کد زبان رونوشت معتبر نیست.',
      error,
    );
  }
}

function validateHashSegments(
  segments: readonly TranscriptHashSegmentInput[],
): void {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TranscriptContentHashError(
      'INVALID_HASH_INPUT',
      'Transcript hashing requires at least one segment.',
      'برای محاسبه هش رونوشت حداقل یک بخش متنی لازم است.',
    );
  }

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (typeof seg !== 'object' || seg === null) {
      throw new TranscriptContentHashError(
        'INVALID_HASH_INPUT',
        `Segment at index ${i} is missing or not an object.`,
        'ساختار یکی از بخش‌های رونوشت معتبر نیست.',
      );
    }

    if (typeof seg.text !== 'string' || seg.text.trim().length === 0) {
      throw new TranscriptContentHashError(
        'INVALID_HASH_INPUT',
        `Segment at index ${i} must contain non-whitespace text.`,
        'متن بخش‌های رونوشت نمی‌تواند خالی باشد.',
      );
    }

    if (seg.text.includes('\r')) {
      throw new TranscriptContentHashError(
        'INVALID_HASH_INPUT',
        `Segment at index ${i} contains unnormalized CR line endings.`,
        'متن رونوشت دارای کاراکتر پایان خط استانداردنشده (CR) است.',
      );
    }

    if (seg.speaker !== null) {
      if (
        typeof seg.speaker !== 'string' ||
        seg.speaker.trim().length === 0 ||
        seg.speaker.includes('\r')
      ) {
        throw new TranscriptContentHashError(
          'INVALID_HASH_INPUT',
          `Segment at index ${i} has an invalid speaker value.`,
          'مقدار نام گوینده در رونوشت معتبر نیست.',
        );
      }
    }

    if (seg.startMs === null && seg.endMs === null) {
      continue;
    }

    if (
      typeof seg.startMs !== 'number' ||
      !Number.isSafeInteger(seg.startMs) ||
      seg.startMs < 0 ||
      typeof seg.endMs !== 'number' ||
      !Number.isSafeInteger(seg.endMs) ||
      seg.endMs <= seg.startMs
    ) {
      throw new TranscriptContentHashError(
        'INVALID_HASH_INPUT',
        `Segment at index ${i} has invalid timing bounds (${String(seg.startMs)}..${String(seg.endMs)}).`,
        'بازه زمانی یکی از بخش‌های رونوشت معتبر نیست.',
      );
    }
  }
}

/**
 * WebCrypto implementation of ITranscriptContentHashService (`transcript-sha256-v1`).
 * Never uses custom JS SHA-256 fallbacks or mutates segment text (e.g. NFC/NFD).
 */
export class WebCryptoTranscriptContentHashService
  implements ITranscriptContentHashService
{
  private readonly subtleCrypto: SubtleCrypto | null;
  private readonly textEncoder = new TextEncoder();

  public constructor(
    options: WebCryptoTranscriptContentHashServiceOptions = {},
  ) {
    this.subtleCrypto =
      options.subtleCrypto !== undefined
        ? options.subtleCrypto
        : resolveDefaultSubtleCrypto();
  }

  public async computeHash(
    language: string | undefined,
    segments: readonly TranscriptHashSegmentInput[],
  ): Promise<string> {
    const normalizedLanguage = normalizeAndValidateLanguageTag(language);
    validateHashSegments(segments);

    if (
      this.subtleCrypto === null ||
      typeof this.subtleCrypto.digest !== 'function'
    ) {
      throw new TranscriptContentHashError(
        'CRYPTO_UNAVAILABLE',
        'Web Crypto SubtleCrypto SHA-256 digest API is unavailable.',
        'امکان محاسبه هش امن متن (Web Crypto SHA-256) در این مرورگر در دسترس نیست.',
      );
    }

    const canonicalPayload = {
      v: TRANSCRIPT_CONTENT_HASH_ALGORITHM,
      language: normalizedLanguage,
      segments: segments.map((seg) => ({
        startMs: seg.startMs,
        endMs: seg.endMs,
        speaker: seg.speaker,
        text: seg.text,
      })),
    };

    const utf8Bytes = this.textEncoder.encode(JSON.stringify(canonicalPayload));

    try {
      const digestBuffer = await this.subtleCrypto.digest('SHA-256', utf8Bytes);
      return `${TRANSCRIPT_CONTENT_HASH_ALGORITHM}:${toLowerHex(digestBuffer)}`;
    } catch (error) {
      throw new TranscriptContentHashError(
        'CRYPTO_UNAVAILABLE',
        'Web Crypto SHA-256 digest computation failed.',
        'خطا در محاسبه هش SHA-256 متن رونوشت رخ داد.',
        error,
      );
    }
  }
}
