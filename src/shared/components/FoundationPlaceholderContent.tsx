import {Link} from 'react-router-dom';
import {APP_ROUTES} from '../constants/routes';
import {Card} from './Card';
import {LtrText} from './LtrText';
import {MaterialIcon} from './MaterialIcon';
import {StateNotice} from './StateNotice';

export interface FoundationPlaceholderContentProps {
  readonly titleFa: string;
  readonly titleEn: string;
  readonly phaseLabel: string;
  readonly descriptionFa: string;
  readonly icon: string;
  readonly plannedCapabilities: ReadonlyArray<string>;
}

/**
 * Pure reusable placeholder view in the shared layer.
 * Application shell framing (DashboardShellLayout) is composed higher up in src/app/.
 */
export function FoundationPlaceholderContent({
  titleFa,
  titleEn,
  phaseLabel,
  descriptionFa,
  icon,
  plannedCapabilities,
}: FoundationPlaceholderContentProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-primary-brown text-ivory flex items-center justify-center shrink-0 shadow-sm">
            <MaterialIcon name={icon} className="text-[24px]" />
          </div>
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold text-deep-brown">
                {titleFa}
              </h1>
              <LtrText className="text-sm font-medium text-ink-secondary">
                {titleEn}
              </LtrText>
            </div>
            <p className="text-xs sm:text-sm text-ink-variant leading-relaxed">
              {descriptionFa}
            </p>
          </div>
        </div>

        <span className="self-start sm:self-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-beige border border-warm-border text-xs font-semibold text-primary-brown shrink-0">
          <MaterialIcon name="schedule" className="text-[16px] text-caramel" />
          <span>{phaseLabel}</span>
        </span>
      </div>

      <StateNotice
        tone="info"
        title="پوسته آماده — پیاده‌سازی منطق در فازهای بعدی"
        message="در فاز بنیادی فعلی (Phase 1.1)، ساختار مسیریابی، لایه‌های معماری و پوسته طراحی کاغذ گرم و جوهر برای این بخش آماده شده است. منطق عملیاتی و ذخیره‌سازی داده در فازهای بعدی اضافه می‌شود."
      />

      <Card tone="ivory" className="space-y-4">
        <h2 className="text-base font-bold text-deep-brown">
          قابلیت‌های برنامه‌ریزی‌شده برای این ماژول
        </h2>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {plannedCapabilities.map((item) => (
            <li
              key={item}
              className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-low border border-warm-border text-xs sm:text-sm text-ink-variant"
            >
              <MaterialIcon
                name="radio_button_unchecked"
                className="text-[18px] text-caramel mt-0.5"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>

        <div className="pt-2 flex flex-wrap items-center gap-3">
          <Link
            to={APP_ROUTES.AUTH}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs sm:text-sm font-semibold transition-colors"
          >
            <MaterialIcon name="login" className="text-[18px]" />
            <span>بازگشت به صفحه ورود و مهمان</span>
          </Link>
          <Link
            to={APP_ROUTES.DASHBOARD}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-xs sm:text-sm font-semibold transition-colors"
          >
            <MaterialIcon name="dashboard" className="text-[18px]" />
            <span>نمای کلی استودیو</span>
          </Link>
        </div>
      </Card>
    </div>
  );
}
