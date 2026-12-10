/*
  ══════════════════════════════════════════════════════════════════════════════
  LOGIC TEST: "Remind me to invoice" dates
  File: logic/invoice-schedule.test.js
  ══════════════════════════════════════════════════════════════════════════════

  The daily send-reminders run decides from these rules whether to remind
  someone today. A wrong rule means a missed invoice (no reminder) or noise
  (the same reminder twice). The rules live in
  supabase/functions/_shared/invoiceSchedule.ts as pure functions.

  WHAT WE VERIFY:
  ───────────────
  1. "The 17th" is the person's own date, in their time zone
  2. Short months: the 31st becomes the 30th, or Feb 28th / 29th
  3. Ahead-of-time notice once per month, inside its window only
  4. On-the-day notice once, with a 2-day catch-up if a run was missed
  5. No notice for a date from before the reminder was set up
  6. Paused reminders stay quiet
  7. Wording: right days count, the tap opens the right reminder, no m-dashes
  8. Input from the app is cleaned and limited; unknown fields are dropped
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, expect, it } from "vitest";
import {
  addDays,
  cleanScheduleInput,
  dueDateIn,
  lastDueDate,
  localDate,
  nextDueDate,
  noticeDue,
  noticeMessage,
  ordinal,
} from "../../../../supabase/functions/_shared/invoiceSchedule.ts";

const schedule = (over = {}) => ({
  id: "3f2b1c4d-0000-4000-8000-000000000017",
  client_name: "Hartley Plumbing",
  day_of_month: 17,
  lead_days: 5,
  timezone: "America/Halifax",
  active: true,
  created_at: "2026-01-01T12:00:00Z",
  last_lead_sent_on: null,
  last_due_sent_on: null,
  ...over,
});

describe("Invoice Logic", () => {
  describe("Remind me to invoice: dates", () => {
    it("uses the person's own calendar date", () => {
      const at = new Date("2026-12-17T02:00:00Z");
      expect(localDate(at, "America/Halifax")).toBe("2026-12-16");
      expect(localDate(at, "Asia/Tokyo")).toBe("2026-12-17");
      expect(localDate(at, "Not/AZone")).toBe("2026-12-17");
    });

    it("moves the 29th to 31st to a short month's last day", () => {
      expect(dueDateIn(2026, 1, 31)).toBe("2026-02-28");
      expect(dueDateIn(2028, 1, 31)).toBe("2028-02-29");
      expect(dueDateIn(2026, 3, 31)).toBe("2026-04-30");
      expect(dueDateIn(2026, 11, 17)).toBe("2026-12-17");
      expect(dueDateIn(2026, 12, 17)).toBe("2027-01-17");
      expect(dueDateIn(2026, -1, 17)).toBe("2025-12-17");
    });

    it("finds the next and the last date, today included", () => {
      expect(nextDueDate("2026-12-10", 17)).toBe("2026-12-17");
      expect(nextDueDate("2026-12-17", 17)).toBe("2026-12-17");
      expect(nextDueDate("2026-12-18", 17)).toBe("2027-01-17");
      expect(lastDueDate("2026-12-10", 17)).toBe("2026-11-17");
      expect(lastDueDate("2027-01-05", 17)).toBe("2026-12-17");
      expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    });

    it("writes ordinals correctly", () => {
      expect([1, 2, 3, 4, 11, 12, 13, 17, 21, 22, 23, 31].map(ordinal))
        .toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "17th", "21st", "22nd", "23rd", "31st"]);
    });
  });

  describe("Remind me to invoice: when a notice goes out", () => {
    it("sends the heads-up 5 days ahead, once", () => {
      expect(noticeDue(schedule(), "2026-12-11")).toBeNull();
      expect(noticeDue(schedule(), "2026-12-12")).toEqual({ kind: "lead", dueDate: "2026-12-17" });
      expect(noticeDue(schedule({ last_lead_sent_on: "2026-12-12" }), "2026-12-13")).toBeNull();
      // A missed run still sends it before the day.
      expect(noticeDue(schedule(), "2026-12-16")).toEqual({ kind: "lead", dueDate: "2026-12-17" });
      // Last month's heads-up doesn't count for this month.
      expect(noticeDue(schedule({ last_lead_sent_on: "2026-11-12" }), "2026-12-12")).toEqual({ kind: "lead", dueDate: "2026-12-17" });
    });

    it("sends the on-the-day notice once, up to 2 days late if a run was missed", () => {
      const sentAhead = { last_lead_sent_on: "2026-12-12" };
      expect(noticeDue(schedule(sentAhead), "2026-12-17")).toEqual({ kind: "due", dueDate: "2026-12-17" });
      expect(noticeDue(schedule({ ...sentAhead, last_due_sent_on: "2026-12-17" }), "2026-12-17")).toBeNull();
      expect(noticeDue(schedule({ ...sentAhead, last_due_sent_on: "2026-12-17" }), "2026-12-18")).toBeNull();
      expect(noticeDue(schedule(sentAhead), "2026-12-19")).toEqual({ kind: "due", dueDate: "2026-12-17" });
      expect(noticeDue(schedule(sentAhead), "2026-12-20")).toBeNull();
    });

    it("reminds only on the day when no heads-up is wanted", () => {
      expect(noticeDue(schedule({ lead_days: 0 }), "2026-12-12")).toBeNull();
      expect(noticeDue(schedule({ lead_days: 0 }), "2026-12-17")).toEqual({ kind: "due", dueDate: "2026-12-17" });
    });

    it("stays quiet about a date from before the reminder existed", () => {
      // Set up on the 18th for "the 17th": that invoice has most likely just gone out.
      const fresh = schedule({ created_at: "2026-12-18T15:00:00Z" });
      expect(noticeDue(fresh, "2026-12-18")).toBeNull();
      expect(noticeDue(fresh, "2026-12-19")).toBeNull();
      expect(noticeDue(fresh, "2027-01-12")).toEqual({ kind: "lead", dueDate: "2027-01-17" });
    });

    it("stays quiet while paused", () => {
      expect(noticeDue(schedule({ active: false }), "2026-12-12")).toBeNull();
      expect(noticeDue(schedule({ active: false }), "2026-12-17")).toBeNull();
    });

    it("handles the last day of February", () => {
      const endOfMonth = schedule({ day_of_month: 31 });
      expect(noticeDue(endOfMonth, "2027-02-23")).toEqual({ kind: "lead", dueDate: "2027-02-28" });
      expect(noticeDue({ ...endOfMonth, last_lead_sent_on: "2027-02-23" }, "2027-02-28")).toEqual({ kind: "due", dueDate: "2027-02-28" });
    });
  });

  describe("Remind me to invoice: wording", () => {
    it("counts the days and opens the right reminder when tapped", () => {
      const s = schedule();
      const ahead = noticeMessage(s, { kind: "lead", dueDate: "2026-12-17" }, "2026-12-12");
      expect(ahead.title).toBe("Invoice Hartley Plumbing in 5 days");
      expect(ahead.body).toContain("Dec 17");
      expect(ahead.url).toBe(`/?invoiceFor=${s.id}`);
      expect(ahead.tag).toBe(`schedule-${s.id}`);

      expect(noticeMessage(s, { kind: "lead", dueDate: "2026-12-17" }, "2026-12-16").title).toBe("Invoice Hartley Plumbing in 1 day");
      expect(noticeMessage(s, { kind: "due", dueDate: "2026-12-17" }, "2026-12-17").title).toBe("Time to invoice Hartley Plumbing");
      expect(noticeMessage(s, { kind: "due", dueDate: "2026-12-17" }, "2026-12-19").body).toContain("It was due on Dec 17");
    });

    it("never uses an m-dash", () => {
      const s = schedule();
      const texts = [
        noticeMessage(s, { kind: "lead", dueDate: "2026-12-17" }, "2026-12-12"),
        noticeMessage(s, { kind: "due", dueDate: "2026-12-17" }, "2026-12-17"),
        noticeMessage(s, { kind: "due", dueDate: "2026-12-17" }, "2026-12-19"),
      ];
      for (const t of texts) expect(`${t.title} ${t.body}`).not.toMatch(/—/);
    });
  });

  describe("Remind me to invoice: input from the app", () => {
    it("cleans a new reminder and fills in the defaults", () => {
      expect(cleanScheduleInput({ client_name: "  Hartley   Plumbing\n", day_of_month: 17, timezone: "America/Halifax", user_id: "someone-else" }))
        .toEqual({ ok: true, value: { client_name: "Hartley Plumbing", day_of_month: 17, lead_days: 5, timezone: "America/Halifax" } });
      expect(cleanScheduleInput({ client_name: "A", day_of_month: 1, timezone: "Mars/Base" }).value.timezone).toBe("UTC");
    });

    it("refuses what the database would refuse", () => {
      const bad = [
        null,
        [],
        { client_name: "", day_of_month: 17 },
        { client_name: "   ", day_of_month: 17 },
        { client_name: "x".repeat(121), day_of_month: 17 },
        { client_name: "A", day_of_month: 0 },
        { client_name: "A", day_of_month: 32 },
        { client_name: "A", day_of_month: 1.5 },
        { client_name: "A", day_of_month: "17" },
        { client_name: "A", day_of_month: 17, lead_days: 15 },
        { client_name: "A", day_of_month: 17, lead_days: -1 },
        { client_name: "A", day_of_month: 17, active: "yes" },
      ];
      for (const input of bad) expect(cleanScheduleInput(input).ok).toBe(false);
    });

    it("lets an update change just one field", () => {
      expect(cleanScheduleInput({ active: false }, true)).toEqual({ ok: true, value: { active: false } });
      expect(cleanScheduleInput({ lead_days: 0 }, true)).toEqual({ ok: true, value: { lead_days: 0 } });
      expect(cleanScheduleInput({ user_id: "x", id: "y" }, true)).toEqual({ ok: true, value: {} });
    });
  });
});
