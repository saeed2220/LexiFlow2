import {Link} from 'react-router-dom';
import {APP_ROUTES, Button, Card, LtrText, MaterialIcon} from '../index';

export interface ErrorPageProps {
  readonly title?: string;
  readonly description?: string;
  readonly onReset?: () => void;
}

export function ErrorPage({
  title = 'خطایی در نمایش صفحه رخ داد',
  description = 'متأسفانه پردازش این بخش با مشکل غیرمنتظره‌ای مواجه شد. می‌توانید صفحه را بازنشانی کنید یا به صفحه ورود بازگردید.',
  onReset,
}: ErrorPageProps) {
  return (
    <div className="min-h-dvh bg-cream text-ink-primary flex items-center justify-center px-4 py-8">
      <Card tone="ivory" className="w-full max-w-md text-center space-y-5 p-6 sm:p-8">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-error-container text-error-strong flex items-center justify-center">
          <MaterialIcon name="error_outline" className="text-[30px]" />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-medium-brown">
            <LtrText>LexiFlow2 • Recovery</LtrText>
          </p>
          <h1 className="text-xl font-bold text-deep-brown">{title}</h1>
          <p className="text-sm leading-relaxed text-ink-variant">{description}</p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
          {onReset && (
            <Button variant="primary" fullWidth onClick={onReset}>
              <MaterialIcon name="refresh" className="text-[18px]" />
              <span>تلاش مجدد</span>
            </Button>
          )}
          <Link
            to={APP_ROUTES.AUTH}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-4 py-2.5 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-sm font-semibold transition-colors"
          >
            <MaterialIcon name="home" className="text-[18px]" />
            <span>بازگشت به صفحه اصلی</span>
          </Link>
        </div>
      </Card>
    </div>
  );
}
