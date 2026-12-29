import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { centavosToInput, parseMoneyToCentavos } from "../../ipc/inventory";
import { collectCreditPayment, getSaleDetail, shareReceiptText, voidSale, type SaleDetail } from "../../ipc/sales";

export function SaleDetailScreen({
  businessId,
  saleId,
  currency,
  accounts,
  onMutated,
}: {
  businessId: number;
  saleId: number;
  currency: string;
  accounts: Account[];
  onMutated: () => void;
}) {
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [shareNote, setShareNote] = useState("");
  const [showVoid, setShowVoid] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState("");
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
        setCollectError("Enter a payment amount greater than zero.");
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
      const res = await shareReceiptText("Receipt #" + String(sale.receiptNo), sale.receiptText);
      if (res.shared) {
        setShareNote("Opened share sheet.");
        return;
      }
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({
          title: "Receipt #" + String(sale.receiptNo),
          text: sale.receiptText,
        });
        setShareNote("Receipt shared.");
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(sale.receiptText);
        setShareNote("Receipt copied to clipboard.");
        return;
      }
      setShareNote("Copy the receipt text below to share it.");
    } catch {
      setShareNote("Copy the receipt text below to share it.");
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

  if (loading) return <div className="screen-pad muted">Loading sale...</div>;
  if (!sale) return <div className="screen-pad"><ErrorBanner message={error || "Sale not found."} /></div>;

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>Receipt #{sale.receiptNo}</div>
        <span
          className="status-badge"
          style={
            sale.status === "voided"
              ? { background: "var(--danger-bg)", color: "var(--danger)" }
              : undefined
          }
        >
          {sale.status === "voided"
            ? "VOIDED"
            : sale.isCredit && sale.balanceCentavos > 0
            ? "PENDING PAYMENT"
            : "Posted"}
        </span>
      </div>
      <div className="muted">{sale.localDate}{sale.note ? " · " + sale.note : ""}</div>

      {sale.status === "voided" ? (
        <Note>
          Voided{sale.voidReason ? ": " + sale.voidReason : ""}. Stock and all account movements
          have been reversed.
        </Note>
      ) : null}

      <SectionLabel>Items</SectionLabel>
      <div className="card">
        {sale.items.map((it) => (
          <div key={it.id} className="row-btn static">
            <div>
              <div style={{ fontWeight: 600 }}>{it.productName} × {it.qty}</div>
              <div className="muted">
                {formatCentavos(it.unitPriceCentavos, currency)} each · Cost {formatCentavos(it.cogsCentavos, currency)}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontWeight: 600 }}>{formatCentavos(it.lineTotalCentavos, currency)}</div>
              <div className="muted">Tubo {formatCentavos(it.profitCentavos, currency)}</div>
            </div>
          </div>
        ))}
      </div>

      <SectionLabel>Totals &amp; profit</SectionLabel>
      <div className="card">
        <KV k="Subtotal" v={formatCentavos(sale.subtotalCentavos, currency)} />
        {sale.discountCentavos > 0 ? (
          <KV k="Discount" v={"−" + formatCentavos(sale.discountCentavos, currency)} />
        ) : null}
        <KV k="Sale total" v={formatCentavos(sale.totalCentavos, currency)} strong />
        <KV k="Cost of items sold (COGS)" v={formatCentavos(sale.cogsCentavos, currency)} />
        <KV k="Profit (tubo)" v={formatCentavos(sale.profitCentavos, currency)} strong />
      </div>

      {sale.isCredit ? (
        <>
          <SectionLabel>Pending payment (utang)</SectionLabel>
          <div className="card">
            <KV k="Customer" v={sale.customerName ?? "—"} strong />
            {sale.dueDate ? <KV k="Due date" v={sale.dueDate} /> : null}
            <KV k="Paid so far" v={formatCentavos(sale.paidCentavos, currency)} />
            <KV
              k="Still owed"
              v={formatCentavos(sale.status === "voided" ? 0 : sale.balanceCentavos, currency)}
              strong
            />
            {sale.collections.length > 0 ? (
              <>
                <div className="muted" style={{ marginTop: 8 }}>Collected payments</div>
                {sale.collections.map((c) => (
                  <KV
                    key={c.id}
                    k={c.localDate + " · " + c.accountName + (c.note ? " · " + c.note : "") + (c.status === "voided" ? " (voided)" : "")}
                    v={formatCentavos(c.amountCentavos, currency)}
                  />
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
              Collect payment · {formatCentavos(sale.balanceCentavos, currency)} owed
            </button>
          ) : null}
        </>
      ) : null}

      <SectionLabel>Payment &amp; account effect</SectionLabel>
      <div className="card">
        {sale.payments.length === 0 ? <div className="muted">No payment received at sale time.</div> : null}
        {sale.payments.map((p) => (
          <KV key={p.accountId} k={(sale.isCredit ? "Down payment in " : "Received in ") + p.accountName} v={formatCentavos(p.amountCentavos, currency)} />
        ))}
        {sale.changeCentavos > 0 ? (
          <KV
            k={"Change (sukli) from " + (sale.changeAccountName ?? "Account")}
            v={"−" + formatCentavos(sale.changeCentavos, currency)}
          />
        ) : null}
        {sale.accountEffects.map((e) => (
          <KV
            key={"net-" + String(e.accountId)}
            k={"Net " + e.accountName}
            v={(e.netCentavos > 0 ? "+" : "") + formatCentavos(e.netCentavos, currency)}
            strong
          />
        ))}
      </div>

      <div className="stack" style={{ marginTop: 14 }}>
        <button type="button" className="big-btn primary" onClick={() => void handleShareReceipt()}>
          Share / copy receipt
        </button>
        {sale.status !== "voided" ? (
          <button
            type="button"
            className="big-btn danger"
            onClick={() => {
              setVoidError("");
              setVoidReason("");
              setShowVoid(true);
            }}
          >
            Void sale
          </button>
        ) : null}
      </div>

      {shareNote ? <Note>{shareNote}</Note> : null}

      <SectionLabel>Plain-text receipt</SectionLabel>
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
          title="Collect payment"
          subtitle={"Still owed: " + formatCentavos(sale.balanceCentavos, currency) + ". Partial payments are allowed."}
          onClose={() => setShowCollect(false)}
        >
          <form onSubmit={(e) => void handleCollect(e)}>
            <label className="field-label">
              Amount received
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
              Received in account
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
              Note (optional)
              <input className="field-input" type="text" value={collectNote} onChange={(e) => setCollectNote(e.target.value)} />
            </label>
            <ErrorBanner message={collectError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowCollect(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? "Saving..." : "Save payment"}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}

      {showVoid ? (
        <ModalSheet
          title="Void this sale?"
          subtitle="Voiding restores stock and reverses every payment and change (sukli) entry."
          onClose={() => setShowVoid(false)}
        >
          <form onSubmit={(e) => void handleVoid(e)}>
            <label className="field-label">
              Reason (required)
              <input
                className="field-input"
                type="text"
                value={voidReason}
                placeholder="e.g. Wrong item, customer cancelled"
                autoFocus
                onChange={(e) => setVoidReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={voidError} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowVoid(false)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="big-btn danger" disabled={busy}>
                {busy ? "Voiding..." : "Confirm void"}
              </button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
    </div>
  );
}
