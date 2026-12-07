// Founder push alerts via ntfy.sh.
//
// ntfy.sh topics are public pub/sub: anyone who knows or guesses the topic
// name can read every message. So nothing that identifies a person goes in
// here, ever. Messages carry a short reference (first 8 characters of the
// user id, enough to find the account in the admin view) and the plan.

export function shortRef(userId: string | null | undefined): string {
  return (userId ?? "").replace(/[^0-9a-f]/gi, "").slice(0, 8) || "unknown";
}

export function buildNtfyBody(userId: string | null | undefined, plan: string, action: string): string {
  return `user ${shortRef(userId)} ${action} (plan: ${plan})`;
}

export function notifyFounder(tag: string, title: string, body: string, tags = "bell", priority = "default"): void {
  const topic = Deno.env.get("NTFY_TOPIC");
  if (!topic) return;
  fetch(`https://ntfy.sh/${topic}`, {
    method: "POST",
    headers: { "Title": title, "Priority": priority, "Tags": tags },
    body,
  }).catch((e) => console.error(`${tag}: ntfy error`, e));
}
