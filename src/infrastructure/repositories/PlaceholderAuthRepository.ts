import type {
  AuthIntentResult,
  AuthSessionState,
  IAuthRepository,
  UserProfile,
  Workspace,
} from '../../domain';

/**
 * Memory-only presentation placeholder repository for Phase 1 / Stage 2.1.
 * Does NOT persist credentials, tokens, or guest records to IndexedDB or Supabase.
 */
export class PlaceholderAuthRepository implements IAuthRepository {
  private session: AuthSessionState = {
    mode: 'unauthenticated',
    profile: null,
    workspace: null,
    isPresentationDemo: true,
  };

  public async getCurrentSession(): Promise<AuthSessionState> {
    return this.session;
  }

  public async restoreLocalSession(): Promise<AuthSessionState> {
    return this.session;
  }

  public async saveLocalGuestSession(
    profile: UserProfile,
    workspace: Workspace,
  ): Promise<AuthSessionState> {
    this.session = {
      mode: 'guest',
      profile,
      workspace,
      isPresentationDemo: true,
    };
    return this.session;
  }

  public async previewSignIn(email: string): Promise<AuthIntentResult> {
    return {
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: `اعتبارسنجی فرم ورود برای ${email} انجام شد؛ اما اتصال واقعی به احراز هویت (Supabase Auth) در فازهای بعدی پیاده‌سازی می‌شود.`,
    };
  }

  public async previewSignUp(
    displayName: string,
    email: string,
  ): Promise<AuthIntentResult> {
    return {
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'DEFERRED_REAL_AUTH',
      messageFa: `اطلاعات ثبت‌نام برای ${displayName} (${email}) در فرم بررسی شد؛ ثبت حساب واقعی در فازهای بعدی فعال می‌گردد.`,
    };
  }

  public async previewPasswordReset(email: string): Promise<AuthIntentResult> {
    return {
      accepted: false,
      isPresentationPlaceholder: true,
      code: 'RECOVERY_PREVIEW',
      messageFa: `درخواست نمونه بازیابی رمز برای ${email} بررسی شد. ارسال ایمیل واقعی پس از اتصال سرور در فاز بعدی فعال می‌شود.`,
    };
  }

  public async previewEnterGuestMode(): Promise<AuthSessionState> {
    const nowIso = new Date().toISOString();
    const workspaceId = 'guest-workspace-preview';
    this.session = {
      mode: 'guest',
      profile: {
        id: 'guest-preview-session',
        displayName: 'کاربر مهمان (پیش‌نمایش)',
        email: null,
        mode: 'guest',
        activeWorkspaceId: workspaceId,
        dailyGoalTarget: 20,
        createdAtIso: nowIso,
      },
      workspace: {
        id: workspaceId,
        ownerUserId: null,
        ownershipMode: 'guest-local',
        name: 'فضای کار مهمان (حافظه موقت)',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      },
      isPresentationDemo: true,
    };
    return this.session;
  }

  public async clearSession(): Promise<void> {
    this.session = {
      mode: 'unauthenticated',
      profile: null,
      workspace: null,
      isPresentationDemo: true,
    };
  }
}
