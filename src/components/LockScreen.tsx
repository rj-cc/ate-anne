import { useEffect, useState } from "react";
import { authenticateBiometric, authenticateDeviceCredential } from "../ipc/lock";
import { BrandLogo } from "./BrandLogo";
import { ErrorBanner, Note } from "./Ui";
import { useI18n } from "../i18n";

export function LockScreen({
  available,
  hasDeviceCredential,
  onUnlocked,
}: {
  available: boolean;
  hasDeviceCredential: boolean;
  onUnlocked: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function tryBiometric() {
    if (busy || !available) return;
    setBusy(true);
    setError("");
    try {
      const res = await authenticateBiometric();
      if (res.authenticated) {
        onUnlocked();
      } else if (res.errorMessage) {
        setError(res.errorMessage);
      }
    } catch (e) {
      setError(typeof e === "string" ? e : t("Could not verify fingerprint."));
    } finally {
      setBusy(false);
    }
  }

  async function tryDeviceCredential() {
    if (busy || !hasDeviceCredential) return;
    setBusy(true);
    setError("");
    try {
      const res = await authenticateDeviceCredential();
      if (res.authenticated) {
        onUnlocked();
      } else if (res.errorMessage) {
        setError(res.errorMessage);
      }
    } catch (e) {
      setError(typeof e === "string" ? e : t("Could not verify phone screen lock."));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (available) {
      void tryBiometric();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        gap: 16,
        background: "var(--bg-base)",
        color: "var(--text-primary)",
      }}
    >
      <BrandLogo height={64} />
      <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{t("Ate Anne is locked")}</h1>
      <p className="muted" style={{ textAlign: "center", maxWidth: 300, margin: 0 }}>
        {available
          ? t("Verify your fingerprint or phone screen lock to view your business records.")
          : hasDeviceCredential
          ? t("No fingerprint is enrolled on this phone right now. Use your phone screen lock to unlock Ate Anne.")
          : t("Both fingerprints and phone screen lock were removed from this phone.")}
      </p>
      <div style={{ width: "100%", maxWidth: 300, display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
        <ErrorBanner message={error} />
        {available ? (
          <button
            type="button"
            className="big-btn primary"
            disabled={busy}
            onClick={tryBiometric}
          >
            {busy ? t("Checking...") : t("Unlock with fingerprint")}
          </button>
        ) : null}
        {hasDeviceCredential ? (
          <button
            type="button"
            className={available ? "big-btn" : "big-btn primary"}
            disabled={busy}
            onClick={tryDeviceCredential}
          >
            {busy && !available ? t("Checking...") : t("Use phone screen lock")}
          </button>
        ) : null}
        {!available && !hasDeviceCredential ? (
          <Note>
            
            {t("Your business records remain safely in Android app storage, but Ate Anne cannot verify your identity without a fingerprint or phone screen lock. Set up a screen lock in Android Settings, or reinstall Ate Anne and restore a saved backup.")}
          </Note>
        ) : null}
      </div>
    </div>
  );
}
