/*
  uploadLogo.js: uploads a business logo or a profile picture.

  Steps:
    1. A logo is prepared first (lib/logoPrep.js): a plain light background
       is made see-through, empty space is trimmed and it is saved as a PNG
       of at most 1200 px. This runs in the browser; nothing is sent
       anywhere else. If the browser cannot open the file, the original is
       uploaded as before.
    2. Upload to Supabase Storage.
    3. Return the public URL with a cache-buster so the browser fetches fresh.

  The storage path is always `{userId}/logo` or `{userId}/avatar`, with no
  extension, so every upload overwrites the exact same file and old files
  never pile up.

  It used to be a folder named after the user's email. The logos bucket is
  public (logos have to load inside PDFs and emails for people without a
  login), so that put email addresses in public URLs. The user id is
  meaningless outside the app. Files already under email folders were not
  moved; delete-account still cleans both locations.

  Before 2026-12-14 a logo went to remove.bg, but only with a key in the
  browser build, which was never set (and a paid key in the browser would
  have been public). That step is gone.
*/

import { supabase } from "../lib/supabase";
import { prepareLogoFile } from "../lib/logoPrep";

async function prepared(file) {
  try {
    return await prepareLogoFile(file);
  } catch {
    return file; // the browser could not open it: upload the original
  }
}

/*
  uploadLogo({ file, type }): prepares a logo, then uploads to Supabase.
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

  const processed = type === "logo" ? await prepared(file) : file;
  const storagePath = `${user.id}/${type}`;

  const { error } = await supabase.storage
    .from("logos")
    .upload(storagePath, processed, { upsert: true, contentType: processed.type });

  if (error) return null;

  const { data: urlData } = supabase.storage.from("logos").getPublicUrl(storagePath);
  return `${urlData.publicUrl}?v=${Date.now()}`;
}
