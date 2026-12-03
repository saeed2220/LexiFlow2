import {Link} from 'react-router-dom';
import {
  APP_ROUTES,
  Card,
  FoundationPlaceholderContent,
  LtrText,
  MaterialIcon,
} from '../../../shared';

export function SettingsPage() {
  return (
    <FoundationPlaceholderContent
      titleFa="تنظیمات و حریم خصوصی"
      titleEn="Settings & Privacy"
      phaseLabel="فاز ۲ و ۵ (در برنامه آینده)"
      icon="settings"
      descriptionFa="مدیریت حریم خصوصی، رضایت پردازش متنی هوش مصنوعی، هدف روزانه و همگام‌سازی ابری."
      plannedCapabilities={[
        'تنظیم هدف روزانه مرور و یادگیری',
        'مدیریت رضایت استفاده از هوش مصنوعی متنی (Privacy & AI Consent)',
        'پشتیبان‌گیری و خروجی JSON از داده‌های محلی',
        'مدیریت حساب کاربری و همگام‌سازی اختیاری Supabase',
      ]}
    />
  );
}

export function PrivacyArchitecturePage() {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-xl bg-primary-brown text-ivory flex items-center justify-center shrink-0">
          <MaterialIcon name="verified_user" className="text-[22px]" />
        </div>
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-deep-brown">
            اصول حریم خصوصی و معماری محلی
          </h1>
          <LtrText className="text-xs text-ink-secondary">
            Privacy-First • Local-First Architecture
          </LtrText>
        </div>
      </div>

      <Card
        tone="cream"
        className="space-y-3 text-xs sm:text-sm text-ink-variant leading-relaxed"
      >
        <p>
          اپلیکیشن{' '}
          <LtrText className="font-semibold text-primary-brown">
            LexiFlow2
          </LtrText>{' '}
          بر پایه مالکیت کامل کاربر بر داده‌ها طراحی شده است:
        </p>
        <ul className="space-y-2 list-disc ps-5">
          <li>فایل‌های صوتی و ویدیویی محلی هرگز به سرور آپلود نمی‌شوند.</li>
          <li>استفاده بدون ثبت‌نام (حالت مهمان) در معماری پروژه پیش‌بینی شده است.</li>
          <li>پردازش هوشمند آینده صرفاً بر پایه متن و با رضایت شفاف کاربر خواهد بود.</li>
        </ul>
      </Card>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <Link
          to={APP_ROUTES.AUTH}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-4 py-2 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs sm:text-sm font-semibold transition-colors"
        >
          <MaterialIcon name="arrow_forward" className="text-[18px]" />
          <span>بازگشت به ورود و مهمان</span>
        </Link>
      </div>
    </div>
  );
}
