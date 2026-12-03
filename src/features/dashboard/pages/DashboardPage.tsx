import {useState} from 'react';
import {Link} from 'react-router-dom';
import {
  APP_ROUTES,
  Card,
  LtrText,
  MaterialIcon,
  StateNotice,
  useAppContainer,
} from '../../../shared';

export function DashboardPage() {
  const {session, resetSessionPreview} = useAppContainer();
  const [heroImageFailed, setHeroImageFailed] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <Card tone="ivory" className="p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
          <div className="md:col-span-7 flex flex-col gap-3">
            <div className="inline-flex items-center gap-1.5 self-start px-3 py-1 rounded-full bg-beige border border-warm-border text-xs font-semibold text-primary-brown">
              <MaterialIcon
                name="layers"
                className="text-[16px] text-caramel"
              />
              <span>فاز ۱.۱: زیرساخت پایه آماده است</span>
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-deep-brown leading-snug">
              به استودیوی یادگیری واژگان{' '}
              <LtrText className="text-primary-brown">LexiFlow2</LtrText> خوش
              آمدید
            </h1>

            <p className="text-sm text-ink-variant leading-relaxed">
              این محیط، پوسته ریسپانسیو و معماری لایه‌بندی‌شده اپلیکیشن را با
              زبان فارسی (<LtrText mono>RTL</LtrText>) و جداسازی محتوای انگلیسی
              (<LtrText mono>LTR</LtrText>) نمایش می‌دهد. ذخیره‌سازی محلی
              (IndexedDB)، استخراج هوشمند واژگان و سیستم مرور{' '}
              <LtrText mono>FSRS-6</LtrText> در فازهای بعدی اضافه خواهند شد.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Link
                to={APP_ROUTES.AUTH}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs sm:text-sm font-semibold shadow-sm transition-colors"
              >
                <MaterialIcon name="login" className="text-[18px]" />
                <span>صفحه ورود و مهمان</span>
              </Link>
              {session.mode === 'guest' && (
                <button
                  type="button"
                  onClick={() => void resetSessionPreview()}
                  className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                >
                  <MaterialIcon name="logout" className="text-[18px]" />
                  <span>خروج از پیش‌نمایش مهمان</span>
                </button>
              )}
            </div>
          </div>

          <div className="md:col-span-5">
            <div className="aspect-[4/3] w-full rounded-2xl overflow-hidden bg-beige border border-warm-border flex items-center justify-center">
              {heroImageFailed ? (
                <MaterialIcon
                  name="menu_book"
                  className="text-[48px] text-medium-brown"
                />
              ) : (
                <img
                  src="/src/assets/images/editorial_notebook_flatlay_1796324982796.jpg"
                  alt="میز مطالعه آرام با دفترچه یادداشت و قلم"
                  onError={() => setHeroImageFailed(true)}
                  className="w-full h-full object-cover"
                />
              )}
            </div>
          </div>
        </div>
      </Card>

      {session.mode === 'guest' && (
        <StateNotice
          tone="info"
          title="نشست مهمان فعال (پیش‌نمایش حافظه موقت)"
          message="شما در حال مشاهده پوسته برنامه به عنوان مهمان در حافظه موقت مرورگر هستید. داده‌های آزمایشی در این فاز روی دیسک ذخیره نمی‌شوند."
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <Card tone="cream" className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-primary-brown">
            <MaterialIcon name="architecture" className="text-[20px]" />
            <h2 className="text-sm font-bold">معماری ۴ لایه</h2>
          </div>
          <p className="text-xs text-ink-variant leading-relaxed">
            جداسازی کامل لایه‌های Presentation، Application، Domain و
            Infrastructure بدون وابستگی دامنه به React یا پایگاه‌داده.
          </p>
        </Card>

        <Card tone="cream" className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-primary-brown">
            <MaterialIcon name="palette" className="text-[20px]" />
            <h2 className="text-sm font-bold">سیستم طراحی کاغذ گرم</h2>
          </div>
          <p className="text-xs text-ink-variant leading-relaxed">
            استفاده از توکن‌های{' '}
            <LtrText className="font-medium">Warm Paper &amp; Ink</LtrText>،
            فونت‌های Vazirmatn و Inter و جهت‌دهی استاندارد RTL/LTR.
          </p>
        </Card>

        <Card tone="cream" className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-primary-brown">
            <MaterialIcon name="install_mobile" className="text-[20px]" />
            <h2 className="text-sm font-bold">آمادگی کامل PWA</h2>
          </div>
          <p className="text-xs text-ink-variant leading-relaxed">
            دارای مانیفست فارسی راست‌به‌چپ، آیکون‌های اختصاصی و سرویس‌ورکر
            برای نصب روی دسکتاپ و موبایل.
          </p>
        </Card>
      </div>
    </div>
  );
}
