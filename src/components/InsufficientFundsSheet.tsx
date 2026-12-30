import { useState } from "react";
import type { InsufficientFundsDetails } from "../ipc/client";
import { recordOwnerEntry } from "../ipc/finance";
import { parseMoneyToCentavos } from "../ipc/inventory";
import { ErrorBanner, formatCentavos, KV, ModalSheet, useSubmitLock } from "./Ui";

export function InsufficientFundsSheet({
  businessId,
  currency,
  details,
  message,
  onClose,
  onFunded,
  onSwitchToOpening,
}: {
  businessId: number;
  currency: string;
  details: InsufficientFundsDetails;
  message: string;
  onClose: () => void;
  onFunded: () => void;
  onSwitchToOpening?: () => void;
}) {
  const [addingCapital, setAddingCapital] = useState(false);
  const [amountStr, setAmountStr] = useState(
    (details.shortfallCentavos / 100).toFixed(details.shortfallCentavos % 100 === 0 ? 0 : 2),
  );
  const [note, setNote] = useState("Added capital");
  const [err, setErr] = useState("");
  const { busy, runLocked } = useSubmitLock();

  async function submitCapital() {
    setErr("");
    const centavos = parseMoneyToCentavos(amountStr);
    if (centavos === null || centavos <= 0) {
      setErr("Enter a valid amount greater than zero.");
      return;
    }
    await runLocked(async () => {
      try {
        await recordOwnerEntry({
          businessId,
          direction: "contribution",
          accountId: details.accountId,
          amountCentavos: centavos,
          tag: "capital",
          note: note.trim() || undefined,
        });
        onFunded();
      } catch (e) {
        setErr(typeof e === "string" ? e : (e as { message?: string })?.message ?? "Could not add capital.");
      }
    });
  }

  return (
    <ModalSheet
      title="Not enough money"
      subtitle={message}
      onClose={onClose}
    >
      <div className="card" style={{ marginTop: 12, padding: 12 }}>
        <KV k="Account" v={details.accountName} />
        <KV k="Available" v={formatCentavos(details.availableCentavos, currency)} />
        <KV k="Needed" v={formatCentavos(details.requiredCentavos, currency)} />
        <KV k="Short by" v={formatCentavos(details.shortfallCentavos, currency)} strong />
      </div>

      {addingCapital ? (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
          <ErrorBanner message={err} />
          <label className="field-label">
            <span>Add capital to {details.accountName} ({currency})</span>
            <input
              className="field-input"
              inputMode="decimal"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="0.00"
            />
          </label>
          <label className="field-label">
            <span>Note (optional)</span>
            <input
              className="field-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Owner cash added"
            />
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="big-btn"
              style={{ flex: 1 }}
              disabled={busy}
              onClick={() => setAddingCapital(false)}
            >
              Back
            </button>
            <button
              type="button"
              className="big-btn primary"
              style={{ flex: 1 }}
              disabled={busy}
              onClick={submitCapital}
            >
              {busy ? "Saving..." : "Save capital"}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <button
            type="button"
            className="big-btn primary"
            onClick={() => setAddingCapital(true)}
          >
            Add capital to {details.accountName}
          </button>
          {onSwitchToOpening ? (
            <button
              type="button"
              className="big-btn"
              onClick={onSwitchToOpening}
            >
              Already owned (opening stock)
            </button>
          ) : null}
          <button
            type="button"
            className="big-btn"
            onClick={onClose}
          >
            Use another account
          </button>
        </div>
      )}
    </ModalSheet>
  );
}
