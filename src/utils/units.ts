import { formatCentavos } from "../components/Ui";

export type SellMode = "piece" | "kilo";

/** Format integer qty (pieces or integer grams) for display. Never mixes grams and pieces. */
export function formatQty(qty: number, sellMode: SellMode = "piece", unitLabel?: string | null): string {
  if (sellMode === "kilo") {
    const sign = qty < 0 ? "-" : "";
    const abs = Math.abs(Math.round(qty));
    const whole = Math.floor(abs / 1000);
    const frac = abs % 1000;
    return `${sign}${whole}.${String(frac).padStart(3, "0")} kg`;
  }
  const u = unitLabel && unitLabel.trim() ? ` ${unitLabel.trim()}` : "";
  return `${Math.round(qty)}${u}`;
}

/** Format qty for text input editing (e.g. 1500g -> "1.5", 350g -> "0.35", 5 pcs -> "5"). */
export function formatQtyForInput(qty: number, sellMode: SellMode = "piece"): string {
  if (sellMode === "kilo") {
    const kg = qty / 1000;
    return Number(kg.toFixed(3)).toString();
  }
  return String(Math.round(qty));
}

/** Parse a kg decimal string ("0.35", "1.786", "2") strictly into integer grams. */
export function parseKgToGrams(raw: string): number | null {
  const s = raw.trim().replace(/,/g, "");
  if (!s) return null;
  if (!/^\d+(\.\d{0,3})?$/.test(s)) return null;
  const [wholeStr, fracStr = ""] = s.split(".");
  const whole = parseInt(wholeStr, 10);
  const frac = parseInt(fracStr.padEnd(3, "0"), 10);
  if (!Number.isFinite(whole) || !Number.isFinite(frac)) return null;
  return whole * 1000 + frac;
}

/** Parse whole piece count strictly. */
export function parsePieceQty(raw: string): number | null {
  const s = raw.trim().replace(/,/g, "");
  if (!/^\d+$/.test(s)) return null;
  const n = parseInt(s, 10);
  return Number.isSafeInteger(n) ? n : null;
}

/** Exact integer-rounded line total in centavos matching Rust compute_kilo_line_total. */
export function computeKiloLineTotal(qtyGrams: number, pricePerKgCentavos: number): number {
  const num = BigInt(Math.round(qtyGrams)) * BigInt(Math.round(pricePerKgCentavos)) + 500n;
  return Number(num / 1000n);
}

/** Exact integer-rounded grams for a peso amount matching Rust grams_for_peso_amount. */
export function gramsForPesoAmount(amountCentavos: number, pricePerKgCentavos: number): number | null {
  if (amountCentavos <= 0 || pricePerKgCentavos <= 0) return null;
  const a = BigInt(Math.round(amountCentavos));
  const p = BigInt(Math.round(pricePerKgCentavos));
  const grams = Number((a * 1000n + p / 2n) / p);
  return grams > 0 ? grams : null;
}

/** Format unit selling price with /kg suffix for kilo products. */
export function formatPriceWithUnit(centavos: number, currency: string, sellMode: SellMode = "piece"): string {
  const base = formatCentavos(centavos, currency);
  return sellMode === "kilo" ? `${base}/kg` : base;
}

/** Format profit margin helper for quick price edit UI. */
export function formatMarginSummary(
  sellPriceCentavos: number,
  avgCostCentavos: number,
  currency: string,
  sellMode: SellMode = "piece",
): string {
  const diff = sellPriceCentavos - avgCostCentavos;
  const sign = diff > 0 ? "+" : "";
  const pct = sellPriceCentavos > 0 ? Math.round((diff / sellPriceCentavos) * 100) : 0;
  const unit = sellMode === "kilo" ? "/kg" : "/pc";
  return `${sign}${formatCentavos(diff, currency)}${unit} (${pct}%)`;
}
