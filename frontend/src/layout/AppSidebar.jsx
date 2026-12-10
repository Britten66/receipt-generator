import { NAV, STATUS_CONFIG, fmtStat, FREE_INVOICE_LIMIT } from "../lib/constants";
import { Plus, Pencil, CreditCard, FileText, Trash2, HelpCircle, ReceiptText, Percent, ChartColumn, Wallet } from "lucide-react";
import { ProBadge, ProLockedButton } from "../features/billing/ProLock";
import { hasProAccess } from "../features/billing/proAccess";
import "../features/reports/TaxSummary.css";

export default function AppSidebar({
  receipts, invoiceCount, revenue, outstanding, counts,
  filter, setFilter,
  profile, isFreeTier, atFreeLimit, monthlyInvoiceCount,
  setShowProfileModal, openNewReceipt,
  setShowBilling, setLegal, setShowHelp, setShowTrash,
  onOpenTaxSummary, onOpenInsights, onOpenExpenses, onUpgradeClick,
}) {
  return (
    <aside className="sidebar">

      <div className="sidebar-section sidebar-cta">
        <button className="btn btn-primary btn-create" onClick={openNewReceipt}>
          <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
          <span>New Invoice</span>
        </button>
        <button className="btn btn-ghost btn-create-quote" onClick={() => openNewReceipt("quote")}>
          <Plus size={14} strokeWidth={2} aria-hidden="true" />
          <span>New Quote</span>
        </button>
        {isFreeTier && (
          <div className={`sidebar-limit-hint${atFreeLimit ? " sidebar-limit-hint-full" : ""}`}>
            {atFreeLimit
              ? "Monthly free limit reached, upgrade for unlimited invoices and quotes"
              : `${Math.min(monthlyInvoiceCount, FREE_INVOICE_LIMIT)} of ${FREE_INVOICE_LIMIT} free invoices or quotes used this month`}
          </div>
        )}
      </div>

      <div className="sidebar-section sidebar-stats">
        <div className="stat-block">
          <div className="stat-label">Revenue</div>
          <div className="stat-value">{fmtStat(revenue, profile?.currency)}</div>
        </div>
        <div className="stat-block">
          <div className="stat-label">Outstanding</div>
          <div className="stat-value">{fmtStat(outstanding, profile?.currency)}</div>
          <div className="stat-sub">inc. tax</div>
        </div>
        <div className="stat-block">
          <div className="stat-label">Invoices</div>
          <div className="stat-value">{invoiceCount ?? receipts.length}</div>
        </div>
      </div>

      <div className="sidebar-section sidebar-nav" role="group" aria-labelledby="sidebar-view-label">
        <div className="sidebar-label" id="sidebar-view-label">View</div>
        {NAV.map((n) => (
          <button
            key={n.key}
            className={`sidebar-item${filter === n.key ? " active" : ""}`}
            aria-pressed={filter === n.key}
            onClick={() => setFilter(n.key)}
          >
            {n.label}
            <span className="sidebar-count">
              {n.key === "ALL" ? receipts.length : (counts[n.key] ?? 0)}
            </span>
          </button>
        ))}
      </div>

      {/* Reports are Pro. Free users still see the item, locked, so they
          know it exists; clicking it opens the plans (billing/ProLock.jsx). */}
      {/* Reports. On desktop a list in the sidebar; on phones (App.css,
          "Phone bottom tab bar") the same buttons become a tab bar fixed to
          the bottom of the screen, which is where Pro's extras live. The
          icons and the Invoices tab only show on phones. */}
      <div className="sidebar-section sidebar-reports" role="group" aria-labelledby="sidebar-reports-label">
        <div className="sidebar-label" id="sidebar-reports-label">Reports</div>
        {/* Phones only: the list you are on. Tapping it shows every invoice
            and quote again and goes back to the top of the list. */}
        <button
          type="button"
          className="sidebar-item tabbar-home"
          aria-current="page"
          onClick={() => {
            setFilter("ALL");
            // The list scrolls inside .receipt-grid-wrap on phones.
            document.querySelector(".receipt-grid-wrap")?.scrollTo?.({ top: 0, behavior: "smooth" });
          }}
        >
          <ReceiptText className="tabbar-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>Invoices</span>
        </button>
        {hasProAccess(profile)
          ? (
            <button type="button" className="sidebar-item" onClick={() => onOpenTaxSummary?.()}>
              <Percent className="tabbar-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
              <span>GST/HST{" "}<span className="tabbar-hide">summary</span></span>
            </button>
          )
          : (
            <ProLockedButton source="tax summary" onUpgrade={onUpgradeClick} className="sidebar-item">
              <Percent className="tabbar-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
              <span>GST/HST{" "}<span className="tabbar-hide">summary</span></span>
            </ProLockedButton>
          )}
        {/* Insights opens for everyone: free users get a labelled Example
            preview with the upgrade inside it, so the badge marks it Pro. */}
        <button type="button" className="sidebar-item" aria-haspopup="dialog" onClick={() => onOpenInsights?.()}>
          <ChartColumn className="tabbar-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>Insights</span>{!hasProAccess(profile) && <ProBadge />}
        </button>
        {/* Expenses opens for everyone: without Pro, saved expenses stay
            viewable and downloadable, and adding one is locked inside. */}
        <button type="button" className="sidebar-item" aria-haspopup="dialog" onClick={() => onOpenExpenses?.()}>
          <Wallet className="tabbar-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>Expenses</span>{!hasProAccess(profile) && <ProBadge />}
        </button>
      </div>

      <div className="sidebar-footer">
        {/* Opens Profile (the same account) to set the business name, logo
            and details printed on invoices. Worded so it never reads as
            making a second account. */}
        <button
          type="button"
          className="sidebar-business"
          onClick={() => setShowProfileModal(true)}
          title="The business name and details printed on your invoices"
          aria-label={profile?.business_name
            ? `Edit your business details: ${profile.business_name}`
            : "Your business details, printed on your invoices"}
        >
          {profile?.business_name
            ? <><Pencil size={13} strokeWidth={1.75} aria-hidden="true" /><span>{profile.business_name}</span></>
            : <><Plus size={13} strokeWidth={1.75} aria-hidden="true" /><span>Your business details</span></>}
        </button>
        <div className="sidebar-footer-row" role="group" aria-label="Account actions">
          <button className="sidebar-footer-btn" onClick={() => setShowBilling(true)}>
            <CreditCard size={14} strokeWidth={1.75} />
            <span>Billing</span>
          </button>
          <button className="sidebar-footer-btn" onClick={() => setLegal("terms")}>
            <FileText size={14} strokeWidth={1.75} />
            <span>Terms</span>
          </button>
          <button className="sidebar-footer-btn" onClick={() => setShowTrash(true)} aria-label="Trash, recently deleted invoices">
            <Trash2 size={14} strokeWidth={1.75} />
            <span>Trash</span>
          </button>
          <button className="sidebar-footer-btn" onClick={() => setShowHelp(true)}>
            <HelpCircle size={14} strokeWidth={1.75} />
            <span>Help</span>
          </button>
        </div>
      </div>

    </aside>
  );
}
