import {useCallback, useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {
  getLearningErrorMessageFa,
  type WorkspaceOverviewDto,
} from '../../../application';
import editorialNotebookImg from '../../../assets/images/editorial_notebook_flatlay_1796324982796.jpg';
import {
  APP_ROUTES,
  Button,
  Card,
  LtrText,
  MaterialIcon,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';

export function DashboardPage() {
  const {
    container,
    session,
    sessionStatus,
    sessionErrorMessageFa,
    hydrateSession,
    enterGuestPreview,
    resetSessionPreview,
  } = useAppContainer();

  const [heroImageFailed, setHeroImageFailed] = useState(false);
  const [isEnteringGuest, setIsEnteringGuest] = useState(false);
  const [guestEntryErrorFa, setGuestEntryErrorFa] = useState<string | null>(
    null,
  );

  const [overview, setOverview] = useState<WorkspaceOverviewDto | null>(null);
  const [isOverviewLoading, setIsOverviewLoading] = useState(false);
  const [overviewErrorFa, setOverviewErrorFa] = useState<string | null>(null);

  const activeWorkspace = session.workspace;
  const dailyGoalTarget = session.profile?.dailyGoalTarget ?? 20;

  const loadOverview = useCallback(async () => {
    if (
      sessionStatus !== 'ready' ||
      session.mode !== 'guest' ||
      activeWorkspace === null
    ) {
      return;
    }

    setIsOverviewLoading(true);
    setOverviewErrorFa(null);
    try {
      const nextOverview =
        await container.studyAnalyticsUseCase.loadWorkspaceOverview({
          workspaceId: activeWorkspace.id,
          dailyGoalTarget,
        });
      setOverview(nextOverview);
    } catch (error) {
      setOverviewErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsOverviewLoading(false);
    }
  }, [
    activeWorkspace,
    container.studyAnalyticsUseCase,
    dailyGoalTarget,
    session.mode,
    sessionStatus,
  ]);

  useEffect(() => {
    if (
      sessionStatus !== 'ready' ||
      session.mode !== 'guest' ||
      activeWorkspace === null
    ) {
      return;
    }

    let cancelled = false;

    void container.studyAnalyticsUseCase
      .loadWorkspaceOverview({
        workspaceId: activeWorkspace.id,
        dailyGoalTarget,
      })
      .then((nextOverview) => {
        if (cancelled) {
          return;
        }
        setOverview(nextOverview);
        setOverviewErrorFa(null);
        setIsOverviewLoading(false);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setOverviewErrorFa(getLearningErrorMessageFa(error));
        setIsOverviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeWorkspace,
    container.studyAnalyticsUseCase,
    dailyGoalTarget,
    session.mode,
    sessionStatus,
  ]);

  const handleQuickGuestEntry = async () => {
    setIsEnteringGuest(true);
    setGuestEntryErrorFa(null);
    try {
      await enterGuestPreview();
    } catch {
      setGuestEntryErrorFa(
        'فعال‌سازی فضای کار محلی با خطا مواجه شد. لطفاً دوباره تلاش کنید.',
      );
    } finally {
      setIsEnteringGuest(false);
    }
  };

  const hasActiveGuestWorkspace =
    sessionStatus === 'ready' &&
    session.mode === 'guest' &&
    activeWorkspace !== null;

  const displayedOverview =
    hasActiveGuestWorkspace &&
    overview !== null &&
    overview.workspaceId === activeWorkspace.id
      ? overview
      : null;

  return (
    <div className="flex flex-col gap-6">
      {/* Primary Hero Workspace Card */}
      <Card tone="ivory" className="p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
          <div className="md:col-span-7 flex flex-col justify-between gap-4">
            <div className="flex flex-col gap-2.5">
              <p className="text-xs font-medium text-ink-secondary">
                <span>استودیوی یادگیری محلی</span>
                <span aria-hidden="true"> · </span>
                <LtrText mono>FSRS-6</LtrText>
                {hasActiveGuestWorkspace && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="text-primary-brown font-semibold">
                      {activeWorkspace.name}
                    </span>
                  </>
                )}
              </p>

              <h1 className="text-xl sm:text-2xl font-bold text-deep-brown leading-snug text-balance">
                {hasActiveGuestWorkspace
                  ? `نمای کلی یادگیری در ${activeWorkspace.name}`
                  : 'استودیوی شخصی یادگیری واژگان با متن و رونوشت'}
              </h1>

              <p className="text-sm text-ink-variant leading-relaxed">
                رونوشت‌ها و زیرنویس‌های انگلیسی را وارد کنید، واژگان را با
                شواهد دقیق متنی در کتابخانه ذخیره نمایید و با زمان‌بندی تطبیقی{' '}
                <LtrText mono>FSRS-6</LtrText> به‌صورت آفلاین و محلی مرور کنید.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              {hasActiveGuestWorkspace ? (
                <>
                  <Link
                    to={APP_ROUTES.REVIEW}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs sm:text-sm font-semibold shadow-sm transition-colors whitespace-nowrap"
                  >
                    <MaterialIcon name="quiz" className="text-[18px]" />
                    <span>
                      {displayedOverview !== null &&
                      displayedOverview.flashcards.dueCount > 0
                        ? `شروع مرور (${toPersianDigits(displayedOverview.flashcards.dueCount)} کارت آماده)`
                        : 'صف مرور و تمرین'}
                    </span>
                  </Link>

                  <Link
                    to={APP_ROUTES.IMPORT}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    <MaterialIcon name="add_circle" className="text-[18px]" />
                    <span>افزودن رونوشت و محتوا</span>
                  </Link>

                  <button
                    type="button"
                    onClick={() => void resetSessionPreview()}
                    className="inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 rounded-xl bg-ivory hover:bg-beige border border-warm-border text-ink-variant text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <MaterialIcon name="logout" className="text-[18px]" />
                    <span>خروج از نشست مهمان</span>
                  </button>
                </>
              ) : (
                <>
                  <Button
                    variant="primary"
                    size="md"
                    disabled={isEnteringGuest || sessionStatus === 'loading'}
                    onClick={() => void handleQuickGuestEntry()}
                  >
                    <MaterialIcon name="play_arrow" className="text-[18px]" />
                    <span>
                      {isEnteringGuest
                        ? 'در حال آماده‌سازی فضای کار...'
                        : 'ورود به فضای کار مهمان'}
                    </span>
                  </Button>

                  <Link
                    to={APP_ROUTES.AUTH}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    <MaterialIcon name="login" className="text-[18px]" />
                    <span>صفحه ورود و مهمان</span>
                  </Link>

                  {sessionStatus === 'error' && (
                    <Button
                      variant="secondary"
                      size="md"
                      onClick={() => void hydrateSession()}
                    >
                      <MaterialIcon name="refresh" className="text-[18px]" />
                      <span>تلاش مجدد بازیابی نشست</span>
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="md:col-span-5">
            <div className="aspect-[4/3] md:aspect-auto md:h-full w-full rounded-2xl overflow-hidden bg-beige border border-warm-border flex items-center justify-center">
              {heroImageFailed ? (
                <div className="flex flex-col items-center gap-2 p-4 text-center text-medium-brown">
                  <MaterialIcon name="menu_book" className="text-[48px]" />
                  <span className="text-xs font-medium">
                    استودیوی مطالعه محلی
                  </span>
                </div>
              ) : (
                <img
                  src={editorialNotebookImg}
                  alt="میز مطالعه آرام با دفترچه یادداشت و قلم"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImageFailed(true)}
                  className="w-full h-full object-cover"
                />
              )}
            </div>
          </div>
        </div>
      </Card>

      {sessionStatus === 'loading' && (
        <StateNotice
          tone="info"
          title="در حال بازیابی نشست محلی"
          message="در حال بررسی فضای کار و وضعیت نشست ذخیره‌شده در مرورگر..."
        />
      )}

      {sessionStatus === 'error' && sessionErrorMessageFa !== null && (
        <StateNotice
          tone="error"
          title="خطا در بازیابی فضای کار محلی"
          message={sessionErrorMessageFa}
        />
      )}

      {guestEntryErrorFa !== null && (
        <StateNotice
          tone="error"
          title="خطا در فعال‌سازی فضای کار"
          message={guestEntryErrorFa}
        />
      )}

      {hasActiveGuestWorkspace &&
        isOverviewLoading &&
        displayedOverview === null && (
          <StateNotice
            tone="info"
            title="در حال بارگذاری آمار فضای کار"
            message="در حال محاسبه واژگان، فلش‌کارت‌های سررسیدشده و سابقه مرور..."
          />
        )}

      {hasActiveGuestWorkspace && overviewErrorFa !== null && (
        <StateNotice
          tone="error"
          title="خطا در دریافت وضعیت فضای کار"
          message={overviewErrorFa}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadOverview()}
            >
              تلاش مجدد
            </Button>
          }
        />
      )}

      {hasActiveGuestWorkspace && displayedOverview !== null && (() => {
        const currentOverview = displayedOverview;
        return (
        <>
          {currentOverview.flashcards.repairRequiredCount > 0 && (
            <StateNotice
              tone="warning"
              title={`${toPersianDigits(currentOverview.flashcards.repairRequiredCount)} فلش‌کارت نیازمند بررسی سابقه زمان‌بندی است`}
              message="برای جلوگیری از زمان‌بندی نادرست، این کارت‌ها از صف مرور جدا شده‌اند و از بخش مرور قابل بررسی یا ترمیم ایمن هستند."
              action={
                <Link
                  to={APP_ROUTES.REVIEW}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-ivory border border-warm-border text-xs font-semibold text-deep-brown hover:bg-beige"
                >
                  <span>بررسی در صفحه مرور</span>
                </Link>
              }
            />
          )}

          {/* Core Workspace KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card tone="ivory" className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">
                  صف مرور امروز
                </span>
                <MaterialIcon
                  name="quiz"
                  className="text-[20px] text-primary-brown"
                />
              </div>
              <p className="text-2xl font-bold text-deep-brown tabular-nums">
                {toPersianDigits(currentOverview.flashcards.dueCount)}
              </p>
              <p className="text-xs text-ink-variant tabular-nums">
                {toPersianDigits(currentOverview.flashcards.dueByTier.learningCount)}{' '}
                در حال یادگیری
                <span aria-hidden="true"> · </span>
                {toPersianDigits(currentOverview.flashcards.dueByTier.newCount)}{' '}
                جدید
                <span aria-hidden="true"> · </span>
                {toPersianDigits(currentOverview.flashcards.upcomingCount)} در
                انتظار موعد
              </p>
              <Link
                to={APP_ROUTES.REVIEW}
                className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4 pt-1 self-start"
              >
                ورود به جلسه مرور
              </Link>
            </Card>

            <Card tone="ivory" className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">
                  کتابخانه واژگان
                </span>
                <MaterialIcon
                  name="library_books"
                  className="text-[20px] text-primary-brown"
                />
              </div>
              <p className="text-2xl font-bold text-deep-brown tabular-nums">
                {toPersianDigits(currentOverview.vocabulary.activeCount)}
              </p>
              <p className="text-xs text-ink-variant tabular-nums">
                {toPersianDigits(
                  currentOverview.vocabulary.uniqueActiveLexicalFormCount,
                )}{' '}
                واژه یکتا
                <span aria-hidden="true"> · </span>
                {toPersianDigits(currentOverview.vocabulary.archivedCount)}{' '}
                بایگانی‌شده
              </p>
              <Link
                to={APP_ROUTES.LIBRARY}
                className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4 pt-1 self-start"
              >
                مشاهده کتابخانه
              </Link>
            </Card>

            <Card tone="ivory" className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">
                  دسته‌ها و فلش‌کارت‌ها
                </span>
                <MaterialIcon
                  name="style"
                  className="text-[20px] text-primary-brown"
                />
              </div>
              <p className="text-2xl font-bold text-deep-brown tabular-nums">
                {toPersianDigits(currentOverview.flashcards.activeCount)}
              </p>
              <p className="text-xs text-ink-variant tabular-nums">
                در {toPersianDigits(currentOverview.decks.activeCount)} دسته فعال
                <span aria-hidden="true"> · </span>
                {toPersianDigits(currentOverview.flashcards.archivedCount)} کارت
                بایگانی‌شده
              </p>
              <div className="flex items-center gap-3 pt-1">
                <Link
                  to={APP_ROUTES.FLASHCARDS}
                  className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4"
                >
                  فلش‌کارت‌ها
                </Link>
                <Link
                  to={APP_ROUTES.DECKS}
                  className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4"
                >
                  دسته‌ها
                </Link>
              </div>
            </Card>

            <Card tone="ivory" className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">
                  رونوشت‌ها و منابع
                </span>
                <MaterialIcon
                  name="subtitles"
                  className="text-[20px] text-primary-brown"
                />
              </div>
              <p className="text-2xl font-bold text-deep-brown tabular-nums">
                {toPersianDigits(currentOverview.media.activeTranscriptCount)}
              </p>
              <p className="text-xs text-ink-variant tabular-nums">
                {toPersianDigits(currentOverview.media.activeMediaCount)} منبع
                رسانه فعال
                <span aria-hidden="true"> · </span>
                {toPersianDigits(currentOverview.media.totalTranscriptCount)}{' '}
                نسخه رونوشت
              </p>
              <Link
                to={APP_ROUTES.QUEUE}
                className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4 pt-1 self-start"
              >
                فهرست رونوشت‌ها
              </Link>
            </Card>
          </div>

          {/* Daily Goal Progress + Active Decks */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Card tone="cream" className="lg:col-span-5 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-deep-brown">
                    هدف روزانه و پیوستگی
                  </h2>
                  <Link
                    to={APP_ROUTES.ANALYTICS}
                    className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4"
                  >
                    تحلیل کامل
                  </Link>
                </div>

                <div className="flex items-baseline justify-between gap-2 tabular-nums">
                  <p className="text-lg font-bold text-deep-brown">
                    {toPersianDigits(currentOverview.reviews.todayReviews)} از{' '}
                    {toPersianDigits(currentOverview.reviews.dailyGoalTarget)}{' '}
                    مرور امروز
                  </p>
                  <span className="text-xs font-semibold text-primary-brown">
                    {toPersianDigits(
                      currentOverview.reviews.dailyGoalProgressPct,
                    )}
                    ٪
                  </span>
                </div>

                <div
                  className="w-full h-2.5 rounded-full bg-surface-high overflow-hidden"
                  role="progressbar"
                  aria-label="پیشرفت هدف مرور روزانه"
                  aria-valuenow={currentOverview.reviews.dailyGoalProgressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full bg-primary-brown transition-all"
                    style={{
                      width: `${currentOverview.reviews.dailyGoalProgressPct}%`,
                    }}
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 text-xs tabular-nums">
                  <div className="rounded-xl bg-ivory border border-warm-border p-3">
                    <p className="text-ink-secondary">پیوستگی</p>
                    <p className="font-bold text-deep-brown mt-1">
                      {toPersianDigits(
                        currentOverview.reviews.currentStreakDays,
                      )}{' '}
                      روز
                    </p>
                  </div>
                  <div className="rounded-xl bg-ivory border border-warm-border p-3">
                    <p className="text-ink-secondary">کل مرورها</p>
                    <p className="font-bold text-deep-brown mt-1">
                      {toPersianDigits(currentOverview.reviews.totalReviews)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-ivory border border-warm-border p-3">
                    <p className="text-ink-secondary">نرخ یادآوری</p>
                    <p className="font-bold text-deep-brown mt-1">
                      {currentOverview.reviews.retentionRatePct !== null
                        ? `${toPersianDigits(currentOverview.reviews.retentionRatePct)}٪`
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-warm-border text-xs">
                <span className="text-ink-secondary">
                  هدف روزانه فعلی:{' '}
                  {toPersianDigits(currentOverview.reviews.dailyGoalTarget)} کارت
                </span>
                <Link
                  to={APP_ROUTES.SETTINGS}
                  className="font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4"
                >
                  تغییر در تنظیمات
                </Link>
              </div>
            </Card>

            <Card tone="ivory" className="lg:col-span-7 p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-deep-brown">
                  دسته‌های فعال مرور
                </h2>
                <Link
                  to={APP_ROUTES.DECKS}
                  className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4"
                >
                  مدیریت همه دسته‌ها
                </Link>
              </div>

              {currentOverview.decks.summaries.length === 0 ? (
                <StateNotice
                  tone="info"
                  title="هنوز دسته‌ای ساخته نشده است"
                  message="برای دسته‌بندی فلش‌کارت‌ها و شروع مرور، اولین دسته خود را ایجاد کنید یا یک رونوشت جدید وارد نمایید."
                  action={
                    <Link
                      to={APP_ROUTES.DECKS}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl bg-primary-brown text-ivory text-xs font-semibold"
                    >
                      <span>ایجاد اولین دسته</span>
                    </Link>
                  }
                />
              ) : (
                <div className="divide-y divide-warm-border">
                  {currentOverview.decks.summaries.slice(0, 5).map((summary) => (
                    <div
                      key={summary.deck.id}
                      className="py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-bold text-deep-brown truncate">
                          {summary.deck.title}
                        </p>
                        <p className="text-xs text-ink-secondary tabular-nums">
                          {toPersianDigits(summary.activeFlashcardCount)} کارت
                          فعال
                          <span aria-hidden="true"> · </span>
                          {toPersianDigits(summary.dueCount)} آماده مرور
                          <span aria-hidden="true"> · </span>
                          {toPersianDigits(summary.reviewCountTotal)} مرور
                          ثبت‌شده
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Link
                          to={`${APP_ROUTES.FLASHCARDS}?deckId=${encodeURIComponent(summary.deck.id)}`}
                          className="inline-flex items-center min-h-[36px] px-3 py-1.5 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-xs font-semibold text-deep-brown transition-colors"
                        >
                          کارت‌ها
                        </Link>
                        <Link
                          to={`${APP_ROUTES.REVIEW}?deckId=${encodeURIComponent(summary.deck.id)}`}
                          className="inline-flex items-center min-h-[36px] px-3 py-1.5 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs font-semibold transition-colors"
                        >
                          مرور
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
        );
      })()}
    </div>
  );
}
