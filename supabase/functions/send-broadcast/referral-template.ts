import { escapeHtml } from "../_shared/email.ts";

// Referral launch email. Same copy as docs/referrals/email-template.html, kept
// here so the only way to send it is through sendCommercialEmail, which adds
// the consent check, the sender block with mailing address, the unsubscribe
// link and the List-Unsubscribe headers.

export const REFERRAL_SUBJECT = "Your invoicing tool just got a referral perk";

export function renderReferralEmail(referralCode: string): string {
  const code = escapeHtml(referralCode);
  const link = `https://invoiceprepper.com/?ref=${encodeURIComponent(referralCode)}`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>InvoicePrepper referral perk</title></head>
<body style="margin:0;padding:0;background:#f5f4f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1e1c18;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f4f0;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #d8d5cf;">
        <tr><td style="padding:32px 32px 8px;"><div style="font-size:11px;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;color:#6b6862;">InvoicePrepper</div></td></tr>
        <tr><td style="padding:8px 32px 16px;"><h1 style="font-size:22px;font-weight:600;line-height:1.3;color:#1e1c18;margin:0;">A perk for being one of the first.</h1></td></tr>
        <tr><td style="padding:0 32px 16px;font-size:14px;line-height:1.65;color:#45423d;">
          <p style="margin:0 0 14px;">You signed up early. That means a lot to me, so I built something to thank you for it.</p>
          <p style="margin:0 0 14px;"><strong style="color:#1e1c18;">Refer a friend. You both get 1 month of Pro free.</strong></p>
          <p style="margin:0 0 14px;">They get Pro the moment they sign up with your link. You get Pro the moment they create their first invoice. No credit card needed on either side.</p>
        </td></tr>
        <tr><td style="padding:0 32px 24px;">
          <div style="background:#f5f4f0;border:1px solid #d8d5cf;padding:18px;">
            <div style="font-size:10px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#6b6862;margin-bottom:8px;">Your referral code</div>
            <div style="font-family:ui-monospace,Menlo,monospace;font-size:18px;font-weight:700;letter-spacing:0.1em;color:#1e1c18;margin-bottom:14px;">${code}</div>
            <div style="font-size:10px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#6b6862;margin-bottom:8px;">Your share link</div>
            <div style="font-size:12px;color:#45423d;word-break:break-all;">${escapeHtml(link)}</div>
          </div>
        </td></tr>
        <tr><td align="center" style="padding:0 32px 32px;">
          <a href="${escapeHtml(link)}" style="display:inline-block;background:#1e1c18;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:14px 28px;letter-spacing:0.02em;">Open your share link</a>
        </td></tr>
        <tr><td style="padding:0 32px 24px;font-size:14px;line-height:1.65;color:#45423d;">
          <p style="margin:0 0 14px;">Three quick ways to share it without it feeling weird:</p>
          <ul style="margin:0 0 14px;padding-left:20px;">
            <li style="margin-bottom:8px;">Text a contractor, freelancer, or trades friend who still uses Word for invoices.</li>
            <li style="margin-bottom:8px;">Drop the link in any group chat where someone has complained about chasing payments.</li>
            <li style="margin-bottom:8px;">Reply to a Reddit or X post asking for invoice software recommendations.</li>
          </ul>
          <p style="margin:0 0 14px;">If anything is broken or confusing, reply to this email. It comes straight to me.</p>
          <p style="margin:0;">Thanks for being here.<br />Chris</p>
        </td></tr>
        <tr><td style="padding:16px 32px 24px;border-top:1px solid #d8d5cf;font-size:11px;color:#6b6862;line-height:1.5;">
          The referral perk applies to active accounts in good standing. Pro grants stack up to 90 days. One grant per friend referred.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
