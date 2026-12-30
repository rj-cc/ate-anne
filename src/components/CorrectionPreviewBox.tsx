import { useEffect, useRef } from "react";
import { formatCentavos } from "./Ui";
import type { CorrectionResult } from "../ipc/corrections";
import { useI18n } from "../i18n";
import { formatQty } from "../utils/units";

export function CorrectionPreviewBox({
  preview,
  currency,
}: {
  preview: CorrectionResult;
  currency: string;
}) {
  const { t } = useI18n();
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    boxRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [preview]);

  const hasAccountChanges = preview.accountChanges.length > 0;
  const hasStockChanges = preview.stockChanges.length > 0;
  const hasUtangChange =
    preview.saleBalanceBefore !== undefined &&
    preview.saleBalanceAfter !== undefined &&
    preview.saleBalanceBefore !== preview.saleBalanceAfter;

  return (
    <div ref={boxRef} data-testid="correction-preview" style={{ marginTop: 10, marginBottom: 10 }}>
      {!hasAccountChanges && !hasStockChanges && !hasUtangChange ? (
        <div className="card">
          <div className="muted">{t("No balance or stock amounts will change.")}</div>
        </div>
      ) : null}

      {hasAccountChanges ? (
        <div className="card" style={{ marginBottom: 8 }}>
          <div className="section-label" style={{ marginTop: 0 }}>{t("ACCOUNT BALANCE CHANGES")}</div>
          {preview.accountChanges.map((ac) => {
            const sign = ac.deltaCentavos > 0 ? "+" : "";
            return (
              <div key={ac.accountId} className="kv-row">
                <span>{ac.accountName}</span>
                <strong>
                  {formatCentavos(ac.beforeCentavos, currency)} → {formatCentavos(ac.afterCentavos, currency)} (
                  {sign}
                  {formatCentavos(ac.deltaCentavos, currency)})
                </strong>
              </div>
            );
          })}
        </div>
      ) : null}

      {hasStockChanges ? (
        <div className="card" style={{ marginBottom: 8 }}>
          <div className="section-label" style={{ marginTop: 0 }}>{t("STOCK CHANGES")}</div>
          {preview.stockChanges.map((sc) => {
            const sign = sc.deltaQty > 0 ? "+" : "";
            const mode = sc.sellMode ?? "piece";
            return (
              <div key={sc.productId} className="kv-row">
                <span>{sc.productName}</span>
                <strong>
                  {formatQty(sc.beforeQty, mode)} → {formatQty(sc.afterQty, mode)} ({sign}
                  {formatQty(sc.deltaQty, mode)})
                </strong>
              </div>
            );
          })}
        </div>
      ) : null}

      {hasUtangChange ? (
        <div className="card">
          <div className="section-label" style={{ marginTop: 0 }}>{t("UNPAID BALANCE (UTANG)")}</div>
          <div className="kv-row">
            <span>{t("Remaining balance")}</span>
            <strong>
              {formatCentavos(preview.saleBalanceBefore ?? 0, currency)} →{" "}
              {formatCentavos(preview.saleBalanceAfter ?? 0, currency)}
            </strong>
          </div>
        </div>
      ) : null}
    </div>
  );
}
