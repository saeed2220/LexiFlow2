import {useState} from 'react';
import type {RepairRequiredReviewItemDto} from '../../../application';
import {
  Button,
  Card,
  LtrText,
  MaterialIcon,
  StateNotice,
  toPersianDigits,
} from '../../../shared';
import {
  formatReplayDiagnosticFa,
  getFsrsStateLabelFa,
} from '../reviewSessionHelpers';

export interface RepairQueueNoticeProps {
  readonly items: readonly RepairRequiredReviewItemDto[];
  readonly isInspectOpen: boolean;
  readonly isRefreshing: boolean;
  readonly onOpenInspect: () => void;
  readonly onCloseInspect: () => void;
  readonly onDismissForSession: () => void;
  readonly onRefreshQueue: () => void;
  readonly activeRepairFlashcardId?: string | null;
  readonly repairActionErrorFa?: string | null;
  readonly repairActionSuccessFa?: string | null;
  readonly onAutoRecoverItem?: (item: RepairRequiredReviewItemDto) => void;
  readonly onResetCorruptItem?: (item: RepairRequiredReviewItemDto) => void;
}

export function RepairQueueNotice({
  items,
  isInspectOpen,
  isRefreshing,
  onOpenInspect,
  onCloseInspect,
  onDismissForSession,
  onRefreshQueue,
  activeRepairFlashcardId = null,
  repairActionErrorFa = null,
  repairActionSuccessFa = null,
  onAutoRecoverItem,
  onResetCorruptItem,
}: RepairQueueNoticeProps) {
  const [confirmResetCardId, setConfirmResetCardId] = useState<string | null>(
    null,
  );

  if (items.length === 0) {
    return null;
  }

  const isRepairBusy = activeRepairFlashcardId !== null || isRefreshing;

  return (
    <>
      <div
        role="alert"
        className="rounded-2xl border border-semantic-warning/45 bg-warning-surface p-4 text-warning-ink flex flex-col gap-3"
      >
        <div className="flex items-start gap-2.5">
          <MaterialIcon
            name="warning"
            className="text-[20px] mt-0.5 text-semantic-warning shrink-0"
          />
          <div className="space-y-1 min-w-0">
            <p className="text-sm font-bold">
              {toPersianDigits(items.length)} کارت نیازمند بررسی سابقه زمان‌بندی
              است
            </p>
            <p className="text-xs leading-relaxed opacity-95">
              این کارت‌ها برای جلوگیری از زمان‌بندی نادرست در صف نمره‌دهی قرار
              نگرفته‌اند و داده‌های ذخیره‌شده آن‌ها بدون تغییر حفظ شده است. رد
              کردن این هشدار فقط نمایش آن را در نشست فعلی پنهان می‌کند و کارت را
              تعمیر نمی‌کند.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenInspect}
            aria-label="بررسی جزئیات تشخیص کارت‌های نیازمند بازبینی"
          >
            <MaterialIcon name="troubleshoot" className="text-[16px]" />
            <span>بررسی جزئیات</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={isRepairBusy}
            onClick={onRefreshQueue}
          >
            <MaterialIcon name="refresh" className="text-[16px]" />
            <span>بارگذاری مجدد صف</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={onDismissForSession}>
            <span>نادیده گرفتن در این نشست</span>
          </Button>
        </div>
      </div>

      {isInspectOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="repair-inspect-dialog-title"
          className="fixed inset-0 z-50 bg-deep-brown/35 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <Card
            tone="ivory"
            className="w-full max-w-2xl max-h-[85dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-warm-border pb-3">
              <div className="space-y-1">
                <h2
                  id="repair-inspect-dialog-title"
                  className="text-base sm:text-lg font-bold text-deep-brown"
                >
                  جزئیات کارت‌های نیازمند بررسی ({toPersianDigits(items.length)}
                  )
                </h2>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  بدون اقدام کاربر هیچ تغییری در پایگاه‌داده انجام نمی‌شود.
                  سوابق مرور و رویدادهای بازنشانی همواره به‌صورت{' '}
                  <LtrText mono>append-only</LtrText> حفظ می‌شوند.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setConfirmResetCardId(null);
                  onCloseInspect();
                }}
                aria-label="بستن پنجره بررسی"
              >
                <MaterialIcon name="close" className="text-[18px]" />
              </Button>
            </div>

            {repairActionSuccessFa !== null && (
              <StateNotice
                tone="success"
                title="عملیات ترمیم انجام شد"
                message={repairActionSuccessFa}
              />
            )}

            {repairActionErrorFa !== null && (
              <StateNotice
                tone="error"
                title="خطا در ترمیم یا بازنشانی کارت"
                message={repairActionErrorFa}
              />
            )}

            <div className="divide-y divide-warm-border">
              {items.map((item) => {
                const isCardBusy = activeRepairFlashcardId === item.flashcardId;
                const isConfirmingReset =
                  confirmResetCardId === item.flashcardId;

                return (
                  <div key={item.flashcardId} className="py-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-bold text-deep-brown">
                        {item.persianMeaning}
                      </p>
                      <p className="text-xs text-ink-secondary tabular-nums">
                        <span>دسته: {item.deckTitle}</span>
                        <span aria-hidden="true"> · </span>
                        <span>
                          وضعیت:{' '}
                          {item.persistedState !== null
                            ? getFsrsStateLabelFa(item.persistedState)
                            : 'بدون وضعیت ذخیره‌شده'}
                        </span>
                      </p>
                    </div>

                    <p className="text-xs text-ink-variant leading-relaxed">
                      {formatReplayDiagnosticFa(item.diagnostic)}
                    </p>

                    <p className="text-[11px] text-ink-muted tabular-nums">
                      شناسه کارت: <LtrText mono>{item.flashcardId}</LtrText>
                      <span aria-hidden="true"> · </span>
                      کد تشخیص: <LtrText mono>{item.diagnostic.code}</LtrText>
                      {item.activeSchedulingEpoch !== undefined &&
                        item.activeSchedulingEpoch !== null && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>
                              دوره فعلی:{' '}
                              {toPersianDigits(item.activeSchedulingEpoch)}
                            </span>
                          </>
                        )}
                    </p>

                    {(onAutoRecoverItem !== undefined ||
                      onResetCorruptItem !== undefined) && (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {item.canAutoRecover === true &&
                            onAutoRecoverItem !== undefined && (
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={isRepairBusy}
                                onClick={() => {
                                  setConfirmResetCardId(null);
                                  onAutoRecoverItem(item);
                                }}
                              >
                                <MaterialIcon
                                  name="auto_fix_high"
                                  className="text-[16px]"
                                />
                                <span>
                                  {isCardBusy
                                    ? 'در حال بازیابی...'
                                    : 'بازیابی خودکار از روی سوابق'}
                                </span>
                              </Button>
                            )}

                          {onResetCorruptItem !== undefined &&
                            !isConfirmingReset && (
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={isRepairBusy}
                                onClick={() =>
                                  setConfirmResetCardId(item.flashcardId)
                                }
                              >
                                <MaterialIcon
                                  name="restart_alt"
                                  className="text-[16px]"
                                />
                                <span>بازنشانی ایمن زمان‌بندی (تغییر دوره)</span>
                              </Button>
                            )}
                        </div>

                        {onResetCorruptItem !== undefined &&
                          isConfirmingReset && (
                            <div className="rounded-xl border border-warm-border bg-surface-low p-3 space-y-2 text-xs">
                              <p className="text-deep-brown leading-relaxed">
                                با تأیید این عملیات، سوابق مرور قبلی بدون حذف
                                نگه‌داری می‌شوند، یک رویداد{' '}
                                <LtrText mono>SchedulingResetEvent</LtrText> ثبت
                                شده و وضعیت کارت در دوره جدید به «جدید» برمی‌گردد.
                              </p>
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  variant="danger"
                                  size="sm"
                                  disabled={isRepairBusy}
                                  onClick={() => {
                                    setConfirmResetCardId(null);
                                    onResetCorruptItem(item);
                                  }}
                                >
                                  <span>
                                    {isCardBusy
                                      ? 'در حال بازنشانی...'
                                      : 'تأیید قطعی بازنشانی دوره'}
                                  </span>
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={isRepairBusy}
                                  onClick={() => setConfirmResetCardId(null)}
                                >
                                  <span>انصراف</span>
                                </Button>
                              </div>
                            </div>
                          )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-warm-border">
              <Button
                variant="secondary"
                size="sm"
                disabled={isRepairBusy}
                onClick={onRefreshQueue}
              >
                <MaterialIcon name="refresh" className="text-[16px]" />
                <span>بارگذاری مجدد صف</span>
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setConfirmResetCardId(null);
                  onCloseInspect();
                }}
              >
                <span>بستن</span>
              </Button>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
