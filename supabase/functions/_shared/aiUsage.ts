// AI fill: who may use it, and how many times a day.
//
// Speaking or typing a job so AI fills in the invoice is part of Pro (Voice
// AI is no longer sold on its own). Any account with paid features may use
// it: Pro, a Voice AI subscriber from before, a card trial, a referral month
// or an old no-card trial (entitlements.ts hasPaidFeatures). Each kind has
// its own daily cap, because every fill costs us a Groq call:
//   voice  20 spoken fills a day (voice-parse: Whisper plus the model)
//   text   20 typed fills a day  (text-parse: the model only)
// Days are UTC dates, the same as before. Admins (ADMIN_USER_IDS) skip the cap.
//
// The count lives in public.voice_usage, one row per fill. Migration 026
// adds its kind column so the two caps count separately. Until 026 has run
// the column is missing, so both kinds share one count of 20, which is
// stricter, never looser.
//
// No remote imports, so the frontend tests can read AI_DAILY_LIMITS.

export const AI_DAILY_LIMITS = { voice: 20, text: 20 } as const;
export type AiFillKind = keyof typeof AI_DAILY_LIMITS;

// The smallest slice of a Supabase client this file needs. The functions
// pass their own client, so the insert and the count run with the user's
// token and the voice_usage RLS policies apply as before.
// deno-lint-ignore no-explicit-any
type Db = { from: (table: string) => any };

export type AiUseResult =
  | { ok: true; overLimit: boolean; count: number; limit: number }
  | { ok: false; error: string };

// PostgREST answers PGRST204 for an unknown column in an insert, and the
// database answers 42703 for one in a filter.
function isMissingColumn(error: { code?: string } | null | undefined): boolean {
  return error?.code === "PGRST204" || error?.code === "42703";
}

// Records one fill, then counts today's fills of that kind.
//
// Insert first, then count: the old check-then-insert let N parallel
// requests all read the same count and pass. With the row already in, the
// count includes every request racing this one, so at most the limit get
// through. The row stays even when the answer is "over the limit", so a
// flood of refused requests keeps counting too. Fails closed: if the insert
// or the count fails, the caller refuses the fill.
export async function recordAiFill(db: Db, userId: string, kind: AiFillKind, today: string): Promise<AiUseResult> {
  let separateCount = true;
  let { error: insertError } = await db.from("voice_usage").insert({ user_id: userId, date: today, kind });
  if (isMissingColumn(insertError)) {
    // Migration 026 not run yet: record without the kind, count both kinds together.
    separateCount = false;
    ({ error: insertError } = await db.from("voice_usage").insert({ user_id: userId, date: today }));
  }
  if (insertError) return { ok: false, error: insertError.message ?? "insert failed" };

  let query = db.from("voice_usage").select("*", { count: "exact", head: true })
    .eq("user_id", userId).eq("date", today);
  if (separateCount) query = query.eq("kind", kind);
  const { count, error: countError } = await query;
  if (countError) return { ok: false, error: countError.message ?? "count failed" };

  const limit = AI_DAILY_LIMITS[kind];
  const used = count ?? 0;
  return { ok: true, overLimit: used > limit, count: used, limit };
}

// The message shown when today's fills of one kind are used up.
export function aiLimitMessage(kind: AiFillKind): string {
  const what = kind === "voice" ? "spoken" : "typed";
  return `You've used all ${AI_DAILY_LIMITS[kind]} ${what} AI fills for today. Try again tomorrow.`;
}

// The message for an account without paid features (kept for older clients).
export const AI_NEEDS_PRO_MESSAGE = "AI fill is part of Pro.";

// AI fill-in is a closed test (decided 2026-12-07): it is not part of Pro or
// any paid plan. Who is in the test:
//   - admins (ADMIN_USER_IDS),
//   - anyone listed in AI_TESTER_IDS (comma-separated user ids),
//   - accounts still on the old Voice AI tier ("voice"), so nobody who had it loses it.
// voice-parse and text-parse refuse everyone else, and the profile function
// returns ai_tester so the app only shows the controls to testers.
export const AI_CLOSED_TEST_MESSAGE = "AI fill-in is in a closed test and isn't available on your account yet.";

function idList(name: string): string[] {
  return (Deno.env.get(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export function isAiTester(userId: string, tier: string | null | undefined): boolean {
  if (!userId) return false;
  if (tier === "voice") return true;
  return idList("ADMIN_USER_IDS").includes(userId) || idList("AI_TESTER_IDS").includes(userId);
}
