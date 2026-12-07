/*
  taxSummaryExport.js: turns a summarizeTax() result into a CSV or PDF file.

  The CSV builder is a pure function (tested in tax-summary.test.js). The PDF
  uses jsPDF and jspdf-autotable, the same libraries as the invoice PDF.
*/

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { NET_NOTE, SCOPE_NOTE, TAX_SUMMARY_NOTE, centsToDecimal, netRows } from "./taxSummary";

// One label and set of totals per table row, shared by the CSV and the PDF
// so both always list the same rows in the same order.
function rowsFor(group) {
  return {
    rateRows: group.rates.map((r) => ({ label: r.label, totals: r })),
    allRatesRow: { label: "All rates", totals: group.totals },
    statusRows: [
      { label: "Paid", totals: group.paid },
      { label: "Unpaid", totals: group.unpaid },
    ],
  };
}

// "gst-hst-summary-2026-Q4" or "gst-hst-summary-2026".
function fileStem(period) {
  return `gst-hst-summary-${period.year}${period.quarter ? `-Q${period.quarter}` : ""}`;
}

// ─── CSV ──────────────────────────────────────────────────────────────────────

// Wrap a value in quotes and escape any internal quotes (RFC 4180), as in
// services/csvExport.js.
const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/*
  One header row, then one row per rate, an "All rates" row, and Paid and
  Unpaid rows for each currency. The period is a column rather than a title
  line so the file opens as a clean table in Excel or Google Sheets.
  Amounts are plain decimals ("1234.56") so spreadsheets read them as numbers.

  When the summary includes expenses (summary.gstHst), a second table
  follows after a blank line, with its own header: per currency, the tax
  charged on invoices, the GST/HST paid on expenses and the net. Its
  columns differ from the first table's, so it is not squeezed into them.
*/
export function buildTaxSummaryCsv(summary) {
  const lines = [["Period", "Currency", "Row", "Invoices", "Sales before tax", "Tax charged", "Total"]];
  for (const group of summary.currencies) {
    const { rateRows, allRatesRow, statusRows } = rowsFor(group);
    for (const { label, totals } of [...rateRows, allRatesRow, ...statusRows]) {
      lines.push([
        summary.period.label,
        group.currency,
        label,
        totals.count,
        centsToDecimal(totals.subtotalCents),
        centsToDecimal(totals.taxCents),
        centsToDecimal(totals.totalCents),
      ]);
    }
  }
  if (summary.gstHst?.length) {
    lines.push([]);
    lines.push(["Period", "Currency", "Row", "Count", "Amount"]);
    for (const row of summary.gstHst) {
      for (const { label, count, cents } of netRows(row)) {
        lines.push([summary.period.label, row.currency, label, count ?? "", centsToDecimal(cents)]);
      }
    }
  }
  // CRLF, like the invoice CSV export, because that is what Excel expects.
  return lines.map((cols) => cols.map(cell).join(",")).join("\r\n");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadTaxSummaryCsv(summary) {
  const blob = new Blob([buildTaxSummaryCsv(summary)], { type: "text/csv;charset=utf-8;" });
  downloadBlob(blob, `${fileStem(summary.period)}.csv`);
}

// ─── PDF ──────────────────────────────────────────────────────────────────────

// "1,234.56". The currency is named in each table's heading instead of a
// symbol, because jsPDF's built-in font cannot draw symbols like € or ₹.
const amount = (cents) =>
  (cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const AMOUNT_HEADINGS = ["Invoices", "Sales before tax", "Tax charged", "Total"];

const tableRow = ({ label, totals }) => [
  label, String(totals.count), amount(totals.subtotalCents), amount(totals.taxCents), amount(totals.totalCents),
];

// Same quiet look as the invoice PDF's line item table.
const TABLE_STYLE = {
  theme: "plain",
  headStyles: { fillColor: [232, 230, 225], textColor: [100, 96, 90], fontSize: 8, fontStyle: "bold" },
  bodyStyles: { fontSize: 9, textColor: [50, 48, 44] },
  footStyles: { fontSize: 9, textColor: [30, 28, 24], fontStyle: "bold" },
  columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } },
  tableLineColor: [210, 208, 200],
  tableLineWidth: 0.2,
  // Right-align the number column headings to sit over their numbers.
  didParseCell(data) {
    if (data.section !== "body" && data.column.index > 0) data.cell.styles.halign = "right";
  },
};

// Today as YYYY-MM-DD in local time, for the "Prepared" line.
function localDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function buildTaxSummaryPdf(summary, { businessName, preparedOn = new Date() } = {}) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const m = 20;
  const width = doc.internal.pageSize.getWidth() - m * 2;
  let y = 22;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(30, 28, 24);
  doc.text("GST/HST summary", m, y);
  y += 8;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const details = [
    businessName,
    `${summary.period.label}: ${summary.period.start} to ${summary.period.end}`,
    `Prepared ${localDate(preparedOn)}`,
  ].filter(Boolean);
  for (const line of details) {
    doc.text(line, m, y);
    y += 5.5;
  }

  doc.setFontSize(8.5);
  doc.setTextColor(100, 96, 90);
  for (const line of doc.splitTextToSize(`${TAX_SUMMARY_NOTE} ${SCOPE_NOTE}`, width)) {
    y += 4.5;
    doc.text(line, m, y);
  }
  y += 4;

  if (summary.currencies.length === 0) {
    doc.setFontSize(10);
    doc.setTextColor(50, 48, 44);
    doc.text("No sent or paid invoices in this period.", m, y + 6);
    y += 8;
  }

  for (const group of summary.currencies) {
    const { rateRows, allRatesRow, statusRows } = rowsFor(group);
    autoTable(doc, {
      ...TABLE_STYLE,
      startY: y + 4,
      margin: { left: m, right: m },
      head: [[`${group.currency}: by tax rate`, ...AMOUNT_HEADINGS]],
      body: rateRows.map(tableRow),
      foot: [tableRow(allRatesRow)],
    });
    autoTable(doc, {
      ...TABLE_STYLE,
      startY: doc.lastAutoTable.finalY + 3,
      margin: { left: m, right: m },
      head: [[`${group.currency}: paid and unpaid`, ...AMOUNT_HEADINGS]],
      body: statusRows.map(tableRow),
    });
    y = doc.lastAutoTable.finalY + 4;
  }

  // Tax charged, GST/HST paid on expenses, and the net, per currency.
  if (summary.gstHst?.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 96, 90);
    for (const line of doc.splitTextToSize(NET_NOTE, width)) {
      y += 4.5;
      doc.text(line, m, y);
    }
    for (const row of summary.gstHst) {
      const [collected, paid, net] = netRows(row).map(({ label, count, cents }) => [
        label, count === null ? "" : String(count), amount(cents),
      ]);
      autoTable(doc, {
        ...TABLE_STYLE,
        startY: y + 4,
        margin: { left: m, right: m },
        head: [[`${row.currency}: GST/HST collected and paid`, "Count", "Amount"]],
        body: [collected, paid],
        foot: [net],
      });
      y = doc.lastAutoTable.finalY + 2;
    }
  }
  return doc;
}

export function downloadTaxSummaryPdf(summary, options) {
  buildTaxSummaryPdf(summary, options).save(`${fileStem(summary.period)}.pdf`);
}
