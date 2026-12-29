import { ErrorBanner, SectionLabel } from "../../components/Ui";
import type { BusinessDetail } from "../../ipc/business";

export function SettingsScreen({
  detail,
  theme,
  dateFormat,
  busy,
  error,
  onChangeTheme,
  onOpenBusinesses,
  onEditBusiness,
  onOpenBackup,
  onOpenReports,
}: {
  detail: BusinessDetail;
  theme: "system" | "light" | "dark";
  dateFormat: string;
  busy: boolean;
  error: string;
  onChangeTheme: (next: "system" | "light" | "dark") => void;
  onOpenBusinesses: () => void;
  onEditBusiness: () => void;
  onOpenBackup: () => void;
  onOpenReports: () => void;
}) {
  const themes: { id: "system" | "light" | "dark"; label: string }[] = [
    { id: "system", label: "System" },
    { id: "light", label: "Light" },
    { id: "dark", label: "Dark" },
  ];

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <SectionLabel>Appearance</SectionLabel>
      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 15, fontWeight: 500, marginBottom: 10 }}>Theme</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {themes.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={theme === item.id}
              className={theme === item.id ? "chip active" : "chip"}
              disabled={busy}
              onClick={() => onChangeTheme(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <SectionLabel>Current business</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenBusinesses}>
          <span>
            Business management
            <div className="muted">Add, edit, archive, switch</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <div className="row-btn static">
          <span>Currency</span>
          <span>{detail.settings.currency}</span>
        </div>
        <div className="row-btn static">
          <span>Date format</span>
          <span>{dateFormat}</span>
        </div>
        <div className="row-btn static">
          <span>Low-stock warning</span>
          <span>
            {detail.settings.lowStockDefault > 0
              ? String(detail.settings.lowStockDefault) + " pcs"
              : "Per product"}
          </span>
        </div>
        <div className="row-btn static">
          <span>Receipt footer</span>
          <span className="muted">{detail.settings.receiptFooter || "None"}</span>
        </div>
        <button
          type="button"
          className="row-btn"
          style={{ color: "var(--text-accent)", fontWeight: 600 }}
          onClick={onEditBusiness}
        >
          <span>Edit business settings</span>
          <span>›</span>
        </button>
      </div>

      <SectionLabel>Data &amp; app</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenBackup}>
          <span>
            Backup and restore
            <div className="muted">Save a copy of your records or restore a backup</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenReports}>
          <span>
            Export CSV
            <div className="muted">Export business tables for Excel or Sheets</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <div className="row-btn static">
          <span>Ate Anne</span>
          <span className="muted">Version 1.1.0</span>
        </div>
      </div>
    </div>
  );
}
