import type {
  IUnitOfWork,
  StorageScope,
  TransactionMode,
} from '../../application';
import type {IndexedDbClient} from './IndexedDbClient';
import type {ObjectStoreName} from './SchemaRegistry';
import {StorageError, toStorageError} from './StorageErrors';

export type MutableObjectStoreName = Exclude<
  ObjectStoreName,
  'reviewLogs' | 'schedulingResetEvents'
>;

export function requestToPromise<T>(
  request: IDBRequest<T>,
  operation: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = (): void => {
      resolve(request.result);
    };
    request.onerror = (): void => {
      reject(toStorageError(request.error, operation, 'TRANSACTION_ABORTED'));
    };
  });
}

function createAppendOnlyStoreProxy(
  rawStore: IDBObjectStore,
  storeName: 'reviewLogs' | 'schedulingResetEvents',
): IDBObjectStore {
  return new Proxy(rawStore, {
    get(target, prop, receiver) {
      if (prop === 'put' || prop === 'delete' || prop === 'clear') {
        return (): never => {
          throw new StorageError(
            'CONSTRAINT_VIOLATION',
            `store(${storeName}).${String(prop)}`,
            `${storeName} store is strictly append-only; ${String(prop)}() is not permitted.`,
          );
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value === 'function') {
        return (...args: unknown[]) =>
          (value as (...fnArgs: unknown[]) => unknown).apply(target, args);
      }
      return value === target ? receiver : value;
    },
  });
}

/**
 * Infrastructure-only wrapper over a live IDBTransaction.
 *
 * IMPORTANT NATIVE INDEXEDDB LIFETIME LIMITATION:
 * IndexedDB auto-commits a transaction as soon as the event loop turn finishes
 * with no pending IDBRequest callbacks. Do NOT await unrelated async work
 * (e.g., setTimeout, fetch, crypto.subtle, file reads, or arbitrary promise delays)
 * inside a transaction callback, or subsequent IndexedDB operations will fail
 * with `TransactionInactiveError`. Once IndexedDB commits a transaction, already
 * committed writes cannot be rolled back by application code.
 */
export interface IndexedDbTransactionContext {
  readonly transaction: IDBTransaction;
  readonly mode: TransactionMode;
  readonly storeNames: readonly ObjectStoreName[];
  isActive(): boolean;
  store(name: ObjectStoreName): IDBObjectStore;
  get<T>(storeName: ObjectStoreName, key: IDBValidKey): Promise<T | undefined>;
  getAll<T>(
    storeName: ObjectStoreName,
    query?: IDBValidKey | IDBKeyRange,
  ): Promise<T[]>;
  put<T>(
    storeName: MutableObjectStoreName,
    value: T,
    key?: IDBValidKey,
  ): Promise<IDBValidKey>;
  add<T>(
    storeName: ObjectStoreName,
    value: T,
    key?: IDBValidKey,
  ): Promise<IDBValidKey>;
  count(
    storeName: ObjectStoreName,
    query?: IDBValidKey | IDBKeyRange,
  ): Promise<number>;
  getByIndex<T>(
    storeName: ObjectStoreName,
    indexName: string,
    query: IDBValidKey | IDBKeyRange,
  ): Promise<T | undefined>;
  getAllByIndex<T>(
    storeName: ObjectStoreName,
    indexName: string,
    query?: IDBValidKey | IDBKeyRange,
  ): Promise<T[]>;
  abort(): void;
}

function createTransactionContext(
  transaction: IDBTransaction,
  mode: TransactionMode,
  storeNames: readonly ObjectStoreName[],
  getState: () => 'active' | 'completed' | 'aborted',
): IndexedDbTransactionContext {
  const assertActive = (operation: string): void => {
    const state = getState();
    if (state !== 'active') {
      throw new StorageError(
        'TRANSACTION_ABORTED',
        operation,
        `IndexedDB transaction is no longer active (state: ${state}).`,
      );
    }
  };

  const getRawStore = (
    name: ObjectStoreName,
    operation: string,
  ): IDBObjectStore => {
    assertActive(operation);
    try {
      return transaction.objectStore(name);
    } catch (error) {
      throw toStorageError(error, operation, 'TRANSACTION_ABORTED');
    }
  };

  return {
    transaction,
    mode,
    storeNames,
    isActive(): boolean {
      return getState() === 'active';
    },
    store(name: ObjectStoreName): IDBObjectStore {
      const rawStore = getRawStore(name, `objectStore(${name})`);
      return name === 'reviewLogs' || name === 'schedulingResetEvents'
        ? createAppendOnlyStoreProxy(rawStore, name)
        : rawStore;
    },
    get<T>(
      storeName: ObjectStoreName,
      key: IDBValidKey,
    ): Promise<T | undefined> {
      try {
        const store = getRawStore(storeName, `get(${storeName})`);
        return requestToPromise(
          store.get(key) as IDBRequest<T | undefined>,
          `get(${storeName})`,
        );
      } catch (error) {
        return Promise.reject(
          toStorageError(error, `get(${storeName})`, 'TRANSACTION_ABORTED'),
        );
      }
    },
    getAll<T>(
      storeName: ObjectStoreName,
      query?: IDBValidKey | IDBKeyRange,
    ): Promise<T[]> {
      try {
        const store = getRawStore(storeName, `getAll(${storeName})`);
        return requestToPromise(
          store.getAll(query) as IDBRequest<T[]>,
          `getAll(${storeName})`,
        );
      } catch (error) {
        return Promise.reject(
          toStorageError(error, `getAll(${storeName})`, 'TRANSACTION_ABORTED'),
        );
      }
    },
    put<T>(
      storeName: MutableObjectStoreName,
      value: T,
      key?: IDBValidKey,
    ): Promise<IDBValidKey> {
      if (
        (storeName as string) === 'reviewLogs' ||
        (storeName as string) === 'schedulingResetEvents'
      ) {
        return Promise.reject(
          new StorageError(
            'CONSTRAINT_VIOLATION',
            `put(${String(storeName)})`,
            `${String(storeName)} store is strictly append-only; use add() instead of put().`,
          ),
        );
      }
      try {
        const store = getRawStore(storeName, `put(${storeName})`);
        return requestToPromise(store.put(value, key), `put(${storeName})`);
      } catch (error) {
        return Promise.reject(
          toStorageError(error, `put(${storeName})`, 'TRANSACTION_ABORTED'),
        );
      }
    },
    add<T>(
      storeName: ObjectStoreName,
      value: T,
      key?: IDBValidKey,
    ): Promise<IDBValidKey> {
      try {
        const store = getRawStore(storeName, `add(${storeName})`);
        return requestToPromise(store.add(value, key), `add(${storeName})`);
      } catch (error) {
        return Promise.reject(
          toStorageError(error, `add(${storeName})`, 'TRANSACTION_ABORTED'),
        );
      }
    },
    count(
      storeName: ObjectStoreName,
      query?: IDBValidKey | IDBKeyRange,
    ): Promise<number> {
      try {
        const store = getRawStore(storeName, `count(${storeName})`);
        return requestToPromise(store.count(query), `count(${storeName})`);
      } catch (error) {
        return Promise.reject(
          toStorageError(error, `count(${storeName})`, 'TRANSACTION_ABORTED'),
        );
      }
    },
    getByIndex<T>(
      storeName: ObjectStoreName,
      indexName: string,
      query: IDBValidKey | IDBKeyRange,
    ): Promise<T | undefined> {
      try {
        const store = getRawStore(
          storeName,
          `indexGet(${storeName}.${indexName})`,
        );
        const index = store.index(indexName);
        return requestToPromise(
          index.get(query) as IDBRequest<T | undefined>,
          `indexGet(${storeName}.${indexName})`,
        );
      } catch (error) {
        return Promise.reject(
          toStorageError(
            error,
            `indexGet(${storeName}.${indexName})`,
            'TRANSACTION_ABORTED',
          ),
        );
      }
    },
    getAllByIndex<T>(
      storeName: ObjectStoreName,
      indexName: string,
      query?: IDBValidKey | IDBKeyRange,
    ): Promise<T[]> {
      try {
        const store = getRawStore(
          storeName,
          `indexGetAll(${storeName}.${indexName})`,
        );
        const index = store.index(indexName);
        return requestToPromise(
          index.getAll(query) as IDBRequest<T[]>,
          `indexGetAll(${storeName}.${indexName})`,
        );
      } catch (error) {
        return Promise.reject(
          toStorageError(
            error,
            `indexGetAll(${storeName}.${indexName})`,
            'TRANSACTION_ABORTED',
          ),
        );
      }
    },
    abort(): void {
      try {
        transaction.abort();
      } catch {
        // Ignore if transaction already aborted or finished.
      }
    },
  };
}

/**
 * Executes an IndexedDB transaction across one or more object stores, resolving
 * strictly after `transaction.oncomplete` and rolling back on any thrown error
 * or request failure that occurs while the transaction is active.
 *
 * Unrelated asynchronous work (network calls, timers, crypto, etc.) MUST NOT
 * be awaited inside `executor`, as native IndexedDB auto-commits once no
 * IDBRequests remain pending; writes already committed prior to a late failure
 * cannot be rolled back.
 */
export async function runIndexedDbTransaction<T>(
  client: IndexedDbClient,
  storeNames: readonly ObjectStoreName[],
  mode: TransactionMode,
  executor: (context: IndexedDbTransactionContext) => Promise<T> | T,
): Promise<T> {
  if (storeNames.length === 0) {
    throw new StorageError(
      'TRANSACTION_ABORTED',
      'transaction',
      'At least one object store scope is required for an IndexedDB transaction.',
    );
  }

  const database = await client.open();

  let transaction: IDBTransaction;
  try {
    transaction = database.transaction([...storeNames], mode);
  } catch (error) {
    throw toStorageError(error, 'transaction', 'TRANSACTION_ABORTED');
  }

  let txState: 'active' | 'completed' | 'aborted' = 'active';
  const getTxState = (): 'active' | 'completed' | 'aborted' => txState;
  let executorFinished = false;
  let completedBeforeExecutorFinished = false;
  let transactionError: unknown = null;

  const completionPromise = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = (): void => {
      if (txState !== 'active') {
        return;
      }
      txState = 'completed';
      if (!executorFinished) {
        completedBeforeExecutorFinished = true;
      }
      resolve();
    };

    transaction.onerror = (): void => {
      if (transaction.error !== null && transactionError === null) {
        transactionError = transaction.error;
      }
    };

    transaction.onabort = (): void => {
      if (txState !== 'active') {
        return;
      }
      txState = 'aborted';
      const rootCause = transactionError ?? transaction.error;
      reject(
        toStorageError(
          rootCause ?? new Error('IndexedDB transaction aborted'),
          'transaction',
          'TRANSACTION_ABORTED',
        ),
      );
    };
  });

  // Prevent unhandled rejection if executor throws before awaiting completionPromise.
  completionPromise.catch(() => undefined);

  const context = createTransactionContext(
    transaction,
    mode,
    storeNames,
    getTxState,
  );

  let result: T;
  try {
    result = await executor(context);
    executorFinished = true;
  } catch (error) {
    executorFinished = true;
    if (transactionError === null) {
      transactionError = error;
    }

    if (getTxState() === 'active') {
      try {
        transaction.abort();
      } catch {
        // Transaction may have already auto-aborted or finished.
      }
    }

    await completionPromise.catch(() => undefined);

    if (completedBeforeExecutorFinished || getTxState() === 'completed') {
      throw new StorageError(
        'TRANSACTION_ABORTED',
        'transaction',
        'IndexedDB transaction auto-committed before the transaction callback finished; earlier writes could not be rolled back.',
        {
          cause: error,
          causeName:
            typeof error === 'object' &&
            error !== null &&
            'name' in error &&
            typeof (error as {name?: unknown}).name === 'string'
              ? (error as {name: string}).name
              : undefined,
        },
      );
    }

    throw toStorageError(error, 'transaction', 'TRANSACTION_ABORTED');
  }

  if (completedBeforeExecutorFinished || getTxState() === 'completed') {
    throw new StorageError(
      'TRANSACTION_ABORTED',
      'transaction',
      'IndexedDB transaction auto-committed before the transaction callback finished; any writes queued prior to the delay were already committed and cannot be rolled back.',
    );
  }

  await completionPromise;
  return result;
}

/**
 * Infrastructure IUnitOfWork adapter backed by native IndexedDB transactions.
 *
 * Concurrency & Nesting:
 * - All top-level `execute()` and `executeWithContext()` calls serialize through
 *   an internal FIFO queue so concurrent independent callers never overlap or
 *   share uncommitted transactions.
 * - Explicit nested execution is permitted ONLY via `executeWithContext(..., parentContext)`
 *   where `parentContext` is explicitly passed, currently active, and scope/mode-compatible.
 *
 * Native IndexedDB Lifetime Limitation:
 * Callbacks inside `execute()` / `executeWithContext()` MUST NOT await unrelated
 * asynchronous work (timers, network requests, crypto operations, etc.) while
 * the transaction is active.
 */
export class IndexedDbUnitOfWork implements IUnitOfWork {
  private readonly client: IndexedDbClient;
  private readonly ownedActiveContexts = new WeakSet<IndexedDbTransactionContext>();
  private queue: Promise<void> = Promise.resolve();

  public constructor(client: IndexedDbClient) {
    this.client = client;
  }

  public execute<T>(
    scopes: readonly StorageScope[],
    mode: TransactionMode,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (scopes.length === 0) {
      return Promise.reject(
        new StorageError(
          'TRANSACTION_ABORTED',
          'unitOfWork',
          'At least one object store scope is required.',
        ),
      );
    }
    return this.executeWithContext(scopes, mode, () => operation());
  }

  public async executeWithContext<T>(
    scopes: readonly StorageScope[],
    mode: TransactionMode,
    executor: (context: IndexedDbTransactionContext) => Promise<T> | T,
    parentContext?: IndexedDbTransactionContext,
  ): Promise<T> {
    if (scopes.length === 0) {
      throw new StorageError(
        'TRANSACTION_ABORTED',
        'unitOfWork',
        'At least one object store scope is required.',
      );
    }

    if (parentContext !== undefined) {
      if (
        !this.ownedActiveContexts.has(parentContext) ||
        !parentContext.isActive()
      ) {
        throw new StorageError(
          'TRANSACTION_ABORTED',
          'unitOfWork',
          'Parent transaction context is inactive or does not belong to this UnitOfWork.',
        );
      }

      const canReuse =
        (parentContext.mode === 'readwrite' || mode === 'readonly') &&
        scopes.every((scope) => parentContext.storeNames.includes(scope));

      if (!canReuse) {
        throw new StorageError(
          'TRANSACTION_ABORTED',
          'unitOfWork',
          'Nested IndexedDB unit-of-work requires compatible mode and scopes.',
        );
      }

      return executor(parentContext);
    }

    const previousTurn = this.queue;
    let releaseTurn!: () => void;
    this.queue = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });

    await previousTurn;

    try {
      return await runIndexedDbTransaction(
        this.client,
        scopes,
        mode,
        async (context) => {
          this.ownedActiveContexts.add(context);
          return executor(context);
        },
      );
    } finally {
      releaseTurn();
    }
  }
}
