import { NAV, STATUS_CONFIG, fmtStat, FREE_INVOICE_LIMIT } from "../lib/constants";
import { Plus, Pencil, CreditCard, FileText, Trash2, HelpCircle } from "lucide-react";

export default function AppSidebar({
  receipts, invoiceCount, revenue, outstanding, counts,
  filter, setFilter,
  profile, isFreeTier, atFreeLimit, monthlyInvoiceCount,
  setShowProfileModal, openNewReceipt,
  setShowBilling, setLegal, setShowHelp, setShowTrash,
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

      <div className="sidebar-footer">
        <button
          className="btn btn-ghost btn-business"
          onClick={() => setShowProfileModal(true)}
        >
          {profile?.business_name
            ? <><Pencil size={13} strokeWidth={1.75} /><span>{profile.business_name}</span></>
            : <><Plus size={13} strokeWidth={1.75} /><span>Add Business Profile</span></>}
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
          <button className="sidebar-footer-btn trash-btn" onClick={() => setShowTrash(true)} aria-label="Trash, recently deleted invoices">
            <Trash2 size={14} strokeWidth={1.75} />
            <span>Trash</span>
          </button>
          <button className="sidebar-footer-btn help-btn" onClick={() => setShowHelp(true)}>
            <HelpCircle size={14} strokeWidth={1.75} />
            <span>Help</span>
          </button>
        </div>
      </div>

    </aside>
  );
}
