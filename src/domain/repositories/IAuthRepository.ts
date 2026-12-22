import type {AuthSessionState, UserProfile, Workspace} from '../entities/User';

export interface AuthIntentResult {
  readonly accepted: boolean;
  readonly isPresentationPlaceholder: true;
  readonly code:
    | 'DEFERRED_REAL_AUTH'
    | 'GUEST_SESSION_PREVIEW'
    | 'RECOVERY_PREVIEW';
  readonly messageFa: string;
}

export interface IAuthRepository {
  getCurrentSession(): Promise<AuthSessionState>;
  restoreLocalSession(): Promise<AuthSessionState>;
  saveLocalGuestSession(
    profile: UserProfile,
    workspace: Workspace,
  ): Promise<AuthSessionState>;
  previewSignIn(email: string): Promise<AuthIntentResult>;
  previewSignUp(displayName: string, email: string): Promise<AuthIntentResult>;
  previewPasswordReset(email: string): Promise<AuthIntentResult>;
  previewEnterGuestMode(): Promise<AuthSessionState>;
  clearSession(): Promise<void>;
}
