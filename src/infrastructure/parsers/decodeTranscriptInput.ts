import {
  MAX_TRANSCRIPT_INPUT_BYTES,
  MAX_TRANSCRIPT_INPUT_CHARS,
  TranscriptParseError,
  type TranscriptParserInput,
  type TranscriptParseWarning,
} from '../../application/services/ITranscriptParserService';

export interface DecodedTranscriptInput {
  readonly normalizedText: string;
  readonly warnings: readonly TranscriptParseWarning[];
}

type DetectedByteEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

interface BomInspectionResult {
  readonly encoding: DetectedByteEncoding;
  readonly payload: Uint8Array;
  readonly bomStripped: boolean;
}

function inspectAndStripBom(bytes: Uint8Array): BomInspectionResult {
  // Check 4-byte UTF-32 BOMs before 2-byte UTF-16 LE BOM (`FF FE`) to prevent misdetection.
  if (bytes.byteLength >= 4) {
    if (
      bytes[0] === 0x00 &&
      bytes[1] === 0x00 &&
      bytes[2] === 0xfe &&
      bytes[3] === 0xff
    ) {
      throw new TranscriptParseError(
        'UNSUPPORTED_TEXT_ENCODING',
        'UTF-32 BE BOM encoding is not supported.',
        'کدگذاری UTF-32 BE پشتیبانی نمی‌شود. لطفاً فایل را با کدگذاری UTF-8 یا UTF-16 ذخیره کنید.',
      );
    }
    if (
      bytes[0] === 0xff &&
      bytes[1] === 0xfe &&
      bytes[2] === 0x00 &&
      bytes[3] === 0x00
    ) {
      throw new TranscriptParseError(
        'UNSUPPORTED_TEXT_ENCODING',
        'UTF-32 LE BOM encoding is not supported.',
        'کدگذاری UTF-32 LE پشتیبانی نمی‌شود. لطفاً فایل را با کدگذاری UTF-8 یا UTF-16 ذخیره کنید.',
      );
    }
  }

  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return {
      encoding: 'utf-8',
      payload: bytes.subarray(3),
      bomStripped: true,
    };
  }

  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      encoding: 'utf-16le',
      payload: bytes.subarray(2),
      bomStripped: true,
    };
  }

  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      encoding: 'utf-16be',
      payload: bytes.subarray(2),
      bomStripped: true,
    };
  }

  return {
    encoding: 'utf-8',
    payload: bytes,
    bomStripped: false,
  };
}

function decodeBytesStrict(
  encoding: DetectedByteEncoding,
  payload: Uint8Array,
): string {
  if (
    (encoding === 'utf-16le' || encoding === 'utf-16be') &&
    payload.byteLength % 2 !== 0
  ) {
    throw new TranscriptParseError(
      'INVALID_TEXT_ENCODING',
      `${encoding.toUpperCase()} byte stream has an odd byte length (${payload.byteLength}).`,
      'طول بایت‌های فایل UTF-16 معتبر نیست و متن دچار نقص است.',
    );
  }

  try {
    if (encoding === 'utf-16be') {
      try {
        const beDecoder = new TextDecoder('utf-16be', {
          fatal: true,
          ignoreBOM: true,
        });
        return beDecoder.decode(payload);
      } catch (error) {
        // Fallback only when a runtime lacks built-in `utf-16be` decoder support.
        if (error instanceof RangeError) {
          const swapped = new Uint8Array(payload.byteLength);
          for (let i = 0; i < payload.byteLength; i += 2) {
            swapped[i] = payload[i + 1];
            swapped[i + 1] = payload[i];
          }
          const leDecoder = new TextDecoder('utf-16le', {
            fatal: true,
            ignoreBOM: true,
          });
          return leDecoder.decode(swapped);
        }
        throw error;
      }
    }

    const decoder = new TextDecoder(encoding, {
      fatal: true,
      ignoreBOM: true,
    });
    return decoder.decode(payload);
  } catch (error) {
    if (error instanceof TranscriptParseError) {
      throw error;
    }
    throw new TranscriptParseError(
      'INVALID_TEXT_ENCODING',
      `Failed to decode transcript bytes as strict ${encoding.toUpperCase()}.`,
      'فایل دارای کاراکترها یا کدگذاری متنی نامعتبر است و با UTF-8/UTF-16 قابل خواندن نیست.',
      {cause: error},
    );
  }
}

/**
 * Single authoritative BOM & encoding hygiene decoder for transcript inputs.
 * Performs no Unicode NFC/NFD normalization and emits BOM_STRIPPED at most once.
 */
export function decodeTranscriptInput(
  input: TranscriptParserInput,
): DecodedTranscriptInput {
  const warnings: TranscriptParseWarning[] = [];
  let rawText: string;

  if (input.kind === 'bytes') {
    const {bytes} = input;
    if (bytes.byteLength > MAX_TRANSCRIPT_INPUT_BYTES) {
      throw new TranscriptParseError(
        'INPUT_TOO_LARGE',
        `Transcript input exceeds maximum raw size of ${MAX_TRANSCRIPT_INPUT_BYTES} bytes (got ${bytes.byteLength}).`,
        'حجم فایل یا متن ورودی بیش از سقف مجاز ۲ مگابایت است.',
      );
    }
    if (bytes.byteLength === 0) {
      throw new TranscriptParseError(
        'EMPTY_TRANSCRIPT',
        'Transcript byte input is empty.',
        'فایل رونوشت خالی است.',
      );
    }

    const bom = inspectAndStripBom(bytes);
    if (bom.bomStripped) {
      warnings.push({
        code: 'BOM_STRIPPED',
        lineNumber: 1,
        cueOrdinal: null,
        message: `Removed leading ${bom.encoding.toUpperCase()} byte order mark (BOM).`,
      });
    }
    if (bom.encoding === 'utf-16le' || bom.encoding === 'utf-16be') {
      warnings.push({
        code: 'UTF16_DECODED',
        lineNumber: 1,
        cueOrdinal: null,
        message: `Decoded ${bom.encoding.toUpperCase()} input into plain text.`,
      });
    }

    rawText = decodeBytesStrict(bom.encoding, bom.payload);
    if (rawText.charCodeAt(0) === 0xfeff) {
      // Strip a single redundant leading BOM code point without emitting duplicate warnings.
      rawText = rawText.slice(1);
      if (!bom.bomStripped) {
        warnings.push({
          code: 'BOM_STRIPPED',
          lineNumber: 1,
          cueOrdinal: null,
          message: 'Removed leading byte order mark (U+FEFF).',
        });
      }
    }
  } else {
    if (input.text.length > MAX_TRANSCRIPT_INPUT_CHARS) {
      throw new TranscriptParseError(
        'INPUT_TOO_LARGE',
        `Transcript text exceeds maximum length of ${MAX_TRANSCRIPT_INPUT_CHARS} UTF-16 code units.`,
        'طول متن رونوشت بیش از سقف مجاز ۱٫۵ میلیون کاراکتر است.',
      );
    }
    rawText = input.text;
    if (rawText.charCodeAt(0) === 0xfeff) {
      rawText = rawText.slice(1);
      warnings.push({
        code: 'BOM_STRIPPED',
        lineNumber: 1,
        cueOrdinal: null,
        message: 'Removed leading byte order mark (U+FEFF).',
      });
    }
  }

  if (rawText.includes('\u0000')) {
    throw new TranscriptParseError(
      'BINARY_INPUT_DETECTED',
      'Transcript contains NUL (U+0000) bytes and appears to be binary data.',
      'ورودی حاوی بایت‌های باینری نامعتبر (NUL) است و متن خالص نیست.',
    );
  }

  const normalizedText = rawText.replace(/\r\n?/g, '\n');

  if (normalizedText.length > MAX_TRANSCRIPT_INPUT_CHARS) {
    throw new TranscriptParseError(
      'INPUT_TOO_LARGE',
      `Decoded transcript exceeds maximum length of ${MAX_TRANSCRIPT_INPUT_CHARS} UTF-16 code units (got ${normalizedText.length}).`,
      'طول متن رونوشت بیش از سقف مجاز ۱٫۵ میلیون کاراکتر است.',
    );
  }

  if (normalizedText.trim().length === 0) {
    throw new TranscriptParseError(
      'EMPTY_TRANSCRIPT',
      'Transcript contains no non-whitespace characters.',
      'متن رونوشت خالی است.',
    );
  }

  return {
    normalizedText,
    warnings,
  };
}
