import { useEffect, useState } from "react";

/*
  LegalModal shows the Terms of Service or Privacy Policy inside the app.

  There is only one copy of each document: the static pages in
  frontend/public (terms.html, privacy.html). This modal fetches that page
  and renders its body, so the in-app text can never drift from the public
  version. The pages are our own same-origin static files; scripts, styles,
  event-handler attributes and HTML comments (drafting notes) are stripped
  before rendering anyway.

  If the fetch fails (offline, blocked), the modal falls back to a link to
  the public page.
*/

const DOCS = {
  terms:   { title: "Terms of Service", path: "/terms.html",   url: "https://invoiceprepper.com/terms" },
  privacy: { title: "Privacy Policy",   path: "/privacy.html", url: "https://invoiceprepper.com/privacy" },
};

// Scoped styles for the fetched document body (it uses the static page's class names).
const DOC_STYLES = `
  .legal-doc .section { margin-bottom: 16px; padding-bottom: 16px; border-bottom: 1px solid var(--border-light); }
  .legal-doc .section:last-child { border-bottom: none; }
  .legal-doc h2 { font-size: 12px; font-weight: 600; color: var(--text); margin: 0 0 8px; }
  .legal-doc h3 { font-size: 11px; font-weight: 600; color: var(--text); margin: 10px 0 6px; }
  .legal-doc p, .legal-doc li { font-size: 11px; line-height: 1.7; color: var(--text-dim); margin: 0 0 6px; }
  .legal-doc ul { margin: 0 0 6px 16px; padding: 0; }
  .legal-doc a { color: var(--accent); }
`;

function extractLegalDoc(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.getElementById("legal-body");
  if (!body) return null;
  body.querySelectorAll("script, style, iframe, object, embed").forEach((el) => el.remove());
  // Drop HTML comments: internal drafting notes are not meant for display.
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.remove());
  body.querySelectorAll("*").forEach((el) => {
    [...el.attributes].forEach((attr) => {
      if (attr.name.toLowerCase().startsWith("on")) el.removeAttribute(attr.name);
    });
  });
  // Web links open in a new tab so the user does not leave the app.
  body.querySelectorAll("a[href^='http']").forEach((a) => {
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
  });
  const meta = doc.querySelector(".meta")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  return { meta, html: body.innerHTML };
}

export default function LegalModal({ type, onClose }) {
  const info = DOCS[type === "terms" ? "terms" : "privacy"];
  const [state, setState] = useState({ status: "loading", meta: "", html: "" });

  useEffect(() => {
    let cancelled = false;
    fetch(info.path, { headers: { Accept: "text/html" } })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        const parsed = extractLegalDoc(text);
        if (!parsed) throw new Error("Document body not found");
        if (!cancelled) setState({ status: "ready", ...parsed });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", meta: "", html: "" });
      });
    return () => { cancelled = true; };
  }, [info.path]);

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 520, maxHeight: "80vh", display: "flex", flexDirection: "column" }}>
        <div className="modal-header">
          <span className="modal-title">{info.title}</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">&#x2715;</button>
        </div>
        <div className="modal-body" style={{ overflowY: "auto", flex: 1 }}>
          <style>{DOC_STYLES}</style>
          {state.meta && (
            <p style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 12 }}>{state.meta}</p>
          )}
          {state.status === "loading" && (
            <p style={{ fontSize: 11, color: "var(--text-muted)" }}>Loading...</p>
          )}
          {state.status === "error" && (
            <p style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.7 }}>
              This document could not be loaded here. Read it at{" "}
              <a href={info.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)" }}>{info.url.replace("https://", "")}</a>.
            </p>
          )}
          {state.status === "ready" && (
            <div className="legal-doc" dangerouslySetInnerHTML={{ __html: state.html }} />
          )}
        </div>
        <div className="modal-footer">
          <a href={info.url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost" style={{ textDecoration: "none" }}>Open full page</a>
          <button className="btn btn-primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
