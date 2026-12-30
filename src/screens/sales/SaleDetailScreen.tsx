import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CorrectionPreviewBox } from "../../components/CorrectionPreviewBox";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { correctCreditPayment, type CorrectionResult } from "../../ipc/corrections";
import { checkVoidBalanceImpact, type VoidBalanceWarning } from "../../ipc/finance";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { centavosToInput, parseMoneyToCentavos } from "../../ipc/inventory";
import { collectCreditPayment, getSaleDetail, shareReceiptText, voidSale, type SaleDetail } from "../../ipc/sales";
import { useI18n } from "../../i18n";

export function SaleDetailScreen({
  businessId,
  saleId,
  currency,
  accounts,
  onMutated,
  onOpenSale,
  onStartCorrectSale,
}: {
  businessId: number;
  saleId: number;
  currency: string;
  accounts: Account[];
  onMutated: () => void;
  onOpenSale?: (saleId: number) => void;
  onStartCorrectSale?: (sale: SaleDetail) => void;
}) {
  const { t } = useI18n();
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [shareNote, setShareNote] = useState("");
  const [showVoid, setShowVoid] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState("");
  const [voidWarnings, setVoidWarnings] = useState<VoidBalanceWarning[]>([]);
  const [insufficient, setInsufficient] = useState<{ message: string; details: InsufficientFundsDetails } | null>(null);

  // Credit payment correction modal state
  const [editColOrigAcctName, setEditColOrigAcctName] = useState("");
  const [editColId, setEditColId] = useState<number | null>(null);
  const [editColCancelOnly, setEditColCancelOnly] = useState(false);
  const [editColAmount, setEditColAmount] = useState("");
  const [editColAccountId, setEditColAccountId] = useState<number>(accounts[0]?.id ?? 0);
  const [editColDate, setEditColDate] = useState("");
  const [editColNote, setEditColNote] = useState("");
  const [editColReason, setEditColReason] = useState("");
  const [editColPreview, setEditColPreview] = useState<CorrectionResult | null>(null);
  const [editColErr, setEditColErr] = useState("");
  const [editColReqId, setEditColReqId] = useState("");
  const [showCollect, setShowCollect] = useState(false);
  const [collectAmount, setCollectAmount] = useState("");
  const [collectAccountId, setCollectAccountId] = useState<number>(accounts[0]?.id ?? 0);
  const [collectNote, setCollectNote] = useState("");
  const [collectError, setCollectError] = useState("");

  const handleCollect = async (e: FormEvent) => {
    e.preventDefault();
    await runLocked(async () => {
      setCollectError("");
      const amount = parseMoneyToCentavos(collectAmount);
      if (amount === null || amount <= 0) {
        setCollectError(t("Enter a payment amount greater than zero."));
        return;
      }
      try {
        const updated = await collectCreditPayment({
          businessId,
          saleId,
          accountId: collectAccountId,
          amountCentavos: amount,
          note: collectNote.trim() || null,
        });
        setSale(updated);
        setShowCollect(false);
        onMutated();
      } catch (err) {
        setCollectError(extractErrorMessage(err));
      }
    });
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await getSaleDetail(businessId, saleId);
      setSale(data);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [businessId, saleId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleShareReceipt = async () => {
    if (!sale) return;
    setShareNote("");
    try {
      const res = await shareReceiptText(t("Receipt #") + String(sale.receiptNo), sale.receiptText);
      if (res.shared) {
        setShareNote(t("Opened share sheet."));
        return;
      }
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({
          title: t("Receipt #") + String(sale.receiptNo),
          text: sale.receiptText,
        });
        setShareNote(t("Receipt shared."));
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(sale.receiptText);
        setShareNote(t("Receipt copied to clipboard."));
        return;
      }
      setShareNote(t("Copy the receipt text below to share it."));
    } catch {
      setShareNote(t("Copy the receipt text below to share it."));
    }
  };

  const handleVoid = async (e: FormEvent) => {
    e.preventDefault();
    await runLocked(async () => {
      setVoidError("");
      try {
        const updated = await voidSale(businessId, saleId, voidReason);
        setSale(updated);
        setShowVoid(false);
        onMutated();
      } catch (err) {
        setVoidError(extractErrorMessage(err));
      }
    });
  };

  const openVoidModal = async () => {
    setVoidError("");
    setVoidReason("");
    setVoidWarnings([]);
    setShowVoid(true);
    try {
      const warns = await checkVoidBalanceImpact(businessId, "sales", saleId);
      setVoidWarnings(warns);
    } catch {
      // Non-fatal
    }
  };

  const openCorrectCollection = (c: SaleDetail["collections"][number]) => {
    setEditColOrigAcctName(c.accountName);
    setEditColId(c.id);
    setEditColCancelOnly(false);
    setEditColAmount(centavosToInput(c.amountCentavos));
    setEditColAccountId(c.accountId);
    setEditColDate(c.localDate);
    setEditColNote(c.note ?? "");
    setEditColReason("");
    setEditColPreview(null);
    setEditColErr("");
    setEditColReqId("col-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8));
  };

  const runCorrectCollection = async (dryRun: boolean) => {
    if (editColId === null) return;
    setEditColErr("");
    const amt = editColCancelOnly ? undefined : parseMoneyToCentavos(editColAmount);
    if (!editColCancelOnly && (amt === null || amt === undefined || amt <= 0)) {
      setEditColErr(t("Enter a valid payment amount greater than zero."));
      return;
    }
    await runLocked(async () => {
      try {
        const res = await correctCreditPayment({
          businessId,
          creditPaymentId: editColId,
          cancelOnly: editColCancelOnly,
          accountId: editColCancelOnly ? undefined : editColAccountId,
          amountCentavos: amt ?? undefined,
          note: editColCancelOnly ? undefined : editColNote.trim() || undefined,
          localDate: editColCancelOnly ? undefined : editColDate || undefined,
          reason: editColReason.trim() || undefined,
          requestId: editColReqId,
          dryRun,
        });
        if (dryRun) {
          setEditColPreview(res);
        } else {
          setEditColId(null);
          onMutated();
          await load();
        }
      } catch (e) {
        const inf = extractInsufficientFunds(e);
        if (inf) setInsufficient(inf);
        else setEditColErr(extractErrorMessage(e));
      }
    });
  };

  if (loading) return <div className="screen-pad muted">{t("Loading sale...")}</div>;
  if (!sale) return <div className="screen-pad"><ErrorBanner message={error || t("Sale not found.")} /></div>;

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>{t("Receipt #")}{sale.receiptNo}</div>
        <span
          className="status-badge"
          style={
            sale.status === "voided"
              ? { background: "var(--danger-bg)", color: "var(--danger)" }
              : undefined
          }
        >
          {sale.status === "voided"
            ? t("VOIDED")
            : sale.isCredit && sale.balanceCentavos > 0
            ? t("PENDING PAYMENT")
            : t("Posted")}
        </span>
      </div>
      <div className="muted">
        {sale.localDate}
        {sale.correctedFromReceiptNo ? t(" · corrected from #{0}", { "0": sale.correctedFromReceiptNo }) : ""}
        {sale.note ? " · " + sale.note : ""}
      </div>
      {sale.replacedByReceiptNo ? (
        <button
          type="button"
          className="warn-banner"
          style={{ width: "100%", textAlign: "left", marginTop: 8, cursor: "pointer" }}
          onClick={() => {
            if (sale.replacedBySaleId && onOpenSale) onOpenSale(sale.replacedBySaleId);
          }}
        >
          
          {t("This receipt was corrected and replaced by")} <strong>{t("Receipt #")}{sale.replacedByReceiptNo}</strong> ›
        </button>
      ) : null}

      {sale.status === "voided" ? (
        <Note>
          
          {t("Voided")}{sale.voidReason ? ": " + sale.voidReason : ""}{t(". Stock and all account movements have been reversed.")}
        </Note>
      ) : null}

      <SectionLabel>{t("Items")}</SectionLabel>
      <div className="card">
        {sale.items.map((it) => (
          <div key={it.id} className="row-btn static">
            <div>
              <div style={{ fontWeight: 600 }}>{it.productName} × {it.qty}</div>
              <div className="muted">
                {formatCentavos(it.unitPriceCentavos, currency)}  {t("each · Cost")} {formatCentavos(it.cogsCentavos, currency)}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontWeight: 600 }}>{formatCentavos(it.lineTotalCentavos, currency)}</div>
              <div className="muted">{t("Tubo")} {formatCentavos(it.profitCentavos, currency)}</div>
            </div>
          </div>
        ))}
      </div>

      <SectionLabel>{t("Totals & profit")}</SectionLabel>
      <div className="card">
        <KV k={t("Subtotal")} v={formatCentavos(sale.subtotalCentavos, currency)} />
        {sale.discountCentavos > 0 ? (
          <KV k={t("Discount")} v={"−" + formatCentavos(sale.discountCentavos, currency)} />
        ) : null}
        <KV k={t("Sale total")} v={formatCentavos(sale.totalCentavos, currency)} strong />
        <KV k={t("Cost of items sold (COGS)")} v={formatCentavos(sale.cogsCentavos, currency)} />
        <KV k={t("Profit (tubo)")} v={formatCentavos(sale.profitCentavos, currency)} strong />
      </div>

      {sale.isCredit ? (
        <>
          <SectionLabel>{t("Pending payment (utang)")}</SectionLabel>
          <div className="card">
            <KV k={t("Customer")} v={sale.customerName ?? "—"} strong />
            {sale.dueDate ? <KV k={t("Due date")} v={sale.dueDate} /> : null}
            <KV k={t("Paid so far")} v={formatCentavos(sale.paidCentavos, currency)} />
            <KV
              k={t("Still owed")}
              v={formatCentavos(sale.status === "voided" ? 0 : sale.balanceCentavos, currency)}
              strong
            />
            {sale.collections.length > 0 ? (
              <>
                <div className="muted" style={{ marginTop: 8 }}>{t("Collected payments")}</div>
                {sale.collections.map((c) => (
                  <div key={c.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 0", borderTop: "1px solid var(--border-subtle)" }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13 }}>
                        {c.localDate} · {c.accountName}
                        {c.status === "voided" ? t(" (voided)") : ""}
                      </div>
                      {c.note ? <div className="muted" style={{ fontSize: 12 }}>{c.note}</div> : null}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <strong>{formatCentavos(c.amountCentavos, currency)}</strong>
                      {c.status === "posted" && sale.status === "posted" ? (
                        <button type="button" className="chip" onClick={() => openCorrectCollection(c)}>
                          
                          {t("Correct")}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </>
            ) : null}
          </div>
          {sale.status !== "voided" && sale.balanceCentavos > 0 ? (
            <button
              type="button"
              className="big-btn primary"
              style={{ marginTop: 10 }}
              onClick={() => {
                setCollectError("");
                setCollectNote("");
                setCollectAmount(centavosToInput(sale.balanceCentavos));
                if (!accounts.some((a) => a.id === collectAccountId) && accounts[0]) {
                  setCollectAccountId(accounts[0].id);
                }
                setShowCollect(true);
              }}
            >
              
              {t("Collect payment ·")} {formatCentavos(sale.balanceCentavos, currency)}  {t("owed")}
            </button>
          ) : null}
        </>
      ) : null}

      <SectionLabel>{t("Payment & account effect")}</SectionLabel>
      <div className="card">
        {sale.payments.length === 0 ? <div className="muted">{t("No payment received at sale time.")}</div> : null}
        {sale.payments.map((p) => (
          <KV key={p.accountId} k={(sale.isCredit ? t("Down payment in") : t("Received in")) + " " + p.accountName} v={formatCentavos(p.amountCentavos, currency)} />
        ))}
        {sale.changeCentavos > 0 ? (
          <KV
            k={t("Change (sukli) from") + " " + (sale.changeAccountName ?? t("Account"))}
            v={"−" + formatCentavos(sale.changeCentavos, currency)}
          />
        ) : null}
        {sale.accountEffects.map((e) => (
          <KV
            key={"net-" + String(e.accountId)}
            k={t("Net") + " " + e.accountName}
            v={(e.netCentavos > 0 ? "+" : "") + formatCentavos(e.netCentavos, currency)}
            strong
          />
        ))}
      </div>

      <div className="stack" style={{ marginTop: 14 }}>
        <button type="button" className="big-btn primary" onClick={() => void handleShareReceipt()}>
          
          {t("Share / copy receipt")}
        </button>
        {sale.status !== "voided" ? (
          <>
            <button
              type="button"
              className="big-btn"
              onClick={() => onStartCorrectSale?.(sale)}
            >
              
              {t("Correct sale")}
            </button>
            <button
              type="button"
              className="big-btn danger"
              onClick={() => void openVoidModal()}
            >
              
              {t("Void sale")}
            </button>
          </>
        ) : null}
      </div>

      {shareNote ? <Note>{shareNote}</Note> : null}

      <SectionLabel>{t("Plain-text receipt")}</SectionLabel>
      <pre
        className="card"
        style={{
          padding: 12,
          margin: 0,
          fontSize: 13,
          whiteSpace: "pre-wrap",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        }}
      >
        {sale.receiptText}
      </pre>

      {showCollect ? (
        <ModalSheet
          title={t("Collect payment")}
          subtitle={t("Still owed: {0}. Partial payments are allowed.", { "0": formatCentavos(sale.balanceCentavos, currency) })}
          onClose={() => setShowCollect(false)}
        >
          <form onSubmit={(e) => void handleCollect(e)}>
            <label className="field-label">
              
              {t("Amount received")}
              <input
                className="field-input"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={collectAmount}
                autoFocus
                onChange={(e) => setCollectAmount(e.target.value)}
              />
            </label>
            <label className="field-label">
              
              {t("Received in account")}
              <select
                className="field-input"
                value={collectAccountId}
                onChange={(e) => setCollectAccountId(Number(e.target.value))}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              
              {t("Note (optional)")}
              <input className="field-input" type="text" value={collectNote} onChange={(e) => setCollectNote(e.target.value)} />
            </label>
            <ErrorBanner message={collectError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowCollect(false)} disabled={busy}>
                
                {t("Cancel")}
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? t("Saving...") : t("Save payment")}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {showVoid ? (
        <ModalSheet
          title={t("Void this sale?")}
          subtitle={t("Voiding restores stock and reverses every payment and change (sukli) entry.")}
          onClose={() => setShowVoid(false)}
        >
          <form onSubmit={(e) => void handleVoid(e)}>
            {voidWarnings.length > 0 ? (
              <div className="warn-banner" style={{ marginBottom: 10 }}>
                <strong>{t("Heads up:")}</strong>  {t("Voiding this sale will make")}{" "}
                {voidWarnings
                  .map((w) => t("{0} negative ({1})", { "0": w.accountName, "1": formatCentavos(w.afterBalanceCentavos, currency) }))
                  .join(", ")}
                
                {t(". You can still void if this is the right fix.")}
              </div>
            ) : null}
            <label className="field-label">
              
              {t("Reason (required)")}
              <input
                className="field-input"
                type="text"
                value={voidReason}
                placeholder={t("e.g. Wrong item, customer cancelled")}
                autoFocus
                onChange={(e) => setVoidReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={voidError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowVoid(false)} disabled={busy}>
                
                {t("Cancel")}
              </button>
              <button type="submit" className="big-btn danger" disabled={busy}>
                {busy ? t("Voiding...") : t("Confirm void")}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
      {editColId !== null ? (
        <ModalSheet
          title={t("Correct collected payment")}
          subtitle={t("Edit this single payment or cancel it without voiding the whole sale.")}
          onClose={() => setEditColId(null)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <ErrorBanner message={editColErr} />
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className={!editColCancelOnly ? "chip active" : "chip"}
                onClick={() => { setEditColCancelOnly(false); setEditColPreview(null); }}
              >
                
                {t("Edit payment")}
              </button>
              <button
                type="button"
                className={editColCancelOnly ? "chip active" : "chip"}
                onClick={() => { setEditColCancelOnly(true); setEditColPreview(null); }}
              >
                
                {t("Cancel payment")}
              </button>
            </div>
            {!editColCancelOnly ? (
              <>
                <label className="field-label">
                  <span>{t("Amount (")}{currency})</span>
                  <input className="field-input" inputMode="decimal" value={editColAmount} onChange={(e) => { setEditColPreview(null); setEditColAmount(e.target.value); }} />
                </label>
                <label className="field-label">
                  <span>{t("Account")}</span>
                  <select className="field-input" value={editColAccountId} onChange={(e) => { setEditColPreview(null); setEditColAccountId(Number(e.target.value)); }}>
                    {!accounts.some((a) => a.id === editColAccountId) ? (
                      <option value={editColAccountId}>{editColOrigAcctName || t("Account")}  {t("(archived)")}</option>
                    ) : null}
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                <label className="field-label">
                  <span>{t("Date")}</span>
                  <input type="date" className="field-input" value={editColDate} onChange={(e) => { setEditColPreview(null); setEditColDate(e.target.value); }} />
                </label>
                <label className="field-label">
                  <span>{t("Note")}</span>
                  <input className="field-input" value={editColNote} onChange={(e) => { setEditColPreview(null); setEditColNote(e.target.value); }} />
                </label>
              </>
            ) : null}
            <label className="field-label">
              <span>{t("Reason (optional)")}</span>
              <input className="field-input" value={editColReason} onChange={(e) => setEditColReason(e.target.value)} placeholder={t("e.g. Wrong account or duplicate")} />
            </label>

            {editColPreview ? <CorrectionPreviewBox preview={editColPreview} currency={currency} /> : null}

            <div className="row-actions">
              <button type="button" className="big-btn" disabled={busy} onClick={() => setEditColId(null)}>
                
                {t("Cancel")}
              </button>
              {!editColPreview ? (
                <button type="button" className="big-btn primary" disabled={busy} onClick={() => void runCorrectCollection(true)}>
                  {busy ? t("Checking...") : t("Preview changes")}
                </button>
              ) : (
                <button type="button" className={editColCancelOnly ? "big-btn danger" : "big-btn primary"} disabled={busy} onClick={() => void runCorrectCollection(false)}>
                  {busy ? t("Saving...") : editColCancelOnly ? t("Cancel payment") : t("Save correction")}
                </button>
              )}
            </div>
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
