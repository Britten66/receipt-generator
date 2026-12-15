/*
  useRowReorder: move a row up or down a list by dragging its handle (mouse,
  finger or pen), or with the arrow keys while the handle has focus.

    const { listRef, handleProps, rowProps, announcement } =
      useRowReorder({ count: items.length, onMove: (from, to) => ... });

    <div ref={listRef}>
      {items.map((item, i) => (
        <div key={item._key} {...rowProps(i)}>
          <button {...handleProps(i)} aria-label="Move line 1" />
          ...
        </div>
      ))}
    </div>
    <div aria-live="polite">{announcement}</div>

  How the drag works: rows are moved with CSS transforms while the finger is
  down (no React render per move, so it keeps up with the finger), and
  onMove(from, to) is called once when it is let go. The dragged row then
  glides from where it was dropped into its place. Near the top or bottom of
  the scrolling area, the area scrolls. Rows must be keyed by something
  stable (not the index) so React keeps each row's element.
*/

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const SHIFT = "transform 160ms cubic-bezier(0.2, 0, 0, 1)";
const SETTLE = "transform 180ms cubic-bezier(0.2, 0, 0, 1)";
// Auto-scroll starts this close to the top or bottom edge, in px.
const EDGE = 56;
const MAX_SCROLL_STEP = 14;

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// The nearest parent that scrolls up and down, or the page.
function scrollParent(el) {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if ((overflowY === "auto" || overflowY === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement || document.documentElement;
}

export function useRowReorder({ count, onMove }) {
  const listRef = useRef(null);
  const drag = useRef(null);
  const focusAfterMove = useRef(null);
  const [draggingIndex, setDraggingIndex] = useState(null);
  const [announcement, setAnnouncement] = useState("");
  const onMoveRef = useRef(onMove);
  useLayoutEffect(() => { onMoveRef.current = onMove; });

  const rows = () =>
    Array.from(listRef.current?.querySelectorAll("[data-reorder-row]") ?? [])
      .sort((a, b) => Number(a.dataset.reorderRow) - Number(b.dataset.reorderRow));

  // After a keyboard move, keep focus on the handle of the row that moved.
  useLayoutEffect(() => {
    if (focusAfterMove.current === null) return;
    const i = focusAfterMove.current;
    focusAfterMove.current = null;
    rows()[i]?.querySelector("[data-reorder-handle]")?.focus();
  });

  const tell = (from, to, n) => setAnnouncement(`Line ${from + 1} moved to position ${to + 1} of ${n}.`);

  // Where the dragged row is, and which rows make way for it.
  const layout = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    const scrolled = d.scroller.scrollTop - d.startScroll;
    const { rects, index: i } = d;
    const first = rects[0], last = rects[rects.length - 1], me = rects[i];
    let dy = d.lastY - d.startY + scrolled;
    dy = Math.max(first.top - me.top, Math.min(last.bottom - me.bottom, dy));
    d.dy = dy;
    d.els[i].style.transform = `translate3d(0, ${dy}px, 0)`;

    // A row takes another's place once its middle reaches that row's middle.
    // "Reaches" includes level with it: the drag stops at the first and last
    // row, where the middles are level, and that must still count.
    const centre = (me.top + me.bottom) / 2 + dy;
    let target = i;
    for (let j = i - 1; j >= 0; j--) if (centre <= (rects[j].top + rects[j].bottom) / 2) target = j;
    for (let j = i + 1; j < rects.length; j++) if (centre >= (rects[j].top + rects[j].bottom) / 2) target = j;
    d.target = target;

    const room = me.bottom - me.top + d.gap;
    d.els.forEach((el, j) => {
      if (j === i) return;
      let shift = 0;
      if (j > i && j <= target) shift = -room;
      else if (j < i && j >= target) shift = room;
      el.style.transform = shift ? `translate3d(0, ${shift}px, 0)` : "";
    });
  }, []);

  // Scrolls the area while the finger is near its top or bottom edge, once a
  // frame, until the drag ends.
  const startAutoScroll = useCallback(() => {
    const tick = () => {
      const d = drag.current;
      if (!d) return;
      const isPage = d.scroller === document.scrollingElement || d.scroller === document.documentElement;
      const box = isPage ? { top: 0, bottom: window.innerHeight } : d.scroller.getBoundingClientRect();
      let step = 0;
      if (d.lastY < box.top + EDGE) step = -Math.ceil(MAX_SCROLL_STEP * (1 - (d.lastY - box.top) / EDGE));
      else if (d.lastY > box.bottom - EDGE) step = Math.ceil(MAX_SCROLL_STEP * (1 - (box.bottom - d.lastY) / EDGE));
      if (step) {
        const before = d.scroller.scrollTop;
        d.scroller.scrollTop = before + Math.max(-MAX_SCROLL_STEP, Math.min(MAX_SCROLL_STEP, step));
        if (d.scroller.scrollTop !== before) layout();
      }
      d.raf = requestAnimationFrame(tick);
    };
    if (drag.current) drag.current.raf = requestAnimationFrame(tick);
  }, [layout]);

  const finish = useCallback((commit) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.raf);
    document.body.style.userSelect = d.userSelect;
    document.body.style.cursor = d.cursor;
    setDraggingIndex(null);

    const { index: from, target: to, els, rects } = d;
    const glide = reducedMotion() ? "" : SETTLE;
    if (!commit || from === to) {
      // Back to where it started.
      els.forEach((el) => { el.style.transition = glide; el.style.transform = ""; });
      return;
    }
    // The rows that made way are already where the new order puts them, so
    // they lose their shift as the order changes, with no visible jump. The
    // dragged row is put where it was dropped, then glides into place.
    const me = rects[from];
    const slotTop = to < from ? rects[to].top : rects[to].bottom - (me.bottom - me.top);
    const dropped = me.top + d.dy - slotTop;
    els.forEach((el, j) => {
      el.style.transition = "none";
      el.style.transform = j === from && dropped ? `translate3d(0, ${dropped}px, 0)` : "";
    });
    onMoveRef.current(from, to);
    tell(from, to, rects.length);
    const moved = els[from];
    requestAnimationFrame(() => {
      moved.style.transition = glide;
      moved.style.transform = "";
    });
  }, []);

  // A drag that is still going when the list goes away is dropped.
  useEffect(() => () => { if (drag.current) finish(false); }, [finish]);

  function onPointerDown(e, index) {
    if (count < 2 || drag.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    const els = rows();
    if (els.length !== count) return;
    const rects = els.map((el) => {
      el.style.transition = "none";
      el.style.transform = "";
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });
    const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
    const scroller = scrollParent(listRef.current);
    drag.current = {
      index, target: index, els, rects, gap, scroller, dy: 0,
      startY: e.clientY, lastY: e.clientY, startScroll: scroller.scrollTop,
      pointerId: e.pointerId, raf: 0,
      userSelect: document.body.style.userSelect, cursor: document.body.style.cursor,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    const shift = reducedMotion() ? "none" : SHIFT;
    els.forEach((el, j) => { el.style.transition = j === index ? "none" : shift; });
    setDraggingIndex(index);
    startAutoScroll();
  }

  function onPointerMove(e) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    d.lastY = e.clientY;
    layout();
  }

  function onPointerEnd(e) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    finish(e.type === "pointerup");
  }

  function onKeyDown(e, index) {
    if (drag.current) {
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
      return;
    }
    let to = null;
    if (e.key === "ArrowUp" && index > 0) to = index - 1;
    else if (e.key === "ArrowDown" && index < count - 1) to = index + 1;
    if (to === null) return;
    e.preventDefault();
    focusAfterMove.current = to;
    onMoveRef.current(index, to);
    tell(index, to, count);
  }

  const handleProps = (index) => ({
    type: "button",
    "data-reorder-handle": "",
    disabled: count < 2,
    onPointerDown: (e) => onPointerDown(e, index),
    onPointerMove,
    onPointerUp: onPointerEnd,
    onPointerCancel: onPointerEnd,
    onLostPointerCapture: onPointerEnd,
    onKeyDown: (e) => onKeyDown(e, index),
  });

  const rowProps = (index) => ({
    "data-reorder-row": index,
    "data-dragging": draggingIndex === index ? "" : undefined,
  });

  return { listRef, handleProps, rowProps, announcement, draggingIndex };
}

// Moves one entry of a list to a new place, returning a new list.
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = list.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
