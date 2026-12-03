import {useCallback, useMemo, useState, type ReactNode} from 'react';
import type {AuthSessionState} from '../../domain';
import {createApplicationContainer} from '../../infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../shared/context/AppContainerContext';

export function ContainerProvider({children}: {readonly children: ReactNode}) {
  const container = useMemo(() => createApplicationContainer(), []);
  const [session, setSession] = useState<AuthSessionState>({
    mode: 'unauthenticated',
    profile: null,
    workspace: null,
    isPresentationDemo: true,
  });

  const enterGuestPreview = useCallback(async (): Promise<void> => {
    const nextSession =
      await container.previewAuthSessionUseCase.previewEnterGuestMode();
    setSession(nextSession);
  }, [container]);

  const resetSessionPreview = useCallback(async (): Promise<void> => {
    await container.previewAuthSessionUseCase.clearSession();
    setSession({
      mode: 'unauthenticated',
      profile: null,
      workspace: null,
      isPresentationDemo: true,
    });
  }, [container]);

  const value = useMemo<PresentationSessionContextValue>(
    () => ({
      container,
      session,
      enterGuestPreview,
      resetSessionPreview,
    }),
    [container, session, enterGuestPreview, resetSessionPreview],
  );

  return (
    <AppContainerContext.Provider value={value}>
      {children}
    </AppContainerContext.Provider>
  );
}
