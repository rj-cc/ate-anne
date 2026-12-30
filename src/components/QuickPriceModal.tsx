import { useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet, useSubmitLock } from "./Ui";
import { extractErrorMessage } from "../ipc/business";
import { parseMoneyToCentavos, updateProductPrice, type Product } from "../ipc/inventory";
import { useI18n } from "../i18n";
import { formatMarginSummary, formatPriceWithUnit } from "../utils/units";

export function QuickPriceModal({
  businessId,
  product,
  currency,
  onSaved,
  onClose,
}: {
  businessId: number;
  product: Product;
  currency: string;
  onSaved: (updated: Product) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [priceStr, setPriceStr] = useState((product.defaultPriceCentavos / 100).toString());
  const [error, setError] = useState("");
  const { busy, runLocked } = useSubmitLock();

  const parsedPrice = parseMoneyToCentavos(priceStr);
  const unitSuffix = product.sellMode === "kilo" ? "/kg" : "/pc";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (parsedPrice === null || parsedPrice < 0) {
      setError(t("Enter a valid selling price (0 or higher)."));
      return;
    }
    await runLocked(async () => {
      setError("");
      try {
        const updated = await updateProductPrice(businessId, product.id, parsedPrice);
        onSaved(updated);
      } catch (err) {
        setError(extractErrorMessage(err));
      }
    });
  };

  return (
    <ModalSheet
      title={t("Change selling price")}
      subtitle={product.name}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)}>
        <div className="card" style={{ marginBottom: 10 }}>
          <div className="kv-row">
            <span className="muted">{t("Current selling price")}</span>
            <strong>{formatPriceWithUnit(product.defaultPriceCentavos, currency, product.sellMode)}</strong>
          </div>
          <div className="kv-row">
            <span className="muted">{t("Average cost")}</span>
            <strong>
              {product.stockQty > 0
                ? formatPriceWithUnit(product.avgCostCentavos, currency, product.sellMode)
                : "—"}
            </strong>
          </div>
          {parsedPrice !== null && product.stockQty > 0 ? (
            <div className="kv-row">
              <span className="muted">{t("Estimated margin")}</span>
              <strong
                style={{
                  color: parsedPrice < product.avgCostCentavos ? "var(--danger, #b91c1c)" : "var(--ok, #15803d)",
                }}
              >
                {formatMarginSummary(parsedPrice, product.avgCostCentavos, currency, product.sellMode)}
              </strong>
            </div>
          ) : null}
        </div>

        <label className="field-label">
          {t("New selling price")} ({currency}{unitSuffix})
          <input
            className="field-input"
            type="text"
            inputMode="decimal"
            value={priceStr}
            autoFocus
            onChange={(e) => setPriceStr(e.target.value)}
          />
        </label>

        <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
          {t("Only affects future sales. Stock cost and past receipts stay the same.")}
        </div>

        <ErrorBanner message={error} />
        <div className="row-actions">
          <button type="button" className="big-btn" onClick={onClose} disabled={busy}>
            {t("Cancel")}
          </button>
          <button type="submit" className="big-btn primary" disabled={busy}>
            {busy ? t("Saving...") : t("Update price")}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
