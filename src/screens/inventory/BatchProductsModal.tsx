import { useState } from "react";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { ErrorBanner, ModalSheet, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { createProductsBatch, parseMoneyToCentavos } from "../../ipc/inventory";
import { parseKgToGrams, parsePieceQty, type SellMode } from "../../utils/units";
import { useI18n } from "../../i18n";

interface RowState {
  name: string;
  sellMode: SellMode;
  price: string;
  qty: string;
  unitCost: string;
  category: string;
}

const emptyRow = (): RowState => ({ name: "", sellMode: "piece", price: "", qty: "", unitCost: "", category: "" });

export function BatchProductsModal({
  businessId,
  currency,
  accounts,
  onClose,
  onSaved,
  onAccountsChanged,
}: {
  businessId: number;
  currency: string;
  accounts: Account[];
  onClose: () => void;
  onSaved: (count: number) => void;
  onAccountsChanged?: () => void;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<RowState[]>([emptyRow(), emptyRow(), emptyRow()]);
  const [stockMode, setStockMode] = useState<"opening" | "purchase">("opening");
  const defaultCash = accounts.find((a) => a.kind === "cash") ?? accounts[0];
  const [accountId, setAccountId] = useState<number>(defaultCash?.id ?? 0);
  const [error, setError] = useState("");
  const [insufficient, setInsufficient] = useState<{
    message: string;
    details: InsufficientFundsDetails;
  } | null>(null);
  const { busy, runLocked } = useSubmitLock();

  const updateRow = (idx: number, patch: Partial<RowState>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const save = async (overrideMode?: "opening" | "purchase") => {
    setError("");
    const activeRows = rows.filter((r) => r.name.trim() !== "");
    if (activeRows.length === 0) {
      setError(t("Enter at least one product name."));
      return;
    }
    const items: { name: string; defaultPriceCentavos: number; categoryName?: string; qty?: number; totalCostCentavos?: number }[] = [];
    for (let i = 0; i < activeRows.length; i++) {
      const r = activeRows[i];
      const p = parseMoneyToCentavos(r.price);
      if (p === null || p < 0) {
        setError(t("Enter a valid selling price for \"{0}\".", { "0": r.name }));
        return;
      }
      let qty: number | undefined;
      let totalCostCentavos: number | undefined;
      if (r.qty.trim() !== "") {
        const q = r.sellMode === "kilo" ? (parseKgToGrams(r.qty) ?? -1) : (parsePieceQty(r.qty) ?? -1);
        if (Number.isNaN(q) || q < 0) {
          setError(t("Enter a valid quantity for \"{0}\".", { "0": r.name }));
          return;
        }
        if (q > 0) {
          qty = q;
          const uc = parseMoneyToCentavos(r.unitCost || "0");
          if (uc === null || uc < 0) {
            setError(t("Enter a valid cost per piece for \"{0}\".", { "0": r.name }));
            return;
          }
          totalCostCentavos = uc * q;
        }
      }
      items.push({
        name: r.name.trim(),
        defaultPriceCentavos: p,
        categoryName: r.category.trim() || undefined,
        qty,
        totalCostCentavos,
      });
    }

    const modeToUse = overrideMode ?? stockMode;
    await runLocked(async () => {
      try {
        const created = await createProductsBatch({
          businessId,
          items,
          stockMode: modeToUse,
          accountId: modeToUse === "purchase" ? accountId : undefined,
        });
        onAccountsChanged?.();
        onSaved(created.length);
      } catch (e) {
        const inf = extractInsufficientFunds(e);
        if (inf) {
          setInsufficient(inf);
        } else {
          setError(extractErrorMessage(e));
        }
      }
    });
  };

  return (
    <ModalSheet
      title={t("Add several products")}
      subtitle={t("Add multiple products at once. Leave blank rows empty.")}
      onClose={onClose}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
        <ErrorBanner message={error} />

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className={stockMode === "opening" ? "chip active" : "chip"}
            onClick={() => setStockMode("opening")}
          >
            
            {t("Opening stock (already owned)")}
          </button>
          <button
            type="button"
            className={stockMode === "purchase" ? "chip active" : "chip"}
            onClick={() => setStockMode("purchase")}
          >
            
            {t("Bought now (deduct money)")}
          </button>
        </div>

        {stockMode === "purchase" && accounts.length > 0 ? (
          <label className="field-label">
            <span>{t("Paid from")}</span>
            <select
              className="field-input"
              value={accountId}
              onChange={(e) => setAccountId(Number(e.target.value))}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatCentavos(a.balanceCentavos, currency)})
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {rows.map((r, idx) => (
          <div key={idx} className="card" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="muted" style={{ fontSize: 12 }}>{t("Product #")}{idx + 1}</span>
              {rows.length > 1 ? (
                <button
                  type="button"
                  className="chip"
                  onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                >
                  
                  {t("Remove")}
                </button>
              ) : null}
            </div>
            <input
              className="field-input"
              placeholder={t("Product name *")}
              value={r.name}
              onChange={(e) => updateRow(idx, { name: e.target.value })}
            />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
              <input
                className="field-input"
                inputMode="decimal"
                placeholder={t("Price *")}
                value={r.price}
                onChange={(e) => updateRow(idx, { price: e.target.value })}
              />
              <input
                className="field-input"
                inputMode="numeric"
                placeholder={r.sellMode === "kilo" ? t("kg") : t("Qty")}
                value={r.qty}
                onChange={(e) => updateRow(idx, { qty: e.target.value })}
              />
              <input
                className="field-input"
                inputMode="decimal"
                placeholder={t("Cost/pc")}
                value={r.unitCost}
                onChange={(e) => updateRow(idx, { unitCost: e.target.value })}
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          className="chip"
          onClick={() => setRows((prev) => [...prev, emptyRow()])}
        >
          
          {t("+ Add another row")}
        </button>

        <div className="row-actions" style={{ marginTop: 4 }}>
          <button type="button" className="big-btn" disabled={busy} onClick={onClose}>
            
            {t("Cancel")}
          </button>
          <button type="button" className="big-btn primary" disabled={busy} onClick={() => void save()}>
            {busy ? t("Saving...") : t("Save all")}
          </button>
        </div>
      </div>

      {insufficient ? (
        <InsufficientFundsSheet
          businessId={businessId}
          currency={currency}
          details={insufficient.details}
          message={insufficient.message}
          onClose={() => setInsufficient(null)}
          onFunded={() => {
            setInsufficient(null);
            onAccountsChanged?.();
          }}
          onSwitchToOpening={() => {
            setInsufficient(null);
            setStockMode("opening");
            void save("opening");
          }}
        />
      ) : null}
    </ModalSheet>
  );
}
