import { invokeCommand } from "./client";

export interface Product {
  id: number;
  businessId: number;
  name: string;
  sku: string | null;
  categoryId: number | null;
  categoryName: string | null;
  unit: string | null;
  sellMode: "piece" | "kilo";
  defaultPriceCentavos: number;
  lowStockThreshold: number | null;
  stockQty: number;
  stockValueCentavos: number;
  avgCostCentavos: number;
  openingDone: boolean;
  notes: string | null;
  archivedAt: string | null;
}

export interface StockMovement {
  id: number;
  businessId: number;
  productId: number;
  movementType: string;
  qtyDelta: number;
  valueDeltaCentavos: number;
  qtyBefore: number;
  qtyAfter: number;
  valueAfterCentavos: number;
  refTable: string | null;
  refId: number | null;
  reversesMovementId: number | null;
  note: string | null;
  occurredAt: string;
  localDate: string;
}

export interface Category {
  id: number;
  businessId: number;
  name: string;
}

export interface InventoryOverview {
  products: Product[];
  categories: Category[];
  totalInventoryValueCentavos: number;
  totalUnits: number;
  lowStockCount: number;
  outOfStockCount: number;
  defaultLowStock: number;
  defaultLowStockKilo: number;
}

export interface ProductDetail {
  product: Product;
  movements: StockMovement[];
}

export function parseMoneyToCentavos(raw: string): number | null {
  const cleaned = raw.replace(/[₱,\s]/g, "");
  if (!cleaned) return 0;
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const neg = cleaned.startsWith("-");
  const body = neg ? cleaned.slice(1) : cleaned;
  const [wholePart, fracPart = ""] = body.split(".");
  const whole = Number.parseInt(wholePart, 10);
  const frac = Number.parseInt(fracPart.padEnd(2, "0"), 10);
  if (Number.isNaN(whole) || Number.isNaN(frac)) return null;
  const val = whole * 100 + frac;
  return neg ? -val : val;
}

export function centavosToInput(centavos: number): string {
  if (centavos === 0) return "0";
  const whole = Math.floor(Math.abs(centavos) / 100);
  const frac = Math.abs(centavos) % 100;
  const sign = centavos < 0 ? "-" : "";
  return frac === 0 ? sign + String(whole) : sign + String(whole) + "." + String(frac).padStart(2, "0");
}

export function getInventoryOverview(
  businessId: number,
  search?: string,
  sortBy?: string,
  includeArchived = false
): Promise<InventoryOverview> {
  return invokeCommand<InventoryOverview>("get_inventory_overview", {
    businessId,
    search: search || null,
    sortBy: sortBy || "name",
    includeArchived,
  });
}

export function getProductDetail(businessId: number, productId: number): Promise<ProductDetail> {
  return invokeCommand<ProductDetail>("get_product_detail", { businessId, productId });
}

export function createProduct(input: {
  businessId: number;
  name: string;
  defaultPriceCentavos: number;
  sku?: string;
  categoryName?: string;
  unit?: string;
  lowStockThreshold?: number | null;
  notes?: string;
}): Promise<Product> {
  return invokeCommand<Product>("create_product", { input });
}

export function updateProduct(input: {
  businessId: number;
  productId: number;
  name: string;
  defaultPriceCentavos: number;
  sku?: string;
  categoryName?: string;
  unit?: string;
  lowStockThreshold?: number | null;
  notes?: string;
}): Promise<Product> {
  return invokeCommand<Product>("update_product", { input });
}

export function archiveProduct(businessId: number, productId: number): Promise<Product> {
  return invokeCommand<Product>("archive_product", { businessId, productId });
}

export function restoreProduct(businessId: number, productId: number): Promise<Product> {
  return invokeCommand<Product>("restore_product", { businessId, productId });
}

export function setOpeningStock(input: {
  businessId: number;
  productId: number;
  qty: number;
  totalCostCentavos: number;
  note?: string;
}): Promise<ProductDetail> {
  return invokeCommand<ProductDetail>("set_opening_stock", { input });
}

export function adjustStock(input: {
  businessId: number;
  productId: number;
  countedQty: number;
  addedUnitCostCentavos?: number | null;
  reason: string;
}): Promise<ProductDetail> {
  return invokeCommand<ProductDetail>("adjust_stock", { input });
}

export function recordDamagedLost(input: {
  businessId: number;
  productId: number;
  qty: number;
  actualQty?: number | null;
  reason: string;
}): Promise<ProductDetail> {
  return invokeCommand<ProductDetail>("record_damaged_lost", { input });
}

export function deleteProduct(
  businessId: number,
  productId: number
): Promise<{ productId: number; outcome: "removed" | "hidden"; remainingStock: number }> {
  return invokeCommand("delete_product", { businessId, productId });
}

export interface BatchProductItemInput {
  name: string;
  defaultPriceCentavos: number;
  sku?: string;
  categoryName?: string;
  unit?: string;
  sellMode?: "piece" | "kilo";
  lowStockThreshold?: number;
  notes?: string;
  qty?: number;
  totalCostCentavos?: number;
}

export interface CreateProductsBatchInput {
  businessId: number;
  items: BatchProductItemInput[];
  stockMode?: "opening" | "purchase";
  accountId?: number;
  supplierNote?: string;
  localDate?: string;
}

export interface ExportProductListResult {
  fileName: string;
  filePath: string;
  count: number;
}

export interface ImportCandidate {
  name: string;
  defaultPriceCentavos: number;
  sku: string | null;
  categoryName: string | null;
  unit: string | null;
  sellMode: "piece" | "kilo";
  lowStockThreshold: number | null;
  notes: string | null;
  stockQty: number;
  stockValueCentavos: number;
  isDuplicate: boolean;
}

export interface ImportSourceBusiness {
  businessId: number;
  businessName: string;
  products: ImportCandidate[];
}

export interface ProductImportPreview {
  sourceLabel: string;
  businesses: ImportSourceBusiness[];
}

export interface ImportProductsResult {
  importedCount: number;
  skippedCount: number;
  products: Product[];
}

export function createProductsBatch(input: CreateProductsBatchInput): Promise<Product[]> {
  return invokeCommand("create_products_batch", { input });
}

export function exportProductList(businessId: number): Promise<ExportProductListResult> {
  return invokeCommand("export_product_list", { businessId });
}

export function previewImportFromBusiness(
  targetBusinessId: number,
  sourceBusinessId: number,
): Promise<ProductImportPreview> {
  return invokeCommand("preview_import_from_business", {
    targetBusinessId,
    sourceBusinessId,
  });
}

export function previewImportFromFile(
  targetBusinessId: number,
  kind: "backup" | "list",
  filePath?: string,
): Promise<ProductImportPreview> {
  return invokeCommand("preview_import_from_file", {
    targetBusinessId,
    kind,
    filePath: filePath ?? null,
  });
}

export function importProducts(input: {
  businessId: number;
  items: Omit<ImportCandidate, "isDuplicate">[];
  includeStock: boolean;
  skipDuplicates: boolean;
}): Promise<ImportProductsResult> {
  return invokeCommand("import_products", { input });
}

export function updateProductPrice(
  businessId: number,
  productId: number,
  defaultPriceCentavos: number,
): Promise<Product> {
  return invokeCommand<Product>("update_product_price", { businessId, productId, defaultPriceCentavos });
}
