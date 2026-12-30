import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, Note, SectionLabel, formatCentavos } from "../../components/Ui";
import { extractErrorMessage } from "../../ipc/business";
import { listPendingPayments, type PendingPayments } from "../../ipc/sales";
import { useI18n } from "../../i18n";

export function PendingPaymentsScreen({
  businessId,
  currency,
  onOpenSale,
}: {
  businessId: number;
  currency: string;
  onOpenSale: (saleId: number) => void;
}) {
  const { t } = useI18n();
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
            <div className="muted">{t("Total still owed by customers")}</div>
            <div style={{ fontSize: 26, fontWeight: 700 }}>{formatCentavos(data.totalOwedCentavos, currency)}</div>
            <div className="muted">
              {t(data.customerCount === 1 ? "{0} customer with pending payment" : "{0} customers with pending payment", { "0": data.customerCount })}
            </div>
          </div>
          {data.customers.length === 0 ? (
            <Note>{t("No pending payments. Sales recorded as pending payment (utang) appear here until they are fully paid.")}</Note>
          ) : null}
          {data.customers.map((c) => (
            <div key={c.customerName}>
              <SectionLabel>{c.customerName || t("Customer")}</SectionLabel>
              <div className="card">
                <div className="row-btn static">
                  <span className="muted">{t("Owed by")} {c.customerName || t("customer")}</span>
                  <strong>{formatCentavos(c.totalOwedCentavos, currency)}</strong>
                </div>
                {c.sales.map((s) => (
                  <button key={s.saleId} type="button" className="row-btn" onClick={() => onOpenSale(s.saleId)}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ fontWeight: 600 }}>{t("Receipt #")}{s.receiptNo}</span>
                      <div className="muted">
                        
                        {t("Sold")} {s.localDate}
                        {s.dueDate ? " · " + t("Due") + " " + s.dueDate + (s.dueDate < today ? " " + t("(overdue)") : "") : ""}
                        {s.paidCentavos > 0 ? " · " + t("Paid") + " " + formatCentavos(s.paidCentavos, currency) : ""}
                      </div>
                      {s.note ? <div className="muted">{s.note}</div> : null}
                    </span>
                    <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <strong>{formatCentavos(s.balanceCentavos, currency)}</strong>
                      <div className="muted">{t("of")} {formatCentavos(s.totalCentavos, currency)}</div>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      ) : !error ? (
        <div className="muted">{t("Loading pending payments...")}</div>
      ) : null}
    </div>
  );
}
