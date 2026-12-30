import { LanguageSwitch, useI18n } from "../../i18n";
import { useEffect, useState } from "react";
import mascotMain from "../../assets/mascot-main.png";
import { BrandLogo } from "../../components/BrandLogo";
import { SectionLabel } from "../../components/Ui";
import { invokeCommand } from "../../ipc/client";
import { authenticateBiometric, authenticateDeviceCredential, getLockStatus, setLockEnabled, type AppLockStatus } from "../../ipc/lock";

const RELEASES_URL = "https://github.com/rj-cc/ate-anne/releases";

export function MoreScreen({
  businessName,
  onOpenProducts,
  onOpenStockIn,
  onOpenCashBank,
  onOpenExpenses,
  onOpenOwnerMoney,
  onOpenBusinesses,
  onOpenSettings,
  onOpenBackup,
}: {
  businessName: string;
  onOpenProducts: () => void;
  onOpenStockIn: () => void;
  onOpenCashBank: () => void;
  onOpenExpenses: () => void;
  onOpenOwnerMoney: () => void;
  onOpenBusinesses: () => void;
  onOpenSettings: () => void;
  onOpenBackup: () => void;
}) {
  const [releaseNote, setReleaseNote] = useState("");
  const { t } = useI18n();
  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockMsg, setLockMsg] = useState("");

  useEffect(() => {
    const refresh = () => { void getLockStatus().then(setLockStatus).catch(() => {}); };
    refresh();
    (window as unknown as { __ateAnneOnForeground?: () => void }).__ateAnneOnForeground = refresh;
    return () => {
      (window as unknown as { __ateAnneOnForeground?: () => void }).__ateAnneOnForeground = undefined;
    };
  }, []);

  const toggleLock = async () => {
    if (!lockStatus || lockBusy) return;
    setLockBusy(true);
    setLockMsg("");
    try {
      const next = !lockStatus.enabled;
      let auth = await authenticateBiometric();
      if (!auth.authenticated && lockStatus.hasDeviceCredential) {
        auth = await authenticateDeviceCredential();
      }
      if (!auth.authenticated) {
        setLockMsg(auth.errorMessage || t("Verification cancelled."));
        return;
      }
      const updated = await setLockEnabled(next);
      setLockStatus(updated);
      setLockMsg(updated.enabled ? t("Fingerprint lock turned on.") : t("Fingerprint lock turned off."));
    } catch (e) {
      setLockMsg(typeof e === "string" ? e : t("Could not change fingerprint lock."));
    } finally {
      setLockBusy(false);
    }
  };
  const checkReleases = async () => {
    setReleaseNote("");
    try {
      const res = await invokeCommand<{ opened: boolean; url: string }>("open_releases_page");
      if (!res.opened) {
        setReleaseNote(t("Could not open a browser. Visit {0} in your browser.", { "0": RELEASES_URL }));
      }
    } catch {
      setReleaseNote(t("Could not open a browser. Visit {0} in your browser.", { "0": RELEASES_URL }));
    }
  };

  return (
    <div className="screen-pad" style={{ paddingBottom: 96 }}>
      <div className="card" style={{ padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <span style={{ fontWeight: 600 }}>{t("Language")}</span>
        <LanguageSwitch compact />
      </div>
      <SectionLabel>{t("Operations")}</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenProducts}>
          <span>
            {t("Products & inventory")}
            <div className="muted">{t("Add, edit, starting stock, adjustments")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenStockIn}>
          <span>
            {t("Stock in (buy inventory)")}
            <div className="muted">{t("Multi-product buy with shipping split")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenCashBank}>
          <span>
            {t("Cash and Bank")}
            <div className="muted">{t("Balances, transfers, adjust balance, history")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenExpenses}>
          <span>
            {t("Business expenses")}
            <div className="muted">{t("Supplies, packaging, shipping, transfer fees")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenOwnerMoney}>
          <span>
            {t("Owner withdrawals & contributions")}
            <div className="muted">{t("Personal draws kept apart from profit")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
      </div>

      <SectionLabel>{t("Business & app")}</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenBusinesses}>
          <span>
            {t("Business management")}
            <div className="muted">{t("Add, edit, archive, switch")} ({businessName})</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenSettings}>
          <span>
            {t("Business Settings")}
            <div className="muted">{t("Theme, currency, receipt footer, about")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenBackup}>
          <span>
            {t("Backup and integrity")}
            <div className="muted">{t("Save database copy, restore, integrity check")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
      </div>

      {lockStatus && (lockStatus.available || lockStatus.enabled) ? (
        <>
          <SectionLabel>{t("Privacy")}</SectionLabel>
          <div className="card" style={{ padding: 14 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{t("Fingerprint lock")}</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  
                  {t("Ask for your fingerprint (or phone screen lock) when opening Ate Anne or after 1 minute in the background.")}
                </div>
              </div>
              <button
                type="button"
                className={lockStatus.enabled ? "chip active" : "chip"}
                disabled={lockBusy}
                onClick={() => void toggleLock()}
              >
                {lockBusy ? "..." : lockStatus.enabled ? t("On") : t("Off")}
              </button>
            </div>
            <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>
              
              {t("Locks the app screen and hides the app switcher preview on this phone. It does not encrypt your database file.")}
            </div>
            {lockMsg ? <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{lockMsg}</div> : null}
          </div>
        </>
      ) : null}

      <div style={{ display: "flex", alignItems: "center", gap: 14, margin: "22px 4px 0" }}>
        <img
          src={mascotMain}
          alt={t("Ate Anne holding a price tag")}
          style={{ width: 64, height: "auto", flex: "0 0 auto" }}
        />
        <div style={{ flex: 1 }}>
          <BrandLogo height={34} />
          <div className="muted">{t("Version 1.3.0 ·")} {t("Offline sales and inventory")}</div>
          <button type="button" className="chip" style={{ marginTop: 8 }} onClick={() => void checkReleases()}>
            {t("Check for new releases")}
          </button>
          <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
            {t("Install the new APK over this app to keep your data. Don't uninstall first.")}
          </div>
          {releaseNote ? (
            <div className="muted" style={{ marginTop: 6, fontSize: 12, overflowWrap: "anywhere" }}>{releaseNote}</div>
          ) : null}
          <div className="muted">{t("Your records stay on this phone.")}</div>
        </div>
      </div>
    </div>
  );
}
