import { useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet, formatCentavos } from "./Ui";
import { parseMoneyToCentavos, type Product } from "../ipc/inventory";
import { useI18n } from "../i18n";
import {
  computeKiloLineTotal,
  formatPriceWithUnit,
  formatQty,
  formatQtyForInput,
  gramsForPesoAmount,
  parseKgToGrams,
} from "../utils/units";

export function KiloSaleModal({
  product,
  currency,
  initialGrams,
  initialUnitPriceCentavos,
  initialEnteredByAmount,
  initialLineTotalCentavos,
  onConfirm,
  onQuickPrice,
  onClose,
}: {
  product: Product;
  currency: string;
  initialGrams?: number;
  initialUnitPriceCentavos?: number;
  initialEnteredByAmount?: boolean;
  initialLineTotalCentavos?: number;
  onConfirm: (result: {
    qtyGrams: number;
    unitPriceCentavos: number;
    lineTotalCentavos: number;
    enteredByAmount: boolean;
  }) => void;
  onQuickPrice?: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"weight" | "amount">(initialEnteredByAmount ? "amount" : "weight");
  const pricePerKg = initialUnitPriceCentavos ?? product.defaultPriceCentavos;
  const [weightStr, setWeightStr] = useState(
    initialGrams ? formatQtyForInput(initialGrams, "kilo") : "1",
  );
  const [amountStr, setAmountStr] = useState(
    initialLineTotalCentavos ? (initialLineTotalCentavos / 100).toString() : "100",
  );
  const [error, setError] = useState("");

  const parsedGrams = mode === "weight" ? parseKgToGrams(weightStr) : null;
  const parsedAmount = mode === "amount" ? parseMoneyToCentavos(amountStr) : null;

  const computedGrams =
    mode === "weight"
      ? parsedGrams
      : parsedAmount !== null && parsedAmount > 0
        ? gramsForPesoAmount(parsedAmount, pricePerKg)
        : null;

  const computedTotal =
    mode === "weight"
      ? parsedGrams !== null && parsedGrams > 0
        ? computeKiloLineTotal(parsedGrams, pricePerKg)
        : null
      : parsedAmount;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (computedGrams === null || computedGrams <= 0) {
      setError(
        mode === "weight"
          ? t("Enter a valid weight in kg (up to 3 decimal places).")
          : t("Enter a valid peso amount greater than zero."),
      );
      return;
    }
    if (computedTotal === null || computedTotal < 0) {
      setError(t("Enter a valid amount."));
      return;
    }
    onConfirm({
      qtyGrams: computedGrams,
      unitPriceCentavos: pricePerKg,
      lineTotalCentavos: computedTotal,
      enteredByAmount: mode === "amount",
    });
  };

  return (
    <ModalSheet
      title={product.name}
      subtitle={t("{0} · Stock: {1}", { "0": formatPriceWithUnit(pricePerKg, currency, "kilo"), "1": formatQty(product.stockQty, "kilo") })}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit}>
        <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
          <button
            type="button"
            className={`chip ${mode === "weight" ? "active" : ""}`}
            style={{ flex: 1 }}
            onClick={() => { setMode("weight"); setError(""); }}
          >
            {t("Sell by weight (kg)")}
          </button>
          <button
            type="button"
            className={`chip ${mode === "amount" ? "active" : ""}`}
            style={{ flex: 1 }}
            onClick={() => { setMode("amount"); setError(""); }}
          >
            {t("Sell by amount (₱)")}
          </button>
        </div>

        {mode === "weight" ? (
          <>
            <label className="field-label">
              {t("Weight (kg)")}
              <input
                className="field-input"
                type="text"
                inputMode="decimal"
                value={weightStr}
                placeholder="0.350"
                autoFocus
                onChange={(e) => setWeightStr(e.target.value)}
              />
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              {["0.25", "0.5", "1", "2"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`chip ${weightStr === preset ? "active" : ""}`}
                  onClick={() => setWeightStr(preset)}
                >
                  {preset}  {t("kg")}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <label className="field-label">
              {t("Amount (₱)")}
              <input
                className="field-input"
                type="text"
                inputMode="decimal"
                value={amountStr}
                placeholder="100"
                autoFocus
                onChange={(e) => setAmountStr(e.target.value)}
              />
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              {["50", "100", "200", "500"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`chip ${amountStr === preset ? "active" : ""}`}
                  onClick={() => setAmountStr(preset)}
                >
                  ₱{preset}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="card" style={{ marginBottom: 10 }}>
          <div className="kv-row">
            <span className="muted">{t("Give customer")}</span>
            <strong>{computedGrams ? formatQty(computedGrams, "kilo") : "—"}</strong>
          </div>
          <div className="kv-row">
            <span className="muted">{t("Charge exact")}</span>
            <strong>{computedTotal !== null ? formatCentavos(computedTotal, currency) : "—"}</strong>
          </div>
          {product.stockQty > 0 && computedGrams && computedGrams > product.stockQty ? (
            <div style={{ color: "var(--danger, #b91c1c)", fontSize: 12, marginTop: 4 }}>
              
              {t("Exceeds stock on hand (")}{formatQty(product.stockQty, "kilo")})
            </div>
          ) : null}
        </div>

        {onQuickPrice ? (
          <div style={{ marginBottom: 10 }}>
            <button type="button" className="chip" style={{ marginTop: 8, width: "100%", justifyContent: "center" }} onClick={onQuickPrice}>
              {t("Change selling price")} ({formatPriceWithUnit(product.defaultPriceCentavos, currency, "kilo")})
            </button>
          </div>
        ) : null}

        <ErrorBanner message={error} />
        <div className="row-actions">
          <button type="button" className="big-btn" onClick={onClose}>
            {t("Cancel")}
          </button>
          <button type="submit" className="big-btn primary">
            {initialGrams ? t("Update item") : t("Add to sale")}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
