import type {
  IStorageService,
  StorageErrorCode,
  StorageHealthStatus,
  StoragePersistenceStatus,
} from '../../domain';
import type {IndexedDbClient} from './IndexedDbClient';

export interface StorageManagerProbe {
  persisted?: () => Promise<boolean>;
}

export interface IndexedDbStorageHealthStatus extends StorageHealthStatus {
  readonly driverName: 'indexeddb';
  readonly persistenceStatus: StoragePersistenceStatus;
}

export interface IndexedDbStorageServiceOptions {
  readonly storageManager?: StorageManagerProbe | null;
}

function resolveDefaultStorageManager(): StorageManagerProbe | null {
  try {
    if (
      typeof navigator !== 'undefined' &&
      'storage' in navigator &&
      navigator.storage
    ) {
      return navigator.storage;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * IndexedDB storage health and initialization adapter.
 *
 * IMPORTANT: Never requests persistent storage permission automatically
 * (must never call `navigator.storage.persist()` on boot/check).
 * Only reads confirmed persistence status via `navigator.storage.persisted()`
 * when supported by the host environment.
 */
export class IndexedDbStorageService implements IStorageService {
  public readonly driverName = 'indexeddb' as const;

  private readonly client: IndexedDbClient;
  private readonly storageManager: StorageManagerProbe | null;

  public constructor(
    client: IndexedDbClient,
    options: IndexedDbStorageServiceOptions = {},
  ) {
    this.client = client;
    this.storageManager =
      options.storageManager !== undefined
        ? options.storageManager
        : resolveDefaultStorageManager();
  }

  public async isAvailable(): Promise<boolean> {
    if (!this.client.isAvailable()) {
      return false;
    }
    return this.getEffectiveLastErrorCode() !== 'STORAGE_UNAVAILABLE';
  }

  public async getHealthStatus(): Promise<IndexedDbStorageHealthStatus> {
    const persistenceStatus = await this.detectPersistenceStatus();
    const lastErrorCode = this.getEffectiveLastErrorCode();
    const available =
      this.client.isAvailable() && lastErrorCode !== 'STORAGE_UNAVAILABLE';

    return {
      driverName: this.driverName,
      available,
      persistenceStatus,
      schemaVersion: this.client.getObservedSchemaVersion(),
      lastErrorCode,
    };
  }

  public async initialize(): Promise<IndexedDbStorageHealthStatus> {
    try {
      await this.client.open();
    } catch {
      // IndexedDbClient records the mapped lastErrorCode authoritatively.
    }

    return this.getHealthStatus();
  }

  private getEffectiveLastErrorCode(): StorageErrorCode | null {
    return this.client.getLastErrorCode();
  }

  private async detectPersistenceStatus(): Promise<StoragePersistenceStatus> {
    if (
      this.storageManager === null ||
      typeof this.storageManager.persisted !== 'function'
    ) {
      return 'unknown';
    }

    try {
      const persisted = await this.storageManager.persisted();
      return persisted === true ? 'persisted' : 'not-persisted';
    } catch {
      return 'unknown';
    }
  }
}
