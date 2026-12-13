import { startTransition, useEffect, useRef } from "react";
import { fmt, fmtDate, STATUS_CONFIG, isQuote } from "../../lib/constants";
import StatusBadge from "./StatusBadge";
import { whenText } from "./humanDates";

// How far a card slides left to uncover its Delete button (px). Matches the
// button width and the .receipt-card.swiped transform in App.css.
const SWIPE_W = 76;

// How far a finger moves before the touch counts as a swipe or a scroll (px).
const SLOP = 10;

// A release at least this fast (px per ms) opens or shuts the card however
// short the swipe was, the way iOS Mail does. A slower release goes to
// whichever end is nearer.
const FLICK_SPEED = 0.3;

// Only the last stretch of the gesture counts towards its speed (ms), so a
// finger that stopped before lifting is not a flick.
const SPEED_WINDOW = 100;

// The snap after release: fast at first, easing into place.
const SNAP_EASE = "cubic-bezier(0.25, 1, 0.5, 1)";

/*
  Past either end the card keeps following the finger, but less and less,
  like an iOS list pulled past its end, instead of stopping dead. `limit`
  is the most it can ever stretch. (The same curve iOS uses: c = 0.55.)
*/
function stretch(over, limit) {
  return (1 - 1 / ((over * 0.55) / limit + 1)) * limit;
}
function withGive(x) {
  if (x > 0) return stretch(x, 20);
  if (x < -SWIPE_W) return -SWIPE_W - stretch(-SWIPE_W - x, 48);
  return x;
}

/*
  How long the snap takes. This curve starts at 4 times its average speed,
  so a fast flick gets a snap that leaves at the finger's own speed; a slow
  release gets a calm one. Kept between 150 and 300ms.
*/
function snapMs(distance, speed) {
  const ms = speed > 0.05 ? (4 * distance) / speed : 300;
  return Math.round(Math.min(300, Math.max(150, ms)));
}

// Where a card is drawn right now, even halfway through a snap.
function drawnX(card) {
  const t = getComputedStyle(card).transform;
  if (!t || t === "none") return 0;
  const m = t.match(/^matrix\(([^)]+)\)$/);
  if (m) return parseFloat(m[1].split(",")[4]) || 0;
  const m3 = t.match(/^matrix3d\(([^)]+)\)$/);
  if (m3) return parseFloat(m3[1].split(",")[12]) || 0;
  const tr = t.match(/translate(?:3d|X)?\(\s*(-?[\d.]+)px/);
  return tr ? parseFloat(tr[1]) : 0;
}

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
      card         the card this touch started on
      lastX        where the card was last drawn during a swipe (px)
      startX       where the card was when the swipe began (shut, open, or
                   caught halfway through a snap)
      originX      the finger's x where the card starts following it: the
                   touch point plus the 10px it took to tell a swipe from a
                   scroll, so the card moves from where it is, with no jump
      samples      the finger's recent [x, time] points, for its speed
      justSwiped   set right after a swipe ends so the synthetic click that
                   iOS fires next does not immediately close the swipe
      moved        the finger travelled more than a tap would, so the touch
                   was a scroll (or a swipe) and must not open the invoice
      scrolling    the list was still moving when the finger landed: that
                   touch only stops the scroll, it is not a tap on a card
  */
  const touchState = useRef({ x: 0, y: 0, axis: null, lastX: 0, startX: 0, originX: 0, samples: [], justSwiped: false, moved: false, scrolling: false });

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

  /*
    Clear the inline slide and stop showing the red button behind the card.
    The .swiped class (or its absence) now holds the card where it rests.
    The open/shut state is a low-priority update (see the swipe's touchend),
    so if React has not put the matching class on yet, wait a frame rather
    than let the card jump. Never while a finger is dragging this card.
  */
  const settle = (card, tries = 0) => {
    const ts = touchState.current;
    if (ts.axis === "x" && ts.card === card) return;
    const at = card.style.transform.match(/translate3d\((-?[\d.]+)px/);
    const rest = card.classList.contains("swiped") ? -SWIPE_W : 0;
    if (at && parseFloat(at[1]) !== rest && tries < 20) {
      const later = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
      later(() => settle(card, tries + 1));
      return;
    }
    card.style.transition = "";
    card.style.transform  = "";
    delete card.parentElement.dataset.dragging;
  };

  /*
    Slide a card to a resting spot (0 shut, -SWIPE_W open) with a short
    animation. onTransitionEnd then hands the card back to CSS. If it is
    already there no transition will run, so hand it back now.
  */
  const slideTo = (card, to, ms = 260) => {
    if (touchState.current.lastX === to) { settle(card); return; }
    card.style.transition = `transform ${ms}ms ${SNAP_EASE}`;
    card.style.transform  = `translate3d(${to}px, 0, 0)`;
    touchState.current.lastX = to;
  };

  // The finger's speed over the last SPEED_WINDOW ms (px per ms, negative
  // is leftward). 0 when it had stopped before lifting.
  const releaseSpeed = (x, now) => {
    const recent = touchState.current.samples.filter(([, t]) => now - t <= SPEED_WINDOW);
    if (!recent.length) return 0;
    const [x0, t0] = recent[0];
    return (x - x0) / Math.max(now - t0, 1);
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
              const x = e.touches[0].clientX;
              const rest = swipedId === r.id ? -SWIPE_W : 0;
              touchState.current = {
                x,
                y: e.touches[0].clientY,
                axis: null,
                card: e.currentTarget,
                lastX: rest,
                startX: rest,
                originX: x,
                samples: [[x, performance.now()]],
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
              ts.samples.push([t.clientX, performance.now()]);
              if (ts.samples.length > 12) ts.samples.shift();
              /*
                Intent detection. Wait until the finger has moved 10px, then
                decide once. It is a swipe only if the motion is clearly
                sideways (more than twice as far across as up or down) and
                the list was not already moving. Anything else is a scroll
                for the rest of this touch, however it wanders later: a thumb
                scrolling the list often drifts left as it goes.
              */
              if (ts.axis === null) {
                if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
                if (ts.scrolling || Math.abs(dx) <= 2 * Math.abs(dy)) { ts.axis = "y"; return; }
                ts.axis = "x";
                const card = e.currentTarget;
                // Start from where the card is drawn: shut, open, or caught
                // halfway through a snap (it stops there and follows the finger).
                if (card.style.transform) ts.startX = drawnX(card);
                // The card follows the finger from here on, so it starts
                // moving smoothly instead of jumping the first 10px at once.
                ts.originX = ts.x + Math.sign(dx) * SLOP;
                card.parentElement.dataset.dragging = "true";
              } else if (Math.abs(dy) > 30 && Math.abs(dy) > Math.abs(dx)) {
                // The swipe turned into a scroll after all: put the card back.
                ts.axis = "y";
                slideTo(e.currentTarget, swipedId === r.id ? -SWIPE_W : 0);
                return;
              }
              const x = withGive(ts.startX + (t.clientX - ts.originX));
              ts.lastX = x;
              e.currentTarget.style.transition = "none";
              e.currentTarget.style.transform  = `translate3d(${x}px, 0, 0)`;
            }}
            onTouchEnd={(e) => {
              const ts = touchState.current;
              if (ts.axis !== "x") return;
              const speed = releaseSpeed(e.changedTouches[0].clientX, performance.now());
              const wasSwiped = swipedId === r.id;
              /*
                A quick flick decides by its direction, however short; a slow
                release goes to the nearer end. Setting transform AND
                transition together lets the browser animate from the
                finger's last position to the target in one motion.
              */
              const open = speed <= -FLICK_SPEED ? true
                : speed >= FLICK_SPEED ? false
                : ts.lastX < -SWIPE_W / 2;
              const target = open ? -SWIPE_W : 0;
              ts.axis = null; // the drag is over, so the card may settle
              slideTo(e.currentTarget, target, snapMs(Math.abs(target - ts.lastX), Math.abs(speed)));

              /*
                Which card is open lives in App, so changing it re-renders
                the whole screen. As a low-priority update it runs after the
                snap has started, so lifting the finger never stalls the card
                (it took about 40ms on a mid-range phone). settle() waits for
                the new class before handing the card back to CSS.
              */
              if (wasSwiped && target === 0) startTransition(() => setSwipedId(null));
              else if (!wasSwiped && target === -SWIPE_W) startTransition(() => setSwipedId(r.id));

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
