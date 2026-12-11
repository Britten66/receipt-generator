import { useState, useMemo, useEffect } from "react";
import { fetchReceipts, fetchReceiptById, createReceipt, updateReceipt, deleteReceipt, convertQuoteToInvoice } from "../../api/receipts";
import { STATUS_CONFIG, STATUS_LABELS, FREE_INVOICE_LIMIT, isQuote } from "../../lib/constants";
import posthog from "posthog-js";

export function useInvoices({ session, profile, showToast, onLimitReached }) {
  const [receipts, setReceipts]           = useState([]);
  const [loading, setLoading]             = useState(true);
  const [filter, setFilter]               = useState("ALL");
  const [selected, setSelected]           = useState(null);
  const [showForm, setShowForm]           = useState(false);
  const [editingReceipt, setEditingReceipt] = useState(null);
  const [newDocumentType, setNewDocumentType] = useState("invoice");
  // Fields a new invoice starts with, e.g. { customer_name } when opened from
  // a "Remind me to invoice" notification. null for a blank invoice.
  const [newPrefill, setNewPrefill]       = useState(null);

  const isFreeTier = !profile?.tier || profile.tier === "free";
  // Grandfathered users (signed up before the cap shipped, see migration 018) are
  // permanently exempt - the cap only applies to accounts created after it went live.
  const isGrandfathered = !!profile?.legacy_unlimited_invoices;
  // Monthly cap, not "active invoices right now": monthly_invoice_count is computed
  // server-side (supabase/functions/profile/index.ts) from invoices created since the
  // start of the current calendar month, so deleting an invoice does NOT free up a
  // slot within the same month. That's deliberate - an active-count cap can be beaten
  // by delete-then-recreate, which would make it useless as a conversion lever. The
  // count itself resets naturally next month since the window moves.
  // monthly_invoice_count only refreshes when the profile is refetched, so count
  // creates from this session on top of it. A refetch brings a new base that
  // already includes them, which resets the local counter.
  const [createdSinceProfile, setCreatedSinceProfile] = useState(0);
  useEffect(() => { setCreatedSinceProfile(0); }, [profile?.monthly_invoice_count]);
  const monthlyInvoiceCount = (profile?.monthly_invoice_count ?? 0) + createdSinceProfile;
  const atFreeLimit = isFreeTier && !isGrandfathered && monthlyInvoiceCount >= FREE_INVOICE_LIMIT;

  async function loadReceipts() {
    setLoading(true);
    fetchReceipts()
      .then((data) => setReceipts(Array.isArray(data) ? data : []))
      .finally(() => setLoading(false));
  }

  async function handleSaveReceipt(data) {
    try {
      if (data.id) {
        const result = await updateReceipt(data.id, data);
        if (result?.error) throw new Error(result.error);
        // Merge submitted data over the DB result so fields the live Edge Function
        // may not yet support (unit_label, billing_period) survive the round-trip.
        const updated = {
          ...result,
          line_items:     data.line_items     ?? [],
          unit_label:     data.unit_label     || result.unit_label     || "Qty",
          billing_period: data.billing_period ?? result.billing_period ?? null,
          notes:          data.notes          ?? result.notes,
          due_by:         data.due_by         || result.due_by         || null,
        };
        setReceipts((prev) => prev.map((r) => (r.id === data.id ? updated : r)));
        setSelected(updated);
        showToast(`${isQuote(updated) ? "Quote" : "Invoice"} updated.`, "success");
      } else {
        const result = await createReceipt(data);
        if (result?.code === "FREE_LIMIT_REACHED") {
          setShowForm(false);
          setEditingReceipt(null);
          onLimitReached?.();
          return;
        }
        if (result?.error) throw new Error(result.error);
        const created = {
          ...result,
          unit_label:     data.unit_label     || result.unit_label     || "Qty",
          billing_period: data.billing_period ?? result.billing_period ?? null,
        };
        setReceipts((prev) => [created, ...prev]);
        setCreatedSinceProfile((n) => n + 1);
        posthog.capture("invoice_created", {
          invoice_count: receipts.length + 1,
          has_line_items: (data.line_items?.length ?? 0) > 0,
          currency: data.currency || "CAD",
          document_type: created.document_type ?? "invoice",
        });
        // The last free one this month: say so now, calmly, instead of
        // surprising them at the next one. The plans open (with the reason)
        // only when they actually try to go past the limit.
        const usedNow = monthlyInvoiceCount + 1;
        if (isFreeTier && !isGrandfathered && usedNow === FREE_INVOICE_LIMIT) {
          showToast(`That's ${FREE_INVOICE_LIMIT} of ${FREE_INVOICE_LIMIT} free invoices or quotes this month. Pro has no monthly limit.`, "promo");
        } else {
          showToast(`${isQuote(created) ? "Quote" : "Invoice"} created.`, "success");
        }
      }
      setShowForm(false);
      setEditingReceipt(null);
    } catch (err) {
      showToast(err.message || "Failed to save. Check all fields.");
    }
  }

  async function handleStatusChange(id, status) {
    await updateReceipt(id, { status });
    setReceipts((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
    if (selected && selected.id === id) setSelected((s) => ({ ...s, status }));
    const rec = receipts.find((r) => r.id === id);
    const label = isQuote(rec) && status === "voided" ? "Quote voided" : STATUS_LABELS[status];
    showToast(label || "Status updated", "success");
    if (status === "paid") {
      posthog.capture("invoice_marked_paid", {
        tier: profile?.tier ?? "free",
        total_paid_count: receipts.filter((r) => r.status === "paid").length + 1,
      });
    }
  }

  async function handleConvertQuote(id) {
    const rec = receipts.find((r) => r.id === id);
    if (!window.confirm(`Convert ${rec?.receipt_number ?? "this quote"} into an invoice? It will be dated today and saved as a draft.`)) return;
    const now = new Date();
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    let result;
    try {
      result = await convertQuoteToInvoice(id, localDate);
    } catch {
      showToast("Could not convert quote. Check your connection and try again.");
      return;
    }
    if (!result || result.error) { showToast(result?.error || "Could not convert quote."); return; }
    setReceipts((prev) => prev.map((r) => (r.id === id ? { ...r, ...result } : r)));
    setSelected((s) => (s?.id === id ? { ...s, ...result } : s));
    posthog.capture("quote_converted", { total: result.total });
    showToast(`Converted to invoice ${result.receipt_number}.`, "success");
  }

  async function handleDelete(id) {
    const rec = receipts.find((r) => r.id === id);
    if (!window.confirm(`Delete ${isQuote(rec) ? "quote" : "invoice"} ${rec?.receipt_number ?? id}?`)) return;
    try {
      await deleteReceipt(id);
      setReceipts((prev) => prev.filter((r) => r.id !== id));
      if (selected && selected.id === id) setSelected(null);
    } catch {
      showToast("Delete failed. Please try again.", "error");
    }
  }

  async function selectFull(id) {
    const cached = receipts.find((r) => r.id === id);
    if (cached?.line_items) { setSelected(cached); return; }
    if (cached) setSelected(cached);
    const full = await fetchReceiptById(id);
    if (full?.error) return;
    // Guard: only apply if the user hasn't moved to a different invoice while this was fetching
    setSelected((current) => (current?.id === id ? full : current));
    setReceipts((prev) => prev.map((r) => (r.id === id ? full : r)));
  }

  // prefill: optional starting fields; only plain objects count, so a click
  // event passed in by onClick={openNewReceipt} is ignored.
  function openNewReceipt(documentType = "invoice", prefill = null) {
    if (atFreeLimit) { onLimitReached?.(); return; }
    setNewDocumentType(documentType === "quote" ? "quote" : "invoice");
    setNewPrefill(prefill && typeof prefill === "object" && !prefill.nativeEvent ? prefill : null);
    setEditingReceipt(null);
    setShowForm(true);
  }

  async function handleDismissForm(formData) {
    setShowForm(false);
    setEditingReceipt(null);

    // Only auto-save new invoices. Editing an existing one on dismiss stays discarded
    if (formData?.id) return;

    const hasData = formData?.customer_name?.trim() ||
      formData?.line_items?.some((i) => i.description?.trim());
    if (!hasData) return;

    const cleanedItems = (formData.line_items ?? [])
      .filter((i) => i.description?.trim())
      .map((i) => ({
        description: i.description,
        quantity:    parseFloat(i.quantity)   || 0,
        unit_price:  parseFloat(i.unit_price) || 0,
        total:       parseFloat(i.total)      || 0,
      }));

    try {
      const result = await createReceipt({ ...formData, line_items: cleanedItems, status: "draft" });
      if (result?.code === "FREE_LIMIT_REACHED") {
        // Unlike other errors here, this one is worth surfacing: the user's
        // entered data is about to be lost and there's a real, actionable
        // reason (upgrade or wait for next month), not just a transient failure.
        onLimitReached?.();
        return;
      }
      if (result?.error) throw new Error(result.error);
      setReceipts((prev) => [result, ...prev]);
      setCreatedSinceProfile((n) => n + 1);
      showToast("Saved as draft.", "success");
    } catch {
      // Silent: don't block the user from leaving
    }
  }

  async function openEditReceipt(receipt) {
    if (!receipt.line_items) {
      const full = await fetchReceiptById(receipt.id);
      setEditingReceipt(full?.error ? receipt : full);
    } else {
      setEditingReceipt(receipt);
    }
    setShowForm(true);
  }

  // Derived values. Status counts and money stats are invoices only: a sent
  // quote is not money owed, so it must never inflate Outstanding.
  const invoices = useMemo(() => receipts.filter((r) => !isQuote(r)), [receipts]);

  const counts = useMemo(() => {
    const result = {};
    for (const status of Object.keys(STATUS_CONFIG)) {
      result[status] = invoices.filter((r) => r.status === status).length;
    }
    result.quotes = receipts.length - invoices.length;
    return result;
  }, [receipts, invoices]);

  const revenue = invoices
    .filter((r) => r.status === "paid")
    .reduce((sum, r) => sum + parseFloat(r.subtotal || 0), 0);

  const outstanding = invoices
    .filter((r) => r.status === "sent")
    .reduce((sum, r) => sum + parseFloat(r.total || 0), 0);

  const filtered = useMemo(() => {
    if (filter === "ALL") return receipts;
    if (filter === "quotes") return receipts.filter(isQuote);
    return invoices.filter((r) => r.status === filter);
  }, [receipts, invoices, filter]);

  let selectedReceipt = null;
  if (selected) {
    const live = receipts.find((r) => r.id === selected.id);
    selectedReceipt = { ...selected, status: live ? live.status : selected.status };
  }

  return {
    receipts, loading, filter, setFilter,
    selected, setSelected, selectedReceipt,
    showForm, setShowForm,
    editingReceipt, setEditingReceipt,
    loadReceipts,
    handleSaveReceipt, handleDismissForm, handleStatusChange, handleDelete, handleConvertQuote,
    selectFull, openNewReceipt, openEditReceipt, newDocumentType, newPrefill,
    counts, revenue, outstanding, filtered, invoiceCount: invoices.length,
    isFreeTier, atFreeLimit, monthlyInvoiceCount, isGrandfathered,
  };
}
