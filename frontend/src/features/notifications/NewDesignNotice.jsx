import { useState } from "react";
import { NEW_DESIGN_TEXT, newDesignNoticeKey, shouldShowNewDesignNotice } from "./designNoticeRules";

/*
  NewDesignNotice: a one-time row under the top bar telling existing users
  about the December 2026 redesign. It stays until they press "Got it"
  (a 6-second toast is too easy to miss). Who sees it: designNoticeRules.js.
*/
export default function NewDesignNotice({ userId, accountCreatedAt }) {
  const [show, setShow] = useState(() => shouldShowNewDesignNotice(userId, accountCreatedAt));
  if (!show) return null;

  function dismiss() {
    try { localStorage.setItem(newDesignNoticeKey(userId), "1"); } catch { /* storage off: it hides for this visit */ }
    setShow(false);
  }

  return (
    <div className="update-strip" role="region" aria-label="What's new">
      <p className="update-strip-text">{NEW_DESIGN_TEXT}</p>
      <button type="button" className="update-strip-btn" onClick={dismiss}>Got it</button>
    </div>
  );
}
