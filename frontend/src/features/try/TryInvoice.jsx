/*
  TryInvoice.jsx: /try, make an invoice without an account.

  The quickest way to see what InvoicePrepper does: fill in a short form and
  download the PDF, marked SAMPLE. Nothing is saved on a server and nothing
  is sent. "Create a free account" keeps what was typed (tryDraft.js) and
  opens the sign-up; once signed in, App opens a new invoice filled in from
  it, and that one downloads without the mark.

  Props:
    onCreateAccount()  opens the sign-up (App)
    onSignIn()         opens the sign-in (App)
*/

import { useId, useMemo, useState } from "react";
import posthog from "posthog-js";
import { fmt, FREE_INVOICE_LIMIT } from "../../lib/constants";
import { localToday, num, saveTryDraft, tryTotals } from "./tryDraft";
import "./TryInvoice.css";

const CURRENCIES = ["CAD", "USD", "EUR", "GBP", "AUD"];
const EMPTY_ITEM = { description: "", quantity: "1", unit_price: "" };
const MAX_ITEMS = 20;

export default function TryInvoice({ onCreateAccount, onSignIn }) {
  const id = useId();
  const [form, setForm] = useState({
    vendor_name: "",
    customer_name: "",
    date: localToday(),
    currency: "CAD",
    taxLabel: "Tax",
    taxRate: "",
    notes: "",
  });
  const [items, setItems] = useState([{ ...EMPTY_ITEM }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [downloaded, setDownloaded] = useState(false);

  const totals = useMemo(() => tryTotals(items, form.taxRate), [items, form.taxRate]);
  const money = (c) => fmt(c / 100, form.currency);

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setItem = (index, key, value) => setItems((list) => list.map((item, i) => (i === index ? { ...item, [key]: value } : item)));

  // The same shape ReceiptForm's prefill takes, so the draft opens there.
  function draft() {
    return {
      vendor_name: form.vendor_name.trim(),
      customer_name: form.customer_name.trim(),
      notes: form.notes,
      currency: form.currency,
      taxLabel: form.taxLabel,
      taxRate: form.taxRate === "" ? "0" : String(num(form.taxRate)),
      line_items: items
        .filter((item) => item.description.trim() || num(item.unit_price))
        .map((item) => ({
          description: item.description.trim(),
          quantity: item.quantity || "1",
          unit_price: item.unit_price,
          total: (totals.lines[items.indexOf(item)] / 100).toFixed(2),
        })),
    };
  }

  async function download(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const d = draft();
      const { downloadSamplePDF } = await import("../invoices/ReceiptPDF");
      await downloadSamplePDF({
        vendor_name: d.vendor_name || "Your business",
        customer_name: d.customer_name,
        date: form.date,
        status: "draft",
        document_type: "invoice",
        currency: form.currency,
        notes: d.notes,
        subtotal: totals.subtotal / 100,
        tax: totals.tax / 100,
        total: totals.total / 100,
        line_items: d.line_items.map((item) => ({
          description: item.description,
          quantity: num(item.quantity) || 1,
          unit_price: num(item.unit_price),
          total: Number(item.total),
        })),
      });
      setDownloaded(true);
      posthog.capture?.("try_pdf_downloaded", { items: d.line_items.length });
    } catch {
      setError("Could not make the PDF. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function createAccount() {
    saveTryDraft(draft());
    posthog.capture?.("try_signup_clicked", { downloaded });
    onCreateAccount();
  }

  return (
    <div className="try-page">
      <header className="try-top">
        <a className="try-brand" href="/">Invoice | Prepper</a>
        <button type="button" className="btn btn-ghost" onClick={onSignIn}>Sign in</button>
      </header>

      <main className="try-main">
        <h1>Make an invoice</h1>
        <p className="try-lead">
          No account needed. Fill this in and download the PDF, marked SAMPLE. A free account removes the mark and saves your invoices.
        </p>

        <form className="try-form" onSubmit={download}>
          <div className="try-row">
            <div className="field-group">
              <label className="field-label" htmlFor={`${id}-from`}>Your business name</label>
              <input id={`${id}-from`} className="field" maxLength={200} autoComplete="organization" value={form.vendor_name} onChange={(e) => setField("vendor_name", e.target.value)} />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor={`${id}-to`}>Client name</label>
              <input id={`${id}-to`} className="field" maxLength={200} value={form.customer_name} onChange={(e) => setField("customer_name", e.target.value)} />
            </div>
          </div>

          <div className="try-row">
            <div className="field-group">
              <label className="field-label" htmlFor={`${id}-date`}>Invoice date</label>
              <input id={`${id}-date`} className="field" type="date" value={form.date} onChange={(e) => setField("date", e.target.value)} />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor={`${id}-currency`}>Currency</label>
              <select id={`${id}-currency`} className="field" value={form.currency} onChange={(e) => setField("currency", e.target.value)}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          {items.map((item, i) => (
            <div className="try-item" key={i} role="group" aria-label={`Line ${i + 1}`}>
              <div className="field-group try-desc">
                <label className="field-label" htmlFor={`${id}-desc-${i}`}>What you did</label>
                <input id={`${id}-desc-${i}`} className="field" maxLength={500} value={item.description} onChange={(e) => setItem(i, "description", e.target.value)} />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor={`${id}-qty-${i}`}>Qty</label>
                <input id={`${id}-qty-${i}`} className="field" inputMode="decimal" value={item.quantity} onChange={(e) => setItem(i, "quantity", e.target.value)} />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor={`${id}-price-${i}`}>Price</label>
                <input id={`${id}-price-${i}`} className="field" inputMode="decimal" placeholder="0.00" value={item.unit_price} onChange={(e) => setItem(i, "unit_price", e.target.value)} />
              </div>
              <button
                type="button"
                className="btn btn-ghost try-remove"
                aria-label={`Remove line ${i + 1}`}
                disabled={items.length === 1}
                onClick={() => setItems((list) => list.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
          <div className="try-actions">
            <button type="button" className="btn btn-ghost" disabled={items.length >= MAX_ITEMS} onClick={() => setItems((list) => [...list, { ...EMPTY_ITEM }])}>
              + Add line
            </button>
          </div>

          <div className="try-row">
            <div className="field-group">
              <label className="field-label" htmlFor={`${id}-tax-label`}>Tax name</label>
              <input id={`${id}-tax-label`} className="field" maxLength={50} placeholder="GST, HST, VAT..." value={form.taxLabel} onChange={(e) => setField("taxLabel", e.target.value)} />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor={`${id}-tax-rate`}>Tax rate (%)</label>
              <input id={`${id}-tax-rate`} className="field" inputMode="decimal" placeholder="e.g. 15" value={form.taxRate} onChange={(e) => setField("taxRate", e.target.value)} />
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-notes`}>Notes (optional)</label>
            <textarea id={`${id}-notes`} className="field" rows={3} maxLength={2000} placeholder="Payment terms, e-Transfer email..." value={form.notes} onChange={(e) => setField("notes", e.target.value)} />
          </div>

          <div className="try-totals" aria-live="polite">
            <span>Subtotal {money(totals.subtotal)}</span>
            <span>{form.taxLabel || "Tax"} {money(totals.tax)}</span>
            <strong>Total {money(totals.total)}</strong>
          </div>

          {error && <p className="try-error" role="alert">{error}</p>}
          <div className="try-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Making the PDF..." : "Download sample PDF"}
            </button>
          </div>
        </form>

        <section className="try-save" aria-labelledby={`${id}-save`}>
          <h2 id={`${id}-save`}>{downloaded ? "Like it? Save it without the SAMPLE mark" : "Save it without the SAMPLE mark"}</h2>
          <p>
            Create a free account and this invoice opens in the app, ready to save. Free covers {FREE_INVOICE_LIMIT} invoices or quotes a month, with no watermark and no card needed.
          </p>
          <div className="try-actions">
            <button type="button" className="btn btn-primary" onClick={createAccount}>Create a free account</button>
          </div>
        </section>
      </main>
    </div>
  );
}
