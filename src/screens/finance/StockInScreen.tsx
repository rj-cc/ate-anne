import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CorrectionPreviewBox } from "../../components/CorrectionPreviewBox";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { correctStockIn, type CorrectionResult } from "../../ipc/corrections";
import { recordStockIn, type StockInDetail } from "../../ipc/finance";
import { centavosToInput, createProduct, getInventoryOverview, parseMoneyToCentavos, type Product } from "../../ipc/inventory";
import { useI18n } from "../../i18n";
import { formatQtyForInput, parseKgToGrams, parsePieceQty, type SellMode } from "../../utils/units";

interface DraftLine {
  key: string;
  productId: number;
  productNameFallback?: string;
  sellModeFallback?: SellMode;
  qty: string;
  costMode: "total" | "per_kg";
  totalCost: string;
}

export function StockInScreen({
  businessId,
  currency,
  accounts,
  correctingStockIn,
  onSaved,
  onCorrected,
  onCancelCorrection,
  onAccountsChanged,
}: {
  businessId: number;
  currency: string;
  accounts: Account[];
  correctingStockIn?: StockInDetail | null;
  onSaved: (detail: StockInDetail) => void;
  onCorrected?: (replacementId: number) => void;
  onCancelCorrection?: () => void;
  onAccountsChanged?: () => void;
}) {
  const isCorrection = Boolean(correctingStockIn);
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<DraftLine[]>(() =>
    correctingStockIn
      ? correctingStockIn.lines.map((l, idx) => ({
          key: "corr-" + String(l.id) + "-" + String(idx),
          productId: l.productId,
          productNameFallback: l.productName,
          sellModeFallback: l.sellMode ?? "piece",
          qty: formatQtyForInput(l.qty, l.sellMode ?? "piece"),
          costMode: "total" as const,
          totalCost: centavosToInput(l.lineAmountCentavos),
        }))
      : [],
  );
  const [shipping, setShipping] = useState(() =>
    correctingStockIn && correctingStockIn.shippingCentavos > 0
      ? centavosToInput(correctingStockIn.shippingCentavos)
      : "",
  );
  const [accountId, setAccountId] = useState<number>(() =>
    correctingStockIn ? correctingStockIn.accountId || accounts[0]?.id || 0 : accounts[0]?.id ?? 0,
  );
  const [supplierNote, setSupplierNote] = useState(() =>
    correctingStockIn ? correctingStockIn.supplierNote ?? "" : "",
  );
  const [localDate, setLocalDate] = useState(() =>
    correctingStockIn ? correctingStockIn.localDate : "",
  );
  const [isOpening, setIsOpening] = useState(() =>
    correctingStockIn ? correctingStockIn.isOpening : false,
  );
  const [corrReason, setCorrReason] = useState("");
  const [corrPreview, setCorrPreview] = useState<CorrectionResult | null>(null);
  const [corrReqId] = useState(
    () => "si-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8),
  );

  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");
  const [insufficient, setInsufficient] = useState<{ message: string; details: InsufficientFundsDetails } | null>(null);
  const [quickAddLineKey, setQuickAddLineKey] = useState<string | null>(null);
  const [quickName, setQuickName] = useState("");
  const { t } = useI18n();
  const [quickPrice, setQuickPrice] = useState("");
  
  const [quickErr, setQuickErr] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);

  const accountOptions = useMemo(() => {
    const list: { id: number; name: string; balanceCentavos?: number; archived?: boolean }[] =
      accounts.map((a) => ({ id: a.id, name: a.name, balanceCentavos: a.balanceCentavos }));
    if (
      correctingStockIn &&
      !correctingStockIn.isOpening &&
      correctingStockIn.accountId &&
      !list.some((a) => a.id === correctingStockIn.accountId)
    ) {
      list.push({
        id: correctingStockIn.accountId,
        name: `${correctingStockIn.accountName} ${t("(archived)")}`,
        archived: true,
      });
    }
    return list;
  }, [accounts, correctingStockIn]);

  useEffect(() => {
    void getInventoryOverview(businessId, undefined, "name", false)
      .then((ov) => {
        setProducts(ov.products);
        if (!isCorrection && ov.products.length > 0 && lines.length === 0) {
          setLines([{ key: "line-1", productId: ov.products[0].id, qty: "1", costMode: "total" as const, totalCost: "" }]);
        }
      })
      .catch((err) => setError(extractErrorMessage(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  const clearPreview = () => {
    if (corrPreview) setCorrPreview(null);
  };

  const addLine = () => {
    if (products.length === 0) return;
    clearPreview();
    setLines((prev) => [
      ...prev,
      { key: "line-" + String(Date.now()) + "-" + String(prev.length), productId: products[0].id, qty: "1", costMode: "total" as const, totalCost: "" },
    ]);
  };

  const removeLine = (key: string) => {
    clearPreview();
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    clearPreview();
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const linesTotal = lines.reduce((sum, l) => sum + Math.max(0, parseMoneyToCentavos(l.totalCost) ?? 0), 0);
  const shippingCentavosPreview = Math.max(0, parseMoneyToCentavos(shipping) ?? 0);
  const grandTotal = linesTotal + shippingCentavosPreview;

  const validateAndBuild = (overrideOpening?: boolean) => {
    setError("");
    if (lines.length === 0) {
      setError(t("Add at least one product line."));
      return null;
    }
    const parsedLines: { productId: number; qty: number; lineAmountCentavos: number }[] = [];
    for (const l of lines) {
      const prod = products.find((p) => p.id === l.productId);
      const mode: SellMode = prod?.sellMode ?? l.sellModeFallback ?? "piece";
      const q = mode === "kilo" ? parseKgToGrams(l.qty) : parsePieceQty(l.qty);
      const rawAmt = parseMoneyToCentavos(l.totalCost);
      if (q === null || q <= 0) {
        setError(mode === "kilo" ? t("Each kilo line needs a weight greater than 0 kg.") : t("Each line needs a quantity of at least 1."));
        return null;
      }
      if (rawAmt === null || rawAmt < 0) {
        setError(t("Enter a valid cost for each product line."));
        return null;
      }
      const amt = mode === "kilo" && l.costMode === "per_kg" ? Math.round((rawAmt * q) / 1000) : rawAmt;
      parsedLines.push({ productId: l.productId, qty: q, lineAmountCentavos: amt });
    }
    let shipCentavos = 0;
    if (shipping.trim() !== "") {
      const parsedShip = parseMoneyToCentavos(shipping);
      if (parsedShip === null || parsedShip < 0) {
        setError(t("Enter a valid shipping fee (0 or higher)."));
        return null;
      }
      shipCentavos = parsedShip;
    }
    const openingFlag = overrideOpening ?? isOpening;
    return {
      businessId,
      accountId: openingFlag ? undefined : accountId,
      isOpening: openingFlag,
      lines: parsedLines,
      shippingCentavos: shipCentavos,
      supplierNote: supplierNote.trim() || undefined,
      localDate: localDate || undefined,
    };
  };

  const submitStockIn = async (overrideOpening?: boolean) => {
    const payload = validateAndBuild(overrideOpening);
    if (!payload) return;
    await runLocked(async () => {
      try {
        const saved = await recordStockIn({
          ...payload,
          accountId: payload.isOpening ? null : payload.accountId ?? null,
        });
        onSaved(saved);
      } catch (err) {
        const inf = extractInsufficientFunds(err);
        if (inf) setInsufficient(inf);
        else setError(extractErrorMessage(err));
      }
    });
  };

  const submitCorrection = async (dryRun: boolean, overrideOpening?: boolean) => {
    if (!correctingStockIn) return;
    const payload = validateAndBuild(overrideOpening);
    if (!payload) return;
    await runLocked(async () => {
      try {
        const res = await correctStockIn({
          businessId,
          stockInId: correctingStockIn.id,
          replacement: payload,
          reason: corrReason.trim() || undefined,
          requestId: corrReqId,
          dryRun,
        });
        if (dryRun) {
          setCorrPreview(res);
        } else {
          onAccountsChanged?.();
          if (res.replacementId && onCorrected) onCorrected(res.replacementId);
          else onCancelCorrection?.();
        }
      } catch (err) {
        const inf = extractInsufficientFunds(err);
        if (inf) setInsufficient(inf);
        else setError(extractErrorMessage(err));
      }
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isCorrection) {
      await submitCorrection(!corrPreview);
    } else {
      await submitStockIn();
    }
  };

  const handleQuickAddProduct = async () => {
    setQuickErr("");
    if (!quickName.trim()) { setQuickErr(t("Product name is required.")); return; }
    const priceCentavos = parseMoneyToCentavos(quickPrice);
    if (priceCentavos === null || priceCentavos < 0) { setQuickErr(t("Enter a valid selling price.")); return; }
    setQuickBusy(true);
    try {
      const created = await createProduct({ businessId, name: quickName.trim(), defaultPriceCentavos: priceCentavos });
      setProducts((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      if (quickAddLineKey && quickAddLineKey !== "__first__") {
        updateLine(quickAddLineKey, { productId: created.id });
      } else {
        setLines((prev) => [...prev, { key: "line-" + String(Date.now()), productId: created.id, qty: "1", costMode: "total" as const, totalCost: "" }]);
      }
      setQuickAddLineKey(null);
      setQuickName("");
      setQuickPrice("");
    } catch (err) {
      setQuickErr(extractErrorMessage(err));
    } finally {
      setQuickBusy(false);
    }
  };

  return (
    <form className="screen-pad" onSubmit={(e) => void handleSubmit(e)}>
      {isCorrection && correctingStockIn ? (
        <div
          className="warn-banner"
          style={{
            marginBottom: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <strong>{t("Correcting stock buy #")}{correctingStockIn.id}</strong>
          {onCancelCorrection ? (
            <button type="button" className="chip" onClick={onCancelCorrection}>
              
              {t("Cancel")}
            </button>
          ) : null}
        </div>
      ) : (
        <Note>
          
          {t("Record one or more products bought together. The full total (including shipping) is deducted once from the chosen account, and shipping is split across items by cost share.")}
        </Note>
      )}

      <SectionLabel>{t("What kind of stock is this?")}</SectionLabel>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className={!isOpening ? "chip active" : "chip"} onClick={() => { clearPreview(); setIsOpening(false); }}>
          
          {t("New purchase (paid from an account)")}
        </button>
        <button type="button" className={isOpening ? "chip active" : "chip"} onClick={() => { clearPreview(); setIsOpening(true); }}>
          
          {t("Opening / initial stock (no payment)")}
        </button>
      </div>
      {isOpening ? (
        <Note>
          
          {t("Use this to enter stock your business already had, for example when you start using Ate Anne. Stock and its cost are added, but no money is deducted from any account and it is not counted as spending.")}
        </Note>
      ) : null}
      <ErrorBanner message={error} />

      {products.length === 0 && lines.length === 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Note>{t("No products yet. Add your first product right here.")}</Note>
          <button type="button" className="big-btn primary" onClick={() => setQuickAddLineKey("__first__")}>
            
            {t("+ New product")}
          </button>
        </div>
      ) : (
        <>
          <SectionLabel>{t("Products bought (")}{lines.length})</SectionLabel>
          <div className="stack-12">
            {lines.map((l, idx) => {
              const hasActiveProd = products.some((p) => p.id === l.productId);
              return (
                <div key={l.key} className="card" style={{ padding: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: 14 }}>{t("Item #")}{idx + 1}</strong>
                    {lines.length > 1 ? (
                      <button type="button" className="chip" onClick={() => removeLine(l.key)}>
                        
                        {t("Remove")}
                      </button>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                    <span className="muted" style={{ fontSize: 12 }}>{t("Product")}</span>
                    <button type="button" className="chip" onClick={() => { setQuickErr(""); setQuickAddLineKey(l.key); }}>
                      
                      {t("+ New product")}
                    </button>
                  </div>
                  <label className="field-label" style={{ marginTop: 4 }}>
                    <select
                      className="field-input"
                      value={l.productId}
                      onChange={(e) => updateLine(l.key, { productId: Number(e.target.value) })}
                    >
                      {!hasActiveProd ? (
                        <option value={l.productId}>
                          {l.productNameFallback ?? t("Product")}  {t("(archived)")}
                        </option>
                      ) : null}
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}  {t("(stock:")} {p.stockQty})
                        </option>
                      ))}
                    </select>
                  </label>
                  {(() => {
                    const prod = products.find((p) => p.id === l.productId);
                    const isKilo = (prod?.sellMode ?? l.sellModeFallback ?? "piece") === "kilo";
                    return (
                      <>
                        {isKilo ? (
                          <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                            <button
                              type="button"
                              className={`chip ${l.costMode === "total" ? "selected" : ""}`}
                              style={{ fontSize: 12, padding: "4px 10px" }}
                              onClick={() => updateLine(l.key, { costMode: "total" })}
                            >
                              {t("Total cost")}
                            </button>
                            <button
                              type="button"
                              className={`chip ${l.costMode === "per_kg" ? "selected" : ""}`}
                              style={{ fontSize: 12, padding: "4px 10px" }}
                              onClick={() => updateLine(l.key, { costMode: "per_kg" })}
                            >
                              {t("Cost per kg")}
                            </button>
                          </div>
                        ) : null}
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 6 }}>
                          <label className="field-label">
                            {isKilo ? t("Quantity (kg)") : t("Quantity")}
                            <input
                              className="field-input"
                              type="number"
                              min={isKilo ? 0.001 : 1}
                              step={isKilo ? "0.001" : 1}
                              inputMode={isKilo ? "decimal" : "numeric"}
                              value={l.qty}
                              onChange={(e) => updateLine(l.key, { qty: e.target.value })}
                            />
                          </label>
                          <label className="field-label">
                            {isKilo && l.costMode === "per_kg" ? t("Cost per kg") : t("Line total cost")}
                            <input
                              className="field-input"
                              type="number"
                              min={0}
                              step="0.01"
                              inputMode="decimal"
                              value={l.totalCost}
                              onChange={(e) => updateLine(l.key, { totalCost: e.target.value })}
                            />
                          </label>
                        </div>
                      </>
                    );
                  })()}
                </div>
              );
            })}
          </div>

          <button type="button" className="big-btn" style={{ marginTop: 10 }} onClick={addLine}>
            
            {t("+ Add another product")}
          </button>

          <label className="field-label">
            
            {t("Shipping fee (optional, split across items)")}
            <input
              className="field-input"
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={shipping}
              placeholder="0"
              onChange={(e) => { clearPreview(); setShipping(e.target.value); }}
            />
          </label>

          {!isOpening ? (
            <>
              <SectionLabel>{t("Paid from account")}</SectionLabel>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {accountOptions.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className={accountId === a.id ? "chip active" : "chip"}
                    onClick={() => { clearPreview(); setAccountId(a.id); }}
                  >
                    {a.name}
                    {a.balanceCentavos !== undefined ? ` (${formatCentavos(a.balanceCentavos, currency)})` : ""}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {isCorrection ? (
            <label className="field-label">
              
              {t("Date")}
              <input
                type="date"
                className="field-input"
                value={localDate}
                onChange={(e) => { clearPreview(); setLocalDate(e.target.value); }}
              />
            </label>
          ) : null}

          <label className="field-label">
            
            {t("Supplier or note (optional)")}
            <input
              className="field-input"
              type="text"
              value={supplierNote}
              placeholder={t("e.g. Wholesale supplier")}
              onChange={(e) => { clearPreview(); setSupplierNote(e.target.value); }}
            />
          </label>

          {isCorrection ? (
            <label className="field-label">
              
              {t("Reason for correction (optional)")}
              <input
                className="field-input"
                type="text"
                value={corrReason}
                placeholder={t("e.g. Wrong shipping or supplier")}
                onChange={(e) => setCorrReason(e.target.value)}
              />
            </label>
          ) : null}

          <SectionLabel>{t("Summary")}</SectionLabel>
          <div className="card">
            <KV k={t("Items subtotal")} v={formatCentavos(linesTotal, currency)} />
            <KV k={t("Shipping fee")} v={formatCentavos(shippingCentavosPreview, currency)} />
            <KV k={isOpening ? t("Total cost added to stock (no payment)") : t("Total deducted")} v={formatCentavos(grandTotal, currency)} strong />
          </div>

          {isCorrection && corrPreview ? (
            <CorrectionPreviewBox preview={corrPreview} currency={currency} />
          ) : null}

          {isCorrection ? (
            <div className="row-actions" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="big-btn"
                disabled={busy}
                onClick={onCancelCorrection}
              >
                
                {t("Cancel")}
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? (corrPreview ? t("Saving...") : t("Checking...")) : corrPreview ? t("Save correction") : t("Preview changes")}
              </button>
            </div>
          ) : (
            <button type="submit" className="big-btn primary" style={{ marginTop: 14 }} disabled={busy}>
              {busy ? t("Saving...") : (isOpening ? t("Save opening stock") + " · " : t("Save Stock in") + " · ") + formatCentavos(grandTotal, currency)}
            </button>
          )}
        </>
      )}

      {quickAddLineKey ? (
        <ModalSheet
          title={t("Quick add product")}
          subtitle={t("Create a product without losing this Stock in.")}
          onClose={() => setQuickAddLineKey(null)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <ErrorBanner message={quickErr} />
            <label className="field-label">
              <span>{t("Product name *")}</span>
              <input className="field-input" value={quickName} onChange={(e) => setQuickName(e.target.value)} autoFocus />
            </label>
            <label className="field-label">
              <span>{t("Selling price (")}{currency}) *</span>
              <input className="field-input" inputMode="decimal" value={quickPrice} onChange={(e) => setQuickPrice(e.target.value)} placeholder="0.00" />
            </label>
            <div className="row-actions">
              <button type="button" className="big-btn" disabled={quickBusy} onClick={() => setQuickAddLineKey(null)}>
                
                {t("Cancel")}
              </button>
              <button type="button" className="big-btn primary" disabled={quickBusy} onClick={() => void handleQuickAddProduct()}>
                {quickBusy ? t("Saving...") : t("Add & select")}
              </button>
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
            onAccountsChanged?.();
          }}
          onSwitchToOpening={() => {
            setInsufficient(null);
            setIsOpening(true);
            clearPreview();
            if (!isCorrection) void submitStockIn(true);
          }}
        />
      ) : null}
    </form>
  );
}
