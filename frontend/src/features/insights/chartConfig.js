/*
  chartConfig.js: the Chart.js setup for the Insights income chart.

  Kept apart from the component so it can be tested without a canvas.
  Colours are read from the app's CSS tokens when the chart is drawn, so the
  light theme, the dark theme and every custom palette (lib/themes.js writes
  the same tokens) all work without a colour list of their own.

  The look follows the app: square bars, 1px recessive grid lines, the mono
  font for numbers and labels at 12px, and no animation when the user has
  asked for reduced motion.
*/

import { currencySymbol, fmt } from "../../lib/constants";

// Fallbacks are the light theme's values, used only if a token is missing.
const TOKENS = {
  bar: ["--accent", "#855628"],
  text: ["--text", "#111110"],
  muted: ["--text-muted", "#555553"],
  grid: ["--border-light", "#c4c4c0"],
  axis: ["--border", "#a8a8a4"],
  surface: ["--surface", "#e8e8e5"],
  surface2: ["--surface-2", "#f0f0ed"],
  font: ["--mono", "ui-monospace, monospace"],
};

/** The current theme's chart colours and font, read from the CSS tokens. */
export function readChartTheme(root = typeof document !== "undefined" ? document.documentElement : null) {
  const style = root && typeof getComputedStyle === "function" ? getComputedStyle(root) : null;
  const theme = {};
  for (const [name, [token, fallback]] of Object.entries(TOKENS)) {
    theme[name] = style?.getPropertyValue(token).trim() || fallback;
  }
  return theme;
}

/** True when the user has asked the system for less motion. */
export function prefersReducedMotion() {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && !!window.matchMedia("(prefers-reduced-motion: reduce)")?.matches;
}

const oneDecimal = (n) => String(Number(n.toFixed(1)));

/*
  Short axis labels: "$0", "$750", "$1.5K", "$2M". The tooltip and the table
  give the exact amounts, so the axis only needs to show the scale.
*/
export function axisMoney(value, currency) {
  const symbol = currencySymbol(currency);
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${sign}${symbol}${oneDecimal(abs / 1_000_000)}M`;
  if (abs >= 1_000) return `${sign}${symbol}${oneDecimal(abs / 1_000)}K`;
  return `${sign}${symbol}${Math.round(abs)}`;
}

/** fmt() with the minus sign first: "-$300.00", where fmt alone gives "$-300.00". */
export function signedMoney(value, currency) {
  return value < 0 ? `-${fmt(-value, currency)}` : fmt(value, currency);
}

/*
  The full label for a month in the tooltip and table. The current month is
  still under way, so it says so.
*/
export function monthTitle(months, index) {
  const m = months[index];
  if (!m) return "";
  return index === months.length - 1 ? `${m.label} (so far)` : m.label;
}

const BAR = {
  type: "bar",
  borderWidth: 0,
  borderRadius: 0,
  barPercentage: 0.8,
  categoryPercentage: 0.9,
  maxBarThickness: 40,
  order: 2,
};

/*
  The Chart.js config for income by month, one y axis in one currency.
    months         monthlyIncome() entries, oldest first, with expenseCents
                   and profitCents when showExpenses is set (withExpenses())
    currency       the currency every amount is in
    theme          readChartTheme()
    reducedMotion  prefersReducedMotion()
    showExpenses   add expense bars beside income and a profit line on top
*/
export function buildChartConfig({ months, currency, theme, reducedMotion, showExpenses = false }) {
  const font = { family: theme.font, size: 12 };
  const datasets = [{
    ...BAR,
    label: "Income",
    data: months.map((m) => m.incomeCents / 100),
    backgroundColor: theme.bar,
    hoverBackgroundColor: theme.bar,
  }];
  if (showExpenses) {
    datasets.push({
      ...BAR,
      label: "Expenses",
      data: months.map((m) => m.expenseCents / 100),
      backgroundColor: theme.muted,
      hoverBackgroundColor: theme.muted,
    });
    datasets.push({
      type: "line",
      label: "Profit",
      data: months.map((m) => m.profitCents / 100),
      borderColor: theme.text,
      backgroundColor: theme.text,
      borderWidth: 2,
      tension: 0,
      fill: false,
      // 8px points with a 2px ring in the panel colour, so they stand
      // clear of the bars underneath.
      pointRadius: 4,
      pointHoverRadius: 5,
      pointBackgroundColor: theme.text,
      pointBorderColor: theme.surface2,
      pointBorderWidth: 2,
      order: 1,
    });
  }
  return {
    type: "bar",
    data: {
      labels: months.map((m) => m.short),
      datasets,
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 250 },
      // The whole month column answers the pointer, not only the bar, so
      // short bars and fingers on a phone still get the tooltip.
      interaction: { mode: "index", intersect: false },
      plugins: {
        // A legend only when there is more than one series to tell apart.
        legend: {
          display: showExpenses,
          position: "top",
          align: "start",
          labels: { color: theme.text, font, boxWidth: 12, boxHeight: 12, padding: 12 },
        },
        tooltip: {
          backgroundColor: theme.surface,
          borderColor: theme.axis,
          borderWidth: 1,
          cornerRadius: 0,
          titleColor: theme.text,
          bodyColor: theme.text,
          titleFont: { ...font, weight: "600" },
          bodyFont: font,
          padding: 8,
          caretSize: 5,
          displayColors: showExpenses,
          boxWidth: 12,
          boxHeight: 12,
          boxPadding: 4,
          callbacks: {
            title: (items) => monthTitle(months, items[0]?.dataIndex ?? -1),
            label: (item) => `${item.dataset.label} ${signedMoney(item.parsed.y, currency)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: theme.axis },
          ticks: { color: theme.muted, font, maxRotation: 0, autoSkip: true, autoSkipPadding: 6 },
        },
        y: {
          beginAtZero: true,
          grid: { color: theme.grid, drawTicks: false },
          border: { display: false },
          ticks: {
            color: theme.muted,
            font,
            padding: 6,
            maxTicksLimit: 5,
            callback: (value) => axisMoney(Number(value), currency),
          },
        },
      },
    },
  };
}
