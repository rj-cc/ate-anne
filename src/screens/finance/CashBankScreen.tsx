import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ErrorBanner,
  KV,
  ModalSheet,
  Note,
  SectionLabel,
  accountKindLabel,
  formatCentavos,
  useSubmitLock,
} from "../../components/Ui";
import { extractErrorMessage } from "../../ipc/business";
import {
  adjustBalance,
  createAccount,
  deleteAccount,
  getCashBankOverview,
  recordTransfer,
  voidTransfer,
  type CashBankOverview,
} from "../../ipc/finance";
import { parseMoneyToCentavos } from "../../ipc/inventory";

type ActiveModal = "transfer" | "adjust" | "addAccount" | "deleteAccount" | null;

export function CashBankScreen({
  businessId,
  currency,
  onOpenStockInDetail,
  onOpenSaleDetail,
  onMutated,
}: {
  businessId: number;
  currency: string;
  onOpenStockInDetail: (id: number) => void;
  onOpenSaleDetail: (id: number) => void;
  onMutated: () => void;
}) {
  const [overview, setOverview] = useState<CashBankOverview | null>(null);
  const [filterAccountId, setFilterAccountId] = useState<number | null>(null);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [modal, setModal] = useState<ActiveModal>(null);
  const [modalErr, setModalErr] = useState("");

  // Transfer form
  const [fromId, setFromId] = useState(0);
  const [toId, setToId] = useState(0);
  const [trAmount, setTrAmount] = useState("");
  const [trFee, setTrFee] = useState("");
  const [trNote, setTrNote] = useState("");

  // Adjust balance form
  const [adjAcctId, setAdjAcctId] = useState(0);
  const [adjCounted, setAdjCounted] = useState("");
  const [adjReason, setAdjReason] = useState("");

  // Add account form
  const [acctName, setAcctName] = useState("");
  const [acctKind, setAcctKind] = useState<"cash" | "ewallet" | "bank">("bank");
  const [acctOpening, setAcctOpening] = useState("");
  const [delAcctId, setDelAcctId] = useState(0);
  const [delNotice, setDelNotice] = useState("");

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    await runLocked(async () => {
      setModalErr("");
      try {
        const res = await deleteAccount(businessId, delAcctId);
        const name = overview?.accounts.find((a) => a.id === delAcctId)?.name ?? "Account";
        setDelNotice(
          res.outcome === "removed"
            ? name + " was deleted."
            : name + " was removed from your accounts. Its past records keep its name."
        );
        setModal(null);
        await load();
        onMutated();
      } catch (err) {
        setModalErr(extractErrorMessage(err));
      }
    });
  };

  const load = useCallback(async () => {
    setError("");
    try {
      const data = await getCashBankOverview(businessId, filterAccountId);
      setOverview(data);
      if (data.accounts.length >= 2 && fromId === 0) {
        setFromId(data.accounts[1].id);
        setToId(data.accounts[0].id);
      }
      if (data.accounts.length >= 1 && adjAcctId === 0) {
        setAdjAcctId(data.accounts[0].id);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [businessId, filterAccountId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTransfer = async (e: FormEvent) => {
    e.preventDefault();
    setModalErr("");
    const amt = parseMoneyToCentavos(trAmount);
    const fee = parseMoneyToCentavos(trFee);
    if (amt === null || amt <= 0) {
      setModalErr("Enter a transfer amount greater than zero.");
      return;
    }
    if (fee === null || fee < 0) {
      setModalErr("Enter a valid fee (0 or higher).");
      return;
    }
    await runLocked(async () => {
    try {
      await recordTransfer({
        businessId,
        fromAccountId: fromId,
        toAccountId: toId,
        amountCentavos: amt,
        feeCentavos: fee,
        note: trNote.trim() || undefined,
      });
      setModal(null);
      await load();
      onMutated();
    } catch (err) {
      setModalErr(extractErrorMessage(err));
    }
    });
  };

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    setModalErr("");
    const counted = parseMoneyToCentavos(adjCounted);
    if (counted === null) {
      setModalErr("Enter a valid counted balance.");
      return;
    }
    await runLocked(async () => {
    try {
      await adjustBalance({
        businessId,
        accountId: adjAcctId,
        countedBalanceCentavos: counted,
        reason: adjReason,
      });
      setModal(null);
      await load();
      onMutated();
    } catch (err) {
      setModalErr(extractErrorMessage(err));
    }
    });
  };

  const handleAddAccount = async (e: FormEvent) => {
    e.preventDefault();
    setModalErr("");
    const opening = parseMoneyToCentavos(acctOpening);
    if (opening === null) {
      setModalErr("Enter a valid opening balance.");
      return;
    }
    await runLocked(async () => {
    try {
      await createAccount({
        businessId,
        name: acctName,
        kind: acctKind,
        openingBalanceCentavos: opening,
      });
      setModal(null);
      await load();
      onMutated();
    } catch (err) {
      setModalErr(extractErrorMessage(err));
    }
    });
  };

  const handleVoidTransfer = async (transferId: number) => {
    await runLocked(async () => {
    setError("");
    try {
      await voidTransfer(businessId, transferId);
      await load();
      onMutated();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  if (!overview) return <div className="screen-pad muted">Loading accounts...</div>;

  const total = overview.accounts.reduce((s, a) => s + a.balanceCentavos, 0);

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />
      {delNotice ? <Note>{delNotice}</Note> : null}

      <SectionLabel>Balances</SectionLabel>
      <div className="card">
        {overview.accounts.map((a) => (
          <KV
            key={a.id}
            k={a.name + " (" + accountKindLabel(a.kind) + ")"}
            v={formatCentavos(a.balanceCentavos, currency)}
          />
        ))}
        <KV k="Total" v={formatCentavos(total, currency)} strong />
      </div>

      <div className="stack" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="big-btn primary"
          onClick={() => {
            setModalErr("");
            setTrAmount("");
            setTrFee("");
            setTrNote("");
            setModal("transfer");
          }}
        >
          Transfer between accounts
        </button>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalErr("");
              setAdjCounted("");
              setAdjReason("");
              setModal("adjust");
            }}
          >
            Adjust balance
          </button>
          <button
            type="button"
            className="big-btn"
            onClick={() => {
              setModalErr("");
              setAcctName("");
              setAcctOpening("");
              setModal("addAccount");
            }}
          >
            + Add account
          </button>
        </div>
      </div>
        <button
          type="button"
          className="big-btn danger"
          onClick={() => {
            setModalErr("");
            setDelNotice("");
            setDelAcctId(overview.accounts[0]?.id ?? 0);
            setModal("deleteAccount");
          }}
        >
          Delete an account
        </button>

      {overview.transfers.filter((t) => t.status === "posted").length > 0 ? (
        <>
          <SectionLabel>Recent transfers</SectionLabel>
          <div className="card">
            {overview.transfers
              .filter((t) => t.status === "posted")
              .slice(0, 10)
              .map((t) => (
                <div key={t.id} className="row-btn static">
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {t.fromAccountName} → {t.toAccountName}
                    </div>
                    <div className="muted">
                      {t.localDate}
                      {t.feeCentavos > 0 ? " · Fee " + formatCentavos(t.feeCentavos, currency) : ""}
                      {t.note ? " · " + t.note : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{formatCentavos(t.amountCentavos, currency)}</strong>
                    <button
                      type="button"
                      className="chip"
                      disabled={busy}
                      onClick={() => void handleVoidTransfer(t.id)}
                    >
                      Void
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </>
      ) : null}

      <SectionLabel>History</SectionLabel>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <button
          type="button"
          className={filterAccountId === null ? "chip active" : "chip"}
          onClick={() => setFilterAccountId(null)}
        >
          All
        </button>
        {overview.accounts.map((a) => (
          <button
            key={a.id}
            type="button"
            className={filterAccountId === a.id ? "chip active" : "chip"}
            onClick={() => setFilterAccountId(a.id)}
          >
            {a.name}
          </button>
        ))}
      </div>

      {overview.history.length === 0 ? (
        <Note>No money movements recorded yet.</Note>
      ) : (
        <div className="card">
          {overview.history.map((h) => {
            const tappableStock = h.refTable === "stock_ins" && h.refId !== null;
            const tappableSale = h.refTable === "sales" && h.refId !== null;
            const inner = (
              <>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{h.summary}</div>
                  <div className="muted">
                    {h.localDate} · {h.accountName}
                  </div>
                </div>
                <strong style={{ whiteSpace: "nowrap" }}>
                  {(h.amountCentavos > 0 ? "+" : "") + formatCentavos(h.amountCentavos, currency)}
                </strong>
              </>
            );
            if (tappableStock) {
              return (
                <button
                  key={h.id}
                  type="button"
                  className="row-btn"
                  onClick={() => onOpenStockInDetail(h.refId!)}
                >
                  {inner}
                </button>
              );
            }
            if (tappableSale) {
              return (
                <button
                  key={h.id}
                  type="button"
                  className="row-btn"
                  onClick={() => onOpenSaleDetail(h.refId!)}
                >
                  {inner}
                </button>
              );
            }
            return (
              <div key={h.id} className="row-btn static">
                {inner}
              </div>
            );
          })}
        </div>
      )}

      {modal === "transfer" ? (
        <ModalSheet
          title="Transfer between accounts"
          subtitle="Moving money between Cash, GCash, Maya, and Bank is neither a sale nor an expense. Any fee is logged as a Transfer fees expense."
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleTransfer(e)}>
            <label className="field-label">
              From account
              <select className="field-input" value={fromId} onChange={(e) => setFromId(Number(e.target.value))}>
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              To account
              <select className="field-input" value={toId} onChange={(e) => setToId(Number(e.target.value))}>
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              Amount
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={trAmount} placeholder="e.g. 1000" autoFocus onChange={(e) => setTrAmount(e.target.value)} />
            </label>
            <label className="field-label">
              Transfer fee (optional, deducted from sender)
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={trFee} placeholder="0" onChange={(e) => setTrFee(e.target.value)} />
            </label>
            <label className="field-label">
              Note (optional)
              <input className="field-input" type="text" value={trNote} placeholder="e.g. Cash out for change" onChange={(e) => setTrNote(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? "Saving..." : "Save transfer"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "adjust" ? (
        <ModalSheet
          title="Adjust account balance"
          subtitle="Enter the actual counted balance. Recorded as an adjustment, not income or expense."
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleAdjust(e)}>
            <label className="field-label">
              Account
              <select className="field-input" value={adjAcctId} onChange={(e) => setAdjAcctId(Number(e.target.value))}>
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatCentavos(a.balanceCentavos, currency)})</option>)}
              </select>
            </label>
            <label className="field-label">
              Actual counted balance
              <input className="field-input" type="number" step="0.01" inputMode="decimal" value={adjCounted} autoFocus onChange={(e) => setAdjCounted(e.target.value)} />
            </label>
            <label className="field-label">
              Reason (required)
              <input className="field-input" type="text" value={adjReason} placeholder="e.g. Starting cash count" onChange={(e) => setAdjReason(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? "Saving..." : "Save adjustment"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "deleteAccount" ? (
        <ModalSheet
          title="Delete an account"
          subtitle="An account that was never used is removed. One with history is hidden, and its past records keep its name."
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleDeleteAccount(e)}>
            <label className="field-label">
              Account
              <select className="field-input" value={delAcctId} onChange={(e) => setDelAcctId(Number(e.target.value))}>
                {overview.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCentavos(a.balanceCentavos, currency)})
                  </option>
                ))}
              </select>
            </label>
            <Note>
              The balance must be zero first: transfer or settle it. At least one account always stays.
            </Note>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="big-btn danger" disabled={busy || !delAcctId}>
                {busy ? "Deleting..." : "Delete account"}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "addAccount" ? (
        <ModalSheet title="Add account" subtitle="Add another cash box, e-wallet, or bank account." onClose={() => setModal(null)}>
          <form onSubmit={(e) => void handleAddAccount(e)}>
            <label className="field-label">
              Account name
              <input className="field-input" type="text" value={acctName} placeholder="e.g. OwnBank" autoFocus onChange={(e) => setAcctName(e.target.value)} />
            </label>
            <label className="field-label">
              Kind
              <select className="field-input" value={acctKind} onChange={(e) => setAcctKind(e.target.value as "cash" | "ewallet" | "bank")}>
                <option value="cash">Cash</option>
                <option value="ewallet">E-wallet</option>
                <option value="bank">Bank</option>
              </select>
            </label>
            <label className="field-label">
              Opening balance (optional)
              <input className="field-input" type="number" step="0.01" inputMode="decimal" value={acctOpening} placeholder="0" onChange={(e) => setAcctOpening(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? "Saving..." : "Add account"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
    </div>
  );
}
