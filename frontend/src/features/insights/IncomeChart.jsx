/*
  IncomeChart.jsx: bar chart of income by month, with a table of the same
  numbers for screen readers.

  A small wrapper around Chart.js (MIT). Only the pieces this chart uses are
  registered, so the rest of Chart.js is left out of the bundle. The chart is
  created in an effect and destroyed when the data, the theme or the
  component goes away, so there is never a stale chart on the canvas.

  Props:
    months        monthlyIncome() entries, oldest first (with expenseCents
                  and profitCents from withExpenses() when showExpenses)
    currency      the currency every amount is in
    caption       what the table is, for screen readers ("Income by month, in CAD")
    showExpenses  add expense bars and a profit line
*/

import { useEffect, useRef, useState } from "react";
import {
  Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip,
  LineController, LineElement, PointElement, Legend,
} from "chart.js";
import { buildChartConfig, monthTitle, prefersReducedMotion, readChartTheme, signedMoney } from "./chartConfig";

// Bars for income and expenses, a line with points for profit, the tooltip
// and the legend. Nothing else from Chart.js is bundled.
Chart.register(
  BarController, BarElement, CategoryScale, LinearScale, Tooltip,
  LineController, LineElement, PointElement, Legend,
);

/*
  Bumps a number whenever the theme changes: dark mode sets data-theme on
  <html>, and a palette writes the colour tokens into its style attribute.
  The chart redraws with the new colours.
*/
function useThemeVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver(() => setVersion((v) => v + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    return () => observer.disconnect();
  }, []);
  return version;
}

export default function IncomeChart({ months, currency, caption, showExpenses = false }) {
  const canvasRef = useRef(null);
  const themeVersion = useThemeVersion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let chart = null;
    try {
      chart = new Chart(canvas, buildChartConfig({
        months,
        currency,
        theme: readChartTheme(),
        reducedMotion: prefersReducedMotion(),
        showExpenses,
      }));
    } catch {
      // No canvas support. The table below still carries every number.
      return undefined;
    }
    return () => chart.destroy();
  }, [months, currency, showExpenses, themeVersion]);

  const first = months[0]?.label ?? "";
  const last = months[months.length - 1]?.label ?? "";

  return (
    <div className="insights-chart">
      <div className="insights-chart-box">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Bar chart of ${showExpenses ? "income and expenses, with a profit line," : "income"} by month, ${first} to ${last}, in ${currency}. The same numbers are in the table that follows.`}
        />
      </div>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Income before tax</th>
            {showExpenses && <th scope="col">Expenses</th>}
            {showExpenses && <th scope="col">Profit</th>}
          </tr>
        </thead>
        <tbody>
          {months.map((m, i) => (
            <tr key={m.key}>
              <th scope="row">{monthTitle(months, i)}</th>
              <td>{signedMoney(m.incomeCents / 100, currency)}</td>
              {showExpenses && <td>{signedMoney(m.expenseCents / 100, currency)}</td>}
              {showExpenses && <td>{signedMoney(m.profitCents / 100, currency)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
