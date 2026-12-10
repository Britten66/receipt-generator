/*
  Tutorial.jsx: the short first-run tour that replaced WelcomeModal.

  Four steps (business details, first invoice, emailing, reminders) with
  Back, Next and Skip, progress dots, and the briefcase buddy beside each step.

  When it shows:
    - Once, on a brand-new account's first sign-in. AuthContext sets
      showWelcome when the account is under 2 minutes old (created_at, not
      localStorage, because localStorage is unreliable in iOS PWA sessions).
    - Again whenever the user picks "Show the tutorial again" in Help.

  Props:
    onClose:        called by Skip, Done, the close button, Escape and the backdrop
    profile:        the signed-in profile, used to word the emailing step
    onOpenProfile:  opens the Profile modal (business details and reminders)
    onNewInvoice:   opens the new invoice form
    onSeePlans:     optional, opens the plans modal for free users

  An action button closes the tour first and then opens its screen, so the
  two dialogs never fight over focus.
*/

import { useEffect, useRef, useState } from "react";
import { useDialog } from "../../lib/useDialog";
import { getEmailAccess } from "./emailAccess";
import "./Tutorial.css";

const AVATARS = {
  // The briefcase buddy, same family as the app icon. Winks on the first and
  // last steps, smiles in between.
  wink: "/brand/guide-buddy-wink.svg",
  smile: "/brand/guide-buddy.svg",
};

function emailStep(profile) {
  const access = getEmailAccess(profile);
  const how = "Open an invoice and press Send to Client. Your client gets a PDF copy in their inbox.";
  if (access.reason === "trial") {
    const left = `${access.daysLeft} ${access.daysLeft === 1 ? "day" : "days"} left`;
    return { text: `Emailing is included in your free Pro trial (${left}). ${how}` };
  }
  if (access.reason === "grant") {
    return { text: `Emailing is included with your free Pro time. ${how}` };
  }
  if (access.included) {
    return { text: `Emailing is included with your plan. ${how}` };
  }
  const offer = access.trialUsed
    ? "Emailing invoices is a Pro feature."
    : "Emailing invoices is a Pro feature, and your first month of Pro is free.";
  return {
    text: `${offer} On the free plan you can still download a PDF and send it yourself.`,
    action: { label: "See Pro plans", run: "plans" },
  };
}

function buildSteps(profile) {
  const isPro = getEmailAccess(profile).included;
  return [
    {
      title: "Add your business details",
      text: "Your business name, address and phone number go on every invoice, so clients know who it is from and how to pay you. It takes about a minute.",
      action: { label: "Open my profile", run: "profile" },
      avatar: "wink",
    },
    {
      title: "Create your first invoice",
      text: "Add your client, the work you did and what it costs. We add up the totals and save it to your account, and you can download a PDF any time.",
      action: { label: "Start an invoice", run: "invoice" },
      avatar: "smile",
    },
    {
      title: "Email it straight to your client",
      ...emailStep(profile),
      avatar: "smile",
    },
    {
      title: "Turn on automatic reminders",
      text: isPro
        ? "We can send your clients a friendly reminder when a payment is due, so you get paid on time without chasing. Switch it on in your profile."
        : "With Pro, we can send your clients a friendly reminder when a payment is due, so you get paid on time without chasing. The setting is in your profile.",
      action: { label: "Set up reminders", run: "profile" },
      avatar: "wink",
    },
  ];
}

export default function Tutorial({ onClose, profile, onOpenProfile, onNewInvoice, onSeePlans }) {
  const { dialogProps, titleId } = useDialog(onClose);
  const [step, setStep] = useState(0);
  // Empty until the user moves, so opening the tour is not announced twice
  // (the dialog name already is).
  const [announcement, setAnnouncement] = useState("");
  const nextRef = useRef(null);

  const steps = buildSteps(profile);
  const current = steps[step];
  const isFirst = step === 0;
  const isLast = step === steps.length - 1;
  // The step heading and text describe the dialog, so a screen reader reads
  // the first step along with the title when the tour opens.
  const headingId = `${titleId}-step`;
  const textId = `${titleId}-text`;

  const runners = {
    profile: onOpenProfile,
    invoice: onNewInvoice,
    plans: onSeePlans,
  };
  const action = current.action && runners[current.action.run] ? current.action : null;

  function goTo(index) {
    setStep(index);
    setAnnouncement(`Step ${index + 1} of ${steps.length}: ${steps[index].title}`);
  }

  function runAction() {
    const run = runners[action.run];
    onClose();
    run();
  }

  // Back disappears on the first step. If it had focus, the browser drops
  // focus on the page body, so hand it to Next instead.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) nextRef.current?.focus({ preventScroll: true });
  }, [step]);

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tutorial" {...dialogProps} aria-describedby={`${headingId} ${textId}`}>

        <div className="modal-header">
          <span className="modal-title" id={titleId}>Welcome to InvoicePrepper</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body tutorial-body">

          <div className="tutorial-step">
            {/* Both poses stay mounted so switching steps never flashes while
                an image loads. The guide is decoration: the text says it all. */}
            <div className="tutorial-avatar" aria-hidden="true">
              {Object.entries(AVATARS).map(([pose, src]) => (
                <img key={pose} src={src} alt="" width="88" height="88" hidden={current.avatar !== pose} />
              ))}
            </div>

            <div className="tutorial-copy" key={step}>
              <div className="tutorial-progress" aria-hidden="true">
                <span className="tutorial-dots">
                  {steps.map((s, i) => (
                    <span
                      key={s.title}
                      className={`tutorial-dot${i === step ? " is-current" : i < step ? " is-done" : ""}`}
                    />
                  ))}
                </span>
                <span>Step {step + 1} of {steps.length}</span>
              </div>
              <h2 className="tutorial-heading" id={headingId}>{current.title}</h2>
              <p className="tutorial-text" id={textId}>{current.text}</p>
              {action && (
                <button type="button" className="btn tutorial-action" onClick={runAction}>
                  {action.label}
                </button>
              )}
            </div>
          </div>

          <p className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</p>

          <div className="tutorial-support">
            Questions or issues? Email us at{" "}
            <a href="mailto:support@invoiceprepper.com" style={{ color: "var(--accent)" }}>support@invoiceprepper.com</a>
          </div>

        </div>

        <div className="modal-footer tutorial-footer">
          {!isLast && (
            <button type="button" className="btn btn-ghost tutorial-skip" onClick={onClose}>Skip</button>
          )}
          {!isFirst && (
            <button type="button" className="btn btn-ghost" onClick={() => goTo(step - 1)}>Back</button>
          )}
          <button
            type="button"
            ref={nextRef}
            className="btn btn-primary"
            onClick={isLast ? onClose : () => goTo(step + 1)}
          >
            {isLast ? "Done" : "Next"}
          </button>
        </div>

      </div>
    </div>
  );
}
