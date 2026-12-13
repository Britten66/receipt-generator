/*
  lib/planFeatures.js is the one list of what each plan includes. The app's
  plan picker, the landing page, /pricing and the static pages all read it,
  so it has to match what the app actually gates.
*/
import { describe, it, expect } from "vitest";
import {
  COMMUNITY_MONTH, COMMUNITY_YEAR, FREE_FEATURES, PLAN_SENTENCES, PRO_FEATURES, PRO_MONTH, PRO_YEAR,
} from "../../lib/planFeatures";
import { COMMUNITY_PRICES_CENTS, FREE_INVOICE_LIMIT, PLAN_PRICES_CENTS, formatCad } from "../../lib/constants";

describe("Billing", () => {
describe("Plan features: one list for every page", () => {
  it("free is the monthly limit, PDF without a watermark, status tracking and CSV export", () => {
    expect(FREE_FEATURES[0]).toBe(`${FREE_INVOICE_LIMIT} invoices or quotes a month`);
    expect(FREE_FEATURES.join(" ")).toMatch(/no watermark/);
    expect(FREE_FEATURES.join(" ")).toMatch(/CSV/);
  });

  it("CSV export is free, so Pro never claims it", () => {
    expect(PRO_FEATURES.join(" ")).not.toMatch(/CSV|export/i);
    expect(PLAN_SENTENCES.proAdds).not.toMatch(/CSV|export/i);
  });

  it("AI fill-in is a closed test, in no plan", () => {
    for (const text of [...FREE_FEATURES, ...PRO_FEATURES, PLAN_SENTENCES.free, PLAN_SENTENCES.proAdds, PLAN_SENTENCES.proPrice]) {
      expect(text).not.toMatch(/\b(AI|voice|speak)/i);
    }
    expect(PLAN_SENTENCES.ai).toMatch(/closed test/);
    expect(PLAN_SENTENCES.ai).toMatch(/not part of Pro/);
  });

  it("Pro covers reminders, late payers, expenses, the GST/HST summary, email and the logo", () => {
    const all = PRO_FEATURES.join(" ");
    for (const word of [/Unlimited/, /logo/, /Email/, /reminders/, /pay late/, /receipt/, /GST\/HST/]) expect(all).toMatch(word);
    expect(PLAN_SENTENCES.proAdds).toMatch(/Insights/);
  });

  it("Pro lines say what you get, and fit one line on a phone", () => {
    for (const line of PRO_FEATURES) expect(line.length).toBeLessThanOrEqual(30);
    expect(PRO_FEATURES.join(" ")).not.toMatch(/chas/i);
  });

  it("sentences use the prices in constants.js", () => {
    expect(PRO_MONTH).toBe(formatCad(PLAN_PRICES_CENTS.pro.month));
    expect(PRO_YEAR).toBe(formatCad(PLAN_PRICES_CENTS.pro.year));
    expect(COMMUNITY_MONTH).toBe(formatCad(COMMUNITY_PRICES_CENTS.pro.month));
    expect(COMMUNITY_YEAR).toBe(formatCad(COMMUNITY_PRICES_CENTS.pro.year));
    expect(PLAN_SENTENCES.proPrice).toContain(`${PRO_MONTH} a month or ${PRO_YEAR} a year`);
    expect(PLAN_SENTENCES.community).toContain(`${COMMUNITY_MONTH} a month or ${COMMUNITY_YEAR} a year`);
  });

  it("no m-dashes or spaced hyphens in any plan copy", () => {
    for (const text of [...FREE_FEATURES, ...PRO_FEATURES, ...Object.values(PLAN_SENTENCES)]) {
      expect(text).not.toMatch(/\u2014|\u2013| - /);
    }
  });
});
});
