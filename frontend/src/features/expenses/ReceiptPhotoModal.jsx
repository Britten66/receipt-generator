/*
  ReceiptPhotoModal.jsx: shows the stored photo of one expense's receipt.

  The photo sits in the private "receipts" bucket. It is shown through a
  signed link that works for a few minutes (api/expenses.js), so it never
  has a lasting public address.

  Props:
    expense : the expense whose receipt_path to show
    onClose : closes the viewer (also Escape and the backdrop)
*/

import { useEffect, useState } from "react";
import { useDialog } from "../../lib/useDialog";
import { fmtDate } from "../../lib/constants";
import { getReceiptPhotoUrl } from "../../api/expenses";
import "./Expenses.css";

export default function ReceiptPhotoModal({ expense, onClose }) {
  const { dialogProps, titleId } = useDialog(onClose);
  const path = expense?.receipt_path;
  // Tagged with the path it answers, so a stale reply is ignored and
  // "loading" is worked out during render.
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!path) return undefined;
    let current = true;
    getReceiptPhotoUrl(path).then(
      (url) => { if (current) setResult({ path, url }); },
      () => { if (current) setResult({ path, failed: true }); },
    );
    return () => { current = false; };
  }, [path]);

  const settled = result?.path === path ? result : null;
  const what = [expense?.vendor, fmtDate(expense?.date)].filter(Boolean).join(", ");

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal receipt-photo-modal" {...dialogProps}>
        <div className="modal-header">
          <span className="modal-title" id={titleId}>Receipt photo</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body">
          {!path && <p className="expenses-hint">This expense has no photo.</p>}
          {path && !settled && <p className="expenses-status" role="status">Loading the photo...</p>}
          {settled?.failed && (
            <p className="expenses-error" role="alert">Could not open the photo. Check your connection and try again.</p>
          )}
          {settled?.url && (
            <>
              <img
                className="receipt-photo-image"
                src={settled.url}
                alt={what ? `Receipt photo, ${what}` : "Receipt photo"}
              />
              <p className="expenses-hint">
                <a href={settled.url} target="_blank" rel="noopener noreferrer">Open full size</a> (the link works for a few minutes)
              </p>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
