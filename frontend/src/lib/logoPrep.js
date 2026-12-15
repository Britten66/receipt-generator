/*
  logoPrep.js: gets a logo ready for the invoice page.

  It runs in the browser, with no outside service and no extra package:
    1. Reads any image the browser can open (PNG, JPG, WEBP, GIF, AVIF, SVG,
       BMP), at any size, turned the right way up.
    2. If the logo sits on a plain white or light background (most JPGs, and
       PNGs saved without transparency), that background is made see-through,
       edges included, so no box shows on the page.
    3. Trims the empty space around the logo, so it fills its spot.
    4. Scales it to at most MAX_SIDE pixels on the long side, as a PNG.

  A logo on a coloured, dark or busy background (a badge, a photo) is kept as
  it is: that background is part of the logo.

  Why not a "smart crop" package: smartcrop.js and the like pick the most
  interesting part of a photo and crop to a set shape, which cuts letters off
  a logo. AI background removers download a large model to every visitor.
  A logo needs its empty space trimmed and its plain background removed,
  which is what this does.

  The pixel work is plain functions on { width, height, data } (the shape of
  canvas ImageData), so it is tested without a browser.
*/

// At or below this alpha (0 to 255) a pixel counts as empty.
const ALPHA_EMPTY = 12;
// Largest side the pixel work runs at, so huge files stay quick.
const WORK_SIDE = 2000;
// Largest side of the saved logo. 1200 px is 600 dpi across the 50 mm a
// logo can take on the PDF.
export const MAX_SIDE = 1200;
// The PDF header colour (ReceiptPDF.js), to judge which background a logo
// shows up on.
const CHARCOAL = [30, 28, 24];

const clamp255 = (n) => (n < 0 ? 0 : n > 255 ? 255 : Math.round(n));

// WCAG relative luminance, 0 (black) to 1 (white).
export function relLum(r, g, b) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function colourDistance(data, i, bg) {
  const dr = data[i] - bg[0];
  const dg = data[i + 1] - bg[1];
  const db = data[i + 2] - bg[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/*
  Looks at the outer edge of the image (2 pixels deep). Returns:
    clearShare  : share of edge pixels that are already transparent
    bg          : the most common edge colour [r, g, b], or null
    bgShare     : share of the non-transparent edge pixels close to bg
*/
export function analyzeEdge({ width: w, height: h, data }) {
  const depth = Math.max(1, Math.min(2, Math.floor(Math.min(w, h) / 4)));
  const edge = [];
  const add = (x, y) => edge.push((y * w + x) * 4);
  for (let d = 0; d < depth; d++) {
    for (let x = 0; x < w; x++) {
      add(x, d);
      if (h - 1 - d !== d) add(x, h - 1 - d);
    }
    for (let y = depth; y < h - depth; y++) {
      add(d, y);
      if (w - 1 - d !== d) add(w - 1 - d, y);
    }
  }

  let clear = 0;
  const buckets = new Map();
  for (const i of edge) {
    if (data[i + 3] <= ALPHA_EMPTY) { clear++; continue; }
    // 16 levels a channel: JPEG noise on white still lands in one bucket.
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    let b = buckets.get(key);
    if (!b) { b = { n: 0, r: 0, g: 0, b: 0 }; buckets.set(key, b); }
    b.n++; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2];
  }

  const opaque = edge.length - clear;
  let top = null;
  for (const b of buckets.values()) if (!top || b.n > top.n) top = b;
  if (!top || opaque === 0) {
    return { clearShare: edge.length ? clear / edge.length : 0, bg: null, bgShare: 0 };
  }
  const bg = [top.r / top.n, top.g / top.n, top.b / top.n];
  let near = 0;
  for (const i of edge) {
    if (data[i + 3] > ALPHA_EMPTY && colourDistance(data, i, bg) <= 40) near++;
  }
  return { clearShare: clear / edge.length, bg: bg.map(Math.round), bgShare: near / opaque };
}

// A background counts as light paper: bright and close to grey or cream.
export function isLightPaper([r, g, b]) {
  return relLum(r, g, b) >= 0.6 && Math.max(r, g, b) - Math.min(r, g, b) <= 40;
}

/*
  What to do with this logo:
    "transparent" : it already has a see-through background
    "key"         : plain light background, to be made see-through
    "keep"        : coloured, dark or busy background, part of the logo
*/
export function chooseTreatment(edge) {
  if (edge.clearShare >= 0.5) return "transparent";
  if (edge.bg && edge.bgShare >= 0.6 && isLightPaper(edge.bg)) return "key";
  return "keep";
}

/*
  Makes the background colour see-through, in place.
  Close to bg: fully clear. Far from bg: untouched. In between (the soft
  edges of letters): partly clear, with the background colour taken back
  out of the pixel ("colour to alpha"), so no pale fringe is left.
*/
export function keyOutBackground({ data }, bg, { inner = 14, outer = 64 } = {}) {
  for (let i = 0; i < data.length; i += 4) {
    const a0 = data[i + 3];
    if (a0 <= ALPHA_EMPTY) continue;
    const d = colourDistance(data, i, bg);
    if (d >= outer) continue;
    if (d <= inner) { data[i + 3] = 0; continue; }

    // The least opacity that can explain this pixel over the background.
    let minAlpha = 0;
    for (let c = 0; c < 3; c++) {
      const p = data[i + c];
      const b = bg[c];
      const a = p > b ? (p - b) / (255 - b || 1) : p < b ? (b - p) / (b || 1) : 0;
      if (a > minAlpha) minAlpha = a;
    }
    // Ease from that to fully opaque across the band, so colours far from
    // the background keep their full strength.
    let t = (d - inner) / (outer - inner);
    t = t * t * (3 - 2 * t);
    const alpha = Math.min(1, t + (1 - t) * minAlpha);
    if (alpha <= 0) { data[i + 3] = 0; continue; }
    for (let c = 0; c < 3; c++) {
      data[i + c] = clamp255(bg[c] + (data[i + c] - bg[c]) / alpha);
    }
    data[i + 3] = clamp255(a0 * alpha);
  }
}

// The smallest box around every visible pixel, or null if there is none.
export function visibleBounds({ width: w, height: h, data }) {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[row + x * 4 + 3] > ALPHA_EMPTY) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/*
  clearShare: share of the image that is see-through.
  meanLum   : average brightness of the visible pixels (0 to 1).
*/
export function logoStats({ data }) {
  let clear = 0, weight = 0, lum = 0;
  const px = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a <= ALPHA_EMPTY) { clear++; continue; }
    const wgt = a / 255;
    weight += wgt;
    lum += wgt * relLum(data[i], data[i + 1], data[i + 2]);
  }
  return { clearShare: px ? clear / px : 0, meanLum: weight ? lum / weight : 0 };
}

const contrast = (l1, l2) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

/*
  True when the logo needs a dark background to be seen: a white or pale
  logo with a see-through background. Anything else goes on the white page.
  An opaque rectangle always goes on white: it brings its own background.
*/
export function needsDarkBackground({ clearShare, meanLum }) {
  if (clearShare < 0.05) return false;
  const onWhite = contrast(meanLum, 1);
  const onDark = contrast(meanLum, relLum(...CHARCOAL));
  return onWhite < 3 && onDark > onWhite;
}

/*
  Runs the pixel steps on ImageData-like pixels. Returns the crop box and the
  stats; the pixels are changed in place when the background is keyed out.
*/
export function processPixels(img) {
  const edge = analyzeEdge(img);
  const treatment = chooseTreatment(edge);
  if (treatment === "key") keyOutBackground(img, edge.bg);
  const box = treatment === "keep"
    ? { x: 0, y: 0, w: img.width, h: img.height }
    : visibleBounds(img) || { x: 0, y: 0, w: img.width, h: img.height };
  return { treatment, box };
}

/* ── Browser steps: reading, drawing and saving the image ── */

// SVGs often have no size, or a small one that would draw blurry: give them
// a size from their viewBox, large enough to draw sharp.
async function svgWithSize(blob) {
  const text = await blob.text();
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== "svg") throw new Error("Not an SVG");
  const vb = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  let w = parseFloat(svg.getAttribute("width"));
  let h = parseFloat(svg.getAttribute("height"));
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) { w = vb[2]; h = vb[3]; }
  if (!(w > 0 && h > 0)) { w = 300; h = 150; }
  const scale = WORK_SIDE / Math.max(w, h);
  svg.setAttribute("width", String(Math.round(w * scale)));
  svg.setAttribute("height", String(Math.round(h * scale)));
  if (!svg.getAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" });
}

// Opens the image. Returns { source, width, height, close }.
async function openImage(blob) {
  const isSvg = blob.type === "image/svg+xml" || /<svg[\s>]/i.test(await blob.slice(0, 1024).text());
  if (!isSvg && typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close?.() };
    } catch { /* fall back to an <img> below */ }
  }
  const url = URL.createObjectURL(isSvg ? await svgWithSize(blob) : blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("Image has no size");
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// Scales down in halves before the last step: one big jump looks jagged.
function scaleDown(canvas, box, target) {
  let src = canvas, sx = box.x, sy = box.y, sw = box.w, sh = box.h;
  const scale = Math.min(1, target / Math.max(sw, sh));
  const fw = Math.max(1, Math.round(sw * scale));
  const fh = Math.max(1, Math.round(sh * scale));
  while (sw / 2 >= fw * 1.5 && sh / 2 >= 1) {
    const half = makeCanvas(sw / 2, sh / 2);
    const ctx = half.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, half.width, half.height);
    src = half; sx = 0; sy = 0; sw = half.width; sh = half.height;
  }
  const out = makeCanvas(fw, fh);
  const ctx = out.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, fw, fh);
  return out;
}

/*
  prepareLogo(blob, maxSide): the whole job. Returns
    { canvas, width, height, treatment, stats, onDark }
  Throws if the browser cannot open the image (for example HEIC on Chrome).
*/
export async function prepareLogo(blob, maxSide = MAX_SIDE) {
  const img = await openImage(blob);
  try {
    const fit = Math.min(1, WORK_SIDE / Math.max(img.width, img.height));
    const work = makeCanvas(img.width * fit, img.height * fit);
    const ctx = work.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img.source, 0, 0, work.width, work.height);

    const pixels = ctx.getImageData(0, 0, work.width, work.height);
    const { treatment, box } = processPixels(pixels);
    if (treatment === "key") ctx.putImageData(pixels, 0, 0);

    const canvas = scaleDown(work, box, maxSide);
    const stats = logoStats(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height));
    return { canvas, width: canvas.width, height: canvas.height, treatment, stats, onDark: needsDarkBackground(stats) };
  } finally {
    img.close();
  }
}

// For uploads: the prepared logo as a PNG File.
export async function prepareLogoFile(file, maxSide = MAX_SIDE) {
  const { canvas } = await prepareLogo(file, maxSide);
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save the logo"))), "image/png"));
  return new File([blob], "logo.png", { type: "image/png" });
}
