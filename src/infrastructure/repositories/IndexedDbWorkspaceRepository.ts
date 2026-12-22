import type {
  IWorkspaceRepository,
  UserProfile,
  Workspace,
  WorkspaceOwnershipMode,
  WorkspacePreferences,
} from '../../domain';
import {type IndexedDbUnitOfWork, StorageError} from '../database';
import {
  getWorkspacePreferencesMetaKey,
  isNonEmptyString,
  isProfileAllowedWorkspace,
  isValidIsoTimestamp,
  isValidLocaleConfig,
  isValidUserProfile,
  isValidWorkspace,
  isValidWorkspacePreferencesMeta,
  toDomainWorkspacePreferences,
  type StoredWorkspacePreferencesMeta,
} from './workspaceRecordValidators';

/**
 * IndexedDB implementation of IWorkspaceRepository backed by Schema v1 stores
 * (`workspaces`, `userProfiles`, `appMeta`) via IndexedDbUnitOfWork.
 */
export class IndexedDbWorkspaceRepository implements IWorkspaceRepository {
  private readonly unitOfWork: IndexedDbUnitOfWork;

  public constructor(unitOfWork: IndexedDbUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }

  public async findWorkspaceById(
    workspaceId: string,
  ): Promise<Workspace | null> {
    if (!isNonEmptyString(workspaceId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['workspaces'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('workspaces', workspaceId);
        if (record === undefined) {
          return null;
        }
        if (!isValidWorkspace(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findWorkspaceById',
            `Stored workspace record "${workspaceId}" is malformed.`,
          );
        }
        return record;
      },
    );
  }

  public async listWorkspacesByMode(
    ownershipMode: WorkspaceOwnershipMode,
  ): Promise<readonly Workspace[]> {
    return this.unitOfWork.executeWithContext(
      ['workspaces'],
      'readonly',
      async (ctx) => {
        const records = await ctx.getAllByIndex<unknown>(
          'workspaces',
          'by_ownership_mode',
          ownershipMode,
        );

        return records
          .filter(
            (record): record is Workspace =>
              isValidWorkspace(record) &&
              record.ownershipMode === ownershipMode,
          )
          .sort((a, b) => {
            const byCreated = a.createdAtIso.localeCompare(b.createdAtIso);
            return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
          });
      },
    );
  }

  public async saveWorkspace(workspace: Workspace): Promise<Workspace> {
    if (!isValidWorkspace(workspace)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveWorkspace',
        'Workspace entity violates domain ownership or required field invariants.',
      );
    }

    return this.unitOfWork.executeWithContext(
      ['workspaces'],
      'readwrite',
      async (ctx) => {
        const existing = await ctx.get<unknown>('workspaces', workspace.id);
        let createdAtIso = workspace.createdAtIso;

        if (existing !== undefined && isValidWorkspace(existing)) {
          if (
            existing.ownershipMode !== workspace.ownershipMode ||
            existing.ownerUserId !== workspace.ownerUserId
          ) {
            throw new StorageError(
              'CONSTRAINT_VIOLATION',
              'saveWorkspace',
              'Cannot change workspace ownershipMode or ownerUserId on an existing workspace.',
            );
          }
          createdAtIso = existing.createdAtIso;
        }

        const recordToSave: Workspace = {
          id: workspace.id,
          ownerUserId: workspace.ownerUserId,
          ownershipMode: workspace.ownershipMode,
          name: workspace.name.trim(),
          createdAtIso,
          updatedAtIso: workspace.updatedAtIso,
        };

        await ctx.put('workspaces', recordToSave);
        return recordToSave;
      },
    );
  }

  public async findUserProfileById(
    profileId: string,
  ): Promise<UserProfile | null> {
    if (!isNonEmptyString(profileId)) {
      return null;
    }

    return this.unitOfWork.executeWithContext(
      ['userProfiles'],
      'readonly',
      async (ctx) => {
        const record = await ctx.get<unknown>('userProfiles', profileId);
        if (record === undefined) {
          return null;
        }
        if (!isValidUserProfile(record)) {
          throw new StorageError(
            'CORRUPT_RECORD',
            'findUserProfileById',
            `Stored user profile record "${profileId}" is malformed.`,
          );
        }
        return record;
      },
    );
  }

  public async saveUserProfile(profile: UserProfile): Promise<UserProfile> {
    if (!isValidUserProfile(profile)) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveUserProfile',
        'UserProfile entity violates required field or mode invariants.',
      );
    }

    return this.unitOfWork.executeWithContext(
      ['userProfiles', 'workspaces'],
      'readwrite',
      async (ctx) => {
        const targetWorkspace = await ctx.get<unknown>(
          'workspaces',
          profile.activeWorkspaceId,
        );

        if (targetWorkspace === undefined || !isValidWorkspace(targetWorkspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveUserProfile',
            `Target activeWorkspaceId "${profile.activeWorkspaceId}" does not exist.`,
          );
        }

        if (!isProfileAllowedWorkspace(profile, targetWorkspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveUserProfile',
            `Profile "${profile.id}" (${profile.mode}) cannot select workspace "${targetWorkspace.id}" (${targetWorkspace.ownershipMode}).`,
          );
        }

        const existing = await ctx.get<unknown>('userProfiles', profile.id);
        let createdAtIso = profile.createdAtIso;

        if (existing !== undefined && isValidUserProfile(existing)) {
          createdAtIso = existing.createdAtIso;
        }

        const recordToSave: UserProfile = {
          id: profile.id,
          displayName: profile.displayName.trim(),
          email: profile.email,
          mode: profile.mode,
          activeWorkspaceId: profile.activeWorkspaceId,
          dailyGoalTarget: profile.dailyGoalTarget,
          createdAtIso,
        };

        await ctx.put('userProfiles', recordToSave);
        return recordToSave;
      },
    );
  }

  public async getWorkspacePreferences(
    workspaceId: string,
  ): Promise<WorkspacePreferences | null> {
    if (!isNonEmptyString(workspaceId)) {
      return null;
    }

    const metaKey = getWorkspacePreferencesMetaKey(workspaceId);

    return this.unitOfWork.executeWithContext(
      ['appMeta'],
      'readonly',
      async (ctx) => {
        const raw = await ctx.get<unknown>('appMeta', metaKey);
        if (raw === undefined || !isValidWorkspacePreferencesMeta(raw, workspaceId)) {
          return null;
        }
        return toDomainWorkspacePreferences(raw);
      },
    );
  }

  public async saveWorkspacePreferences(
    preferences: WorkspacePreferences,
  ): Promise<WorkspacePreferences> {
    if (
      !isNonEmptyString(preferences.workspaceId) ||
      !isValidLocaleConfig(preferences.locale) ||
      !isValidIsoTimestamp(preferences.updatedAtIso)
    ) {
      throw new StorageError(
        'CONSTRAINT_VIOLATION',
        'saveWorkspacePreferences',
        'WorkspacePreferences violates required workspace or locale invariants.',
      );
    }

    const metaKey = getWorkspacePreferencesMetaKey(preferences.workspaceId);

    return this.unitOfWork.executeWithContext(
      ['workspaces', 'appMeta'],
      'readwrite',
      async (ctx) => {
        const workspace = await ctx.get<unknown>(
          'workspaces',
          preferences.workspaceId,
        );

        if (workspace === undefined || !isValidWorkspace(workspace)) {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            'saveWorkspacePreferences',
            `Cannot save preferences for missing workspace "${preferences.workspaceId}".`,
          );
        }

        const metaRecord: StoredWorkspacePreferencesMeta = {
          key: metaKey,
          workspaceId: preferences.workspaceId,
          locale: {
            uiLocale: preferences.locale.uiLocale,
            direction: preferences.locale.direction,
            contentLocale: preferences.locale.contentLocale,
            contentDirection: preferences.locale.contentDirection,
          },
          updatedAtIso: preferences.updatedAtIso,
        };

        await ctx.put('appMeta', metaRecord);
        return toDomainWorkspacePreferences(metaRecord);
      },
    );
  }
}
