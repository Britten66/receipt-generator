/*
  ProfileModal.jsx: the modal where the user edits their business profile.

  Props:
    profile    : the current profile object loaded from the database (or {} if none yet)
    userEmail  : the user's login email address, used in the Security section
    onSave(result): called after the profile is saved, passing back the updated profile
    onClose()     : called when the user clicks Cancel or clicks outside the modal

  The profile stores:
    business_name, bio, website, payment_url, address, email, phone, logo_url,
    tax_rate, tax_label

  The logo is uploaded to Supabase Storage under the "logos" bucket.
  After uploading, we store the public URL in form.logo_url, which gets saved to the database.
*/

import { useState, useRef, useEffect } from "react";
import { saveProfile } from "../../api/profile";
import { fetchReferralInfo, trackReferralCopied, trackReferralGrantSeen } from "../../api/referrals";
import { uploadLogo } from "../../api/uploadLogo";
import { deleteAccount } from "../../api/account";
import { supabase } from "../../lib/supabase";
import LegalModal from "./LegalModal";
import { useDialog } from "../../lib/useDialog";
import { useLogoOnDark, logoPreviewStyle } from "../../lib/useLogoOnDark";
import { openCookieSettings } from "../consent/consentStore";
import { ProLockedButton } from "../billing/ProLock";
import { hasProAccess } from "../billing/proAccess";
import InvoiceSchedules from "../reminders/InvoiceSchedules";

// Payment terms presets for the profile. "" is no default (how every account
// starts, so nobody's invoices change until they choose). Values are days.
const PAYMENT_TERMS = [
  { value: "", label: "No default" },
  { value: "0", label: "Due on receipt" },
  { value: "7", label: "Net 7" },
  { value: "14", label: "Net 14" },
  { value: "15", label: "Net 15" },
  { value: "30", label: "Net 30" },
  { value: "45", label: "Net 45" },
  { value: "60", label: "Net 60" },
];

// Shown under the automatic reminders switch. Must match the schedule in
// supabase/functions/_shared/reminders.ts (3 days, weekly, 3 reminders).
const AUTO_REMINDER_SCHEDULE =
  "Sent 3 days after the due date, then once a week, up to 3 reminders. Only for invoices you emailed from InvoicePrepper, and they stop when you mark the invoice paid.";

export default function ProfileModal({ profile, userEmail, onSave, onClose, onUpgradeClick, onExport, clientNames = [] }) {
  const { dialogProps, titleId } = useDialog(onClose);

  /*
    form: the editable fields.

    We use profile?.field ?? "" to safely read from the profile object.
    If profile is null or doesn't have the field, we fall back to an empty string.

    Written out as explicit checks here so you can see exactly where each value comes from.
  */
  function getInitialForm() {
    // Start with an empty object, then fill in each field from the profile if it exists
    const initial = {
      business_name: "",
      bio: "",
      website: "",
      payment_url: "",
      address: "",
      email: "",
      phone: "",
      logo_url: "",
      avatar_url: "",
      tax_rate:  "",
      tax_label: "",
      tax_number: "",
      // "" = no default terms; otherwise days as a string, for the select.
      payment_terms_days: "",
    };

    if (profile) {
      if (profile.business_name) { initial.business_name = profile.business_name; }
      if (profile.bio)           { initial.bio           = profile.bio; }
      if (profile.website)       { initial.website       = profile.website; }
      if (profile.payment_url)   { initial.payment_url   = profile.payment_url; }
      if (profile.address)       { initial.address       = profile.address; }
      if (profile.email)         { initial.email         = profile.email; }
      if (profile.phone)         { initial.phone         = profile.phone; }
      if (profile.logo_url)      { initial.logo_url      = profile.logo_url; }
      if (profile.avatar_url)    { initial.avatar_url    = profile.avatar_url; }
      // tax_rate is a number so check !== undefined rather than truthiness (0 would be falsy)
      if (profile.tax_rate  !== undefined && profile.tax_rate  !== null) { initial.tax_rate  = (profile.tax_rate * 100).toString(); }
      if (profile.tax_label !== undefined && profile.tax_label !== null) { initial.tax_label = profile.tax_label; }
      if (profile.tax_number) { initial.tax_number = profile.tax_number; }
      // 0 is a real choice (due on receipt), so check for a number, not truthiness.
      if (Number.isInteger(profile.payment_terms_days)) { initial.payment_terms_days = String(profile.payment_terms_days); }
    }

    return initial;
  }

  const [form, setForm] = useState(getInitialForm());

  // voiceReadback: persisted in localStorage. Off unless turned on here (it
  // reads the client's name aloud). Toggled instantly (no Save needed).
  const [voiceReadback, setVoiceReadback] = useState(
    () => localStorage.getItem("voice_readback") === "1"
  );

  function toggleVoiceReadback() {
    const next = !voiceReadback;
    setVoiceReadback(next);
    localStorage.setItem("voice_readback", next ? "1" : "0");
  }

  // saving: true while the API call is in progress (disables the Save button)
  const [saving, setSaving] = useState(false);

  // resetSent: true after the user clicks "Reset Password" (shows a confirmation message)
  const [resetSent, setResetSent] = useState(false);

  // resetLoading: true while the password reset email is being sent (disables the button)
  const [resetLoading, setResetLoading] = useState(false);

  // deleting: true while the delete-account request is in flight
  const [deleting, setDeleting] = useState(false);

  // legal: either "terms" or "privacy" when a legal modal is open, or null when closed
  const [legal, setLegal] = useState(null);

  // autoRemindersError: true when saving the automatic reminders switch failed
  const [autoRemindersError, setAutoRemindersError] = useState(false);

  /*
    handleAutoRemindersChange(): saves the automatic reminders switch straight
    away, like "Email me a copy". If the server doesn't keep the change, the
    switch flips back and says so, so it never shows a setting that isn't saved.
  */
  async function handleAutoRemindersChange(event) {
    const next = event.target.checked;
    setAutoRemindersError(false);
    onSave({ ...profile, auto_reminders_enabled: next });
    let saved = false;
    try {
      const result = await saveProfile({ auto_reminders_enabled: next });
      saved = !!result && !result.error;
    } catch {
      saved = false;
    }
    if (!saved) {
      onSave({ ...profile, auto_reminders_enabled: !next });
      setAutoRemindersError(true);
    }
  }

const [logoUploading,   setLogoUploading]   = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const logoInputRef   = useRef(null);
  const avatarInputRef = useRef(null);

  /*
    setField(fieldName, value): update one field in the form state.

    Arguments:
      fieldName: the name of the field to change (e.g. "business_name", "phone")
      value    : the new value typed by the user

    The spread ...currentForm copies all the existing fields,
    then [fieldName]: value overwrites just the one that changed.

    Example: setField("phone", "(902) 555-0100")
      → form becomes { ...currentForm, phone: "(902) 555-0100" }
  */
  function setField(fieldName, value) {
    setForm((currentForm) => ({ ...currentForm, [fieldName]: value }));
  }

  async function handleLogoUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    setLogoUploading(true);
    const freshUrl = await uploadLogo({ file, userEmail, type: "logo" });
    if (freshUrl) {
      setField("logo_url", freshUrl);
      const updated = { ...form, logo_url: freshUrl };
      await saveProfile(updated);
      onSave(updated);
    }
    setLogoUploading(false);
    event.target.value = "";
  }

  async function handleAvatarUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    setAvatarUploading(true);
    const freshUrl = await uploadLogo({ file, userEmail, type: "avatar" });
    if (freshUrl) {
      setField("avatar_url", freshUrl);
      const updated = { ...form, avatar_url: freshUrl };
      await saveProfile(updated);
      onSave(updated);
    }
    setAvatarUploading(false);
    event.target.value = "";
  }

  /*
    handleSave(): called when the user clicks "Save Profile".

    tax_rate is stored in the form as a percentage string e.g. "15" for 15%.
    We convert it back to a decimal (0.15) before saving to the database.
    If the user left it blank we save null so ReceiptForm falls back to its default.
  */
  async function handleSave() {
    if (form.payment_url && !form.payment_url.startsWith("https://")) {
      alert("Payment link must start with https://");
      return;
    }
    setSaving(true);
    const dataToSave = {
      ...form,
      tax_rate: form.tax_rate !== "" ? parseFloat(form.tax_rate) / 100 : null,
      payment_terms_days: form.payment_terms_days !== "" ? Number(form.payment_terms_days) : null,
    };
    const result = await saveProfile(dataToSave);
    setSaving(false);
    onSave(result);
    onClose();
  }

  /*
    handleResetPassword(): sends a password reset email to the user's email address.
    Uses Supabase Auth's built-in reset flow.
    After the email is sent, we set resetSent = true to show a confirmation message.
  */
  async function handleResetPassword() {
    // Don't try to send a reset if we don't have an email to send it to
    if (!userEmail) return;

    setResetLoading(true);
    await supabase.auth.resetPasswordForEmail(userEmail, {
      // After clicking the link, the user is sent back to our site
      redirectTo: window.location.origin,
    });
    setResetLoading(false);
    setResetSent(true);
  }

  /*
    handleBackdropClick(event): closes the modal when the user clicks outside it.

    event.target     : the element that was actually clicked
    event.currentTarget: the element the handler is attached to (the backdrop)

    If the user clicked on the backdrop itself (not the modal box inside it),
    both target and currentTarget are the same element: that means "clicked outside".
  */
  function handleBackdropClick(event) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  /*
    handleDeleteAccount(): permanently deletes all user data and the account.
    Requires the user to type "DELETE" to confirm. Irreversible.
    After deletion the auth session is cleared and the user lands on the sign-in screen.
  */
  async function handleDeleteAccount() {
    const input = window.prompt(
      'This will permanently delete your account and all invoices.\n\nType DELETE to confirm:'
    );
    if (input !== "DELETE") return;
    setDeleting(true);
    try {
      await deleteAccount();
      // Session is now invalid: sign out locally so the app resets cleanly
      await supabase.auth.signOut();
    } catch (err) {
      alert(err.message || "Could not delete account. Please try again.");
      setDeleting(false);
    }
  }

  /*
    Determine the label for the logo button.

    Three possible states:
      1. "Uploading..." : currently in the middle of an upload
      2. "Change Logo"  : upload is done and there's already a logo
      3. "Upload Logo"  : no logo has been set yet
  */
  const logoButtonLabel   = logoUploading   ? "Uploading..." : form.logo_url   ? "Change Logo"   : "Upload Logo";
  // The preview shows the logo on the background the PDF gives it.
  const logoOnDark = useLogoOnDark(form.logo_url);
  const avatarButtonLabel = avatarUploading ? "Uploading..." : form.avatar_url ? "Change Avatar" : "Upload Avatar";

  /*
    Determine the label for the Save button.

    "Saving..." while the API call is in progress.
    "Save Profile" when ready to be clicked.
  */
  let saveButtonLabel;
  if (saving) {
    saveButtonLabel = "Saving...";
  } else {
    saveButtonLabel = "Save Profile";
  }

  /*
    Determine what to show in the Reset Password area.

    If the reset email has already been sent, show a confirmation message.
    Otherwise, show the Reset Password button.
  */
  let resetPasswordElement;
  if (resetSent) {
    resetPasswordElement = (
      <span style={{ fontSize: 12, color: "var(--paid)", letterSpacing: "0.05em" }}>
        Reset link sent ✓
      </span>
    );
  } else {
    resetPasswordElement = (
      <button
        className="btn btn-ghost"
        style={{ fontSize: 12, padding: "6px 12px", flexShrink: 0 }}
        onClick={handleResetPassword}
        disabled={resetLoading}
      >
        {resetLoading ? "..." : "Reset Password"}
      </button>
    );
  }

  return (
    <div className="modal-backdrop" onClick={handleBackdropClick}>
      <div className="modal" {...dialogProps} style={{ maxWidth: 440 }}>

        {/* Modal title bar */}
        <div className="modal-header">
          <span className="modal-title" id={titleId}>Profile</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body">

          {/* ---- Business section ---- */}
          <div className="profile-section-label">Business</div>

          <div className="field-group">
            <label className="field-label" htmlFor="profile-business-name">Business Name</label>
            <input
              id="profile-business-name"
              className="field"
              placeholder="Acme Co."
              value={form.business_name}
              onChange={(e) => setField("business_name", e.target.value)}
            />
          </div>

          {/* Avatar upload: profile picture shown in the app topbar */}
          <div className="field-group">
            <span className="field-label" id="profile-avatar-label">Avatar</span>
            <div role="group" aria-labelledby="profile-avatar-label" style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {form.avatar_url
                ? <img src={form.avatar_url} alt="Avatar" style={{ width: 36, height: 36, objectFit: "cover", borderRadius: "50%", border: "1px solid var(--border)" }} />
                : <div style={{ width: 36, height: 36, borderRadius: "50%", background: "var(--surface-2)", border: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, color: "var(--text-muted)" }}>{(userEmail?.[0] ?? "?").toUpperCase()}</div>
              }
              <button type="button" className="btn btn-ghost" style={{ fontSize: 12, padding: "6px 12px" }} onClick={() => avatarInputRef.current.click()} disabled={avatarUploading}>
                {avatarButtonLabel}
              </button>
              {form.avatar_url && (
                <button type="button" className="btn-icon" style={{ fontSize: 12 }} onClick={async () => { setField("avatar_url", null); await saveProfile({ ...form, avatar_url: null }); onSave({ ...form, avatar_url: null }); }} aria-label="Remove avatar">✕</button>
              )}
              <input ref={avatarInputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleAvatarUpload} />
            </div>
          </div>

          {/* Logo upload: Pro only */}
          <div className="field-group">
            <span className="field-label" id="profile-logo-label">Business Logo (appears on PDF)</span>
            {(profile?.tier === "pro" || profile?.tier === "voice") ? (
              <>
                <div role="group" aria-labelledby="profile-logo-label" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {form.logo_url && (
                    <img src={form.logo_url} alt="Logo" style={{ height: 36, maxWidth: 80, objectFit: "contain", border: "1px solid var(--border)", ...logoPreviewStyle(logoOnDark) }} />
                  )}
                  <button type="button" className="btn btn-ghost" style={{ fontSize: 12, padding: "6px 12px" }} onClick={() => logoInputRef.current.click()} disabled={logoUploading}>
                    {logoButtonLabel}
                  </button>
                  {form.logo_url && (
                    <button type="button" className="btn-icon" style={{ fontSize: 12 }} onClick={async () => { setField("logo_url", null); await saveProfile({ ...form, logo_url: null }); onSave({ ...form, logo_url: null }); }} aria-label="Remove logo">✕</button>
                  )}
                  <input ref={logoInputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleLogoUpload} />
                </div>
                <span style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4, display: "block" }}>
                  PNG with transparent background recommended
                </span>
              </>
            ) : (
              // Free users see the upload control in place, locked (billing/ProLock.jsx).
              <>
                <div role="group" aria-labelledby="profile-logo-label" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <ProLockedButton source="logo_gate_profile" onUpgrade={onUpgradeClick} style={{ fontSize: 12, padding: "6px 12px" }}>
                    Upload Logo
                  </ProLockedButton>
                </div>
                <span style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4, display: "block" }}>
                  Pro puts your logo on every invoice and PDF.
                </span>
              </>
            )}
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="profile-bio">Bio / Tagline</label>
            <input id="profile-bio" className="field" placeholder="Owner · Your City" value={form.bio} onChange={(e) => setField("bio", e.target.value)} />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="profile-website">Website</label>
            <input id="profile-website" className="field" placeholder="https://yoursite.com" value={form.website} onChange={(e) => setField("website", e.target.value)} />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="profile-payment-url">Payment Link</label>
            <input id="profile-payment-url" className="field" placeholder="https://buy.stripe.com/... or paypal.me/..." value={form.payment_url} onChange={(e) => setField("payment_url", e.target.value)} />
            <span style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4, display: "block" }}>
              Paste your Stripe Payment Link or PayPal.me: a QR code will appear on unpaid invoices
            </span>
          </div>

          {/* ---- Tax section ---- */}
          <div className="profile-section-label" style={{ marginTop: 16 }}>Tax</div>

          <div className="field-row">
            <div className="field-group">
              <label className="field-label" htmlFor="profile-tax-label">Tax Label</label>
              <input
                id="profile-tax-label"
                className="field"
                placeholder="GST, VAT, HST, Sales Tax..."
                value={form.tax_label}
                onChange={(e) => setField("tax_label", e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="profile-tax-rate">Rate (%)</label>
              <input
                id="profile-tax-rate"
                className="field"
                type="number"
                inputMode="decimal"
                step="0.001"
                min="0"
                max="100"
                placeholder="e.g. 15"
                value={form.tax_rate}
                onChange={(e) => setField("tax_rate", e.target.value)}
              />
            </div>
          </div>
          <span style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4, display: "block" }}>
            Applied to all new invoices. Leave blank for no tax.
          </span>

          {/* GST/HST number and default payment terms (migration 029). Both
              print on every invoice PDF; the terms also set a new invoice's
              due date, which can still be changed on the invoice. */}
          <div className="field-row" style={{ marginTop: 12 }}>
            <div className="field-group">
              <label className="field-label" htmlFor="profile-tax-number">GST/HST number</label>
              <input
                id="profile-tax-number"
                className="field"
                placeholder="123456789 RT0001"
                maxLength={40}
                autoComplete="off"
                value={form.tax_number}
                onChange={(e) => setField("tax_number", e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="profile-payment-terms">Payment terms</label>
              <select
                id="profile-payment-terms"
                className="field"
                value={form.payment_terms_days}
                onChange={(e) => setField("payment_terms_days", e.target.value)}
              >
                {PAYMENT_TERMS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
          </div>
          <span style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4, display: "block" }}>
            Both print on every invoice. Terms set each new invoice&apos;s due date.
          </span>

          {/* ---- Contact section ---- */}
          <div className="profile-section-label" style={{ marginTop: 16 }}>Contact</div>

          <div className="field-group">
            <label className="field-label" htmlFor="profile-address">Address</label>
            <input id="profile-address" className="field" placeholder="123 Main St, City, Province/State" value={form.address} onChange={(e) => setField("address", e.target.value)} />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="profile-email">Email</label>
            <input id="profile-email" className="field" type="email" placeholder="you@example.com" value={form.email} onChange={(e) => setField("email", e.target.value)} />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="profile-phone">Phone</label>
            <input id="profile-phone" className="field" placeholder="+1 555 000 0000" value={form.phone} onChange={(e) => setField("phone", e.target.value)} />
          </div>

          {/* ---- Preferences section ---- */}
          <div className="profile-section-label" style={{ marginTop: 16 }}>Preferences</div>

          {/* Only for the AI fill-in closed test */}
          {profile?.ai_tester && (
          <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={voiceReadback}
              onChange={toggleVoiceReadback}
              style={{ width: 18, height: 18, accentColor: "var(--accent)", cursor: "pointer", flexShrink: 0 }}
            />
            <div>
              <div style={{ fontSize: 14, color: "var(--text)", fontWeight: 500 }}>Read the filled-in invoice out loud</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>After you speak or type a job, your device says who it's for and how many items. Off unless you turn it on.</div>
            </div>
          </label>
          )}

          {/* Email-me-a-copy: BCCs the user on every outbound invoice so they have a paper trail.
              Default true; saved through profile PUT so it persists between sessions. */}
          <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={profile?.copy_on_send !== false}
              onChange={async (e) => {
                const next = e.target.checked;
                onSave({ ...profile, copy_on_send: next });
                await saveProfile({ copy_on_send: next });
              }}
              style={{ width: 18, height: 18, accentColor: "var(--accent)", cursor: "pointer", flexShrink: 0 }}
            />
            <div>
              <div style={{ fontSize: 14, color: "var(--text)", fontWeight: 500 }}>Email me a copy of every invoice I send</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>A blind copy lands in your inbox so you have a record of every invoice sent through the app.</div>
            </div>
          </label>

          {/* ---- Automatic reminders section ----
              Pro only. Free users see the switch locked with a "Pro" label and
              clicking it opens the plans. The lock is for clarity, not security:
              send-reminders checks paid access every time it runs. */}
          <div className="profile-section-label" style={{ marginTop: 16 }}>Automatic reminders</div>

          {hasProAccess(profile) ? (
            <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={profile?.auto_reminders_enabled === true}
                onChange={handleAutoRemindersChange}
                style={{ width: 18, height: 18, accentColor: "var(--accent)", cursor: "pointer", flexShrink: 0 }}
              />
              <div>
                <div style={{ fontSize: 14, color: "var(--text)", fontWeight: 500 }}>Email clients a reminder when an invoice is overdue</div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>{AUTO_REMINDER_SCHEDULE}</div>
              </div>
            </label>
          ) : (
            <ProLockedButton
              source="reminders_toggle"
              onUpgrade={onUpgradeClick}
              className=""
              style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "8px 0", background: "none", border: "none", textAlign: "left", cursor: "pointer", color: "inherit", font: "inherit" }}
            >
              {/* Buttons may only hold inline content, so spans stand in for the checkbox and text. */}
              <span aria-hidden="true" style={{ width: 14, height: 14, border: "1px solid var(--border)", borderRadius: 0, flexShrink: 0 }} />
              <span style={{ display: "block", flex: 1 }}>
                <span style={{ display: "block", fontSize: 12, color: "var(--text)", fontWeight: 500 }}>Email clients a reminder when an invoice is overdue</span>
                <span style={{ display: "block", fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>{AUTO_REMINDER_SCHEDULE}</span>
              </span>
            </ProLockedButton>
          )}
          {autoRemindersError && (
            <div role="alert" style={{ fontSize: 12, color: "var(--voided)", marginTop: 2 }}>
              Couldn't save that change. Please try again.
            </div>
          )}

          {/* ---- Remind me to invoice ----
              Every plan. Monthly nudges to the person themselves (phone
              notification or email); nothing goes to clients. */}
          <div className="profile-section-label" style={{ marginTop: 16 }}>Remind me to invoice</div>
          <InvoiceSchedules clientNames={clientNames} />

          {/* ---- Security section ---- */}
          <div className="profile-section-label" style={{ marginTop: 16 }}>Security</div>


          {/*
            Row showing the account email on the left and the reset button (or confirmation) on the right.
            resetPasswordElement was determined above: either a button or a confirmation message.
          */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 0" }}>
            <div>
              <div style={{ fontSize: 12, color: "var(--text)" }}>{userEmail}</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Account email</div>
            </div>
            {resetPasswordElement}
          </div>
          {/* ---- Referral ---- */}
          <ReferralBlock />

          {/* ---- Data: every plan. People have a right to a copy of their
                own data, so exporting is never locked behind Pro. ---- */}
          <div style={{ marginTop: 20, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div>
              <div style={{ fontSize: 14, color: "var(--text)", fontWeight: 500 }}>Export my data</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Download all invoices as a CSV. Opens in Excel and Google Sheets.</div>
            </div>
            <button className="btn btn-ghost" style={{ flexShrink: 0, fontSize: 12, padding: "6px 12px" }} onClick={onExport}>
              Export invoices (CSV)
            </button>
          </div>

          {/* ---- Danger Zone ---- */}
          <div style={{ marginTop: 20, padding: "12px 14px", border: "1px solid var(--voided)", borderRadius: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--voided)", marginBottom: 8 }}>Danger Zone</div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div>
                <div style={{ fontSize: 14, color: "var(--text)", fontWeight: 500 }}>Delete my account</div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Permanently deletes all invoices and account data. Cannot be undone.</div>
              </div>
              <button
                className="btn btn-danger"
                style={{ flexShrink: 0, fontSize: 12, padding: "6px 12px" }}
                onClick={handleDeleteAccount}
                disabled={deleting}
              >
                {deleting ? "Deleting…" : "Delete Account"}
              </button>
            </div>
          </div>
        </div>

        {/* Footer: Save/Cancel buttons and legal links */}
        <div className="modal-footer" style={{ flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", gap: 8, width: "100%" }}>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saveButtonLabel}
            </button>
          </div>
          <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center" }}>
            <button onClick={() => setLegal("terms")} style={{ background: "none", border: "none", color: "var(--text-muted)", textDecoration: "underline", cursor: "pointer", fontSize: 12, padding: "6px 2px", minHeight: 24 }}>
              Terms of Service
            </button>
            {" · "}
            <button onClick={() => setLegal("privacy")} style={{ background: "none", border: "none", color: "var(--text-muted)", textDecoration: "underline", cursor: "pointer", fontSize: 12, padding: "6px 2px", minHeight: 24 }}>
              Privacy Policy
            </button>
            {" · "}
            {/* Closes the profile first so the two dialogs do not compete for focus. */}
            <button onClick={() => { onClose(); openCookieSettings(); }} style={{ background: "none", border: "none", color: "var(--text-muted)", textDecoration: "underline", cursor: "pointer", fontSize: 12, padding: "6px 2px", minHeight: 24 }}>
              Cookie settings
            </button>
          </div>
        </div>
      </div>

      {/* Show the legal modal (Terms or Privacy) when the user clicks one of the links above */}
      {legal && <LegalModal type={legal} onClose={() => setLegal(null)} />}
    </div>
  );
}

function ReferralBlock() {
  const [info, setInfo] = useState(null);
  const [copied, setCopied] = useState(false);
  const hasNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => {
    fetchReferralInfo().then((data) => {
      if (data?.error) return;
      setInfo(data);
      const days = data.pro_grant_until
        ? Math.max(0, Math.ceil((new Date(data.pro_grant_until) - new Date()) / (1000 * 60 * 60 * 24)))
        : 0;
      if (data.grant_active || data.friends_referred > 0) {
        trackReferralGrantSeen(days, data.friends_referred);
      }
    });
  }, []);

  if (!info?.code) return null;

  const monthsActive = info.pro_grant_until
    ? Math.max(0, Math.ceil((new Date(info.pro_grant_until) - new Date()) / (1000 * 60 * 60 * 24)))
    : 0;

  const shareText = `Try InvoicePrepper. Use my code ${info.code} and you get 1 month of Pro free. ${info.share_url}`;

  async function handleShare() {
    // If the OS share sheet exists, always use it. Cancelling the sheet should
    // do nothing (no copy fallback) so the user is not surprised by "Copied".
    if (hasNativeShare) {
      try {
        await navigator.share({
          title: "InvoicePrepper",
          text: shareText,
          url: info.share_url,
        });
        trackReferralCopied(info.code);
      } catch {
        // User cancelled. Stay quiet, do nothing.
      }
      return;
    }
    // No native share: clipboard copy is the only option, show feedback.
    try {
      await navigator.clipboard.writeText(info.share_url);
      setCopied(true);
      trackReferralCopied(info.code);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked, no recoverable action.
    }
  }

  return (
    <div style={{ marginTop: 24, padding: "14px 16px", border: "1px solid var(--border)", background: "var(--surface-2)" }}>
      <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--text-dim)", marginBottom: 10 }}>
        Refer a friend
      </div>
      <div style={{ fontSize: 12, color: "var(--text-dim)", lineHeight: 1.5, marginBottom: 14 }}>
        Send your code to a friend. They sign up, make their first invoice, and you both get 1 month of Pro free.
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <code style={{ flex: 1, fontFamily: "var(--mono)", fontSize: 13, fontWeight: 600, padding: "10px 14px", background: "var(--bg)", border: "1px solid var(--border)", color: "var(--text)", letterSpacing: "0.1em", textAlign: "center" }}>
          {info.code}
        </code>
        <button
          className="btn btn-primary"
          style={{ flexShrink: 0, fontSize: 12, padding: "10px 16px", letterSpacing: "0.04em" }}
          onClick={handleShare}
        >
          {copied ? "Copied" : hasNativeShare ? "Share" : "Copy link"}
        </button>
      </div>
      <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>
        {info.friends_referred} friend{info.friends_referred === 1 ? "" : "s"} referred
        {monthsActive > 0 ? ` · ${monthsActive} day${monthsActive === 1 ? "" : "s"} of Pro remaining` : ""}
      </div>
    </div>
  );
}