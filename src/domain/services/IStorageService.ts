export type StorageErrorCode =
  | 'STORAGE_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'TRANSACTION_ABORTED'
  | 'CONSTRAINT_VIOLATION'
  | 'UPGRADE_BLOCKED'
  | 'CORRUPT_RECORD';

export type StoragePersistenceStatus =
  | 'persisted'
  | 'not-persisted'
  | 'unknown';

export interface StorageHealthStatus {
  readonly driverName: string;
  readonly available: boolean;
  readonly persistenceStatus?: StoragePersistenceStatus;
  readonly schemaVersion: number;
  readonly lastErrorCode: StorageErrorCode | null;
}

export interface IStorageService {
  readonly driverName: string;
  isAvailable(): Promise<boolean>;
  getHealthStatus(): Promise<StorageHealthStatus>;
  initialize(): Promise<StorageHealthStatus>;
}
