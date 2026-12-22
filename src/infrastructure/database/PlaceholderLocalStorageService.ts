import type {IIdGenerator, IUnitOfWork, StorageScope, TransactionMode} from '../../application';
import type {IStorageService, StorageHealthStatus} from '../../domain';

/**
 * Placeholder storage service for Phase 1 / Stage 2.1.
 * Real IndexedDB persistence will be implemented in Stage 2.2.
 */
export class PlaceholderLocalStorageService implements IStorageService {
  public readonly driverName = 'memory-placeholder';

  public async isAvailable(): Promise<boolean> {
    return false;
  }

  public async getHealthStatus(): Promise<StorageHealthStatus> {
    return {
      driverName: this.driverName,
      available: false,
      persistenceStatus: 'unknown',
      schemaVersion: 0,
      lastErrorCode: null,
    };
  }

  public async initialize(): Promise<StorageHealthStatus> {
    return this.getHealthStatus();
  }
}

export class PlaceholderUnitOfWork implements IUnitOfWork {
  public async execute<T>(
    _scopes: readonly StorageScope[],
    _mode: TransactionMode,
    operation: () => Promise<T>,
  ): Promise<T> {
    return operation();
  }
}

export class PlaceholderIdGenerator implements IIdGenerator {
  private counter = 0;

  public nextId(): string {
    this.counter += 1;
    return `placeholder-id-${this.counter}`;
  }
}
