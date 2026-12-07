/*
  Rules for the one-time "new look" notice (NewDesignNotice.jsx).

  Only accounts created before DESIGN_CHANGED_ON see it. Anyone who signs up
  later never saw the old look, so "new look" would not be true for them.
  Once dismissed it stays hidden for that account on that device.
*/

export const DESIGN_CHANGED_ON = "2026-12-06";
export const NEW_DESIGN_TEXT =
  "InvoicePrepper has a new look. Text is easier to read, it fits your phone better, and Billing, Help and Trash are in your account menu.";

export const newDesignNoticeKey = (userId) => `new_design_notice_${userId}`;

export function shouldShowNewDesignNotice(userId, accountCreatedAt) {
  if (!userId || !accountCreatedAt) return false;
  const created = new Date(accountCreatedAt);
  if (isNaN(created.getTime())) return false;
  if (created >= new Date(`${DESIGN_CHANGED_ON}T00:00:00Z`)) return false;
  try { return localStorage.getItem(newDesignNoticeKey(userId)) !== "1"; } catch { return true; }
}
