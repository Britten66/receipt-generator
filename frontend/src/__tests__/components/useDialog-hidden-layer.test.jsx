/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: useDialog with a hidden modal elsewhere on the page
  File: components/useDialog-hidden-layer.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The landing page keeps its video pop-up in the page while it is hidden, and
  a11y-dialog leaves aria-modal="true" on it. useDialog used to count that
  hidden element as a modal on top, so Escape stopped closing the sign in and
  sign up dialogs on the landing page (the e2e accessibility suite caught it).

  WHAT WE VERIFY:
  ───────────────
  1. A hidden aria-modal element after the dialog does not block Escape
  2. A visible aria-modal element after the dialog still does (unchanged)
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useDialog } from "../../lib/useDialog";

function Dialog({ onClose }) {
  const { dialogProps } = useDialog(onClose);
  return <div {...dialogProps}>A dialog</div>;
}

function addLayer({ hidden }) {
  const el = document.createElement("div");
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  if (hidden) el.setAttribute("aria-hidden", "true");
  document.body.appendChild(el);
  return el;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("Accessibility", () => {
  describe("Dialog stacking", () => {
    it("Escape still closes the dialog when a hidden modal sits later in the page", () => {
      const onClose = vi.fn();
      render(<Dialog onClose={onClose} />);
      addLayer({ hidden: true });
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("Escape is left to a visible modal that sits on top", () => {
      const onClose = vi.fn();
      render(<Dialog onClose={onClose} />);
      addLayer({ hidden: false });
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
