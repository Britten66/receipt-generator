/*
  make-sample-pdf.mjs: writes public/sample-invoice.pdf, the sample invoice
  the static pages link to. It is the same document as "See a sample" on the
  landing page (buildExampleDoc in src/features/invoices/ReceiptPDF.js),
  marked EXAMPLE, with made-up names only.

  The PDF code is browser code, so this starts Vite, opens it in headless
  Chromium (Playwright, already a dev dependency) and saves what it makes.

  Run after changing the PDF layout:  node scripts/site/make-sample-pdf.mjs
*/
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(root, "public", "sample-invoice.pdf");

const server = await createServer({ root, logLevel: "error", server: { port: 0 } });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  // A blank page from the dev server, so the module import resolves; the app
  // itself is not started.
  await page.goto(`${url}site-config.json`);
  const bytes = await page.evaluate(async () => {
    const { buildExampleDoc } = await import("/src/features/invoices/ReceiptPDF.js");
    const doc = await buildExampleDoc();
    // A fixed date and id, so running it again without a layout change gives the same file.
    doc.setCreationDate(new Date("2026-12-10T00:00:00Z"));
    doc.setFileId("1F9A3C5E7B2D4F6A8C0E1B3D5F7A9C2E");
    return Array.from(new Uint8Array(doc.output("arraybuffer")));
  });
  writeFileSync(out, Buffer.from(bytes));
  console.log(`Wrote ${out} (${bytes.length} bytes)`);
} finally {
  await browser.close();
  await server.close();
}
