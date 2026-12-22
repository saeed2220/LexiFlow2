import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  ApplicationContainer,
  SessionHydrationResult,
  SessionHydrationStatus,
} from '../../application';
import type {AuthSessionState, StorageErrorCode} from '../../domain';
import {createApplicationContainer} from '../../infrastructure/createApplicationContainer';
import {
  AppContainerContext,
  type PresentationSessionContextValue,
} from '../../shared/context/AppContainerContext';

const UNAUTHENTICATED_LOCAL_SESSION: AuthSessionState = {
  mode: 'unauthenticated',
  profile: null,
  workspace: null,
  isPresentationDemo: false,
};

function extractErrorCode(
  error: unknown,
): StorageErrorCode | 'UNKNOWN_ERROR' {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as {code?: unknown}).code === 'string'
  ) {
    return (error as {code: StorageErrorCode}).code;
  }
  return 'UNKNOWN_ERROR';
}

export function ContainerProvider({
  children,
  containerOverride,
}: {
  readonly children: ReactNode;
  readonly containerOverride?: ApplicationContainer;
}) {
  const container = useMemo(
    () => containerOverride ?? createApplicationContainer(),
    [containerOverride],
  );
  const isMountedRef = useRef(true);

  const [session, setSession] = useState<AuthSessionState>(
    UNAUTHENTICATED_LOCAL_SESSION,
  );
  const [sessionStatus, setSessionStatus] =
    useState<SessionHydrationStatus>('loading');
  const [sessionErrorCode, setSessionErrorCode] = useState<
    StorageErrorCode | 'UNKNOWN_ERROR' | null
  >(null);
  const [sessionErrorMessageFa, setSessionErrorMessageFa] = useState<
    string | null
  >(null);

  const applyHydrationResult = useCallback(
    (result: SessionHydrationResult): void => {
      if (result.status === 'ready') {
        setSession(result.session);
        setSessionStatus('ready');
        setSessionErrorCode(null);
        setSessionErrorMessageFa(null);
        return;
      }

      setSession(result.session);
      setSessionStatus('error');
      setSessionErrorCode(result.errorCode);
      setSessionErrorMessageFa(result.messageFa);
    },
    [],
  );

  useEffect(() => {
    isMountedRef.current = true;
    let cancelled = false;

    void container.guestSessionUseCase.hydrateSession().then((result) => {
      if (cancelled || !isMountedRef.current) {
        return;
      }
      applyHydrationResult(result);
    });

    return () => {
      cancelled = true;
      isMountedRef.current = false;
    };
  }, [container, applyHydrationResult]);

  const hydrateSession = useCallback(async (): Promise<void> => {
    setSessionStatus('loading');
    setSessionErrorCode(null);
    setSessionErrorMessageFa(null);
    const result = await container.guestSessionUseCase.hydrateSession();
    if (!isMountedRef.current) {
      return;
    }
    applyHydrationResult(result);
  }, [container, applyHydrationResult]);

  const enterGuestPreview = useCallback(async (): Promise<void> => {
    try {
      const nextSession =
        await container.guestSessionUseCase.enterOrResumeGuestSession();
      if (!isMountedRef.current) {
        return;
      }
      setSession(nextSession);
      setSessionStatus('ready');
      setSessionErrorCode(null);
      setSessionErrorMessageFa(null);
    } catch (error) {
      if (isMountedRef.current) {
        setSessionStatus('error');
        setSessionErrorCode(extractErrorCode(error));
        setSessionErrorMessageFa(
          'ذخیره‌سازی یا بازیابی نشست مهمان در پایگاه‌داده محلی با خطا مواجه شد.',
        );
      }
      throw error;
    }
  }, [container]);

  const resetSessionPreview = useCallback(async (): Promise<void> => {
    await container.guestSessionUseCase.clearLocalSession();
    if (!isMountedRef.current) {
      return;
    }
    setSession(UNAUTHENTICATED_LOCAL_SESSION);
    setSessionStatus('ready');
    setSessionErrorCode(null);
    setSessionErrorMessageFa(null);
  }, [container]);

  const selectActiveWorkspace = useCallback(
    async (workspaceId: string): Promise<void> => {
      const activeProfileId = session.profile?.id ?? '';
      const nextSession =
        await container.guestSessionUseCase.selectActiveWorkspace(
          activeProfileId,
          workspaceId,
        );
      if (!isMountedRef.current) {
        return;
      }
      setSession(nextSession);
      setSessionStatus('ready');
      setSessionErrorCode(null);
      setSessionErrorMessageFa(null);
    },
    [container, session.profile],
  );

  const value = useMemo<PresentationSessionContextValue>(
    () => ({
      container,
      session,
      sessionStatus,
      sessionErrorCode,
      sessionErrorMessageFa,
      hydrateSession,
      enterGuestPreview,
      resetSessionPreview,
      selectActiveWorkspace,
    }),
    [
      container,
      session,
      sessionStatus,
      sessionErrorCode,
      sessionErrorMessageFa,
      hydrateSession,
      enterGuestPreview,
      resetSessionPreview,
      selectActiveWorkspace,
    ],
  );

  return (
    <AppContainerContext.Provider value={value}>
      {children}
    </AppContainerContext.Provider>
  );
}
