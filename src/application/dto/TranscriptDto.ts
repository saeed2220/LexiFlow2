import {z} from 'zod';
import {
  ACTIVE_ARCHIVE_METADATA,
  isValidUtf16ScalarBoundary,
  validateSegmentBackedOccurrenceSpan,
  type OccurrenceSpanValidationResult,
  type Transcript,
  type TranscriptFormat,
  type TranscriptLanguage,
  type TranscriptOrigin,
  type TranscriptSegment,
  type VocabularyOccurrence,
} from '../../domain';
import {
  INFORMATIONAL_TRANSCRIPT_WARNING_CODES,
  MAX_TRANSCRIPT_SEGMENT_CHARS,
  MAX_TRANSCRIPT_SEGMENTS,
  STRUCTURAL_TRANSCRIPT_WARNING_CODES,
  type TranscriptParseWarning,
} from '../services/ITranscriptParserService';

export const SUPPORTED_PERSISTENCE_TRANSCRIPT_LANGUAGES = ['en'] as const;

export type TranscriptWarningClassification =
  | 'informational'
  | 'structural'
  | 'unknown';

const INFORMATIONAL_WARNING_SET: ReadonlySet<string> = new Set(
  INFORMATIONAL_TRANSCRIPT_WARNING_CODES,
);

const STRUCTURAL_WARNING_SET: ReadonlySet<string> = new Set(
  STRUCTURAL_TRANSCRIPT_WARNING_CODES,
);

export function classifyTranscriptWarning(
  code: string,
): TranscriptWarningClassification {
  if (INFORMATIONAL_WARNING_SET.has(code)) {
    return 'informational';
  }
  if (STRUCTURAL_WARNING_SET.has(code)) {
    return 'structural';
  }
  return 'unknown';
}

/**
 * Fail-closed warning gate:
 * - Informational warnings alone do NOT require acknowledgement.
 * - Any structural OR unknown warning code requires `acknowledgeWarnings === true`.
 */
export function requiresWarningAcknowledgement(
  warnings: readonly {readonly code: string}[],
): boolean {
  for (const warning of warnings) {
    const classification = classifyTranscriptWarning(warning.code);
    if (classification === 'structural' || classification === 'unknown') {
      return true;
    }
  }
  return false;
}

export function getUnacknowledgedWarnings(
  warnings: readonly {readonly code: string}[],
): readonly {readonly code: string}[] {
  return warnings.filter(
    (warning) => classifyTranscriptWarning(warning.code) !== 'informational',
  );
}

/**
 * Verifies that every code unit in `text` forms valid Unicode scalar values
 * (no dangling unpaired high/low UTF-16 surrogates).
 */
export function hasNoUnpairedUtf16Surrogates(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= text.length) {
        return false;
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        return false;
      }
      // Verify domain scalar boundary sits cleanly outside the surrogate pair.
      if (
        !isValidUtf16ScalarBoundary(text, i) ||
        isValidUtf16ScalarBoundary(text, i + 1) ||
        !isValidUtf16ScalarBoundary(text, i + 2)
      ) {
        return false;
      }
      i += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export type TranscriptValidationErrorCode =
  | 'INVALID_TRANSCRIPT_INPUT'
  | 'UNSUPPORTED_TRANSCRIPT_LANGUAGE'
  | 'WARNINGS_ACKNOWLEDGEMENT_REQUIRED';

export class TranscriptValidationError extends Error {
  public readonly code: TranscriptValidationErrorCode;
  public readonly userMessageFa: string;
  public readonly unacknowledgedWarningCodes: readonly string[];

  public constructor(
    code: TranscriptValidationErrorCode,
    message: string,
    userMessageFa: string,
    unacknowledgedWarningCodes: readonly string[] = [],
  ) {
    super(message);
    this.name = 'TranscriptValidationError';
    this.code = code;
    this.userMessageFa = userMessageFa;
    this.unacknowledgedWarningCodes = unacknowledgedWarningCodes;
    Object.setPrototypeOf(this, TranscriptValidationError.prototype);
  }
}

const isoTimestampSchema = z
  .string()
  .trim()
  .min(1)
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: 'Invalid ISO 8601 timestamp',
  });

const safeTimestampMsSchema = z
  .number()
  .refine((val) => Number.isSafeInteger(val) && val >= 0, {
    message: 'Transcript segment timestamp must be a non-negative safe integer',
  })
  .nullable();

const parsedSegmentDraftSchema = z
  .object({
    segmentIndex: z.number().int().nonnegative(),
    startMs: safeTimestampMsSchema,
    endMs: safeTimestampMsSchema,
    speaker: z.string().trim().min(1).nullable(),
    text: z
      .string()
      .max(MAX_TRANSCRIPT_SEGMENT_CHARS)
      .refine((val) => val.trim().length > 0, {
        message: 'Transcript segment text must contain non-whitespace characters',
      })
      .refine((val) => !val.includes('\r'), {
        message: 'Transcript segment text must not contain CR line endings',
      })
      .refine((val) => hasNoUnpairedUtf16Surrogates(val), {
        message: 'Transcript segment text contains invalid unpaired UTF-16 surrogates',
      }),
  })
  .strict()
  .refine(
    (seg) =>
      seg.startMs === null
        ? seg.endMs === null
        : seg.endMs !== null && seg.endMs > seg.startMs,
    {
      message: 'Transcript segment timing bounds are invalid',
    },
  );

const transcriptWarningInputSchema = z
  .object({
    code: z.string().trim().min(1),
    lineNumber: z.number().int().positive().nullable(),
    cueOrdinal: z.number().int().positive().nullable(),
    message: z.string(),
  })
  .strict();

export const prepareTranscriptPersistenceSchema = z
  .object({
    transcriptId: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
    mediaSourceId: z.string().trim().min(1),
    language: z.string().trim().min(1),
    format: z.enum(['plain', 'txt', 'srt', 'vtt'] as const satisfies readonly TranscriptFormat[]),
    origin: z.enum([
      'pasted-text',
      'file-import',
      'manual-edit',
      'stt-import',
    ] as const satisfies readonly TranscriptOrigin[]),
    versionNumber: z.number().int().min(1),
    parentTranscriptId: z.string().trim().min(1).nullable(),
    isActiveVersion: z.boolean(),
    contentHash: z
      .string()
      .trim()
      .regex(
        /^transcript-sha256-v1:[a-f0-9]{64}$/,
        'contentHash must follow transcript-sha256-v1:<64-hex> format',
      ),
    segments: z.array(parsedSegmentDraftSchema).min(1).max(MAX_TRANSCRIPT_SEGMENTS),
    segmentIds: z.array(z.string().trim().min(1)).min(1).max(MAX_TRANSCRIPT_SEGMENTS),
    warnings: z.array(transcriptWarningInputSchema),
    acknowledgeWarnings: z.boolean(),
    createdAtIso: isoTimestampSchema,
    updatedAtIso: isoTimestampSchema,
  })
  .strict();

export type PrepareTranscriptPersistenceInputDto = Omit<
  z.infer<typeof prepareTranscriptPersistenceSchema>,
  'segments' | 'segmentIds' | 'warnings'
> & {
  readonly segments: readonly {
    readonly segmentIndex: number;
    readonly startMs: number | null;
    readonly endMs: number | null;
    readonly speaker: string | null;
    readonly text: string;
  }[];
  readonly segmentIds: readonly string[];
  readonly warnings: readonly (
    | TranscriptParseWarning
    | {
        readonly code: string;
        readonly lineNumber: number | null;
        readonly cueOrdinal: number | null;
        readonly message: string;
      }
  )[];
};

export interface PreparedTranscriptPersistenceDraft {
  readonly transcript: Transcript;
  readonly segments: readonly TranscriptSegment[];
  readonly warnings: readonly {
    readonly code: string;
    readonly lineNumber: number | null;
    readonly cueOrdinal: number | null;
    readonly message: string;
  }[];
  readonly acknowledgedStructuralWarnings: boolean;
}

/**
 * Pure Application DTO boundary validating parsed transcript metadata, explicit
 * MVP persistence language (`en`), fail-closed warning acknowledgement gate, and
 * contiguous segment invariants before domain entity construction (no IDB I/O).
 */
export function prepareTranscriptPersistenceDraft(
  input: PrepareTranscriptPersistenceInputDto,
): PreparedTranscriptPersistenceDraft {
  const parsed = prepareTranscriptPersistenceSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new TranscriptValidationError(
      'INVALID_TRANSCRIPT_INPUT',
      firstIssue?.message ?? 'Invalid transcript persistence input.',
      'اطلاعات رونوشت برای ذخیره‌سازی معتبر نیست.',
    );
  }

  const data = parsed.data;
  const normalizedLanguage = data.language.trim().toLowerCase();
  if (normalizedLanguage !== 'en') {
    throw new TranscriptValidationError(
      'UNSUPPORTED_TRANSCRIPT_LANGUAGE',
      `Persisted transcript language "${data.language}" is not supported in MVP (only "en" is supported).`,
      'در نسخه فعلی تنها ذخیره رونوشت با زبان انگلیسی (en) پشتیبانی می‌شود.',
    );
  }

  if (data.parentTranscriptId === data.transcriptId) {
    throw new TranscriptValidationError(
      'INVALID_TRANSCRIPT_INPUT',
      'Transcript cannot reference itself as parentTranscriptId.',
      'نسخه رونوشت نمی‌تواند والد خودش باشد.',
    );
  }

  if (data.versionNumber > 1 && data.parentTranscriptId === null) {
    throw new TranscriptValidationError(
      'INVALID_TRANSCRIPT_INPUT',
      'Transcript version > 1 must specify parentTranscriptId.',
      'نسخه‌های بعدی رونوشت باید به نسخه قبلی متصل باشند.',
    );
  }

  if (data.segmentIds.length !== data.segments.length) {
    throw new TranscriptValidationError(
      'INVALID_TRANSCRIPT_INPUT',
      `segmentIds length (${data.segmentIds.length}) must match segments length (${data.segments.length}).`,
      'تعداد شناسه‌های بخش‌ها با تعداد بخش‌های رونوشت برابر نیست.',
    );
  }

  const seenSegmentIds = new Set<string>();
  for (let i = 0; i < data.segmentIds.length; i += 1) {
    const id = data.segmentIds[i];
    if (seenSegmentIds.has(id)) {
      throw new TranscriptValidationError(
        'INVALID_TRANSCRIPT_INPUT',
        `Duplicate segmentId "${id}" at index ${i}.`,
        'شناسه بخش‌های رونوشت نباید تکراری باشد.',
      );
    }
    seenSegmentIds.add(id);

    if (data.segments[i].segmentIndex !== i) {
      throw new TranscriptValidationError(
        'INVALID_TRANSCRIPT_INPUT',
        `Segments must have contiguous zero-based segmentIndex values (expected ${i}, got ${data.segments[i].segmentIndex}).`,
        'ترتیب اندیس بخش‌های رونوشت معتبر نیست.',
      );
    }
  }

  const mustAcknowledge = requiresWarningAcknowledgement(data.warnings);
  if (mustAcknowledge && !data.acknowledgeWarnings) {
    const blockingCodes = getUnacknowledgedWarnings(data.warnings).map(
      (w) => w.code,
    );
    throw new TranscriptValidationError(
      'WARNINGS_ACKNOWLEDGEMENT_REQUIRED',
      `Transcript contains warnings (${blockingCodes.join(', ')}) requiring explicit acknowledgement.`,
      'رونوشت دارای هشدارهای ساختاری است و پیش از ثبت نیازمند تأیید کاربر می‌باشد.',
      blockingCodes,
    );
  }

  // Construct domain entities with ACTIVE_ARCHIVE_METADATA ONLY after all validation passes.
  const persistedLanguage: TranscriptLanguage = 'en';
  const transcript: Transcript = {
    id: data.transcriptId,
    workspaceId: data.workspaceId,
    mediaSourceId: data.mediaSourceId,
    language: persistedLanguage,
    format: data.format,
    origin: data.origin,
    versionNumber: data.versionNumber,
    parentTranscriptId: data.parentTranscriptId,
    isActiveVersion: data.isActiveVersion,
    contentHash: data.contentHash,
    segmentCount: data.segments.length,
    archive: ACTIVE_ARCHIVE_METADATA,
    createdAtIso: data.createdAtIso,
    updatedAtIso: data.updatedAtIso,
  };

  const segments: TranscriptSegment[] = data.segments.map((seg, idx) => ({
    id: data.segmentIds[idx],
    workspaceId: data.workspaceId,
    transcriptId: data.transcriptId,
    segmentIndex: seg.segmentIndex,
    startMs: seg.startMs,
    endMs: seg.endMs,
    speaker: seg.speaker,
    text: seg.text,
  }));

  return {
    transcript,
    segments,
    warnings: data.warnings,
    acknowledgedStructuralWarnings: mustAcknowledge,
  };
}

export function validatePreparedOccurrenceSpan(
  occurrence: Pick<
    VocabularyOccurrence,
    | 'workspaceId'
    | 'transcriptId'
    | 'transcriptSegmentId'
    | 'startOffset'
    | 'endOffset'
    | 'contextSnippetEn'
  >,
  segment: TranscriptSegment,
): OccurrenceSpanValidationResult {
  return validateSegmentBackedOccurrenceSpan(occurrence, segment, true);
}
