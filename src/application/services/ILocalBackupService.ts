import type {
  BackupExportOptions,
  BackupExportResult,
  BackupImportPreview,
  BackupImportResult,
  LocalMigrationReadinessReport,
} from '../dto/BackupDto';

/**
 * Application-owned port for local-first versioned JSON backup export,
 * non-destructive import preview, atomic import, and guest migration readiness
 * inspection.
 */
export interface ILocalBackupService {
  exportBackup(options?: BackupExportOptions): Promise<BackupExportResult>;
  previewImport(rawJson: string): Promise<BackupImportPreview>;
  importBackup(rawJson: string): Promise<BackupImportResult>;
  inspectGuestMigrationReadiness(
    workspaceId: string,
  ): Promise<LocalMigrationReadinessReport>;
}
