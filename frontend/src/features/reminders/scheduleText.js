/*
  scheduleText.js: how a "Remind me to invoice" schedule reads in the app.
  Kept apart from InvoiceSchedules.jsx so that file only exports a component
  (React fast refresh needs that).
*/

export function ordinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

export function describeSchedule(s) {
  const day = s.day_of_month >= 29 ? `${ordinal(s.day_of_month)} (or the month's last day)` : ordinal(s.day_of_month);
  const when = s.lead_days > 0
    ? `${s.lead_days} ${s.lead_days === 1 ? "day" : "days"} ahead and on the day`
    : "on the day";
  return `The ${day} of every month, ${when}`;
}
