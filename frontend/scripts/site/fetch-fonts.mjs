/*
  fetch-fonts.mjs: puts the Satoshi web fonts in public/fonts/ so the site
  serves them itself, instead of every visitor's browser loading them from
  Fontshare.

  Why the files are fetched here and not committed: Satoshi is under the ITF
  Free Font License (FFL v2.0). It allows self-hosting on our own website,
  but not modifying the files or making them available through a public
  repository, and this repo is public. So the build downloads the official
  files from Fontshare's CDN and checks each one against the SHA-256 pinned
  below before using it. public/fonts/*.woff2 is in .gitignore.

  Runs before `npm run dev` and `npm run build`. A file already there with
  the right hash is not downloaded again. If Fontshare can't be reached, or
  a file doesn't match its pin (Fontshare published a new version), it says
  so and carries on: the pages then fall back to the system font, as they
  did before. To accept a new version, check it and update its sha256 here.
*/
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "fonts");

// The files Fontshare's own CSS for satoshi@400,500,700 points to.
export const SATOSHI_FILES = [
  {
    file: "satoshi-400.woff2",
    url: "https://cdn.fontshare.com/wf/TTX2Z3BF3P6Y5BQT3IV2VNOK6FL22KUT/7QYRJOI3JIMYHGY6CH7SOIFRQLZOLNJ6/KFIAZD4RUMEZIYV6FQ3T3GP5PDBDB6JY.woff2",
    sha256: "50dca57f0b77918e0fb7dac998c3f5ef6b0c2a29657da97658a04f98ac532fc5",
  },
  {
    file: "satoshi-500.woff2",
    url: "https://cdn.fontshare.com/wf/P2LQKHE6KA6ZP4AAGN72KDWMHH6ZH3TA/ZC32TK2P7FPS5GFTL46EU6KQJA24ZYDB/7AHDUZ4A7LFLVFUIFSARGIWCRQJHISQP.woff2",
    sha256: "af02a72246f53ad49c44a591921edbd39ec8258a03d8cc2e0532aa1e497e85b4",
  },
  {
    file: "satoshi-700.woff2",
    url: "https://cdn.fontshare.com/wf/LAFFD4SDUCDVQEXFPDC7C53EQ4ZELWQI/PXCT3G6LO6ICM5I3NTYENYPWJAECAWDD/GHM6WVH6MILNYOOCXHXB5GTSGNTMGXZR.woff2",
    sha256: "353a7fbfb4475f0c31470a7449226006cb64211c71055ca9db860a8acdaa9f68",
  },
];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function fetchOne({ file, url, sha256: pinned }) {
  const path = join(DIR, file);
  if (existsSync(path) && sha256(readFileSync(path)) === pinned) return "kept";
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${file}: Fontshare answered ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const got = sha256(bytes);
  if (got !== pinned) throw new Error(`${file}: the download doesn't match the pinned file (got ${got}). Check it, then update the pin.`);
  writeFileSync(path, bytes);
  return "downloaded";
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  mkdirSync(DIR, { recursive: true });
  const results = await Promise.allSettled(SATOSHI_FILES.map(fetchOne));
  const failed = results.filter((r) => r.status === "rejected");
  for (const r of failed) console.warn(`fonts: ${r.reason?.message || r.reason}. The pages fall back to the system font.`);
  if (!failed.length) console.log(`fonts: Satoshi ready (${results.map((r) => r.value).join(", ")}).`);
}
