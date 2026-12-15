/*
  ReceiptPDF.js: generates the PDF file for a receipt.

  Uses two libraries:
    jsPDF       : creates PDF documents in the browser (no server needed)
    autoTable   : jsPDF plugin that draws formatted tables

  Two exported functions:
    downloadReceiptPDF(receipt): generates and immediately downloads the PDF
    shareReceiptPDF(receipt)   : generates and opens the native share sheet (iOS/Android)
                                  falls back to download if sharing is not supported

  The receipt object should have these fields:
    receipt_number, vendor_name, customer_name, date, status,
    subtotal, tax, total, notes, line_items, logo_url (optional)

  Example receipt object for testing:
    {
      receipt_number: "REC-000001",
      vendor_name: "Acme Services",
      customer_name: "Bob Smith",
      date: "2025-03-01T00:00:00Z",
      status: "sent",
      subtotal: 100.00,
      tax: 15.00,
      total: 115.00,
      notes: "Payment due upon receipt.",
      line_items: [
        { description: "Web Design", quantity: 1, unit_price: 100.00, total: 100.00 }
      ],
      logo_url: null
    }
*/

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { prepareLogo } from "../../lib/logoPrep";

// The space a logo can take, in mm. It is scaled to fit inside, keeping its shape.
const LOGO_MAX_W = 50;
const LOGO_MAX_H = 14;
// Largest side of the logo inside the PDF: sharp in print, small in email.
const LOGO_PDF_SIDE = 900;

function blobToDataUrl(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

function imageSize(dataUrl) {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/*
  loadLogo(url): the logo, ready for the PDF, as
    { dataUrl, pxW, pxH, onDark }  or null if it will not load.

  The logo is prepared here too (lib/logoPrep.js: white background made
  see-through, empty space trimmed), so logos uploaded before that existed
  get the same treatment. onDark is true for a white or pale logo that needs
  the dark background to be seen.
*/
async function loadLogo(url) {
  let blob;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    blob = await res.blob();
  } catch {
    return null;
  }
  try {
    const logo = await prepareLogo(blob, LOGO_PDF_SIDE);
    return { dataUrl: logo.canvas.toDataURL("image/png"), pxW: logo.width, pxH: logo.height, onDark: logo.onDark };
  } catch {
    // It could not be prepared: use the file as it is, on the dark header as before.
    const dataUrl = await blobToDataUrl(blob);
    if (!dataUrl) return null;
    const size = await imageSize(dataUrl);
    return { dataUrl, pxW: size?.w || 25, pxH: size?.h || 14, onDark: true };
  }
}

// The area a logo covers, in mm². Sizing by area makes a wide wordmark and a
// square mark look equally big (how logo walls are sized); filling the whole
// box made one-line wordmarks loom over the business name.
const LOGO_AREA = 380;

// Size of the logo in mm: LOGO_AREA, kept inside maxW x maxH, never stretched.
function fitLogo(logo, maxW, maxH) {
  const aspect = logo.pxW / logo.pxH;
  const w = Math.sqrt(LOGO_AREA * aspect);
  const h = w / aspect;
  const s = Math.min(1, maxW / w, maxH / h);
  return { w: w * s, h: h * s };
}

/*
  buildDoc(receipt): builds and returns a jsPDF document object.

  This is a private function: it is not exported.
  downloadReceiptPDF and shareReceiptPDF both call this and then do
  different things with the result.

  The layout (in mm from top):
    0–18:  header with logo (or "INVOICE" text) and receipt number: a dark
           bar, or the white page with a thin dark strip when a top-corner
           logo is made for a white page
    18–32: vendor name (left) and client name (right)
    40:    date and status line
    45:    horizontal divider
    50+:   line items table (height depends on number of rows)
    after table: subtotal / tax / total block
    after totals: notes (if any)
    284:   footer text at page bottom
*/
/*
  Format a number as currency with thousand separators.
  CAD/USD use "$". Anything else falls back to the ISO code prefix
  ("INR 5,000.00", "EUR 5,000.00") rather than the proper symbol,
  because jsPDF's default Helvetica only ships with latin glyphs
  and would render ₹ or € as garbage. The web UI shows the proper
  symbols via currencySymbol() in constants.js. The PDF stays
  reliable everywhere instead of pretty in some browsers and broken
  on Windows/older Acrobat.
*/
function fmtMoney(n, currency) {
  const symbol = (currency && currency !== "CAD" && currency !== "USD") ? (currency + " ") : "$";
  const digits = currency === "JPY" ? 0 : 2; // yen has no minor unit
  return symbol + parseFloat(n || 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/*
  The label printed before the business's tax registration number (profile
  tax_number, migration 029). Canadian accounts get "GST/HST No.", the form
  the CRA and business clients look for; a VAT or other label from the
  profile is used as is, so a non-Canadian number isn't called GST/HST.
*/
function taxNumberLabel(receipt) {
  const label = String(receipt.vendor_tax_label || "").trim();
  if (label && !/^(tax|gst|hst|gst\/hst|pst|qst)$/i.test(label)) return `${label} No.`;
  return "GST/HST No.";
}

/*
  "Net 14" or "Due on receipt", from the invoice's own date and due date, so
  an old invoice still prints the terms it was made with even if the default
  in the profile has changed since. Printed only when the person has chosen
  default terms (show_payment_terms), so nobody's PDFs change until they do.
*/
function paymentTermsText(receipt) {
  if (!receipt.show_payment_terms || !receipt.date || !receipt.due_by) return null;
  const days = Math.round(
    (new Date(`${receipt.due_by}T00:00:00Z`) - new Date(`${receipt.date}T00:00:00Z`)) / 86400000
  );
  if (!Number.isFinite(days) || days < 0) return null;
  return days === 0 ? "Terms: Due on receipt" : `Terms: Net ${days}`;
}

// A big diagonal word across the middle of every page, in light grey.
function stampWatermark(doc, text) {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  for (let page = 1; page <= doc.getNumberOfPages(); page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(36);
    doc.setTextColor(210, 207, 202);
    doc.text(text, pageW / 2, pageH / 2, { angle: 30, align: "center", baseline: "middle" });
  }
}

function pdfFilename(receipt) {
  return `${receipt.document_type === "quote" ? "quote" : "invoice"}-${receipt.receipt_number}.pdf`;
}

async function buildDoc(receipt) {
  // Create an A4 page with millimetre units
  const doc = new jsPDF({ unit: "mm", format: "a4" });

  // m = left and right margin in mm
  const m = 20;
  const isQuote = receipt.document_type === "quote";

  // pageW = total page width (210mm for A4)
  const pageW = doc.internal.pageSize.getWidth();

  // Resolve the logo up-front: its colours decide the header below.
  // If a logo_url exists but no corner was chosen, default to top-left so it always shows.
  const corner = receipt.logo_url
    ? (receipt.logo_corner || "top-left")
    : null;
  const isTopCorner    = corner === "top-left"  || corner === "top-right";
  const isBottomCorner = corner === "bottom-left" || corner === "bottom-right";
  const logo = corner ? await loadLogo(receipt.logo_url) : null;

  // Most logos are made for a white page, and on the dark bar they look like
  // a pasted-on box or disappear. So with one of those in a top corner the
  // header is the page itself, with a thin dark strip and a rule under it.
  // A white or pale logo keeps the dark bar, where it shows up.
  const lightHeader = !!(logo && isTopCorner && !logo.onDark);
  doc.setFillColor(30, 28, 24); // dark charcoal colour (R, G, B)
  if (lightHeader) {
    doc.rect(0, 0, pageW, 1.5, "F");
    doc.setDrawColor(210, 208, 200);
    doc.setLineWidth(0.3);
    doc.line(m, 18, pageW - m, 18);
  } else {
    doc.rect(0, 0, pageW, 18, "F"); // x, y, width, height, "F" = filled rectangle
  }

  // ── Header: logo (top corners) or INVOICE text ──
  if (logo && isTopCorner) {
    // Scaled to fit its space without stretching, and centred in it
    const top  = lightHeader ? 3 : 2;
    const maxH = lightHeader ? 13 : LOGO_MAX_H;
    const { w, h } = fitLogo(logo, LOGO_MAX_W, maxH);
    const logoX = corner === "top-right" ? pageW - m - w : m;
    doc.addImage(logo.dataUrl, "PNG", logoX, top + (maxH - h) / 2, w, h);
  } else {
    // No top logo: show "INVOICE" text in the header
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(255, 255, 255);
    doc.text(isQuote ? "QUOTE" : "INVOICE", m, 11);
  }

  // Receipt number: swap to left side when logo occupies the top-right corner
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  if (lightHeader) doc.setTextColor(110, 106, 98);
  else doc.setTextColor(180, 175, 165);
  if (logo && corner === "top-right") {
    doc.text(`#${receipt.receipt_number}`, m, 11);
  } else {
    doc.text(`#${receipt.receipt_number}`, pageW - m, 11, { align: "right" });
  }

  // ── Vendor block (left): name + contact info ──
  const vendorNameY = 26;
  if (receipt.vendor_name) {
    doc.setFontSize(13);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(30, 28, 24);
    doc.text(receipt.vendor_name, m, vendorNameY);
  }

  const contactLines = [
    receipt.vendor_address,
    receipt.vendor_phone,
    receipt.vendor_email,
    receipt.vendor_website,
    receipt.vendor_tax_number ? `${taxNumberLabel(receipt)} ${receipt.vendor_tax_number}` : null,
  ].filter(Boolean);

  if (contactLines.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 96, 90);
    contactLines.forEach((line, i) => {
      doc.text(line, m, vendorNameY + 6 + i * 5);
    });
  }

  // ── Customer block (right): billed-to label + name ──
  if (receipt.customer_name) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 96, 90);
    doc.text(isQuote ? "PREPARED FOR" : "BILLED TO", pageW - m - 60, 23);
    doc.setFontSize(11);
    doc.setTextColor(30, 28, 24);
    doc.text(receipt.customer_name, pageW - m - 60, 30);
  }

  // Date and status line: positioned below vendor block
  const vendorBlockEndY = vendorNameY + 6 + contactLines.length * 5;
  const metaY = Math.max(vendorBlockEndY + 4, 40);
  doc.setFontSize(8);
  doc.setTextColor(100, 96, 90);

  // A quote's status (draft/sent) is internal bookkeeping, so it is not printed:
  // a client should never receive a document stamped "DRAFT".
  const metaParts = [];
  if (receipt.date) {
    // Parse as local midnight, not UTC midnight, so any timezone west of UTC does not drop a day.
    metaParts.push(`Date: ${new Date(receipt.date + "T00:00:00").toLocaleDateString("en-CA")}`);
    if (receipt.due_by) {
      metaParts.push(`${isQuote ? "Valid until" : "Due"}: ${new Date(receipt.due_by + "T00:00:00").toLocaleDateString("en-CA")}`);
    }
    const terms = isQuote ? null : paymentTermsText(receipt);
    if (terms) metaParts.push(terms);
  }
  // A sample from /try has no real status, so none is printed.
  if (!isQuote && !receipt.sample) metaParts.push(`Status: ${receipt.status.toUpperCase()}`);
  metaParts.forEach((text, i) => doc.text(text, m + i * 50, metaY));

  let dividerY = metaY + 6;
  if (receipt.billing_period) {
    doc.text(`Period: ${receipt.billing_period}`, m, metaY + 5);
    dividerY = metaY + 11;
  }
  if (isQuote) {
    doc.setFont("helvetica", "italic");
    doc.text("This is a quote, not a request for payment. An invoice will follow once it is accepted.", m, dividerY - 1);
    doc.setFont("helvetica", "normal");
    dividerY += 5;
  }

  // Horizontal divider line separating the header info from the table
  doc.setDrawColor(200, 196, 188);
  doc.setLineWidth(0.3);
  doc.line(m, dividerY, pageW - m, dividerY);

  // Build the rows for the line items table
  // Each row is an array: [description, qty, unit price, total]
  let tableRows;
  if (receipt.line_items && receipt.line_items.length > 0) {
    tableRows = receipt.line_items.map((item) => [
      item.description || "-",
      String(item.quantity),
      fmtMoney(item.unit_price, receipt.currency),
      fmtMoney(item.total, receipt.currency),
    ]);
  } else {
    // No line items: show a placeholder row so the table isn't empty
    tableRows = [["No line items", "", "", ""]];
  }

  // Draw the table using jspdf-autotable
  const unitHeader = receipt.unit_label || "Qty";
  const rateHeader = unitHeader === "Qty" ? "Unit Price" : "Rate";
  autoTable(doc, {
    startY: dividerY + 5,
    head: [["Description", unitHeader, rateHeader, "Total"]],
    body: tableRows,
    margin: { left: m, right: m },
    headStyles: {
      fillColor: [232, 230, 225],
      textColor: [100, 96, 90],
      fontSize: 7,
      fontStyle: "bold",
      halign: "left",
    },
    bodyStyles: {
      fontSize: 9,
      textColor: [50, 48, 44],
      cellPadding: { top: 3, bottom: 3, left: 2, right: 3 },
    },
    columnStyles: {
      0: { cellWidth: "auto", halign: "left" },  // description: takes remaining space
      1: { halign: "right", cellWidth: 16 },      // qty: small, just needs 1–999
      2: { halign: "right", cellWidth: 38 },      // unit price: fits $231,876.00
      3: { halign: "right", cellWidth: 38 },      // total: same width as unit price
    },
    // Right-align the header labels for numeric columns to match body alignment
    didParseCell(data) {
      if (data.section === "head" && data.column.index > 0) {
        data.cell.styles.halign = "right";
      }
    },
    theme: "plain",
    tableLineColor: [210, 208, 200],
    tableLineWidth: 0.2,
  });

  // Y position to start drawing the totals block: just below where the table ended
  const afterTableY = doc.lastAutoTable.finalY + 6;

  // Parse the totals from the receipt (they may come as strings from the database)
  const subtotal = parseFloat(receipt.subtotal || 0);
  const tax      = parseFloat(receipt.tax      || 0);
  const total    = parseFloat(receipt.total    || 0);

  // Column positions for the totals block (right-aligned)
  const labelCol = pageW - m - 40; // left edge of the label (e.g. "Subtotal")
  const valueCol = pageW - m;      // right edge of the value (e.g. "$100.00")

  // Draw a light line above the totals block
  doc.setDrawColor(200, 196, 188);
  doc.line(labelCol - 5, afterTableY, valueCol, afterTableY);

  // Build the list of total rows to draw
  // We only show Subtotal and Tax if they have values
  const totalRows = [];
  const unitLabel = receipt.unit_label || "Qty";
  if (unitLabel !== "Qty") {
    const totalUnits = (receipt.line_items || [])
      .reduce((s, i) => s + parseFloat(i.quantity || 0), 0);
    const display = totalUnits % 1 === 0 ? String(totalUnits) : totalUnits.toFixed(2);
    totalRows.push([`Total ${unitLabel}`, display]);
  }
  if (subtotal > 0) {
    totalRows.push(["Subtotal", fmtMoney(subtotal, receipt.currency)]);
  }
  if (tax > 0) {
    totalRows.push(["Tax", fmtMoney(tax, receipt.currency)]);
  }
  totalRows.push(["Total", fmtMoney(total, receipt.currency)]); // Total is always shown

  // Draw each row in the totals block
  totalRows.forEach(([label, value], rowIndex) => {
    const rowY = afterTableY + 8 + rowIndex * 8; // 8mm spacing between rows
    const isGrandTotal = label === "Total";

    // Draw a separator line above the Total row (only when there are rows above it)
    if (isGrandTotal && totalRows.length > 1) {
      doc.setDrawColor(150, 146, 138);
      doc.line(labelCol - 5, rowY - 4, valueCol, rowY - 4);
    }

    // Total row uses bold, larger text and dark colour
    // Other rows (Subtotal, Tax) use normal weight, smaller text and grey colour
    if (isGrandTotal) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(30, 28, 24); // dark
    } else {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(100, 96, 90); // grey
    }

    doc.text(label, labelCol, rowY);
    doc.text(value, valueCol, rowY, { align: "right" });
  });

  // Notes section: only rendered if the receipt has notes
  if (receipt.notes && receipt.notes.trim()) {
    let notesY = afterTableY + 8 + totalRows.length * 8 + 10;
    // Long notes on a full page would run off the bottom: start them on a new page.
    // Measure with the notes font, not whatever the totals block left set.
    // 8pt text is about 3.3mm per line. Leave room for a bottom-corner logo (starts at 266mm).
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const notesHeight = 6 + doc.splitTextToSize(receipt.notes, pageW - m * 2).length * 3.5;
    const pageBottom = isBottomCorner && logo ? 262 : 284;
    if (notesY + notesHeight > pageBottom) {
      doc.addPage();
      notesY = 20;
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(130, 126, 118);
    doc.text("Notes:", m, notesY);
    doc.setTextColor(80, 78, 74);
    // maxWidth wraps long notes to fit within the page margins
    doc.text(receipt.notes, m, notesY + 6, { maxWidth: pageW - m * 2 });
  }

  // ── Bottom-corner logo ──
  // Drawn just above the footer area so it never overlaps the main content.
  // A4 page is 297 mm tall. Footer text sits at y=284.
  // Logo space (14mm tall) starts at y=266 → ends at 280 → 4mm gap to footer.
  // A white or pale logo would vanish on the white page, so it gets a small
  // dark panel in the header's colour.
  if (logo && isBottomCorner) {
    const { w, h } = fitLogo(logo, LOGO_MAX_W, LOGO_MAX_H);
    const pad = logo.onDark ? 2 : 0;
    const logoX = corner === "bottom-right" ? pageW - m - w - pad : m + pad;
    const logoY = 266 + (LOGO_MAX_H - h) / 2;
    if (logo.onDark) {
      doc.setFillColor(30, 28, 24);
      doc.roundedRect(logoX - pad, logoY - pad, w + pad * 2, h + pad * 2, 1.5, 1.5, "F");
    }
    doc.addImage(logo.dataUrl, "PNG", logoX, logoY, w, h);
  }

  return doc;
}

/*
  buildPDFBase64(receipt): generates the PDF and returns it as a base64 string.
  Used when attaching the PDF to an outgoing email via Resend.
*/
export async function buildPDFBase64(receipt) {
  const doc = await buildDoc(receipt);
  // "datauristring" returns "data:application/pdf;base64,XXXX..."
  // We strip the prefix and return only the base64 payload.
  const dataUri = doc.output("datauristring");
  return dataUri.split(",")[1];
}

/*
  downloadReceiptPDF(receipt): generates the PDF and triggers a file download.
  The file is named "receipt-REC-000001.pdf" using the receipt number.
*/
export async function downloadReceiptPDF(receipt) {
  const doc = await buildDoc(receipt);
  doc.save(pdfFilename(receipt));
}

/*
  getPDFBlobUrl(receipt): builds the PDF and returns a blob: URL.
  Caller is responsible for revoking via URL.revokeObjectURL when done.
*/
export async function getPDFBlobUrl(receipt) {
  const doc = await buildDoc(receipt);
  return doc.output("bloburl");
}

/*
  getExamplePDFBlobUrl(): builds a sample invoice PDF with a diagonal EXAMPLE
  watermark for the landing page "Try Me" demo. No receipt data required.
  Caller is responsible for revoking via URL.revokeObjectURL when done.
*/
export async function getExamplePDFBlobUrl() {
  const doc = await buildExampleDoc();
  return doc.output("bloburl");
}

/*
  buildExampleDoc(): the sample invoice from the landing page as a jsPDF
  document. scripts/site/make-sample-pdf.mjs saves it as
  public/sample-invoice.pdf for the static pages.
*/
export async function buildExampleDoc() {
  const example = {
    receipt_number: "INV-001042",
    // Made-up names only: a real business on a sample could read as an endorsement.
    vendor_name: "Sample Design Studio",
    customer_name: "Sample Client Co.",
    date: "2026-03-14",
    status: "sent",
    subtotal: 1930.00,
    tax: 250.90,
    total: 2180.90,
    notes: "Payment due within 14 days. Thank you for your business.",
    currency: "CAD",
    line_items: [
      { description: "Brand Identity Package", quantity: 1, unit_price: 1200.00, total: 1200.00 },
      { description: "Social Media Asset Kit", quantity: 3, unit_price: 180.00, total: 540.00 },
      { description: "Revision Round", quantity: 2, unit_price: 95.00, total: 190.00 },
    ],
  };

  const doc = await buildDoc(example);
  stampWatermark(doc, "EXAMPLE");
  return doc;
}

/*
  downloadSamplePDF(receipt): the PDF from /try, made without an account.
  Marked SAMPLE across every page, with a line at the foot saying a free
  account removes the mark. Nothing is saved anywhere.
*/
export async function downloadSamplePDF(receipt) {
  const doc = await buildSampleDoc(receipt);
  doc.save("invoice-sample.pdf");
}

// The /try sample as a jsPDF document, before it is saved.
export async function buildSampleDoc(receipt) {
  const doc = await buildDoc({ ...receipt, sample: true, receipt_number: "SAMPLE" });
  stampWatermark(doc, "SAMPLE");
  const pageW = doc.internal.pageSize.getWidth();
  for (let page = 1; page <= doc.getNumberOfPages(); page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(130, 126, 118);
    doc.text("Made with InvoicePrepper. A free account at invoiceprepper.com removes the SAMPLE mark.", pageW / 2, 290, { align: "center" });
  }
  return doc;
}

/*
  previewReceiptPDF(receipt): opens the PDF in a new browser tab.
  Uses the browser's built-in PDF viewer: no download triggered.
  Only use on desktop; on mobile/PWA use getPDFBlobUrl + in-app overlay.
*/
export async function previewReceiptPDF(receipt) {
  const url = await getPDFBlobUrl(receipt);
  window.open(url, "_blank");
}

/*
  shareReceiptPDF(receipt): generates the PDF and opens the native share sheet.

  The Web Share API (navigator.share) is available on iOS Safari and Android Chrome.
  It opens the system share sheet so the user can share the PDF via Messages, email,
  AirDrop, etc.

  We first check navigator.canShare({ files: [file] }) to confirm the browser supports
  sharing files (not just text/URLs). If it doesn't support file sharing, we fall back
  to a regular download.
*/
export async function shareReceiptPDF(receipt) {
  const doc = await buildDoc(receipt);

  // Convert the PDF to a binary Blob, then wrap it in a File object
  // File is like Blob but with a name and MIME type: required for navigator.share
  const blob = doc.output("blob");
  const file = new File(
    [blob],
    pdfFilename(receipt),
    { type: "application/pdf" }
  );

  const shareLabel = receipt.document_type === "quote" ? "Quote" : "Receipt";
  const shareText = receipt.total
    ? `${shareLabel} from ${receipt.vendor_name} for ${fmtMoney(receipt.total, receipt.currency)}`
    : `${shareLabel} from ${receipt.vendor_name}`;

  const canShareFiles = navigator.canShare && navigator.canShare({ files: [file] });

  if (canShareFiles) {
    await navigator.share({
      files: [file],
      title: `Receipt ${receipt.receipt_number}`,
      text: shareText,
    });
  } else {
    downloadReceiptPDF(receipt);
  }
}
