/*
  ocr.js: reads the text on a receipt photo, on the person's own device.

  tesseract.js is loaded only when someone scans a receipt (a dynamic
  import, so it is a separate file the app never downloads otherwise).
  Its worker, the WebAssembly engine and the English language data all come
  from this site's own /ocr/ folder (frontend/public/ocr, see LICENSE.md
  there), never from a CDN. The photo is read inside a web worker in the
  browser and is not sent anywhere to be read.

  Each scan starts a worker and stops it afterwards, so a phone gets the
  memory back as soon as the text is read.
*/

// Paths are on this site. corePath is a folder: the worker picks the
// engine build (plain, SIMD or relaxed SIMD) the browser supports.
export const OCR_OPTIONS = Object.freeze({
  workerPath: "/ocr/worker.min.js",
  corePath: "/ocr/",
  langPath: "/ocr/",
  gzip: true,
  // A same-origin worker file instead of a blob: URL, so the Content
  // Security Policy needs no blob: workers.
  workerBlobURL: false,
  // Don't keep a copy of the language data in IndexedDB. The browser's own
  // HTTP cache already makes the second scan quick.
  cacheMethod: "none",
});

// Long enough for a slow phone to download the engine and data the first
// time, short enough that a stuck worker doesn't leave "Reading your
// receipt..." on screen forever.
export const OCR_TIMEOUT_MS = 120_000;

// LSTM only (OEM 1): the "fast" English data has no legacy engine data.
const LSTM_ONLY = 1;

async function loadTesseract() {
  const mod = await import("tesseract.js");
  const createWorker = mod.createWorker ?? mod.default?.createWorker;
  if (typeof createWorker !== "function") throw new Error("Text recognition could not load");
  return createWorker;
}

/*
  readReceiptText(image): the text tesseract finds on the photo.
  image: a Blob or File. Rejects if the engine can't load or takes too long.
*/
export async function readReceiptText(image, { timeoutMs = OCR_TIMEOUT_MS } = {}) {
  const createWorker = await loadTesseract();
  let worker = null;
  let finished = false;
  let timer = null;
  const stop = async (w) => {
    try { await w?.terminate(); } catch { /* already gone */ }
  };
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Text recognition took too long")), timeoutMs);
  });
  const work = (async () => {
    const w = await createWorker("eng", LSTM_ONLY, { ...OCR_OPTIONS });
    // Timed out while the worker was starting: stop it straight away.
    if (finished) { await stop(w); throw new Error("Text recognition took too long"); }
    worker = w;
    const result = await w.recognize(image);
    return result?.data?.text ?? "";
  })();
  // The loser of the race below must not surface as an unhandled rejection.
  work.catch(() => {});
  try {
    return await Promise.race([work, timeout]);
  } finally {
    finished = true;
    clearTimeout(timer);
    await stop(worker);
  }
}
