import mascotWelcome from "../../assets/mascot-welcome.png";
import { BrandLogo } from "../../components/BrandLogo";
import { LanguageSwitch, useI18n } from "../../i18n";
import { ErrorBanner, Note, SectionLabel } from "../../components/Ui";
import type { Business } from "../../ipc/business";

export function PickerScreen({
  businesses,
  activeBusinessId,
  busy,
  error,
  notice,
  onSelect,
  onAddClick,
  onRestore,
  onRestoreFromBackup,
}: {
  businesses: Business[];
  activeBusinessId: number | null;
  busy: boolean;
  error: string;
  notice?: string;
  onSelect: (businessId: number) => void;
  onAddClick: () => void;
  onRestore: (businessId: number) => void;
  onRestoreFromBackup: () => void;
}) {
  const { t } = useI18n();
  const active = businesses.filter((b) => b.status === "active");
  const archived = businesses.filter((b) => b.status === "archived");

  return (
    <div className="picker-screen">
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8, marginBottom: 22 }}>
        <img
          src={mascotWelcome}
          alt={t("Ate Anne waving beside her small tindahan")}
          style={{ width: 148, height: "auto", display: "block" }}
        />
        <BrandLogo height={44} />
        <div style={{ marginLeft: "auto" }}><LanguageSwitch compact /></div>
      </div>

      <h1 style={{ fontSize: 26, fontWeight: 700, margin: "0 0 6px" }}>
        {active.length === 0 ? t("Welcome to Ate Anne") : t("Choose a business")}
      </h1>
      <div className="muted">{t("Your records stay on this phone. No login needed.")}</div>

      <ErrorBanner message={error} />
      {notice ? <Note>{notice}</Note> : null}

      {active.length === 0 ? (
        <div style={{ marginTop: 20 }}>
          <Note>
            
            {t("Add your first business to get started. Ate Anne sets up Cash, GCash, Maya, and Bank accounts automatically and keeps each business separate.")}
          </Note>
        </div>
      ) : (
        <div className="stack-12" style={{ marginTop: 20 }}>
          {active.map((b) => (
            <button
              key={b.id}
              type="button"
              className="biz-card-btn"
              disabled={busy}
              onClick={() => onSelect(b.id)}
            >
              <div>
                <div style={{ fontSize: 18, fontWeight: 600 }}>{b.name}</div>
                <div className="muted">
                  {b.id === activeBusinessId ? t("Last opened · Separate records") : t("Separate records")}
                </div>
              </div>
              <span className="muted" style={{ fontSize: 20 }}>›</span>
            </button>
          ))}
        </div>
      )}

      <div className="stack" style={{ marginTop: 16 }}>
        <button
          type="button"
          className={active.length === 0 ? "big-btn primary" : "big-btn"}
          disabled={busy}
          onClick={onAddClick}
        >
          {t("+ Add business")}
        </button>
        <button
          type="button"
          className="big-btn"
          disabled={busy}
          onClick={onRestoreFromBackup}
        >
          {t("Restore from backup")}
        </button>
      </div>

      {archived.length > 0 ? (
        <div style={{ marginTop: 16 }}>
          <SectionLabel>{t("Archived businesses (")}{archived.length})</SectionLabel>
          <div className="card">
            {archived.map((b) => (
              <div key={b.id} className="row-btn static">
                <div>
                  <div>{b.name}</div>
                  <div className="muted">{t("Archived · Records kept on device")}</div>
                </div>
                <button
                  type="button"
                  className="chip"
                  disabled={busy}
                  onClick={() => onRestore(b.id)}
                >
                  
                  {t("Restore")}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
