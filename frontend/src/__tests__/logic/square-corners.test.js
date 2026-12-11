/*
  ══════════════════════════════════════════════════════════════════════════════
  Design rule: square corners everywhere.
  File: logic/square-corners.test.js
  ══════════════════════════════════════════════════════════════════════════════

  The boxy, editorial look is deliberate. Every border-radius in the app's
  CSS, its inline styles and the static pages must be 0 (or var(--radius),
  which is 0). The only exceptions are user avatars, which are round. The
  phone frame on the landing page is clipped with clip-path, not a radius.

  If this fails, set the corner to 0 or var(--radius). To add a real
  exception, add its selector to ALLOWED_SELECTORS with a reason.
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

// Round on purpose: user avatars.
const ALLOWED_SELECTORS = [/avatar/i];
const SQUARE = /^(0|0px|var\(--radius\)|inherit|var\(--border-radius\))$/;

// The field-quote demo is a separate, uncommitted prototype, not the site.
const SKIP_DIRS = new Set(["node_modules", "dist", "fonts", "field-quote-demo", "ocr", "__tests__"]);

function files(dir, exts) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(name)) out.push(...files(path, exts));
    } else if (exts.some((e) => name.endsWith(e))) {
      out.push(path);
    }
  }
  return out;
}

// Every non-square border-radius in CSS text, with the selector it sits in.
function roundCorners(css) {
  const found = [];
  let selector = "";
  for (const line of css.split("\n")) {
    if (line.includes("{")) selector = line.trim();
    for (const m of line.matchAll(/border-radius:\s*([^;}"]+)/g)) {
      const value = m[1].trim().replace(/\s*!important$/, "");
      if (SQUARE.test(value)) continue;
      if (ALLOWED_SELECTORS.some((re) => re.test(selector))) continue;
      found.push(`${selector} -> border-radius: ${value}`);
    }
  }
  return found;
}

describe("Landing Page", () => {
describe("Square corners", () => {
  it("the radius token is 0", () => {
    const css = readFileSync(join(FRONTEND, "src/App.css"), "utf8");
    expect(css).toMatch(/--radius:\s*0;/);
  });

  it("no stylesheet rounds a corner, except avatars", () => {
    const problems = [];
    for (const path of [...files(join(FRONTEND, "src"), [".css"]), ...files(join(FRONTEND, "public"), [".html"]), join(FRONTEND, "scripts/site/build-site.mjs")]) {
      for (const p of roundCorners(readFileSync(path, "utf8"))) problems.push(`${relative(FRONTEND, path)}: ${p}`);
    }
    expect(problems).toEqual([]);
  });

  it("no inline style rounds a corner, except avatars", () => {
    const problems = [];
    for (const path of files(join(FRONTEND, "src"), [".jsx", ".js"])) {
      const lines = readFileSync(path, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/borderRadius(?::\s*|=\{)([^,}]+)/g)) {
          const value = m[1].trim().replace(/^["'`]|["'`]$/g, "");
          if (value === "0" || value === "borderRadius") continue;
          // Avatars are round on purpose (the line or the one above says so).
          if (/avatar/i.test(line) || /avatar/i.test(lines[i - 1] || "")) continue;
          problems.push(`${relative(FRONTEND, path)}:${i + 1}: borderRadius ${value}`);
        }
      });
    }
    expect(problems).toEqual([]);
  });

  it("the BorderGlow frame defaults to square", () => {
    const js = readFileSync(join(FRONTEND, "src/layout/BorderGlow.jsx"), "utf8");
    expect(js).toMatch(/borderRadius = 0,/);
    expect(readFileSync(join(FRONTEND, "src/layout/BorderGlow.css"), "utf8")).toMatch(/--border-radius: var\(--radius\);/);
  });
});
});
