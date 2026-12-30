import { invokeCommand } from "./client";
import type { Account } from "./business";
import type { SaleSummary } from "./sales";

export interface DashboardSummary {
  todayDate: string;
  monthPrefix: string;
  todaySalesCentavos: number;
  todaySalesCount: number;
  monthSalesCentavos: number;
  monthSalesCount: number;
  monthCogsCentavos: number;
  monthExpensesCentavos: number;
  monthDamagedLostCentavos: number;
  monthNetProfitCentavos: number;
  balances: Account[];
  totalBalanceCentavos: number;
  lowStockCount: number;
  outOfStockCount: number;
  inventoryValueCentavos: number;
  recentSales: SaleSummary[];
  lastBackupAt: string | null;
  backupOverdue: boolean;
  todayReceivedCentavos: number;
  monthReceivedCentavos: number;
  pendingPaymentsCentavos: number;
  pendingPaymentsCount: number;
}

export interface PeriodSalesRow {
  label: string;
  salesCentavos: number;
  cogsCentavos: number;
  grossProfitCentavos: number;
  count: number;
}

export interface BestSellerRow {
  productId: number;
  productName: string;
  sellMode: "piece" | "kilo";
  qtySold: number;
  revenueCentavos: number;
  profitCentavos: number;
}

export interface PaymentMethodRow {
  accountId: number;
  accountName: string;
  paymentInCentavos: number;
  changeOutCentavos: number;
  netCentavos: number;
}

export interface ReportSummary {
  fromDate: string;
  toDate: string;
  salesTotalCentavos: number;
  salesCount: number;
  cogsCentavos: number;
  grossProfitCentavos: number;
  expensesCentavos: number;
  damagedLostCentavos: number;
  netProfitCentavos: number;
  stockBuysCentavos: number;
  ownerWithdrawalsCentavos: number;
  ownerContributionsCentavos: number;
  transfersTotalCentavos: number;
  transferFeesCentavos: number;
  receivedCentavos: number;
  creditSalesCentavos: number;
  creditUnpaidCentavos: number;
  dailySales: PeriodSalesRow[];
  monthlySales: PeriodSalesRow[];
  bestSellers: BestSellerRow[];
  salesByPaymentMethod: PaymentMethodRow[];
}

export interface CsvExportResult {
  cancelled: boolean;
  fileName: string;
  filePath: string;
  rowCount: number;
  csvText: string;
  savedExternally: boolean;
  verified: boolean;
}

export function getDashboardSummary(businessId: number): Promise<DashboardSummary> {
  return invokeCommand<DashboardSummary>("get_dashboard_summary", { businessId });
}

export function getReportSummary(input: {
  businessId: number;
  fromDate: string;
  toDate: string;
}): Promise<ReportSummary> {
  return invokeCommand<ReportSummary>("get_report_summary", { input });
}

export function exportBusinessCsv(input: {
  businessId: number;
  dataset: string;
  fromDate?: string;
  toDate?: string;
}): Promise<CsvExportResult> {
  return invokeCommand<CsvExportResult>("export_business_csv", { input });
}
