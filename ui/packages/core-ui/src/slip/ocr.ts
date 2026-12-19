/**
 * Local slip OCR: Tesseract.js with the Persian and English models. The library, worker, WASM core and
 * traineddata are all served from this app's own `/ocr/` folder, so no request ever leaves the device and
 * nothing loads until the first slip is read.
 */
const baseUrl = () => (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";

/** Test seam: when set, it replaces the real engine (used by the e2e test; never set in production). */
type OcrStub = (image: string) => Promise<string> | string;
const stub = () => (globalThis as { __sarbastOcrStub?: OcrStub }).__sarbastOcrStub;

export type OcrProgress = (fraction: number) => void;

export async function recognizeSlip(image: string, onProgress?: OcrProgress): Promise<string> {
  const fake = stub();
  if (fake) {
    onProgress?.(1);
    return await fake(image);
  }
  const { createWorker } = await import("tesseract.js");
  const root = new URL(baseUrl(), globalThis.location?.href ?? "http://localhost/").href;
  const worker = await createWorker(["fas", "eng"], 1, {
    workerPath: `${root}ocr/worker.min.js`,
    corePath: `${root}ocr`,
    langPath: `${root}ocr/lang`,
    workerBlobURL: false,
    gzip: true,
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") onProgress?.(m.progress);
    },
  });
  try {
    const { data } = await worker.recognize(image);
    return data.text;
  } finally {
    await worker.terminate();
  }
}
