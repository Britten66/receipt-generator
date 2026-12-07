/*
  ExpenseFormModal.jsx: add, edit or view one expense.

  Props:
    mode        "new", "edit", or "view" (read-only, for accounts without
                Pro: they can still see, open the photo of, and delete
                what they saved before)
    expense     the saved expense, for "edit" and "view"
    photoFile   a photo picked with "Scan a receipt", for "new". It is
                shrunk on the device and read there (features/expenses/ocr.js)
                while the form is already open and usable.
    profile     for the default currency
    onClose     closes without saving (asks first if something would be lost)
    onSaved     (expense, message) after a save
    onDeleted   (message) after a delete
    onViewPhoto (expense) opens the stored photo
    onUpgradeClick (source) for the locked Edit button in "view"

  Nothing is ever saved automatically. What the scan reads only fills in the
  form, the person checks it, and Save is theirs to press. A field they have
  typed in is never overwritten by the scan.
*/

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useDialog } from "../../lib/useDialog";
import { fmtDate } from "../../lib/constants";
import DatePicker from "../../components/DatePicker";
import { ProLockedButton } from "../billing/ProLock";
import {
  createExpense, deleteExpense, removeReceiptPhoto, updateExpense, uploadReceiptPhoto,
} from "../../api/expenses";
import {
  CATEGORIES, CURRENCIES,
  addUpMismatch, applyScan, emptyForm, formFromExpense, money, validateExpenseForm,
} from "./expenseMath";
import { toCents } from "../reports/taxSummary";
import { parseReceiptText } from "./receiptParser";
import { readReceiptText } from "./ocr";
import { preparePhoto } from "./photo";
import "./Expenses.css";

const TITLES = { new: "New expense", edit: "Edit expense", view: "Expense" };

// The order fields are checked in, so focus goes to the first one wrong.
const FIELD_ORDER = ["date", "vendor", "category", "description", "subtotal", "gst_hst", "other_tax", "total", "currency"];

const SCAN_MESSAGES = {
  reading: "Reading your receipt...",
  done: "Filled in from the photo. Check every field before you save.",
  empty: "We couldn't find the amounts on this receipt. Type the details below. The photo is still attached.",
  failed: "We couldn't read this receipt. Type the details below.",
};

function ReadOnlyDetails({ expense }) {
  const amount = (v) => money(toCents(v), expense.currency);
  const rows = [
    ["Date", fmtDate(expense.date) ? `${fmtDate(expense.date)}, ${expense.date.slice(0, 4)}` : expense.date],
    ["Vendor", expense.vendor || "None"],
    ["Category", expense.category || "None"],
    ["Description", expense.description || "None"],
    ["Subtotal", expense.subtotal === null || expense.subtotal === undefined ? "Not entered" : amount(expense.subtotal)],
    ["GST/HST paid", amount(expense.gst_hst)],
    ["Other tax (PST, QST)", amount(expense.other_tax)],
    ["Total", amount(expense.total)],
    ["Currency", expense.currency || "CAD"],
  ];
  return (
    <dl className="expense-details">
      {rows.map(([term, value]) => (
        <div key={term}><dt>{term}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}

export default function ExpenseFormModal({
  mode, expense, photoFile, profile,
  onClose, onSaved, onDeleted, onViewPhoto, onUpgradeClick,
}) {
  const uid = useId();
  const id = (name) => `${uid}-${name}`;
  const formId = id("form");
  const readOnly = mode === "view";

  const [form, setForm] = useState(() =>
    expense ? formFromExpense(expense) : emptyForm({ currency: profile?.currency || "CAD" })
  );
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");          // "saving" | "deleting" | ""
  const [scan, setScan] = useState("");          // a SCAN_MESSAGES key, or ""
  const [photo, setPhoto] = useState(null);      // { upload: Blob, previewUrl } waiting to be saved
  const [photoError, setPhotoError] = useState("");
  const [removePhoto, setRemovePhoto] = useState(false);

  const touched = useRef(new Set());
  const formRef = useRef(form);
  const alive = useRef(true);
  const photoInput = useRef(null);
  const previewUrl = useRef(null);
  useLayoutEffect(() => { formRef.current = form; });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);

  // Closing would throw away typed details or a photo that isn't saved.
  function requestClose() {
    const unsaved = !readOnly && (touched.current.size > 0 || !!photo || removePhoto);
    if (unsaved && !window.confirm("You have unsaved changes. Discard them?")) return;
    onClose();
  }

  const { dialogProps, titleId } = useDialog(busy ? null : requestClose);

  function setField(name, value) {
    touched.current.add(name);
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((e) => (e[name] ? { ...e, [name]: undefined } : e));
  }

  // Shrinks the photo, shows it, and for a new expense reads it.
  async function takePhoto(file) {
    const read = mode === "new";
    setPhotoError("");
    if (read) setScan("reading");
    let prepared;
    try {
      prepared = await preparePhoto(file);
    } catch (err) {
      if (!alive.current) return;
      setPhotoError(err?.message || "This photo could not be opened.");
      if (read) setScan("failed");
      return;
    }
    if (!alive.current) return;
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = URL.createObjectURL(prepared.upload);
    setPhoto({ upload: prepared.upload, previewUrl: previewUrl.current });
    setRemovePhoto(false);
    if (!read) return;

    try {
      const text = await readReceiptText(prepared.ocr);
      if (!alive.current) return;
      const { form: next, filled } = applyScan(formRef.current, parseReceiptText(text), touched.current);
      setForm(next);
      setScan(filled.length ? "done" : "empty");
    } catch {
      if (alive.current) setScan("failed");
    }
  }

  // A photo handed over by "Scan a receipt" is taken once, on open.
  const startedWith = useRef(false);
  useEffect(() => {
    if (photoFile && !startedWith.current) {
      startedWith.current = true;
      takePhoto(photoFile);
    }
    // takePhoto only reads refs and setters; running once is the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoFile]);

  function onPhotoPicked(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) takePhoto(file);
  }

  function dropPhoto() {
    if (photo) {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
      setPhoto(null);
    } else {
      setRemovePhoto(true);
    }
  }

  async function save() {
    const { errors: found, values } = validateExpenseForm(form);
    setErrors(found);
    const firstBad = FIELD_ORDER.find((f) => found[f]);
    if (firstBad) {
      setProblem("Check the fields marked below.");
      document.getElementById(id(firstBad))?.focus();
      return;
    }
    setProblem("");
    setBusy("saving");
    let saved;
    try {
      saved = mode === "edit" ? await updateExpense(expense.id, values) : await createExpense(values);
    } catch (err) {
      if (!alive.current) return;
      setProblem(err?.reason ? err.message : "Could not save the expense. Check your connection and try again.");
      setBusy("");
      return;
    }

    let message = mode === "edit" ? "Expense updated." : "Expense saved.";
    try {
      if (photo) saved = await uploadReceiptPhoto(saved.id, photo.upload);
      else if (removePhoto && saved.receipt_path) saved = await removeReceiptPhoto(saved);
    } catch {
      message += photo
        ? " The photo could not be uploaded. Open the expense to add it again."
        : " The photo could not be removed. Open the expense to try again.";
    }
    onSaved?.(saved, message);
  }

  async function remove() {
    const from = expense.vendor ? ` from ${expense.vendor}` : "";
    if (!window.confirm(`Delete this expense${from}? This cannot be undone.`)) return;
    setBusy("deleting");
    setProblem("");
    try {
      const { photoLeft } = await deleteExpense(expense);
      onDeleted?.(photoLeft
        ? "Expense deleted. Its photo could not be removed. It stays private and is deleted with your account."
        : "Expense deleted.");
    } catch (err) {
      if (!alive.current) return;
      setProblem(err?.reason ? err.message : "Could not delete the expense. Check your connection and try again.");
      setBusy("");
    }
  }

  const mismatch = readOnly ? null : addUpMismatch(form);
  const hasStoredPhoto = !!expense?.receipt_path && !removePhoto;
  const hasPhoto = !!photo || hasStoredPhoto;

  // Label, input and error message for one text or amount field.
  const describe = (name, hint) => {
    const ids = [errors[name] && id(`${name}-error`), hint && id(`${name}-hint`)].filter(Boolean);
    return {
      id: id(name),
      "aria-invalid": errors[name] ? "true" : undefined,
      "aria-describedby": ids.length ? ids.join(" ") : undefined,
    };
  };
  const errorText = (name) =>
    errors[name] ? <p className="expense-field-error" id={id(`${name}-error`)}>{errors[name]}</p> : null;

  const amountField = (name, label) => (
    <div className="field-group">
      <label className="field-label" htmlFor={id(name)}>{label}</label>
      <input
        {...describe(name)}
        className="field"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={form[name]}
        onChange={(e) => setField(name, e.target.value)}
      />
      {errorText(name)}
    </div>
  );

  const categoryOptions = form.category && !CATEGORIES.includes(form.category)
    ? [form.category, ...CATEGORIES]
    : CATEGORIES;

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !busy && requestClose()}>
      <div className="modal expense-form-modal" {...dialogProps}>

        <div className="modal-header">
          <span className="modal-title" id={titleId}>{TITLES[mode]}</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={requestClose} disabled={!!busy} aria-label="Close">✕</button>
        </div>

        <div className="modal-body">
          {readOnly ? (
            <>
              <p className="expenses-hint">Editing expenses is part of Pro. You can still view this one, open its photo, or delete it.</p>
              <ReadOnlyDetails expense={expense} />
              {expense.receipt_path && (
                <button type="button" className="btn btn-ghost" style={{ justifySelf: "start" }} onClick={() => onViewPhoto?.(expense)}>
                  View receipt photo
                </button>
              )}
            </>
          ) : (
            <form id={formId} noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) save(); }} style={{ display: "grid", gap: 14 }}>
              {/* Always in the page, so screen readers hear each change. */}
              <p className="expense-scan-status" role="status">{SCAN_MESSAGES[scan] ?? ""}</p>

              {problem && <p className="expense-field-error" role="alert">{problem}</p>}

              <div className="field-group" role="group" aria-labelledby={id("photo-label")}>
                <span className="field-label" id={id("photo-label")}>Receipt photo</span>
                <div className="expense-photo">
                  {photo && <img className="expense-photo-preview" src={photo.previewUrl} alt="The receipt photo you just added" />}
                  <div className="expense-photo-actions">
                    {!photo && hasStoredPhoto && (
                      <button type="button" className="btn btn-ghost" onClick={() => onViewPhoto?.(expense)}>View receipt photo</button>
                    )}
                    <button type="button" className="btn btn-ghost" onClick={() => photoInput.current?.click()}>
                      {hasPhoto ? "Replace photo" : "Add a photo"}
                    </button>
                    {hasPhoto && (
                      <button type="button" className="btn btn-ghost" onClick={dropPhoto}>Remove photo</button>
                    )}
                    <input ref={photoInput} type="file" accept="image/*" hidden onChange={onPhotoPicked} />
                  </div>
                </div>
                {!hasPhoto && <p className="expenses-hint">Optional. Photos are shrunk on your device and stored privately.</p>}
                {removePhoto && <p className="expenses-hint">The photo will be deleted when you save.</p>}
                {photoError && <p className="expense-field-error" role="alert">{photoError}</p>}
              </div>

              <div className="field-group">
                <span className="field-label" id={id("date-label")}>Date</span>
                <DatePicker
                  id={id("date")}
                  labelledBy={id("date-label")}
                  value={form.date}
                  onChange={(v) => setField("date", v)}
                  placeholder="Pick a date"
                  clearable={false}
                />
                {errorText("date")}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor={id("vendor")}>Vendor</label>
                <input {...describe("vendor")} className="field" maxLength={120} autoComplete="off" value={form.vendor} onChange={(e) => setField("vendor", e.target.value)} />
                {errorText("vendor")}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor={id("category")}>Category</label>
                <select {...describe("category")} className="field" value={form.category} onChange={(e) => setField("category", e.target.value)}>
                  <option value="">No category</option>
                  {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {errorText("category")}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor={id("description")}>Description <span style={{ textTransform: "none", letterSpacing: 0 }}>(optional)</span></label>
                <textarea {...describe("description")} className="field" rows={2} maxLength={1000} value={form.description} onChange={(e) => setField("description", e.target.value)} />
                {errorText("description")}
              </div>

              <div className="expense-amounts">
                {amountField("subtotal", "Subtotal")}
                {amountField("gst_hst", "GST/HST paid")}
                {amountField("other_tax", "Other tax (PST, QST)")}
                {amountField("total", "Total")}
              </div>
              {mismatch !== null && (
                <p className="expenses-hint">
                  Subtotal and taxes add up to {money(mismatch, form.currency)}, not the total. That can be right if the total includes a tip or a deposit.
                </p>
              )}

              <div className="field-group">
                <label className="field-label" htmlFor={id("currency")}>Currency</label>
                <select {...describe("currency")} className="field" value={form.currency} onChange={(e) => setField("currency", e.target.value)}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {errorText("currency")}
              </div>
            </form>
          )}
          {readOnly && problem && <p className="expense-field-error" role="alert">{problem}</p>}
        </div>

        <div className="modal-footer">
          {mode !== "new" && (
            <button type="button" className="btn btn-danger" onClick={remove} disabled={!!busy}>
              {busy === "deleting" ? "Deleting..." : "Delete"}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={requestClose} disabled={!!busy}>
            {readOnly ? "Close" : "Cancel"}
          </button>
          {readOnly ? (
            <ProLockedButton source="expenses" onUpgrade={onUpgradeClick} className="btn btn-primary">Edit</ProLockedButton>
          ) : (
            <button type="submit" form={formId} className="btn btn-primary" disabled={!!busy}>
              {busy === "saving" ? "Saving..." : "Save"}
            </button>
          )}
        </div>

      </div>
    </div>
  );
}
