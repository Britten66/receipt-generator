import { useEffect, useRef } from "react";
import { fmt, fmtDate, STATUS_CONFIG, isQuote } from "../../lib/constants";
import StatusBadge from "./StatusBadge";
import { whenText } from "./humanDates";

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
      dragging     became true once intent is clearly horizontal
      justSwiped   set right after a swipe ends so the synthetic click that
                   iOS fires next does not immediately close the swipe
      moved        the finger travelled more than a tap would, so the touch
                   was a scroll (or a swipe) and must not open the invoice
      scrolling    the list was still moving when the finger landed: that
                   touch only stops the scroll, it is not a tap on a card
  */
  const touchState = useRef({ x: 0, y: 0, dragging: false, justSwiped: false, moved: false, scrolling: false });

  // When something on the page last scrolled. Scroll events don't bubble, so
  // listen in the capture phase to hear the list's own scroll container.
  const lastScrollAt = useRef(0);
  useEffect(() => {
    const onScroll = () => { lastScrollAt.current = Date.now(); };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, []);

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
        <div key={r.id} className="swipe-wrapper" role="listitem">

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
                dragging: false,
                justSwiped: false,
                moved: false,
                // A scroll event in the last 150ms means momentum was still
                // carrying the list when this finger came down.
                scrolling: Date.now() - lastScrollAt.current < 150,
              };
            }}
            onTouchMove={(e) => {
              const t = e.touches[0];
              const dx = t.clientX - touchState.current.x;
              const dy = t.clientY - touchState.current.y;
              if (Math.abs(dx) > 10 || Math.abs(dy) > 10) touchState.current.moved = true;
              /*
                Intent detection. Until the user moves past a small dead zone,
                do nothing. Once they move, if vertical motion dominates, bail
                so the page scrolls naturally. Otherwise lock into a horizontal
                drag for the rest of this touch sequence.
              */
              if (!touchState.current.dragging) {
                if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
                if (Math.abs(dy) > Math.abs(dx)) return;
                touchState.current.dragging = true;
              }
              const base    = swipedId === r.id ? -76 : 0;
              const clamped = Math.max(Math.min(base + dx, 0), -76);
              e.currentTarget.style.transition = "none";
              e.currentTarget.style.transform  = `translate3d(${clamped}px, 0, 0)`;
            }}
            onTouchEnd={(e) => {
              if (!touchState.current.dragging) return;
              const dx = e.changedTouches[0].clientX - touchState.current.x;
              const wasSwiped = swipedId === r.id;
              /*
                Snap to the nearest resting position (0 or -76) with a smooth
                transition. Setting transform AND transition together lets the
                browser animate from the finger's last position to the target
                in one motion instead of bouncing to 0 first then to -76.
              */
              const target = wasSwiped ? (dx > 30 ? 0 : -76) : (dx < -40 ? -76 : 0);
              e.currentTarget.style.transition = "transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)";
              e.currentTarget.style.transform  = `translate3d(${target}px, 0, 0)`;

              if (wasSwiped && target === 0) setSwipedId(null);
              else if (!wasSwiped && target === -76) setSwipedId(r.id);

              touchState.current.justSwiped = true;
              touchState.current.dragging = false;
              setTimeout(() => { touchState.current.justSwiped = false; }, 350);
            }}
            onTransitionEnd={(e) => {
              /*
                After the snap animation, hand control back to the .swiped CSS
                class by clearing the inline transform. The visual position is
                already where CSS would put it, so this swap is invisible.
              */
              if (e.target === e.currentTarget && e.propertyName === "transform") {
                e.currentTarget.style.transition = "";
                e.currentTarget.style.transform  = "";
              }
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
