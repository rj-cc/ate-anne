import { useI18n } from "./i18n";
import { useCallback, useEffect, useState } from "react";
import appIcon from "./assets/app-icon.png";
import { BusinessFormModal, type BusinessFormValues } from "./components/BusinessFormModal";
import { LockScreen } from "./components/LockScreen";
import { StartingBalancesModal } from "./components/StartingBalancesModal";
import { getLockStatus, type AppLockStatus } from "./ipc/lock";
import { ModalSheet, useSubmitLock } from "./components/Ui";
import { cancelStagedBackup, pickBackupFile, restoreBackup } from "./ipc/backup";
import {
  archiveBusiness,
  createBusiness,
  extractErrorMessage,
  getStartupState,
  listBusinesses,
  restoreBusiness,
  setAppTheme,
  switchBusiness,
  updateBusiness,
  type Business,
  type BusinessDetail,
} from "./ipc/business";
import { BackupScreen } from "./screens/backup/BackupScreen";
import { BusinessesScreen } from "./screens/businesses/BusinessesScreen";
import { DashboardScreen } from "./screens/dashboard/DashboardScreen";
import { CashBankScreen } from "./screens/finance/CashBankScreen";
import { ExpensesScreen } from "./screens/finance/ExpensesScreen";
import { OwnerMoneyScreen } from "./screens/finance/OwnerMoneyScreen";
import { StockInDetailScreen } from "./screens/finance/StockInDetailScreen";
import { StockInScreen } from "./screens/finance/StockInScreen";
import { InventoryScreen } from "./screens/inventory/InventoryScreen";
import { ProductDetailScreen } from "./screens/inventory/ProductDetailScreen";
import { MoreScreen } from "./screens/more/MoreScreen";
import { PickerScreen } from "./screens/picker/PickerScreen";
import { ReportsScreen } from "./screens/reports/ReportsScreen";
import { NewSaleScreen, type SaleDraft } from "./screens/sales/NewSaleScreen";
import type { SaleDetail } from "./ipc/sales";
import type { StockInDetail } from "./ipc/finance";
import { SaleDetailScreen } from "./screens/sales/SaleDetailScreen";
import { SalesListScreen } from "./screens/sales/SalesListScreen";
import { PendingPaymentsScreen } from "./screens/sales/PendingPaymentsScreen";
import { SettingsScreen } from "./screens/settings/SettingsScreen";

type Screen =
  | "picker"
  | "dashboard"
  | "sales"
  | "newSale"
  | "saleDetail"
  | "pending"
  | "inventory"
  | "productDetail"
  | "stockIn"
  | "stockInDetail"
  | "cashBank"
  | "expenses"
  | "ownerMoney"
  | "reports"
  | "more"
  | "businesses"
  | "settings"
  | "backup";

type Tab = "dashboard" | "sales" | "inventory" | "reports" | "more";

const TABS: [Tab, string][] = [
  ["dashboard", "Dashboard"],
  ["sales", "Sales"],
  ["inventory", "Inventory"],
  ["reports", "Reports"],
  ["more", "More"],
];

const TITLES: Record<Screen, string> = {
  picker: "",
  dashboard: "Dashboard",
  sales: "Sales",
  newSale: "New sale",
  saleDetail: "Sale details",
  pending: "Pending payments",
  inventory: "Inventory",
  productDetail: "Product details",
  stockIn: "Stock in",
  stockInDetail: "Stock buy details",
  cashBank: "Cash and Bank",
  expenses: "Business expenses",
  ownerMoney: "Owner money",
  reports: "Reports",
  more: "More",
  businesses: "Business management",
  settings: "Business Settings",
  backup: "Backup & Integrity",
};

const BACK_TO: Partial<Record<Screen, Screen>> = {
  newSale: "sales",
  saleDetail: "sales",
  pending: "sales",
  productDetail: "inventory",
  stockIn: "inventory",
  stockInDetail: "cashBank",
  cashBank: "more",
  expenses: "more",
  ownerMoney: "more",
  businesses: "more",
  settings: "more",
  backup: "more",
};

function tabFor(screen: Screen): Tab | null {
  if (screen === "picker") return null;
  if (screen === "dashboard") return "dashboard";
  if (screen === "sales" || screen === "newSale" || screen === "saleDetail" || screen === "pending") return "sales";
  if (screen === "inventory" || screen === "productDetail" || screen === "stockIn") return "inventory";
  if (screen === "reports") return "reports";
  return "more";
}

function applyResolvedTheme(pref: "system" | "light" | "dark") {
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved = pref === "system" ? (prefersDark ? "dark" : "light") : pref;
  document.documentElement.dataset.theme = resolved;
}

export default function App() {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const { busy, runLocked } = useSubmitLock();
  const [pickerNotice, setPickerNotice] = useState("");
  const [pickerRestore, setPickerRestore] = useState<{
    stagedPath: string;
    displayName: string;
    businessesCount: number | null;
  } | null>(null);
  const [error, setError] = useState("");
  const [modalError, setModalError] = useState("");

  const [screen, setScreen] = useState<Screen>("picker");
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null);
  const [saleBackTo, setSaleBackTo] = useState<Screen>("sales");
  const [selectedStockInId, setSelectedStockInId] = useState<number | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [activeDetail, setActiveDetail] = useState<BusinessDetail | null>(null);
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  const [dateFormat, setDateFormat] = useState("MMM D, YYYY");
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [startingBalancesFor, setStartingBalancesFor] = useState<BusinessDetail | null>(null);
  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null);
  const [hasUnlockedOnce, setHasUnlockedOnce] = useState(false);
  const [correctingSale, setCorrectingSale] = useState<SaleDetail | null>(null);
  const [correctingStockIn, setCorrectingStockIn] = useState<StockInDetail | null>(null);
  const [saleDrafts, setSaleDrafts] = useState<Record<number, SaleDraft>>({});
  const [saleDirty, setSaleDirty] = useState(false);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<(() => void) | null>(null);

  useEffect(() => {
    applyResolvedTheme(theme);
    if (theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyResolvedTheme("system");
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [theme]);

  const loadStartup = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const state = await getStartupState();
      setBusinesses(state.businesses);
      setActiveDetail(state.activeBusiness);
      setTheme(state.theme);
      setDateFormat(state.dateFormat);
      setScreen(state.activeBusiness ? "dashboard" : "picker");
    } catch (err) {
      setError(extractErrorMessage(err));
      setScreen("picker");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const st = await getLockStatus();
        if (alive) {
          setLockStatus(st);
          if (!st.locked) setHasUnlockedOnce(true);
        }
      } catch {
        if (alive) {
          setLockStatus({ enabled: false, available: false, hasDeviceCredential: false, locked: false });
          setHasUnlockedOnce(true);
        }
      }
      if (alive) void loadStartup();
    })();
    (window as unknown as { __ateAnneOnRelock?: () => void }).__ateAnneOnRelock = () => {
      setLockStatus((prev) => (prev ? { ...prev, locked: true } : prev));
    };
    return () => {
      alive = false;
      (window as unknown as { __ateAnneOnRelock?: () => void }).__ateAnneOnRelock = undefined;
    };
  }, [loadStartup]);

  useEffect(() => {
    window.__ateAnneHandleBack = () => {
      if (lockStatus?.locked) {
        return false;
      }
      if (pendingLeaveAction) {
        setPendingLeaveAction(null);
        return true;
      }
      if (window.__ateAnneCloseActiveModal) {
        window.__ateAnneCloseActiveModal();
        return true;
      }
      if (formMode) {
        setModalError("");
        setFormMode(null);
        return true;
      }
      if (pickerRestore) {
        void handleClosePickerRestore();
        return true;
      }
      const backTarget = screen === "saleDetail" ? saleBackTo : BACK_TO[screen];
      if (backTarget) {
        navigate(backTarget);
        return true;
      }
      if (screen !== "dashboard" && screen !== "picker") {
        navigate("dashboard");
        return true;
      }
      return false;
    };
    return () => {
      window.__ateAnneHandleBack = undefined;
    };
  }, [screen, formMode, pickerRestore, lockStatus, pendingLeaveAction, saleDirty]);

  const handlePickWelcomeRestore = async () => {
    await runLocked(async () => {
      setError("");
      setPickerNotice("");
      try {
        const picked = await pickBackupFile();
        if (picked.cancelled || !picked.stagedPath) {
          setPickerNotice(t("Restore cancelled."));
          return;
        }
        setPickerRestore({
          stagedPath: picked.stagedPath,
          displayName: picked.displayName || t("Selected backup file"),
          businessesCount: picked.businessesCount,
        });
      } catch (err) {
        setError(extractErrorMessage(err));
      }
    });
  };

  const handleClosePickerRestore = async () => {
    const cur = pickerRestore;
    setPickerRestore(null);
    if (cur?.stagedPath) {
      try {
        await cancelStagedBackup(cur.stagedPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  const handleConfirmPickerRestore = async () => {
    if (!pickerRestore) return;
    await runLocked(async () => {
      setError("");
      setPickerNotice("");
      try {
        const res = await restoreBackup(pickerRestore.stagedPath);
        setPickerRestore(null);
        setPickerNotice(t("Restored {0} business(es).", { "0": res.businessesCount }));
        await loadStartup();
      } catch (err) {
        setError(extractErrorMessage(err));
        setPickerRestore(null);
      }
    });
  };

  const refreshActiveDetail = async (businessId?: number) => {
    const id = businessId ?? activeDetail?.business.id;
    if (!id) return;
    const updated = await switchBusiness(id);
    setActiveDetail(updated);
  };

  const refreshBusinesses = async () => {
    const list = await listBusinesses(true);
    setBusinesses(list);
  };

  const doNavigate = (next: Screen) => {
    setError("");
    if (next !== "newSale") setCorrectingSale(null);
    if (next !== "stockIn") setCorrectingStockIn(null);
    setScreen(next);
  };

  const navigate = (next: Screen) => {
    if (screen === "newSale" && next !== "newSale" && saleDirty) {
      setPendingLeaveAction(() => () => doNavigate(next));
      return;
    }
    doNavigate(next);
  };

  const handleSelectBusiness = async (businessId: number) => {
    await runLocked(async () => {
    setError("");
    try {
      const detail = await switchBusiness(businessId);
      setActiveDetail(detail);
      setSelectedProductId(null);
      setSelectedSaleId(null);
      setSelectedStockInId(null);
      await refreshBusinesses();
      setScreen("dashboard");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  const handleFormSubmit = async (values: BusinessFormValues) => {
    await runLocked(async () => {
    setModalError("");
    try {
      if (formMode === "create") {
        const detail = await createBusiness({
          name: values.name,
          currency: values.currency,
          lowStockDefault: values.lowStockDefault,
          lowStockKiloDefault: values.lowStockKiloDefault,
          receiptFooter: values.receiptFooter,
        });
        setActiveDetail(detail);
        setSelectedProductId(null);
        setSelectedSaleId(null);
        setSelectedStockInId(null);
        await refreshBusinesses();
        setFormMode(null);
        setScreen("dashboard");
        setStartingBalancesFor(detail);
      } else if (formMode === "edit" && activeDetail) {
        const detail = await updateBusiness({
          businessId: activeDetail.business.id,
          name: values.name,
          currency: values.currency,
          lowStockDefault: values.lowStockDefault,
          lowStockKiloDefault: values.lowStockKiloDefault,
          receiptFooter: values.receiptFooter,
        });
        setActiveDetail(detail);
        await refreshBusinesses();
        setFormMode(null);
      }
    } catch (err) {
      setModalError(extractErrorMessage(err));
    }
    });
  };

  const handleArchiveBusiness = async (businessId: number) => {
    await runLocked(async () => {
    setError("");
    try {
      await archiveBusiness(businessId);
      await refreshBusinesses();
      if (activeDetail && activeDetail.business.id === businessId) {
        setActiveDetail(null);
        setSelectedProductId(null);
        setSelectedSaleId(null);
        setSelectedStockInId(null);
        setScreen("picker");
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  const handleRestoreBusiness = async (businessId: number) => {
    await runLocked(async () => {
    setError("");
    try {
      await restoreBusiness(businessId);
      await refreshBusinesses();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  const handleChangeTheme = async (next: "system" | "light" | "dark") => {
    await runLocked(async () => {
    setError("");
    try {
      await setAppTheme(next);
      setTheme(next);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
    });
  };

  const currentTab = tabFor(screen);

  if (!lockStatus) {
    return (
      <div className="app-shell" style={{ alignItems: "center", justifyContent: "center" }}>
        <div className="muted">{t("Opening Ate Anne...")}</div>
      </div>
    );
  }

  // On cold start before first unlock, never mount or render any business data
  if (lockStatus.locked && !hasUnlockedOnce) {
    return (
      <LockScreen
        available={lockStatus.available}
        hasDeviceCredential={lockStatus.hasDeviceCredential}
        onUnlocked={() => {
          setHasUnlockedOnce(true);
          setLockStatus((prev) => (prev ? { ...prev, locked: false } : prev));
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="app-shell" style={{ alignItems: "center", justifyContent: "center" }}>
        <div className="muted">{t("Opening Ate Anne...")}</div>
      </div>
    );
  }

  return (
    <>
      {lockStatus.locked && hasUnlockedOnce ? (
        <LockScreen
          available={lockStatus.available}
          hasDeviceCredential={lockStatus.hasDeviceCredential}
          onUnlocked={() => setLockStatus((prev) => (prev ? { ...prev, locked: false } : prev))}
        />
      ) : null}
    <div
      className="app-shell"
      style={lockStatus.locked ? { display: "none" } : undefined}
      aria-hidden={lockStatus.locked ? "true" : undefined}
    >
      {screen !== "picker" && activeDetail ? (
        <header className="app-topbar">
          <div className="app-topbar-row">
            {BACK_TO[screen] ? (
              <button
                type="button"
                className="app-back-btn"
                aria-label={t("Back")}
                onClick={() => navigate(BACK_TO[screen]!)}
              >
                ‹
              </button>
            ) : null}
            <div className="app-topbar-title">{t(TITLES[screen])}</div>
            <button
              type="button"
              className="chip"
              onClick={() => navigate("picker")}
              aria-label={t("Switch business")}
            >
              {activeDetail.business.name} ▾
            </button>
          </div>
          <div className="app-topbar-brand">
            <img src={appIcon} alt={t("Ate Anne icon")} />
            <span>{t("Ate Anne")}</span>
          </div>
        </header>
      ) : null}

      <main className="app-content">
        {screen === "picker" || !activeDetail ? (
          <PickerScreen
            businesses={businesses}
            activeBusinessId={activeDetail?.business.id ?? null}
            busy={busy}
            error={error}
            notice={pickerNotice}
            onSelect={(id) => void handleSelectBusiness(id)}
            onAddClick={() => {
              setModalError("");
              setFormMode("create");
            }}
            onRestore={(id) => void handleRestoreBusiness(id)}
            onRestoreFromBackup={() => void handlePickWelcomeRestore()}
          />
        ) : null}

        {screen === "dashboard" && activeDetail ? (
          <DashboardScreen
            detail={activeDetail}
            onNewSale={() => navigate("newSale")}
            onOpenPending={() => navigate("pending")}
            onOpenSale={(saleId) => {
              setSelectedSaleId(saleId);
              navigate("saleDetail");
            }}
            onOpenCashBank={() => navigate("cashBank")}
            onOpenInventory={() => navigate("inventory")}
            onOpenReports={() => navigate("reports")}
            onOpenBackup={() => navigate("backup")}
          />
        ) : null}

        {screen === "sales" && activeDetail ? (
          <SalesListScreen
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            draftItemCount={(() => {
              const d = saleDrafts[activeDetail.business.id];
              if (!d) return 0;
              return d.items.some((it) => it.sellMode === "kilo") ? d.items.length : d.items.reduce((s, it) => s + it.qty, 0);
            })()}
            onNewSale={() => navigate("newSale")}
            onOpenPending={() => navigate("pending")}
            onOpenSale={(sid) => {
              setSelectedSaleId(sid);
              setSaleBackTo("sales");
              navigate("saleDetail");
            }}
          />
        ) : null}

        {screen === "pending" && activeDetail ? (
          <PendingPaymentsScreen
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            onOpenSale={(sid) => {
              setSelectedSaleId(sid);
              setSaleBackTo("pending");
              navigate("saleDetail");
            }}
          />
        ) : null}

        {screen === "newSale" && activeDetail ? (
          <NewSaleScreen
            key={correctingSale ? `corr-sale-${correctingSale.id}` : `new-sale-${activeDetail.business.id}`}
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            accounts={activeDetail.accounts}
            initialDraft={correctingSale ? null : saleDrafts[activeDetail.business.id] ?? null}
            correctingSale={correctingSale}
            onCancelCorrection={() => {
              const prevId = correctingSale?.id;
              setCorrectingSale(null);
              if (prevId) setSelectedSaleId(prevId);
              doNavigate("saleDetail");
            }}
            onCorrected={(replacementId) => {
              setCorrectingSale(null);
              void refreshActiveDetail(activeDetail.business.id);
              setSelectedSaleId(replacementId);
              doNavigate("saleDetail");
            }}
            onDraftChange={(draft) => {
              setSaleDrafts((prev) => {
                const next = { ...prev };
                if (!draft) delete next[activeDetail.business.id];
                else next[activeDetail.business.id] = draft;
                return next;
              });
            }}
            onDirtyChange={setSaleDirty}
            onSaved={(saved, openReceipt) => {
              setSaleDirty(false);
              setSaleDrafts((prev) => {
                const next = { ...prev };
                delete next[activeDetail.business.id];
                return next;
              });
              void refreshActiveDetail(activeDetail.business.id);
              if (openReceipt) {
                setSelectedSaleId(saved.id);
                doNavigate("saleDetail");
              }
            }}
            onAccountsChanged={() => void refreshActiveDetail(activeDetail.business.id)}
          />
        ) : null}

        {screen === "saleDetail" && activeDetail && selectedSaleId !== null ? (
          <SaleDetailScreen
            businessId={activeDetail.business.id}
            saleId={selectedSaleId}
            currency={activeDetail.settings.currency}
            accounts={activeDetail.accounts}
            onMutated={() => void refreshActiveDetail(activeDetail.business.id)}
            onOpenSale={(sid) => {
              setSelectedSaleId(sid);
            }}
            onStartCorrectSale={(s) => {
              setCorrectingSale(s);
              doNavigate("newSale");
            }}
          />
        ) : null}

        {screen === "inventory" && activeDetail ? (
          <InventoryScreen
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            accounts={activeDetail.accounts}
            businesses={businesses}
            onAccountsChanged={() => void refreshActiveDetail(activeDetail.business.id)}
            onOpenProduct={(pid) => {
              setSelectedProductId(pid);
              navigate("productDetail");
            }}
            onOpenStockIn={() => navigate("stockIn")}
          />
        ) : null}

        {screen === "productDetail" && activeDetail && selectedProductId !== null ? (
          <ProductDetailScreen
            businessId={activeDetail.business.id}
            productId={selectedProductId}
            currency={activeDetail.settings.currency}
            onDeleted={() => navigate("inventory")}
          />
        ) : null}

        {screen === "stockIn" && activeDetail ? (
          <StockInScreen
            key={correctingStockIn ? `corr-si-${correctingStockIn.id}` : `new-si-${activeDetail.business.id}`}
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            accounts={activeDetail.accounts}
            correctingStockIn={correctingStockIn}
            onAccountsChanged={() => void refreshActiveDetail(activeDetail.business.id)}
            onCancelCorrection={() => {
              const prevId = correctingStockIn?.id;
              setCorrectingStockIn(null);
              if (prevId) setSelectedStockInId(prevId);
              doNavigate("stockInDetail");
            }}
            onCorrected={(replacementId) => {
              setCorrectingStockIn(null);
              void refreshActiveDetail(activeDetail.business.id);
              setSelectedStockInId(replacementId);
              doNavigate("stockInDetail");
            }}
            onSaved={(saved) => {
              void refreshActiveDetail(activeDetail.business.id);
              setSelectedStockInId(saved.id);
              navigate("stockInDetail");
            }}
          />
        ) : null}

        {screen === "stockInDetail" && activeDetail && selectedStockInId !== null ? (
          <StockInDetailScreen
            businessId={activeDetail.business.id}
            stockInId={selectedStockInId}
            currency={activeDetail.settings.currency}
            accounts={activeDetail.accounts}
            onMutated={() => void refreshActiveDetail(activeDetail.business.id)}
            onOpenStockIn={(id) => setSelectedStockInId(id)}
            onStartCorrectStockIn={(si) => {
              setCorrectingStockIn(si);
              doNavigate("stockIn");
            }}
          />
        ) : null}

        {screen === "cashBank" && activeDetail ? (
          <CashBankScreen
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            onOpenStockInDetail={(id) => {
              setSelectedStockInId(id);
              navigate("stockInDetail");
            }}
            onOpenSaleDetail={(id) => {
              setSelectedSaleId(id);
              navigate("saleDetail");
            }}
            onMutated={() => void refreshActiveDetail(activeDetail.business.id)}
          />
        ) : null}

        {screen === "expenses" && activeDetail ? (
          <ExpensesScreen
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            accounts={activeDetail.accounts}
            onMutated={() => void refreshActiveDetail(activeDetail.business.id)}
          />
        ) : null}

        {screen === "ownerMoney" && activeDetail ? (
          <OwnerMoneyScreen
            businessId={activeDetail.business.id}
            currency={activeDetail.settings.currency}
            accounts={activeDetail.accounts}
            onMutated={() => void refreshActiveDetail(activeDetail.business.id)}
          />
        ) : null}

        {screen === "reports" && activeDetail ? (
          <ReportsScreen detail={activeDetail} />
        ) : null}

        {screen === "more" && activeDetail ? (
          <MoreScreen
            businessName={activeDetail.business.name}
            onOpenProducts={() => navigate("inventory")}
            onOpenStockIn={() => navigate("stockIn")}
            onOpenCashBank={() => navigate("cashBank")}
            onOpenExpenses={() => navigate("expenses")}
            onOpenOwnerMoney={() => navigate("ownerMoney")}
            onOpenBusinesses={() => navigate("businesses")}
            onOpenSettings={() => navigate("settings")}
            onOpenBackup={() => navigate("backup")}
          />
        ) : null}

        {screen === "businesses" && activeDetail ? (
          <BusinessesScreen
            businesses={businesses}
            activeDetail={activeDetail}
            busy={busy}
            error={error}
            onSwitch={(id) => void handleSelectBusiness(id)}
            onAddClick={() => {
              setModalError("");
              setFormMode("create");
            }}
            onEditClick={() => {
              setModalError("");
              setFormMode("edit");
            }}
            onArchive={(id) => void handleArchiveBusiness(id)}
            onRestore={(id) => void handleRestoreBusiness(id)}
          />
        ) : null}

        {screen === "backup" ? (
          <BackupScreen
            onRestored={() => void loadStartup()}
            onOpenReports={() => navigate("reports")}
          />
        ) : null}

        {screen === "settings" && activeDetail ? (
          <SettingsScreen
            detail={activeDetail}
            theme={theme}
            dateFormat={dateFormat}
            busy={busy}
            error={error}
            onChangeTheme={(next) => void handleChangeTheme(next)}
            onOpenBusinesses={() => navigate("businesses")}
            onEditBusiness={() => {
              setModalError("");
              setFormMode("edit");
            }}
            onOpenBackup={() => navigate("backup")}
            onOpenReports={() => navigate("reports")}
          />
        ) : null}
      </main>

      {currentTab && activeDetail ? (
        <nav className="app-bottomnav" aria-label={t("Main navigation")}>
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={currentTab === id ? "app-nav-btn active" : "app-nav-btn"}
              onClick={() => navigate(id)}
            >
              {t(label)}
            </button>
          ))}
        </nav>
      ) : null}

      {formMode ? (
        <BusinessFormModal
          mode={formMode}
          initial={
            formMode === "edit" && activeDetail
              ? {
                  name: activeDetail.business.name,
                  currency: activeDetail.settings.currency,
                  lowStockDefault: activeDetail.settings.lowStockDefault,
            lowStockKiloDefault: activeDetail.settings.lowStockKiloDefault,
                  receiptFooter: activeDetail.settings.receiptFooter,
                }
              : undefined
          }
          busy={busy}
          error={modalError}
          onCancel={() => {
            setModalError("");
            setFormMode(null);
          }}
          onSubmit={(vals) => void handleFormSubmit(vals)}
        />
      ) : null}
      {pickerRestore ? (
        <ModalSheet
          title={t("Restore from this backup?")}
          subtitle={t("Restoring replaces every business and record currently on this phone. Ate Anne saves an automatic safety copy first.")}
          onClose={() => void handleClosePickerRestore()}
        >
          <div className="note-box" style={{ wordBreak: "break-all", fontSize: 13 }}>
            <strong>{pickerRestore.displayName}</strong>
            {pickerRestore.businessesCount !== null ? (
              <div className="muted" style={{ marginTop: 4 }}>
                
                {t("Verified backup ·")} {pickerRestore.businessesCount}  {t("business(es)")}
              </div>
            ) : null}
          </div>
          <div className="row-actions" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="big-btn"
              disabled={busy}
              onClick={() => void handleClosePickerRestore()}
            >
              
              {t("Cancel")}
            </button>
            <button
              type="button"
              className="big-btn danger"
              disabled={busy}
              onClick={() => void handleConfirmPickerRestore()}
            >
              {busy ? t("Restoring...") : t("Restore now")}
            </button>
          </div>
        </ModalSheet>
      ) : null}
      {startingBalancesFor ? (
        <StartingBalancesModal
          businessId={startingBalancesFor.business.id}
          businessName={startingBalancesFor.business.name}
          currency={startingBalancesFor.settings.currency}
          accounts={startingBalancesFor.accounts}
          onDone={() => {
            const id = startingBalancesFor.business.id;
            setStartingBalancesFor(null);
            void refreshActiveDetail(id);
          }}
        />
      ) : null}
      {pendingLeaveAction && activeDetail ? (
        <ModalSheet
          title={t("Leave this unfinished sale?")}
          subtitle={t("You have items in this sale that have not been saved yet.")}
          onClose={() => setPendingLeaveAction(null)}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
            <button
              type="button"
              className="big-btn primary"
              onClick={() => setPendingLeaveAction(null)}
            >
              
              {t("Stay")}
            </button>
            <button
              type="button"
              className="big-btn"
              onClick={() => {
                const act = pendingLeaveAction;
                setPendingLeaveAction(null);
                setSaleDirty(false);
                act();
              }}
            >
              
              {t("Keep draft and leave")}
            </button>
            <button
              type="button"
              className="big-btn danger"
              onClick={() => {
                const act = pendingLeaveAction;
                setPendingLeaveAction(null);
                setSaleDirty(false);
                setSaleDrafts((prev) => {
                  const next = { ...prev };
                  delete next[activeDetail.business.id];
                  return next;
                });
                act();
              }}
            >
              
              {t("Discard sale")}
            </button>
          </div>
        </ModalSheet>
      ) : null}
    </div>
    </>
  );
}
