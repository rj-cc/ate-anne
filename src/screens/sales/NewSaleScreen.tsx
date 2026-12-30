import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CorrectionPreviewBox } from "../../components/CorrectionPreviewBox";
import { InsufficientFundsSheet } from "../../components/InsufficientFundsSheet";
import {
  ErrorBanner,
  KV,
  ModalSheet,
  Note,
  SectionLabel,
  formatCentavos,
  useSubmitLock,
} from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import { extractInsufficientFunds, type InsufficientFundsDetails } from "../../ipc/client";
import { correctSale, type CorrectionResult } from "../../ipc/corrections";
import {
  centavosToInput,
  getInventoryOverview,
  parseMoneyToCentavos,
  type Category,
  type Product,
} from "../../ipc/inventory";
import {
  listCustomerNames,
  recordSale,
  shareReceiptText,
  type SaleDetail,
} from "../../ipc/sales";

export interface SaleDraftItem {
  productId: number;
  name: string;
  unitPriceCentavos: number;
  qty: number;
  maxStock: number;
}

export interface SaleDraft {
  items: SaleDraftItem[];
  discountStr: string;
  isCredit: boolean;
  customerName: string;
  dueDate: string;
  note: string;
  localDate: string;
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function NewSaleScreen({
  businessId,
  currency,
  accounts,
  initialDraft,
  correctingSale,
  onDraftChange,
  onDirtyChange,
  onSaved,
  onCorrected,
  onCancelCorrection,
  onAccountsChanged,
}: {
  businessId: number;
  currency: string;
  accounts: Account[];
  initialDraft?: SaleDraft | null;
  correctingSale?: SaleDetail | null;
  onDraftChange?: (draft: SaleDraft | null) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (sale: SaleDetail, openReceipt: boolean) => void;
  onCorrected?: (replacementSaleId: number) => void;
  onCancelCorrection?: () => void;
  onAccountsChanged?: () => void;
}) {
  const isCorrection = Boolean(correctingSale);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [visibleCount, setVisibleCount] = useState(40);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const originalQtyByProduct = useMemo(() => {
    const m = new Map<number, number>();
    if (correctingSale) {
      for (const it of correctingSale.items) {
        m.set(it.productId, (m.get(it.productId) ?? 0) + it.qty);
      }
    }
    return m;
  }, [correctingSale]);

  // Cart & sale fields
  const [items, setItems] = useState<SaleDraftItem[]>(() => {
    if (correctingSale) {
      return correctingSale.items.map((it) => ({
        productId: it.productId,
        name: it.productName,
        unitPriceCentavos: it.unitPriceCentavos,
        qty: it.qty,
        maxStock: it.qty,
      }));
    }
    return initialDraft?.items ?? [];
  });
  const [discountStr, setDiscountStr] = useState(() =>
    correctingSale
      ? correctingSale.discountCentavos > 0
        ? centavosToInput(correctingSale.discountCentavos)
        : ""
      : initialDraft?.discountStr ?? "",
  );
  const [isCredit, setIsCredit] = useState(() =>
    correctingSale ? correctingSale.isCredit : initialDraft?.isCredit ?? false,
  );
  const [customerName, setCustomerName] = useState(() =>
    correctingSale ? correctingSale.customerName ?? "" : initialDraft?.customerName ?? "",
  );
  const [dueDate, setDueDate] = useState(() =>
    correctingSale ? correctingSale.dueDate ?? "" : initialDraft?.dueDate ?? "",
  );
  const [note, setNote] = useState(() =>
    correctingSale ? correctingSale.note ?? "" : initialDraft?.note ?? "",
  );
  const [localDate, setLocalDate] = useState(() =>
    correctingSale ? correctingSale.localDate : initialDraft?.localDate ?? todayIso(),
  );

  // Checkout sheet & payments
  const [checkoutOpen, setCheckoutOpen] = useState(isCorrection);
  const [showMoreOptions, setShowMoreOptions] = useState(() =>
    Boolean(
      correctingSale &&
        (correctingSale.payments.length > 1 ||
          correctingSale.discountCentavos > 0 ||
          correctingSale.changeCentavos > 0 ||
          correctingSale.note),
    ),
  );

  const defaultCash = useMemo(
    () => accounts.find((a) => a.kind === "cash") ?? accounts[0] ?? null,
    [accounts],
  );

  // Include any archived original accounts from correctingSale so <select>/chips never silently display a wrong account
  const accountOptions = useMemo(() => {
    const map = new Map<number, { id: number; name: string; balanceCentavos?: number; archived?: boolean }>();
    for (const a of accounts) {
      map.set(a.id, { id: a.id, name: a.name, balanceCentavos: a.balanceCentavos });
    }
    if (correctingSale) {
      for (const p of correctingSale.payments) {
        if (!map.has(p.accountId)) {
          map.set(p.accountId, { id: p.accountId, name: `${p.accountName} (archived)`, archived: true });
        }
      }
      if (correctingSale.changeAccountId && !map.has(correctingSale.changeAccountId)) {
        map.set(correctingSale.changeAccountId, {
          id: correctingSale.changeAccountId,
          name: `${correctingSale.changeAccountName ?? "Account"} (archived)`,
          archived: true,
        });
      }
    }
    return Array.from(map.values());
  }, [accounts, correctingSale]);

  const [primaryAccountId, setPrimaryAccountId] = useState<number>(() => {
    if (correctingSale && correctingSale.payments.length === 1) {
      return correctingSale.payments[0].accountId;
    }
    return defaultCash?.id ?? 0;
  });
  const [splitPayments, setSplitPayments] = useState<{ accountId: number; amountStr: string }[]>(() => {
    if (correctingSale && correctingSale.payments.length > 1) {
      return correctingSale.payments.map((p) => ({
        accountId: p.accountId,
        amountStr: centavosToInput(p.amountCentavos),
      }));
    }
    return [];
  });
  const [cashGivenStr, setCashGivenStr] = useState(() => {
    if (correctingSale) {
      if (correctingSale.payments.length === 1) {
        return centavosToInput(correctingSale.payments[0].amountCentavos);
      }
      return "";
    }
    return "";
  });
  const [exactFollow, setExactFollow] = useState(() => {
    if (correctingSale) {
      return (
        !correctingSale.isCredit &&
        correctingSale.payments.length === 1 &&
        correctingSale.payments[0].amountCentavos === correctingSale.totalCentavos
      );
    }
    return true;
  });
  const [changeAccountId, setChangeAccountId] = useState<number | null>(() =>
    correctingSale ? correctingSale.changeAccountId : null,
  );

  // Correction-specific state
  const [corrReason, setCorrReason] = useState("");
  const [corrPreview, setCorrPreview] = useState<CorrectionResult | null>(null);
  const [corrReqId] = useState(
    () => "sale-" + String(Date.now()) + "-" + String(Math.random()).slice(2, 8),
  );

  // Qty & price edit modals
  const [qtyEditItem, setQtyEditItem] = useState<SaleDraftItem | null>(null);
  const [qtyEditStr, setQtyEditStr] = useState("");
  const [priceEditItem, setPriceEditItem] = useState<SaleDraftItem | null>(null);
  const [priceEditStr, setPriceEditStr] = useState("");

  // Last saved toast for rapid next-sale flow
  const [lastSaved, setLastSaved] = useState<SaleDetail | null>(null);
  const [insufficient, setInsufficient] = useState<{
    message: string;
    details: InsufficientFundsDetails;
  } | null>(null);

  const { busy, runLocked } = useSubmitLock();

  useEffect(() => {
    if (!isCorrection && defaultCash && !accounts.some((a) => a.id === primaryAccountId)) {
      setPrimaryAccountId(defaultCash.id);
    }
  }, [accounts, defaultCash, primaryAccountId, isCorrection]);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const [inv, custs] = await Promise.all([
        getInventoryOverview(businessId, "", "frequent", false),
        listCustomerNames(businessId).catch(() => []),
      ]);
      const activeProducts = inv.products.filter((p: Product) => !p.archivedAt);
      setProducts(activeProducts);
      setCategories(inv.categories);
      setCustomers(custs);
      // Update maxStock for cart items (including returned original qty in correction mode)
      const stockMap = new Map(activeProducts.map((p: Product) => [p.id, p.stockQty]));
      setItems((prev) =>
        prev.map((it) => {
          const curStock = stockMap.get(it.productId) ?? 0;
          const origQty = originalQtyByProduct.get(it.productId) ?? 0;
          return { ...it, maxStock: Math.max(it.qty, curStock + origQty) };
        }),
      );
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [businessId, originalQtyByProduct]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  // Sync draft & dirty state to parent App (only in new-sale mode)
  const onDraftRef = useRef(onDraftChange);
  const onDirtyRef = useRef(onDirtyChange);
  onDraftRef.current = onDraftChange;
  onDirtyRef.current = onDirtyChange;

  useEffect(() => {
    if (isCorrection) return;
    const dirty =
      items.length > 0 ||
      discountStr.trim() !== "" ||
      note.trim() !== "" ||
      customerName.trim() !== "";
    onDirtyRef.current?.(dirty);
    if (dirty) {
      onDraftRef.current?.({
        items,
        discountStr,
        isCredit,
        customerName,
        dueDate,
        note,
        localDate,
      });
    } else {
      onDraftRef.current?.(null);
    }
  }, [isCorrection, items, discountStr, isCredit, customerName, dueDate, note, localDate]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryId !== null && p.categoryId !== categoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.categoryName && p.categoryName.toLowerCase().includes(q))
      );
    });
  }, [products, search, categoryId]);

  const visibleProducts = filteredProducts.slice(0, visibleCount);
  const cartMap = useMemo(() => new Map(items.map((it) => [it.productId, it])), [items]);

  const subtotalCentavos = useMemo(
    () => items.reduce((s, it) => s + it.qty * it.unitPriceCentavos, 0),
    [items],
  );

  const parsedDiscount = useMemo(() => {
    const raw = discountStr.trim();
    if (!raw) return { valid: true, value: 0 };
    const v = parseMoneyToCentavos(raw);
    if (v === null || v < 0) return { valid: false, value: 0 };
    return { valid: true, value: v };
  }, [discountStr]);

  const discountCentavos = parsedDiscount.valid
    ? Math.min(parsedDiscount.value, subtotalCentavos)
    : 0;
  const totalCentavos = Math.max(0, subtotalCentavos - discountCentavos);
  const totalQty = useMemo(() => items.reduce((s, it) => s + it.qty, 0), [items]);

  // Exact-paid auto-follow: if the sale is exact-paid on a single account, keep cashGivenStr synced with totalCentavos
  useEffect(() => {
    if (exactFollow && !isCredit && splitPayments.length === 0) {
      setCashGivenStr(totalCentavos > 0 ? centavosToInput(totalCentavos) : "");
    }
  }, [exactFollow, isCredit, splitPayments.length, totalCentavos]);

  const clearPreview = () => {
    if (corrPreview) setCorrPreview(null);
  };

  const addOne = (p: Product) => {
    setError("");
    clearPreview();
    const avail = p.stockQty + (originalQtyByProduct.get(p.id) ?? 0);
    if (avail <= 0) return;
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === p.id);
      if (idx >= 0) {
        const cur = prev[idx];
        if (cur.qty >= avail) return prev;
        const copy = [...prev];
        copy[idx] = { ...cur, qty: cur.qty + 1, maxStock: avail };
        return copy;
      }
      return [
        ...prev,
        {
          productId: p.id,
          name: p.name,
          unitPriceCentavos: p.defaultPriceCentavos,
          qty: 1,
          maxStock: avail,
        },
      ];
    });
  };

  const adjustQty = (productId: number, delta: number) => {
    clearPreview();
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === productId);
      if (idx < 0) return prev;
      const cur = prev[idx];
      const nextQty = cur.qty + delta;
      if (nextQty <= 0) return prev.filter((i) => i.productId !== productId);
      if (nextQty > cur.maxStock) return prev;
      const copy = [...prev];
      copy[idx] = { ...cur, qty: nextQty };
      return copy;
    });
  };

  const setExactQty = (productId: number, qty: number) => {
    clearPreview();
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === productId);
      if (idx < 0) return prev;
      const cur = prev[idx];
      if (qty <= 0) return prev.filter((i) => i.productId !== productId);
      const clamped = Math.min(qty, cur.maxStock);
      const copy = [...prev];
      copy[idx] = { ...cur, qty: clamped };
      return copy;
    });
  };

  const setItemUnitPrice = (productId: number, centavos: number) => {
    clearPreview();
    setItems((prev) =>
      prev.map((it) => (it.productId === productId ? { ...it, unitPriceCentavos: centavos } : it)),
    );
  };

  const removeItem = (productId: number) => {
    clearPreview();
    setItems((prev) => prev.filter((it) => it.productId !== productId));
  };

  const openCheckout = () => {
    setError("");
    if (items.length === 0) return;
    if (!cashGivenStr && !isCredit && splitPayments.length === 0) {
      setExactFollow(true);
      setCashGivenStr(centavosToInput(totalCentavos));
    }
    setCheckoutOpen(true);
  };

  const parsePaymentsStrict = (): {
    valid: boolean;
    error?: string;
    payments: { accountId: number; amountCentavos: number }[];
  } => {
    if (splitPayments.length > 0) {
      const list: { accountId: number; amountCentavos: number }[] = [];
      for (const sp of splitPayments) {
        const raw = sp.amountStr.trim();
        if (!raw) continue;
        const amt = parseMoneyToCentavos(raw);
        if (amt === null || amt < 0) {
          return { valid: false, error: "Enter a valid amount for each split payment.", payments: [] };
        }
        if (amt > 0) list.push({ accountId: sp.accountId, amountCentavos: amt });
      }
      return { valid: true, payments: list };
    }
    const raw = cashGivenStr.trim();
    if (!raw) {
      if (isCredit) return { valid: true, payments: [] };
      return {
        valid: true,
        payments: primaryAccountId ? [{ accountId: primaryAccountId, amountCentavos: totalCentavos }] : [],
      };
    }
    const amt = parseMoneyToCentavos(raw);
    if (amt === null || amt < 0) {
      return { valid: false, error: "Enter a valid payment amount.", payments: [] };
    }
    if (amt === 0) return { valid: true, payments: [] };
    return {
      valid: true,
      payments: primaryAccountId ? [{ accountId: primaryAccountId, amountCentavos: amt }] : [],
    };
  };

  const paymentCheck = useMemo(parsePaymentsStrict, [
    splitPayments,
    cashGivenStr,
    isCredit,
    primaryAccountId,
    totalCentavos,
  ]);
  const computedPayments = paymentCheck.payments;

  const paidTotalCentavos = useMemo(
    () => computedPayments.reduce((s, p) => s + p.amountCentavos, 0),
    [computedPayments],
  );
  const changeCentavos = isCredit ? 0 : Math.max(0, paidTotalCentavos - totalCentavos);
  const unpaidCentavos = isCredit ? Math.max(0, totalCentavos - paidTotalCentavos) : 0;

  const activeMoreCount = useMemo(() => {
    let n = 0;
    if (splitPayments.length > 0) n++;
    if (changeCentavos > 0 && changeAccountId && changeAccountId !== primaryAccountId) n++;
    if (discountCentavos > 0) n++;
    if (localDate && localDate !== todayIso()) n++;
    if (note.trim() !== "") n++;
    return n;
  }, [splitPayments.length, changeCentavos, changeAccountId, primaryAccountId, discountCentavos, localDate, note]);

  const validateAndBuildPayload = () => {
    setError("");
    if (items.length === 0) {
      setError("Add at least one product first.");
      return null;
    }
    if (!parsedDiscount.valid) {
      setError("Enter a valid discount amount (0 or higher).");
      return null;
    }
    if (parsedDiscount.value > subtotalCentavos) {
      setError("Discount cannot be larger than the subtotal.");
      return null;
    }
    if (!paymentCheck.valid) {
      setError(paymentCheck.error ?? "Enter a valid payment amount.");
      return null;
    }
    if (isCredit && !customerName.trim()) {
      setError("Enter the customer name for a pending payment (utang) sale.");
      return null;
    }
    if (!isCredit && paidTotalCentavos < totalCentavos) {
      setError(
        `Payment (${formatCentavos(paidTotalCentavos, currency)}) is less than total (${formatCentavos(totalCentavos, currency)}).`,
      );
      return null;
    }
    const resolvedChangeAccountId =
      changeCentavos > 0
        ? changeAccountId ?? computedPayments[0]?.accountId ?? primaryAccountId
        : undefined;
    return {
      businessId,
      items: items.map((i) => ({
        productId: i.productId,
        qty: i.qty,
        unitPriceCentavos: i.unitPriceCentavos,
      })),
      discountCentavos: parsedDiscount.value,
      payments: computedPayments,
      changeAccountId: resolvedChangeAccountId,
      note: note.trim() || undefined,
      localDate: localDate || undefined,
      isCredit,
      customerName: customerName.trim() || undefined,
      dueDate: dueDate.trim() || undefined,
    };
  };

  const submitSale = async (openReceipt: boolean) => {
    const payload = validateAndBuildPayload();
    if (!payload) return;
    await runLocked(async () => {
      try {
        const saved = await recordSale(payload);
        setCheckoutOpen(false);
        setItems([]);
        setDiscountStr("");
        setIsCredit(false);
        setCustomerName("");
        setDueDate("");
        setNote("");
        setCashGivenStr("");
        setExactFollow(true);
        setSplitPayments([]);
        setChangeAccountId(null);
        setLastSaved(saved);
        void loadProducts();
        onSaved(saved, openReceipt);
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

  const submitCorrection = async (dryRun: boolean) => {
    if (!correctingSale) return;
    const payload = validateAndBuildPayload();
    if (!payload) return;
    await runLocked(async () => {
      try {
        const res = await correctSale({
          businessId,
          saleId: correctingSale.id,
          replacement: payload,
          reason: corrReason.trim() || undefined,
          requestId: corrReqId,
          dryRun,
        });
        if (dryRun) {
          setCorrPreview(res);
        } else {
          onAccountsChanged?.();
          if (res.replacementId && onCorrected) {
            onCorrected(res.replacementId);
          } else {
            onCancelCorrection?.();
          }
        }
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
    <div className="screen-pad" style={{ paddingBottom: 150 }}>
      {isCorrection && correctingSale ? (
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
          <div>
            <strong>Correcting receipt #{correctingSale.receiptNo}</strong>
            <div style={{ fontSize: 12 }}>
              Tap tiles to add/adjust products, then open Checkout to preview &amp; save.
            </div>
          </div>
          {onCancelCorrection ? (
            <button type="button" className="chip" onClick={onCancelCorrection}>
              Cancel
            </button>
          ) : null}
        </div>
      ) : null}

      {!isCorrection && lastSaved ? (
        <div
          className="card"
          style={{
            padding: 12,
            marginBottom: 12,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            borderColor: "var(--brand-accent)",
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              Saved receipt #{lastSaved.receiptNo} · {formatCentavos(lastSaved.totalCentavos, currency)}
              {lastSaved.changeCentavos > 0
                ? ` · Change ${formatCentavos(lastSaved.changeCentavos, currency)}`
                : ""}
            </div>
            <div className="muted" style={{ fontSize: 12 }}>Ready for next sale</div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="chip"
              onClick={() =>
                void shareReceiptText(`Receipt #${lastSaved.receiptNo}`, lastSaved.receiptText)
              }
            >
              Share
            </button>
            <button
              type="button"
              className="chip active"
              onClick={() => onSaved(lastSaved, true)}
            >
              View
            </button>
          </div>
        </div>
      ) : null}

      <ErrorBanner message={error} />

      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
        <input
          className="field-input"
          placeholder="Search product or SKU..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setVisibleCount(40);
          }}
        />
        {categories.length > 0 ? (
          <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
            <button
              type="button"
              className={categoryId === null ? "chip active" : "chip"}
              onClick={() => setCategoryId(null)}
            >
              All
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                className={categoryId === c.id ? "chip active" : "chip"}
                onClick={() => setCategoryId(c.id)}
              >
                {c.name}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="muted">Loading products...</div>
      ) : visibleProducts.length === 0 ? (
        <Note>No products match your search. Add products in Inventory first.</Note>
      ) : (
        <>
          <div className="pos-grid">
            {visibleProducts.map((p) => {
              const inCart = cartMap.get(p.id);
              const avail = p.stockQty + (originalQtyByProduct.get(p.id) ?? 0);
              const out = avail <= 0;
              return (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={out ? -1 : 0}
                  className={`pos-tile${inCart ? " selected" : ""}${out ? " out-of-stock" : ""}`}
                  onClick={() => addOne(p)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      addOne(p);
                    }
                  }}
                >
                  {inCart ? (
                    <button
                      type="button"
                      className="pos-qty-badge"
                      aria-label={`Edit quantity for ${p.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setQtyEditItem(inCart);
                        setQtyEditStr(String(inCart.qty));
                      }}
                    >
                      {inCart.qty}
                    </button>
                  ) : null}
                  <div className="pos-tile-name" style={{ paddingRight: inCart ? 28 : 0 }}>
                    {p.name}
                  </div>
                  <div>
                    <div className="pos-tile-price">
                      {formatCentavos(p.defaultPriceCentavos, currency)}
                    </div>
                    <div className="pos-tile-stock">
                      {out ? "Out of stock" : `Stock: ${avail}`}
                    </div>
                  </div>
                  {inCart ? (
                    <div
                      style={{ display: "flex", gap: 6, marginTop: 4 }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="chip"
                        style={{ flex: 1, justifyContent: "center" }}
                        onClick={() => adjustQty(p.id, -1)}
                      >
                        −
                      </button>
                      <button
                        type="button"
                        className="chip"
                        style={{ flex: 1, justifyContent: "center" }}
                        disabled={inCart.qty >= avail}
                        onClick={() => adjustQty(p.id, 1)}
                      >
                        +
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {filteredProducts.length > visibleCount ? (
            <button
              type="button"
              className="big-btn"
              style={{ marginTop: 12, width: "100%" }}
              onClick={() => setVisibleCount((c) => c + 40)}
            >
              Show more ({filteredProducts.length - visibleCount} remaining)
            </button>
          ) : null}
        </>
      )}

      <div className="pos-sticky-bar">
        <button
          type="button"
          className={items.length > 0 ? "big-btn primary" : "big-btn"}
          style={{ width: "100%" }}
          disabled={items.length === 0}
          onClick={openCheckout}
        >
          {items.length > 0
            ? `${totalQty} item${totalQty === 1 ? "" : "s"} · ${formatCentavos(totalCentavos, currency)} — ${isCorrection ? "Review & preview correction" : "Checkout"}`
            : "Tap products to start a sale"}
        </button>
      </div>

      {qtyEditItem ? (
        <ModalSheet
          title={qtyEditItem.name}
          subtitle={`Available stock: ${qtyEditItem.maxStock}`}
          onClose={() => setQtyEditItem(null)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <label className="field-label">
              <span>Quantity (0 removes item)</span>
              <input
                className="field-input"
                inputMode="numeric"
                value={qtyEditStr}
                onChange={(e) => setQtyEditStr(e.target.value)}
                autoFocus
              />
            </label>
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setQtyEditItem(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="big-btn primary"
                onClick={() => {
                  const n = parseInt(qtyEditStr, 10);
                  if (!Number.isNaN(n)) setExactQty(qtyEditItem.productId, n);
                  setQtyEditItem(null);
                }}
              >
                Update qty
              </button>
            </div>
          </div>
        </ModalSheet>
      ) : null}

      {priceEditItem ? (
        <ModalSheet
          title={`Edit price · ${priceEditItem.name}`}
          onClose={() => setPriceEditItem(null)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
            <label className="field-label">
              <span>Unit price ({currency})</span>
              <input
                className="field-input"
                inputMode="decimal"
                value={priceEditStr}
                onChange={(e) => setPriceEditStr(e.target.value)}
                autoFocus
              />
            </label>
            <div className="row-actions">
              <button type="button" className="big-btn" onClick={() => setPriceEditItem(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="big-btn primary"
                onClick={() => {
                  const c = parseMoneyToCentavos(priceEditStr);
                  if (c !== null && c >= 0) {
                    setItemUnitPrice(priceEditItem.productId, c);
                    setPriceEditItem(null);
                  }
                }}
              >
                Update price
              </button>
            </div>
          </div>
        </ModalSheet>
      ) : null}

      {checkoutOpen ? (
        <ModalSheet
          title={isCorrection && correctingSale ? `Correct receipt #${correctingSale.receiptNo}` : "Checkout"}
          subtitle={`${totalQty} item${totalQty === 1 ? "" : "s"} · Total ${formatCentavos(totalCentavos, currency)}`}
          onClose={() => setCheckoutOpen(false)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>
            <ErrorBanner message={error} />

            <div className="card" style={{ padding: 10 }}>
              {items.map((it) => (
                <div
                  key={it.productId}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 0",
                    borderBottom: "1px solid var(--border-subtle)",
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{it.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {it.qty} ×{" "}
                      <button
                        type="button"
                        style={{
                          background: "none",
                          border: "none",
                          padding: 0,
                          color: "var(--text-accent)",
                          textDecoration: "underline",
                          cursor: "pointer",
                          fontSize: 12,
                        }}
                        onClick={() => {
                          setPriceEditItem(it);
                          setPriceEditStr(centavosToInput(it.unitPriceCentavos));
                        }}
                      >
                        {formatCentavos(it.unitPriceCentavos, currency)}
                      </button>{" "}
                      = {formatCentavos(it.qty * it.unitPriceCentavos, currency)}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button type="button" className="chip" onClick={() => adjustQty(it.productId, -1)}>
                      −
                    </button>
                    <button
                      type="button"
                      className="chip"
                      disabled={it.qty >= it.maxStock}
                      onClick={() => adjustQty(it.productId, 1)}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="chip"
                      aria-label={`Remove ${it.name}`}
                      onClick={() => removeItem(it.productId)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
              {isCorrection ? (
                <button
                  type="button"
                  className="chip"
                  style={{ marginTop: 8 }}
                  onClick={() => setCheckoutOpen(false)}
                >
                  + Add / change products
                </button>
              ) : null}
              {discountCentavos > 0 ? (
                <KV k="Discount" v={`−${formatCentavos(discountCentavos, currency)}`} />
              ) : null}
              <KV k="Total" v={formatCentavos(totalCentavos, currency)} strong />
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className={!isCredit ? "chip active" : "chip"}
                onClick={() => {
                  clearPreview();
                  setIsCredit(false);
                  if (splitPayments.length === 0) {
                    setExactFollow(true);
                    setCashGivenStr(centavosToInput(totalCentavos));
                  }
                }}
              >
                Paid now
              </button>
              <button
                type="button"
                className={isCredit ? "chip active" : "chip"}
                onClick={() => {
                  clearPreview();
                  setIsCredit(true);
                  setExactFollow(false);
                  if (!isCorrection) setCashGivenStr("");
                }}
              >
                Pending payment (utang)
              </button>
            </div>

            {isCredit ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label className="field-label">
                  <span>Customer name *</span>
                  <input
                    className="field-input"
                    list="ate-anne-customers"
                    value={customerName}
                    onChange={(e) => {
                      clearPreview();
                      setCustomerName(e.target.value);
                    }}
                    placeholder="e.g. Ate Maria"
                  />
                  <datalist id="ate-anne-customers">
                    {customers.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </label>
                <label className="field-label">
                  <span>Due date (optional)</span>
                  <input
                    type="date"
                    className="field-input"
                    value={dueDate}
                    onChange={(e) => {
                      clearPreview();
                      setDueDate(e.target.value);
                    }}
                  />
                </label>
              </div>
            ) : null}

            {splitPayments.length === 0 ? (
              <>
                <SectionLabel>{isCredit ? "Down payment account (optional)" : "Payment account"}</SectionLabel>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {accountOptions.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className={primaryAccountId === a.id ? "chip active" : "chip"}
                      onClick={() => {
                        clearPreview();
                        setPrimaryAccountId(a.id);
                      }}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>

                <label className="field-label">
                  <span>{isCredit ? "Amount paid now (leave blank for ₱0)" : "Amount given"}</span>
                  <input
                    className="field-input"
                    inputMode="decimal"
                    value={cashGivenStr}
                    onChange={(e) => {
                      clearPreview();
                      setExactFollow(false);
                      setCashGivenStr(e.target.value);
                    }}
                    placeholder={isCredit ? "0" : centavosToInput(totalCentavos)}
                  />
                </label>

                {!isCredit ? (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={exactFollow ? "chip active" : "chip"}
                      onClick={() => {
                        clearPreview();
                        setExactFollow(true);
                        setCashGivenStr(centavosToInput(totalCentavos));
                      }}
                    >
                      Exact
                    </button>
                    {[100, 200, 500, 1000].map((v) => (
                      <button
                        key={v}
                        type="button"
                        className="chip"
                        onClick={() => {
                          clearPreview();
                          setExactFollow(false);
                          setCashGivenStr(String(v));
                        }}
                      >
                        ₱{v}
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <SectionLabel>Split payments</SectionLabel>
                {splitPayments.map((sp, idx) => (
                  <div key={idx} style={{ display: "flex", gap: 6 }}>
                    <select
                      className="field-input"
                      style={{ flex: 1 }}
                      value={sp.accountId}
                      onChange={(e) => {
                        clearPreview();
                        const copy = [...splitPayments];
                        copy[idx] = { ...copy[idx], accountId: Number(e.target.value) };
                        setSplitPayments(copy);
                      }}
                    >
                      {accountOptions.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                    <input
                      className="field-input"
                      style={{ width: 110 }}
                      inputMode="decimal"
                      value={sp.amountStr}
                      onChange={(e) => {
                        clearPreview();
                        const copy = [...splitPayments];
                        copy[idx] = { ...copy[idx], amountStr: e.target.value };
                        setSplitPayments(copy);
                      }}
                      placeholder="0.00"
                    />
                  </div>
                ))}
                <div style={{ display: "flex", gap: 6 }}>
                  {accounts.length > splitPayments.length ? (
                    <button
                      type="button"
                      className="chip"
                      onClick={() => {
                        clearPreview();
                        const nextAcc =
                          accounts.find((a) => !splitPayments.some((sp) => sp.accountId === a.id)) ??
                          accounts[0];
                        setSplitPayments((prev) => [...prev, { accountId: nextAcc.id, amountStr: "" }]);
                      }}
                    >
                      + Add account
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      clearPreview();
                      const first = splitPayments[0];
                      if (first) {
                        setPrimaryAccountId(first.accountId);
                        setCashGivenStr(centavosToInput(totalCentavos));
                        setExactFollow(!isCredit);
                      }
                      setSplitPayments([]);
                    }}
                  >
                    Switch to single payment
                  </button>
                </div>
              </div>
            )}

            {changeCentavos > 0 ? (
              <KV k="Change (sukli)" v={formatCentavos(changeCentavos, currency)} strong />
            ) : null}
            {isCredit ? (
              <KV k="Unpaid balance" v={formatCentavos(unpaidCentavos, currency)} strong />
            ) : null}

            <button
              type="button"
              className="chip"
              onClick={() => setShowMoreOptions((v) => !v)}
            >
              {showMoreOptions
                ? "Hide more options ▴"
                : `More options${activeMoreCount > 0 ? ` (${activeMoreCount} set)` : " (discount, split, date, note)"} ▾`}
            </button>

            {showMoreOptions ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {splitPayments.length === 0 && accounts.length > 1 ? (
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      clearPreview();
                      setExactFollow(false);
                      setSplitPayments([
                        { accountId: primaryAccountId, amountStr: cashGivenStr },
                        {
                          accountId: accounts.find((a) => a.id !== primaryAccountId)?.id ?? primaryAccountId,
                          amountStr: "",
                        },
                      ]);
                    }}
                  >
                    + Split payment across 2 accounts
                  </button>
                ) : null}
                {changeCentavos > 0 ? (
                  <label className="field-label">
                    <span>Give change (sukli) from</span>
                    <select
                      className="field-input"
                      value={changeAccountId ?? computedPayments[0]?.accountId ?? primaryAccountId}
                      onChange={(e) => {
                        clearPreview();
                        setChangeAccountId(Number(e.target.value));
                      }}
                    >
                      {accountOptions.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                          {a.balanceCentavos !== undefined
                            ? ` (${formatCentavos(a.balanceCentavos, currency)})`
                            : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="field-label">
                  <span>Discount ({currency})</span>
                  <input
                    className="field-input"
                    inputMode="decimal"
                    value={discountStr}
                    onChange={(e) => {
                      clearPreview();
                      setDiscountStr(e.target.value);
                    }}
                    placeholder="0"
                  />
                </label>
                <label className="field-label">
                  <span>Sale date</span>
                  <input
                    type="date"
                    className="field-input"
                    value={localDate}
                    max={todayIso()}
                    onChange={(e) => {
                      clearPreview();
                      setLocalDate(e.target.value);
                    }}
                  />
                </label>
                <label className="field-label">
                  <span>Note (optional)</span>
                  <input
                    className="field-input"
                    value={note}
                    onChange={(e) => {
                      clearPreview();
                      setNote(e.target.value);
                    }}
                    placeholder="Optional note"
                  />
                </label>
              </div>
            ) : null}

            {isCorrection ? (
              <>
                <label className="field-label">
                  <span>Reason for correction (optional)</span>
                  <input
                    className="field-input"
                    value={corrReason}
                    onChange={(e) => setCorrReason(e.target.value)}
                    placeholder="e.g. Wrong quantity or payment method"
                  />
                </label>
                {corrPreview ? <CorrectionPreviewBox preview={corrPreview} currency={currency} /> : null}
                <div className="row-actions" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="big-btn"
                    disabled={busy}
                    onClick={() => (onCancelCorrection ? onCancelCorrection() : setCheckoutOpen(false))}
                  >
                    Cancel
                  </button>
                  {!corrPreview ? (
                    <button
                      type="button"
                      className="big-btn primary"
                      disabled={busy}
                      onClick={() => void submitCorrection(true)}
                    >
                      {busy ? "Checking..." : "Preview changes"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="big-btn primary"
                      disabled={busy}
                      onClick={() => void submitCorrection(false)}
                    >
                      {busy ? "Saving..." : "Save correction"}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className="big-btn primary"
                  disabled={busy}
                  onClick={() => void submitSale(false)}
                >
                  {busy
                    ? "Saving..."
                    : `Save ${formatCentavos(totalCentavos, currency)} & next sale`}
                </button>
                <button
                  type="button"
                  className="big-btn"
                  disabled={busy}
                  onClick={() => void submitSale(true)}
                >
                  Save &amp; view receipt
                </button>
              </div>
            )}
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
        />
      ) : null}
    </div>
  );
}
