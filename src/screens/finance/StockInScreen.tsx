import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CorrectionPreviewBox } from "../../components/CorrectionPreviewBox";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import { ErrorBanner, KV, ModalSheet, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { correctStockIn, type CorrectionResult } from "../../ipc/corrections";
import { recordStockIn, type StockInDetail } from "../../ipc/finance";
import { centavosToInput, createProduct, getInventoryOverview, parseMoneyToCentavos, type Product } from "../../ipc/inventory";

interface DraftLine {
  key: string;
  productId: number;
  productNameFallback?: string;
  qty: string;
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
          qty: String(l.qty),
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
        name: `${correctingStockIn.accountName} (archived)`,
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
          setLines([{ key: "line-1", productId: ov.products[0].id, qty: "1", totalCost: "" }]);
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
      { key: "line-" + String(Date.now()) + "-" + String(prev.length), productId: products[0].id, qty: "1", totalCost: "" },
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
      setError("Add at least one product line.");
      return null;
    }
    const parsedLines: { productId: number; qty: number; lineAmountCentavos: number }[] = [];
    for (const l of lines) {
      const q = Number.parseInt(l.qty.trim(), 10);
      const amt = parseMoneyToCentavos(l.totalCost);
      if (Number.isNaN(q) || q <= 0) {
        setError("Each line needs a quantity of at least 1.");
        return null;
      }
      if (amt === null || amt < 0) {
        setError("Enter a valid cost for each product line.");
        return null;
      }
      parsedLines.push({ productId: l.productId, qty: q, lineAmountCentavos: amt });
    }
    let shipCentavos = 0;
    if (shipping.trim() !== "") {
      const parsedShip = parseMoneyToCentavos(shipping);
      if (parsedShip === null || parsedShip < 0) {
        setError("Enter a valid shipping fee (0 or higher).");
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
    if (!quickName.trim()) { setQuickErr("Product name is required."); return; }
    const priceCentavos = parseMoneyToCentavos(quickPrice);
    if (priceCentavos === null || priceCentavos < 0) { setQuickErr("Enter a valid selling price."); return; }
    setQuickBusy(true);
    try {
      const created = await createProduct({ businessId, name: quickName.trim(), defaultPriceCentavos: priceCentavos });
      setProducts((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      if (quickAddLineKey && quickAddLineKey !== "__first__") {
        updateLine(quickAddLineKey, { productId: created.id });
      } else {
        setLines((prev) => [...prev, { key: "line-" + String(Date.now()), productId: created.id, qty: "1", totalCost: "" }]);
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
          <strong>Correcting stock buy #{correctingStockIn.id}</strong>
          {onCancelCorrection ? (
            <button type="button" className="chip" onClick={onCancelCorrection}>
              Cancel
            </button>
          ) : null}
        </div>
      ) : (
        <Note>
          Record one or more products bought together. The full total (including shipping) is deducted
          once from the chosen account, and shipping is split across items by cost share.
        </Note>
      )}

      <SectionLabel>What kind of stock is this?</SectionLabel>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className={!isOpening ? "chip active" : "chip"} onClick={() => { clearPreview(); setIsOpening(false); }}>
          New purchase (paid from an account)
        </button>
        <button type="button" className={isOpening ? "chip active" : "chip"} onClick={() => { clearPreview(); setIsOpening(true); }}>
          Opening / initial stock (no payment)
        </button>
      </div>
      {isOpening ? (
        <Note>
          Use this to enter stock your business already had, for example when you start using Ate Anne.
          Stock and its cost are added, but no money is deducted from any account and it is not counted as spending.
        </Note>
      ) : null}
      <ErrorBanner message={error} />

      {products.length === 0 && lines.length === 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Note>No products yet. Add your first product right here.</Note>
          <button type="button" className="big-btn primary" onClick={() => setQuickAddLineKey("__first__")}>
            + New product
          </button>
        </div>
      ) : (
        <>
          <SectionLabel>Products bought ({lines.length})</SectionLabel>
          <div className="stack-12">
            {lines.map((l, idx) => {
              const hasActiveProd = products.some((p) => p.id === l.productId);
              return (
                <div key={l.key} className="card" style={{ padding: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: 14 }}>Item #{idx + 1}</strong>
                    {lines.length > 1 ? (
                      <button type="button" className="chip" onClick={() => removeLine(l.key)}>
                        Remove
                      </button>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                    <span className="muted" style={{ fontSize: 12 }}>Product</span>
                    <button type="button" className="chip" onClick={() => { setQuickErr(""); setQuickAddLineKey(l.key); }}>
                      + New product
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
                          {l.productNameFallback ?? "Product"} (archived)
                        </option>
                      ) : null}
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (stock: {p.stockQty})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <label className="field-label">
                      Quantity
                      <input
                        className="field-input"
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={l.qty}
                        onChange={(e) => updateLine(l.key, { qty: e.target.value })}
                      />
                    </label>
                    <label className="field-label">
                      Line total cost
                      <input
                        className="field-input"
                        type="number"
                        min={0}
                        step="0.01"
                        inputMode="decimal"
                        value={l.totalCost}
                        placeholder="0"
                        onChange={(e) => updateLine(l.key, { totalCost: e.target.value })}
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>

          <button type="button" className="big-btn" style={{ marginTop: 10 }} onClick={addLine}>
            + Add another product
          </button>

          <label className="field-label">
            Shipping fee (optional, split across items)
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
              <SectionLabel>Paid from account</SectionLabel>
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
              Date
              <input
                type="date"
                className="field-input"
                value={localDate}
                onChange={(e) => { clearPreview(); setLocalDate(e.target.value); }}
              />
            </label>
          ) : null}

          <label className="field-label">
            Supplier or note (optional)
            <input
              className="field-input"
              type="text"
              value={supplierNote}
              placeholder="e.g. Wholesale supplier"
              onChange={(e) => { clearPreview(); setSupplierNote(e.target.value); }}
            />
          </label>

          {isCorrection ? (
            <label className="field-label">
              Reason for correction (optional)
              <input
                className="field-input"
                type="text"
                value={corrReason}
                placeholder="e.g. Wrong shipping or supplier"
                onChange={(e) => setCorrReason(e.target.value)}
              />
            </label>
          ) : null}

          <SectionLabel>Summary</SectionLabel>
          <div className="card">
            <KV k="Items subtotal" v={formatCentavos(linesTotal, currency)} />
            <KV k="Shipping fee" v={formatCentavos(shippingCentavosPreview, currency)} />
            <KV k={isOpening ? "Total cost added to stock (no payment)" : "Total deducted"} v={formatCentavos(grandTotal, currency)} strong />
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
                Cancel
              </button>
              <button type="submit" className="big-btn primary" disabled={busy}>
                {busy ? (corrPreview ? "Saving..." : "Checking...") : corrPreview ? "Save correction" : "Preview changes"}
              </button>
            </div>
          ) : (
            <button type="submit" className="big-btn primary" style={{ marginTop: 14 }} disabled={busy}>
              {busy ? "Saving..." : (isOpening ? "Save opening stock · " : "Save Stock in · ") + formatCentavos(grandTotal, currency)}
            </button>
          )}
        </>
      )}

      {quickAddLineKey ? (
        <ModalSheet
          title="Quick add product"
          subtitle="Create a product without losing this Stock in."
          onClose={() => setQuickAddLineKey(null)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <ErrorBanner message={quickErr} />
            <label className="field-label">
              <span>Product name *</span>
              <input className="field-input" value={quickName} onChange={(e) => setQuickName(e.target.value)} autoFocus />
            </label>
            <label className="field-label">
              <span>Selling price ({currency}) *</span>
              <input className="field-input" inputMode="decimal" value={quickPrice} onChange={(e) => setQuickPrice(e.target.value)} placeholder="0.00" />
            </label>
            <div className="row-actions">
              <button type="button" className="big-btn" disabled={quickBusy} onClick={() => setQuickAddLineKey(null)}>
                Cancel
              </button>
              <button type="button" className="big-btn primary" disabled={quickBusy} onClick={() => void handleQuickAddProduct()}>
                {quickBusy ? "Saving..." : "Add & select"}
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
