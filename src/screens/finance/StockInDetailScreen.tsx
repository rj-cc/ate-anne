import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { formatQty } from "../../utils/units";
import { checkVoidBalanceImpact, getStockInDetail, voidStockIn, type StockInDetail, type VoidBalanceWarning } from "../../ipc/finance";
import { useI18n } from "../../i18n";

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
  const { t } = useI18n();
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

  if (loading) return <div className="screen-pad muted">{t("Loading stock buy...")}</div>;
  if (!detail) return <div className="screen-pad"><ErrorBanner message={error || t("Not found.")} /></div>;

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>{t("Stock buy #")}{detail.id}</div>
        <span className="status-badge">{detail.status === "voided" ? t("VOIDED") : t("Posted")}</span>
      </div>
      <div className="muted">
        {detail.localDate} · {detail.isOpening ? detail.accountName : t("Paid from") + " " + detail.accountName}
        {detail.supplierNote ? " · " + detail.supplierNote : ""}
      </div>

      {detail.status === "voided" ? (
        <Note>{t("Voided")}{detail.voidReason ? ": " + detail.voidReason : ""}.</Note>
      ) : null}

      <SectionLabel>{t("Product lines (")}{detail.lines.length})</SectionLabel>
      <div className="card">
        {detail.lines.map((l) => (
          <div key={l.id} className="row-btn static">
            <div>
              <div style={{ fontWeight: 600 }}>{l.productName} · {formatQty(l.qty, l.sellMode ?? "piece")}</div>
              <div className="muted">
                
                {t("Cost")} {formatCentavos(l.lineAmountCentavos, currency)}
                {l.shippingShareCentavos > 0
                  ? " + " + t("shipping") + " " + formatCentavos(l.shippingShareCentavos, currency)
                  : ""}
              </div>
            </div>
            <strong>{formatCentavos(l.landedCostCentavos, currency)}</strong>
          </div>
        ))}
      </div>

      <SectionLabel>{t("Totals")}</SectionLabel>
      <div className="card">
        <KV k={t("Items subtotal")} v={formatCentavos(detail.linesTotalCentavos, currency)} />
        <KV k={t("Shipping fee")} v={formatCentavos(detail.shippingCentavos, currency)} />
        <KV k={t("Total paid")} v={formatCentavos(detail.totalCentavos, currency)} strong />
      </div>

      {detail.status !== "voided" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
          <button type="button" className="big-btn" onClick={() => onStartCorrectStockIn?.(detail)}>
            
            {t("Correct stock buy")}
          </button>
          <button type="button" className="big-btn danger" onClick={() => void openVoid()}>
            
            {t("Void stock buy")}
          </button>
        </div>
      ) : null}

      {showVoid ? (
        <ModalSheet
          title={t("Void stock buy?")}
          subtitle={t("Reverses the added stock and returns the total to the paying account.")}
          onClose={() => setShowVoid(false)}
        >
          <form onSubmit={(e) => void handleVoid(e)}>
            {voidWarnings.length > 0 ? (
              <div className="warn-banner" style={{ marginBottom: 10 }}>
                <strong>{t("Heads up:")}</strong>  {t("Voiding this stock buy will make")}{" "}
                {voidWarnings
                  .map((w) => t("{0} negative ({1})", { "0": w.accountName, "1": formatCentavos(w.afterBalanceCentavos, currency) }))
                  .join(", ")}.
              </div>
            ) : null}
            <label className="field-label">
              
              {t("Reason (required)")}
              <input
                className="field-input"
                type="text"
                value={reason}
                placeholder={t("e.g. Entered wrong amount")}
                autoFocus
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <ErrorBanner message={voidErr} />
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setShowVoid(false)} disabled={busy}>{t("Cancel")}</button>
              <button type="submit" className="big-btn danger" disabled={busy}>{busy ? t("Voiding...") : t("Confirm void")}</button>
            </div>
          </form>
        </ModalSheet>
      ) : null}
    </div>
  );
}
