import { formatQtyForInput, parseKgToGrams } from "../utils/units";
import { useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet } from "./Ui";
import { useI18n } from "../i18n";

export interface BusinessFormValues {
  name: string;
  currency: string;
  lowStockDefault: number;
  lowStockKiloDefault: number;
  receiptFooter: string;
}

export function BusinessFormModal({
  mode,
  initial,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  mode: "create" | "edit";
  initial?: Partial<BusinessFormValues>;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (values: BusinessFormValues) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [currency, setCurrency] = useState(initial?.currency ?? "PHP");
  const [lowStock, setLowStock] = useState(String(initial?.lowStockDefault ?? (mode === "create" ? 5 : 0)));
  const [lowStockKilo, setLowStockKilo] = useState(
    formatQtyForInput(initial?.lowStockKiloDefault ?? (mode === "create" ? 1000 : 0), "kilo"),
  );
  const [footer, setFooter] = useState(initial?.receiptFooter ?? "");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsedLow = Number.parseInt(lowStock.trim() || "0", 10);
    const parsedLowKilo = lowStockKilo.trim() === "" ? 0 : (parseKgToGrams(lowStockKilo) ?? -1);
    onSubmit({
      name,
      currency: currency.trim() || "PHP",
      lowStockDefault: Number.isNaN(parsedLow) ? -1 : parsedLow,
      lowStockKiloDefault: parsedLowKilo,
      receiptFooter: footer,
    });
  };

  return (
    <ModalSheet
      title={mode === "create" ? t("Add a business") : t("Edit business")}
      subtitle={
        mode === "create"
          ? t("Each business keeps its own accounts, products, sales, and reports. Starts with Cash, GCash, Maya, and Bank.")
          : t("Update the business name or default settings.")
      }
      onClose={onCancel}
    >
      <form onSubmit={handleSubmit}>
        <label className="field-label">
          
          {t("Business name")}
          <input
            className="field-input"
            type="text"
            value={name}
            placeholder={t("e.g. Tindahan")}
            autoFocus
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="field-label">
          
          {t("Currency code")}
          <input
            className="field-input"
            type="text"
            value={currency}
            placeholder={t("PHP")}
            maxLength={8}
            onChange={(e) => setCurrency(e.target.value)}
          />
        </label>

        <label className="field-label">
          
          {t("Default low-stock warning (pieces)")}
          <input
            className="field-input"
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            value={lowStock}
            onChange={(e) => setLowStock(e.target.value)}
          />
        </label>

        <label className="field-label">
          
          {t("Default low-stock alert for kilo items (kg, 0 to turn off)")}
          <input
            className="field-input"
            type="text"
            inputMode="decimal"
            value={lowStockKilo}
            placeholder="1"
            onChange={(e) => setLowStockKilo(e.target.value)}
          />
        </label>
        <label className="field-label">
          
          {t("Receipt footer (optional)")}
          <input
            className="field-input"
            type="text"
            value={footer}
            placeholder={t("e.g. Thank you for your purchase")}
            onChange={(e) => setFooter(e.target.value)}
          />
        </label>

        <ErrorBanner message={error} />

        <div className="row-actions">
          <button type="button" className="big-btn" onClick={onCancel} disabled={busy}>
            
            {t("Cancel")}
          </button>
          <button type="submit" className="big-btn primary" disabled={busy}>
            {busy ? t("Saving...") : mode === "create" ? t("Create business") : t("Save changes")}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
