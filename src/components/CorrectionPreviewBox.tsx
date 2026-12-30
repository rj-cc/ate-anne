import { useEffect, useRef } from "react";
import type { CorrectionResult } from "../ipc/corrections";
import { formatCentavos, KV, Note, SectionLabel } from "./Ui";

export function CorrectionPreviewBox({
  preview,
  currency,
}: {
  preview: CorrectionResult;
  currency: string;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    boxRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [preview]);

  return (
    <div
      ref={boxRef}
      data-testid="correction-preview"
      style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}
    >
      {preview.warnings.map((w, i) => (
        <Note key={i}>{w}</Note>
      ))}

      {preview.accountChanges.length > 0 ? (
        <div className="card" style={{ padding: 12 }}>
          <SectionLabel>Account balance changes</SectionLabel>
          {preview.accountChanges.map((ac) => (
            <KV
              key={ac.accountId}
              k={ac.accountName}
              v={`${formatCentavos(ac.beforeCentavos, currency)} → ${formatCentavos(ac.afterCentavos, currency)} (${ac.deltaCentavos >= 0 ? "+" : ""}${formatCentavos(ac.deltaCentavos, currency)})`}
              strong
            />
          ))}
        </div>
      ) : null}

      {preview.stockChanges.length > 0 ? (
        <div className="card" style={{ padding: 12 }}>
          <SectionLabel>Stock changes</SectionLabel>
          {preview.stockChanges.map((sc) => (
            <KV
              key={sc.productId}
              k={sc.productName}
              v={`${sc.beforeQty} → ${sc.afterQty} (${sc.deltaQty >= 0 ? "+" : ""}${sc.deltaQty})`}
              strong
            />
          ))}
        </div>
      ) : null}

      {preview.saleBalanceBefore !== null && preview.saleBalanceAfter !== null ? (
        <div className="card" style={{ padding: 12 }}>
          <SectionLabel>Unpaid balance (utang)</SectionLabel>
          <KV
            k="Remaining balance"
            v={`${formatCentavos(preview.saleBalanceBefore, currency)} → ${formatCentavos(preview.saleBalanceAfter, currency)}`}
            strong
          />
        </div>
      ) : null}

      {preview.accountChanges.length === 0 &&
      preview.stockChanges.length === 0 &&
      (preview.saleBalanceBefore === null || preview.saleBalanceBefore === preview.saleBalanceAfter) ? (
        <Note>No balance or stock amounts will change. Only details will be updated.</Note>
      ) : null}
    </div>
  );
}
