/*
  TEST: receipt scanning runs on the device, from files on this site
  File: logic/expenses-ocr-assets.test.js

  WHY THIS MATTERS:
  The privacy policy says the receipt photo is read on the person's own
  device and the text recognition files load from invoiceprepper.com, not a
  CDN. That is only true while:
    - tesseract.js is pointed at /ocr/ for the worker, engine and language
      data (by default it fetches all three from cdn.jsdelivr.net)
    - the copies in public/ocr match the installed npm packages, so an
      upgrade can't leave an old worker talking to a new library
    - the English data is the checked tessdata_fast file
    - the Content Security Policy lets WebAssembly start, without allowing
      any new outside host
*/

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const { createWorker, worker } = vi.hoisted(() => {
  const worker = { recognize: vi.fn(), terminate: vi.fn() };
  return { worker, createWorker: vi.fn() };
});
vi.mock("tesseract.js", () => ({ createWorker, default: { createWorker } }));

import { OCR_OPTIONS, readReceiptText } from "../../features/expenses/ocr";

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const bytes = (p) => readFileSync(resolve(FRONTEND, p));
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

describe("Expenses", () => {

describe("OCR files are self-hosted and match their sources", () => {
  it("the worker is the installed tesseract.js worker, byte for byte", () => {
    expect(bytes("public/ocr/worker.min.js").equals(bytes("node_modules/tesseract.js/dist/worker.min.js"))).toBe(true);
  });

  it("the three LSTM engine builds are the installed tesseract.js-core files", () => {
    for (const build of ["lstm", "simd-lstm", "relaxedsimd-lstm"]) {
      const name = `tesseract-core-${build}.wasm.js`;
      expect(bytes(`public/ocr/${name}`).equals(bytes(`node_modules/tesseract.js-core/${name}`))).toBe(true);
    }
  });

  it("the English data unzips to the tessdata_fast file recorded in LICENSE.md", () => {
    const raw = gunzipSync(bytes("public/ocr/eng.traineddata.gz"));
    expect(raw.length).toBe(4113088);
    expect(sha256(raw)).toBe("7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2");
    expect(readFileSync(resolve(FRONTEND, "public/ocr/LICENSE.md"), "utf8")).toContain(sha256(raw));
  });

  it("LICENSE.md names the source and Apache-2.0 licence of each file", () => {
    const text = readFileSync(resolve(FRONTEND, "public/ocr/LICENSE.md"), "utf8");
    expect(text).toContain("https://github.com/tesseract-ocr/tessdata_fast");
    expect(text).toContain("tesseract.js 7.0.0");
    expect(text).toContain("tesseract.js-core 7.0.0");
    expect(text.match(/Apache-2\.0/g).length).toBeGreaterThanOrEqual(5);
  });

  it("the installed packages are the versions LICENSE.md describes", () => {
    expect(JSON.parse(bytes("node_modules/tesseract.js/package.json")).version).toBe("7.0.0");
    expect(JSON.parse(bytes("node_modules/tesseract.js-core/package.json")).version).toBe("7.0.0");
  });
});

describe("OCR runs from this site only", () => {
  beforeEach(() => {
    createWorker.mockReset().mockResolvedValue(worker);
    worker.recognize.mockReset().mockResolvedValue({ data: { text: "SAMPLE STORE\nTOTAL 9.50" } });
    worker.terminate.mockReset().mockResolvedValue(undefined);
  });

  it("points the worker, engine and language data at /ocr/, never a CDN", async () => {
    await readReceiptText(new Blob(["x"], { type: "image/jpeg" }));
    const [lang, oem, options] = createWorker.mock.calls[0];
    expect(lang).toBe("eng");
    expect(oem).toBe(1);
    expect(options).toMatchObject({ workerPath: "/ocr/worker.min.js", corePath: "/ocr/", langPath: "/ocr/", workerBlobURL: false, cacheMethod: "none" });
    expect(JSON.stringify(OCR_OPTIONS)).not.toMatch(/https?:/);
  });

  it("returns the text and stops the worker afterwards", async () => {
    await expect(readReceiptText(new Blob(["x"]))).resolves.toBe("SAMPLE STORE\nTOTAL 9.50");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("stops the worker when reading fails", async () => {
    worker.recognize.mockRejectedValue(new Error("bad image"));
    await expect(readReceiptText(new Blob(["x"]))).rejects.toThrow("bad image");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("gives up after the time limit instead of reading forever", async () => {
    worker.recognize.mockReturnValue(new Promise(() => {}));
    await expect(readReceiptText(new Blob(["x"]), { timeoutMs: 20 })).rejects.toThrow("took too long");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});

describe("Content Security Policy for scanning", () => {
  const headers = readFileSync(resolve(FRONTEND, "public/_headers"), "utf8");
  const csp = headers.split("\n").find((l) => l.includes("Content-Security-Policy:"));
  const directive = (name) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";

  it("lets WebAssembly start, without allowing eval", () => {
    expect(directive("script-src")).toContain("'wasm-unsafe-eval'");
    expect(directive("script-src")).not.toContain("'unsafe-eval'");
  });

  it("adds no CDN for the OCR files", () => {
    expect(csp).not.toMatch(/jsdelivr|unpkg|tessdata/);
  });

  it("explains the change in a comment", () => {
    expect(headers).toMatch(/# Content-Security-Policy, receipt scanning/);
  });
});

}); // Expenses
