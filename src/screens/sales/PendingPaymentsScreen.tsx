import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, Note, SectionLabel, formatCentavos } from "../../components/Ui";
import { extractErrorMessage } from "../../ipc/business";
import { listPendingPayments, type PendingPayments } from "../../ipc/sales";

export function PendingPaymentsScreen({
  businessId,
  currency,
  onOpenSale,
}: {
  businessId: number;
  currency: string;
  onOpenSale: (saleId: number) => void;
}) {
  const [data, setData] = useState<PendingPayments | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await listPendingPayments(businessId));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  const today = (() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();

  return (
    <div className="screen-pad">
      <ErrorBanner message={error} />
      {data ? (
        <>
          <div className="card" style={{ padding: 14 }}>
            <div className="muted">Total still owed by customers</div>
            <div style={{ fontSize: 26, fontWeight: 700 }}>{formatCentavos(data.totalOwedCentavos, currency)}</div>
            <div className="muted">
              {data.customerCount} customer{data.customerCount === 1 ? "" : "s"} with pending payment
            </div>
          </div>
          {data.customers.length === 0 ? (
            <Note>No pending payments. Sales recorded as pending payment (utang) appear here until they are fully paid.</Note>
          ) : null}
          {data.customers.map((c) => (
            <div key={c.customerName}>
              <SectionLabel>{c.customerName || "Customer"}</SectionLabel>
              <div className="card">
                <div className="row-btn static">
                  <span className="muted">Owed by {c.customerName || "customer"}</span>
                  <strong>{formatCentavos(c.totalOwedCentavos, currency)}</strong>
                </div>
                {c.sales.map((s) => (
                  <button key={s.saleId} type="button" className="row-btn" onClick={() => onOpenSale(s.saleId)}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ fontWeight: 600 }}>Receipt #{s.receiptNo}</span>
                      <div className="muted">
                        Sold {s.localDate}
                        {s.dueDate ? " · Due " + s.dueDate + (s.dueDate < today ? " (overdue)" : "") : ""}
                        {s.paidCentavos > 0 ? " · Paid " + formatCentavos(s.paidCentavos, currency) : ""}
                      </div>
                      {s.note ? <div className="muted">{s.note}</div> : null}
                    </span>
                    <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <strong>{formatCentavos(s.balanceCentavos, currency)}</strong>
                      <div className="muted">of {formatCentavos(s.totalCentavos, currency)}</div>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      ) : !error ? (
        <div className="muted">Loading pending payments...</div>
      ) : null}
    </div>
  );
}
