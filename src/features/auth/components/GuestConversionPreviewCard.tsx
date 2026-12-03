import {useEffect, useRef, useState} from 'react';
import {
  cn,
  LtrText,
  MaterialIcon,
  toPersianDigits,
  type AsyncUiStatus,
} from '../../../shared';

const STATUS_LABELS: ReadonlyArray<{
  readonly id: AsyncUiStatus;
  readonly label: string;
}> = [
  {id: 'idle', label: 'تایید'},
  {id: 'loading', label: 'بارگذاری'},
  {id: 'success', label: 'موفقیت'},
  {id: 'error', label: 'خطا'},
];

export function GuestConversionPreviewCard() {
  const [status, setStatus] = useState<AsyncUiStatus>('idle');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const clearPendingTimer = (): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleSelectStatus = (nextStatus: AsyncUiStatus): void => {
    clearPendingTimer();
    setStatus(nextStatus);
  };

  const triggerPreviewSync = (): void => {
    clearPendingTimer();
    setStatus('loading');
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setStatus('success');
    }, 900);
  };

  return (
    <section
      aria-label="پیش‌نمایش ارتقای حساب مهمان"
      className="flex flex-col gap-3.5 bg-beige border border-warm-border rounded-2xl p-4 sm:p-5 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-primary-fixed text-primary-fixed-ink flex items-center justify-center shrink-0">
            <MaterialIcon name="cloud_sync" className="text-[19px]" />
          </div>
          <div className="flex flex-col min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-ink-primary truncate">
              ارتقای حساب مهمان به حساب دائمی
            </h3>
            <LtrText className="text-[11px] text-ink-variant">
              Guest-to-Account Conversion
            </LtrText>
          </div>
        </div>

        <span className="px-2 py-0.5 rounded-full bg-ivory border border-warm-border text-[10px] font-semibold text-medium-brown shrink-0">
          پیش‌نمایش UI
        </span>
      </div>

      {/* Preview Data Summary Row */}
      <div className="bg-ivory border border-warm-border rounded-xl p-3 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5">
          <MaterialIcon
            name="inventory_2"
            className="text-[20px] text-caramel-ink"
          />
          <div className="flex flex-col">
            <span className="text-xs font-bold text-ink-primary">
              ساختار داده‌های محلی نمونه
            </span>
            <span className="text-[11px] text-ink-variant">
              آماده نمایش وضعیت همگام‌سازی آینده
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-md bg-primary-fixed text-primary-fixed-ink text-[11px] font-semibold tabular-nums">
            {toPersianDigits(42)} واژه
          </span>
          <span className="px-2 py-0.5 rounded-md bg-caramel-soft text-caramel-soft-ink text-[11px] font-semibold tabular-nums">
            {toPersianDigits(2)} دسته
          </span>
        </div>
      </div>

      {/* State Machine Preview Panels */}
      {status === 'idle' && (
        <div className="flex flex-col gap-3">
          <p className="text-xs leading-relaxed text-ink-variant">
            در فاز همگام‌سازی ابری، با تایید انتقال، واژگان و دسته‌های محلی دستگاه شما با حفظ تاریخچه مرور و بدون حذف داده‌های مبدأ پیش از تایید نهایی منتقل می‌شوند.
          </p>
          <button
            type="button"
            onClick={triggerPreviewSync}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
          >
            <MaterialIcon name="cloud_upload" className="text-[18px]" />
            <span>پیش‌نمایش انتقال داده به حساب ابری</span>
          </button>
        </div>
      )}

      {status === 'loading' && (
        <div className="bg-ivory border border-warm-border rounded-xl p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MaterialIcon
                name="progress_activity"
                className="text-[18px] text-caramel-ink animate-spin"
              />
              <span className="text-xs font-semibold text-ink-primary">
                شبیه‌سازی نمایشگر انتقال داده‌ها...
              </span>
            </div>
            <LtrText mono className="text-xs font-semibold text-caramel-ink">
              68%
            </LtrText>
          </div>
          <div className="w-full h-2 rounded-full bg-beige overflow-hidden">
            <div className="h-full w-2/3 bg-caramel rounded-full transition-all" />
          </div>
        </div>
      )}

      {status === 'success' && (
        <div className="bg-success-surface border border-semantic-success/35 rounded-xl p-3 flex flex-col gap-1">
          <div className="flex items-center gap-2 text-success-ink">
            <MaterialIcon
              name="check_circle"
              filled
              className="text-[18px] text-semantic-success"
            />
            <span className="text-xs font-bold">
              نمونه حالت موفقیت رابط کاربری
            </span>
          </div>
          <p className="text-xs text-success-ink/90 leading-relaxed">
            این نما تنها برای نمایش وضعیت طراحی شده است؛ همگام‌سازی واقعی با{' '}
            <LtrText className="font-semibold">Supabase</LtrText> در فازهای بعدی فعال می‌شود.
          </p>
        </div>
      )}

      {status === 'error' && (
        <div className="bg-error-container border border-semantic-error/45 rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-on-error-container">
            <MaterialIcon
              name="error"
              className="text-[18px] text-error-strong"
            />
            <span className="text-xs font-semibold">
              نمونه خطای ارتباط با سرور
            </span>
          </div>
          <button
            type="button"
            onClick={triggerPreviewSync}
            className="px-2.5 py-1.5 rounded-lg bg-error-strong text-ivory text-xs font-semibold flex items-center gap-1 hover:opacity-90 cursor-pointer"
          >
            <MaterialIcon name="refresh" className="text-[15px]" />
            <span>تلاش مجدد</span>
          </button>
        </div>
      )}

      {/* State Switcher Controls */}
      <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
        <span className="text-[11px] text-ink-secondary">پیش‌نمایش وضعیت‌ها:</span>
        <div className="flex items-center gap-1">
          {STATUS_LABELS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectStatus(item.id)}
              className={cn(
                'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer',
                status === item.id
                  ? 'bg-primary-brown text-ivory'
                  : 'bg-ivory text-ink-variant border border-warm-border hover:bg-surface-high',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
