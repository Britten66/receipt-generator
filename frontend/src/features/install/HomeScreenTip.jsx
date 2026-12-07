import { useEffect, useState } from "react";
import posthog from "posthog-js";
import {
  HOW_TO, SHOW_TIP_EVENT, canPromptInstall, isPhone, isStandalone, onInstallAvailability,
  platformOf, promptInstall, setTipState, shouldShowTip, tipState,
} from "./homeScreen";

/*
  HomeScreenTip: one row at the top of the invoice list, on phones only,
  offering to put InvoicePrepper on the home screen. It waits until there is
  at least one invoice, shows once, and never inside the installed app.
  "Add to home screen" in the account menu brings it back (SHOW_TIP_EVENT).
*/
export default function HomeScreenTip({ invoiceCount }) {
  const [forced, setForced] = useState(false);
  const [state, setState] = useState(tipState);
  const [canPrompt, setCanPrompt] = useState(canPromptInstall);
  const [showSteps, setShowSteps] = useState(false);

  useEffect(() => onInstallAvailability(setCanPrompt), []);
  useEffect(() => {
    const show = () => { setForced(true); setShowSteps(!canPromptInstall()); setState(""); };
    window.addEventListener(SHOW_TIP_EVENT, show);
    return () => window.removeEventListener(SHOW_TIP_EVENT, show);
  }, []);

  const standalone = isStandalone();
  const visible = forced ? !standalone : shouldShowTip({ phone: isPhone(), standalone, state, invoiceCount });
  if (!visible || state) return null;

  const platform = platformOf(navigator.userAgent, navigator.maxTouchPoints || 0);

  function close(value) {
    setTipState(value);
    setState(value);
    setForced(false);
  }

  async function add() {
    posthog.capture("home screen tip add clicked", { platform, native: canPrompt });
    if (canPrompt) {
      const outcome = await promptInstall();
      if (outcome === "accepted") { close("added"); return; }
      if (outcome === "dismissed") return; // they chose not to; leave the row
    }
    setShowSteps(true);
  }

  return (
    <div className="home-tip" role="region" aria-label="Add to home screen">
      <img className="home-tip-icon" src="/favicons/android-chrome-192x192.png" alt="" width="36" height="36" />
      <p className="home-tip-text">
        {showSteps
          ? HOW_TO[platform]
          : "Put InvoicePrepper on your home screen. It opens like an app, with no browser bars."}
      </p>
      <div className="home-tip-actions">
        {showSteps
          ? <button type="button" className="btn btn-primary home-tip-btn" onClick={() => close("dismissed")}>Got it</button>
          : <>
              <button type="button" className="btn btn-primary home-tip-btn" onClick={add}>Add</button>
              <button type="button" className="home-tip-later" onClick={() => close("dismissed")}>Not now</button>
            </>}
      </div>
    </div>
  );
}
