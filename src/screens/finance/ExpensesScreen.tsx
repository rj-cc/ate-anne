import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CorrectionPreviewBox } from "../../components/CorrectionPreviewBox";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { ErrorBanner, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { correctExpense, type CorrectionResult } from "../../ipc/corrections";
import {
  checkVoidBalanceImpact,
  getExpenses,
  recordExpense,
  voidExpense,
  type ExpenseRecord,
  type VoidBalanceWarning,
} from "../../ipc/finance";
import { centavosToInput, parseMoneyToCentavos } from "../../ipc/inventory";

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
  const [insufficient, setInsufficient] = useState<{ message: string; details: InsufficientFundsDetails } | null>(null);

  // Correction modal
  const [editExp, setEditExp] = useState<ExpenseRecord | null>(null);
  const [eCat, setECat] = useState("Supplies");
  const [eDesc, setEDesc] = useState("");
  const [eAmt, setEAmt] = useState("");
  const [eAcct, setEAcct] = useState(accounts[0]?.id ?? 0);
  const [eDate, setEDate] = useState("");
  const [eReason, setEReason] = useState("");
  const [ePreview, setEPreview] = useState<CorrectionResult | null>(null);
  const [eErr, setEErr] = useState("");
  const [eReqId, setEReqId] = useState("");

  // Void confirm with warning
  const [voidId, setVoidId] = useState<number | null>(null);
  const [voidWarns, setVoidWarns] = useState<VoidBalanceWarning[]>([]);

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
        const inf = extractInsufficientFunds(err);
        if (inf) setInsufficient(inf);
        else setModalErr(extractErrorMessage(err));
      }
    });
  };

  const openVoid = async (id: number) => {
    setVoidId(id);
    setVoidWarns([]);
    try {
      setVoidWarns(await checkVoidBalanceImpact(businessId, "expenses", id));
    } catch {
      // Non-fatal
    }
  };

  const confirmVoid = async () => {
    if (voidId === null) return;
    await runLocked(async () => {
      setError("");
      try {
        await voidExpense(businessId, voidId);
        setVoidId(null);
        await load();
        onMutated();
      } catch (err) {
        setError(extractErrorMessage(err));
        setVoidId(null);
      }
    });
  };

  const openCorrect = (exp: ExpenseRecord) => {
    setEditExp(exp);
    setECat(exp.category || "Supplies");
    setEDesc(exp.description ?? "");
    setEAmt(centavosToInput(exp.amountCentavos));
    setEAcct(exp.accountId);
    setEDate(exp.localDate);
    setEReason("");
    setEPreview(null);
    setEErr("");
    setEReqId("exp-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8));
  };

  const runCorrect = async (dryRun: boolean) => {
    if (!editExp) return;
    setEErr("");
    const amt = parseMoneyToCentavos(eAmt);
    if (amt === null || amt <= 0) { setEErr("Enter an amount greater than zero."); return; }
    await runLocked(async () => {
      try {
        const res = await correctExpense({
          businessId,
          expenseId: editExp.id,
          dryRun,
          requestId: eReqId,
          reason: eReason.trim() || undefined,
          replacement: {
            businessId,
            accountId: eAcct,
            category: eCat,
            description: eDesc.trim() || undefined,
            amountCentavos: amt,
            localDate: eDate || undefined,
          },
        });
        if (dryRun) {
          setEPreview(res);
        } else {
          setEditExp(null);
          await load();
          onMutated();
        }
      } catch (err) {
        const inf = extractInsufficientFunds(err);
        if (inf) setInsufficient(inf);
        else setEErr(extractErrorMessage(err));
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

      <SectionLabel>Total posted expenses</SectionLabel>
      <div className="card" style={{ padding: 14 }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>{formatCentavos(postedTotal, currency)}</div>
      </div>

      <SectionLabel>Expenses ({expenses.length})</SectionLabel>
      {expenses.length === 0 ? (
        <Note>No business expenses recorded yet.</Note>
      ) : (
        <div className="card">
          {expenses.map((ex) => (
            <div key={ex.id} className="row-btn static">
              <div>
                <div style={{ fontWeight: 600 }}>
                  {ex.category || "Expense"}
                  {ex.source === "transfer_fee" ? " (transfer fee)" : ""}
                  {ex.status === "voided" ? " · VOIDED" : ""}
                </div>
                <div className="muted">
                  {ex.localDate} · {ex.accountName}
                  {ex.description ? " · " + ex.description : ""}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <strong>{formatCentavos(ex.amountCentavos, currency)}</strong>
                {ex.status === "posted" && ex.source === "manual" ? (
                  <>
                    <button type="button" className="chip" disabled={busy} onClick={() => openCorrect(ex)}>
                      Correct
                    </button>
                    <button type="button" className="chip" disabled={busy} onClick={() => void openVoid(ex.id)}>
                      Void
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {showAdd ? (
        <ModalSheet title="Record business expense" onClose={() => setShowAdd(false)}>
          <form onSubmit={(e) => void handleAdd(e)}>
            <div className="field-label">Category</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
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
              Amount ({currency})
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={amount} autoFocus onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="field-label">
              Paid from account
              <select className="field-input" value={accountId} onChange={(e) => setAccountId(Number(e.target.value))}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCentavos(a.balanceCentavos, currency)})
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              Description (optional)
              <input className="field-input" value={description} placeholder="e.g. Packaging pouches" onChange={(e) => setDescription(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowAdd(false)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? "Saving..." : "Save expense"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {editExp ? (
        <ModalSheet title="Correct expense" subtitle="Preview balance changes before saving." onClose={() => setEditExp(null)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <ErrorBanner message={eErr} />
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {PRESET_CATEGORIES.map((c) => (
                <button key={c} type="button" className={eCat === c ? "chip active" : "chip"} onClick={() => { setECat(c); setEPreview(null); }}>{c}</button>
              ))}
            </div>
            <label className="field-label">
              <span>Amount ({currency})</span>
              <input className="field-input" inputMode="decimal" value={eAmt} onChange={(e) => { setEAmt(e.target.value); setEPreview(null); }} />
            </label>
            <label className="field-label">
              <span>Paid from</span>
              <select className="field-input" value={eAcct} onChange={(e) => { setEAcct(Number(e.target.value)); setEPreview(null); }}>
                {!accounts.some((a) => a.id === eAcct) ? (
                  <option value={eAcct}>{editExp.accountName} (archived)</option>
                ) : null}
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              <span>Date</span>
              <input type="date" className="field-input" value={eDate} onChange={(e) => { setEDate(e.target.value); setEPreview(null); }} />
            </label>
            <label className="field-label">
              <span>Description</span>
              <input className="field-input" value={eDesc} onChange={(e) => { setEDesc(e.target.value); setEPreview(null); }} />
            </label>
            <label className="field-label">
              <span>Reason (optional)</span>
              <input className="field-input" value={eReason} onChange={(e) => setEReason(e.target.value)} />
            </label>
            {ePreview ? <CorrectionPreviewBox preview={ePreview} currency={currency} /> : null}
            <div className="row-actions">
              <button type="button" className="big-btn" disabled={busy} onClick={() => setEditExp(null)}>Cancel</button>
              {!ePreview ? (
                <button type="button" className="big-btn primary" disabled={busy} onClick={() => void runCorrect(true)}>{busy ? "Checking..." : "Preview changes"}</button>
              ) : (
                <button type="button" className="big-btn primary" disabled={busy} onClick={() => void runCorrect(false)}>{busy ? "Saving..." : "Save correction"}</button>
              )}
            </div>
          </div>
        </ModalSheet>
      ) : null}

      {voidId !== null ? (
        <ModalSheet title="Void this expense?" subtitle="This returns the amount to the paying account." onClose={() => setVoidId(null)}>
          {voidWarns.length > 0 ? (
            <div className="warn-banner" style={{ marginTop: 10 }}>
              <strong>Heads up:</strong> Voiding will make{" "}
              {voidWarns.map((w) => `${w.accountName} negative (${formatCentavos(w.afterBalanceCentavos, currency)})`).join(", ")}.
            </div>
          ) : null}
          <div className="row-actions" style={{ marginTop: 14 }}>
            <button type="button" className="big-btn" disabled={busy} onClick={() => setVoidId(null)}>Cancel</button>
            <button type="button" className="big-btn danger" disabled={busy} onClick={() => void confirmVoid()}>{busy ? "Voiding..." : "Confirm void"}</button>
          </div>
        </ModalSheet>
      ) : null}

      {insufficient ? (
        <InsufficientFundsSheet
          businessId={businessId}
          currency={currency}
          details={insufficient.details}
          message={insufficient.message}
          onClose={() => setInsufficient(null)}
          onFunded={() => {
            setInsufficient(null);
            onMutated();
          }}
        />
      ) : null}
    </div>
  );
}
