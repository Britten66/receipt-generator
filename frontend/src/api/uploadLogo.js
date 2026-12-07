/*
  uploadLogo.js: handles logo upload with optional background removal.

  Steps:
    1. If a remove.bg API key is set, send the image to remove.bg first.
       The API returns a PNG with the background removed.
    2. Upload the result (or original if removal fails/is skipped) to Supabase Storage.
    3. Return the public URL with a cache-buster so the browser fetches fresh.

  The storage path is always `{userId}/logo` or `{userId}/avatar`, with no
  extension, so every upload overwrites the exact same file and old files
  never pile up.

  It used to be a folder named after the user's email. The logos bucket is
  public (logos have to load inside PDFs and emails for people without a
  login), so that put email addresses in public URLs. The user id is
  meaningless outside the app. Files already under email folders were not
  moved; delete-account still cleans both locations.
*/

import { supabase } from "../lib/supabase";

const REMOVEBG_KEY = import.meta.env.VITE_REMOVEBG_API_KEY;

/*
  removeBackground(file): sends the image to remove.bg and returns a File with
  the background stripped. Returns the original file if anything goes wrong so
  the upload always continues.
*/
async function removeBackground(file) {
  if (!REMOVEBG_KEY || REMOVEBG_KEY === "your_api_key_here") return file;

  try {
    const body = new FormData();
    body.append("image_file", file);
    body.append("size", "preview"); // free tier: low-res but fine for logos on a PDF

    const res = await fetch("https://api.remove.bg/v1.0/removebg", {
      method: "POST",
      headers: { "X-Api-Key": REMOVEBG_KEY },
      body,
    });

    if (!res.ok) return file; // API error: fall back to original

    const blob = await res.blob();
    return new File([blob], "avatar.png", { type: "image/png" });
  } catch {
    return file; // network error: fall back to original
  }
}

/*
  uploadLogo({ file, type }): removes background then uploads to Supabase.
  type: "logo"   → business logo on PDFs  → stored at {userId}/logo
  type: "avatar" → profile picture in app → stored at {userId}/avatar
  Returns the fresh public URL on success, or null on failure.
  Callers may still pass userEmail; it is ignored now (see header).
*/
export async function uploadLogo({ file, type = "logo" }) {
  // Read the id from the session rather than trusting a prop, so the path
  // always matches the storage policy (folder = auth.uid()).
  const { data: { user } = {} } = await supabase.auth.getUser();
  if (!user?.id) return null;

  const processed = type === "logo" ? await removeBackground(file) : file;
  const storagePath = `${user.id}/${type}`;

  const { error } = await supabase.storage
    .from("logos")
    .upload(storagePath, processed, { upsert: true, contentType: processed.type });

  if (error) return null;

  const { data: urlData } = supabase.storage.from("logos").getPublicUrl(storagePath);
  return `${urlData.publicUrl}?v=${Date.now()}`;
}
