import { useState } from "react";
import { ErrorBanner, ModalSheet, SectionLabel } from "../../components/Ui";
import type { Business, BusinessDetail } from "../../ipc/business";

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
  const [confirmArchive, setConfirmArchive] = useState(false);

  const active = businesses.filter((b) => b.status === "active");
  const archived = businesses.filter((b) => b.status === "archived");

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <SectionLabel>Active businesses ({active.length})</SectionLabel>
      <div className="card">
        {active.map((b) => {
          const isCurrent = b.id === activeDetail.business.id;
          return (
            <div key={b.id} className="row-btn static">
              <div>
                <div style={{ fontWeight: isCurrent ? 600 : 400 }}>{b.name}</div>
                <div className="muted">{isCurrent ? "Currently open" : "Separate records"}</div>
              </div>
              <button
                type="button"
                className={isCurrent ? "chip active" : "chip"}
                disabled={busy}
                onClick={() => onSwitch(b.id)}
              >
                {isCurrent ? "Open" : "Switch"}
              </button>
            </div>
          );
        })}
      </div>

      <div className="stack" style={{ marginTop: 14 }}>
        <button type="button" className="big-btn primary" disabled={busy} onClick={onAddClick}>
          + Add business
        </button>
        <button type="button" className="big-btn" disabled={busy} onClick={onEditClick}>
          Edit "{activeDetail.business.name}"
        </button>
        <button
          type="button"
          className="big-btn danger"
          disabled={busy}
          onClick={() => setConfirmArchive(true)}
        >
          Archive "{activeDetail.business.name}"
        </button>
      </div>

      {archived.length > 0 ? (
        <div style={{ marginTop: 8 }}>
          <SectionLabel>Archived businesses ({archived.length})</SectionLabel>
          <div className="card">
            {archived.map((b) => (
              <div key={b.id} className="row-btn static">
                <div>
                  <div>{b.name}</div>
                  <div className="muted">Archived · Records preserved</div>
                </div>
                <button
                  type="button"
                  className="chip"
                  disabled={busy}
                  onClick={() => onRestore(b.id)}
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {confirmArchive ? (
        <ModalSheet
          title="Archive business?"
          subtitle={
            '"' +
            activeDetail.business.name +
            '" will be hidden from the active list. Its records stay safely on this phone and you can restore it later.'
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
              Cancel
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
              Archive
            </button>
          </div>
        </ModalSheet>
      ) : null}
    </div>
  );
}
