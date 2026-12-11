/*
  pdfDetails.js: the business details from the profile that every invoice
  and quote PDF prints, in one place. Each place that builds a PDF (download,
  preview, share, email) spreads this into the receipt, so a new detail only
  has to be added here.

  Kept out of ReceiptPDF.js so this stays a tiny import: the PDF library is
  only loaded when a PDF is actually made.
*/
export function businessDetails(profile) {
  return {
    vendor_address: profile?.address || "",
    vendor_phone: profile?.phone || "",
    vendor_email: profile?.email || "",
    vendor_website: profile?.website || "",
    // GST/HST number and its label (migration 029). Empty prints nothing.
    vendor_tax_number: profile?.tax_number || "",
    vendor_tax_label: profile?.tax_label || "",
    // Print "Terms: Net 14" only once the person has chosen default terms.
    show_payment_terms: Number.isInteger(profile?.payment_terms_days),
  };
}
