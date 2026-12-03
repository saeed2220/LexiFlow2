import {Link} from 'react-router-dom';
import {APP_ROUTES, Card, LtrText, MaterialIcon} from '../index';

export function NotFoundPage() {
  return (
    <div className="min-h-dvh bg-cream text-ink-primary flex items-center justify-center px-4 py-8">
      <Card tone="ivory" className="w-full max-w-md text-center space-y-5 p-6 sm:p-8">
        <div className="mx-auto inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-beige border border-warm-border text-primary-brown">
          <MaterialIcon name="menu_book" className="text-[18px]" />
          <LtrText mono className="text-xs font-bold">
            404
          </LtrText>
        </div>

        <div className="space-y-2">
          <h1 className="text-xl sm:text-2xl font-bold text-deep-brown">
            صفحه مورد نظر پیدا نشد
          </h1>
          <p className="text-sm leading-relaxed text-ink-variant">
            مسیر انتخاب‌شده در فضای کاری{' '}
            <LtrText className="font-semibold text-primary-brown">
              LexiFlow2
            </LtrText>{' '}
            وجود ندارد یا هنوز در فاز بعدی پیاده‌سازی می‌شود.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
          <Link
            to={APP_ROUTES.AUTH}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-sm font-semibold shadow-sm transition-colors"
          >
            <MaterialIcon name="login" className="text-[18px]" />
            <span>صفحه ورود و مهمان</span>
          </Link>
          <Link
            to={APP_ROUTES.DASHBOARD}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-sm font-semibold transition-colors"
          >
            <MaterialIcon name="dashboard" className="text-[18px]" />
            <span>پوسته داشبورد</span>
          </Link>
        </div>
      </Card>
    </div>
  );
}
