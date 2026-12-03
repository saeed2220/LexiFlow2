import {useState, type FormEvent} from 'react';
import {
  forgotPasswordSchema,
  signInSchema,
  signUpSchema,
} from '../../../application';
import {
  Button,
  Input,
  MaterialIcon,
  SegmentedTabs,
  StateNotice,
  useAppContainer,
  type SegmentedTabOption,
} from '../../../shared';

export type AuthTab = 'signin' | 'signup' | 'forgot';

const AUTH_TAB_OPTIONS: ReadonlyArray<SegmentedTabOption<AuthTab>> = [
  {id: 'signin', label: 'ورود'},
  {id: 'signup', label: 'ثبت‌نام'},
  {id: 'forgot', label: 'بازیابی رمز'},
];

interface FieldErrors {
  readonly displayName?: string;
  readonly email?: string;
  readonly password?: string;
}

export function AuthFormCard() {
  const {container} = useAppContainer();
  const [activeTab, setActiveTab] = useState<AuthTab>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleTabChange = (nextTab: AuthTab): void => {
    setActiveTab(nextTab);
    setErrors({});
    setNoticeMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setErrors({});
    setNoticeMessage(null);

    if (activeTab === 'signin') {
      const parsed = signInSchema.safeParse({email, password});
      if (!parsed.success) {
        const flat = parsed.error.flatten().fieldErrors;
        setErrors({
          email: flat.email?.[0],
          password: flat.password?.[0],
        });
        return;
      }
      setIsSubmitting(true);
      const result = await container.previewAuthSessionUseCase.previewSignIn(
        parsed.data.email,
      );
      setNoticeMessage(result.messageFa);
      setIsSubmitting(false);
      return;
    }

    if (activeTab === 'signup') {
      const parsed = signUpSchema.safeParse({displayName, email, password});
      if (!parsed.success) {
        const flat = parsed.error.flatten().fieldErrors;
        setErrors({
          displayName: flat.displayName?.[0],
          email: flat.email?.[0],
          password: flat.password?.[0],
        });
        return;
      }
      setIsSubmitting(true);
      const result = await container.previewAuthSessionUseCase.previewSignUp(
        parsed.data.displayName,
        parsed.data.email,
      );
      setNoticeMessage(result.messageFa);
      setIsSubmitting(false);
      return;
    }

    const parsed = forgotPasswordSchema.safeParse({email});
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setErrors({email: flat.email?.[0]});
      return;
    }
    setIsSubmitting(true);
    const result =
      await container.previewAuthSessionUseCase.previewPasswordReset(
        parsed.data.email,
      );
    setNoticeMessage(result.messageFa);
    setIsSubmitting(false);
  };

  return (
    <section
      aria-label="فرم حساب کاربری"
      className="flex flex-col gap-4 bg-surface-low border border-warm-border rounded-2xl p-4 sm:p-5 shadow-sm"
    >
      <SegmentedTabs
        ariaLabel="انتخاب حالت احراز هویت"
        options={AUTH_TAB_OPTIONS}
        value={activeTab}
        onChange={handleTabChange}
      />

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-4">
        {activeTab === 'signup' && (
          <Input
            id="signup-name"
            type="text"
            label="نام نمایشی"
            placeholder="مثلاً سارا محمدی"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            error={errors.displayName}
            startIcon={<MaterialIcon name="person" className="text-[18px]" />}
          />
        )}

        {activeTab === 'forgot' && (
          <div className="bg-beige border border-warm-border rounded-xl p-3 flex items-start gap-2.5">
            <MaterialIcon
              name="info"
              className="text-[18px] text-medium-brown mt-0.5"
            />
            <p className="text-xs leading-relaxed text-ink-variant">
              ایمیل خود را وارد کنید تا لینک بازیابی رمز عبور در فاز متصل به سرور برای شما ارسال شود.
            </p>
          </div>
        )}

        <Input
          id={`auth-email-${activeTab}`}
          type="email"
          ltr
          autoComplete="email"
          label={activeTab === 'forgot' ? 'ایمیل بازیابی' : 'ایمیل'}
          placeholder="name@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          startIcon={
            <MaterialIcon
              name={activeTab === 'forgot' ? 'alternate_email' : 'mail'}
              className="text-[18px]"
            />
          }
        />

        {activeTab !== 'forgot' && (
          <Input
            id={`auth-password-${activeTab}`}
            type={showPassword ? 'text' : 'password'}
            ltr
            autoComplete={
              activeTab === 'signin' ? 'current-password' : 'new-password'
            }
            label="رمز عبور"
            labelAction={
              activeTab === 'signin' ? (
                <button
                  type="button"
                  onClick={() => handleTabChange('forgot')}
                  className="text-xs font-medium text-medium-brown hover:text-deep-brown transition-colors cursor-pointer"
                >
                  فراموش کرده‌اید؟
                </button>
              ) : undefined
            }
            placeholder={
              activeTab === 'signup' ? 'حداقل ۸ کاراکتر' : '••••••••'
            }
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.password}
            startIcon={<MaterialIcon name="lock" className="text-[18px]" />}
            endAdornment={
              <button
                type="button"
                aria-label={showPassword ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-medium-brown hover:text-deep-brown hover:bg-beige transition-colors cursor-pointer"
              >
                <MaterialIcon
                  name={showPassword ? 'visibility_off' : 'visibility'}
                  className="text-[18px]"
                />
              </button>
            }
          />
        )}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          disabled={isSubmitting}
        >
          <span>
            {activeTab === 'signin' && 'ورود به حساب'}
            {activeTab === 'signup' && 'ساخت حساب جدید'}
            {activeTab === 'forgot' && 'ارسال لینک بازیابی'}
          </span>
          <MaterialIcon
            name={
              activeTab === 'signin'
                ? 'login'
                : activeTab === 'signup'
                  ? 'person_add'
                  : 'send'
            }
            className="text-[18px]"
          />
        </Button>

        {noticeMessage && (
          <StateNotice
            tone="warning"
            title="پیش‌نمایش رابط کاربری (بدون اتصال سرور)"
            message={noticeMessage}
          />
        )}
      </form>
    </section>
  );
}
