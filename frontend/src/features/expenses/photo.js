/*
  photo.js: shrinks a receipt photo on the device before anything is done
  with it.

    preparePhoto(file) -> { upload, ocr }
      upload  JPEG, longest side 1600 px, quality 0.7. This is what is
              stored, usually a few hundred KB instead of several MB.
      ocr     JPEG, longest side 2400 px, quality 0.9. Only read on the
              device, never uploaded. Small receipt print needs the extra
              pixels to be read well.

  Drawing the photo onto a canvas and saving it again also leaves out the
  photo's hidden details (EXIF), such as where it was taken.
*/

import { fitWithin } from "./expenseMath";

export const UPLOAD_MAX_SIDE = 1600;
export const UPLOAD_QUALITY = 0.7;
export const OCR_MAX_SIDE = 2400;
export const OCR_QUALITY = 0.9;
// Bigger than any phone photo. Anything larger is refused before decoding,
// so a huge file can't stall the page.
export const MAX_INPUT_BYTES = 40 * 1024 * 1024;

export class PhotoError extends Error {}

// Opens the image. createImageBitmap turns the photo the right way up (from
// its orientation tag) and works off the main thread; the <img> route is the
// fallback for browsers without it.
async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, done: () => bitmap.close?.() };
    } catch { /* fall back to <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode failed"));
      el.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function toJpeg(image, maxSide, quality) {
  const { width, height } = fitWithin(image.width, image.height, maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  // White behind any transparent parts (a PNG screenshot, say), since JPEG
  // has no transparency and would show them black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image.source, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))),
      "image/jpeg",
      quality,
    );
  });
}

export async function preparePhoto(file) {
  if (!file || !String(file.type || "").startsWith("image/")) {
    throw new PhotoError("That file is not a photo. Choose a JPEG or PNG photo of the receipt.");
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new PhotoError("That photo is too large. Choose a smaller photo of the receipt.");
  }
  let image;
  try {
    image = await decode(file);
  } catch {
    throw new PhotoError("This photo could not be opened. Try a JPEG or PNG photo, or save the expense without one.");
  }
  try {
    const upload = await toJpeg(image, UPLOAD_MAX_SIDE, UPLOAD_QUALITY);
    const ocr = await toJpeg(image, OCR_MAX_SIDE, OCR_QUALITY);
    return { upload, ocr };
  } catch {
    throw new PhotoError("This photo could not be prepared. Try another photo, or save the expense without one.");
  } finally {
    image.done();
  }
}
