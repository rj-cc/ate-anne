import { useState } from "react";
import { ErrorBanner, ModalSheet, SectionLabel } from "../../components/Ui";
import type { Business, BusinessDetail } from "../../ipc/business";
import { useI18n } from "../../i18n";

export function BusinessesScreen({
  businesses,
  activeDetail,
  busy,
  error,
  onSwitch,
  onAddClick,
  onEditClick,
  onArchive,
  onRestore,
}: {
  businesses: Business[];
  activeDetail: BusinessDetail;
  busy: boolean;
  error: string;
  onSwitch: (businessId: number) => void;
  onAddClick: () => void;
  onEditClick: () => void;
  onArchive: (businessId: number) => void;
  onRestore: (businessId: number) => void;
}) {
  const { t } = useI18n();
  const [confirmArchive, setConfirmArchive] = useState(false);

  const active = businesses.filter((b) => b.status === "active");
  const archived = businesses.filter((b) => b.status === "archived");

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <SectionLabel>{t("Active businesses (")}{active.length})</SectionLabel>
      <div className="card">
        {active.map((b) => {
          const isCurrent = b.id === activeDetail.business.id;
          return (
            <div key={b.id} className="row-btn static">
              <div>
                <div style={{ fontWeight: isCurrent ? 600 : 400 }}>{b.name}</div>
                <div className="muted">{isCurrent ? t("Currently open") : t("Separate records")}</div>
              </div>
              <button
                type="button"
                className={isCurrent ? "chip active" : "chip"}
                disabled={busy}
                onClick={() => onSwitch(b.id)}
              >
                {isCurrent ? t("Open") : t("Switch")}
              </button>
            </div>
          );
        })}
      </div>

      <div className="stack" style={{ marginTop: 14 }}>
        <button type="button" className="big-btn primary" disabled={busy} onClick={onAddClick}>
          
          {t("+ Add business")}
        </button>
        <button type="button" className="big-btn" disabled={busy} onClick={onEditClick}>
          
          {t("Edit \"")}{activeDetail.business.name}"
        </button>
        <button
          type="button"
          className="big-btn danger"
          disabled={busy}
          onClick={() => setConfirmArchive(true)}
        >
          
          {t("Archive \"")}{activeDetail.business.name}"
        </button>
      </div>

      {archived.length > 0 ? (
        <div style={{ marginTop: 8 }}>
          <SectionLabel>{t("Archived businesses (")}{archived.length})</SectionLabel>
          <div className="card">
            {archived.map((b) => (
              <div key={b.id} className="row-btn static">
                <div>
                  <div>{b.name}</div>
                  <div className="muted">{t("Archived · Records preserved")}</div>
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

      {confirmArchive ? (
        <ModalSheet
          title={t("Archive business?")}
          subtitle={
            t('"{0}" will be hidden from the active list. Its records stay safely on this phone and you can restore it later.', { "0": activeDetail.business.name })
          }
          onClose={() => setConfirmArchive(false)}
        >
          <div className="row-actions">
            <button
              type="button"
              className="big-btn"
              disabled={busy}
              onClick={() => setConfirmArchive(false)}
            >
              
              {t("Cancel")}
            </button>
            <button
              type="button"
              className="big-btn danger"
              disabled={busy}
              onClick={() => {
                setConfirmArchive(false);
                onArchive(activeDetail.business.id);
              }}
            >
              
              {t("Archive")}
            </button>
          </div>
        </ModalSheet>
      ) : null}
    </div>
  );
}
