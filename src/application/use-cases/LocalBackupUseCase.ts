import type {
  BackupExportOptions,
  BackupExportResult,
  BackupImportPreview,
  BackupImportResult,
  LocalMigrationReadinessReport,
} from '../dto/BackupDto';
import type {ILocalBackupService} from '../services/ILocalBackupService';

export interface LocalBackupUseCaseDependencies {
  readonly localBackupService: ILocalBackupService;
}

/**
 * Application orchestrator for local versioned JSON backup/restore and
 * local guest-to-account migration readiness checks.
 *
 * Requires explicit confirmation flow in callers by exposing separate
 * `previewImport(rawJson)` and `importBackup(rawJson)` steps.
 */
export class LocalBackupUseCase {
  private readonly localBackupService: ILocalBackupService;
  private inFlightImport: Promise<BackupImportResult> | null = null;

  public constructor(deps: LocalBackupUseCaseDependencies) {
    this.localBackupService = deps.localBackupService;
  }

  public exportBackup(options?: BackupExportOptions): Promise<BackupExportResult> {
    return this.localBackupService.exportBackup(options);
  }

  public previewImport(rawJson: string): Promise<BackupImportPreview> {
    return this.localBackupService.previewImport(rawJson);
  }

  public importBackup(
    rawJson: string,
    options: {readonly confirmed: boolean},
  ): Promise<BackupImportResult> {
    if (!options.confirmed) {
      return Promise.reject(
        new Error('Backup import requires explicit user confirmation.'),
      );
    }

    if (this.inFlightImport !== null) {
      return Promise.reject(
        new Error('Another backup import operation is already in progress.'),
      );
    }

    const pending = this.localBackupService.importBackup(rawJson);
    this.inFlightImport = pending;
    return pending.finally(() => {
      if (this.inFlightImport === pending) {
        this.inFlightImport = null;
      }
    });
  }

  public inspectGuestMigrationReadiness(
    workspaceId: string,
  ): Promise<LocalMigrationReadinessReport> {
    if (workspaceId.trim().length === 0) {
      return Promise.reject(
        new Error('workspaceId must be non-empty for migration readiness check.'),
      );
    }
    return this.localBackupService.inspectGuestMigrationReadiness(workspaceId);
  }
}
