import {ZodError} from 'zod';
import {
  VocabularyCaptureError,
  type AuthSessionState,
  type Fsrs6ReplayDiagnostic,
  type IAuthRepository,
  type StorageErrorCode,
  type VocabularyCaptureErrorCode,
  type Workspace,
} from '../../domain';

export type LearningWorkflowErrorCode =
  | 'INVALID_INPUT'
  | 'SESSION_REQUIRED'
  | 'WORKSPACE_ACCESS_DENIED'
  | 'NOT_FOUND'
  | 'DUPLICATE_VOCABULARY_SENSE'
  | 'DUPLICATE_ACTIVE_FLASHCARD'
  | 'CROSS_WORKSPACE_REFERENCE'
  | 'ARCHIVED_TARGET_NOT_ALLOWED'
  | 'CONCURRENT_REVIEW_CONFLICT'
  | 'SCHEDULING_REPAIR_REQUIRED'
  | 'EPOCH_OVERFLOW'
  | 'STORAGE_ERROR';

export class LearningWorkflowError extends Error {
  public readonly code: LearningWorkflowErrorCode;
  public readonly messageFa: string;
  public readonly storageCode: StorageErrorCode | null;
  public readonly repairDiagnostic: Fsrs6ReplayDiagnostic | null;

  public constructor(
    code: LearningWorkflowErrorCode,
    message: string,
    messageFa: string,
    storageCode: StorageErrorCode | null = null,
    repairDiagnostic: Fsrs6ReplayDiagnostic | null = null,
  ) {
    super(message);
    this.name = 'LearningWorkflowError';
    this.code = code;
    this.messageFa = messageFa;
    this.storageCode = storageCode;
    this.repairDiagnostic = repairDiagnostic;
    Object.setPrototypeOf(this, LearningWorkflowError.prototype);
  }
}

const STORAGE_CODES: ReadonlySet<StorageErrorCode> = new Set([
  'STORAGE_UNAVAILABLE',
  'QUOTA_EXCEEDED',
  'TRANSACTION_ABORTED',
  'CONSTRAINT_VIOLATION',
  'UPGRADE_BLOCKED',
  'CORRUPT_RECORD',
]);

function mapStorageCodeToMessageFa(code: StorageErrorCode): string {
  switch (code) {
    case 'STORAGE_UNAVAILABLE':
      return 'حافظه محلی مرورگر (IndexedDB) در دسترس نیست.';
    case 'QUOTA_EXCEEDED':
      return 'فضای ذخیره‌سازی محلی مرورگر پر شده است.';
    case 'UPGRADE_BLOCKED':
      return 'دسترسی به پایگاه‌داده محلی به دلیل اتصال باز در تب دیگر مسدود است.';
    case 'CORRUPT_RECORD':
      return 'رکورد ذخیره‌شده در حافظه محلی ناسازگار است و برای حفاظت از داده‌ها تغییر داده نشد.';
    case 'CONSTRAINT_VIOLATION':
      return 'عملیات به دلیل نقض قوانین یکپارچگی داده‌ها انجام نشد.';
    case 'TRANSACTION_ABORTED':
      return 'تراکنش ذخیره‌سازی محلی متوقف شد و تغییرات لغو گردید.';
  }
}

function mapVocabularyCaptureCode(
  code: VocabularyCaptureErrorCode,
): LearningWorkflowErrorCode {
  switch (code) {
    case 'NOT_FOUND':
      return 'NOT_FOUND';
    case 'CROSS_WORKSPACE_REFERENCE':
      return 'CROSS_WORKSPACE_REFERENCE';
    case 'ARCHIVED_TARGET_NOT_ALLOWED':
      return 'ARCHIVED_TARGET_NOT_ALLOWED';
    case 'DUPLICATE_VOCABULARY_SENSE':
      return 'DUPLICATE_VOCABULARY_SENSE';
    case 'SPAN_MISMATCH':
    case 'INVALID_INPUT':
      return 'INVALID_INPUT';
  }
}

export function wrapLearningError(error: unknown): LearningWorkflowError {
  if (error instanceof LearningWorkflowError) {
    return error;
  }

  if (error instanceof VocabularyCaptureError) {
    return new LearningWorkflowError(
      mapVocabularyCaptureCode(error.code),
      error.message,
      error.userMessageFa,
    );
  }

  if (error instanceof ZodError) {
    const firstIssue = error.issues[0];
    return new LearningWorkflowError(
      'INVALID_INPUT',
      firstIssue?.message ?? 'Invalid learning workflow input.',
      'لطفاً مقادیر ورودی را به‌درستی و کامل وارد کنید.',
    );
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as {name?: unknown}).name === 'Fsrs6ValidationError' &&
    error instanceof Error
  ) {
    return new LearningWorkflowError(
      'INVALID_INPUT',
      error.message,
      'زمان یا مقادیر زمان‌بندی مرور معتبر نیست.',
    );
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as {code?: unknown}).code === 'string' &&
    STORAGE_CODES.has((error as {code: StorageErrorCode}).code)
  ) {
    const storageCode = (error as {code: StorageErrorCode}).code;
    const message =
      error instanceof Error ? error.message : `Storage error: ${storageCode}`;
    return new LearningWorkflowError(
      'STORAGE_ERROR',
      message,
      mapStorageCodeToMessageFa(storageCode),
      storageCode,
    );
  }

  return new LearningWorkflowError(
    'STORAGE_ERROR',
    error instanceof Error ? error.message : 'Unexpected storage error.',
    'خطای غیرمنتظره‌ای هنگام کار با داده‌های محلی رخ داد.',
  );
}

export function getLearningErrorMessageFa(error: unknown): string {
  return wrapLearningError(error).messageFa;
}

export async function assertActiveAuthorizedWorkspace(
  authRepository: IAuthRepository,
  workspaceId: string,
): Promise<{readonly session: AuthSessionState; readonly workspace: Workspace}> {
  const trimmedId = workspaceId.trim();
  if (trimmedId.length === 0) {
    throw new LearningWorkflowError(
      'INVALID_INPUT',
      'workspaceId must be non-empty.',
      'شناسه فضای کار معتبر نیست.',
    );
  }

  const session = await authRepository.restoreLocalSession();
  if (
    session.mode === 'unauthenticated' ||
    session.profile === null ||
    session.workspace === null
  ) {
    throw new LearningWorkflowError(
      'SESSION_REQUIRED',
      'An active local workspace session is required.',
      'برای مشاهده یا ثبت داده‌های یادگیری ابتدا وارد حالت مهمان یا فضای کار شوید.',
    );
  }

  const isGuestOwnerValid =
    session.profile.mode === 'guest' &&
    session.workspace.ownershipMode === 'guest-local' &&
    session.workspace.ownerUserId === null;

  const isAccountOwnerValid =
    session.profile.mode === 'authenticated' &&
    session.workspace.ownershipMode === 'account-cloud' &&
    session.workspace.ownerUserId === session.profile.id;

  if (
    session.workspace.id !== trimmedId ||
    session.profile.activeWorkspaceId !== trimmedId ||
    (!isGuestOwnerValid && !isAccountOwnerValid)
  ) {
    throw new LearningWorkflowError(
      'WORKSPACE_ACCESS_DENIED',
      `Access denied for workspace "${trimmedId}".`,
      'دسترسی به این فضای کار مجاز نیست.',
    );
  }

  return {session, workspace: session.workspace};
}
