import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/*
  useDialog: one hook for every modal in the app, so they all behave the same
  way for keyboard and screen reader users.

    const { dialogProps, titleId } = useDialog(onClose);
    <div className="modal" {...dialogProps}>
      <span className="modal-title" id={titleId}>Billing</span>

  What it does:
    - gives the container role="dialog", aria-modal and aria-labelledby
    - moves focus into the dialog when it opens (unless a child already took
      it with autoFocus), so the screen reader lands on the dialog
    - keeps Tab and Shift+Tab inside the dialog while it is open
    - closes on Escape, but only for the topmost dialog, so Escape on a
      stacked modal does not close the one underneath too
    - puts focus back on whatever opened the dialog when it closes

  Pass onClose = null for dialogs the user must not dismiss with Escape
  (the password reset screen, for example). Pass { label } instead of using
  titleId when there is no visible title.
*/

const FOCUSABLE = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

// Open dialogs, oldest first. Only the last one reacts to keys.
const stack = [];

// Walk up to the dialog checking styles rather than layout, because hidden
// file inputs use display:none and jsdom (tests) has no layout to measure.
function isVisible(el, container) {
  for (let n = el; n && n !== container.parentNode; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (s.display === "none" || s.visibility === "hidden") return false;
  }
  return true;
}

export function getFocusable(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE)).filter(
    (el) => !el.closest("[inert]") && !el.closest("[aria-hidden='true']") && isVisible(el, container)
  );
}

// Anything that looks like a modal layer, ours or not.
// A modal layer that is on screen. A dialog kept in the page while hidden
// (the landing page's video pop-up keeps aria-modal while aria-hidden) is not
// on top of anything, so it must not take Escape or Tab away from a real one.
const LAYER = ".modal-backdrop, [aria-modal='true']:not([aria-hidden='true'])";

// Things rendered outside the dialog that still belong to it: Radix popovers
// (the date picker calendar) and any other modal layer stacked on top.
function belongsElsewhere(el, container) {
  if (!el || el.nodeType !== 1 || container.contains(el)) return false;
  if (el.closest("[data-radix-popper-content-wrapper]")) return true;
  const layer = el.closest(LAYER);
  return !!layer && !layer.contains(container);
}

// A few modals (the legal pages, the consent prompt) are owned elsewhere and
// may not use this hook. If one of them is mounted after us it is on top, so
// we stay out of its way instead of stealing focus or closing on its Escape.
function coveredByUnmanagedLayer(node) {
  for (const layer of document.querySelectorAll(LAYER)) {
    if (layer === node || layer.contains(node) || node.contains(layer)) continue;
    if (stack.some((s) => layer === s.node || layer.contains(s.node))) continue;
    if (node.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING) return true;
  }
  return false;
}

function isTop(entry) {
  return stack[stack.length - 1] === entry && !coveredByUnmanagedLayer(entry.node);
}

export function useDialog(onClose, { label } = {}) {
  const ref = useRef(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  // Keep the latest onClose without re-running the main effect (which would
  // re-focus the dialog every time the parent re-renders).
  useLayoutEffect(() => { onCloseRef.current = onClose; });

  // Read during render, before any child autoFocus runs in the commit, so we
  // remember the button that opened us and not the first field inside.
  const [returnTo] = useState(() =>
    typeof document !== "undefined" ? document.activeElement : null
  );

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const entry = { node };
    stack.push(entry);

    if (!node.contains(document.activeElement)) {
      node.focus({ preventScroll: true });
    }

    function onKeyDown(e) {
      if (!isTop(entry)) return;
      // Something inside (a date picker popover, a native select) already
      // dealt with this key, so leave it alone.
      if (e.defaultPrevented) return;
      // A modal we do not manage (say a legal page opened on top) owns it.
      if (belongsElsewhere(e.target, node)) return;

      if (e.key === "Escape" && onCloseRef.current) {
        e.preventDefault();
        onCloseRef.current();
        return;
      }

      if (e.key !== "Tab") return;
      const items = getFocusable(node);
      if (items.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!node.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === node)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }

    // A click on the page behind (when the backdrop lets it through) or a
    // script can still move focus out. Pull it back unless it went somewhere
    // that legitimately belongs to this dialog.
    function onFocusIn(e) {
      if (!isTop(entry)) return;
      const target = e.target;
      if (node.contains(target) || belongsElsewhere(target, node)) return;
      if (target === document.body || target === document.documentElement) return;
      node.focus({ preventScroll: true });
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      const i = stack.indexOf(entry);
      if (i !== -1) stack.splice(i, 1);
      // Only hand focus back if it is still somewhere inside us or lost on
      // the body. If the close action already sent focus elsewhere on
      // purpose, respect that.
      const active = document.activeElement;
      const lost = !active || active === document.body || node.contains(active) || !active.isConnected;
      if (lost && returnTo && returnTo.isConnected && typeof returnTo.focus === "function") {
        returnTo.focus({ preventScroll: true });
      }
    };
  }, [returnTo]);

  const dialogProps = {
    ref,
    role: "dialog",
    "aria-modal": "true",
    tabIndex: -1,
    ...(label ? { "aria-label": label } : { "aria-labelledby": titleId }),
  };

  return { dialogProps, titleId, dialogRef: ref };
}
