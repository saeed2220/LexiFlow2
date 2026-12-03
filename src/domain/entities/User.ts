export type AuthMode = 'guest' | 'authenticated' | 'unauthenticated';
export type WorkspaceOwnershipMode = 'guest-local' | 'account-cloud';

export interface Workspace {
  readonly id: string;
  readonly ownerUserId: string | null;
  readonly ownershipMode: WorkspaceOwnershipMode;
  readonly name: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface UserProfile {
  readonly id: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly mode: AuthMode;
  readonly activeWorkspaceId: string;
  readonly dailyGoalTarget: number;
  readonly createdAtIso: string;
}

export interface AuthSessionState {
  readonly mode: AuthMode;
  readonly profile: UserProfile | null;
  readonly workspace: Workspace | null;
  readonly isPresentationDemo: boolean;
}
