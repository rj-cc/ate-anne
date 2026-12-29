import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { getExpenses, recordExpense, voidExpense, type ExpenseRecord } from "../../ipc/finance";
import { parseMoneyToCentavos } from "../../ipc/inventory";

const PRESET_CATEGORIES = ["Supplies", "Packaging", "Shipping", "Rent", "Utilities", "Other"];

export function ExpensesScreen({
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
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [category, setCategory] = useState("Supplies");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? 0);
  const [modalErr, setModalErr] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setExpenses(await getExpenses(businessId));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setModalErr("");
    const amt = parseMoneyToCentavos(amount);
    if (amt === null || amt <= 0) {
      setModalErr("Enter an expense amount greater than zero.");
      return;
    }
    await runLocked(async () => {
    try {
      await recordExpense({
        businessId,
        accountId,
        category,
        description: description.trim() || undefined,
        amountCentavos: amt,
      });
      setShowAdd(false);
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
      await voidExpense(businessId, id);
      await load();
      onMutated();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  const postedTotal = expenses
    .filter((e) => e.status === "posted")
    .reduce((sum, e) => sum + e.amountCentavos, 0);

  return (
    <div className="screen-pad">
      <button
        type="button"
        className="big-btn primary"
        onClick={() => {
          setModalErr("");
          setAmount("");
          setDescription("");
          setShowAdd(true);
        }}
      >
        + Record business expense
      </button>

      <Note>
        Business expenses lower net profit. Personal or household spending goes under Owner
        withdrawals instead.
      </Note>
      <ErrorBanner message={error} />

      <SectionLabel>Total posted expenses: {formatCentavos(postedTotal, currency)}</SectionLabel>

      {expenses.length === 0 ? (
        <Note>No business expenses recorded yet.</Note>
      ) : (
        <div className="card">
          {expenses.map((ex) => (
            <div
              key={ex.id}
              className="row-btn static"
              style={ex.status === "voided" ? { opacity: 0.55 } : undefined}
            >
              <div>
                <div style={{ fontWeight: 600 }}>
                  {ex.category || "Expense"}
                  {ex.description ? " · " + ex.description : ""}
                </div>
                <div className="muted">
                  {ex.localDate} · {ex.accountName}
                  {ex.source === "transfer_fee" ? " · Transfer fee" : ""}
                  {ex.status === "voided" ? " · VOIDED" : ""}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <strong>{formatCentavos(ex.amountCentavos, currency)}</strong>
                {ex.status === "posted" && ex.source === "manual" ? (
                  <button
                    type="button"
                    className="chip"
                    disabled={busy}
                    onClick={() => void handleVoid(ex.id)}
                  >
                    Void
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {showAdd ? (
        <ModalSheet title="Record business expense" onClose={() => setShowAdd(false)}>
          <form onSubmit={(e) => void handleAdd(e)}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
              {PRESET_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={category === c ? "chip active" : "chip"}
                  onClick={() => setCategory(c)}
                >
                  {c}
                </button>
              ))}
            </div>
            <label className="field-label">
              Category
              <input className="field-input" type="text" value={category} onChange={(e) => setCategory(e.target.value)} />
            </label>
            <label className="field-label">
              Amount
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={amount} placeholder="0" autoFocus onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="field-label">
              Paid from
              <select className="field-input" value={accountId} onChange={(e) => setAccountId(Number(e.target.value))}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              Description (optional)
              <input className="field-input" type="text" value={description} placeholder="e.g. Paper bags and tape" onChange={(e) => setDescription(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowAdd(false)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? "Saving..." : "Save expense"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
    </div>
  );
}
