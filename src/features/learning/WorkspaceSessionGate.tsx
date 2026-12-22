import {Fragment, useState, type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import type {Workspace} from '../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  MaterialIcon,
  StateNotice,
  useAppContainer,
} from '../../shared';

export interface WorkspaceSessionGateProps {
  readonly children: (workspace: Workspace) => ReactNode;
}

/**
 * Shared guard for learning pages that ensures an active, hydrated workspace
 * exists before loading or mutating learning data via Application Use Cases.
 */
export function WorkspaceSessionGate({children}: WorkspaceSessionGateProps) {
  const {
    session,
    sessionStatus,
    sessionErrorMessageFa,
    hydrateSession,
    enterGuestPreview,
  } = useAppContainer();
  const [isEnteringGuest, setIsEnteringGuest] = useState(false);
  const [guestEntryErrorFa, setGuestEntryErrorFa] = useState<string | null>(
    null,
  );

  if (sessionStatus === 'loading') {
    return (
      <Card tone="ivory" className="p-6">
        <StateNotice
          tone="info"
          title="در حال بازیابی فضای کار محلی"
          message="لطفاً چند لحظه صبر کنید تا نشست و پایگاه‌داده محلی مرورگر آماده شود..."
        />
      </Card>
    );
  }

  if (sessionStatus === 'error') {
    return (
      <Card tone="ivory" className="space-y-4">
        <StateNotice
          tone="error"
          title="خطا در دسترسی به فضای کار محلی"
          message={
            sessionErrorMessageFa ??
            'امکان بازیابی نشست از حافظه محلی مرورگر وجود ندارد.'
          }
        />
        <div className="flex flex-wrap gap-2.5">
          <Button
            variant="secondary"
            size="md"
            onClick={() => void hydrateSession()}
          >
            <MaterialIcon name="refresh" className="text-[18px]" />
            <span>تلاش مجدد بازیابی نشست</span>
          </Button>
          <Link
            to={APP_ROUTES.AUTH}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-sm font-semibold transition-colors"
          >
            <MaterialIcon name="login" className="text-[18px]" />
            <span>صفحه ورود و مهمان</span>
          </Link>
        </div>
      </Card>
    );
  }

  if (session.mode === 'unauthenticated' || session.workspace === null) {
    const handleQuickGuestEntry = async () => {
      setIsEnteringGuest(true);
      setGuestEntryErrorFa(null);
      try {
        await enterGuestPreview();
      } catch {
        setGuestEntryErrorFa(
          'ورود به فضای کار مهمان با خطا مواجه شد. لطفاً دوباره تلاش کنید.',
        );
      } finally {
        setIsEnteringGuest(false);
      }
    };

    return (
      <Card tone="ivory" className="space-y-4 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-beige border border-warm-border text-primary-brown flex items-center justify-center shrink-0">
            <MaterialIcon name="explore" className="text-[22px]" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-deep-brown">
              برای مدیریت و مرور واژگان، فضای کار محلی را فعال کنید
            </h1>
            <p className="text-xs sm:text-sm text-ink-variant leading-relaxed">
              همه واژگان، دسته‌ها، فلش‌کارت‌ها و سوابق مرور به‌صورت محلی در
              فضای کار اختصاصی مرورگر شما ذخیره می‌شوند.
            </p>
          </div>
        </div>

        {guestEntryErrorFa !== null && (
          <StateNotice
            tone="error"
            title="خطا در ورود مهمان"
            message={guestEntryErrorFa}
          />
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="primary"
            size="md"
            disabled={isEnteringGuest}
            onClick={() => void handleQuickGuestEntry()}
          >
            <MaterialIcon name="play_arrow" className="text-[18px]" />
            <span>
              {isEnteringGuest
                ? 'در حال آماده‌سازی فضای کار...'
                : 'ادامه به عنوان مهمان و شروع یادگیری'}
            </span>
          </Button>

          <Link
            to={APP_ROUTES.AUTH}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-sm font-semibold transition-colors"
          >
            <MaterialIcon name="login" className="text-[18px]" />
            <span>صفحه ورود و مهمان</span>
          </Link>
        </div>
      </Card>
    );
  }

  return <Fragment key={session.workspace.id}>{children(session.workspace)}</Fragment>;
}
