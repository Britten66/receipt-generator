import { useEffect, useRef } from "react";
import { fmt, fmtDate, STATUS_CONFIG, isQuote } from "../../lib/constants";
import StatusBadge from "./StatusBadge";
import { whenText } from "./humanDates";

// How far a card slides left to uncover its Delete button (px). Matches the
// button width and the .receipt-card.swiped transform in App.css.
const SWIPE_W = 76;

// Everything a screen reader user needs to pick the right invoice or quote,
// in the order a sighted user scans the card. The leading noun matches the
// card's visible QUOTE tag, so a quote is announced as a quote.
function cardLabel(r, today) {
  const parts = [
    `${isQuote(r) ? "Quote" : "Invoice"} ${r.receipt_number || "without number"}`,
    r.customer_name,
    fmt(r.total, r.currency),
    STATUS_CONFIG[r.status]?.label || r.status,
    today ? whenText(r, today).text : "",
  ];
  return parts.filter(Boolean).join(", ");
}

export default function InvoiceGrid({
  loading, filtered, selectedReceipt,
  swipedId, setSwipedId,
  handleDelete, selectFull, openEditReceipt,
  viewMode = "grid",
  emptyHint = null, // shown under "Nothing here yet", e.g. how to make a first invoice
  today = null,     // YYYY-MM-DD, for "12 days late" and "Due in 9 days"
}) {
  /*
    Swipe state tracked per touch sequence:
      x, y         starting touch coordinates
      axis         null until the finger has clearly moved, then "x" for a
                   sideways swipe or "y" for a scroll. Once "y", the touch
                   stays a scroll to the end and can never open Delete.
      lastX        where the card was last drawn during a swipe (px)
      justSwiped   set right after a swipe ends so the synthetic click that
                   iOS fires next does not immediately close the swipe
      moved        the finger travelled more than a tap would, so the touch
                   was a scroll (or a swipe) and must not open the invoice
      scrolling    the list was still moving when the finger landed: that
                   touch only stops the scroll, it is not a tap on a card
  */
  const touchState = useRef({ x: 0, y: 0, axis: null, lastX: 0, justSwiped: false, moved: false, scrolling: false });

  // The card left open, read by the scroll listener below without making it
  // re-subscribe on every swipe.
  const openId = useRef(swipedId);
  useEffect(() => { openId.current = swipedId; }, [swipedId]);

  /*
    When something on the page last scrolled. Scroll events don't bubble, so
    listen in the capture phase to hear the list's own scroll container.
    Scrolling also closes a card left open, the way iOS Mail does, so a red
    Delete never rides along with the list. Not during a swipe or just after
    one, though: a sideways drag can nudge the page a few pixels, and that
    small scroll must not shut the card the user has just opened.
  */
  const lastScrollAt = useRef(0);
  const swipeEndedAt = useRef(0);
  useEffect(() => {
    const onScroll = () => {
      lastScrollAt.current = Date.now();
      const settling = touchState.current.axis === "x" || Date.now() - swipeEndedAt.current < 400;
      if (openId.current !== null && !settling) setSwipedId(null);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [setSwipedId]);

  // Clear the inline slide and stop showing the red button behind the card.
  // The .swiped class (or its absence) now holds the card where it rests.
  const settle = (card) => {
    card.style.transition = "";
    card.style.transform  = "";
    delete card.parentElement.dataset.dragging;
  };

  /*
    Slide a card to a resting spot (0 shut, -SWIPE_W open) with a short
    animation. onTransitionEnd then hands the card back to CSS. If it is
    already there no transition will run, so hand it back now.
  */
  const slideTo = (card, to) => {
    if (touchState.current.lastX === to) { settle(card); return; }
    card.style.transition = "transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)";
    card.style.transform  = `translate3d(${to}px, 0, 0)`;
    touchState.current.lastX = to;
  };

  if (loading) return <div className="empty" role="status">Loading...</div>;

  if (filtered.length === 0) {
    return (
      <div className="empty" role="status" style={{ textAlign: "center", width: "100%" }}>
        Nothing here yet
        {emptyHint && <p className="empty-hint">{emptyHint}</p>}
      </div>
    );
  }

  return (
    <div className={`receipt-grid${viewMode === "row" ? " view-row" : ""}`} role="list" aria-label="Invoices and quotes">
      {filtered.map((r) => (
        <div key={r.id} className={`swipe-wrapper${swipedId === r.id ? " open" : ""}`} role="listitem">

          {/* "open" above (and data-dragging, set during a swipe) are what
              let the red Delete show at all: App.css hides it otherwise, so
              it can never peek out from behind a card while the list scrolls. */}

          {/* Only reachable once the card is swiped open. Otherwise it sits
              hidden behind the card and would be an invisible tab stop. */}
          <button
            className="swipe-delete-btn"
            tabIndex={swipedId === r.id ? 0 : -1}
            aria-hidden={swipedId === r.id ? undefined : "true"}
            aria-label={`Delete ${isQuote(r) ? "quote" : "invoice"} ${r.receipt_number}`}
            onClick={(e) => { e.stopPropagation(); handleDelete(r.id); }}
          >
            Delete
          </button>

          <div
            className={`receipt-card${selectedReceipt?.id === r.id ? " selected" : ""}${swipedId === r.id ? " swiped" : ""}`}
            data-invoice-id={r.id}
            onTouchStart={(e) => {
              touchState.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
                axis: null,
                lastX: swipedId === r.id ? -SWIPE_W : 0,
                justSwiped: false,
                moved: false,
                // A scroll event in the last 150ms means momentum was still
                // carrying the list when this finger came down.
                scrolling: Date.now() - lastScrollAt.current < 150,
              };
            }}
            onTouchMove={(e) => {
              const ts = touchState.current;
              const t  = e.touches[0];
              const dx = t.clientX - ts.x;
              const dy = t.clientY - ts.y;
              if (Math.abs(dx) > 10 || Math.abs(dy) > 10) ts.moved = true;
              if (ts.axis === "y") return;
              /*
                Intent detection. Wait until the finger has moved 10px, then
                decide once. It is a swipe only if the motion is clearly
                sideways (more than twice as far across as up or down) and
                the list was not already moving. Anything else is a scroll
                for the rest of this touch, however it wanders later: a thumb
                scrolling the list often drifts left as it goes.
              */
              if (ts.axis === null) {
                if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
                if (ts.scrolling || Math.abs(dx) <= 2 * Math.abs(dy)) { ts.axis = "y"; return; }
                ts.axis = "x";
                e.currentTarget.parentElement.dataset.dragging = "true";
              } else if (Math.abs(dy) > 30 && Math.abs(dy) > Math.abs(dx)) {
                // The swipe turned into a scroll after all: put the card back.
                ts.axis = "y";
                slideTo(e.currentTarget, swipedId === r.id ? -SWIPE_W : 0);
                return;
              }
              const base    = swipedId === r.id ? -SWIPE_W : 0;
              const clamped = Math.max(Math.min(base + dx, 0), -SWIPE_W);
              ts.lastX = clamped;
              e.currentTarget.style.transition = "none";
              e.currentTarget.style.transform  = `translate3d(${clamped}px, 0, 0)`;
            }}
            onTouchEnd={(e) => {
              const ts = touchState.current;
              if (ts.axis !== "x") return;
              const dx = e.changedTouches[0].clientX - ts.x;
              const wasSwiped = swipedId === r.id;
              /*
                Snap to the nearest resting position (0 or -SWIPE_W). Setting
                transform AND transition together lets the browser animate
                from the finger's last position to the target in one motion
                instead of bouncing to 0 first then to -SWIPE_W.
              */
              const target = wasSwiped ? (dx > 30 ? 0 : -SWIPE_W) : (dx < -40 ? -SWIPE_W : 0);
              slideTo(e.currentTarget, target);

              if (wasSwiped && target === 0) setSwipedId(null);
              else if (!wasSwiped && target === -SWIPE_W) setSwipedId(r.id);

              ts.axis = null;
              swipeEndedAt.current = Date.now();
              ts.justSwiped = true;
              setTimeout(() => { touchState.current.justSwiped = false; }, 350);
            }}
            onTouchCancel={(e) => {
              /*
                iOS cancels the touch when it takes the gesture over (a scroll,
                a system swipe, an alert). No touchend follows, so without this
                the card stayed wherever the finger left it, red showing.
              */
              const ts = touchState.current;
              if (ts.axis !== "x") return;
              ts.axis = "y";
              slideTo(e.currentTarget, swipedId === r.id ? -SWIPE_W : 0);
            }}
            onTransitionEnd={(e) => {
              /*
                After the snap animation, hand control back to the .swiped CSS
                class by clearing the inline transform. The visual position is
                already where CSS would put it, so this swap is invisible.
              */
              if (e.target === e.currentTarget && e.propertyName === "transform") settle(e.currentTarget);
            }}
            onClick={() => {
              if (touchState.current.justSwiped) return;
              // A scroll, or a touch that only stopped one, is not a tap.
              // Reset first so the next real tap (or a mouse click) works.
              const notATap = touchState.current.moved || touchState.current.scrolling;
              touchState.current.moved = false;
              touchState.current.scrolling = false;
              if (notATap) return;
              if (swipedId === r.id) { setSwipedId(null); return; }
              selectFull(r.id);
            }}
            onDoubleClick={() => openEditReceipt(r)}
          >
            {/*
              The card itself stays a plain div so the delete button inside it
              is not a button nested in a button. This transparent button is
              stretched over the whole card (see .card-open in App.css) and is
              what keyboard and screen reader users land on. Enter and Space
              fire a click that bubbles to the card's onClick above, so mouse,
              touch and keyboard all go through the same code path.
            */}
            <button
              type="button"
              className="card-open"
              aria-label={cardLabel(r, today)}
              aria-expanded={selectedReceipt?.id === r.id}
            />
            <div className="card-top-row">
              <span className="card-num">{r.receipt_number}</span>
              <button
                className="card-delete"
                onClick={(e) => { e.stopPropagation(); handleDelete(r.id); }}
                title="Delete"
                aria-label={`Delete ${isQuote(r) ? "quote" : "invoice"} ${r.receipt_number}`}
              >✕</button>
            </div>
            <div className="card-vendor">{r.customer_name}</div>
            {(() => {
              const when = today ? whenText(r, today) : { text: fmtDate(r.date), tone: "plain" };
              return <div className={`card-date card-when-${when.tone}`}>{when.text}</div>;
            })()}
            <div className="card-customer">{r.vendor_name}</div>
            <div className="card-footer">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {r.document_type === "quote" && <span className="quote-tag">Quote</span>}
                <StatusBadge status={r.status} />
              </span>
              <span className="card-total">{fmt(r.total, r.currency)}</span>
            </div>
          </div>

        </div>
      ))}
    </div>
  );
}
