import { useEffect } from "react";

/*
  Escape-only helper, kept for any modal that has not moved to useDialog yet.
  New modals should use useDialog, which also handles focus and dialog roles.
  We skip events another handler already consumed so one Escape press does
  not close two stacked modals at once.
*/
export function useModalEscape(onClose) {
  useEffect(() => {
    function handler(e) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);
}
