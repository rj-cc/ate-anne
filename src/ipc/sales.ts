import { invokeCommand } from "./client";

export interface SaleSummary {
  id: number;
  businessId: number;
  receiptNo: number;
  totalCentavos: number;
  discountCentavos: number;
  cogsCentavos: number;
  profitCentavos: number;
  itemCount: number;
  itemsPreview: string;
  note: string | null;
  occurredAt: string;
  localDate: string;
  status: "posted" | "voided";
  isCredit: boolean;
  customerName: string | null;
  balanceCentavos: number;
  correctedFromReceiptNo?: number | null;
  replacedByReceiptNo?: number | null;
}

export interface SaleItemDetail {
  id: number;
  productId: number;
  productName: string;
  sellMode: "piece" | "kilo";
  enteredByAmount: boolean;
  qty: number;
  unitPriceCentavos: number;
  lineTotalCentavos: number;
  discountShareCentavos: number;
  cogsCentavos: number;
  profitCentavos: number;
}

export interface SalePaymentDetail {
  accountId: number;
  accountName: string;
  amountCentavos: number;
}

export interface AccountNetEffect {
  accountId: number;
  accountName: string;
  netCentavos: number;
}

export interface SaleDetail {
  id: number;
  businessId: number;
  receiptNo: number;
  subtotalCentavos: number;
  discountCentavos: number;
  totalCentavos: number;
  cogsCentavos: number;
  profitCentavos: number;
  changeCentavos: number;
  changeAccountId: number | null;
  changeAccountName: string | null;
  note: string | null;
  occurredAt: string;
  localDate: string;
  status: "posted" | "voided";
  voidedAt: string | null;
  voidReason: string | null;
  items: SaleItemDetail[];
  payments: SalePaymentDetail[];
  accountEffects: AccountNetEffect[];
  receiptText: string;
  isCredit: boolean;
  customerName: string | null;
  dueDate: string | null;
  paidCentavos: number;
  balanceCentavos: number;
  collections: CreditPaymentDetail[];
  correctedFromReceiptNo?: number | null;
  replacedBySaleId?: number | null;
  replacedByReceiptNo?: number | null;
}

export interface CreditPaymentDetail {
  id: number;
  accountId: number;
  accountName: string;
  amountCentavos: number;
  note: string | null;
  occurredAt: string;
  localDate: string;
  status: "posted" | "voided";
}

export interface PendingSale {
  saleId: number;
  receiptNo: number;
  localDate: string;
  dueDate: string | null;
  customerName: string;
  note: string | null;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
}

export interface PendingCustomer {
  customerName: string;
  totalOwedCentavos: number;
  sales: PendingSale[];
}

export interface PendingPayments {
  totalOwedCentavos: number;
  customerCount: number;
  customers: PendingCustomer[];
}

export interface SalesListResponse {
  sales: SaleSummary[];
  months: string[];
  hasMore: boolean;
}

export interface RecordSaleInput {
  businessId: number;
  items: { productId: number; qty: number; unitPriceCentavos: number }[];
  discountCentavos?: number;
  payments: { accountId: number; amountCentavos: number }[];
  changeAccountId?: number | null;
  note?: string;
  localDate?: string;
  isCredit?: boolean;
  customerName?: string | null;
  dueDate?: string | null;
}

export function getSalesList(
  businessId: number,
  opts?: { search?: string; month?: string; limit?: number; offset?: number; includeReplaced?: boolean }
): Promise<SalesListResponse> {
  return invokeCommand<SalesListResponse>("get_sales_list", {
    businessId,
    search: opts?.search || null,
    month: opts?.month || null,
    limit: opts?.limit ?? 40,
    offset: opts?.offset ?? 0,
    includeReplaced: opts?.includeReplaced ?? false,
  });
}

export function getSaleDetail(businessId: number, saleId: number): Promise<SaleDetail> {
  return invokeCommand<SaleDetail>("get_sale_detail", { businessId, saleId });
}

export function recordSale(input: {
  businessId: number;
  items: { productId: number; qty: number; unitPriceCentavos: number }[];
  discountCentavos?: number;
  payments: { accountId: number; amountCentavos: number }[];
  changeAccountId?: number | null;
  note?: string;
  localDate?: string | null;
  isCredit?: boolean;
  customerName?: string | null;
  dueDate?: string | null;
}): Promise<SaleDetail> {
  return invokeCommand<SaleDetail>("record_sale", { input });
}

export function voidSale(businessId: number, saleId: number, reason: string): Promise<SaleDetail> {
  return invokeCommand<SaleDetail>("void_sale", { businessId, saleId, reason });
}

export function shareReceiptText(title: string, text: string): Promise<{ shared: boolean; fallback: string | null }> {
  return invokeCommand<{ shared: boolean; fallback: string | null }>("share_receipt_text", { title, text });
}

export function collectCreditPayment(input: {
  businessId: number;
  saleId: number;
  accountId: number;
  amountCentavos: number;
  note?: string | null;
  localDate?: string | null;
}): Promise<SaleDetail> {
  return invokeCommand<SaleDetail>("collect_credit_payment", { input });
}

export function listPendingPayments(businessId: number): Promise<PendingPayments> {
  return invokeCommand<PendingPayments>("list_pending_payments", { businessId });
}

export function listCustomerNames(businessId: number): Promise<string[]> {
  return invokeCommand<string[]>("list_customer_names", { businessId });
}
