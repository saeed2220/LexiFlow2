import {z} from 'zod';
import {
  normalizeMediaSourceUrl,
  type DuplicateMediaSourcePolicy,
  type DuplicateTranscriptPolicy,
  type MediaSource,
  type MediaSourceLocalMetadata,
  type MediaSourceOnlineMetadata,
  type OnlineMediaEmbedSupport,
  type Transcript,
  type TranscriptFormat,
  type TranscriptImportPersistenceStatus,
  type TranscriptOrigin,
  type TranscriptSegment,
} from '../../domain';
import type {LocalFileFingerprintTarget} from '../services/ILocalFileFingerprintService';
import type {
  TranscriptParserInput,
  TranscriptParseWarning,
} from '../services/ITranscriptParserService';

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

export const duplicateMediaSourcePolicySchema = z.enum([
  'reuse-active',
  'create-separate',
  'reject',
] as const satisfies readonly DuplicateMediaSourcePolicy[]);

export const duplicateTranscriptPolicySchema = z.enum([
  'return-existing',
  'reject',
] as const satisfies readonly DuplicateTranscriptPolicy[]);

export const mediaSourceOnlineMetadataInputSchema = z
  .object({
    providerName: z.string().trim().min(1),
    externalMediaId: z.string().trim().min(1).nullable(),
    embedUrl: z
      .string()
      .trim()
      .min(1)
      .refine((url) => normalizeMediaSourceUrl(url) !== null, {
        message: 'embedUrl must be a valid HTTP or HTTPS URL.',
      })
      .nullable(),
    embedSupport: z.enum([
      'embedded-player',
      'external-link-only',
    ] as const satisfies readonly OnlineMediaEmbedSupport[]),
  })
  .strict();

export const mediaSourceLocalMetadataInputSchema = z
  .object({
    mimeType: z.string().trim().min(1).nullable(),
    byteSize: z.number().refine((val) => Number.isSafeInteger(val) && val >= 0, {
      message: 'byteSize must be a non-negative safe integer.',
    }),
    lastModifiedMs: z
      .number()
      .refine((val) => Number.isFinite(val) && val >= 0, {
        message: 'lastModifiedMs must be a finite non-negative number.',
      })
      .nullable(),
    durationMs: z
      .number()
      .refine((val) => Number.isFinite(val) && val >= 0, {
        message: 'durationMs must be a finite non-negative number.',
      })
      .nullable(),
    contentFingerprintSha256: z
      .string()
      .trim()
      .regex(
        SHA256_HEX_REGEX,
        'contentFingerprintSha256 must be a 64-character SHA-256 hex digest.',
      )
      .nullable(),
    fingerprintAlgorithm: z.literal('partial-sha256-v1').nullable(),
  })
  .strict()
  .refine(
    (meta) =>
      (meta.contentFingerprintSha256 === null &&
        meta.fingerprintAlgorithm === null) ||
      (meta.contentFingerprintSha256 !== null &&
        meta.fingerprintAlgorithm === 'partial-sha256-v1'),
    {
      message:
        'fingerprintAlgorithm and contentFingerprintSha256 must both be null or both specify partial-sha256-v1.',
    },
  );

const localFileFingerprintTargetSchema = z.custom<LocalFileFingerprintTarget>(
  (val) =>
    typeof val === 'object' &&
    val !== null &&
    typeof (val as {size?: unknown}).size === 'number' &&
    Number.isSafeInteger((val as {size: number}).size) &&
    (val as {size: number}).size >= 0 &&
    typeof (val as {slice?: unknown}).slice === 'function',
  {
    message: 'localFile must provide valid byte size and slice() method.',
  },
);

const onlineMediaTargetSchema = z
  .object({
    mode: z.literal('create-new'),
    kind: z.literal('online-url'),
    title: z.string().trim().min(1),
    sourceUrl: z
      .string()
      .trim()
      .min(1)
      .refine((url) => normalizeMediaSourceUrl(url) !== null, {
        message: 'sourceUrl must be a valid HTTP or HTTPS URL.',
      }),
    onlineMetadata: mediaSourceOnlineMetadataInputSchema,
    onDuplicateMediaSource: duplicateMediaSourcePolicySchema.optional(),
  })
  .strict();

const localMediaTargetSchema = z
  .object({
    mode: z.literal('create-new'),
    kind: z.literal('local-media'),
    title: z.string().trim().min(1),
    localFileName: z.string().trim().min(1),
    localFile: localFileFingerprintTargetSchema.optional(),
    localMetadata: mediaSourceLocalMetadataInputSchema.optional(),
    durationMs: z
      .number()
      .refine((val) => Number.isFinite(val) && val >= 0, {
        message: 'durationMs must be a finite non-negative number.',
      })
      .nullable()
      .optional(),
    onDuplicateMediaSource: duplicateMediaSourcePolicySchema.optional(),
  })
  .strict()
  .refine(
    (target) =>
      target.localFile !== undefined || target.localMetadata !== undefined,
    {
      message:
        'local-media import target requires either localFile or localMetadata.',
    },
  );

const pastedTranscriptMediaTargetSchema = z
  .object({
    mode: z.literal('create-new'),
    kind: z.literal('pasted-transcript'),
    title: z.string().trim().min(1),
    onDuplicateMediaSource: z.literal('create-separate').optional(),
  })
  .strict();

const attachExistingMediaTargetSchema = z
  .object({
    mode: z.literal('attach-to-existing'),
    mediaSourceId: z.string().trim().min(1),
  })
  .strict();

export const importTranscriptTargetSchema = z.union([
  onlineMediaTargetSchema,
  localMediaTargetSchema,
  pastedTranscriptMediaTargetSchema,
  attachExistingMediaTargetSchema,
]);

const transcriptFormatSchema = z.enum([
  'plain',
  'txt',
  'srt',
  'vtt',
] as const satisfies readonly TranscriptFormat[]);

const transcriptParserTextInputSchema = z
  .object({
    kind: z.literal('text'),
    text: z.string(),
    format: transcriptFormatSchema.optional(),
    language: z.string().optional(),
    fileName: z.string().optional(),
  })
  .strict();

const transcriptParserBytesInputSchema = z
  .object({
    kind: z.literal('bytes'),
    bytes: z.instanceof(Uint8Array),
    format: transcriptFormatSchema.optional(),
    language: z.string().optional(),
    fileName: z.string().optional(),
  })
  .strict();

export const transcriptParserInputSchema = z.discriminatedUnion('kind', [
  transcriptParserTextInputSchema,
  transcriptParserBytesInputSchema,
]);

export const importTranscriptInputSchema = z
  .object({
    workspaceId: z.string().trim().min(1),
    target: importTranscriptTargetSchema,
    transcriptInput: transcriptParserInputSchema,
    origin: z.enum([
      'pasted-text',
      'file-import',
      'manual-edit',
      'stt-import',
    ] as const satisfies readonly TranscriptOrigin[]),
    acknowledgeWarnings: z.boolean().default(false),
    isActiveVersion: z.boolean().default(true),
    onDuplicateTranscript:
      duplicateTranscriptPolicySchema.default('return-existing'),
  })
  .strict();

export type ImportTranscriptTargetDto =
  | {
      readonly mode: 'create-new';
      readonly kind: 'online-url';
      readonly title: string;
      readonly sourceUrl: string;
      readonly onlineMetadata: MediaSourceOnlineMetadata;
      readonly onDuplicateMediaSource?: DuplicateMediaSourcePolicy;
    }
  | {
      readonly mode: 'create-new';
      readonly kind: 'local-media';
      readonly title: string;
      readonly localFileName: string;
      readonly localFile?: LocalFileFingerprintTarget;
      readonly localMetadata?: MediaSourceLocalMetadata;
      readonly durationMs?: number | null;
      readonly onDuplicateMediaSource?: DuplicateMediaSourcePolicy;
    }
  | {
      readonly mode: 'create-new';
      readonly kind: 'pasted-transcript';
      readonly title: string;
      readonly onDuplicateMediaSource?: 'create-separate';
    }
  | {
      readonly mode: 'attach-to-existing';
      readonly mediaSourceId: string;
    };

export interface ImportTranscriptInputDto {
  readonly workspaceId: string;
  readonly target: ImportTranscriptTargetDto;
  readonly transcriptInput: TranscriptParserInput;
  readonly origin: TranscriptOrigin;
  readonly acknowledgeWarnings?: boolean;
  readonly isActiveVersion?: boolean;
  readonly onDuplicateTranscript?: DuplicateTranscriptPolicy;
}

export interface TranscriptImportResultDto {
  readonly status: TranscriptImportPersistenceStatus;
  readonly mediaSource: MediaSource;
  readonly transcript: Transcript;
  readonly segments: readonly TranscriptSegment[];
  readonly warnings: readonly TranscriptParseWarning[];
  readonly acknowledgedStructuralWarnings: boolean;
}
