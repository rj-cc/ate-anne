import { useCallback, useEffect, useState } from "react";
import mascotBackup from "../../assets/mascot-backup.png";
import { ErrorBanner, ModalSheet, Note, SectionLabel, useSubmitLock } from "../../components/Ui";
import {
  cancelStagedBackup,
  getBackupStatus,
  pickBackupFile,
  restoreBackup,
  runIntegrityCheck,
  saveBackupViaSaf,
  shareBackupFile,
  type BackupStatus,
  type IntegrityReport,
} from "../../ipc/backup";
import { extractErrorMessage } from "../../ipc/business";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface PendingRestore {
  sourcePath: string;
  displayName: string;
  businessesCount?: number | null;
  isStaged: boolean;
}

export function BackupScreen({
  onRestored,
  onOpenReports,
}: {
  onRestored: () => void;
  onOpenReports: () => void;
}) {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await getBackupStatus();
      setStatus(next);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveBackup = async () => {
    await runLocked(async () => {
      setError("");
      setNotice("");
      try {
        const res = await saveBackupViaSaf();
        if (res.cancelled) {
          setNotice("Backup cancelled. A local copy was still prepared inside the app.");
          await load();
          return;
        }
        const name = res.displayName || res.entry?.fileName || "backup file";
        const sizeLabel = res.entry ? ` (${formatBytes(res.entry.sizeBytes)})` : "";
        if (res.savedExternally && res.verified) {
          setNotice(`Saved ${name}${sizeLabel} and verified that the copy matches.`);
        } else {
          setNotice(`Saved ${name}${sizeLabel} on this device.`);
        }
        await load();
      } catch (err) {
        setError(extractErrorMessage(err));
      }
    });
  };

  const handlePickRestoreFile = async () => {
    await runLocked(async () => {
      setError("");
      setNotice("");
      try {
        const picked = await pickBackupFile();
        if (picked.cancelled || !picked.stagedPath) {
          setNotice("Restore cancelled.");
          return;
        }
        setPendingRestore({
          sourcePath: picked.stagedPath,
          displayName: picked.displayName || "Selected backup file",
          businessesCount: picked.businessesCount,
          isStaged: true,
        });
      } catch (err) {
        setError(extractErrorMessage(err));
      }
    });
  };

  const handleCloseRestoreModal = async () => {
    const current = pendingRestore;
    setPendingRestore(null);
    if (current?.isStaged) {
      try {
        await cancelStagedBackup(current.sourcePath);
      } catch {
        // Ignore temp cleanup errors
      }
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    await runLocked(async () => {
      setError("");
      setNotice("");
      try {
        const res = await restoreBackup(pendingRestore.sourcePath);
        setPendingRestore(null);
        setNotice(
          `Restored ${res.businessesCount} business(es). An automatic safety copy of your previous data was saved first.`,
        );
        await load();
        onRestored();
      } catch (err) {
        setError(extractErrorMessage(err));
        setPendingRestore(null);
      }
    });
  };

  const handleShareBackup = async (filePath: string, fileName: string) => {
    await runLocked(async () => {
      setError("");
      setNotice("");
      try {
        const res = await shareBackupFile(filePath);
        if (res.shared) {
          setNotice(`Opened share sheet for ${fileName}.`);
        } else {
          setNotice(`Backup file is saved at: ${res.fallback ?? filePath}`);
        }
      } catch (err) {
        setError(extractErrorMessage(err));
      }
    });
  };

  const handleIntegrityCheck = async () => {
    await runLocked(async () => {
      setError("");
      try {
        const report = await runIntegrityCheck();
        setIntegrity(report);
      } catch (err) {
        setError(extractErrorMessage(err));
      }
    });
  };

  const backups = status?.backups ?? [];

  return (
    <div className="screen-pad stack-12">
      <ErrorBanner message={error} />
      {notice ? <Note>{notice}</Note> : null}

      <div
        className="card"
        style={{
          padding: 16,
          display: "flex",
          alignItems: "center",
          gap: 14,
        }}
      >
        <img
          src={mascotBackup}
          alt="Ate Anne keeping backups safe"
          style={{ width: 68, height: "auto", flex: "0 0 auto" }}
        />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Keep a copy of your books</div>
          <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
            Saves one backup file for all businesses on this phone, then checks that the saved
            copy matches. Keep a copy in Downloads, Google Drive, or another phone.
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 6, fontWeight: 600 }}>
            {status?.lastBackupAt
              ? `Last backup: ${status.lastBackupAt.slice(0, 10)}`
              : "No backup saved yet"}
          </div>
        </div>
      </div>

      {status?.reminderDue ? (
        <div
          className="card"
          style={{
            padding: 12,
            borderColor: "var(--brand-yellow)",
            background: "var(--bg-subtle)",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 14 }}>Time for a fresh backup</div>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            {status.lastBackupAt
              ? `Your last backup was ${status.daysSinceLastBackup ?? 7}+ days ago. Save a new copy so your recent sales are safe.`
              : "You have not saved a backup yet. Save a copy to Downloads or Google Drive."}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        className="big-btn primary"
        disabled={busy}
        onClick={() => void handleSaveBackup()}
      >
        {busy ? "Working..." : "Back up now"}
      </button>

      <button
        type="button"
        className="big-btn"
        disabled={busy}
        onClick={() => void handlePickRestoreFile()}
      >
        Restore from backup file
      </button>

      <div className="row-actions">
        <button
          type="button"
          className="big-btn"
          disabled={busy}
          onClick={() => void handleIntegrityCheck()}
        >
          Check my records
        </button>
        <button type="button" className="big-btn" onClick={onOpenReports}>
          Export CSV
        </button>
      </div>

      {integrity ? (
        <div
          className="card"
          style={{
            padding: 14,
            borderColor: integrity.ok ? "#16A34A" : "var(--danger)",
            display: "grid",
            gap: 6,
          }}
        >
          <div
            style={{
              fontWeight: 700,
              color: integrity.ok ? "var(--ok-fg)" : "var(--danger)",
            }}
          >
            {integrity.ok ? "All records look healthy" : "Record issues found"}
          </div>
          <div style={{ fontSize: 13 }}>{integrity.summary}</div>
          <div className="muted" style={{ fontSize: 12 }}>
            File check: {integrity.sqliteIntegrity} · Linked record errors:{" "}
            {integrity.foreignKeyErrors} · Balance mismatches:{" "}
            {integrity.accountMismatches.length} · Stock mismatches:{" "}
            {integrity.productMismatches.length}
          </div>
        </div>
      ) : null}

      <div>
        <SectionLabel>Recent backups</SectionLabel>
        <div className="card">
          {loading ? (
            <div style={{ padding: 14 }} className="muted">
              Loading backups...
            </div>
          ) : backups.length === 0 ? (
            <div style={{ padding: 16 }} className="muted">
              No backups saved yet. Tap &ldquo;Back up now&rdquo; above to save a copy.
            </div>
          ) : (
            backups.map((b) => (
              <div
                key={b.id ?? b.fileName}
                className="kv-row"
                style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}
              >
                <div style={{ flex: 1, minWidth: 160 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, wordBreak: "break-all" }}>
                    {b.fileName}
                  </div>
                  <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                    {b.createdAt.slice(0, 10)} · {formatBytes(b.sizeBytes)} ·{" "}
                    {b.destination === "external" ? "Saved & verified" : "On this device"}
                  </div>
                </div>
                {b.existsOnDisk ? (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="chip"
                      disabled={busy}
                      onClick={() => void handleShareBackup(b.filePath, b.fileName)}
                    >
                      Share
                    </button>
                    <button
                      type="button"
                      className="chip"
                      disabled={busy}
                      onClick={() =>
                        setPendingRestore({
                          sourcePath: b.filePath,
                          displayName: b.fileName,
                          isStaged: false,
                        })
                      }
                    >
                      Restore
                    </button>
                  </div>
                ) : (
                  <span className="muted" style={{ fontSize: 11 }}>
                    Saved outside app
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {pendingRestore ? (
        <ModalSheet
          title="Replace all data with this backup?"
          subtitle="Restoring replaces every business and record currently on this phone. Ate Anne saves an automatic safety copy first so nothing is lost if something goes wrong."
          onClose={() => void handleCloseRestoreModal()}
        >
          <div className="note-box" style={{ wordBreak: "break-all", fontSize: 13 }}>
            <strong>{pendingRestore.displayName}</strong>
            {pendingRestore.businessesCount !== undefined &&
            pendingRestore.businessesCount !== null ? (
              <div className="muted" style={{ marginTop: 4 }}>
                Verified backup · {pendingRestore.businessesCount} business(es)
              </div>
            ) : null}
          </div>
          <div className="row-actions" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="big-btn"
              disabled={busy}
              onClick={() => void handleCloseRestoreModal()}
            >
              Cancel
            </button>
            <button
              type="button"
              className="big-btn danger"
              disabled={busy}
              onClick={() => void handleConfirmRestore()}
            >
              {busy ? "Restoring..." : "Restore now"}
            </button>
          </div>
        </ModalSheet>
      ) : null}
    </div>
  );
}
