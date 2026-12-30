import { invokeCommand } from "./client";
import type { RecordSaleInput } from "./sales";

export interface AccountDeltaPreview {
  accountId: number;
  accountName: string;
  beforeCentavos: number;
  afterCentavos: number;
  deltaCentavos: number;
}

export interface StockDeltaPreview {
  productId: number;
  productName: string;
  sellMode: "piece" | "kilo";
  beforeQty: number;
  afterQty: number;
  deltaQty: number;
}

export interface CorrectionResult {
  dryRun: boolean;
  recordType: string;
  originalId: number;
  replacementId: number | null;
  replacementReceiptNo: number | null;
  accountChanges: AccountDeltaPreview[];
  stockChanges: StockDeltaPreview[];
  saleBalanceBefore: number | null;
  saleBalanceAfter: number | null;
  warnings: string[];
}

export function correctSale(input: {
  businessId: number;
  saleId: number;
  replacement: RecordSaleInput;
  reason?: string;
  requestId?: string;
  dryRun: boolean;
}): Promise<CorrectionResult> {
  return invokeCommand("correct_sale", { input });
}

export function correctCreditPayment(input: {
  businessId: number;
  creditPaymentId: number;
  cancelOnly?: boolean;
  accountId?: number;
  amountCentavos?: number;
  note?: string;
  localDate?: string;
  reason?: string;
  requestId?: string;
  dryRun: boolean;
}): Promise<CorrectionResult> {
  return invokeCommand("correct_credit_payment", { input });
}

export function correctStockIn(input: {
  businessId: number;
  stockInId: number;
  replacement: {
    businessId: number;
    accountId?: number;
    isOpening?: boolean;
    lines: { productId: number; qty: number; lineAmountCentavos: number }[];
    shippingCentavos?: number;
    supplierNote?: string;
    localDate?: string;
  };
  reason?: string;
  requestId?: string;
  dryRun: boolean;
}): Promise<CorrectionResult> {
  return invokeCommand("correct_stock_in", { input });
}

export function correctExpense(input: {
  businessId: number;
  expenseId: number;
  replacement: {
    businessId: number;
    accountId: number;
    category: string;
    description?: string;
    amountCentavos: number;
    localDate?: string;
  };
  reason?: string;
  requestId?: string;
  dryRun: boolean;
}): Promise<CorrectionResult> {
  return invokeCommand("correct_expense", { input });
}

export function correctTransfer(input: {
  businessId: number;
  transferId: number;
  replacement: {
    businessId: number;
    fromAccountId: number;
    toAccountId: number;
    amountCentavos: number;
    feeCentavos?: number;
    note?: string;
    localDate?: string;
  };
  reason?: string;
  requestId?: string;
  dryRun: boolean;
}): Promise<CorrectionResult> {
  return invokeCommand("correct_transfer", { input });
}

export function correctOwnerEntry(input: {
  businessId: number;
  entryId: number;
  replacement: {
    businessId: number;
    direction: "withdrawal" | "contribution";
    accountId: number;
    amountCentavos: number;
    tag?: string;
    note?: string;
    localDate?: string;
  };
  reason?: string;
  requestId?: string;
  dryRun: boolean;
}): Promise<CorrectionResult> {
  return invokeCommand("correct_owner_entry", { input });
}
