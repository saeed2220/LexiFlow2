import {createContext, useContext} from 'react';
import type {ApplicationContainer} from '../../application';
import type {AuthSessionState} from '../../domain';

export interface PresentationSessionContextValue {
  readonly container: ApplicationContainer;
  readonly session: AuthSessionState;
  readonly enterGuestPreview: () => Promise<void>;
  readonly resetSessionPreview: () => Promise<void>;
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
