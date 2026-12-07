# Text recognition files (receipt scanning)

The Expenses screen reads receipt photos on the person's own device with
tesseract.js. Every file it needs is served from this folder, so the browser
never asks a third-party server (such as a CDN) for code or data, and the
photo never leaves the device for reading.

frontend/src/features/expenses/ocr.js points tesseract.js at these files.
The test frontend/src/__tests__/logic/expenses-ocr-assets.test.js checks that
the worker and core files still match the installed npm packages and that
the language data matches the checksum below.

## Files

| File | What it is | Source | Licence |
|---|---|---|---|
| worker.min.js | tesseract.js web worker | npm package tesseract.js 7.0.0, file dist/worker.min.js (https://github.com/naptha/tesseract.js) | Apache-2.0 |
| worker.min.js.LICENSE.txt | Notices for small libraries bundled inside the worker: buffer (MIT), ieee754 (BSD-3-Clause), regenerator-runtime (MIT), zlib.js (MIT) | same package, unchanged | as listed |
| tesseract-core-lstm.wasm.js | Tesseract engine compiled to WebAssembly, plain build | npm package tesseract.js-core 7.0.0 (https://github.com/naptha/tesseract.js-core) | Apache-2.0 |
| tesseract-core-simd-lstm.wasm.js | Same engine, SIMD build | same package | Apache-2.0 |
| tesseract-core-relaxedsimd-lstm.wasm.js | Same engine, relaxed SIMD build | same package | Apache-2.0 |
| eng.traineddata.gz | English "fast" recognition model, gzip compressed here | tesseract-ocr/tessdata_fast (https://github.com/tesseract-ocr/tessdata_fast), file eng.traineddata | Apache-2.0 |

The worker picks one of the three core builds to match what the browser
supports. Only the LSTM builds are included, because the app only uses the
LSTM engine, which is all the "fast" model contains.

The core builds also contain the libraries tesseract.js-core compiles in:
Tesseract (Apache-2.0), Leptonica (BSD 2-clause style), giflib (MIT),
libjpeg, libpng, libtiff, zlib (each under its own permissive licence),
libwebp (BSD-3-Clause) and openlibm (MIT and BSD style). See the
tesseract.js-core repository for each one's full text.

## Language data details

- Downloaded from https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata on 2026-12-06
- Last commit that changed the file: 923915d4ced2a7235221788285785a29c4a42d4a (2017-09-14)
- Git blob id: bbef4675053b5b468cdb477053e28b1c698ba08e (matches the GitHub API)
- Size: 4,113,088 bytes
- SHA-256 of eng.traineddata: 7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2
- Compressed here with Node's zlib (gzip, level 9). The file is unchanged
  inside; unzipping eng.traineddata.gz gives back the exact bytes above.
- Repository licence: Apache License 2.0
  (https://github.com/tesseract-ocr/tessdata_fast/blob/main/LICENSE)

## Updating

When tesseract.js is upgraded, copy the new dist/worker.min.js and
dist/worker.min.js.LICENSE.txt from node_modules/tesseract.js, and the three
*-lstm.wasm.js files from node_modules/tesseract.js-core, into this folder.
The asset test fails until they match.
