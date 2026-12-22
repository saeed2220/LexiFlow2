import {
  classifyMediaSourceLifecycleState,
  classifyTranscriptLifecycleState,
  classifyTranscriptWarning,
  getLearningErrorMessageFa,
  LearningWorkflowError,
  MEDIA_SOURCE_TITLE_MAX_LENGTH,
  requiresWarningAcknowledgement,
  TranscriptContentHashError,
  TranscriptParseError,
  TranscriptValidationError,
  updateMediaSourceMetadataInputSchema,
  type ActivateTranscriptVersionResultDto,
  type ApplicationContainer,
  type ArchiveMediaSourceResultDto,
  type ArchiveTranscriptVersionResultDto,
  type ImportTranscriptInputDto,
  type ImportTranscriptTargetDto,
  type LocalFileFingerprintTarget,
  type MediaSourceArchiveImpactDto,
  type MediaSourceLifecycleState,
  type RestoreMediaSourceResultDto,
  type TranscriptArchiveImpactDto,
  type TranscriptImportResultDto,
  type TranscriptLifecycleState,
  type TranscriptParserInput,
  type TranscriptParseResult,
  type TranscriptParseWarning,
  type UpdateMediaSourceMetadataResultDto,
  type WorkspaceTranscriptListItemDto,
} from '../../application';
import {
  TranscriptImportConflictError,
  type DuplicateMediaSourcePolicy,
  type DuplicateTranscriptPolicy,
  type MediaSource,
  type MediaSourceKind,
  type OnlineMediaEmbedSupport,
  type Transcript,
  type TranscriptFormat,
  type TranscriptSegment,
} from '../../domain';
import {APP_ROUTES} from '../../shared';

export type TranscriptImportUiStatus =
  | 'idle'
  | 'reading-file'
  | 'parsing'
  | 'preview-ready'
  | 'warning-ack-required'
  | 'importing'
  | 'success'
  | 'reused-existing'
  | 'validation-failure'
  | 'import-failure';

export type TranscriptInputSourceMode = 'paste' | 'file';

export type TranscriptFormatOption = 'auto' | TranscriptFormat;

export type MediaTargetSelectionMode =
  | 'pasted-transcript'
  | 'online-url'
  | 'local-media'
  | 'attach-to-existing';

export interface SelectedTranscriptFileState {
  readonly name: string;
  readonly byteSize: number;
  readonly bytes: Uint8Array;
}

export interface SelectedLocalMediaFileState {
  readonly name: string;
  readonly byteSize: number;
  readonly mimeType: string | null;
  readonly file: LocalFileFingerprintTarget;
}

export interface TranscriptImportFormState {
  readonly targetMode: MediaTargetSelectionMode;
  readonly mediaTitle: string;
  readonly sourceUrl: string;
  readonly providerName: string;
  readonly externalMediaId: string;
  readonly embedSupport: OnlineMediaEmbedSupport;
  readonly embedUrl: string;
  readonly onDuplicateMediaSource: DuplicateMediaSourcePolicy;
  readonly selectedLocalMedia: SelectedLocalMediaFileState | null;
  readonly selectedExistingMediaSourceId: string;
  readonly inputSourceMode: TranscriptInputSourceMode;
  readonly pastedText: string;
  readonly selectedTranscriptFile: SelectedTranscriptFileState | null;
  readonly formatOption: TranscriptFormatOption;
  readonly languageInput: string;
  readonly onDuplicateTranscript: DuplicateTranscriptPolicy;
  readonly isActiveVersion: boolean;
  readonly acknowledgeWarnings: boolean;
}

export interface TranscriptUiErrorState {
  readonly status: 'validation-failure' | 'import-failure' | 'warning-ack-required';
  readonly titleFa: string;
  readonly messageFa: string;
  readonly code: string;
  readonly lineNumber: number | null;
  readonly cueOrdinal: number | null;
  readonly unacknowledgedWarningCodes: readonly string[];
  readonly existingMediaSourceId: string | null;
  readonly existingTranscriptId: string | null;
}

export interface PersistedTranscriptRecordItem {
  readonly mediaSource: MediaSource;
  readonly transcript: Transcript;
  readonly mediaSourceState?: MediaSourceLifecycleState;
  readonly isMediaSourceArchived?: boolean;
  readonly transcriptState?: TranscriptLifecycleState;
  readonly isTranscriptArchived?: boolean;
  readonly isActiveVersion?: boolean;
}

export type QueueArchiveFilter = 'all' | 'active' | 'historical' | 'archived';

export type MediaSourceKindFilter = 'all' | MediaSourceKind;

export type MediaSourceArchiveFilter = 'all' | 'active' | 'archived';

export type QueueSortOrder = 'newest-first' | 'oldest-first' | 'source-title';

export interface MediaSourceQueueGroup {
  readonly mediaSource: MediaSource;
  readonly mediaSourceState: MediaSourceLifecycleState;
  readonly isMediaSourceArchived: boolean;
  readonly items: readonly WorkspaceTranscriptListItemDto[];
  readonly totalVersionsInSource: number;
  readonly activeCount: number;
  readonly historicalCount: number;
  readonly archivedCount: number;
  readonly newestCreatedAtIso: string;
  readonly oldestCreatedAtIso: string;
}

export interface QueueFilterCriteria {
  readonly transcriptFilter: QueueArchiveFilter;
  readonly mediaKindFilter: MediaSourceKindFilter;
  readonly mediaArchiveFilter: MediaSourceArchiveFilter;
  readonly searchQuery: string;
  readonly sortOrder: QueueSortOrder;
}

export function createInitialTranscriptImportFormState(): TranscriptImportFormState {
  return {
    targetMode: 'pasted-transcript',
    mediaTitle: '',
    sourceUrl: '',
    providerName: '',
    externalMediaId: '',
    embedSupport: 'external-link-only',
    embedUrl: '',
    onDuplicateMediaSource: 'reuse-active',
    selectedLocalMedia: null,
    selectedExistingMediaSourceId: '',
    inputSourceMode: 'paste',
    pastedText: '',
    selectedTranscriptFile: null,
    formatOption: 'auto',
    languageInput: 'en',
    onDuplicateTranscript: 'return-existing',
    isActiveVersion: true,
    acknowledgeWarnings: false,
  };
}

export function buildTranscriptParserInput(
  form: Pick<
    TranscriptImportFormState,
    | 'inputSourceMode'
    | 'pastedText'
    | 'selectedTranscriptFile'
    | 'formatOption'
    | 'languageInput'
  >,
): {readonly ok: true; readonly input: TranscriptParserInput} | {readonly ok: false; readonly error: TranscriptUiErrorState} {
  const format =
    form.formatOption === 'auto' ? undefined : form.formatOption;
  const trimmedLanguage = form.languageInput.trim();
  const language = trimmedLanguage.length > 0 ? trimmedLanguage : undefined;

  if (form.inputSourceMode === 'file') {
    if (form.selectedTranscriptFile === null) {
      return {
        ok: false,
        error: {
          status: 'validation-failure',
          titleFa: 'فایلی انتخاب نشده است',
          messageFa:
            'لطفاً یک فایل رونوشت با فرمت TXT، SRT یا VTT از دستگاه خود انتخاب کنید.',
          code: 'TRANSCRIPT_FILE_REQUIRED',
          lineNumber: null,
          cueOrdinal: null,
          unacknowledgedWarningCodes: [],
          existingMediaSourceId: null,
          existingTranscriptId: null,
        },
      };
    }

    return {
      ok: true,
      input: {
        kind: 'bytes',
        bytes: form.selectedTranscriptFile.bytes,
        fileName: form.selectedTranscriptFile.name,
        ...(format !== undefined ? {format} : {}),
        ...(language !== undefined ? {language} : {}),
      },
    };
  }

  if (form.pastedText.trim().length === 0) {
    return {
      ok: false,
      error: {
        status: 'validation-failure',
        titleFa: 'متن رونوشت خالی است',
        messageFa: 'لطفاً متن رونوشت یا زیرنویس را در کادر مربوطه وارد کنید.',
        code: 'EMPTY_TRANSCRIPT',
        lineNumber: null,
        cueOrdinal: null,
        unacknowledgedWarningCodes: [],
        existingMediaSourceId: null,
        existingTranscriptId: null,
      },
    };
  }

  return {
    ok: true,
    input: {
      kind: 'text',
      text: form.pastedText,
      ...(format !== undefined ? {format} : {}),
      ...(language !== undefined ? {language} : {}),
    },
  };
}

export function buildImportTranscriptTargetDto(
  form: TranscriptImportFormState,
): {readonly ok: true; readonly target: ImportTranscriptTargetDto} | {readonly ok: false; readonly error: TranscriptUiErrorState} {
  if (form.targetMode === 'attach-to-existing') {
    const mediaSourceId = form.selectedExistingMediaSourceId.trim();
    if (mediaSourceId.length === 0) {
      return {
        ok: false,
        error: {
          status: 'validation-failure',
          titleFa: 'منبع رسانه انتخاب نشده است',
          messageFa:
            'لطفاً یک منبع رسانه فعال را برای افزودن نسخه جدید رونوشت انتخاب کنید.',
          code: 'MEDIA_SOURCE_REQUIRED',
          lineNumber: null,
          cueOrdinal: null,
          unacknowledgedWarningCodes: [],
          existingMediaSourceId: null,
          existingTranscriptId: null,
        },
      };
    }

    return {
      ok: true,
      target: {
        mode: 'attach-to-existing',
        mediaSourceId,
      },
    };
  }

  const trimmedTitle = form.mediaTitle.trim();
  if (trimmedTitle.length === 0) {
    return {
      ok: false,
      error: {
        status: 'validation-failure',
        titleFa: 'عنوان منبع الزامی است',
        messageFa: 'لطفاً یک عنوان مشخص برای منبع رسانه یا متن وارد کنید.',
        code: 'MEDIA_TITLE_REQUIRED',
        lineNumber: null,
        cueOrdinal: null,
        unacknowledgedWarningCodes: [],
        existingMediaSourceId: null,
        existingTranscriptId: null,
      },
    };
  }

  if (form.targetMode === 'pasted-transcript') {
    return {
      ok: true,
      target: {
        mode: 'create-new',
        kind: 'pasted-transcript',
        title: trimmedTitle,
        onDuplicateMediaSource: 'create-separate',
      },
    };
  }

  if (form.targetMode === 'online-url') {
    const sourceUrl = form.sourceUrl.trim();
    if (sourceUrl.length === 0) {
      return {
        ok: false,
        error: {
          status: 'validation-failure',
          titleFa: 'نشانی رسانه آنلاین الزامی است',
          messageFa: 'لطفاً نشانی معتبر HTTP یا HTTPS رسانه آنلاین را وارد کنید.',
          code: 'SOURCE_URL_REQUIRED',
          lineNumber: null,
          cueOrdinal: null,
          unacknowledgedWarningCodes: [],
          existingMediaSourceId: null,
          existingTranscriptId: null,
        },
      };
    }

    const providerName = form.providerName.trim();
    if (providerName.length === 0) {
      return {
        ok: false,
        error: {
          status: 'validation-failure',
          titleFa: 'نام ارائه‌دهنده الزامی است',
          messageFa:
            'لطفاً نام ارائه‌دهنده یا پلتفرم رسانه (مانند YouTube یا Podcast) را وارد کنید.',
          code: 'PROVIDER_NAME_REQUIRED',
          lineNumber: null,
          cueOrdinal: null,
          unacknowledgedWarningCodes: [],
          existingMediaSourceId: null,
          existingTranscriptId: null,
        },
      };
    }

    const trimmedExternalId = form.externalMediaId.trim();
    const trimmedEmbedUrl = form.embedUrl.trim();

    return {
      ok: true,
      target: {
        mode: 'create-new',
        kind: 'online-url',
        title: trimmedTitle,
        sourceUrl,
        onlineMetadata: {
          providerName,
          externalMediaId:
            trimmedExternalId.length > 0 ? trimmedExternalId : null,
          embedUrl: trimmedEmbedUrl.length > 0 ? trimmedEmbedUrl : null,
          embedSupport: form.embedSupport,
        },
        onDuplicateMediaSource: form.onDuplicateMediaSource,
      },
    };
  }

  // targetMode === 'local-media'
  if (form.selectedLocalMedia === null) {
    return {
      ok: false,
      error: {
        status: 'validation-failure',
        titleFa: 'فایل رسانه محلی انتخاب نشده است',
        messageFa:
          'لطفاً فایل صوتی یا ویدیویی محلی را انتخاب کنید تا اثرانگشت محلی آن بدون آپلود محاسبه شود.',
        code: 'LOCAL_MEDIA_FILE_REQUIRED',
        lineNumber: null,
        cueOrdinal: null,
        unacknowledgedWarningCodes: [],
        existingMediaSourceId: null,
        existingTranscriptId: null,
      },
    };
  }

  return {
    ok: true,
    target: {
      mode: 'create-new',
      kind: 'local-media',
      title: trimmedTitle,
      localFileName: form.selectedLocalMedia.name,
      localFile: form.selectedLocalMedia.file,
      onDuplicateMediaSource: form.onDuplicateMediaSource,
    },
  };
}

export function buildImportTranscriptInputDto(
  workspaceId: string,
  form: TranscriptImportFormState,
): {readonly ok: true; readonly dto: ImportTranscriptInputDto} | {readonly ok: false; readonly error: TranscriptUiErrorState} {
  const targetResult = buildImportTranscriptTargetDto(form);
  if (!targetResult.ok) {
    return targetResult;
  }

  const transcriptResult = buildTranscriptParserInput(form);
  if (!transcriptResult.ok) {
    return transcriptResult;
  }

  return {
    ok: true,
    dto: {
      workspaceId,
      target: targetResult.target,
      transcriptInput: transcriptResult.input,
      origin: form.inputSourceMode === 'file' ? 'file-import' : 'pasted-text',
      acknowledgeWarnings: form.acknowledgeWarnings,
      isActiveVersion: form.isActiveVersion,
      onDuplicateTranscript: form.onDuplicateTranscript,
    },
  };
}

export function mapTranscriptImportError(error: unknown): TranscriptUiErrorState {
  if (error instanceof TranscriptValidationError) {
    if (error.code === 'WARNINGS_ACKNOWLEDGEMENT_REQUIRED') {
      return {
        status: 'warning-ack-required',
        titleFa: 'تأیید هشدارهای ساختاری الزامی است',
        messageFa: error.userMessageFa,
        code: error.code,
        lineNumber: null,
        cueOrdinal: null,
        unacknowledgedWarningCodes: error.unacknowledgedWarningCodes,
        existingMediaSourceId: null,
        existingTranscriptId: null,
      };
    }

    return {
      status: 'validation-failure',
      titleFa: 'اعتبارسنجی رونوشت ناموفق بود',
      messageFa: error.userMessageFa,
      code: error.code,
      lineNumber: null,
      cueOrdinal: null,
      unacknowledgedWarningCodes: error.unacknowledgedWarningCodes,
      existingMediaSourceId: null,
      existingTranscriptId: null,
    };
  }

  if (error instanceof TranscriptParseError) {
    return {
      status: 'validation-failure',
      titleFa: 'خطا در تجزیه و خواندن رونوشت',
      messageFa: error.userMessageFa,
      code: error.code,
      lineNumber: error.lineNumber,
      cueOrdinal: error.cueOrdinal,
      unacknowledgedWarningCodes: [],
      existingMediaSourceId: null,
      existingTranscriptId: null,
    };
  }

  if (error instanceof TranscriptContentHashError) {
    return {
      status: 'validation-failure',
      titleFa: 'خطا در محاسبه امضای یکتای رونوشت',
      messageFa: error.userMessageFa,
      code: error.code,
      lineNumber: null,
      cueOrdinal: null,
      unacknowledgedWarningCodes: [],
      existingMediaSourceId: null,
      existingTranscriptId: null,
    };
  }

  if (error instanceof TranscriptImportConflictError) {
    return {
      status: 'import-failure',
      titleFa:
        error.code === 'DUPLICATE_MEDIA_SOURCE'
          ? 'منبع رسانه تکراری است'
          : 'رونوشت تکراری است',
      messageFa: error.userMessageFa,
      code: error.code,
      lineNumber: null,
      cueOrdinal: null,
      unacknowledgedWarningCodes: [],
      existingMediaSourceId: error.existingMediaSourceId,
      existingTranscriptId: error.existingTranscriptId,
    };
  }

  if (error instanceof LearningWorkflowError) {
    return {
      status:
        error.code === 'INVALID_INPUT'
          ? 'validation-failure'
          : 'import-failure',
      titleFa:
        error.code === 'INVALID_INPUT'
          ? 'مقادیر ورودی معتبر نیستند'
          : 'خطا در ثبت رونوشت',
      messageFa: error.messageFa,
      code: error.storageCode ?? error.code,
      lineNumber: null,
      cueOrdinal: null,
      unacknowledgedWarningCodes: [],
      existingMediaSourceId: null,
      existingTranscriptId: null,
    };
  }

  return {
    status: 'import-failure',
    titleFa: 'خطای غیرمنتظره در ثبت رونوشت',
    messageFa: getLearningErrorMessageFa(error),
    code: 'UNEXPECTED_ERROR',
    lineNumber: null,
    cueOrdinal: null,
    unacknowledgedWarningCodes: [],
    existingMediaSourceId: null,
    existingTranscriptId: null,
  };
}

export function isParsedPreviewSupportedForPersistence(
  result: TranscriptParseResult,
):
  | {readonly ok: true; readonly needsAcknowledgement: boolean}
  | {readonly ok: false; readonly error: TranscriptUiErrorState} {
  if (result.language.trim().toLowerCase() !== 'en') {
    return {
      ok: false,
      error: {
        status: 'validation-failure',
        titleFa: 'زبان رونوشت در نسخه فعلی پشتیبانی نمی‌شود',
        messageFa:
          'در نسخه فعلی تنها ذخیره رونوشت با زبان انگلیسی (en) پشتیبانی می‌شود.',
        code: 'UNSUPPORTED_TRANSCRIPT_LANGUAGE',
        lineNumber: null,
        cueOrdinal: null,
        unacknowledgedWarningCodes: [],
        existingMediaSourceId: null,
        existingTranscriptId: null,
      },
    };
  }

  return {
    ok: true,
    needsAcknowledgement: requiresWarningAcknowledgement(result.warnings),
  };
}

export function formatTranscriptTimestampMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  const totalMs = Math.trunc(ms);
  const milliseconds = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  const msStr = String(milliseconds).padStart(3, '0');
  const secStr = String(seconds).padStart(2, '0');
  const minStr = String(minutes).padStart(2, '0');

  if (hours > 0) {
    const hrStr = String(hours).padStart(2, '0');
    return `${hrStr}:${minStr}:${secStr}.${msStr}`;
  }

  return `${minStr}:${secStr}.${msStr}`;
}

export function getTranscriptFormatLabelFa(format: TranscriptFormat): string {
  switch (format) {
    case 'plain':
      return 'متن ساده (PLAIN)';
    case 'txt':
      return 'فایل متنی (TXT)';
    case 'srt':
      return 'زیرنویس SRT';
    case 'vtt':
      return 'زیرنویس WebVTT';
  }
}

export function getMediaKindLabelFa(kind: MediaSourceKind): string {
  switch (kind) {
    case 'pasted-transcript':
      return 'متن مستقیم';
    case 'online-url':
      return 'نشانی رسانه آنلاین';
    case 'local-media':
      return 'فایل رسانه محلی';
  }
}

export function getWarningCategoryLabelFa(code: string): string {
  const category = classifyTranscriptWarning(code);
  switch (category) {
    case 'informational':
      return 'اطلاع‌رسانی (بدون نیاز به تأیید)';
    case 'structural':
      return 'هشدار ساختاری (نیازمند تأیید)';
    case 'unknown':
      return 'هشدار نیازمند بررسی';
  }
}

export function getWarningExplanationFa(warning: TranscriptParseWarning): string {
  switch (warning.code) {
    case 'BOM_STRIPPED':
      return 'نشانگر بایت آغازین فایل (BOM) به‌صورت خودکار حذف شد.';
    case 'UTF16_DECODED':
      return 'متن فایل از رمزگذاری UTF-16 به UTF-8 تبدیل شد.';
    case 'VTT_METADATA_BLOCK_IGNORED':
      return 'بلوک‌های فراداده یا استایل WebVTT در خروجی متنی نادیده گرفته شدند.';
    case 'INLINE_MARKUP_STRIPPED':
      return 'برچسب‌های قالب‌بندی درون‌خطی زیرنویس پاک‌سازی شدند.';
    case 'INLINE_TIMESTAMP_STRIPPED':
      return 'زمان‌بندی‌های میانی درون متن زیرنویس پاک‌سازی شدند.';
    case 'NON_MONOTONIC_SRT_TIMESTAMP':
      return 'ترتیب زمانی برخی بخش‌های SRT صعودی نیست؛ ترتیب اصلی حفظ می‌شود اما بررسی آن توصیه می‌شود.';
    case 'EMPTY_CUE_SKIPPED':
      return 'یک یا چند بخش خالی در زیرنویس نادیده گرفته شدند.';
    case 'MULTIPLE_SPEAKERS_IN_CUE_FLATTENED':
      return 'چند گوینده در یک بخش زیرنویس با هم ادغام شدند.';
    case 'UNRECOGNIZED_CUE_TAG_PRESERVED':
      return 'برخی برچسب‌های ناشناخته در متن باقی ماندند.';
    case 'PLAIN_OVERSIZED_PARAGRAPH_SPLIT':
      return 'پاراگراف‌های طولانی متن ساده به بخش‌های کوچک‌تر تقسیم شدند.';
    default:
      return warning.message;
  }
}

export function formatIsoDateFa(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return iso;
  }
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(parsed));
  } catch {
    return iso;
  }
}

export async function loadWorkspacePersistedTranscripts(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
): Promise<readonly WorkspaceTranscriptListItemDto[]> {
  return container.mediaLibraryUseCase.listWorkspaceTranscripts(workspaceId);
}

export async function loadTranscriptSegmentsForInspection(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  transcriptId: string,
): Promise<readonly TranscriptSegment[]> {
  const detail = await container.mediaLibraryUseCase.listTranscriptSegments(
    workspaceId,
    transcriptId,
  );
  return detail.segments;
}

export function resolveTranscriptItemState(
  item: PersistedTranscriptRecordItem,
): TranscriptLifecycleState {
  return (
    item.transcriptState ?? classifyTranscriptLifecycleState(item.transcript)
  );
}

export function filterPersistedTranscriptItems<
  TItem extends PersistedTranscriptRecordItem,
>(items: readonly TItem[], archiveFilter: QueueArchiveFilter): readonly TItem[] {
  if (archiveFilter === 'active') {
    return items.filter(
      (item) => resolveTranscriptItemState(item) === 'active',
    );
  }
  if (archiveFilter === 'historical') {
    return items.filter(
      (item) => resolveTranscriptItemState(item) === 'historical',
    );
  }
  if (archiveFilter === 'archived') {
    return items.filter(
      (item) => resolveTranscriptItemState(item) === 'archived',
    );
  }
  return items;
}

function normalizeQueueItem(
  item: PersistedTranscriptRecordItem,
): WorkspaceTranscriptListItemDto {
  const mediaSourceState =
    item.mediaSourceState ??
    classifyMediaSourceLifecycleState(item.mediaSource);
  const transcriptState = resolveTranscriptItemState(item);

  return {
    mediaSource: item.mediaSource,
    mediaSourceState,
    isMediaSourceArchived:
      item.isMediaSourceArchived ?? item.mediaSource.archive.isArchived,
    transcript: item.transcript,
    transcriptState,
    isTranscriptArchived:
      item.isTranscriptArchived ?? item.transcript.archive.isArchived,
    isActiveVersion: item.isActiveVersion ?? item.transcript.isActiveVersion,
  };
}

function matchesQueueSearchQuery(
  item: WorkspaceTranscriptListItemDto,
  normalizedQuery: string,
): boolean {
  if (normalizedQuery.length === 0) {
    return true;
  }

  const haystacks = [
    item.mediaSource.title,
    item.mediaSource.sourceUrl ?? '',
    item.mediaSource.localFileName ?? '',
    item.transcript.id,
    item.transcript.format,
    item.transcript.language,
    `نسخه ${item.transcript.versionNumber}`,
    `v${item.transcript.versionNumber}`,
  ];

  return haystacks.some((value) =>
    value.toLowerCase().includes(normalizedQuery),
  );
}

export function sortSourceTranscriptVersions(
  items: readonly WorkspaceTranscriptListItemDto[],
): readonly WorkspaceTranscriptListItemDto[] {
  return [...items].sort((a, b) => {
    const vA =
      typeof a.transcript.versionNumber === 'number' &&
      Number.isFinite(a.transcript.versionNumber)
        ? a.transcript.versionNumber
        : Number.MAX_SAFE_INTEGER;
    const vB =
      typeof b.transcript.versionNumber === 'number' &&
      Number.isFinite(b.transcript.versionNumber)
        ? b.transcript.versionNumber
        : Number.MAX_SAFE_INTEGER;
    if (vA !== vB) {
      return vA - vB;
    }

    const timeCmp = a.transcript.createdAtIso.localeCompare(
      b.transcript.createdAtIso,
    );
    if (timeCmp !== 0) {
      return timeCmp;
    }

    return a.transcript.id.localeCompare(b.transcript.id);
  });
}

export function buildMediaSourceQueueGroups(
  rawItems: readonly PersistedTranscriptRecordItem[],
  criteria: QueueFilterCriteria,
): readonly MediaSourceQueueGroup[] {
  const normalizedItems = rawItems.map(normalizeQueueItem);

  const totalCountsBySource = new Map<
    string,
    {total: number; active: number; historical: number; archived: number}
  >();
  for (const item of normalizedItems) {
    const current = totalCountsBySource.get(item.mediaSource.id) ?? {
      total: 0,
      active: 0,
      historical: 0,
      archived: 0,
    };
    totalCountsBySource.set(item.mediaSource.id, {
      total: current.total + 1,
      active: current.active + (item.transcriptState === 'active' ? 1 : 0),
      historical:
        current.historical + (item.transcriptState === 'historical' ? 1 : 0),
      archived:
        current.archived + (item.transcriptState === 'archived' ? 1 : 0),
    });
  }

  const stateFiltered = filterPersistedTranscriptItems(
    normalizedItems,
    criteria.transcriptFilter,
  );

  const normalizedQuery = criteria.searchQuery.trim().toLowerCase();
  const fullyFiltered = stateFiltered.filter((item) => {
    if (
      criteria.mediaKindFilter !== 'all' &&
      item.mediaSource.kind !== criteria.mediaKindFilter
    ) {
      return false;
    }

    if (
      criteria.mediaArchiveFilter === 'active' &&
      item.isMediaSourceArchived
    ) {
      return false;
    }
    if (
      criteria.mediaArchiveFilter === 'archived' &&
      !item.isMediaSourceArchived
    ) {
      return false;
    }

    return matchesQueueSearchQuery(item, normalizedQuery);
  });

  const groupedMap = new Map<string, WorkspaceTranscriptListItemDto[]>();
  for (const item of fullyFiltered) {
    const existing = groupedMap.get(item.mediaSource.id);
    if (existing !== undefined) {
      existing.push(item);
    } else {
      groupedMap.set(item.mediaSource.id, [item]);
    }
  }

  const groups: MediaSourceQueueGroup[] = [];
  for (const [sourceId, groupItems] of groupedMap.entries()) {
    const first = groupItems[0];
    if (first === undefined) {
      continue;
    }
    const sortedVersions = sortSourceTranscriptVersions(groupItems);
    const counts = totalCountsBySource.get(sourceId) ?? {
      total: sortedVersions.length,
      active: 0,
      historical: 0,
      archived: 0,
    };

    let newestCreatedAtIso = sortedVersions[0]!.transcript.createdAtIso;
    let oldestCreatedAtIso = sortedVersions[0]!.transcript.createdAtIso;
    for (const versionItem of sortedVersions) {
      if (
        versionItem.transcript.createdAtIso.localeCompare(newestCreatedAtIso) >
        0
      ) {
        newestCreatedAtIso = versionItem.transcript.createdAtIso;
      }
      if (
        versionItem.transcript.createdAtIso.localeCompare(oldestCreatedAtIso) <
        0
      ) {
        oldestCreatedAtIso = versionItem.transcript.createdAtIso;
      }
    }

    groups.push({
      mediaSource: first.mediaSource,
      mediaSourceState: first.mediaSourceState,
      isMediaSourceArchived: first.isMediaSourceArchived,
      items: sortedVersions,
      totalVersionsInSource: counts.total,
      activeCount: counts.active,
      historicalCount: counts.historical,
      archivedCount: counts.archived,
      newestCreatedAtIso,
      oldestCreatedAtIso,
    });
  }

  return groups.sort((a, b) => {
    if (criteria.sortOrder === 'oldest-first') {
      const cmp = a.oldestCreatedAtIso.localeCompare(b.oldestCreatedAtIso);
      if (cmp !== 0) {
        return cmp;
      }
    } else if (criteria.sortOrder === 'source-title') {
      const titleCmp = a.mediaSource.title.localeCompare(
        b.mediaSource.title,
        'fa',
        {sensitivity: 'base'},
      );
      if (titleCmp !== 0) {
        return titleCmp;
      }
    } else {
      const cmp = b.newestCreatedAtIso.localeCompare(a.newestCreatedAtIso);
      if (cmp !== 0) {
        return cmp;
      }
    }

    const fallbackTitleCmp = a.mediaSource.title.localeCompare(
      b.mediaSource.title,
      'fa',
      {sensitivity: 'base'},
    );
    if (fallbackTitleCmp !== 0) {
      return fallbackTitleCmp;
    }
    return a.mediaSource.id.localeCompare(b.mediaSource.id);
  });
}

export function buildAddVersionImportUrl(mediaSourceId: string): string {
  return `${APP_ROUTES.IMPORT}?mediaSourceId=${encodeURIComponent(mediaSourceId)}`;
}

export function validateMediaSourceTitleDraft(
  rawTitle: string,
): {readonly ok: true; readonly title: string} | {readonly ok: false; readonly errorFa: string} {
  const trimmed = rawTitle.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      errorFa: 'عنوان منبع رسانه نمی‌تواند خالی باشد.',
    };
  }
  if (trimmed.length > MEDIA_SOURCE_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      errorFa: `عنوان منبع رسانه نباید بیشتر از ${MEDIA_SOURCE_TITLE_MAX_LENGTH} نویسه باشد.`,
    };
  }
  const parsed = updateMediaSourceMetadataInputSchema
    .pick({title: true})
    .safeParse({title: trimmed});
  if (!parsed.success) {
    return {
      ok: false,
      errorFa: 'عنوان واردشده معتبر نیست.',
    };
  }
  return {ok: true, title: parsed.data.title};
}

export function getMediaLifecycleErrorMessageFa(error: unknown): string {
  if (error instanceof LearningWorkflowError) {
    if (error.code === 'NOT_FOUND') {
      return 'مورد درخواست‌شده در این فضای کار یافت نشد یا در دسترس نیست.';
    }
    return error.messageFa;
  }
  return getLearningErrorMessageFa(error);
}

export type ImportQueryMediaSourceResolution =
  | {readonly status: 'none'}
  | {readonly status: 'valid-active'; readonly mediaSource: MediaSource}
  | {
      readonly status: 'archived';
      readonly mediaSource: MediaSource;
      readonly messageFa: string;
    }
  | {readonly status: 'unavailable'; readonly messageFa: string};

export async function resolveImportMediaSourceQueryParam(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  rawMediaSourceId: string | null,
): Promise<ImportQueryMediaSourceResolution> {
  if (rawMediaSourceId === null || rawMediaSourceId.trim().length === 0) {
    return {status: 'none'};
  }

  try {
    const details =
      await container.mediaLibraryUseCase.getMediaSourceDetails(
        workspaceId,
        rawMediaSourceId.trim(),
      );
    if (details.isMediaSourceArchived) {
      return {
        status: 'archived',
        mediaSource: details.mediaSource,
        messageFa: `منبع رسانه «${details.mediaSource.title}» در بایگانی قرار دارد و تا پیش از بازیابی نمی‌توان نسخه جدیدی به آن متصل کرد.`,
      };
    }

    return {
      status: 'valid-active',
      mediaSource: details.mediaSource,
    };
  } catch (error) {
    if (error instanceof LearningWorkflowError && error.code === 'NOT_FOUND') {
      return {
        status: 'unavailable',
        messageFa:
          'منبع رسانه مشخص‌شده در نشانی، در این فضای کار یافت نشد یا در دسترس نیست.',
      };
    }
    return {
      status: 'unavailable',
      messageFa: getMediaLifecycleErrorMessageFa(error),
    };
  }
}

export type LifecycleActionOutcome<T> =
  | {readonly ok: true; readonly data: T}
  | {readonly ok: false; readonly code: string; readonly messageFa: string};

async function runLifecycleAction<T>(
  task: () => Promise<T>,
): Promise<LifecycleActionOutcome<T>> {
  try {
    const data = await task();
    return {ok: true, data};
  } catch (error) {
    const code =
      error instanceof LearningWorkflowError
        ? error.storageCode ?? error.code
        : 'UNEXPECTED_ERROR';
    return {
      ok: false,
      code,
      messageFa: getMediaLifecycleErrorMessageFa(error),
    };
  }
}

export function executeActivateTranscriptAction(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  transcriptId: string,
): Promise<LifecycleActionOutcome<ActivateTranscriptVersionResultDto>> {
  return runLifecycleAction(() =>
    container.mediaLibraryUseCase.activateTranscriptVersion({
      workspaceId,
      transcriptId,
    }),
  );
}

export function executeInspectTranscriptArchiveImpact(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  transcriptId: string,
): Promise<LifecycleActionOutcome<TranscriptArchiveImpactDto>> {
  return runLifecycleAction(() =>
    container.mediaLibraryUseCase.inspectTranscriptArchiveImpact({
      workspaceId,
      transcriptId,
    }),
  );
}

export function executeArchiveTranscriptAction(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  transcriptId: string,
): Promise<LifecycleActionOutcome<ArchiveTranscriptVersionResultDto>> {
  return runLifecycleAction(() =>
    container.mediaLibraryUseCase.archiveTranscriptVersion({
      workspaceId,
      transcriptId,
    }),
  );
}

export function executeUpdateMediaSourceTitleAction(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  mediaSourceId: string,
  title: string,
): Promise<LifecycleActionOutcome<UpdateMediaSourceMetadataResultDto>> {
  return runLifecycleAction(() =>
    container.mediaLibraryUseCase.updateMediaSourceMetadata({
      workspaceId,
      mediaSourceId,
      title,
    }),
  );
}

export function executeInspectMediaSourceArchiveImpact(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  mediaSourceId: string,
): Promise<LifecycleActionOutcome<MediaSourceArchiveImpactDto>> {
  return runLifecycleAction(() =>
    container.mediaLibraryUseCase.inspectMediaSourceArchiveImpact({
      workspaceId,
      mediaSourceId,
    }),
  );
}

export function executeArchiveMediaSourceAction(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  mediaSourceId: string,
): Promise<LifecycleActionOutcome<ArchiveMediaSourceResultDto>> {
  return runLifecycleAction(() =>
    container.mediaLibraryUseCase.archiveMediaSource({
      workspaceId,
      mediaSourceId,
    }),
  );
}

export function executeRestoreMediaSourceAction(
  container: Pick<ApplicationContainer, 'mediaLibraryUseCase'>,
  workspaceId: string,
  mediaSourceId: string,
): Promise<LifecycleActionOutcome<RestoreMediaSourceResultDto>> {
  return runLifecycleAction(() =>
    container.mediaLibraryUseCase.restoreMediaSource({
      workspaceId,
      mediaSourceId,
    }),
  );
}

export interface TranscriptImportPreviewStepResult {
  readonly uiStatus: 'preview-ready' | 'warning-ack-required' | 'validation-failure';
  readonly parseResult: TranscriptParseResult | null;
  readonly error: TranscriptUiErrorState | null;
}

export async function executeTranscriptPreviewStep(
  container: Pick<ApplicationContainer, 'transcriptParserService'>,
  form: TranscriptImportFormState,
): Promise<TranscriptImportPreviewStepResult> {
  const inputCheck = buildTranscriptParserInput(form);
  if (!inputCheck.ok) {
    return {
      uiStatus: 'validation-failure',
      parseResult: null,
      error: inputCheck.error,
    };
  }

  try {
    const parseResult = await container.transcriptParserService.parse(
      inputCheck.input,
    );
    const supportCheck = isParsedPreviewSupportedForPersistence(parseResult);
    if (!supportCheck.ok) {
      return {
        uiStatus: 'validation-failure',
        parseResult,
        error: supportCheck.error,
      };
    }

    if (supportCheck.needsAcknowledgement && !form.acknowledgeWarnings) {
      const warningCodes = parseResult.warnings
        .filter((w) => classifyTranscriptWarning(w.code) !== 'informational')
        .map((w) => w.code);
      return {
        uiStatus: 'warning-ack-required',
        parseResult,
        error: {
          status: 'warning-ack-required',
          titleFa: 'تأیید هشدارهای ساختاری لازم است',
          messageFa:
            'این رونوشت دارای هشدارهای ساختاری است. پس از بررسی هشدارها، گزینه تأیید را فعال کنید تا ثبت نهایی مجاز شود.',
          code: 'WARNINGS_ACKNOWLEDGEMENT_REQUIRED',
          lineNumber: null,
          cueOrdinal: null,
          unacknowledgedWarningCodes: warningCodes,
          existingMediaSourceId: null,
          existingTranscriptId: null,
        },
      };
    }

    return {
      uiStatus: 'preview-ready',
      parseResult,
      error: null,
    };
  } catch (error) {
    return {
      uiStatus: 'validation-failure',
      parseResult: null,
      error: mapTranscriptImportError(error),
    };
  }
}

export interface TranscriptImportSubmitStepResult {
  readonly uiStatus:
    | 'success'
    | 'reused-existing'
    | 'warning-ack-required'
    | 'validation-failure'
    | 'import-failure';
  readonly result: TranscriptImportResultDto | null;
  readonly error: TranscriptUiErrorState | null;
}

export async function executeTranscriptImportStep(
  container: Pick<ApplicationContainer, 'transcriptImportUseCase'>,
  workspaceId: string,
  form: TranscriptImportFormState,
): Promise<TranscriptImportSubmitStepResult> {
  const dtoCheck = buildImportTranscriptInputDto(workspaceId, form);
  if (!dtoCheck.ok) {
    return {
      uiStatus: 'validation-failure',
      result: null,
      error: dtoCheck.error,
    };
  }

  try {
    const result = await container.transcriptImportUseCase.importTranscript(
      dtoCheck.dto,
    );
    return {
      uiStatus:
        result.status === 'reused-existing' ? 'reused-existing' : 'success',
      result,
      error: null,
    };
  } catch (error) {
    const mapped = mapTranscriptImportError(error);
    return {
      uiStatus: mapped.status,
      result: null,
      error: mapped,
    };
  }
}

export async function runWithSubmissionLock<T>(
  lockRef: {current: boolean},
  task: () => Promise<T>,
): Promise<{readonly executed: true; readonly value: T} | {readonly executed: false}> {
  if (lockRef.current) {
    return {executed: false};
  }
  lockRef.current = true;
  try {
    const value = await task();
    return {executed: true, value};
  } finally {
    lockRef.current = false;
  }
}

