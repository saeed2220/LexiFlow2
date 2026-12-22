import {useRef, useState, type ChangeEvent} from 'react';
import type {
  BackupExportResult,
  BackupImportPreview,
  BackupImportResult,
} from '../../../application';
import {
  Button,
  Card,
  LtrText,
  MaterialIcon,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';

interface SelectedBackupState {
  readonly fileName: string;
  readonly rawJson: string;
  readonly preview: BackupImportPreview;
}

const VALIDATION_ERROR_LABELS: Readonly<Record<string, string>> = {
  MALFORMED_JSON: 'ساختار فایل JSON معتبر نیست',
  BACKUP_SIZE_LIMIT_EXCEEDED: 'حجم یا تعداد رکوردهای فایل از حد مجاز بیشتر است',
  UNSUPPORTED_FORMAT: 'فرمت فایل با پشتیبان LexiFlow2 مطابقت ندارد',
  UNSUPPORTED_FORMAT_VERSION: 'نسخه فرمت پشتیبان پشتیبانی نمی‌شود',
  UNSUPPORTED_APPLICATION: 'فایل متعلق به برنامه دیگری است',
  UNSUPPORTED_SCHEMA_VERSION: 'نسخه اسکیما در این نسخه پشتیبانی نمی‌شود',
  INVALID_METADATA: 'فراداده‌های فایل پشتیبان ناقص یا نامعتبر است',
  CHECKSUM_MISMATCH: 'کد یکپارچگی (Checksum) فایل با داده‌ها مطابقت ندارد',
  COUNT_MISMATCH: 'تعداد رکوردهای اعلام‌شده با محتوای فایل همخوانی ندارد',
  INVALID_RECORD: 'یک یا چند رکورد در فایل ساختار معتبر ندارند',
  BACKUP_EPOCH_INVALID: 'مقدار schedulingEpoch نامعتبر یا ناسازگار است',
  BACKUP_RESET_CHAIN_INVALID: 'زنجیره رویدادهای بازنشانی FSRS-6 معتبر نیست',
  BACKUP_SNAPSHOT_DIVERGENCE: 'وضعیت زمان‌بندی FSRS-6 با تاریخچه مرور همخوانی ندارد',
  DUPLICATE_ID: 'شناسه تکراری در رکوردهای فایل یافت شد',
  DUPLICATE_UNIQUE_KEY: 'کلید یکتای تکراری در فایل پشتیبان وجود دارد',
  DANGLING_REFERENCE: 'ارجاع به رکورد والد ناموجود در فایل یافت شد',
  CROSS_WORKSPACE_REFERENCE: 'ارجاع غیرمجاز بین دو فضای کار مختلف یافت شد',
  FORBIDDEN_SESSION_POINTER: 'فایل شامل نشانگر نشست سیستمی غیرمجاز است',
  FORBIDDEN_OWNERSHIP: 'حالت مالکیت رکورد در پشتیبان محلی مجاز نیست',
  FORBIDDEN_SECRET_MATERIAL: 'داده‌های حساس غیرمجاز در فایل شناسایی شد',
};

const CONFLICT_REASON_LABELS: Readonly<Record<string, string>> = {
  ID_CONTENT_MISMATCH: 'تفاوت محتوای رکورد با رکورد هم‌شناسه در حافظه محلی',
  DUPLICATE_LEXICAL_FORM: 'تعارض فرم نوشتاری یکتای واژه با داده محلی',
  DUPLICATE_VOCABULARY_SENSE: 'تعارض شماره معنا برای این واژه در فضای کار',
  DUPLICATE_ACTIVE_FLASHCARD: 'وجود فلش‌کارت فعال تکراری برای واژه و دسته',
  DUPLICATE_SCHEDULING_STATE: 'وجود وضعیت زمان‌بندی مجزا برای همین فلش‌کارت',
  REVIEW_LOG_ID_COLLISION: 'تعارض شناسه سابقه مرور با رکورد محلی',
  RESET_EVENT_ID_COLLISION: 'تعارض شناسه رویداد بازنشانی با داده محلی',
  RESET_EVENT_EPOCH_COLLISION: 'تعارض شماره دوره (Epoch) بازنشانی با داده محلی',
  EPOCH_MERGE_CONFLICT: 'تعارض ناسازگار دوره زمان‌بندی (Epoch) با حافظه محلی',
  ACCOUNT_OWNERSHIP_PROTECTED: 'محافظت از فضای کار دارای مالکیت حساب کاربری',
  PARENT_CONFLICT_OR_MISSING: 'رکورد والد مرتبط ناموجود یا دارای تعارض است',
  SESSION_INVARIANT_CONFLICT: 'تعارض با قوانین نشست و فضای کار فعال',
  DUPLICATE_TRANSCRIPT_VERSION: 'نسخه تکراری رونوشت با داده متفاوت',
  MULTIPLE_ACTIVE_TRANSCRIPTS: 'تعارض وجود بیش از یک رونوشت فعال برای یک منبع',
  IMMUTABLE_RECORD_MISMATCH: 'عدم تطابق با رکورد تاریخی غیرقابل‌تغییر',
  DANGLING_MEDIA_SOURCE_LINK: 'پیوند منبع رسانه به رکورد ناموجود یا متعارض',
  INVALID_OCCURRENCE_LINKAGE: 'پیوند شاهد متنی با بخش رونوشت معتبر نیست',
};

export function LocalBackupCard() {
  const {container} = useAppContainer();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [lastExport, setLastExport] = useState<BackupExportResult | null>(null);
  const [selectedBackup, setSelectedBackup] =
    useState<SelectedBackupState | null>(null);
  const [importResult, setImportResult] = useState<BackupImportResult | null>(
    null,
  );
  const [uiError, setUiError] = useState<string | null>(null);

  const isBusy = isExporting || isPreviewing || isImporting;

  const handleExport = async () => {
    setIsExporting(true);
    setUiError(null);
    try {
      const result = await container.localBackupUseCase.exportBackup();
      setLastExport(result);

      if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
        const blob = new Blob([result.json], {type: 'application/json'});
        const objectUrl = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = result.fileName;
          anchor.rel = 'noopener';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
    } catch (error) {
      setUiError(
        error instanceof Error
          ? error.message
          : 'خطا در تهیه خروجی پشتیبان محلی رخ داد.',
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    setIsPreviewing(true);
    setUiError(null);
    setImportResult(null);

    try {
      const rawJson = await file.text();
      const preview =
        await container.localBackupUseCase.previewImport(rawJson);
      setSelectedBackup({
        fileName: file.name,
        rawJson,
        preview,
      });
    } catch (error) {
      setSelectedBackup(null);
      setUiError(
        error instanceof Error
          ? error.message
          : 'خطا در خواندن یا بررسی فایل پشتیبان رخ داد.',
      );
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleConfirmImport = async () => {
    if (
      !selectedBackup ||
      !selectedBackup.preview.isValid ||
      !selectedBackup.preview.canImport
    ) {
      return;
    }

    setIsImporting(true);
    setUiError(null);

    try {
      const result = await container.localBackupUseCase.importBackup(
        selectedBackup.rawJson,
        {confirmed: true},
      );
      setImportResult(result);
      if (result.success) {
        const refreshedPreview =
          await container.localBackupUseCase.previewImport(
            selectedBackup.rawJson,
          );
        setSelectedBackup({
          ...selectedBackup,
          preview: refreshedPreview,
        });
      }
    } catch (error) {
      setUiError(
        error instanceof Error
          ? error.message
          : 'خطا در بازگردانی فایل پشتیبان رخ داد.',
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleClearSelection = () => {
    setSelectedBackup(null);
    setImportResult(null);
    setUiError(null);
  };

  const preview = selectedBackup?.preview ?? null;

  return (
    <Card tone="ivory" className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-beige border border-warm-border text-primary-brown flex items-center justify-center shrink-0">
            <MaterialIcon name="inventory_2" className="text-[20px]" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="text-base font-bold text-deep-brown">
                پشتیبان‌گیری و بازگردانی محلی (نسخه ۳)
              </h2>
              <LtrText mono className="text-[11px] text-ink-secondary">
                v3 JSON Backup (V1/V2/V3 Import)
              </LtrText>
            </div>
            <p className="text-xs text-ink-variant leading-relaxed">
              خروجی رمزنگاری‌نشده اما نسخه‌دار از داده‌های مهمان محلی برای
              پشتیبان‌گیری ایمن، بدون تغییر خودکار داده‌های فعلی یا نشست فعال.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row flex-wrap gap-2.5">
        <Button
          variant="primary"
          size="md"
          disabled={isBusy}
          onClick={() => void handleExport()}
        >
          <MaterialIcon name="download" className="text-[18px]" />
          <span>
            {isExporting
              ? 'در حال آماده‌سازی خروجی...'
              : 'دانلود فایل پشتیبان JSON'}
          </span>
        </Button>

        <Button
          variant="secondary"
          size="md"
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
        >
          <MaterialIcon name="upload_file" className="text-[18px]" />
          <span>
            {isPreviewing
              ? 'در حال بررسی فایل...'
              : 'انتخاب فایل برای پیش‌نمایش و بازگردانی'}
          </span>
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => void handleFileSelected(event)}
          aria-label="انتخاب فایل پشتیبان JSON"
        />
      </div>

      {uiError && (
        <StateNotice tone="error" title="خطای عملیات پشتیبان" message={uiError} />
      )}

      {lastExport && (
        <StateNotice
          tone="success"
          title="فایل پشتیبان محلی آماده و دانلود شد"
          message={`فایل ${lastExport.fileName} شامل ${toPersianDigits(lastExport.document.integrity.counts.totalRecords)} رکورد استخراج شد (نشست فعال و کلیدهای سیستمی مستثنی شدند).`}
        />
      )}

      {selectedBackup && preview && (
        <div className="rounded-xl border border-warm-border bg-surface-low p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-deep-brown">
                پیش‌نمایش فایل انتخاب‌شده
              </p>
              <LtrText
                mono
                className="text-[11px] text-ink-secondary break-all"
              >
                {selectedBackup.fileName}
              </LtrText>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={handleClearSelection}
            >
              <MaterialIcon name="close" className="text-[16px]" />
              <span>بستن پیش‌نمایش</span>
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-lg border border-warm-border bg-ivory p-2.5">
              <p className="text-[11px] text-ink-secondary">کل رکوردها</p>
              <p className="font-bold text-deep-brown mt-0.5">
                {toPersianDigits(preview.sourceCounts.totalRecords)}
              </p>
            </div>
            <div className="rounded-lg border border-warm-border bg-ivory p-2.5">
              <p className="text-[11px] text-ink-secondary">قابل افزودن</p>
              <p className="font-bold text-primary-brown mt-0.5">
                {toPersianDigits(preview.importableCounts.totalRecords)}
              </p>
            </div>
            <div className="rounded-lg border border-warm-border bg-ivory p-2.5">
              <p className="text-[11px] text-ink-secondary">یکسان (تکراری)</p>
              <p className="font-bold text-ink-variant mt-0.5">
                {toPersianDigits(preview.identicalCounts.totalRecords)}
              </p>
            </div>
            <div className="rounded-lg border border-warm-border bg-ivory p-2.5">
              <p className="text-[11px] text-ink-secondary">تعارض / نامعتبر</p>
              <p className="font-bold text-error-strong mt-0.5">
                {toPersianDigits(
                  preview.conflictCounts.totalRecords +
                    preview.rejectedCounts.totalRecords,
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px] text-ink-variant">
            <span>
              دسته: {toPersianDigits(preview.sourceCounts.decks)}
            </span>
            <span>
              واژه: {toPersianDigits(preview.sourceCounts.vocabularyItems)}
            </span>
            <span>
              فلش‌کارت: {toPersianDigits(preview.sourceCounts.flashcards)}
            </span>
            <span>
              برنامه FSRS: {toPersianDigits(preview.sourceCounts.schedulingStates)}
            </span>
            <span>
              سابقه مرور: {toPersianDigits(preview.sourceCounts.reviewLogs)}
            </span>
            <span>
              رویداد بازنشانی: {toPersianDigits(preview.sourceCounts.schedulingResetEvents)}
            </span>
          </div>

          {!preview.isValid && preview.validationErrors.length > 0 && (
            <StateNotice
              tone="error"
              title="فایل پشتیبان معتبر نیست و وارد نمی‌شود"
              message={`${VALIDATION_ERROR_LABELS[preview.validationErrors[0].code] ? `${VALIDATION_ERROR_LABELS[preview.validationErrors[0].code]} — ` : ''}${preview.validationErrors[0].code}: ${preview.validationErrors[0].message}`}
            />
          )}

          {preview.isValid && preview.conflicts.length > 0 && (
            <StateNotice
              tone="warning"
              title="تعارض با داده‌های محلی شناسایی شد"
              message={`برای جلوگیری از بازنویسی بدون اجازه، ${toPersianDigits(preview.conflicts.length)} تعارض پیدا شد (${CONFLICT_REASON_LABELS[preview.conflicts[0].reasonCode] ? `${CONFLICT_REASON_LABELS[preview.conflicts[0].reasonCode]} — ` : ''}${preview.conflicts[0].reasonCode}: ${preview.conflicts[0].recordId}). هیچ تغییری در حافظه محلی اعمال نشد.`}
            />
          )}

          {preview.isValid &&
            preview.canImport &&
            preview.importableCounts.totalRecords === 0 && (
              <StateNotice
                tone="info"
                title="داده‌ها از پیش یکسان هستند"
                message="تمام رکوردهای این فایل هم‌اکنون به‌صورت یکسان در حافظه محلی وجود دارند و نیازی به بازگردانی نیست."
              />
            )}

          {preview.isValid &&
            preview.canImport &&
            preview.importableCounts.totalRecords > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <p className="text-xs text-ink-variant">
                  {toPersianDigits(preview.importableCounts.totalRecords)} رکورد
                  جدید آماده افزودن در یک تراکنش اتمیک بدون تغییر نشست فعال
                  است.
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void handleConfirmImport()}
                >
                  <MaterialIcon name="check_circle" className="text-[16px]" />
                  <span>
                    {isImporting
                      ? 'در حال بازگردانی...'
                      : 'تأیید و بازگردانی پشتیبان'}
                  </span>
                </Button>
              </div>
            )}
        </div>
      )}

      {importResult && (
        <StateNotice
          tone={importResult.success ? 'success' : 'error'}
          title={
            importResult.success
              ? 'بازگردانی پشتیبان با موفقیت انجام شد'
              : 'بازگردانی پشتیبان متوقف شد'
          }
          message={
            importResult.success
              ? `${toPersianDigits(importResult.importedCounts.totalRecords)} رکورد وارد شد و ${toPersianDigits(importResult.skippedCounts.totalRecords)} رکورد یکسان بدون تغییر باقی ماند.`
              : (importResult.errorMessage ??
                'بازگردانی به دلیل خطا یا تعارض لغو شد.')
          }
        />
      )}
    </Card>
  );
}
