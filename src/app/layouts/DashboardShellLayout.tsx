import {useState, type FormEvent, type ReactNode} from 'react';
import {Link, NavLink, useNavigate} from 'react-router-dom';
import {
  APP_ROUTES,
  cn,
  LtrText,
  MaterialIcon,
  OfflineIndicator,
  PWAInstallButton,
  useAppContainer,
  type NavItemConfig,
} from '../../shared';

const DESKTOP_NAV_ITEMS: ReadonlyArray<NavItemConfig> = [
  {
    id: 'dashboard',
    labelFa: 'داشبورد',
    labelEn: 'Dashboard',
    to: APP_ROUTES.DASHBOARD,
    icon: 'dashboard',
  },
  {
    id: 'import',
    labelFa: 'افزودن محتوا',
    labelEn: 'Import Center',
    to: APP_ROUTES.IMPORT,
    icon: 'add_circle',
  },
  {
    id: 'queue',
    labelFa: 'فهرست رونوشت‌ها',
    labelEn: 'Transcript Queue',
    to: APP_ROUTES.QUEUE,
    icon: 'subtitles',
  },
  {
    id: 'library',
    labelFa: 'کتابخانه من',
    labelEn: 'Vocabulary Library',
    to: APP_ROUTES.LIBRARY,
    icon: 'library_books',
  },
  {
    id: 'decks',
    labelFa: 'مدیریت دسته‌ها',
    labelEn: 'Decks',
    to: APP_ROUTES.DECKS,
    icon: 'folder_copy',
  },
  {
    id: 'flashcards',
    labelFa: 'فلش‌کارت‌ها',
    labelEn: 'Flashcards',
    to: APP_ROUTES.FLASHCARDS,
    icon: 'style',
  },
  {
    id: 'review',
    labelFa: 'مرور و تمرین',
    labelEn: 'Review',
    to: APP_ROUTES.REVIEW,
    icon: 'quiz',
  },
  {
    id: 'analytics',
    labelFa: 'پیشرفت و تحلیل',
    labelEn: 'Analytics',
    to: APP_ROUTES.ANALYTICS,
    icon: 'insights',
  },
  {
    id: 'settings',
    labelFa: 'تنظیمات و حریم خصوصی',
    labelEn: 'Settings',
    to: APP_ROUTES.SETTINGS,
    icon: 'settings',
  },
];

export interface DashboardShellLayoutProps {
  readonly children: ReactNode;
  readonly pageTitleFa: string;
}

export function DashboardShellLayout({
  children,
  pageTitleFa,
}: DashboardShellLayoutProps) {
  const {session, sessionStatus} = useAppContainer();
  const navigate = useNavigate();
  const [headerSearchQuery, setHeaderSearchQuery] = useState('');

  const handleHeaderSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = headerSearchQuery.trim();
    if (trimmed.length > 0) {
      navigate(`${APP_ROUTES.LIBRARY}?q=${encodeURIComponent(trimmed)}`);
      return;
    }
    navigate(APP_ROUTES.LIBRARY);
  };

  return (
    <div className="min-h-dvh bg-cream text-ink-primary flex flex-col">
      <OfflineIndicator />

      {/* Desktop RTL Sidebar (Right Edge via start-0) */}
      <aside className="hidden lg:flex fixed top-0 bottom-0 start-0 w-72 bg-ivory border-e border-warm-border z-40 flex-col justify-between">
        <div className="flex flex-col flex-1 overflow-y-auto">
          <div className="p-6 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary-brown text-ivory flex items-center justify-center shrink-0 shadow-sm">
              <MaterialIcon name="menu_book" className="text-[22px]" />
            </div>
            <div className="flex flex-col">
              <LtrText className="text-xl font-bold text-primary-brown leading-none tracking-tight">
                LexiFlow2
              </LtrText>
              <span className="text-xs text-ink-variant font-medium mt-1">
                استودیوی هوشمند واژگان
              </span>
            </div>
          </div>

          <nav aria-label="ناوبری اصلی" className="px-4 flex flex-col gap-1">
            {DESKTOP_NAV_ITEMS.map((item) => (
              <NavLink
                key={item.id}
                to={item.to}
                className={({isActive}) =>
                  cn(
                    'flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm transition-all',
                    isActive
                      ? 'font-bold bg-primary-brown text-ivory shadow-sm'
                      : 'font-medium text-ink-variant hover:bg-beige hover:text-deep-brown',
                  )
                }
              >
                <MaterialIcon name={item.icon} className="text-[20px]" />
                <span>{item.labelFa}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        {/* Bottom Workspace Identity & Locale Card */}
        <div className="p-4 flex flex-col gap-3 bg-beige/75 border border-warm-border mx-4 mb-4 rounded-xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <MaterialIcon
                name="verified_user"
                className="text-[18px] text-primary-brown"
              />
              <span className="text-xs font-semibold text-deep-brown truncate">
                {sessionStatus === 'loading'
                  ? 'در حال بازیابی نشست...'
                  : session.mode === 'guest'
                    ? session.workspace?.name ?? 'مهمان (ذخیره محلی)'
                    : 'نشست غیرفعال'}
              </span>
            </div>
            <span className="text-[11px] font-semibold text-primary-brown shrink-0">
              {session.mode === 'guest' ? 'نسخه محلی' : 'آفلاین'}
            </span>
          </div>

          <PWAInstallButton className="w-full" />

          <div className="flex items-center justify-between pt-2 border-t border-warm-border">
            <span className="text-xs text-ink-variant">زبان رابط کاربری</span>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-ivory border border-warm-border text-xs text-deep-brown">
              <span className="font-bold text-primary-brown">فارسی</span>
              <span className="text-ink-muted">/</span>
              <LtrText className="text-ink-variant">EN</LtrText>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 flex flex-col lg:ps-72 min-w-0">
        {/* Top Fixed Header */}
        <header className="sticky top-0 z-30 h-16 bg-cream/92 backdrop-blur-xl border-b border-warm-border px-4 sm:px-6 flex items-center justify-between gap-3 pt-safe">
          <div className="flex items-center gap-2.5 lg:hidden min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-brown text-ivory flex items-center justify-center shrink-0">
              <MaterialIcon name="menu_book" className="text-[20px]" />
            </div>
            <div className="flex flex-col min-w-0">
              <LtrText className="font-bold text-sm text-deep-brown leading-none">
                LexiFlow2
              </LtrText>
              <span className="text-xs text-medium-brown truncate mt-1">
                {pageTitleFa}
              </span>
            </div>
          </div>

          <form
            onSubmit={handleHeaderSearchSubmit}
            className="hidden lg:flex items-center gap-2 flex-1 max-w-md"
          >
            <div className="relative w-full">
              <MaterialIcon
                name="search"
                className="absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted text-[20px]"
              />
              <input
                type="search"
                value={headerSearchQuery}
                onChange={(event) => setHeaderSearchQuery(event.target.value)}
                aria-label="جستجوی واژگان"
                placeholder="جستجوی واژگان در کتابخانه (Enter)..."
                className="w-full ps-10 pe-4 py-2 rounded-xl bg-ivory border border-warm-border text-xs text-ink-primary placeholder:text-ink-secondary focus:outline-none focus:ring-2 focus:ring-caramel/35"
              />
            </div>
          </form>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <Link
              to={APP_ROUTES.REVIEW}
              aria-label="مرور و تمرین"
              title="مرور و تمرین"
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-xl bg-ivory hover:bg-beige border border-warm-border text-primary-brown transition-colors"
            >
              <MaterialIcon name="quiz" className="text-[20px]" />
            </Link>

            <Link
              to={APP_ROUTES.SETTINGS}
              aria-label="تنظیمات و حریم خصوصی"
              title="تنظیمات و حریم خصوصی"
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-xl bg-ivory hover:bg-beige border border-warm-border text-deep-brown transition-colors"
            >
              <MaterialIcon name="settings" className="text-[20px]" />
            </Link>

            <Link
              to={APP_ROUTES.IMPORT}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs font-semibold shadow-sm transition-colors"
            >
              <MaterialIcon name="add" className="text-[18px]" />
              <span>افزودن محتوا</span>
            </Link>

            <Link
              to={APP_ROUTES.AUTH}
              className="inline-flex items-center gap-2 min-h-[40px] px-3 py-1.5 rounded-xl bg-ivory hover:bg-beige border border-warm-border text-deep-brown text-xs font-semibold transition-colors"
            >
              <MaterialIcon
                name="person"
                className="text-[18px] text-primary-brown"
              />
              <span>
                {sessionStatus === 'loading'
                  ? 'در حال بررسی...'
                  : session.mode === 'guest'
                    ? 'حالت مهمان'
                    : 'ورود / مهمان'}
              </span>
            </Link>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-[1120px] mx-auto px-4 sm:px-6 py-6 pb-24 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Navigation (< lg) */}
      <nav
        aria-label="ناوبری پایین موبایل"
        className="lg:hidden fixed bottom-0 start-0 end-0 z-40 pb-safe bg-ivory/95 backdrop-blur-xl border-t border-warm-border"
      >
        <div className="flex items-center justify-around h-16 px-2">
          <NavLink
            to={APP_ROUTES.DASHBOARD}
            className={({isActive}) =>
              cn(
                'flex flex-col items-center justify-center min-w-[56px] min-h-[48px] text-[11px] transition-colors',
                isActive
                  ? 'text-deep-brown font-bold'
                  : 'text-medium-brown hover:text-deep-brown',
              )
            }
          >
            <MaterialIcon name="home" className="text-[22px]" />
            <span className="mt-0.5">داشبورد</span>
          </NavLink>

          <NavLink
            to={APP_ROUTES.LIBRARY}
            className={({isActive}) =>
              cn(
                'flex flex-col items-center justify-center min-w-[56px] min-h-[48px] text-[11px] transition-colors',
                isActive
                  ? 'text-deep-brown font-bold'
                  : 'text-medium-brown hover:text-deep-brown',
              )
            }
          >
            <MaterialIcon name="menu_book" className="text-[22px]" />
            <span className="mt-0.5">کتابخانه</span>
          </NavLink>

          <NavLink
            to={APP_ROUTES.IMPORT}
            className="flex flex-col items-center justify-center min-w-[60px] min-h-[48px] text-deep-brown font-semibold"
          >
            <div className="w-11 h-11 rounded-full bg-primary-brown text-ivory flex items-center justify-center shadow-md -mt-4 border-4 border-cream">
              <MaterialIcon name="add" className="text-[24px]" />
            </div>
            <span className="text-[11px] mt-0.5 text-primary-brown">بارگذاری</span>
          </NavLink>

          <NavLink
            to={APP_ROUTES.FLASHCARDS}
            className={({isActive}) =>
              cn(
                'flex flex-col items-center justify-center min-w-[56px] min-h-[48px] text-[11px] transition-colors',
                isActive
                  ? 'text-deep-brown font-bold'
                  : 'text-medium-brown hover:text-deep-brown',
              )
            }
          >
            <MaterialIcon name="style" className="text-[22px]" />
            <span className="mt-0.5">تمرین</span>
          </NavLink>

          <NavLink
            to={APP_ROUTES.ANALYTICS}
            className={({isActive}) =>
              cn(
                'flex flex-col items-center justify-center min-w-[56px] min-h-[48px] text-[11px] transition-colors',
                isActive
                  ? 'text-deep-brown font-bold'
                  : 'text-medium-brown hover:text-deep-brown',
              )
            }
          >
            <MaterialIcon name="bar_chart" className="text-[22px]" />
            <span className="mt-0.5">پیشرفت</span>
          </NavLink>
        </div>
      </nav>
    </div>
  );
}
