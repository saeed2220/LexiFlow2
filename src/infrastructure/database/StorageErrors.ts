import type {StorageErrorCode} from '../../domain';

/**
 * Typed infrastructure storage error mapping DOMException and IndexedDB errors
 * into stable application-facing StorageErrorCode values.
 */
export class StorageError extends Error {
  public readonly code: StorageErrorCode;
  public readonly operation: string;
  public readonly causeName?: string;

  public constructor(
    code: StorageErrorCode,
    operation: string,
    message: string,
    options?: {
      readonly cause?: unknown;
      readonly causeName?: string;
    },
  ) {
    super(message, options?.cause !== undefined ? {cause: options.cause} : undefined);
    this.name = 'StorageError';
    this.code = code;
    this.operation = operation;
    this.causeName = options?.causeName;
    Object.setPrototypeOf(this, StorageError.prototype);
  }
}

function extractErrorName(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    typeof (error as {name?: unknown}).name === 'string'
  ) {
    return (error as {name: string}).name;
  }
  return undefined;
}

function extractErrorMessage(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof (error as {message?: unknown}).message === 'string' &&
    (error as {message: string}).message.trim().length > 0
  ) {
    return (error as {message: string}).message;
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error;
  }
  return 'Unexpected local storage failure';
}

export function mapDomExceptionToStorageErrorCode(
  error: unknown,
  fallbackCode: StorageErrorCode = 'TRANSACTION_ABORTED',
): StorageErrorCode {
  if (error instanceof StorageError) {
    return error.code;
  }

  const name = extractErrorName(error);
  switch (name) {
    case 'QuotaExceededError':
    case 'NS_ERROR_DOM_QUOTA_REACHED':
      return 'QUOTA_EXCEEDED';
    case 'ConstraintError':
      return 'CONSTRAINT_VIOLATION';
    case 'VersionError':
      return 'UPGRADE_BLOCKED';
    case 'DataError':
    case 'DataCloneError':
      return 'CORRUPT_RECORD';
    case 'SecurityError':
      return 'STORAGE_UNAVAILABLE';
    case 'InvalidStateError':
      return fallbackCode === 'STORAGE_UNAVAILABLE'
        ? 'STORAGE_UNAVAILABLE'
        : 'TRANSACTION_ABORTED';
    case 'AbortError':
    case 'TransactionInactiveError':
    case 'ReadOnlyError':
    case 'NotFoundError':
      return 'TRANSACTION_ABORTED';
    default:
      return fallbackCode;
  }
}

export function toStorageError(
  error: unknown,
  operation: string,
  fallbackCode: StorageErrorCode = 'TRANSACTION_ABORTED',
): StorageError {
  if (error instanceof StorageError) {
    return error;
  }

  const code = mapDomExceptionToStorageErrorCode(error, fallbackCode);
  const causeName = extractErrorName(error);
  const rawMessage = extractErrorMessage(error);

  return new StorageError(
    code,
    operation,
    `[${code}] IndexedDB ${operation} failed: ${rawMessage}`,
    {
      cause: error,
      causeName,
    },
  );
}
