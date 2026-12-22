import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {
  classifyTranscriptWarning,
  getLearningErrorMessageFa,
  type TranscriptImportResultDto,
  type TranscriptParseResult,
} from '../../../application';
import type {
  DuplicateMediaSourcePolicy,
  DuplicateTranscriptPolicy,
  MediaSource,
  OnlineMediaEmbedSupport,
  Workspace,
} from '../../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  Input,
  LtrText,
  MaterialIcon,
  SegmentedTabs,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';
import {WorkspaceSessionGate} from '../../learning/WorkspaceSessionGate';
import {
  createInitialTranscriptImportFormState,
  executeTranscriptImportStep,
  executeTranscriptPreviewStep,
  getMediaKindLabelFa,
  getTranscriptFormatLabelFa,
  getWarningCategoryLabelFa,
  getWarningExplanationFa,
  resolveImportMediaSourceQueryParam,
  runWithSubmissionLock,
  type ImportQueryMediaSourceResolution,
  type MediaTargetSelectionMode,
  type TranscriptFormatOption,
  type TranscriptImportFormState,
  type TranscriptImportUiStatus,
  type TranscriptInputSourceMode,
  type TranscriptUiErrorState,
} from '../transcriptImportHelpers';
import {TranscriptSegmentsPreview} from './TranscriptSegmentsPreview';

const TARGET_MODE_TABS = [
  {id: 'pasted-transcript' as const, label: 'متن مستقل'},
  {id: 'online-url' as const, label: 'لینک رسانه آنلاین'},
  {id: 'local-media' as const, label: 'فایل رسانه محلی'},
  {id: 'attach-to-existing' as const, label: 'نسخه روی منبع موجود'},
];

const INPUT_SOURCE_TABS = [
  {id: 'paste' as const, label: 'چسباندن یا تایپ متن'},
  {id: 'file' as const, label: 'انتخاب فایل (TXT / SRT / VTT)'},
];

const FORMAT_OPTIONS: ReadonlyArray<{
  readonly id: TranscriptFormatOption;
  readonly label: string;
}> = [
  {id: 'auto', label: 'تشخیص خودکار'},
  {id: 'plain', label: 'متن ساده (PLAIN)'},
  {id: 'txt', label: 'فایل متنی (TXT)'},
  {id: 'srt', label: 'زیرنویس SRT'},
  {id: 'vtt', label: 'زیرنویس WebVTT'},
];

const DUPLICATE_MEDIA_POLICIES: ReadonlyArray<{
  readonly id: DuplicateMediaSourcePolicy;
  readonly label: string;
}> = [
  {id: 'reuse-active', label: 'استفاده مجدد از منبع فعال موجود'},
  {id: 'create-separate', label: 'ایجاد منبع رسانه جداگانه'},
  {id: 'reject', label: 'جلوگیری و نمایش خطا در صورت تکرار'},
];

const DUPLICATE_TRANSCRIPT_POLICIES: ReadonlyArray<{
  readonly id: DuplicateTranscriptPolicy;
  readonly label: string;
}> = [
  {id: 'return-existing', label: 'بازگردانی رونوشت یکسان موجود'},
  {id: 'reject', label: 'جلوگیری و نمایش خطا در صورت تکرار محتوا'},
];

function getUiStatusLabelFa(status: TranscriptImportUiStatus): string {
  switch (status) {
    case 'idle':
      return 'آماده دریافت ورودی';
    case 'reading-file':
      return 'در حال خواندن فایل از دستگاه';
    case 'parsing':
      return 'در حال بررسی و تجزیه رونوشت';
    case 'preview-ready':
      return 'پیش‌نمایش آماده ثبت نهایی';
    case 'warning-ack-required':
      return 'نیازمند تأیید هشدارهای ساختاری';
    case 'importing':
      return 'در حال ذخیره‌سازی اتمیک در حافظه محلی';
    case 'success':
      return 'رونوشت با موفقیت ثبت شد';
    case 'reused-existing':
      return 'رونوشت یکسان موجود بازیابی شد';
    case 'validation-failure':
      return 'خطای اعتبارسنجی ورودی';
    case 'import-failure':
      return 'خطا در ثبت رونوشت';
  }
}

function MediaImportWorkspaceContent({
  workspace,
}: {
  readonly workspace: Workspace;
}) {
  const {container} = useAppContainer();
  const [searchParams, setSearchParams] = useSearchParams();

  const [form, setForm] = useState<TranscriptImportFormState>(() =>
    createInitialTranscriptImportFormState(),
  );
  const [uiStatus, setUiStatus] = useState<TranscriptImportUiStatus>('idle');
  const [previewResult, setPreviewResult] =
    useState<TranscriptParseResult | null>(null);
  const [importResult, setImportResult] =
    useState<TranscriptImportResultDto | null>(null);
  const [uiError, setUiError] = useState<TranscriptUiErrorState | null>(null);

  const [activeMediaSources, setActiveMediaSources] = useState<
    readonly MediaSource[]
  >([]);
  const [mediaLoadErrorFa, setMediaLoadErrorFa] = useState<string | null>(null);
  const [isLoadingMediaSources, setIsLoadingMediaSources] = useState(true);
  const [querySourceResolutionState, setQuerySourceResolutionState] = useState<{
    readonly queriedId: string;
    readonly resolution: ImportQueryMediaSourceResolution;
  } | null>(null);

  const transcriptFileInputRef = useRef<HTMLInputElement | null>(null);
  const localMediaFileInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);

  const requestedMediaSourceId = searchParams.get('mediaSourceId');
  const trimmedRequestedMediaSourceId = requestedMediaSourceId?.trim() ?? '';
  const isResolvingQuerySource =
    trimmedRequestedMediaSourceId.length > 0 &&
    (querySourceResolutionState === null ||
      querySourceResolutionState.queriedId !== trimmedRequestedMediaSourceId);
  const querySourceResolution: ImportQueryMediaSourceResolution =
    trimmedRequestedMediaSourceId.length === 0 ||
    querySourceResolutionState === null ||
    querySourceResolutionState.queriedId !== trimmedRequestedMediaSourceId
      ? {status: 'none'}
      : querySourceResolutionState.resolution;

  const isBusy =
    uiStatus === 'reading-file' ||
    uiStatus === 'parsing' ||
    uiStatus === 'importing';

  const loadActiveMediaSources = async () => {
    setIsLoadingMediaSources(true);
    setMediaLoadErrorFa(null);
    try {
      const list =
        await container.mediaLibraryUseCase.listActiveMediaSources(
          workspace.id,
        );
      setActiveMediaSources(list);
      setForm((prev) => {
        if (
          prev.selectedExistingMediaSourceId.length > 0 &&
          list.some((m) => m.id === prev.selectedExistingMediaSourceId)
        ) {
          return prev;
        }
        return {
          ...prev,
          selectedExistingMediaSourceId: list[0]?.id ?? '',
        };
      });
    } catch (error) {
      setMediaLoadErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsLoadingMediaSources(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void container.mediaLibraryUseCase
      .listActiveMediaSources(workspace.id)
      .then((list) => {
        if (cancelled) {
          return;
        }
        setActiveMediaSources(list);
        setMediaLoadErrorFa(null);
        setForm((prev) => {
          if (
            prev.selectedExistingMediaSourceId.length > 0 &&
            list.some((m) => m.id === prev.selectedExistingMediaSourceId)
          ) {
            return prev;
          }
          return {
            ...prev,
            selectedExistingMediaSourceId: list[0]?.id ?? '',
          };
        });
        setIsLoadingMediaSources(false);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setMediaLoadErrorFa(getLearningErrorMessageFa(error));
        setIsLoadingMediaSources(false);
      });
    return () => {
      cancelled = true;
    };
  }, [container.mediaLibraryUseCase, workspace.id]);

  useEffect(() => {
    if (trimmedRequestedMediaSourceId.length === 0) {
      return;
    }

    let cancelled = false;
    void resolveImportMediaSourceQueryParam(
      container,
      workspace.id,
      trimmedRequestedMediaSourceId,
    ).then((resolution) => {
      if (cancelled) {
        return;
      }
      setQuerySourceResolutionState({
        queriedId: trimmedRequestedMediaSourceId,
        resolution,
      });

      if (resolution.status === 'valid-active') {
        setActiveMediaSources((prev) =>
          prev.some((item) => item.id === resolution.mediaSource.id)
            ? prev
            : [resolution.mediaSource, ...prev],
        );
        setForm((prev) => ({
          ...prev,
          targetMode: 'attach-to-existing',
          selectedExistingMediaSourceId: resolution.mediaSource.id,
        }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [container, workspace.id, trimmedRequestedMediaSourceId]);

  const clearPreviewAndOutcome = () => {
    setPreviewResult(null);
    setImportResult(null);
    setUiError(null);
    setUiStatus('idle');
  };

  const handleTargetModeChange = (nextMode: MediaTargetSelectionMode) => {
    if (isBusy) {
      return;
    }
    setForm((prev) => ({
      ...prev,
      targetMode: nextMode,
      selectedExistingMediaSourceId:
        nextMode === 'attach-to-existing' &&
        prev.selectedExistingMediaSourceId.length === 0
          ? (activeMediaSources[0]?.id ?? '')
          : prev.selectedExistingMediaSourceId,
    }));
    setUiError(null);
    setImportResult(null);
  };

  const handleInputSourceChange = (nextSource: TranscriptInputSourceMode) => {
    if (isBusy) {
      return;
    }
    setForm((prev) => ({
      ...prev,
      inputSourceMode: nextSource,
      acknowledgeWarnings: false,
    }));
    clearPreviewAndOutcome();
  };

  const handleTranscriptFileChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || isBusy) {
      return;
    }

    setUiStatus('reading-file');
    setUiError(null);
    setImportResult(null);
    setPreviewResult(null);

    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      setForm((prev) => ({
        ...prev,
        inputSourceMode: 'file',
        selectedTranscriptFile: {
          name: file.name,
          byteSize: file.size,
          bytes,
        },
        mediaTitle:
          prev.mediaTitle.trim().length > 0
            ? prev.mediaTitle
            : file.name.replace(/\.[^.]+$/, ''),
        acknowledgeWarnings: false,
      }));
      setUiStatus('idle');
    } catch {
      setUiStatus('validation-failure');
      setUiError({
        status: 'validation-failure',
        titleFa: 'خواندن فایل ناموفق بود',
        messageFa:
          'مرورگر نتوانست محتوای فایل انتخاب‌شده را بخواند. لطفاً دوباره تلاش کنید.',
        code: 'FILE_READ_FAILED',
        lineNumber: null,
        cueOrdinal: null,
        unacknowledgedWarningCodes: [],
        existingMediaSourceId: null,
        existingTranscriptId: null,
      });
    }
  };

  const handleLocalMediaFileChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || isBusy) {
      return;
    }

    setForm((prev) => ({
      ...prev,
      selectedLocalMedia: {
        name: file.name,
        byteSize: file.size,
        mimeType: file.type.trim().length > 0 ? file.type : null,
        file,
      },
      mediaTitle:
        prev.mediaTitle.trim().length > 0
          ? prev.mediaTitle
          : file.name.replace(/\.[^.]+$/, ''),
    }));
    setUiError(null);
    setImportResult(null);
  };

  const handlePreview = async () => {
    if (isBusy || submitLockRef.current) {
      return;
    }

    setUiStatus('parsing');
    setUiError(null);
    setImportResult(null);

    const outcome = await executeTranscriptPreviewStep(container, form);
    setPreviewResult(outcome.parseResult);
    setUiError(outcome.error);
    setUiStatus(outcome.uiStatus);
  };

  const handleSubmitImport = async (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) {
      return;
    }

    await runWithSubmissionLock(submitLockRef, async () => {
      setUiStatus('importing');
      setUiError(null);
      setImportResult(null);

      const outcome = await executeTranscriptImportStep(
        container,
        workspace.id,
        form,
      );

      if (outcome.result !== null) {
        setImportResult(outcome.result);
        setUiStatus(outcome.uiStatus);
        setUiError(null);
        void loadActiveMediaSources();
      } else {
        setUiError(outcome.error);
        setUiStatus(outcome.uiStatus);
      }
    });
  };

  const handleCancelAndReset = () => {
    if (isBusy || submitLockRef.current) {
      return;
    }
    setForm(createInitialTranscriptImportFormState());
    setPreviewResult(null);
    setImportResult(null);
    setUiError(null);
    setUiStatus('idle');
    setQuerySourceResolutionState(null);
    if (requestedMediaSourceId !== null) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('mediaSourceId');
      setSearchParams(nextParams, {replace: true});
    }
    void loadActiveMediaSources();
  };

  const handleAcknowledgeChange = (checked: boolean) => {
    setForm((prev) => ({...prev, acknowledgeWarnings: checked}));
    if (
      checked &&
      uiStatus === 'warning-ack-required' &&
      previewResult !== null
    ) {
      setUiStatus('preview-ready');
      setUiError(null);
    } else if (!checked && uiStatus === 'preview-ready' && previewResult !== null) {
      const needsAck = previewResult.warnings.some(
        (w) => classifyTranscriptWarning(w.code) !== 'informational',
      );
      if (needsAck) {
        setUiStatus('warning-ack-required');
      }
    }
  };

  const previewWarnings = useMemo(
    () => previewResult?.warnings ?? [],
    [previewResult],
  );

  const hasStructuralPreviewWarnings = useMemo(
    () =>
      previewWarnings.some(
        (w) => classifyTranscriptWarning(w.code) !== 'informational',
      ),
    [previewWarnings],
  );

  return (
    <div className="flex flex-col gap-6">
      <Card tone="ivory" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-primary-brown text-ivory flex items-center justify-center shrink-0">
              <MaterialIcon name="add_circle" className="text-[22px]" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <h1 className="text-xl font-bold text-deep-brown">
                  مرکز بارگذاری و ثبت رونوشت
                </h1>
                <LtrText className="text-xs font-medium text-ink-secondary">
                  Transcript Import Center
                </LtrText>
              </div>
              <p className="text-xs sm:text-sm text-ink-variant leading-relaxed">
                وارد کردن متن ساده، فایل‌های <LtrText mono>TXT</LtrText>،{' '}
                <LtrText mono>SRT</LtrText> و <LtrText mono>VTT</LtrText> و
                ذخیره‌سازی اتمیک در فضای کار محلی بدون ارسال فایل به سرور.
              </p>
            </div>
          </div>

          <Link
            to={APP_ROUTES.QUEUE}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            <MaterialIcon name="list_alt" className="text-[18px]" />
            <span>فهرست رونوشت‌های ذخیره‌شده</span>
          </Link>
        </div>

        <div className="pt-2 border-t border-warm-border flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
          <span>وضعیت فعلی:</span>
          <span className="font-semibold text-deep-brown">
            {getUiStatusLabelFa(uiStatus)}
          </span>
          <span aria-hidden="true">·</span>
          <span>زبان ذخیره‌سازی فعلی:</span>
          <LtrText mono className="font-semibold text-primary-brown">
            en
          </LtrText>
          <span aria-hidden="true">·</span>
          <span>فضای کار:</span>
          <span className="font-medium text-deep-brown">{workspace.name}</span>
        </div>
      </Card>

      <form onSubmit={(event) => void handleSubmitImport(event)} className="flex flex-col gap-6">
        {/* Step 1: Media Source Selection */}
        <Card tone="ivory" className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-deep-brown">
              ۱. انتخاب منبع رسانه یا متن
            </h2>
            <p className="text-xs text-ink-variant">
              مشخص کنید این رونوشت به یک متن مستقل جدید، لینک رسانه آنلاین، فایل
              محلی یا منبع موجود متصل شود.
            </p>
          </div>

          <SegmentedTabs
            ariaLabel="نوع منبع رسانه"
            options={TARGET_MODE_TABS}
            value={form.targetMode}
            onChange={handleTargetModeChange}
          />

          {isResolvingQuerySource && (
            <StateNotice
              tone="info"
              title="در حال بررسی منبع انتخاب‌شده"
              message="در حال بررسی اعتبار و وضعیت بایگانی منبع رسانه انتخاب‌شده..."
            />
          )}

          {!isResolvingQuerySource &&
            querySourceResolution.status === 'valid-active' && (
              <StateNotice
                tone="info"
                title="منبع رسانه برای نسخه جدید انتخاب شد"
                message={`حالت «نسخه روی منبع موجود» برای منبع «${querySourceResolution.mediaSource.title}» پیش‌انتخاب شده است.`}
              />
            )}

          {!isResolvingQuerySource &&
            (querySourceResolution.status === 'archived' ||
              querySourceResolution.status === 'unavailable') && (
              <StateNotice
                tone="error"
                title={
                  querySourceResolution.status === 'archived'
                    ? 'امکان افزودن نسخه به منبع بایگانی‌شده وجود ندارد'
                    : 'منبع رسانه درخواستی در دسترس نیست'
                }
                message={querySourceResolution.messageFa}
                action={
                  <Link
                    to={APP_ROUTES.QUEUE}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-ivory border border-warm-border hover:bg-beige text-deep-brown text-xs font-semibold whitespace-nowrap transition-colors"
                  >
                    <span>بازگشت به فهرست</span>
                  </Link>
                }
              />
            )}

          {form.targetMode === 'pasted-transcript' && (
            <div className="space-y-3 pt-1">
              <Input
                id="import-pasted-title"
                label="عنوان متن یا درس"
                placeholder="مثال: گفت‌وگوی روزمره شماره ۱"
                value={form.mediaTitle}
                disabled={isBusy}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    mediaTitle: event.target.value,
                  }))
                }
              />
              <p className="text-xs text-ink-secondary">
                برای رونوشت‌های مستقل، هر ثبت جدید یک منبع رسانه مجزا ایجاد
                می‌کند تا تاریخچه درس‌های چسبانده‌شده با هم ادغام نشود.
              </p>
            </div>
          )}

          {form.targetMode === 'online-url' && (
            <div className="space-y-4 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  id="import-online-title"
                  label="عنوان منبع رسانه"
                  placeholder="مثال: TED Talk — Habit Loops"
                  value={form.mediaTitle}
                  disabled={isBusy}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      mediaTitle: event.target.value,
                    }))
                  }
                />
                <Input
                  id="import-online-provider"
                  label="نام ارائه‌دهنده"
                  ltr
                  placeholder="YouTube"
                  value={form.providerName}
                  disabled={isBusy}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      providerName: event.target.value,
                    }))
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  id="import-online-url"
                  label="نشانی رسانه آنلاین (HTTP/HTTPS)"
                  ltr
                  placeholder="https://example.com/watch?v=42"
                  value={form.sourceUrl}
                  disabled={isBusy}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      sourceUrl: event.target.value,
                    }))
                  }
                />
                <Input
                  id="import-online-external-id"
                  label="شناسه خارجی رسانه (اختیاری)"
                  ltr
                  placeholder="ep-42"
                  value={form.externalMediaId}
                  disabled={isBusy}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      externalMediaId: event.target.value,
                    }))
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="import-online-embed-support"
                    className="text-xs font-semibold text-ink-variant"
                  >
                    وضعیت پخش‌کننده آنلاین
                  </label>
                  <select
                    id="import-online-embed-support"
                    value={form.embedSupport}
                    disabled={isBusy}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        embedSupport: event.target
                          .value as OnlineMediaEmbedSupport,
                      }))
                    }
                    className="w-full min-h-[48px] px-3.5 rounded-xl bg-ivory border border-warm-border text-sm text-ink-primary focus:outline-none focus:border-caramel"
                  >
                    <option value="external-link-only">
                      فقط لینک خارجی
                    </option>
                    <option value="embedded-player">
                      پشتیبانی از پخش‌کننده تعبیه‌شده
                    </option>
                  </select>
                </div>

                {form.embedSupport === 'embedded-player' && (
                  <Input
                    id="import-online-embed-url"
                    label="نشانی پخش‌کننده تعبیه‌شده (اختیاری)"
                    ltr
                    placeholder="https://example.com/embed/42"
                    value={form.embedUrl}
                    disabled={isBusy}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        embedUrl: event.target.value,
                      }))
                    }
                  />
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="import-online-duplicate-policy"
                  className="text-xs font-semibold text-ink-variant"
                >
                  سیاست برخورد با نشانی تکراری
                </label>
                <select
                  id="import-online-duplicate-policy"
                  value={form.onDuplicateMediaSource}
                  disabled={isBusy}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      onDuplicateMediaSource: event.target
                        .value as DuplicateMediaSourcePolicy,
                    }))
                  }
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-ivory border border-warm-border text-sm text-ink-primary focus:outline-none focus:border-caramel"
                >
                  {DUPLICATE_MEDIA_POLICIES.map((policy) => (
                    <option key={policy.id} value={policy.id}>
                      {policy.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {form.targetMode === 'local-media' && (
            <div className="space-y-4 pt-1">
              <Input
                id="import-local-media-title"
                label="عنوان فایل رسانه محلی"
                placeholder="مثال: فایل صوتی درس ۵"
                value={form.mediaTitle}
                disabled={isBusy}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    mediaTitle: event.target.value,
                  }))
                }
              />

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-warm-border bg-surface-low">
                <div className="space-y-1 min-w-0">
                  <p className="text-xs font-semibold text-deep-brown">
                    انتخاب فایل صوتی یا ویدیویی محلی (بدون آپلود به سرور)
                  </p>
                  <p className="text-xs text-ink-secondary">
                    {form.selectedLocalMedia !== null ? (
                      <>
                        فایل انتخاب‌شده:{' '}
                        <LtrText mono className="text-deep-brown font-medium">
                          {form.selectedLocalMedia.name}
                        </LtrText>{' '}
                        · اندازه:{' '}
                        <span className="tabular-nums">
                          {toPersianDigits(form.selectedLocalMedia.byteSize)} بایت
                        </span>
                      </>
                    ) : (
                      'برای تطبیق دقیق با اندازه بایت و اثرانگشت محلی (SHA-256 جزئی)، فایل را انتخاب کنید.'
                    )}
                  </p>
                </div>
                <div className="shrink-0">
                  <input
                    ref={localMediaFileInputRef}
                    type="file"
                    accept="audio/*,video/*"
                    className="hidden"
                    aria-label="انتخاب فایل رسانه محلی"
                    onChange={handleLocalMediaFileChange}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => localMediaFileInputRef.current?.click()}
                  >
                    <MaterialIcon name="audio_file" className="text-[18px]" />
                    <span>انتخاب فایل محلی</span>
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="import-local-duplicate-policy"
                  className="text-xs font-semibold text-ink-variant"
                >
                  سیاست برخورد با فایل محلی تکراری (بر اساس اثرانگشت و اندازه)
                </label>
                <select
                  id="import-local-duplicate-policy"
                  value={form.onDuplicateMediaSource}
                  disabled={isBusy}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      onDuplicateMediaSource: event.target
                        .value as DuplicateMediaSourcePolicy,
                    }))
                  }
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-ivory border border-warm-border text-sm text-ink-primary focus:outline-none focus:border-caramel"
                >
                  {DUPLICATE_MEDIA_POLICIES.map((policy) => (
                    <option key={policy.id} value={policy.id}>
                      {policy.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {form.targetMode === 'attach-to-existing' && (
            <div className="space-y-3 pt-1">
              {mediaLoadErrorFa !== null && (
                <StateNotice
                  tone="error"
                  title="خطا در بارگذاری منابع رسانه"
                  message={mediaLoadErrorFa}
                />
              )}

              {isLoadingMediaSources ? (
                <p className="text-xs text-ink-secondary">
                  در حال دریافت فهرست منابع رسانه فعال...
                </p>
              ) : activeMediaSources.length === 0 ? (
                <StateNotice
                  tone="info"
                  title="هنوز منبع رسانه فعالی ثبت نشده است"
                  message="ابتدا یک رونوشت با منبع جدید ثبت کنید؛ پس از آن می‌توانید نسخه‌های بعدی را به همان منبع اضافه کنید."
                />
              ) : (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="import-existing-media-select"
                    className="text-xs font-semibold text-ink-variant"
                  >
                    انتخاب منبع رسانه فعال برای افزودن نسخه رونوشت
                  </label>
                  <select
                    id="import-existing-media-select"
                    value={form.selectedExistingMediaSourceId}
                    disabled={isBusy}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        selectedExistingMediaSourceId: event.target.value,
                      }))
                    }
                    className="w-full min-h-[48px] px-3.5 rounded-xl bg-ivory border border-warm-border text-sm text-ink-primary focus:outline-none focus:border-caramel"
                  >
                    {activeMediaSources.map((source) => (
                      <option key={source.id} value={source.id}>
                        {source.title} ({getMediaKindLabelFa(source.kind)})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </Card>

        {/* Step 2: Transcript Content, Format, Language & Policy */}
        <Card tone="ivory" className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-deep-brown">
              ۲. متن رونوشت و تنظیمات ورود
            </h2>
            <p className="text-xs text-ink-variant">
              رونوشت را مستقیماً وارد کنید یا فایل محلی{' '}
              <LtrText mono>TXT / SRT / VTT</LtrText> را بخوانید.
            </p>
          </div>

          <SegmentedTabs
            ariaLabel="روش ورود رونوشت"
            options={INPUT_SOURCE_TABS}
            value={form.inputSourceMode}
            onChange={handleInputSourceChange}
          />

          {form.inputSourceMode === 'paste' ? (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="import-transcript-textarea"
                className="text-xs font-semibold text-ink-variant"
              >
                متن رونوشت یا زیرنویس (جهت چپ‌به‌راست)
              </label>
              <textarea
                id="import-transcript-textarea"
                dir="ltr"
                style={{unicodeBidi: 'isolate'}}
                rows={8}
                disabled={isBusy}
                value={form.pastedText}
                onChange={(event) => {
                  const nextText = event.target.value;
                  setForm((prev) => ({
                    ...prev,
                    pastedText: nextText,
                    acknowledgeWarnings: false,
                  }));
                  if (previewResult !== null || uiError !== null) {
                    clearPreviewAndOutcome();
                  }
                }}
                placeholder={
                  '1\n00:00:01,000 --> 00:00:03,500\nAlice: Hello and welcome to LexiFlow.'
                }
                className="w-full rounded-xl bg-ivory border border-warm-border px-3.5 py-3 text-sm font-mono text-ink-primary placeholder:text-ink-secondary/60 focus:outline-none focus:border-caramel focus:ring-2 focus:ring-caramel/30 leading-relaxed"
              />
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-warm-border bg-surface-low">
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-semibold text-deep-brown">
                  خواندن فایل رونوشت از دستگاه
                </p>
                <p className="text-xs text-ink-secondary">
                  {form.selectedTranscriptFile !== null ? (
                    <>
                      فایل آماده:{' '}
                      <LtrText mono className="text-deep-brown font-semibold">
                        {form.selectedTranscriptFile.name}
                      </LtrText>{' '}
                      ·{' '}
                      <span className="tabular-nums">
                        {toPersianDigits(form.selectedTranscriptFile.byteSize)}{' '}
                        بایت
                      </span>
                    </>
                  ) : (
                    'فایل‌های متنی و زیرنویس (.txt، .srt، .vtt) با پشتیبانی از UTF-8 و UTF-16 در مرورگر خوانده می‌شوند.'
                  )}
                </p>
              </div>
              <div className="shrink-0">
                <input
                  ref={transcriptFileInputRef}
                  type="file"
                  accept=".txt,.srt,.vtt,text/plain,text/vtt,application/x-subrip"
                  className="hidden"
                  aria-label="انتخاب فایل رونوشت"
                  onChange={(event) => void handleTranscriptFileChange(event)}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => transcriptFileInputRef.current?.click()}
                >
                  <MaterialIcon name="upload_file" className="text-[18px]" />
                  <span>
                    {uiStatus === 'reading-file'
                      ? 'در حال خواندن...'
                      : 'انتخاب فایل رونوشت'}
                  </span>
                </Button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="import-format-select"
                className="text-xs font-semibold text-ink-variant"
              >
                فرمت ورودی
              </label>
              <select
                id="import-format-select"
                value={form.formatOption}
                disabled={isBusy}
                onChange={(event) => {
                  const nextFormat = event.target.value as TranscriptFormatOption;
                  setForm((prev) => ({
                    ...prev,
                    formatOption: nextFormat,
                    acknowledgeWarnings: false,
                  }));
                  if (previewResult !== null || uiError !== null) {
                    clearPreviewAndOutcome();
                  }
                }}
                className="w-full min-h-[48px] px-3.5 rounded-xl bg-ivory border border-warm-border text-sm text-ink-primary focus:outline-none focus:border-caramel"
              >
                {FORMAT_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <Input
              id="import-language-input"
              label="کد زبان رونوشت (BCP-47)"
              ltr
              placeholder="en"
              value={form.languageInput}
              disabled={isBusy}
              onChange={(event) => {
                setForm((prev) => ({
                  ...prev,
                  languageInput: event.target.value,
                }));
                if (previewResult !== null || uiError !== null) {
                  clearPreviewAndOutcome();
                }
              }}
            />

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="import-duplicate-transcript-policy"
                className="text-xs font-semibold text-ink-variant"
              >
                سیاست تکرار محتوای رونوشت
              </label>
              <select
                id="import-duplicate-transcript-policy"
                value={form.onDuplicateTranscript}
                disabled={isBusy}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    onDuplicateTranscript: event.target
                      .value as DuplicateTranscriptPolicy,
                  }))
                }
                className="w-full min-h-[48px] px-3.5 rounded-xl bg-ivory border border-warm-border text-sm text-ink-primary focus:outline-none focus:border-caramel"
              >
                {DUPLICATE_TRANSCRIPT_POLICIES.map((policy) => (
                  <option key={policy.id} value={policy.id}>
                    {policy.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="inline-flex items-center gap-2.5 text-xs text-ink-variant cursor-pointer select-none">
            <input
              type="checkbox"
              checked={form.isActiveVersion}
              disabled={isBusy}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  isActiveVersion: event.target.checked,
                }))
              }
              className="w-4 h-4 accent-primary-brown"
            />
            <span>تنظیم این رونوشت به‌عنوان نسخه فعال منبع رسانه</span>
          </label>

          {/* Action Buttons */}
          <div className="pt-2 border-t border-warm-border flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={() => void handlePreview()}
            >
              <MaterialIcon name="preview" className="text-[18px]" />
              <span>
                {uiStatus === 'parsing'
                  ? 'در حال بررسی...'
                  : 'بررسی و پیش‌نمایش'}
              </span>
            </Button>

            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isBusy}
            >
              <MaterialIcon name="save" className="text-[18px]" />
              <span>
                {uiStatus === 'importing'
                  ? 'در حال ثبت در حافظه محلی...'
                  : 'تأیید و ثبت رونوشت'}
              </span>
            </Button>

            <Button
              variant="ghost"
              size="md"
              disabled={isBusy}
              onClick={handleCancelAndReset}
            >
              <MaterialIcon name="close" className="text-[18px]" />
              <span>انصراف و بازنشانی</span>
            </Button>
          </div>
        </Card>
      </form>

      {/* Errors & Structural Warning Gate */}
      {uiError !== null && (
        <Card tone="ivory" className="space-y-3">
          <StateNotice
            tone={
              uiError.status === 'warning-ack-required' ? 'warning' : 'error'
            }
            title={uiError.titleFa}
            message={uiError.messageFa}
          />
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
            <span>کد خطا:</span>
            <LtrText mono className="font-semibold text-deep-brown">
              {uiError.code}
            </LtrText>
            {uiError.lineNumber !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>خط {toPersianDigits(uiError.lineNumber)}</span>
              </>
            )}
            {uiError.cueOrdinal !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>بخش {toPersianDigits(uiError.cueOrdinal)}</span>
              </>
            )}
            {uiError.existingMediaSourceId !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>شناسه منبع موجود:</span>
                <LtrText mono>{uiError.existingMediaSourceId}</LtrText>
              </>
            )}
            {uiError.existingTranscriptId !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>شناسه رونوشت موجود:</span>
                <LtrText mono>{uiError.existingTranscriptId}</LtrText>
              </>
            )}
          </div>

          {uiError.status === 'warning-ack-required' &&
            previewResult === null && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-warm-border bg-surface-low text-xs text-deep-brown cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.acknowledgeWarnings}
                  disabled={isBusy}
                  onChange={(event) =>
                    handleAcknowledgeChange(event.target.checked)
                  }
                  className="mt-0.5 w-4 h-4 accent-primary-brown shrink-0"
                />
                <span>
                  هشدارهای ساختاری (
                  <LtrText mono>
                    {uiError.unacknowledgedWarningCodes.join(', ')}
                  </LtrText>
                  ) را بررسی کردم و ثبت رونوشت را تأیید می‌کنم.
                </span>
              </label>
            )}
        </Card>
      )}

      {/* Preview Panel */}
      {previewResult !== null && (
        <Card tone="ivory" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-base font-bold text-deep-brown">
              پیش‌نمایش ساختار رونوشت
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
              <span>{getTranscriptFormatLabelFa(previewResult.detectedFormat)}</span>
              <span aria-hidden="true">·</span>
              <span>
                زبان: <LtrText mono>{previewResult.language}</LtrText>
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {toPersianDigits(previewResult.segments.length)} بخش
              </span>
              <span aria-hidden="true">·</span>
              <LtrText mono className="text-[11px]">
                {previewResult.contentHash.slice(0, 32)}…
              </LtrText>
            </div>
          </div>

          {previewWarnings.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-deep-brown">
                هشدارها و گزارش‌های تجزیه ({toPersianDigits(previewWarnings.length)})
              </h3>
              <ul className="space-y-2">
                {previewWarnings.map((warning, idx) => {
                  const isStructural =
                    classifyTranscriptWarning(warning.code) !== 'informational';
                  return (
                    <li
                      key={`${warning.code}-${idx}`}
                      className="p-3 rounded-xl border border-warm-border bg-surface-low text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <MaterialIcon
                          name={isStructural ? 'warning' : 'info'}
                          className={`text-[16px] ${
                            isStructural
                              ? 'text-semantic-warning'
                              : 'text-medium-brown'
                          }`}
                        />
                        <span className="font-semibold text-deep-brown">
                          {getWarningCategoryLabelFa(warning.code)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <LtrText mono className="text-[11px] text-ink-secondary">
                          {warning.code}
                        </LtrText>
                        {warning.lineNumber !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>خط {toPersianDigits(warning.lineNumber)}</span>
                          </>
                        )}
                        {warning.cueOrdinal !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>بخش {toPersianDigits(warning.cueOrdinal)}</span>
                          </>
                        )}
                      </div>
                      <p className="text-ink-variant leading-relaxed">
                        {getWarningExplanationFa(warning)}
                      </p>
                    </li>
                  );
                })}
              </ul>

              {hasStructuralPreviewWarnings && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-warm-border bg-warning-surface text-xs text-warning-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.acknowledgeWarnings}
                    disabled={isBusy}
                    onChange={(event) =>
                      handleAcknowledgeChange(event.target.checked)
                    }
                    className="mt-0.5 w-4 h-4 accent-primary-brown shrink-0"
                  />
                  <span className="font-medium leading-relaxed">
                    هشدارهای ساختاری فوق را بررسی کردم و ثبت رونوشت را تأیید
                    می‌کنم.
                  </span>
                </label>
              )}
            </div>
          )}

          <TranscriptSegmentsPreview segments={previewResult.segments} />
        </Card>
      )}

      {/* Success / Reused-Existing Outcome */}
      {importResult !== null &&
        (uiStatus === 'success' || uiStatus === 'reused-existing') && (
          <Card tone="ivory" className="space-y-4">
            <StateNotice
              tone={uiStatus === 'success' ? 'success' : 'info'}
              title={
                uiStatus === 'success'
                  ? 'رونوشت با موفقیت ذخیره شد'
                  : 'رونوشت یکسان موجود بازیابی شد'
              }
              message={
                uiStatus === 'success'
                  ? `منبع «${importResult.mediaSource.title}» و نسخه ${toPersianDigits(importResult.transcript.versionNumber)} با ${toPersianDigits(importResult.segments.length)} بخش به‌صورت اتمیک در پایگاه‌داده محلی ثبت شدند.`
                  : `رونوشت با محتوای یکسان برای «${importResult.mediaSource.title}» (نسخه ${toPersianDigits(importResult.transcript.versionNumber)}) از پیش وجود داشت و بدون ایجاد رکورد تکراری بازگردانی شد.`
              }
              action={
                <Link
                  to={APP_ROUTES.QUEUE}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-primary-brown hover:bg-deep-brown text-ivory text-xs font-semibold whitespace-nowrap transition-colors"
                >
                  <span>مشاهده در فهرست</span>
                  <MaterialIcon name="arrow_back" className="text-[16px]" />
                </Link>
              }
            />

            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
              <span>وضعیت ثبت:</span>
              <LtrText mono className="font-semibold text-deep-brown">
                {importResult.status}
              </LtrText>
              <span aria-hidden="true">·</span>
              <span>منبع:</span>
              <span className="font-medium text-deep-brown">
                {importResult.mediaSource.title}
              </span>
              <span aria-hidden="true">·</span>
              <span>نسخه:</span>
              <span className="tabular-nums font-medium text-deep-brown">
                {toPersianDigits(importResult.transcript.versionNumber)}
              </span>
              <span aria-hidden="true">·</span>
              <span>فرمت:</span>
              <span>
                {getTranscriptFormatLabelFa(importResult.transcript.format)}
              </span>
              <span aria-hidden="true">·</span>
              <span>بخش‌ها:</span>
              <span className="tabular-nums font-medium text-deep-brown">
                {toPersianDigits(importResult.segments.length)}
              </span>
            </div>

            <TranscriptSegmentsPreview segments={importResult.segments} />
          </Card>
        )}
    </div>
  );
}

export function MediaImportWorkspace() {
  return (
    <WorkspaceSessionGate>
      {(workspace) => <MediaImportWorkspaceContent workspace={workspace} />}
    </WorkspaceSessionGate>
  );
}
