import type {ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {
  APP_ROUTES,
  LtrText,
  MaterialIcon,
  OfflineIndicator,
  PWAInstallButton,
} from '../../shared';

export interface BlankLayoutProps {
  readonly children: ReactNode;
  readonly mobileTitleEn?: string;
}

export function BlankLayout({
  children,
  mobileTitleEn = 'Sign In',
}: BlankLayoutProps) {
  return (
    <div className="min-h-dvh bg-cream-warm text-ink-primary flex flex-col">
      <OfflineIndicator />

      {/* Mobile Compact Header (< md), matching Stitch Mobile Auth & Guest Entry */}
      <header className="md:hidden sticky top-0 z-40 h-16 w-full bg-cream-warm/90 backdrop-blur-xl border-b border-warm-border pt-safe">
        <div className="h-full px-4 flex items-center justify-between">
          <Link
            to={APP_ROUTES.DASHBOARD}
            aria-label="مشاهده پوسته فضای کار"
            className="w-10 h-10 rounded-full flex items-center justify-center text-primary-brown hover:bg-beige transition-colors"
          >
            <MaterialIcon name="arrow_forward" className="text-[22px]" />
          </Link>

          <div className="flex items-center gap-1.5 text-sm font-bold text-deep-brown">
            <LtrText className="font-bold">LexiFlow2</LtrText>
            <span className="text-caramel">•</span>
            <LtrText className="text-xs font-medium text-medium-brown">
              {mobileTitleEn}
            </LtrText>
          </div>

          <Link
            to={APP_ROUTES.PRIVACY}
            aria-label="حریم خصوصی و اطلاعات"
            className="w-9 h-9 rounded-full bg-beige border border-warm-border text-primary-brown flex items-center justify-center hover:bg-surface-high transition-colors"
          >
            <MaterialIcon name="shield" className="text-[18px]" />
          </Link>
        </div>
      </header>

      {/* Main Responsive Stage */}
      <main className="flex-1 flex flex-col items-center md:justify-center px-4 py-5 md:px-6 md:py-8">
        <div className="w-full max-w-md md:bg-ivory md:border md:border-warm-border md:rounded-2xl md:p-8 md:shadow-paper-card">
          {/* Desktop Brand Header (>= md) */}
          <header className="hidden md:flex items-center justify-between mb-7">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-brand-dark text-ivory flex items-center justify-center shadow-sm">
                <MaterialIcon name="menu_book" className="text-[20px]" />
              </div>
              <LtrText className="text-xl font-bold text-brand-dark tracking-tight">
                LexiFlow2
              </LtrText>
            </div>

            <Link
              to={APP_ROUTES.DASHBOARD}
              className="text-xs font-semibold text-medium-brown hover:text-deep-brown transition-colors"
            >
              پوسته داشبورد
            </Link>
          </header>

          {children}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-xs text-ink-secondary">
          <PWAInstallButton />
          <Link
            to={APP_ROUTES.PRIVACY}
            className="hover:text-deep-brown underline-offset-4 hover:underline"
          >
            حریم خصوصی و معماری محلی
          </Link>
        </div>
      </main>
    </div>
  );
}
