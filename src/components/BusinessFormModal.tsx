import { useState, type FormEvent } from "react";
import { ErrorBanner, ModalSheet } from "./Ui";

export interface BusinessFormValues {
  name: string;
  currency: string;
  lowStockDefault: number;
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
  const [name, setName] = useState(initial?.name ?? "");
  const [currency, setCurrency] = useState(initial?.currency ?? "PHP");
  const [lowStock, setLowStock] = useState(String(initial?.lowStockDefault ?? 0));
  const [footer, setFooter] = useState(initial?.receiptFooter ?? "");

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsedLow = Number.parseInt(lowStock.trim() || "0", 10);
    onSubmit({
      name,
      currency: currency.trim() || "PHP",
      lowStockDefault: Number.isNaN(parsedLow) ? -1 : parsedLow,
      receiptFooter: footer,
    });
  };

  return (
    <ModalSheet
      title={mode === "create" ? "Add a business" : "Edit business"}
      subtitle={
        mode === "create"
          ? "Each business keeps its own accounts, products, sales, and reports. Starts with Cash, GCash, Maya, and Bank."
          : "Update the business name or default settings."
      }
      onClose={onCancel}
    >
      <form onSubmit={handleSubmit}>
        <label className="field-label">
          Business name
          <input
            className="field-input"
            type="text"
            value={name}
            placeholder="e.g. Tindahan"
            autoFocus
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="field-label">
          Currency code
          <input
            className="field-input"
            type="text"
            value={currency}
            placeholder="PHP"
            maxLength={8}
            onChange={(e) => setCurrency(e.target.value)}
          />
        </label>

        <label className="field-label">
          Default low-stock warning (pieces)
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
          Receipt footer (optional)
          <input
            className="field-input"
            type="text"
            value={footer}
            placeholder="e.g. Thank you for your purchase"
            onChange={(e) => setFooter(e.target.value)}
          />
        </label>

        <ErrorBanner message={error} />

        <div className="row-actions">
          <button type="button" className="big-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="big-btn primary" disabled={busy}>
            {busy ? "Saving..." : mode === "create" ? "Create business" : "Save changes"}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
