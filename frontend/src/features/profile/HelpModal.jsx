import { useState, useRef, useEffect } from "react";
import { FileText, Mic, Mail, ShieldCheck } from "lucide-react";
import { useDialog } from "../../lib/useDialog";
import { openCookieSettings } from "../consent/consentStore";
import { AI_DAILY_FILLS } from "../../lib/constants";

export default function HelpModal({ onClose, onLegal, onShowTutorial, aiTester = false }) {
  /*
    pos starts as null so the window renders centred via CSS transform.
    The moment the user drags it, we switch to explicit pixel coords and
    drop the transform: otherwise the transform origin fights the drag math.
  */
  const [pos, setPos]             = useState(null);
  const [minimized, setMinimized] = useState(false);

  // The dialog ref doubles as the drag handle target, so the hook and the
  // drag code measure the same element. Escape now closes this window too.
  const { dialogProps, titleId, dialogRef: modalRef } = useDialog(onClose);

  /*
    dragging is a ref, not state, intentionally.
    We don't want a re-render every time the flag flips: we just need
    the mousemove handler to be able to read it synchronously without
    going stale inside the event listener closure.
  */
  const dragging  = useRef(false);

  /*
    dragStart captures the window's top-left corner at the moment the
    user pressed down, plus where the mouse was at that same moment.
    We compute the delta on every mousemove and add it to the original
    corner position: this way the window doesn't "jump" to the cursor.
  */
  const dragStart = useRef({ mouseX: 0, mouseY: 0, winX: 0, winY: 0 });

  function handleTitleMouseDown(e) {
    if (e.button !== 0) return; // only left-click drags
    e.preventDefault(); // prevents text selection while dragging
    const rect = modalRef.current.getBoundingClientRect();
    dragging.current = true;
    dragStart.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      winX: rect.left,
      winY: rect.top,
    };
  }

  useEffect(() => {
    function onMouseMove(e) {
      if (!dragging.current) return;
      setPos({
        x: dragStart.current.winX + (e.clientX - dragStart.current.mouseX),
        y: dragStart.current.winY + (e.clientY - dragStart.current.mouseY),
      });
    }

    /*
      mouseup on the window (not just the modal) so releasing the mouse
      anywhere on screen always stops the drag: not just if you release
      while hovering over the window itself.
    */
    function onMouseUp() { dragging.current = false; }

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup",   onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup",   onMouseUp);
    };
  }, []); // empty: dragStart and setPos are both stable references

  /*
    When pos is null we rely on CSS (left: 50%, transform: translate(-50%,-50%))
    to centre the window. Once the user drags it we replace that with raw
    pixel positions and remove the transform so they don't compound.
  */
  const posStyle = pos
    ? { left: pos.x, top: pos.y, transform: "none" }
    : { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };

  return (
    <>
      {/*
        A transparent full-screen div sits behind the window.
        Clicking it closes the modal. This replaces the usual dark backdrop
        because a floating draggable window looks wrong inside a dimmed overlay.
      */}
      <div style={{ position: "fixed", inset: 0, zIndex: 199 }} onClick={onClose} />

      {/*
        resize: both (set in CSS on .win-modal) gives us the native browser
        resize handle in the bottom-right corner for free: no JS needed.
        The window needs overflow: hidden so the content clips during resize
        and the body's overflow: auto handles internal scrolling.
      */}
      <div {...dialogProps} className="win-modal" style={{ ...posStyle, zIndex: 200 }}>

        <div className="win-titlebar" onMouseDown={handleTitleMouseDown}>
          <span className="win-titlebar-title" id={titleId}>How it works</span>
          <div style={{ display: "flex", gap: 3 }}>
            <button className="win-btn win-btn-min" onClick={() => setMinimized(v => !v)} title={minimized ? "restore" : "minimise"} aria-label={minimized ? "Restore help window" : "Minimise help window"} aria-expanded={!minimized}>
              {minimized ? "▲" : "▼"}
            </button>
            <button className="win-btn" onClick={onClose} title="close" aria-label="Close help">✕</button>
          </div>
        </div>

        {!minimized && (
          <div className="win-body">

            {/* Getting started */}
            <div className="help-section">
              <div className="help-section-head"><FileText size={13} strokeWidth={2} /><span>Getting started</span></div>
              <div className="help-row"><span className="help-step">1</span>Hit <strong>+ New Invoice</strong> to create one</div>
              <div className="help-row"><span className="help-step">2</span>Add your client, line items, and date</div>
              <div className="help-row"><span className="help-step">3</span>Move status: Draft → Sent → Paid</div>
              <div className="help-row"><span className="help-step">4</span>Preview, download PDF, or send to client</div>
              {onShowTutorial && (
                <div className="help-row" style={{ marginTop: 4 }}>
                  <span className="help-dot" />
                  {/* Close help first so its focus trap does not fight the tour. */}
                  <button onClick={() => { onClose(); onShowTutorial(); }} style={{ background: "none", border: "none", padding: 0, color: "var(--accent)", cursor: "pointer", fontSize: 12 }}>Show the tutorial again</button>
                </div>
              )}
            </div>

            <div className="win-divider" />

            {/* AI fill-in: a closed test, shown only to testers */}
            {aiTester && (<>
            <div className="help-section">
              <div className="help-section-head"><Mic size={13} strokeWidth={2} /><span>AI fill (closed test)</span></div>
              <div className="help-row"><span className="help-dot" />Speak or type a job and AI fills in the invoice, up to {AI_DAILY_FILLS.voice} spoken and {AI_DAILY_FILLS.text} typed a day</div>
              <div className="help-row"><span className="help-dot" />Say "web design and hosting" to get two line items</div>
              <div className="help-row"><span className="help-dot" />Detects currency from context (USD, CAD, EUR, GBP)</div>
              <div className="help-row"><span className="help-dot" />Always review before sending</div>
              <div className="help-row"><span className="help-dot" />Your text or recording, plus recent client names and common line items, is sent to our AI provider Groq (US) to fill in the form</div>
            </div>

            <div className="win-divider" />
            </>)}

            {/* Support */}
            <div className="help-section">
              <div className="help-section-head"><Mail size={13} strokeWidth={2} /><span>Support</span></div>
              <div className="help-row">
                <span className="help-dot" />
                <a href="mailto:support@invoiceprepper.com" style={{ color: "var(--accent)" }}>support@invoiceprepper.com</a>
              </div>
              <div className="help-row" style={{ gap: 6, marginTop: 4 }}>
                <a
                  href="https://tally.so/r/2EJZRM"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontFamily: "var(--mono)", fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", padding: "5px 12px", border: "1px solid var(--border)", color: "var(--text-muted)", textDecoration: "none", display: "inline-block" }}
                >
                  Send Feedback
                </a>
                <a
                  href={`mailto:support@invoiceprepper.com?subject=${encodeURIComponent("Bug Report")}&body=${encodeURIComponent("Hi,\n\nI found a bug:\n\n")}`}
                  style={{ fontFamily: "var(--mono)", fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", padding: "5px 12px", border: "1px solid var(--border)", color: "var(--text-muted)", textDecoration: "none", display: "inline-block" }}
                >
                  Report Bug
                </a>
              </div>
            </div>

            {onLegal && (
              <>
                <div className="win-divider" />
                <div className="help-section">
                  <div className="help-section-head"><ShieldCheck size={13} strokeWidth={2} /><span>Policies</span></div>
                  <div className="help-row">
                    <span className="help-dot" />
                    <button onClick={() => { onLegal("terms"); onClose(); }} style={{ background: "none", border: "none", padding: 0, color: "var(--accent)", cursor: "pointer", fontSize: 12 }}>Terms of Service</button>
                  </div>
                  <div className="help-row">
                    <span className="help-dot" />
                    <button onClick={() => { onLegal("privacy"); onClose(); }} style={{ background: "none", border: "none", padding: 0, color: "var(--accent)", cursor: "pointer", fontSize: 12 }}>Privacy Policy</button>
                  </div>
                  <div className="help-row">
                    <span className="help-dot" />
                    {/* Close help first so its focus trap does not fight the cookie panel. */}
                    <button onClick={() => { onClose(); openCookieSettings(); }} style={{ background: "none", border: "none", padding: 0, color: "var(--accent)", cursor: "pointer", fontSize: 12 }}>Cookie settings</button>
                  </div>
                </div>
              </>
            )}

          </div>
        )}

        {/* Decorative grip dots: the actual resize is handled by CSS, this just signals to the user that the corner is draggable */}
        {!minimized && <div className="win-resize-grip" />}

      </div>
    </>
  );
}
