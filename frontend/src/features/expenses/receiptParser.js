/*
  receiptParser.js: reads the text that on-device OCR found on a receipt
  and picks out what an expense needs:

    parseReceiptText(text) -> { vendor, date, subtotal, gstHst, otherTax, total }

  Amounts are dollars rounded to the cent (a number), dates are YYYY-MM-DD,
  and anything that could not be read with confidence is null. The result
  only fills in the form: the person checks and edits every field, and
  nothing is saved until they press Save.

  Pure functions only: no React, no network, no clock. Every rule is unit
  tested in __tests__/logic/receipt-parser.test.js with realistic Canadian
  receipts.

  Canadian receipts, in short:
    - GST is 5%. HST is 13% (ON), 14% (NS) or 15% (NB, NL, PE). French
      receipts say TPS (GST), TVH (HST), TVQ (QST) and TVP (PST).
    - PST (BC, SK), RST (MB) and QST (QC) are provincial and go in otherTax,
      because only GST/HST counts toward the GST/HST summary.
    - Amounts can be 1,234.56 or, in French, 1 234,56 and 12,34 $.
    - Dates are written many ways. 2026-11-03 and "Nov 3, 2026" are clear.
      03/11/2026 could be March 11 or November 3, so a numeric date is only
      used when it can only mean one day.

  OCR mistakes it allows for: 0 read as O (T0TAL, N0v), 5 for S (H5T), 1 for
  I (CANAD1AN), S for $, a space around the decimal point, and a label with
  its amount on the next line.
*/

// ─── Text helpers ─────────────────────────────────────────────────────────────

// Lower case, no accents, so "Sous-total", "TVQ" and "Décembre" are easy to
// match.
function plain(s) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// Fixes digits OCR put in the middle of a word: T0TAL, H5T, CANAD1AN. Only
// a digit with a letter on both sides is changed, so amounts are untouched.
// Keeps the case of the letter before it.
function fixLetters(s) {
  const map = { 0: "o", 5: "s", 1: "i" };
  return s.replace(/(\p{L})([051])(?=\p{L})/gu, (_, before, digit) => {
    const letter = map[digit];
    return before + (before === before.toUpperCase() ? letter.toUpperCase() : letter);
  });
}

const letterCount = (s) => (s.match(/\p{L}/gu) || []).length;

// ─── Amounts ──────────────────────────────────────────────────────────────────

/*
  Money always has two decimals here. That leaves out quantities, litres
  (42.318 L), unit prices with three decimals (1.429 $/L), percentages
  (13.00%, 9,975%) and registration numbers.

  English style: 1,234.56 or 1234.56. French style: 1 234,56 or 1234,56.
  The character before a number must not be a digit, letter, comma or
  point, so the end of "RT0001" or "8.5X11" is never read as money.
*/
const AMOUNT_RE = /(^|[^\p{L}\p{N}.,])(-)?\$?\s?(?:(\d{1,3}(?:,\d{3})+|\d+)\s?\.\s?(\d{2})|(\d{1,3}(?:[ \u00a0]\d{3})+|\d+),\s?(\d{2}))(?!\d)(?!\s?%)/gu;

/** Every amount on one line, left to right, in whole cents. */
export function findAmounts(line) {
  // OCR often reads "$" as "S": "S12.50" becomes "$12.50" first.
  const text = String(line ?? "").replace(/(^|[^\p{L}\p{N}])[Ss](?=\d{1,3}(?:[,.]\d))/gu, "$1$");
  const found = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const whole = m[3] !== undefined ? m[3].replace(/,/g, "") : m[5].replace(/[ \u00a0]/g, "");
    const fraction = m[4] !== undefined ? m[4] : m[6];
    const cents = Number(whole) * 100 + Number(fraction);
    if (!Number.isSafeInteger(cents)) continue;
    found.push(m[2] ? -cents : cents);
  }
  return found;
}

// A line that is only an amount, maybe with "$" or "CAD": the second half
// of a label whose amount OCR put on the next line.
function amountOnly(line) {
  const amounts = findAmounts(line);
  if (amounts.length !== 1) return null;
  const rest = plain(line).replace(/cad|\$/g, "");
  return letterCount(rest) === 0 ? amounts[0] : null;
}

// ─── Labels ───────────────────────────────────────────────────────────────────

const SUBTOTAL_RE = /\bsub[\s.\-/]*t[o0]ta[l1i|]|\bsubttl\b|\bs\/t[o0]ta[l1i|]|\bsous[\s-]*t[o0]ta[l1i|]|\btotal\s+(?:before|avant|pre)[\s-]*tax|\bbefore\s+tax|\bpre[\s-]?tax|\bavant\s+tax|\bmontant\s+avant\b/;
const GST_HST_RE = /\b(?:gst|hst|tps|tvh|g\.s\.t|h\.s\.t)\b/;
const OTHER_TAX_RE = /\b(?:pst|qst|tvq|tvp|rst|p\.s\.t|q\.s\.t)\b/;
const GENERIC_TAX_RE = /\btax(?:e|es)?\b/;
const TOTAL_RE = /\b(?:grand\s*)?t[o0]ta[l1i|]\b|\bamount\b|\bmontant\b|\bbalance\s+due\b|\ba\s+payer\b/;
// Lines that say "total" but are not what was paid.
const NOT_TOTAL_RE = /\b(?:sav(?:e|ed|ings?)|economi\w*|discounts?|rabais|remise|coupons?|points?|change|monnaie|tendered|cash\s*back|deposit|depot)\b/;
const INCLUDED_RE = /\b(?:incl\w*|with|avec|including)\b/;

/*
  What a line's label says. Order matters:
    - "Sub-total" contains "total", so subtotal is checked first.
    - A named tax wins over "total" ("Total HST" is tax), except a line that
      starts with total and says the tax is included ("Total, tax included").
    - A line naming both GST and PST ("GST/PST 12%") can't be split, so it
      is left for the person to type.
*/
function classify(label) {
  if (SUBTOTAL_RE.test(label)) return "subtotal";
  const isTotal = TOTAL_RE.test(label) && !NOT_TOTAL_RE.test(label);
  if (isTotal && /^\W*(?:grand\s*)?t[o0]tal\b/.test(label) && INCLUDED_RE.test(label)) return "total";
  const gst = GST_HST_RE.test(label);
  const other = OTHER_TAX_RE.test(label);
  if (gst && other) return null;
  if (gst) return "gstHst";
  if (other) return "otherTax";
  if (GENERIC_TAX_RE.test(label)) return isTotal && INCLUDED_RE.test(label) ? "total" : "tax";
  return isTotal ? "total" : null;
}

// Adds the different amounts in a list. The same tax printed twice (on the
// receipt and again on the card slip) is counted once.
function sumDistinct(list) {
  if (!list.length) return null;
  return [...new Set(list)].reduce((a, b) => a + b, 0);
}

/*
  A receipt that only says "Tax". The rate is worked out from the base
  (subtotal, or total minus tax):
    5, 13, 14 or 15%  all GST/HST.
    11 or 12%         GST plus PST charged together (SK, BC, MB). GST is
                      always 5%, so 5% of the base is GST and the rest is PST.
    anything else     left for the person to type.
*/
function splitGenericTax(taxCents, baseCents) {
  if (!(baseCents > 0) || !(taxCents > 0)) return null;
  const rate = (taxCents / baseCents) * 100;
  const near = (r) => Math.abs(rate - r) <= 0.3;
  if ([5, 13, 14, 15].some(near)) return { gstHst: taxCents, otherTax: null };
  if ([11, 12].some(near)) {
    const gst = Math.round(baseCents * 0.05);
    return { gstHst: gst, otherTax: taxCents - gst };
  }
  return null;
}

// ─── Dates ────────────────────────────────────────────────────────────────────

const MONTHS = {
  jan: 1, janv: 1, january: 1, janvier: 1,
  feb: 2, fev: 2, fevr: 2, february: 2, fevrier: 2,
  mar: 3, mars: 3, march: 3,
  apr: 4, avr: 4, april: 4, avril: 4,
  may: 5, mai: 5,
  jun: 6, june: 6, juin: 6,
  jul: 7, july: 7, juil: 7, juillet: 7,
  aug: 8, august: 8, aou: 8, aout: 8,
  sep: 9, sept: 9, september: 9, septembre: 9,
  oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11,
  dec: 12, december: 12, decembre: 12,
};

// A real calendar day between 2000 and 2099 as YYYY-MM-DD, or null.
function isoDay(year, month, day) {
  let y = Number(year);
  if (String(year).length === 2) {
    // Two-digit years only from 20 on, so an item code like "MAR 2 12" is
    // not read as 2012.
    if (y < 20) return null;
    y += 2000;
  }
  const m = Number(month);
  const d = Number(day);
  if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/*
  The purchase date, or null. Tried in this order, and the first real date
  wins:
    1. Year first: 2026-11-03, 2026/11/03, 2026.11.03.
    2. A month name: Nov 3, 2026 / November 3 2026 / 3 Nov 2026 /
       03-NOV-26 / 3 nov. 2026 / 1er décembre 2026.
    3. A numeric date with a four-digit year that can only mean one day:
       11/28/2026 (no month 28) or 28/11/2026. 03/11/2026 could be either,
       so it is skipped rather than guessed.
*/
export function parseReceiptDate(text) {
  const t = plain(fixLetters(String(text ?? "")));

  for (const m of t.matchAll(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) {
    const day = isoDay(m[1], m[2], m[3]);
    if (day) return day;
  }

  const monthFirst = /\b([a-z]{3,9})\.?[\s,.\-/]*(\d{1,2})(?:st|nd|rd|th)?[\s,.\-/]+(\d{4}|\d{2})\b/g;
  const dayFirst = /\b(\d{1,2})(?:er)?[\s.\-/]*([a-z]{3,9})\.?[\s,.\-/]*(\d{4}|\d{2})\b/g;
  const named = [];
  for (const m of t.matchAll(monthFirst)) {
    if (MONTHS[m[1]]) named.push({ at: m.index, day: isoDay(m[3], MONTHS[m[1]], m[2]) });
  }
  for (const m of t.matchAll(dayFirst)) {
    if (MONTHS[m[2]]) named.push({ at: m.index, day: isoDay(m[3], MONTHS[m[2]], m[1]) });
  }
  const firstNamed = named.filter((n) => n.day).sort((a, b) => a.at - b.at)[0];
  if (firstNamed) return firstNamed.day;

  for (const m of t.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\b/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let day = null;
    if (a === b) day = isoDay(m[3], a, b);
    else if (a > 12) day = isoDay(m[3], b, a);       // day/month/year
    else if (b > 12) day = isoDay(m[3], a, b);       // month/day/year
    if (day) return day;
  }
  return null;
}

// ─── Vendor ───────────────────────────────────────────────────────────────────

const PROVINCES = "ab|bc|mb|nb|nl|ns|nt|nu|on|pe|qc|sk|yt";
const NOT_VENDOR_RE = new RegExp([
  "\\b(?:receipt|recu|invoice|facture|tel|phone|telephone|fax|www|http|cashier|caissier|server|serveur|table|order|commande|transaction|trans|register|merci|thank|gst|hst|pst|qst|tps|tvq|tvh|date|time|heure)\\b",
  "@",
  "\\.(?:com|ca|net|org)\\b",
  "\\b[a-z]\\d[a-z]\\s?\\d[a-z]\\d\\b",            // postal code
  "\\(?\\d{3}\\)?[\\s.-]?\\d{3}[\\s.-]?\\d{4}",     // phone number
  `\\b(?:${PROVINCES})\\s*$`,                        // "Calgary AB": a city line
].join("|"));

/*
  The business name: the first line near the top that reads like a name.
  Address, phone, city, date and "receipt" lines are skipped. "Welcome to
  X" gives X, and a trailing store number ("Sample Cafe #4521") is dropped.
*/
export function parseVendor(lines) {
  for (const raw of lines.slice(0, 8)) {
    let line = raw.trim();
    const welcome = /^(?:welcome\s+to|bienvenue\s+(?:chez|a|au))\s+(.+)$/i.exec(plain(line));
    if (welcome) line = line.slice(line.length - welcome[1].length);
    const p = plain(line);
    // A street address ("1234 King St") or a store number ("#0123"). A name
    // that starts with a digit, like "24-7 Sample Market", is kept.
    if (/^\s*#|^\s*\d+[\s,]/.test(p)) continue;
    if (NOT_VENDOR_RE.test(p)) continue;
    if (findAmounts(line).length || parseReceiptDate(line)) continue;
    const letters = letterCount(line);
    const visible = line.replace(/\s/g, "").length;
    if (letters < 3 || letters / visible < 0.6) continue;

    const name = fixLetters(line)
      .replace(/^[^\p{L}\p{N}]+/u, "")
      .replace(/[^\p{L}\p{N}.!)'&]+$/u, "")
      .replace(/\s*(?:#|no\.?\s*|store\s*|magasin\s*)\d+$/i, "")
      .replace(/\s+/g, " ")
      .trim();
    if (letterCount(name) >= 3) return name.slice(0, 120);
  }
  return null;
}

// ─── The whole receipt ────────────────────────────────────────────────────────

const toDollars = (cents) => (cents === null ? null : cents / 100);

/*
  How the numbers are chosen:
    total     the largest amount on a total line. The card slip's total
              includes any tip, which is what was paid.
    subtotal  the last subtotal line.
    gstHst    GST, HST, TPS, TVH lines added up (repeats counted once).
    otherTax  PST, QST, RST, TVQ, TVP lines, the same way.
  A plain "Tax" line is only used when no named tax was found (see
  splitGenericTax). A missing subtotal is worked out as total minus taxes,
  and a missing total as subtotal plus taxes, only when the taxes are known.
*/
export function parseReceiptText(text) {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const found = { subtotal: [], gstHst: [], otherTax: [], tax: [], total: [] };
  lines.forEach((line, i) => {
    const amounts = findAmounts(line);
    let amount = amounts.length ? amounts[amounts.length - 1] : null;
    if (amount === null && i + 1 < lines.length) amount = amountOnly(lines[i + 1]);
    if (amount === null || amount < 0) return;
    const kind = classify(plain(fixLetters(line)));
    if (kind) found[kind].push(amount);
  });

  const total = found.total.length ? Math.max(...found.total) : null;
  let subtotal = found.subtotal.length ? found.subtotal[found.subtotal.length - 1] : null;
  let gstHst = sumDistinct(found.gstHst);
  let otherTax = sumDistinct(found.otherTax);

  if (gstHst === null && otherTax === null && found.tax.length) {
    const tax = sumDistinct(found.tax);
    const base = subtotal ?? (total !== null ? total - tax : null);
    const split = splitGenericTax(tax, base);
    if (split) ({ gstHst, otherTax } = split);
  }

  const taxesKnown = gstHst !== null || otherTax !== null;
  const taxCents = (gstHst ?? 0) + (otherTax ?? 0);
  if (subtotal === null && total !== null && taxesKnown && total - taxCents >= 0) {
    subtotal = total - taxCents;
  }
  const finalTotal = total ?? (subtotal !== null && taxesKnown ? subtotal + taxCents : null);

  return {
    vendor: parseVendor(lines),
    date: parseReceiptDate(text),
    subtotal: toDollars(subtotal),
    gstHst: toDollars(gstHst),
    otherTax: toDollars(otherTax),
    total: toDollars(finalTotal),
  };
}
