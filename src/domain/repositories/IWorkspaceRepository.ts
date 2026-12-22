import type {UserProfile, Workspace, WorkspaceOwnershipMode} from '../entities/User';
import type {LocaleConfig} from '../value-objects/Locale';

export interface WorkspacePreferences {
  readonly workspaceId: string;
  readonly locale: LocaleConfig;
  readonly updatedAtIso: string;
}

/**
 * Persistence contract for workspaces, local/account profiles, and workspace preferences.
 */
export interface IWorkspaceRepository {
  findWorkspaceById(workspaceId: string): Promise<Workspace | null>;
  listWorkspacesByMode(
    ownershipMode: WorkspaceOwnershipMode,
  ): Promise<readonly Workspace[]>;
  saveWorkspace(workspace: Workspace): Promise<Workspace>;
  findUserProfileById(profileId: string): Promise<UserProfile | null>;
  saveUserProfile(profile: UserProfile): Promise<UserProfile>;
  getWorkspacePreferences(
    workspaceId: string,
  ): Promise<WorkspacePreferences | null>;
  saveWorkspacePreferences(
    preferences: WorkspacePreferences,
  ): Promise<WorkspacePreferences>;
}
