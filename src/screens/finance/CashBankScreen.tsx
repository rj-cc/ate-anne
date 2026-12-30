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
import { CorrectionPreviewBox } from "../../components/CorrectionPreviewBox";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { extractErrorMessage } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { correctTransfer, type CorrectionResult } from "../../ipc/corrections";
import {
  adjustBalance,
  createAccount,
  deleteAccount,
  getCashBankOverview,
  checkVoidBalanceImpact,
  recordOwnerEntry,
  recordTransfer,
  voidTransfer,
  type CashBankOverview,
  type TransferRecord,
  type VoidBalanceWarning,
} from "../../ipc/finance";
import { centavosToInput, parseMoneyToCentavos } from "../../ipc/inventory";
import { useI18n } from "../../i18n";

type ActiveModal = "transfer" | "adjust" | "addAccount" | "deleteAccount" | "addCapital" | null;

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
  const { t } = useI18n();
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
  const [capAcctId, setCapAcctId] = useState(0);
  const [capAmt, setCapAmt] = useState("");
  const [capNote, setCapNote] = useState("");
  const [insufficient, setInsufficient] = useState<{ message: string; details: InsufficientFundsDetails } | null>(null);
  const [editTr, setEditTr] = useState<TransferRecord | null>(null);
  const [etFrom, setEtFrom] = useState(0);
  const [etTo, setEtTo] = useState(0);
  const [etAmt, setEtAmt] = useState("");
  const [etFee, setEtFee] = useState("");
  const [etDate, setEtDate] = useState("");
  const [etNote, setEtNote] = useState("");
  const [etReason, setEtReason] = useState("");
  const [etPreview, setEtPreview] = useState<CorrectionResult | null>(null);
  const [etErr, setEtErr] = useState("");
  const [etReqId, setEtReqId] = useState("");
  const [voidTrId, setVoidTrId] = useState<number | null>(null);
  const [voidTrWarns, setVoidTrWarns] = useState<VoidBalanceWarning[]>([]);

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    await runLocked(async () => {
      setModalErr("");
      try {
        const res = await deleteAccount(businessId, delAcctId);
        const name = overview?.accounts.find((a) => a.id === delAcctId)?.name ?? "Account";
        setDelNotice(
          res.outcome === "removed"
            ? t("{0} was deleted.", { "0": name })
            : t("{0} was removed from your accounts. Its past records keep its name.", { "0": name })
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
      setModalErr(t("Enter a transfer amount greater than zero."));
      return;
    }
    if (fee === null || fee < 0) {
      setModalErr(t("Enter a valid fee (0 or higher)."));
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
      const inf = extractInsufficientFunds(err);
      if (inf) setInsufficient(inf);
      else setModalErr(extractErrorMessage(err));
    }
    });
  };

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    setModalErr("");
    const counted = parseMoneyToCentavos(adjCounted);
    if (counted === null) {
      setModalErr(t("Enter a valid counted balance."));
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
      setModalErr(t("Enter a valid opening balance."));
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


  if (!overview) return <div className="screen-pad muted">{t("Loading accounts...")}</div>;

  const total = overview.accounts.reduce((s, a) => s + a.balanceCentavos, 0);

  const handleAddCapital = async (e: FormEvent) => {
    e.preventDefault();
    setModalErr("");
    const amt = parseMoneyToCentavos(capAmt);
    if (amt === null || amt <= 0) { setModalErr(t("Enter an amount greater than zero.")); return; }
    await runLocked(async () => {
      try {
        await recordOwnerEntry({
          businessId,
          direction: "contribution",
          accountId: capAcctId || overview?.accounts[0]?.id || 0,
          amountCentavos: amt,
          tag: "capital",
          note: capNote.trim() || undefined,
        });
        setModal(null);
        await load();
        onMutated();
      } catch (err) {
        setModalErr(extractErrorMessage(err));
      }
    });
  };

  const openCorrectTransfer = (tr: TransferRecord) => {
    setEditTr(tr);
    setEtFrom(tr.fromAccountId);
    setEtTo(tr.toAccountId);
    setEtAmt(centavosToInput(tr.amountCentavos));
    setEtFee(tr.feeCentavos > 0 ? centavosToInput(tr.feeCentavos) : "");
    setEtDate(tr.localDate);
    setEtNote(tr.note ?? "");
    setEtReason("");
    setEtPreview(null);
    setEtErr("");
    setEtReqId("tr-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8));
  };

  const runCorrectTransfer = async (dryRun: boolean) => {
    if (!editTr) return;
    setEtErr("");
    const amt = parseMoneyToCentavos(etAmt);
    if (amt === null || amt <= 0) { setEtErr(t("Enter a transfer amount greater than zero.")); return; }
    let fee = 0;
    if (etFee.trim() !== "") {
      const parsedFee = parseMoneyToCentavos(etFee);
      if (parsedFee === null || parsedFee < 0) { setEtErr(t("Enter a valid transfer fee (0 or higher).")); return; }
      fee = parsedFee;
    }
    await runLocked(async () => {
      try {
        const res = await correctTransfer({
          businessId,
          transferId: editTr.id,
          dryRun,
          requestId: etReqId,
          reason: etReason.trim() || undefined,
          replacement: {
            businessId,
            fromAccountId: etFrom,
            toAccountId: etTo,
            amountCentavos: amt,
            feeCentavos: fee,
            note: etNote.trim() || undefined,
            localDate: etDate || undefined,
          },
        });
        if (dryRun) {
          setEtPreview(res);
        } else {
          setEditTr(null);
          await load();
          onMutated();
        }
      } catch (err) {
        const inf = extractInsufficientFunds(err);
        if (inf) setInsufficient(inf);
        else setEtErr(extractErrorMessage(err));
      }
    });
  };

  const openVoidTransfer = async (id: number) => {
    setVoidTrId(id);
    setVoidTrWarns([]);
    try {
      setVoidTrWarns(await checkVoidBalanceImpact(businessId, "transfers", id));
    } catch {
      // Non-fatal
    }
  };

  const confirmVoidTransfer = async () => {
    if (voidTrId === null) return;
    await runLocked(async () => {
      setError("");
      try {
        await voidTransfer(businessId, voidTrId);
        setVoidTrId(null);
        await load();
        onMutated();
      } catch (err) {
        setError(extractErrorMessage(err));
        setVoidTrId(null);
      }
    });
  };

  const negativeAccts = (overview?.accounts ?? []).filter((a) => a.balanceCentavos < 0);

  return (
    <div className="screen-pad">
      {negativeAccts.length > 0 ? (
        <div className="warn-banner" style={{ marginBottom: 10 }}>
          <strong>{t("Negative balance:")}</strong>{" "}
          {negativeAccts.map((a) => `${a.name} (${formatCentavos(a.balanceCentavos, currency)})`).join(", ")}{t(". Add capital or adjust balance to bring your books up to date.")}
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        <button
          type="button"
          className="chip"
          onClick={() => {
            setModalErr("");
            setCapAmt("");
            setCapNote("");
            setCapAcctId(overview?.accounts[0]?.id ?? 0);
            setModal("addCapital");
          }}
        >
          
          {t("+ Add capital")}
        </button>
      </div>
      <ErrorBanner message={error} />
      {delNotice ? <Note>{delNotice}</Note> : null}

      <SectionLabel>{t("Balances")}</SectionLabel>
      <div className="card">
        {overview.accounts.map((a) => (
          <KV
            key={a.id}
            k={a.name + " (" + accountKindLabel(a.kind) + ")"}
            v={formatCentavos(a.balanceCentavos, currency)}
          />
        ))}
        <KV k={t("Total")} v={formatCentavos(total, currency)} strong />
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
          
          {t("Transfer between accounts")}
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
            
            {t("Adjust balance")}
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
            
            {t("+ Add account")}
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
          
          {t("Delete an account")}
        </button>

      {overview.transfers.filter((tr) => tr.status === "posted").length > 0 ? (
        <>
          <SectionLabel>{t("Recent transfers")}</SectionLabel>
          <div className="card">
            {overview.transfers
              .filter((tr) => tr.status === "posted")
              .slice(0, 10)
              .map((tr) => (
                <div key={tr.id} className="row-btn static">
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {tr.fromAccountName} → {tr.toAccountName}
                    </div>
                    <div className="muted">
                      {tr.localDate}
                      {tr.feeCentavos > 0 ? " · " + t("Fee") + " " + formatCentavos(tr.feeCentavos, currency) : ""}
                      {tr.note ? " · " + tr.note : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong>{formatCentavos(tr.amountCentavos, currency)}</strong>
                    <button
                      type="button"
                      className="chip"
                      disabled={busy}
                      onClick={() => openCorrectTransfer(tr)}
                    >
                      
                      {t("Correct")}
                    </button>
                    <button
                      type="button"
                      className="chip"
                      disabled={busy}
                      onClick={() => void openVoidTransfer(tr.id)}
                    >
                      
                      {t("Void")}
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </>
      ) : null}

      <SectionLabel>{t("History")}</SectionLabel>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <button
          type="button"
          className={filterAccountId === null ? "chip active" : "chip"}
          onClick={() => setFilterAccountId(null)}
        >
          
          {t("All")}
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
        <Note>{t("No money movements recorded yet.")}</Note>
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
          title={t("Transfer between accounts")}
          subtitle={t("Moving money between Cash, GCash, Maya, and Bank is neither a sale nor an expense. Any fee is logged as a Transfer fees expense.")}
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleTransfer(e)}>
            <label className="field-label">
              
              {t("From account")}
              <select className="field-input" value={fromId} onChange={(e) => setFromId(Number(e.target.value))}>
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              
              {t("To account")}
              <select className="field-input" value={toId} onChange={(e) => setToId(Number(e.target.value))}>
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              
              {t("Amount")}
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={trAmount} placeholder="e.g. 1000" autoFocus onChange={(e) => setTrAmount(e.target.value)} />
            </label>
            <label className="field-label">
              
              {t("Transfer fee (optional, deducted from sender)")}
              <input className="field-input" type="number" min={0} step="0.01" inputMode="decimal" value={trFee} placeholder="0" onChange={(e) => setTrFee(e.target.value)} />
            </label>
            <label className="field-label">
              
              {t("Note (optional)")}
              <input className="field-input" type="text" value={trNote} placeholder={t("e.g. Cash out for change")} onChange={(e) => setTrNote(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>{t("Cancel")}</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? t("Saving...") : t("Save transfer")}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "adjust" ? (
        <ModalSheet
          title={t("Adjust account balance")}
          subtitle={t("Enter the actual counted balance. Recorded as an adjustment, not income or expense.")}
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleAdjust(e)}>
            <label className="field-label">
              
              {t("Account")}
              <select className="field-input" value={adjAcctId} onChange={(e) => setAdjAcctId(Number(e.target.value))}>
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatCentavos(a.balanceCentavos, currency)})</option>)}
              </select>
            </label>
            <label className="field-label">
              
              {t("Actual counted balance")}
              <input className="field-input" type="number" step="0.01" inputMode="decimal" value={adjCounted} autoFocus onChange={(e) => setAdjCounted(e.target.value)} />
            </label>
            <label className="field-label">
              
              {t("Reason (required)")}
              <input className="field-input" type="text" value={adjReason} placeholder={t("e.g. Starting cash count")} onChange={(e) => setAdjReason(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>{t("Cancel")}</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? t("Saving...") : t("Save adjustment")}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "deleteAccount" ? (
        <ModalSheet
          title={t("Delete an account")}
          subtitle={t("An account that was never used is removed. One with history is hidden, and its past records keep its name.")}
          onClose={() => setModal(null)}
        >
          <form onSubmit={(e) => void handleDeleteAccount(e)}>
            <label className="field-label">
              
              {t("Account")}
              <select className="field-input" value={delAcctId} onChange={(e) => setDelAcctId(Number(e.target.value))}>
                {overview.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatCentavos(a.balanceCentavos, currency)})
                  </option>
                ))}
              </select>
            </label>
            <Note>
              
              {t("The balance must be zero first: transfer or settle it. At least one account always stays.")}
            </Note>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>
                
                {t("Cancel")}
              </button>
              <button type="submit" className="big-btn danger" disabled={busy || !delAcctId}>
                {busy ? t("Deleting...") : t("Delete account")}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {modal === "addAccount" ? (
        <ModalSheet title={t("Add account")} subtitle={t("Add another cash box, e-wallet, or bank account.")} onClose={() => setModal(null)}>
          <form onSubmit={(e) => void handleAddAccount(e)}>
            <label className="field-label">
              
              {t("Account name")}
              <input className="field-input" type="text" value={acctName} placeholder={t("e.g. OwnBank")} autoFocus onChange={(e) => setAcctName(e.target.value)} />
            </label>
            <label className="field-label">
              
              {t("Kind")}
              <select className="field-input" value={acctKind} onChange={(e) => setAcctKind(e.target.value as "cash" | "ewallet" | "bank")}>
                <option value="cash">{t("Cash")}</option>
                <option value="ewallet">{t("E-wallet")}</option>
                <option value="bank">{t("Bank")}</option>
              </select>
            </label>
            <label className="field-label">
              
              {t("Opening balance (optional)")}
              <input className="field-input" type="number" step="0.01" inputMode="decimal" value={acctOpening} placeholder="0" onChange={(e) => setAcctOpening(e.target.value)} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setModal(null)} disabled={busy}>{t("Cancel")}</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? t("Saving...") : t("Add account")}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
      {modal === "addCapital" && overview ? (
        <ModalSheet title={t("Add capital")} subtitle={t("Record money added into a business account.")} onClose={() => setModal(null)}>
          <form onSubmit={(e) => void handleAddCapital(e)}>
            <label className="field-label">
              
              {t("Account")}
              <select className="field-input" value={capAcctId} onChange={(e) => setCapAcctId(Number(e.target.value))}>
                {overview.accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({formatCentavos(a.balanceCentavos, currency)})</option>
                ))}
              </select>
            </label>
            <label className="field-label">
              
              {t("Amount (")}{currency})
              <input className="field-input" inputMode="decimal" value={capAmt} autoFocus onChange={(e) => setCapAmt(e.target.value)} placeholder="0.00" />
            </label>
            <label className="field-label">
              
              {t("Note (optional)")}
              <input className="field-input" value={capNote} onChange={(e) => setCapNote(e.target.value)} placeholder={t("e.g. Starting cash")} />
            </label>
            <ErrorBanner message={modalErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" disabled={busy} onClick={() => setModal(null)}>{t("Cancel")}</button>
              <button type="submit" className="big-btn primary" disabled={busy}>{busy ? t("Saving...") : t("Save capital")}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {editTr && overview ? (
        <ModalSheet title={t("Correct transfer")} subtitle={t("Preview balance changes before saving.")} onClose={() => setEditTr(null)}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <ErrorBanner message={etErr} />
            <label className="field-label">
              <span>{t("From account")}</span>
              <select className="field-input" value={etFrom} onChange={(e) => { setEtFrom(Number(e.target.value)); setEtPreview(null); }}>
                {!overview.accounts.some((a) => a.id === etFrom) ? (
                  <option value={etFrom}>{editTr.fromAccountName}  {t("(archived)")}</option>
                ) : null}
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="field-label">
              <span>{t("To account")}</span>
              <select className="field-input" value={etTo} onChange={(e) => { setEtTo(Number(e.target.value)); setEtPreview(null); }}>
                {!overview.accounts.some((a) => a.id === etTo) ? (
                  <option value={etTo}>{editTr.toAccountName}  {t("(archived)")}</option>
                ) : null}
                {overview.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label className="field-label">
                <span>{t("Amount (")}{currency})</span>
                <input className="field-input" inputMode="decimal" value={etAmt} onChange={(e) => { setEtAmt(e.target.value); setEtPreview(null); }} />
              </label>
              <label className="field-label">
                <span>{t("Fee (")}{currency})</span>
                <input className="field-input" inputMode="decimal" value={etFee} onChange={(e) => { setEtFee(e.target.value); setEtPreview(null); }} placeholder="0" />
              </label>
            </div>
            <label className="field-label">
              <span>{t("Date")}</span>
              <input type="date" className="field-input" value={etDate} onChange={(e) => { setEtDate(e.target.value); setEtPreview(null); }} />
            </label>
            <label className="field-label">
              <span>{t("Note")}</span>
              <input className="field-input" value={etNote} onChange={(e) => { setEtNote(e.target.value); setEtPreview(null); }} />
            </label>
            <label className="field-label">
              <span>{t("Reason (optional)")}</span>
              <input className="field-input" value={etReason} onChange={(e) => setEtReason(e.target.value)} />
            </label>
            {etPreview ? <CorrectionPreviewBox preview={etPreview} currency={currency} /> : null}
            <div className="row-actions">
              <button type="button" className="big-btn" disabled={busy} onClick={() => setEditTr(null)}>{t("Cancel")}</button>
              {!etPreview ? (
                <button type="button" className="big-btn primary" disabled={busy} onClick={() => void runCorrectTransfer(true)}>{busy ? t("Checking...") : t("Preview changes")}</button>
              ) : (
                <button type="button" className="big-btn primary" disabled={busy} onClick={() => void runCorrectTransfer(false)}>{busy ? t("Saving...") : t("Save correction")}</button>
              )}
            </div>
          </div>
        </ModalSheet>
      ) : null}

      {voidTrId !== null ? (
        <ModalSheet title={t("Void this transfer?")} subtitle={t("Reverses the transfer and any transfer fee.")} onClose={() => setVoidTrId(null)}>
          {voidTrWarns.length > 0 ? (
            <div className="warn-banner" style={{ marginTop: 10 }}>
              <strong>{t("Heads up:")}</strong>  {t("Voiding will make")}{" "}
              {voidTrWarns.map((w) => t("{0} negative ({1})", { "0": w.accountName, "1": formatCentavos(w.afterBalanceCentavos, currency) })).join(", ")}.
            </div>
          ) : null}
          <div className="row-actions" style={{ marginTop: 14 }}>
            <button type="button" className="big-btn" disabled={busy} onClick={() => setVoidTrId(null)}>{t("Cancel")}</button>
            <button type="button" className="big-btn danger" disabled={busy} onClick={() => void confirmVoidTransfer()}>{busy ? t("Voiding...") : t("Confirm void")}</button>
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
            void load();
            onMutated();
          }}
        />
      ) : null}
    </div>
  );
}
