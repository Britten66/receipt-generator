/*
  FirstRunChecklist.jsx: three steps from sign-up to a finished invoice, on
  the dashboard until they're done (or hidden).

    Add your business details  ->  Make your first invoice  ->  Download or send it

  The invoice step offers "Start from a sample invoice", which opens the form
  filled with a made-up job, so a new person sees a finished PDF in the
  fewest steps. It is offered from the start: the first invoice's "Issued
  by" name also fills in the business name (App.jsx), so step 1 is not a
  gate. Steps and events: activation.js.

  Props:
    profile, receipts, userId
    onOpenProfile()   opens the profile (business details)
    onNewInvoice()    opens a blank new invoice
    onStartSample()   opens a new invoice filled from SAMPLE_INVOICE
*/
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import posthog from "posthog-js";
import { activationSteps, hideChecklist, isChecklistHidden, trackActivation } from "./activation";

export default function FirstRunChecklist({ profile, receipts, userId, onOpenProfile, onNewInvoice, onStartSample }) {
  const { business, invoice, pdf } = activationSteps({ profile, receipts, userId });
  const steps = { business, invoice, pdf };
  const allDone = business && invoice && pdf;
  const [hidden, setHidden] = useState(() => isChecklistHidden(userId));

  useEffect(() => {
    trackActivation({ business, invoice, pdf }, userId);
  }, [business, invoice, pdf, userId]);

  if (hidden || allDone) return null;

  const rows = [
    {
      id: "business",
      label: "Add your business details",
      done: steps.business,
      action: <button type="button" className="btn btn-ghost" onClick={onOpenProfile}>Add details</button>,
    },
    {
      id: "invoice",
      label: "Make your first invoice",
      done: steps.invoice,
      action: (
        <span className="frc-actions">
          <button type="button" className="btn btn-primary" onClick={onNewInvoice}>New invoice</button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => { posthog.capture("sample invoice started"); onStartSample(); }}
          >
            Start from a sample invoice
          </button>
        </span>
      ),
    },
    {
      id: "pdf",
      label: "Download or send it",
      done: steps.pdf,
      hint: "Open the invoice, then Download PDF.",
    },
  ];
  const next = rows.find((r) => !r.done);

  return (
    <section className="frc" aria-labelledby="frc-title">
      <div className="frc-head">
        <h2 id="frc-title" className="frc-title">Get your first invoice out</h2>
        <button
          type="button"
          className="frc-hide"
          onClick={() => { hideChecklist(userId); setHidden(true); posthog.capture("activation checklist hidden"); }}
        >
          Hide
        </button>
      </div>
      <ol className="frc-steps">
        {rows.map((r, i) => (
          <li key={r.id} className={`frc-step${r.done ? " is-done" : ""}${r === next ? " is-next" : ""}`}>
            <span className="frc-mark" aria-hidden="true">{r.done ? <Check size={14} strokeWidth={3} /> : i + 1}</span>
            <span className="frc-label">
              {r.label}
              <span className="sr-only">{r.done ? " (done)" : ""}</span>
            </span>
            {/* Every unfinished step keeps its buttons, so a new person can
                go straight to a (sample) invoice: its "Issued by" name fills
                in the business name too. The PDF step shows its hint once
                it is next. */}
            {!r.done && r.action}
            {r === next && !r.action && r.hint && <span className="frc-hint">{r.hint}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
