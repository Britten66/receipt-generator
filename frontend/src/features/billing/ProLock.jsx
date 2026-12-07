/*
  ProLock.jsx: the reusable "locked Pro feature" pattern.

  Free users see Pro controls in place, with a small lock and a "Pro" label,
  instead of having them hidden. A hidden feature can't sell itself: a free
  user who never sees "Send to Client" doesn't know the app can email
  invoices at all.

  The idea comes from Akaunting's Plans trait (app/Traits/Plans.php), which
  keeps "can this user see the feature" apart from "can this user use it":
    - view status:   Pro controls render for everyone.
    - action status: hasProAccess(profile). Without it the control renders as
                     a ProLockedButton, and clicking it asks to upgrade
                     instead of doing the thing.

  This is display only. The server stays the real gate (send-invoice checks
  hasPaidFeatures() and answers a free caller with 403), so removing a lock
  in devtools unlocks nothing.

  Usage:
    {hasProAccess(profile)
      ? <RealControl />
      : <ProLockedButton source="reminders_toggle" onUpgrade={onUpgradeClick}>
          Automatic reminders
        </ProLockedButton>}

  onUpgrade is App's promptUpgrade(source), passed down as onUpgradeClick.
  It fires the "upgrade prompt shown" event with that source and opens
  PlansModal, which offers the free trial first when the account can still
  start one. Give every control its own source so each lock's pull can be
  measured separately in PostHog.
*/

import { Lock } from "lucide-react";

// The small lock plus "Pro" label. Screen readers hear ", Pro feature"
// instead of a bare "Pro" tacked onto the control's name.
export function ProBadge() {
  return (
    <span className="pro-lock-badge">
      <Lock size={9} strokeWidth={2.25} aria-hidden="true" focusable="false" />
      <span aria-hidden="true">Pro</span>
      <span className="sr-only">, Pro feature</span>
    </span>
  );
}

// Stands in for a Pro control the user can't use yet. Same look as the real
// control (pass its className and style), plus the badge. Extra props such as
// aria-label or title go straight to the button.
export function ProLockedButton({ source, onUpgrade, children, className = "btn btn-ghost", style, ...rest }) {
  return (
    <button
      type="button"
      className={`${className} pro-locked`}
      style={style}
      aria-haspopup="dialog"
      data-pro-source={source}
      {...rest}
      onClick={() => onUpgrade?.(source)}
    >
      {children}
      <ProBadge />
    </button>
  );
}
