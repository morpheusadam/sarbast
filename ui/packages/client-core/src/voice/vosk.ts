/**
 * Offline speech to text with Vosk (vosk-browser, WebAssembly, Apache-2.0) and the small Persian model
 * (vosk-model-small-fa-0.42, Apache-2.0). Everything runs on this device; no audio leaves it.
 *
 * - The model is NEVER bundled or committed. The person installs it from Settings (default OFF): either a one-time
 *   download or a file they already downloaded. It is kept in the browser Cache Storage, a flag in localStorage
 *   makes `ready()` synchronous.
 * - vosk-browser wants a `.tar.gz`; the official model is a `.zip`, so a zip is repacked here (fflate + the native
 *   CompressionStream). The 5 MB engine is a dynamic import: it is only fetched when someone actually listens.
 * - Tests use `FakeStt`; the pure parts here (`zipToTarGz`, the engine with injected parts) are unit tested.
 */
import { unzipSync } from "fflate";
import type { OfflineEngine, SttListenOptions } from "./stt";

export const VOSK_MODEL = {
  id: "vosk-model-small-fa-0.42",
  lang: "fa",
  url: "https://alphacephei.com/vosk/models/vosk-model-small-fa-0.42.zip",
  sizeBytes: 53_431_220,
  license: "Apache-2.0",
} as const;

const FLAG = "sarbast.stt.vosk";
const CACHE = "sarbast-vosk-model";
const CACHE_KEY = "/vosk/model.tar.gz";

export function voskInstalled(): boolean {
  try {
    return globalThis.localStorage?.getItem(FLAG) === VOSK_MODEL.id;
  } catch {
    return false;
  }
}

// ---- model archive -------------------------------------------------------------------------------------------

const enc = new TextEncoder();

function octal(n: number, width: number): string {
  return n.toString(8).padStart(width - 1, "0") + "\0";
}

function tarHeader(name: string, size: number, dir: boolean): Uint8Array {
  const h = new Uint8Array(512);
  const put = (text: string, at: number) => h.set(enc.encode(text), at);
  let prefix = "";
  let base = name;
  if (enc.encode(base).length > 100) {
    const cut = name.lastIndexOf("/", 155);
    if (cut <= 0 || name.length - cut - 1 > 100) throw new Error("archive_name_too_long");
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
  }
  put(base, 0);
  put(octal(dir ? 0o755 : 0o644, 8), 100);
  put(octal(0, 8), 108);
  put(octal(0, 8), 116);
  put(octal(dir ? 0 : size, 12), 124);
  put(octal(0, 12), 136);
  put("        ", 148); // checksum field counts as spaces while summing
  put(dir ? "5" : "0", 156);
  put("ustar\0", 257);
  put("00", 263);
  put(prefix, 345);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}

/** Repack a Vosk model `.zip` as the `.tar.gz` that vosk-browser loads. Throws `model_invalid` when it is no model. */
export async function zipToTarGz(zip: Uint8Array): Promise<Blob> {
  const files = unzipSync(zip);
  const names = Object.keys(files).filter((n) => !n.endsWith("/"));
  if (!names.some((n) => n.endsWith("am/final.mdl"))) throw new Error("model_invalid");
  const parts: Uint8Array[] = [];
  const dirs = new Set<string>();
  for (const name of names) {
    const segs = name.split("/");
    for (let i = 1; i < segs.length; i++) {
      const d = `${segs.slice(0, i).join("/")}/`;
      if (!dirs.has(d)) {
        dirs.add(d);
        parts.push(tarHeader(d, 0, true));
      }
    }
    const data = files[name] as Uint8Array;
    parts.push(tarHeader(name, data.length, false), data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(1024)); // end of archive
  // Feed the parts straight into the gzip stream: no Blob.stream(), which some DOM environments (jsdom) lack.
  const tar = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (const part of parts) controller.enqueue(part as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
  return new Response(tar.pipeThrough(new CompressionStream("gzip"))).blob();
}

async function toTarGz(file: Blob): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) return file; // already .tar.gz
  if (head[0] === 0x50 && head[1] === 0x4b) return zipToTarGz(new Uint8Array(await file.arrayBuffer()));
  throw new Error("model_invalid");
}

async function store(tarGz: Blob): Promise<void> {
  const cache = await caches.open(CACHE);
  await cache.put(CACHE_KEY, new Response(tarGz, { headers: { "content-type": "application/gzip" } }));
  globalThis.localStorage?.setItem(FLAG, VOSK_MODEL.id);
}

/** Install from a file the person already has (the official `.zip`, or a `.tar.gz`). */
export async function installVoskModelFromFile(file: Blob): Promise<void> {
  await store(await toTarGz(file));
}

/** One-time download of the official model. Rejects (`download_failed`) when the host cannot be reached. */
export async function installVoskModelFromUrl(opts: {
  url?: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  let res: Response;
  try {
    res = await fetch(opts.url ?? VOSK_MODEL.url, { signal: opts.signal });
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    throw new Error("download_failed", { cause: e }); // offline, or the host refuses cross-origin reads
  }
  if (!res.ok || !res.body) throw new Error("download_failed");
  const total = Number(res.headers.get("content-length")) || VOSK_MODEL.sizeBytes;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    opts.onProgress?.(Math.min(1, got / total));
  }
  await installVoskModelFromFile(new Blob(chunks as BlobPart[]));
}

export async function removeVoskModel(): Promise<void> {
  globalThis.localStorage?.removeItem(FLAG);
  try {
    await caches.delete(CACHE);
  } catch {
    /* no Cache Storage: nothing was stored */
  }
}

// ---- engine --------------------------------------------------------------------------------------------------

interface RecognizerLike {
  on(event: "result" | "partialresult" | "error", listener: (m: never) => void): void;
  acceptWaveformFloat(buffer: Float32Array, sampleRate: number): void;
  retrieveFinalResult(): void;
  remove(): void;
}
interface ModelLike {
  KaldiRecognizer: new (sampleRate: number) => RecognizerLike;
  terminate(): void;
}
export interface VoskParts {
  /** The vosk-browser module (dynamic import by default). */
  loadVosk(): Promise<{ createModel(url: string): Promise<ModelLike> }>;
  /** An object URL of the installed model archive, or undefined when none is installed. */
  modelUrl(): Promise<string | undefined>;
  /** Start the microphone; chunks go to `onChunk`. Resolves with a function that stops it. */
  capture(onChunk: (samples: Float32Array, sampleRate: number) => void): Promise<() => void>;
}

async function defaultModelUrl(): Promise<string | undefined> {
  const hit = await (await caches.open(CACHE)).match(CACHE_KEY);
  return hit ? URL.createObjectURL(await hit.blob()) : undefined;
}

async function defaultCapture(onChunk: (s: Float32Array, sr: number) => void): Promise<() => void> {
  const media = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(media);
  const node = ctx.createScriptProcessor(4096, 1, 1);
  node.onaudioprocess = (e) => onChunk(new Float32Array(e.inputBuffer.getChannelData(0)), ctx.sampleRate);
  source.connect(node);
  node.connect(ctx.destination);
  return () => {
    node.disconnect();
    source.disconnect();
    for (const t of media.getTracks()) t.stop();
    void ctx.close();
  };
}

const MAX_LISTEN_MS = 60_000;
const FINAL_WAIT_MS = 1_500;

export function createVoskEngine(parts?: Partial<VoskParts>): OfflineEngine {
  const p: VoskParts = {
    loadVosk: () => import("vosk-browser") as unknown as ReturnType<VoskParts["loadVosk"]>,
    modelUrl: defaultModelUrl,
    capture: defaultCapture,
    ...parts,
  };
  let model: Promise<ModelLike> | undefined;
  const loadModel = (): Promise<ModelLike> => {
    model ??= (async () => {
      const url = await p.modelUrl();
      if (!url) throw new Error("speech_unavailable");
      return (await p.loadVosk()).createModel(url);
    })();
    model.catch(() => {
      model = undefined;
    });
    return model;
  };

  return {
    name: "vosk",
    ready: voskInstalled,
    supports: (lang) => lang.toLowerCase().startsWith(VOSK_MODEL.lang),
    async transcribe(options: SttListenOptions): Promise<string> {
      const m = await loadModel();
      let rec: RecognizerLike | undefined;
      let stop: (() => void) | undefined;
      return new Promise<string>((resolve, reject) => {
        let text = "";
        let partial = "";
        let settled = false;
        const timers: ReturnType<typeof setTimeout>[] = [];
        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          for (const t of timers) clearTimeout(t);
          stop?.();
          rec?.remove();
          if (err) reject(err);
          else resolve((text || partial).trim());
        };
        const wrapUp = () => {
          stop?.();
          stop = undefined;
          rec?.retrieveFinalResult();
          timers.push(setTimeout(() => finish(), FINAL_WAIT_MS));
        };
        void (async () => {
          try {
            let sampleRate = 0;
            let started = false;
            const onChunk = (samples: Float32Array, sr: number) => {
              if (!rec) {
                sampleRate = sr;
                rec = new m.KaldiRecognizer(sampleRate);
                rec.on("result", ((msg: { result: { text: string } }) => {
                  const line = msg.result.text.trim();
                  if (line) {
                    text = `${text} ${line}`.trim();
                    options.onPartial?.(text);
                    finish(); // an utterance ended: like the browser engine, stop on the first pause
                  }
                }) as never);
                rec.on("partialresult", ((msg: { result: { partial: string } }) => {
                  partial = msg.result.partial;
                  if (partial) options.onPartial?.(`${text} ${partial}`.trim());
                }) as never);
                rec.on("error", (() => finish(new Error("speech_error"))) as never);
              }
              if (!settled && started) rec.acceptWaveformFloat(samples, sr);
            };
            stop = await p.capture(onChunk);
            started = true;
            if (options.signal?.aborted) wrapUp();
            else options.signal?.addEventListener("abort", wrapUp, { once: true });
            timers.push(setTimeout(wrapUp, MAX_LISTEN_MS));
          } catch (e) {
            finish(e instanceof Error ? e : new Error("speech_error"));
          }
        })();
      });
    },
  };
}
