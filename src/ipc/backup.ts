import { invokeCommand } from "./client";

export interface BackupEntry {
  id: number | null;
  createdAt: string;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  existsOnDisk: boolean;
  destination: string;
}

export interface BackupStatus {
  lastBackupAt: string | null;
  daysSinceLastBackup: number | null;
  reminderDue: boolean;
  backups: BackupEntry[];
}

export interface SaveBackupResult {
  cancelled: boolean;
  entry: BackupEntry | null;
  displayName: string | null;
  verified: boolean;
  savedExternally: boolean;
}

export interface PickedBackupResult {
  cancelled: boolean;
  stagedPath: string | null;
  displayName: string | null;
  sizeBytes: number | null;
  businessesCount: number | null;
  contentVerified: boolean;
}

export interface IntegrityReport {
  ok: boolean;
  sqliteIntegrity: string;
  foreignKeyErrors: number;
  accountMismatches: string[];
  productMismatches: string[];
  negativeStockProducts: string[];
  summary: string;
}

export interface RestoreResult {
  restoredFrom: string;
  safetyBackupPath: string;
  businessesCount: number;
}

export interface ShareResult {
  shared: boolean;
  fallback: string | null;
}

export function createBackup(): Promise<BackupEntry> {
  return invokeCommand<BackupEntry>("create_backup");
}

export function saveBackupViaSaf(): Promise<SaveBackupResult> {
  return invokeCommand<SaveBackupResult>("save_backup_via_saf");
}

export function pickBackupFile(): Promise<PickedBackupResult> {
  return invokeCommand<PickedBackupResult>("pick_backup_file");
}

export function cancelStagedBackup(stagedPath: string): Promise<void> {
  return invokeCommand<void>("cancel_staged_backup", { stagedPath });
}

export function listBackups(): Promise<BackupEntry[]> {
  return invokeCommand<BackupEntry[]>("list_backups");
}

export function getBackupStatus(): Promise<BackupStatus> {
  return invokeCommand<BackupStatus>("get_backup_status");
}

export function runIntegrityCheck(): Promise<IntegrityReport> {
  return invokeCommand<IntegrityReport>("run_integrity_check");
}

export function restoreBackup(sourcePath: string): Promise<RestoreResult> {
  return invokeCommand<RestoreResult>("restore_backup", { sourcePath });
}

export function shareBackupFile(filePath: string): Promise<ShareResult> {
  return invokeCommand<ShareResult>("share_backup_file", { filePath });
}
