import {createContext, useContext} from 'react';
import type {
  ApplicationContainer,
  SessionHydrationStatus,
} from '../../application';
import type {AuthSessionState, StorageErrorCode} from '../../domain';

export interface PresentationSessionContextValue {
  readonly container: ApplicationContainer;
  readonly session: AuthSessionState;
  readonly sessionStatus: SessionHydrationStatus;
  readonly sessionErrorCode: StorageErrorCode | 'UNKNOWN_ERROR' | null;
  readonly sessionErrorMessageFa: string | null;
  readonly hydrateSession: () => Promise<void>;
  readonly enterGuestPreview: () => Promise<void>;
  readonly resetSessionPreview: () => Promise<void>;
  readonly selectActiveWorkspace: (workspaceId: string) => Promise<void>;
}

export const AppContainerContext =
  createContext<PresentationSessionContextValue | null>(null);

export function useAppContainer(): PresentationSessionContextValue {
  const ctx = useContext(AppContainerContext);
  if (!ctx) {
    throw new Error('useAppContainer must be used inside ContainerProvider');
  }
  return ctx;
}
