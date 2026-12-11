/*
  What every invoice PDF prints from the profile (features/invoices/pdfDetails.js
  and ReceiptPDF.js): the GST/HST number and the payment terms (migration
  029), and the SAMPLE mark on PDFs made on /try without an account.

  The PDF is built for real with jsPDF; its text is read back from the file.
*/
import { describe, it, expect } from "vitest";
import { businessDetails } from "../../features/invoices/pdfDetails";
import { buildPDFBase64 } from "../../features/invoices/ReceiptPDF";

const RECEIPT = {
  receipt_number: "001042",
  vendor_name: "Sample Renovations",
  customer_name: "Sample Client Co.",
  date: "2026-12-10",
  due_by: "2026-12-24",
  status: "sent",
  document_type: "invoice",
  subtotal: 100,
  tax: 15,
  total: 115,
  currency: "CAD",
  line_items: [{ description: "Labour", quantity: 1, unit_price: 100, total: 100 }],
};

const pdfText = async (receipt) => atob(await buildPDFBase64(receipt));

describe("Invoices", () => {
describe("PDF: business details from the profile", () => {
  it("passes the contact details, the GST/HST number and whether terms are set", () => {
    expect(businessDetails({
      address: "12 Sample St", phone: "902-555-0100", email: "a@example.test", website: "https://example.test",
      tax_number: "123456789 RT0001", tax_label: "HST", payment_terms_days: 14,
    })).toEqual({
      vendor_address: "12 Sample St",
      vendor_phone: "902-555-0100",
      vendor_email: "a@example.test",
      vendor_website: "https://example.test",
      vendor_tax_number: "123456789 RT0001",
      vendor_tax_label: "HST",
      show_payment_terms: true,
    });
  });

  it("an empty profile prints nothing extra and no terms", () => {
    const d = businessDetails(null);
    expect(d.vendor_tax_number).toBe("");
    expect(d.show_payment_terms).toBe(false);
    expect(businessDetails({ payment_terms_days: 0 }).show_payment_terms).toBe(true);
  });

  it("prints the GST/HST number under the business details", async () => {
    const text = await pdfText({ ...RECEIPT, ...businessDetails({ tax_number: "123456789 RT0001", tax_label: "HST" }) });
    expect(text).toContain("GST/HST No. 123456789 RT0001");
  });

  it("uses a VAT label as written, so a non-Canadian number isn't called GST/HST", async () => {
    const text = await pdfText({ ...RECEIPT, ...businessDetails({ tax_number: "GB123456789", tax_label: "VAT" }) });
    expect(text).toContain("VAT No. GB123456789");
    expect(text).not.toContain("GST/HST No.");
  });

  it("prints the terms worked out from the invoice's own dates, once terms are chosen", async () => {
    expect(await pdfText({ ...RECEIPT, ...businessDetails({ payment_terms_days: 30 }) })).toContain("Terms: Net 14");
    expect(await pdfText({ ...RECEIPT, due_by: "2026-12-10", ...businessDetails({ payment_terms_days: 0 }) })).toContain("Terms: Due on receipt");
  });

  it("prints no terms for accounts that haven't chosen any, so their PDFs don't change", async () => {
    const text = await pdfText({ ...RECEIPT, ...businessDetails({}) });
    expect(text).not.toContain("Terms:");
    expect(text).not.toContain("GST/HST No.");
    expect(text).toContain("Status: SENT");
  });

  it("prints no terms on a quote", async () => {
    const text = await pdfText({ ...RECEIPT, document_type: "quote", ...businessDetails({ payment_terms_days: 14 }) });
    expect(text).not.toContain("Terms:");
  });
});

describe("PDF: the sample from /try", () => {
  it("is marked SAMPLE with a line saying a free account removes it, and has no status", async () => {
    const { buildSampleDoc } = await import("../../features/invoices/ReceiptPDF");
    const made = (await buildSampleDoc(RECEIPT)).output();
    expect(made).toContain("SAMPLE");
    expect(made).toContain("A free account at invoiceprepper.com removes the SAMPLE mark.");
    expect(made).not.toContain("Status:");
    expect(made).not.toContain("#001042");
  });
});
});
