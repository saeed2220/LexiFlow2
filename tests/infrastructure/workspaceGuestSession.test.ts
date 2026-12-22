import {IDBFactory as FakeIDBFactory} from 'fake-indexeddb';
import {describe, expect, it, vi} from 'vitest';
import {WorkspaceSessionError} from '../../src/application';
import {
  DEFAULT_LOCALE_CONFIG,
  type UserProfile,
  type Workspace,
} from '../../src/domain';
import {createApplicationContainer} from '../../src/infrastructure/createApplicationContainer';
import {
  BrowserIdGenerator,
  IndexedDbClient,
  IndexedDbStorageService,
  IndexedDbUnitOfWork,
  LEXIFLOW_DB_NAME,
  SCHEMA_VERSION,
  StorageError,
} from '../../src/infrastructure/database';
import {IndexedDbAuthRepository} from '../../src/infrastructure/repositories/IndexedDbAuthRepository';
import {LOCAL_SESSION_META_KEY} from '../../src/infrastructure/repositories/workspaceRecordValidators';

describe('Stage 2.3: IndexedDB Workspace & Guest Session Layer', () => {
  it('creates a persisted local guest session with workspace, profile, session pointer, and default preferences', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});

    const initialHydration =
      await container.guestSessionUseCase.hydrateSession();
    expect(initialHydration.status).toBe('ready');
    expect(initialHydration.session.mode).toBe('unauthenticated');

    const guestSession =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    expect(guestSession.mode).toBe('guest');
    expect(guestSession.isPresentationDemo).toBe(false);
    expect(guestSession.workspace).not.toBeNull();
    expect(guestSession.profile).not.toBeNull();

    const workspace = guestSession.workspace!;
    const profile = guestSession.profile!;
    expect(workspace.ownershipMode).toBe('guest-local');
    expect(workspace.ownerUserId).toBeNull();
    expect(profile.mode).toBe('guest');
    expect(profile.activeWorkspaceId).toBe(workspace.id);

    const savedWorkspace =
      await container.workspaceRepository.findWorkspaceById(workspace.id);
    const savedProfile =
      await container.workspaceRepository.findUserProfileById(profile.id);
    const savedPrefs =
      await container.workspaceRepository.getWorkspacePreferences(workspace.id);

    expect(savedWorkspace).toEqual(workspace);
    expect(savedProfile).toEqual(profile);
    expect(savedPrefs).toEqual({
      workspaceId: workspace.id,
      locale: DEFAULT_LOCALE_CONFIG,
      updatedAtIso: expect.any(String),
    });
  });

  it('restores an existing guest session across a simulated application reload', async () => {
    const sharedFactory = new FakeIDBFactory();

    const firstBoot = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });
    await firstBoot.guestSessionUseCase.hydrateSession();
    const created =
      await firstBoot.guestSessionUseCase.enterOrResumeGuestSession();

    // Simulate reload with a completely new container instance backed by the same IndexedDB
    const secondBoot = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });
    const hydrated = await secondBoot.guestSessionUseCase.hydrateSession();

    expect(hydrated.status).toBe('ready');
    expect(hydrated.session.mode).toBe('guest');
    expect(hydrated.session.isPresentationDemo).toBe(false);
    expect(hydrated.session.profile).toEqual(created.profile);
    expect(hydrated.session.workspace).toEqual(created.workspace);
  });

  it('keeps repeated initialization idempotent and prevents duplicate guest workspaces or profiles', async () => {
    const sharedFactory = new FakeIDBFactory();
    const container = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });

    const first =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const second =
      await container.guestSessionUseCase.enterOrResumeGuestSession();

    expect(second.workspace?.id).toBe(first.workspace?.id);
    expect(second.profile?.id).toBe(first.profile?.id);

    // Clear active session pointer, reload, and re-enter guest mode:
    // existing guest workspace and profile must be preserved and reused without duplication.
    await container.guestSessionUseCase.clearLocalSession();
    const afterClearHydration =
      await container.guestSessionUseCase.hydrateSession();
    expect(afterClearHydration.status).toBe('ready');
    expect(afterClearHydration.session.mode).toBe('unauthenticated');

    const reloaded = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });
    const resumed =
      await reloaded.guestSessionUseCase.enterOrResumeGuestSession();

    expect(resumed.workspace?.id).toBe(first.workspace?.id);
    expect(resumed.profile?.id).toBe(first.profile?.id);

    const guestWorkspaces =
      await reloaded.workspaceRepository.listWorkspacesByMode('guest-local');
    expect(guestWorkspaces).toHaveLength(1);
  });

  it('deduplicates concurrent guest session initialization without creating duplicate records', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});
    const separateAuthRepo = new IndexedDbAuthRepository(
      container.unitOfWork as IndexedDbUnitOfWork,
      new BrowserIdGenerator(),
    );

    const results = await Promise.all([
      container.guestSessionUseCase.enterOrResumeGuestSession(),
      container.guestSessionUseCase.enterOrResumeGuestSession(),
      separateAuthRepo.previewEnterGuestMode(),
      separateAuthRepo.previewEnterGuestMode(),
    ]);

    const workspaceIds = new Set(results.map((r) => r.workspace?.id));
    const profileIds = new Set(results.map((r) => r.profile?.id));
    expect(workspaceIds.size).toBe(1);
    expect(profileIds.size).toBe(1);

    const guestWorkspaces =
      await container.workspaceRepository.listWorkspacesByMode('guest-local');
    expect(guestWorkspaces).toHaveLength(1);

    const profileCount = await (
      container.unitOfWork as IndexedDbUnitOfWork
    ).executeWithContext(['userProfiles'], 'readonly', (ctx) =>
      ctx.count('userProfiles'),
    );
    expect(profileCount).toBe(1);
  });

  it('selects and restores an authorized active workspace across reloads', async () => {
    const sharedFactory = new FakeIDBFactory();
    const container = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });

    const initial =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const profile = initial.profile!;

    const secondWorkspace: Workspace = {
      id: container.idGenerator.nextId(),
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'فضای کار دوم مهمان',
      createdAtIso: '2026-12-03T12:10:00.000Z',
      updatedAtIso: '2026-12-03T12:10:00.000Z',
    };
    await container.workspaceRepository.saveWorkspace(secondWorkspace);

    const switched =
      await container.guestSessionUseCase.selectActiveWorkspace(
        profile.id,
        secondWorkspace.id,
      );

    expect(switched.mode).toBe('guest');
    expect(switched.workspace?.id).toBe(secondWorkspace.id);
    expect(switched.profile?.activeWorkspaceId).toBe(secondWorkspace.id);

    const reloaded = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });
    const hydrated = await reloaded.guestSessionUseCase.hydrateSession();

    expect(hydrated.status).toBe('ready');
    expect(hydrated.session.mode).toBe('guest');
    expect(hydrated.session.workspace?.id).toBe(secondWorkspace.id);
    expect(hydrated.session.profile?.activeWorkspaceId).toBe(
      secondWorkspace.id,
    );
  });

  it('rejects selection of inaccessible, missing, or cross-ownership workspaces', async () => {
    const factory = new FakeIDBFactory();
    const container = createApplicationContainer({indexedDbFactory: factory});

    const guestSession =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const guestProfile = guestSession.profile!;
    const guestWorkspace = guestSession.workspace!;

    const cloudWorkspace: Workspace = {
      id: 'ws-cloud-other-user',
      ownerUserId: 'remote-user-42',
      ownershipMode: 'account-cloud',
      name: 'فضای کار ابری کاربر دیگر',
      createdAtIso: '2026-12-03T12:00:00.000Z',
      updatedAtIso: '2026-12-03T12:00:00.000Z',
    };
    await container.workspaceRepository.saveWorkspace(cloudWorkspace);

    await expect(
      container.guestSessionUseCase.selectActiveWorkspace(
        guestProfile.id,
        cloudWorkspace.id,
      ),
    ).rejects.toMatchObject({
      name: 'WorkspaceSessionError',
      code: 'WORKSPACE_ACCESS_DENIED',
    });

    await expect(
      container.guestSessionUseCase.selectActiveWorkspace(
        guestProfile.id,
        'non-existent-workspace-id',
      ),
    ).rejects.toBeInstanceOf(WorkspaceSessionError);

    await expect(
      container.guestSessionUseCase.selectActiveWorkspace(
        guestProfile.id,
        '   ',
      ),
    ).rejects.toMatchObject({code: 'INVALID_INPUT'});

    // Repository boundary also enforces ownership invariants on saveUserProfile
    await expect(
      container.workspaceRepository.saveUserProfile({
        ...guestProfile,
        activeWorkspaceId: cloudWorkspace.id,
      }),
    ).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CONSTRAINT_VIOLATION',
    });

    // Active workspace remains intact
    const current = await container.guestSessionUseCase.hydrateSession();
    expect(current.status).toBe('ready');
    expect(current.session.workspace?.id).toBe(guestWorkspace.id);
  });

  it('handles missing or invalid local session metadata safely without crashing or overwriting existing valid guest workspace', async () => {
    const sharedFactory = new FakeIDBFactory();
    const container = createApplicationContainer({
      indexedDbFactory: sharedFactory,
    });

    const initial =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const customWorkspace: Workspace = {
      ...initial.workspace!,
      name: 'فضای کار ارزشمند مهمان',
      updatedAtIso: '2026-12-03T12:20:00.000Z',
    };
    await container.workspaceRepository.saveWorkspace(customWorkspace);

    // Inject corrupt session pointer in appMeta
    await (
      container.unitOfWork as IndexedDbUnitOfWork
    ).executeWithContext(['appMeta'], 'readwrite', async (ctx) => {
      await ctx.put('appMeta', {
        key: LOCAL_SESSION_META_KEY,
        mode: 'invalid-mode',
        profileId: 123,
        workspaceId: null,
        updatedAtIso: 'not-a-date',
      });
    });

    const afterCorruptPointer =
      await container.guestSessionUseCase.hydrateSession();
    expect(afterCorruptPointer.status).toBe('ready');
    expect(afterCorruptPointer.session.mode).toBe('unauthenticated');

    // Existing valid guest workspace must remain untouched
    const untouchedWorkspace =
      await container.workspaceRepository.findWorkspaceById(customWorkspace.id);
    expect(untouchedWorkspace?.name).toBe('فضای کار ارزشمند مهمان');

    // Also test corrupt preferences record in appMeta does not crash
    await (
      container.unitOfWork as IndexedDbUnitOfWork
    ).executeWithContext(['appMeta'], 'readwrite', async (ctx) => {
      await ctx.put('appMeta', {
        key: `preferences:${customWorkspace.id}`,
        workspaceId: customWorkspace.id,
        locale: {invalid: true},
        updatedAtIso: 'bad',
      });
    });

    const fallbackPrefs =
      await container.guestSessionUseCase.getWorkspacePreferences(
        customWorkspace.id,
      );
    expect(fallbackPrefs.locale).toEqual(DEFAULT_LOCALE_CONFIG);

    // Re-entering guest mode resumes existing valid workspace without overwriting its name
    const resumed =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    expect(resumed.workspace?.id).toBe(customWorkspace.id);
    expect(resumed.workspace?.name).toBe('فضای کار ارزشمند مهمان');
  });

  it('enforces atomicity of profile, workspace, and appMeta updates on transaction failure', async () => {
    const factory = new FakeIDBFactory();
    const client = new IndexedDbClient({indexedDbFactory: factory});
    const unitOfWork = new IndexedDbUnitOfWork(client);
    const idGenerator = new BrowserIdGenerator();
    const authRepo = new IndexedDbAuthRepository(unitOfWork, idGenerator);

    // Seed initial valid guest state
    const initial = await authRepo.previewEnterGuestMode();
    const originalWorkspaceId = initial.workspace!.id;

    // Spy on unitOfWork.executeWithContext to throw after workspace/profile puts
    // inside saveLocalGuestSession's single readwrite transaction
    const candidateWorkspace: Workspace = {
      id: 'ws-atomic-rollback',
      ownerUserId: null,
      ownershipMode: 'guest-local',
      name: 'Should Roll Back',
      createdAtIso: '2026-12-03T12:30:00.000Z',
      updatedAtIso: '2026-12-03T12:30:00.000Z',
    };
    const candidateProfile: UserProfile = {
      ...initial.profile!,
      id: 'profile-atomic-rollback',
      activeWorkspaceId: candidateWorkspace.id,
    };

    const originalExecuteWithContext =
      unitOfWork.executeWithContext.bind(unitOfWork);
    vi.spyOn(unitOfWork, 'executeWithContext').mockImplementationOnce(
      async (scopes, mode, executor) =>
        originalExecuteWithContext(scopes, mode, async (ctx) => {
          const originalPut = ctx.put.bind(ctx);
          vi.spyOn(ctx, 'put').mockImplementation(
            async (storeName, value, key) => {
              if (storeName === 'appMeta') {
                throw new StorageError(
                  'QUOTA_EXCEEDED',
                  'put(appMeta)',
                  'Simulated quota failure before commit',
                );
              }
              return originalPut(storeName, value, key);
            },
          );
          return executor(ctx);
        }),
    );

    await expect(
      authRepo.saveLocalGuestSession(candidateProfile, candidateWorkspace),
    ).rejects.toMatchObject({code: 'QUOTA_EXCEEDED'});

    // Verify neither candidateWorkspace nor candidateProfile nor pointer persisted
    const snapshot = await unitOfWork.executeWithContext(
      ['workspaces', 'userProfiles', 'appMeta'],
      'readonly',
      async (ctx) => ({
        rolledBackWorkspace: await ctx.get(
          'workspaces',
          candidateWorkspace.id,
        ),
        rolledBackProfile: await ctx.get('userProfiles', candidateProfile.id),
        pointer: await ctx.get<{workspaceId: string}>(
          'appMeta',
          LOCAL_SESSION_META_KEY,
        ),
      }),
    );

    expect(snapshot.rolledBackWorkspace).toBeUndefined();
    expect(snapshot.rolledBackProfile).toBeUndefined();
    expect(snapshot.pointer?.workspaceId).toBe(originalWorkspaceId);
  });

  it('reports explicit loading, ready (unauthenticated/guest), and error hydration states', async () => {
    // 1. Storage unavailable -> error hydration state
    const unavailableContainer = createApplicationContainer({
      indexedDbFactory: null,
    });
    const unavailableResult =
      await unavailableContainer.guestSessionUseCase.hydrateSession();

    expect(unavailableResult.status).toBe('error');
    if (unavailableResult.status === 'error') {
      expect(unavailableResult.errorCode).toBe('STORAGE_UNAVAILABLE');
      expect(unavailableResult.session.mode).toBe('unauthenticated');
      expect(unavailableResult.messageFa.length).toBeGreaterThan(0);
    }

    // 2. Open failure -> error hydration state via GuestSessionUseCase
    const blockedFactory = new FakeIDBFactory();
    const blockingConn = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = blockedFactory.open(LEXIFLOW_DB_NAME, SCHEMA_VERSION);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const failingClient = new IndexedDbClient({
      indexedDbFactory: blockedFactory,
      schemaVersion: SCHEMA_VERSION + 1,
      blockedTimeoutMs: 25,
    });
    const failingStorage = new IndexedDbStorageService(failingClient);
    const health = await failingStorage.initialize();
    expect(health.lastErrorCode).toBe('TRANSACTION_ABORTED');
    blockingConn.close();

    // 3. Ready (unauthenticated) -> Ready (guest)
    const cleanContainer = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });
    const readyUnauth =
      await cleanContainer.guestSessionUseCase.hydrateSession();
    expect(readyUnauth.status).toBe('ready');
    expect(readyUnauth.session.mode).toBe('unauthenticated');

    await cleanContainer.guestSessionUseCase.enterOrResumeGuestSession();
    const readyGuest =
      await cleanContainer.guestSessionUseCase.hydrateSession();
    expect(readyGuest.status).toBe('ready');
    expect(readyGuest.session.mode).toBe('guest');
  });

  it('executes entirely locally with zero remote network calls and updates workspace preferences', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const container = createApplicationContainer({
      indexedDbFactory: new FakeIDBFactory(),
    });

    await container.guestSessionUseCase.hydrateSession();
    const guest =
      await container.guestSessionUseCase.enterOrResumeGuestSession();
    const updatedPrefs =
      await container.guestSessionUseCase.updateWorkspacePreferences(
        {
          workspaceId: guest.workspace!.id,
          uiLocale: 'en',
          dailyGoalTarget: 35,
        },
        guest.profile!.id,
      );

    expect(updatedPrefs.locale.uiLocale).toBe('en');
    expect(updatedPrefs.locale.direction).toBe('ltr');
    expect(updatedPrefs.locale.contentLocale).toBe('en');
    expect(updatedPrefs.locale.contentDirection).toBe('ltr');

    const updatedProfile =
      await container.workspaceRepository.findUserProfileById(
        guest.profile!.id,
      );
    expect(updatedProfile?.dailyGoalTarget).toBe(35);

    await container.guestSessionUseCase.clearLocalSession();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
