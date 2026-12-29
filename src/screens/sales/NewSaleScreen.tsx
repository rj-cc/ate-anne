import { useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, KV, Note, SectionLabel, formatCentavos, useSubmitLock } from "../../components/Ui";
import { extractErrorMessage, type Account } from "../../ipc/business";
import {
  centavosToInput,
  getInventoryOverview,
  parseMoneyToCentavos,
  type Product,
} from "../../ipc/inventory";
import { listCustomerNames, recordSale, type SaleDetail } from "../../ipc/sales";

function todayLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

interface CartLine {
  product: Product;
  qty: number;
  unitPriceCentavos: number;
  priceInput: string;
}

export function NewSaleScreen({
  businessId,
  currency,
  accounts,
  onSaved,
}: {
  businessId: number;
  currency: string;
  accounts: Account[];
  onSaved: (sale: SaleDetail) => void;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discountInput, setDiscountInput] = useState("");
  const [payments, setPayments] = useState<Record<number, string>>({});
  const [changeAccountId, setChangeAccountId] = useState<number>(accounts[0]?.id ?? 0);
  const [note, setNote] = useState("");
  const [saleDate, setSaleDate] = useState(todayLocal());
  const [isCredit, setIsCredit] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [customers, setCustomers] = useState<string[]>([]);

  useEffect(() => {
    void listCustomerNames(businessId)
      .then(setCustomers)
      .catch(() => setCustomers([]));
  }, [businessId]);
  const { busy, runLocked } = useSubmitLock();
  const [error, setError] = useState("");

  useEffect(() => {
    void getInventoryOverview(businessId, undefined, "name", false)
      .then((ov) => setProducts(ov.products))
      .catch((err) => setError(extractErrorMessage(err)));
  }, [businessId]);

  useEffect(() => {
    if (accounts.length > 0 && !accounts.some((a) => a.id === changeAccountId)) {
      setChangeAccountId(accounts[0].id);
    }
  }, [accounts, changeAccountId]);

  const addProduct = (p: Product) => {
    setError("");
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product.id === p.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [
        ...prev,
        {
          product: p,
          qty: 1,
          unitPriceCentavos: p.defaultPriceCentavos,
          priceInput: centavosToInput(p.defaultPriceCentavos),
        },
      ];
    });
  };

  const setQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.product.id === productId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0)
    );
  };

  const setPrice = (productId: number, raw: string) => {
    const parsed = parseMoneyToCentavos(raw);
    setCart((prev) =>
      prev.map((l) =>
        l.product.id === productId
          ? {
              ...l,
              priceInput: raw,
              unitPriceCentavos: parsed !== null && parsed >= 0 ? parsed : l.unitPriceCentavos,
            }
          : l
      )
    );
  };

  const subtotal = cart.reduce((sum, l) => sum + l.unitPriceCentavos * l.qty, 0);
  const discount = Math.max(0, parseMoneyToCentavos(discountInput) ?? 0);
  const totalDue = Math.max(0, subtotal - discount);
  const estCogs = cart.reduce((sum, l) => sum + l.product.avgCostCentavos * l.qty, 0);
  const estProfit = totalDue - estCogs;

  const paymentList = accounts.map((a) => ({
    account: a,
    amount: Math.max(0, parseMoneyToCentavos(payments[a.id] ?? "") ?? 0),
  }));
  const totalReceived = paymentList.reduce((sum, p) => sum + p.amount, 0);
  const change = Math.max(0, totalReceived - totalDue);

  // Quick-fill exact total into one account
  const fillExact = (accountId: number) => {
    setPayments({ [accountId]: centavosToInput(totalDue) });
  };

  const filteredProducts = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || (p.sku ?? "").toLowerCase().includes(q);
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (cart.length === 0) {
      setError("Tap a product to add it to this sale.");
      return;
    }
    await runLocked(async () => {
    try {
      const saved = await recordSale({
        businessId,
        items: cart.map((l) => ({
          productId: l.product.id,
          qty: l.qty,
          unitPriceCentavos: l.unitPriceCentavos,
        })),
        discountCentavos: discount,
        payments: paymentList
          .filter((p) => p.amount > 0)
          .map((p) => ({ accountId: p.account.id, amountCentavos: p.amount })),
        changeAccountId: change > 0 ? changeAccountId : null,
        note: note.trim() || undefined,
        localDate: saleDate || null,
        isCredit,
        customerName: isCredit ? customerName.trim() : null,
        dueDate: isCredit && dueDate ? dueDate : null,
      });
      onSaved(saved);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  return (
    <form className="screen-pad" onSubmit={(e) => void handleSubmit(e)}>
      <ErrorBanner message={error} />

      <SectionLabel>1. Pick products</SectionLabel>
      <input
        className="field-input"
        type="search"
        value={search}
        placeholder="Filter products..."
        onChange={(e) => setSearch(e.target.value)}
      />

      {filteredProducts.length === 0 ? (
        <Note>No active products found. Add products in Inventory first.</Note>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          {filteredProducts.slice(0, 24).map((p) => (
            <button
              key={p.id}
              type="button"
              className="chip"
              disabled={p.stockQty <= 0}
              onClick={() => addProduct(p)}
            >
              {p.name} ({p.stockQty}) · {formatCentavos(p.defaultPriceCentavos, currency)}
            </button>
          ))}
        </div>
      )}

      {cart.length > 0 ? (
        <>
          <SectionLabel>2. Cart ({cart.length})</SectionLabel>
          <div className="card">
            {cart.map((l) => (
              <div key={l.product.id} className="row-btn static" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{l.product.name}</div>
                    <div className="muted">Stock available: {l.product.stockQty}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button type="button" className="chip" onClick={() => setQty(l.product.id, -1)}>−</button>
                    <strong style={{ minWidth: 24, textAlign: "center" }}>{l.qty}</strong>
                    <button type="button" className="chip" onClick={() => setQty(l.product.id, 1)}>+</button>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <label className="muted" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    Unit price:
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={l.priceInput}
                      onChange={(e) => setPrice(l.product.id, e.target.value)}
                      style={{ width: 100, minHeight: 36, padding: "0 8px", borderRadius: 8, border: "1px solid var(--border-default)", background: "var(--bg-base)", color: "var(--text-primary)", fontSize: 15 }}
                    />
                  </label>
                  <strong>{formatCentavos(l.unitPriceCentavos * l.qty, currency)}</strong>
                </div>
              </div>
            ))}
          </div>

          <label className="field-label">
            Discount (optional)
            <input
              className="field-input"
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={discountInput}
              placeholder="0"
              onChange={(e) => setDiscountInput(e.target.value)}
            />
          </label>

          <label className="field-label">
            Sale date
            <input
              className="field-input"
              type="date"
              value={saleDate}
              max={todayLocal()}
              onChange={(e) => setSaleDate(e.target.value)}
            />
          </label>
          <div className="muted" style={{ marginTop: -4 }}>Defaults to today. Pick an earlier date for a sale you are recording late.</div>

          <SectionLabel>3. Payment</SectionLabel>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            <button type="button" className={!isCredit ? "chip active" : "chip"} onClick={() => setIsCredit(false)}>
              Paid in full
            </button>
            <button type="button" className={isCredit ? "chip active" : "chip"} onClick={() => setIsCredit(true)}>
              Pending payment (utang)
            </button>
          </div>
          {isCredit ? (
            <div className="card" style={{ padding: "4px 14px 12px", marginBottom: 10 }}>
              <label className="field-label">
                Customer name
                <input
                  className="field-input"
                  type="text"
                  list="ate-anne-customers"
                  value={customerName}
                  placeholder="Who owes this payment?"
                  onChange={(e) => setCustomerName(e.target.value)}
                />
                <datalist id="ate-anne-customers">
                  {customers.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
              <label className="field-label">
                Due date (optional)
                <input className="field-input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
              <div className="muted">Stock is deducted now. Enter a down payment below if the customer paid part, or leave it empty if nothing was paid yet.</div>
            </div>
          ) : null}
          <div className="muted" style={{ marginBottom: 6 }}>{isCredit ? "Down payment received (optional, split allowed)" : "Payment received (split allowed)"}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            {accounts.map((a) => (
              <button key={a.id} type="button" className="chip" onClick={() => fillExact(a.id)}>
                Exact {a.name}
              </button>
            ))}
          </div>
          <div className="card" style={{ padding: "4px 14px 12px" }}>
            {accounts.map((a) => (
              <label key={a.id} className="field-label">
                Received in {a.name}
                <input
                  className="field-input"
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={payments[a.id] ?? ""}
                  placeholder="0"
                  onChange={(e) => setPayments((prev) => ({ ...prev, [a.id]: e.target.value }))}
                />
              </label>
            ))}
          </div>

          {change > 0 && !isCredit ? (
            <>
              <SectionLabel>4. Send change (sukli) of {formatCentavos(change, currency)} from</SectionLabel>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {accounts.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className={changeAccountId === a.id ? "chip active" : "chip"}
                    onClick={() => setChangeAccountId(a.id)}
                  >
                    {a.name}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          <label className="field-label">
            Note (optional)
            <input
              className="field-input"
              type="text"
              value={note}
              placeholder="Customer name or note"
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          <SectionLabel>Preview &amp; account effect</SectionLabel>
          <div className="card">
            <KV k="Total due" v={formatCentavos(totalDue, currency)} strong />
            <KV k="Total received" v={formatCentavos(totalReceived, currency)} />
            {isCredit ? (
              <KV k="Pending payment" v={formatCentavos(Math.max(0, totalDue - totalReceived), currency)} strong />
            ) : (
              <KV k="Change (sukli)" v={formatCentavos(change, currency)} />
            )}
            <KV k="Estimated tubo (profit)" v={formatCentavos(estProfit, currency)} strong />
            {paymentList
              .filter((p) => p.amount > 0 || (change > 0 && p.account.id === changeAccountId))
              .map((p) => {
                const net = p.amount - (change > 0 && p.account.id === changeAccountId ? change : 0);
                return (
                  <KV
                    key={p.account.id}
                    k={"Net " + p.account.name}
                    v={(net > 0 ? "+" : "") + formatCentavos(net, currency)}
                  />
                );
              })}
          </div>

          <button
            type="submit"
            className="big-btn primary"
            style={{ marginTop: 16 }}
            disabled={
              busy ||
              (isCredit
                ? totalReceived > totalDue || customerName.trim() === ""
                : totalReceived < totalDue)
            }
          >
            {busy
              ? "Saving sale..."
              : isCredit && customerName.trim() === ""
              ? "Enter the customer name"
              : isCredit && totalReceived > totalDue
              ? "Down payment is more than the total"
              : !isCredit && totalReceived < totalDue
              ? "Enter full payment (" + formatCentavos(totalDue - totalReceived, currency) + " short)"
              : isCredit
              ? "Save sale with pending payment · " + formatCentavos(totalDue, currency)
              : "Save sale · " + formatCentavos(totalDue, currency)}
          </button>
        </>
      ) : null}
    </form>
  );
}
