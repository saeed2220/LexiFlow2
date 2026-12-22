import {useEffect, useState, type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import type {Workspace} from '../../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  Input,
  LtrText,
  MaterialIcon,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';
import {LocalBackupCard} from '../components/LocalBackupCard';

const DAILY_GOAL_PRESETS = [10, 20, 30, 50] as const;

export function SettingsPage() {
  const {
    container,
    session,
    sessionStatus,
    sessionErrorMessageFa,
    hydrateSession,
    enterGuestPreview,
    selectActiveWorkspace,
  } = useAppContainer();

  const activeWorkspace = session.workspace;
  const activeProfile = session.profile;

  const [dirtyDailyGoalText, setDirtyDailyGoalText] = useState<string | null>(
    null,
  );
  const dailyGoalText =
    dirtyDailyGoalText ?? String(activeProfile?.dailyGoalTarget ?? 20);
  const [isSavingGoal, setIsSavingGoal] = useState(false);
  const [goalSuccessFa, setGoalSuccessFa] = useState<string | null>(null);
  const [goalErrorFa, setGoalErrorFa] = useState<string | null>(null);

  const [guestWorkspaces, setGuestWorkspaces] = useState<readonly Workspace[]>(
    [],
  );
  const [isLoadingWorkspaces, setIsLoadingWorkspaces] = useState(false);
  const [switchingWorkspaceId, setSwitchingWorkspaceId] = useState<string | null>(
    null,
  );
  const [workspaceSwitchErrorFa, setWorkspaceSwitchErrorFa] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (sessionStatus !== 'ready' || session.mode !== 'guest') {
      return;
    }

    let cancelled = false;
    void container.guestSessionUseCase
      .listAvailableGuestWorkspaces()
      .then((list) => {
        if (cancelled) {
          return;
        }
        setGuestWorkspaces(list);
        setIsLoadingWorkspaces(false);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setGuestWorkspaces([]);
        setIsLoadingWorkspaces(false);
      });

    return () => {
      cancelled = true;
    };
  }, [container.guestSessionUseCase, session.mode, sessionStatus]);

  const handleSavePreferences = async (event: FormEvent) => {
    event.preventDefault();
    if (activeWorkspace === null || isSavingGoal) {
      return;
    }

    const parsedGoal = Number(dailyGoalText.trim());
    if (
      !Number.isInteger(parsedGoal) ||
      parsedGoal < 1 ||
      parsedGoal > 500
    ) {
      setGoalErrorFa('هدف روزانه باید یک عدد صحیح بین ۱ تا ۵۰۰ باشد.');
      setGoalSuccessFa(null);
      return;
    }

    setIsSavingGoal(true);
    setGoalErrorFa(null);
    setGoalSuccessFa(null);

    try {
      await container.guestSessionUseCase.updateWorkspacePreferences(
        {
          workspaceId: activeWorkspace.id,
          uiLocale: 'fa',
          dailyGoalTarget: parsedGoal,
        },
        activeProfile?.id,
      );
      await hydrateSession();
      setDirtyDailyGoalText(null);
      setGoalSuccessFa(
        `هدف مرور روزانه روی ${toPersianDigits(parsedGoal)} کارت در روز ذخیره شد.`,
      );
    } catch {
      setGoalErrorFa(
        'ذخیره تنظیمات فضای کار در حافظه محلی با خطا مواجه شد.',
      );
    } finally {
      setIsSavingGoal(false);
    }
  };

  const handleSwitchWorkspace = async (workspaceId: string) => {
    if (switchingWorkspaceId !== null || activeWorkspace?.id === workspaceId) {
      return;
    }
    setSwitchingWorkspaceId(workspaceId);
    setWorkspaceSwitchErrorFa(null);
    try {
      await selectActiveWorkspace(workspaceId);
      setGoalSuccessFa(null);
    } catch {
      setWorkspaceSwitchErrorFa(
        'تغییر فضای کار فعال با خطا مواجه شد.',
      );
    } finally {
      setSwitchingWorkspaceId(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Card tone="ivory" className="p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-deep-brown">
              تنظیمات و حریم خصوصی
            </h1>
            <p className="text-xs text-ink-secondary">
              مدیریت هدف مطالعه روزانه، فضای کار محلی، اصول حریم خصوصی و
              پشتیبان‌گیری نسخه‌دار
            </p>
          </div>
          <Link
            to={APP_ROUTES.PRIVACY}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-xs font-semibold text-deep-brown transition-colors self-start"
          >
            <MaterialIcon name="verified_user" className="text-[16px]" />
            <span>اصول حریم خصوصی</span>
          </Link>
        </div>
      </Card>

      {/* Study & Workspace Preferences */}
      <Card tone="ivory" className="p-5 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-beige border border-warm-border text-primary-brown flex items-center justify-center shrink-0">
            <MaterialIcon name="tune" className="text-[20px]" />
          </div>
          <div className="space-y-0.5">
            <h2 className="text-base font-bold text-deep-brown">
              ترجیحات مطالعه و فضای کار محلی
            </h2>
            <p className="text-xs text-ink-variant leading-relaxed">
              تنظیمات هدف روزانه مرور در حافظه محلی مرورگر ذخیره شده و در
              داشبورد و صفحه پیشرفت اعمال می‌شوند.
            </p>
          </div>
        </div>

        {sessionStatus === 'loading' ? (
          <StateNotice
            tone="info"
            title="در حال بازیابی نشست محلی"
            message="لطفاً چند لحظه صبر کنید..."
          />
        ) : sessionStatus === 'error' ? (
          <StateNotice
            tone="error"
            title="خطا در دسترسی به تنظیمات نشست"
            message={
              sessionErrorMessageFa ??
              'امکان خواندن نشست محلی از مرورگر وجود ندارد.'
            }
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void hydrateSession()}
              >
                تلاش مجدد
              </Button>
            }
          />
        ) : session.mode !== 'guest' || activeWorkspace === null ? (
          <StateNotice
            tone="info"
            title="نشست مهمان فعال نیست"
            message="برای تنظیم هدف مرور روزانه و مدیریت فضای کار، ابتدا وارد حالت مهمان محلی شوید. بخش پشتیبان‌گیری در پایین همچنان در دسترس است."
            action={
              <Button
                variant="primary"
                size="sm"
                onClick={() => void enterGuestPreview()}
              >
                فعال‌سازی فضای کار مهمان
              </Button>
            }
          />
        ) : (
          <div className="space-y-5">
            <form
              onSubmit={(event) => void handleSavePreferences(event)}
              className="space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex-1 max-w-xs space-y-1">
                  <Input
                    id="daily-goal-input"
                    label="هدف مرور روزانه (تعداد کارت)"
                    type="number"
                    min={1}
                    max={500}
                    step={1}
                    value={dailyGoalText}
                    disabled={isSavingGoal}
                    onChange={(event) =>
                      setDirtyDailyGoalText(event.target.value)
                    }
                  />
                  <p className="text-[11px] text-ink-secondary">
                    عددی بین ۱ تا ۵۰۰ کارت در روز انتخاب کنید.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pb-6 sm:pb-6">
                  {DAILY_GOAL_PRESETS.map((preset) => (
                    <Button
                      key={preset}
                      type="button"
                      variant={
                        Number(dailyGoalText) === preset
                          ? 'primary'
                          : 'secondary'
                      }
                      size="sm"
                      disabled={isSavingGoal}
                      onClick={() => setDirtyDailyGoalText(String(preset))}
                    >
                      {toPersianDigits(preset)} کارت
                    </Button>
                  ))}
                </div>
              </div>

              {goalSuccessFa !== null && (
                <StateNotice
                  tone="success"
                  title="تنظیمات ذخیره شد"
                  message={goalSuccessFa}
                />
              )}

              {goalErrorFa !== null && (
                <StateNotice
                  tone="error"
                  title="خطا در ذخیره تنظیمات"
                  message={goalErrorFa}
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-ink-secondary tabular-nums">
                  زبان رابط کاربری: فارسی (RTL)
                  <span aria-hidden="true"> · </span>
                  محتوای آموزشی: <LtrText>English (LTR)</LtrText>
                  <span aria-hidden="true"> · </span>
                  فضای کار فعال: {activeWorkspace.name}
                </p>

                <Button type="submit" variant="primary" disabled={isSavingGoal}>
                  <MaterialIcon name="save" className="text-[18px]" />
                  <span>
                    {isSavingGoal ? 'در حال ذخیره...' : 'ذخیره هدف روزانه'}
                  </span>
                </Button>
              </div>
            </form>

            {/* Local Guest Workspaces */}
            <div className="pt-4 border-t border-warm-border space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-deep-brown">
                  فضاهای کار محلی ذخیره‌شده
                </h3>
                {isLoadingWorkspaces && (
                  <span className="text-xs text-ink-secondary">
                    در حال بررسی...
                  </span>
                )}
              </div>

              {workspaceSwitchErrorFa !== null && (
                <StateNotice
                  tone="error"
                  title="خطا در تغییر فضای کار"
                  message={workspaceSwitchErrorFa}
                />
              )}

              {guestWorkspaces.length === 0 ? (
                <p className="text-xs text-ink-secondary">
                  فضای کار فعال: {activeWorkspace.name}
                </p>
              ) : (
                <div className="divide-y divide-warm-border rounded-xl border border-warm-border bg-surface-low px-4">
                  {guestWorkspaces.map((ws) => {
                    const isCurrent = ws.id === activeWorkspace.id;
                    return (
                      <div
                        key={ws.id}
                        className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-bold text-deep-brown">
                            {ws.name}
                          </p>
                          <LtrText
                            mono
                            className="text-[11px] text-ink-secondary"
                          >
                            {ws.id}
                          </LtrText>
                        </div>

                        {isCurrent ? (
                          <span className="font-semibold text-primary-brown">
                            فضای کار فعال
                          </span>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={switchingWorkspaceId !== null}
                            onClick={() => void handleSwitchWorkspace(ws.id)}
                          >
                            {switchingWorkspaceId === ws.id
                              ? 'در حال تغییر...'
                              : 'انتخاب به عنوان فضای کار فعال'}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </Card>

      <LocalBackupCard />
    </div>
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
            Privacy-First · Local-First Architecture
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
          <li>
            استفاده بدون ثبت‌نام (حالت مهمان) با ذخیره‌سازی کامل در IndexedDB
            انجام می‌شود.
          </li>
          <li>
            سوابق مرور و رویدادهای بازنشانی زمان‌بندی به‌صورت append-only
            نگهداری می‌شوند و از طریق پشتیبان JSON قابل خروجی و بازیابی هستند.
          </li>
        </ul>
      </Card>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <Link
          to={APP_ROUTES.SETTINGS}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-xs sm:text-sm font-semibold transition-colors"
        >
          <MaterialIcon name="settings" className="text-[18px]" />
          <span>بازگشت به تنظیمات</span>
        </Link>
        <Link
          to={APP_ROUTES.AUTH}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] w-full px-4 py-2 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs sm:text-sm font-semibold transition-colors"
        >
          <MaterialIcon name="arrow_forward" className="text-[18px]" />
          <span>ورود و حالت مهمان</span>
        </Link>
      </div>
    </div>
  );
}
