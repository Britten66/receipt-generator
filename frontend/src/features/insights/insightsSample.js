/*
  insightsSample.js: the fixed sample numbers free users see in the Example
  preview. None of this comes from the user's data, and the view labels it
  "Example" everywhere it appears.

  The numbers agree with each other, so the preview reads like a real
  account: the year is the sum of the months, Q4 (Oct to Dec) is 24% up on
  Q3 (Jul to Sep), and the three invoices more than 30 days late add up to
  the $4,210.00 in the sentence. A test checks each of these.
*/

const MONTHS = [
  ["Jan", "January", 312000],
  ["Feb", "February", 286000],
  ["Mar", "March", 354000],
  ["Apr", "April", 401000],
  ["May", "May", 378000],
  ["Jun", "June", 445000],
  ["Jul", "July", 390000],
  ["Aug", "August", 462000],
  ["Sep", "September", 418000],
  ["Oct", "October", 586000],
  ["Nov", "November", 624000],
  ["Dec", "December", 364800],
];

export const SAMPLE_CURRENCY = "CAD";

export const SAMPLE_MONTHS = MONTHS.map(([short, label, incomeCents], i) => ({
  key: `sample-${i + 1}`,
  short,
  label,
  incomeCents,
}));

export const SAMPLE_OVERDUE = [
  { id: "sample-231", receiptNumber: "INV-000231", customerName: "Sample Client Co.", currency: "CAD", totalCents: 148000, dueBy: null, daysLate: 95 },
  { id: "sample-244", receiptNumber: "INV-000244", customerName: "Northshore Bakery", currency: "CAD", totalCents: 125000, dueBy: null, daysLate: 41 },
  { id: "sample-249", receiptNumber: "INV-000249", customerName: "Pine Ridge Rentals", currency: "CAD", totalCents: 148000, dueBy: null, daysLate: 33 },
  { id: "sample-262", receiptNumber: "INV-000262", customerName: "Sample Dental Clinic", currency: "CAD", totalCents: 85000, dueBy: null, daysLate: 12 },
];

export const SAMPLE_STATS = {
  thisMonthCents: 364800,
  outstanding: { cents: 689000, count: 6 },
  overdue: { cents: 506000, count: 4 },
  yearCents: 5020800,
};

export const SAMPLE_INSIGHTS = [
  { id: "late", label: "Overdue", text: "3 invoices are more than 30 days late, $4,210.00 in total." },
  { id: "top-client", label: "Clients", text: "Sample Dental Clinic is 38% of your income this year." },
  { id: "quarter", label: "Trend", text: "Income this quarter is up 24% on last quarter." },
  { id: "quiet", label: "Follow up", text: "You have not invoiced Sample Client Co. since August." },
];
