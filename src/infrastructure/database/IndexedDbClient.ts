import type {StorageErrorCode} from '../../domain';
import {
  applySchemaMigrations,
  LEXIFLOW_DB_NAME,
  SCHEMA_MIGRATIONS,
  SCHEMA_VERSION,
  validateSchemaMigrations,
  type SchemaMigration,
} from './SchemaRegistry';
import {StorageError, toStorageError} from './StorageErrors';

export interface IndexedDbClientOptions {
  /**
   * Optional IDBFactory override (e.g., `new IDBFactory()` from `fake-indexeddb`
   * in tests or `null` to simulate environments without IndexedDB).
   */
  readonly indexedDbFactory?: IDBFactory | null;
  readonly dbName?: string;
  readonly schemaVersion?: number;
  readonly migrations?: readonly SchemaMigration[];
  readonly blockedTimeoutMs?: number;
  readonly onVersionChange?: () => void;
  readonly onBlocked?: () => void;
}

const DEFAULT_BLOCKED_TIMEOUT_MS = 2000;

function resolveDefaultIndexedDbFactory(): IDBFactory | null {
  try {
    if (typeof globalThis === 'undefined') {
      return null;
    }
    const candidate = (globalThis as {indexedDB?: IDBFactory}).indexedDB;
    if (candidate && typeof candidate.open === 'function') {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Zero-runtime-dependency native IndexedDB connection manager.
 * Remains strictly inside Infrastructure and never leaks IDBDatabase outside it.
 */
export class IndexedDbClient {
  private readonly factory: IDBFactory | null;
  private readonly dbName: string;
  private readonly schemaVersion: number;
  private readonly migrations: readonly SchemaMigration[];
  private readonly blockedTimeoutMs: number;
  private readonly onVersionChange?: () => void;
  private readonly onBlocked?: () => void;

  private db: IDBDatabase | null = null;
  private openPromise: Promise<IDBDatabase> | null = null;
  private cancelActiveOpen: ((error: StorageError) => void) | null = null;
  private openGeneration = 0;
  private observedSchemaVersion = 0;
  private lastErrorCode: StorageErrorCode | null = null;

  public constructor(options: IndexedDbClientOptions = {}) {
    this.factory =
      options.indexedDbFactory !== undefined
        ? options.indexedDbFactory
        : resolveDefaultIndexedDbFactory();
    this.dbName = options.dbName ?? LEXIFLOW_DB_NAME;
    this.schemaVersion = options.schemaVersion ?? SCHEMA_VERSION;
    this.migrations = options.migrations ?? SCHEMA_MIGRATIONS;
    this.blockedTimeoutMs =
      options.blockedTimeoutMs ?? DEFAULT_BLOCKED_TIMEOUT_MS;
    this.onVersionChange = options.onVersionChange;
    this.onBlocked = options.onBlocked;
  }

  public getDbName(): string {
    return this.dbName;
  }

  public getTargetSchemaVersion(): number {
    return this.schemaVersion;
  }

  public getObservedSchemaVersion(): number {
    return this.db ? this.db.version : this.observedSchemaVersion;
  }

  public getLastErrorCode(): StorageErrorCode | null {
    return this.lastErrorCode;
  }

  public isAvailable(): boolean {
    return this.factory !== null && typeof this.factory.open === 'function';
  }

  public isOpen(): boolean {
    return this.db !== null;
  }

  public open(): Promise<IDBDatabase> {
    if (this.db !== null) {
      return Promise.resolve(this.db);
    }
    if (this.openPromise !== null) {
      return this.openPromise;
    }

    if (!this.isAvailable() || this.factory === null) {
      const unavailableError = new StorageError(
        'STORAGE_UNAVAILABLE',
        'open',
        'IndexedDB is not available in the current environment.',
      );
      this.lastErrorCode = unavailableError.code;
      return Promise.reject(unavailableError);
    }

    try {
      const ordered = validateSchemaMigrations(this.migrations);
      const highestVersion = ordered[ordered.length - 1].version;
      if (!Number.isInteger(this.schemaVersion) || this.schemaVersion < 1) {
        throw new Error(
          `Invalid target IndexedDB schema version: ${this.schemaVersion}`,
        );
      }
      if (this.schemaVersion > highestVersion) {
        throw new Error(
          `Target IndexedDB schema version ${this.schemaVersion} exceeds highest registered migration version ${highestVersion}.`,
        );
      }
    } catch (error) {
      const migrationConfigError = toStorageError(
        error,
        'open',
        'TRANSACTION_ABORTED',
      );
      this.lastErrorCode = migrationConfigError.code;
      return Promise.reject(migrationConfigError);
    }

    const factory = this.factory;
    const targetGeneration = this.openGeneration;

    const pendingOpen = new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      let blockedTimer: ReturnType<typeof setTimeout> | null = null;
      let upgradeError: StorageError | null = null;
      let wasBlocked = false;

      const clearBlockedTimer = (): void => {
        if (blockedTimer !== null) {
          clearTimeout(blockedTimer);
          blockedTimer = null;
        }
      };

      const clearPendingHandles = (): void => {
        if (this.openPromise === pendingOpen) {
          this.openPromise = null;
        }
        if (this.cancelActiveOpen === failOpen) {
          this.cancelActiveOpen = null;
        }
      };

      const failOpen = (error: StorageError): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearBlockedTimer();
        clearPendingHandles();
        this.lastErrorCode = error.code;
        reject(error);
      };

      this.cancelActiveOpen = failOpen;

      let request: IDBOpenDBRequest;
      try {
        request = factory.open(this.dbName, this.schemaVersion);
      } catch (error) {
        failOpen(toStorageError(error, 'open', 'STORAGE_UNAVAILABLE'));
        return;
      }

      const recordUpgradeError = (error: unknown): void => {
        const mapped = toStorageError(error, 'upgrade', 'TRANSACTION_ABORTED');
        if (
          upgradeError === null ||
          (upgradeError.code === 'TRANSACTION_ABORTED' &&
            mapped.code !== 'TRANSACTION_ABORTED')
        ) {
          upgradeError = mapped;
        }
      };

      request.onupgradeneeded = (event: IDBVersionChangeEvent): void => {
        const database = request.result;
        const transaction = request.transaction;
        if (!transaction) {
          recordUpgradeError(
            new StorageError(
              'TRANSACTION_ABORTED',
              'upgrade',
              'IndexedDB upgrade transaction is missing.',
            ),
          );
          return;
        }

        transaction.addEventListener('error', () => {
          if (transaction.error !== null) {
            recordUpgradeError(transaction.error);
          }
        });
        transaction.addEventListener('abort', () => {
          if (transaction.error !== null) {
            recordUpgradeError(transaction.error);
          }
        });

        if (settled || targetGeneration !== this.openGeneration) {
          try {
            transaction.abort();
          } catch {
            // Transaction may already be aborting or inactive.
          }
          return;
        }

        const oldVersion = event.oldVersion;
        const newVersion = event.newVersion ?? this.schemaVersion;

        try {
          applySchemaMigrations(
            database,
            transaction,
            oldVersion,
            newVersion,
            this.migrations,
            {
              onAsyncError: (asyncError) => {
                recordUpgradeError(asyncError);
              },
            },
          );
        } catch (error) {
          recordUpgradeError(error);
          try {
            transaction.abort();
          } catch {
            // Transaction may already be aborting or inactive.
          }
        }
      };

      request.onblocked = (): void => {
        wasBlocked = true;
        if (
          settled ||
          blockedTimer !== null ||
          targetGeneration !== this.openGeneration
        ) {
          return;
        }
        try {
          this.onBlocked?.();
        } catch {
          // Observer callbacks must never throw inside IndexedDB handlers.
        }
        blockedTimer = setTimeout(
          () => {
            failOpen(
              new StorageError(
                'UPGRADE_BLOCKED',
                'open',
                `IndexedDB open/upgrade for "${this.dbName}" was blocked by another open connection.`,
              ),
            );
          },
          Math.max(0, this.blockedTimeoutMs),
        );
      };

      request.onerror = (): void => {
        if (settled || targetGeneration !== this.openGeneration) {
          return;
        }
        if (upgradeError !== null) {
          failOpen(upgradeError);
          return;
        }
        if (wasBlocked && !request.error) {
          failOpen(
            new StorageError(
              'UPGRADE_BLOCKED',
              'open',
              `IndexedDB upgrade for "${this.dbName}" failed while blocked.`,
            ),
          );
          return;
        }
        failOpen(
          toStorageError(
            request.error,
            'open',
            wasBlocked ? 'UPGRADE_BLOCKED' : 'STORAGE_UNAVAILABLE',
          ),
        );
      };

      request.onsuccess = (): void => {
        clearBlockedTimer();
        const database = request.result;

        if (settled || targetGeneration !== this.openGeneration) {
          try {
            database.close();
          } catch {
            // Best-effort close on stale or cancelled open request.
          }
          if (!settled) {
            failOpen(
              new StorageError(
                'TRANSACTION_ABORTED',
                'open',
                'IndexedDB connection was closed before opening completed.',
              ),
            );
          }
          return;
        }

        settled = true;

        database.onversionchange = (): void => {
          this.handleConnectionInvalidated(database);
          this.detachDatabaseHandlers(database);
          try {
            database.close();
          } catch {
            // Best-effort close so external upgrades are not blocked.
          }
          this.onVersionChange?.();
        };

        database.onclose = (): void => {
          this.handleConnectionClosed(database);
        };

        database.onerror = (event: Event): void => {
          if (this.db !== database) {
            return;
          }
          const target = event.target as {error?: unknown} | null;
          if (target?.error) {
            this.lastErrorCode = toStorageError(
              target.error,
              'database',
              'TRANSACTION_ABORTED',
            ).code;
          }
        };

        this.db = database;
        this.observedSchemaVersion = database.version;
        this.lastErrorCode = null;
        clearPendingHandles();
        resolve(database);
      };
    });

    if (this.db === null && targetGeneration === this.openGeneration) {
      this.openPromise = pendingOpen;
    }
    return pendingOpen;
  }

  public close(): void {
    this.openGeneration += 1;
    const cancelOpen = this.cancelActiveOpen;
    this.openPromise = null;
    this.cancelActiveOpen = null;

    if (this.db !== null) {
      const activeDb = this.db;
      this.db = null;
      this.detachDatabaseHandlers(activeDb);
      try {
        activeDb.close();
      } catch {
        // Ignore close errors if connection is already closed.
      }
    }

    if (cancelOpen !== null) {
      cancelOpen(
        new StorageError(
          'TRANSACTION_ABORTED',
          'open',
          'IndexedDB connection was closed before opening completed.',
        ),
      );
    }
  }

  private detachDatabaseHandlers(database: IDBDatabase): void {
    database.onversionchange = null;
    database.onclose = null;
    database.onerror = null;
  }

  private handleConnectionInvalidated(database: IDBDatabase): void {
    this.openGeneration += 1;
    if (this.db === database) {
      this.db = null;
    }
    if (this.cancelActiveOpen !== null) {
      const cancelOpen = this.cancelActiveOpen;
      this.openPromise = null;
      this.cancelActiveOpen = null;
      cancelOpen(
        new StorageError(
          'TRANSACTION_ABORTED',
          'open',
          'IndexedDB connection invalidated by version change.',
        ),
      );
    }
  }

  private handleConnectionClosed(database: IDBDatabase): void {
    this.detachDatabaseHandlers(database);
    if (this.db === database) {
      this.db = null;
      this.openGeneration += 1;
      if (this.cancelActiveOpen === null) {
        this.openPromise = null;
      }
    }
  }
}
