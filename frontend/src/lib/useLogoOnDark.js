/*
  useLogoOnDark(url): true when the logo at url needs a dark background to be
  seen (a white or pale logo with a see-through background), false otherwise.

  The logo previews in the app use it to show the logo on the background the
  PDF will give it (lib/logoPrep.js decides that). The app itself is dark, so
  without this a dark logo with its white box removed would seem to vanish
  from the preview.

  It starts false (white page) and updates once the logo has been checked.
*/

import { useEffect, useState } from "react";
import { prepareLogo } from "./logoPrep";

// Small is enough to judge the colours, and quick.
const CHECK_SIDE = 240;

export function useLogoOnDark(url) {
  const [result, setResult] = useState({ url: null, onDark: false });

  useEffect(() => {
    // Test runs and very old browsers cannot read pixels: keep the white page.
    if (!url || typeof createImageBitmap !== "function") return undefined;
    let live = true;
    fetch(url)
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error("load"))))
      .then((blob) => prepareLogo(blob, CHECK_SIDE))
      .then((logo) => { if (live) setResult({ url, onDark: logo.onDark }); })
      .catch(() => { if (live) setResult({ url, onDark: false }); });
    return () => { live = false; };
  }, [url]);

  return result.url === url ? result.onDark : false;
}

// Inline style for a logo preview: the page colour the PDF puts it on.
export function logoPreviewStyle(onDark) {
  return {
    background: onDark ? "#1e1c18" : "#fff",
    padding: "3px 5px",
    boxSizing: "border-box",
  };
}
