export {BrowserIdGenerator} from './BrowserIdGenerator';
export {
  IndexedDbClient,
  type IndexedDbClientOptions,
} from './IndexedDbClient';
export {
  IndexedDbStorageService,
  type IndexedDbStorageHealthStatus,
  type IndexedDbStorageServiceOptions,
  type StorageManagerProbe,
} from './IndexedDbStorageService';
export {
  IndexedDbUnitOfWork,
  requestToPromise,
  runIndexedDbTransaction,
  type IndexedDbTransactionContext,
  type MutableObjectStoreName,
} from './IndexedDbTransaction';
export {
  applySchemaMigrations,
  ensureIndex,
  ensureObjectStore,
  LEXIFLOW_DB_NAME,
  SCHEMA_MIGRATIONS,
  SCHEMA_VERSION,
  V1_OBJECT_STORES,
  V1_TO_V2_BASELINE_META_KEY,
  V2_ADDED_OBJECT_STORES,
  V2_OBJECT_STORES,
  V3_ADDED_OBJECT_STORES,
  V3_OBJECT_STORES,
  validateSchemaMigrations,
  type IndexDefinition,
  type ObjectStoreDefinition,
  type ObjectStoreName,
  type SchemaMigration,
  type SchemaMigrationContext,
} from './SchemaRegistry';
export {
  mapDomExceptionToStorageErrorCode,
  StorageError,
  toStorageError,
} from './StorageErrors';
