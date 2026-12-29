import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import {
  getOwnerMoney,
  recordOwnerEntry,
  voidOwnerEntry,
  type OwnerMoneyOverview,
} from "../../ipc/finance";
import { parseMoneyToCentavos } from "../../ipc/inventory";

export function OwnerMoneyScreen({
  businessId,
  currency,
  accounts,
  onMutated,
}: {
  businessId: number;
  currency: string;
  accounts: Account[];
  onMutated: () => void;
}) {
  const [data, setData] = useState<OwnerMoneyOverview | null>(null);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [direction, setDirection] = useState<"withdrawal" | "contribution" | null>(null);
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? 0);
  const [tag, setTag] = useState("");
  const [note, setNote] = useState("");
  const [modalErr, setModalErr] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await getOwnerMoney(businessId));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!direction) return;
    setModalErr("");
    const amt = parseMoneyToCentavos(amount);
    if (amt === null || amt <= 0) {
      setModalErr("Enter an amount greater than zero.");
      return;
    }
    await runLocked(async () => {
    try {
      await recordOwnerEntry({
        businessId,
        direction,
        accountId,
        amountCentavos: amt,
        tag: tag.trim() || undefined,
        note: note.trim() || undefined,
      });
      setDirection(null);
      await load();
      onMutated();
    } catch (err) {
      setModalErr(extractErrorMessage(err));
    }
    });
  };

  const handleVoid = async (id: number) => {
    await runLocked(async () => {
    setError("");
    try {
      await voidOwnerEntry(businessId, id);
      await load();
      onMutated();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  return (
    <div className="screen-pad">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <button
          type="button"
          className="big-btn primary"
          onClick={() => {
            setModalErr("");
            setAmount("");
            setTag("");
            setNote("");
            setDirection("withdrawal");
          }}
        >
          − Withdrawal
        </button>
        <button
          type="button"
          className="big-btn"
          onClick={() => {
            setModalErr("");
            setAmount("");
            setTag("");
            setNote("");
            setDirection("contribution");
          }}
        >
          + Contribution
        </button>
      </div>

      <Note>
        Personal draws (for example household or family) and personal funds added to the business
        are tracked separately and never affect business profit.
      </Note>
      <ErrorBanner message={error} />

      {data ? (
        <>
          <SectionLabel>Summary</SectionLabel>
          <div className="card">
            <KV k="Total withdrawals" v={formatCentavos(data.totalWithdrawalsCentavos, currency)} />
            <KV k="Total contributions" v={formatCentavos(data.totalContributionsCentavos, currency)} />
            <KV k="Net owner draws" v={formatCentavos(data.netDrawsCentavos, currency)} strong />
          </div>

          <SectionLabel>Entries ({data.entries.length})</SectionLabel>
          {data.entries.length === 0 ? (
            <Note>No owner withdrawals or contributions recorded yet.</Note>
          ) : (
            <div className="card">
              {data.entries.map((o) => (
                <div
                  key={o.id}
                  className="row-btn static"
                  style={o.status === "voided" ? { opacity: 0.55 } : undefined}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {o.direction === "withdrawal" ? "Withdrawal" : "Contribution"}
                      {o.tag ? " · " + o.tag : ""}
                    </div>
                    <div className="muted">
                      {o.localDate} · {o.accountName}
                      {o.note ? " · " + o.note : ""}
                      {o.status === "voided" ? " · VOIDED" : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>
                      {(o.direction === "withdrawal" ? "−" : "+") +
                        formatCentavos(o.amountCentavos, currency)}
                    </strong>
                    {o.status === "posted" ? (
                      <button
                        type="button"
                        className="chip"
                        disabled={busy}
                        onClick={() => void handleVoid(o.id)}
                      >
                        Void
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}

      {direction ? (
        <ModalSheet
          title={direction === "withdrawal" ? "Owner withdrawal" : "Owner contribution"}
          subtitle={
            direction === "withdrawal"
              ? "Takes personal money out of a business account without lowering profit."
              : "Adds personal money into a business account without counting as income."
          }
          onClose={() => setDirection(null)}
        >
          <form onSubmit={(e) => void handleSave(e)}>
            <label className="field-label">
              Amount
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={amount} placeholder="0" autoFocus onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="field-label">
              Account
              <select className="field-input" value={accountId} onChange={(e) => setAccountId(Number(e.target.value))}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              Tag (optional)
              <input className="field-input" type="text" value={tag} placeholder="e.g. Household, Personal" onChange={(e) => setTag(e.target.value)} />
            </label>
            <label className="field-label">
              Note (optional)
              <input className="field-input" type="text" value={note} placeholder="Optional reminder" onChange={(e) => setNote(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setDirection(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? "Saving..." : "Save entry"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
    </div>
  );
}
