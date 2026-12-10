/*
  InvoiceSchedules.jsx: "Remind me to invoice", inside the Profile window.

  Lists the person's monthly reminders ("Hartley Plumbing, the 17th, 5 days
  ahead"), adds new ones, pauses or removes them, and turns phone
  notifications on or off for this device. Free and Pro alike: it only ever
  reminds the person. Nothing here sends anything to a client.

  The daily send-reminders run does the reminding (a notification, or an
  email when no phone takes it). Tapping the notification opens a new
  invoice with the client filled in (App.jsx, ?invoiceFor=).

  Props:
    clientNames: optional list of past client names, offered as suggestions
*/

import { useEffect, useState } from "react";
import { createSchedule, deleteSchedule, listSchedules, updateSchedule } from "../../api/invoiceSchedules";
import { getPushConfig, pushState, sendTestPush, turnPushOff, turnPushOn } from "../../api/push";
import { SHOW_TIP_EVENT } from "../install/homeScreen";
import { describeSchedule, ordinal } from "./scheduleText";
import "./InvoiceSchedules.css";

const LEAD_CHOICES = [0, 1, 2, 3, 5, 7, 10, 14];

const PUSH_TEXT = {
  checking: "Checking this device...",
  on: "Notifications are on for this device.",
  off: "Get these reminders as notifications on this device.",
  "needs-install": "On iPhone and iPad, notifications work once InvoicePrepper is on your Home Screen. Add it, open it from there, then turn them on here.",
  blocked: "Notifications are blocked for InvoicePrepper. Allow them in your phone or browser settings, then come back here.",
  unsupported: "This browser can't show notifications.",
  "not-set-up": "Phone notifications aren't available yet.",
};

export default function InvoiceSchedules({ clientNames = [] }) {
  const [schedules, setSchedules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [client, setClient] = useState("");
  const [day, setDay] = useState(() => new Date().getDate());
  const [lead, setLead] = useState(5);
  const [saving, setSaving] = useState(false);

  const [pushConfig, setPushConfig] = useState(null);
  const [push, setPush] = useState("checking");
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNote, setPushNote] = useState("");

  useEffect(() => {
    let live = true;
    listSchedules()
      .then((list) => { if (live) setSchedules(list); })
      .catch(() => { if (live) setLoadFailed(true); })
      .finally(() => { if (live) setLoading(false); });
    getPushConfig()
      .catch(() => null)
      .then(async (config) => {
        const state = await pushState(config);
        if (live) { setPushConfig(config); setPush(state); }
      });
    return () => { live = false; };
  }, []);

  async function add(e) {
    e.preventDefault();
    if (!client.trim()) { setError("Add the client's name."); return; }
    setSaving(true);
    setError("");
    try {
      const created = await createSchedule({ client_name: client, day_of_month: Number(day), lead_days: Number(lead) });
      setSchedules((list) => [...list, created]);
      setClient("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function togglePause(s) {
    setError("");
    try {
      const updated = await updateSchedule(s.id, { active: !s.active });
      setSchedules((list) => list.map((x) => (x.id === s.id ? updated : x)));
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(s) {
    setError("");
    try {
      await deleteSchedule(s.id);
      setSchedules((list) => list.filter((x) => x.id !== s.id));
    } catch (err) {
      setError(err.message);
    }
  }

  async function runPush(action) {
    setPushBusy(true);
    setPushNote("");
    try {
      if (action === "on") setPush(await turnPushOn(pushConfig));
      if (action === "off") setPush(await turnPushOff());
      if (action === "test") {
        const { sent } = await sendTestPush();
        setPushNote(sent > 0 ? "Sent. It should arrive in a few seconds." : "No device took it. Try turning notifications off and on again.");
      }
    } catch (err) {
      setPushNote(err.message);
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <div className="sched">
      <p className="sched-intro">
        Get a nudge before the day you bill a client, like a monthly retainer. It only reminds you: you make and send the invoice yourself.
      </p>

      {loading ? (
        <p className="sched-muted">Loading your reminders...</p>
      ) : loadFailed ? (
        <p className="sched-muted">Couldn't load your reminders. Close this window and open it again to retry.</p>
      ) : schedules.length > 0 && (
        <ul className="sched-list">
          {schedules.map((s) => (
            <li key={s.id} className={`sched-row${s.active ? "" : " is-paused"}`}>
              <div className="sched-info">
                <div className="sched-client">{s.client_name}</div>
                <div className="sched-muted">{s.active ? describeSchedule(s) : "Paused"}</div>
              </div>
              <div className="sched-actions">
                <button type="button" className="btn btn-ghost" onClick={() => togglePause(s)}>
                  {s.active ? "Pause" : "Resume"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => remove(s)} aria-label={`Remove the reminder for ${s.client_name}`}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form className="sched-add" onSubmit={add}>
        <div className="field-group sched-add-client">
          <label className="field-label" htmlFor="sched-client">Client</label>
          <input
            id="sched-client"
            className="field"
            list="sched-client-names"
            placeholder="Who do you invoice?"
            value={client}
            maxLength={120}
            onChange={(e) => setClient(e.target.value)}
          />
          <datalist id="sched-client-names">
            {[...new Set(clientNames.filter(Boolean))].slice(0, 50).map((name) => <option key={name} value={name} />)}
          </datalist>
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="sched-day">Day of the month</label>
          <select id="sched-day" className="field" value={day} onChange={(e) => setDay(e.target.value)}>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>{d >= 29 ? `${ordinal(d)} (or last day)` : ordinal(d)}</option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="sched-lead">Remind me</label>
          <select id="sched-lead" className="field" value={lead} onChange={(e) => setLead(e.target.value)}>
            {LEAD_CHOICES.map((n) => (
              <option key={n} value={n}>{n === 0 ? "On the day only" : `${n} ${n === 1 ? "day" : "days"} ahead, and on the day`}</option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn-primary sched-add-btn" disabled={saving}>
          {saving ? "Saving..." : "Add reminder"}
        </button>
      </form>

      {error && <div role="alert" className="sched-error">{error}</div>}

      <div className="sched-push">
        <p className="sched-push-text" aria-live="polite">{PUSH_TEXT[push] ?? PUSH_TEXT.unsupported}</p>
        <div className="sched-actions">
          {push === "off" && (
            <button type="button" className="btn" disabled={pushBusy} onClick={() => runPush("on")}>Turn on notifications</button>
          )}
          {push === "on" && (
            <>
              <button type="button" className="btn" disabled={pushBusy} onClick={() => runPush("test")}>Send a test</button>
              <button type="button" className="btn btn-ghost" disabled={pushBusy} onClick={() => runPush("off")}>Turn off</button>
            </>
          )}
          {push === "needs-install" && (
            <button type="button" className="btn" onClick={() => window.dispatchEvent(new Event(SHOW_TIP_EVENT))}>Show me how</button>
          )}
        </div>
        {pushNote && <p className="sched-muted" aria-live="polite">{pushNote}</p>}
        <p className="sched-muted">Without notifications, we email you instead. Nothing is ever sent to your clients.</p>
      </div>
    </div>
  );
}
