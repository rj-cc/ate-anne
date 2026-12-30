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
        setLockMsg(auth.errorMessage || "Verification cancelled.");
        return;
      }
      const updated = await setLockEnabled(next);
      setLockStatus(updated);
      setLockMsg(updated.enabled ? "Fingerprint lock turned on." : "Fingerprint lock turned off.");
    } catch (e) {
      setLockMsg(typeof e === "string" ? e : "Could not change fingerprint lock.");
    } finally {
      setLockBusy(false);
    }
  };
  const checkReleases = async () => {
    setReleaseNote("");
    try {
      const res = await invokeCommand<{ opened: boolean; url: string }>("open_releases_page");
      if (!res.opened) {
        setReleaseNote("Could not open a browser. Visit " + RELEASES_URL + " in your browser.");
      }
    } catch {
      setReleaseNote("Could not open a browser. Visit " + RELEASES_URL + " in your browser.");
    }
  };

  return (
    <div className="screen-pad" style={{ paddingBottom: 96 }}>
      <SectionLabel>Operations</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenProducts}>
          <span>
            Products &amp; inventory
            <div className="muted">Add, edit, starting stock, adjustments</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenStockIn}>
          <span>
            Stock in (buy inventory)
            <div className="muted">Multi-product buy with shipping split</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenCashBank}>
          <span>
            Cash and Bank
            <div className="muted">Balances, transfers, adjust balance, history</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenExpenses}>
          <span>
            Business expenses
            <div className="muted">Supplies, packaging, shipping, transfer fees</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenOwnerMoney}>
          <span>
            Owner withdrawals &amp; contributions
            <div className="muted">Personal draws kept apart from profit</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
      </div>

      <SectionLabel>Business &amp; app</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenBusinesses}>
          <span>
            Business management
            <div className="muted">Add, edit, archive, switch ({businessName})</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenSettings}>
          <span>
            Business Settings
            <div className="muted">Theme, currency, receipt footer, about</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenBackup}>
          <span>
            Backup and integrity
            <div className="muted">Save database copy, restore, integrity check</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
      </div>

      {lockStatus && (lockStatus.available || lockStatus.enabled) ? (
        <>
          <SectionLabel>Privacy</SectionLabel>
          <div className="card" style={{ padding: 14 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Fingerprint lock</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  Ask for your fingerprint (or phone screen lock) when opening Ate Anne or after 1 minute in the background.
                </div>
              </div>
              <button
                type="button"
                className={lockStatus.enabled ? "chip active" : "chip"}
                disabled={lockBusy}
                onClick={() => void toggleLock()}
              >
                {lockBusy ? "..." : lockStatus.enabled ? "On" : "Off"}
              </button>
            </div>
            <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>
              Locks the app screen and hides the app switcher preview on this phone. It does not encrypt your database file.
            </div>
            {lockMsg ? <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{lockMsg}</div> : null}
          </div>
        </>
      ) : null}

      <div style={{ display: "flex", alignItems: "center", gap: 14, margin: "22px 4px 0" }}>
        <img
          src={mascotMain}
          alt="Ate Anne holding a price tag"
          style={{ width: 64, height: "auto", flex: "0 0 auto" }}
        />
        <div style={{ flex: 1 }}>
          <BrandLogo height={34} />
          <div className="muted">Version 1.2.0 · Offline sales and inventory</div>
          <button type="button" className="chip" style={{ marginTop: 8 }} onClick={() => void checkReleases()}>
            Check for new releases
          </button>
          <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
            Install the new APK over this app to keep your data. Don&apos;t uninstall first.
          </div>
          {releaseNote ? (
            <div className="muted" style={{ marginTop: 6, fontSize: 12, overflowWrap: "anywhere" }}>{releaseNote}</div>
          ) : null}
          <div className="muted">Your records stay on this phone.</div>
        </div>
      </div>
    </div>
  );
}
