import type {TranscriptFormat} from '../../domain';
import type {ITranscriptContentHashService} from '../../application/services/ITranscriptContentHashService';
import {
  TranscriptParseError,
  type ITranscriptParserService,
  type ParsedTranscriptSegmentDraft,
  type TranscriptParserInput,
  type TranscriptParseResult,
  type TranscriptParseWarning,
} from '../../application/services/ITranscriptParserService';
import {decodeTranscriptInput} from './decodeTranscriptInput';
import {parsePlainTextTranscript} from './PlainTextTranscriptParser';
import {parseSrtTranscript} from './SrtTranscriptParser';
import {parseVttTranscript} from './VttTranscriptParser';

const SUPPORTED_FORMATS: ReadonlySet<string> = new Set<TranscriptFormat>([
  'plain',
  'txt',
  'srt',
  'vtt',
]);

const VALID_VTT_HEADER_REGEX = /^WEBVTT(?:$|[ \t\n])/;
const MALFORMED_VTT_HEADER_LINE_REGEX = /^(?:WEBVTT\S+|webvtt(?:$|[ \t]))/;
const VTT_ARROW_TIMING_LINE_REGEX =
  /^(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}[ \t]+-->[ \t]+(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}(?:$|[ \t])/;
const STRICT_SRT_ARROW_TIMING_LINE_REGEX =
  /^\d{2,}:[0-5]\d:[0-5]\d,\d{3}[ \t]+-->[ \t]+\d{2,}:[0-5]\d:[0-5]\d,\d{3}(?:$|[ \t])/;

function getFirstNonEmptyBlockLines(normalizedText: string): string[] {
  const lines = normalizedText.split('\n');
  const block: string[] = [];
  for (const line of lines) {
    if (line.trim().length === 0) {
      if (block.length > 0) {
        break;
      }
      continue;
    }
    block.push(line);
  }
  return block;
}

function hasRecognizableSrtFirstBlock(normalizedText: string): boolean {
  const block = getFirstNonEmptyBlockLines(normalizedText);
  if (block.length === 0) {
    return false;
  }
  if (STRICT_SRT_ARROW_TIMING_LINE_REGEX.test(block[0].trim())) {
    return true;
  }
  if (
    block.length >= 2 &&
    /^\d+$/.test(block[0].trim()) &&
    STRICT_SRT_ARROW_TIMING_LINE_REGEX.test(block[1].trim())
  ) {
    return true;
  }
  return false;
}

function hasMalformedVttSignature(normalizedText: string): boolean {
  const firstNl = normalizedText.indexOf('\n');
  const firstLine =
    firstNl === -1 ? normalizedText : normalizedText.slice(0, firstNl);
  if (MALFORMED_VTT_HEADER_LINE_REGEX.test(firstLine)) {
    return true;
  }

  const block = getFirstNonEmptyBlockLines(normalizedText);
  if (block.length === 0) {
    return false;
  }
  if (VTT_ARROW_TIMING_LINE_REGEX.test(block[0].trim())) {
    return true;
  }
  if (
    block.length >= 2 &&
    VTT_ARROW_TIMING_LINE_REGEX.test(block[1].trim())
  ) {
    return true;
  }
  return false;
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

function resolveParserLanguage(rawLanguage: string | undefined): string {
  if (rawLanguage === undefined) {
    return 'und';
  }
  if (typeof rawLanguage !== 'string') {
    throw new TranscriptParseError(
      'INVALID_LANGUAGE',
      'Transcript parser language must be a string when supplied.',
      'کد زبان رونوشت باید یک رشته معتبر باشد.',
    );
  }

  const trimmed = rawLanguage.trim();
  if (trimmed.length === 0 || hasWhitespaceOrControlChar(trimmed)) {
    throw new TranscriptParseError(
      'INVALID_LANGUAGE',
      `Invalid transcript language tag "${rawLanguage}".`,
      'کد زبان واردشده معتبر نیست.',
    );
  }

  try {
    const canonical = Intl.getCanonicalLocales(trimmed);
    if (canonical.length === 0 || canonical[0].trim().length === 0) {
      throw new TranscriptParseError(
        'INVALID_LANGUAGE',
        `Invalid transcript language tag "${rawLanguage}".`,
        'کد زبان واردشده معتبر نیست.',
      );
    }
    return canonical[0].toLowerCase();
  } catch (error) {
    if (error instanceof TranscriptParseError) {
      throw error;
    }
    throw new TranscriptParseError(
      'INVALID_LANGUAGE',
      `Malformed transcript language tag "${rawLanguage}".`,
      'قالب کد زبان رونوشت معتبر نیست.',
      {cause: error},
    );
  }
}

/**
 * Orchestrates transcript decoding, format-hint validation, format auto-detection,
 * segment parsing, and structured content-hash delegation (`ITranscriptContentHashService`).
 * Never wraps `TranscriptContentHashError` inside `TranscriptParseError`.
 */
export class CompositeTranscriptParserService
  implements ITranscriptParserService
{
  private readonly contentHashService: ITranscriptContentHashService;

  public constructor(contentHashService: ITranscriptContentHashService) {
    this.contentHashService = contentHashService;
  }

  public async parse(
    input: TranscriptParserInput,
  ): Promise<TranscriptParseResult> {
    if (
      input.format !== undefined &&
      !SUPPORTED_FORMATS.has(input.format)
    ) {
      throw new TranscriptParseError(
        'UNSUPPORTED_FORMAT',
        `Unsupported transcript format "${String(input.format)}".`,
        'فرمت رونوشت پشتیبانی نمی‌شود.',
      );
    }

    const resolvedLanguage = resolveParserLanguage(input.language);
    const decoded = decodeTranscriptInput(input);
    const {normalizedText} = decoded;

    const isValidVtt = VALID_VTT_HEADER_REGEX.test(normalizedText);
    const isMalformedVtt = !isValidVtt && hasMalformedVttSignature(normalizedText);
    const isSrt = !isValidVtt && hasRecognizableSrtFirstBlock(normalizedText);

    let detectedFormat: TranscriptFormat;

    if (input.format !== undefined) {
      const hint = input.format;
      if (hint === 'vtt') {
        if (isSrt) {
          throw new TranscriptParseError(
            'FORMAT_MISMATCH',
            'Format hint "vtt" conflicts with SRT cue structure.',
            'فرمت انتخاب‌شده (VTT) با ساختار زیرنویس SRT هم‌خوانی ندارد.',
            {lineNumber: 1},
          );
        }
        detectedFormat = 'vtt';
      } else if (hint === 'srt') {
        if (isValidVtt || isMalformedVtt) {
          throw new TranscriptParseError(
            'FORMAT_MISMATCH',
            'Format hint "srt" conflicts with WebVTT transcript content.',
            'فرمت انتخاب‌شده (SRT) با ساختار فایل WebVTT هم‌خوانی ندارد.',
            {lineNumber: 1},
          );
        }
        detectedFormat = 'srt';
      } else {
        // Explicit `plain` or `txt` must reject recognizable SRT or VTT files.
        if (isValidVtt || isMalformedVtt || isSrt) {
          throw new TranscriptParseError(
            'FORMAT_MISMATCH',
            `Format hint "${hint}" conflicts with subtitle (${isSrt ? 'SRT' : 'WebVTT'}) content.`,
            'فرمت متنی انتخاب‌شده با ساختار زمان‌دار زیرنویس (SRT/VTT) هم‌خوانی ندارد.',
            {lineNumber: 1},
          );
        }
        detectedFormat = hint;
      }
    } else if (isValidVtt) {
      detectedFormat = 'vtt';
    } else if (isMalformedVtt) {
      throw new TranscriptParseError(
        'INVALID_VTT_HEADER',
        'Malformed WebVTT header or WebVTT cue timing without valid "WEBVTT" header.',
        'فایل شبیه WebVTT است اما سرصفحه معتبر WEBVTT در خط اول وجود ندارد.',
        {lineNumber: 1},
      );
    } else if (isSrt) {
      detectedFormat = 'srt';
    } else {
      detectedFormat = 'plain';
    }

    let parsedSegments: readonly ParsedTranscriptSegmentDraft[];
    let formatWarnings: readonly TranscriptParseWarning[];

    if (detectedFormat === 'vtt') {
      const result = parseVttTranscript(normalizedText);
      parsedSegments = result.segments;
      formatWarnings = result.warnings;
    } else if (detectedFormat === 'srt') {
      const result = parseSrtTranscript(normalizedText);
      parsedSegments = result.segments;
      formatWarnings = result.warnings;
    } else {
      const result = parsePlainTextTranscript(normalizedText);
      parsedSegments = result.segments;
      formatWarnings = result.warnings;
    }

    const combinedWarnings: readonly TranscriptParseWarning[] = [
      ...decoded.warnings,
      ...formatWarnings,
    ];

    // Delegate hashing cleanly without wrapping TranscriptContentHashError.
    const contentHash = await this.contentHashService.computeHash(
      resolvedLanguage,
      parsedSegments,
    );

    return {
      detectedFormat,
      language: resolvedLanguage,
      contentHash,
      segments: parsedSegments,
      warnings: combinedWarnings,
    };
  }
}
