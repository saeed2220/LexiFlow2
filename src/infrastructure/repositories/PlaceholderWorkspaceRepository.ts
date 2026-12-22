import type {
  IWorkspaceRepository,
  UserProfile,
  Workspace,
  WorkspaceOwnershipMode,
  WorkspacePreferences,
} from '../../domain';

/**
 * Empty foundation placeholder repository for workspaces and preferences.
 * Real IndexedDB persistence is deferred to Stage 2.2+.
 */
export class PlaceholderWorkspaceRepository implements IWorkspaceRepository {
  public async findWorkspaceById(_workspaceId: string): Promise<Workspace | null> {
    return null;
  }

  public async listWorkspacesByMode(
    _ownershipMode: WorkspaceOwnershipMode,
  ): Promise<readonly Workspace[]> {
    return [];
  }

  public async saveWorkspace(workspace: Workspace): Promise<Workspace> {
    return workspace;
  }

  public async findUserProfileById(
    _profileId: string,
  ): Promise<UserProfile | null> {
    return null;
  }

  public async saveUserProfile(profile: UserProfile): Promise<UserProfile> {
    return profile;
  }

  public async getWorkspacePreferences(
    _workspaceId: string,
  ): Promise<WorkspacePreferences | null> {
    return null;
  }

  public async saveWorkspacePreferences(
    preferences: WorkspacePreferences,
  ): Promise<WorkspacePreferences> {
    return preferences;
  }
}
