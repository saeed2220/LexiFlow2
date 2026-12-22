import type {
  LocaleConfig,
  UserProfile,
  Workspace,
  WorkspacePreferences,
} from '../../domain';

export const LOCAL_SESSION_META_KEY = 'session:local-current' as const;

export function getWorkspacePreferencesMetaKey(workspaceId: string): string {
  return `preferences:${workspaceId}`;
}

export interface StoredLocalSessionMeta {
  readonly key: typeof LOCAL_SESSION_META_KEY;
  readonly mode: 'guest';
  readonly profileId: string;
  readonly workspaceId: string;
  readonly updatedAtIso: string;
}

export interface StoredWorkspacePreferencesMeta {
  readonly key: string;
  readonly workspaceId: string;
  readonly locale: LocaleConfig;
  readonly updatedAtIso: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isValidIsoTimestamp(value: unknown): value is string {
  if (!isNonEmptyString(value)) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

export function isValidLocaleConfig(value: unknown): value is LocaleConfig {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    (value.uiLocale === 'fa' || value.uiLocale === 'en') &&
    (value.direction === 'rtl' || value.direction === 'ltr') &&
    value.contentLocale === 'en' &&
    value.contentDirection === 'ltr'
  );
}

export function isValidWorkspace(value: unknown): value is Workspace {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.name)) {
    return false;
  }
  if (
    !isValidIsoTimestamp(value.createdAtIso) ||
    !isValidIsoTimestamp(value.updatedAtIso)
  ) {
    return false;
  }
  if (value.ownershipMode === 'guest-local') {
    return value.ownerUserId === null;
  }
  if (value.ownershipMode === 'account-cloud') {
    return isNonEmptyString(value.ownerUserId);
  }
  return false;
}

export function isValidUserProfile(value: unknown): value is UserProfile {
  if (!isPlainRecord(value)) {
    return false;
  }
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.displayName) ||
    !isNonEmptyString(value.activeWorkspaceId)
  ) {
    return false;
  }
  if (value.email !== null && typeof value.email !== 'string') {
    return false;
  }
  if (value.mode !== 'guest' && value.mode !== 'authenticated') {
    return false;
  }
  if (
    typeof value.dailyGoalTarget !== 'number' ||
    !Number.isInteger(value.dailyGoalTarget) ||
    value.dailyGoalTarget < 1 ||
    value.dailyGoalTarget > 500
  ) {
    return false;
  }
  return isValidIsoTimestamp(value.createdAtIso);
}

export function isProfileAllowedWorkspace(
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

export function isValidLocalSessionMeta(
  value: unknown,
): value is StoredLocalSessionMeta {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    value.key === LOCAL_SESSION_META_KEY &&
    value.mode === 'guest' &&
    isNonEmptyString(value.profileId) &&
    isNonEmptyString(value.workspaceId) &&
    isValidIsoTimestamp(value.updatedAtIso)
  );
}

export function isValidWorkspacePreferencesMeta(
  value: unknown,
  expectedWorkspaceId: string,
): value is StoredWorkspacePreferencesMeta {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    value.key === getWorkspacePreferencesMetaKey(expectedWorkspaceId) &&
    value.workspaceId === expectedWorkspaceId &&
    isValidLocaleConfig(value.locale) &&
    isValidIsoTimestamp(value.updatedAtIso)
  );
}

export function toDomainWorkspacePreferences(
  meta: StoredWorkspacePreferencesMeta,
): WorkspacePreferences {
  return {
    workspaceId: meta.workspaceId,
    locale: {
      uiLocale: meta.locale.uiLocale,
      direction: meta.locale.direction,
      contentLocale: meta.locale.contentLocale,
      contentDirection: meta.locale.contentDirection,
    },
    updatedAtIso: meta.updatedAtIso,
  };
}
