/*
  SocialProof.jsx: real customer quotes and usage counts on the landing page.

  Reads lib/socialProof.js, which holds only real quotes given with written
  permission. While it is empty this renders nothing, so the slot stays
  hidden. The static pages get the same entries from scripts/site/build-site.mjs.
*/

import { STATS, TESTIMONIALS, hasSocialProof } from "../lib/socialProof";

export default function SocialProof() {
  if (!hasSocialProof()) return null;
  return (
    <section className="lv2-proof" aria-labelledby="lv2-proof-title">
      <h2 id="lv2-proof-title" className="lv2-proof-title">What people say</h2>
      {STATS && (
        <p className="lv2-proof-stat">
          {STATS.invoicesCreated.toLocaleString("en-CA")} invoices made with InvoicePrepper (as of {STATS.asOf}).
        </p>
      )}
      {TESTIMONIALS.map((t) => (
        <blockquote key={`${t.name}-${t.quote.slice(0, 20)}`}>
          {t.quote}
          <cite>{t.name}{t.role ? `, ${t.role}` : ""}</cite>
        </blockquote>
      ))}
    </section>
  );
}
