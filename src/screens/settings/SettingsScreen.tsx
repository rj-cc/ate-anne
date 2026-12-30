import { LanguageSwitch, useI18n } from "../../i18n";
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
  const { t } = useI18n();
  const themes: { id: "system" | "light" | "dark"; label: string }[] = [
    { id: "system", label: "System" },
    { id: "light", label: "Light" },
    { id: "dark", label: "Dark" },
  ];

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <SectionLabel>{t("Language")}</SectionLabel>
      <div className="card" style={{ padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>{t("Language")}</span>
        <LanguageSwitch />
      </div>

      <SectionLabel>{t("Appearance")}</SectionLabel>
      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 15, fontWeight: 500, marginBottom: 10 }}>{t("Theme")}</div>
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
              {t(item.label)}
            </button>
          ))}
        </div>
      </div>

      <SectionLabel>{t("Current business")}</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenBusinesses}>
          <span>
            
            {t("Business management")}
            <div className="muted">{t("Add, edit, archive, switch")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <div className="row-btn static">
          <span>{t("Currency")}</span>
          <span>{detail.settings.currency}</span>
        </div>
        <div className="row-btn static">
          <span>{t("Date format")}</span>
          <span>{dateFormat}</span>
        </div>
        <div className="row-btn static">
          <span>{t("Low-stock warning")}</span>
          <span>
            {detail.settings.lowStockDefault > 0
              ? String(detail.settings.lowStockDefault) + " " + t("pcs")
              : t("Per product")}
          </span>
        </div>
        <div className="row-btn static">
          <span>{t("Receipt footer")}</span>
          <span className="muted">{detail.settings.receiptFooter || t("None")}</span>
        </div>
        <button
          type="button"
          className="row-btn"
          style={{ color: "var(--text-accent)", fontWeight: 600 }}
          onClick={onEditBusiness}
        >
          <span>{t("Edit business settings")}</span>
          <span>›</span>
        </button>
      </div>

      <SectionLabel>{t("Data & app")}</SectionLabel>
      <div className="card">
        <button type="button" className="row-btn" onClick={onOpenBackup}>
          <span>
            
            {t("Backup and restore")}
            <div className="muted">{t("Save a copy of your records or restore a backup")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <button type="button" className="row-btn" onClick={onOpenReports}>
          <span>
            
            {t("Export CSV")}
            <div className="muted">{t("Export business tables for Excel or Sheets")}</div>
          </span>
          <span className="muted" style={{ fontSize: 18 }}>›</span>
        </button>
        <div className="row-btn static">
          <span>{t("Ate Anne")}</span>
          <span className="muted">{t("Version 1.3.0")}</span>
        </div>
      </div>
    </div>
  );
}
