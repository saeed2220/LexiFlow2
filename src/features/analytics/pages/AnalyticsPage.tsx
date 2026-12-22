import {useCallback, useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {
  getLearningErrorMessageFa,
  type WorkspaceOverviewDto,
} from '../../../application';
import {
  CEFR_LEVELS,
  FSRS_CARD_STATES,
  REVIEW_GRADES,
  VOCABULARY_CATEGORIES,
  type Workspace,
} from '../../../domain';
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
import {WorkspaceSessionGate} from '../../learning/WorkspaceSessionGate';
import {
  CATEGORY_LABELS_FA,
  REVIEW_GRADE_OPTIONS,
} from '../../learning/learningViewHelpers';
import {getFsrsStateLabelFa} from '../../review/reviewSessionHelpers';

function AnalyticsWorkspace({workspace}: {readonly workspace: Workspace}) {
  const {container, session} = useAppContainer();
  const dailyGoalTarget = session.profile?.dailyGoalTarget ?? 20;

  const [overview, setOverview] = useState<WorkspaceOverviewDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorFa, setErrorFa] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setIsLoading(true);
    setErrorFa(null);
    try {
      const next = await container.studyAnalyticsUseCase.loadWorkspaceOverview({
        workspaceId: workspace.id,
        dailyGoalTarget,
      });
      setOverview(next);
    } catch (error) {
      setErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsLoading(false);
    }
  }, [container.studyAnalyticsUseCase, dailyGoalTarget, workspace.id]);

  useEffect(() => {
    let cancelled = false;

    void container.studyAnalyticsUseCase
      .loadWorkspaceOverview({
        workspaceId: workspace.id,
        dailyGoalTarget,
      })
      .then((next) => {
        if (cancelled) {
          return;
        }
        setOverview(next);
        setErrorFa(null);
        setIsLoading(false);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setErrorFa(getLearningErrorMessageFa(error));
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [container.studyAnalyticsUseCase, dailyGoalTarget, workspace.id]);

  const maxDailyReviews =
    overview !== null
      ? Math.max(
          1,
          ...overview.reviews.last14Days.map((day) => day.reviewCount),
        )
      : 1;

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <Card tone="ivory" className="p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-deep-brown">
              پیشرفت و تحلیل یادگیری
            </h1>
            <p className="text-xs text-ink-secondary tabular-nums">
              گزارش زنده از سوابق مرور <LtrText mono>FSRS-6</LtrText>، هدف
              روزانه و توزیع واژگان
              <span aria-hidden="true"> · </span>
              فضای کار: {workspace.name}
            </p>
          </div>
          <Button
            variant="secondary"
            size="md"
            disabled={isLoading}
            onClick={() => void loadAnalytics()}
          >
            <MaterialIcon name="refresh" className="text-[18px]" />
            <span>به‌روزرسانی آمار</span>
          </Button>
        </div>
      </Card>

      {isLoading && overview === null ? (
        <Card tone="ivory" className="p-6">
          <StateNotice
            tone="info"
            title="در حال محاسبه آمار یادگیری"
            message="در حال جمع‌آوری سوابق مرور، وضعیت فلش‌کارت‌ها و توزیع واژگان..."
          />
        </Card>
      ) : errorFa !== null ? (
        <StateNotice
          tone="error"
          title="خطا در دریافت داده‌های تحلیلی"
          message={errorFa}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadAnalytics()}
            >
              تلاش مجدد
            </Button>
          }
        />
      ) : (
        overview !== null && (
          <>
            {overview.vocabulary.activeCount === 0 &&
              overview.flashcards.activeCount === 0 &&
              overview.reviews.totalReviews === 0 && (
                <StateNotice
                  tone="info"
                  title="داده‌ای برای تحلیل پیشرفت ثبت نشده است"
                  message="با افزودن واژه، ساخت فلش‌کارت یا واردکردن رونوشت، آمار پیشرفت، پیوستگی روزانه و توزیع سطوح به‌صورت خودکار محاسبه می‌شوند."
                  action={
                    <div className="flex flex-wrap gap-2">
                      <Link
                        to={APP_ROUTES.IMPORT}
                        className="inline-flex items-center min-h-[38px] px-3 py-1.5 rounded-xl bg-primary-brown text-ivory text-xs font-semibold"
                      >
                        افزودن محتوا
                      </Link>
                      <Link
                        to={APP_ROUTES.LIBRARY}
                        className="inline-flex items-center min-h-[38px] px-3 py-1.5 rounded-xl bg-ivory border border-warm-border text-deep-brown text-xs font-semibold"
                      >
                        رفتن به کتابخانه
                      </Link>
                    </div>
                  }
                />
              )}

            {/* KPI Summary Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card tone="ivory" className="p-4 space-y-2">
                <p className="text-xs font-semibold text-ink-secondary">
                  هدف روزانه امروز
                </p>
                <p className="text-2xl font-bold text-deep-brown tabular-nums">
                  {toPersianDigits(overview.reviews.todayReviews)} /{' '}
                  {toPersianDigits(overview.reviews.dailyGoalTarget)}
                </p>
                <div className="w-full h-2 rounded-full bg-surface-high overflow-hidden">
                  <div
                    className="h-full bg-primary-brown"
                    style={{
                      width: `${overview.reviews.dailyGoalProgressPct}%`,
                    }}
                  />
                </div>
                <p className="text-xs text-ink-variant tabular-nums">
                  {toPersianDigits(overview.reviews.dailyGoalProgressPct)}٪ هدف
                  امروز محقق شده
                </p>
              </Card>

              <Card tone="ivory" className="p-4 space-y-2">
                <p className="text-xs font-semibold text-ink-secondary">
                  پیوستگی مطالعه (Streak)
                </p>
                <p className="text-2xl font-bold text-deep-brown tabular-nums">
                  {toPersianDigits(overview.reviews.currentStreakDays)} روز
                </p>
                <p className="text-xs text-ink-variant tabular-nums">
                  مجموع مرورهای ثبت‌شده:{' '}
                  {toPersianDigits(overview.reviews.totalReviews)}
                </p>
              </Card>

              <Card tone="ivory" className="p-4 space-y-2">
                <p className="text-xs font-semibold text-ink-secondary">
                  نرخ یادآوری موفق
                </p>
                <p className="text-2xl font-bold text-deep-brown tabular-nums">
                  {overview.reviews.retentionRatePct !== null
                    ? `${toPersianDigits(overview.reviews.retentionRatePct)}٪`
                    : '—'}
                </p>
                <p className="text-xs text-ink-variant">
                  نسبت پاسخ‌های غیر از «دوباره» در کل سوابق مرور
                </p>
              </Card>

              <Card tone="ivory" className="p-4 space-y-2">
                <p className="text-xs font-semibold text-ink-secondary">
                  وضعیت صف مرور
                </p>
                <p className="text-2xl font-bold text-deep-brown tabular-nums">
                  {toPersianDigits(overview.flashcards.dueCount)} آماده
                </p>
                <p className="text-xs text-ink-variant tabular-nums">
                  {toPersianDigits(overview.flashcards.overdueReviewCount)}{' '}
                  عقب‌افتاده
                  <span aria-hidden="true"> · </span>
                  {toPersianDigits(overview.flashcards.upcomingCount)} آینده
                  {overview.flashcards.repairRequiredCount > 0 && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span className="font-semibold text-caramel-ink">
                        {toPersianDigits(
                          overview.flashcards.repairRequiredCount,
                        )}{' '}
                        نیازمند بررسی
                      </span>
                    </>
                  )}
                </p>
              </Card>
            </div>

            {/* 14-Day Activity Chart */}
            <Card tone="ivory" className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-deep-brown">
                    روند مرور ۱۴ روز اخیر
                  </h2>
                  <p className="text-xs text-ink-secondary">
                    تعداد کل پاسخ‌های ثبت‌شده در هر روز (تفکیک روزانه بر اساس
                    ساعت محلی)
                  </p>
                </div>
                <span className="text-xs text-ink-secondary tabular-nums">
                  بیشینه روزانه:{' '}
                  {toPersianDigits(
                    Math.max(
                      0,
                      ...overview.reviews.last14Days.map((d) => d.reviewCount),
                    ),
                  )}{' '}
                  مرور
                </span>
              </div>

              <div className="grid grid-cols-7 sm:grid-cols-14 gap-2 items-end pt-2">
                {overview.reviews.last14Days.map((day) => {
                  const barHeightPct =
                    day.reviewCount === 0
                      ? 4
                      : Math.max(
                          12,
                          Math.round((day.reviewCount / maxDailyReviews) * 100),
                        );

                  return (
                    <div
                      key={day.dateKey}
                      className="flex flex-col items-center gap-1.5"
                      aria-label={`${day.shortDateLabelFa}: ${toPersianDigits(day.reviewCount)} مرور`}
                    >
                      <span className="text-[11px] font-semibold text-deep-brown tabular-nums">
                        {toPersianDigits(day.reviewCount)}
                      </span>
                      <div className="w-full max-w-[26px] h-28 rounded-lg bg-surface-low border border-warm-border flex items-end overflow-hidden p-0.5">
                        <div
                          className={
                            day.reviewCount > 0
                              ? 'w-full rounded-md bg-primary-brown transition-all'
                              : 'w-full rounded-md bg-warm-border/60'
                          }
                          style={{height: `${barHeightPct}%`}}
                        />
                      </div>
                      <span className="text-[10px] text-ink-secondary tabular-nums whitespace-nowrap">
                        {day.shortDateLabelFa}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Card>

            {/* FSRS State Breakdown & Review Grade Distribution */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card tone="cream" className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-deep-brown">
                    وضعیت حافظه فلش‌کارت‌ها (<LtrText mono>FSRS-6</LtrText>)
                  </h2>
                  <span className="text-xs text-ink-secondary tabular-nums">
                    {toPersianDigits(overview.flashcards.studyEligibleCount)} کارت
                    فعال قابل مرور
                  </span>
                </div>

                <div className="space-y-3">
                  {FSRS_CARD_STATES.map((state) => {
                    const count = overview.flashcards.stateDistribution[state];
                    const total = Math.max(
                      1,
                      overview.flashcards.studyEligibleCount,
                    );
                    const pct =
                      overview.flashcards.studyEligibleCount > 0
                        ? Math.round((count / total) * 100)
                        : 0;

                    return (
                      <div key={state} className="space-y-1">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="font-semibold text-deep-brown">
                            {getFsrsStateLabelFa(state)}
                          </span>
                          <span className="text-ink-secondary">
                            {toPersianDigits(count)} کارت ({toPersianDigits(pct)}
                            ٪)
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-surface-high overflow-hidden">
                          <div
                            className="h-full bg-primary-brown"
                            style={{width: `${pct}%`}}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>

              <Card tone="cream" className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-deep-brown">
                    توزیع نمرات مرور
                  </h2>
                  <span className="text-xs text-ink-secondary tabular-nums">
                    کل ثبت‌ها: {toPersianDigits(overview.reviews.totalReviews)}
                  </span>
                </div>

                <div className="space-y-3">
                  {REVIEW_GRADES.map((grade) => {
                    const count = overview.reviews.gradeDistribution[grade];
                    const labelFa =
                      REVIEW_GRADE_OPTIONS.find((opt) => opt.grade === grade)
                        ?.labelFa ?? grade;
                    const pct =
                      overview.reviews.totalReviews > 0
                        ? Math.round(
                            (count / overview.reviews.totalReviews) * 100,
                          )
                        : 0;

                    return (
                      <div key={grade} className="space-y-1">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="font-semibold text-deep-brown">
                            {labelFa}
                          </span>
                          <span className="text-ink-secondary">
                            {toPersianDigits(count)} ({toPersianDigits(pct)}٪)
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-surface-high overflow-hidden">
                          <div
                            className={
                              grade === 'again'
                                ? 'h-full bg-caramel'
                                : 'h-full bg-primary-brown'
                            }
                            style={{width: `${pct}%`}}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>

            {/* Vocabulary CEFR + Category + Media Coverage */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card tone="ivory" className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-deep-brown">
                    توزیع سطوح <LtrText>CEFR</LtrText> واژگان فعال
                  </h2>
                  <span className="text-xs text-ink-secondary tabular-nums">
                    {toPersianDigits(overview.vocabulary.activeCount)} مدخل (
                    {toPersianDigits(
                      overview.vocabulary.uniqueActiveLexicalFormCount,
                    )}{' '}
                    واژه یکتا)
                  </span>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 text-center tabular-nums">
                  {CEFR_LEVELS.map((level) => (
                    <div
                      key={level}
                      className="rounded-xl bg-surface-low border border-warm-border p-3"
                    >
                      <LtrText className="text-xs font-bold text-primary-brown">
                        {level}
                      </LtrText>
                      <p className="text-lg font-bold text-deep-brown mt-1">
                        {toPersianDigits(
                          overview.vocabulary.cefrDistribution[level],
                        )}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-warm-border space-y-2">
                  <p className="text-xs font-semibold text-ink-secondary">
                    دسته‌بندی واژگانی
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs tabular-nums">
                    {VOCABULARY_CATEGORIES.map((category) => (
                      <div
                        key={category}
                        className="rounded-lg bg-surface-low border border-warm-border px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <span className="text-ink-variant">
                          {CATEGORY_LABELS_FA[category]}
                        </span>
                        <span className="font-bold text-deep-brown">
                          {toPersianDigits(
                            overview.vocabulary.categoryDistribution[category],
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>

              <Card tone="ivory" className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-deep-brown">
                    عملکرد دسته‌ها و پوشش رسانه
                  </h2>
                  <Link
                    to={APP_ROUTES.QUEUE}
                    className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4"
                  >
                    فهرست رونوشت‌ها
                  </Link>
                </div>

                <div className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
                  <div className="rounded-xl bg-surface-low border border-warm-border p-3">
                    <p className="text-ink-secondary">منابع فعال</p>
                    <p className="text-base font-bold text-deep-brown mt-1">
                      {toPersianDigits(overview.media.activeMediaCount)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-surface-low border border-warm-border p-3">
                    <p className="text-ink-secondary">رونوشت فعال</p>
                    <p className="text-base font-bold text-deep-brown mt-1">
                      {toPersianDigits(overview.media.activeTranscriptCount)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-surface-low border border-warm-border p-3">
                    <p className="text-ink-secondary">کل نسخه‌ها</p>
                    <p className="text-base font-bold text-deep-brown mt-1">
                      {toPersianDigits(overview.media.totalTranscriptCount)}
                    </p>
                  </div>
                </div>

                {overview.decks.summaries.length === 0 ? (
                  <p className="text-xs text-ink-secondary">
                    هنوز دسته‌ای در این فضای کار ایجاد نشده است.
                  </p>
                ) : (
                  <div className="divide-y divide-warm-border">
                    {overview.decks.summaries.map((summary) => (
                      <div
                        key={summary.deck.id}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-deep-brown truncate">
                            {summary.deck.title}
                          </p>
                          <p className="text-ink-secondary">
                            {toPersianDigits(summary.activeFlashcardCount)} فعال
                            <span aria-hidden="true"> · </span>
                            {toPersianDigits(summary.dueCount)} آماده
                            <span aria-hidden="true"> · </span>
                            {toPersianDigits(summary.upcomingCount)} آینده
                            <span aria-hidden="true"> · </span>
                            {toPersianDigits(summary.reviewCountTotal)} مرور
                          </p>
                        </div>
                        <Link
                          to={`${APP_ROUTES.REVIEW}?deckId=${encodeURIComponent(summary.deck.id)}`}
                          className="font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4 shrink-0"
                        >
                          مرور دسته
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </>
        )
      )}
    </div>
  );
}

export function AnalyticsPage() {
  return (
    <WorkspaceSessionGate>
      {(workspace) => <AnalyticsWorkspace workspace={workspace} />}
    </WorkspaceSessionGate>
  );
}
