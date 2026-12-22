import type {IIdGenerator} from '../../application';
import {
  DEFAULT_LOCALE_CONFIG,
  type AuthIntentResult,
  type AuthSessionState,
  type IAuthRepository,
  type UserProfile,
  type Workspace,
} from '../../domain';
import {
  type IndexedDbTransactionContext,
  type IndexedDbUnitOfWork,
  requestToPromise,
  StorageError,
} from '../database';
import {
  getWorkspacePreferencesMetaKey,
  isProfileAllowedWorkspace,
  isValidLocalSessionMeta,
  isValidUserProfile,
  isValidWorkspace,
  isValidWorkspacePreferencesMeta,
  LOCAL_SESSION_META_KEY,
  type StoredLocalSessionMeta,
  type StoredWorkspacePreferencesMeta,
} from './workspaceRecordValidators';

const DEFAULT_GUEST_DISPLAY_NAME = 'کاربر مهمان';
const DEFAULT_GUEST_WORKSPACE_NAME = 'فضای کار مهمان';
const DEFAULT_DAILY_GOAL_TARGET = 20;

const UNAUTHENTICATED_LOCAL_SESSION: AuthSessionState = {
  mode: 'unauthenticated',
  profile: null,
  workspace: null,
  isPresentationDemo: false,
};

function sortByCreatedAtThenId<
  T extends {readonly createdAtIso: string; readonly id: string},
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const byCreated = a.createdAtIso.localeCompare(b.createdAtIso);
    return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
  });
}

/**
 * Local-first IndexedDB implementation of IAuthRepository for guest sessions.
 *
 * - Stores active local guest pointer under `appMeta['session:local-current']`
 *   without sensitive credentials or tokens.
 * - Real remote authentication (Supabase Auth) remains deferred.
 */
export class IndexedDbAuthRepository implements IAuthRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;
  private readonly idGenerator: IIdGenerator;

  public constructor(
    unitOfWork: IndexedDbUnitOfWork,
    idGenerator: IIdGenerator,
  ) {
    this.unitOfWork = unitOfWork;
    this.idGenerator = idGenerator;
  }

  public getCurrentSession(): Promise<AuthSessionState> {
    return this.restoreLocalSession();
  }

  public async restoreLocalSession(): Promise<AuthSessionState> {
    return this.unitOfWork.executeWithContext(
      ['appMeta', 'userProfiles', 'workspaces'],
      'readonly',
      async (ctx) => {
        const restored = await this.readValidatedGuestSession(ctx);
        return restored ?? UNAUTHENTICATED_LOCAL_SESSION;
      },
    );
  }

  public async saveLocalGuestSession(
    profile: UserProfile,
    workspace: Workspace,
  ): Promise<AuthSessionState> {
    if (
      !isValidUserProfile(profile) ||
      profile.mode !== 'guest' ||
      !isValidWorkspace(workspace) ||
      workspace.ownershipMode !== 'guest-local' ||
      workspace.ownerUserId !== null ||
      profile.activeWorkspaceId !== workspace.id
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveLocalGuestSession',
        'Guest session requires a valid guest profile linked to an unowned guest-local workspace.',
      );
    }

    return this.unitOfWork.executeWithContext(
      ['workspaces', 'userProfiles', 'appMeta'],
      'readwrite',
      async (ctx) => {
        const existingWorkspace = await ctx.get<unknown>(
          'workspaces',
          workspace.id,
        );
        if (existingWorkspace !== undefined && isValidWorkspace(existingWorkspace)) {
          if (
            existingWorkspace.ownershipMode !== 'guest-local' ||
            existingWorkspace.ownerUserId !== null
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveLocalGuestSession',
              `Workspace "${workspace.id}" is not a guest-local workspace.`,
            );
          }
        }

        const existingProfile = await ctx.get<unknown>(
          'userProfiles',
          profile.id,
        );
        if (
          existingProfile !== undefined &&
          isValidUserProfile(existingProfile) &&
          existingProfile.mode !== 'guest'
        ) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveLocalGuestSession',
            `Profile "${profile.id}" is not a guest profile.`,
          );
        }

        const normalizedWorkspace: Workspace = {
          id: workspace.id,
          ownerUserId: null,
          ownershipMode: 'guest-local',
          name: workspace.name.trim(),
          createdAtIso:
            existingWorkspace !== undefined && isValidWorkspace(existingWorkspace)
              ? existingWorkspace.createdAtIso
              : workspace.createdAtIso,
          updatedAtIso: workspace.updatedAtIso,
        };

        const normalizedProfile: UserProfile = {
          id: profile.id,
          displayName: profile.displayName.trim(),
          email: null,
          mode: 'guest',
          activeWorkspaceId: normalizedWorkspace.id,
          dailyGoalTarget: profile.dailyGoalTarget,
          createdAtIso:
            existingProfile !== undefined && isValidUserProfile(existingProfile)
              ? existingProfile.createdAtIso
              : profile.createdAtIso,
        };

        await ctx.put('workspaces', normalizedWorkspace);
        await ctx.put('userProfiles', normalizedProfile);
        await this.ensureDefaultPreferencesInTx(
          ctx,
          normalizedWorkspace.id,
          normalizedWorkspace.updatedAtIso,
        );
        await this.writeSessionPointerInTx(
          ctx,
          normalizedProfile.id,
          normalizedWorkspace.id,
          normalizedWorkspace.updatedAtIso,
        );

        return {
          mode: 'guest',
          profile: normalizedProfile,
          workspace: normalizedWorkspace,
          isPresentationDemo: false,
        };
      },
    );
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

  /**
   * Idempotently enters or resumes the local guest session inside a single
   * serialized readwrite transaction so concurrent or repeated calls never create
   * duplicate guest workspaces/profiles or overwrite existing valid guest data.
   */
  public async previewEnterGuestMode(): Promise<AuthSessionState> {
    return this.unitOfWork.executeWithContext(
      ['workspaces', 'userProfiles', 'appMeta'],
      'readwrite',
      async (ctx) => {
        const activeSession = await this.readValidatedGuestSession(ctx);
        if (activeSession !== null && activeSession.workspace !== null) {
          await this.ensureDefaultPreferencesInTx(
            ctx,
            activeSession.workspace.id,
            activeSession.workspace.updatedAtIso,
          );
          return activeSession;
        }

        const nowIso = new Date().toISOString();

        const rawGuestWorkspaces = await ctx.getAllByIndex<unknown>(
          'workspaces',
          'by_ownership_mode',
          'guest-local',
        );
        const validGuestWorkspaces = sortByCreatedAtThenId(
          rawGuestWorkspaces.filter(
            (record): record is Workspace =>
              isValidWorkspace(record) &&
              record.ownershipMode === 'guest-local' &&
              record.ownerUserId === null,
          ),
        );

        const rawGuestProfiles = await ctx.getAllByIndex<unknown>(
          'userProfiles',
          'by_mode',
          'guest',
        );
        const validGuestProfiles = sortByCreatedAtThenId(
          rawGuestProfiles.filter(
            (record): record is UserProfile =>
              isValidUserProfile(record) && record.mode === 'guest',
          ),
        );

        const workspaceById = new Map<string, Workspace>(
          validGuestWorkspaces.map((workspace) => [workspace.id, workspace]),
        );

        let resolvedProfile: UserProfile | null = null;
        let resolvedWorkspace: Workspace | null = null;

        for (const candidateProfile of validGuestProfiles) {
          const matchingWorkspace = workspaceById.get(
            candidateProfile.activeWorkspaceId,
          );
          if (matchingWorkspace !== undefined) {
            resolvedProfile = candidateProfile;
            resolvedWorkspace = matchingWorkspace;
            break;
          }
        }

        if (resolvedWorkspace === null && validGuestWorkspaces.length > 0) {
          resolvedWorkspace = validGuestWorkspaces[0];

          if (validGuestProfiles.length > 0) {
            resolvedProfile = {
              ...validGuestProfiles[0],
              activeWorkspaceId: resolvedWorkspace.id,
            };
          } else {
            resolvedProfile = {
              id: this.idGenerator.nextId(),
              displayName: DEFAULT_GUEST_DISPLAY_NAME,
              email: null,
              mode: 'guest',
              activeWorkspaceId: resolvedWorkspace.id,
              dailyGoalTarget: DEFAULT_DAILY_GOAL_TARGET,
              createdAtIso: nowIso,
            };
          }
          await ctx.put('userProfiles', resolvedProfile);
        } else if (resolvedWorkspace === null) {
          resolvedWorkspace = {
            id: this.idGenerator.nextId(),
            ownerUserId: null,
            ownershipMode: 'guest-local',
            name: DEFAULT_GUEST_WORKSPACE_NAME,
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          };

          if (validGuestProfiles.length > 0) {
            resolvedProfile = {
              ...validGuestProfiles[0],
              activeWorkspaceId: resolvedWorkspace.id,
            };
          } else {
            resolvedProfile = {
              id: this.idGenerator.nextId(),
              displayName: DEFAULT_GUEST_DISPLAY_NAME,
              email: null,
              mode: 'guest',
              activeWorkspaceId: resolvedWorkspace.id,
              dailyGoalTarget: DEFAULT_DAILY_GOAL_TARGET,
              createdAtIso: nowIso,
            };
          }

          await ctx.put('workspaces', resolvedWorkspace);
          await ctx.put('userProfiles', resolvedProfile);
        }

        if (resolvedProfile === null || resolvedWorkspace === null) {
          throw new StorageError(
            'TRANSACTION_ABORTED',
            'previewEnterGuestMode',
            'Failed to resolve or create a valid local guest session.',
          );
        }

        await this.ensureDefaultPreferencesInTx(
          ctx,
          resolvedWorkspace.id,
          nowIso,
        );
        await this.writeSessionPointerInTx(
          ctx,
          resolvedProfile.id,
          resolvedWorkspace.id,
          nowIso,
        );

        return {
          mode: 'guest',
          profile: resolvedProfile,
          workspace: resolvedWorkspace,
          isPresentationDemo: false,
        };
      },
    );
  }

  public async clearSession(): Promise<void> {
    await this.unitOfWork.executeWithContext(
      ['appMeta'],
      'readwrite',
      async (ctx) => {
        const metaStore = ctx.store('appMeta');
        await requestToPromise(
          metaStore.delete(LOCAL_SESSION_META_KEY),
          'clearSession',
        );
      },
    );
  }

  private async readValidatedGuestSession(
    ctx: IndexedDbTransactionContext,
  ): Promise<AuthSessionState | null> {
    const rawMeta = await ctx.get<unknown>('appMeta', LOCAL_SESSION_META_KEY);
    if (!isValidLocalSessionMeta(rawMeta)) {
      return null;
    }

    const rawProfile = await ctx.get<unknown>(
      'userProfiles',
      rawMeta.profileId,
    );
    const rawWorkspace = await ctx.get<unknown>(
      'workspaces',
      rawMeta.workspaceId,
    );

    if (
      !isValidUserProfile(rawProfile) ||
      rawProfile.mode !== 'guest' ||
      !isValidWorkspace(rawWorkspace) ||
      !isProfileAllowedWorkspace(rawProfile, rawWorkspace) ||
      rawProfile.activeWorkspaceId !== rawWorkspace.id
    ) {
      return null;
    }

    return {
      mode: 'guest',
      profile: rawProfile,
      workspace: rawWorkspace,
      isPresentationDemo: false,
    };
  }

  private async ensureDefaultPreferencesInTx(
    ctx: IndexedDbTransactionContext,
    workspaceId: string,
    updatedAtIso: string,
  ): Promise<void> {
    const prefKey = getWorkspacePreferencesMetaKey(workspaceId);
    const existing = await ctx.get<unknown>('appMeta', prefKey);
    if (isValidWorkspacePreferencesMeta(existing, workspaceId)) {
      return;
    }

    const defaultPrefs: StoredWorkspacePreferencesMeta = {
      key: prefKey,
      workspaceId,
      locale: DEFAULT_LOCALE_CONFIG,
      updatedAtIso,
    };

    await ctx.put('appMeta', defaultPrefs);
  }

  private async writeSessionPointerInTx(
    ctx: IndexedDbTransactionContext,
    profileId: string,
    workspaceId: string,
    updatedAtIso: string,
  ): Promise<void> {
    const pointer: StoredLocalSessionMeta = {
      key: LOCAL_SESSION_META_KEY,
      mode: 'guest',
      profileId,
      workspaceId,
      updatedAtIso,
    };
    await ctx.put('appMeta', pointer);
  }
}
