import mascotMain from "../../assets/mascot-main.png";
import { BrandLogo } from "../../components/BrandLogo";
import { SectionLabel } from "../../components/Ui";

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
  return (
    <div className="screen-pad">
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

      <div style={{ display: "flex", alignItems: "center", gap: 14, margin: "22px 4px 0" }}>
        <img
          src={mascotMain}
          alt="Ate Anne holding a price tag"
          style={{ width: 64, height: "auto", flex: "0 0 auto" }}
        />
        <div style={{ flex: 1 }}>
          <BrandLogo height={34} />
          <div className="muted">Version 1.0.0 · Offline sales and inventory</div>
          <div className="muted">Your records stay on this phone.</div>
        </div>
      </div>
    </div>
  );
}
