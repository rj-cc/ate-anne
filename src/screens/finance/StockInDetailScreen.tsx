import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { checkVoidBalanceImpact, getStockInDetail, voidStockIn, type StockInDetail, type VoidBalanceWarning } from "../../ipc/finance";

export function StockInDetailScreen({
  businessId,
  stockInId,
  currency,
  onMutated,
  onStartCorrectStockIn,
}: {
  businessId: number;
  stockInId: number;
  currency: string;
  accounts?: Account[];
  onMutated: () => void;
  onOpenStockIn?: (id: number) => void;
  onStartCorrectStockIn?: (detail: StockInDetail) => void;
}) {
  const [detail, setDetail] = useState<StockInDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [showVoid, setShowVoid] = useState(false);
  const [reason, setReason] = useState("");
  const [voidErr, setVoidErr] = useState("");
  const [voidWarnings, setVoidWarnings] = useState<VoidBalanceWarning[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setDetail(await getStockInDetail(businessId, stockInId));
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [businessId, stockInId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openVoid = async () => {
    setVoidErr("");
    setReason("");
    setVoidWarnings([]);
    setShowVoid(true);
    try {
      setVoidWarnings(await checkVoidBalanceImpact(businessId, "stock_ins", stockInId));
    } catch {
      // Non-fatal
    }
  };

  const handleVoid = async (e: FormEvent) => {
    e.preventDefault();
    await runLocked(async () => {
      setVoidErr("");
      try {
        const updated = await voidStockIn(businessId, stockInId, reason);
        setDetail(updated);
        setShowVoid(false);
        onMutated();
      } catch (err) {
        setVoidErr(extractErrorMessage(err));
      }
    });
  };

  if (loading) return <div className="screen-pad muted">Loading stock buy...</div>;
  if (!detail) return <div className="screen-pad"><ErrorBanner message={error || "Not found."} /></div>;

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>Stock buy #{detail.id}</div>
        <span className="status-badge">{detail.status === "voided" ? "VOIDED" : "Posted"}</span>
      </div>
      <div className="muted">
        {detail.localDate} · {detail.isOpening ? detail.accountName : "Paid from " + detail.accountName}
        {detail.supplierNote ? " · " + detail.supplierNote : ""}
      </div>

      {detail.status === "voided" ? (
        <Note>Voided{detail.voidReason ? ": " + detail.voidReason : ""}.</Note>
      ) : null}

      <SectionLabel>Product lines ({detail.lines.length})</SectionLabel>
      <div className="card">
        {detail.lines.map((l) => (
          <div key={l.id} className="row-btn static">
            <div>
              <div style={{ fontWeight: 600 }}>{l.productName} × {l.qty}</div>
              <div className="muted">
                Cost {formatCentavos(l.lineAmountCentavos, currency)}
                {l.shippingShareCentavos > 0
                  ? " + shipping " + formatCentavos(l.shippingShareCentavos, currency)
                  : ""}
              </div>
            </div>
            <strong>{formatCentavos(l.landedCostCentavos, currency)}</strong>
          </div>
        ))}
      </div>

      <SectionLabel>Totals</SectionLabel>
      <div className="card">
        <KV k="Items subtotal" v={formatCentavos(detail.linesTotalCentavos, currency)} />
        <KV k="Shipping fee" v={formatCentavos(detail.shippingCentavos, currency)} />
        <KV k="Total paid" v={formatCentavos(detail.totalCentavos, currency)} strong />
      </div>

      {detail.status !== "voided" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
          <button type="button" className="big-btn" onClick={() => onStartCorrectStockIn?.(detail)}>
            Correct stock buy
          </button>
          <button type="button" className="big-btn danger" onClick={() => void openVoid()}>
            Void stock buy
          </button>
        </div>
      ) : null}

      {showVoid ? (
        <ModalSheet
          title="Void stock buy?"
          subtitle="Reverses the added stock and returns the total to the paying account."
          onClose={() => setShowVoid(false)}
        >
          <form onSubmit={(e) => void handleVoid(e)}>
            {voidWarnings.length > 0 ? (
              <div className="warn-banner" style={{ marginBottom: 10 }}>
                <strong>Heads up:</strong> Voiding this stock buy will make{" "}
                {voidWarnings
                  .map((w) => `${w.accountName} negative (${formatCentavos(w.afterBalanceCentavos, currency)})`)
                  .join(", ")}.
              </div>
            ) : null}
            <label className="field-label">
              Reason (required)
              <input
                className="field-input"
                type="text"
                value={reason}
                placeholder="e.g. Entered wrong amount"
                autoFocus
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={voidErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowVoid(false)} disabled={busy}>Cancel</button>
              <button type="submit" className="big-btn danger" disabled={busy}>{busy ? "Voiding..." : "Confirm void"}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
    </div>
  );
}
