/*
  Logo preparation (lib/logoPrep.js): the pixel steps.

  A logo should sit on the invoice page with no box around it and no empty
  space, whatever file it came from. These tests build small images in code
  and check each step: which logos get their background removed, that the
  edges stay smooth, the trim, and which background each logo needs.
*/

import { describe, it, expect } from "vitest";
import {
  relLum, analyzeEdge, chooseTreatment, isLightPaper, keyOutBackground,
  visibleBounds, logoStats, needsDarkBackground, processPixels,
} from "../../lib/logoPrep";

// An image filled with one colour: { width, height, data } like canvas ImageData.
function image(w, h, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a; }
  return { width: w, height: h, data };
}
function fillRect(img, x0, y0, w, h, [r, g, b, a = 255]) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const i = (y * img.width + x) * 4;
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = a;
  }
}
const px = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
// Small, repeatable noise, like a JPEG's.
function addNoise(img, amount) {
  let seed = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      img.data[i + c] += (seed % (amount * 2 + 1)) - amount;
    }
  }
}

const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];
const NAVY = [20, 40, 90];

describe("logoPrep: which logos get their background removed", () => {
  it("a dark logo on a white JPEG background (with JPEG noise) is keyed", () => {
    const img = image(60, 40, WHITE);
    addNoise(img, 4);
    fillRect(img, 20, 10, 20, 20, BLACK);
    expect(chooseTreatment(analyzeEdge(img))).toBe("key");
  });

  it("a cream or light grey background counts as paper", () => {
    expect(isLightPaper([255, 245, 225])).toBe(true);
    expect(isLightPaper([235, 235, 235])).toBe(true);
    expect(isLightPaper([200, 230, 255])).toBe(false); // light blue is a colour
    expect(isLightPaper(NAVY)).toBe(false);
  });

  it("a logo that already has a see-through background is left see-through", () => {
    const img = image(60, 40, [0, 0, 0, 0]);
    fillRect(img, 10, 10, 30, 15, BLACK);
    expect(chooseTreatment(analyzeEdge(img))).toBe("transparent");
  });

  it("a badge on a navy background keeps its background", () => {
    const img = image(60, 40, NAVY);
    fillRect(img, 20, 15, 20, 10, WHITE);
    const before = Array.from(img.data);
    const { treatment, box } = processPixels(img);
    expect(treatment).toBe("keep");
    expect(box).toEqual({ x: 0, y: 0, w: 60, h: 40 });
    expect(Array.from(img.data)).toEqual(before);
  });

  it("a photo (busy edge) is kept as it is", () => {
    const img = image(60, 40, [128, 128, 128]);
    addNoise(img, 120);
    expect(chooseTreatment(analyzeEdge(img))).toBe("keep");
  });

  it("a white background is still found when the logo touches one edge", () => {
    const img = image(60, 40, WHITE);
    fillRect(img, 0, 5, 30, 30, BLACK); // runs off the left edge
    expect(chooseTreatment(analyzeEdge(img))).toBe("key");
  });
});

describe("logoPrep: removing the background", () => {
  it("clears the white, keeps the logo solid and trims to it", () => {
    const img = image(80, 50, WHITE);
    addNoise(img, 3);
    fillRect(img, 25, 12, 30, 20, BLACK);
    const { treatment, box } = processPixels(img);
    expect(treatment).toBe("key");
    expect(px(img, 2, 2)[3]).toBe(0);
    expect(px(img, 40, 20)).toEqual([0, 0, 0, 255]);
    expect(box).toEqual({ x: 25, y: 12, w: 30, h: 20 });
  });

  it("clears the white inside letters too (the hole in an O)", () => {
    const img = image(40, 40, WHITE);
    fillRect(img, 10, 10, 20, 20, BLACK);
    fillRect(img, 15, 15, 10, 10, WHITE); // enclosed white
    processPixels(img);
    expect(px(img, 20, 20)[3]).toBe(0);
  });

  it("soft edges look the same on white as before, with no pale fringe left", () => {
    for (const grey of [240, 230, 215, 200]) {
      const img = image(3, 3, WHITE);
      fillRect(img, 1, 1, 1, 1, [grey, grey, grey]);
      keyOutBackground(img, WHITE);
      const [r, , , a] = px(img, 1, 1);
      const onWhite = r * (a / 255) + 255 * (1 - a / 255);
      expect(Math.abs(onWhite - grey)).toBeLessThanOrEqual(1.5);
      if (a > 0) expect(r).toBeLessThanOrEqual(grey); // colour pulled away from white
    }
  });

  it("colours far from the background are untouched", () => {
    const img = image(3, 3, WHITE);
    fillRect(img, 1, 1, 1, 1, [230, 80, 20]);
    keyOutBackground(img, WHITE);
    expect(px(img, 1, 1)).toEqual([230, 80, 20, 255]);
  });

  it("an already see-through logo is only trimmed", () => {
    const img = image(100, 60, [0, 0, 0, 0]);
    fillRect(img, 30, 20, 10, 5, [200, 30, 30]);
    const { treatment, box } = processPixels(img);
    expect(treatment).toBe("transparent");
    expect(box).toEqual({ x: 30, y: 20, w: 10, h: 5 });
  });

  it("copes with tiny and empty images", () => {
    expect(() => processPixels(image(1, 1, WHITE))).not.toThrow();
    expect(() => processPixels(image(2, 3, BLACK))).not.toThrow();
    expect(visibleBounds(image(5, 5, [0, 0, 0, 0]))).toBeNull();
    expect(processPixels(image(5, 5, [0, 0, 0, 0])).box).toEqual({ x: 0, y: 0, w: 5, h: 5 });
  });
});

describe("logoPrep: which background a logo needs", () => {
  it("relative brightness runs from 0 (black) to 1 (white)", () => {
    expect(relLum(0, 0, 0)).toBe(0);
    expect(relLum(255, 255, 255)).toBeCloseTo(1, 5);
  });

  it("a white logo with a see-through background needs the dark background", () => {
    const img = image(40, 20, [0, 0, 0, 0]);
    fillRect(img, 5, 5, 30, 10, WHITE);
    expect(needsDarkBackground(logoStats(img))).toBe(true);
  });

  it("a pale yellow logo needs it too (faint on white)", () => {
    const img = image(40, 20, [0, 0, 0, 0]);
    fillRect(img, 5, 5, 30, 10, [255, 220, 60]);
    expect(needsDarkBackground(logoStats(img))).toBe(true);
  });

  it("a dark or strong-coloured logo goes on the white page", () => {
    for (const colour of [BLACK, NAVY, [200, 30, 30], [30, 110, 220]]) {
      const img = image(40, 20, [0, 0, 0, 0]);
      fillRect(img, 5, 5, 30, 10, colour);
      expect(needsDarkBackground(logoStats(img))).toBe(false);
    }
  });

  it("an opaque rectangle always goes on the white page, even a white one", () => {
    expect(needsDarkBackground(logoStats(image(40, 20, WHITE)))).toBe(false);
  });

  it("a keyed dark logo goes on the white page", () => {
    const img = image(60, 40, WHITE);
    fillRect(img, 10, 10, 40, 20, BLACK);
    processPixels(img);
    expect(needsDarkBackground(logoStats(img))).toBe(false);
  });
});
