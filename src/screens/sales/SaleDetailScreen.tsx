import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage } from "../../ipc/business";
import { getSaleDetail, shareReceiptText, voidSale, type SaleDetail } from "../../ipc/sales";

export function SaleDetailScreen({
  businessId,
  saleId,
  currency,
  onMutated,
}: {
  businessId: number;
  saleId: number;
  currency: string;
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
          {sale.status === "voided" ? "VOIDED" : "Posted"}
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

      <SectionLabel>Payment &amp; account effect</SectionLabel>
      <div className="card">
        {sale.payments.map((p) => (
          <KV key={p.accountId} k={"Received in " + p.accountName} v={formatCentavos(p.amountCentavos, currency)} />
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
