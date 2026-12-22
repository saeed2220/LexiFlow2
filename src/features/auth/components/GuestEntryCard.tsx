import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  APP_ROUTES,
  Button,
  LtrText,
  MaterialIcon,
  StateNotice,
  useAppContainer,
} from '../../../shared';

export function GuestEntryCard() {
  const navigate = useNavigate();
  const {enterGuestPreview, sessionStatus} = useAppContainer();
  const [isEntering, setIsEntering] = useState(false);
  const [entryErrorFa, setEntryErrorFa] = useState<string | null>(null);

  const handleEnterGuest = async (): Promise<void> => {
    setIsEntering(true);
    setEntryErrorFa(null);
    try {
      await enterGuestPreview();
      navigate(APP_ROUTES.DASHBOARD);
    } catch {
      setEntryErrorFa(
        'ایجاد یا بازیابی نشست مهمان در حافظه محلی مرورگر با خطا مواجه شد.',
      );
    } finally {
      setIsEntering(false);
    }
  };

  return (
    <section
      aria-label="ورود به عنوان مهمان"
      className="flex flex-col gap-3 bg-caramel-soft/45 border border-warm-border rounded-2xl p-4 sm:p-5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-caramel-ink text-ivory flex items-center justify-center shrink-0">
            <MaterialIcon name="explore" className="text-[20px]" />
          </div>
          <div className="flex flex-col">
            <h2 className="text-base font-bold text-ink-primary">
              ادامه به عنوان مهمان
            </h2>
            <LtrText className="text-xs font-medium text-caramel-ink">
              Continue as Guest
            </LtrText>
          </div>
        </div>

        <span className="px-2.5 py-1 rounded-full bg-ivory border border-warm-border text-caramel-ink text-[11px] font-semibold shrink-0">
          بدون ثبت‌نام
        </span>
      </div>

      <p className="text-xs sm:text-sm leading-relaxed text-ink-variant">
        استفاده از فضای کار محلی{' '}
        <LtrText className="font-semibold">LexiFlow2</LtrText> بدون نیاز به ساخت
        حساب کاربری با ذخیره‌سازی محلی{' '}
        <LtrText mono className="text-xs">
          IndexedDB
        </LtrText>{' '}
        در همین مرورگر.
      </p>

      {entryErrorFa !== null && (
        <StateNotice
          tone="error"
          title="خطا در نشست مهمان"
          message={entryErrorFa}
        />
      )}

      <Button
        variant="secondary"
        size="lg"
        fullWidth
        disabled={isEntering || sessionStatus === 'loading'}
        onClick={() => void handleEnterGuest()}
      >
        <span>شروع یادگیری فوری</span>
        <MaterialIcon name="arrow_back" className="text-[18px]" />
      </Button>
    </section>
  );
}
