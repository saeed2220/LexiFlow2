import {
  DEFAULT_LOCALE_CONFIG,
  type AuthSessionState,
  type IAuthRepository,
  type IStorageService,
  type IWorkspaceRepository,
  type StorageErrorCode,
  type StorageHealthStatus,
  type UserProfile,
  type Workspace,
  type WorkspacePreferences,
} from '../../domain';
import {
  workspacePreferencesInputSchema,
  type WorkspacePreferencesInputDto,
} from '../dto/StudyDto';

export type SessionHydrationStatus = 'loading' | 'ready' | 'error';

export type SessionHydrationResult =
  | {
      readonly status: 'ready';
      readonly session: AuthSessionState;
      readonly storageHealth: StorageHealthStatus;
    }
  | {
      readonly status: 'error';
      readonly session: AuthSessionState;
      readonly errorCode: StorageErrorCode | 'UNKNOWN_ERROR';
      readonly messageFa: string;
      readonly storageHealth: StorageHealthStatus | null;
    };

export type WorkspaceSessionErrorCode =
  | 'INVALID_INPUT'
  | 'PROFILE_NOT_FOUND'
  | 'WORKSPACE_NOT_FOUND'
  | 'WORKSPACE_ACCESS_DENIED';

export class WorkspaceSessionError extends Error {
  public readonly code: WorkspaceSessionErrorCode;

  public constructor(code: WorkspaceSessionErrorCode, message: string) {
    super(message);
    this.name = 'WorkspaceSessionError';
    this.code = code;
    Object.setPrototypeOf(this, WorkspaceSessionError.prototype);
  }
}

export interface GuestSessionUseCaseDependencies {
  readonly authRepository: IAuthRepository;
  readonly workspaceRepository: IWorkspaceRepository;
  readonly storageService: IStorageService;
}

const UNAUTHENTICATED_SESSION: AuthSessionState = {
  mode: 'unauthenticated',
  profile: null,
  workspace: null,
  isPresentationDemo: false,
};

const STORAGE_ERROR_CODES: ReadonlySet<StorageErrorCode> = new Set([
  'STORAGE_UNAVAILABLE',
  'QUOTA_EXCEEDED',
  'TRANSACTION_ABORTED',
  'CONSTRAINT_VIOLATION',
  'UPGRADE_BLOCKED',
  'CORRUPT_RECORD',
]);

function extractStorageErrorCode(
  error: unknown,
  fallbackHealth: StorageHealthStatus | null,
): StorageErrorCode | 'UNKNOWN_ERROR' {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as {code?: unknown}).code === 'string' &&
    STORAGE_ERROR_CODES.has((error as {code: StorageErrorCode}).code)
  ) {
    return (error as {code: StorageErrorCode}).code;
  }
  if (fallbackHealth?.lastErrorCode) {
    return fallbackHealth.lastErrorCode;
  }
  return 'UNKNOWN_ERROR';
}

function mapStorageErrorToMessageFa(
  code: StorageErrorCode | 'UNKNOWN_ERROR',
): string {
  switch (code) {
    case 'STORAGE_UNAVAILABLE':
      return 'حافظه محلی مرورگر (IndexedDB) در این محیط در دسترس نیست.';
    case 'UPGRADE_BLOCKED':
      return 'باز کردن پایگاه‌داده محلی به دلیل تب یا اتصال باز دیگر مسدود شده است.';
    case 'QUOTA_EXCEEDED':
      return 'فضای ذخیره‌سازی محلی مرورگر پر شده است.';
    case 'CORRUPT_RECORD':
      return 'اطلاعات نشست محلی قابل بازیابی نیست و برای حفظ داده‌ها تغییر داده نشد.';
    case 'CONSTRAINT_VIOLATION':
    case 'TRANSACTION_ABORTED':
    case 'UNKNOWN_ERROR':
      return 'خطا در بازیابی یا ذخیره‌سازی نشست محلی رخ داد.';
  }
}

function canProfileAccessWorkspace(
  profile: UserProfile,
  workspace: Workspace,
): boolean {
  if (profile.mode === 'guest') {
    return (
      workspace.ownershipMode === 'guest-local' &&
      workspace.ownerUserId === null
    );
  }
  if (profile.mode === 'authenticated') {
    return (
      workspace.ownershipMode === 'account-cloud' &&
      workspace.ownerUserId === profile.id
    );
  }
  return false;
}

/**
 * Application use case governing local guest-session hydration, idempotent
 * guest entry, active workspace selection with ownership verification, and
 * workspace preferences.
 */
export class GuestSessionUseCase {
  private readonly authRepository: IAuthRepository;
  private readonly workspaceRepository: IWorkspaceRepository;
  private readonly storageService: IStorageService;

  private inFlightHydration: Promise<SessionHydrationResult> | null = null;
  private inFlightGuestEntry: Promise<AuthSessionState> | null = null;

  public constructor(deps: GuestSessionUseCaseDependencies) {
    this.authRepository = deps.authRepository;
    this.workspaceRepository = deps.workspaceRepository;
    this.storageService = deps.storageService;
  }

  public hydrateSession(): Promise<SessionHydrationResult> {
    if (this.inFlightHydration !== null) {
      return this.inFlightHydration;
    }

    const pending = (async (): Promise<SessionHydrationResult> => {
      let health: StorageHealthStatus | null = null;
      try {
        health = await this.storageService.initialize();
        if (!health.available || health.lastErrorCode !== null) {
          const errorCode =
            health.lastErrorCode ??
            (health.available ? 'UNKNOWN_ERROR' : 'STORAGE_UNAVAILABLE');
          return {
            status: 'error',
            session: UNAUTHENTICATED_SESSION,
            errorCode,
            messageFa: mapStorageErrorToMessageFa(errorCode),
            storageHealth: health,
          };
        }

        const session = await this.authRepository.restoreLocalSession();
        return {
          status: 'ready',
          session,
          storageHealth: health,
        };
      } catch (error) {
        const errorCode = extractStorageErrorCode(error, health);
        return {
          status: 'error',
          session: UNAUTHENTICATED_SESSION,
          errorCode,
          messageFa: mapStorageErrorToMessageFa(errorCode),
          storageHealth: health,
        };
      }
    })();

    this.inFlightHydration = pending;
    return pending.finally(() => {
      if (this.inFlightHydration === pending) {
        this.inFlightHydration = null;
      }
    });
  }

  public enterOrResumeGuestSession(): Promise<AuthSessionState> {
    if (this.inFlightGuestEntry !== null) {
      return this.inFlightGuestEntry;
    }

    const pending = (async (): Promise<AuthSessionState> => {
      const restored = await this.authRepository.restoreLocalSession();
      if (
        restored.mode === 'guest' &&
        restored.profile !== null &&
        restored.workspace !== null
      ) {
        return restored;
      }

      return this.authRepository.previewEnterGuestMode();
    })();

    this.inFlightGuestEntry = pending;
    return pending.finally(() => {
      if (this.inFlightGuestEntry === pending) {
        this.inFlightGuestEntry = null;
      }
    });
  }

  public async selectActiveWorkspace(
    profileId: string,
    workspaceId: string,
  ): Promise<AuthSessionState> {
    if (profileId.trim().length === 0 || workspaceId.trim().length === 0) {
      throw new WorkspaceSessionError(
        'INVALID_INPUT',
        'Both profileId and workspaceId must be non-empty.',
      );
    }

    const [profile, workspace] = await Promise.all([
      this.workspaceRepository.findUserProfileById(profileId),
      this.workspaceRepository.findWorkspaceById(workspaceId),
    ]);

    if (profile === null) {
      throw new WorkspaceSessionError(
        'PROFILE_NOT_FOUND',
        `UserProfile "${profileId}" was not found.`,
      );
    }

    if (workspace === null) {
      throw new WorkspaceSessionError(
        'WORKSPACE_NOT_FOUND',
        `Workspace "${workspaceId}" was not found.`,
      );
    }

    if (!canProfileAccessWorkspace(profile, workspace)) {
      throw new WorkspaceSessionError(
        'WORKSPACE_ACCESS_DENIED',
        `Profile "${profile.id}" (${profile.mode}) cannot access workspace "${workspace.id}" (${workspace.ownershipMode}).`,
      );
    }

    const updatedProfile: UserProfile = {
      ...profile,
      activeWorkspaceId: workspace.id,
    };

    if (updatedProfile.mode === 'guest') {
      return this.authRepository.saveLocalGuestSession(updatedProfile, workspace);
    }

    const savedProfile =
      await this.workspaceRepository.saveUserProfile(updatedProfile);
    return {
      mode: 'authenticated',
      profile: savedProfile,
      workspace,
      isPresentationDemo: false,
    };
  }

  public async listAvailableGuestWorkspaces(): Promise<readonly Workspace[]> {
    return this.workspaceRepository.listWorkspacesByMode('guest-local');
  }

  public async getWorkspacePreferences(
    workspaceId: string,
  ): Promise<WorkspacePreferences> {
    if (workspaceId.trim().length === 0) {
      throw new WorkspaceSessionError(
        'INVALID_INPUT',
        'workspaceId must be non-empty.',
      );
    }

    const stored =
      await this.workspaceRepository.getWorkspacePreferences(workspaceId);
    if (stored !== null) {
      return stored;
    }

    const workspace =
      await this.workspaceRepository.findWorkspaceById(workspaceId);
    if (workspace === null) {
      throw new WorkspaceSessionError(
        'WORKSPACE_NOT_FOUND',
        `Workspace "${workspaceId}" was not found.`,
      );
    }

    return {
      workspaceId: workspace.id,
      locale: DEFAULT_LOCALE_CONFIG,
      updatedAtIso: workspace.updatedAtIso,
    };
  }

  public async updateWorkspacePreferences(
    input: WorkspacePreferencesInputDto,
    profileId?: string,
  ): Promise<WorkspacePreferences> {
    const parsed = workspacePreferencesInputSchema.parse(input);
    const workspace = await this.workspaceRepository.findWorkspaceById(
      parsed.workspaceId,
    );

    if (workspace === null) {
      throw new WorkspaceSessionError(
        'WORKSPACE_NOT_FOUND',
        `Workspace "${parsed.workspaceId}" was not found.`,
      );
    }

    if (profileId !== undefined) {
      const profile =
        await this.workspaceRepository.findUserProfileById(profileId);
      if (profile === null) {
        throw new WorkspaceSessionError(
          'PROFILE_NOT_FOUND',
          `UserProfile "${profileId}" was not found.`,
        );
      }
      if (!canProfileAccessWorkspace(profile, workspace)) {
        throw new WorkspaceSessionError(
          'WORKSPACE_ACCESS_DENIED',
          `Profile "${profile.id}" cannot modify preferences for workspace "${workspace.id}".`,
        );
      }

      if (profile.dailyGoalTarget !== parsed.dailyGoalTarget) {
        const updatedProfile: UserProfile = {
          ...profile,
          dailyGoalTarget: parsed.dailyGoalTarget,
        };
        if (updatedProfile.mode === 'guest') {
          await this.authRepository.saveLocalGuestSession(
            updatedProfile,
            workspace,
          );
        } else {
          await this.workspaceRepository.saveUserProfile(updatedProfile);
        }
      }
    }

    const nowIso = new Date().toISOString();
    const preferences: WorkspacePreferences = {
      workspaceId: workspace.id,
      locale: {
        uiLocale: parsed.uiLocale,
        direction: parsed.uiLocale === 'fa' ? 'rtl' : 'ltr',
        contentLocale: 'en',
        contentDirection: 'ltr',
      },
      updatedAtIso: nowIso,
    };

    return this.workspaceRepository.saveWorkspacePreferences(preferences);
  }

  public clearLocalSession(): Promise<void> {
    return this.authRepository.clearSession();
  }
}
