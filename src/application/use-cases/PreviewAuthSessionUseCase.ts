import type {
  AuthIntentResult,
  AuthSessionState,
  IAuthRepository,
} from '../../domain';

/**
 * Presentation-only placeholder use case for Phase 1 foundation.
 * Real authentication (Supabase Auth) and guest IndexedDB storage are deferred.
 */
export class PreviewAuthSessionUseCase {
  private readonly authRepository: IAuthRepository;

  constructor(authRepository: IAuthRepository) {
    this.authRepository = authRepository;
  }

  public getCurrentSession(): Promise<AuthSessionState> {
    return this.authRepository.getCurrentSession();
  }

  public previewSignIn(email: string): Promise<AuthIntentResult> {
    return this.authRepository.previewSignIn(email);
  }

  public previewSignUp(
    displayName: string,
    email: string,
  ): Promise<AuthIntentResult> {
    return this.authRepository.previewSignUp(displayName, email);
  }

  public previewPasswordReset(email: string): Promise<AuthIntentResult> {
    return this.authRepository.previewPasswordReset(email);
  }

  public previewEnterGuestMode(): Promise<AuthSessionState> {
    return this.authRepository.previewEnterGuestMode();
  }

  public clearSession(): Promise<void> {
    return this.authRepository.clearSession();
  }
}
