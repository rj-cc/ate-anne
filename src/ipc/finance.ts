import { invokeCommand } from "./client";
import type { Account } from "./business";

export interface StockInLineDetail {
  id: number;
  productId: number;
  productName: string;
  sellMode: "piece" | "kilo";
  qty: number;
  lineAmountCentavos: number;
  shippingShareCentavos: number;
  landedCostCentavos: number;
}

export interface StockInDetail {
  id: number;
  businessId: number;
  accountId: number;
  accountName: string;
  isOpening: boolean;
  shippingCentavos: number;
  linesTotalCentavos: number;
  totalCentavos: number;
  supplierNote: string | null;
  occurredAt: string;
  localDate: string;
  status: "posted" | "voided";
  voidedAt: string | null;
  voidReason: string | null;
  lines: StockInLineDetail[];
}

export interface ExpenseRecord {
  id: number;
  businessId: number;
  category: string | null;
  description: string | null;
  amountCentavos: number;
  accountId: number;
  accountName: string;
  source: "manual" | "transfer_fee";
  transferId: number | null;
  occurredAt: string;
  localDate: string;
  status: "posted" | "voided";
}

export interface OwnerEntryRecord {
  id: number;
  businessId: number;
  direction: "withdrawal" | "contribution";
  accountId: number;
  accountName: string;
  amountCentavos: number;
  tag: string | null;
  note: string | null;
  occurredAt: string;
  localDate: string;
  status: "posted" | "voided";
}

export interface TransferRecord {
  id: number;
  businessId: number;
  fromAccountId: number;
  fromAccountName: string;
  toAccountId: number;
  toAccountName: string;
  amountCentavos: number;
  feeCentavos: number;
  note: string | null;
  occurredAt: string;
  localDate: string;
  status: "posted" | "voided";
}

export interface MoneyHistoryItem {
  id: number;
  accountId: number;
  accountName: string;
  amountCentavos: number;
  entryType: string;
  refTable: string | null;
  refId: number | null;
  summary: string;
  occurredAt: string;
  localDate: string;
}

export interface CashBankOverview {
  accounts: Account[];
  history: MoneyHistoryItem[];
  transfers: TransferRecord[];
}

export interface OwnerMoneyOverview {
  entries: OwnerEntryRecord[];
  totalWithdrawalsCentavos: number;
  totalContributionsCentavos: number;
  netDrawsCentavos: number;
}

export function getCashBankOverview(
  businessId: number,
  accountId?: number | null
): Promise<CashBankOverview> {
  return invokeCommand<CashBankOverview>("get_cash_bank_overview", {
    businessId,
    accountId: accountId ?? null,
  });
}

export function createAccount(input: {
  businessId: number;
  name: string;
  kind: "cash" | "ewallet" | "bank";
  openingBalanceCentavos?: number;
}): Promise<Account> {
  return invokeCommand<Account>("create_account", { input });
}

export function adjustBalance(input: {
  businessId: number;
  accountId: number;
  countedBalanceCentavos: number;
  reason: string;
}): Promise<Account> {
  return invokeCommand<Account>("adjust_balance", { input });
}

export function recordStockIn(input: {
  businessId: number;
  accountId?: number | null;
  isOpening?: boolean;
  lines: { productId: number; qty: number; lineAmountCentavos: number }[];
  shippingCentavos?: number;
  supplierNote?: string;
}): Promise<StockInDetail> {
  return invokeCommand<StockInDetail>("record_stock_in", { input });
}

export function getStockInDetail(businessId: number, stockInId: number): Promise<StockInDetail> {
  return invokeCommand<StockInDetail>("get_stock_in_detail", { businessId, stockInId });
}

export function voidStockIn(
  businessId: number,
  stockInId: number,
  reason: string
): Promise<StockInDetail> {
  return invokeCommand<StockInDetail>("void_stock_in", { businessId, stockInId, reason });
}

export function getExpenses(businessId: number): Promise<ExpenseRecord[]> {
  return invokeCommand<ExpenseRecord[]>("get_expenses", { businessId });
}

export function recordExpense(input: {
  businessId: number;
  accountId: number;
  category: string;
  description?: string;
  amountCentavos: number;
}): Promise<ExpenseRecord> {
  return invokeCommand<ExpenseRecord>("record_expense", { input });
}

export function voidExpense(businessId: number, expenseId: number): Promise<void> {
  return invokeCommand<void>("void_expense", { businessId, expenseId });
}

export function getOwnerMoney(businessId: number): Promise<OwnerMoneyOverview> {
  return invokeCommand<OwnerMoneyOverview>("get_owner_money", { businessId });
}

export function recordOwnerEntry(input: {
  businessId: number;
  direction: "withdrawal" | "contribution";
  accountId: number;
  amountCentavos: number;
  tag?: string;
  note?: string;
}): Promise<OwnerEntryRecord> {
  return invokeCommand<OwnerEntryRecord>("record_owner_entry", { input });
}

export function voidOwnerEntry(businessId: number, entryId: number): Promise<void> {
  return invokeCommand<void>("void_owner_entry", { businessId, entryId });
}

export function recordTransfer(input: {
  businessId: number;
  fromAccountId: number;
  toAccountId: number;
  amountCentavos: number;
  feeCentavos?: number;
  note?: string;
}): Promise<TransferRecord> {
  return invokeCommand<TransferRecord>("record_transfer", { input });
}

export function voidTransfer(businessId: number, transferId: number): Promise<void> {
  return invokeCommand<void>("void_transfer", { businessId, transferId });
}

export function deleteAccount(
  businessId: number,
  accountId: number
): Promise<{ accountId: number; outcome: "removed" | "archived" }> {
  return invokeCommand("delete_account", { businessId, accountId });
}

export interface StartingBalanceEntry {
  accountId: number;
  amountCentavos: number;
}

export interface VoidBalanceWarning {
  accountId: number;
  accountName: string;
  currentBalanceCentavos: number;
  afterBalanceCentavos: number;
}

export function setStartingBalances(input: {
  businessId: number;
  entries: StartingBalanceEntry[];
  localDate?: string;
}): Promise<Account[]> {
  return invokeCommand("set_starting_balances", { input });
}

export function checkVoidBalanceImpact(
  businessId: number,
  refTable: string,
  refId: number,
): Promise<VoidBalanceWarning[]> {
  return invokeCommand("check_void_balance_impact", {
    businessId,
    refTable,
    refId,
  });
}
